'use strict';

const assert = require('assert');

const support = require('../wasm/platform/stream_menu.js');
const volume = require('../wasm/platform/volume.js');

// The menu with recording fakes: every call of the platform goes into one list, so the order can be asserted
function createFixture(options) {
  options = options || {};
  const calls = [];
  const state = {
    stats: !!options.stats,
    mouseSetting: options.mouseSetting !== false,
    mouseActive: false,
    volume: 40,
    muted: false,
    bitrateSupported: !!options.bitrateSupported,
    bitrateMode: options.bitrateMode || (options.bitrateSupported ? 'live' : 'disabled'),
    bitrateMbps: options.bitrateMbps || 60,
    pendingMbps: options.pendingMbps !== undefined ? options.pendingMbps : (options.bitrateMbps || 60)
  };
  const modulePrototype = {
    setInputCaptured(captured) { calls.push('captured ' + captured); },
    toggleStats() { calls.push('toggleStats'); },
    toggleMouseEmulation() { calls.push('toggleMouseEmulation'); state.mouseActive = !state.mouseActive; },
    isMouseEmulationActive() { return state.mouseActive; },
    requestIdrFrame() { calls.push('requestIdrFrame'); return true; },
    stopStream() { calls.push('stopStream'); }
  };
  const renders = [];
  const env = {
    module: () => (options.noModule ? null : modulePrototype),
    volume: {
      adjust(steps, source) { calls.push('volume ' + steps + ' ' + source); state.volume += steps; return { volume: state.volume, muted: state.muted }; },
      read() { return { volume: state.volume, muted: state.muted }; }
    },
    bitrate: {
      read() { return { supported: state.bitrateSupported, mode: state.bitrateMode, bitrateMbps: state.bitrateMbps, pendingMbps: state.pendingMbps, note: '' }; },
      adjust(deltaMbps) { calls.push('bitrate ' + deltaMbps); state.pendingMbps += deltaMbps; if (state.bitrateSupported) state.bitrateMbps += deltaMbps; },
      apply() { calls.push('bitrateApply'); }
    },
    enter() { calls.push('enter'); if (options.enterThrows) throw new Error('enter failed'); },
    leave() { calls.push('leave'); if (options.leaveThrows) throw new Error('leave failed'); },
    render(model) { if (options.renderThrows) throw new Error('render failed'); renders.push(model); },
    statsOn: () => state.stats,
    mouseEnabled: () => state.mouseSetting,
    openSubpanel: (id) => calls.push('subpanel ' + id),
    disconnect() { calls.push('disconnect'); },
    quit() { calls.push('quit'); },
    log(text) { calls.push('log ' + text); }
  };
  return { menu: support.createMenu(env), calls, renders, state };
}

const ids = (model) => model.items.map((item) => item.id);
const itemOf = (model, id) => model.items.find((item) => item.id === id);

// Open and close: the input is taken before the page shows anything, and given back after the page has gone
{
  const { menu, calls, renders } = createFixture();
  assert.strictEqual(menu.isOpen(), false);
  assert.strictEqual(menu.open(), true);
  assert.deepStrictEqual(calls, ['captured true', 'enter']);
  assert.strictEqual(menu.isOpen(), true);
  assert.strictEqual(renders.length, 1, 'the panel is drawn once when it opens');
  assert.strictEqual(menu.open(), false, 'opening twice does nothing');
  assert.deepStrictEqual(calls, ['captured true', 'enter']);
  assert.strictEqual(menu.close(), true);
  assert.deepStrictEqual(calls, ['captured true', 'enter', 'leave', 'captured false']);
  assert.strictEqual(menu.close(), false, 'closing twice does nothing');
  assert.strictEqual(calls.length, 4);
  menu.toggle();
  assert.strictEqual(menu.isOpen(), true);
  menu.toggle();
  assert.strictEqual(menu.isOpen(), false);
}

// A menu that cannot open must not leave the controller dead: the host gets its input back, and the next try is possible
{
  for (const failing of ['enterThrows', 'renderThrows']) {
    const options = {};
    options[failing] = true;
    const { menu, calls } = createFixture(options);
    assert.doesNotThrow(() => menu.open(), failing);
    assert.strictEqual(menu.isOpen(), false, failing + ': a menu that failed to open is not open');
    assert.strictEqual(calls[calls.length - 1], 'captured false', failing + ': the input goes back to the game last');
    assert(calls.some((call) => /^log Stream menu: could not open: /.test(call)), failing + ': the reason is logged');
    assert(calls.includes('leave'), failing + ': what the page took is given back');
    assert.strictEqual(menu.open(), false, failing + ': it fails the same way again, and again lets go');
  }
  // The page that fails to give its controls back still gives the host its input
  const { menu, calls } = createFixture({ leaveThrows: true });
  menu.open();
  calls.length = 0;
  assert.doesNotThrow(() => menu.close());
  assert.strictEqual(menu.isOpen(), false);
  assert.deepStrictEqual(calls.filter((call) => !/^log /.test(call)), ['leave', 'captured false']);
}

// The items, in the order of the board
{
  const { menu } = createFixture({ stats: true, bitrateSupported: true, bitrateMbps: 80 });
  const model = menu.model();
  assert.deepStrictEqual(ids(model), ['resume', 'volume', 'bitrate', 'stats', 'mouse', 'refresh', 'text', 'shortcuts', 'fkeys', 'disconnect', 'quit']);
  assert.deepStrictEqual(model.items.map((item) => item.kind), ['action', 'level', 'level', 'toggle', 'toggle', 'action', 'action', 'action', 'action', 'action', 'action']);
  assert.strictEqual(itemOf(model, 'volume').volume, 40);
  assert.strictEqual(itemOf(model, 'volume').muted, false);
  assert.strictEqual(itemOf(model, 'bitrate').enabled, true);
  assert.strictEqual(itemOf(model, 'bitrate').mode, 'live');
  assert.strictEqual(itemOf(model, 'bitrate').bitrateMbps, 80);
  assert.strictEqual(itemOf(model, 'stats').on, true);
  assert.strictEqual(itemOf(model, 'mouse').on, false);
  assert.strictEqual(itemOf(model, 'mouse').enabled, true);
  assert(model.items.every((item) => item.enabled !== undefined));
}

// Non-ABR reconnect bitrate mode keeps the row enabled and routes apply()
{
  const { menu, calls } = createFixture({ bitrateSupported: false, bitrateMode: 'reconnect', bitrateMbps: 50 });
  menu.open();
  assert.strictEqual(itemOf(menu.model(), 'bitrate').enabled, true);
  assert.strictEqual(itemOf(menu.model(), 'bitrate').mode, 'reconnect');
  calls.length = 0;
  menu.adjust('bitrate', 1);
  menu.activate('bitrate');
  assert.deepStrictEqual(calls, ['bitrate 5', 'bitrateApply']);
}

// The mouse of the controller works only when the setting is on, and then the item does nothing
{
  const { menu, calls } = createFixture({ mouseSetting: false });
  menu.open();
  assert.strictEqual(itemOf(menu.model(), 'mouse').enabled, false);
  calls.length = 0;
  menu.activate('mouse');
  assert.deepStrictEqual(calls, [], 'a disabled item is not activated');
}

// What each item does
{
  const { menu, calls, renders, state } = createFixture({ bitrateSupported: true, bitrateMbps: 50 });
  menu.open();
  calls.length = 0;
  renders.length = 0;

  menu.activate('mouse');
  assert.deepStrictEqual(calls, ['toggleMouseEmulation']);
  assert.strictEqual(itemOf(renders[renders.length - 1], 'mouse').on, true, 'the item shows the state at once');
  menu.activate('mouse');
  assert.strictEqual(itemOf(renders[renders.length - 1], 'mouse').on, false);

  calls.length = 0;
  menu.activate('stats');
  assert.deepStrictEqual(calls, ['toggleStats']);
  assert.strictEqual(itemOf(renders[renders.length - 1], 'stats').on, true, 'the toggle shows the new state before the stream says so');
  menu.refresh();
  assert.strictEqual(itemOf(renders[renders.length - 1], 'stats').on, false, 'and the state of the page wins when it arrives');
  state.stats = true;
  menu.refresh();
  assert.strictEqual(itemOf(renders[renders.length - 1], 'stats').on, true);

  {
    const levelCalls = [];
    const levelRenders = [];
    let currentLevel = 0;
    const levelMenu = support.createMenu({
      module: { toggleStats: () => levelCalls.push('toggleStats'), setInputCaptured() {}, isMouseEmulationActive: () => false },
      volume: { read: () => ({ volume: 50, muted: false }), adjust: () => ({ volume: 50, muted: false }) },
      enter() {}, leave() {},
      render: (m) => levelRenders.push(m),
      statsOn: () => currentLevel > 0,
      statsLevel: () => currentLevel,
      mouseEnabled: () => true,
      disconnect() {}, quit() {}, log() {}
    });
    levelMenu.open();
    assert.strictEqual(itemOf(levelRenders[levelRenders.length - 1], 'stats').level, 0);
    levelMenu.activate('stats');
    assert.strictEqual(itemOf(levelRenders[levelRenders.length - 1], 'stats').level, 1);
    assert.strictEqual(itemOf(levelRenders[levelRenders.length - 1], 'stats').on, true);
    currentLevel = 1;
    levelMenu.refresh();
    levelMenu.activate('stats');
    assert.strictEqual(itemOf(levelRenders[levelRenders.length - 1], 'stats').level, 2);
    currentLevel = 2;
    levelMenu.refresh();
    levelMenu.activate('stats');
    assert.strictEqual(itemOf(levelRenders[levelRenders.length - 1], 'stats').level, 0);
    assert.strictEqual(itemOf(levelRenders[levelRenders.length - 1], 'stats').on, false);
    assert.strictEqual(levelCalls.length, 3);
  }

  calls.length = 0;
  menu.adjust('volume', 1);
  menu.adjust('volume', -1);
  assert.deepStrictEqual(calls, ['volume 5 menu', 'volume -5 menu'], 'a step of the volume row is five steps of the TV');
  assert.strictEqual(itemOf(renders[renders.length - 1], 'volume').volume, 40);
  calls.length = 0;
  menu.adjust('bitrate', 1);
  menu.adjust('bitrate', -1);
  assert.deepStrictEqual(calls, ['bitrate 5', 'bitrate -5'], 'a step of the bitrate row is 5 Mbps');
  assert.strictEqual(itemOf(renders[renders.length - 1], 'bitrate').bitrateMbps, 50);
  calls.length = 0;
  menu.adjust('stats', 1);
  menu.adjust('resume', -1);
  assert.deepStrictEqual(calls, [], 'only volume and bitrate rows have values to change');

  menu.activate('volume');
  assert.deepStrictEqual(calls, [], 'A on the volume row does nothing');

  menu.activate('text');
  menu.activate('shortcuts');
  menu.activate('fkeys');
  assert.deepStrictEqual(calls, ['subpanel text', 'subpanel shortcuts', 'subpanel fkeys']);

  calls.length = 0;
  menu.activate('disconnect');
  assert.deepStrictEqual(calls, ['disconnect'], 'the page decides how to end the stream');
  calls.length = 0;
  menu.activate('quit');
  assert.deepStrictEqual(calls, ['quit']);

  calls.length = 0;
  menu.activate('refresh');
  assert.deepStrictEqual(calls, ['leave', 'captured false', 'requestIdrFrame'], 'refresh closes the menu and requests a keyframe');
  assert.strictEqual(menu.isOpen(), false);

  menu.open();
  calls.length = 0;
  menu.activate('resume');
  assert.deepStrictEqual(calls, ['leave', 'captured false'], 'back to the game closes the menu');
  assert.strictEqual(menu.isOpen(), false);
}

// Key combo generation and text input validation helpers
{
  assert.deepStrictEqual(support.buildKeyComboEvents([0xA4, 0x0D]), [
    { keyCode: 0xA4, action: 0x03, modifiers: 0x04 },
    { keyCode: 0x0D, action: 0x03, modifiers: 0x04 },
    { keyCode: 0x0D, action: 0x04, modifiers: 0x04 },
    { keyCode: 0xA4, action: 0x04, modifiers: 0x00 }
  ]);
  assert.deepStrictEqual(support.buildKeyComboEvents([0x5B]), [
    { keyCode: 0x5B, action: 0x03, modifiers: 0x08 },
    { keyCode: 0x5B, action: 0x04, modifiers: 0x00 }
  ]);
  assert.strictEqual(Object.keys(support.STREAM_FUNCTION_KEYS).length, 12);
  assert.strictEqual(support.STREAM_FUNCTION_KEYS.streamMenuKeyF1[0], 0x70);
  assert.strictEqual(support.STREAM_FUNCTION_KEYS.streamMenuKeyF12[0], 0x7B);

  assert.strictEqual(support.checkStreamText(''), support.TEXT_INPUT_EMPTY);
  assert.strictEqual(support.checkStreamText('Hello Zażółć 🎮'), support.TEXT_INPUT_OK);
  assert.strictEqual(support.checkStreamText('a'.repeat(1024)), support.TEXT_INPUT_OK);
  assert.strictEqual(support.checkStreamText('a'.repeat(1025)), support.TEXT_INPUT_TOO_LONG);
  assert.strictEqual(support.checkStreamText('€'.repeat(341)), support.TEXT_INPUT_OK);   // 1023 bytes
  assert.strictEqual(support.checkStreamText('€'.repeat(342)), support.TEXT_INPUT_TOO_LONG); // 1026 bytes
  assert.strictEqual(support.checkStreamText('\uD800'), support.TEXT_INPUT_INVALID); // lone high surrogate
  assert.strictEqual(support.checkStreamText('\uDC00'), support.TEXT_INPUT_INVALID); // lone low surrogate
  assert.strictEqual(support.checkStreamText('a\nb'), support.TEXT_INPUT_INVALID);
  assert.strictEqual(support.checkStreamText('a\tb'), support.TEXT_INPUT_INVALID);
  assert.strictEqual(support.checkStreamText('a\x7Fb'), support.TEXT_INPUT_INVALID);
  assert.strictEqual(support.checkStreamText('a\x85b'), support.TEXT_INPUT_INVALID);
}

// A closed menu does not act, and does not draw
{
  const { menu, calls, renders } = createFixture();
  menu.activate('stats');
  menu.adjust('volume', 1);
  menu.refresh();
  assert.deepStrictEqual(calls, []);
  assert.strictEqual(renders.length, 0);
}

// The Select that opened the menu does not close it: its release arms it, and the next press closes
{
  const { menu } = createFixture();
  menu.open();
  menu.onSelect(true);
  assert.strictEqual(menu.isOpen(), true, 'the press that is still going on does not count');
  menu.onSelect(false);
  assert.strictEqual(menu.isOpen(), true);
  menu.onSelect(true);
  assert.strictEqual(menu.isOpen(), false, 'a new press closes it');
  menu.onSelect(true);
  menu.onSelect(false);
  menu.open();
  menu.onSelect(true);
  assert.strictEqual(menu.isOpen(), true, 'every opening starts disarmed');
}

// A platform without the native side (the page in a desktop browser) still opens the menu
{
  const { menu, calls } = createFixture({ noModule: true });
  assert.doesNotThrow(() => { menu.open(); menu.activate('stats'); menu.activate('mouse'); menu.close(); });
  assert.deepStrictEqual(calls, ['enter', 'leave']);
  assert.strictEqual(itemOf(menu.model(), 'mouse').on, false);
}

// The state of the stream in the corner of the screen
assert.deepStrictEqual(
  support.describeStream({ width: 2560, height: 1440, fps: 60, codec: 'HEVC', hdr: true, bitrateMbps: 60 }),
  ['1440p · 60 FPS', 'HEVC · HDR', '60 Mbps']
);
assert.deepStrictEqual(
  support.describeStream({ width: 3840, height: 2160, fps: 120, codec: 'HEVC', hdr: false, sdr10Bit: true, bitrateMbps: 120 }),
  ['4K · 120 FPS', 'HEVC · 10-bit', '120 Mbps']
);
assert.deepStrictEqual(
  support.describeStream({ width: 1920, height: 1080, fps: 120, codec: 'H264', hdr: false, bitrateMbps: 30.5 }),
  ['1080p · 120 FPS', 'H.264', '30.5 Mbps']
);
assert.deepStrictEqual(
  support.describeStream({ width: 3840, height: 2160, fps: 60, codec: 'AV1', hdr: true, bitrateMbps: 100 }),
  ['4K · 60 FPS', 'AV1 · HDR', '100 Mbps']
);
assert.deepStrictEqual(
  support.describeStream({ width: 1280, height: 720, fps: 60, codec: 'HEVC', hdr: false, bitrateMbps: 10 }),
  ['720p · 60 FPS', 'HEVC', '10 Mbps']
);

// The volume row reads the TV without writing a line to the log
{
  const logs = [];
  const tv = { volume: 33, mute: true };
  const control = volume.createControl({
    tizen: { tvaudiocontrol: { getVolume: () => tv.volume, isMute: () => tv.mute }, tvinputdevice: {} },
    log: (text) => logs.push(text),
    onChange() { assert.fail('reading is not a change'); }
  });
  assert.deepStrictEqual(control.read(), { volume: 33, muted: true });
  assert.deepStrictEqual(logs, []);
  const bare = volume.createControl({ tizen: null, log() {}, onChange() {} });
  assert.strictEqual(bare.read(), null);
}


// The TV is asked for its volume when the menu opens, not for every look at the model: the view of the navigation reads the model at
// every step through the menu, and every question to the TV is a call that the page waits for. A change reaches the menu from the
// one who made it.
{
  let reads = 0;
  const tv = { volume: 40, muted: false };
  const menu = support.createMenu({
    module: null,
    volume: {
      read() { reads += 1; return { volume: tv.volume, muted: tv.muted }; },
      adjust(steps) { tv.volume += steps; return { volume: tv.volume, muted: tv.muted, source: 'menu' }; }
    },
    enter() {}, leave() {}, render() {},
    statsOn: () => false, mouseEnabled: () => true,
    disconnect() {}, quit() {}, log() {}
  });
  menu.open();
  assert.strictEqual(reads, 1, 'one question when the menu opens');
  for (let step = 0; step < 10; step++) menu.model();
  menu.refresh();
  assert.strictEqual(reads, 1, 'none for moving through the menu or for a change of the statistics');
  menu.adjust('volume', 1);
  assert.strictEqual(reads, 1, 'the answer of the TV to the change is enough');
  assert.strictEqual(menu.model().items[1].volume, 40 + support.VOLUME_STEP);
  menu.refresh({ volume: 12, muted: true });
  assert.deepStrictEqual([menu.model().items[1].volume, menu.model().items[1].muted], [12, true], 'a change made elsewhere is told to the menu');
  menu.close();
  tv.volume = 55;
  menu.open();
  assert.strictEqual(menu.model().items[1].volume, 55, 'the next opening asks again');
  assert.strictEqual(reads, 2);
  menu.close();
}

console.log('stream_menu_tests: PASS');
