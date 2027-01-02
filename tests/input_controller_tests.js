'use strict';

const assert = require('assert');
const fs = require('fs');
const ButtonMapping = require('../wasm/platform/button_mapping.js');

const read = (file) => fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');

// 1. ButtonMapping normalize, 63-byte UTF-8 truncation, stick calibration, and serialize
{
  assert.strictEqual(ButtonMapping.streamControllerId('a'.repeat(80)).length, 63);
  // Multi-byte UTF-8 must not split a character across the 63-byte limit
  const truncated = ButtonMapping.streamControllerId('ą'.repeat(40));
  assert(Buffer.byteLength(truncated, 'utf8') <= 63);
  assert.strictEqual(truncated.length, 31); // 31 * 2 = 62 bytes

  const normalized = ButtonMapping.normalize({
    version: 1,
    controllers: {
      '*': { name: '', buttons: [1, 0, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, -1] },
      'Pad1': {
        name: 'Pad 1',
        buttons: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
        sticks: [
          { centreX: 0.05, centreY: -0.02, minX: -0.9, maxX: 0.95, minY: -0.9, maxY: 0.9 },
          null
        ]
      },
      'Bad\nId': { buttons: [1, 0, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15] },
      'InvalidCal': {
        sticks: [{ centreX: 0.9, centreY: 0, minX: -1, maxX: 1, minY: -1, maxY: 1 }, null]
      }
    }
  });
  assert(normalized.controllers['*']);
  assert(normalized.controllers['Pad1']);
  assert(!normalized.controllers['Bad\nId'], 'newlines rejected in controller id');
  assert(!normalized.controllers['InvalidCal'], 'invalid stick calibration alone dropped');

  const serialized = ButtonMapping.serialize(normalized);
  const lines = serialized.split('\n');
  assert.strictEqual(lines.length, 2);
  assert.strictEqual(lines[0], '1,0,2,3,4,5,6,7,8,9,10,11,12,13,14,-1;;*');
  assert(lines[1].endsWith(';Pad1') && lines[1].includes('0.0500,-0.0200,-0.9000,0.9500'));
}

// 2. input.cpp invariants: TV keycode filter, mouse flush before click, horizontal scroll, lock-loss release
{
  const inputCpp = read('wasm/input.cpp');
  assert.match(inputCpp, /static bool IsPcKeyCode\(uint32_t keyCode\)\s*\{\s*return keyCode != 0 && keyCode <= 0xFF;/);
  assert.match(inputCpp, /HandleMouseDown[\s\S]*?FlushMouseMovement\(\);[\s\S]*?LiSendMouseButtonEvent\(BUTTON_ACTION_PRESS/);
  assert.match(inputCpp, /HandleMouseUp[\s\S]*?FlushMouseMovement\(\);[\s\S]*?LiSendMouseButtonEvent\(BUTTON_ACTION_RELEASE/);
  assert.match(inputCpp, /LiSendHighResHScrollEvent/);
  assert.match(inputCpp, /MouseLockLost\(\)\s*\{\s*m_MouseLocked\.store\(false\);\s*ReleaseHeldInput\(\);/);
  assert.doesNotMatch(inputCpp, /m_AccumulatedTicks/);
  assert.doesNotMatch(inputCpp, /compare_exchange_weak/);
}

// 3. gamepad.cpp invariants: TOUCHPAD_FLAG/MISC_FLAG, physical shortcuts before mapping, mouse deadzone curve
{
  const gamepadCpp = read('wasm/gamepad.cpp');
  assert.match(gamepadCpp, /controllerType == LI_CTYPE_PS \? TOUCHPAD_FLAG : MISC_FLAG/);
  assert.match(gamepadCpp, /const int buttonFlags = GetPhysicalButtonFlags\(gamepad, controllerType\);/);
  const pollBody = gamepadCpp.slice(gamepadCpp.indexOf('bool MoonlightInstance::PollGamepads()'));
  assert(pollBody.indexOf('MenuGate().UpdateHold(gamepadID, MonotonicNowMs(), static_cast<uint16_t>(buttonFlags))') <
    pollBody.indexOf('ComputeMappedGamepadState('), 'physical shortcuts run before button remapping');
  assert.match(gamepadCpp, /kMouseStickDeadzone = 0\.15/);
  assert.match(gamepadCpp, /ApplyMouseStickCurve/);
  assert.match(gamepadCpp, /LiSendHighResHScrollEvent/);
  assert.match(gamepadCpp, /SyncEmulatedMouseButtons\(aggregatedMouseButtons\)/);
}

// 4. main.cpp visibility pause, index.js Vibepollo psGamepadMask override, controller options, and locales
{
  const mainCpp = read('wasm/main.cpp');
  assert.match(mainCpp, /if \(!me->m_PageHidden\.load\(\)\) \{[\s\S]*?PollGamepads\(\)/);
  assert.match(mainCpp, /emscripten::function\("setNextControllerOptions", &setNextControllerOptions\);/);
  assert.match(mainCpp, /emscripten::function\("setPageHidden", &setPageHidden\);/);

  const indexJs = read('wasm/platform/index.js');
  assert.match(indexJs, /Module\.setPageHidden\(isHidden\)/);
  assert.match(indexJs, /controllerType === 'PlayStation'\s*\?\s*\(psEmulation \? gamepadMask : 0\)/);
  assert.strictEqual((indexJs.match(/sendNextControllerOptions\(controllerType, controllerMappings\);/g) || []).length, 2,
    'both resumeApp and launchApp pass controller options');
  assert.match(indexJs, /rumbleThrottle\.takeLogSummary\(\)/);

  const html = read('wasm/index.html');
  assert(html.includes('platform/button_mapping.js') && html.includes('platform/input_test.js'));
  assert(html.indexOf('platform/button_mapping.js') < html.indexOf('platform/index.js'));
  assert(html.includes('id="controllerTypeOption"') && html.includes('id="buttonMappingOption"') && html.includes('id="inputTestOption"'));
  assert(html.includes('id="buttonMappingOverlay"') && html.includes('id="inputTestOverlay"'));

  const inputTestJs = read('wasm/platform/input_test.js');
  assert.match(inputTestJs, /LEAVE_KEY_CODES = \[10009, 27\]/);
  assert.match(inputTestJs, /LEAVE_HOLD_MS = 2000/);

  const i18nJs = read('wasm/platform/i18n.js');
  assert.match(i18nJs, /getElementById\('selectControllerType'\)/);

  // Stage 5 review fixes: UTF-8 truncation parity, mid-poll MenuGate guard, finite guards, rumble stopAll
  const mappingHpp = read('wasm/controller_mapping.hpp');
  const gamepadCpp = read('wasm/gamepad.cpp');
  const inputCpp = read('wasm/input.cpp');
  assert.match(mappingHpp, /TruncateControllerId\(line\.substr\(second \+ 1\)\)/);
  assert.match(mappingHpp, /TruncateControllerId\(std::string\(id \? id : ""\)\)/);
  assert.match(gamepadCpp, /if \(anyMouseSent && !MenuGate\(\)\.IsCaptured\(\)\)/);
  assert.match(gamepadCpp, /std::isfinite\(leftTrig\)/);
  assert.match(inputCpp, /std::isfinite\(event\.deltaY\)/);
  assert.match(indexJs, /function endStreamRestart[\s\S]*?rumbleThrottle\.stopAll\(\)/);
  assert.match(indexJs, /function cancelPendingStreamRetry[\s\S]*?rumbleThrottle\.stopAll\(\)/);
  assert.match(indexJs, /rumbleThrottle\.resetLogWindow\(\)/);
  assert.match(inputTestJs, /if \(active\.length === 0\) \{[\s\S]*?renderKeys\(\);/);
  assert.match(read('wasm/platform/button_mapping.js'), /Object\.create\(null\)/);

  const en = JSON.parse(read('wasm/static/locales/en-US.json'));
  const enKeys = Object.keys(en);
  for (const loc of ['pl-PL', 'pt-BR']) {
    const dict = JSON.parse(read('wasm/static/locales/' + loc + '.json'));
    assert.deepStrictEqual(Object.keys(dict).sort(), enKeys.slice().sort(), loc + ' locale key parity');
  }

  // TV feedback UI regressions: Control Settings action buttons theme & Button Mapping focus-ring padding
  const uiCss = read('wasm/static/css/ui.css');
  assert(
    /\.setting-option\s+#buttonMappingBtn,\s*\.setting-option\s+#inputTestBtn\s*\{[^}]*background:\s*var\(--ui-bg\);[^}]*color:\s*var\(--ui-text\);/.test(uiCss),
    'buttonMappingBtn and inputTestBtn use --ui-bg and --ui-text theme colors'
  );
  assert(
    /\.setting-option\s+#buttonMappingBtn\.hovered[\s\S]*?border-color:\s*var\(--ui-moon\);/.test(uiCss),
    'buttonMappingBtn and inputTestBtn highlight border with --ui-moon on focus'
  );
  assert(
    /\.ui-modal-list\s*\{[^}]*overflow-x:\s*hidden;[^}]*padding:\s*14px\s+20px;[^}]*margin:\s*-14px\s+-20px;/.test(uiCss),
    'ui-modal-list reserves 20px horizontal padding for focus outlines'
  );
}

console.log('input_controller_tests: PASS');
