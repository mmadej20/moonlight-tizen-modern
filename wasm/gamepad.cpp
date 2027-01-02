#include "moonlight_wasm.hpp"
#include "controller_mapping.hpp"
#include "controller_type.hpp"

#include <iostream>
#include <array>
#include <utility>
#include <sstream>
#include <chrono>
#include <thread>
#include <cmath>
#include <map>
#include <cstring>
#include <cctype>
#include <string>
#include <algorithm>
#include <vector>
#include <atomic>
#include <limits>

#include <Limelight.h>
#include <emscripten/emscripten.h>

// Maximum number of controllers supported by the Moonlight protocol
static constexpr int kMaxControllers = 16;

// Bitmask for gamepad combo buttons to stop the streaming session
const short STOP_STREAM_BUTTONS = BACK_FLAG | PLAY_FLAG | LB_FLAG | RB_FLAG;

// Bitmask for gamepad combo buttons to toggle the performance stats overlay
const short PERF_STATS_BUTTONS = BACK_FLAG | LB_FLAG | RB_FLAG | X_FLAG;

// Mouse emulation tuning
static constexpr double kMouseStickDeadzone = 0.15;
static constexpr float kMouseMaxSpeed = 18.0f;
static constexpr float kMouseMaxHighResScroll = 60.0f;

// Flag for gamepad to track controller rumble state
bool rumbleFeedbackSwitch = false;

// Flags for gamepad to track mouse emulation state. The page reads and flips them from the stream menu, so they are atomic
std::atomic<bool> mouseEmulationSwitch{false};
std::atomic<bool> mouseEmulationActive{false};

// Holding Select is the Select flag of the stream menu gate: it has to be the Select (Back) flag of the protocol
static_assert(StreamMenuGate::kSelectFlag == BACK_FLAG, "The stream menu gate holds the Select button");

// Flags for gamepad to track face buttons state
bool flipABfaceButtonsSwitch = false;
bool flipXYfaceButtonsSwitch = false;

// Per-stream controller type override and button mappings/stick calibrations (latched on StartStream)
static uint8_t s_ControllerTypeOverride = LI_CTYPE_UNKNOWN;
static ControllerMappings s_ControllerMappings;

// Shared mouse button state across all active controllers while mouse emulation is enabled
static int s_EmulatedMouseButtons = 0;
static std::map<int, bool> s_ComboTriggered;
static std::map<int, std::chrono::time_point<std::chrono::steady_clock>> s_ActivatePressTimes;

// For explanation on ordering, see: https://www.w3.org/TR/gamepad/#remapping
enum GamepadButton {
  A, B, X, Y,
  LeftBumper, RightBumper,
  LeftTrigger, RightTrigger,
  Back, Play,
  LeftStick, RightStick,
  Up, Down, Left, Right,
  Special,
  TouchpadOrMisc,
  Count,
};

enum GamepadAxis {
  LeftX = 0,
  LeftY = 1,
  RightX = 2,
  RightY = 3,
};

struct ControllerSlotState {
  bool seenTimestamp = false;
  bool announced = false;
  uint8_t announcedType = LI_CTYPE_UNKNOWN;
  std::string id;
};

static ControllerSlotState slotState[kMaxControllers];

static bool s_UseBulkGamepadSampling = true;
static bool s_LoggedSamplingMode = false;
static bool s_LoggedSamplingFailure = false;

static ControllerSendFilter s_ControllerSendFilter;

static int64_t MonotonicNowMs() {
  return std::chrono::duration_cast<std::chrono::milliseconds>(
           std::chrono::steady_clock::now().time_since_epoch())
    .count();
}

static RumbleDedupe s_RumbleDedupe;

static int ExtraButton17Flag(uint8_t controllerType) {
  return controllerType == LI_CTYPE_PS ? TOUCHPAD_FLAG : MISC_FLAG;
}

static int ButtonFlagForIndex(int index) {
  static constexpr int kButtonFlags[kMappedButtons] = {
    A_FLAG, B_FLAG, X_FLAG, Y_FLAG,
    LB_FLAG, RB_FLAG,
    0, 0,
    BACK_FLAG, PLAY_FLAG,
    LS_CLK_FLAG, RS_CLK_FLAG,
    UP_FLAG, DOWN_FLAG, LEFT_FLAG, RIGHT_FLAG,
  };
  return (index >= 0 && index < kMappedButtons) ? kButtonFlags[index] : 0;
}

static uint8_t EffectiveControllerType(const char* id) {
  return s_ControllerTypeOverride != LI_CTYPE_UNKNOWN ? s_ControllerTypeOverride : GetControllerType(id);
}

static uint32_t GetSupportedButtons(int numButtons, bool flipAB, bool flipXY, uint8_t controllerType, bool hasCustomMapping) {
  static constexpr uint32_t kButtons[] = {
    A_FLAG, B_FLAG, X_FLAG, Y_FLAG,
    LB_FLAG, RB_FLAG,
    0, 0,
    BACK_FLAG, PLAY_FLAG,
    LS_CLK_FLAG, RS_CLK_FLAG,
    UP_FLAG, DOWN_FLAG, LEFT_FLAG, RIGHT_FLAG,
    SPECIAL_FLAG
  };

  uint32_t flags = 0;
  const int limit = std::min(numButtons, 17);
  for (int i = 0; i < limit; ++i) {
    auto flag = kButtons[i];
    if (!hasCustomMapping) {
      if (flipAB && i < 2) {
        flag = kButtons[1 - i];
      } else if (flipXY && i >= 2 && i < 4) {
        flag = kButtons[5 - i];
      }
    }
    flags |= flag;
  }
  if (numButtons > 17) {
    flags |= static_cast<uint32_t>(ExtraButton17Flag(controllerType));
  }
  if (numButtons > 18) {
    flags |= MISC_FLAG;
  }
  return flags;
}

static int GetPhysicalButtonFlags(const EmscriptenGamepadEvent& gamepad, uint8_t controllerType) {
  int result = 0;
  const int limit = std::min(gamepad.numButtons, kMappedButtons);
  for (int i = 0; i < limit; ++i) {
    if (gamepad.digitalButton[i] == EM_TRUE) {
      result |= ButtonFlagForIndex(i);
    }
  }
  if (gamepad.numButtons > 16 && gamepad.digitalButton[16] == EM_TRUE) {
    result |= SPECIAL_FLAG;
  }
  if (gamepad.numButtons > 17 && gamepad.digitalButton[17] == EM_TRUE) {
    result |= ExtraButton17Flag(controllerType);
  }
  if (gamepad.numButtons > 18 && gamepad.digitalButton[18] == EM_TRUE) {
    result |= MISC_FLAG;
  }
  return result;
}

static void ComputeMappedGamepadState(const EmscriptenGamepadEvent& gamepad, uint8_t controllerType,
                                      const ControllerMapping* mapping,
                                      int* outFlags, unsigned char* outLT, unsigned char* outRT,
                                      short* outLX, short* outLY, short* outRX, short* outRY) {
  int buttonFlags = 0;
  double leftTrig = (gamepad.numButtons > GamepadButton::LeftTrigger) ? gamepad.analogButton[GamepadButton::LeftTrigger] : 0.0;
  double rightTrig = (gamepad.numButtons > GamepadButton::RightTrigger) ? gamepad.analogButton[GamepadButton::RightTrigger] : 0.0;

  const bool hasCustomTargets = (mapping != nullptr) && HasCustomButtonTargets(*mapping);
  if (hasCustomTargets) {
    int physPressed[kMappedButtons] = {0};
    double physValues[kMappedButtons] = {0.0};
    const int count = std::min(gamepad.numButtons, kMappedButtons);
    for (int i = 0; i < count; ++i) {
      physPressed[i] = gamepad.digitalButton[i] == EM_TRUE ? 1 : 0;
      physValues[i] = gamepad.analogButton[i];
    }
    bool mappedPressed[kMappedButtons];
    double mappedValues[kMappedButtons];
    MapButtons(mapping->targets, physPressed, physValues, count, mappedPressed, mappedValues);
    for (int i = 0; i < kMappedButtons; ++i) {
      if (mappedPressed[i]) {
        buttonFlags |= ButtonFlagForIndex(i);
      }
    }
    leftTrig = mappedValues[kMappedLeftTrigger];
    rightTrig = mappedValues[kMappedRightTrigger];
    if (gamepad.numButtons > 16 && gamepad.digitalButton[16] == EM_TRUE) {
      buttonFlags |= SPECIAL_FLAG;
    }
    if (gamepad.numButtons > 17 && gamepad.digitalButton[17] == EM_TRUE) {
      buttonFlags |= ExtraButton17Flag(controllerType);
    }
    if (gamepad.numButtons > 18 && gamepad.digitalButton[18] == EM_TRUE) {
      buttonFlags |= MISC_FLAG;
    }
  } else {
    buttonFlags = GetPhysicalButtonFlags(gamepad, controllerType);
    if (flipABfaceButtonsSwitch) {
      const bool hadA = (buttonFlags & A_FLAG) != 0;
      const bool hadB = (buttonFlags & B_FLAG) != 0;
      buttonFlags &= ~(A_FLAG | B_FLAG);
      if (hadA) buttonFlags |= B_FLAG;
      if (hadB) buttonFlags |= A_FLAG;
    }
    if (flipXYfaceButtonsSwitch) {
      const bool hadX = (buttonFlags & X_FLAG) != 0;
      const bool hadY = (buttonFlags & Y_FLAG) != 0;
      buttonFlags &= ~(X_FLAG | Y_FLAG);
      if (hadX) buttonFlags |= Y_FLAG;
      if (hadY) buttonFlags |= X_FLAG;
    }
  }

  double lx = (gamepad.numAxes > GamepadAxis::LeftX) ? gamepad.axis[GamepadAxis::LeftX] : 0.0;
  double ly = (gamepad.numAxes > GamepadAxis::LeftY) ? gamepad.axis[GamepadAxis::LeftY] : 0.0;
  double rx = (gamepad.numAxes > GamepadAxis::RightX) ? gamepad.axis[GamepadAxis::RightX] : 0.0;
  double ry = (gamepad.numAxes > GamepadAxis::RightY) ? gamepad.axis[GamepadAxis::RightY] : 0.0;

  if (mapping != nullptr) {
    if (mapping->sticks[0].valid) {
      const StickCalibration& s = mapping->sticks[0];
      lx = CalibrateAxis(lx, s.centreX, s.minX, s.maxX);
      ly = CalibrateAxis(ly, s.centreY, s.minY, s.maxY);
    }
    if (mapping->sticks[1].valid) {
      const StickCalibration& s = mapping->sticks[1];
      rx = CalibrateAxis(rx, s.centreX, s.minX, s.maxX);
      ry = CalibrateAxis(ry, s.centreY, s.minY, s.maxY);
    }
  }

  leftTrig = std::isfinite(leftTrig) ? std::max(0.0, std::min(1.0, leftTrig)) : 0.0;
  rightTrig = std::isfinite(rightTrig) ? std::max(0.0, std::min(1.0, rightTrig)) : 0.0;
  lx = std::isfinite(lx) ? std::max(-1.0, std::min(1.0, lx)) : 0.0;
  ly = std::isfinite(ly) ? std::max(-1.0, std::min(1.0, ly)) : 0.0;
  rx = std::isfinite(rx) ? std::max(-1.0, std::min(1.0, rx)) : 0.0;
  ry = std::isfinite(ry) ? std::max(-1.0, std::min(1.0, ry)) : 0.0;

  *outFlags = buttonFlags;
  *outLT = static_cast<unsigned char>(leftTrig * std::numeric_limits<unsigned char>::max());
  *outRT = static_cast<unsigned char>(rightTrig * std::numeric_limits<unsigned char>::max());
  *outLX = static_cast<short>(lx * std::numeric_limits<short>::max());
  *outLY = static_cast<short>(-ly * std::numeric_limits<short>::max());
  *outRX = static_cast<short>(rx * std::numeric_limits<short>::max());
  *outRY = static_cast<short>(-ry * std::numeric_limits<short>::max());
}

void MoonlightInstance::SetControllerOptions(const std::string& controllerType, const std::string& controllerMappings) {
  s_ControllerTypeOverride = GetControllerTypeFromSetting(controllerType);
  s_ControllerMappings = ParseControllerMappings(controllerMappings);
  if (s_ControllerTypeOverride != LI_CTYPE_UNKNOWN) {
    ClLogMessage("Controller type override: %s\n", GetControllerTypeName(s_ControllerTypeOverride));
  }
  if (!s_ControllerMappings.empty()) {
    ClLogMessage("Loaded %u controller button mapping profile(s)\n", static_cast<unsigned>(s_ControllerMappings.size()));
  }
}

static void SyncEmulatedMouseButtons(int desiredMask) {
  const int prev = s_EmulatedMouseButtons;
  const int buttons[3] = { BUTTON_LEFT, BUTTON_MIDDLE, BUTTON_RIGHT };
  for (int i = 0; i < 3; ++i) {
    const int bit = 1 << i;
    const bool wasDown = (prev & bit) != 0;
    const bool isDown = (desiredMask & bit) != 0;
    if (isDown && !wasDown) {
      LiSendMouseButtonEvent(BUTTON_ACTION_PRESS, buttons[i]);
    } else if (!isDown && wasDown) {
      LiSendMouseButtonEvent(BUTTON_ACTION_RELEASE, buttons[i]);
    }
  }
  s_EmulatedMouseButtons = desiredMask;
}

void MoonlightInstance::HandleGamepadInputState(bool rumbleFeedback, bool mouseEmulation, bool flipABfaceButtons, bool flipXYfaceButtons) {
  for (int i = 0; i < kMaxControllers; ++i) {
    slotState[i].announced = false;
    slotState[i].announcedType = LI_CTYPE_UNKNOWN;
  }

  s_LoggedSamplingMode = false;
  s_LoggedSamplingFailure = false;
  s_EmulatedMouseButtons = 0;
  s_ComboTriggered.clear();
  s_ActivatePressTimes.clear();

  s_ControllerSendFilter.ResetAll();
  s_RumbleDedupe.Reset();

  MenuGate().SetCaptured(false);

  rumbleFeedbackSwitch = rumbleFeedback;
  mouseEmulationSwitch = mouseEmulation;
  flipABfaceButtonsSwitch = flipABfaceButtons;
  flipXYfaceButtonsSwitch = flipXYfaceButtons;
}

static GamepadSample SampleGamepadSlotsPerCall(EmscriptenGamepadEvent* events) {
  if (emscripten_sample_gamepad_data() != EMSCRIPTEN_RESULT_SUCCESS) {
    MoonlightInstance::ClLogMessage("Failed to sample gamepad data!\n");
    return {false, 0, 0, false};
  }

  const auto numGamepads = emscripten_get_num_gamepads();
  if (numGamepads == EMSCRIPTEN_RESULT_NOT_SUPPORTED) {
    MoonlightInstance::ClLogMessage("Failed to get number of gamepads!\n");
    return {false, 0, 0, false};
  }

  const int limit = std::min(numGamepads, kMaxControllers);

  uint32_t presentMask = 0;
  for (int i = 0; i < limit; ++i) {
    if (emscripten_get_gamepad_status(i, &events[i]) == EMSCRIPTEN_RESULT_SUCCESS) {
      presentMask |= 1u << i;
    }
  }
  return {true, limit, presentMask, false};
}

// Function to poll gamepad input. Returns whether a controller is in use.
bool MoonlightInstance::PollGamepads() {
  static EmscriptenGamepadEvent events[kMaxControllers];

  GamepadSample sample = {false, 0, 0, false};
  if (s_UseBulkGamepadSampling) {
    sample = DecodeGamepadSample(SampleGamepadSlots(events, kMaxControllers));
    if (sample.unavailable) {
      s_UseBulkGamepadSampling = false;
      s_LoggedSamplingMode = false;
    } else if (!sample.ok) {
      if (!s_LoggedSamplingFailure) {
        s_LoggedSamplingFailure = true;
        ClLogMessage("Gamepad sampling: the browser failed to read the controllers, trying again\n");
      }
      return false;
    }
  }
  if (!s_UseBulkGamepadSampling) {
    sample = SampleGamepadSlotsPerCall(events);
  }
  if (!s_LoggedSamplingMode) {
    s_LoggedSamplingMode = true;
    ClLogMessage("Gamepad sampling: %s\n", s_UseBulkGamepadSampling
      ? "one call to the main thread per poll"
      : "one call to the main thread per slot (the bulk call is not available)");
  }
  if (!sample.ok) {
    return false;
  }

  short activeGamepadMask = 0;
  std::vector<int> removed;
  std::vector<int> arrived;

  const int limit = std::min(sample.count, kMaxControllers);

  bool slotPresent[kMaxControllers] = { false };
  for (int i = 0; i < limit; ++i) {
    slotPresent[i] = GamepadSlotPresent(sample, i);
  }

  for (int i = 0; i < kMaxControllers; ++i) {
    ControllerSlotState& state = slotState[i];

    const bool connected = slotPresent[i] && events[i].connected;
    const char* currentId = (connected && events[i].id) ? events[i].id : "";
    const double timestamp = connected ? events[i].timestamp : 0.0;
    const bool sameDevice = (state.id == currentId);

    const bool real = connected && (timestamp != 0.0 || (sameDevice && state.seenTimestamp));

    if (state.announced && (!real || !sameDevice)) {
      removed.push_back(i);
      state.announced = false;
    }

    if (!real) {
      state = {};
      continue;
    }

    state.id = currentId;
    state.seenTimestamp = true;
    activeGamepadMask |= static_cast<short>(1 << i);

    if (!state.announced) {
      arrived.push_back(i);
    }
  }

  for (int i : removed) {
    LiSendMultiControllerEvent(i, activeGamepadMask & ~(1 << i), 0, 0, 0, 0, 0, 0, 0);
    s_ControllerSendFilter.Reset(i);
  }

  for (int i : arrived) {
    const auto& gamepad = events[i];
    const uint8_t type = EffectiveControllerType(gamepad.id);
    const int mapIdx = FindControllerMapping(s_ControllerMappings, gamepad.id);
    const bool hasCustomMapping = mapIdx >= 0 && HasCustomButtonTargets(s_ControllerMappings[mapIdx]);
    const uint32_t buttons = GetSupportedButtons(gamepad.numButtons, flipABfaceButtonsSwitch, flipXYfaceButtonsSwitch, type, hasCustomMapping);

    uint16_t capabilities = (gamepad.numButtons > 7) ? LI_CCAP_ANALOG_TRIGGERS : 0;

    if (rumbleFeedbackSwitch) {
      const int hasRumble = MAIN_THREAD_EM_ASM_INT({
        try {
          var gamepads = navigator.getGamepads ? navigator.getGamepads() : [];
          var gamepad = gamepads ? gamepads[$0] : null;
          return !!(gamepad && gamepad.vibrationActuator && typeof gamepad.vibrationActuator.playEffect === 'function');
        } catch (error) {
          return 0;
        }
      }, i);
      if (hasRumble) {
        capabilities |= LI_CCAP_RUMBLE;
      }
    }

    if (LiSendControllerArrivalEvent(i, activeGamepadMask, type, buttons, capabilities) == 0) {
      slotState[i].announced = true;
      slotState[i].announcedType = type;
      s_ControllerSendFilter.Reset(i);
    }
  }

  if (MenuGate().ReleaseIfNotTaken(MonotonicNowMs())) {
    ClLogMessage("The page did not open the stream menu in time, so the controllers go back to the game\n");
  }

  int aggregatedMouseButtons = 0;
  float totalMouseX = 0.0f;
  float totalMouseY = 0.0f;
  float totalScrollX = 0.0f;
  float totalScrollY = 0.0f;
  bool anyMouseSent = false;

  // Process live input for every real, already-announced controller
  for (int gamepadID = 0; gamepadID < limit; ++gamepadID) {
    if (!(activeGamepadMask & (1 << gamepadID)) || !slotState[gamepadID].announced) {
      continue;
    }

    const auto& gamepad = events[gamepadID];
    const uint8_t controllerType = slotState[gamepadID].announcedType;
    const int buttonFlags = GetPhysicalButtonFlags(gamepad, controllerType);

    // Shortcut combos always run on physical buttons regardless of button remapping.
    if (MenuGate().UpdateHold(gamepadID, MonotonicNowMs(), static_cast<uint16_t>(buttonFlags))) {
      PostToJsAsync(std::string("streamMenuOpen"));
    }

    if (static_cast<uint16_t>(buttonFlags) == STOP_STREAM_BUTTONS) {
      stopStream();
      return false;
    } else if (static_cast<uint16_t>(buttonFlags) == PERF_STATS_BUTTONS) {
      if (!s_ComboTriggered[gamepadID]) {
        toggleStats();
        s_ComboTriggered[gamepadID] = true;
      }
    } else {
      s_ComboTriggered[gamepadID] = false;
    }

    const bool menuCaptured = MenuGate().IsCaptured();

    if (mouseEmulationSwitch) {
      if (!menuCaptured && (buttonFlags & PLAY_FLAG)) {
        if (s_ActivatePressTimes.find(gamepadID) == s_ActivatePressTimes.end()) {
          s_ActivatePressTimes[gamepadID] = std::chrono::steady_clock::now();
        }
        auto currentTime = std::chrono::steady_clock::now();
        auto durationTime = std::chrono::duration_cast<std::chrono::milliseconds>(currentTime - s_ActivatePressTimes[gamepadID]).count();
        if (durationTime >= 1000) {
          if (!mouseEmulationActive) {
            mouseEmulationActive = true;
            PostToJs(std::string("mouseEmulationOn"));
          } else {
            mouseEmulationActive = false;
            SyncEmulatedMouseButtons(0);
            PostToJs(std::string("mouseEmulationOff"));
          }
          s_ActivatePressTimes[gamepadID] = std::chrono::steady_clock::now();
        }
      } else {
        s_ActivatePressTimes[gamepadID] = std::chrono::steady_clock::now();
      }
    } else {
      if (mouseEmulationActive.load()) {
        mouseEmulationActive = false;
        SyncEmulatedMouseButtons(0);
      }
    }

    const auto decision = MenuGate().Decide(gamepadID, static_cast<uint16_t>(buttonFlags));
    if (decision != StreamMenuGate::SendDecision::Send) {
      if (decision == StreamMenuGate::SendDecision::SendNeutral) {
        LiSendMultiControllerEvent(gamepadID, activeGamepadMask, 0, 0, 0, 0, 0, 0, 0);
        anyMouseSent = false;
        aggregatedMouseButtons = 0;
        SyncEmulatedMouseButtons(0);
        s_ControllerSendFilter.Reset(gamepadID);
      }
      continue;
    }

    const int mappingIndex = FindControllerMapping(s_ControllerMappings, gamepad.id);
    const ControllerMapping* mapping = mappingIndex >= 0 ? &s_ControllerMappings[mappingIndex] : nullptr;

    int mappedButtonFlags = 0;
    unsigned char leftTrigger = 0;
    unsigned char rightTrigger = 0;
    short leftStickX = 0;
    short leftStickY = 0;
    short rightStickX = 0;
    short rightStickY = 0;
    ComputeMappedGamepadState(gamepad, controllerType, mapping,
      &mappedButtonFlags, &leftTrigger, &rightTrigger, &leftStickX, &leftStickY, &rightStickX, &rightStickY);

    if (mouseEmulationActive) {
      anyMouseSent = true;
      const double lxNorm = static_cast<double>(leftStickX) / std::numeric_limits<short>::max();
      const double lyNorm = static_cast<double>(leftStickY) / std::numeric_limits<short>::max();
      const double leftMag = std::sqrt(lxNorm * lxNorm + lyNorm * lyNorm);
      const double leftGain = ApplyMouseStickCurve(std::min(1.0, leftMag), kMouseStickDeadzone);
      if (leftGain > 0.0 && leftMag > 0.0) {
        totalMouseX += static_cast<float>((lxNorm / leftMag) * leftGain * kMouseMaxSpeed);
        totalMouseY += static_cast<float>((-lyNorm / leftMag) * leftGain * kMouseMaxSpeed);
      }

      const double rxNorm = static_cast<double>(rightStickX) / std::numeric_limits<short>::max();
      const double ryNorm = static_cast<double>(rightStickY) / std::numeric_limits<short>::max();
      const double rightMag = std::sqrt(rxNorm * rxNorm + ryNorm * ryNorm);
      const double rightGain = ApplyMouseStickCurve(std::min(1.0, rightMag), kMouseStickDeadzone);
      if (rightGain > 0.0 && rightMag > 0.0) {
        totalScrollX += static_cast<float>((rxNorm / rightMag) * rightGain * kMouseMaxHighResScroll);
        totalScrollY += static_cast<float>((ryNorm / rightMag) * rightGain * kMouseMaxHighResScroll);
      }

      if (mappedButtonFlags & (A_FLAG | LB_FLAG)) {
        aggregatedMouseButtons |= 1;
      }
      if (mappedButtonFlags & (X_FLAG | Y_FLAG)) {
        aggregatedMouseButtons |= 2;
      }
      if (mappedButtonFlags & (B_FLAG | RB_FLAG)) {
        aggregatedMouseButtons |= 4;
      }
    } else {
      const ControllerState state{
        mappedButtonFlags,
        leftTrigger,
        rightTrigger,
        leftStickX,
        leftStickY,
        rightStickX,
        rightStickY,
        activeGamepadMask};
      if (s_ControllerSendFilter.ShouldSend(gamepadID, state, MonotonicNowMs())) {
        LiSendMultiControllerEvent(
          gamepadID, state.activeMask, state.buttonFlags, state.leftTrigger,
          state.rightTrigger, state.leftStickX, state.leftStickY, state.rightStickX, state.rightStickY);
      }
    }
  }

  if (anyMouseSent && !MenuGate().IsCaptured()) {
    const int moveX = static_cast<int>(std::lround(totalMouseX));
    const int moveY = static_cast<int>(std::lround(totalMouseY));
    if (moveX != 0 || moveY != 0) {
      LiSendMouseMoveEvent(moveX, moveY);
    }
    const short hScroll = static_cast<short>(std::max(-32768, std::min(32767, static_cast<int>(std::lround(totalScrollX)))));
    const short vScroll = static_cast<short>(std::max(-32768, std::min(32767, static_cast<int>(std::lround(totalScrollY)))));
    if (hScroll != 0) {
      LiSendHighResHScrollEvent(hScroll);
    }
    if (vScroll != 0) {
      LiSendHighResScrollEvent(vScroll);
    }
    SyncEmulatedMouseButtons(aggregatedMouseButtons);
  } else if (s_EmulatedMouseButtons != 0) {
    SyncEmulatedMouseButtons(0);
  }

  return activeGamepadMask != 0;
}

// Function to send controller rumble feedback for gamepad
void MoonlightInstance::ClControllerRumble(unsigned short controllerNumber, unsigned short lowFreqMotor, unsigned short highFreqMotor) {
  if (!rumbleFeedbackSwitch) {
    return;
  }

  if (s_RumbleDedupe.ShouldPost(controllerNumber, lowFreqMotor, highFreqMotor)) {
    MAIN_THREAD_ASYNC_EM_ASM({
      if (typeof handleRumble === 'function') {
        handleRumble($0, $1, $2);
      }
    }, controllerNumber, lowFreqMotor, highFreqMotor);
  }
}

static void setInputCaptured(bool captured) {
  MenuGate().SetCaptured(captured);
}

static bool isMouseEmulationActive() {
  return mouseEmulationActive.load();
}

static void toggleMouseEmulation() {
  if (!mouseEmulationSwitch.load()) {
    return;
  }
  const bool active = !mouseEmulationActive.load();
  mouseEmulationActive = active;
  PostToJs(std::string(active ? "mouseEmulationOn" : "mouseEmulationOff"));
}

EMSCRIPTEN_BINDINGS(stream_menu) {
  emscripten::function("setInputCaptured", &setInputCaptured);
  emscripten::function("isMouseEmulationActive", &isMouseEmulationActive);
  emscripten::function("toggleMouseEmulation", &toggleMouseEmulation);
}
