#pragma once
// Controller type announced to the host in LiSendControllerArrivalEvent (wasm/gamepad.cpp).
// Kept standalone so native tests can verify it directly.

#include <cctype>
#include <cstdint>
#include <cstring>
#include <string>

#include <Limelight.h>

namespace controller_type_detail {

inline int ReadHex4(const std::string& text, size_t position) {
  if (position + 4 > text.size()) {
    return -1;
  }
  int value = 0;
  for (size_t i = position; i < position + 4; ++i) {
    const char c = text[i];
    if (c >= '0' && c <= '9') {
      value = value * 16 + (c - '0');
    } else if (c >= 'a' && c <= 'f') {
      value = value * 16 + (c - 'a' + 10);
    } else {
      return -1;
    }
  }
  return value;
}

inline int GetVendorId(const std::string& lowerId) {
  const size_t vendor = lowerId.find("vendor:");
  if (vendor != std::string::npos) {
    size_t position = vendor + 7;
    while (position < lowerId.size() && lowerId[position] == ' ') {
      ++position;
    }
    const int val = ReadHex4(lowerId, position);
    if (val >= 0 && position + 4 < lowerId.size()) {
      const char next = lowerId[position + 4];
      if ((next >= '0' && next <= '9') || (next >= 'a' && next <= 'f')) {
        return -1;
      }
    }
    return val;
  }
  if (lowerId.size() >= 10 && lowerId[4] == '-' && lowerId[9] == '-' && ReadHex4(lowerId, 5) >= 0) {
    return ReadHex4(lowerId, 0);
  }
  return -1;
}

}  // namespace controller_type_detail

inline uint8_t GetControllerType(const char* id) {
  if (!id || !*id) {
    return LI_CTYPE_UNKNOWN;
  }

  std::string lower(id);
  for (char& c : lower) {
    c = static_cast<char>(std::tolower(static_cast<unsigned char>(c)));
  }

  switch (controller_type_detail::GetVendorId(lower)) {
    case 0x054c: // Sony
      return LI_CTYPE_PS;
    case 0x045e: // Microsoft
    case 0x2dc8: // 8BitDo
      return LI_CTYPE_XBOX;
    case 0x057e: // Nintendo
      return LI_CTYPE_NINTENDO;
    default:
      break;
  }

  const auto contains = [&](const char* needle) {
    return lower.find(needle) != std::string::npos;
  };

  const auto containsWord = [&](const char* word) {
    const size_t wlen = std::strlen(word);
    size_t pos = lower.find(word);
    while (pos != std::string::npos) {
      const bool leftOk = (pos == 0) || !std::isalnum(static_cast<unsigned char>(lower[pos - 1]));
      const bool rightOk = (pos + wlen == lower.size()) || !std::isalnum(static_cast<unsigned char>(lower[pos + wlen]));
      if (leftOk && rightOk) return true;
      pos = lower.find(word, pos + 1);
    }
    return false;
  };
  const bool startsWithWireless = lower.rfind("wireless controller", 0) == 0 &&
    (lower.size() == 19 || !std::isalnum(static_cast<unsigned char>(lower[19])));
  if (contains("xbox") || contains("x-box") || contains("8bitdo")) {
    return LI_CTYPE_XBOX;
  }
  if (contains("nintendo") || contains("joy-con") || contains("pro controller")) {
    return LI_CTYPE_NINTENDO;
  }
  if (contains("dualsense") || contains("dualshock") || contains("playstation") ||
      contains("sony interactive entertainment") || contains("sony computer entertainment") ||
      containsWord("ps4") || containsWord("ps5") || startsWithWireless) {
    return LI_CTYPE_PS;
  }

  return LI_CTYPE_UNKNOWN;
}

inline const char* GetControllerTypeName(uint8_t type) {
  switch (type) {
    case LI_CTYPE_PS:
      return "PlayStation";
    case LI_CTYPE_XBOX:
      return "Xbox";
    case LI_CTYPE_NINTENDO:
      return "Nintendo";
    default:
      return "Unknown";
  }
}

inline uint8_t GetControllerTypeFromSetting(const std::string& setting) {
  if (setting == "Xbox") {
    return LI_CTYPE_XBOX;
  } else if (setting == "PlayStation") {
    return LI_CTYPE_PS;
  } else if (setting == "Nintendo") {
    return LI_CTYPE_NINTENDO;
  }
  return LI_CTYPE_UNKNOWN;
}
