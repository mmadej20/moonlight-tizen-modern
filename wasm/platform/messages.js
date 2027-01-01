/* eslint-disable */

const SyncFunctions = {
  // no parameters
  'makeCert': (...args) => Module.makeCert(...args),
  // cert, privateKey, myUniqueid
  'httpInit': (...args) => Module.httpInit(...args),
  /* host, httpPort, width, height, fps, bitrate, rikey, rikeyid, appversion, gfeversion, rtspurl, serverCodecModeSupport,
  framePacing, optimizeGames, rumbleFeedback, mouseEmulation, flipABfaceButtons, flipXYfaceButtons, audioBackend,
  audioConfig, audioSync, audioJitterMs, playHostAudio, decryptHostAudio, videoCodec, hdrMode, fullRange, gameMode,
  disableWarnings, performanceStats, speculativeRfi, sdr10Bit */
  'startRequest': (...args) => Module.startStream(...args),
  // no parameters
  'stopRequest': (...args) => Module.stopStream(...args),
  // requestId
  'cancelRequest': (...args) => Module.cancelRequest(...args),
  // no parameters
  'toggleStats': (...args) => Module.toggleStats(...args),
};

const AsyncFunctions = {
  // url, ppk, binaryResponse, timeoutMs
  'openUrl': (...args) => Module.openUrl(...args),
  // url, ppk, timeoutMs
  'postUrl': (...args) => Module.postUrl(...args),
  // no parameters
  'STUN': (...args) => Module.stun(...args),
  // serverMajorVersion, address, httpPort, randomNumber
  'pair': (...args) => Module.pair(...args),
  // macAddress
  'wakeOnLan': (...args) => Module.wakeOnLan(...args),
};

var createMessageBridge = function(syncFunctions, asyncFunctions, logger) {
  var callbacks = {};
  var callbacks_ids = 1;
  var bridgeLogger = logger || console;

  var pendingCount = function() {
    return Object.keys(callbacks).length;
  };

  var settle = function(callbackId, type, msg) {
    var callback = callbacks[callbackId];
    if (!callback) {
      if (bridgeLogger && typeof bridgeLogger.warn === 'function') {
        bridgeLogger.warn(
          '[messages.js] Ignoring response for settled callback ID ' +
            callbackId,
        );
      }
      return false;
    }

    delete callbacks[callbackId];
    if (type !== 'resolve' && type !== 'reject') {
      callback.reject(new Error(
        'Invalid response type for callback ID ' + callbackId,
      ));
      return false;
    }

    callback[type](msg);
    return true;
  };

  /**
   * Sends a message with arguments to the Wasm module.
   *
   * @param {String} method A named method
   * @param {Array} params An array of arguments
   * @return {Promise} The Wasm module calls back through handlePromiseMessage
   */
  var sendMessage = function(method, params) {
    if (syncFunctions[method]) {
      return new Promise(function(resolve, reject) {
        const ret = syncFunctions[method](...params);
        if (ret.type === 'resolve') {
          resolve(ret.ret);
        } else {
          reject(ret.ret);
        }
      });
    }

    var id = callbacks_ids++;
    var request = new Promise(function(resolve, reject) {
      callbacks[id] = {
        resolve: resolve,
        reject: reject,
      };

      try {
        if (!asyncFunctions[method]) {
          throw new Error('Unknown asynchronous method: ' + method);
        }
        asyncFunctions[method](id, ...params);
      } catch (error) {
        delete callbacks[id];
        reject(error);
      }
    });

    request.requestId = id;
    request.cancel = function() {
      return sendMessage('cancelRequest', [id]);
    };
    return request;
  };

  return {
    sendMessage: sendMessage,
    resolve: function(callbackId, msg) {
      return settle(callbackId, 'resolve', msg);
    },
    reject: function(callbackId, msg) {
      return settle(callbackId, 'reject', msg);
    },
    settle: settle,
    pendingCount: pendingCount,
  };
};

function escapeHTML(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function normalizeBackendMessageText(text) {
  return String(text || '')
    .replace(/\\n/g, '\n')
    .replace(/\r\n/g, '\n')
    .trim();
}

function replaceKnownStageLabels(text) {
  const stageLabels = [
    'none',
    'platform initialization',
    'name resolution',
    'audio stream initialization',
    'RTSP handshake',
    'control stream initialization',
    'video stream initialization',
    'input stream initialization',
    'control stream establishment',
    'video stream establishment',
    'audio stream establishment',
    'input stream establishment',
  ];

  const translatedStageLabels = [
    t('none'),
    t('platform initialization'),
    t('name resolution'),
    t('audio stream initialization'),
    t('RTSP handshake'),
    t('control stream initialization'),
    t('video stream initialization'),
    t('input stream initialization'),
    t('control stream establishment'),
    t('video stream establishment'),
    t('audio stream establishment'),
    t('input stream establishment'),
  ];

  let translated = text.replace(/\bStarting\b/g, t('Starting'));
  stageLabels.forEach((label, i) => {
    const escapedLabel = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    translated = translated.replace(new RegExp(escapedLabel, 'gi'), translatedStageLabels[i]);
  });

  return translated;
}

function replaceKnownStatsLabels(text) {
  return text
    .replace(/Video stream:/g, t('Video stream:'))
    .replace(/Codec:/g, t('Codec:'))
    .replace(/Incoming frame rate from network:/g, t('Incoming frame rate from network:'))
    .replace(/Packet submission rate:/g, t('Packet submission rate:'))
    .replace(/Decoding frame rate:/g, t('Decoding frame rate:'))
    .replace(/Rendering frame rate:/g, t('Rendering frame rate:'))
    .replace(/Incoming bitrate from network:/g, t('Incoming bitrate from network:'))
    .replace(/Host processing latency min\/max\/average:/g, t('Host processing latency min/max/average:'))
    .replace(/Frames dropped by your network connection:/g, t('Frames dropped by your network connection:'))
    .replace(/Frames dropped by your device:/g, t('Frames dropped by your device:'))
    .replace(/Average network latency:/g, t('Average network latency:'))
    .replace(/\bvariance:/g, t('variance:'))
    .replace(/\bN\/A\b/g, t('N/A'))
    .replace(/Average decoding time:/g, t('Average decoding time:'))
    .replace(/Average frame queue delay:/g, t('Average frame queue delay:'))
    .replace(/Average packet queue delay:/g, t('Average packet queue delay:'))
    .replace(/Average packet assembly time:/g, t('Average packet assembly time:'))
    .replace(/Average frame pacing delay:/g, t('Average frame pacing delay:'))
    .replace(/Average packet submission time:/g, t('Average packet submission time:'))
    .replace(/Average frame receive time:/g, t('Average frame receive time:'))
    .replace(/Longest frame receive time:/g, t('Longest frame receive time:'))
    .replace(/Longest frame pacing delay:/g, t('Longest frame pacing delay:'))
    .replace(/Longest packet submission time:/g, t('Longest packet submission time:'))
    .replace(/Longest gap between frames:/g, t('Longest gap between frames:'))
    .replace(/Frames arrive at:/g, t('Frames arrive at:'))
    .replace(/Average rendering time:/g, t('Average rendering time:'))
    .replace(/Host frame intervals:/g, t('Host frame intervals:'))
    .replace(/TV player frame intervals:/g, t('TV player frame intervals:'))
    .replace(/\bdeviation\b/g, t('deviation'))
    .replace(/off cadence/g, t('off cadence'))
    .replace(/Video FEC recovered: (\d+) blocks \((\d+) packets\), (\d+) unrecoverable/g,
      function(match, blocks, packets, unrec) {
        return t('Video FEC recovered:') + ' ' + blocks + ' ' + t('blocks') + ' (' + packets + ' ' + t('packets') + '), ' + unrec + ' ' + t('unrecoverable');
      })
    .replace(/IDR frame requests: (\d+) sent, (\d+) held, slowest answer (\d+) ms/g,
      function(match, sent, held, slowest) {
        return t('IDR frame requests:') + ' ' + sent + ' ' + t('sent') + ', ' + held + ' ' + t('held') + ', ' + t('slowest answer') + ' ' + slowest + ' ' + t('ms');
      })
    .replace(/Slow connection to PC\.\nReduce your bitrate!/g, t('Slow connection to PC.\nReduce your bitrate!'));
}

function replaceKnownWolErrorLabels(text) {
  const wolErrorLabels = [
    'Invalid MAC address format',
    'Invalid MAC address: default zero MAC address not allowed',
    'Failed to create socket',
    'Failed to enable broadcast',
    'Failed to send magic packet to MAC address',
    'Failed to send IPv6 magic packet to MAC address',
    'Unknown error'
  ];

  const translatedWolErrorLabels = [
    t('Invalid MAC address format'),
    t('Invalid MAC address: default zero MAC address not allowed'),
    t('Failed to create socket'),
    t('Failed to enable broadcast'),
    t('Failed to send magic packet to MAC address'),
    t('Failed to send IPv6 magic packet to MAC address'),
    t('Unknown error')
  ];

  let translated = text;
  wolErrorLabels.forEach((label, i) => {
    const escapedLabel = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    translated = translated.replace(new RegExp(escapedLabel, 'gi'), translatedWolErrorLabels[i]);
  });

  return translated;
}

function translateBackendMessage(text) {
  const normalized = normalizeBackendMessageText(text);
  let translated = t(normalized);
  translated = replaceKnownStageLabels(translated);
  translated = replaceKnownStatsLabels(translated);
  return translated;
}

var cancelledAsyncRequests = new WeakSet();
var cancelAsyncRequest = function(promise) {
  if (!promise || typeof promise.cancel !== 'function' ||
      cancelledAsyncRequests.has(promise)) {
    return false;
  }

  cancelledAsyncRequests.add(promise);
  promise.cancel();
  return true;
};

var messageBridge = createMessageBridge(SyncFunctions, AsyncFunctions, console);
var sendMessage = messageBridge.sendMessage;

var handlePromiseMessage = function(callbackId, type, msg) {
  return messageBridge.settle(callbackId, type, msg);
};

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    cancelAsyncRequest: cancelAsyncRequest,
    createMessageBridge: createMessageBridge,
  };
}

var rejectedVideoTrack = null;
var streamCodecFallback = '';

function parseVideoTrackRejection(text) {
  var match = /^([^,]+),(\d+),(\d+),(\d+)$/.exec(String(text || '').trim());
  if (!match) {
    return null;
  }
  return {
    codec: match[1],
    width: parseInt(match[2], 10),
    height: parseInt(match[3], 10),
    fps: parseInt(match[4], 10),
  };
}

function showVideoTrackRejection(rejection, codecFallback) {
  var codec = rejection.codec;
  console.warn('%c[messages.js, showVideoTrackRejection]', 'color: gray;',
    'Warning: The TV rejected the video track: ' + codec + ' at ' + rejection.width + 'x' + rejection.height + '@' + rejection.fps +
    (codecFallback ? ' (the host provided ' + codecFallback + ' instead of the selected codec)' : ''));
  if (codec.indexOf('AV1') === 0) {
    snackbarLogLong('The TV rejected %1$s at %2$sx%3$s@%4$s FPS. Choose HEVC as the video codec.', codec, rejection.width, rejection.height, rejection.fps);
  } else if (codec === 'H.264' && codecFallback === 'H264' && (rejection.width > 1920 || rejection.height > 1080)) {
    snackbarLogLong('The PC can\'t encode the selected codec, so it sent %1$s, which the TV rejected at %2$sx%3$s@%4$s FPS. Choose a resolution up to 1080p.', codec, rejection.width, rejection.height, rejection.fps);
  } else if (codec === 'H.264' && codecFallback === 'H264') {
    snackbarLogLong('The PC can\'t encode the selected codec, so it sent %1$s, which the TV rejected at %2$sx%3$s@%4$s FPS. Lower the frame rate.', codec, rejection.width, rejection.height, rejection.fps);
  } else if (codec === 'H.264' && (rejection.width > 1920 || rejection.height > 1080)) {
    snackbarLogLong('The TV rejected %1$s at %2$sx%3$s@%4$s FPS. Choose HEVC as the video codec, or a resolution up to 1080p.', codec, rejection.width, rejection.height, rejection.fps);
  } else if (codec === 'H.264') {
    snackbarLogLong('The TV rejected %1$s at %2$sx%3$s@%4$s FPS. Choose HEVC as the video codec, or lower the frame rate.', codec, rejection.width, rejection.height, rejection.fps);
  } else if (codec.indexOf('Main10') >= 0) {
    snackbarLogLong('The TV rejected %1$s at %2$sx%3$s@%4$s FPS. Turn off HDR, or lower the resolution or frame rate.', codec, rejection.width, rejection.height, rejection.fps);
  } else {
    snackbarLogLong('The TV rejected %1$s at %2$sx%3$s@%4$s FPS. Lower the resolution or frame rate.', codec, rejection.width, rejection.height, rejection.fps);
  }
}

/**
 * handleMessage - Handles messages from the Wasm module
 *
 * @param  {Object} msg An object given by the Wasm module
 * @return {void}
 */
function handleMessage(msg) {
  console.log('%c[messages.js, handleMessage]', 'color: gray;', 'Message data: ', msg);
  // If it's a recognized event, notify the appropriate function
  if (msg.indexOf('streamTerminated: ') === 0) {
    // A menu that is open goes first: it gives the controls back and leaves the views as they were before the stream
    StreamMenu.close();
    // The stream is over: the volume keys go back to the system, and the watch of the main thread stops
    VolumeControl.stop();
    LagWatch.stop();
    hideVolumeBar();
    if (typeof stopLaunchScreenGamepadCancel === 'function') {
      stopLaunchScreenGamepadCancel();
    }
    if (typeof setTvScreenSaver === 'function') {
      setTvScreenSaver(true);
    }
    if (typeof onStreamOverlayReset === 'function') {
      onStreamOverlayReset();
    }
    // Remove the on-screen overlays
    $('#connection-warnings, #performance-stats').css('display', 'none');
    // Remove the video stream now
    $('#listener').removeClass('fullscreen');
    $('#loadingSpinner').css('display', 'none');
    $('body').css('background', '');
    $('#wasm_module').css('display', 'none');
    // Show a termination snackbar message if the termination was unexpected
    var errorCode = parseInt(msg.replace('streamTerminated: ', ''));
    var videoTrackRejection = rejectedVideoTrack;
    rejectedVideoTrack = null;
    var codecFallback = streamCodecFallback;
    streamCodecFallback = '';
    if (typeof onStreamTerminatedBeforeLeave === 'function') {
      onStreamTerminatedBeforeLeave(errorCode);
    }
    if (typeof nativeStreamStartSent !== 'undefined') {
      nativeStreamStartSent = false;
    }
    if (typeof resumeStreamAfterSettingsChange === 'function' && resumeStreamAfterSettingsChange(errorCode) === true) {
      if (typeof resetAudioSchedulerForRetry === 'function') {
        resetAudioSchedulerForRetry();
      }
      return;
    }
    var retryKind = errorCode === -100 ? 'noVideo' : (errorCode === -300 ? 'heldStart' : '');
    if (retryKind && !wasStreamStoppedInBackground && typeof retryStreamStart === 'function' && retryStreamStart(retryKind) === true) {
      // Keep the user-gesture AudioContext open across silent retry so Tizen autoplay policy does not suspend it
      if (typeof resetAudioSchedulerForRetry === 'function') {
        resetAudioSchedulerForRetry();
      }
      return;
    }
    // Release the audio scheduler of the Web Audio backend, which is a no-op for the EMSS backend
    stopAudioScheduler();
    switch (errorCode) {
      case 0: // ML_ERROR_GRACEFUL_TERMINATION
        break;
      case -100: // ML_ERROR_NO_VIDEO_TRAFFIC
        snackbarLogLong('No video received from host. Check the host PC\'s firewall and port forwarding rules.');
        break;
      case -101: // ML_ERROR_NO_VIDEO_FRAME
        snackbarLogLong('Your network connection isn\'t performing well. Reduce your video bitrate setting or try a faster connection.');
        break;
      case -102: // ML_ERROR_UNEXPECTED_EARLY_TERMINATION
        snackbarLogLong('Something went wrong on your host PC when starting the stream. Restart your host PC and try again.');
        break;
      case -103: // ML_ERROR_PROTECTED_CONTENT
        snackbarLogLong('An issue occurred on your host PC while starting the stream. Make sure you don\'t have any DRM-protected content open on your host PC.');
        break;
      case -104: // ML_ERROR_FRAME_CONVERSION
        snackbarLogLong('The host PC reported a fatal video encoding error. Try disabling HDR mode, changing the streaming resolution, or changing your host PC\'s display resolution.');
        break;
      case -200: // ERROR_VIDEO_SETUP_FAILED
        if (!videoTrackRejection) {
          snackbarLogLong('The TV was unable to start the streaming with the selected video settings. Try reducing the resolution or frame rate and consider changing the codec.');
        } else {
          showVideoTrackRejection(videoTrackRejection, codecFallback);
        }
        break;
      case -201: // ERROR_VIDEO_PLAYER_FAILED
        snackbarLogLong('The video player of the TV stopped with an error during the stream. Start the stream again; if it keeps happening, try a lower bitrate, resolution or frame rate.');
        break;
      case -300: // ML_ERROR_RTSP_DECRYPT_FAILED
        snackbarLogLong('The PC is still holding an earlier start, e.g. from another device. Wait a few seconds and start again.');
        break;
      default:
        snackbarLogLong('Connection terminated');
        break;
    }
    // The app list comes back with the current game. The running app is quit first when the user asked for that and the stream ended
    // normally; a stream that stopped because the application went to the background keeps its app, so that it can be resumed
    var quitAppAfterStream = errorCode === 0 && !wasStreamStoppedInBackground && $('#quitAppAfterSwitch').prop('checked');
    var appListReady = quitAppAfterStream ? stopGame(api) : showApps(api);
    appListReady.then(function() {
      // Scroll to the current game row
      Navigation.switch();
      // Switch to Apps view
      if (!window.isDialogOpen) {
        Navigation.change(Views.Apps);
      }
    }, function(error) {
      if (!OperationGuard.isStaleOperationError(error)) {
        console.error('%c[messages.js, handleMessage]', 'color: gray;', 'Error: Failed to reload the app list after stream termination:', error);
      }
    });
  } else if (msg === 'ControlStreamConnected') {
    if (typeof onControlStreamConnected === 'function') {
      onControlStreamConnected();
    }
  } else if (msg === 'Connection Established') {
    // Write where the time of this start went
    if (typeof finishStartTimeline === 'function') {
      finishStartTimeline();
    }
    if (typeof stopLaunchScreenGamepadCancel === 'function') {
      stopLaunchScreenGamepadCancel();
    }
    if (typeof setTvScreenSaver === 'function') {
      setTvScreenSaver(false);
    }
    if (typeof onStreamConnected === 'function') {
      onStreamConnected();
    }
    // Prepare the screen for video stream
    $('#loadingSpinner').css('display', 'none');
    $('body').css('background', 'transparent');
    $('#wasm_module').css('display', '');
    $('#wasm_module').focus();
  } else if (msg.indexOf('ProgressMsg: ') === 0) {
    // Show progress message under loading spinner
    $('#loadingSpinnerMessage').text(translateBackendMessage(msg.replace('ProgressMsg: ', '')));
  } else if (msg.indexOf('CodecFallbackMsg: ') === 0) {
    switch (msg.replace('CodecFallbackMsg: ', '')) {
      case 'HEVC':
        streamCodecFallback = 'HEVC';
        snackbarLogLong('The host PC can\'t encode the selected codec, so the stream uses HEVC instead.');
        break;
      case 'H264':
        streamCodecFallback = 'H264';
        snackbarLogLong('The host PC can\'t encode the selected codec, so the stream uses H.264 instead, which Samsung TVs generally decode only up to 1080p.');
        break;
      case 'SDR':
        snackbarLogLong('The host PC can\'t encode 10-bit video with this codec, so the stream runs without HDR.');
        break;
      case 'SDR8':
        snackbarLogLong('The host PC can\'t encode 10-bit video with this codec, so the stream uses 8-bit SDR instead.');
        break;
      default:
        break;
    }
  } else if (msg.indexOf('VideoTrackRejected: ') === 0) {
    rejectedVideoTrack = parseVideoTrackRejection(msg.replace('VideoTrackRejected: ', ''));
  } else if (msg.indexOf('TransientMsg: ') === 0) {
    // Show transient message as notification
    snackbarLogLong(translateBackendMessage(msg.replace('TransientMsg: ', '')));
  } else if (msg.indexOf('DialogMsg: ') === 0) {
    // Show dialog message using the warning dialog
    warningDialog(t('Connection Error'), translateBackendMessage(msg.replace('DialogMsg: ', '')));
  } else if (msg === 'streamMenuOpen') {
    // The pad held Select for a second: the native side has taken the input already, the menu takes the controls
    if (isInGame === true) {
      StreamMenu.open();
    } else if (typeof Module !== 'undefined') {
      // Not in a stream (it ended meanwhile): the native side must not keep the input from anyone
      Module.setInputCaptured(false);
    }
  } else if (msg === 'displayVideo') {
    // Show the video stream now
    $('#listener').addClass('fullscreen');
  } else if (msg.indexOf('NoWarningMsg: ') === 0) {
    // Hide the connection warnings overlay
    $('#connection-warnings').css('background', 'transparent');
    $('#connection-warnings').text('');
  } else if (msg.indexOf('WarningMsg: ') === 0) {
    // Show the connection warnings overlay
    $('#connection-warnings').css('background', 'rgba(0, 0, 0, 0.5)');
    $('#connection-warnings').text(translateBackendMessage(msg.replace('WarningMsg: ', '')));
  } else if (msg.indexOf('StatLevelMsg: ') === 0) {
    var nextLevel = parseInt(msg.replace('StatLevelMsg: ', '').trim(), 10);
    if (typeof onPerformanceStatsLevel === 'function') {
      onPerformanceStatsLevel(nextLevel);
    }
  } else if (msg.indexOf('StatCompactMsg: ') === 0) {
    if ((typeof isInGame !== 'undefined' && !isInGame) ||
        (typeof getPerformanceStatsLevel === 'function' && getPerformanceStatsLevel() !== 1)) {
      return;
    }
    var compactData = typeof StatsOverlaySupport !== 'undefined'
      ? StatsOverlaySupport.parseCompactStats(msg.replace('StatCompactMsg: ', ''))
      : null;
    if (compactData) {
      if (typeof onPerformanceStatsLevel !== 'function' && !$('#performanceStatsSwitch').prop('checked')) {
        $('#performanceStatsBtn')[0].MaterialSwitch.on();
        savePerformanceStats();
        $('#performance-stats').css('display', 'inline-block');
      }
      var compactLine = StatsOverlaySupport.formatCompactLine(compactData, t);
      if (typeof updateVideoStatsOverlay === 'function') {
        updateVideoStatsOverlay(compactLine, { compact: true });
      } else {
        $('#performance-stats').css('display', 'inline-block').text(compactLine);
      }
    }
  } else if (msg.indexOf('NoStatMsg: ') === 0) {
    if (typeof onPerformanceStatsLevel === 'function') {
      onPerformanceStatsLevel(0, true);
    } else if ($('#performanceStatsSwitch').prop('checked')) {
      $('#performanceStatsBtn')[0].MaterialSwitch.off();
      savePerformanceStats();
      $('#performance-stats').css('display', 'none');
    }
    // Hide the performance statistics overlay
    if (typeof updateVideoStatsOverlay === 'function') {
      updateVideoStatsOverlay(null);
    } else {
      $('#performance-stats').css('background', 'transparent');
      $('#performance-stats').text('');
    }
    StreamMenu.refresh();
  } else if (msg.indexOf('StatMsg: ') === 0) {
    if ((typeof isInGame !== 'undefined' && !isInGame) ||
        (typeof getPerformanceStatsLevel === 'function' && getPerformanceStatsLevel() !== 2)) {
      return;
    }
    if (typeof onPerformanceStatsLevel === 'function') {
      onPerformanceStatsLevel(2, true);
    } else if (!$('#performanceStatsSwitch').prop('checked')) {
      $('#performanceStatsBtn')[0].MaterialSwitch.on();
      savePerformanceStats();
      $('#performance-stats').css('display', 'inline-block');
    }
    // Show the performance statistics overlay
    var fullBody = msg.replace('StatMsg: ', '');
    var parsedFull = typeof StatsOverlaySupport !== 'undefined'
      ? StatsOverlaySupport.parseFullStats(fullBody)
      : { point: null, text: fullBody };
    var statsText = translateBackendMessage(parsedFull.text);
    if (typeof updateVideoStatsOverlay === 'function') {
      updateVideoStatsOverlay(statsText, { compact: false, graphPoint: parsedFull.point });
    } else {
      $('#performance-stats').css('background', 'rgba(0, 0, 0, 0.5)');
      $('#performance-stats').text(statsText);
    }
    StreamMenu.refresh();
  } else if (msg.indexOf('controllerRumble: ') === 0) {
    const eventData = msg.split(' ')[1].split(',');
    const gamepadIdx = parseInt(eventData[0]);
    const weakMagnitude = parseFloat(eventData[1]);
    const strongMagnitude = parseFloat(eventData[2]);
    // The same path as the numbers that the native side posts directly: the latest value, at most every 50 ms
    rumbleThrottle.update(gamepadIdx, weakMagnitude, strongMagnitude);
    if (typeof logRumbleSummaryIfDue === 'function') { logRumbleSummaryIfDue(); }
  } else if (msg.indexOf('mouseEmulationOn') === 0) {
    // Show mouse emulation enable status as a notification
    snackbarLogLong('Mouse emulation is activated');
  } else if (msg.indexOf('mouseEmulationOff') === 0) {
    // Show mouse emulation disable status as notification
    snackbarLogLong('Mouse emulation is deactivated');
  }
}
