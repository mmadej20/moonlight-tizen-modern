(function(root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    root.StreamMenuSupport = api;
  }
}(typeof self !== 'undefined' ? self : this, function() {
  'use strict';

  // One step of the volume row is this many steps of the TV (a step of the TV is one press of a volume key)
  var VOLUME_STEP = 5;
  var BITRATE_STEP_MBPS = 5;
  var BITRATE_MIN_MBPS = 0.5;
  var BITRATE_MAX_MBPS = 250;

  var ITEMS = ['resume', 'volume', 'bitrate', 'stats', 'mouse', 'refresh', 'text', 'shortcuts', 'fkeys', 'disconnect', 'quit'];

  // Text input result codes matching kTextInput* in wasm/text_input.hpp
  var TEXT_INPUT_OK = 0;
  var TEXT_INPUT_NO_STREAM = -1;
  var TEXT_INPUT_EMPTY = -2;
  var TEXT_INPUT_TOO_LONG = -3;
  var TEXT_INPUT_INVALID = -4;
  var TEXT_INPUT_NOT_SENT = -5;
  var TEXT_INPUT_MAX_BYTES = 1024;

  // Modifier flags matching MODIFIER_* in moonlight-common-c
  var KEYBOARD_MODIFIER_FLAGS = {
    0xA0: 0x01, 0xA1: 0x01, // Shift
    0xA2: 0x02, 0xA3: 0x02, // Ctrl
    0xA4: 0x04, 0xA5: 0x04, // Alt
    0x5B: 0x08, 0x5C: 0x08  // Meta/Win
  };
  var KEYBOARD_ACTION_DOWN = 0x03;
  var KEYBOARD_ACTION_UP = 0x04;

  var STREAM_MENU_SHORTCUTS = {
    streamMenuKeyAltEnter: [0xA4, 0x0D], // Left Alt + Enter
    streamMenuKeyEsc: [0x1B],            // Esc
    streamMenuKeyAltF4: [0xA4, 0x73],    // Left Alt + F4
    streamMenuKeyWin: [0x5B],            // Left Windows
    streamMenuKeyAltTab: [0xA4, 0x09]    // Left Alt + Tab
  };

  var STREAM_FUNCTION_KEYS = {};
  for (var fn = 1; fn <= 12; fn++) {
    STREAM_FUNCTION_KEYS['streamMenuKeyF' + fn] = [0x6F + fn];
  }

  var STREAM_FUNCTION_KEY_COLUMNS = 4;

  // Build ordered key down / reverse key up events so modifiers stay balanced and nothing remains stuck.
  function buildKeyComboEvents(keyCodes) {
    var events = [];
    var modifiers = 0;
    var i;
    for (i = 0; i < keyCodes.length; i++) {
      modifiers |= KEYBOARD_MODIFIER_FLAGS[keyCodes[i]] || 0;
      events.push({ keyCode: keyCodes[i], action: KEYBOARD_ACTION_DOWN, modifiers: modifiers });
    }
    for (i = keyCodes.length - 1; i >= 0; i--) {
      modifiers &= ~(KEYBOARD_MODIFIER_FLAGS[keyCodes[i]] || 0);
      events.push({ keyCode: keyCodes[i], action: KEYBOARD_ACTION_UP, modifiers: modifiers });
    }
    return events;
  }

  function utf8ByteLength(text) {
    if (typeof TextEncoder === 'function') {
      return new TextEncoder().encode(text).length;
    }
    return unescape(encodeURIComponent(text)).length;
  }

  // Validate text before passing it through Emscripten 1.39 Embind (which merges lone surrogates).
  function checkStreamText(text) {
    if (typeof text !== 'string' || text.length === 0) {
      return TEXT_INPUT_EMPTY;
    }
    try {
      encodeURIComponent(text);
    } catch (e) {
      return TEXT_INPUT_INVALID;
    }
    if (/[\u0000-\u001f\u007f-\u009f]/.test(text)) {
      return TEXT_INPUT_INVALID;
    }
    return utf8ByteLength(text) > TEXT_INPUT_MAX_BYTES ? TEXT_INPUT_TOO_LONG : TEXT_INPUT_OK;
  }

  // The stream menu: what is in it, what each item does, and in which order the platform is told about it. The page draws it
  // and moves through it (the view of the navigation), this is the part that has no page in it.
  //
  // env: {
  //   module(): the native module (setInputCaptured, toggleStats, toggleMouseEmulation, isMouseEmulationActive, requestIdrFrame), or null
  //   volume: {adjust(steps, source), read()}   the volume of the TV
  //   bitrate: {read(), adjust(deltaMbps), apply()}  live ABR or reconnect fallback
  //   enter(), leave(): the page takes the controls for the menu (the navigation, the pad loop) and gives them back
  //   render(model): draws the panel
  //   statsOn(): whether the statistics are shown now
  //   statsLevel(): optional 0 (Off), 1 (Compact) or 2 (Full)
  //   mouseEnabled(): whether the setting of the mouse emulation is on
  //   refreshPicture(): optional custom IDR refresh handler
  //   openSubpanel(id): optional handler for 'text', 'shortcuts', 'fkeys'
  //   disconnect(), quit(): end the stream (the page knows how)
  //   log(text)
  // }
  function createMenu(env) {
    var opened = false;
    var selectArmed = false;
    var pendingStatsLevel = null;
    // The volume of the TV as the menu shows it. Asking the TV is a call that the page waits for, and the model is read for every
    // step through the menu: so the TV is asked when the menu opens, and after that the menu is told what changed
    var volumeState = null;

    function readVolume() {
      return env.volume && typeof env.volume.read === 'function' ? env.volume.read() : null;
    }

    function readBitrate() {
      if (env.bitrate && typeof env.bitrate.read === 'function') {
        return env.bitrate.read();
      }
      return { supported: false, mode: 'disabled', bitrateMbps: 0, pendingMbps: 0, note: '' };
    }

    function keepVolume(state) {
      if (state && typeof state.volume === 'number') {
        volumeState = {volume: state.volume, muted: !!state.muted};
      }
    }

    function nativeModule() {
      var source = env.module;
      var instance = typeof source === 'function' ? source() : source;
      return instance || null;
    }

    function callNative(name) {
      var instance = nativeModule();
      if (!instance || typeof instance[name] !== 'function') {
        return undefined;
      }
      try {
        return instance[name].apply(instance, Array.prototype.slice.call(arguments, 1));
      } catch (error) {
        if (typeof env.log === 'function') {
          env.log('Stream menu: ' + name + ' failed: ' + error.message);
        }
        return undefined;
      }
    }

    function log(text) {
      if (typeof env.log === 'function') {
        env.log(text);
      }
    }

    function clampStatsLevel(value) {
      var n = parseInt(value, 10);
      return n === 1 || n === 2 ? n : 0;
    }

    function statsLevel() {
      if (pendingStatsLevel !== null) {
        return pendingStatsLevel;
      }
      if (typeof env.statsLevel === 'function') {
        return clampStatsLevel(env.statsLevel());
      }
      return env.statsOn() ? 2 : 0;
    }

    function model() {
      var tv = opened ? volumeState : readVolume();
      var bitrate = readBitrate() || { supported: false, bitrateMbps: 0 };
      var bitrateMode = bitrate.mode || (bitrate.supported ? 'live' : 'disabled');
      var bitrateEnabled = bitrateMode === 'live' || bitrateMode === 'reconnect' || !!bitrate.supported;
      var bitrateMbps = Number(bitrate.bitrateMbps) || 0;
      var pendingMbps = bitrate.pendingMbps !== undefined ? (Number(bitrate.pendingMbps) || 0) : bitrateMbps;
      var mouseEnabled = !!env.mouseEnabled();
      var level = statsLevel();
      return {
        items: [
          {id: 'resume', kind: 'action', enabled: true},
          {id: 'volume', kind: 'level', enabled: true, volume: tv ? tv.volume : 0, muted: tv ? tv.muted : false},
          {
            id: 'bitrate',
            kind: 'level',
            enabled: bitrateEnabled,
            mode: bitrateMode,
            bitrateMbps: bitrateMbps,
            pendingMbps: pendingMbps,
            note: bitrate.note || ''
          },
          {id: 'stats', kind: 'toggle', enabled: true, on: level > 0, level: level},
          {id: 'mouse', kind: 'toggle', enabled: mouseEnabled, on: mouseEnabled && !!callNative('isMouseEmulationActive')},
          {id: 'refresh', kind: 'action', enabled: true},
          {id: 'text', kind: 'action', enabled: true},
          {id: 'shortcuts', kind: 'action', enabled: true},
          {id: 'fkeys', kind: 'action', enabled: true},
          {id: 'disconnect', kind: 'action', enabled: true},
          {id: 'quit', kind: 'action', enabled: true}
        ]
      };
    }

    function render() {
      env.render(model());
    }

    function open() {
      if (opened) {
        return false;
      }
      opened = true;
      selectArmed = false;
      pendingStatsLevel = null;
      volumeState = readVolume();
      // The host stops getting input first (the native side did it already when the pad opened the menu), then the page changes
      callNative('setInputCaptured', true);
      try {
        env.enter();
        render();
      } catch (error) {
        // A menu that cannot open must not leave the controller dead: what the page took is given back, and so is the input
        opened = false;
        log('Stream menu: could not open: ' + error.message);
        try {
          env.leave();
        } catch (leaveError) {
          log('Stream menu: could not give the controls back: ' + leaveError.message);
        }
        callNative('setInputCaptured', false);
        return false;
      }
      return true;
    }

    function close() {
      if (!opened) {
        return false;
      }
      opened = false;
      pendingStatsLevel = null;
      // The page gives its controls back first, so that nothing it still reads reaches the host; then the host gets the input,
      // whatever became of the controls
      try {
        env.leave();
      } catch (error) {
        log('Stream menu: could not give the controls back: ' + error.message);
      }
      callNative('setInputCaptured', false);
      return true;
    }

    function activate(id) {
      if (!opened) {
        return;
      }
      switch (id) {
        case 'resume':
          close();
          break;
        case 'bitrate':
          if (env.bitrate && typeof env.bitrate.apply === 'function') {
            env.bitrate.apply();
            if (opened) {
              render();
            }
          }
          break;
        case 'stats':
          // The stream tells that the statistics changed after a moment: until then the toggle shows what it will be
          pendingStatsLevel = (statsLevel() + 1) % 3;
          callNative('toggleStats');
          render();
          break;
        case 'mouse':
          if (env.mouseEnabled()) {
            callNative('toggleMouseEmulation');
            render();
          }
          break;
        case 'refresh':
          close();
          if (typeof env.refreshPicture === 'function') {
            env.refreshPicture();
          } else {
            callNative('requestIdrFrame');
          }
          break;
        case 'text':
        case 'shortcuts':
        case 'fkeys':
          if (typeof env.openSubpanel === 'function') {
            env.openSubpanel(id);
          }
          break;
        case 'disconnect':
          env.disconnect();
          break;
        case 'quit':
          env.quit();
          break;
        default:
          break;
      }
    }

    function adjust(id, delta) {
      if (!opened || !delta) {
        return;
      }
      if (id === 'volume') {
        // The change is drawn once: here when the TV answers with its new volume, or by the page when it hears of the change
        keepVolume(env.volume.adjust((delta > 0 ? 1 : -1) * VOLUME_STEP, 'menu'));
        render();
        return;
      }
      if (id === 'bitrate' && env.bitrate && typeof env.bitrate.adjust === 'function') {
        var current = readBitrate();
        var canAdjust = current && (current.supported || current.mode === 'live' || current.mode === 'reconnect');
        if (canAdjust) {
          env.bitrate.adjust((delta > 0 ? 1 : -1) * BITRATE_STEP_MBPS);
          render();
        }
      }
    }

    // The state of the page changed (the statistics were switched, the volume moved): draw what is true now. volume: the new state of
    // the TV ({volume, muted}), when that is what changed
    function refresh(volume) {
      if (!opened) {
        return;
      }
      keepVolume(volume);
      pendingStatsLevel = null;
      render();
    }

    // The Select button of a pad. The Select that opened the menu is still down when it opens: its release arms the button, and
    // the next press closes the menu
    function onSelect(pressed) {
      if (!opened) {
        return;
      }
      if (!pressed) {
        selectArmed = true;
      } else if (selectArmed) {
        close();
      }
    }

    return {
      open: open,
      close: close,
      toggle: function() { return opened ? close() : open(); },
      isOpen: function() { return opened; },
      model: model,
      activate: activate,
      adjust: adjust,
      refresh: refresh,
      onSelect: onSelect
    };
  }

  // The state of the stream as the corner of the menu shows it: ['1440p · 60 FPS', 'HEVC · HDR', '60 Mbps']
  function describeStream(values) {
    var height = values.height >= 2160 ? '4K' : values.height + 'p';
    var codec = values.codec === 'H264' ? 'H.264' : values.codec;
    var codecChip = values.hdr
      ? codec + ' · HDR'
      : (values.sdr10Bit && (values.codec === 'HEVC' || values.codec === 'AV1') ? codec + ' · 10-bit' : codec);
    return [
      height + ' · ' + values.fps + ' FPS',
      codecChip,
      values.bitrateMbps + ' Mbps'
    ];
  }

  return {
    ITEMS: ITEMS,
    VOLUME_STEP: VOLUME_STEP,
    BITRATE_STEP_MBPS: BITRATE_STEP_MBPS,
    BITRATE_MIN_MBPS: BITRATE_MIN_MBPS,
    BITRATE_MAX_MBPS: BITRATE_MAX_MBPS,
    TEXT_INPUT_OK: TEXT_INPUT_OK,
    TEXT_INPUT_NO_STREAM: TEXT_INPUT_NO_STREAM,
    TEXT_INPUT_EMPTY: TEXT_INPUT_EMPTY,
    TEXT_INPUT_TOO_LONG: TEXT_INPUT_TOO_LONG,
    TEXT_INPUT_INVALID: TEXT_INPUT_INVALID,
    TEXT_INPUT_NOT_SENT: TEXT_INPUT_NOT_SENT,
    TEXT_INPUT_MAX_BYTES: TEXT_INPUT_MAX_BYTES,
    KEYBOARD_MODIFIER_FLAGS: KEYBOARD_MODIFIER_FLAGS,
    KEYBOARD_ACTION_DOWN: KEYBOARD_ACTION_DOWN,
    KEYBOARD_ACTION_UP: KEYBOARD_ACTION_UP,
    STREAM_MENU_SHORTCUTS: STREAM_MENU_SHORTCUTS,
    STREAM_FUNCTION_KEYS: STREAM_FUNCTION_KEYS,
    STREAM_FUNCTION_KEY_COLUMNS: STREAM_FUNCTION_KEY_COLUMNS,
    buildKeyComboEvents: buildKeyComboEvents,
    checkStreamText: checkStreamText,
    createMenu: createMenu,
    describeStream: describeStream
  };
}));
