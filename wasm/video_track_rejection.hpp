#pragma once
// Message to the front end when the TV rejects every video track profile offered by StartupVidDecSetup().
// Format: "VideoTrackRejected: <codec>,<width>,<height>,<fps>"
// No Emscripten dependencies so native tests can check it directly.

#include <string>

#include <Limelight.h>

inline const char* GetVideoFormatName(int videoFormat) {
  if (videoFormat & VIDEO_FORMAT_H264) {
    return "H.264";
  } else if (videoFormat & VIDEO_FORMAT_H265) {
    return "HEVC";
  } else if (videoFormat & VIDEO_FORMAT_H265_MAIN10) {
    return "HEVC Main10";
  } else if (videoFormat & VIDEO_FORMAT_AV1_MAIN8) {
    return "AV1";
  } else if (videoFormat & VIDEO_FORMAT_AV1_MAIN10) {
    return "AV1 Main10";
  }
  return "Unknown";
}

inline std::string FormatVideoTrackRejectedMessage(int videoFormat, int width, int height, int fps) {
  return std::string("VideoTrackRejected: ") + GetVideoFormatName(videoFormat) + "," +
    std::to_string(width) + "," + std::to_string(height) + "," + std::to_string(fps);
}
