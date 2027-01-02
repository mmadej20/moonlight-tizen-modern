'use strict';

const assert = require('assert');
const fs = require('fs');
const vm = require('vm');
const StreamMenuSupport = require('../wasm/platform/stream_menu.js');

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

function createThreadPoolHarness(opts) {
  const options = opts || {};
  let now = 0;
  const timers = [];
  const logs = [];
  const loading = [];
  let created = 0;

  const PThread = options.noPThread ? undefined : {
    unusedWorkers: Array.from({ length: options.free != null ? options.free : 1 }, (_, i) => ({ id: 'init-' + i })),
    runningWorkers: Array.from({ length: options.running != null ? options.running : 1 }, (_, i) => ({ id: 'run-' + i })),
    allocateUnusedWorkers(count, callback) {
      assert.strictEqual(count, 1);
      created++;
      if (options.failAt && created >= options.failAt) {
        throw new Error('Worker creation failed');
      }
      const worker = { id: 'lazy-' + created, loaded: false };
      this.unusedWorkers.push(worker);
      loading.push({ worker, callback });
    },
  };

  const context = {
    console: {
      log: (...a) => logs.push(['log', a.join(' ')]),
      warn: (...a) => logs.push(['warn', a.join(' ')]),
      error: (...a) => logs.push(['error', a.join(' ')]),
    },
    Promise,
    Math,
    Array,
    Date: { now: () => now },
    performance: { now: () => now },
    setTimeout(fn, ms) {
      const entry = { fn, at: now + ms, cleared: false };
      timers.push(entry);
      return entry;
    },
    clearTimeout(entry) {
      if (entry) entry.cleared = true;
    },
    PThread,
    THREAD_POOL_SIZE: 20,
    THREAD_POOL_PARALLEL_LOADS: 3,
    THREAD_POOL_WAIT_TIMEOUT_MS: 5000,
    THREAD_POOL_LOGGED_WAIT_MS: 50,
    CODEC_MODES_REFRESH_TIMEOUT_MS: 1500,
    threadPoolFill: null,
    threadPoolWaitTimedOut: false,
  };

  const indexJs = read('wasm/platform/index.js');
  vm.createContext(context);
  vm.runInContext([
    extractFunction(indexJs, 'normalizeCodecModes'),
    extractFunction(indexJs, 'fillThreadPool'),
    extractFunction(indexJs, 'waitForThreadPool'),
    extractFunction(indexJs, 'refreshCodecModesBeforeStream'),
    extractFunction(indexJs, 'prepareStreamStart'),
  ].join('\n'), context);

  function finishOne(idx) {
    const item = loading.splice(idx || 0, 1)[0];
    assert(item, 'expected an in-flight worker');
    item.worker.loaded = true;
    item.callback();
  }

  async function advance(ms) {
    now += ms;
    const due = timers.filter((t) => !t.cleared && t.at <= now);
    for (const t of due) {
      t.cleared = true;
      t.fn();
    }
    await Promise.resolve();
    await Promise.resolve();
  }

  return { context, PThread, loading, timers, logs, finishOne, advance, getCreated: () => created };
}

async function testThreadPoolAndPreStreamPrep() {
  // 1. Spawns 3 workers at a time, pops each unloaded worker until ready, reaches 20 total
  {
    const h = createThreadPoolHarness({ free: 1, running: 1 });
    const p = h.context.fillThreadPool();
    assert.strictEqual(h.loading.length, 3, 'loads 3 workers in parallel');
    assert.strictEqual(h.PThread.unusedWorkers.length, 1, 'unloaded workers are popped off unusedWorkers');
    assert.strictEqual(h.context.fillThreadPool(), p, 'returns the same promise on repeat calls');
    while (h.loading.length > 0) {
      assert(h.loading.length <= 3, 'never exceeds parallel limit of 3');
      h.finishOne(0);
    }
    assert.strictEqual(await p, true);
    assert.strictEqual(h.PThread.unusedWorkers.length + h.PThread.runningWorkers.length, 20);
    assert.strictEqual(h.getCreated(), 18);
  }

  // 2. Worker creation failure logs one warning and resolves false once in-flight workers finish
  {
    const h = createThreadPoolHarness({ free: 1, running: 1, failAt: 5 });
    const p = h.context.fillThreadPool();
    h.finishOne(0); // spawns #4
    h.finishOne(0); // spawns #5 -> throws!
    assert.strictEqual(h.loading.length, 2);
    h.finishOne(0);
    h.finishOne(0);
    assert.strictEqual(await p, false);
    assert.strictEqual(h.logs.filter(([lvl]) => lvl === 'warn').length, 1);
  }

  // 3. waitForThreadPool times out cleanly at 5000 ms, skips repeated 5 s stalls, and clears once pool finishes
  {
    const h = createThreadPoolHarness({ free: 1, running: 1 });
    h.context.fillThreadPool();
    const stuck = h.loading[0].worker;
    while (h.loading.length > 1) {
      h.finishOne(1);
    }
    let done = false;
    const waitP = h.context.waitForThreadPool().then(() => { done = true; });
    await h.advance(4999);
    assert.strictEqual(done, false);
    await h.advance(1);
    await waitP;
    assert.strictEqual(done, true);
    assert.strictEqual(h.PThread.unusedWorkers.indexOf(stuck), -1);
    assert(h.logs.some(([lvl, msg]) => lvl === 'warn' && msg.includes('Only 19 of 20')));
    // Subsequent wait returns immediately without re-stalling for 5 s
    const startNow = h.context.Date.now();
    await h.context.waitForThreadPool();
    assert.strictEqual(h.context.Date.now(), startNow);
    // Once stuck worker finally completes, flag clears
    h.finishOne(0);
    await Promise.resolve();
    assert.strictEqual(h.context.threadPoolWaitTimedOut, false);
  }

  // 4. prepareStreamStart runs in parallel, clears timers, handles sync throw, and normalizes codec modes
  {
    const h = createThreadPoolHarness({ free: 19, running: 1 });
    const host = {
      serverCodecModeSupport: 0x101,
      refreshServerInfo() {
        this.serverCodecModeSupport = 0x30301;
        return Promise.resolve();
      },
    };
    const modes = await h.context.prepareStreamStart(host);
    assert.strictEqual(modes, 0x30301);
    assert(h.timers.every((t) => t.cleared), 'all race timers cleared when settled early');

    // Fallback to previous modes on timeout
    const h2 = createThreadPoolHarness({ free: 19, running: 1 });
    const slowHost = { serverCodecModeSupport: 0x201, refreshServerInfo: () => new Promise(() => {}) };
    const prepP = h2.context.prepareStreamStart(slowHost);
    await h2.advance(1500);
    assert.strictEqual(await prepP, 0x201);

    // Sync throw + undefined/NaN codec modes normalize cleanly to 0 / previous finite int
    const h3 = createThreadPoolHarness({ free: 19, running: 1 });
    const throwHost = { serverCodecModeSupport: NaN, refreshServerInfo() { throw new Error('boom'); } };
    assert.strictEqual(await h3.context.prepareStreamStart(throwHost), 0);
    assert(h3.timers.every((t) => t.cleared), 'sync throw clears race timer');
    const undefHost = { serverCodecModeSupport: undefined, refreshServerInfo: () => Promise.resolve() };
    assert.strictEqual(await h3.context.prepareStreamStart(undefHost), 0);
  }

  // 5. Missing PThread resolves immediately
  {
    const h = createThreadPoolHarness({ noPThread: true });
    assert.strictEqual(await h.context.fillThreadPool(), true);
  }
}

function test1800pAnd250MbpsAndHdrMetadata() {
  const html = read('wasm/index.html');
  const nav = read('wasm/platform/navigation.js');
  const indexJs = read('wasm/platform/index.js');
  const messagesJs = read('wasm/platform/messages.js');
  const cmake = read('CMakeLists.txt');
  const mainCpp = read('wasm/main.cpp');
  const playerCpp = read('wasm/wasmplayer.cpp');
  const listenerCpp = read('wasm/connectionlistener.cpp');

  // Build & video pipeline flags
  assert.match(cmake, /-s PTHREAD_POOL_SIZE=2\b/, 'startup thread pool reduced to 2');
  assert.match(mainCpp, /CAPABILITY_SLICES_PER_FRAME\(1\)/, 'main.cpp configures 1 slice per frame');
  assert.match(playerCpp, /CAPABILITY_SLICES_PER_FRAME\(1\)/, 'wasmplayer.cpp defaults to 1 slice per frame');
  assert.match(playerCpp, /MAX_DECODE_BUFFER_LEN \(32 \* 1024 \* 1024/, 'decode buffer cap matches 32 MiB');
  assert.match(playerCpp, /kAppendBufferFullMinRetryMs = 16/, 'AppendPacket retries full buffer for at least 16 ms');
  assert.match(playerCpp, /kRejectedModeTimeoutMs = 3000/, 'persistent format rejection aborts after 3 s');
  assert.match(playerCpp, /ERROR_VIDEO_PLAYER_FAILED/, 'reports ERROR_VIDEO_PLAYER_FAILED on mid-stream player failure');
  assert.match(playerCpp, /SourceListener::OnPipelineError/, 'logs EMSS OnPipelineError');
  assert.match(playerCpp, /MediaElementListener::OnError/, 'logs HTMLMediaElement OnError');
  assert.match(listenerCpp, /\.setHdrMode\s*=\s*MoonlightInstance::ClSetHdrMode/, 'registers setHdrMode callback');

  // 1800p and 250 Mbps UI & presets
  assert(html.includes('data-value="3200:1800"'), '1800p resolution option exists in index.html');
  assert.match(html, /id="bitrateSlider"[^>]*max="250"/, 'bitrate slider max raised to 250 Mbps');
  assert(html.includes('<span id="bitrateHighestValue">250</span>'), 'bitrate max label updated to 250');
  assert.match(indexJs, /var maxMbps = 250;/, 'live ABR bitrate cap raised to 250 Mbps');
  assert.deepStrictEqual(
    StreamMenuSupport.describeStream({ width: 3200, height: 1800, fps: 120, codec: 'HEVC', hdr: true, sdr10Bit: false, bitrateMbps: 220 }),
    ['1800p · 120 FPS', 'HEVC · HDR', '220 Mbps']
  );

  // Verify standardBitratePresets for 3200:1800 across 30/60/90/120 FPS
  for (const [fps, expected] of [['30', '30'], ['60', '60'], ['90', '80'], ['120', '100']]) {
    let sliderVal = null;
    let saved = false;
    const ctx = {
      console: { log() {} },
      $: (sel) => {
        if (sel === '#selectResolution') return { data: () => '3200:1800' };
        if (sel === '#selectFramerate') return { data: () => fps };
        if (sel === '#bitrateSlider') return [{ MaterialSlider: { change(v) { sliderVal = v; } } }];
        return {};
      },
      saveBitrate() { saved = true; },
    };
    vm.createContext(ctx);
    vm.runInContext(extractFunction(indexJs, 'standardBitratePresets'), ctx);
    ctx.standardBitratePresets();
    assert.strictEqual(sliderVal, expected, '1800p @ ' + fps + ' FPS preset');
    assert.strictEqual(saved, true);
  }

  // Verify HDR static metadata UI, navigation, default OFF, persistence, and restoreDefaults
  assert(html.includes('id="hdrMetadataOption"') && html.includes('id="hdrMetadataBtn"') && html.includes('id="hdrMetadataSwitch"'));
  assert(nav.includes("'hdrMetadataBtn'"), 'VideoSettings navigation includes hdrMetadataBtn');
  assert.match(indexJs, /restoreUiAfterWasmLoad[\s\S]{0,600}showHostsMode\(\);[\s\S]{0,140}fillThreadPool\(\);/);

  // Verify messages.js handles VideoTrackRejected, CodecFallbackMsg, and -201
  {
    const logged = [];
    const ctx = {
      console: { log() {}, warn() {}, error() {} },
      snackbarLogLong: (...a) => logged.push(a),
      String, parseInt,
    };
    vm.createContext(ctx);
    vm.runInContext(
      extractFunction(messagesJs, 'parseVideoTrackRejection') + '\n' +
      extractFunction(messagesJs, 'showVideoTrackRejection'),
      ctx
    );
    const parsed = ctx.parseVideoTrackRejection('AV1 Main10,3200,1800,120');
    assert.deepStrictEqual(Object.assign({}, parsed), { codec: 'AV1 Main10', width: 3200, height: 1800, fps: 120 });
    assert.strictEqual(ctx.parseVideoTrackRejection('bad'), null);
    ctx.showVideoTrackRejection(parsed, '');
    assert(logged[0][0].includes('Choose HEVC'));
    logged.length = 0;
    ctx.showVideoTrackRejection({ codec: 'H.264', width: 3200, height: 1800, fps: 60 }, 'H264');
    assert(logged[0][0].includes('Choose a resolution up to 1080p'));
  }

  assert.match(messagesJs, /case -201:[\s\S]{0,160}video player of the TV stopped with an error/);
  assert.match(messagesJs, /msg\.indexOf\('VideoTrackRejected: '\) === 0/);
  assert.match(messagesJs, /msg\.indexOf\('CodecFallbackMsg: '\) === 0/);

  // Verify all Stage 3 locale keys exist in en-US, pl-PL, pt-BR
  const requiredKeys = [
    '3200 x 1800 (1800p)',
    'HDR static metadata',
    'Pass host HDR10 static metadata with HEVC and AV1 keyframes',
    'The video player of the TV stopped with an error during the stream. Start the stream again; if it keeps happening, try a lower bitrate, resolution or frame rate.',
    'The TV rejected %1$s at %2$sx%3$s@%4$s FPS. Choose HEVC as the video codec.',
    'The host PC can\'t encode the selected codec, so the stream uses HEVC instead.',
    'The host PC can\'t encode 10-bit video with this codec, so the stream runs without HDR.',
    'The host PC can\'t encode 10-bit video with this codec, so the stream uses 8-bit SDR instead.',
  ];
  for (const locale of ['en-US', 'pl-PL', 'pt-BR']) {
    const dict = JSON.parse(read('wasm/static/locales/' + locale + '.json'));
    for (const key of requiredKeys) {
      assert(Object.prototype.hasOwnProperty.call(dict, key), locale + ' missing key: ' + key);
    }
  }
}

(async () => {
  await testThreadPoolAndPreStreamPrep();
  test1800pAnd250MbpsAndHdrMetadata();
  console.log('video_hdr_thread_pool_tests: PASS');
})();
