#pragma once
// Diagnostic log formatting for asynchronous TV media player errors (EMSS OnPipelineError and
// HTMLMediaElement OnError) and setup-call rejections (OperationResult).
// No Emscripten dependencies so native tests can check it directly.

#include <string>

// Name of a samsung::wasm::MediaPipelineError value (CONFIG_ERROR = 0 .. UNKNOWN_ERROR = 4)
inline const char* MediaPipelineErrorName(int error) {
  static const char* const kNames[] = {
    "configuration error",
    "DRM error",
    "general error",
    "out of memory",
    "unknown error"
  };
  return error >= 0 && error < static_cast<int>(sizeof(kNames) / sizeof(kNames[0]))
    ? kNames[error]
    : "unknown error";
}

// Name of a samsung::html::MediaError value (MEDIA_ERR_ABORTED = 1 .. MEDIA_ERR_SRC_NOT_SUPPORTED = 4)
inline const char* MediaElementErrorName(int error) {
  static const char* const kNames[] = {
    "aborted",
    "network error",
    "decode error",
    "source not supported"
  };
  return error >= 1 && error <= static_cast<int>(sizeof(kNames) / sizeof(kNames[0]))
    ? kNames[error - 1]
    : "unknown error";
}

inline std::string FormatPlayerErrorLog(
    const char* origin,
    int error,
    const char* name,
    const char* message,
    bool streaming) {
  return std::string(origin) + " (error " + std::to_string(error) + ": " + name + ")" +
    (streaming ? " during the stream" : " without a running stream") + ": " +
    (message != nullptr && message[0] != '\0' ? std::string(message) : std::string("(no text)")) + "\n";
}

inline std::string FormatPlayerSetupRejectedLog(const char* call, int result) {
  return std::string("The video player of the TV rejected ") + call + " (error " + std::to_string(result) +
    "), so the start may wait in vain and end with -200\n";
}
