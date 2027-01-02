#include "wasm/player_errors.hpp"
#include "wasm/video_config.hpp"
#include "wasm/video_track_rejection.hpp"

#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <iostream>
#include <string>

#define CHECK(cond) do { \
  if (!(cond)) { \
    std::fprintf(stderr, "CHECK failed at %s:%d: %s\n", __FILE__, __LINE__, #cond); \
    std::exit(1); \
  } \
} while (0)

static void testH264AndHevcAv1LevelRules() {
  // H.264 level 4.2 covers up to 1080p60
  CHECK(!ExceedsH264Level42(0, 1080, 60));
  CHECK(!ExceedsH264Level42(1920, 0, 60));
  CHECK(!ExceedsH264Level42(1920, 1080, 0));
  CHECK(!ExceedsH264Level42(1280, 720, 60));
  CHECK(!ExceedsH264Level42(1920, 1080, 30));
  CHECK(!ExceedsH264Level42(1920, 1080, 60));

  // Above level 4.2: 1440p60, 1800p60, 4K30, 1080p120
  CHECK(ExceedsH264Level42(2560, 1440, 60));
  CHECK(ExceedsH264Level42(3200, 1800, 60));
  CHECK(ExceedsH264Level42(3840, 2160, 30));
  CHECK(ExceedsH264Level42(1920, 1080, 120));

  // HEVC/AV1 level 5.1 covers up to 4K @ 64 FPS (1800p60 and 4K60 stay on 5.1; 4K90, 4K120, 1800p120 need 5.2)
  CHECK(!ExceedsHevcAv1Level51(0, 2160, 120));
  CHECK(!ExceedsHevcAv1Level51(3200, 1800, 60));
  CHECK(!ExceedsHevcAv1Level51(3840, 2160, 60));
  CHECK(ExceedsHevcAv1Level51(3200, 1800, 120));
  CHECK(ExceedsHevcAv1Level51(3840, 2160, 90));
  CHECK(ExceedsHevcAv1Level51(3840, 2160, 120));
}

static void testStreamColorRangePreserves10BitSdrAndClampsHdr10() {
  // HDR10 forces Limited even when Full color range is checked
  CHECK(GetStreamColorRange(true, true, VIDEO_FORMAT_H265_MAIN10) == COLOR_RANGE_LIMITED);
  CHECK(GetStreamColorRange(true, true, VIDEO_FORMAT_AV1_MAIN10) == COLOR_RANGE_LIMITED);
  CHECK(GetStreamColorRange(true, true, VIDEO_FORMAT_AV1_MAIN10 | VIDEO_FORMAT_H265_MAIN10) == COLOR_RANGE_LIMITED);
  CHECK(GetStreamColorRange(false, true, VIDEO_FORMAT_H265_MAIN10) == COLOR_RANGE_LIMITED);

  // Vibepollo 10-bit SDR (hdrMode == false, 10-bit Main10 format) honors fullRange!
  CHECK(GetStreamColorRange(true, false, VIDEO_FORMAT_H265_MAIN10) == COLOR_RANGE_FULL);
  CHECK(GetStreamColorRange(true, false, VIDEO_FORMAT_AV1_MAIN10) == COLOR_RANGE_FULL);
  CHECK(GetStreamColorRange(false, false, VIDEO_FORMAT_H265_MAIN10) == COLOR_RANGE_LIMITED);

  // 8-bit SDR honors fullRange
  CHECK(GetStreamColorRange(true, false, VIDEO_FORMAT_H264) == COLOR_RANGE_FULL);
  CHECK(GetStreamColorRange(true, false, VIDEO_FORMAT_H265) == COLOR_RANGE_FULL);
  CHECK(GetStreamColorRange(false, false, VIDEO_FORMAT_H265) == COLOR_RANGE_LIMITED);
}

static void testHostCodecModeNegotiationAndAv1Fallback() {
  // Reliability checks
  CHECK(!HasReliableHostCodecModes(0));
  CHECK(!HasReliableHostCodecModes(-1));
  CHECK(!HasReliableHostCodecModes(SCM_H264));
  CHECK(HasReliableHostCodecModes(SCM_H264 | SCM_HEVC));
  CHECK(HasReliableHostCodecModes(SCM_AV1_MAIN8));

  bool skippedAv1 = false;
  // AV1 with unreliable host modes: offer AV1 + same-bit-depth HEVC fallback
  CHECK(SelectSupportedVideoFormats("AV1", false, 0, &skippedAv1) == (VIDEO_FORMAT_AV1_MAIN8 | VIDEO_FORMAT_H265));
  CHECK(!skippedAv1);
  CHECK(SelectSupportedVideoFormats("AV1", true, SCM_H264, &skippedAv1) == (VIDEO_FORMAT_AV1_MAIN10 | VIDEO_FORMAT_H265_MAIN10));
  CHECK(!skippedAv1);

  // Host supports HEVC only (no AV1): skip AV1 and fall back to same-bit-depth HEVC
  CHECK(SelectSupportedVideoFormats("AV1", true, SCM_H264 | SCM_HEVC | SCM_HEVC_MAIN10, &skippedAv1) == VIDEO_FORMAT_H265_MAIN10);
  CHECK(skippedAv1);
  CHECK(SelectSupportedVideoFormats("AV1", false, SCM_H264 | SCM_HEVC, &skippedAv1) == VIDEO_FORMAT_H265);
  CHECK(skippedAv1);

  // Host supports 8-bit AV1 + 10-bit HEVC, user wants 10-bit (HDR or 10-bit SDR): prefer HEVC Main10 over 8-bit AV1
  CHECK(SelectSupportedVideoFormats("AV1", true, SCM_H264 | SCM_HEVC_MAIN10 | SCM_AV1_MAIN8, &skippedAv1) == VIDEO_FORMAT_H265_MAIN10);
  CHECK(skippedAv1);

  // Host supports AV1 Main10: offer AV1 Main10 with HEVC Main10 fallback
  CHECK(SelectSupportedVideoFormats("AV1", true, SCM_H264 | SCM_HEVC_MAIN10 | SCM_AV1_MAIN10, &skippedAv1) ==
        (VIDEO_FORMAT_AV1_MAIN10 | VIDEO_FORMAT_H265_MAIN10));
  CHECK(!skippedAv1);

  // HEVC & H264 & unknown
  CHECK(SelectSupportedVideoFormats("HEVC", true, SCM_HEVC_MAIN10) == VIDEO_FORMAT_H265_MAIN10);
  CHECK(SelectSupportedVideoFormats("HEVC", false, SCM_HEVC) == VIDEO_FORMAT_H265);
  CHECK(SelectSupportedVideoFormats("H264", false, SCM_H264) == VIDEO_FORMAT_H264);
  CHECK(SelectSupportedVideoFormats("VP9", false, SCM_H264) == VIDEO_FORMAT_H264);
}

static void testDecodeBufferCap() {
  constexpr size_t kMax = 32 * 1024 * 1024 + 96;
  // Reject frames larger than max
  CHECK(CalculateDecodeBufferReserve(1024 * 1024, kMax + 1, kMax) == 0);
  // Keep current capacity if already enough
  CHECK(CalculateDecodeBufferReserve(2 * 1024 * 1024, 1500 * 1024, kMax) == 2 * 1024 * 1024);
  // Double below cap
  CHECK(CalculateDecodeBufferReserve(2 * 1024 * 1024, 3 * 1024 * 1024, kMax) == 4 * 1024 * 1024);
  // Never overshoot cap even when doubling would exceed it
  CHECK(CalculateDecodeBufferReserve(20 * 1024 * 1024, 24 * 1024 * 1024, kMax) == kMax);
}

static void testHevcHdrMetadataSei() {
  SS_HDR_METADATA meta = {};
  // BT.2020 primaries (stored in RGB order in moonlight-common-c)
  meta.displayPrimaries[0] = {35400, 14600}; // R
  meta.displayPrimaries[1] = {8500, 39850};  // G
  meta.displayPrimaries[2] = {6550, 2300};   // B
  meta.whitePoint = {15635, 16450};
  meta.maxDisplayLuminance = 1000;
  meta.minDisplayLuminance = 50; // 0.0050 nits
  meta.maxContentLightLevel = 1000;
  meta.maxFrameAverageLightLevel = 400;

  unsigned char buf[kMaxHdrMetadataSeiSize] = {};
  const size_t written = WriteHevcHdrMetadataSei(buf, meta, sizeof(buf));
  CHECK(written > 0 && written <= kMaxHdrMetadataSeiSize);

  // Starts with Annex B start code + prefix SEI NAL header (0x4E 0x01) + payload type 137 + size 24
  CHECK(buf[0] == 0x00 && buf[1] == 0x00 && buf[2] == 0x00 && buf[3] == 0x01);
  CHECK(buf[4] == 0x4E && buf[5] == 0x01);
  CHECK(buf[6] == 137 && buf[7] == 24);
  // First primary written in HEVC SEI must be Green (8500 = 0x2134, 39850 = 0x9BAA)
  CHECK(buf[8] == 0x21 && buf[9] == 0x34);
  CHECK(buf[10] == 0x9B && buf[11] == 0xAA);

  // When CLL and FALL are both 0, only the MDCV SEI NAL unit is emitted
  SS_HDR_METADATA noCll = meta;
  noCll.maxContentLightLevel = 0;
  noCll.maxFrameAverageLightLevel = 0;
  unsigned char bufNoCll[kMaxHdrMetadataSeiSize] = {};
  const size_t writtenNoCll = WriteHevcHdrMetadataSei(bufNoCll, noCll, sizeof(bufNoCll));
  CHECK(writtenNoCll > 0 && writtenNoCll < written);

  // Emulation prevention byte (0x03) inserted when 0x00 0x00 is followed by 0x00..0x03
  unsigned char seiBuf[32] = {};
  const std::vector<unsigned char> payload = {0x00, 0x00, 0x01, 0xAA};
  const size_t seiLen = WriteHevcSeiNalUnit(seiBuf, sizeof(seiBuf), 144, payload);
  CHECK(seiLen == 6 + 2 + 5 + 1); // start+hdr(6), type+len(2), escaped payload(5), rbsp_trailing(1)
  CHECK(seiBuf[8] == 0x00 && seiBuf[9] == 0x00 && seiBuf[10] == 0x03 && seiBuf[11] == 0x01 && seiBuf[12] == 0xAA);

  // Insufficient capacity returns 0 without writing past buffer
  CHECK(WriteHevcHdrMetadataSei(buf, meta, 10) == 0);
}

static void testPlayerErrorAndRejectionFormatting() {
  CHECK(std::string(MediaPipelineErrorName(0)) == "configuration error");
  CHECK(std::string(MediaPipelineErrorName(2)) == "general error");
  CHECK(std::string(MediaPipelineErrorName(99)) == "unknown error");

  CHECK(std::string(MediaElementErrorName(1)) == "aborted");
  CHECK(std::string(MediaElementErrorName(3)) == "decode error");
  CHECK(std::string(MediaElementErrorName(0)) == "unknown error");

  CHECK(FormatPlayerErrorLog("EMSS::OnPipelineError", 2, MediaPipelineErrorName(2), "Decoder failed", true) ==
        "EMSS::OnPipelineError (error 2: general error) during the stream: Decoder failed\n");
  CHECK(FormatPlayerErrorLog("HTMLMediaElement::OnError", 3, MediaElementErrorName(3), nullptr, false) ==
        "HTMLMediaElement::OnError (error 3: decode error) without a running stream: (no text)\n");
  CHECK(FormatPlayerSetupRejectedLog("the listener of the video track", 7) ==
        "The video player of the TV rejected the listener of the video track (error 7), so the start may wait in vain and end with -200\n");

  CHECK(std::string(GetVideoFormatName(VIDEO_FORMAT_H264)) == "H.264");
  CHECK(std::string(GetVideoFormatName(VIDEO_FORMAT_H265)) == "HEVC");
  CHECK(std::string(GetVideoFormatName(VIDEO_FORMAT_H265_MAIN10)) == "HEVC Main10");
  CHECK(std::string(GetVideoFormatName(VIDEO_FORMAT_AV1_MAIN8)) == "AV1");
  CHECK(std::string(GetVideoFormatName(VIDEO_FORMAT_AV1_MAIN10)) == "AV1 Main10");
  CHECK(FormatVideoTrackRejectedMessage(VIDEO_FORMAT_AV1_MAIN10, 3200, 1800, 120) ==
        "VideoTrackRejected: AV1 Main10,3200,1800,120");
}

int main() {
  testH264AndHevcAv1LevelRules();
  testStreamColorRangePreserves10BitSdrAndClampsHdr10();
  testHostCodecModeNegotiationAndAv1Fallback();
  testDecodeBufferCap();
  testHevcHdrMetadataSei();
  testPlayerErrorAndRejectionFormatting();
  std::cout << "video_config_tests: PASS\n";
  return 0;
}
