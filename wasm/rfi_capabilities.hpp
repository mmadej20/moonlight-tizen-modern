#pragma once

#include "../moonlight-common-c/src/Limelight.h"

inline int decoderCapabilitiesWithOptionalRfi(
    int baseCapabilities,
    bool enabled,
    int supportedVideoFormats) {
  if (!enabled) {
    return baseCapabilities;
  }

  int capabilities = baseCapabilities;
  if (supportedVideoFormats & VIDEO_FORMAT_MASK_H264) {
    capabilities |= CAPABILITY_REFERENCE_FRAME_INVALIDATION_AVC;
  }

  if (supportedVideoFormats & VIDEO_FORMAT_MASK_H265) {
    capabilities |= CAPABILITY_REFERENCE_FRAME_INVALIDATION_HEVC;
  }

  if (supportedVideoFormats & VIDEO_FORMAT_MASK_AV1) {
    capabilities |= CAPABILITY_REFERENCE_FRAME_INVALIDATION_AV1;
  }

  return capabilities;
}
