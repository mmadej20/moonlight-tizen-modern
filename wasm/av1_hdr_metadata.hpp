#pragma once
// HDR10 static metadata for AV1 keyframes, inserted as metadata OBUs (AV1 specification sections 5.8 and 6.7) right
// after the sequence header OBU of a temporal unit when the host didn't already include them.
// The header has no Emscripten dependencies so native tests can check it directly with ASan/UBSan.

#include <cstddef>
#include <cstdint>
#include <cstring>

#include <Limelight.h>

constexpr uint8_t kAv1ObuSequenceHeader = 1;
constexpr uint8_t kAv1ObuMetadata = 5;
constexpr uint8_t kAv1MetadataTypeHdrCll = 1;
constexpr uint8_t kAv1MetadataTypeHdrMdcv = 2;

// Payloads of the two metadata types:
// - MDCV: 3 RGB primaries (2x16 bits each), white point (2x16 bits), max/min luminance (2x32 bits) = 24 bytes
// - CLL: max_cll (16 bits) + max_fall (16 bits) = 4 bytes
constexpr size_t kAv1MdcvPayloadSize = 24;
constexpr size_t kAv1CllPayloadSize = 4;

// Size of a metadata OBU: 1-byte header + 1-byte leb128 size + 1-byte leb128 type + payload + 1-byte trailing bits
constexpr size_t Av1MetadataObuSize(size_t payloadSize) {
  return 1 + 1 + 1 + payloadSize + 1;
}

// Maximum bytes that InsertAv1HdrMetadata() adds to a temporal unit (both MDCV and CLL OBUs)
constexpr size_t kAv1HdrMetadataMaxSize =
  Av1MetadataObuSize(kAv1MdcvPayloadSize) + Av1MetadataObuSize(kAv1CllPayloadSize);

// Read an unsigned leb128 value (at most 8 bytes per AV1 spec) at offset and advance offset past it.
inline bool ReadAv1Leb128(const unsigned char* data, size_t length, size_t& offset, uint32_t& value) {
  uint64_t result = 0;
  for (int i = 0; i < 8; i++) {
    if (offset >= length) {
      return false;
    }
    const unsigned char byte = data[offset++];
    result |= static_cast<uint64_t>(byte & 0x7F) << (7 * i);
    if ((byte & 0x80) == 0) {
      if (result > 0xFFFFFFFFull) {
        return false;
      }
      value = static_cast<uint32_t>(result);
      return true;
    }
  }
  return false;
}

struct Av1TemporalUnitInfo {
  size_t sequenceHeaderEnd = 0;
  bool hasHdrMetadata = false;
  bool complete = false;
};

// Walk OBUs of a low-overhead bitstream temporal unit (every OBU has obu_has_size_field=1).
inline Av1TemporalUnitInfo ScanAv1TemporalUnit(const unsigned char* data, size_t length) {
  Av1TemporalUnitInfo info;
  if (data == nullptr) {
    return info;
  }
  size_t offset = 0;
  while (offset < length) {
    const unsigned char header = data[offset];
    // obu_forbidden_bit (bit 7) must be 0, obu_has_size_field (bit 1) must be 1
    if ((header & 0x80) != 0 || (header & 0x02) == 0) {
      return info;
    }
    const uint8_t type = (header >> 3) & 0x0F;
    const size_t headerLen = (header & 0x04) != 0 ? 2 : 1;
    if (headerLen > length - offset) {
      return info;
    }
    offset += headerLen;
    uint32_t size = 0;
    if (!ReadAv1Leb128(data, length, offset, size) || size > length - offset) {
      return info;
    }
    if (type == kAv1ObuSequenceHeader && info.sequenceHeaderEnd == 0) {
      info.sequenceHeaderEnd = offset + size;
    } else if (type == kAv1ObuMetadata && size > 0) {
      size_t metadataOffset = offset;
      uint32_t metadataType = 0;
      if (ReadAv1Leb128(data, offset + size, metadataOffset, metadataType) &&
          (metadataType == kAv1MetadataTypeHdrCll || metadataType == kAv1MetadataTypeHdrMdcv)) {
        info.hasHdrMetadata = true;
      }
    }
    offset += size;
  }
  info.complete = true;
  return info;
}

inline unsigned char* WriteAv1BigEndian(unsigned char* out, uint32_t value, int bytes) {
  for (int i = bytes - 1; i >= 0; i--) {
    *out++ = static_cast<unsigned char>((value >> (8 * i)) & 0xFF);
  }
  return out;
}

// Chromaticity coordinate normalized to 50,000 -> 0.16 fixed point, rounded
inline uint16_t Av1Chromaticity(uint16_t normalizedTo50000) {
  const uint32_t value = (static_cast<uint32_t>(normalizedTo50000) * 65536u + 25000u) / 50000u;
  return value > 0xFFFF ? 0xFFFF : static_cast<uint16_t>(value);
}

inline size_t WriteAv1MetadataObu(
    unsigned char* out,
    uint8_t metadataType,
    const unsigned char* payload,
    size_t payloadSize) {
  unsigned char* start = out;
  *out++ = static_cast<unsigned char>((kAv1ObuMetadata << 3) | 0x02);
  *out++ = static_cast<unsigned char>(1 + payloadSize + 1);
  *out++ = metadataType;
  std::memcpy(out, payload, payloadSize);
  out += payloadSize;
  *out++ = 0x80;
  return static_cast<size_t>(out - start);
}

inline size_t WriteAv1HdrMetadataObus(unsigned char* out, const SS_HDR_METADATA& metadata) {
  size_t size = 0;

  unsigned char mdcv[kAv1MdcvPayloadSize];
  unsigned char* field = mdcv;
  // primary_chromaticity_x/y[i] for red, green, blue (same order as moonlight-common-c)
  for (int primary = 0; primary < 3; primary++) {
    field = WriteAv1BigEndian(field, Av1Chromaticity(metadata.displayPrimaries[primary].x), 2);
    field = WriteAv1BigEndian(field, Av1Chromaticity(metadata.displayPrimaries[primary].y), 2);
  }
  field = WriteAv1BigEndian(field, Av1Chromaticity(metadata.whitePoint.x), 2);
  field = WriteAv1BigEndian(field, Av1Chromaticity(metadata.whitePoint.y), 2);
  // luminance_max: 24.8 fixed point from whole cd/m2
  field = WriteAv1BigEndian(field, static_cast<uint32_t>(metadata.maxDisplayLuminance) * 256u, 4);
  // luminance_min: 18.14 fixed point from units of 0.0001 cd/m2, rounded
  WriteAv1BigEndian(field, (static_cast<uint32_t>(metadata.minDisplayLuminance) * 16384u + 5000u) / 10000u, 4);
  size += WriteAv1MetadataObu(out + size, kAv1MetadataTypeHdrMdcv, mdcv, sizeof(mdcv));

  if (metadata.maxContentLightLevel != 0 || metadata.maxFrameAverageLightLevel != 0) {
    unsigned char cll[kAv1CllPayloadSize];
    WriteAv1BigEndian(
      WriteAv1BigEndian(cll, metadata.maxContentLightLevel, 2),
      metadata.maxFrameAverageLightLevel,
      2);
    size += WriteAv1MetadataObu(out + size, kAv1MetadataTypeHdrCll, cll, sizeof(cll));
  }

  return size;
}

enum class Av1HdrMetadataResult {
  kInserted,
  kNoSequenceHeader,
  kAlreadyPresent,
};

// Insert HDR metadata OBUs right after the sequence header of the temporal unit in data.
// Caller must ensure data has at least length + kAv1HdrMetadataMaxSize bytes of space.
inline Av1HdrMetadataResult InsertAv1HdrMetadata(
    unsigned char* data,
    size_t& length,
    const SS_HDR_METADATA& metadata) {
  const Av1TemporalUnitInfo info = ScanAv1TemporalUnit(data, length);
  if (!info.complete || info.sequenceHeaderEnd == 0) {
    return Av1HdrMetadataResult::kNoSequenceHeader;
  }
  if (info.hasHdrMetadata) {
    return Av1HdrMetadataResult::kAlreadyPresent;
  }
  unsigned char obus[kAv1HdrMetadataMaxSize];
  const size_t size = WriteAv1HdrMetadataObus(obus, metadata);
  std::memmove(data + info.sequenceHeaderEnd + size, data + info.sequenceHeaderEnd, length - info.sequenceHeaderEnd);
  std::memcpy(data + info.sequenceHeaderEnd, obus, size);
  length += size;
  return Av1HdrMetadataResult::kInserted;
}
