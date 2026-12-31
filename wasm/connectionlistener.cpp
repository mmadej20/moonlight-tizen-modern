#include "moonlight_wasm.hpp"
#include "diagnostic_log.hpp"
#include "log_repeat_filter.hpp"

#include <cstdarg>
#include <cstdio>
#include <cstring>
#include <string>

#include <emscripten.h>
#include <emscripten/threading.h>

void MoonlightInstance::ClStageStarting(int stage) {
  PostToJs(std::string("ProgressMsg: Starting ") + std::string(LiGetStageName(stage)) + std::string("..."));
}

void MoonlightInstance::ClStageComplete(int stage) {
  if (stage != STAGE_CONTROL_STREAM_START || (g_Instance && g_Instance->m_ConnectionCancelled)) {
    return;
  }
  PostToJs(std::string("ControlStreamConnected"));
}

void MoonlightInstance::ClStageFailed(int stage, int errorCode) {
  if (g_Instance && g_Instance->m_ConnectionCancelled) {
    return;
  }
  // The stream termination message already explains why the video setup failed
  if (stage == STAGE_VIDEO_STREAM_START && errorCode == ERROR_VIDEO_SETUP_FAILED) {
    return;
  }
  // The host answered RTSP with the key of an earlier held start: the front end retries once and explains if needed
  if (stage == STAGE_RTSP_HANDSHAKE && errorCode == ML_ERROR_RTSP_DECRYPT_FAILED) {
    return;
  }
  PostToJs(std::string("DialogMsg: ") + std::string(LiGetStageName(stage)) + std::string(" failed (error ") + std::to_string(errorCode) + std::string(")"));
}

void MoonlightInstance::ClConnectionStarted(void) {
  emscripten_sync_run_in_main_runtime_thread(EM_FUNC_SIG_V, onConnectionStarted);
}

void MoonlightInstance::ClConnectionTerminated(int errorCode) {
  if (g_Instance) {
    g_Instance->StopConnection(errorCode);
  }
}

void MoonlightInstance::ClDisplayMessage(const char* message) {
  if (g_Instance && g_Instance->m_ConnectionCancelled) {
    return;
  }
  PostToJs(std::string("DialogMsg: ") + std::string(message));
}

void MoonlightInstance::ClDisplayTransientMessage(const char* message) {
  PostToJs(std::string("TransientMsg: ") + std::string(message));
}

void onConnectionStarted() {
  g_Instance->OnConnectionStarted(0);
}

void onConnectionStopped(int errorCode) {
  g_Instance->OnConnectionStopped(errorCode);
}

void MoonlightInstance::ClLogMessage(const char* format, ...) {
  va_list va;
  char message[1024];

  va_start(va, format);
  vsnprintf(message, sizeof(message), format, va);
  va_end(va);

  // The same message again and again (a queue that is full, a poll that fails) is logged once a second with the count
  static LogRepeatFilter repeatFilter;
  const uint64_t nowMs = LiGetMillis();
  const LogRepeatFilter::Decision decision = repeatFilter.Check(message, nowMs);
  if (decision.repeated > 0) {
    char summary[80];
    snprintf(summary, sizeof(summary), "(the previous message was repeated %u times)\n", decision.repeated);
    emscripten_log(EM_LOG_CONSOLE, "%s", summary);
    DiagnosticLogTryAppend(nowMs, summary);
  }
  if (!decision.log) {
    return;
  }

  // fprintf(stderr, ...) processes message in parts, so logs from different
  // threads may interleave. Send whole message at once to minimize this.
  emscripten_log(EM_LOG_CONSOLE, "%s", message);
  DiagnosticLogTryAppend(nowMs, message);
}

void MoonlightInstance::ClConnectionStatusUpdate(int connectionStatus) {
  // Runs on the video receive thread, so post asynchronously to avoid blocking socket reads
  if (g_Instance->m_DisableWarningsEnabled == false) {
    switch (connectionStatus) {
      case CONN_STATUS_OKAY:
        PostToJsAsync(std::string("NoWarningMsg: ") + std::string("Connection to PC has been improved."));
        break;
      case CONN_STATUS_POOR:
        PostToJsAsync(std::string("WarningMsg: ") + std::string("Slow connection to PC.\nReduce your bitrate!"));
        break;
      default:
        break;
    }
  }
}

void MoonlightInstance::ClSetHdrMode(bool enabled) {
  if (g_Instance) {
    g_Instance->OnHostHdrModeChanged(enabled);
  }
}

CONNECTION_LISTENER_CALLBACKS MoonlightInstance::s_ClCallbacks = {
  .stageStarting = MoonlightInstance::ClStageStarting,
  .stageComplete = MoonlightInstance::ClStageComplete,
  .stageFailed = MoonlightInstance::ClStageFailed,
  .connectionStarted = MoonlightInstance::ClConnectionStarted,
  .connectionTerminated = MoonlightInstance::ClConnectionTerminated,
  .logMessage = MoonlightInstance::ClLogMessage,
  .rumble = MoonlightInstance::ClControllerRumble,
  .connectionStatusUpdate = MoonlightInstance::ClConnectionStatusUpdate,
  .setHdrMode = MoonlightInstance::ClSetHdrMode,
};
