#include "moonlight_wasm.hpp"
#include "text_input.hpp"

#include <Limelight.h>

#include <algorithm>
#include <cmath>
#include <mutex>
#include <set>

#define KEY_PREFIX 0x80

// Keys and mouse buttons sent as pressed to the host without a matching release yet.
// Accessed on the main thread only.
static std::set<uint32_t> heldKeys;
static std::set<int> heldMouseButtons;

// Held by FlushMouseMovement() from exchanging pending deltas until LiSendMouseMoveEvent() queues them.
static std::mutex mouseFlushMutex;

static void ReleaseHeldInput() {
  for (uint32_t keyCode : heldKeys) {
    LiSendKeyboardEvent(KEY_PREFIX << 8 | keyCode, KEY_ACTION_UP, 0);
  }
  heldKeys.clear();
  for (int button : heldMouseButtons) {
    LiSendMouseButtonEvent(BUTTON_ACTION_RELEASE, button);
  }
  heldMouseButtons.clear();
}

// Only forward standard Windows virtual-key codes (1..255); TV-only keys (> 0xFF like RETURN=10009,
// color keys 403..406, CH+/CH- 427/428) would otherwise be truncated to unrelated low-byte PC keys.
static bool IsPcKeyCode(uint32_t keyCode) {
  return keyCode != 0 && keyCode <= 0xFF;
}

static int ConvertButtonToLiButton(unsigned short button) {
  switch (button) {
    case 0:
      return BUTTON_LEFT;
    case 1:
      return BUTTON_MIDDLE;
    case 2:
      return BUTTON_RIGHT;
    default:
      return 0;
  }
}

static char GetModifierFlags(const EmscriptenKeyboardEvent &event) {
  char flags = 0;

  if (event.ctrlKey == true) {
    flags |= MODIFIER_CTRL;
  }
  if (event.altKey == true) {
    flags |= MODIFIER_ALT;
  }
  if (event.shiftKey == true) {
    flags |= MODIFIER_SHIFT;
  }

  return flags;
}

// While the stream menu is open, nothing new is pressed, moved, or scrolled on the host.
// Releases still go through so nothing remains stuck pressed.
EM_BOOL MoonlightInstance::HandleMouseDown(const EmscriptenMouseEvent &event) {
  if (MenuGate().IsCaptured()) {
    return EM_FALSE;
  }

  if (!m_MouseLocked.load()) {
    LockMouse();
    m_MouseLastPosX = event.screenX;
    m_MouseLastPosY = event.screenY;
    return EM_TRUE;
  }

  // Send queued relative movement before the click so the click lands where the pointer is.
  FlushMouseMovement();
  if (MenuGate().IsCaptured()) {
    return EM_FALSE;
  }
  const int button = ConvertButtonToLiButton(event.button);
  if (button != 0) {
    LiSendMouseButtonEvent(BUTTON_ACTION_PRESS, button);
    heldMouseButtons.insert(button);
  }
  return EM_TRUE;
}

EM_BOOL MoonlightInstance::HandleMouseMove(const EmscriptenMouseEvent &event) {
  if (MenuGate().IsCaptured() || !m_MouseLocked.load()) {
    return EM_FALSE;
  }

  m_MouseDeltaX.fetch_add(static_cast<int32_t>(event.movementX));
  m_MouseDeltaY.fetch_add(static_cast<int32_t>(event.movementY));

  m_MouseLastPosX = event.screenX;
  m_MouseLastPosY = event.screenY;

  return EM_TRUE;
}

EM_BOOL MoonlightInstance::HandleMouseUp(const EmscriptenMouseEvent &event) {
  if (!m_MouseLocked.load()) {
    return EM_FALSE;
  }

  FlushMouseMovement();
  const int button = ConvertButtonToLiButton(event.button);
  if (button != 0) {
    LiSendMouseButtonEvent(BUTTON_ACTION_RELEASE, button);
    heldMouseButtons.erase(button);
  }
  return EM_TRUE;
}

EM_BOOL MoonlightInstance::HandleWheel(const EmscriptenWheelEvent &event) {
  if (MenuGate().IsCaptured() || !m_MouseLocked.load()) {
    return EM_FALSE;
  }

  // Accumulate thousandths of a tick atomically (32-bit int avoids CAS loop and 64-bit atomics).
  const double rawY = std::isfinite(event.deltaY) ? -event.deltaY * 1000.0 : 0.0;
  const double milliTicksY = std::max(-1000000.0, std::min(1000000.0, rawY));
  m_AccumulatedMilliTicks.fetch_add(static_cast<int32_t>(std::lround(milliTicksY)));
  const double rawX = std::isfinite(event.deltaX) ? event.deltaX * 1000.0 : 0.0;
  const double milliTicksX = std::max(-1000000.0, std::min(1000000.0, rawX));
  m_AccumulatedMilliTicksX.fetch_add(static_cast<int32_t>(std::lround(milliTicksX)));
  return EM_TRUE;
}

EM_BOOL MoonlightInstance::HandleKeyDown(const EmscriptenKeyboardEvent &event) {
  const uint32_t keyCode = event.keyCode;
  if (MenuGate().IsCaptured() || !m_MouseLocked.load() || !IsPcKeyCode(keyCode)) {
    return EM_FALSE;
  }

  char modifiers = GetModifierFlags(event);

  if (modifiers == (MODIFIER_CTRL | MODIFIER_ALT | MODIFIER_SHIFT)) {
    if (keyCode == 0x51) { // Q key
      if (!event.repeat) {
        stopStream();
      }
      return EM_TRUE;
    } else if (keyCode == 0x53) { // S key
      if (!event.repeat) {
        toggleStats();
      }
      return EM_TRUE;
    }
  }

  LiSendKeyboardEvent(KEY_PREFIX << 8 | keyCode, KEY_ACTION_DOWN, modifiers);
  heldKeys.insert(keyCode);
  return EM_TRUE;
}

EM_BOOL MoonlightInstance::HandleKeyUp(const EmscriptenKeyboardEvent &event) {
  const uint32_t keyCode = event.keyCode;
  if (!m_MouseLocked.load() || !IsPcKeyCode(keyCode)) {
    return EM_FALSE;
  }

  // Only forward release for keys that were pressed while locked.
  if (heldKeys.erase(keyCode) == 0) {
    return EM_FALSE;
  }
  LiSendKeyboardEvent(KEY_PREFIX << 8 | keyCode, KEY_ACTION_UP, GetModifierFlags(event));
  return EM_TRUE;
}

EM_BOOL handleKeyDown(int eventType, const EmscriptenKeyboardEvent *event, void *userData) {
  return g_Instance->HandleKeyDown(*event);
}

EM_BOOL handleKeyUp(int eventType, const EmscriptenKeyboardEvent *event, void *userData) {
  return g_Instance->HandleKeyUp(*event);
}

EM_BOOL handleMouseMove(int eventType, const EmscriptenMouseEvent *event, void *userData) {
  return g_Instance->HandleMouseMove(*event);
}

EM_BOOL handleMouseUp(int eventType, const EmscriptenMouseEvent *event, void *userData) {
  return g_Instance->HandleMouseUp(*event);
}

EM_BOOL handleMouseDown(int eventType, const EmscriptenMouseEvent *event, void *userData) {
  return g_Instance->HandleMouseDown(*event);
}

EM_BOOL handleWheel(int eventType, const EmscriptenWheelEvent *event, void *userData) {
  return g_Instance->HandleWheel(*event);
}

EM_BOOL handlePointerLockChange(int eventType, const EmscriptenPointerlockChangeEvent *pointerlockChangeEvent, void *userData) {
  if (!pointerlockChangeEvent) {
    return false;
  }

  if (pointerlockChangeEvent->isActive) {
    g_Instance->DidLockMouse(0);
  } else {
    g_Instance->MouseLockLost();
  }

  return true;
}

EM_BOOL handlePointerLockError(int eventType, const void *reserved, void *userData) {
  g_Instance->DidLockMouse(eventType);
  return true;
}

static short ClampToShort(int64_t value) {
  return static_cast<short>(std::max<int64_t>(-32768, std::min<int64_t>(32767, value)));
}

void MoonlightInstance::FlushMouseMovement() {
  std::lock_guard<std::mutex> lock(mouseFlushMutex);
  if (MenuGate().IsCaptured()) {
    m_MouseDeltaX.exchange(0);
    m_MouseDeltaY.exchange(0);
    return;
  }
  int32_t deltaX = m_MouseDeltaX.exchange(0);
  int32_t deltaY = m_MouseDeltaY.exchange(0);
  while (deltaX != 0 || deltaY != 0) {
    const short x = ClampToShort(deltaX);
    const short y = ClampToShort(deltaY);
    LiSendMouseMoveEvent(x, y);
    deltaX -= x;
    deltaY -= y;
  }
}

static void SendScroll(int32_t milliTicks, std::atomic<int32_t>& accumulator, int (*send)(short)) {
  const int64_t total = static_cast<int64_t>(milliTicks) * 5;
  int64_t scroll = total / 1000;
  const int32_t remainder = static_cast<int32_t>((total % 1000) / 5);
  if (remainder != 0) {
    accumulator.fetch_add(remainder);
  }
  while (scroll != 0) {
    const short amount = ClampToShort(scroll);
    send(amount);
    scroll -= amount;
  }
}

void MoonlightInstance::ReportMouseMovement() {
  FlushMouseMovement();
  const int32_t milliTicksY = m_AccumulatedMilliTicks.exchange(0);
  const int32_t milliTicksX = m_AccumulatedMilliTicksX.exchange(0);
  if (MenuGate().IsCaptured()) {
    return;
  }
  SendScroll(milliTicksY, m_AccumulatedMilliTicks, LiSendHighResScrollEvent);
  SendScroll(milliTicksX, m_AccumulatedMilliTicksX, LiSendHighResHScrollEvent);
}

void MoonlightInstance::LockMouse() {
  emscripten_request_pointerlock(kCanvasName, false);
}

void MoonlightInstance::UnlockMouse() {
  emscripten_exit_pointerlock();
}

void MoonlightInstance::DidLockMouse(int32_t result) {
  if (result != 0) {
    ClLogMessage("Error locking mouse, event type: %d\n", result);
  }

  m_MouseLocked.store(result == 0);
}

void MoonlightInstance::MouseLockLost() {
  m_MouseLocked.store(false);
  ReleaseHeldInput();
}

void sendKeyboardEvent(uint32_t keyCode, uint16_t action, char modifiers) {
  // Send a keyboard event to the host
  LiSendKeyboardEvent(KEY_PREFIX << 8 | keyCode, action, modifiers);
}

int sendText(std::string text) {
  if (!g_Instance || !g_Instance->IsStreamRunning()) {
    return kTextInputNotStreaming;
  }
  return SendTextInput(text, LiSendUtf8TextEvent);
}

EMSCRIPTEN_BINDINGS(input) {
  emscripten::function("sendKeyboardEvent", &sendKeyboardEvent);
  emscripten::function("sendText", &sendText);
}
