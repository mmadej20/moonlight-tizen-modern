const assert = require('assert');
const fs = require('fs');
const vm = require('vm');
const OperationGuard = require('../wasm/platform/operation_guard.js');

function extractFunction(source, name) {
  const start = source.indexOf('function ' + name + '(');
  assert(start >= 0, 'Missing function ' + name);
  const bodyStart = source.indexOf('{', start);
  let depth = 0;
  let quote = null;
  let escaped = false;
  let lineComment = false;
  let blockComment = false;

  for (let index = bodyStart; index < source.length; index += 1) {
    const current = source[index];
    const next = source[index + 1];
    if (lineComment) {
      if (current === '\n') lineComment = false;
      continue;
    }
    if (blockComment) {
      if (current === '*' && next === '/') {
        blockComment = false;
        index += 1;
      }
      continue;
    }
    if (quote) {
      if (escaped) escaped = false;
      else if (current === '\\') escaped = true;
      else if (current === quote) quote = null;
      continue;
    }
    if (current === '/' && next === '/') {
      lineComment = true;
      index += 1;
      continue;
    }
    if (current === '/' && next === '*') {
      blockComment = true;
      index += 1;
      continue;
    }
    if (current === '\'' || current === '"' || current === '`') {
      quote = current;
      continue;
    }
    if (current === '{') depth += 1;
    if (current === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(start, index + 1);
    }
  }
  throw new Error('Unterminated function ' + name);
}

function createDocumentHarness() {
  const elements = {};
  const localized = [];
  const documentElement = {
    language: '',
    setAttribute(name, value) {
      if (name === 'lang') this.language = value;
    },
  };

  function element(id) {
    if (!elements[id]) {
      elements[id] = {
        id,
        attributes: {},
        dataset: {},
        textContent: '',
        value: '',
        switchState: null,
        disabled: false,
        MaterialSwitch: {
          off() { elements[id].switchState = false; },
          on() { elements[id].switchState = true; },
          disable() { elements[id].disabled = true; },
        },
        MaterialSlider: {
          change(value) {
            elements[id].value = String(value);
          },
        },
        setAttribute(name, value) {
          this.attributes[name] = String(value);
          if (name === 'data-value') this.dataset.value = String(value);
        },
        getAttribute(name) {
          return this.attributes[name] || null;
        },
        addEventListener() {},
        appendChild(child) { localized.push(child); },
      };
    }
    return elements[id];
  }

  return {
    elements,
    localized,
    document: {
      documentElement,
      getElementById: element,
      querySelector(selector) {
        if (selector === 'ul.languageMenu') return element('languageMenu');
        if (selector && selector.charAt(0) === '#') return element(selector.slice(1));
        return null;
      },
      querySelectorAll() { return []; },
      createElement() { return element('created-' + localized.length); },
    },
  };
}

async function testStoredLanguageLoadsAndTranslates() {
  const harness = createDocumentHarness();
  const dictionaries = {
    'en-US': { Settings: 'Settings' },
    'pt-BR': { Settings: 'Configurações' },
  };
  const stored = { languagePreference: 'pt-BR' };
  const context = {
    console: { warn() {} },
    navigator: { languages: ['en-US'], language: 'en-US' },
    document: harness.document,
    fetch(url) {
      const locale = /([^/]+)\.json$/.exec(url)[1];
      return Promise.resolve({ ok: true, json: () => Promise.resolve(dictionaries[locale]) });
    },
    getData(key, callback) { callback({ [key]: stored[key] }); },
    storeData() {},
  };
  context.window = context;
  vm.runInNewContext(fs.readFileSync('wasm/platform/i18n.js', 'utf8'), context);

  const locale = await context.i18n.init();
  assert.strictEqual(locale, 'pt-BR');
  assert.strictEqual(context.t('Settings'), 'Configurações');
  assert.strictEqual(harness.document.documentElement.language, 'pt-BR');
}

function testPreviewServiceExitsWhenApiIsMissing() {
  let exits = 0;
  let serverCreations = 0;
  const currentApplication = {
    appInfo: { packageId: 'Moonlight' },
    getRequestedAppControl() {
      return {
        appControl: {
          data: [{ key: 'Preview', value: ['{"sections":[]}'] }],
        },
      };
    },
    exit() { exits += 1; },
  };
  const moduleObject = { exports: {} };
  const context = {
    module: moduleObject,
    exports: moduleObject.exports,
    console: { log() {}, error() {} },
    webapis: {},
    tizen: {
      application: { getCurrentApplication: () => currentApplication },
      messageport: {
        requestRemoteMessagePort() {
          return { sendMessage() {} };
        },
      },
    },
    require(name) {
      if (name === 'http') {
        return { createServer() { serverCreations += 1; return {}; } };
      }
      if (name === 'url') return { parse() { return {}; } };
      if (name === 'fs') return {};
      throw new Error('Unexpected module ' + name);
    },
  };
  vm.runInNewContext(fs.readFileSync('res/service/service.js', 'utf8'), context);
  moduleObject.exports.onRequest();

  assert.strictEqual(exits, 1, 'the unsupported Preview service request terminates');
  assert.strictEqual(serverCreations, 0, 'the unsupported service does not start an HTTP server');
}

function createSettingsHarness(storedValues, platformVersion) {
  const harness = createDocumentHarness();
  const stores = [];
  const menuItems = {
    '.audioBackendMenu li': [
      { value: 'EMSS', text: 'EMSS' },
      { value: 'WebAudio', text: 'Web Audio' },
    ],
  };

  function jquery(target) {
    if (target && typeof target === 'object' && target.value !== undefined) {
      return {
        data(name) { return name === 'value' ? target.value : undefined; },
        text() { return target.text; },
      };
    }
    const selector = target;
    const id = typeof selector === 'string' && selector.charAt(0) === '#'
      ? selector.slice(1)
      : selector;
    const current = harness.document.getElementById(id);
    const api = {
      0: current,
      each(callback) {
        (menuItems[selector] || []).forEach((item) => callback.call(item));
        return api;
      },
      data(name, value) {
        if (arguments.length === 1) return current.dataset[name];
        current.dataset[name] = value;
        return api;
      },
      attr(name, value) { current.setAttribute(name, value); return api; },
      text(value) {
        if (arguments.length === 0) return current.textContent;
        current.textContent = String(value);
        return api;
      },
      html(value) {
        if (arguments.length === 0) return current.textContent;
        current.textContent = String(value);
        return api;
      },
      val(value) {
        if (arguments.length === 0) return current.value;
        current.value = String(value);
        return api;
      },
    };
    return api;
  }

  const context = {
    console: { log() {}, error() {} },
    document: harness.document,
    window: { i18n: { applyLanguagePreference: () => Promise.resolve() } },
    $: jquery,
    platformVer: platformVersion,
    maxSupportedWidth: 3840,
    isHdrCapable: true,
    checkForceGMVariant: () => false,
    getData(key, callback) { callback({ [key]: storedValues[key] }); },
    storeData(key, value) { stores.push({ key, value }); },
    handleUnlockAllFps() {},
    handleIpAddressFieldMode() {},
    updateAudioBackendSettings() {},
  };
  return { context, harness, stores };
}

function runLoadUserData(context) {
  const source = fs.readFileSync('wasm/platform/index.js', 'utf8');
  const fn = extractFunction(source, 'loadUserDataCb');
  vm.runInNewContext(fn + '\nthis.loadUserDataCb = loadUserDataCb;', context);
  context.loadUserDataCb();
}

function testLoadingUiPrecedesI18nAndLanguageIsReadOnce() {
  const source = fs.readFileSync('wasm/platform/index.js', 'utf8');
  const events = [];
  let refreshCallback = null;
  const noOp = function() {};
  const contextTarget = {
    Promise,
    console: { log() {}, warn() {} },
    changeUiModeForWasmLoad() { events.push('loading-ui'); },
    loadSystemInfo() { events.push('system-info'); },
    saveLanguagePreference: noOp,
    initIpAddressFields: noOp,
    filterUnsupportedResolutions: noOp,
    DiagnosticLogs: { init: noOp },
    Controller: { startWatching: noOp },
    requestAnimationFrame: noOp,
    clearTimeout: noOp,
    setTimeout: noOp,
    $() { return { on: noOp, resize: noOp }; },
    window: {
      i18n: {
        onRefresh(callback) {
          events.push('register-refresh');
          refreshCallback = callback;
        },
        init() {
          events.push('i18n-init');
          refreshCallback();
          return Promise.resolve('en-US');
        },
        populateLanguageMenu: noOp,
      },
      addEventListener: noOp,
    },
  };
  const context = new Proxy(contextTarget, {
    has() { return true; },
    get(target, property) {
      if (property === Symbol.unscopables) return undefined;
      return property in target ? target[property] : noOp;
    },
  });
  vm.runInNewContext(
    extractFunction(source, 'attachListeners') + '\nthis.attachListeners = attachListeners;',
    context,
  );
  context.attachListeners();
  assert.deepStrictEqual(events.slice(0, 4), [
    'loading-ui',
    'register-refresh',
    'i18n-init',
    'system-info',
  ]);
  assert.strictEqual(events.filter((event) => event === 'register-refresh').length, 1);

  const settingsHarness = createSettingsHarness({}, '7.0');
  const requestedKeys = [];
  settingsHarness.context.getData = function(key, callback) {
    requestedKeys.push(key);
    callback({ [key]: undefined });
  };
  runLoadUserData(settingsHarness.context);
  assert.strictEqual(requestedKeys.filter((key) => key === 'languagePreference').length, 0,
    'i18n.init owns the single persisted language read');
}

function createDeepLinkHarness() {
  const source = fs.readFileSync('wasm/platform/index.js', 'utf8');
  const timers = [];
  const chosen = [];
  const started = [];
  const context = {
    OperationGuard,
    previewDeepLinkGenerationGate: OperationGuard.createGenerationGate(),
    removedHostUids: {},
    hosts: {},
    isHostsLoaded: true,
    isSubnetScanFinished: true,
    _isSmartHubSupported: false,
    _previewApps: {},
    console: { log() {}, warn() {}, error() {} },
    document: {
      getElementById(id) {
        if (id === 'sortAppsListSwitch') return { checked: false };
        if (id.indexOf('game-container-') === 0) {
          return { scrollIntoView() {} };
        }
        return null;
      },
    },
    setInterval(callback, delay) {
      const timer = { callback, delay, cleared: false };
      timers.push(timer);
      return timer;
    },
    clearInterval(timer) { timer.cleared = true; },
    sortTitles(apps) { return apps.slice(); },
    hostChosen(host) { chosen.push(host); },
    startGame(host, appId) { started.push({ host, appId }); },
    snackbarLogLong() {},
    updatePreviewData() {},
    savePreviewApps() {},
    t(value) { return value; },
  };
  const functions = ['isPreviewDeepLinkOperationCurrent', 'waitForHostAndNavigateToApp']
    .map((name) => extractFunction(source, name)).join('\n');
  vm.runInNewContext(functions + '\nthis.waitForHostAndNavigateToApp = waitForHostAndNavigateToApp;', context);
  return { context, timers, chosen, started };
}

async function testPreviewDeepLinkRejectsStaleOwners() {
  const replacementHarness = createDeepLinkHarness();
  let resolveReplacementRequest;
  const oldHost = {
    online: true,
    getAppListWithCacheFlush() {
      return new Promise((resolve) => { resolveReplacementRequest = resolve; });
    },
  };
  replacementHarness.context.hosts.server = oldHost;
  replacementHarness.context.waitForHostAndNavigateToApp('server', 7);
  replacementHarness.timers[0].callback();
  replacementHarness.context.hosts.server = { online: true };
  resolveReplacementRequest([{ id: 7, title: 'Old result' }]);
  await Promise.resolve();
  await Promise.resolve();
  assert.deepStrictEqual(replacementHarness.chosen, [], 'a replaced host rejects its old app-list response');

  const newerHarness = createDeepLinkHarness();
  let resolveOlderDeepLink;
  const currentHost = {
    online: true,
    getAppListWithCacheFlush() {
      return new Promise((resolve) => { resolveOlderDeepLink = resolve; });
    },
  };
  newerHarness.context.hosts.server = currentHost;
  newerHarness.context.waitForHostAndNavigateToApp('server', 7);
  newerHarness.timers[0].callback();
  newerHarness.context.waitForHostAndNavigateToApp('server', 8);
  resolveOlderDeepLink([{ id: 7, title: 'Older target' }]);
  await Promise.resolve();
  await Promise.resolve();
  assert.deepStrictEqual(newerHarness.chosen, [], 'a newer deep link invalidates an older response');

  const timerHarness = createDeepLinkHarness();
  const timerHost = {
    online: true,
    getAppListWithCacheFlush() { return Promise.resolve([{ id: 7, title: 'Game' }]); },
  };
  timerHarness.context.hosts.server = timerHost;
  timerHarness.context.waitForHostAndNavigateToApp('server', 7);
  timerHarness.timers[0].callback();
  await Promise.resolve();
  await Promise.resolve();
  assert.strictEqual(timerHarness.chosen.length, 1);
  timerHarness.context.removedHostUids.server = true;
  delete timerHarness.context.hosts.server;
  timerHarness.timers[1].callback();
  assert.deepStrictEqual(timerHarness.started, [], 'deletion invalidates a pending game launch timer');
}

function createPollingHarness() {
  const timers = [];
  const statusUpdates = [];
  const context = {
    activePolls: {},
    pollGenerations: {},
    hostStatusChecks: {},
    console: { log() {}, error() {} },
    updateHostStatusIndicator(host) { statusUpdates.push(host); },
    window: {
      setTimeout(callback, delay) {
        const timer = { callback, delay, cleared: false };
        timers.push(timer);
        return timer;
      },
      clearTimeout(timer) { timer.cleared = true; },
    },
  };
  const source = fs.readFileSync('wasm/platform/index.js', 'utf8');
  const functions = ['beginBackgroundPollingOfHost', 'endBackgroundPollingOfHost']
    .map((name) => extractFunction(source, name)).join('\n');
  vm.runInNewContext(functions
    + '\nthis.beginBackgroundPollingOfHost = beginBackgroundPollingOfHost;'
    + '\nthis.endBackgroundPollingOfHost = endBackgroundPollingOfHost;', context);
  return { context, timers, statusUpdates };
}

async function testStoppedPollCannotRescheduleAfterRefresh() {
  const harness = createPollingHarness();
  let resolveRefresh;
  const host = {
    serverUid: 'server',
    refreshServerInfo() {
      return new Promise((resolve) => { resolveRefresh = resolve; });
    },
    pollServer() { throw new Error('a stopped loop must not poll'); },
    toString() { return 'server'; },
  };

  const initialRefresh = harness.context.beginBackgroundPollingOfHost(host);
  harness.context.endBackgroundPollingOfHost(host);
  resolveRefresh();
  await initialRefresh;
  assert.strictEqual(harness.timers.length, 0, 'a stopped initial refresh cannot schedule a timer');
  assert.strictEqual(harness.statusUpdates.length, 0, 'a stale refresh cannot overwrite host status');
  assert.strictEqual(Object.prototype.hasOwnProperty.call(harness.context.activePolls, host.serverUid), false);

  let pollCallback;
  const activeHost = {
    serverUid: 'active',
    online: false,
    _consecutivePollFailures: 3,
    _pollCompletionCallbacks: ['stale'],
    refreshServerInfo() { return Promise.resolve(); },
    pollServer(callback) { pollCallback = callback; },
    toString() { return 'active'; },
  };
  await harness.context.beginBackgroundPollingOfHost(activeHost);
  assert.strictEqual(harness.timers.length, 1);
  assert.strictEqual(harness.timers[0].delay, 5000, 'a successful initial refresh starts a delayed poll');
  harness.timers[0].callback();
  assert.strictEqual(typeof pollCallback, 'function');
  assert.strictEqual(harness.timers.length, 1, 'the next poll waits for the current callback');
  pollCallback(activeHost);
  assert.strictEqual(harness.timers.length, 2, 'the next poll is scheduled only after completion');
}

function testNewSettingsRestoreWithoutOverwritingStoredValues() {
  const storedHarness = createSettingsHarness({
    languagePreference: 'pt-BR',
    audioBackend: 'WebAudio',
    audioJitter: 0,
    gameMode: false,
    speculativeRfi: true,
  }, '7.0');
  runLoadUserData(storedHarness.context);

  assert.strictEqual(storedHarness.harness.elements.selectAudioBackend.dataset.value, 'WebAudio');
  assert.strictEqual(storedHarness.harness.elements.jitterSlider.value, '0');
  assert.strictEqual(storedHarness.harness.elements.gameModeBtn.switchState, false);
  assert.strictEqual(storedHarness.harness.elements.speculativeRfiBtn.switchState, true);
  assert.deepStrictEqual(storedHarness.stores, [], 'loading settings does not rewrite stored false, zero, or list choices');

  const freshHarness = createSettingsHarness({}, '7.0');
  freshHarness.harness.document.getElementById('selectAudioBackend').dataset.value = 'EMSS';
  freshHarness.harness.document.getElementById('jitterSlider').value = '100';
  runLoadUserData(freshHarness.context);

  assert.strictEqual(freshHarness.harness.elements.selectAudioBackend.dataset.value, 'EMSS');
  assert.strictEqual(freshHarness.harness.elements.jitterSlider.value, '100');
  assert.strictEqual(freshHarness.harness.elements.gameModeBtn.switchState, false,
    'Game Mode remains disabled unless the user previously enabled it');
  assert.strictEqual(freshHarness.harness.elements.speculativeRfiBtn.switchState, false);
  assert.deepStrictEqual(freshHarness.stores, [], 'fresh defaults are applied in the UI without overwriting storage');
}

async function testSmartHubPreviewUpdatesImmediatelyAndAfterStreamStart() {
  const source = fs.readFileSync('wasm/platform/index.js', 'utf8');
  const savedSnapshots = [];
  const launchedPayloads = [];
  const boxArtDeferred = {};
  const deferred = () => {
    let resolve;
    const promise = new Promise((r) => { resolve = r; });
    return { promise, resolve };
  };
  boxArtDeferred['2'] = deferred();
  boxArtDeferred['3'] = deferred();
  const previewJob = deferred();

  const jqElement = () => {
    const el = {
      length: 0,
      text() { return el; },
      css() { return el; },
      remove() { return el; },
      empty() { return el; },
      show() { return el; },
      hide() { return el; },
      children() { return el; },
      append() { return el; },
      off() { return el; },
      on() { return el; },
    };
    return el;
  };

  const context = {
    Promise,
    Date,
    Image: function() { this.classList = { add() {} }; },
    Navigation: { stop() {}, start() {} },
    OperationGuard,
    appsGenerationGate: OperationGuard.createGenerationGate(),
    hosts: {},
    removedHostUids: {},
    _isSmartHubSupported: true,
    _smartHubLocalMessagePort: null,
    _smartHubMessagePortListener: null,
    _previewApps: {
      'uid-1': {
        hostname: 'PC',
        address: '192.168.1.10',
        apps: [
          {
            id: '1',
            title: 'Removed Game',
            imageUri: 'http://192.168.1.50:8888/preview-uid-1-1.jpg?v=1',
            txtPath: '/opt/usr/home/owner/content/Documents/preview-uid-1-1.jpg',
          },
          {
            id: '2',
            title: 'Kept Game',
            imageUri: 'http://192.168.1.50:8888/preview-uid-1-2.jpg?v=1',
            txtPath: '/opt/usr/home/owner/content/Documents/preview-uid-1-2.jpg',
          },
        ],
      },
    },
    window: {},
    console: { log() {}, warn() {}, error() {} },
    $: jqElement,
    document: {
      getElementById(id) {
        if (id === 'sortAppsListSwitch') return { checked: false };
        return null;
      },
    },
    localStorage: { getItem() { return null; } },
    Views: { Apps: { view: { reset() {}, func() { return []; }, index: 0 } } },
    webapis: { network: { getIp() { return '192.168.1.50'; } } },
    tizen: {
      filesystem: { toURI() { return 'file:///opt/usr/home/owner/content/Documents'; } },
      application: {
        getCurrentApplication() { return { appInfo: { packageId: 'Moonlight' } }; },
        launchAppControl(control, serviceId, onSuccess) {
          launchedPayloads.push(JSON.parse(control.data[0].value[0]));
          if (onSuccess) onSuccess();
        },
      },
      ApplicationControl: function(op, uri, mime, cat, data) { this.data = data; },
      ApplicationControlData: function(key, value) { this.key = key; this.value = value; },
      messageport: {
        requestLocalMessagePort() {
          return {
            addMessagePortListener() { return 1; },
            removeMessagePortListener() {},
          };
        },
      },
    },
    t(s) { return s; },
    sortTitles(apps) { return apps.slice(); },
    stopPollingHosts() {},
    endBackgroundPollingOfHost() {},
    beginBackgroundPollingOfHost() {},
    stylizeBoxArts() {},
    showAppsMode() {},
    startGame() {},
    isClickPrevented: false,
    setTimeout() { return 1; },
    clearTimeout() {},
    savePreviewApps() {
      savedSnapshots.push(JSON.parse(JSON.stringify(context._previewApps)));
    },
  };

  const funcs = ['showApps', 'updatePreviewData']
    .map((name) => extractFunction(source, name)).join('\n');
  vm.runInNewContext(funcs + '\nthis.showApps = showApps;\nthis.updatePreviewData = updatePreviewData;', context);

  const host = {
    serverUid: 'uid-1',
    hostname: 'PC',
    address: '192.168.1.10',
    paired: true,
    currentGame: 0,
    getAppList() {
      return Promise.resolve([
        { id: '2', title: 'Kept Game' },
        { id: '3', title: 'New Game' },
      ]);
    },
    getPreviewImageFileName(id) { return 'preview-uid-1-' + id + '.jpg'; },
    getBoxArt(id) {
      if (id === '3') {
        context.window.previewPromises.push(previewJob.promise);
      }
      return boxArtDeferred[id].promise;
    },
    toString() { return 'PC'; },
  };
  context.hosts['uid-1'] = host;

  await context.showApps(host);

  assert.strictEqual(savedSnapshots.length, 1, 'showApps persists the refreshed app list immediately');
  assert.deepStrictEqual(
    savedSnapshots[0]['uid-1'].apps.map((a) => a.title),
    ['Kept Game', 'New Game'],
    'removed apps are dropped immediately',
  );
  assert.strictEqual(launchedPayloads.length, 1, 'Smart Hub Preview updates immediately with already-imaged tiles');
  assert.deepStrictEqual(
    launchedPayloads[0].sections[0].tiles.map((tile) => tile.title),
    ['Kept Game'],
    'tiles missing mandatory image_url are skipped until their box art is ready',
  );

  // Simulate user clicking a game right away: showStreamMode() cancels appsGenerationGate.
  context.appsGenerationGate.cancel();

  boxArtDeferred['2'].resolve('data:image/jpeg;base64,AAA');
  boxArtDeferred['3'].resolve('data:image/jpeg;base64,BBB');
  previewJob.resolve();
  for (let i = 0; i < 6; i += 1) {
    await Promise.resolve();
  }

  assert.strictEqual(savedSnapshots.length, 2, 'preview persistence still completes after stream start cancels appsGenerationGate');
  assert.strictEqual(launchedPayloads.length, 2, 'Smart Hub Preview receives newly generated artwork after stream start');
  assert.deepStrictEqual(
    launchedPayloads[1].sections[0].tiles.map((tile) => tile.title),
    ['Kept Game', 'New Game'],
    'both kept and new games are sent to Smart Hub with image_url',
  );
  assert(launchedPayloads[1].sections[0].tiles.every((tile) => Boolean(tile.image_url)), 'every emitted tile has image_url');
}

async function testSmartHubPreviewClearsEmptyListAndSyncsRefreshes() {
  const source = fs.readFileSync('wasm/platform/index.js', 'utf8');
  let saves = 0;
  let updates = 0;
  const context = {
    hosts: {},
    removedHostUids: {},
    _isSmartHubSupported: true,
    _previewApps: {
      'uid-1': {
        hostname: 'PC',
        address: '192.168.1.10',
        apps: [
          { id: '1', title: 'Old Game', imageUri: 'http://192.168.1.50:8888/preview-uid-1-1.jpg?v=1', txtPath: '/tmp/1.jpg' },
          { id: '2', title: 'Kept Game', imageUri: 'http://192.168.1.50:8888/preview-uid-1-2.jpg?v=1', txtPath: '/tmp/2.jpg' },
        ],
      },
    },
    document: {
      getElementById(id) {
        if (id === 'sortAppsListSwitch') return { checked: false };
        return null;
      },
    },
    sortTitles(apps) { return apps.slice(); },
    savePreviewApps() { saves += 1; },
    updatePreviewData() { updates += 1; },
  };
  const syncFn = extractFunction(source, 'syncPreviewAppsForHost');
  vm.runInNewContext(syncFn + '\nthis.syncPreviewAppsForHost = syncPreviewAppsForHost;', context);

  const host = { serverUid: 'uid-1', hostname: 'PC', address: '192.168.1.10' };
  context.hosts['uid-1'] = host;

  // Unchanged list does not spam Smart Hub
  context.syncPreviewAppsForHost(host, [
    { id: '1', title: 'Old Game' },
    { id: '2', title: 'Kept Game' },
  ]);
  assert.strictEqual(saves, 0);
  assert.strictEqual(updates, 0);

  // Removing an app triggers save + Smart Hub update while preserving kept artwork
  context.syncPreviewAppsForHost(host, [{ id: '2', title: 'Kept Game' }]);
  assert.strictEqual(saves, 1);
  assert.strictEqual(updates, 1);
  assert.deepStrictEqual(
    JSON.parse(JSON.stringify(context._previewApps['uid-1'].apps)),
    [
      { id: '2', title: 'Kept Game', imageUri: 'http://192.168.1.50:8888/preview-uid-1-2.jpg?v=1', txtPath: '/tmp/2.jpg' },
    ],
  );

  // Empty list removes host entry from Smart Hub Preview
  context.syncPreviewAppsForHost(host, []);
  assert.strictEqual(saves, 2);
  assert.strictEqual(updates, 2);
  assert.strictEqual(Object.prototype.hasOwnProperty.call(context._previewApps, 'uid-1'), false);
}

function testPreviewServiceResetsRoutesRefreshesIpAndDisablesCaching() {
  let currentIp = '192.168.1.50';
  let currentPayload = null;
  let httpHandler = null;
  const previewSubmissions = [];
  const files = {
    '/docs/preview-h-1.jpg': Buffer.from('old-image'),
    '/docs/preview-h-2.jpg': Buffer.from('new-image'),
  };

  const currentApplication = {
    appInfo: { packageId: 'Moonlight' },
    getRequestedAppControl() {
      return {
        appControl: {
          data: [{ key: 'Preview', value: [JSON.stringify(currentPayload)] }],
        },
      };
    },
    exit() {},
  };

  const moduleObject = { exports: {} };
  const context = {
    module: moduleObject,
    exports: moduleObject.exports,
    console: { log() {}, error() {} },
    webapis: {
      network: { getIp: () => currentIp },
      preview: {
        setPreviewData(jsonStr, onSuccess) {
          previewSubmissions.push(JSON.parse(jsonStr));
          if (onSuccess) onSuccess();
        },
      },
    },
    tizen: {
      application: { getCurrentApplication: () => currentApplication },
      messageport: {
        requestRemoteMessagePort() { return { sendMessage() {} }; },
      },
    },
    require(name) {
      if (name === 'http') {
        return {
          createServer(handler) {
            httpHandler = handler;
            return { on() {}, listen() {} };
          },
        };
      }
      if (name === 'url') {
        return {
          parse(rawUrl) {
            const path = String(rawUrl).replace(/^https?:\/\/[^/]+/, '').split('?')[0];
            return { pathname: path };
          },
        };
      }
      if (name === 'fs') {
        return {
          readFileSync(filePath) {
            if (Object.prototype.hasOwnProperty.call(files, filePath)) {
              return files[filePath];
            }
            throw new Error('ENOENT: ' + filePath);
          },
        };
      }
      throw new Error('Unexpected module ' + name);
    },
  };

  vm.runInNewContext(fs.readFileSync('res/service/service.js', 'utf8'), context);

  // First update with old app and initial IP
  currentPayload = {
    sections: [{
      title: 'PC',
      tiles: [{
        title: 'Old App',
        image_url: 'http://127.0.0.1:8888/preview-h-1.jpg?v=1',
        txtPath: '/docs/preview-h-1.jpg',
      }],
    }],
  };
  moduleObject.exports.onRequest();

  // Second update: DHCP changed TV IP and old app was replaced by new app
  currentIp = '192.168.1.77';
  currentPayload = {
    sections: [{
      title: 'PC',
      tiles: [{
        title: 'New App',
        image_url: 'http://192.168.1.50:8888/preview-h-2.jpg?v=2',
        txtPath: '/docs/preview-h-2.jpg',
      }],
    }],
  };
  moduleObject.exports.onRequest();

  assert.strictEqual(previewSubmissions.length, 2);
  const secondTile = previewSubmissions[1].sections[0].tiles[0];
  assert.strictEqual(secondTile.image_url, 'http://192.168.1.77:8888/preview-h-2.jpg?v=2',
    'service rewrites stale cached TV IP to the current TV IP');
  assert.strictEqual(Object.prototype.hasOwnProperty.call(secondTile, 'txtPath'), false,
    'service strips internal txtPath before calling setPreviewData');

  const requestRoute = (urlPath) => {
    const response = { status: null, headers: null, body: null };
    httpHandler({ url: urlPath }, {
      writeHead(status, headers) { response.status = status; response.headers = headers || {}; },
      end(body) { response.body = body; },
    });
    return response;
  };

  const oldResp = requestRoute('/preview-h-1.jpg?v=1');
  assert.strictEqual(oldResp.status, 404, 'removed app route is cleared from routeMap');

  const newResp = requestRoute('/preview-h-2.jpg?v=2');
  assert.strictEqual(newResp.status, 200);
  assert.strictEqual(newResp.headers['Cache-Control'], 'no-store, no-cache, must-revalidate');
  assert.strictEqual(newResp.body.toString(), 'new-image');
}

async function main() {
  await testStoredLanguageLoadsAndTranslates();
  testPreviewServiceExitsWhenApiIsMissing();
  testLoadingUiPrecedesI18nAndLanguageIsReadOnce();
  testNewSettingsRestoreWithoutOverwritingStoredValues();
  await testPreviewDeepLinkRejectsStaleOwners();
  await testStoppedPollCannotRescheduleAfterRefresh();
  await testSmartHubPreviewUpdatesImmediatelyAndAfterStreamStart();
  await testSmartHubPreviewClearsEmptyListAndSyncsRefreshes();
  testPreviewServiceResetsRoutesRefreshesIpAndDisablesCaching();
  console.log('upstream_ui_integration_tests: PASS');
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
