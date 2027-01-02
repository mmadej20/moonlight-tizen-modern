#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "wasm/opus_layout.hpp"
#include "wasm/audio_capabilities.hpp"

#define CHECK(cond) do { \
  if (!(cond)) { \
    fprintf(stderr, "CHECK failed at line %d: %s\n", __LINE__, #cond); \
    exit(1); \
  } \
} while (0)

static void TestMisrotated71IsCorrected(void) {
  OPUS_MULTISTREAM_CONFIGURATION cfg;
  memset(&cfg, 0, sizeof(cfg));
  cfg.sampleRate = 48000;
  cfg.channelCount = 8;
  cfg.streams = 5;
  cfg.coupledStreams = 3;
  cfg.samplesPerFrame = 480;
  unsigned char misrotated[8] = { 0, 1, 2, 7, 4, 5, 3, 6 };
  memcpy(cfg.mapping, misrotated, 8);

  CHECK(IsMisrotatedSurround71Layout(&cfg));

  unsigned char out[AUDIO_CONFIGURATION_MAX_CHANNEL_COUNT];
  CHECK(GetOpusDecoderMapping(&cfg, out));
  unsigned char expected[8] = { 0, 1, 2, 3, 4, 5, 6, 7 };
  CHECK(memcmp(out, expected, 8) == 0);

  char text[32];
  FormatOpusMapping(misrotated, 8, text, sizeof(text));
  CHECK(strcmp(text, "0 1 2 7 4 5 3 6") == 0);
  FormatOpusMapping(out, 8, text, sizeof(text));
  CHECK(strcmp(text, "0 1 2 3 4 5 6 7") == 0);
}

static void TestOtherLayoutsPassThrough(void) {
  OPUS_MULTISTREAM_CONFIGURATION cfg;
  unsigned char out[AUDIO_CONFIGURATION_MAX_CHANNEL_COUNT];

  // Stereo
  memset(&cfg, 0, sizeof(cfg));
  cfg.channelCount = 2; cfg.streams = 1; cfg.coupledStreams = 1;
  cfg.mapping[0] = 0; cfg.mapping[1] = 1;
  CHECK(!IsMisrotatedSurround71Layout(&cfg));
  CHECK(!GetOpusDecoderMapping(&cfg, out));
  CHECK(out[0] == 0 && out[1] == 1);

  // 5.1 GFE fallback (0 4 1 5 2 3)
  memset(&cfg, 0, sizeof(cfg));
  cfg.channelCount = 6; cfg.streams = 4; cfg.coupledStreams = 2;
  unsigned char gfe51[6] = { 0, 4, 1, 5, 2, 3 };
  memcpy(cfg.mapping, gfe51, 6);
  CHECK(!GetOpusDecoderMapping(&cfg, out));
  CHECK(memcmp(out, gfe51, 6) == 0);

  // 7.1 fixed host (0 1 2 3 4 5 6 7)
  memset(&cfg, 0, sizeof(cfg));
  cfg.channelCount = 8; cfg.streams = 5; cfg.coupledStreams = 3;
  unsigned char fixed71[8] = { 0, 1, 2, 3, 4, 5, 6, 7 };
  memcpy(cfg.mapping, fixed71, 8);
  CHECK(!GetOpusDecoderMapping(&cfg, out));
  CHECK(memcmp(out, fixed71, 8) == 0);

  // 7.1 high quality (8 streams, 0 coupled) with same mapping must not trigger
  cfg.streams = 8; cfg.coupledStreams = 0;
  unsigned char misrotated[8] = { 0, 1, 2, 7, 4, 5, 3, 6 };
  memcpy(cfg.mapping, misrotated, 8);
  CHECK(!GetOpusDecoderMapping(&cfg, out));
  CHECK(memcmp(out, misrotated, 8) == 0);

  // Single-entry difference must not trigger
  cfg.streams = 5; cfg.coupledStreams = 3;
  cfg.mapping[7] = 5;
  CHECK(!GetOpusDecoderMapping(&cfg, out));
  CHECK(out[3] == 7 && out[7] == 5);
}

static void TestAudioCapabilities(void) {
  // Stereo never declares CAPABILITY_SLOW_OPUS_DECODER (protects Sunshine 512 kbps stereo)
  CHECK(GetAudioRendererCapabilities(false, true, AUDIO_CONFIGURATION_STEREO) ==
        CAPABILITY_DIRECT_SUBMIT);
  CHECK(GetAudioRendererCapabilities(true, true, AUDIO_CONFIGURATION_STEREO) ==
        (CAPABILITY_DIRECT_SUBMIT | CAPABILITY_SUPPORTS_ARBITRARY_AUDIO_DURATION));

  // Surround + Efficient sets CAPABILITY_SLOW_OPUS_DECODER
  CHECK(GetAudioRendererCapabilities(false, true, AUDIO_CONFIGURATION_51_SURROUND) ==
        (CAPABILITY_DIRECT_SUBMIT | CAPABILITY_SLOW_OPUS_DECODER));
  CHECK(GetAudioRendererCapabilities(false, true, AUDIO_CONFIGURATION_71_SURROUND) ==
        (CAPABILITY_DIRECT_SUBMIT | CAPABILITY_SLOW_OPUS_DECODER));
  CHECK(GetAudioRendererCapabilities(true, true, AUDIO_CONFIGURATION_71_SURROUND) ==
        (CAPABILITY_DIRECT_SUBMIT | CAPABILITY_SUPPORTS_ARBITRARY_AUDIO_DURATION | CAPABILITY_SLOW_OPUS_DECODER));

  // Surround + High omits CAPABILITY_SLOW_OPUS_DECODER
  CHECK(GetAudioRendererCapabilities(false, false, AUDIO_CONFIGURATION_51_SURROUND) ==
        CAPABILITY_DIRECT_SUBMIT);
  CHECK(GetAudioRendererCapabilities(true, false, AUDIO_CONFIGURATION_71_SURROUND) ==
        (CAPABILITY_DIRECT_SUBMIT | CAPABILITY_SUPPORTS_ARBITRARY_AUDIO_DURATION));
}

int main(void) {
  TestMisrotated71IsCorrected();
  TestOtherLayoutsPassThrough();
  TestAudioCapabilities();
  puts("opus_layout_tests: PASS");
  return 0;
}
