'use strict';

const assert = require('assert');
const fs = require('fs');
const vm = require('vm');

function read(file) {
  return fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
}

function extractFunction(source, name) {
  const start = source.indexOf('function ' + name + '(');
  assert(start >= 0, 'Missing function ' + name);
  let depth = 0;
  for (let i = source.indexOf('{', start); i < source.length; i += 1) {
    if (source[i] === '{') depth += 1;
    if (source[i] === '}' && --depth === 0) return source.slice(start, i + 1);
  }
  throw new Error('Unbalanced braces in ' + name);
}

// Tiny XML DOM wrapper compatible with utils.js ($xml.find / getElementsByTagName)
function makeXmlWrapper(xmlStr) {
  const rootMatch = /<root([^>]*)>([\s\S]*?)<\/root>/.exec(xmlStr);
  const rootAttrs = {};
  if (rootMatch) {
    for (const m of rootMatch[1].matchAll(/(\w+)="([^"]*)"/g)) {
      rootAttrs[m[1]] = m[2];
    }
  }
  const inner = rootMatch ? rootMatch[2] : xmlStr;

  function findTag(str, tag) {
    const re = new RegExp('<' + tag + '>([\\s\\S]*?)<\\/' + tag + '>', 'i');
    const m = re.exec(str);
    return m ? m[1] : '';
  }

  function makeAppNodes(str) {
    const apps = [];
    for (const m of str.matchAll(/<App>([\s\S]*?)<\/App>/g)) {
      const block = m[1];
      apps.push({
        getElementsByTagName(name) {
          const val = findTag(block, name);
          return val !== '' ? [{ textContent: val }] : [];
        },
      });
    }
    return apps;
  }

  const rootNode = {
    getElementsByTagName(name) {
      if (name === 'App') return makeAppNodes(inner);
      return [];
    },
  };

  const rootWrapper = {
    0: rootNode,
    attr(name) { return rootAttrs[name]; },
    find(tag) {
      return {
        text() { return findTag(inner, tag); },
        each() {},
      };
    },
  };

  return {
    find(tag) {
      if (tag === 'root') return rootWrapper;
      return rootWrapper.find(tag);
    },
  };
}

function createUtilsContext(sendMessageImpl, gamepads) {
  const context = {
    console: { log() {}, warn() {}, error() {} },
    navigator: { getGamepads: () => gamepads || [] },
    window: { btoa: (s) => Buffer.from(s, 'binary').toString('base64'), atob: (s) => Buffer.from(s, 'base64').toString('binary') },
    sendMessage: sendMessageImpl,
    encodeURIComponent,
    parseInt,
    isNaN,
    isFinite,
    Number,
    String,
    Boolean,
    Math,
    JSON,
    Array,
    Object,
    Promise,
    Error,
    Map,
    Set,
    Uint8Array,
    Int32Array,
    Uint32Array,
  };
  vm.runInNewContext(read('wasm/static/js/utils.js'), context);
  context.NvHTTP.prototype._parseXML = function(xmlStr) {
    return makeXmlWrapper(String(xmlStr));
  };
  context.NvHTTP.prototype._buildUidStr = function() {
    return 'uniqueid=client-uid&uuid=req-uuid';
  };
  return context;
}

async function testVibepolloServerInfoAndAppUuids() {
  const calls = [];
  const ctx = createUtilsContext((method, params) => {
    calls.push({ method, params });
    if (params[0].includes('/applist')) {
      return Promise.resolve(
        '<root status_code="200">'
        + '<App><ID>101</ID><AppTitle>Desktop</AppTitle><UUID>uuid-desktop-1</UUID></App>'
        + '<App><ID>202</ID><AppTitle>Cyberpunk</AppTitle><UUID>uuid-cp-2077</UUID></App>'
        + '</root>'
      );
    }
    return Promise.resolve('<root status_code="200"/>');
  });

  const host = new ctx.NvHTTP('192.168.1.10', 'client-uid');
  host._baseUrlHttps = 'https://192.168.1.10:47984';
  host.ppkstr = 'cert';

  const parsed = host._parseServerInfo(
    '<root status_code="200">'
    + '<hostname>GAMING-PC</hostname>'
    + '<uniqueid>server-1</uniqueid>'
    + '<LocalIP>192.168.1.10</LocalIP>'
    + '<mac>AA:BB:CC:DD:EE:FF</mac>'
    + '<ExternalPort>47989</ExternalPort>'
    + '<HttpsPort>47984</HttpsPort>'
    + '<PairStatus>1</PairStatus>'
    + '<appversion>7.1.431.-1</appversion>'
    + '<ServerCodecModeSupport>19923203</ServerCodecModeSupport>'
    + '<state>SUNSHINE_SERVER_BUSY</state>'
    + '<currentgame>202</currentgame>'
    + '<currentgameuuid>uuid-cp-2077</currentgameuuid>'
    + '<HardwareMetricsVersion>1</HardwareMetricsVersion>'
    + '<PowerActionVersion>1</PowerActionVersion>'
    + '<SleepSupported>1</SleepSupported>'
    + '<SleepAllowed>1</SleepAllowed>'
    + '<VirtualDisplayCapable>true</VirtualDisplayCapable>'
    + '<VirtualDisplayDriverReady>true</VirtualDisplayDriverReady>'
    + '<VirtualDisplayHDRCapable>true</VirtualDisplayHDRCapable>'
    + '</root>'
  );

  assert.strictEqual(parsed, true);
  assert.strictEqual(host.hardwareMetricsVersion, 1);
  assert.strictEqual(host.powerActionVersion, 1);
  assert.strictEqual(host.sleepSupported, true);
  assert.strictEqual(host.sleepAllowed, true);
  assert.strictEqual(host.virtualDisplayCapable, true);
  assert.strictEqual(host.virtualDisplayDriverReady, true);
  assert.strictEqual(host.virtualDisplayHdrCapable, true);
  assert.strictEqual(host.currentGame, 202);
  assert.strictEqual(host.currentGameUuid, 'uuid-cp-2077');

  const apps = await host.getAppListWithCacheFlush();
  assert.deepStrictEqual(JSON.parse(JSON.stringify(apps)), [
    { id: 101, title: 'Desktop', uuid: 'uuid-desktop-1' },
    { id: 202, title: 'Cyberpunk', uuid: 'uuid-cp-2077' },
  ]);
  const byUuid = await host.getAppByUuid('uuid-cp-2077');
  assert.strictEqual(byUuid.id, 202);
}

async function testLaunchResumeExtraParamsAndPlayStationDetection() {
  const urls = [];
  const gamepads = [
    { connected: true, timestamp: 123, id: 'DualSense Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 0ce6)' },
    { connected: true, timestamp: 124, id: 'Xbox Wireless Controller (Vendor: 045e Product: 0b13)' },
    { connected: true, timestamp: 125, id: 'Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 09cc)' },
  ];
  const ctx = createUtilsContext((method, params) => {
    urls.push({ method, url: params[0], timeout: params[3] });
    return Promise.resolve('<root status_code="200"/>');
  }, gamepads);

  const gcMask = ctx.getConnectedGamepadMask();
  assert.strictEqual(gcMask, 0b111, 'all 3 connected gamepads appear in gcmap');
  const psMask = ctx.getPlayStationGamepadMask(gcMask);
  assert.strictEqual(psMask, 0b101, 'DualSense (slot 0) and DualShock 4 (slot 2) appear in psmap, Xbox (slot 1) does not');

  const host = new ctx.NvHTTP('192.168.1.10', 'client-uid');
  host._baseUrlHttps = 'https://192.168.1.10:47984';
  host.ppkstr = 'cert';

  await host.launchApp(202, '3840x2160x120', 0, 'rikey', 1, 0, 0, 0x030002, gcMask, {
    appUuid: 'uuid-cp-2077',
    psGamepadMask: psMask,
    virtualDisplay: 'on',
    scaleFactor: 150,
    continuousAudio: 1,
    gcPersist: 1,
  });

  const launchUrl = urls[0].url;
  assert(launchUrl.includes('&appuuid=uuid-cp-2077'));
  assert(launchUrl.includes('&psmap=5'));
  assert(launchUrl.includes('&virtualDisplay=1'));
  assert(launchUrl.includes('&scaleFactor=150'));
  assert(launchUrl.includes('&continuousAudio=1'));
  assert(launchUrl.includes('&gcpersist=1'));
  assert.strictEqual(urls[0].timeout, 15000);

  await host.resumeApp('3840x2160x120', 0, 'rikey', 1, 0, 0, 0x030002, gcMask, {
    appUuid: 'uuid-cp-2077',
    virtualDisplay: 'off',
    scaleFactor: 100,
    continuousAudio: 0,
    gcPersist: 0,
  });

  const resumeUrl = urls[1].url;
  assert(resumeUrl.includes('/resume?'));
  assert(resumeUrl.includes('&appuuid=uuid-cp-2077'));
  assert(resumeUrl.includes('&virtualDisplay=0'));
  assert(!resumeUrl.includes('scaleFactor='), 'default 100% scaleFactor is omitted');
  assert(!resumeUrl.includes('continuousAudio='));
  assert(!resumeUrl.includes('gcpersist='));
}

async function testRuntimeBitrateAndPowerActionsAndMetrics() {
  const requests = [];
  const token = 'a'.repeat(64);
  const ctx = createUtilsContext((method, params) => {
    requests.push({ method, url: params[0] });
    if (params[0].includes('/api/abr/capabilities')) {
      return Promise.resolve('{"supported":false,"version":1,"features":["runtime_bitrate"]}');
    }
    if (params[0].includes('/bitrate?')) {
      return Promise.resolve('<root status_code="200"><bitrate>75000</bitrate></root>');
    }
    if (params[0].includes('/power-actions/v1?')) {
      return Promise.resolve(
        '<root status_code="200">'
        + '<SleepSupported>1</SleepSupported><SleepAllowed>1</SleepAllowed><SleepAvailable>1</SleepAvailable>'
        + '<SleepToken>' + token + '</SleepToken>'
        + '</root>'
      );
    }
    if (method === 'postUrl' && params[0].includes('/power-actions/v1/sleep?token=')) {
      return Promise.resolve('<root status_code="202" status_message="Sleep request accepted"><SleepAccepted>1</SleepAccepted></root>');
    }
    if (params[0].includes('/api/hardware-metrics')) {
      return Promise.resolve(JSON.stringify({
        version: 1,
        cpu: { cpu_usage_percent: 31.6 },
        gpus: [{
          id: 'gpu0',
          name: 'RTX 4090',
          metrics: {
            gpu_usage_percent: 87.2,
            gpu_encoder_percent: 22.4,
            gpu_temperature_c: 64.7,
            gpu_vram_used_mb: 8192,
            gpu_vram_usage_percent: 33.3,
          },
        }],
      }));
    }
    return Promise.reject(new Error('Unexpected request: ' + method + ' ' + params[0]));
  });

  const host = new ctx.NvHTTP('192.168.1.10', 'client-uid');
  host._baseUrlHttps = 'https://192.168.1.10:47984';
  host.ppkstr = 'cert';

  const abr = await host.getAbrCapabilities();
  assert.strictEqual(abr.runtimeBitrate, true);

  const bitrateRes = await host.setBitrate(80000);
  assert.strictEqual(bitrateRes.appliedKbps, 75000, 'returns server-clamped bitrate');

  const sleepRes = await host.sleepHost();
  assert.strictEqual(sleepRes.ok, true);
  assert.strictEqual(sleepRes.statusCode, 202);
  const sleepPost = requests.find((r) => r.method === 'postUrl');
  assert(sleepPost, 'sleepHost dispatches POST via postUrl');
  assert.strictEqual(
    sleepPost.url,
    'https://192.168.1.10:47984/power-actions/v1/sleep?token=' + token,
    'sleep POST carries strictly one token query argument as required by Vibepollo',
  );

  const metrics = await host.getHardwareMetrics();
  const indexSource = read('wasm/platform/index.js');
  const fmtContext = {
    t: (s) => s,
    Math,
    Array,
    isFinite,
  };
  vm.runInNewContext(extractFunction(indexSource, 'formatHostHardwareMetrics') + '\nthis.fmt = formatHostHardwareMetrics;', fmtContext);
  assert.strictEqual(
    fmtContext.fmt(metrics),
    'Host CPU: 32% | Host GPU: 87% · 65°C | Encoder: 22% | VRAM: 8.0 GB (33%)',
  );
}

function testClientWarningAnd10BitSdrWiring() {
  const mainCpp = read('wasm/main.cpp');
  assert.match(mainCpp, /const bool use10Bit = hdrMode \|\| sdr10Bit;/);
  assert.match(mainCpp, /use10Bit \? VIDEO_FORMAT_H265_MAIN10 : VIDEO_FORMAT_H265/);
  assert.match(mainCpp, /use10Bit \? VIDEO_FORMAT_AV1_MAIN10 : VIDEO_FORMAT_AV1_MAIN8/);
  assert.match(mainCpp, /m_StreamConfig\.colorSpace \|= hdrMode \? COLORSPACE_REC_2020 : COLORSPACE_REC_709;/,
    '10-bit SDR keeps Rec. 709 color space instead of HDR Rec. 2020');

  const httpC = read('libgamestream/http.c');
  assert.match(httpC, /int http_post_request\(/);
  assert.match(httpC, /CURLOPT_POSTFIELDSIZE, 0L/);

  const httpCpp = read('wasm/http.cpp');
  assert.match(httpCpp, /emscripten::function\("postUrl", &postUrl\);/);

  const indexSource = read('wasm/platform/index.js');
  const snackbars = [];
  const logs = [];
  const warnCtx = {
    snackbarLogLong: (msg) => snackbars.push(msg),
    logDiagnostic: (msg) => logs.push(msg),
  };
  vm.runInNewContext(extractFunction(indexSource, 'showLaunchClientWarning') + '\nthis.show = showLaunchClientWarning;', warnCtx);
  const $root = makeXmlWrapper(
    '<root status_code="200"><clientWarning>virtual_display_fallback</clientWarning><clientWarningMessage>Using physical display instead of virtual display.</clientWarningMessage></root>'
  ).find('root');
  warnCtx.show($root);
  assert.deepStrictEqual(snackbars, ['Using physical display instead of virtual display.']);
  assert.deepStrictEqual(logs, ['Host warning (virtual_display_fallback): Using physical display instead of virtual display.']);
}

function testHostMenuNavigationAndBottomDropdownPlacement() {
  const navigation = read('wasm/platform/navigation.js');
  const uiCss = read('wasm/static/css/ui.css');

  // 1. HostMenuDialog includes sleepHost and skips disabled buttons (e.g. Wake PC when online)
  const makeBtn = (disabled) => ({ disabled: !!disabled, getAttribute: () => null });
  const dom = {
    'refreshApps-PC': makeBtn(false),
    'wakeHost-PC': makeBtn(true),
    'sleepHost-PC': makeBtn(false),
    'deleteHost-PC': makeBtn(false),
    'viewDetails-PC': makeBtn(false),
    closeHostMenu: makeBtn(false),
  };
  const navCtx = {
    document: { getElementById: (id) => dom[id] || null },
    mark() {},
    unmark() {},
    focusElement() {},
    blurElement() {},
    clickElement() {},
    resolveElement: (id) => dom[id] || null,
    setTimeout() {},
    Views: {},
  };
  const listViewStart = navigation.indexOf('class ListView');
  const extractBlock = (src, marker) => {
    const start = src.indexOf(marker);
    assert(start >= 0, 'Missing ' + marker);
    let depth = 0;
    for (let i = src.indexOf('{', start); i < src.length; i += 1) {
      if (src[i] === '{') depth += 1;
      if (src[i] === '}' && --depth === 0) return src.slice(start, i + 1);
    }
    throw new Error('Unbalanced braces after ' + marker);
  };
  const hostMenuBlock = extractBlock(navigation, '  HostMenuDialog: {');
  const listViewBlock = extractBlock(navigation.slice(listViewStart), 'class ListView');
  vm.runInNewContext(listViewBlock + '\nViews.HostMenuDialog = ' + hostMenuBlock.replace(/^\s*HostMenuDialog:\s*/, '') + ';', navCtx);
  navCtx.Views.HostMenuDialog.hostname = 'PC';

  // Online PC: Wake PC disabled -> skipped; Sleep PC enabled -> selectable
  assert.deepStrictEqual(
    JSON.parse(JSON.stringify(navCtx.Views.HostMenuDialog.view.func())),
    ['refreshApps-PC', 'sleepHost-PC', 'deleteHost-PC', 'viewDetails-PC', 'closeHostMenu'],
    'online host menu includes Sleep PC and skips grayed-out Wake PC',
  );

  // Offline PC: Refresh apps & Sleep PC disabled -> skipped; Wake PC enabled -> selectable
  dom['refreshApps-PC'].disabled = true;
  dom['wakeHost-PC'].disabled = false;
  dom['sleepHost-PC'].disabled = true;
  assert.deepStrictEqual(
    JSON.parse(JSON.stringify(navCtx.Views.HostMenuDialog.view.func())),
    ['wakeHost-PC', 'deleteHost-PC', 'viewDetails-PC', 'closeHostMenu'],
    'offline host menu includes Wake PC and skips disabled Refresh apps and Sleep PC',
  );

  // 2. Settings dropdown opens upward when near bottom of scrollable pane, downward when near top
  const makeMenuEnv = (rowTop, rowBottom, listTop, listBottom, menuHeight) => {
    const classes = new Set();
    const menu = { scrollHeight: menuHeight, offsetHeight: menuHeight };
    const container = {
      querySelector: (s) => (s === '.mdl-menu' ? menu : null),
      classList: {
        toggle: (cls, force) => { if (force) classes.add(cls); else classes.delete(cls); },
        has: (cls) => classes.has(cls),
      },
    };
    const list = { getBoundingClientRect: () => ({ top: listTop, bottom: listBottom }) };
    const row = {
      getBoundingClientRect: () => ({ top: rowTop, bottom: rowBottom }),
      querySelector: (s) => (s === '.mdl-menu__container' ? container : null),
      closest: (s) => (s === '.settings-options' ? list : null),
    };
    const trigger = { closest: (s) => (s === '.setting-option' ? row : null) };
    const ctx = { resolveElement: () => trigger, Math };
    vm.runInNewContext(extractFunction(navigation, 'positionSettingsPopupMenu') + '\nthis.pos = positionSettingsPopupMenu;', ctx);
    return { openUpward: ctx.pos('selectScaleFactor'), classes };
  };

  // Bottom row (Display scaling): 30px below, 600px above, 408px menu -> opens upward
  const bottom = makeMenuEnv(800, 900, 200, 930, 408);
  assert.strictEqual(bottom.openUpward, true);
  assert.strictEqual(bottom.classes.has('open-upward'), true);

  // Top row (Video codec): 600px below, 20px above, 200px menu -> opens downward
  const top = makeMenuEnv(220, 320, 200, 920, 200);
  assert.strictEqual(top.openUpward, false);
  assert.strictEqual(top.classes.has('open-upward'), false);

  assert(/\.setting-option \.mdl-menu__container\.open-upward \{\s*top: auto !important;\s*bottom: calc\(100% - 8px\) !important;/.test(uiCss));
  assert(/\.setting-option \.mdl-menu__container\.open-upward \.mdl-menu,\s*\.setting-option \.mdl-menu__container\.open-upward \.mdl-menu__outline \{\s*top: auto !important;\s*bottom: 0 !important;/.test(uiCss));
}

async function main() {
  await testVibepolloServerInfoAndAppUuids();
  await testLaunchResumeExtraParamsAndPlayStationDetection();
  await testRuntimeBitrateAndPowerActionsAndMetrics();
  testClientWarningAnd10BitSdrWiring();
  testHostMenuNavigationAndBottomDropdownPlacement();
  console.log('vibepollo_features_tests: PASS');
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
