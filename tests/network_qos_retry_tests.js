'use strict';

const assert = require('assert');
const fs = require('fs');
const vm = require('vm');

const read = (file) => fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');

function extractFunction(source, name) {
  const start = source.indexOf('function ' + name + '(');
  assert(start >= 0, 'Missing function ' + name);
  let depth = 0;
  for (let i = source.indexOf('{', start); i < source.length; i++) {
    if (source[i] === '{') depth++;
    if (source[i] === '}' && --depth === 0) return source.slice(start, i + 1);
  }
  throw new Error('Unbalanced braces in ' + name);
}

function chain() {
  const target = function() {};
  const proxy = new Proxy(target, {
    get(_target, prop) {
      if (prop === Symbol.toPrimitive) return () => '';
      if (prop === 'then') return undefined;
      return proxy;
    },
    apply() { return proxy; }
  });
  return proxy;
}

function createSettingsContext(stored) {
  const switches = {};
  const stores = [];

  function switchFor(selector) {
    if (!switches[selector]) {
      const entry = { state: null };
      entry.MaterialSwitch = {
        on() { entry.state = true; },
        off() { entry.state = false; },
        enable() {},
        disable() { entry.disabled = true; }
      };
      switches[selector] = entry;
    }
    return switches[selector];
  }

  const target = {
    console: { log() {}, warn() {}, error() {} },
    Promise, parseFloat, parseInt, Number, String, Boolean, Math, JSON, Object, Array, isNaN, Date,
    platformVer: '9.0',
    document: {
      querySelector: switchFor,
      getElementById: (id) => switchFor('#' + id),
      querySelectorAll: () => []
    },
    getData(key, callback) { callback({ [key]: stored[key] }); },
    storeData(key, value) { stores.push({ key, value }); }
  };
  const context = new Proxy(target, {
    has() { return true; },
    get(obj, prop) {
      if (prop === Symbol.unscopables) return undefined;
      return prop in obj ? obj[prop] : chain();
    }
  });
  return { context, switches, stores };
}

function runIndexFunction(name, context) {
  const index = read('wasm/platform/index.js');
  vm.runInNewContext(extractFunction(index, name) + '\nthis.' + name + ' = ' + name + ';', context);
  context[name]();
}

// 1. QoS toggles default to ON when unset, respect stored false/true, and restore to ON
for (const tc of [
  { stored: undefined, expected: true },
  { stored: false, expected: false },
  { stored: true, expected: true }
]) {
  const { context, switches } = createSettingsContext({ audioQos: tc.stored, videoQos: tc.stored });
  runIndexFunction('loadUserDataCb', context);
  assert.strictEqual(switches['#audioQosBtn'].state, tc.expected, 'audioQos stored=' + tc.stored);
  assert.strictEqual(switches['#videoQosBtn'].state, tc.expected, 'videoQos stored=' + tc.stored);
}
{
  const { context, stores } = createSettingsContext({});
  runIndexFunction('restoreDefaultsSettingsValues', context);
  assert(stores.some((e) => e.key === 'audioQos' && e.value === true), 'restore defaults sets audioQos true');
  assert(stores.some((e) => e.key === 'videoQos' && e.value === true), 'restore defaults sets videoQos true');
}

// 2. HTML, navigation, WASM bridge, and StartStream wiring for video/audio QoS
const html = read('wasm/index.html');
const nav = read('wasm/platform/navigation.js');
const mainCpp = read('wasm/main.cpp');
const headerHpp = read('wasm/moonlight_wasm.hpp');
const indexJs = read('wasm/platform/index.js');
const messagesJs = read('wasm/platform/messages.js');
const listenerCpp = read('wasm/connectionlistener.cpp');

assert(html.includes('id="audioQosOption"') && html.includes('id="audioQosBtn"') && html.includes('id="audioQosSwitch"'));
assert(html.includes('id="videoQosOption"') && html.includes('id="videoQosBtn"') && html.includes('id="videoQosSwitch"'));
assert(nav.includes("'audioQosBtn'"), 'AudioSettings includes audioQosBtn');
assert(nav.includes("'videoQosBtn'"), 'VideoSettings includes videoQosBtn');

assert.match(headerHpp, /void SetNextStreamOptions\(bool videoQos, bool audioQos\b[^)]*\);/);
assert.match(mainCpp, /emscripten::function\("setNextStreamOptions", &setNextStreamOptions\);/);
assert.match(mainCpp, /const bool videoQos = m_NextVideoQos;[\s\S]*?const bool audioQos = m_NextAudioQos;[\s\S]*?m_NextVideoQos = true;[\s\S]*?m_NextAudioQos = true;/);
assert.match(mainCpp, /m_StreamConfig\.disableAudioQos = !audioQos;/);
assert.match(mainCpp, /m_StreamConfig\.disableVideoQos = !videoQos;/);

// Both resume and launch invoke sendNextStreamOptions right before startRequest
const startGameSrc = extractFunction(indexJs, 'startGame');
assert.strictEqual((startGameSrc.match(/sendNextStreamOptions\(videoQos, audioQos[^)]*\);\s*sendMessage\('startRequest'/g) || []).length, 2,
  'both resume and launch pass videoQos/audioQos before startRequest');

// Connection listener wires ControlStreamConnected, suppresses -300 stage dialog, and posts status asynchronously
assert.match(listenerCpp, /\.stageComplete = MoonlightInstance::ClStageComplete/);
assert.match(listenerCpp, /STAGE_CONTROL_STREAM_START[\s\S]*?ControlStreamConnected/);
assert.match(listenerCpp, /STAGE_RTSP_HANDSHAKE && errorCode == ML_ERROR_RTSP_DECRYPT_FAILED/);
assert.match(listenerCpp, /PostToJsAsync\(std::string\("WarningMsg: "\)/);

// 3. Silent single retry behavior for -100 (noVideo) and -300 (heldStart) + cancelPendingStreamRetry
{
  const timers = [];
  const cleared = [];
  const started = [];
  const snackbars = [];
  let shownApps = 0;

  const ctx = {
    console: { log() {}, warn() {}, error() {} },
    Date: { now: () => 10000 },
    Math,
    t: (s, a) => (a !== undefined ? s.replace('%1$s', a) : s),
    $: () => ({
      text() { return this; },
      css() { return this; },
      removeClass() { return this; }
    }),
    Navigation: { switch() {}, change() {} },
    Views: { Apps: 'Apps' },
    window: { isDialogOpen: false },
    api: { serverUid: 'host-1', hostname: 'PC' },
    VolumeControl: { stop() {} },
    LagWatch: { stop() {} },
    hideVolumeBar() {},
    audioStops: 0,
    stopAudioScheduler() { ctx.audioStops++; },
    handleShowAppsNavigationFailure() {},
    showApps() { shownApps++; return Promise.resolve(); },
    snackbarLogLong(msg) { snackbars.push(msg); },
    startGame(host, appID, kind) { started.push({ host, appID, kind }); },
    setTimeout(fn, ms) {
      const id = timers.length + 1;
      timers.push({ id, fn, ms, cleared: false });
      return id;
    },
    clearTimeout(id) {
      cleared.push(id);
      const t = timers.find((x) => x.id === id);
      if (t) t.cleared = true;
    },
    STREAM_RETRY_DELAY_MS: 1500,
    HOST_START_HOLD_MS: 11000,
    streamLaunchId: 1,
    streamLaunchHost: { serverUid: 'host-1', hostname: 'PC' },
    streamLaunchAppId: 42,
    streamLaunchAppTitle: 'Cyberpunk',
    streamLaunchAnsweredAt: 0,
    streamControlConnected: false,
    streamRetried: {},
    streamRetryTimer: null,
    streamLaunchPending: false,
    hostStartHeldUntil: {},
    isInGame: true
  };
  vm.createContext(ctx);
  for (const fn of ['clearStreamRetryTimer', 'isStreamStartPending', 'resetStreamLoadingUi', 'cancelPendingStreamRetry', 'endStreamRestart', 'handleRejectedStartRequest', 'retryStreamStart', 'onControlStreamConnected', 'onStreamTerminatedBeforeLeave']) {
    vm.runInContext(extractFunction(indexJs, fn), ctx);
  }

  // First -100 triggers silent retry after 1500 ms and marks start pending
  assert.strictEqual(ctx.retryStreamStart('noVideo'), true);
  assert.strictEqual(ctx.isStreamStartPending(), true);
  assert.strictEqual(timers.length, 1);
  assert.strictEqual(timers[0].ms, 1500);
  // Second -100 for the same launch does NOT retry again
  assert.strictEqual(ctx.retryStreamStart('noVideo'), false);
  // Firing the timer calls startGame with restartKind='noVideo'
  timers[0].fn();
  assert.deepStrictEqual(started, [{ host: ctx.streamLaunchHost, appID: 42, kind: 'noVideo' }]);

  // Held-start (-300) retries once with hold delay, and cancelling stops the timer and closes audio cleanly
  ctx.streamRetried = {};
  ctx.hostStartHeldUntil['host-1'] = 14000; // 4000 ms remaining
  assert.strictEqual(ctx.retryStreamStart('heldStart'), true);
  assert.strictEqual(timers[1].ms, 4000);
  assert.strictEqual(ctx.cancelPendingStreamRetry(false), true);
  assert.strictEqual(timers[1].cleared, true);
  assert.strictEqual(ctx.isStreamStartPending(), false);
  assert.strictEqual(ctx.isInGame, false);
  assert.strictEqual(ctx.audioStops, 1);
  assert.strictEqual(shownApps, 1);
  // Calling cancel again returns false when no retry or launch is pending
  assert.strictEqual(ctx.cancelPendingStreamRetry(false), false);

  // In-flight async HTTP launch (streamLaunchPending === true, streamRetryTimer === null) cancels cleanly
  ctx.streamLaunchPending = true;
  ctx.isInGame = true;
  const beforeLaunchId = ctx.streamLaunchId;
  assert.strictEqual(ctx.isStreamStartPending(), true);
  assert.strictEqual(ctx.cancelPendingStreamRetry(false), true);
  assert.strictEqual(ctx.streamLaunchPending, false);
  assert.strictEqual(ctx.streamLaunchId, beforeLaunchId + 1);
  assert.strictEqual(ctx.audioStops, 2);

  // Rejected startRequest exits loading spinner cleanly instead of freezing
  ctx.streamLaunchPending = true;
  ctx.isInGame = true;
  ctx.handleRejectedStartRequest(ctx.streamLaunchHost, ctx.streamLaunchId, false, '', 'GS_WRONG_STATE');
  assert.strictEqual(ctx.streamLaunchPending, false);
  assert.strictEqual(ctx.isInGame, false);
  assert.strictEqual(ctx.audioStops, 3);
  assert(snackbars.includes('Connection terminated'));

  // ControlStreamConnected clears held start record
  ctx.isInGame = true;
  ctx.streamLaunchAnsweredAt = 9000;
  ctx.hostStartHeldUntil['host-1'] = 20000;
  ctx.onControlStreamConnected();
  assert.strictEqual(ctx.streamControlConnected, true);
  assert.strictEqual(ctx.hostStartHeldUntil['host-1'], undefined);
}

// 4. Remote hotkeys are gated during pending retry/launch, and Web Audio keeps AudioContext across silent retry
{
  const remoteJs = read('wasm/platform/remote_controller.js');
  let statsCalls = 0;
  let menuCalls = 0;
  let stopCalls = 0;
  let cancelCalls = 0;
  const rctx = {
    tvKey: { KEY_RED: 403, KEY_YELLOW: 405, KEY_GREEN: 404, KEY_INFO: 457 },
    isInGame: true,
    isStreamStartPending: () => true,
    cancelPendingStreamRetry: () => { cancelCalls++; return true; },
    Module: { toggleStats: () => { statsCalls++; }, stopStream: () => { stopCalls++; } },
    StreamMenu: { toggle: () => { menuCalls++; } },
    document: { activeElement: null },
    isGamepadActive: false
  };
  vm.createContext(rctx);
  vm.runInContext(remoteJs, rctx);
  rctx.remoteControllerHandler({ keyCode: 405, preventDefault() {} });
  rctx.remoteControllerHandler({ keyCode: 404, preventDefault() {} });
  rctx.remoteControllerHandler({ keyCode: 457, preventDefault() {} });
  assert.strictEqual(statsCalls, 0, 'KEY_YELLOW ignored while start/retry is pending');
  assert.strictEqual(menuCalls, 0, 'KEY_GREEN/INFO ignored while start/retry is pending');
  rctx.remoteControllerHandler({ keyCode: 403, preventDefault() {} });
  assert.strictEqual(cancelCalls, 1, 'KEY_RED cancels pending launch/retry');
  assert.strictEqual(stopCalls, 0, 'KEY_RED does not call stopStream when pending cancel handled it');
}

{
  const audioJs = read('wasm/platform/audio.js');
  let closed = 0;
  const actx = {
    console: { log() {}, warn() {}, error() {} },
    Date: { now: () => 1000 },
    window: {},
    _audContext: { close() { closed++; }, sampleRate: 48000, state: 'running', destination: { maxChannelCount: 2 } },
    _audStats: { since: 1000, received: 0, scheduled: 0, droppedFull: 0, droppedEmpty: 0, notRunning: 0, resyncs: 0, underruns: 0, decoderGaps: 0, lastSequence: -1, headroomMin: Infinity, headroomMax: -Infinity, headroomSum: 0, histogram: [0,0,0,0,0,0] },
    _audGeneration: 1,
    _audRunning: true,
    _audNextTime: 1.5,
    _audStreamRate: 48000,
    _audRatio: 1.0,
    _audPhase: 0.5,
    _audTail: [0.1, 0.2],
    _audLogStatistics() {},
    _audResetStatistics() { actx._audStats = { reset: true }; }
  };
  vm.createContext(actx);
  vm.runInContext(extractFunction(audioJs, 'resetAudioSchedulerForRetry'), actx);
  actx.resetAudioSchedulerForRetry();
  assert.strictEqual(closed, 0, 'resetAudioSchedulerForRetry must keep AudioContext open');
  assert.strictEqual(actx._audGeneration, 2, 'generation increments to drop stale frames');
  assert.strictEqual(actx._audRunning, true, 'scheduler stays ready for the retried stream');
  assert.strictEqual(actx._audNextTime, 0.0, 'schedule clock resets');
}

// 5. messages.js handles -300, delegates -100/-300 to retryStreamStart before closing AudioContext
assert.match(messagesJs, /case -300:[\s\S]*?The PC is still holding an earlier start/);
assert.match(messagesJs, /errorCode === -100 \? 'noVideo' : \(errorCode === -300 \? 'heldStart' : ''\)/);
assert(messagesJs.indexOf('retryStreamStart(retryKind)') < messagesJs.indexOf('stopAudioScheduler();'),
  'silent retry must check before closing Web Audio AudioContext');
assert.match(messagesJs, /resetAudioSchedulerForRetry/);
assert.match(messagesJs, /else if \(msg === 'ControlStreamConnected'\)/);

// 6. All Stage 2 locale keys exist across en-US, pl-PL, pt-BR
const requiredKeys = [
  'Prioritize sound on Wi-Fi',
  '- On the home network, asks the PC to send the sound with priority (DSCP). Turn it off if only the sound crackles or drops out over Wi-Fi while the picture is clean: some routers handle prioritized sound badly.',
  'Prioritize picture on Wi-Fi',
  '- On the home network, asks the PC to send the picture with priority (DSCP), as before. Turn it off as a test if frames arrive slowly over Wi-Fi at a high bitrate: the PC then sends the picture like any other data. The sound has its own switch, Prioritize sound on Wi-Fi, in the Audio Settings.',
  'The PC is still holding an earlier start, e.g. from another device. Wait a few seconds and start again.',
  'Waiting for the PC to release the earlier start...'
];
const enKeys = Object.keys(JSON.parse(read('wasm/static/locales/en-US.json')));
for (const locale of ['en-US', 'pl-PL', 'pt-BR']) {
  const dict = JSON.parse(read('wasm/static/locales/' + locale + '.json'));
  for (const key of requiredKeys) {
    assert(Object.prototype.hasOwnProperty.call(dict, key) && dict[key].length > 0,
      locale + ' missing translation for: ' + key);
  }
  for (const key of Object.keys(dict)) {
    assert(enKeys.includes(key), locale + ' has unknown key not in en-US.json: ' + key);
  }
}

console.log('network_qos_retry_tests: PASS');
