'use strict';
const assert = require('assert');
const fs = require('fs');
const vm = require('vm');

function extractFunction(source, name) {
  const start = source.indexOf('function ' + name + '(');
  assert(start >= 0, 'missing function ' + name);
  let depth = 0;
  for (let i = source.indexOf('{', start); i < source.length; i++) {
    if (source[i] === '{') depth++;
    if (source[i] === '}' && --depth === 0) return source.slice(start, i + 1);
  }
  throw new Error('unbalanced braces in ' + name);
}

function makeAudioHarness(options) {
  const opts = options || {};
  const contexts = [];
  let wallMs = 1000;
  let nowMs = 1000;
  class AudioContextStub {
    constructor() {
      this.sampleRate = opts.sampleRate || 48000;
      this.currentTime = 1;
      this.state = 'running';
      this.baseLatency = 0.01;
      this.outputLatency = 0.02;
      this.destination = { maxChannelCount: opts.maxChannelCount || 8 };
      this.starts = [];
      this.buffers = [];
      contexts.push(this);
    }
    createBuffer(channels, samples, rate) {
      const data = Array.from({ length: channels }, () => new Float32Array(samples));
      return {
        numberOfChannels: channels,
        length: samples,
        duration: samples / rate,
        getChannelData: (channel) => data[channel],
      };
    }
    createBufferSource() {
      const self = this;
      return {
        buffer: null,
        connect() {},
        start(time) {
          self.starts.push(time);
          self.buffers.push(this.buffer);
        },
      };
    }
    close() { this.state = 'closed'; return Promise.resolve(); }
    resume() { this.state = 'running'; return Promise.resolve(); }
  }
  const context = {
    console: { log() {}, warn() {}, error() {} },
    Module: { HEAPF32: new Float32Array(480 * 8) },
    AudioContext: AudioContextStub,
    Date: { now: () => nowMs },
    performance: { now: () => wallMs },
    Float32Array,
    Math,
    isFinite,
    setWallMs(v) { wallMs = v; },
    setNowMs(v) { nowMs = v; },
  };
  context.window = context;
  vm.createContext(context);
  vm.runInContext(fs.readFileSync('wasm/platform/audio.js', 'utf8'), context);
  return { context, contexts };
}

// 1. Existing generation isolation and jitter target behavior
{
  const { context, contexts } = makeAudioHarness();
  context.startAudioScheduler();
  const oldGeneration = context._audGeneration;
  context._mlAudioTargetMs = 150;
  context._audReceiveFrame(0, 240, 2, 48000, 480, 0, oldGeneration);
  assert.strictEqual(contexts[0].starts[0], 1.15, 'honor selected jitter target');
  context.stopAudioScheduler();
  assert.strictEqual(contexts[0].state, 'closed');
  context._audReceiveFrame(0, 240, 2, 48000, 480, 1, oldGeneration);
  assert.strictEqual(contexts[0].starts.length, 1, 'do not play after stop');

  context.startAudioScheduler();
  const nextGeneration = context._audGeneration;
  context._audReceiveFrame(0, 240, 2, 48000, 480, 2, oldGeneration);
  assert.strictEqual(contexts[1].starts.length, 0, 'queued old session frame must not enter new session');
  context.stopAudioScheduler(oldGeneration);
  assert.strictEqual(contexts[1].state, 'running', 'old native cleanup must not close new context');
  context._audSetTargetMs(250, oldGeneration);
  assert.notStrictEqual(context._mlAudioTargetMs, 250, 'old target callback must be ignored');
  context._audSetTargetMs(100, nextGeneration);
  context._audReceiveFrame(0, 480, 2, 48000, 480, 0, nextGeneration);
  assert.strictEqual(contexts[1].starts[0], 1.1, 'new session still renders 10 ms frames');
  context.stopAudioScheduler(nextGeneration);
  assert.strictEqual(contexts[1].state, 'closed');
}

// 2. Backlog trim after resync (target + 2 frames) and 1.5x upper bound
{
  const { context, contexts } = makeAudioHarness();
  context.startAudioScheduler();
  const gen = context._audGeneration;
  context._mlAudioTargetMs = 100;
  const ctx = contexts[0];
  // Prime at t=1.0 -> nextTime=1.100, catchUpLimit = 0.100 + 2*0.005 = 0.110
  for (let i = 0; i < 6; i++) {
    context.setWallMs(1000 + i * 0.1); // back-to-back burst after stall
    context._audReceiveFrame(0, 240, 2, 48000, 480, i, gen, 0);
  }
  assert.strictEqual(ctx.starts.length, 3, 'back-to-back burst trims after target + 2 frames');
  assert.strictEqual(context._audStats.droppedCatchUp, 3, 'trimmed backlog counted separately');

  // After real-time arrival ends catch-up, upper bound is 1.5x target (150 ms), not 2.0x
  context.setWallMs(2000);
  context._audReceiveFrame(0, 240, 2, 48000, 480, 6, gen, 5);
  assert.strictEqual(context._audCatchUp, false, 'real-time gap ends catch-up');
  // Push _audNextTime beyond 1.5x (1.155 > 1.0 + 0.150)
  context._audNextTime = 1.155;
  context._audReceiveFrame(0, 240, 2, 48000, 480, 7, gen, 5);
  assert.strictEqual(context._audStats.droppedFull, 1, 'upper bound drops frames past 1.5x target');
  context.stopAudioScheduler(gen);
}

// 3. Host pause exemption from underrun count
{
  const { context, contexts } = makeAudioHarness();
  context.startAudioScheduler();
  const gen = context._audGeneration;
  context._mlAudioTargetMs = 100;
  context._audReceiveFrame(0, 240, 2, 48000, 480, 0, gen, 0);
  contexts[0].currentTime = 2.0; // schedule drained during silent desktop
  context._audReceiveFrame(0, 240, 2, 48000, 480, 1, gen, 500);
  assert.strictEqual(context._audStats.underruns, 0, 'long host silence pause is not an underrun');
  contexts[0].currentTime = 3.0; // short stall counts as underrun
  context._audReceiveFrame(0, 240, 2, 48000, 480, 2, gen, 50);
  assert.strictEqual(context._audStats.underruns, 1, 'short gap counts as underrun');
  context.stopAudioScheduler(gen);
}

// 4. Audio clock sync steering (±500 ppm) and Catmull-Rom resampler
{
  const { context, contexts } = makeAudioHarness();
  context._mlAudioClockSync = true;
  context.startAudioScheduler();
  const gen = context._audGeneration;
  context._mlAudioTargetMs = 100;
  const heap = context.Module.HEAPF32;
  for (let i = 0; i < 240; i++) {
    heap[i] = Math.sin(i * 0.05);
    heap[480 + i] = Math.cos(i * 0.05);
  }
  context._audReceiveFrame(0, 240, 2, 48000, 480, 0, gen, 0);
  // Simulate lead significantly above target so filtered lead pushes correction positive (clamped at +500 ppm)
  for (let i = 1; i < 400; i++) {
    context._audNextTime = contexts[0].currentTime + 0.14;
    context._audCatchUp = false;
    context._audReceiveFrame(0, 240, 2, 48000, 480, i, gen, 5);
  }
  assert(context._audCorrection > 0 && context._audCorrection <= 500e-6, 'positive drift steers ratio within +500 ppm');
  assert(Math.abs(context._audCorrection - 500e-6) < 1e-12, 'large lead error saturates at +500 ppm');
  const lines = context.getAudioStatsLines();
  assert(lines.includes('Audio buffer:') && lines.includes('Audio session:'), 'overlay stats lines returned');
  assert(lines.includes('500 ppm'), 'overlay stats reports active clock correction');
  context.stopAudioScheduler(gen);
}

// 5. 5.1 and 7.1 -> stereo downmix with headroom when maxChannelCount === 2
{
  const { context, contexts } = makeAudioHarness({ maxChannelCount: 2 });
  context.startAudioScheduler();
  const gen = context._audGeneration;
  context._mlAudioTargetMs = 100;
  const heap = context.Module.HEAPF32;
  // Fill all 8 channels with +1.0 full-scale correlated signal -> output must stay <= 1.0 (no clip)
  for (let ch = 0; ch < 8; ch++) {
    heap[ch * 480] = 1.0;
    heap[ch * 480 + 1] = 1.0;
    heap[ch * 480 + 2] = 1.0;
  }
  context._audReceiveFrame(0, 240, 8, 48000, 480, 0, gen, 0);
  const buf71 = contexts[0].buffers[0];
  assert.strictEqual(buf71.numberOfChannels, 2, '7.1 downmixes to stereo when destination maxChannelCount <= 2');
  assert(buf71.getChannelData(0)[0] <= 1.0001 && buf71.getChannelData(0)[0] > 0.99, '7.1 worst-case normalized to ~1.0 without clipping');

  // Verify center channel (ch 2) reaches both ears equally in 7.1 and 5.1
  heap.fill(0);
  heap[2 * 480] = 1.0;
  context._audReceiveFrame(0, 240, 8, 48000, 480, 1, gen, 5);
  const centerBuf71 = contexts[0].buffers[1];
  assert(centerBuf71.getChannelData(0)[0] > 0.2 && centerBuf71.getChannelData(0)[0] === centerBuf71.getChannelData(1)[0],
    '7.1 center channel preserved identically on L/R');

  context._audReceiveFrame(0, 240, 6, 48000, 480, 2, gen, 5);
  const centerBuf51 = contexts[0].buffers[2];
  assert.strictEqual(centerBuf51.numberOfChannels, 2, '5.1 downmixes to stereo');
  assert(centerBuf51.getChannelData(0)[0] > 0.25 && centerBuf51.getChannelData(0)[0] === centerBuf51.getChannelData(1)[0],
    '5.1 center channel preserved identically on L/R');
  context.stopAudioScheduler(gen);
}

// 6. surroundAudioInfo helper mapping & launchApp/resumeApp wiring
{
  const index = fs.readFileSync('wasm/platform/index.js', 'utf8').replace(/\r\n/g, '\n');
  const ctx = { Object };
  vm.createContext(ctx);
  vm.runInContext(
    index.slice(index.indexOf('var SURROUND_AUDIO_INFO'), index.indexOf('function sendNextStreamOptions')),
    ctx
  );
  assert.strictEqual(ctx.getSurroundAudioInfo('Stereo'), 0x030002);
  assert.strictEqual(ctx.getSurroundAudioInfo('51Surround'), 0x3F0006);
  assert.strictEqual(ctx.getSurroundAudioInfo('71Surround'), 0x63F0008);
  assert.strictEqual(ctx.getSurroundAudioInfo('unknown'), 0x030002);
  assert.strictEqual((index.match(/getSurroundAudioInfo\(audioConfig\), \/\/ Surround channel mask/g) || []).length, 2,
    'both resumeApp and launchApp pass getSurroundAudioInfo(audioConfig)');
  assert(!/0x030002, \/\/ Surround channel mask/.test(index), 'hardcoded 0x030002 removed from launch/resume');
}

// 7. OPUS_FAST_INT64 guard for Emscripten and auddec.cpp buffer-size fix
{
  const arch = fs.readFileSync('opus/celt/arch.h', 'utf8');
  assert.match(arch, /#if defined\(__x86_64__\) \|\| defined\(__LP64__\) \|\| defined\(_WIN64\) \|\| defined\(__EMSCRIPTEN__\)\s*\n#define OPUS_FAST_INT64 1/);
  const auddec = fs.readFileSync('wasm/auddec.cpp', 'utf8');
  assert.match(auddec, /s_DecodeBuffer\.assign\(s_samplesPerFrame \* s_channelCount, 0\);/);
  assert.doesNotMatch(auddec, /s_DecodeBuffer\.resize\(s_bufferSize\)/);
  assert.doesNotMatch(auddec, /s_desiredBufferSize > s_DecodeBuffer\.size\(\)/);
  assert.match(auddec, /_audReceiveFrame\(\$0, \$1, \$2, \$3, \$4, \$5, \$6, \$7\)/);
}

// 8. Review regression checks: overlay wiring, fallback throw, currentTime===0, dropped burst, Catmull-Rom bounds,
// negative -500 ppm steering, 500 ms clamp, 44.1 kHz mismatch, samples<3, per-channel downmix, and i18n refresh
{
  // 8a. Fallback AudioContext throw does not escape startAudioScheduler
  let calls = 0;
  const throwCtx = {
    console: { log() {}, warn() {}, error() {} },
    Date: { now: () => 1000 },
    performance: { now: () => 1000 },
    AudioContext: function() { calls++; throw new Error('blocked'); },
  };
  throwCtx.window = throwCtx;
  vm.createContext(throwCtx);
  vm.runInContext(fs.readFileSync('wasm/platform/audio.js', 'utf8'), throwCtx);
  throwCtx.startAudioScheduler();
  assert.strictEqual(calls, 2, 'tries preferred options then default fallback');
  assert.strictEqual(throwCtx._audContext, null, 'leaves context null after double throw');
  assert.strictEqual(throwCtx._audRunning, false, 'leaves scheduler stopped after double throw');

  // 8b. Unprimed frame with currentTime === 0.0 still primes full jitter buffer
  const { context: zctx, contexts: zcontexts } = makeAudioHarness();
  zctx.startAudioScheduler();
  zcontexts[0].currentTime = 0.0;
  zctx._mlAudioTargetMs = 100;
  zctx._audReceiveFrame(0, 240, 2, 48000, 480, 0, zctx._audGeneration, 0);
  assert.strictEqual(zcontexts[0].starts[0], 0.1, 'primes full jitter buffer at currentTime === 0.0');
  zctx.stopAudioScheduler(zctx._audGeneration);

  // 8c. Dropped burst frames do not steer clock or inflate lead stats; negative drift saturates at -500 ppm
  const { context: sctx, contexts: scontexts } = makeAudioHarness();
  sctx._mlAudioClockSync = true;
  sctx.startAudioScheduler();
  const sgen = sctx._audGeneration;
  sctx._mlAudioTargetMs = 100;
  sctx._audReceiveFrame(0, 240, 2, 48000, 480, 0, sgen, 0);
  // Burst frames trimmed during catch-up must leave correction at 0
  for (let i = 1; i <= 10; i++) {
    sctx.setWallMs(1000 + i * 0.1);
    sctx._audReceiveFrame(0, 240, 2, 48000, 480, i, sgen, 0);
  }
  assert.strictEqual(sctx._audCorrection, 0, 'dropped burst frames do not steer clock');
  // Negative drift below target saturates at -500 ppm
  sctx._audCatchUp = false;
  for (let i = 11; i < 450; i++) {
    sctx._audNextTime = scontexts[0].currentTime + 0.06;
    sctx._audReceiveFrame(0, 240, 2, 48000, 480, i, sgen, 5);
  }
  assert(Math.abs(sctx._audCorrection + 500e-6) < 1e-12, 'negative lead error saturates at -500 ppm');
  // 500 ms clamp on suggested buffer
  sctx._audSession.since = 0;
  sctx._audSession.underruns = 0;
  sctx._audSession.maxDeficitMs = 900;
  sctx.setNowMs(1000 * 60 * 20);
  const clampedLines = sctx.getAudioStatsLines();
  assert(clampedLines.includes('500 ms') && !clampedLines.includes('925 ms'), 'suggested buffer clamped to 500 ms');
  sctx.stopAudioScheduler(sgen);

  // 8d. Non-48 kHz sampleRate mismatch + samples < 3 + IEEE-754 Catmull-Rom phase clamp
  const { context: rctx, contexts: rcontexts } = makeAudioHarness({ sampleRate: 44100 });
  rctx.startAudioScheduler();
  const rgen = rctx._audGeneration;
  rctx._mlAudioTargetMs = 100;
  const rheap = rctx.Module.HEAPF32;
  for (let i = 0; i < 240; i++) {
    rheap[i] = Math.sin(i * 0.1);
    rheap[480 + i] = Math.sin(i * 0.1);
  }
  rctx._audReceiveFrame(0, 240, 2, 48000, 480, 0, rgen, 0);
  rctx._audPhase = -2.0 - 1e-12; // force IEEE-754 rounding edge
  const edgeBuf = rctx._audBuildBuffer(0, 240, 2, 480);
  assert(edgeBuf && edgeBuf.length > 0, 'edge phase produces valid buffer');
  for (let k = 0; k < edgeBuf.length; k++) {
    assert(Number.isFinite(edgeBuf.getChannelData(0)[k]), 'no NaN samples on Catmull-Rom boundary');
  }
  assert(rctx._audPhase >= -2.0, '_audPhase stays clamped >= -2.0');
  assert.strictEqual(rctx._audBuildBuffer(0, 2, 2, 480), null, 'samples < 3 returns null safely');
  rctx.stopAudioScheduler(rgen);

  // 8e. Per-channel downmix isolation (SL/SR, BL/BR, FL/FR, LFE)
  const { context: dctx, contexts: dcontexts } = makeAudioHarness({ maxChannelCount: 2 });
  dctx.startAudioScheduler();
  const dgen = dctx._audGeneration;
  const dheap = dctx.Module.HEAPF32;
  for (const [ch, expectL, expectR] of [[0, true, false], [1, false, true], [3, true, true], [4, true, false], [5, false, true], [6, true, false], [7, false, true]]) {
    dheap.fill(0);
    dheap[ch * 480] = 1.0;
    const b = dctx._audBuildBuffer(0, 240, 8, 480);
    const l = b.getChannelData(0)[0];
    const r = b.getChannelData(1)[0];
    assert.strictEqual(l > 0, expectL, 'ch ' + ch + ' L');
    assert.strictEqual(r > 0, expectR, 'ch ' + ch + ' R');
  }
  dctx.stopAudioScheduler(dgen);

  // 8f. updateVideoStatsOverlay wires getAudioStatsLines() into performance stats overlay
  const indexSrc = fs.readFileSync('wasm/platform/index.js', 'utf8').replace(/\r\n/g, '\n');
  let overlayText = '';
  const octx = {
    lastVideoStatsText: '',
    lastAudioStatsText: '',
    lastHostMetricsText: '',
    isInGame: true,
    api: null,
    getAudioStatsLines: () => 'Audio buffer: 100 ms',
    stopHostHardwareMetricsPolling() { octx.lastHostMetricsText = ''; },
    startHostHardwareMetricsPolling() {},
    $: () => ({ css() { return this; }, text(v) { overlayText = v; return this; } }),
  };
  vm.createContext(octx);
  vm.runInContext(
    extractFunction(indexSrc, 'renderPerformanceStatsOverlay') +
    extractFunction(indexSrc, 'updateVideoStatsOverlay') +
    extractFunction(indexSrc, 'onStreamOverlayReset'),
    octx
  );
  octx.updateVideoStatsOverlay('Video: 60 fps');
  assert.strictEqual(overlayText, 'Video: 60 fps\nAudio buffer: 100 ms', 'overlay combines video and Web Audio stats');
  octx.lastHostMetricsText = 'CPU: 12%';
  octx.renderPerformanceStatsOverlay();
  assert.strictEqual(overlayText, 'Video: 60 fps\nAudio buffer: 100 ms\nCPU: 12%', 'overlay preserves host metrics below audio');
  octx.updateVideoStatsOverlay('');
  assert.strictEqual(overlayText, '', 'clearing video stats also clears audio stats');

  // 8g. i18n.js refreshes #selectSurroundQuality
  const i18nSrc = fs.readFileSync('wasm/platform/i18n.js', 'utf8');
  assert.match(i18nSrc, /getElementById\('selectSurroundQuality'\)[\s\S]*?\.surroundQualityMenu li\[data-value=/);
}

console.log('audio_backend_behavior_tests: PASS');
