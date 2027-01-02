// Safely wraps IPv6 addresses in brackets for URL construction.
// IPv4 addresses and DNS hostnames do not contain colons, so they are untouched.
function formatAddressForUrl(address) {
  if (address && address.indexOf(':') !== -1 && address.indexOf('[') === -1) {
    return '[' + address + ']';
  }
  return address;
}

/**
 * Checks if a MAC address is locally administered (likely randomized).
 * Per IEEE 802, the second-least-significant bit (U/L bit) of the first octet
 * indicates a locally administered address when set to 1.
 * This means the second hex character of the MAC is one of: 2, 6, A, E.
 */
function isRandomMacAddress(macAddress) {
  if (!macAddress || macAddress === '00:00:00:00:00:00') {
    console.error('%c[utils.js, refreshServerInfo]', 'color: gray;', 'Error: Invalid MAC address: empty or all zeros');
    return false;
  }
  var firstOctet = parseInt(macAddress.split(':')[0], 16);
  if (isNaN(firstOctet)) {
    console.error('%c[utils.js, refreshServerInfo]', 'color: gray;', 'Error: Invalid MAC address format: ' + macAddress);
    return false;
  }
  // Check the U/L bit (bit 1) — if set, address is locally administered
  return (firstOctet & 0x02) !== 0;
}

function _randomHexNibble() {
  if (typeof window !== 'undefined' && window.crypto && typeof window.crypto.getRandomValues === 'function') {
    return cryptoRand(16);
  }
  return Math.random() * 16 | 0;
}

function guuid() {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function(c) {
    var r = _randomHexNibble();
    var v = c == 'x' ? r : (r & 0x3 | 0x8);
    return v.toString(16);
  });
}

function uniqueid() {
  return 'xxxxxxxxxxxxxxxx'.replace(/[x]/g, function() {
    return _randomHexNibble().toString(16);
  });
}

var SERVER_UID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
function isValidServerUid(serverUid) {
  return typeof serverUid === 'string' &&
    SERVER_UID_PATTERN.test(serverUid) &&
    !(serverUid in Object.prototype);
}

function parseServerMajorVersion(appVersion) {
  var parsed = parseInt(String(appVersion || '').split('.')[0], 10);
  return isNaN(parsed) ? 0 : parsed;
}

function isSafeHostAddress(address) {
  if (typeof address !== 'string') return false;
  var trimmed = address.trim();
  if (!trimmed || trimmed.length > 253) return false;
  return /^[A-Za-z0-9.:\[\]-]+$/.test(trimmed);
}

function parseValidPort(value) {
  var trimmed = String(value || '').trim();
  if (!/^\d{1,5}$/.test(trimmed)) return 0;
  var port = parseInt(trimmed, 10);
  return (port >= 1 && port <= 65535) ? port : 0;
}

function sanitizeBoxArtDirName(hostname, serverUid) {
  var raw = String(hostname || serverUid || 'unknown').trim();
  var cleaned = raw.replace(/[\\/]/g, '_').replace(/\.\.+/g, '_').replace(/[^A-Za-z0-9._ -]/g, '_').trim();
  if (!cleaned || cleaned === '.' || cleaned === '..' || !/[A-Za-z0-9]/.test(cleaned)) {
    var fallback = String(serverUid || 'unknown').replace(/[^A-Za-z0-9_-]/g, '_');
    return (fallback && /[A-Za-z0-9]/.test(fallback)) ? fallback : 'unknown';
  }
  return cleaned;
}

function generateRemoteInputKey() {
  var array = new Uint8Array(16);
  window.crypto.getRandomValues(array);
  return Array.from(array, function(byte) {
    return ('0' + (byte & 0xFF).toString(16)).slice(-2);
  }).join('');
}

function generateRemoteInputKeyId() {
  // Value must be signed 32-bit int for correct behavior
  var array = new Int32Array(1);
  window.crypto.getRandomValues(array);
  return array[0];
}

// Based on OpenBSD arc4random_uniform()
function cryptoRand(upper_bound) {
  var min = (Math.pow(2, 32) - upper_bound) % upper_bound;
  var array = new Uint32Array(1);

  do {
    window.crypto.getRandomValues(array);
  } while (array[0] < min);

  return array[0] % upper_bound;
}

// Box art is downloaded over the same single HTTP thread as every other request. Opening a host with
// a cold cache queues one download per app, and a request to start the stream waits behind all of
// them. So at most two downloads run at once, downloads that are no longer wanted are dropped before
// they reach the network, and the running ones can be cancelled.
function createRequestLimiter(maxConcurrent) {
  var queue = [];
  var running = [];

  function createStaleError() {
    var error = new Error('Operation was superseded');
    error.code = 'STALE_OPERATION';
    return error;
  }

  function launch(entry) {
    var request;
    try {
      request = entry.start();
    } catch (error) {
      entry.reject(error);
      return;
    }
    running.push(request);
    var release = function() {
      var position = running.indexOf(request);
      if (position >= 0) {
        running.splice(position, 1);
      }
      pump();
    };
    Promise.resolve(request).then(function(value) {
      release();
      entry.resolve(value);
    }, function(error) {
      release();
      entry.reject(error);
    });
  }

  function pump() {
    while (running.length < maxConcurrent && queue.length > 0) {
      var entry = queue.shift();
      if (entry.isStale && entry.isStale()) {
        entry.reject(createStaleError());
        continue;
      }
      launch(entry);
    }
  }

  return {
    run: function(start, isStale) {
      return new Promise(function(resolve, reject) {
        queue.push({start: start, isStale: isStale, resolve: resolve, reject: reject});
        pump();
      });
    },
    cancelAll: function() {
      queue.splice(0).forEach(function(entry) {
        entry.reject(createStaleError());
      });
      running.slice().forEach(function(request) {
        if (typeof cancelAsyncRequest === 'function') {
          cancelAsyncRequest(request);
        }
      });
    }
  };
}

var boxArtDownloads = createRequestLimiter(2);

// The pictures of the list are drawn at about 260 x 390 px, but a box art from the host is often 600 x 900 or more, and decoded
// it takes about 2 MB: a list of tens of them made moving through it heavy on the TV. So the list gets a smaller copy, made
// once and kept next to the original (which stays for the preview of the Smart Hub, and for the check of the default art).
var BOX_ART_THUMBNAIL_WIDTH = 360;
var BOX_ART_THUMBNAIL_QUALITY = 0.85;
// Sunshine's default placeholder box art is exactly 680 bytes; skip SHA-256 hashing on all other files
var SUNSHINE_DEFAULT_BOX_ART_BYTES = 680;
// One copy is made at a time: decoding a big picture takes room, and tens of them at once take a lot
var boxArtShrinks = createRequestLimiter(1);

function canCreateBoxArtObjectUrl() {
  return typeof URL !== 'undefined' && URL !== null && typeof URL.createObjectURL === 'function';
}

function createBoxArtObjectUrl(data, mimeType) {
  if (!canCreateBoxArtObjectUrl()) {
    return null;
  }
  try {
    var blob = (typeof Blob !== 'undefined' && data instanceof Blob)
      ? data
      : new Blob([data], { type: mimeType });
    return URL.createObjectURL(blob);
  } catch (error) {
    return null;
  }
}

// Tracks box art invalidations (e.g. clearBoxArt) so deferred idle preview jobs never recreate deleted previews
var boxArtInvalidationEpoch = 0;

function readBlobBytes(blob) {
  if (blob && typeof blob.arrayBuffer === 'function') {
    return blob.arrayBuffer().then(function(buffer) {
      return new Uint8Array(buffer);
    });
  }
  return new Promise(function(resolve, reject) {
    var reader = new FileReader();
    reader.onload = function() {
      resolve(new Uint8Array(reader.result));
    };
    reader.onerror = function() {
      reject(reader.error || new Error('Failed to read thumbnail bytes'));
    };
    reader.readAsArrayBuffer(blob);
  });
}

// Resolves with {url, dataUrl, bytes}: the copy as a JPEG object URL (or data URL fallback) and as the bytes stored
function shrinkBoxArt(blob) {
  return boxArtShrinks.run(function() {
    var draw = function(source, sourceWidth, sourceHeight) {
      if (!(sourceWidth > 0 && sourceHeight > 0)) {
        throw new Error('The box art has no size');
      }
      var scale = Math.min(1, BOX_ART_THUMBNAIL_WIDTH / sourceWidth);
      var canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(sourceWidth * scale));
      canvas.height = Math.max(1, Math.round(sourceHeight * scale));
      var context = canvas.getContext('2d');
      // A picture with transparency would turn black in a JPEG
      context.fillStyle = '#131823';
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.imageSmoothingQuality = 'high';
      context.drawImage(source, 0, 0, canvas.width, canvas.height);
      var encodeWithDataUrl = function() {
        var dataUrl = canvas.toDataURL('image/jpeg', BOX_ART_THUMBNAIL_QUALITY);
        var binary = atob(dataUrl.slice(dataUrl.indexOf(',') + 1));
        var bytes = new Uint8Array(binary.length);
        for (var i = 0; i < binary.length; i++) {
          bytes[i] = binary.charCodeAt(i);
        }
        return { url: createBoxArtObjectUrl(bytes, 'image/jpeg'), dataUrl: dataUrl, bytes: bytes };
      };
      if (typeof canvas.toBlob === 'function') {
        return new Promise(function(resolve, reject) {
          var fallbackToDataUrl = function() {
            try {
              resolve(encodeWithDataUrl());
            } catch (fallbackError) {
              reject(fallbackError);
            }
          };
          try {
            canvas.toBlob(function(jpegBlob) {
              if (!jpegBlob || jpegBlob.size === 0) {
                fallbackToDataUrl();
                return;
              }
              readBlobBytes(jpegBlob).then(function(bytes) {
                var url = createBoxArtObjectUrl(jpegBlob, 'image/jpeg');
                if (url) {
                  resolve({ url: url, dataUrl: null, bytes: bytes });
                  return;
                }
                var fallbackReader = new FileReader();
                fallbackReader.onload = function() {
                  resolve({ url: null, dataUrl: fallbackReader.result, bytes: bytes });
                };
                fallbackReader.onerror = fallbackToDataUrl;
                fallbackReader.readAsDataURL(jpegBlob);
              }, fallbackToDataUrl);
            }, 'image/jpeg', BOX_ART_THUMBNAIL_QUALITY);
          } catch (toBlobError) {
            fallbackToDataUrl();
          }
        });
      }
      return encodeWithDataUrl();
    };
    if (typeof createImageBitmap === 'function') {
      // The picture is decoded off the main thread
      return createImageBitmap(blob).then(function(bitmap) {
        try {
          return draw(bitmap, bitmap.width, bitmap.height);
        } finally {
          if (typeof bitmap.close === 'function') bitmap.close();
        }
      });
    }
    return new Promise(function(resolve, reject) {
      var url = URL.createObjectURL(blob);
      var image = new Image();
      image.onload = function() {
        try {
          resolve(draw(image, image.naturalWidth, image.naturalHeight));
        } catch (error) {
          reject(error);
        } finally {
          URL.revokeObjectURL(url);
        }
      };
      image.onerror = function() {
        URL.revokeObjectURL(url);
        reject(new Error('Failed to decode box art'));
      };
      image.src = url;
    });
  });
}

// Telemetry of one app list: where the pictures came from and how long the downloads took, so that a slow list can
// be told apart from a slow host or a full queue. The list resets it when it starts and writes the summary to the
// diagnostic log when every picture has settled.
var boxArtNow = function() {
  return Date.now();
};

function createBoxArtStats() {
  return {
    startedAt: boxArtNow(),
    requested: 0, cached: 0, downloaded: 0, failed: 0, dropped: 0,
    downloadMsTotal: 0, downloadMsMax: 0,
    slotWaits: 0, slotWaitMsTotal: 0, slotWaitMsMax: 0
  };
}

var boxArtStats = createBoxArtStats();

function resetBoxArtStats() {
  boxArtStats = createBoxArtStats();
}

function describeBoxArtStats() {
  var stats = boxArtStats;
  var average = function(total, count) {
    return count > 0 ? Math.round(total / count) : 0;
  };
  return 'Box art: ' + stats.requested + ' requested in ' + (boxArtNow() - stats.startedAt) + ' ms: ' +
    'cached=' + stats.cached + ' downloaded=' + stats.downloaded + ' failed=' + stats.failed +
    ' dropped=' + stats.dropped + '; ' +
    'downloads avg ' + average(stats.downloadMsTotal, stats.downloaded) + ' ms max ' + stats.downloadMsMax + ' ms, ' +
    'waited for a slot avg ' + average(stats.slotWaitMsTotal, stats.slotWaits) + ' ms max ' + stats.slotWaitMsMax + ' ms';
}

// Drops the queued box art downloads and cancels the running ones, for example when a stream starts
function cancelBoxArtDownloads() {
  boxArtDownloads.cancelAll();
}

// This map tracks gamepad IDs for each browser slot to avoid false
// positives from placeholder gamepads that report as "connected"
// but have never sent any input (timestamp = 0).
var _realGamepads = new Map();

// Returns a bitmask representing the connected gamepads in the browser
function getConnectedGamepadMask() {
  var count = 0;
  var mask = 0;
  var gamepads = navigator.getGamepads ? navigator.getGamepads() : [];

  // Iterate through all possible gamepad slots (0-15) to detect connected gamepads
  // Maximum number of controllers supported by the Moonlight protocol is 16
  for (var i = 0; i < 16; i++) {
    var gamepad = gamepads[i];

    // Ignore empty or disconnected gamepads and clear any previous tracking for that slot
    if (!gamepad || !gamepad.connected) {
      _realGamepads.delete(i);
      continue;
    }

    // Check if the gamepad slot is occupied
    if (gamepad) {
      // See matching logic in "[gamepad.cpp] PollGamepads()" – these must stay in sync!

      // If the gamepad ID changed, treat it as a new one in this slot
      if (_realGamepads.get(i) !== gamepad.id) {
        _realGamepads.delete(i);
      }

      // Remember any pad that has ever reported a non-zero timestamp
      if (gamepad.timestamp !== 0) {
        _realGamepads.set(i, gamepad.id);
      }

      // Tizen often returns "connected" placeholder gamepads whose timestamp stays
      // at zero. Ignore them until they become real gamepads that report input.
      if (gamepad.timestamp === 0 && !_realGamepads.has(i)) {
        continue;
      }

      // Use the physical browser index so the mask matches C++
      mask |= 1 << i;
      count++;
    }
  }

  console.log('%c[utils.js, getConnectedGamepadMask]', 'color: gray;', 'Detected: ' + count + ' ' + (count === 1 ? 'gamepad' : 'gamepads'));
  return mask;
}

// Identifies Sony DualSense / DualShock / PlayStation controllers from the browser Gamepad ID string.
function isPlayStationGamepadId(gamepadId) {
  if (!gamepadId || typeof gamepadId !== 'string') {
    return false;
  }
  var lower = gamepadId.toLowerCase();
  if (/(?:vendor:\s*|vid[_:]|0x|\b)054c(?:\b|[-_])/.test(lower)) {
    return true;
  }
  if (/xbox|x-box|microsoft|8bitdo|nintendo|joy-con|switch|pro controller|(?:vendor:\s*|vid[_:]|0x|\b)(?:045e|057e|2dc8)(?:\b|[-_])/.test(lower)) {
    return false;
  }
  if (/dualsense|dualshock|playstation|\bps[45]\b|^wireless controller\b/.test(lower)) {
    return true;
  }
  return false;
}

// Returns a bitmask (subset of activeMask) for connected PlayStation controllers to pass as Vibepollo psmap.
function getPlayStationGamepadMask(activeMask) {
  var mask = 0;
  var gamepads = navigator.getGamepads ? navigator.getGamepads() : [];
  for (var i = 0; i < 16; i++) {
    if (activeMask !== undefined && !(activeMask & (1 << i))) {
      continue;
    }
    var gamepad = gamepads[i];
    if (!gamepad || !gamepad.connected) {
      continue;
    }
    if (isPlayStationGamepadId(gamepad.id)) {
      mask |= 1 << i;
    }
  }
  return mask;
}

String.prototype.toHex = function() {
  var hex = '';
  for (var i = 0; i < this.length; i++) {
    hex += '' + this.charCodeAt(i).toString(16);
  }
  return hex;
}

function NvHTTP(address, clientUid, userEnteredAddress = '', macAddress) {
  // Constructor start
  this.hostname = address;
  this.address = address;
  this.userEnteredAddress = userEnteredAddress; // if the user entered an address, we keep it on hand to try when polling
  this.localAddress = '';
  this.externalIP = '';
  this.macAddress = macAddress;
  this.httpsPort = 0;
  this.httpPort = 0;
  this.externalPort = 0;
  this.clientUid = clientUid;
  this.serverUid = '';
  this.ppkstr = null;
  this._pollCount = 0;
  this._consecutivePollFailures = 0;
  this._pollCompletionCallbacks = [];
  this._pairingRequest = null;
  this._pairingGeneration = 0;
  this.paired = false;
  this.online = false;
  this.numofapps = 0;
  this.currentGame = 0;
  this.currentGameUuid = '';
  this.appVersion = '';
  this.gfeVersion = '';
  this.serverMajorVersion = 0;
  this.serverState = '';
  this.isNvidiaServerSoftware = false;
  this.gputype = '';
  this.supportedDisplayModes = {}; // key: y-resolution:x-resolution, value: array of supported frame rates
  this.autoWolEnabled = false; // Per-host Auto Wake-on-LAN setting
  this.hardwareMetricsVersion = 0;
  this.powerActionVersion = 0;
  this.sleepSupported = false;
  this.sleepAllowed = false;
  this.virtualDisplayCapable = false;
  this.virtualDisplayDriverReady = false;
  this.virtualDisplayHdrCapable = false;

  console.log('%c[utils.js, NvHTTP]', 'color: gray;', 'NvHTTP Object: \n' + this);
};

function _arrayBufferToBase64(buffer) {
  var binary = '';
  var bytes = new Uint8Array(buffer);
  var len = bytes.byteLength;

  for (var i = 0; i < len; i++) {
    binary += String.fromCharCode(bytes[i]);
  }

  return window.btoa(binary);
}

function _base64ToArrayBuffer(base64) {
  var binary_string = window.atob(base64);
  var len = binary_string.length;
  var bytes = new Uint8Array(len);

  for (var i = 0; i < len; i++) {
    bytes[i] = binary_string.charCodeAt(i);
  }

  return bytes.buffer;
}

NvHTTP.prototype = {
  getUid: function() {
    return this.isNvidiaServerSoftware ? '0123456789ABCDEF' : this.clientUid;
  },

  _openUrlWithTimeout: function(url, ppkstr, timeoutMs) {
    return sendMessage('openUrl', [url, ppkstr, false, timeoutMs]);
  },

  // Refreshes the server info using the base URL. This is useful for testing whether we can successfully ping a host at the base URL
  refreshServerInfo: function() {
    if (this.ppkstr == null) {
      // Use HTTP if we have no pinned cert
      return this._openUrlWithTimeout(this._baseUrlHttp + '/serverinfo?' + this._buildUidStr(), this.ppkstr, 5000).then(function(retHttp) {
        if (!this._parseServerInfo(retHttp)) {
          return Promise.reject('Failed to parse server info from HTTP');
        }
      }.bind(this));
    }
    // Paired hosts must use HTTPS with the pinned certificate. Do not fall back to unauthenticated HTTP for server metadata.
    return this._openUrlWithTimeout(this._baseUrlHttps + '/serverinfo?' + this._buildUidStr(), this.ppkstr, 5000).then(function(ret) {
      if (!this._parseServerInfo(ret)) { // If that fails
        console.warn('%c[utils.js, refreshServerInfo]', 'color: gray;', 'Warning: Failed to parse server info from HTTPS. Please verify the host is reachable and re-pair the host if necessary!');
        return Promise.reject("Failed to parse server info from HTTPS");
      }
    }.bind(this), function(error) {
      if (error == -100) { // GS_CERT_MISMATCH
        // Do not fall back to HTTP after a certificate mismatch. The endpoint must be re-paired before unauthenticated server metadata can be accepted.
        console.error('%c[utils.js, refreshServerInfo]', 'color: gray;', 'Error: Certificate mismatch. Please re-pair the host!', this);
      }
      return Promise.reject(error);
    }.bind(this));
  },

  // Refreshes the server info using a given address. This is useful for testing whether we can successfully ping a host at a given address
  refreshServerInfoAtAddress: function(givenAddress) {
    var urlAddr = formatAddressForUrl(givenAddress);
    // Unpaired hosts have no established certificate trust, so HTTP is allowed.
    if (this.ppkstr == null) { // No pinned cert
      // Use HTTP if we have no pinned cert
      return this._openUrlWithTimeout('http://' + urlAddr + ':' + this.httpPort + '/serverinfo?' + this._buildUidStr(), this.ppkstr, 5000).then(function(retHttp) {
        var parsed = this._parseServerInfo(retHttp);
        if (!parsed) { // If that fails
          return Promise.reject("Failed to parse server info from HTTP");
        }
        return parsed;
      }.bind(this));
    }
    // Paired hosts must use HTTPS with the pinned certificate. Do not fall back to unauthenticated HTTP for server metadata.
    return this._openUrlWithTimeout('https://' + urlAddr + ':' + this.httpsPort + '/serverinfo?' + this._buildUidStr(), this.ppkstr, 5000).then(function(ret) {
      var parsed = this._parseServerInfo(ret);
      if (!parsed) { // If that fails
        console.warn('%c[utils.js, refreshServerInfoAtAddress]', 'color: gray;', 'Warning: Failed to parse server info from HTTPS. Please verify the host is reachable and re-pair the host if necessary!');
        return Promise.reject("Failed to parse server info from HTTPS");
      }
      return parsed;
    }.bind(this), function(error) {
      if (error == -100) { // GS_CERT_MISMATCH
        // Do not fall back to HTTP after a certificate mismatch. The endpoint must be re-paired before unauthenticated server metadata can be accepted.
        console.error('%c[utils.js, refreshServerInfoAtAddress]', 'color: gray;', 'Error: Certificate mismatch. Please re-pair the host!', this);
      }
      return Promise.reject(error);
    }.bind(this));
  },

  // Called every few seconds to poll the server for updated info
  pollServer: function(onComplete) {
    // Pend this callback on completion
    this._pollCompletionCallbacks.push(onComplete);

    // Check if a poll was already in progress
    if (this._pollCompletionCallbacks.length > 1) {
      // Don't start another, because the one in progress will alert our caller too
      return;
    }

    // Check if a stream session is already in progress
    if (isInGame === true) {
      // Drain callbacks to avoid permanently blocking the deduplication guard
      var completion;
      while ((completion = this._pollCompletionCallbacks.pop())) {
        completion(this); // Executes the callback so the caller isn't left hanging
      }
      // Do not initiate any server polls while a streaming session is already in progress
      return;
    }

    this.selectServerAddress(function(successfulAddress) {
      // Successfully determined server address. Update base URL
      var urlAddr = formatAddressForUrl(successfulAddress);
      this.address = successfulAddress;
      this._baseUrlHttps = 'https://' + urlAddr + ':' + this.httpsPort;
      this._baseUrlHttp = 'http://' + urlAddr + ':' + this.httpPort;

      // Poll for updated mac address only on first successful server info poll
      if (this.paired && this._pollCount === 0) {
        updateMacAddress(this);
      }

      // Poll for the app list every 10 successful server info polls
      // Not including the first one to avoid PCs taking a while to show as online initially
      if (this.paired && this._pollCount++ % 10 === 1) {
        var polledHost = this;
        this.getAppListWithCacheFlush().then(function(appList) {
          if (typeof window !== 'undefined' && typeof window.onHostAppListRefreshed === 'function') {
            window.onHostAppListRefreshed(polledHost, appList);
          }
        }).catch(function() {});
      }

      this._consecutivePollFailures = 0;
      this.online = true;

      // Call all pending completion callbacks
      var completion;
      while ((completion = this._pollCompletionCallbacks.pop())) {
        completion(this);
      }
    }.bind(this), function() {
      if (++this._consecutivePollFailures >= 2) {
        this.online = false;
        this._memCachedApplist = null;
      }

      // Call all pending completion callbacks
      var completion;
      while ((completion = this._pollCompletionCallbacks.pop())) {
        completion(this);
      }
    }.bind(this));
  },

  // Initially pings the server to try and figure out if it's routable by any means
  selectServerAddress: function(onSuccess, onFailure) {
    // Build a deduplicated, validated list of candidate addresses to try in order.
    var seen = {};
    var candidates = [];

    var addCandidate = function(addr) {
      if (addr && !seen[addr]) { // skip empty strings AND duplicates
        // Skip localhost addresses (127.0.0.1, ::1, etc.) as they're not routable from the client
        if (addr === '127.0.0.1' || addr === '::1' || addr.startsWith('127.') || addr === 'localhost') {
          return;
        }
        seen[addr] = true;
        candidates.push(addr);
      }
    };

    addCandidate(this.address);
    // Only append '.local' if the hostname doesn't already end with it
    var localSuffix = this.hostname.endsWith('.local') ? this.hostname : this.hostname + '.local';
    addCandidate(localSuffix);
    addCandidate(this.localAddress);
    addCandidate(this.externalIP);
    addCandidate(this.userEnteredAddress);

    var tryNext = function(index) {
      if (index >= candidates.length) {
        console.error('%c[utils.js, selectServerAddress]', 'color: gray;', 'Error: Failed to contact the ' + this.hostname + '!', this);
        onFailure();
        return;
      }
      var addr = candidates[index];
      this.refreshServerInfoAtAddress(addr).then(function() {
        onSuccess(addr);
      }.bind(this), function() {
        tryNext.call(this, index + 1);
      }.bind(this));
    }.bind(this);

    tryNext(0);
  },

  toString: function() {
    var string = '';
    string += 'host name: ' + this.hostname + '\r\n';
    string += 'host address: ' + this.address + '\r\n';
    string += 'local address: ' + this.localAddress + '\r\n';
    string += 'external IP: ' + this.externalIP + '\r\n';
    string += 'mac address: ' + this.macAddress + '\r\n';
    string += 'https port: ' + this.httpsPort + '\r\n';
    string += 'http port: ' + this.httpPort + '\r\n';
    string += 'external port: ' + this.externalPort + '\r\n';
    string += 'client UID: ' + this.clientUid + '\r\n';
    string += 'server UID: ' + this.serverUid + '\r\n';
    string += 'is paired: ' + this.paired + '\r\n';
    string += 'is online: ' + this.online + '\r\n';
    string += 'number of apps: ' + this.numofapps + '\r\n';
    string += 'current game: ' + this.currentGame + '\r\n';
    string += 'app version: ' + this.appVersion + '\r\n';
    string += 'gfe version: ' + this.gfeVersion + '\r\n';
    string += 'server major version: ' + this.serverMajorVersion + '\r\n';
    string += 'server state: ' + this.serverState + '\r\n';
    string += 'nvidia server software: ' + this.isNvidiaServerSoftware + '\r\n';
    string += 'gpu type: ' + this.gputype + '\r\n';
    string += 'supported display modes: ' + '\r\n';

    for (var displayMode in this.supportedDisplayModes) {
      string += '\t' + displayMode + ': ' + this.supportedDisplayModes[displayMode] + '\r\n';
    }

    return string;
  },

  _parseServerInfo: function(xmlStr) {
    var $xml = this._parseXML(xmlStr);
    var $root = $xml.find('root');

    if ($root.attr('status_code') != 200) {
      return false;
    }

    var parsedUid = $root.find('uniqueid').text().trim();
    if (!isValidServerUid(parsedUid)) {
      console.warn('%c[utils.js, _parseServerInfo]', 'color: gray;', 'Warning: Rejected invalid server uniqueid.');
      return false;
    }

    if (this.serverUid != parsedUid && this.serverUid != '') {
      // If we received a UUID that isn't the one we expected, fail
      return false;
    }

    // Retrieve the hostname and handle name validation
    var serverName = $root.find('hostname').text().trim();
    if (serverName != '') {
      this.hostname = serverName.slice(0, 128);
    } else {
      this.hostname = 'UNKNOWN';
    }

    // UUID is mandatory to determine which machine is responding
    this.serverUid = parsedUid;
    console.log('%c[utils.js, _parseServerInfo]', 'color: gray;', 'Parsed server info for ' + this.hostname + ' (' + this.serverUid + ')');

    // Retrieve the local IP address and MAC address of the host
    var parsedLocalIp = $root.find('LocalIP').text().trim();
    if (isSafeHostAddress(parsedLocalIp)) {
      this.localAddress = parsedLocalIp;
    } else if (!parsedLocalIp) {
      this.localAddress = '';
    }

    // Retrieve the MAC address of the host (required for Wake-on-LAN); ignore all-zero placeholders from HTTP responses
    var macAddr = $root.find('mac').text().trim();
    if (macAddr && macAddr !== '00:00:00:00:00:00') {
      this.macAddress = macAddr;
    }

    // This is an extension which is not present in GFE. It is present for Sunshine to be able
    // to support dynamic HTTP WAN ports without requiring the user to manually enter the port.
    var parsedExternalPort = parseValidPort($root.find('ExternalPort').text());
    if (parsedExternalPort) {
      this.externalPort = parsedExternalPort;
    }
    var parsedHttpsPort = parseValidPort($root.find('HttpsPort').text());
    if (parsedHttpsPort) {
      this.httpsPort = parsedHttpsPort;
    }

    // This is not present in newer GFE versions
    var externIP = $root.find('ExternalIP').text().trim();
    if (externIP && isSafeHostAddress(externIP)) {
      // Don't overwrite the external IP we found via STUN
      this.externalIP = externIP;
    }

    // These are present in all supported GFE versions
    this.paired = $root.find('PairStatus').text().trim() == 1;
    this.appVersion = $root.find('appversion').text().trim();
    this.serverMajorVersion = parseServerMajorVersion(this.appVersion);

    // This wasn't present on old GFE versions
    this.serverCodecModeSupport = parseInt($root.find('ServerCodecModeSupport').text().trim(), 10);

    try {
      // These aren't critical for functionality, and don't necessarily exist in older GFE versions
      this.gfeVersion = $root.find('GfeVersion').text().trim();
      this.gputype = $root.find('gputype').text().trim();
      this.numofapps = $root.find('numofapps').text().trim();
      // Now for the hard part: parsing the supported streaming
      $root.find('DisplayMode').each(function(index, value) { // For each resolution: FPS object
        var yres = parseInt($(value).find('Height').text());
        var xres = parseInt($(value).find('Width').text());
        var fps = parseInt($(value).find('RefreshRate').text());
        if (!this.supportedDisplayModes[yres + ':' + xres]) {
          this.supportedDisplayModes[yres + ':' + xres] = [];
        }
        if (!this.supportedDisplayModes[yres + ':' + xres].includes(fps)) {
          this.supportedDisplayModes[yres + ':' + xres].push(fps);
        }
      }.bind(this));
    } catch (err) {
      // We don't need this data, so no error handling necessary
    }

    var serverStatus = $root.find('state').text().trim();
    if (serverStatus) {
      this.serverState = serverStatus;
      // Detect GFE by its historical "MJOLNIR" codename, which was never used by any third-party server
      this.isNvidiaServerSoftware = serverStatus.includes('MJOLNIR');
    }

    // GFE 2.8 started keeping current game set to the last game played. As a result, it no longer
    // has the semantics that its name would indicate. To contain the effects of this change as much
    // as possible, we'll force the current game to zero if the server isn't in a streaming session.
    if (serverStatus.endsWith('_SERVER_BUSY')) {
      this.currentGame = parseInt($root.find('currentgame').text().trim(), 10);
      this.currentGameUuid = $root.find('currentgameuuid').text().trim();
    } else {
      this.currentGame = 0;
      this.currentGameUuid = '';
    }

    // Optional Vibepollo / Apollo server capabilities
    var hwMetricsVer = parseInt($root.find('HardwareMetricsVersion').text().trim(), 10);
    this.hardwareMetricsVersion = isNaN(hwMetricsVer) ? 0 : hwMetricsVer;

    var powerVer = parseInt($root.find('PowerActionVersion').text().trim(), 10);
    this.powerActionVersion = isNaN(powerVer) ? 0 : powerVer;
    this.sleepSupported = $root.find('SleepSupported').text().trim() === '1';
    this.sleepAllowed = $root.find('SleepAllowed').text().trim() === '1';

    var parseBoolTag = function(tagName) {
      var val = $root.find(tagName).text().trim().toLowerCase();
      return val === '1' || val === 'true';
    };
    this.virtualDisplayCapable = parseBoolTag('VirtualDisplayCapable');
    this.virtualDisplayDriverReady = parseBoolTag('VirtualDisplayDriverReady');
    this.virtualDisplayHdrCapable = parseBoolTag('VirtualDisplayHDRCapable');

    return true;
  },

  getAppById: function(appId) {
    return this.getAppList().then(function(list) {
      var retApp = null;

      list.some(function(app) {
        if (app.id == appId) {
          retApp = app;
          return true;
        }
        return false;
      });

      return retApp;
    });
  },

  getAppByUuid: function(appUuid) {
    if (!appUuid) {
      return Promise.resolve(null);
    }
    return this.getAppList().then(function(list) {
      var retApp = null;
      list.some(function(app) {
        if (app.uuid && app.uuid === appUuid) {
          retApp = app;
          return true;
        }
        return false;
      });
      return retApp;
    });
  },

  getAppByName: function(appName) {
    return this.getAppList().then(function(list) {
      var retApp = null;

      list.some(function(app) {
        if (app.title == appName) {
          retApp = app;
          return true;
        }
        return false;
      });

      return retApp;
    });
  },

  getAppListWithCacheFlush: function() {
    return sendMessage('openUrl', [
      this._baseUrlHttps + '/applist?' + this._buildUidStr(), this.ppkstr, false, 10000
    ]).then(function(ret) {
      var $xml = this._parseXML(ret);
      var $root = $xml.find('root');

      if ($root.attr('status_code') != 200) {
        // TODO: Bubble up an error here
        console.error('%c[utils.js, getAppListWithCacheFlush]', 'color: gray;', 'Error: Failed to request app list: ', $root.attr('status_code'));
        return [];
      }

      var rootElement = $xml.find('root')[0];
      var appElements = rootElement ? rootElement.getElementsByTagName('App') : [];
      var appList = [];

      for (var i = 0, len = appElements.length; i < len; i++) {
        var idNode = appElements[i].getElementsByTagName('ID')[0];
        var titleNode = appElements[i].getElementsByTagName('AppTitle')[0];
        var idText = idNode && idNode.textContent ? idNode.textContent.trim() : '';
        var parsedId = /^-?\d+$/.test(idText) ? parseInt(idText, 10) : NaN;
        var parsedTitle = titleNode && titleNode.textContent ? titleNode.textContent.trim() : '';
        if (!titleNode || !Number.isSafeInteger(parsedId)) {
          console.warn('%c[utils.js, getAppListWithCacheFlush]', 'color: gray;', 'Warning: Skipping malformed app list entry at index ' + i);
          continue;
        }
        var uuidNode = appElements[i].getElementsByTagName('UUID')[0];
        var uuid = uuidNode && uuidNode.textContent ? uuidNode.textContent.trim() : '';
        var entry = {
          id: parsedId,
          title: parsedTitle,
        };
        if (uuid) {
          entry.uuid = uuid;
        }
        appList.push(entry);
      }

      this._memCachedApplist = appList;
      console.log('%c[utils.js, getAppListWithCacheFlush]', 'color: gray;', 'App list requested successfully.');

      return appList;
    }.bind(this));
  },

  getAppList: function() {
    if (this._memCachedApplist) {
      return new Promise(function(resolve, reject) {
        console.log('%c[utils.js, getAppList]', 'color: gray;', 'Returning memory-cached apps list.');
        resolve(this._memCachedApplist);
        return;
      }.bind(this));
    }

    return this.getAppListWithCacheFlush();
  },

  getBoxArtDirName: function() {
    return sanitizeBoxArtDirName(this.hostname, this.serverUid);
  },

  getPreviewImageFileName: function(appId) {
    var owner = String(this.serverUid || this.hostname || 'unknown')
      .replace(/[^A-Za-z0-9._-]/g, '_')
      .replace(/\.\.+/g, '_');
    return 'preview-' + owner + '-' + appId + '.jpg';
  },

  // Returns the original PNG box art based on the the given app Id and generates an optimized JPEG preview when Smart Hub Preview is supported.
  // The original PNG box art is stored in private storage, while the optimized JPEG preview is generated and stored asynchronously,
  // in the public documents directory so that the Smart Hub Preview background service process can access it directly.
  getBoxArt: function(appId, isSmartHubSupported, isStale) {
    boxArtStats.requested += 1;
    return new Promise(function(resolve, reject) {
      var boxArtDir = 'wgt-private/' + this.getBoxArtDirName();
      var boxArtFileName = 'boxart-' + appId + '.png';
      var self = this;
      var previewFileName = this.getPreviewImageFileName(appId);
      var thumbnailFileName = 'boxart-' + appId + '-thumb.jpg';

      var queuePreview = function(dataUrl, source) {
        var scheduledEpoch = boxArtInvalidationEpoch;
        var previewPromise = new Promise(function(resolvePreview) {
          var run = function() {
            if (scheduledEpoch !== boxArtInvalidationEpoch) {
              resolvePreview();
              return;
            }
            self.generatePreviewImage(dataUrl, appId).then(function(previewDataUrl) {
              if (previewDataUrl && scheduledEpoch === boxArtInvalidationEpoch) {
                self.savePreviewImage(appId, previewDataUrl);
              }
              resolvePreview();
            }, function(error) {
              console.warn('%c[utils.js, getBoxArt]', 'color: gray;',
                'Warning: Failed to generate Smart Hub Preview box art from ' + source +
                ' for app ID ' + appId + ': ' + error);
              resolvePreview();
            });
          };
          if (typeof requestIdleCallback === 'function') {
            requestIdleCallback(run, { timeout: 2000 });
          } else if (typeof setTimeout === 'function') {
            setTimeout(run, 0);
          } else {
            run();
          }
        });
        if (!window.previewPromises) window.previewPromises = [];
        window.previewPromises.push(previewPromise);
      };

      // The smaller copy that the list shows: read from the storage if it is there
      var readThumbnail = function() {
        try {
          var handle = tizen.filesystem.openFile(boxArtDir + '/' + thumbnailFileName, 'r');
          var thumbnailBlob = handle.readBlob();
          handle.close();
          return thumbnailBlob && thumbnailBlob.size > 0 ? thumbnailBlob : null;
        } catch (error) {
          return null;
        }
      };

      var hasPreview = function() {
        try {
          tizen.filesystem.openFile('documents/' + previewFileName, 'r').close();
          return true;
        } catch (error) {
          return false;
        }
      };

      // Hands the list the smaller copy of a box art. The copy is stored only when it was made from an original that was checked
      // (read from the storage, past the test of the default art): a default art that was just fetched is fetched again later
      var deliver = function(originalBlob, originalDataUrl, storeThumbnail) {
        shrinkBoxArt(originalBlob).then(function(thumbnail) {
          if (storeThumbnail) {
            try {
              var thumbnailHandle = tizen.filesystem.openFile(boxArtDir + '/' + thumbnailFileName, 'w');
              thumbnailHandle.writeData(thumbnail.bytes);
              thumbnailHandle.close();
            } catch (error) {
              console.warn('%c[utils.js, getBoxArt]', 'color: gray;', 'Warning: Failed to store the smaller box art for app ID ' + appId + ': ' + error.message);
            }
          }
          resolve(thumbnail.url || thumbnail.dataUrl);
        }, function(error) {
          console.warn('%c[utils.js, getBoxArt]', 'color: gray;', 'Warning: Failed to make a smaller box art for app ID ' + appId + ', using the original: ' + (error && error.message));
          var fallbackUrl = createBoxArtObjectUrl(originalBlob, 'image/png');
          if (fallbackUrl) {
            resolve(fallbackUrl);
          } else if (originalDataUrl) {
            resolve(originalDataUrl);
          } else {
            var reader = new FileReader();
            reader.onload = function() { resolve(reader.result); };
            reader.onerror = function() { reject(reader.error || new Error('Failed to decode box art')); };
            reader.readAsDataURL(new Blob([originalBlob], { type: 'image/png' }));
          }
        });
      };

      var fetchBoxArt = function() {
        var stats = boxArtStats;
        var requestedAt = boxArtNow();
        var startedAt = requestedAt;
        return boxArtDownloads.run(function() {
          startedAt = boxArtNow();
          var waited = startedAt - requestedAt;
          stats.slotWaits += 1;
          stats.slotWaitMsTotal += waited;
          stats.slotWaitMsMax = Math.max(stats.slotWaitMsMax, waited);
          return sendMessage('openUrl', [
            self._baseUrlHttps + '/appasset?' + self._buildUidStr() + '&appid=' + appId + '&AssetType=2&AssetIdx=0', self.ppkstr, true, 10000
          ]);
        }, isStale).then(function(boxArtBuffer) {
          var took = boxArtNow() - startedAt;
          stats.downloaded += 1;
          stats.downloadMsTotal += took;
          stats.downloadMsMax = Math.max(stats.downloadMsMax, took);
          var blob = new Blob([boxArtBuffer], { type: 'image/png' });
          console.log('%c[utils.js, getBoxArt]', 'color: gray;', 'Returning network-fetched box art: ', appId);
          try {
            tizen.filesystem.createDirectory(boxArtDir, true);
            var fileHandleWrite = tizen.filesystem.openFile(boxArtDir + '/' + boxArtFileName, 'w');
            fileHandleWrite.writeData(boxArtBuffer);
            fileHandleWrite.close();
            console.log('%c[utils.js, getBoxArt]', 'color: gray;', 'Saved original PNG box art: ' + boxArtFileName);
          } catch (error) {
            console.error('%c[utils.js, getBoxArt]', 'color: gray;', 'Error: Failed to cache original box art in ' + boxArtDir + ' for app ID ' + appId + ': ' + error.message);
          }
          if (!isSmartHubSupported && canCreateBoxArtObjectUrl()) {
            deliver(blob, null, false);
            return;
          }
          var reader = new FileReader();
          reader.onload = function() {
            var dataUrl = reader.result;
            if (isSmartHubSupported) queuePreview(dataUrl, 'network');
            deliver(blob, dataUrl, false);
          };
          reader.onerror = function() {
            reject(reader.error || new Error('Failed to decode network box art'));
          };
          reader.readAsDataURL(blob);
        }, function(error) {
          if (error && error.code === 'STALE_OPERATION') {
            stats.dropped += 1;
          } else {
            stats.failed += 1;
          }
          console.error('%c[utils.js, getBoxArt]', 'color: gray;', 'Error: Failed to retrieve original box art from network: ', error);
          reject(error);
        });
      };

      var processCachedBoxArt = function(fileContentInBlob) {
        boxArtStats.cached += 1;
        console.log('%c[utils.js, getBoxArt]', 'color: gray;', 'Returning storage-cached box art: ', appId);
        var needsPreview = false;
        if (isSmartHubSupported) {
          try {
            var previewFileHandle = tizen.filesystem.openFile('documents/' + previewFileName, 'r');
            previewFileHandle.close();
            console.log('%c[utils.js, getBoxArt]', 'color: gray;', 'Smart Hub Preview box art file already cached: ' + previewFileName);
          } catch (previewReadError) {
            needsPreview = true;
          }
        }
        if (!needsPreview && canCreateBoxArtObjectUrl()) {
          deliver(fileContentInBlob, null, true);
          return;
        }
        var reader = new FileReader();
        reader.onload = function() {
          var dataUrl = reader.result;
          if (needsPreview) {
            queuePreview(dataUrl, 'storage');
          }
          deliver(fileContentInBlob, dataUrl, true);
        };
        reader.onerror = function() {
          console.warn('%c[utils.js, getBoxArt]', 'color: gray;', 'Warning: Failed to decode cached box art. Fetching it again.');
          fetchBoxArt();
        };
        reader.readAsDataURL(new Blob([fileContentInBlob], { type: 'image/png' }));
      };

      var readOriginal = function() {
        try {
          var fileHandleRead = tizen.filesystem.openFile(boxArtDir + '/' + boxArtFileName, 'r');
          var fileContentInBlob = fileHandleRead.readBlob();
          fileHandleRead.close();
          if (!fileContentInBlob || fileContentInBlob.size === 0) {
            throw new Error('Cached box art is empty');
          }

          var sunshineDefaultBoxArtHash = 'd9164ebd069b5f735eb8efc557801778498da37f572ef70e3d35604739e6c613';
          // Sunshine's default placeholder is exactly 680 bytes; skip SHA-256 hashing on real cover art
          if (fileContentInBlob.size === SUNSHINE_DEFAULT_BOX_ART_BYTES &&
              window.crypto && window.crypto.subtle && window.crypto.subtle.digest) {
            var hashReader = new FileReader();
            hashReader.onload = function() {
              window.crypto.subtle.digest('SHA-256', hashReader.result).then(function(hashBuffer) {
                var hashHex = Array.from(new Uint8Array(hashBuffer)).map(function(byte) {
                  return byte.toString(16).padStart(2, '0');
                }).join('');
                if (hashHex !== sunshineDefaultBoxArtHash) {
                  processCachedBoxArt(fileContentInBlob);
                  return;
                }

                console.log('%c[utils.js, getBoxArt]', 'color: gray;', 'Detected Sunshine default box art. Fetching it again for app ID ' + appId);
                try {
                  tizen.filesystem.deleteFile(boxArtDir + '/' + boxArtFileName);
                } catch (deleteError) {
                  console.warn('%c[utils.js, getBoxArt]', 'color: gray;', 'Warning: Failed to delete cached default box art: ' + deleteError.message);
                }
                try {
                  tizen.filesystem.deleteFile(boxArtDir + '/' + thumbnailFileName);
                } catch (deleteThumbError) {
                  console.warn('%c[utils.js, getBoxArt]', 'color: gray;', 'Warning: Failed to delete cached default thumbnail: ' + deleteThumbError.message);
                }
                try {
                  tizen.filesystem.deleteFile('documents/' + previewFileName);
                } catch (deletePreviewError) {
                  console.warn('%c[utils.js, getBoxArt]', 'color: gray;', 'Warning: Failed to delete cached preview box art: ' + deletePreviewError.message);
                }
                fetchBoxArt();
              }, function(error) {
                console.warn('%c[utils.js, getBoxArt]', 'color: gray;', 'Warning: Failed to hash cached box art: ' + error.message);
                processCachedBoxArt(fileContentInBlob);
              });
            };
            hashReader.onerror = function() {
              processCachedBoxArt(fileContentInBlob);
            };
            hashReader.readAsArrayBuffer(fileContentInBlob);
          } else {
            processCachedBoxArt(fileContentInBlob);
          }
        } catch (readError) {
          console.warn('%c[utils.js, getBoxArt]', 'color: gray;', 'Warning: Could not read cached box art from internal storage!', readError.message);
          fetchBoxArt();
        }
      };

      // The smaller copy is enough, unless the preview of the Smart Hub is missing and has to be made from the original
      var thumbnailBlob = readThumbnail();
      if (thumbnailBlob && (!isSmartHubSupported || hasPreview())) {
        var thumbnailUrl = createBoxArtObjectUrl(thumbnailBlob, 'image/jpeg');
        if (thumbnailUrl) {
          boxArtStats.cached += 1;
          console.log('%c[utils.js, getBoxArt]', 'color: gray;', 'Returning storage-cached smaller box art: ', appId);
          resolve(thumbnailUrl);
          return;
        }
        var thumbnailReader = new FileReader();
        thumbnailReader.onload = function() {
          boxArtStats.cached += 1;
          console.log('%c[utils.js, getBoxArt]', 'color: gray;', 'Returning storage-cached smaller box art: ', appId);
          resolve(thumbnailReader.result);
        };
        thumbnailReader.onerror = function() {
          readOriginal();
        };
        thumbnailReader.readAsDataURL(new Blob([thumbnailBlob], { type: 'image/jpeg' }));
        return;
      }
      readOriginal();
    }.bind(this));
  },

  // Clears cached box art and preview images from local storage.
  // Removes the private box art directory and preview files from the public documents directory.
  clearBoxArt: function() {
    boxArtInvalidationEpoch += 1;
    return new Promise(function(resolve, reject) {
      var boxArtDir = 'wgt-private/' + this.getBoxArtDirName(); // Private storage directory for original box art
      var previewBoxArtDir = 'documents'; // Public storage directory so the background service can read it
      var previewFilePrefix = this.getPreviewImageFileName('').replace(/\.jpg$/, '');

      // Delete the original box art directory from private storage
      try {
        tizen.filesystem.deleteDirectory(boxArtDir, true);
        console.log('%c[utils.js, clearBoxArt]', 'color: gray;', 'Cleared original box art files from ' + boxArtDir);
      } catch (error) {
        // The directory may not exist if no original box art has been cached
        console.error('%c[utils.js, clearBoxArt]', 'color: gray;', 'Error: Failed to clear original box art files from ' + boxArtDir + ': ' + error.message);
      }

      // Delete the preview box art images from public storage
      try {
        // List the contents of the public documents directory before removing cached preview files.
        // Tizen 5.0+ listDirectory() returns an array of DOMString filenames.
        tizen.filesystem.listDirectory(previewBoxArtDir, function(files) {
          var deleteCount = 0;

          // Check each entry for a cached preview box art image
          if (files && files.length > 0) {
            // Iterate through all files in the public documents directory
            for (var i = 0; i < files.length; i++) {
              // Safely check if the directory entry is a valid string
              if (files[i] && typeof files[i] === 'string') {
                var filename = files[i];
                // Preview app IDs are host-local, so only delete this host's files.
                if (filename.startsWith(previewFilePrefix) && filename.endsWith('.jpg')) {
                  try {
                    // Delete the matching cached preview box art files from public storage
                    tizen.filesystem.deleteFile(previewBoxArtDir + '/' + filename);
                    deleteCount++;
                  } catch(error) {
                    console.warn('%c[utils.js, clearBoxArt]', 'color: gray;', 'Warning: Failed to delete cached preview box art file ' + filename + ': ' + error.message);
                  }
                }
              }
            }
          }
          console.log('%c[utils.js, clearBoxArt]', 'color: gray;', 'Cleared ' + deleteCount + ' cached preview box art files from ' + previewBoxArtDir);
          resolve();
        }.bind(this), function(error) {
          console.warn('%c[utils.js, clearBoxArt]', 'color: gray;', 'Warning: Could not list documents directory to clear cached preview box art files: ' + error.message);
          resolve();
        });
      } catch (error) {
        console.error('%c[utils.js, clearBoxArt]', 'color: gray;', 'Error: Failed to clear cached preview box art files: ' + error.message);
        reject(error);
      }
    }.bind(this));
  },

  // Generates a JPEG preview image from the original box art.
  // The image is progressively compressed and resized until it fits within the
  // maximum file size allowed for Smart Hub Preview, while preserving a minimum
  // image size for small source images.
  generatePreviewImage: function(dataUrl, appId) {
    return new Promise(function(resolve) {
      var MAX_FILE_SIZE = 350 * 1024;
      var MIN_QUALITY = 0.25;
      var QUALITY_STEP = 0.05;
      var SCALE_STEP = 0.9;
      var MIN_SCALE_WIDTH = 100;
      var MIN_SCALE_HEIGHT = 100;

      // Create an image element to decode the original box art
      var image = new Image();

      // Process the decoded image once it has finished loading
      image.onload = function() {
        try {
          // Get the source image dimensions
          var width = image.naturalWidth || image.width;
          var height = image.naturalHeight || image.height;

          // Ensure the image has valid dimensions before processing
          if (!width || !height) {
            console.error('%c[utils.js, generatePreviewImage]', 'color: gray;', 'Invalid image dimensions for app ID ' + appId);
            resolve(null);
            return;
          }

          // Create a canvas used to resize and convert the box art to JPEG
          var canvas = document.createElement('canvas');
          var context = canvas.getContext('2d');

          if (!context) {
            console.error('%c[utils.js, generatePreviewImage]', 'color: gray;', 'Unable to create canvas context for app ID ' + appId);
            resolve(null);
            return;
          }

          // Try progressively smaller images until the file size limit is met
          while (true) {
            canvas.width = width;
            canvas.height = height;

            // Draw the source box art at the current dimensions
            context.drawImage(image, 0, 0, width, height);

            // Try reducing JPEG quality before reducing the image dimensions
            var quality = 0.85;

            // Try progressively lower quality levels until the file size limit is met
            while (quality >= MIN_QUALITY) {
              var jpegDataUrl = canvas.toDataURL('image/jpeg', quality);
              var base64Data = jpegDataUrl.split(',')[1];
              var fileSize = Math.floor(base64Data.length * 3 / 4); // Base64 represents 3 bytes per 4 characters

              // Return the first image that meets the file size limit
              if (fileSize <= MAX_FILE_SIZE) {
                console.log('%c[utils.js, generatePreviewImage]', 'color: gray;', 'Created preview image for app ID ' +
                appId + ': ' + Math.round(fileSize / 1024) + ' KB (' + width + 'x' + height + ', quality ' + quality.toFixed(2) + ')');
                resolve(jpegDataUrl);
                return;
              }

              // Lower the JPEG quality before attempting to reduce the image dimensions
              quality -= QUALITY_STEP;
            }

            // Stop shrinking once the minimum scaling dimensions have been reached.
            // The current dimensions have already been tested at all supported
            // quality levels before exiting.
            if (width <= MIN_SCALE_WIDTH || height <= MIN_SCALE_HEIGHT) {
              break;
            }

            // Quality reduction was not enough, so reduce the dimensions and try again
            width = Math.round(width * SCALE_STEP);
            height = Math.round(height * SCALE_STEP);
          }

          console.error('%c[utils.js, generatePreviewImage]', 'color: gray;', 'Error: Unable to create preview image within the size limit for app ID ' + appId);
          resolve(null);
        } catch (error) {
          console.error('%c[utils.js, generatePreviewImage]', 'color: gray;', 'Error: Failed to generate preview image for app ID ' + appId + ': ' + error.message);
          resolve(null);
        }
      };

      // Handle failures when the original box art cannot be decoded
      image.onerror = function() {
        console.error('%c[utils.js, generatePreviewImage]', 'color: gray;', 'Error: Failed to decode box art for app ID ' + appId);
        resolve(null);
      };

      // Start loading the original box art from the provided data URL
      image.src = dataUrl;
    });
  },

  // Saves the generated JPEG preview image to the public documents directory.
  // The data URL is converted to binary data before being written to local storage.
  savePreviewImage: function(appId, previewDataUrl) {
    try {
      // Build the filename and path used by the local HTTP server
      var filename = this.getPreviewImageFileName(appId);
      var filePath = 'documents/' + filename;

      // Extract the Base64 payload from the data URL and convert it to binary data
      var base64Payload = previewDataUrl.split(',')[1];
      var binaryStr = atob(base64Payload);
      var bytes = new Uint8Array(binaryStr.length);

      // Convert the binary string into a byte array for the Tizen file API
      for (var i = 0; i < binaryStr.length; i++) {
        bytes[i] = binaryStr.charCodeAt(i);
      }

      // Open the preview file for writing
      var fileHandle = tizen.filesystem.openFile(filePath, 'w');

      try {
        // Write the JPEG data to local storage
        fileHandle.writeData(bytes);
      } finally {
        // Always close the file handle, even if writing fails
        fileHandle.close();
      }

      console.log('%c[utils.js, savePreviewImage]', 'color: gray;', 'Saved preview image: ' + filePath + ' (' + Math.round(bytes.length / 1024) + ' KB)');
      return true;
    } catch (error) {
      console.warn('%c[utils.js, savePreviewImage]', 'color: gray;', 'Warning: Failed to save preview image: ' + error.message);
      return false;
    }
  },

  _buildExtraLaunchParams: function(gamepadMask, options) {
    if (!options || typeof options !== 'object') {
      return '';
    }
    var extra = '';
    if (options.appUuid) {
      extra += '&appuuid=' + encodeURIComponent(String(options.appUuid));
    }
    if (options.psGamepadMask) {
      var psMask = (parseInt(options.psGamepadMask, 10) || 0) & (parseInt(gamepadMask, 10) || 0) & 0xFFFF;
      if (psMask > 0) {
        extra += '&psmap=' + psMask;
      }
    }
    if (options.virtualDisplay === 'on' || options.virtualDisplay === true || options.virtualDisplay === 1) {
      extra += '&virtualDisplay=1';
    } else if (options.virtualDisplay === 'off' || options.virtualDisplay === false || options.virtualDisplay === 0) {
      extra += '&virtualDisplay=0';
    }
    var scaleFactor = parseInt(options.scaleFactor, 10);
    if (!isNaN(scaleFactor) && scaleFactor >= 100 && scaleFactor <= 500 && scaleFactor !== 100) {
      extra += '&scaleFactor=' + scaleFactor;
    }
    if (options.continuousAudio) {
      extra += '&continuousAudio=1';
    }
    if (options.gcPersist) {
      extra += '&gcpersist=1';
    }
    return extra;
  },

  launchApp: function(appId, mode, sops, rikey, rikeyid, enableHdr, localAudio, surroundAudioInfo, gamepadMask, options) {
    return sendMessage('openUrl', [
      this._baseUrlHttps + '/launch?' + this._buildUidStr() + '&appid=' + appId + '&mode=' + mode +
      '&additionalStates=1&sops=' + sops + '&rikey=' + rikey + '&rikeyid=' + rikeyid + '&hdrMode=' + enableHdr +
      '&localAudioPlayMode=' + localAudio + '&surroundAudioInfo=' + surroundAudioInfo +
      '&remoteControllersBitmap=' + gamepadMask + '&gcmap=' + gamepadMask +
      this._buildExtraLaunchParams(gamepadMask, options), this.ppkstr, false, 15000
    ]);
  },

  resumeApp: function(mode, sops, rikey, rikeyid, enableHdr, localAudio, surroundAudioInfo, gamepadMask, options) {
    return sendMessage('openUrl', [
      this._baseUrlHttps + '/resume?' + this._buildUidStr() + '&mode=' + mode +
      '&additionalStates=1&sops=' + sops + '&rikey=' + rikey + '&rikeyid=' + rikeyid + '&hdrMode=' + enableHdr +
      '&localAudioPlayMode=' + localAudio + '&surroundAudioInfo=' + surroundAudioInfo +
      '&remoteControllersBitmap=' + gamepadMask + '&gcmap=' + gamepadMask +
      this._buildExtraLaunchParams(gamepadMask, options), this.ppkstr, false, 15000
    ]);
  },

  getAbrCapabilities: function() {
    return sendMessage('openUrl', [
      this._baseUrlHttps + '/api/abr/capabilities?' + this._buildUidStr(), this.ppkstr, false, 4000
    ]).then(function(ret) {
      var parsed = JSON.parse(String(ret));
      var features = Array.isArray(parsed && parsed.features) ? parsed.features : [];
      return {
        supported: Boolean(parsed && parsed.supported),
        version: Number(parsed && parsed.version) || 0,
        features: features,
        runtimeBitrate: features.indexOf('runtime_bitrate') >= 0
      };
    });
  },

  setBitrate: function(bitrateKbps) {
    var requested = Math.round(Number(bitrateKbps));
    if (!isFinite(requested) || requested <= 0) {
      return Promise.reject(new Error('Invalid bitrate'));
    }
    return sendMessage('openUrl', [
      this._baseUrlHttps + '/bitrate?' + this._buildUidStr() + '&bitrate=' + requested, this.ppkstr, false, 5000
    ]).then(function(ret) {
      var $xml = this._parseXML(ret);
      var $root = $xml.find('root');
      var statusCode = parseInt($root.attr('status_code'), 10);
      var statusMessage = $root.attr('status_message') || '';
      var appliedKbps = parseInt($root.find('bitrate').text().trim(), 10);
      if (statusCode !== 200) {
        var err = new Error(statusMessage || ('Bitrate change rejected (' + statusCode + ')'));
        err.statusCode = statusCode;
        throw err;
      }
      return {
        statusCode: statusCode,
        appliedKbps: isNaN(appliedKbps) ? requested : appliedKbps
      };
    }.bind(this));
  },

  getPowerActionCapabilities: function() {
    return sendMessage('openUrl', [
      this._baseUrlHttps + '/power-actions/v1?' + this._buildUidStr(), this.ppkstr, false, 5000
    ]).then(function(ret) {
      var $xml = this._parseXML(ret);
      var $root = $xml.find('root');
      return {
        statusCode: parseInt($root.attr('status_code'), 10) || 0,
        statusMessage: $root.attr('status_message') || '',
        supported: $root.find('SleepSupported').text().trim() === '1',
        allowed: $root.find('SleepAllowed').text().trim() === '1',
        available: $root.find('SleepAvailable').text().trim() === '1',
        token: $root.find('SleepToken').text().trim()
      };
    }.bind(this));
  },

  sleepHost: function() {
    var self = this;
    return this.getPowerActionCapabilities().then(function(caps) {
      if (!caps.supported) {
        return { ok: false, statusCode: 501, message: caps.statusMessage || 'Native sleep control is unavailable on this host' };
      }
      if (!caps.allowed) {
        return { ok: false, statusCode: 403, message: caps.statusMessage || 'Sleep control is disabled for this paired client' };
      }
      if (!caps.available || !caps.token) {
        return { ok: false, statusCode: 409, message: caps.statusMessage || 'End all applications and sessions before requesting sleep' };
      }
      var sleepUrl = self._baseUrlHttps + '/power-actions/v1/sleep?token=' + encodeURIComponent(caps.token);
      return sendMessage('postUrl', [sleepUrl, self.ppkstr, 5000]).then(function(ret) {
        var $xml = self._parseXML(ret);
        var $root = $xml.find('root');
        var statusCode = parseInt($root.attr('status_code'), 10) || 0;
        var statusMessage = $root.attr('status_message') || '';
        var accepted = statusCode === 202 || $root.find('SleepAccepted').text().trim() === '1';
        return {
          ok: accepted,
          statusCode: statusCode,
          message: statusMessage
        };
      });
    });
  },

  getHardwareMetrics: function() {
    return sendMessage('openUrl', [
      this._baseUrlHttps + '/api/hardware-metrics?' + this._buildUidStr(), this.ppkstr, false, 3000
    ]).then(function(ret) {
      return JSON.parse(String(ret));
    });
  },

  quitApp: function() {
    // Refresh server info after quitting because it may silently fail if the session belongs to a different client
    return sendMessage('openUrl', [
      this._baseUrlHttps + '/cancel?' + this._buildUidStr(), this.ppkstr, false, 15000
    ]).then(() => this.refreshServerInfo());
    // TODO: We should probably bubble this up to our caller.
  },

  updateExternalAddressIP4: function() {
    console.log('%c[utils.js, updateExternalAddressIP4]', 'color: gray;', 'Looking for the external IPv4 address of ' + this.hostname + '...');
    return sendMessage('STUN', []).then(function(addr) {
      if (addr) {
        this.externalIP = addr;
        console.log('%c[utils.js, updateExternalAddressIP4]', 'color: gray;', 'External IPv4 address of ' + this.hostname + ' is ' + this.externalIP);
      } else {
        console.error('%c[utils.js, updateExternalAddressIP4]', 'color: gray;', 'Error: External IPv4 address lookup failed!');
      }
    }.bind(this))
  },

  cancelPairingRequest: function() {
    this._pairingGeneration++;
    var request = this._pairingRequest;
    this._pairingRequest = null;
    return cancelAsyncRequest(request);
  },

  pair: function(randomNumber) {
    this.cancelPairingRequest();
    var generation = this._pairingGeneration;
    var ensureCurrent = function() {
      if (generation !== this._pairingGeneration) {
        throw new Error('Pairing cancelled');
      }
    }.bind(this);
    return this.refreshServerInfo().then(function() {
      ensureCurrent();
      if (this.paired && this.ppkstr) {
        return true;
      }
      var nativePairingRequest = sendMessage('pair', [
        this.serverMajorVersion.toString(), this.address, this.httpPort, randomNumber, this.getUid()
      ]);
      this._pairingRequest = nativePairingRequest;

      var pairingFlow = nativePairingRequest.then(function(ppkstr) {
        ensureCurrent();
        var challengeRequest = sendMessage('openUrl', [
          this._baseUrlHttps + '/pair?uniqueid=' + this.getUid() + '&devicename=roth&updateState=1&phrase=pairchallenge', ppkstr, false, 0
        ]);
        this._pairingRequest = challengeRequest;
        return challengeRequest.then(function(ret) {
          ensureCurrent();
          var xml = this._parseXML(ret);
          var pairedNode = xml.find('paired');
          var pairedValue = pairedNode && typeof pairedNode.text === 'function'
            ? String(pairedNode.text()).trim()
            : (pairedNode && typeof pairedNode.html === 'function' ? String(pairedNode.html()).trim() : '');
          if (pairedValue !== '1') {
            throw new Error('Host rejected pairing');
          }
          this.ppkstr = ppkstr;
          this.paired = true;
          return true;
        }.bind(this));
      }.bind(this));

      return pairingFlow.then(function(result) {
        if (generation === this._pairingGeneration) this._pairingRequest = null;
        return result;
      }.bind(this), function(error) {
        if (generation === this._pairingGeneration) this._pairingRequest = null;
        throw error;
      }.bind(this));
    }.bind(this));
  },

  sendWOL: function() {
    return sendMessage('wakeOnLan', [this.macAddress]);
  },

  _buildUidStr: function() {
    return 'uniqueid=' + this.getUid() + '&uuid=' + guuid();
  },

  _parseXML: function(xmlData) {
    return $($.parseXML(xmlData.toString()));
  },
};
