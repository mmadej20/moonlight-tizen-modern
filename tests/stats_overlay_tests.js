'use strict';

const assert = require('assert');
const fs = require('fs');
const vm = require('vm');

const statsOverlaySource = fs.readFileSync('wasm/platform/stats_overlay.js', 'utf8');
const messagesSource = fs.readFileSync('wasm/platform/messages.js', 'utf8').replace(/\r\n/g, '\n');
const indexSource = fs.readFileSync('wasm/platform/index.js', 'utf8').replace(/\r\n/g, '\n');
const htmlSource = fs.readFileSync('wasm/index.html', 'utf8').replace(/\r\n/g, '\n');
const cssSource = fs.readFileSync('wasm/static/css/ui.css', 'utf8').replace(/\r\n/g, '\n');

// Full-file syntax check (ES2018 compatibility checked by Node too)
new vm.Script(statsOverlaySource, { filename: 'wasm/platform/stats_overlay.js' });
new vm.Script(messagesSource, { filename: 'wasm/platform/messages.js' });
new vm.Script(indexSource, { filename: 'wasm/platform/index.js' });

const support = require('../wasm/platform/stats_overlay.js');

// Level and position normalization
assert.strictEqual(support.normalizeLevel(0), 0);
assert.strictEqual(support.normalizeLevel(1), 1);
assert.strictEqual(support.normalizeLevel(2), 2);
assert.strictEqual(support.normalizeLevel('1'), 1);
assert.strictEqual(support.normalizeLevel(99), 0);
assert.strictEqual(support.normalizeLevel(-1), 0);
assert.strictEqual(support.normalizeLevel('bad'), 0);

assert.strictEqual(support.normalizePosition('top-left'), 'top-left');
assert.strictEqual(support.normalizePosition('top-right'), 'top-right');
assert.strictEqual(support.normalizePosition('bottom-left'), 'bottom-left');
assert.strictEqual(support.normalizePosition('bottom-right'), 'bottom-right');
assert.strictEqual(support.normalizePosition('center'), 'top-left');
assert.strictEqual(support.normalizePosition(null), 'top-left');

// Compact stats parsing and formatting
{
  const parsed = support.parseCompactStats(
    '{"w":3840,"h":2160,"fps":60,"codec":"HEVC","bits":10,"hdr":1,"rfps":59.94,"mbps":74.2,"rtt":3,"drop":0.10,"delay":6.3}'
  );
  assert(parsed);
  assert.strictEqual(
    support.formatCompactLine(parsed),
    '4K60 HEVC HDR \u00b7 59.9 fps \u00b7 74 Mb/s \u00b7 RTT 3 ms \u00b7 Net drops 0.1% \u00b7 Wait+pacing 6.3 ms'
  );

  // 1800p, 1440p, 1080p, 720p, and 10-bit SDR labels
  assert.strictEqual(support.resolutionLabel(3200, 1800), '1800p');
  assert.strictEqual(support.resolutionLabel(2560, 1440), '1440p');
  assert.strictEqual(support.resolutionLabel(1920, 1080), '1080p');
  assert.strictEqual(support.resolutionLabel(1280, 720), '720p');
  assert.strictEqual(support.resolutionLabel(1600, 900), '1600x900');

  const sdr10 = support.parseCompactStats(
    '{"w":3200,"h":1800,"fps":120,"codec":"AV1","bits":10,"hdr":0,"rfps":119.5,"mbps":120.0,"rtt":null,"drop":null,"delay":null}'
  );
  assert.strictEqual(
    support.formatCompactLine(sdr10),
    '1800p120 AV1 10-bit \u00b7 119.5 fps \u00b7 120 Mb/s'
  );

  // Non-positive rtt and negative drop/delay normalize to null
  const invalidNums = support.parseCompactStats(
    '{"w":1920,"h":1080,"fps":60,"codec":"H.264","bits":8,"hdr":0,"rfps":60,"mbps":20,"rtt":0,"drop":-0.5,"delay":-2}'
  );
  assert.strictEqual(invalidNums.rttMs, null);
  assert.strictEqual(invalidNums.dropPercent, null);
  assert.strictEqual(invalidNums.waitPacingMs, null);

  assert.strictEqual(support.parseCompactStats('not json'), null);
  assert.strictEqual(support.parseCompactStats('{"w":0,"h":1080}'), null);
}

// Full stats splitting (JSON header + text body, and legacy text-only fallback)
{
  const split = support.parseFullStats('{"rtt":4,"lost":2}\nVideo stream: 3840x2160 60.00 FPS\n');
  assert.deepStrictEqual(split.point, { rttMs: 4, lost: 2 });
  assert.strictEqual(split.text, 'Video stream: 3840x2160 60.00 FPS\n');

  const unknownRtt = support.parseFullStats('{"rtt":0,"lost":0}\nLine 1\n');
  assert.deepStrictEqual(unknownRtt.point, { rttMs: null, lost: 0 });

  const legacy = support.parseFullStats('Video stream: 1920x1080 60.00 FPS\n');
  assert.strictEqual(legacy.point, null);
  assert.strictEqual(legacy.text, 'Video stream: 1920x1080 60.00 FPS\n');

  const badJson = support.parseFullStats('{broken\nLine');
  assert.strictEqual(badJson.point, null);
  assert.strictEqual(badJson.text, '{broken\nLine');
}

// 60-point RTT/loss ring buffer & scale floor + canvas drawing
{
  const graph = support.createGraph();
  assert.strictEqual(graph.limit, 60);
  assert.strictEqual(graph.scaleMs(), 20);
  for (let i = 1; i <= 65; i++) {
    graph.push({ rttMs: i === 65 ? 50 : 5, lost: i === 65 ? 1 : 0 });
  }
  const pts = graph.points();
  assert.strictEqual(pts.length, 60);
  assert.strictEqual(pts[59].rttMs, 50);
  assert.strictEqual(pts[59].lost, 1);
  assert.strictEqual(graph.scaleMs(), 50);

  const draws = [];
  const canvasCtx = {
    fillStyle: '',
    clearRect: () => draws.push({ op: 'clear' }),
    fillRect: (x, y, w, h) => draws.push({ op: 'rect', x, y, w, h, color: canvasCtx.fillStyle })
  };
  const canvas = {
    width: 480,
    height: 72,
    getContext: (type) => (type === '2d' ? canvasCtx : null)
  };
  assert.strictEqual(support.drawGraph(canvas, graph, { bar: '#EFF2F7', loss: '#FE8B83' }), true);
  assert.strictEqual(draws[0].op, 'clear');
  const bars = draws.filter((d) => d.op === 'rect' && d.color === '#EFF2F7');
  const losses = draws.filter((d) => d.op === 'rect' && d.color === '#FE8B83');
  assert.strictEqual(bars.length, 60);
  assert.strictEqual(losses.length, 1);
  assert.strictEqual(losses[0].y, 0, 'loss marker sits along the top');

  // Scale decays back to 20 ms after high peak leaves window, and null RTT with lost > 0 draws loss marker only
  for (let i = 0; i < 60; i++) {
    graph.push({ rttMs: i === 59 ? null : 5, lost: i === 59 ? 2 : 0 });
  }
  assert.strictEqual(graph.scaleMs(), 20);
  draws.length = 0;
  assert.strictEqual(support.drawGraph(canvas, graph, { bar: '#EFF2F7', loss: '#FE8B83' }), true);
  assert.strictEqual(draws.filter((d) => d.op === 'rect' && d.color === '#EFF2F7').length, 59);
  assert.strictEqual(draws.filter((d) => d.op === 'rect' && d.color === '#FE8B83').length, 1);

  graph.clear();
  assert.strictEqual(graph.points().length, 0);
}

// messages.js label translation check
{
  function extractFunction(source, name) {
    const start = source.indexOf('function ' + name + '(');
    assert(start >= 0, 'missing function ' + name);
    let depth = 0;
    for (let at = source.indexOf('{', start); at < source.length; at++) {
      if (source[at] === '{') depth++;
      if (source[at] === '}' && --depth === 0) return source.slice(start, at + 1);
    }
    throw new Error('unbalanced braces in ' + name);
  }
  const dict = {
    'Host frame intervals:': 'Odstępy klatek hosta:',
    'deviation': 'odchylenie',
    'off cadence': 'poza rytmem',
    'Video FEC recovered:': 'Odzyskane przez FEC wideo:',
    'blocks': 'bloków',
    'packets': 'pakietów',
    'unrecoverable': 'nieodzyskanych',
    'IDR frame requests:': 'Żądania klatek IDR:',
    'sent': 'wysłano',
    'held': 'wstrzymano',
    'slowest answer': 'najwolniejsza odpowiedź',
    'Frames dropped by your device:': 'Klatki utracone przez urządzenie:',
  };
  const ctx = { t: (key) => dict[key] || key };
  vm.createContext(ctx);
  vm.runInContext(extractFunction(messagesSource, 'replaceKnownStatsLabels'), ctx);
  const translated = ctx.replaceKnownStatsLabels(
    'Host frame intervals: deviation 0.47 ms, p95 17.0 ms, 0.0% off cadence\n' +
    'Video FEC recovered: 3 blocks (7 packets), 1 unrecoverable\n' +
    'IDR frame requests: 4 sent, 2 held, slowest answer 38 ms\n' +
    'Frames dropped by your device: 5\n'
  );
  assert(translated.includes('Odstępy klatek hosta: odchylenie 0.47 ms, p95 17.0 ms, 0.0% poza rytmem'));
  assert(translated.includes('Odzyskane przez FEC wideo: 3 bloków (7 pakietów), 1 nieodzyskanych'));
  assert(translated.includes('Żądania klatek IDR: 4 wysłano, 2 wstrzymano, najwolniejsza odpowiedź 38 ms'));
  assert(translated.includes('Klatki utracone przez urządzenie: 5'));
}

// index.js overlay row reuse & position classes
{
  function makeNode(tag) {
    const classes = new Set();
    let textValue = '';
    const node = {
      tag,
      className: '',
      style: {},
      children: [],
      parentNode: null,
      width: 0,
      height: 0,
      get textContent() { return textValue; },
      set textContent(val) {
        textValue = String(val === null || val === undefined ? '' : val);
        node.children.forEach((child) => { child.parentNode = null; });
        node.children = [];
      },
      classList: {
        add: (...names) => names.forEach((n) => classes.add(n)),
        remove: (...names) => names.forEach((n) => classes.delete(n)),
        toggle: (n, force) => {
          const on = force === undefined ? !classes.has(n) : !!force;
          if (on) classes.add(n); else classes.delete(n);
          return on;
        },
        contains: (n) => classes.has(n)
      },
      appendChild(child) { child.parentNode = node; node.children.push(child); return child; },
      insertBefore(child, ref) {
        child.parentNode = node;
        const idx = node.children.indexOf(ref);
        if (idx >= 0) node.children.splice(idx, 0, child); else node.children.push(child);
        return child;
      },
      removeChild(child) {
        const idx = node.children.indexOf(child);
        if (idx >= 0) node.children.splice(idx, 1);
        child.parentNode = null;
        return child;
      },
      querySelector(sel) {
        const cls = sel.slice(1);
        return node.children.find((c) => c.className === cls) || null;
      },
      getBoundingClientRect: () => ({ width: 420, height: 180 })
    };
    return node;
  }
  const overlay = makeNode('div');
  const warnings = makeNode('div');
  const jq = () => ({ length: 0, css() { return this; }, text() { return this; }, prop() { return false; } });
  const ctx = {
    StatsOverlaySupport: support,
    statsOverlayGraph: support.createGraph(),
    statsTextRows: null,
    currentStatsPosition: 'top-left',
    lastVideoStatsText: '',
    lastAudioStatsText: '',
    lastHostMetricsText: '',
    statsOverlayCompact: false,
    hostMetricsTimer: null,
    hostMetricsInFlight: false,
    hostMetricsErrorLogged: false,
    hostMetricsGeneration: 0,
    isInGame: true,
    api: null,
    streamLaunchHost: null,
    $: jq,
    document: {
      documentElement: null,
      getElementById: (id) => (id === 'performance-stats' ? overlay : id === 'connection-warnings' ? warnings : null),
      createElement: (tag) => makeNode(tag)
    },
    getAudioStatsLines: () => 'Audio: 48 kHz',
    clearInterval() {},
    setInterval: () => 1
  };
  function extractFunction(source, name) {
    const start = source.indexOf('function ' + name + '(');
    assert(start >= 0, 'missing function ' + name);
    let depth = 0;
    for (let at = source.indexOf('{', start); at < source.length; at++) {
      if (source[at] === '{') depth++;
      if (source[at] === '}' && --depth === 0) return source.slice(start, at + 1);
    }
    throw new Error('unbalanced braces in ' + name);
  }
  vm.createContext(ctx);
  vm.runInContext([
    'getStatsOverlayColors', 'clearStatsTextSizeLock', 'writeStatsTextRows', 'keepStatsTextSize',
    'applyStatsPosition', 'renderPerformanceStatsOverlay', 'stopHostHardwareMetricsPolling',
    'updateVideoStatsOverlay'
  ].map((n) => extractFunction(indexSource, n)).join('\n'), ctx);

  ctx.applyStatsPosition('top-right');
  assert(overlay.classList.contains('stats-top-right'));
  assert(warnings.classList.contains('is-left'));
  ctx.applyStatsPosition('bottom-left');
  assert(overlay.classList.contains('stats-bottom-left'));
  assert(!overlay.classList.contains('stats-top-right'));
  assert(!warnings.classList.contains('is-left'));

  ctx.updateVideoStatsOverlay('Line A\nLine B\n', { compact: false, graphPoint: { rttMs: 5, lost: 0 } });
  const textEl = overlay.querySelector('.stats-text');
  assert(textEl, 'full mode creates .stats-text');
  assert(overlay.querySelector('.stats-graph'), 'full mode with point creates .stats-graph');
  const firstRow = textEl.children[0];
  assert.strictEqual(textEl.children.length, 3, 'two video lines plus preserved audio stats line');
  assert.strictEqual(textEl.style.minWidth, '420px');

  ctx.updateVideoStatsOverlay('Line A\nLine B updated\n', { compact: false, graphPoint: { rttMs: 6, lost: 0 } });
  assert.strictEqual(textEl.children[0], firstRow, 'unchanged row node is reused');
  assert.strictEqual(textEl.children[1].textContent, 'Line B updated');

  ctx.updateVideoStatsOverlay('4K60 HEVC HDR \u00b7 59.9 fps', { compact: true });
  assert(overlay.classList.contains('is-compact'));
  assert.strictEqual(overlay.querySelector('.stats-graph'), null, 'compact mode removes graph');
  assert.strictEqual(textEl.style.minWidth, '', 'compact mode clears size lock');
  assert.strictEqual(textEl.textContent, '4K60 HEVC HDR \u00b7 59.9 fps', 'compact mode hides audio stats');

  // onStreamOverlayReset wipes DOM children and is-compact class so next stream never flashes stale overlay
  ctx.liveBitrateTimer = null;
  ctx.liveBitratePendingKbps = null;
  ctx.pendingReconnectBitrateMbps = null;
  ctx.reconnectBitrateNote = '';
  ctx.currentPerformanceStatsLevel = 1;
  vm.runInContext(extractFunction(indexSource, 'onStreamOverlayReset'), ctx);
  ctx.onStreamOverlayReset();
  assert(!overlay.classList.contains('is-compact'), 'reset removes is-compact');
  assert.strictEqual(overlay.children.length, 0, 'reset clears overlay DOM children');
  assert.strictEqual(overlay.style.display, 'none');
}

// messages.js drops stale StatCompactMsg / StatMsg when current level does not match
{
  function extractBlock(source, startMarker, endMarker) {
    const start = source.indexOf(startMarker);
    const end = source.indexOf(endMarker, start);
    assert(start >= 0 && end > start, 'missing block ' + startMarker);
    return source.slice(start, end);
  }
  let level = 2;
  let updates = [];
  const msgCtx = {
    isInGame: true,
    StatsOverlaySupport: support,
    t: (k) => k,
    translateBackendMessage: (s) => s,
    getPerformanceStatsLevel: () => level,
    onPerformanceStatsLevel: (next) => { level = next; },
    updateVideoStatsOverlay: (text, opts) => updates.push({ text, opts }),
    StreamMenu: { refresh: () => updates.push({ refresh: true }) },
    $: () => ({ prop: () => false, css() { return this; }, text() { return this; } }),
    runBranch(msg) {
      const code = 'if (false) {' + extractBlock(messagesSource, "  } else if (msg.indexOf('StatLevelMsg: ') === 0) {", "  } else if (msg.indexOf('controllerRumble: ') === 0) {") + '}';
      return vm.runInContext('(function(msg){' + code + '})', msgCtx)(msg);
    }
  };
  vm.createContext(msgCtx);
  // Stale compact message arriving at Full level is ignored
  msgCtx.runBranch('StatCompactMsg: {"w":3840,"h":2160,"fps":60,"codec":"HEVC","bits":10,"hdr":1,"rfps":60,"mbps":50,"rtt":3,"drop":0,"delay":5}');
  assert.strictEqual(level, 2);
  assert.strictEqual(updates.length, 0);
  // Switching to Compact via StatLevelMsg allows compact updates and blocks stale Full messages
  msgCtx.runBranch('StatLevelMsg: 1');
  assert.strictEqual(level, 1);
  msgCtx.runBranch('StatMsg: {"rtt":5,"lost":0}\nVideo stream: 3840x2160\n');
  assert.strictEqual(updates.length, 0);
  msgCtx.runBranch('StatCompactMsg: {"w":3840,"h":2160,"fps":60,"codec":"HEVC","bits":10,"hdr":1,"rfps":60,"mbps":50,"rtt":3,"drop":0,"delay":5}');
  assert.strictEqual(updates.length, 1);
  assert.strictEqual(updates[0].opts.compact, true);
  // Full level accepts StatMsg and NoStatMsg clears level and refreshes StreamMenu
  msgCtx.runBranch('StatLevelMsg: 2');
  updates = [];
  msgCtx.runBranch('StatMsg: {"rtt":4,"lost":1}\nVideo stream: 3840x2160\n');
  assert.strictEqual(updates.length, 2);
  assert.strictEqual(JSON.stringify(updates[0].opts), JSON.stringify({ compact: false, graphPoint: { rttMs: 4, lost: 1 } }));
  updates = [];
  msgCtx.runBranch('NoStatMsg: ');
  assert.strictEqual(level, 0);
  assert.strictEqual(updates[0].text, null);
  assert.strictEqual(updates[1].refresh, true);
}

// HTML script order & CSS rules
assert(
  htmlSource.indexOf('src="platform/stats_overlay.js"') < htmlSource.indexOf('src="platform/messages.js"'),
  'stats_overlay.js loads before messages.js'
);
assert(/#performance-stats\.is-compact/.test(cssSource));
assert(/#connection-warnings\.is-left/.test(cssSource));
assert(/#performance-stats\.stats-top-right/.test(cssSource));
assert(/#performance-stats\.stats-bottom-right/.test(cssSource));
assert(/#connection-warnings,\s*#performance-stats\s*\{[^}]*top:\s*24px;/.test(cssSource), 'stats overlay top inset tightened to 24px');
assert(/#connection-warnings\s*\{[^}]*right:\s*28px;/.test(cssSource), 'connection warnings right inset tightened to 28px');
assert(/#connection-warnings\.is-left\s*\{[^}]*left:\s*28px;/.test(cssSource), 'connection warnings left inset tightened to 28px');
assert(/#performance-stats\s*\{[^}]*left:\s*28px;/.test(cssSource), 'stats overlay left inset tightened to 28px');
assert(/#performance-stats\.stats-top-right,\s*#performance-stats\.stats-bottom-right\s*\{[^}]*right:\s*28px;/.test(cssSource), 'stats overlay right inset tightened to 28px');
assert(/#performance-stats\.stats-bottom-left,\s*#performance-stats\.stats-bottom-right\s*\{[^}]*bottom:\s*24px;/.test(cssSource), 'stats overlay bottom inset tightened to 24px');

// Preserve StreamMenu.refresh() call sites in messages.js
assert.strictEqual((messagesSource.match(/StreamMenu\.refresh\(\);/g) || []).length, 2, 'StreamMenu.refresh() stays called in NoStatMsg and StatMsg');

// Runtime tests for Vibepollo host hardware metrics helper, generation guard, error logging, and stats-level gating
(async function testHostMetricsLifecycle() {
  function extractFunction(source, name) {
    const start = source.indexOf('function ' + name + '(');
    assert(start >= 0, 'missing function ' + name);
    let depth = 0;
    for (let at = source.indexOf('{', start); at < source.length; at++) {
      if (source[at] === '{') depth++;
      if (source[at] === '}' && --depth === 0) return source.slice(start, at + 1);
    }
    throw new Error('unbalanced braces in ' + name);
  }
  const flush = () => new Promise((r) => setImmediate(r));
  const logs = [];
  let timerSeq = 1;
  let cleared = [];
  let rendered = 0;
  let resolveOld;
  let rejectOld;
  let mode = 'ok';
  let metricCalls = 0;
  let abrCalls = 0;
  const activeHost = {
    hardwareMetricsVersion: 1,
    isNvidiaServerSoftware: false,
    getAbrCapabilities: () => { abrCalls++; return Promise.resolve({ runtimeBitrate: true }); },
    getHardwareMetrics: () => {
      metricCalls++;
      if (mode === 'pending-resolve') return new Promise((r) => { resolveOld = r; });
      if (mode === 'pending-reject') return new Promise((_, rej) => { rejectOld = rej; });
      if (mode === 'fail') return Promise.reject(new Error('HTTP 409'));
      return Promise.resolve({ cpu: { cpu_usage_percent: 42 } });
    }
  };
  const staleApi = { hardwareMetricsVersion: 0, isNvidiaServerSoftware: false };
  const ctx = {
    isInGame: true,
    api: staleApi,
    streamLaunchHost: activeHost,
    currentStream: {},
    hostMetricsTimer: null,
    hostMetricsInFlight: false,
    hostMetricsErrorLogged: false,
    hostMetricsGeneration: 0,
    lastVideoStatsText: '',
    lastHostMetricsText: '',
    statsOverlayCompact: false,
    currentPerformanceStatsLevel: 1,
    StatsOverlaySupport: support,
    StreamMenu: { isOpen: () => false, refresh() {} },
    t: (s) => s,
    $: () => ({ length: 1, prop: () => true, css() { return this; } }),
    setInterval: () => timerSeq++,
    clearInterval: (id) => cleared.push(id),
    logDiagnostic: (msg) => logs.push(msg),
    renderPerformanceStatsOverlay: () => { rendered++; },
    formatHostHardwareMetrics: (d) => d && d.cpu ? ('Host CPU: ' + d.cpu.cpu_usage_percent + '%') : '',
    savePerformanceStats() {},
    Promise,
    Math,
    Number,
    Boolean,
    String
  };
  vm.createContext(ctx);
  vm.runInContext([
    'getActiveStreamHost', 'stopHostHardwareMetricsPolling', 'pollHostHardwareMetricsOnce',
    'startHostHardwareMetricsPolling', 'onPerformanceStatsLevel', 'onStreamConnected'
  ].map((n) => extractFunction(indexSource, n)).join('\n'), ctx);

  // streamLaunchHost takes precedence over stale api for both ABR and host metrics
  assert.strictEqual(ctx.getActiveStreamHost(), activeHost);
  ctx.onStreamConnected();
  await flush();
  assert.strictEqual(abrCalls, 1, 'onStreamConnected queries ABR on streamLaunchHost');
  assert.strictEqual(metricCalls, 0, 'onStreamConnected does not poll in Compact mode or before video stats');
  assert(logs.includes('Host hardware metrics: v1'), 'logs HardwareMetricsVersion v1');

  // Compact -> Full while statsOverlayCompact is still true must not trigger a discarded poll
  ctx.statsOverlayCompact = true;
  ctx.lastVideoStatsText = 'compact line';
  ctx.onPerformanceStatsLevel(2);
  assert.strictEqual(ctx.hostMetricsTimer, null, 'does not start polling while statsOverlayCompact is still true');

  // Non-compact Full with video stats starts polling and renders host metrics
  ctx.statsOverlayCompact = false;
  ctx.onPerformanceStatsLevel(2);
  await flush();
  assert.strictEqual(metricCalls, 1);
  assert.strictEqual(ctx.lastHostMetricsText, 'Host CPU: 42%');
  assert.strictEqual(rendered, 1);

  // Stale in-flight failure after stop+restart must be ignored (no spurious log, no timer interference)
  ctx.stopHostHardwareMetricsPolling();
  mode = 'pending-reject';
  ctx.startHostHardwareMetricsPolling();
  await flush();
  ctx.stopHostHardwareMetricsPolling();
  mode = 'ok';
  ctx.startHostHardwareMetricsPolling();
  rejectOld(new Error('late failure'));
  await flush();
  assert(!logs.some((m) => m.includes('late failure')), 'stale rejection ignored after generation bump');

  // Stale in-flight success after stop+restart must not overwrite new metrics
  ctx.stopHostHardwareMetricsPolling();
  mode = 'pending-resolve';
  ctx.startHostHardwareMetricsPolling();
  await flush();
  ctx.stopHostHardwareMetricsPolling();
  mode = 'ok';
  ctx.startHostHardwareMetricsPolling();
  resolveOld({ cpu: { cpu_usage_percent: 99 } });
  await flush();
  assert.strictEqual(ctx.lastHostMetricsText, 'Host CPU: 42%', 'stale resolution ignored');

  // One-shot error logging while polling remains active, reset on stop
  ctx.stopHostHardwareMetricsPolling();
  logs.length = 0;
  mode = 'fail';
  ctx.startHostHardwareMetricsPolling();
  await flush();
  ctx.pollHostHardwareMetricsOnce();
  await flush();
  const failLogs = logs.filter((m) => m.includes('Host hardware metrics poll failed: HTTP 409'));
  assert.strictEqual(failLogs.length, 1, 'error logged once per polling session');
  ctx.stopHostHardwareMetricsPolling();
  assert.strictEqual(ctx.hostMetricsErrorLogged, false, 'error flag resets on stop');

  // Disabled/negative version logs actual value and does not poll
  logs.length = 0;
  activeHost.hardwareMetricsVersion = 0;
  ctx.onStreamConnected();
  await flush();
  assert(logs.includes('Host hardware metrics: disabled or unsupported on host (HardwareMetricsVersion=0)'));
  activeHost.hardwareMetricsVersion = -1;
  ctx.startHostHardwareMetricsPolling();
  assert.strictEqual(ctx.hostMetricsTimer, null, 'negative version does not start polling');

  assert(cleared.length > 0, 'clearInterval called on stop');
  console.log('stats_overlay_tests: PASS');
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
