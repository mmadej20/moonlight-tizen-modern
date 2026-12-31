#pragma once
// Adaptive EMSS catch-up after the TV media player runs dry (e.g. brief Wi-Fi stall).
// When packets arrive back-to-back after endSeconds < nowSeconds, trims the queued backlog
// down to target (starting at 100 ms, rising up to 300 ms if stalls repeat within 120 s).
// Only touched on the audio thread between AudDecInit() and AudDecCleanup().

#include <cstdint>

constexpr double kAudioCatchUpSeconds = 1.0;
constexpr double kAudioCatchUpTargetSeconds = 0.1;
constexpr double kAudioCatchUpRepeatSeconds = 120.0;
constexpr double kAudioCatchUpMaxTargetSeconds = 0.3;
// Gaps longer than this indicate host silence/pause rather than a network stall
constexpr double kAudioCatchUpMaxStallGapSeconds = 1.0;

struct AudioCatchUp {
  double until = 0.0;
  double target = kAudioCatchUpTargetSeconds;
  double raise = 0.0;
  double lastOverTarget = -1.0;
  bool running = false;
  bool skipping = false;
  uint32_t stalls = 0;
  uint32_t skipped = 0;
  uint32_t raises = 0;

  void Reset() {
    until = 0.0;
    target = kAudioCatchUpTargetSeconds;
    raise = 0.0;
    lastOverTarget = -1.0;
    running = false;
    skipping = false;
    stalls = 0;
    skipped = 0;
    raises = 0;
  }

  bool Update(double nowSeconds, double endSeconds) {
    if (endSeconds > 0.0 && endSeconds < nowSeconds) {
      until = nowSeconds + kAudioCatchUpSeconds;
      running = true;
      skipping = false;
      const double dry = nowSeconds - endSeconds;
      const bool again = lastOverTarget >= 0.0 && nowSeconds - lastOverTarget <= kAudioCatchUpRepeatSeconds;
      raise = (again && dry <= kAudioCatchUpMaxStallGapSeconds) ? dry : 0.0;
    } else if (running && nowSeconds >= until) {
      running = false;
      raise = 0.0;
    }
    return running;
  }

  bool Skips(double nowSeconds, double endSeconds) {
    if (!running || nowSeconds + target >= endSeconds) {
      return false;
    }
    lastOverTarget = nowSeconds;
    if (raise > 0.0 && target < kAudioCatchUpMaxTargetSeconds) {
      target = target + raise < kAudioCatchUpMaxTargetSeconds ? target + raise : kAudioCatchUpMaxTargetSeconds;
      raises++;
    }
    raise = 0.0;
    if (nowSeconds + target >= endSeconds) {
      return false;
    }
    if (!skipping) {
      skipping = true;
      stalls++;
    }
    skipped++;
    return true;
  }
};
