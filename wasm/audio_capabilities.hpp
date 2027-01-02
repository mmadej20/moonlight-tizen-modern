#pragma once
// Audio renderer capabilities declared to moonlight-common-c (ConnectionThreadFunc() in main.cpp).
// Kept pure C-compatible so native SDP negotiation tests can include it directly.

#include <stdbool.h>

#include <Limelight.h>

// - Every backend uses CAPABILITY_DIRECT_SUBMIT.
// - Web Audio declares CAPABILITY_SUPPORTS_ARBITRARY_AUDIO_DURATION (allows 10 ms packets below 5 Mbps).
// - Efficient surround declares CAPABILITY_SLOW_OPUS_DECODER only for >2 channels, because for stereo
//   that flag makes RtspConnection.c send host 0.0.0.0, which Sunshine interprets as 96 kbps low quality.
static inline int GetAudioRendererCapabilities(bool webAudio, bool efficientSurround, int audioConfiguration) {
  int capabilities = CAPABILITY_DIRECT_SUBMIT;
  if (webAudio) {
    capabilities |= CAPABILITY_SUPPORTS_ARBITRARY_AUDIO_DURATION;
  }
  if (efficientSurround && CHANNEL_COUNT_FROM_AUDIO_CONFIGURATION(audioConfiguration) > 2) {
    capabilities |= CAPABILITY_SLOW_OPUS_DECODER;
  }
  return capabilities;
}
