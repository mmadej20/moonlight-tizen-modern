#include "wasm/av1_hdr_metadata.hpp"

#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <iostream>
#include <vector>

#define CHECK(cond) do { \
  if (!(cond)) { \
    std::fprintf(stderr, "CHECK failed at %s:%d: %s\n", __FILE__, __LINE__, #cond); \
    std::exit(1); \
  } \
} while (0)

static SS_HDR_METADATA makeSampleMetadata(uint16_t maxCll, uint16_t maxFall) {
  SS_HDR_METADATA m = {};
  m.displayPrimaries[0] = {35400, 14600}; // R
  m.displayPrimaries[1] = {8500, 39850};  // G
  m.displayPrimaries[2] = {6550, 2300};   // B
  m.whitePoint = {15635, 16450};
  m.maxDisplayLuminance = 1000;
  m.minDisplayLuminance = 50; // 0.0050 cd/m2
  m.maxContentLightLevel = maxCll;
  m.maxFrameAverageLightLevel = maxFall;
  return m;
}

static uint16_t readBe16(const unsigned char* p) {
  return static_cast<uint16_t>((static_cast<uint16_t>(p[0]) << 8) | p[1]);
}

static uint32_t readBe32(const unsigned char* p) {
  return (static_cast<uint32_t>(p[0]) << 24) |
         (static_cast<uint32_t>(p[1]) << 16) |
         (static_cast<uint32_t>(p[2]) << 8) |
         static_cast<uint32_t>(p[3]);
}

static void testInsertMdcvAndCllAfterSequenceHeader() {
  // Temporal unit: TD OBU (type 2, size 0) + Sequence Header OBU (type 1, size 4) + Frame OBU (type 6, size 3)
  std::vector<unsigned char> buf = {
    0x12, 0x00,                         // OBU_TEMPORAL_DELIMITER (type 2, has_size=1, size=0)
    0x0A, 0x04, 0x11, 0x22, 0x33, 0x44, // OBU_SEQUENCE_HEADER (type 1, has_size=1, size=4)
    0x32, 0x03, 0xAA, 0xBB, 0xCC        // OBU_FRAME (type 6, has_size=1, size=3)
  };
  size_t len = buf.size();
  buf.resize(len + kAv1HdrMetadataMaxSize, 0);

  const SS_HDR_METADATA meta = makeSampleMetadata(1000, 400);
  const Av1HdrMetadataResult res = InsertAv1HdrMetadata(buf.data(), len, meta);
  CHECK(res == Av1HdrMetadataResult::kInserted);
  CHECK(len == 13 + kAv1HdrMetadataMaxSize);

  // Re-scanning the updated temporal unit succeeds and detects existing HDR metadata
  const Av1TemporalUnitInfo after = ScanAv1TemporalUnit(buf.data(), len);
  CHECK(after.complete);
  CHECK(after.sequenceHeaderEnd == 8);
  CHECK(after.hasHdrMetadata);

  // Verify MDCV OBU right after sequence header (offset 8)
  const unsigned char* mdcvObu = buf.data() + 8;
  CHECK(mdcvObu[0] == ((kAv1ObuMetadata << 3) | 0x02));
  CHECK(mdcvObu[1] == 26); // type(1) + payload(24) + trailing(1)
  CHECK(mdcvObu[2] == kAv1MetadataTypeHdrMdcv);
  const unsigned char* p = mdcvObu + 3;
  // Red primary x = round(35400 * 65536 / 50000) = 46399
  CHECK(readBe16(p) == Av1Chromaticity(35400));
  CHECK(readBe16(p + 2) == Av1Chromaticity(14600));
  // luminance_max = 1000 * 256
  CHECK(readBe32(p + 16) == 1000u * 256u);
  // luminance_min = round(50 * 16384 / 10000) = 82
  CHECK(readBe32(p + 20) == 82u);
  CHECK(mdcvObu[27] == 0x80);

  // Verify CLL OBU immediately follows MDCV OBU (offset 8 + 28 = 36)
  const unsigned char* cllObu = buf.data() + 36;
  CHECK(cllObu[0] == ((kAv1ObuMetadata << 3) | 0x02));
  CHECK(cllObu[1] == 6); // type(1) + payload(4) + trailing(1)
  CHECK(cllObu[2] == kAv1MetadataTypeHdrCll);
  CHECK(readBe16(cllObu + 3) == 1000u);
  CHECK(readBe16(cllObu + 5) == 400u);
  CHECK(cllObu[7] == 0x80);

  // Original frame OBU is intact right after metadata OBUs
  const unsigned char* frameObu = buf.data() + 8 + kAv1HdrMetadataMaxSize;
  CHECK(frameObu[0] == 0x32 && frameObu[1] == 0x03 && frameObu[2] == 0xAA && frameObu[3] == 0xBB && frameObu[4] == 0xCC);

  // Inserting a second time must return kAlreadyPresent and leave length unchanged
  const size_t beforeSecond = len;
  buf.resize(len + kAv1HdrMetadataMaxSize, 0);
  CHECK(InsertAv1HdrMetadata(buf.data(), len, meta) == Av1HdrMetadataResult::kAlreadyPresent);
  CHECK(len == beforeSecond);
}

static void testOmitsCllWhenLightLevelsZero() {
  std::vector<unsigned char> buf = {
    0x0A, 0x02, 0x01, 0x02, // Sequence header
    0x32, 0x01, 0xFF        // Frame
  };
  size_t len = buf.size();
  buf.resize(len + kAv1HdrMetadataMaxSize, 0);

  const SS_HDR_METADATA meta = makeSampleMetadata(0, 0);
  CHECK(InsertAv1HdrMetadata(buf.data(), len, meta) == Av1HdrMetadataResult::kInserted);
  CHECK(len == 7 + Av1MetadataObuSize(kAv1MdcvPayloadSize));
}

static void testRejectsMissingSeqHeaderAndMalformedObus() {
  const SS_HDR_METADATA meta = makeSampleMetadata(1000, 400);

  // Frame OBU only (no sequence header)
  std::vector<unsigned char> noSeq = {0x32, 0x02, 0xAA, 0xBB};
  size_t len = noSeq.size();
  noSeq.resize(len + kAv1HdrMetadataMaxSize, 0);
  CHECK(InsertAv1HdrMetadata(noSeq.data(), len, meta) == Av1HdrMetadataResult::kNoSequenceHeader);
  CHECK(len == 4);

  // Forbidden bit set
  std::vector<unsigned char> badForbidden = {0x8A, 0x01, 0x00};
  len = badForbidden.size();
  CHECK(!ScanAv1TemporalUnit(badForbidden.data(), len).complete);

  // Missing obu_has_size_field bit
  std::vector<unsigned char> noSizeField = {0x08, 0x01, 0x00};
  CHECK(!ScanAv1TemporalUnit(noSizeField.data(), noSizeField.size()).complete);

  // Truncated OBU payload
  std::vector<unsigned char> truncated = {0x0A, 0x10, 0x01, 0x02};
  CHECK(!ScanAv1TemporalUnit(truncated.data(), truncated.size()).complete);

  // Extension flag on last byte with no extension byte present
  std::vector<unsigned char> truncatedExt = {0x0E};
  CHECK(!ScanAv1TemporalUnit(truncatedExt.data(), truncatedExt.size()).complete);
}

int main() {
  testInsertMdcvAndCllAfterSequenceHeader();
  testOmitsCllWhenLightLevelsZero();
  testRejectsMissingSeqHeaderAndMalformedObus();
  std::cout << "av1_hdr_metadata_tests: PASS\n";
  return 0;
}
