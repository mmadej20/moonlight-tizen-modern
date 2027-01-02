#include <cmath>
#include <cstdio>
#include <cstdlib>

#include "wasm/audio_catch_up.hpp"

#define CHECK(cond) do { \
  if (!(cond)) { \
    std::fprintf(stderr, "CHECK failed at line %d: %s\n", __LINE__, #cond); \
    std::exit(1); \
  } \
} while (0)

static bool Near(double a, double b) {
  return std::fabs(a - b) < 1e-9;
}

static void TestInitialPacketAndHostPause(void) {
  AudioCatchUp cu;
  CHECK(!cu.Update(0.0, 0.0));
  CHECK(!cu.Skips(0.0, 0.5));

  // Host pause (endSeconds < nowSeconds), then real-time packets (no backlog over target)
  CHECK(cu.Update(5.0, 1.0));
  CHECK(!cu.Skips(5.0, 1.0));
  CHECK(!cu.Skips(5.01, 5.05));
  CHECK(cu.stalls == 0 && cu.skipped == 0 && cu.raises == 0);
  CHECK(Near(cu.target, kAudioCatchUpTargetSeconds));

  // Window closes after kAudioCatchUpSeconds (1.0 s)
  CHECK(!cu.Update(6.0, 6.01));
}

static void TestSingleStallTrimsBacklog(void) {
  AudioCatchUp cu;
  // Player ran dry by 150 ms
  CHECK(cu.Update(2.0, 1.85));
  // First back-to-back packets fit under 100 ms target
  CHECK(!cu.Skips(2.0, 2.09));
  // Packet pushing queued sound beyond 100 ms target gets skipped
  CHECK(cu.Skips(2.0, 2.15));
  CHECK(cu.Skips(2.0, 2.15));
  CHECK(cu.stalls == 1);
  CHECK(cu.skipped == 2);
  CHECK(cu.raises == 0);
  CHECK(Near(cu.target, 0.1));
}

static void TestRepeatStallRaisesTargetUpToMax(void) {
  AudioCatchUp cu;
  // First stall with backlog beyond 100 ms sets lastOverTarget = 2.0
  CHECK(cu.Update(2.0, 1.85));
  CHECK(cu.Skips(2.0, 2.15));
  CHECK(cu.stalls == 1 && cu.skipped == 1 && cu.raises == 0);

  // Repeat stall 30 s later, dry by 120 ms -> raises target from 100 ms to 220 ms
  CHECK(cu.Update(32.0, 31.88));
  // Packet at 2.18 s lead would exceed old 100 ms target, so it triggers raise and is kept
  CHECK(!cu.Skips(32.0, 32.18));
  CHECK(Near(cu.target, 0.22));
  CHECK(cu.raises == 1);

  // Another stall 20 s later, dry by 250 ms -> clamps at 300 ms max
  CHECK(cu.Update(52.0, 51.75));
  CHECK(cu.Skips(52.0, 52.35));
  CHECK(Near(cu.target, kAudioCatchUpMaxTargetSeconds));
  CHECK(cu.raises == 2);
  CHECK(cu.stalls == 2 && cu.skipped == 2);

  // Reset restores initial state
  cu.Reset();
  CHECK(!cu.running && cu.stalls == 0 && cu.skipped == 0 && cu.raises == 0);
  CHECK(Near(cu.target, kAudioCatchUpTargetSeconds));
}

static void TestLongSilenceDoesNotRaiseTarget(void) {
  AudioCatchUp cu;
  CHECK(cu.Update(2.0, 1.85));
  CHECK(cu.Skips(2.0, 2.15));
  CHECK(Near(cu.target, 0.1));

  // Host goes silent for 10 seconds within the 120 s repeat window -> must not raise target
  CHECK(cu.Update(12.0, 2.0));
  CHECK(cu.Skips(12.0, 12.20));
  CHECK(Near(cu.target, 0.1));
  CHECK(cu.raises == 0);
}

int main() {
  TestInitialPacketAndHostPause();
  TestSingleStallTrimsBacklog();
  TestRepeatStallRaisesTargetUpToMax();
  TestLongSilenceDoesNotRaiseTarget();
  std::puts("audio_catch_up_tests: PASS");
  return 0;
}
