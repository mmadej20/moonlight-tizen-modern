#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <string>

#include "wasm/controller_mapping.hpp"
#include "wasm/controller_type.hpp"

#define CHECK(cond) do { \
  if (!(cond)) { \
    std::fprintf(stderr, "CHECK failed at line %d: %s\n", __LINE__, #cond); \
    std::exit(1); \
  } \
} while (0)

static bool Near(double a, double b) {
  return std::fabs(a - b) < 1e-6;
}

static void TestControllerTypeDetection() {
  CHECK(GetControllerType(nullptr) == LI_CTYPE_UNKNOWN);
  CHECK(GetControllerType("") == LI_CTYPE_UNKNOWN);
  CHECK(GetControllerType("DualSense Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 0ce6)") == LI_CTYPE_PS);
  CHECK(GetControllerType("054c-09cc-Sony Computer Entertainment Wireless Controller") == LI_CTYPE_PS);
  CHECK(GetControllerType("Xbox Wireless Controller (Vendor: 045e Product: 0b13)") == LI_CTYPE_XBOX);
  CHECK(GetControllerType("8BitDo Ultimate (Vendor: 2dc8 Product: 3106)") == LI_CTYPE_XBOX);
  CHECK(GetControllerType("Pro Controller (Vendor: 057e Product: 2009)") == LI_CTYPE_NINTENDO);
  CHECK(GetControllerType("HORIPAD FPS for PlayStation 4") == LI_CTYPE_PS);
  CHECK(GetControllerType("Generic X-Box pad") == LI_CTYPE_XBOX);
  CHECK(GetControllerType("Nintendo Joy-Con") == LI_CTYPE_NINTENDO);
  CHECK(GetControllerType("Wireless Controller") == LI_CTYPE_PS);
  CHECK(GetControllerType("Bluetooth PS5 Pad") == LI_CTYPE_PS);
  CHECK(GetControllerType("Sony PS4 Controller") == LI_CTYPE_PS);
  CHECK(GetControllerType("Vendor: 054c1 Custom") == LI_CTYPE_UNKNOWN);
  CHECK(GetControllerType("Random USB Gamepad") == LI_CTYPE_UNKNOWN);

  CHECK(GetControllerTypeFromSetting("Auto") == LI_CTYPE_UNKNOWN);
  CHECK(GetControllerTypeFromSetting("Xbox") == LI_CTYPE_XBOX);
  CHECK(GetControllerTypeFromSetting("PlayStation") == LI_CTYPE_PS);
  CHECK(GetControllerTypeFromSetting("Nintendo") == LI_CTYPE_NINTENDO);
  CHECK(GetControllerTypeFromSetting("Invalid") == LI_CTYPE_UNKNOWN);
  CHECK(std::strcmp(GetControllerTypeName(LI_CTYPE_PS), "PlayStation") == 0);
}

static void TestParseAndFindMappings() {
  std::string utf8Id;
  for (int i = 0; i < 40; ++i) utf8Id += "\xC4\x85"; // 40 x 'ą' (2 bytes each)
  const std::string truncated = TruncateControllerId(utf8Id);
  CHECK(truncated.size() == 62); // must not split the 32nd 2-byte character

  const std::string text =
    "1,0,2,3,4,5,6,7,8,9,10,11,12,13,14,15;;*\r\n"
    "0,1,3,2,4,5,6,7,8,9,10,11,12,13,14,-1;0.05,-0.02,-0.9,0.95,-0.85,0.9,0,0,-1,1,-1,1;DualSense Pad\n"
    "0,1,2,3,4,5,6,7,8,9,10,11,12,13,14,15;;" + truncated + "\n"
    "bad-line\n"
    "0,1,2,3,4,5,6,7,8,9,10,11,12,13,14,15;0.9,0,-1,1,-1,1,0,0,-1,1,-1,1;BadCal\n";
  const ControllerMappings parsed = ParseControllerMappings(text);
  CHECK(parsed.size() == 4);
  CHECK(FindControllerMapping(parsed, "DualSense Pad") == 1);
  CHECK(FindControllerMapping(parsed, utf8Id.c_str()) == 2);
  CHECK(FindControllerMapping(parsed, "Other Pad") == 0);
  CHECK(!HasCustomButtonTargets(parsed[2]));
  CHECK(HasCustomButtonTargets(parsed[1]));
  CHECK(parsed[1].targets[2] == 3);
  CHECK(parsed[1].targets[3] == 2);
  CHECK(parsed[1].targets[15] == kButtonUnmapped);
  CHECK(parsed[1].sticks[0].valid);
  CHECK(parsed[1].sticks[1].valid);
  // Out-of-range centre on stick 0 (0.9 > 0.5) rejects stick 0 while keeping valid stick 1
  CHECK(!parsed[3].sticks[0].valid);
  CHECK(parsed[3].sticks[1].valid);
}

static void TestMapButtonsAndCalibrationAndMouseCurve() {
  int targets[kMappedButtons];
  for (int i = 0; i < kMappedButtons; ++i) targets[i] = i;
  targets[0] = 1; // A -> B
  targets[1] = 0; // B -> A
  targets[2] = kButtonUnmapped; // X unmapped

  int physPressed[kMappedButtons] = {0};
  double physValues[kMappedButtons] = {0.0};
  physPressed[0] = 1; physValues[0] = 1.0;
  physPressed[2] = 1; physValues[2] = 1.0;
  physPressed[6] = 1; physValues[6] = 0.6;

  bool outPressed[kMappedButtons];
  double outValues[kMappedButtons];
  MapButtons(targets, physPressed, physValues, kMappedButtons, outPressed, outValues);
  CHECK(!outPressed[0] && outPressed[1]);
  CHECK(!outPressed[2] && !outPressed[3]);
  CHECK(Near(outValues[6], 0.6));

  // Calibration maps centre -> 0, min -> -1, max -> 1
  CHECK(Near(CalibrateAxis(0.1, 0.1, -0.8, 0.9), 0.0));
  CHECK(Near(CalibrateAxis(-0.8, 0.1, -0.8, 0.9), -1.0));
  CHECK(Near(CalibrateAxis(0.9, 0.1, -0.8, 0.9), 1.0));
  CHECK(Near(CalibrateAxis(1.0, 0.1, -0.8, 0.9), 1.0));

  // Mouse emulation deadzone (0.15) + quadratic curve
  CHECK(Near(ApplyMouseStickCurve(0.0, 0.15), 0.0));
  CHECK(Near(ApplyMouseStickCurve(0.15, 0.15), 0.0));
  CHECK(Near(ApplyMouseStickCurve(0.575, 0.15), 0.25)); // midpoint -> 0.5^2 = 0.25
  CHECK(Near(ApplyMouseStickCurve(1.0, 0.15), 1.0));
  CHECK(Near(ApplyMouseStickCurve(-1.0, 0.15), 1.0));
}

int main() {
  TestControllerTypeDetection();
  TestParseAndFindMappings();
  TestMapButtonsAndCalibrationAndMouseCurve();
  std::puts("controller_mapping_type_tests: PASS");
  return 0;
}
