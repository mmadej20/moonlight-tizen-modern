#include "wasm/compact_stats.hpp"

#include <cassert>
#include <cstdio>
#include <cstring>
#include <string>

int main() {
  // The levels step Off, Compact, Full, Off and anything unknown is Off
  assert(NextPerformanceStatsLevel(kPerformanceStatsOff) == kPerformanceStatsCompact);
  assert(NextPerformanceStatsLevel(kPerformanceStatsCompact) == kPerformanceStatsFull);
  assert(NextPerformanceStatsLevel(kPerformanceStatsFull) == kPerformanceStatsOff);
  assert(CyclePerformanceStatsLevel(kPerformanceStatsCompact) == kPerformanceStatsFull);
  assert(ClampPerformanceStatsLevel(-1) == kPerformanceStatsOff);
  assert(ClampPerformanceStatsLevel(3) == kPerformanceStatsOff);
  assert(NextPerformanceStatsLevel(42) == kPerformanceStatsCompact);

  assert(FormatPerformanceStatsLevelMessage(1) == "StatLevelMsg: 1");
  assert(FormatPerformanceStatsLevelMessage(99) == "StatLevelMsg: 0");

  // The full statistics come at the first window of the level and then at every second one
  {
    int skip = 0;
    assert(!IsFullStatsWindowDue(kPerformanceStatsOff, skip));
    assert(!IsFullStatsWindowDue(kPerformanceStatsCompact, skip));
    assert(IsFullStatsWindowDue(kPerformanceStatsFull, skip));
    assert(!IsFullStatsWindowDue(kPerformanceStatsFull, skip));
    assert(IsFullStatsWindowDue(kPerformanceStatsFull, skip));
    assert(!IsFullStatsWindowDue(kPerformanceStatsFull, skip));
    // Leaving the level starts over
    assert(!IsFullStatsWindowDue(kPerformanceStatsCompact, skip));
    assert(skip == 0);
    assert(IsFullStatsWindowDue(kPerformanceStatsFull, skip));
  }

  // The compact message
  {
    CompactVideoStats stats = {};
    stats.width = 3840;
    stats.height = 2160;
    stats.fps = 60;
    stats.codec = "HEVC";
    stats.tenBit = true;
    stats.hdr = true;
    stats.renderedFps = 59.94f;
    stats.bitrateMbps = 74.2f;
    stats.rttMs = 3;
    stats.networkDropPercent = 0.1f;
    stats.waitPacingMs = 6.3f;
    char out[320];
    const int ret = FormatCompactStatsMessage(stats, out, sizeof(out));
    assert(ret > 0);
    assert(std::strcmp(out,
      "StatCompactMsg: {\"w\":3840,\"h\":2160,\"fps\":60,\"codec\":\"HEVC\",\"bits\":10,\"hdr\":1,\"rfps\":59.94,"
      "\"mbps\":74.2,\"rtt\":3,\"drop\":0.10,\"delay\":6.3}") == 0);

    // Unknown figures are null
    stats.rttMs = 0;
    stats.networkDropPercent = -1.0f;
    stats.waitPacingMs = -1.0f;
    stats.tenBit = false;
    stats.hdr = false;
    assert(FormatCompactStatsMessage(stats, out, sizeof(out)) > 0);
    assert(std::strstr(out, "\"rtt\":null") != nullptr);
    assert(std::strstr(out, "\"drop\":null") != nullptr);
    assert(std::strstr(out, "\"delay\":null") != nullptr);
    assert(std::strstr(out, "\"bits\":8,\"hdr\":0") != nullptr);

    // A null codec is an empty string, and a buffer that is too short is refused
    stats.codec = nullptr;
    assert(FormatCompactStatsMessage(stats, out, sizeof(out)) > 0);
    assert(std::strstr(out, "\"codec\":\"\"") != nullptr);
    char tiny[16];
    assert(FormatCompactStatsMessage(stats, tiny, sizeof(tiny)) == -1);
    assert(tiny[0] == 0);

    // -0.0 normalizes to positive 0.0 and tiny number buffers fall back to null
    char num[4];
    assert(FormatCompactStatsNumber(num, sizeof(num), -0.0, 1) > 0);
    assert(std::strcmp(num, "0.0") == 0);
    char tinyNum[5];
    assert(FormatCompactStatsNumber(tinyNum, sizeof(tinyNum), 12345.67, 2) > 0);
    assert(std::strcmp(tinyNum, "null") == 0);
  }

  // The full message carries the figures of the graph on the first line, then the text
  {
    StatsGraphPoint point = {};
    point.rttMs = 3;
    point.networkDroppedFrames = 2;
    assert(FormatFullStatsMessage(point, "Video stream: 3840x2160\n") ==
           "StatMsg: {\"rtt\":3,\"lost\":2}\nVideo stream: 3840x2160\n");
    point.rttMs = 0;
    assert(FormatFullStatsMessage(point, nullptr) == "StatMsg: {\"rtt\":null,\"lost\":2}\n");
  }

  std::printf("compact stats tests passed\n");
  return 0;
}
