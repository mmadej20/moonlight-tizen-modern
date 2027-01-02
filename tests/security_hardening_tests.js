'use strict';

const assert = require('assert');
const fs = require('fs');
const vm = require('vm');

function testServiceBlocksTraversalAndMismatchedPaths() {
  let httpHandler = null;
  let currentPayload = null;
  const logs = [];
  const files = {
    '/docs/preview-host1-10.jpg': Buffer.from('good-tile'),
    '/etc/passwd': Buffer.from('root:x:0:0'),
    '/opt/usr/home/owner/content/Documents/preview-host1-99.jpg': Buffer.from('fallback-tile'),
  };

  const moduleObject = { exports: {} };
  const context = {
    Buffer,
    Date,
    console: { log() {}, error() {}, warn() {} },
    module: moduleObject,
    exports: moduleObject.exports,
    webapis: {
      preview: { setPreviewData(_data, ok) { ok(); } },
      network: { getIp() { return '192.168.1.50'; } },
    },
    tizen: {
      application: {
        getCurrentApplication() {
          return {
            appInfo: { packageId: 'TestPkg' },
            getRequestedAppControl() {
              return {
                appControl: {
                  data: [{ key: 'Preview', value: [JSON.stringify(currentPayload)] }],
                },
              };
            },
            exit() {},
          };
        },
      },
      messageport: {
        requestRemoteMessagePort() {
          return { sendMessage(msgs) { logs.push(msgs[0].value); } };
        },
      },
    },
    require(name) {
      if (name === 'http') {
        return {
          createServer(handler) {
            httpHandler = handler;
            return { on() {}, listen(_p, _h, cb) { if (cb) cb(); } };
          },
        };
      }
      if (name === 'url') {
        return {
          parse(raw) {
            const withoutOrigin = String(raw || '').replace(/^https?:\/\/[^/]+/, '');
            return { pathname: withoutOrigin.split('?')[0] };
          },
        };
      }
      if (name === 'fs') {
        return {
          readFileSync(p) {
            if (Object.prototype.hasOwnProperty.call(files, p)) return files[p];
            throw new Error('ENOENT: ' + p);
          },
        };
      }
      throw new Error('Unexpected module: ' + name);
    },
  };

  vm.runInNewContext(fs.readFileSync('res/service/service.js', 'utf8'), context);

  currentPayload = {
    sections: [{
      title: 'PC',
      tiles: [
        {
          title: 'Good',
          image_url: 'http://127.0.0.1:8888/preview-host1-10.jpg',
          txtPath: '/docs/preview-host1-10.jpg',
        },
        {
          title: 'EvilPath',
          image_url: 'http://127.0.0.1:8888/preview-host1-11.jpg',
          txtPath: '/etc/passwd',
        },
        {
          title: 'EvilRoute',
          image_url: 'http://127.0.0.1:8888/preview-../etc/passwd.jpg',
          txtPath: '/etc/passwd',
        },
      ],
    }],
  };
  moduleObject.exports.onRequest();

  const request = (url) => {
    const res = { status: null, headers: {}, body: null };
    httpHandler({ url }, {
      writeHead(s, h) { res.status = s; res.headers = h || {}; },
      end(b) { res.body = b; },
    });
    return res;
  };

  assert.strictEqual(request('/preview-host1-10.jpg').status, 200);
  assert.strictEqual(request('/preview-host1-10.jpg').body.toString(), 'good-tile');
  assert.strictEqual(request('/preview-host1-11.jpg').status, 404, 'mismatched txtPath must not be mapped');
  assert.strictEqual(request('/preview-../../etc/passwd.jpg').status, 404, 'path traversal must be rejected');
  assert.strictEqual(request('/preview-..%2Fetc%2Fpasswd.jpg').status, 404, 'encoded traversal must be rejected');
  assert.strictEqual(request('/preview-a/b.jpg').status, 404, 'nested slash must be rejected');
  assert.strictEqual(request('/toString').status, 404, 'Object.prototype property must be rejected');
  assert.strictEqual(request('/__proto__').status, 404, '__proto__ must be rejected');
  assert.strictEqual(request('/preview-host1-99.jpg').status, 200, 'valid fallback filename works');
  assert.strictEqual(request('/preview-host1-99.jpg').body.toString(), 'fallback-tile');
}

function createUtilsContext(cryptoCalls) {
  const xmlParser = (xmlStr) => {
    const tagValue = (src, tag) => {
      const m = new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`).exec(src);
      return m ? m[1] : '';
    };
    const rootAttrMatch = /<root[^>]*status_code="([^"]*)"/.exec(xmlStr);
    const statusCode = rootAttrMatch ? rootAttrMatch[1] : '';
    const appBlocks = Array.from(xmlStr.matchAll(/<App>([\s\S]*?)<\/App>/g)).map((m) => m[1]);
    const makeNode = (src) => ({
      attr(name) { return name === 'status_code' ? statusCode : ''; },
      find(sel) {
        if (sel === 'root') {
          const r = makeNode(src);
          r[0] = {
            getElementsByTagName(name) {
              if (name !== 'App') return [];
              return appBlocks.map((block) => ({
                getElementsByTagName(field) {
                  const fm = new RegExp(`<${field}>([\\s\\S]*?)</${field}>`).exec(block);
                  return fm ? [{ textContent: fm[1] }] : [];
                },
              }));
            },
          };
          return r;
        }
        if (sel === 'DisplayMode') return { each() {} };
        const val = tagValue(src, sel);
        return { text() { return val; }, html() { return val; } };
      },
    });
    return makeNode(xmlStr);
  };

  let randCounter = 1;
  const context = {
    console: { log() {}, warn() {}, error() {} },
    Uint8Array,
    Uint32Array,
    Int32Array,
    Math,
    Number,
    String,
    Array,
    Object,
    RegExp,
    Promise,
    Error,
    parseInt,
    isNaN,
    isInGame: false,
    $: Object.assign((x) => x, { parseXML: xmlParser }),
    window: {
      crypto: {
        getRandomValues(arr) {
          cryptoCalls.count++;
          for (let i = 0; i < arr.length; i++) arr[i] = randCounter++;
          return arr;
        },
      },
    },
    sendMessage() { return Promise.resolve(''); },
  };
  vm.runInNewContext(fs.readFileSync('wasm/static/js/utils.js', 'utf8'), context);
  return context;
}

async function testUtilsSecurityAndValidation() {
  const cryptoCalls = { count: 0 };
  const ctx = createUtilsContext(cryptoCalls);

  const u = ctx.uniqueid();
  const g = ctx.guuid();
  assert.match(u, /^[0-9a-f]{16}$/);
  assert.match(g, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert(cryptoCalls.count > 0, 'uniqueid() and guuid() must use window.crypto.getRandomValues');

  assert.strictEqual(ctx.parseServerMajorVersion('10.2.3'), 10);
  assert.strictEqual(ctx.parseServerMajorVersion('7.1.431.-1'), 7);

  assert.strictEqual(ctx.isValidServerUid('__proto__'), false);
  assert.strictEqual(ctx.isValidServerUid('constructor'), false);
  assert.strictEqual(ctx.isValidServerUid('toString'), false);
  assert.strictEqual(ctx.isValidServerUid('bad#selector'), false);
  assert.strictEqual(ctx.isValidServerUid('550e8400-e29b-41d4-a716-446655440000'), true);

  assert.strictEqual(ctx.sanitizeBoxArtDirName('../../etc', 'uid-1').includes('..'), false);
  assert.strictEqual(ctx.sanitizeBoxArtDirName('a/b\\c', 'uid-1').includes('/'), false);
  assert.strictEqual(ctx.sanitizeBoxArtDirName('..', 'uid-1'), 'uid-1');

  const hostile = new ctx.NvHTTP('192.168.1.5', 'client');
  assert.strictEqual(hostile._parseServerInfo('<root status_code="200"><uniqueid>__proto__</uniqueid></root>'), false);

  const host = new ctx.NvHTTP('192.168.1.5', 'client');
  host.httpsPort = 47984;
  host.macAddress = 'AA:BB:CC:DD:EE:FF';
  const ok = host._parseServerInfo(
    '<root status_code="200">'
    + '<uniqueid>server-1</uniqueid>'
    + '<hostname>GAMING-PC</hostname>'
    + '<LocalIP>evil.example/x?y=1</LocalIP>'
    + '<ExternalIP>bad host</ExternalIP>'
    + '<mac>00:00:00:00:00:00</mac>'
    + '<HttpsPort>notaport</HttpsPort>'
    + '<ExternalPort></ExternalPort>'
    + '<PairStatus>1</PairStatus>'
    + '<appversion>10.1.0</appversion>'
    + '<state>SUNSHINE_SERVER_FREE</state>'
    + '</root>'
  );
  assert.strictEqual(ok, true);
  assert.strictEqual(host.serverMajorVersion, 10);
  assert.strictEqual(host.httpsPort, 47984, 'invalid HttpsPort must not overwrite valid port with NaN');
  assert.strictEqual(host.macAddress, 'AA:BB:CC:DD:EE:FF', 'all-zero MAC must not overwrite known MAC');
  assert.strictEqual(host.localAddress, '', 'hostile LocalIP must not be stored');
  assert.strictEqual(host.externalIP, '', 'hostile ExternalIP must not be stored');

  // HTTP refreshServerInfo must reject when _parseServerInfo rejects hostile XML
  ctx.sendMessage = () => Promise.resolve('<root status_code="200"><uniqueid>__proto__</uniqueid></root>');
  const unpaired = new ctx.NvHTTP('192.168.1.6', 'client');
  unpaired._baseUrlHttp = 'http://192.168.1.6:47989';
  await assert.rejects(unpaired.refreshServerInfo(), /Failed to parse server info from HTTP/);

  // App list skips malformed entries (including trailing garbage in ID) without crashing
  ctx.sendMessage = () => Promise.resolve(
    '<root status_code="200">'
    + '<App><ID>notanumber</ID><AppTitle>Bad</AppTitle></App>'
    + '<App><ID>7abc</ID><AppTitle>TrailingGarbage</AppTitle></App>'
    + '<App><ID>42</ID></App>'
    + '<App><ID>7</ID><AppTitle>Good Game</AppTitle><UUID>u-7</UUID></App>'
    + '</root>'
  );
  const apps = await host.getAppListWithCacheFlush();
  assert.deepStrictEqual(JSON.parse(JSON.stringify(apps)), [{ id: 7, title: 'Good Game', uuid: 'u-7' }]);
}

async function testDiscoveryRequiresPinnedHttpsForPairedHost() {
  const callbacks = [];
  let savedCount = 0;
  let verifyResult = Promise.reject('-100');
  const pairedHost = {
    serverUid: 'paired-1',
    hostname: 'GAMING-PC',
    address: '192.168.1.10',
    localAddress: '192.168.1.10',
    httpPort: 47989,
    httpsPort: 47984,
    _baseUrlHttp: 'http://192.168.1.10:47989',
    _baseUrlHttps: 'https://192.168.1.10:47984',
    paired: true,
    ppkstr: 'sha256//pinned',
    online: false,
    refreshServerInfoAtAddress() { return verifyResult; },
    updateExternalAddressIP4() {},
  };

  const context = {
    console: { log() {}, warn() {}, error() {} },
    Object,
    hosts: { 'paired-1': pairedHost },
    removedHostUids: {},
    myUniqueid: 'client-1',
    NvHTTP: function(ip) {
      this.address = ip;
      this.pollServer = (cb) => callbacks.push(cb);
    },
    addHostToGrid() {},
    beginBackgroundPollingOfHost() {},
    updateMacAddress() {},
    saveHosts() { savedCount++; },
    formatAddressForUrl: (a) => a,
  };
  context.window = context;
  vm.runInNewContext(fs.readFileSync('wasm/static/js/mdns-browser/main.js', 'utf8'), context);

  // Spoofed __proto__ UID is rejected
  context.findNvService('ipv4:192.168.1.99');
  callbacks.shift()({ online: true, serverUid: '__proto__', address: '192.168.1.99' });
  assert.strictEqual(Object.prototype.address, undefined);

  // Spoofed device claiming paired host UID without pinned key cannot relocate it
  context.findNvService('ipv4:192.168.1.99');
  callbacks.shift()({
    online: true,
    serverUid: 'paired-1',
    address: '192.168.1.99',
    localAddress: '192.168.1.99',
    _baseUrlHttp: 'http://192.168.1.99:47989',
    _baseUrlHttps: 'https://192.168.1.99:47984',
  });
  await new Promise((r) => setImmediate(r));
  assert.strictEqual(pairedHost.address, '192.168.1.10', 'unverified device must not hijack paired host');
  assert.strictEqual(savedCount, 0);

  // Real paired host proving its pinned TLS key relocates cleanly
  verifyResult = Promise.resolve(true);
  context.findNvService('ipv4:192.168.1.25');
  callbacks.shift()({
    online: true,
    serverUid: 'paired-1',
    address: '192.168.1.25',
    localAddress: '192.168.1.25',
    _baseUrlHttp: 'http://192.168.1.25:47989',
    _baseUrlHttps: 'https://192.168.1.25:47984',
  });
  await new Promise((r) => setImmediate(r));
  assert.strictEqual(pairedHost.address, '192.168.1.25');
  assert.strictEqual(pairedHost._baseUrlHttps, 'https://192.168.1.25:47984');
  assert.strictEqual(savedCount, 1);

  // Deleting host while pinned HTTPS verification is in flight prevents stale relocation
  let resolveSlowVerify;
  verifyResult = new Promise((r) => { resolveSlowVerify = r; });
  context.findNvService('ipv4:192.168.1.30');
  callbacks.shift()({
    online: true,
    serverUid: 'paired-1',
    address: '192.168.1.30',
    localAddress: '192.168.1.30',
    _baseUrlHttp: 'http://192.168.1.30:47989',
    _baseUrlHttps: 'https://192.168.1.30:47984',
  });
  context.removedHostUids['paired-1'] = true;
  delete context.hosts['paired-1'];
  resolveSlowVerify(true);
  await new Promise((r) => setImmediate(r));
  assert.strictEqual(pairedHost.address, '192.168.1.25', 'deleted host must not be mutated after async verification');
  assert.strictEqual(savedCount, 1);
}

function testHttpCAndCleanupWiring() {
  const httpC = fs.readFileSync('libgamestream/http.c', 'utf8');
  assert(!httpC.includes('CURLOPT_CAINFO'), 'dead CURLOPT_CAINFO must be removed');
  assert(httpC.includes('strcspn(host, "]/?#")'), 'IPv6 bracket parsing must be restricted to URL host');
  assert(!fs.existsSync('h264bitstream'), 'unused h264bitstream directory must be removed');
  assert(!fs.existsSync('ports'), 'unused ports directory must be removed');
  assert(!fs.existsSync('wasm/profiling.cpp'), 'unused wasm/profiling.cpp must be removed');
  assert(!fs.existsSync('wasm/static/curl/ca-bundle.crt'), 'unused ca-bundle.crt must be removed');
}

async function main() {
  testServiceBlocksTraversalAndMismatchedPaths();
  await testUtilsSecurityAndValidation();
  await testDiscoveryRequiresPinnedHttpsForPairedHost();
  testHttpCAndCleanupWiring();
  console.log('security_hardening_tests: PASS');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
