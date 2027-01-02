/**
 * Samsung Smart Hub Preview Background Service for Moonlight
 *
 * This Tizen service runs in the background and receives preview data
 * from the main application via message ports, then sets it using
 * the Samsung webapis.preview API.
 *
 * The webapis.preview API is only accessible from within a Tizen service,
 * not from the main web application context.
 *
 * It also runs a lightweight local HTTP server to serve box art images
 * to the Smart Hub Preview renderer, bypassing strict cross-process file sandboxes.
 */
/* global tizen, webapis, module */

var packageId = tizen.application.getCurrentApplication().appInfo.packageId;
var applicationId = packageId + '.MoonlightWasm';
var remoteMessagePort;

var fs = null;
try {
  fs = require('fs');
} catch (e) {
  console.error('%c[service.js]', 'color: gray;', '[SmartHub Service] fs module is not available: ' + e.message);
}

var http = null;
try {
  http = require('http');
} catch (e) {
  console.error('%c[service.js]', 'color: gray;', '[SmartHub Service] http module is not available: ' + e.message);
}

// The only routes the box art server answers: a plain preview file name (e.g. '/preview-<owner>-<appId>.jpg').
// The server listens on every network interface of the TV, so any other route (a '..' segment, a further slash,
// a percent-encoded character, an absolute path or another extension) gets a 404 without touching the file system,
// and a file path is only ever built from the file name this pattern captures.
var PREVIEW_ROUTE_PATTERN = /^\/(preview-(?!.*\.\.)[A-Za-z0-9._-]+\.jpg)$/;
var tvIp = '127.0.0.1';
var localServer = null;
var routeMap = {};
var LOG_ROUTE_MAX_LENGTH = 80;
var REJECTED_LOG_LINES_PER_MINUTE = 5;
var SERVED_LOG_LINES_PER_MINUTE = 60;
var LOG_LIMIT_WINDOW_MS = 60000;

/**
 * Sends a message to the main application and logs it.
 * Service logs are not easily visible, so we relay messages back to the app.
 *
 * @param {string} value - Message to send and log
 */
function logAndSend(value) {
  console.log('%c[service.js, logAndSend]', 'color: gray;', '[SmartHub Service] ' + value);
  sendMessage(value);
}

/**
 * Sends a message to the remote message port (main application).
 *
 * @param {string} value - Message value to send
 * @param {string} [key] - Message key (defaults to "KEY")
 */
function sendMessage(value, key) {
  key = key || 'KEY';
  if (remoteMessagePort === undefined) {
    try {
      remoteMessagePort = tizen.messageport.requestRemoteMessagePort(applicationId, packageId);
    } catch (e) {
      console.error('%c[service.js, sendMessage]', 'color: gray;', '[SmartHub Service] Could not get remote message port: ' + e.message);
      return;
    }
  }
  if (remoteMessagePort) {
    try {
      remoteMessagePort.sendMessage([{key: key, value: value}]);
    } catch (e) {
      console.error('%c[service.js, sendMessage]', 'color: gray;', '[SmartHub Service] Error sending message: ' + e.message);
    }
  }
}

function shortenRoute(route) {
  var text = String(route);
  return text.length > LOG_ROUTE_MAX_LENGTH
    ? text.substring(0, LOG_ROUTE_MAX_LENGTH) + '... (' + text.length + ' characters)'
    : text;
}

function createLimitedLog(maxLines) {
  var windowStart = 0;
  var lines = 0;
  var skipped = 0;
  return function(value) {
    var now = Date.now();
    if (now - windowStart >= LOG_LIMIT_WINDOW_MS || now < windowStart) {
      windowStart = now;
      lines = 0;
    }
    if (lines >= maxLines) {
      skipped++;
      return;
    }
    lines++;
    if (skipped > 0) {
      var skippedCount = skipped;
      skipped = 0;
      logAndSend(value + ' (+' + skippedCount + ' similar lines omitted)');
    } else {
      logAndSend(value);
    }
  };
}

var logRejectedRequest = createLimitedLog(REJECTED_LOG_LINES_PER_MINUTE);
var logServedRequest = createLimitedLog(SERVED_LOG_LINES_PER_MINUTE);

/**
 * Checks whether a mapped file path has the exact preview file name of its route and contains no traversal segments.
 *
 * @param {string} route - Route already validated against PREVIEW_ROUTE_PATTERN
 * @param {string} filePath - Local path provided by the preview tile
 * @return {boolean}
 */
function isPreviewFileOfRoute(route, filePath) {
  if (typeof filePath !== 'string' || filePath.indexOf('..') !== -1 || filePath.indexOf('\\') !== -1) {
    return false;
  }
  return filePath.substring(filePath.lastIndexOf('/') + 1) === route.substring(1);
}

/**
 * Processes incoming app control data to extract and set preview data.
 */
function startLocalServer() {
  if (!http) {
    logAndSend('startLocalServer aborted: http module is not available');
    return;
  }
  if (!fs) {
    logAndSend('startLocalServer aborted: fs module is not available');
    return;
  }
  if (localServer) {
    logAndSend('Local HTTP server is already running on http://' + tvIp + ':8888');
    return;
  }

  localServer = http.createServer(function (req, res) {
    var route = require('url').parse(req.url).pathname; // Strip query string for cache-busting
    var routeMatch = PREVIEW_ROUTE_PATTERN.exec(route || '');
    if (!routeMatch) {
      logRejectedRequest('Rejected request for invalid preview route: ' + shortenRoute(route));
      res.writeHead(404);
      res.end();
      return;
    }
    var fileName = routeMatch[1];
    if (Object.prototype.hasOwnProperty.call(routeMap, route)) {
      var imagePath = routeMap[route];
      try {
        var binaryData = fs.readFileSync(imagePath);
        res.writeHead(200, {
          'Content-Type': 'image/jpeg',
          'Content-Length': binaryData.length,
          'Cache-Control': 'no-store, no-cache, must-revalidate'
        });
        res.end(binaryData);
        logServedRequest('Successfully served binary image for ' + shortenRoute(route) + ' | Size: ' + Math.round(binaryData.length / 1024) + ' KB');
      } catch (err) {
        logRejectedRequest('Error reading binary image file for ' + shortenRoute(route) + ': ' + err.message);
        res.writeHead(404);
        res.end();
      }
    } else {
      // Fallback for TV reboots when memory routeMap is empty. The path is built from the validated file name only.
      var fallbackPaths = [
        '/opt/usr/home/owner/content/Documents/' + fileName,
        '/home/owner/content/Documents/' + fileName
      ];

      for (var i = 0; i < fallbackPaths.length; i++) {
        try {
          var fallbackData = fs.readFileSync(fallbackPaths[i]);
          res.writeHead(200, {
            'Content-Type': 'image/jpeg',
            'Content-Length': fallbackData.length,
            'Cache-Control': 'no-store, no-cache, must-revalidate'
          });
          res.end(fallbackData);
          logServedRequest('Successfully served fallback binary image from ' + shortenRoute(fallbackPaths[i]));
          return; // Exit on success
        } catch (fallbackErr) {
          // Ignore error and try the next path
        }
      }

      logRejectedRequest('Route not found in routeMap or fallbacks for: ' + shortenRoute(route));
      res.writeHead(404);
      res.end();
    }
  });

  localServer.on('error', function(err) {
    logAndSend('Local HTTP server error: ' + err.message);
  });

  localServer.listen(8888, '0.0.0.0', function() {
    logAndSend('Local HTTP server listening on http://0.0.0.0:8888 (TV IP: ' + tvIp + ')');
  });
}

function handleDataInRequest() {
  var isSupported = false;
  try {
    isSupported = typeof webapis !== 'undefined'
      && typeof webapis.preview !== 'undefined'
      && typeof webapis.preview.setPreviewData === 'function';
  } catch (e) {
    logAndSend('Error checking webapis.preview support: ' + e.message);
  }

  try {
    var reqAppControl = tizen.application.getCurrentApplication().getRequestedAppControl();

    if (!reqAppControl) {
      logAndSend('No requested AppControl found.');
      if (isSupported) {
        startLocalServer();
      }
      return;
    }

    var appControlData = reqAppControl.appControl.data;
    if (!appControlData || appControlData.length === 0) {
      logAndSend('AppControl data is empty.');
      if (isSupported) {
        startLocalServer();
      }
      return;
    }

    var foundPreview = false;

    for (var i = 0; i < appControlData.length; i++) {
      var key = appControlData[i].key;
      var value = appControlData[i].value;

      if (key === 'Probe') {
        var probeResult = isSupported ? 'SMART_HUB_SUPPORTED' : 'SMART_HUB_NOT_SUPPORTED';
        sendMessage(probeResult, 'PROBE');
        logAndSend('Probe result: ' + probeResult);
        tizen.application.getCurrentApplication().exit();
        return;
      }

      if (key === 'Preview') {
        foundPreview = true;

        if (!isSupported) {
          logAndSend('webapis.preview API is not available on this device. Smart Hub Preview is not supported.');
          tizen.application.getCurrentApplication().exit();
          return;
        }

        try {
          startLocalServer();
        } catch (serverErr) {
          logAndSend('Failed to start local HTTP server: ' + serverErr.message);
        }

        var previewData = value[0];
        var parsedPreviewData = JSON.parse(previewData);
        logAndSend('Preview data received. Size: ' + previewData.length + ' bytes');

        // Replace previous routes so deleted apps do not linger in the long-lived service
        routeMap = {};

        // Refresh the TV IP on every update in case DHCP reassigned it while the service stayed alive
        try {
          if (typeof webapis !== 'undefined' && webapis.network && typeof webapis.network.getIp === 'function') {
            var currentIp = webapis.network.getIp();
            if (currentIp) {
              tvIp = currentIp;
            }
          }
        } catch(netErr) {
          logAndSend('Failed to get IP from webapis.network: ' + netErr.message);
        }

        if (parsedPreviewData.sections) {
          parsedPreviewData.sections.forEach(function(section) {
            if (section.tiles) {
              section.tiles.forEach(function(tile) {
                if (tile.image_url && tile.txtPath) {
                  var parsedUrl = require('url').parse(tile.image_url);
                  var route = parsedUrl.pathname;
                  if (!PREVIEW_ROUTE_PATTERN.test(route || '')) {
                    logAndSend('Ignored invalid preview image route: ' + shortenRoute(route));
                  } else if (!isPreviewFileOfRoute(route, tile.txtPath)) {
                    logAndSend('Not mapping route ' + shortenRoute(route) + ' to mismatched path ' + shortenRoute(tile.txtPath));
                  } else {
                    routeMap[route] = tile.txtPath;
                    logAndSend('Mapped route ' + shortenRoute(route) + ' to ' + shortenRoute(tile.txtPath));
                  }

                  // Rewrite image_url host to the current TV IP (handles both 127.0.0.1 and DHCP IP changes)
                  if (tvIp) {
                    tile.image_url = tile.image_url.replace(/^http:\/\/[^/:]+(:8888)/, 'http://' + tvIp + '$1');
                  }
                  var logUrl = tile.image_url.length > 60 ? tile.image_url.substring(0, 60) + '...' : tile.image_url;
                  logAndSend('Prepared image_url: ' + logUrl);
                }
                if (Object.prototype.hasOwnProperty.call(tile, 'txtPath')) {
                  delete tile.txtPath; // Strip unknown field before passing to Samsung API
                }
              });
            }
          });
        }

        try {
          webapis.preview.setPreviewData(JSON.stringify(parsedPreviewData), function() {
              logAndSend('Preview set successfully. Service will remain alive to serve HTTP requests.');
              // tizen.application.getCurrentApplication().exit();
            }, function(e) {
              logAndSend('Preview data setting failed: ' + e.message);
              tizen.application.getCurrentApplication().exit();
            }
          );
        } catch (e) {
          logAndSend('Preview data setting exception: ' + e.message);
          tizen.application.getCurrentApplication().exit();
        }
      } else {
        logAndSend('Unhandled key: ' + key + ', value: ' + value);
      }
    }

    if (!foundPreview) {
      logAndSend('No Preview key found in appControlData.');
    }
  } catch (e) {
    logAndSend('Error handling request: ' + e.message);
  }
}

module.exports.onStart = function() {
  logAndSend('Service started.');
};

module.exports.onRequest = function() {
  logAndSend('Service request received.');
  try {
    handleDataInRequest();
  } catch (e) {
    logAndSend('Fatal error in handleDataInRequest: ' + e.message);
  }
};

module.exports.onStop = function() {
  logAndSend('Service stopping...');
};

module.exports.onExit = function() {
  logAndSend('Service exiting...');
};
