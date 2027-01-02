#include "moonlight_wasm.hpp"
#include "av1_hdr_metadata.hpp"
#include "frame_intervals.hpp"
#include "media_track_diagnostics.hpp"
#include "player_errors.hpp"
#include "video_config.hpp"
#include "video_timing.hpp"
#include "video_track_rejection.hpp"

#include <algorithm>
#include <condition_variable>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <functional>
#include <mutex>
#include <thread>
#include <utility>
#include <vector>

#include <assert.h>
#include <pthread.h>
#include <unistd.h>

#include <emscripten/threading.h>

#include "samsung/wasm/elementary_audio_track_config.h"
#include "samsung/wasm/elementary_media_packet.h"
#include "samsung/wasm/elementary_video_track_config.h"
#include "samsung/html/html_media_element_listener.h"
#include "samsung/wasm/operation_result.h"

#define INITIAL_DECODE_BUFFER_LEN (1024 * 1024)
#define MAX_SPS_EXTRA_SIZE 32
#define MAX_HDR_METADATA_SEI_SIZE kMaxHdrMetadataSeiSize
static_assert(kAv1HdrMetadataMaxSize <= MAX_HDR_METADATA_SEI_SIZE, "room for AV1 HDR metadata OBUs");
// Synced with MAX_VIDEO_REASSEMBLED_FRAME_SIZE (32 MiB) in VideoDepacketizer.c plus IDR header headroom
#define MAX_DECODE_BUFFER_LEN (32 * 1024 * 1024 + MAX_SPS_EXTRA_SIZE + MAX_HDR_METADATA_SEI_SIZE)

using std::chrono_literals::operator""s;
using std::chrono_literals::operator""ms;
using EmssReadyState = samsung::wasm::ElementaryMediaStreamSource::ReadyState;
using EmssOperationResult = samsung::wasm::OperationResult;
using EmssAsyncResult = samsung::wasm::OperationResult;
using HTMLAsyncResult = samsung::wasm::OperationResult;
using TimeStamp = samsung::wasm::Seconds;

static_assert(
  static_cast<int>(
    samsung::wasm::ElementaryMediaTrack::CloseReason::kSourceClosed
  ) == 0
);
static_assert(
  static_cast<int>(
    samsung::wasm::ElementaryMediaTrack::CloseReason::kSourceError
  ) == 1
);
static_assert(
  static_cast<int>(
    samsung::wasm::ElementaryMediaTrack::CloseReason::kSourceDetached
  ) == 2
);
static_assert(
  static_cast<int>(
    samsung::wasm::ElementaryMediaTrack::CloseReason::kSourceSuspended
  ) == 3
);
static_assert(
  static_cast<int>(
    samsung::wasm::ElementaryMediaTrack::CloseReason::kTrackDisabled
  ) == 4
);
static_assert(
  static_cast<int>(
    samsung::wasm::ElementaryMediaTrack::CloseReason::kTrackEnded
  ) == 5
);
static_assert(
  static_cast<int>(
    samsung::wasm::ElementaryMediaTrack::CloseReason::kTrackSeeking
  ) == 6
);
static_assert(
  static_cast<int>(
    samsung::wasm::ElementaryMediaTrack::CloseReason::kUnknown
  ) == 7
);

static constexpr TimeStamp kFrameTimeMargin = 0.5ms;
static constexpr uint32_t kPacingDiscontinuityThresholdMs = 250;
static constexpr std::chrono::microseconds kInitialPacingSpinWindow(200);
static constexpr std::chrono::microseconds kMinimumPacingSpinWindow(50);
static constexpr std::chrono::microseconds kMaximumPacingSpinWindow(300);
static constexpr double kPacingSpinWindowAlpha = 0.25;
static constexpr uint32_t kSampleRate = 48000;

// samsung::wasm::OperationResult values returned by AppendPacket on Tizen EMSS
static constexpr int kAppendResultInvalidFramerate = 24;
static constexpr int kAppendResultInvalidResolution = 25;
static constexpr int kAppendResultBufferFull = 29;
static constexpr int kAppendResultInvalidVideoParameters = 36;
static constexpr uint32_t kAppendBufferFullMinRetryMs = 16;
static constexpr uint64_t kRejectedModeTimeoutMs = 3000;
static constexpr uint32_t kRejectedModeMinFailures = 3;

static bool IsRejectedModeResult(int result) {
  return result == kAppendResultInvalidFramerate ||
         result == kAppendResultInvalidResolution ||
         result == kAppendResultInvalidVideoParameters;
}

static uint32_t s_VideoFormat = 0;
static uint32_t s_Width = 0;
static uint32_t s_Height = 0;
static uint32_t s_Framerate = 0;

static std::vector<unsigned char> s_DecodeBuffer;

static TimeStamp s_frameDuration;
static VideoTimestampState s_TimestampState;
static AdaptiveSpinWindow s_AdaptiveSpinWindow(
  kInitialPacingSpinWindow,
  kMinimumPacingSpinWindow,
  kMaximumPacingSpinWindow,
  kPacingSpinWindowAlpha
);

// Where presentation time zero plays, as an offset that follows the frames of the last two seconds (see video_timing.hpp). It used to be
// the arrival of the first frame, for good, so a late first frame became the delay of the whole stream. The cap is set by the frame rate.
static PlayoutAnchor s_PlayoutAnchor(50000);

// The timestamp and the arrival of the last frame that was appended, for the gaps to the next one
static int64_t s_LastFramePtsUs = 0;
static int64_t s_LastFrameArrivalUs = 0;
static bool s_HasLastFrameTiming = false;

static bool s_hasFirstFrame = false;
static bool s_HasSubmittedVideoConfig = false;
static bool s_FramePacingEnabled = false;
static bool s_HdrMetadataEnabled = false;
static bool s_OversizedFrameLogged = false;
static bool s_HevcHdrMetadataLogged = false;
static unsigned s_Av1HdrMetadataLogged = 0;

static uint64_t total_bytes = 0;
static int m_LastFrameNumber = 0;
static bool s_HasLastFrameNumber = false;
static uint32_t s_FramesDiscardedWhileClosed = 0;
static uint32_t s_LastClientDroppedFrames = 0;

static uint64_t s_LastAppendSuccessMs = 0;
static uint64_t s_VideoTrackOpenMs = 0; // Guarded by s_VideoStatsMutex (no 64-bit atomics on Emscripten 1.39)
static uint32_t s_RejectedModeFailures = 0;
static bool s_AnyAppendSucceeded = false;
static std::atomic<bool> s_TerminatingStream{false};

static std::string s_StatString = "";
// The regularity of the frame intervals in the stats window that runs and the one before it (frame_intervals.hpp), for
// the host (from the capture times it sends) and for the player of the TV. Guarded by s_VideoStatsMutex.
static FrameIntervalWindow s_HostIntervals[2];
static FrameIntervalWindow s_PlayerIntervals[2];
static FrameIntervalClock s_HostIntervalClock;
static FrameIntervalClock s_PlayerIntervalClock;
static int s_FrameIntervalWindow = 0;
// Stats windows to skip before the next full statistics message (IsFullStatsWindowDue())
static int s_FullStatsWindowsToSkip = 0;
// Serializes the presses of the stats key, which come from the main thread and the gamepad thread
static std::mutex s_StatsLevelMutex;
static int FormatCompactVideoStatsMessage(const VIDEO_STATS& stats, char* output, size_t length);

// When the last frame of the stream arrived, to measure the gap to the next one (0 before the first)
static uint64_t s_LastFrameCallbackMs = 0;
static VIDEO_STATS m_ActiveWndVideoStats;
static VIDEO_STATS m_LastWndVideoStats;
static VIDEO_STATS m_GlobalVideoStats;
static std::mutex s_VideoStatsMutex;

static const char* VideoCodecName(int videoFormat) {
  if (videoFormat & VIDEO_FORMAT_MASK_AV1) {
    return "AV1";
  }
  if (videoFormat & VIDEO_FORMAT_MASK_H265) {
    return "HEVC";
  }
  return "H264";
}

// Notify the front end when the host provided a fallback codec or 8-bit SDR instead of the selected format.
static void ReportVideoFormatFallback(int requestedFormat, int videoFormat, bool hdrMode) {
  if (requestedFormat == 0) {
    return;
  }
  const char* requestedCodec = VideoCodecName(requestedFormat);
  const char* negotiatedCodec = VideoCodecName(videoFormat);
  if (strcmp(requestedCodec, negotiatedCodec) != 0) {
    MoonlightInstance::ClLogMessage("The host provided %s instead of the selected %s codec\n", negotiatedCodec, requestedCodec);
    PostToJs(std::string("CodecFallbackMsg: ") + negotiatedCodec);
  }
  if ((requestedFormat & VIDEO_FORMAT_MASK_10BIT) != 0 && (videoFormat & VIDEO_FORMAT_MASK_10BIT) == 0) {
    if (hdrMode) {
      MoonlightInstance::ClLogMessage("The host provided an 8-bit stream instead of the selected 10-bit HDR stream\n");
      PostToJs(std::string("CodecFallbackMsg: SDR"));
    } else {
      MoonlightInstance::ClLogMessage("The host provided an 8-bit stream instead of the selected 10-bit SDR stream\n");
      PostToJs(std::string("CodecFallbackMsg: SDR8"));
    }
  }
}

MoonlightInstance::SourceListener::SourceListener(
  MoonlightInstance* instance,
  MediaOperationEpoch::Context mediaContext
) : m_Instance(instance),
    m_MediaContext(mediaContext) {}

void MoonlightInstance::SourceListener::OnSourceOpen() {
  m_Instance->m_MediaOperationEpoch.RunIfActive(m_MediaContext, [this] {
    ClLogMessage("EMSS::OnOpen\n");
    {
      std::lock_guard<std::mutex> lock(m_Instance->m_Mutex);
      m_Instance->m_EmssReadyState = EmssReadyState::kOpen;
    }
    m_Instance->m_SourceOpenLatch.Succeed();
  });
}

void MoonlightInstance::SourceListener::OnSourceOpenPending() {
  m_Instance->m_MediaOperationEpoch.RunIfActive(m_MediaContext, [this] {
    ClLogMessage("EMSS::OnOpenPending\n");
    std::lock_guard<std::mutex> lock(m_Instance->m_Mutex);
    m_Instance->m_EmssReadyState = EmssReadyState::kOpenPending;
  });
}

void MoonlightInstance::SourceListener::OnSourceClosed() {
  m_Instance->m_MediaOperationEpoch.RunIfActive(m_MediaContext, [this] {
    ClLogMessage("EMSS::OnClosed\n");
    {
      std::lock_guard<std::mutex> lock(m_Instance->m_Mutex);
      m_Instance->m_EmssReadyState = EmssReadyState::kClosed;
    }
    m_Instance->m_InitialSourceCloseLatch.Succeed();
  });
}

void MoonlightInstance::SourceListener::OnPipelineError(
  samsung::wasm::MediaPipelineError error,
  const char* message
) {
  const std::string line = FormatPlayerErrorLog(
    "EMSS::OnPipelineError",
    static_cast<int>(error),
    MediaPipelineErrorName(static_cast<int>(error)),
    message,
    m_Instance->m_Running.load()
  );
  m_Instance->m_MediaOperationEpoch.RunIfActive(m_MediaContext, [&line] {
    ClLogMessage("%s", line.c_str());
  });
}

MoonlightInstance::MediaElementListener::MediaElementListener(
  MoonlightInstance* instance
) : m_Instance(instance) {}

void MoonlightInstance::MediaElementListener::OnError(
  samsung::html::MediaError error,
  const char* message
) {
  const int code = static_cast<int>(error);
  ClLogMessage("%s", FormatPlayerErrorLog(
    "HTMLMediaElement::OnError",
    code,
    MediaElementErrorName(code),
    message,
    m_Instance->m_Running.load()
  ).c_str());
}

MoonlightInstance::AudioTrackListener::AudioTrackListener(
  MoonlightInstance* instance,
  MediaOperationEpoch::Context mediaContext
) : m_Instance(instance),
    m_MediaContext(mediaContext) {}

void MoonlightInstance::AudioTrackListener::OnTrackOpen() {
  m_Instance->m_MediaOperationEpoch.RunIfActive(m_MediaContext, [this] {
    const auto currentSession = m_Instance->m_AudioTrack.GetSessionId();
    const bool currentSessionAvailable =
      static_cast<bool>(currentSession);
    const auto message = FormatMediaTrackOpen(
      "AUDIO",
      static_cast<int>(m_Instance->m_AudioSessionId.load()),
      currentSessionAvailable,
      currentSessionAvailable
        ? static_cast<int>(currentSession.value)
        : 0,
      static_cast<int>(currentSession.operation_result)
    );
    ClLogMessage("%s\n", message.c_str());
    {
      std::lock_guard<std::mutex> lock(m_Instance->m_Mutex);
      m_Instance->m_AudioStarted = true;
    }
    m_Instance->m_AudioTrackOpenLatch.Succeed();
  });
}

void MoonlightInstance::AudioTrackListener::OnTrackClosed(
  samsung::wasm::ElementaryMediaTrack::CloseReason reason
) {
  m_Instance->m_MediaOperationEpoch.RunIfActive(
    m_MediaContext,
    [this, reason] {
      const auto message = FormatMediaTrackClosed(
        "AUDIO",
        static_cast<int>(reason),
        static_cast<int>(m_Instance->m_AudioSessionId.load())
      );
      ClLogMessage("%s\n", message.c_str());
      {
        std::lock_guard<std::mutex> lock(m_Instance->m_Mutex);
        m_Instance->m_AudioStarted = false;
      }
      m_Instance->m_AudioTrackOpenLatch.Fail();
    });
}

void MoonlightInstance::AudioTrackListener::OnSessionIdChanged(samsung::wasm::SessionId new_session_id) {
  m_Instance->m_MediaOperationEpoch.RunIfActive(
    m_MediaContext,
    [this, new_session_id] {
      const auto message = FormatMediaTrackSessionChanged(
        "AUDIO",
        static_cast<int>(m_Instance->m_AudioSessionId.load()),
        static_cast<int>(new_session_id)
      );
      ClLogMessage("%s\n", message.c_str());
      std::unique_lock<std::mutex> lock(m_Instance->m_Mutex);
      m_Instance->m_AudioSessionId.store(new_session_id);
    });
}

MoonlightInstance::VideoTrackListener::VideoTrackListener(
  MoonlightInstance* instance,
  MediaOperationEpoch::Context mediaContext
) : m_Instance(instance),
    m_MediaContext(mediaContext) {}

void MoonlightInstance::VideoTrackListener::OnTrackOpen() {
  m_Instance->m_MediaOperationEpoch.RunIfActive(m_MediaContext, [this] {
    const auto currentSession = m_Instance->m_VideoTrack.GetSessionId();
    const bool currentSessionAvailable =
      static_cast<bool>(currentSession);
    const auto message = FormatMediaTrackOpen(
      "VIDEO",
      static_cast<int>(m_Instance->m_VideoSessionId.load()),
      currentSessionAvailable,
      currentSessionAvailable
        ? static_cast<int>(currentSession.value)
        : 0,
      static_cast<int>(currentSession.operation_result)
    );
    ClLogMessage("%s\n", message.c_str());
    {
      std::lock_guard<std::mutex> statsLock(s_VideoStatsMutex);
      s_VideoTrackOpenMs = LiGetMillis();
    }
    {
      std::lock_guard<std::mutex> lock(m_Instance->m_Mutex);
      m_Instance->m_VideoStarted = true;
    }
    m_Instance->m_VideoTrackOpenLatch.Succeed();
    LiRequestIdrFrame();
  });
}

void MoonlightInstance::VideoTrackListener::OnTrackClosed(
  samsung::wasm::ElementaryMediaTrack::CloseReason reason
) {
  m_Instance->m_MediaOperationEpoch.RunIfActive(
    m_MediaContext,
    [this, reason] {
      const auto message = FormatMediaTrackClosed(
        "VIDEO",
        static_cast<int>(reason),
        static_cast<int>(m_Instance->m_VideoSessionId.load())
      );
      ClLogMessage("%s\n", message.c_str());
      {
        std::lock_guard<std::mutex> lock(m_Instance->m_Mutex);
        m_Instance->m_VideoStarted = false;
      }
      m_Instance->m_VideoTrackOpenLatch.Fail();
      if (reason == EmssTrackCloseReason::kSourceError && !m_Instance->m_ConnectionCancelled.load()) {
        ClLogMessage("The video player of the TV failed during the stream\n");
        if (m_Instance->m_Running.load()) {
          m_Instance->StopConnection(ERROR_VIDEO_PLAYER_FAILED);
        } else {
          m_Instance->m_VideoSourceFailed.store(true);
        }
      }
    });
}

void MoonlightInstance::VideoTrackListener::OnSessionIdChanged(samsung::wasm::SessionId new_session_id) {
  m_Instance->m_MediaOperationEpoch.RunIfActive(
    m_MediaContext,
    [this, new_session_id] {
      const auto message = FormatMediaTrackSessionChanged(
        "VIDEO",
        static_cast<int>(m_Instance->m_VideoSessionId.load()),
        static_cast<int>(new_session_id)
      );
      ClLogMessage("%s\n", message.c_str());
      std::unique_lock<std::mutex> lock(m_Instance->m_Mutex);
      m_Instance->m_VideoSessionId.store(new_session_id);
    });
}

void MoonlightInstance::OnHostHdrModeChanged(bool enabled) {
  SS_HDR_METADATA hdrMetadata;
  if (enabled &&
      m_HdrMetadataEnabled &&
      m_VideoStarted.load() &&
      !m_ConnectionCancelled.load() &&
      (s_VideoFormat & (VIDEO_FORMAT_MASK_H265 | VIDEO_FORMAT_MASK_AV1)) != 0 &&
      LiGetHdrMetadata(&hdrMetadata) &&
      hdrMetadata.maxDisplayLuminance != 0 &&
      hdrMetadata.displayPrimaries[0].x != 0) {
    LiRequestIdrFrame();
  }
}

void MoonlightInstance::DidChangeFocus(bool got_focus) {
  // Request an IDR frame to dump the frame queue that may have
  // built up from the GL pipeline being stalled.
  if (got_focus) {
    LiRequestIdrFrame();
  }
}

// 'Refresh picture' in the Stream Menu: ask the host for a keyframe while the stream runs.
bool MoonlightInstance::RefreshPicture() {
  if (!IsStreamRunning()) {
    return false;
  }
  LiRequestIdrFrame();
  return true;
}

bool MoonlightInstance::InitializeRenderingSurface(int width, int height) {
  return true;
}

bool MoonlightInstance::WaitForMediaStage(const char* stage, OperationLatch& latch) {
  const OperationOutcome outcome = latch.WaitFor(10s, m_ConnectionCancelled);
  if (outcome == OperationOutcome::Success) {
    ClLogMessage("EMSS %s succeeded\n", stage);
    return true;
  }
  if (outcome == OperationOutcome::Timeout) {
    ClLogMessage("EMSS %s timed out after 10 seconds\n", stage);
  } else if (outcome == OperationOutcome::Cancelled) {
    ClLogMessage("EMSS %s cancelled\n", stage);
  } else {
    ClLogMessage("EMSS %s failed\n", stage);
  }
  return false;
}

int MoonlightInstance::MediaSetupFailureCode() const {
  // A stop requested by the user is not a video setup failure, so it keeps the generic error code
  if (m_ConnectionCancelled.load()) {
    return -1;
  }
  return ERROR_VIDEO_SETUP_FAILED;
}

int MoonlightInstance::StartupVidDecSetup(int videoFormat, int width, int height, int redrawRate, void* context, int drFlags) {
  MoonlightInstance* instance = g_Instance;
  if (!instance->m_Source || !instance->m_Source->IsValid()) {
    ClLogMessage("EMSS source is unavailable or invalid during setup\n");
    return -1;
  }

  if (!instance->m_CurrentMediaListeners) {
    ClLogMessage("EMSS callback listeners are unavailable during setup\n");
    return -1;
  }

  const auto sourceListenerResult =
    instance->m_Source->SetListener(&instance->m_CurrentMediaListeners->source);
  if (!sourceListenerResult) {
    ClLogMessage("%s", FormatPlayerSetupRejectedLog("the listener of the media source",
      static_cast<int>(sourceListenerResult.operation_result)).c_str());
    return -1;
  }

  const auto setSourceResult = instance->m_MediaElement.SetSrc(instance->m_Source.get());
  if (!setSourceResult) {
    ClLogMessage("%s", FormatPlayerSetupRejectedLog("the media source of the media element",
      static_cast<int>(setSourceResult.operation_result)).c_str());
    return -1;
  }
  if (!instance->WaitForMediaStage("initial source close", instance->m_InitialSourceCloseLatch)) {
    return instance->MediaSetupFailureCode();
  }

  // The Web Audio backend renders the audio itself in platform/audio.js, so the EMSS audio
  // track is only added when the EMSS backend is selected
  if (g_Instance->m_AudioBackend == AudioBackend::Emss) {
    samsung::wasm::ChannelLayout channelLayout; // Selected audio channel layout from audio config
    switch (CHANNEL_COUNT_FROM_AUDIO_CONFIGURATION(instance->m_AudioConfig)) {
      case 2:
        channelLayout = samsung::wasm::ChannelLayout::kStereo; // Audio Channel: Stereo
        ClLogMessage("Selected channel layout for Stereo audio\n");
        break;
      case 6:
        channelLayout = samsung::wasm::ChannelLayout::k5_1; // Audio Channel: 5.1 Surround Sound
        ClLogMessage("Selected channel layout for 5.1 Surround audio\n");
        break;
      case 8:
        channelLayout = samsung::wasm::ChannelLayout::k7_1; // Audio Channel: 7.1 Surround Sound
        ClLogMessage("Selected channel layout for 7.1 Surround audio\n");
        break;
      default:
        ClLogMessage("Unable to select channel layout from audio configuration\n");
        return -1;
    }

    auto add_track_result = instance->m_Source->AddTrack(
      samsung::wasm::ElementaryAudioTrackConfig {
        "audio/webm; codecs=\"pcm\"", // Audio Codec: Pulse Code Modulation (PCM) Profile
        {}, // Extradata: Empty
        samsung::wasm::DecodingMode::kHardware, // Decoding mode: Hardware
        samsung::wasm::SampleFormat::kS16, // Sample Format: 16-bit signed integer (S16)
        channelLayout, // Channel Layout: Stereo (2-CH), 5.1 Surround (6-CH), 7.1 Surround (8-CH)
        kSampleRate, // Sample Rate: 48 kHz (48000 Hz)
      }
    );
    if (!add_track_result) {
      ClLogMessage("Failed to add EMSS audio track (error %d)\n",
        static_cast<int>(add_track_result.operation_result));
      return -1;
    }
    instance->m_AudioTrack = std::move(*add_track_result);
    const auto audioListenerResult =
      instance->m_AudioTrack.SetListener(&instance->m_CurrentMediaListeners->audio);
    if (!audioListenerResult) {
      ClLogMessage("%s", FormatPlayerSetupRejectedLog("the listener of the audio track",
        static_cast<int>(audioListenerResult.operation_result)).c_str());
      return -1;
    }
  }

  {
    const bool needsLevel52 = ExceedsHevcAv1Level51(width, height, redrawRate);
    std::vector<std::pair<const char*, const char*>> videoProfiles;
    if (videoFormat & VIDEO_FORMAT_H264) {
      if (ExceedsH264Level42(width, height, redrawRate)) {
        videoProfiles.push_back({"video/mp4; codecs=\"avc1.640033\"", "H.264 High Level Profile 5.1"});
      }
      videoProfiles.push_back({"video/mp4; codecs=\"avc1.64002A\"", "H.264 High Level Profile 4.2"});
    } else if (videoFormat & VIDEO_FORMAT_H265) {
      if (needsLevel52) {
        videoProfiles.push_back({"video/mp4; codecs=\"hev1.1.6.L156.B0\"", "HEVC Main Level Profile 5.2"});
      }
      videoProfiles.push_back({"video/mp4; codecs=\"hev1.1.6.L153.B0\"", "HEVC Main Level Profile 5.1"});
    } else if (videoFormat & VIDEO_FORMAT_H265_MAIN10) {
      if (needsLevel52) {
        videoProfiles.push_back({"video/mp4; codecs=\"hev1.2.4.L156.B0\"", "HEVC Main10 Level Profile 5.2"});
      }
      videoProfiles.push_back({"video/mp4; codecs=\"hev1.2.4.L153.B0\"", "HEVC Main10 Level Profile 5.1"});
    } else if (videoFormat & VIDEO_FORMAT_AV1_MAIN8) {
      if (needsLevel52) {
        videoProfiles.push_back({"video/mp4; codecs=\"av01.0.14M.08\"", "AV1 Main Level Profile 5.2"});
      }
      videoProfiles.push_back({"video/mp4; codecs=\"av01.0.13M.08\"", "AV1 Main Level Profile 5.1"});
    } else if (videoFormat & VIDEO_FORMAT_AV1_MAIN10) {
      if (needsLevel52) {
        videoProfiles.push_back({"video/mp4; codecs=\"av01.0.14M.10\"", "AV1 Main10 Level Profile 5.2"});
      }
      videoProfiles.push_back({"video/mp4; codecs=\"av01.0.13M.10\"", "AV1 Main10 Level Profile 5.1"});
    } else {
      ClLogMessage("Failed to select video codec profile (videoFormat=0x%x)\n", videoFormat);
      return -1;
    }

    bool videoTrackAdded = false;
    for (const auto& videoProfile : videoProfiles) {
      ClLogMessage("Video codec profile selected: %s\n", videoProfile.second);
      ClLogMessage("Using mimeType %s\n", videoProfile.first);
      auto add_track_result = instance->m_Source->AddTrack(
        samsung::wasm::ElementaryVideoTrackConfig {
          videoProfile.first, // MIME-type: Selected Video Format
          {}, // Extradata: Empty
          samsung::wasm::DecodingMode::kHardware, // Decoding mode: Hardware
          static_cast<uint32_t>(width), // Video resolution: Width
          static_cast<uint32_t>(height), // Video resolution: Height
          static_cast<uint32_t>(redrawRate), // Framerate: Numerator
          1, // Framerate: Denominator
        }
      );
      if (add_track_result) {
        instance->m_VideoTrack = std::move(*add_track_result);
        const auto videoListenerResult =
          instance->m_VideoTrack.SetListener(&instance->m_CurrentMediaListeners->video);
        if (!videoListenerResult) {
          ClLogMessage("%s", FormatPlayerSetupRejectedLog("the listener of the video track",
            static_cast<int>(videoListenerResult.operation_result)).c_str());
          return -1;
        }
        videoTrackAdded = true;
        break;
      }
      const int err = static_cast<int>(add_track_result.operation_result);
      ClLogMessage("The TV rejected video profile %s (%dx%d at %d FPS, error %d)\n",
        videoProfile.first, width, height, redrawRate, err);
    }
    if (!videoTrackAdded) {
      if (!instance->m_ConnectionCancelled.load()) {
        PostToJs(FormatVideoTrackRejectedMessage(videoFormat, width, height, redrawRate));
      }
      ClLogMessage("The TV rejected the video track (%dx%d at %d FPS)\n", width, height, redrawRate);
      return ERROR_VIDEO_SETUP_FAILED;
    }
  }

  const auto mediaContext = instance->m_StreamMediaContext;
  const auto openResult = instance->m_Source->Open(
    [instance, mediaContext](EmssOperationResult result) {
      instance->m_MediaOperationEpoch.RunIfActive(mediaContext, [instance, result] {
        if (result != EmssOperationResult::kSuccess) {
          ClLogMessage("EMSS source open callback failed (error %d)\n", static_cast<int>(result));
          instance->m_SourceOpenLatch.Fail();
        }
      });
    });
  if (!openResult) {
    ClLogMessage("Failed to start EMSS source open (error %d)\n",
      static_cast<int>(openResult.operation_result));
    instance->m_SourceOpenLatch.Fail();
    return -1;
  }
  if (!instance->WaitForMediaStage("source open", instance->m_SourceOpenLatch)) {
    return instance->MediaSetupFailureCode();
  }

  const auto playResult = instance->m_MediaElement.Play(
    [instance, mediaContext](EmssOperationResult result) {
      instance->m_MediaOperationEpoch.RunIfActive(mediaContext, [instance, result] {
        if (result != EmssOperationResult::kSuccess) {
          ClLogMessage("Media element play callback reported failure (error %d)\n", static_cast<int>(result));
        }
      });
    });
  if (!playResult) {
    ClLogMessage("Failed to start media element playback (error %d)\n",
      static_cast<int>(playResult.operation_result));
    return -1;
  }
  // Some Tizen 9 TVs open both EMSS tracks but never complete Play's callback.
  // Track-open events are the reliable readiness signal on those devices.
  if ((instance->m_AudioBackend == AudioBackend::Emss &&
       !instance->WaitForMediaStage("audio track open", instance->m_AudioTrackOpenLatch)) ||
      !instance->WaitForMediaStage("video track open", instance->m_VideoTrackOpenLatch)) {
    return instance->MediaSetupFailureCode();
  }

  ClLogMessage("Started\n");
  return 0;
}

int MoonlightInstance::VidDecSetup(int videoFormat, int width, int height, int redrawRate, void* context, int drFlags) {
  ClLogMessage("Video decoding setup has started.\n");

  // Tell the user if the host negotiated a fallback codec or dropped 10-bit before trying to add the TV video track
  ReportVideoFormatFallback(g_Instance->m_RequestedVideoFormat, videoFormat, g_Instance->m_HdrModeEnabled);

  // Resize the decode buffer based on initial decode buffer length
  s_DecodeBuffer.resize(INITIAL_DECODE_BUFFER_LEN);

  // Set the video format, video resolution and video frame rate based on the input parameters
  s_VideoFormat = videoFormat;
  s_Width = width;
  s_Height = height;
  s_Framerate = redrawRate;

  // Calculate frame duration from the frame rate
  s_frameDuration = TimeStamp(1.0 / static_cast<double>(redrawRate));

  // Reset timestamp state for the new stream.
  s_TimestampState = {};
  s_AdaptiveSpinWindow = AdaptiveSpinWindow(
    kInitialPacingSpinWindow,
    kMinimumPacingSpinWindow,
    kMaximumPacingSpinWindow,
    kPacingSpinWindowAlpha
  );

  // Every stream starts with an empty window, and holds a frame for three frame intervals at most
  const int64_t frameIntervalUs = static_cast<int64_t>(std::llround(1000000.0 / static_cast<double>(redrawRate)));
  s_PlayoutAnchor = PlayoutAnchor(PlayoutMaxBufferUs(frameIntervalUs), frameIntervalUs);
  s_HasLastFrameTiming = false;

  // Flag indicating whether this is the first frame of video to be decoded
  s_hasFirstFrame = false;
  s_HasSubmittedVideoConfig = false;
  s_HasLastFrameNumber = false;
  s_LastFrameCallbackMs = 0;
  m_LastFrameNumber = 0;
  total_bytes = 0;
  s_FramesDiscardedWhileClosed = 0;
  s_LastClientDroppedFrames = LiGetClientDroppedVideoFrames();
  s_OversizedFrameLogged = false;
  s_HevcHdrMetadataLogged = false;
  s_Av1HdrMetadataLogged = 0;
  s_LastAppendSuccessMs = 0;
  s_RejectedModeFailures = 0;
  s_AnyAppendSucceeded = false;
  s_TerminatingStream.store(false);
  g_Instance->m_VideoSourceFailed.store(false);

  // Set the frame pacing and HDR metadata flags based on instance configuration
  s_FramePacingEnabled = g_Instance->m_FramePacingEnabled;
  s_HdrMetadataEnabled = g_Instance->m_HdrMetadataEnabled;

  {
    std::lock_guard<std::mutex> statsLock(s_VideoStatsMutex);
    s_VideoTrackOpenMs = 0;

    // Preallocate and clear the performance stats string.
    s_StatString.assign(2500, '\0');

    // Clear active window video statistics to start fresh
    memset(&m_ActiveWndVideoStats, 0, sizeof(m_ActiveWndVideoStats));
    for (int i = 0; i < 2; i++) {
      ResetFrameIntervals(s_HostIntervals[i]);
      ResetFrameIntervals(s_PlayerIntervals[i]);
    }
    ResetFrameIntervalClock(s_HostIntervalClock);
    ResetFrameIntervalClock(s_PlayerIntervalClock);
    s_FrameIntervalWindow = 0;
    s_FullStatsWindowsToSkip = 0;

    // Clear last window video statistics from previous session
    memset(&m_LastWndVideoStats, 0, sizeof(m_LastWndVideoStats));

    // Reset global video statistics for new decoding session
    memset(&m_GlobalVideoStats, 0, sizeof(m_GlobalVideoStats));
  }

  // Reset last frame number to prevent massive integer underflow on subsequent streams
  m_LastFrameNumber = 0;

  // Reset the received byte count so the bitrate doesn't include data from a previous stream
  total_bytes = 0;

  // Ensure that StartupVidDecSetup is called every time when VidDecSetup is invoked to reinitialize the media pipeline
  int initVidDec = StartupVidDecSetup(videoFormat, width, height, redrawRate, context, drFlags);

  // Check and handle errors from video decoding configuration and propagating failures
  if (initVidDec != 0) {
    ClLogMessage("Initialization of video decoding configuration failed: %d\n", initVidDec);
    return initVidDec;
  }

  return DR_OK;
}

void MoonlightInstance::VidDecCleanup(void) {
  // Clear the decode buffer
  s_DecodeBuffer.clear();

  // Shrink the decode buffer to fit its contents
  s_DecodeBuffer.shrink_to_fit();
}

int MoonlightInstance::VidDecSubmitDecodeUnit(PDECODE_UNIT decodeUnit) {
  if (g_Instance->m_ConnectionCancelled.load()) {
    return DR_OK;
  }

  // Frames arriving while the TV video track is closed (e.g. app hidden) are not network drops
  if (!g_Instance->m_VideoStarted.load()) {
    if (g_Instance->m_VideoSourceFailed.exchange(false)) {
      s_TerminatingStream.store(true);
      LiTerminateConnectionAsync(ERROR_VIDEO_PLAYER_FAILED);
    }
    if (s_HasLastFrameNumber) {
      std::lock_guard<std::mutex> statsLock(s_VideoStatsMutex);
      if (decodeUnit->frameNumber > m_LastFrameNumber) {
        s_FramesDiscardedWhileClosed += static_cast<uint32_t>(decodeUnit->frameNumber - m_LastFrameNumber);
      }
      m_LastFrameNumber = decodeUnit->frameNumber;
      s_LastClientDroppedFrames = LiGetClientDroppedVideoFrames();
    }
    return DR_OK;
  }
  if (s_TerminatingStream.load()) {
    return DR_OK;
  }
  uint32_t discardedWhileClosed = 0;
  {
    std::lock_guard<std::mutex> statsLock(s_VideoStatsMutex);
    discardedWhileClosed = s_FramesDiscardedWhileClosed;
    s_FramesDiscardedWhileClosed = 0;
  }
  if (discardedWhileClosed != 0) {
    ClLogMessage("Discarded %u frames while the video track was closed\n", discardedWhileClosed);
  }

  const uint64_t callbackTimeMs = LiGetMillis();
  // The same moment in microseconds for the statistics (LiGetMicroseconds() / 1000 equals LiGetMillis()), the epoch of the
  // receive and enqueue times of the decode unit
  const uint64_t callbackTimeUs = LiGetMicroseconds();
  const auto assemblyStart = std::chrono::steady_clock::now();

  // Optional HDR10 static metadata injection into HEVC/AV1 keyframes when enabled and provided by host
  SS_HDR_METADATA hdrMetadata;
  const bool hevcStream = (s_VideoFormat & VIDEO_FORMAT_MASK_H265) != 0;
  const bool av1Stream = (s_VideoFormat & VIDEO_FORMAT_MASK_AV1) != 0;
  bool insertHdrMetadata = s_HdrMetadataEnabled &&
    decodeUnit->frameType == FRAME_TYPE_IDR &&
    (hevcStream || av1Stream) &&
    LiGetHdrMetadata(&hdrMetadata) &&
    hdrMetadata.maxDisplayLuminance != 0 &&
    hdrMetadata.displayPrimaries[0].x != 0;

  uint64_t requiredLength = static_cast<uint64_t>(decodeUnit->fullLength);
  if (decodeUnit->frameType == FRAME_TYPE_IDR) {
    requiredLength += MAX_SPS_EXTRA_SIZE + MAX_HDR_METADATA_SEI_SIZE;
  }
  if (requiredLength > MAX_DECODE_BUFFER_LEN) {
    if (!s_OversizedFrameLogged) {
      s_OversizedFrameLogged = true;
      ClLogMessage("Dropped a video frame of %u bytes, more than the decode buffer takes (%u bytes)\n",
        static_cast<unsigned>(decodeUnit->fullLength), static_cast<unsigned>(MAX_DECODE_BUFFER_LEN));
    }
    return DR_NEED_IDR;
  }

  const unsigned int totalLength = static_cast<unsigned int>(requiredLength);
  if (totalLength > s_DecodeBuffer.size()) {
    if (totalLength > s_DecodeBuffer.capacity()) {
      const size_t reserveSize = CalculateDecodeBufferReserve(
        s_DecodeBuffer.capacity(), totalLength, MAX_DECODE_BUFFER_LEN);
      if (reserveSize == 0) {
        return DR_NEED_IDR;
      }
      s_DecodeBuffer.reserve(reserveSize);
    }
    s_DecodeBuffer.resize(totalLength);
  }

  PLENTRY entry = decodeUnit->bufferList;
  unsigned int offset = 0;
  while (entry != NULL) {
    if (insertHdrMetadata && hevcStream && entry->bufferType == BUFFER_TYPE_PICDATA) {
      const size_t seiBytes = WriteHevcHdrMetadataSei(
        &s_DecodeBuffer[offset], hdrMetadata, s_DecodeBuffer.size() - offset);
      offset += static_cast<unsigned int>(seiBytes);
      insertHdrMetadata = false;
      if (seiBytes > 0 && !s_HevcHdrMetadataLogged) {
        s_HevcHdrMetadataLogged = true;
        ClLogMessage("HDR static metadata: inserted into HEVC keyframes (peak %u nits, MaxCLL %u, MaxFALL %u)\n",
          hdrMetadata.maxDisplayLuminance, hdrMetadata.maxContentLightLevel,
          hdrMetadata.maxFrameAverageLightLevel);
      }
    }
    if (static_cast<size_t>(entry->length) > s_DecodeBuffer.size() - offset) {
      return DR_NEED_IDR;
    }
    memcpy(&s_DecodeBuffer[offset], entry->data, entry->length);
    offset += entry->length;
    entry = entry->next;
  }

  if (insertHdrMetadata && av1Stream && (s_DecodeBuffer.size() - offset) >= kAv1HdrMetadataMaxSize) {
    size_t length = offset;
    const Av1HdrMetadataResult result = InsertAv1HdrMetadata(s_DecodeBuffer.data(), length, hdrMetadata);
    offset = static_cast<unsigned int>(length);
    const unsigned resultBit = 1u << static_cast<unsigned>(result);
    if ((s_Av1HdrMetadataLogged & resultBit) == 0) {
      s_Av1HdrMetadataLogged |= resultBit;
      if (result == Av1HdrMetadataResult::kInserted) {
        ClLogMessage("HDR static metadata: inserted into AV1 keyframes (peak %u nits, MaxCLL %u, MaxFALL %u)\n",
          hdrMetadata.maxDisplayLuminance, hdrMetadata.maxContentLightLevel,
          hdrMetadata.maxFrameAverageLightLevel);
      } else if (result == Av1HdrMetadataResult::kAlreadyPresent) {
        ClLogMessage("HDR static metadata: the host already sends it in AV1 keyframes, nothing added\n");
      } else {
        ClLogMessage("HDR static metadata: an AV1 keyframe without a readable sequence header, nothing added\n");
      }
    }
  }
  const auto assemblyEnd = std::chrono::steady_clock::now();

  VideoTimestampState candidateTimestampState = s_TimestampState;
  const VideoTimestampUpdate timestampUpdate = UpdatePresentationTimestamp(
    decodeUnit->presentationTimeMs,
    candidateTimestampState,
    kPacingDiscontinuityThresholdMs
  );
  const double packetPtsSeconds = timestampUpdate.seconds;
  const TimeStamp packetPts(packetPtsSeconds);

  AdaptiveSpinWindow candidateAdaptiveSpinWindow = s_AdaptiveSpinWindow;
  PlayoutAnchor candidatePlayoutAnchor = s_PlayoutAnchor;
  auto candidateFirstAppend = std::chrono::steady_clock::time_point();
  const auto pacingStart = std::chrono::steady_clock::now();
  // When the frame arrived, minus its timestamp: the offset that the anchor of the pacing follows. The arrival is the time that the
  // receiver put the frame in the queue, not the time that this thread took it out: a frame waits in the queue behind the one that the
  // pacing holds, and counted as lateness of the network that wait raised the hold, which made the next frames wait longer.
  const int64_t packetPtsUs = static_cast<int64_t>(std::llround(packetPtsSeconds * 1000000.0));
  const int64_t queueDelayUs = callbackTimeMs >= decodeUnit->enqueueTimeMs
    ? static_cast<int64_t>(callbackTimeMs - decodeUnit->enqueueTimeMs) * 1000
    : 0;
  const int64_t arrivalUs = std::chrono::duration_cast<std::chrono::microseconds>(assemblyStart.time_since_epoch()).count() - queueDelayUs;
  const int64_t arrivalOffsetUs = arrivalUs - packetPtsUs;
  const bool newTimeline = !s_hasFirstFrame || timestampUpdate.resetPacing;
  if (newTimeline) {
    candidatePlayoutAnchor.Reset();
  }

  if (s_FramePacingEnabled) {
    // A frame that follows another one also says how far apart the two are, by their timestamps and by their arrival: that tells the
    // frames that the host repeats and the frames that waited behind a late one from the frames that measure the jitter
    const int64_t anchorOffsetUs = newTimeline || !s_HasLastFrameTiming
      ? candidatePlayoutAnchor.Observe(arrivalOffsetUs)
      : candidatePlayoutAnchor.Observe(arrivalOffsetUs, packetPtsUs - s_LastFramePtsUs, arrivalUs - s_LastFrameArrivalUs);
    candidateFirstAppend = std::chrono::steady_clock::time_point(
      std::chrono::duration_cast<std::chrono::steady_clock::duration>(std::chrono::microseconds(anchorOffsetUs)));
    const auto targetTime = candidateFirstAppend
      + std::chrono::duration_cast<std::chrono::steady_clock::duration>(
          std::chrono::duration<double>(packetPtsSeconds))
      - std::chrono::duration_cast<std::chrono::steady_clock::duration>(kFrameTimeMargin);

    while (!g_Instance->m_ConnectionCancelled.load()) {
      const auto now = std::chrono::steady_clock::now();
      const auto remaining = std::chrono::duration_cast<std::chrono::microseconds>(targetTime - now);
      const auto spinWindow = candidateAdaptiveSpinWindow.value();
      if (remaining <= spinWindow) {
        break;
      }

      const auto sleepDuration = std::min(
        remaining - spinWindow,
        std::chrono::duration_cast<std::chrono::microseconds>(2ms)
      );
      const auto sleepStart = std::chrono::steady_clock::now();
      std::this_thread::sleep_for(sleepDuration);
      const auto sleepEnd = std::chrono::steady_clock::now();
      const auto expectedWake = sleepStart
        + std::chrono::duration_cast<std::chrono::steady_clock::duration>(sleepDuration);
      const auto overshoot = std::chrono::duration_cast<std::chrono::microseconds>(
        sleepEnd - expectedWake
      );
      candidateAdaptiveSpinWindow.ObserveOvershoot(std::max(
        overshoot,
        std::chrono::microseconds::zero()
      ));
    }

    const auto spinWindow = candidateAdaptiveSpinWindow.value();
    const auto spinStart = std::chrono::steady_clock::now();
    while (!g_Instance->m_ConnectionCancelled.load()
        && std::chrono::steady_clock::now() < targetTime) {
      if (std::chrono::steady_clock::now() - spinStart > spinWindow) {
        std::this_thread::yield();
      }
    }
  }
  if (g_Instance->m_ConnectionCancelled.load()) {
    return DR_OK;
  }
  const auto pacingEnd = std::chrono::steady_clock::now();

  std::unique_lock<std::mutex> statsLock(s_VideoStatsMutex);
  bool postStats = false;
  std::string statMessage;
  char windowLine[400];
  windowLine[0] = 0;

  if (m_ActiveWndVideoStats.measurementStartTimestamp == 0) {
    m_ActiveWndVideoStats.measurementStartTimestamp = callbackTimeMs;
  }
  if (s_LastFrameCallbackMs != 0 && callbackTimeMs > s_LastFrameCallbackMs) {
    m_ActiveWndVideoStats.maxFrameGapMs = MAX(
      m_ActiveWndVideoStats.maxFrameGapMs,
      static_cast<uint32_t>(callbackTimeMs - s_LastFrameCallbackMs)
    );
  }
  s_LastFrameCallbackMs = callbackTimeMs;
  const uint32_t clientDropsTotal = LiGetClientDroppedVideoFrames();
  const uint32_t newClientDrops = clientDropsTotal - s_LastClientDroppedFrames;
  s_LastClientDroppedFrames = clientDropsTotal;
  if (s_HasLastFrameNumber && decodeUnit->frameNumber > m_LastFrameNumber + 1) {
    const uint32_t droppedFrames = static_cast<uint32_t>(decodeUnit->frameNumber - (m_LastFrameNumber + 1));
    const uint32_t networkDrops = droppedFrames > newClientDrops ? droppedFrames - newClientDrops : 0;
    m_ActiveWndVideoStats.networkDroppedFrames += networkDrops;
    m_ActiveWndVideoStats.totalFrames += droppedFrames;
  }
  m_LastFrameNumber = decodeUnit->frameNumber;
  s_HasLastFrameNumber = true;

  // Update min host processing latency if a valid value was provided
  if (decodeUnit->frameHostProcessingLatency != 0) {
    // Take the minimum of current min latency and new latency
    if (m_ActiveWndVideoStats.minHostProcessingLatency != 0) {
      m_ActiveWndVideoStats.minHostProcessingLatency = MIN(m_ActiveWndVideoStats.minHostProcessingLatency, decodeUnit->frameHostProcessingLatency);
    } else {
      m_ActiveWndVideoStats.minHostProcessingLatency = decodeUnit->frameHostProcessingLatency;
    }
    // Count how many frames included host processing latency data
    m_ActiveWndVideoStats.framesWithHostProcessingLatency += 1;
  }

  // Update max and total host processing latency
  m_ActiveWndVideoStats.maxHostProcessingLatency = MAX(m_ActiveWndVideoStats.maxHostProcessingLatency, decodeUnit->frameHostProcessingLatency);
  m_ActiveWndVideoStats.totalHostProcessingLatency += decodeUnit->frameHostProcessingLatency;

  m_ActiveWndVideoStats.receivedFrames++;
  m_ActiveWndVideoStats.totalFrames++;
  if (callbackTimeUs >= decodeUnit->enqueueTimeUs) {
    m_ActiveWndVideoStats.totalQueueTimeUs += callbackTimeUs - decodeUnit->enqueueTimeUs;
  }
  if (decodeUnit->enqueueTimeUs >= decodeUnit->receiveTimeUs) {
    const uint64_t receiveTimeUs = decodeUnit->enqueueTimeUs - decodeUnit->receiveTimeUs;
    m_ActiveWndVideoStats.totalReceiveTimeUs += receiveTimeUs;
    m_ActiveWndVideoStats.maxReceiveTimeUs = MAX(m_ActiveWndVideoStats.maxReceiveTimeUs, receiveTimeUs);
  }
  if (decodeUnit->arrivalBytes > 0) {
    m_ActiveWndVideoStats.totalArrivalTimeUs += decodeUnit->arrivalTimeUs;
    m_ActiveWndVideoStats.totalArrivalBytes += decodeUnit->arrivalBytes;
    m_ActiveWndVideoStats.arrivalFrames++;
  }
  // A frame that repeats the one before carries no host processing latency and no new image: it is not a frame of the host
  if (decodeUnit->frameHostProcessingLatency != 0) {
    RecordHostFrameInterval(s_HostIntervalClock, s_HostIntervals[s_FrameIntervalWindow], decodeUnit->presentationTimeMs,
                            decodeUnit->frameNumber);
  }
  m_ActiveWndVideoStats.totalAssemblyTimeUs += std::chrono::duration_cast<std::chrono::microseconds>(
    assemblyEnd - assemblyStart
  ).count();
  const uint64_t pacerTimeUs = std::chrono::duration_cast<std::chrono::microseconds>(
    pacingEnd - pacingStart
  ).count();
  m_ActiveWndVideoStats.totalPacerTimeUs += pacerTimeUs;
  m_ActiveWndVideoStats.maxPacerTimeUs = MAX(m_ActiveWndVideoStats.maxPacerTimeUs, pacerTimeUs);
  // How far behind the best case the pacing holds the frames now (nothing without pacing)
  m_ActiveWndVideoStats.maxPlayoutBufferUs = MAX(
    m_ActiveWndVideoStats.maxPlayoutBufferUs,
    s_FramePacingEnabled ? static_cast<uint32_t>(candidatePlayoutAnchor.BufferUs()) : 0u
  );
  total_bytes += decodeUnit->fullLength;

  const bool includeVideoConfig = !s_HasSubmittedVideoConfig
    && decodeUnit->frameType == FRAME_TYPE_IDR;
  samsung::wasm::ElementaryMediaPacket pkt {
    packetPts, // presentation timestamp
    packetPts, // decoding timestamp
    s_frameDuration, // packet duration
    decodeUnit->frameType == FRAME_TYPE_IDR, // packet of frame type
    offset, // packet size
    s_DecodeBuffer.data(), // pointer to packet payload
    includeVideoConfig ? s_Width : 0,
    includeVideoConfig ? s_Height : 0,
    includeVideoConfig ? s_Framerate : 0,
    includeVideoConfig ? 1u : 0u,
    g_Instance->m_VideoSessionId.load() // session identifier
  };

  // Release s_VideoStatsMutex before AppendPacket and any buffer-full retry wait so OnTrackOpen (which locks
  // s_VideoStatsMutex under m_MediaOperationEpoch) cannot AB-BA deadlock and TogglePerformanceStats() does not stall.
  statsLock.unlock();

  const auto submitStart = std::chrono::steady_clock::now();
  auto submitEnd = submitStart;
  int appendResultCode = static_cast<int>(samsung::wasm::OperationResult::kSuccess);
  const PacingCommitOutcome pacingCommitOutcome = AppendAndCommitPacingState(
    g_Instance->m_ConnectionCancelled,
    [&] {
      if (decodeUnit->frameType == FRAME_TYPE_IDR) {
        ClLogMessage(
          "VideoRenderer IDR append start frame=%d ptsMs=%.3f session=%d\n",
          decodeUnit->frameNumber,
          packetPtsSeconds * 1000.0,
          static_cast<int>(g_Instance->m_VideoSessionId.load())
        );
      }
      auto appendResult = g_Instance->m_VideoTrack.AppendPacket(pkt);
      appendResultCode = static_cast<int>(appendResult.operation_result);
      // Retry when the TV player's input buffer is transiently full instead of resetting the pipeline immediately
      if (appendResultCode == kAppendResultBufferFull) {
        const uint32_t retryBudgetMs = std::min<uint32_t>(
          50u,
          std::max<uint32_t>(kAppendBufferFullMinRetryMs, 1000u / std::max<uint32_t>(1u, s_Framerate))
        );
        const uint64_t deadline = LiGetMillis() + retryBudgetMs;
        while (appendResultCode == kAppendResultBufferFull &&
               g_Instance->m_VideoStarted.load() &&
               !g_Instance->m_ConnectionCancelled.load() &&
               LiGetMillis() < deadline) {
          usleep(1000);
          appendResult = g_Instance->m_VideoTrack.AppendPacket(pkt);
          appendResultCode = static_cast<int>(appendResult.operation_result);
        }
      }
      submitEnd = std::chrono::steady_clock::now();
      if (decodeUnit->frameType == FRAME_TYPE_IDR) {
        ClLogMessage(
          "VideoRenderer IDR append returned frame=%d success=%d result=%d durationUs=%llu\n",
          decodeUnit->frameNumber,
          static_cast<bool>(appendResult) ? 1 : 0,
          appendResultCode,
          static_cast<unsigned long long>(
            std::chrono::duration_cast<std::chrono::microseconds>(
              submitEnd - submitStart
            ).count()
          )
        );
      }
      return static_cast<bool>(appendResult);
    },
    [&] {
      std::lock_guard<std::mutex> commitLock(s_VideoStatsMutex);
      s_TimestampState = candidateTimestampState;
      s_AdaptiveSpinWindow = candidateAdaptiveSpinWindow;
      s_PlayoutAnchor = candidatePlayoutAnchor;
      s_LastFramePtsUs = packetPtsUs;
      s_LastFrameArrivalUs = arrivalUs;
      s_HasLastFrameTiming = true;
      if (!s_hasFirstFrame) {
        s_hasFirstFrame = true;
      }
      if (includeVideoConfig) {
        s_HasSubmittedVideoConfig = true;
      }
      s_LastAppendSuccessMs = LiGetMillis();
      RecordPlayerFrameInterval(s_PlayerIntervalClock, s_PlayerIntervals[s_FrameIntervalWindow], LiGetMicroseconds());
      s_RejectedModeFailures = 0;
      s_AnyAppendSucceeded = true;
      m_ActiveWndVideoStats.submittedFrames++;
      const uint64_t submitTimeUs = std::chrono::duration_cast<std::chrono::microseconds>(
        submitEnd - submitStart
      ).count();
      m_ActiveWndVideoStats.totalSubmitTimeUs += submitTimeUs;
      m_ActiveWndVideoStats.maxSubmitTimeUs = MAX(m_ActiveWndVideoStats.maxSubmitTimeUs, submitTimeUs);
    }
  );
  statsLock.lock();
  if (pacingCommitOutcome == PacingCommitOutcome::AppendFailed) {
    ClLogMessage("Append video packet failed (error %d)\n", appendResultCode);
    if (IsRejectedModeResult(appendResultCode)) {
      s_RejectedModeFailures++;
      const uint64_t nowMs = LiGetMillis();
      const uint64_t lastProgressMs = std::max(s_LastAppendSuccessMs, s_VideoTrackOpenMs);
      if (s_RejectedModeFailures >= kRejectedModeMinFailures &&
          nowMs >= lastProgressMs &&
          nowMs - lastProgressMs >= kRejectedModeTimeoutMs) {
        ClLogMessage("The video player of the TV keeps rejecting the stream (error %d), ending it\n", appendResultCode);
        s_TerminatingStream.store(true);
        const int terminateCode = s_AnyAppendSucceeded ? ERROR_VIDEO_PLAYER_FAILED : ERROR_VIDEO_SETUP_FAILED;
        statsLock.unlock();
        LiTerminateConnectionAsync(terminateCode);
        return DR_OK;
      }
    }
    return DR_NEED_IDR;
  }
  if (pacingCommitOutcome == PacingCommitOutcome::Cancelled) {
    return DR_OK;
  }
  const uint64_t nowMs = LiGetMillis();
  const uint64_t windowDurationMs = nowMs - m_ActiveWndVideoStats.measurementStartTimestamp;
  if (windowDurationMs > 1000) {
    const float bitrateMbps = static_cast<float>(total_bytes * 8.0 / (windowDurationMs * 1000.0));
    const int statsLevel = g_Instance->m_PerformanceStatsLevel.load();
    // Called at every window so that a switch to the full statistics starts counting from its first window
    const bool fullStatsDue = IsFullStatsWindowDue(statsLevel, s_FullStatsWindowsToSkip);
    if (statsLevel != kPerformanceStatsOff) {
      VIDEO_STATS lastTwoWndStats = {};
      lastTwoWndStats.receivedBitrate = bitrateMbps;
      AddVideoStats(m_LastWndVideoStats, lastTwoWndStats);
      AddVideoStats(m_ActiveWndVideoStats, lastTwoWndStats);
      if (statsLevel == kPerformanceStatsCompact) {
        char compactMessage[320];
        if (FormatCompactVideoStatsMessage(lastTwoWndStats, compactMessage, sizeof(compactMessage)) > 0) {
          statMessage = compactMessage;
          postStats = true;
        }
      } else if (fullStatsDue) {
        FormatVideoStats(lastTwoWndStats, s_StatString.data(), s_StatString.length());
        StatsGraphPoint point = {};
        point.rttMs = lastTwoWndStats.lastRtt;
        point.networkDroppedFrames = lastTwoWndStats.networkDroppedFrames;
        statMessage = FormatFullStatsMessage(point, s_StatString.data());
        postStats = true;
        std::fill(s_StatString.begin(), s_StatString.end(), 0);
      }
    }
    {
      // The record of the window, for the diagnostic log. Its fields are key=value so that it can be parsed, like the audio one
      const uint64_t received = std::max<uint64_t>(1, m_ActiveWndVideoStats.receivedFrames);
      const uint64_t submitted = std::max<uint64_t>(1, m_ActiveWndVideoStats.submittedFrames);
      snprintf(
        windowLine, sizeof(windowLine),
        "VideoPipelineStats windowMs=%llu received=%u submitted=%u networkDropped=%u "
        "avgQueueUs=%llu avgAssemblyUs=%llu avgPacerUs=%llu maxPacerUs=%llu avgSubmitUs=%llu maxSubmitUs=%llu "
        "maxFrameGapMs=%u playoutBufferMs=%.1f bitrateMbps=%.1f\n",
        static_cast<unsigned long long>(windowDurationMs),
        m_ActiveWndVideoStats.receivedFrames,
        m_ActiveWndVideoStats.submittedFrames,
        m_ActiveWndVideoStats.networkDroppedFrames,
        static_cast<unsigned long long>(m_ActiveWndVideoStats.totalQueueTimeUs / received),
        static_cast<unsigned long long>(m_ActiveWndVideoStats.totalAssemblyTimeUs / received),
        static_cast<unsigned long long>(m_ActiveWndVideoStats.totalPacerTimeUs / received),
        static_cast<unsigned long long>(m_ActiveWndVideoStats.maxPacerTimeUs),
        static_cast<unsigned long long>(m_ActiveWndVideoStats.totalSubmitTimeUs / submitted),
        static_cast<unsigned long long>(m_ActiveWndVideoStats.maxSubmitTimeUs),
        m_ActiveWndVideoStats.maxFrameGapMs,
        static_cast<double>(m_ActiveWndVideoStats.maxPlayoutBufferUs) / 1000.0,
        static_cast<double>(bitrateMbps)
      );
    }
    AddVideoStats(m_ActiveWndVideoStats, m_GlobalVideoStats);
    // The next window of frame intervals starts empty; the one that ended stays for the summary of the next message
    s_FrameIntervalWindow ^= 1;
    ResetFrameIntervals(s_HostIntervals[s_FrameIntervalWindow]);
    ResetFrameIntervals(s_PlayerIntervals[s_FrameIntervalWindow]);
    memcpy(&m_LastWndVideoStats, &m_ActiveWndVideoStats, sizeof(m_ActiveWndVideoStats));
    memset(&m_ActiveWndVideoStats, 0, sizeof(m_ActiveWndVideoStats));
    m_ActiveWndVideoStats.measurementStartTimestamp = nowMs;
    total_bytes = 0;
  }

  statsLock.unlock();
  if (windowLine[0] != 0) {
    ClLogMessage("%s", windowLine);
  }
  if (postStats) {
    // The overlay is drawn by the page when it gets to it: this thread, which feeds the decoder, does not wait for that. The text is
    // copied, because it is read after this function has returned; the one who reads it frees it.
    char* statCopy = strdup(statMessage.c_str());
    if (statCopy != nullptr) {
      emscripten_async_run_in_main_runtime_thread(
        EM_FUNC_SIG_VI, MoonlightInstance::DeliverStatMessage, reinterpret_cast<int>(statCopy));
    }
  }

  return DR_OK;
}

void MoonlightInstance::AddVideoStats(VIDEO_STATS& src, VIDEO_STATS& dst) {
  // Accumulate video stats from src into dst for aggregated metrics
  dst.receivedFrames += src.receivedFrames;
  dst.submittedFrames += src.submittedFrames;
  dst.totalFrames += src.totalFrames;
  dst.networkDroppedFrames += src.networkDroppedFrames;
  dst.totalQueueTimeUs += src.totalQueueTimeUs;
  dst.totalAssemblyTimeUs += src.totalAssemblyTimeUs;
  dst.totalPacerTimeUs += src.totalPacerTimeUs;
  dst.totalSubmitTimeUs += src.totalSubmitTimeUs;
  dst.maxPacerTimeUs = MAX(dst.maxPacerTimeUs, src.maxPacerTimeUs);
  dst.maxSubmitTimeUs = MAX(dst.maxSubmitTimeUs, src.maxSubmitTimeUs);
  dst.maxFrameGapMs = MAX(dst.maxFrameGapMs, src.maxFrameGapMs);
  dst.maxPlayoutBufferUs = MAX(dst.maxPlayoutBufferUs, src.maxPlayoutBufferUs);
  dst.totalReceiveTimeUs += src.totalReceiveTimeUs;
  dst.maxReceiveTimeUs = MAX(dst.maxReceiveTimeUs, src.maxReceiveTimeUs);
  dst.totalArrivalTimeUs += src.totalArrivalTimeUs;
  dst.totalArrivalBytes += src.totalArrivalBytes;
  dst.arrivalFrames += src.arrivalFrames;

  // Update minimum host processing latency if it's not set or if the source has a valid smaller value
  if (dst.minHostProcessingLatency == 0) {
    dst.minHostProcessingLatency = src.minHostProcessingLatency;
  } else if (src.minHostProcessingLatency != 0) {
    dst.minHostProcessingLatency = MIN(dst.minHostProcessingLatency, src.minHostProcessingLatency);
  }

  // Update the maximum host processing latency if the current source value is higher
  dst.maxHostProcessingLatency = MAX(dst.maxHostProcessingLatency, src.maxHostProcessingLatency);
  dst.totalHostProcessingLatency += src.totalHostProcessingLatency;
  dst.framesWithHostProcessingLatency += src.framesWithHostProcessingLatency;

  // Attempt to retrieve the latest estimated RTT and variance
  if (!LiGetEstimatedRttInfo(&dst.lastRtt, &dst.lastRttVariance)) {
    // Set RTTs to 0 if unavailable
    dst.lastRtt = 0;
    dst.lastRttVariance = 0;
  } else {
    // Our logic to determine if RTT is valid depends on us never
    // getting an RTT of 0. ENet currently ensures RTTs are >= 1.
    assert(dst.lastRtt > 0);
  }

  // Get the current time in milliseconds
  auto now = LiGetMillis();

  // Initialize the measurement start point if this is the first video stat window
  if (!dst.measurementStartTimestamp) {
    dst.measurementStartTimestamp = src.measurementStartTimestamp;
  }

  // Ensure the global measurement timestamp has already started first
  assert(dst.measurementStartTimestamp <= src.measurementStartTimestamp);

  const uint64_t elapsedMs = now - dst.measurementStartTimestamp;
  if (elapsedMs > 0) {
    const float elapsedSeconds = static_cast<float>(elapsedMs) / 1000.0f;
    dst.totalFps = static_cast<float>(dst.totalFrames) / elapsedSeconds;
    dst.receivedFps = static_cast<float>(dst.receivedFrames) / elapsedSeconds;
    dst.submittedFps = static_cast<float>(dst.submittedFrames) / elapsedSeconds;
  }
}

// Write the message of the compact statistics line for the figures of the last two stats windows. The front end builds
// the line from the figures (compact_stats.hpp), so none of the text is translated here. Returns the length of the message.
static int FormatCompactVideoStatsMessage(const VIDEO_STATS& stats, char* output, size_t length) {
  CompactVideoStats compact = {};
  compact.width = static_cast<uint32_t>(s_Width);
  compact.height = static_cast<uint32_t>(s_Height);
  compact.fps = s_Framerate;
  compact.tenBit = (s_VideoFormat & VIDEO_FORMAT_MASK_10BIT) != 0;
  compact.hdr = compact.tenBit && LiGetCurrentHostDisplayHdrMode();
  if ((s_VideoFormat & VIDEO_FORMAT_MASK_H265) != 0) {
    compact.codec = "HEVC";
  } else if ((s_VideoFormat & VIDEO_FORMAT_MASK_AV1) != 0) {
    compact.codec = "AV1";
  } else {
    compact.codec = "H.264";
  }
  compact.renderedFps = stats.submittedFps;
  compact.bitrateMbps = stats.receivedBitrate;
  compact.rttMs = stats.lastRtt;
  compact.networkDropPercent = stats.totalFrames != 0
    ? static_cast<float>(stats.networkDroppedFrames) / stats.totalFrames * 100.0f
    : -1.0f;
  compact.waitPacingMs = stats.receivedFrames != 0
    ? static_cast<float>(static_cast<double>(stats.totalQueueTimeUs + stats.totalPacerTimeUs) / stats.receivedFrames / 1000.0)
    : -1.0f;
  return FormatCompactStatsMessage(compact, output, length);
}

void MoonlightInstance::FormatVideoStats(VIDEO_STATS& stats, char* output, int length) {
  int ret;
  int offset = 0;
  const char* codecString;

  if (output == nullptr || length <= 0) {
    return;
  }

  // Start with an empty string
  output[offset] = 0;

  // Determine the video format being used and assign a readable string
  switch (s_VideoFormat) {
    case VIDEO_FORMAT_H264: // H.264 codec
      codecString = "H.264";
      break;
    case VIDEO_FORMAT_H265: // HEVC codec
      codecString = "HEVC";
      break;
    case VIDEO_FORMAT_H265_MAIN10: // HEVC Main10 codec
      if (LiGetCurrentHostDisplayHdrMode()) {
        codecString = "HEVC 10-bit HDR";
      } else {
        codecString = "HEVC 10-bit SDR";
      }
      break;
    case VIDEO_FORMAT_AV1_MAIN8: // AV1 codec
      codecString = "AV1";
      break;
    case VIDEO_FORMAT_AV1_MAIN10: // AV1 Main10 codec
      if (LiGetCurrentHostDisplayHdrMode()) {
        codecString = "AV1 10-bit HDR";
      } else {
        codecString = "AV1 10-bit SDR";
      }
      break;
    default: // Unknown codec
      assert(false);
      codecString = "UNKNOWN";
      break;
  }

  // If there is a meaningful received frame rate, print basic stream info
  if (stats.receivedFps > 0) {
    if (codecString != nullptr) {
      // Print video resolution, frame rate, and codec name
      ret = snprintf(
        &output[offset], length - offset,
        "Video stream: %dx%d %.2f FPS (Codec: %s)\n",
        s_Width, s_Height, stats.totalFps, codecString
      );
      // Abort if string formatting failed or buffer overflowed
      if (ret < 0 || ret >= length - offset) {
        assert(false);
        return;
      }
      offset += ret;
    }

    // Print frame rates for stages that are observable before the asynchronous decoder.
    ret = snprintf(
      &output[offset], length - offset,
      "Incoming frame rate from network: %.2f FPS\n"
      "Packet submission rate: %.2f FPS\n"
      "Incoming bitrate from network: %.2f Mbps\n",
      stats.receivedFps, stats.submittedFps, stats.receivedBitrate
    );
    // Abort if string formatting failed or buffer overflowed
    if (ret < 0 || ret >= length - offset) {
      assert(false);
      return;
    }
    offset += ret;
  }

  // Only display host processing latency if latency data exists
  if (stats.framesWithHostProcessingLatency > 0) {
    // Print min, max, and average host processing latency in milliseconds
    ret = snprintf(
      &output[offset], length - offset,
      "Host processing latency min/max/average: %.1f/%.1f/%.1f ms\n",
      (float)stats.minHostProcessingLatency / 10, (float)stats.maxHostProcessingLatency / 10,
      (float)stats.totalHostProcessingLatency / 10 / stats.framesWithHostProcessingLatency
    );
    // Abort if string formatting failed or buffer overflowed
    if (ret < 0 || ret >= length - offset) {
      assert(false);
      return;
    }
    offset += ret;
  }

  // Show remaining statistics only if packets were received and submitted.
  if (stats.receivedFrames != 0 && stats.submittedFrames != 0) {
    char rttString[32];
    // Format the round-trip time string
    if (stats.lastRtt != 0) {
      // Print the last RTT including variance in milliseconds
      snprintf(
        rttString, sizeof(rttString),
        "%u ms (variance: %u ms)",
        stats.lastRtt, stats.lastRttVariance
      );
    } else {
      // Otherwise, print as "N/A" if RTT is unavailable
      snprintf(rttString, sizeof(rttString), "N/A");
    }

    const float networkDropRate = stats.totalFrames != 0
      ? static_cast<float>(stats.networkDroppedFrames) / stats.totalFrames * 100.0f
      : 0.0f;
    ret = snprintf(
      &output[offset], length - offset,
      "Frames dropped by your network connection: %.2f%%\n"
      "Average network latency: %s\n"
      "Average packet queue delay: %.3f ms\n"
      "Average packet assembly time: %.3f ms\n"
      "Average frame pacing delay: %.3f ms\n"
      "Average packet submission time: %.3f ms\n",
      networkDropRate,
      rttString,
      static_cast<double>(stats.totalQueueTimeUs) / stats.receivedFrames / 1000.0,
      static_cast<double>(stats.totalAssemblyTimeUs) / stats.receivedFrames / 1000.0,
      static_cast<double>(stats.totalPacerTimeUs) / stats.receivedFrames / 1000.0,
      static_cast<double>(stats.totalSubmitTimeUs) / stats.submittedFrames / 1000.0
    );
    // Abort if string formatting failed or buffer overflowed
    if (ret < 0 || ret >= length - offset) {
      assert(false);
      return;
    }
    offset += ret;

    // What a frame cost in the stages before the player, to the microsecond, and how fast its packets came in
    ret = snprintf(
      &output[offset], length - offset,
      "Average frame receive time: %.3f ms\n"
      "Longest frame receive time: %.3f ms\n"
      "Longest frame pacing delay: %.3f ms\n"
      "Longest packet submission time: %.3f ms\n"
      "Longest gap between frames: %u ms\n",
      static_cast<double>(stats.totalReceiveTimeUs) / stats.receivedFrames / 1000.0,
      static_cast<double>(stats.maxReceiveTimeUs) / 1000.0,
      static_cast<double>(stats.maxPacerTimeUs) / 1000.0,
      static_cast<double>(stats.maxSubmitTimeUs) / 1000.0,
      stats.maxFrameGapMs
    );
    if (ret < 0 || ret >= length - offset) {
      output[offset] = 0;
      return;
    }
    offset += ret;
    // Bits per microsecond are Mbps. Frames of a single packet per block carry no such figures.
    if (stats.arrivalFrames > 0 && stats.totalArrivalTimeUs > 0) {
      ret = snprintf(
        &output[offset], length - offset,
        "Frames arrive at: %.0f Mbps\n",
        static_cast<double>(stats.totalArrivalBytes) * 8.0 / static_cast<double>(stats.totalArrivalTimeUs)
      );
      if (ret < 0 || ret >= length - offset) {
        output[offset] = 0;
        return;
      }
      offset += ret;
    }
  }

  // How evenly the frames left the host and reached the player of the TV, over the same two windows
  if (s_Framerate != 0) {
    const uint32_t frameUs = static_cast<uint32_t>(1000000u / s_Framerate);
    const int previousWindow = s_FrameIntervalWindow ^ 1;
    const FrameIntervalSummary hostIntervals = SummarizeFrameIntervals(
      s_HostIntervals[previousWindow], s_HostIntervals[s_FrameIntervalWindow], frameUs);
    const FrameIntervalSummary playerIntervals = SummarizeFrameIntervals(
      s_PlayerIntervals[previousWindow], s_PlayerIntervals[s_FrameIntervalWindow], frameUs);
    ret = FormatFrameIntervalLine("Host", hostIntervals, &output[offset], length - offset);
    if (ret < 0) {
      output[offset] = 0;
      return;
    }
    offset += ret;
    ret = FormatFrameIntervalLine("TV player", playerIntervals, &output[offset], length - offset);
    if (ret < 0) {
      output[offset] = 0;
      return;
    }
    offset += ret;
  }

  // Session totals of the video FEC recovery, the requests for an IDR frame and the frames this client dropped itself
  VIDEO_NETWORK_STATS networkStats = {};
  LiGetVideoNetworkStats(&networkStats);
  if (networkStats.fecRecoveredBlocks != 0 || networkStats.fecRecoveryFailures != 0) {
    ret = snprintf(
      &output[offset], length - offset,
      "Video FEC recovered: %u blocks (%u packets), %u unrecoverable\n",
      networkStats.fecRecoveredBlocks, networkStats.fecRecoveredPackets, networkStats.fecRecoveryFailures
    );
    if (ret < 0 || ret >= length - offset) {
      output[offset] = 0;
      return;
    }
    offset += ret;
  }
  uint32_t idrSent = 0;
  uint32_t idrHeld = 0;
  uint32_t idrSlowestMs = 0;
  LiGetIdrFrameRequestStats(&idrSent, &idrHeld, &idrSlowestMs);
  if (idrSent != 0 || idrHeld != 0) {
    ret = snprintf(
      &output[offset], length - offset,
      "IDR frame requests: %u sent, %u held, slowest answer %u ms\n",
      idrSent, idrHeld, idrSlowestMs
    );
    if (ret < 0 || ret >= length - offset) {
      output[offset] = 0;
      return;
    }
    offset += ret;
  }
  const uint32_t clientDrops = LiGetClientDroppedVideoFrames();
  if (clientDrops != 0) {
    ret = snprintf(
      &output[offset], length - offset,
      "Frames dropped by your device: %u\n",
      clientDrops
    );
    if (ret < 0 || ret >= length - offset) {
      output[offset] = 0;
      return;
    }
    offset += ret;
  }
}

// Runs on the main thread, some time after the video thread sent the statistics. They are dropped when the overlay was switched off
// in between: the page takes a message with statistics as "the overlay is on", and would switch it back on.
void MoonlightInstance::DeliverStatMessage(int messageAddress) {
  char* message = reinterpret_cast<char*>(messageAddress);
  if (g_Instance && g_Instance->m_PerformanceStatsEnabled.load()) {
    PostToJs(std::string(message));
  }
  free(message);
}

// Deliver the current authoritative stats level on the main thread so concurrent main-thread and gamepad-thread presses
// never overwrite a newer level with an older local copy.
static void DeliverCurrentStatsLevel(void) {
  if (!g_Instance) {
    return;
  }
  const int current = g_Instance->GetPerformanceStatsLevel();
  PostToJs(FormatPerformanceStatsLevelMessage(current));
  if (current == kPerformanceStatsOff) {
    PostToJs(std::string("NoStatMsg: "));
  }
}

void MoonlightInstance::TogglePerformanceStats() {
  // Step to the next level: Off, Compact, Full, Off, ... The remote (main thread) and the gamepad combo (gamepad thread)
  // can press at the same time, so each press steps one level under the lock.
  {
    std::lock_guard<std::mutex> levelLock(s_StatsLevelMutex);
    const int level = CyclePerformanceStatsLevel(m_PerformanceStatsLevel.load());
    m_PerformanceStatsLevel.store(level);
    m_PerformanceStatsEnabled.store(level != kPerformanceStatsOff);
  }

  // Tell the JS code the authoritative current level on the main thread (synchronous if already on it, queued otherwise).
  if (emscripten_is_main_runtime_thread()) {
    DeliverCurrentStatsLevel();
  } else {
    emscripten_async_run_in_main_runtime_thread(EM_FUNC_SIG_V, DeliverCurrentStatsLevel);
  }
}

DECODER_RENDERER_CALLBACKS MoonlightInstance::s_DrCallbacks = {
  .setup = MoonlightInstance::VidDecSetup,
  .cleanup = MoonlightInstance::VidDecCleanup,
  .submitDecodeUnit = MoonlightInstance::VidDecSubmitDecodeUnit,
  .capabilities = CAPABILITY_SLICES_PER_FRAME(1),
};
