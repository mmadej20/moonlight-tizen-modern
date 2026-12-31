#pragma once
// Rules of the video stream that the module asks the host and the TV for: codec/profile level selection,
// color range (forcing Limited for HDR10 while keeping Full available for SDR and 10-bit SDR), host
// ServerCodecModeSupport filtering (with AV1 -> HEVC same-bit-depth fallback), HEVC HDR10 static
// metadata SEI writing, and capped decode buffer growth.
// No Emscripten dependencies so native tests can verify every rule with ASan/UBSan.

#include <algorithm>
#include <cstddef>
#include <cstdint>
#include <initializer_list>
#include <string>
#include <vector>

#include <Limelight.h>

// The limits of H.264 level 4.2 (Table A-1 of ITU-T H.264): largest frame in 16x16 macroblocks (MaxFS)
// and highest macroblocks per second (MaxMBPS). They cover 1080p up to 60 FPS.
constexpr uint32_t kH264Level42MaxFrameMacroblocks = 8704;
constexpr uint32_t kH264Level42MaxMacroblocksPerSecond = 522240;

// Maximum luma sample rate of HEVC and AV1 level 5.1, which covers 4K up to 64 FPS.
// Faster streams (e.g. 4K at 90 or 120 FPS) offer level 5.2 first and fall back to level 5.1.
constexpr uint64_t kLevel51MaxLumaSampleRate = 534773760ull;

// Space reserved in an IDR frame for HDR10 static metadata: in HEVC two SEI NAL units (mastering
// display colour volume + content light level info, with emulation prevention bytes); in AV1 two
// metadata OBUs (28 + 8 bytes).
constexpr size_t kMaxHdrMetadataSeiSize = 64;

// Whether an H.264 stream of this resolution and frame rate exceeds level 4.2 (e.g. 1440p60, 1800p60,
// 4K30, 1080p120). Such streams offer H.264 level 5.1 first and fall back to level 4.2 if rejected.
inline bool ExceedsH264Level42(int width, int height, int fps) {
  if (width <= 0 || height <= 0 || fps <= 0) {
    return false;
  }
  const uint64_t frameMacroblocks =
    static_cast<uint64_t>((width + 15) / 16) * static_cast<uint64_t>((height + 15) / 16);
  return frameMacroblocks > kH264Level42MaxFrameMacroblocks ||
         frameMacroblocks * static_cast<uint64_t>(fps) > kH264Level42MaxMacroblocksPerSecond;
}

// Whether an HEVC or AV1 stream exceeds level 5.1 luma sample rate (e.g. 4K at 90 or 120 FPS).
inline bool ExceedsHevcAv1Level51(int width, int height, int fps) {
  if (width <= 0 || height <= 0 || fps <= 0) {
    return false;
  }
  return static_cast<uint64_t>(width) * static_cast<uint64_t>(height) * static_cast<uint64_t>(fps) >
         kLevel51MaxLumaSampleRate;
}

// The color range requested from the host. HDR10 uses limited range; forcing limited when HDR is on
// prevents PQ clipping on TVs that ignore full-range flags in HDR mode, while SDR (including 10-bit
// SDR when hdrMode is false) continues to honor the Full color range toggle.
inline int GetStreamColorRange(bool fullRange, bool hdrMode, int supportedVideoFormats) {
  if (hdrMode && (supportedVideoFormats & VIDEO_FORMAT_MASK_10BIT) != 0) {
    return COLOR_RANGE_LIMITED;
  }
  return fullRange ? COLOR_RANGE_FULL : COLOR_RANGE_LIMITED;
}

// Whether ServerCodecModeSupport from the host's /serverinfo can be trusted for codec negotiation.
// Hosts that omit it send 0; Sunshine can briefly report H.264-only before a virtual display appears
// and re-probes at launch. Treating only values advertising HEVC or AV1 as reliable prevents dropping
// HDR/10-bit or AV1 due to a stale pre-launch probe.
inline bool HasReliableHostCodecModes(int serverCodecModeSupport) {
  return serverCodecModeSupport > 0 &&
         (serverCodecModeSupport & (SCM_MASK_HEVC | SCM_MASK_AV1)) != 0;
}

// Choose supportedVideoFormats for the stream configuration.
// - H264 -> VIDEO_FORMAT_H264
// - HEVC -> Main10 when use10Bit (HDR or 10-bit SDR), else Main 8-bit
// - AV1  -> Main10/Main8 when the host can encode it (or codec modes are unavailable), PLUS same-bit-depth
//           HEVC as fallback so a host without AV1 (or without 10-bit AV1 when HEVC Main10 exists) falls
//           back to HEVC instead of H.264.
// - Unknown -> VIDEO_FORMAT_H264
inline int SelectSupportedVideoFormats(
    const std::string& videoCodec,
    bool use10Bit,
    int serverCodecModeSupport,
    bool* skippedAv1 = nullptr) {
  if (skippedAv1 != nullptr) {
    *skippedAv1 = false;
  }

  if (videoCodec == "H264") {
    return VIDEO_FORMAT_H264;
  }
  if (videoCodec == "HEVC") {
    return use10Bit ? VIDEO_FORMAT_H265_MAIN10 : VIDEO_FORMAT_H265;
  }
  if (videoCodec == "AV1") {
    bool hostLacksAv1 = false;
    if (HasReliableHostCodecModes(serverCodecModeSupport)) {
      if ((serverCodecModeSupport & SCM_MASK_AV1) == 0) {
        hostLacksAv1 = true;
      } else if (use10Bit &&
                 (serverCodecModeSupport & SCM_AV1_MAIN10) == 0 &&
                 (serverCodecModeSupport & SCM_HEVC_MAIN10) != 0) {
        hostLacksAv1 = true;
      }
    }
    if (skippedAv1 != nullptr) {
      *skippedAv1 = hostLacksAv1;
    }
    int formats = 0;
    if (!hostLacksAv1) {
      formats |= use10Bit ? VIDEO_FORMAT_AV1_MAIN10 : VIDEO_FORMAT_AV1_MAIN8;
    }
    formats |= use10Bit ? VIDEO_FORMAT_H265_MAIN10 : VIDEO_FORMAT_H265;
    return formats;
  }

  return VIDEO_FORMAT_H264;
}

// Compute the capped capacity to reserve for the video decode buffer.
// Capping avoids libc++ geometric doubling overshooting the 32 MiB ceiling inside the fixed WASM heap.
inline size_t CalculateDecodeBufferReserve(
    size_t currentCapacity,
    size_t neededLength,
    size_t maxBufferLength) {
  if (neededLength > maxBufferLength) {
    return 0;
  }
  if (neededLength <= currentCapacity) {
    return currentCapacity;
  }
  const size_t doubled = currentCapacity <= maxBufferLength / 2 ? currentCapacity * 2 : maxBufferLength;
  return std::min<size_t>(std::max<size_t>(doubled, neededLength), maxBufferLength);
}

inline void AppendBigEndianBytes(std::vector<unsigned char>& out, uint32_t value, int bytes) {
  for (int i = bytes - 1; i >= 0; --i) {
    out.push_back(static_cast<unsigned char>((value >> (8 * i)) & 0xFF));
  }
}

// Write an HEVC prefix SEI NAL unit (NAL type 39) with a single SEI message in Annex B format,
// inserting 0x03 emulation prevention bytes where needed.
inline size_t WriteHevcSeiNalUnit(
    unsigned char* out,
    size_t outCapacity,
    unsigned char payloadType,
    const std::vector<unsigned char>& payload) {
  if (out == nullptr || payload.size() > 254 || outCapacity < 6) {
    return 0;
  }

  std::vector<unsigned char> rbsp;
  rbsp.reserve(payload.size() + 3);
  rbsp.push_back(payloadType);
  rbsp.push_back(static_cast<unsigned char>(payload.size()));
  rbsp.insert(rbsp.end(), payload.begin(), payload.end());
  rbsp.push_back(0x80);

  // Measure escaped size before writing so we never overflow outCapacity
  size_t needed = 6;
  int zeroBytes = 0;
  for (unsigned char byte : rbsp) {
    if (zeroBytes >= 2 && byte <= 0x03) {
      needed++;
      zeroBytes = 0;
    }
    needed++;
    zeroBytes = (byte == 0x00) ? zeroBytes + 1 : 0;
  }
  if (needed > outCapacity) {
    return 0;
  }

  size_t size = 0;
  out[size++] = 0x00;
  out[size++] = 0x00;
  out[size++] = 0x00;
  out[size++] = 0x01;
  out[size++] = 0x4E;
  out[size++] = 0x01;

  zeroBytes = 0;
  for (unsigned char byte : rbsp) {
    if (zeroBytes >= 2 && byte <= 0x03) {
      out[size++] = 0x03;
      zeroBytes = 0;
    }
    out[size++] = byte;
    zeroBytes = (byte == 0x00) ? zeroBytes + 1 : 0;
  }

  return size;
}

// Write HDR10 static metadata as HEVC prefix SEI NAL units (payload type 137 Mastering Display
// Colour Volume and, when non-zero, payload type 144 Content Light Level Info).
// Returns bytes written (at most outCapacity, typically <= kMaxHdrMetadataSeiSize).
inline size_t WriteHevcHdrMetadataSei(
    unsigned char* out,
    const SS_HDR_METADATA& metadata,
    size_t outCapacity = kMaxHdrMetadataSeiSize) {
  size_t size = 0;

  // Mastering display colour volume (payload type 137): primaries in G, B, R order per ITU-T H.265
  std::vector<unsigned char> masteringDisplay;
  masteringDisplay.reserve(24);
  for (int primary : {1, 2, 0}) {
    AppendBigEndianBytes(masteringDisplay, metadata.displayPrimaries[primary].x, 2);
    AppendBigEndianBytes(masteringDisplay, metadata.displayPrimaries[primary].y, 2);
  }
  AppendBigEndianBytes(masteringDisplay, metadata.whitePoint.x, 2);
  AppendBigEndianBytes(masteringDisplay, metadata.whitePoint.y, 2);
  AppendBigEndianBytes(masteringDisplay, static_cast<uint32_t>(metadata.maxDisplayLuminance) * 10000u, 4);
  AppendBigEndianBytes(masteringDisplay, metadata.minDisplayLuminance, 4);
  const size_t mdcvBytes = WriteHevcSeiNalUnit(out + size, outCapacity - size, 137, masteringDisplay);
  if (mdcvBytes == 0) {
    return 0;
  }
  size += mdcvBytes;

  // Content light level info (payload type 144): MaxCLL and MaxFALL in cd/m2
  if (metadata.maxContentLightLevel != 0 || metadata.maxFrameAverageLightLevel != 0) {
    std::vector<unsigned char> contentLightLevel;
    contentLightLevel.reserve(4);
    AppendBigEndianBytes(contentLightLevel, metadata.maxContentLightLevel, 2);
    AppendBigEndianBytes(contentLightLevel, metadata.maxFrameAverageLightLevel, 2);
    const size_t cllBytes = WriteHevcSeiNalUnit(out + size, outCapacity - size, 144, contentLightLevel);
    size += cllBytes;
  }

  return size;
}
