#include "moonlight_wasm.hpp"

#include <algorithm>
#include <chrono>
#include <cstdint>

#include "audio_catch_up.hpp"
#include "audio_pipeline_diagnostics.hpp"
#include "audio_sync.hpp"
#include "opus_layout.hpp"
#include "web_audio_decode.hpp"
#include <emscripten.h>

#include "samsung/wasm/elementary_media_packet.h"

using std::chrono_literals::operator""s;
using TimeStamp = samsung::wasm::Seconds;

#define MAX_CHANNEL_COUNT 8
#define FRAME_SIZE 240

static constexpr double kAudioSoftHighWatermarkSeconds = 0.200;
static constexpr double kAudioSoftLowWatermarkSeconds = 0.120;
static constexpr double kAudioHardWatermarkSeconds = 0.350;
static constexpr std::size_t kAudioSoftDropInterval = 10;

// Number of decoded frames kept in the Web Audio slot pool. Frames are handed to the main
// thread by pointer, so a slot must stay untouched long enough for the scheduler to read it.
// The pool covers well over a second of audio, because a slot that is overwritten before the
// main thread got to it is played as the audio of a later frame rather than being skipped.
static constexpr int kAudioSlotCount = 128;

// Largest number of samples per channel the Web Audio slot pool can hold. The RTSP negotiation
// never asks for more than 10 ms of audio per packet, which is 480 samples at 48 kHz. This is
// also the distance between the channels of a frame, as the samples are stored per channel.
static constexpr size_t kAudioSlotStride = 480;

// Largest decoded frame the Web Audio slot pool can hold, over all of the possible channels
static constexpr size_t kAudioSlotElements = kAudioSlotStride * MAX_CHANNEL_COUNT;

// Jitter buffer target used by the Web Audio backend when the user has not selected one
static constexpr int kDefaultAudioJitterMs = 100;

// Holds decoded PCM samples (elements, not bytes) for one EMSS audio frame
static std::vector<opus_int16> s_DecodeBuffer;

static TimeStamp s_frameDuration;
static TimeStamp s_pktPts;

static size_t s_samplesPerFrame;
static size_t s_channelCount;
static int s_sampleRate;

static std::chrono::time_point<std::chrono::steady_clock> s_firstAppend;

static bool s_hasFirstFrame = false;
static bool s_AudioSyncEnabled = false;

static AudioSyncController s_AudioSyncController(
  kAudioSoftHighWatermarkSeconds,
  kAudioSoftLowWatermarkSeconds,
  kAudioHardWatermarkSeconds,
  kAudioSoftDropInterval
);
static AudioCatchUp s_AudioCatchUp;
static AudioPipelineDiagnostics s_AudioPipelineDiagnostics;

struct DecodeAppendResult {
  AudioPacketOutcome outcome;
  std::uint64_t decodeUs;
  std::uint64_t appendUs;
  int appendResultCode;
};

// Audio backend rendering the stream, latched when the audio stream is initialized so that
// the decoding callbacks cannot observe a backend change made while a stream is running
static AudioBackend s_AudioBackend = AudioBackend::Emss;
static int s_WebAudioGeneration = 0;

// Rotating pool of decoded frames for the Web Audio backend. This is statically allocated
// because the scheduler on the main thread reads a slot asynchronously, so the memory must
// stay valid for the lifetime of the application rather than that of a streaming session.
static float s_AudioSlots[kAudioSlotCount][kAudioSlotElements];
static int s_AudioSlotIndex = 0;

// Interleaved samples of the frame that is being decoded, before it is split per channel
static opus_int16 s_AudioPcm[kAudioSlotElements];

// Index of the next frame handed to the scheduler, which reports the frames that never made
// it to the main thread as gaps in its statistics
static int s_AudioSequence = 0;

// Frames the Opus decoder rejected since the last time it was reported
static int s_AudioDecodeErrors = 0;

// Arrival time of the previous non-PLC packet on the audio thread (Web Audio pause detection)
static std::chrono::steady_clock::time_point s_LastAudioDataTime;
static bool s_HasLastAudioDataTime = false;

static inline TimeStamp FrameDuration(double samplesPerFrame, double sampleRate) {
  return TimeStamp(samplesPerFrame / sampleRate);
}

static std::uint64_t SteadyNowUs() {
  return static_cast<std::uint64_t>(
    std::chrono::duration_cast<std::chrono::microseconds>(
      std::chrono::steady_clock::now().time_since_epoch()
    ).count()
  );
}

static std::uint64_t ElapsedUs(
  std::chrono::time_point<std::chrono::steady_clock> start,
  std::chrono::time_point<std::chrono::steady_clock> end
) {
  return static_cast<std::uint64_t>(
    std::chrono::duration_cast<std::chrono::microseconds>(end - start).count()
  );
}

static void LogAudioPipelineSnapshot(
  const std::optional<AudioPipelineSnapshot>& snapshot
) {
  if (!snapshot) {
    return;
  }

  MoonlightInstance::ClLogMessage(
    "AudioPipelineStats windowMs=%llu packets=%llu appended=%llu plc=%llu "
    "softDrop=%llu hardDrop=%llu decodeFail=%llu appendIgnored=%llu "
    "appendBufferFull=%llu appendOther=%llu decodeAvgUs=%llu "
    "decodeMaxUs=%llu appendAvgUs=%llu appendMaxUs=%llu "
    "callbackAvgUs=%llu callbackMaxUs=%llu mediaOffsetMs=%.3f "
    "mediaOffsetMaxMs=%.3f leadMaxMs=%.3f session=%d "
    "lastAppendResult=%d\n",
    static_cast<unsigned long long>(snapshot->windowUs / 1000),
    static_cast<unsigned long long>(snapshot->packets),
    static_cast<unsigned long long>(snapshot->appended),
    static_cast<unsigned long long>(snapshot->plc),
    static_cast<unsigned long long>(snapshot->softDropped),
    static_cast<unsigned long long>(snapshot->hardDropped),
    static_cast<unsigned long long>(snapshot->decodeFailed),
    static_cast<unsigned long long>(snapshot->appendIgnored),
    static_cast<unsigned long long>(snapshot->appendBufferFull),
    static_cast<unsigned long long>(snapshot->appendOtherFailure),
    static_cast<unsigned long long>(snapshot->decodeAvgUs),
    static_cast<unsigned long long>(snapshot->decodeMaxUs),
    static_cast<unsigned long long>(snapshot->appendAvgUs),
    static_cast<unsigned long long>(snapshot->appendMaxUs),
    static_cast<unsigned long long>(snapshot->callbackAvgUs),
    static_cast<unsigned long long>(snapshot->callbackMaxUs),
    snapshot->mediaOffsetSeconds * 1000.0,
    snapshot->mediaOffsetMaxSeconds * 1000.0,
    snapshot->syncLeadMaxSeconds * 1000.0,
    snapshot->sessionId,
    snapshot->lastAppendResultCode
  );
}

static DecodeAppendResult DecodeAndAppendPacket(
  samsung::wasm::ElementaryMediaTrack* track,
  samsung::wasm::SessionId session_id,
  OpusMSDecoder* decoder, const unsigned char* sampleData, int sampleLength) {
  const auto decodeStart = std::chrono::steady_clock::now();

  const int decodeLen = opus_multistream_decode(
    decoder, sampleData, sampleLength,
    s_DecodeBuffer.data(), static_cast<int>(s_samplesPerFrame), 0
  );
  const auto decodeEnd = std::chrono::steady_clock::now();
  const auto decodeUs = ElapsedUs(decodeStart, decodeEnd);

  // Nothing is appended on decode failure, and the next successful decode overwrites the buffer
  if (decodeLen <= 0) {
    return {
      AudioPacketOutcome::DecodeFailed,
      decodeUs,
      0,
      0,
    };
  }

  const size_t decodedElements = static_cast<size_t>(decodeLen) * s_channelCount;
  if (decodedElements > s_DecodeBuffer.size()) {
    return {
      AudioPacketOutcome::DecodeFailed,
      decodeUs,
      0,
      0,
    };
  }
  const size_t desiredBufferSize = sizeof(opus_int16) * decodedElements;

  samsung::wasm::ElementaryMediaPacket pkt {
    s_pktPts,
    s_pktPts,
    s_frameDuration,
    true,
    desiredBufferSize,
    s_DecodeBuffer.data(),
    0, 0, 0, 1,
    session_id
  };

  const auto appendStart = std::chrono::steady_clock::now();
  const auto appendResult = track->AppendPacket(pkt);
  const auto appendEnd = std::chrono::steady_clock::now();
  const auto appendUs = ElapsedUs(appendStart, appendEnd);
  const auto appendResultCode =
    static_cast<int>(appendResult.operation_result);

  AudioPacketOutcome outcome;
  if (appendResult) {
    s_pktPts += s_frameDuration;
    outcome = AudioPacketOutcome::Appended;
  } else if (
    appendResult.operation_result ==
    samsung::wasm::OperationResult::kAppendIgnored
  ) {
    outcome = AudioPacketOutcome::AppendIgnored;
  } else if (
    appendResult.operation_result ==
    samsung::wasm::OperationResult::kAppendBufferFull
  ) {
    outcome = AudioPacketOutcome::AppendBufferFull;
  } else {
    outcome = AudioPacketOutcome::AppendOtherFailure;
  }

  return {
    outcome,
    decodeUs,
    appendUs,
    appendResultCode,
  };
}

static void DecodeAndScheduleFrame(OpusMSDecoder* decoder, const unsigned char* sampleData, int sampleLength) {
  if (!decoder) {
    return;
  }

  const bool concealLoss = (sampleData == nullptr || sampleLength <= 0);
  int decodeLen = DecodeWebAudioPacket(
    decoder, sampleData, sampleLength,
    s_AudioPcm, static_cast<int>(s_samplesPerFrame), kAudioSlotStride
  );

  if (decodeLen <= 0) {
    if (++s_AudioDecodeErrors % 100 == 1) {
      MoonlightInstance::ClLogMessage("The Opus decoder rejected %d audio packets, last with error %d\n",
        s_AudioDecodeErrors, decodeLen);
    }
    return;
  }

  float* slot = s_AudioSlots[s_AudioSlotIndex];

  for (size_t channel = 0; channel < s_channelCount; channel++) {
    float* output = slot + channel * kAudioSlotStride;
    for (int sample = 0; sample < decodeLen; sample++) {
      output[sample] = s_AudioPcm[sample * s_channelCount + channel] / 32768.0f;
    }
  }

  s_AudioSlotIndex = (s_AudioSlotIndex + 1) % kAudioSlotCount;

  int sequence = s_AudioSequence++;

  int arrivalGapMs = 0;
  if (!concealLoss) {
    const auto now = std::chrono::steady_clock::now();
    if (s_HasLastAudioDataTime) {
      const long long gap = std::chrono::duration_cast<std::chrono::milliseconds>(now - s_LastAudioDataTime).count();
      arrivalGapMs = static_cast<int>(std::max<long long>(0LL, std::min<long long>(gap, 3600000LL)));
    }
    s_LastAudioDataTime = now;
    s_HasLastAudioDataTime = true;
  }

  MAIN_THREAD_ASYNC_EM_ASM({
    try {
      if (typeof _audReceiveFrame === 'function') {
        _audReceiveFrame($0, $1, $2, $3, $4, $5, $6, $7);
      }
    } catch (e) {
      window._mlAudioFrameErrors = (window._mlAudioFrameErrors || 0) + 1;
      if (window._mlAudioFrameErrors % 1000 === 1) {
        console.error('%c[auddec.cpp, AudDecDecodeAndPlaySample]', 'color: gray;', 'Error: _audReceiveFrame() failed (' + window._mlAudioFrameErrors + ' times):', e);
      }
    }
  }, (int)(size_t)slot, decodeLen, (int)s_channelCount, s_sampleRate,
     (int)kAudioSlotStride, sequence, s_WebAudioGeneration, arrivalGapMs);
}

int MoonlightInstance::AudDecInit(int audioConfiguration, POPUS_MULTISTREAM_CONFIGURATION opusConfig, void* context, int arFlags) {
  int rc;

  ClLogMessage("MoonlightInstance::AudDecInit\n");

  char mappingText[32];
  FormatOpusMapping(opusConfig->mapping, opusConfig->channelCount, mappingText, sizeof(mappingText));
  ClLogMessage("Opus layout of the stream: channels %d, streams %d, coupled streams %d, mapping %s\n",
    opusConfig->channelCount, opusConfig->streams, opusConfig->coupledStreams, mappingText);

  // Latch the audio backend selected for this streaming session
  s_AudioBackend = g_Instance->m_AudioBackend;
  s_WebAudioGeneration = g_Instance->m_WebAudioGeneration;

  // Skip creating the Opus decoder when the audio output is disabled, as every audio packet is discarded
  if (s_AudioBackend == AudioBackend::Disabled) {
    ClLogMessage("Audio output is disabled, so the audio stream will be discarded\n");
    return 0;
  }

  // Initialize packet timestamp to zero
  s_pktPts = 0s;

  // Initialize samples per frame (240 or 480), channels count (2, 6, 8) and sample rate (48000)
  if (opusConfig->samplesPerFrame <= 0 || opusConfig->channelCount <= 0 ||
      opusConfig->channelCount > MAX_CHANNEL_COUNT) {
    ClLogMessage("Invalid Opus audio parameters: %d samples, %d channels\n",
      opusConfig->samplesPerFrame, opusConfig->channelCount);
    return -1;
  }
  s_samplesPerFrame = static_cast<size_t>(opusConfig->samplesPerFrame);
  s_channelCount = static_cast<size_t>(opusConfig->channelCount);
  s_sampleRate = opusConfig->sampleRate;

  // Size the decode buffer in samples (not bytes) for one decoded frame over all channels
  s_DecodeBuffer.assign(s_samplesPerFrame * s_channelCount, 0);

  // Calculate the frame duration based on the samples per frame and sample rate
  s_frameDuration = FrameDuration(opusConfig->samplesPerFrame, opusConfig->sampleRate);

  if (g_Instance->m_OpusDecoder) {
    opus_multistream_decoder_destroy(g_Instance->m_OpusDecoder);
    g_Instance->m_OpusDecoder = nullptr;
  }

  // Fix misrotated 7.1 normal-quality layout from Sunshine <= v2026.914 / Apollo / Vibepollo
  unsigned char mapping[AUDIO_CONFIGURATION_MAX_CHANNEL_COUNT];
  if (GetOpusDecoderMapping(opusConfig, mapping)) {
    FormatOpusMapping(mapping, opusConfig->channelCount, mappingText, sizeof(mappingText));
    ClLogMessage("Correcting misrotated 7.1 normal-quality Opus mapping to %s\n", mappingText);
  }

  rc = OPUS_OK;
  g_Instance->m_OpusDecoder = opus_multistream_decoder_create(
    opusConfig->sampleRate, opusConfig->channelCount,
    opusConfig->streams, opusConfig->coupledStreams,
    mapping, &rc
  );
  if (rc != OPUS_OK || !g_Instance->m_OpusDecoder) {
    ClLogMessage("Creating the Opus decoder failed with error %d (%s)\n", rc, opus_strerror(rc));
    if (g_Instance->m_OpusDecoder) {
      opus_multistream_decoder_destroy(g_Instance->m_OpusDecoder);
    }
    g_Instance->m_OpusDecoder = nullptr;
    s_DecodeBuffer.clear();
    s_DecodeBuffer.shrink_to_fit();
    return rc != OPUS_OK ? rc : -1;
  }

  s_AudioSyncController.Reset();
  s_AudioCatchUp.Reset();
  s_AudioPipelineDiagnostics.Reset(SteadyNowUs());
  s_HasLastAudioDataTime = false;

  // Flag indicating whether this is the first frame of audio to be decoded
  s_hasFirstFrame = false;

  // Set the audio synchronization flag based on instance configuration
  s_AudioSyncEnabled = g_Instance->m_AudioSyncEnabled;

  // Prepare the audio scheduler when the Web Audio backend is selected
  if (s_AudioBackend == AudioBackend::WebAudio) {
    if (s_samplesPerFrame > kAudioSlotStride || s_channelCount > MAX_CHANNEL_COUNT) {
      ClLogMessage("Decoded audio frames of %d samples over %d channels are too large for the Web Audio backend!\n",
        (int)s_samplesPerFrame, (int)s_channelCount);
      opus_multistream_decoder_destroy(g_Instance->m_OpusDecoder);
      g_Instance->m_OpusDecoder = nullptr;
      s_DecodeBuffer.clear();
      s_DecodeBuffer.shrink_to_fit();
      return -1;
    }

    ClLogMessage("Negotiated %d samples per frame over %d channels at %d Hz, which is %.1f ms of audio per packet\n",
      (int)s_samplesPerFrame, (int)s_channelCount, s_sampleRate, s_frameDuration.count() * 1000.0);

    s_AudioSlotIndex = 0;
    s_AudioSequence = 0;
    s_AudioDecodeErrors = 0;

    int audioJitterMs = g_Instance->m_AudioJitterMs > 0 ? g_Instance->m_AudioJitterMs : kDefaultAudioJitterMs;
    ClLogMessage("Selected the Web Audio backend with a jitter buffer of %d ms\n", audioJitterMs);

    MAIN_THREAD_ASYNC_EM_ASM({
      if (typeof _audSetTargetMs === 'function') {
        _audSetTargetMs($0, $1);
      }
    }, audioJitterMs, s_WebAudioGeneration);
  } else {
    ClLogMessage("Selected the EMSS audio backend\n");
  }

  return 0;
}

void MoonlightInstance::AudDecCleanup(void) {
  LogAudioPipelineSnapshot(
    s_AudioPipelineDiagnostics.Flush(SteadyNowUs())
  );

  if (s_AudioCatchUp.skipped != 0) {
    ClLogMessage("Skipped %u audio packets (%.0f ms of sound) that piled up after stalls; stalls: %u, kept up to %.0f ms\n",
      s_AudioCatchUp.skipped,
      s_AudioCatchUp.skipped * s_frameDuration.count() * 1000.0,
      s_AudioCatchUp.stalls,
      s_AudioCatchUp.target * 1000.0);
  }
  s_AudioCatchUp.Reset();
  s_HasLastAudioDataTime = false;

  if (g_Instance->m_OpusDecoder) {
    opus_multistream_decoder_destroy(g_Instance->m_OpusDecoder);
    g_Instance->m_OpusDecoder = nullptr;
  }

  if (s_AudioBackend == AudioBackend::WebAudio) {
    MAIN_THREAD_ASYNC_EM_ASM({
      if (typeof stopAudioScheduler === 'function') {
        stopAudioScheduler($0);
      }
    }, s_WebAudioGeneration);
  }

  s_DecodeBuffer.clear();
  s_DecodeBuffer.shrink_to_fit();
}

void MoonlightInstance::AudDecDecodeAndPlaySample(char* sampleData, int sampleLength) {
  // Discard the audio packet without decoding it when the audio output is disabled
  if (s_AudioBackend == AudioBackend::Disabled) {
    return;
  }

  // Check if the Web Audio backend is rendering this streaming session
  if (s_AudioBackend == AudioBackend::WebAudio) {
    DecodeAndScheduleFrame(g_Instance->m_OpusDecoder,
      reinterpret_cast<unsigned char*>(sampleData), sampleLength
    );
    return;
  }

  const auto callbackStart = std::chrono::steady_clock::now();

  if (!g_Instance->m_AudioStarted || !g_Instance->m_OpusDecoder) {
    return;
  }

  if (!s_hasFirstFrame) {
    s_firstAppend = callbackStart;
    s_AudioPipelineDiagnostics.Reset(SteadyNowUs());
    s_hasFirstFrame = true;
  }

  const auto now = callbackStart;
  TimeStamp ntp = now - s_firstAppend;
  const TimeStamp packetPts = s_pktPts;
  const auto sessionId = g_Instance->m_AudioSessionId.load();
  const bool plc = sampleData == nullptr || sampleLength <= 0;

  if (s_AudioSyncEnabled) {
    const auto syncDecision = s_AudioSyncController.ObservePacket(ntp.count());
    if (syncDecision != AudioSyncDecision::Append) {
      const auto callbackEnd = std::chrono::steady_clock::now();
      LogAudioPipelineSnapshot(
        s_AudioPipelineDiagnostics.Record(
          {
            syncDecision == AudioSyncDecision::DropHard
              ? AudioPacketOutcome::HardDropped
              : AudioPacketOutcome::SoftDropped,
            plc,
            0,
            0,
            ElapsedUs(callbackStart, callbackEnd),
            ntp.count() - packetPts.count(),
            s_AudioSyncController.EstimatedLead(ntp.count()),
            static_cast<int>(sessionId),
            0,
          },
          SteadyNowUs()
        )
      );
      return;
    }
  } else {
    const double estimatedEnd = s_AudioSyncController.EstimatedEnd();
    const bool catchingUp = s_AudioCatchUp.Update(ntp.count(), estimatedEnd);
    const double targetBefore = s_AudioCatchUp.target;
    const bool catchUpSkip = catchingUp && s_AudioCatchUp.Skips(ntp.count(), estimatedEnd);
    if (s_AudioCatchUp.target != targetBefore) {
      ClLogMessage("Another audio stall within %u minutes: kept backlog rises from %.0f to %.0f ms, PTS=%.03f NTP=%.03f\n",
        static_cast<unsigned>(kAudioCatchUpRepeatSeconds / 60.0),
        targetBefore * 1000.0,
        s_AudioCatchUp.target * 1000.0,
        packetPts.count(),
        ntp.count());
    }
    if (catchUpSkip) {
      if (s_AudioCatchUp.skipped % 100 == 1) {
        ClLogMessage("Skipping audio backlog after stall beyond %.0f ms: %u packets, stalls: %u, PTS=%.03f NTP=%.03f\n",
          s_AudioCatchUp.target * 1000.0,
          s_AudioCatchUp.skipped,
          s_AudioCatchUp.stalls,
          packetPts.count(),
          ntp.count());
      }
      const auto callbackEnd = std::chrono::steady_clock::now();
      LogAudioPipelineSnapshot(
        s_AudioPipelineDiagnostics.Record(
          {
            AudioPacketOutcome::HardDropped,
            plc,
            0,
            0,
            ElapsedUs(callbackStart, callbackEnd),
            ntp.count() - packetPts.count(),
            s_AudioSyncController.EstimatedLead(ntp.count()),
            static_cast<int>(sessionId),
            0,
          },
          SteadyNowUs()
        )
      );
      return;
    }
  }

  const auto decodeOutcome = DecodeAndAppendPacket(&g_Instance->m_AudioTrack,
    sessionId, g_Instance->m_OpusDecoder,
    reinterpret_cast<unsigned char*>(sampleData), sampleLength
  );

  if (decodeOutcome.outcome == AudioPacketOutcome::Appended) {
    s_AudioSyncController.CommitAppend(ntp.count(), s_frameDuration.count());
  }

  const auto callbackEnd = std::chrono::steady_clock::now();
  LogAudioPipelineSnapshot(
    s_AudioPipelineDiagnostics.Record(
      {
        decodeOutcome.outcome,
        plc,
        decodeOutcome.decodeUs,
        decodeOutcome.appendUs,
        ElapsedUs(callbackStart, callbackEnd),
        ntp.count() - packetPts.count(),
        s_AudioSyncController.EstimatedLead(ntp.count()),
        static_cast<int>(sessionId),
        decodeOutcome.appendResultCode,
      },
      SteadyNowUs()
    )
  );
}

AUDIO_RENDERER_CALLBACKS MoonlightInstance::s_ArCallbacks = {
  .init = MoonlightInstance::AudDecInit,
  .cleanup = MoonlightInstance::AudDecCleanup,
  .decodeAndPlaySample = MoonlightInstance::AudDecDecodeAndPlaySample,
  .capabilities = CAPABILITY_DIRECT_SUBMIT,
};
