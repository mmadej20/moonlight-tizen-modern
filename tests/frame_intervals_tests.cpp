#include "wasm/frame_intervals.hpp"

#include <cassert>
#include <cmath>
#include <cstdio>
#include <cstring>

static bool Near(double a, double b, double eps = 1e-6) {
  return std::fabs(a - b) <= eps;
}

int main() {
  // A host at a steady 60 FPS: the capture times come in milliseconds, one frame apart
  {
    FrameIntervalClock clock;
    FrameIntervalWindow window;
    ResetFrameIntervalClock(clock);
    ResetFrameIntervals(window);
    const uint32_t frameUs = 16667;
    for (int i = 0; i < 61; i++) {
      // 1000 / 60 is not whole in milliseconds: 16, 17, 17, ... per three frames
      RecordHostFrameInterval(clock, window, (uint32_t)((uint64_t)i * 1000 / 60), i);
    }
    assert(window.count == 60);
    FrameIntervalWindow empty;
    ResetFrameIntervals(empty);
    const FrameIntervalSummary summary = SummarizeFrameIntervals(empty, window, frameUs);
    assert(summary.count == 60);
    assert(summary.deviationMs < 1.0);
    assert(summary.p95Ms >= 16.0 && summary.p95Ms <= 17.0);
    assert(Near(summary.offCadencePercent, 0.0));
  }

  // A frame lost on the network does not count as a gap of the host: the interval is divided by the frame numbers
  {
    FrameIntervalClock clock;
    FrameIntervalWindow window;
    ResetFrameIntervalClock(clock);
    ResetFrameIntervals(window);
    RecordHostFrameInterval(clock, window, 0, 0);
    RecordHostFrameInterval(clock, window, 50, 3);  // frames 1 and 2 were lost: 50 ms / 3 frames
    assert(window.count == 1);
    assert(window.intervalsUs[0] == 16666);
  }

  // A pause longer than a second and a step back in time start over without an interval
  {
    FrameIntervalClock clock;
    FrameIntervalWindow window;
    ResetFrameIntervalClock(clock);
    ResetFrameIntervals(window);
    RecordHostFrameInterval(clock, window, 1000, 10);
    RecordHostFrameInterval(clock, window, 3000, 11);
    assert(window.count == 0);
    RecordHostFrameInterval(clock, window, 3016, 12);
    assert(window.count == 1);
    RecordHostFrameInterval(clock, window, 2000, 13);
    assert(window.count == 1);
    // The same frame number twice, or a frame number going back, gives no interval
    RecordHostFrameInterval(clock, window, 2016, 13);
    RecordHostFrameInterval(clock, window, 2032, 12);
    assert(window.count == 1);
  }

  // The player of the TV: each frame is one interval, a stall shows as a long one
  {
    FrameIntervalClock clock;
    FrameIntervalWindow window;
    ResetFrameIntervalClock(clock);
    ResetFrameIntervals(window);
    uint64_t now = 5000000;
    for (int i = 0; i < 20; i++) {
      RecordPlayerFrameInterval(clock, window, now);
      now += 16667;
    }
    now += 50000;  // a stall of about three frames
    RecordPlayerFrameInterval(clock, window, now);
    assert(window.count == 20);
    FrameIntervalWindow empty;
    ResetFrameIntervals(empty);
    const FrameIntervalSummary summary = SummarizeFrameIntervals(empty, window, 16667);
    assert(summary.count == 20);
    assert(summary.offCadencePercent > 4.0 && summary.offCadencePercent < 6.0);  // 1 of 20
    assert(summary.p95Ms >= 16.0);
    assert(summary.deviationMs > 5.0);
  }

  // The window takes no more than its room and a summary of nothing is empty
  {
    FrameIntervalWindow window;
    ResetFrameIntervals(window);
    for (int i = 0; i < kFrameIntervalWindowSize + 10; i++) {
      AddFrameInterval(window, 16000);
    }
    assert(window.count == kFrameIntervalWindowSize);
    FrameIntervalWindow empty;
    ResetFrameIntervals(empty);
    const FrameIntervalSummary none = SummarizeFrameIntervals(empty, empty, 16667);
    assert(none.count == 0);
    char line[160];
    assert(FormatFrameIntervalLine("Host", none, line, sizeof(line)) == 0);
    assert(line[0] == 0);
  }

  // The line of the overlay, and a buffer that is too short
  {
    FrameIntervalSummary summary = {};
    summary.count = 10;
    summary.deviationMs = 0.47;
    summary.p95Ms = 17.0;
    summary.offCadencePercent = 0.0;
    char line[160];
    const int ret = FormatFrameIntervalLine("Host", summary, line, sizeof(line));
    assert(ret > 0);
    assert(std::strcmp(line, "Host frame intervals: deviation 0.47 ms, p95 17.0 ms, 0.0% off cadence\n") == 0);
    char tiny[8];
    assert(FormatFrameIntervalLine("Host", summary, tiny, sizeof(tiny)) == -1);
    assert(tiny[0] == 0);
    assert(FormatFrameIntervalLine("Host", summary, tiny, 0) == -1);
  }

  std::printf("frame intervals tests passed\n");
  return 0;
}
