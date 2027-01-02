#pragma once
// The channel mapping that the Opus decoder of a stream is created with (AudDecInit() in auddec.cpp).
//
// Sunshine encodes each layout with mapping 0 1 2 ... from channels in FL FR FC LFE BL BR SL SR order.
// For 5.1 and 7.1 normal quality, moonlight-common-c rotates entry 3..last (RtspConnection.c), while
// older Sunshine (<= v2026.914), Apollo (v0.4.8), Vibepollo (<= 2.17.3), and Vibeshine rotate only
// entries 3..5. For 7.1 that produces 0 1 2 7 4 5 3 6 (swapping LFE, SL, SR) instead of 0 1 2 3 4 5 6 7.
// Only that exact misrotated 7.1 normal-quality layout is corrected; all other layouts pass through.

#include <stdbool.h>
#include <stdio.h>
#include <string.h>

#include <Limelight.h>

static inline bool IsMisrotatedSurround71Layout(const OPUS_MULTISTREAM_CONFIGURATION* config) {
  static const unsigned char kMisrotatedMapping[8] = { 0, 1, 2, 7, 4, 5, 3, 6 };
  return config->channelCount == 8 && config->streams == 5 && config->coupledStreams == 3 &&
         memcmp(config->mapping, kMisrotatedMapping, sizeof(kMisrotatedMapping)) == 0;
}

static inline bool GetOpusDecoderMapping(const OPUS_MULTISTREAM_CONFIGURATION* config,
                                         unsigned char mapping[AUDIO_CONFIGURATION_MAX_CHANNEL_COUNT]) {
  memcpy(mapping, config->mapping, AUDIO_CONFIGURATION_MAX_CHANNEL_COUNT);
  if (!IsMisrotatedSurround71Layout(config)) {
    return false;
  }
  for (int i = 0; i < AUDIO_CONFIGURATION_MAX_CHANNEL_COUNT; i++) {
    mapping[i] = (unsigned char)i;
  }
  return true;
}

static inline void FormatOpusMapping(const unsigned char* mapping, int count, char* text, size_t size) {
  size_t length = 0;
  if (size > 0) {
    text[0] = 0;
  }
  for (int i = 0; i < count && i < AUDIO_CONFIGURATION_MAX_CHANNEL_COUNT && length + 1 < size; i++) {
    const int written = snprintf(text + length, size - length, i == 0 ? "%d" : " %d", mapping[i]);
    if (written < 0) {
      break;
    }
    length += (size_t)written;
  }
}
