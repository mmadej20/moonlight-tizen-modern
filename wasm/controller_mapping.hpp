#pragma once
// Per-controller button mapping and stick calibration (Settings > Input Settings > Button mapping).
// Format (one line per controller): <16 comma-separated targets>;<12 comma-separated calibration values or empty>;<id or *>
// Physical buttons drive shortcut combos (Stream Menu, stop stream, perf stats, mouse emulation toggle) first.
// Kept standalone so native tests can verify it directly.

#include <algorithm>
#include <cmath>
#include <cstdlib>
#include <cstring>
#include <string>
#include <vector>

constexpr int kMappedButtons = 16;
constexpr int kMappedLeftTrigger = 6;
constexpr int kMappedRightTrigger = 7;
constexpr int kButtonUnmapped = -1;
constexpr size_t kControllerIdBytes = 63;
constexpr const char* kAllControllersId = "*";
constexpr double kMinCalibratedRange = 0.25;
constexpr double kMaxCalibratedCentre = 0.5;

struct StickCalibration {
  bool valid = false;
  double centreX = 0.0;
  double centreY = 0.0;
  double minX = -1.0;
  double maxX = 1.0;
  double minY = -1.0;
  double maxY = 1.0;
};

struct ControllerMapping {
  std::string id;
  int targets[kMappedButtons];
  StickCalibration sticks[2];

  ControllerMapping() {
    for (int i = 0; i < kMappedButtons; ++i) {
      targets[i] = i;
    }
  }
};

using ControllerMappings = std::vector<ControllerMapping>;

// Truncate a UTF-8 controller id to at most kControllerIdBytes without splitting a multi-byte character,
// matching ButtonMapping.streamControllerId() in wasm/platform/button_mapping.js.
inline std::string TruncateControllerId(const std::string& id) {
  if (id.size() <= kControllerIdBytes) {
    return id;
  }
  size_t end = kControllerIdBytes;
  while (end > 0 && (static_cast<unsigned char>(id[end]) & 0xC0) == 0x80) {
    --end;
  }
  if (end == 0) {
    return std::string();
  }
  const unsigned char lead = static_cast<unsigned char>(id[end]);
  const size_t seqLen = (lead < 0x80) ? 1 : ((lead & 0xE0) == 0xC0 ? 2 : ((lead & 0xF0) == 0xE0 ? 3 : ((lead & 0xF8) == 0xF0 ? 4 : 1)));
  if (end + seqLen <= kControllerIdBytes) {
    return id.substr(0, end + seqLen);
  }
  return id.substr(0, end);
}

inline bool HasCustomButtonTargets(const ControllerMapping& mapping) {
  for (int i = 0; i < kMappedButtons; ++i) {
    if (mapping.targets[i] != i) {
      return true;
    }
  }
  return false;
}

inline bool IsCalibratedAxis(double centre, double minimum, double maximum) {
  return std::isfinite(centre) && std::isfinite(minimum) && std::isfinite(maximum) &&
    std::fabs(centre) <= kMaxCalibratedCentre && minimum >= -1.0 && maximum <= 1.0 &&
    centre - minimum >= kMinCalibratedRange && maximum - centre >= kMinCalibratedRange;
}

inline bool ParseNumberList(const std::string& text, int count, double* values) {
  const char* cursor = text.c_str();
  for (int i = 0; i < count; ++i) {
    char* end = nullptr;
    values[i] = std::strtod(cursor, &end);
    if (end == cursor || (i + 1 < count && *end != ',') || (i + 1 == count && *end != '\0')) {
      return false;
    }
    cursor = end + 1;
  }
  return true;
}

inline bool ParseControllerMappingLine(const std::string& line, ControllerMapping* mapping) {
  const size_t first = line.find(';');
  const size_t second = first == std::string::npos ? std::string::npos : line.find(';', first + 1);
  if (second == std::string::npos || second + 1 >= line.size()) {
    return false;
  }
  double targets[kMappedButtons];
  if (!ParseNumberList(line.substr(0, first), kMappedButtons, targets)) {
    return false;
  }
  ControllerMapping result;
  for (int i = 0; i < kMappedButtons; ++i) {
    const double target = targets[i];
    if (!std::isfinite(target) || target != std::floor(target) ||
        target < kButtonUnmapped || target >= kMappedButtons) {
      return false;
    }
    result.targets[i] = static_cast<int>(target);
  }
  const std::string calibration = line.substr(first + 1, second - first - 1);
  double values[12];
  if (!calibration.empty() && ParseNumberList(calibration, 12, values)) {
    for (int stick = 0; stick < 2; ++stick) {
      const double* v = values + stick * 6;
      if (IsCalibratedAxis(v[0], v[2], v[3]) && IsCalibratedAxis(v[1], v[4], v[5])) {
        StickCalibration& c = result.sticks[stick];
        c.valid = true;
        c.centreX = v[0];
        c.centreY = v[1];
        c.minX = v[2];
        c.maxX = v[3];
        c.minY = v[4];
        c.maxY = v[5];
      }
    }
  }
  result.id = TruncateControllerId(line.substr(second + 1));
  *mapping = result;
  return true;
}

inline ControllerMappings ParseControllerMappings(const std::string& text) {
  ControllerMappings mappings;
  size_t start = 0;
  while (start < text.size()) {
    size_t end = text.find('\n', start);
    if (end == std::string::npos) {
      end = text.size();
    }
    ControllerMapping mapping;
    std::string line = text.substr(start, end - start);
    if (!line.empty() && line.back() == '\r') {
      line.pop_back();
    }
    if (ParseControllerMappingLine(line, &mapping)) {
      mappings.push_back(mapping);
    }
    start = end + 1;
  }
  return mappings;
}

inline int FindControllerMapping(const ControllerMappings& mappings, const char* id) {
  const std::string key = TruncateControllerId(std::string(id ? id : ""));
  int all = -1;
  for (size_t i = 0; i < mappings.size(); ++i) {
    if (mappings[i].id == key) {
      return static_cast<int>(i);
    }
    if (mappings[i].id == kAllControllersId) {
      all = static_cast<int>(i);
    }
  }
  return all;
}

inline void MapButtons(const int targets[kMappedButtons], const int* physicalPressed, const double* physicalValues,
                       int count, bool pressed[kMappedButtons], double values[kMappedButtons]) {
  for (int i = 0; i < kMappedButtons; ++i) {
    pressed[i] = false;
    values[i] = 0.0;
  }
  const int limit = std::min(count, kMappedButtons);
  for (int i = 0; i < limit; ++i) {
    const int target = targets[i];
    if (target < 0 || target >= kMappedButtons) {
      continue;
    }
    pressed[target] = pressed[target] || physicalPressed[i] != 0;
    values[target] = std::max(values[target], physicalValues[i]);
  }
}

inline double CalibrateAxis(double value, double centre, double minimum, double maximum) {
  if (!std::isfinite(value)) {
    return 0.0;
  }
  const double scaled = value >= centre
    ? (value - centre) / (maximum - centre)
    : (value - centre) / (centre - minimum);
  return std::max(-1.0, std::min(1.0, scaled));
}

// Mouse emulation deadzone + quadratic response curve for smooth pointer and scroll control
inline double ApplyMouseStickCurve(double normalized, double deadzone) {
  const double mag = std::fabs(normalized);
  if (mag <= deadzone || !std::isfinite(mag)) {
    return 0.0;
  }
  const double scaled = std::min(1.0, (mag - deadzone) / (1.0 - deadzone));
  return scaled * scaled;
}
