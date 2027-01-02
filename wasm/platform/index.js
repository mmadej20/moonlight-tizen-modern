// Initialize global variables and constants
var appInfo = tizen.application.getAppInfo(); // Retrieve the application information
var platformVer = tizen.systeminfo.getCapability("http://tizen.org/feature/platform.version"); // Retrieve the device platform version
var modelSeries = webapis.productinfo.getModel(); // Retrieve the device model series
var modelName = webapis.productinfo.getRealModel(); // Retrieve the device model name
var modelGroup = webapis.productinfo.getModelCode(); // Retrieve the device model group
var is4kPanel = typeof webapis.productinfo.isUdPanelSupported === 'function' && webapis.productinfo.isUdPanelSupported(); // Check if the device supports 4K panel
var is8kPanel = typeof webapis.productinfo.is8KPanelSupported === 'function' && webapis.productinfo.is8KPanelSupported(); // Check if the device supports 8K panel

var maxSupportedWidth = 1920;
var maxSupportedHeight = 1080;
try {
  if (is8kPanel) {
    maxSupportedWidth = 7680;
    maxSupportedHeight = 4320;
  } else if (is4kPanel) {
    maxSupportedWidth = 3840;
    maxSupportedHeight = 2160;
  } else {
    // Check if the physical screen resolution happens to be 1440p
    if (window.screen.width >= 2560 || window.screen.height >= 1440) {
      maxSupportedWidth = 2560;
      maxSupportedHeight = 1440;
    }
  }
} catch (e) {
  console.error("Error fetching panel capabilities: " + e.message);
}
var isHdrCapable = true; // Whether the TV can show HDR; when the TV cannot tell, the setting stays available
try {
  isHdrCapable = webapis.avinfo.isHdrTvSupport() !== false;
} catch (e) {
  console.error('Error fetching HDR capability: ' + e.message);
}
var hosts = {}; // Hosts is an associative array of NvHTTP objects, keyed by server UID
var removedHostUids = {}; // Hosts explicitly removed during this app session must not be revived by late discovery callbacks
var isHostOpening = false; // Prevents concurrent hostChosen executions, initial value is false
var hostStatusChecks = {}; // The request that asks each host whether it is online, keyed by server UID, for a card that is chosen before the answer
var isHostsLoaded = false; // Indicates if IndexedDB has finished loading hosts
var isSubnetScanFinished = false; // Indicates if the initial subnet scan has completed
var activePolls = {}; // Hosts currently being polled. An associated array of polling IDs, keyed by server UID
var pollGenerations = {}; // Per-host ownership tokens prevent stopped poll loops from rescheduling themselves
var pairingCert; // Loads the generated certificate
var myUniqueid;
var api; // The `api` should only be set if we're in a host-specific screen, on the initial screen it should always be null
var isInGame = false; // Flag indicating whether the game has started, initial value is false
var isDialogOpen = false; // Flag indicating whether the dialog is open, initial value is false
var isPairingInProgress = false; // Flag indicating whether a pairing process is in progress, initial value is false
var wasPairingCanceled = false; // Flag indicating whether the current pairing process was canceled by the user, initial value is false
var addHostGenerationGate = OperationGuard.createGenerationGate();
var pairingGenerationGate = OperationGuard.createGenerationGate();
var appsGenerationGate = OperationGuard.createGenerationGate();
var previewDeepLinkGenerationGate = OperationGuard.createGenerationGate();
var autoWolGenerationGate = OperationGuard.createGenerationGate();
var isGamepadActive = false; // Flag indicating whether the gamepad input is active, initial value is false
var isClickPrevented = false; // Flag indicating whether the click event should be prevented, initial value is false
var pageHiddenTimestamp = 0; // Flag indicating the timestamp calculated since the page was hidden, initial value is 0
var wasStreamStoppedInBackground = false; // Flag indicating whether streaming was stopped while the page was hidden, initial value is false
var STREAM_RETRY_DELAY_MS = 1500;
var HOST_START_HOLD_MS = 11000;
var THREAD_POOL_SIZE = 20;
var THREAD_POOL_PARALLEL_LOADS = 3;
var THREAD_POOL_WAIT_TIMEOUT_MS = 5000;
var THREAD_POOL_LOGGED_WAIT_MS = 50;
var CODEC_MODES_REFRESH_TIMEOUT_MS = 1500;
var threadPoolFill = null;
var streamLaunchId = 0;
var streamLaunchHost = null;
var streamLaunchAppId = null;
var streamLaunchAppTitle = '';
var streamLaunchAnsweredAt = 0;
var streamControlConnected = false;
var streamRetried = {};
var streamRetryTimer = null;
var streamLaunchPending = false;
var hostStartHeldUntil = {};
var tvScreenSaverEnabled = null;
var tvScreenSaverRequestId = 0;
var nativeStreamStartSent = false;
var pendingStreamRestart = null;
var settingsRestartTimer = null;
var SETTINGS_RESTART_DELAY_MS = 500;
var launchCancelTimer = null;
var launchCancelArmed = false;
var streamMenuSubpanel = null;
var pendingReconnectBitrateMbps = null;
var reconnectBitrateNote = '';
var resFpsWarning = false; // Flag indicating whether the video resolution and frame rate warning message has shown, initial value is false
var bitrateWarning = false; // Flag indicating whether the video bitrate warning message has shown, initial value is false
var audioWarning = false; // Flag indicating whether the audio configuration warning message has shown, initial value is false
var codecWarning = false; // Flag indicating whether the video codec warning message has shown, initial value is false
var repeatAction = null; // Flag indicating whether the repeat action is set, initial value is null
var lastInvokeTime = 0; // Flag indicating the last invoke time, initial value is 0
var repeatTimeout = null; // Flag indicating whether the repeat timeout is set, initial value is null
var isRepeatLoopRunning = false; // Flag indicating whether the loop that repeats the action runs, initial value is false
var lastNavigationTime = 0; // The time of the last navigation action of the pad, initial value is 0
const BUILD_TYPE = '__BUILD_TYPE__'; // Placeholder for build type, which should be replaced during the build process
const BUILD_COMMIT = '__BUILD_COMMIT__'; // Placeholder for build commit, which should be replaced during the build process
const REPO_OWNER = '__REPO_OWNER__'; // Placeholder for repository owner, which should be replaced during the build process
const REPO_NAME = '__REPO_NAME__'; // Placeholder for repository name, which should be replaced during the build process
var _smartHubLocalMessagePort = null; // Local message port for receiving messages from the Smart Hub service
var _smartHubMessagePortListener = null; // Listener ID for the Smart Hub local message port
var _previewApps = {}; // Per-host app cache for Smart Hub Preview: {serverUid: {hostname, address, apps: [{id, title, imageUri}]}}
var _isSmartHubSupported = false; // Flag indicating if Smart Hub Preview is supported on this device
var _isPreviewAppsLoaded = false; // Flag indicating if stored previewApps have been loaded from IndexedDB

const REPEAT_DELAY = 350; // Repeat delay set to 350ms (milliseconds)
const REPEAT_INTERVAL = 100; // Repeat interval set to 100ms (milliseconds)
const ACTION_THRESHOLD = 0.5; // Threshold for initial navigation set to 0.5
const NAVIGATION_COOLDOWN = 100; // A navigation action of the pad that follows another one within 100ms is ignored
const UPDATE_TIMESTAMP = 'lastUpdateCheck'; // Use the update check timestamp key to determine the last update check
const UPDATE_VERSION = 'latestUpdateVersion'; // // Use the update version key to cache the latest version found
const UPDATE_INTERVAL = 24 * 60 * 60 * 1000; // Automatic check for updates interval is set to 24 hours

// Called by the common.js module
function attachListeners() {
  changeUiModeForWasmLoad();

  // Register loadSystemInfo to run when language is initialized, and every time it changes
  if (window.i18n && typeof window.i18n.onRefresh === 'function') {
    window.i18n.onRefresh(loadSystemInfo);
  } else {
    // Fallback if i18n is not present
    loadSystemInfo();
  }

  const i18nInitPromise = (window.i18n && typeof window.i18n.init === 'function')
    ? window.i18n.init().catch((error) => {
      console.warn('%c[index.js, attachListeners]', 'color: green;', 'Warning: i18n initialization failed: ' + error);
    })
    : Promise.resolve();

  i18nInitPromise.finally(() => {
    if (window.i18n && typeof window.i18n.populateLanguageMenu === 'function') {
      window.i18n.populateLanguageMenu(saveLanguagePreference);
    }
  });

  initIpAddressFields();
  filterUnsupportedResolutions();
  DiagnosticLogs.init();

  $('#addHostContainer').on('click', addHostDialog);
  $('#settingsBtn').on('click', showSettings);
  $('#supportBtn').on('click', appSupportDialog);
  $('#goBackBtn').on('click', showHosts);
  $('#restoreDefaultsBtn').on('click', restoreDefaultsDialog);
  $('#quitRunningAppBtn').on('click', quitAppDialog);
  $('.videoResolutionMenu li:not(.unsupported-resolution)').on('click', saveResolution);
  $('.videoFramerateMenu li').on('click', saveFramerate);
  $('#bitrateSlider').on('input', saveBitrate);
  $('#framePacingSwitch').on('click', saveFramePacing);
  $('#ipAddressFieldModeSwitch').on('click', saveIpAddressFieldMode);
  $('#ipAddressTextInput').on('input', updateIpAddressInputValidationState);
  // What the TV does with this text field goes to the log: the keyboard did not open for it on one TV, and a click that the TV sent
  // itself shows as trusted=true
  $('#ipAddressTextInput').on('focus click blur', function(event) {
    const nativeEvent = event.originalEvent || event;
    logDiagnostic('Add Host text field: ' + event.type + ' trusted=' + nativeEvent.isTrusted + ' readOnly=' + this.readOnly);
  });
  $('.sortAppsListMenu li').on('click', saveSortAppsList);
  $('#optimizeGamesSwitch').on('click', saveOptimizeGames);
  $('#quitAppAfterSwitch').on('click', saveQuitAppAfter);
  $('#removeAllHostsBtn').on('click', deleteAllHostsDialog);
  $('#rumbleFeedbackSwitch').on('click', saveRumbleFeedback);
  $('#mouseEmulationSwitch').on('click', saveMouseEmulation);
  $('#flipABfaceButtonsSwitch').on('click', saveFlipABfaceButtons);
  $('#flipXYfaceButtonsSwitch').on('click', saveFlipXYfaceButtons);
  $('#psEmulationSwitch').on('click', savePsEmulation);
  $('#gcPersistSwitch').on('click', saveGcPersist);
  $('.controllerTypeMenu li').on('click', saveControllerType);
  $('#buttonMappingBtn').on('click', function() {
    if (typeof ButtonMapping !== 'undefined') {
      ButtonMapping.open();
    }
  });
  $('#inputTestBtn').on('click', function() {
    if (typeof InputTest !== 'undefined') {
      InputTest.open();
    }
  });
  $('#buttonCalibrationContinue').on('click', function() {
    if (typeof ButtonMapping !== 'undefined') {
      ButtonMapping.accept();
    }
  });
  $('#buttonCalibrationCancel').on('click', function() {
    if (typeof ButtonMapping !== 'undefined') {
      ButtonMapping.back();
    }
  });
  initStreamMenuListeners();
  window.addEventListener('keydown', handleStreamTextKeyCapture, true);
  $('.audioBackendMenu li').on('click', saveAudioBackend);
  $('.audioConfigMenu li').on('click', saveAudioConfiguration);
  $('.surroundQualityMenu li').on('click', saveSurroundQuality);
  $('#audioSyncSwitch').on('click', saveAudioSync);
  $('#jitterSlider').on('input', saveAudioJitter);
  $('#audioClockSyncSwitch').on('click', saveAudioClockSync);
  $('#playHostAudioSwitch').on('click', savePlayHostAudio);
  $('#decryptHostAudioSwitch').on('click', saveDecryptHostAudio);
  $('#volumeBarSwitch').on('click', saveVolumeBar);
  $('#continuousAudioSwitch').on('click', saveContinuousAudio);
  $('#audioQosSwitch').on('click', saveAudioQos);
  $('.videoCodecMenu li').on('click', saveVideoCodec);
  $('#hdrModeSwitch').on('click', saveHdrMode);
  $('#hdrMetadataSwitch').on('click', saveHdrMetadata);
  $('#sdr10BitSwitch').on('click', saveSdr10Bit);
  $('#fullRangeSwitch').on('click', saveFullRange);
  $('#gameModeSwitch').on('click', saveGameMode);
  $('.virtualDisplayMenu li').on('click', saveVirtualDisplay);
  $('.scaleFactorMenu li').on('click', saveScaleFactor);
  $('#videoQosSwitch').on('click', saveVideoQos);
  $('#unlockAllFpsSwitch').on('click', saveUnlockAllFps);
  $('#optimizeBitrateSwitch').on('click', saveOptimizeBitrate);
  $('#disableWarningsSwitch').on('click', saveDisableWarnings);
  $('#performanceStatsSwitch').on('click', savePerformanceStats);
  $('.statsPositionMenu li').on('click', saveStatsPosition);
  $('#speculativeRfiSwitch').on('click', saveSpeculativeRfi);
  $('#navigationGuideBtn').on('click', navigationGuideDialog);
  $('#checkUpdatesBtn').on('click', checkForAppUpdates);
  $('#restartAppBtn').on('click', restartAppDialog);

  const registerMenu = (elementId, view) => {
    $(`#${elementId}`).on('click', () => {
      if (view.isActive()) {
        Navigation.pop();
      } else {
        if (typeof positionSettingsPopupMenu === 'function') {
          positionSettingsPopupMenu(elementId);
        }
        Navigation.push(view);
      }
    });
  }

  registerMenu('selectResolution', Views.SelectResolutionMenu);
  registerMenu('selectFramerate', Views.SelectFramerateMenu);
  registerMenu('selectBitrate', Views.SelectBitrateMenu);
  registerMenu('selectLanguage', Views.SelectLanguageMenu);
  registerMenu('selectControllerType', Views.SelectControllerTypeMenu);
  registerMenu('selectAudioBackend', Views.SelectAudioBackendMenu);
  registerMenu('selectAudio', Views.SelectAudioMenu);
  registerMenu('selectSurroundQuality', Views.SelectSurroundQualityMenu);
  registerMenu('selectAudioJitter', Views.SelectAudioJitterMenu);
  registerMenu('selectCodec', Views.SelectCodecMenu);
  registerMenu('selectVirtualDisplay', Views.SelectVirtualDisplayMenu);
  registerMenu('selectScaleFactor', Views.SelectScaleFactorMenu);
  registerMenu('selectStatsPosition', Views.SelectStatsPositionMenu);
  registerMenu('selectSortAppsList', Views.SelectSortAppsListMenu);

  $(window).resize(fullscreenWasmModule);

  Controller.startWatching();
  window.addEventListener('gamepadinputchanged', (e) => {
    isGamepadActive = true;
    const changes = e.detail.changes;
    // Iterate through each change in the gamepad input
    changes.forEach((change) => {
      const { type, index, pressed, value } = change;
      if (type === 'button') {
        // The Select button closes the stream menu (the menu keeps the press that opened it from closing it at once)
        if (index === 8) {
          StreamMenu.onSelect(pressed);
        }
        // Handle button mapping
        const buttonMapping = {
          0: () => throttledNavigation(() => Navigation.accept()),
          1: () => throttledNavigation(() => Navigation.back()),
          2: () => throttledNavigation(() => Navigation.press()),
          3: () => throttledNavigation(() => Navigation.menu()),
        };
        // Handle D-Pad mapping
        const dPadMapping = {
          12: () => Navigation.up(),
          13: () => Navigation.down(),
          14: () => Navigation.left(),
          15: () => Navigation.right(),
        };
        // Handle button press
        if (pressed) {
          if (buttonMapping[index]) {
            buttonMapping[index]();
            // Clear repeat action and timeout for non-navigation buttons
            repeatAction = null;
            clearTimeout(repeatTimeout);
          } else if (dPadMapping[index]) {
            dPadMapping[index]();
            // Set repeat action and timeout to the mapped D-Pad button
            repeatAction = dPadMapping[index];
            lastInvokeTime = Date.now();
            clearTimeout(repeatTimeout);
            repeatTimeout = setTimeout(startRepeatLoop, REPEAT_DELAY);
          }
        } else {
          // Clear repeat action and timeout if button is released
          repeatAction = null;
          clearTimeout(repeatTimeout);
        }
      } else if (type === 'axis') {
        // Handle axis mapping
        const axisMapping = {
          0: (value) => value < -ACTION_THRESHOLD ? (throttledNavigation(() => Navigation.left()), () => Navigation.left()) : 
            value > ACTION_THRESHOLD ? (throttledNavigation(() => Navigation.right()), () => Navigation.right()) : null,
          1: (value) => value < -ACTION_THRESHOLD ? (throttledNavigation(() => Navigation.up()), () => Navigation.up()) : 
            value > ACTION_THRESHOLD ? (throttledNavigation(() => Navigation.down()), () => Navigation.down()) : null,
        };
        // Handle axis value
        if (axisMapping[index]) {
          const axisValue = axisMapping[index](value);
          if (axisValue && Math.abs(value) > ACTION_THRESHOLD) {
            // Set repeat action and timeout to the mapped axis
            // A stick reports every small move: the repeat that waits is replaced, not joined by another one (each of them started a
            // loop of its own that ran until the stick was let go)
            repeatAction = axisValue;
            lastInvokeTime = Date.now();
            clearTimeout(repeatTimeout);
            repeatTimeout = setTimeout(startRepeatLoop, REPEAT_DELAY);
          } else {
            // Clear repeat action and timeout if axis is released
            repeatAction = null;
            clearTimeout(repeatTimeout);
          }
        }
      }
    });
  });
}

function changeUiModeForWasmLoad() {
  $('#main-header').hide();
  $('#main-header').children().hide();
  $('#main-content').children().not('#listener, #wasmSpinner').hide();
  $('#wasmSpinner').css('display', 'inline-block');
  $('#wasmSpinnerLogo').show();
  $('#wasmSpinnerMessage').text(t('Loading Moonlight...'));
}

function moduleDidLoad() {
  loadHTTPCerts();
}

// Check if the application is running in a forced Game Mode variant based on Tizen AppMetaData
function checkForceGMVariant() {
  try {
    var metaData = tizen.application.getAppMetaData(appInfo.id);
    // Check if the AppMetaData contains the key-value pair indicating forced Game Mode
    if (metaData && metaData.some(m => m.key === 'http://samsung.com/tv/metadata/use.game.mode' && m.value === 'true')) {
      return true;
    }
  } catch (error) {
    console.warn('%c[index.js, checkForceGMVariant]', 'color: green;', 'Failed to probe AppMetaData for ForceGM check: ', error);
  }
  // Return false if the application is not running in a forced Game Mode variant
  return false;
}

// Formats the build version string based on the build type and commit information
function getBuildVersion(version) {
  // Append pre-release identifier and short commit SHA to the version number for development builds
  if (BUILD_TYPE === 'development' && BUILD_COMMIT) {
    return `${version} (pre-${BUILD_COMMIT})`;
  }
  // Return only the version number without any additional metadata for release builds
  return version;
}

// Handles repeated execution of the current action based on a specified interval
function repeatActionHandler() {
  // Check if repeat action is set and enough time has passed since the last invocation
  if (repeatAction && Date.now() - lastInvokeTime > REPEAT_INTERVAL) {
    repeatAction();
    // Update the last invocation time
    lastInvokeTime = Date.now();
  }
  // Check if repeat action is still set, then schedule the next execution frame
  if (repeatAction) {
    requestAnimationFrame(repeatActionHandler);
  } else {
    isRepeatLoopRunning = false;
  }
}

// Starts the loop that repeats the action, unless it runs already: one loop is enough, whatever set the action
function startRepeatLoop() {
  if (isRepeatLoopRunning || !repeatAction) {
    return;
  }
  isRepeatLoopRunning = true;
  requestAnimationFrame(repeatActionHandler);
}

// Runs a navigation action of the pad at once, and ignores another one that follows within the cooldown: a button that
// bounces, or a stick that is pushed and let go quickly, must not act twice. The pad used to wait 150 ms before every action.
function throttledNavigation(callback) {
  const now = Date.now();
  if (now - lastNavigationTime < NAVIGATION_COOLDOWN) {
    return;
  }
  lastNavigationTime = now;
  callback();
}

// Updates the card of a host: its state, the status pill and the action of the A button
function updateHostStatusIndicator(host) {
  var card = document.getElementById('host-container-' + host.serverUid);
  var pill = document.getElementById('host-status-' + host.serverUid);
  var action = document.getElementById('host-action-' + host.serverUid);

  // The card has one of four states, which the style of the card follows
  var state = 'unknown';
  if (host.online === true && host.paired) {
    state = 'online';
  } else if (host.online === true) {
    state = 'unpaired';
  } else if (host.online === false) {
    state = 'offline';
  }
  if (card) {
    card.setAttribute('data-state', state);
  }

  // The status pill says the state in words, and its color and shape say it again
  if (pill) {
    var labels = { online: 'Online', unpaired: 'Not paired', offline: 'Offline' };
    var modifiers = { online: ' ui-pill--ok', unpaired: ' ui-pill--warn', offline: ' ui-pill--mute' };
    pill.style.display = labels[state] ? '' : 'none';
    pill.className = 'ui-pill' + (modifiers[state] || '');
    pill.textContent = '';
    if (labels[state]) {
      var dot = document.createElement('span');
      dot.className = 'ui-pill__dot';
      var text = document.createElement('span');
      text.textContent = t(labels[state]);
      pill.appendChild(dot);
      pill.appendChild(text);
    }
  }

  // What the A button does with this card: open the library, pair, or wake the computer
  if (action) {
    var actionLabel = '';
    if (state === 'online') {
      actionLabel = 'Open library';
    } else if (state === 'unpaired') {
      actionLabel = 'Pair with PIN';
    } else if (state === 'offline' && host.autoWolEnabled === true) {
      actionLabel = 'Wake PC';
    }
    action.textContent = '';
    if (actionLabel) {
      var glyph = document.createElement('span');
      glyph.className = 'ui-glyph';
      glyph.setAttribute('aria-hidden', 'true');
      glyph.textContent = 'A';
      var label = document.createElement('span');
      label.textContent = t(actionLabel);
      action.appendChild(glyph);
      action.appendChild(label);
    }
  }
}

function beginBackgroundPollingOfHost(host) {
  // Clear any existing polling interval for this host before starting a new one.
  // Without this, every call to beginBackgroundPollingOfHost (e.g. on each navigation
  // back to the host view) would leak the old setInterval, causing multiple overlapping
  // poll loops that corrupt the _pollCompletionCallbacks deduplication guard and
  // prevent the host from ever recovering to the online state.
  endBackgroundPollingOfHost(host);
  var serverUid = host.serverUid;
  var pollingGeneration = (pollGenerations[serverUid] || 0) + 1;
  pollGenerations[serverUid] = pollingGeneration;
  // Ensure the key exists so the hasOwnProperty check in scheduleNextPoll passes
  activePolls[serverUid] = null;

  var isCurrentPoll = function() {
    return pollGenerations[serverUid] === pollingGeneration
      && Object.prototype.hasOwnProperty.call(activePolls, serverUid);
  };

  // Refresh server info before attempting to start background polling of the host
  var statusCheck = host.refreshServerInfo().then(function(ret) {
    if (!isCurrentPoll()) return;
    console.log('%c[index.js, beginBackgroundPollingOfHost]', 'color: green;', 'Starting background polling of host ' + host.serverUid, host, '\n' + host.toString()); // Logging both object (for console) and toString-ed object (for text logs)

    // The fast-path ping succeeded! Mark the host online instantly to prevent the UI from
    // flashing offline in the .finally block, and to skip the redundant 0-delay poll.
    host.online = true;
  }).catch(function(failedRefreshInfo) {
    if (!isCurrentPoll()) return;
    console.error('%c[index.js, beginBackgroundPollingOfHost]', 'color: green;', 'Error: Failed to refresh server info! Returned error was: ' + failedRefreshInfo + '! Failed server was: ' + '\n', host, '\n' + host.toString()); // Logging both object (for console) and toString-ed object (for text logs)

    // Set host to offline and clear the app list cache
    host.online = false;
    host._memCachedApplist = null;
  }).finally(function() {
    if (!isCurrentPoll()) return;
    // Update the UI after the network finishes
    updateHostStatusIndicator(host);

    // Reset poll state so that recovery polls from the interval below start with
    // a clean slate. Without this, stale _pollCompletionCallbacks entries from
    // previous (leaked) intervals can block the deduplication guard and prevent
    // pollServer from ever starting a new poll.
    // Note: resetting _consecutivePollFailures to 0 here is always safe. If the
    // host was previously online, this counter was already 0 (it is reset to 0 on
    // every successful poll). Online *recovery* (host.online = true) is set
    // unconditionally in pollServer's success callback regardless of this counter;
    // the counter only gates the *offline* direction (host.online = false after
    // >= 2 consecutive failures inside pollServer), so resetting it here does not
    // interfere with future offline detection either.
    host._consecutivePollFailures = 0;
    host._pollCompletionCallbacks = [];

    var scheduleNextPoll = function(delay) {
      // Stop if the poll was canceled (ID removed from activePolls)
      if (!isCurrentPoll()) return;

      activePolls[serverUid] = window.setTimeout(function() {
        // In case it was canceled while waiting
        if (!isCurrentPoll()) return;

        host.pollServer(function(returnedHost) {
          if (!isCurrentPoll()) return;
          // Update the UI after the network finishes
          updateHostStatusIndicator(returnedHost);

          // In case it was canceled while the network request was running
          if (!isCurrentPoll()) return;

          // Schedule the next poll for 5 seconds AFTER this one finished
          scheduleNextPoll(5000);
        });
      }, delay);
    };

    // Check if the host is currently online
    if (host.online) {
      // The host was already online, so start polling in the background now
      scheduleNextPoll(5000);
    } else {
      // The host was offline, so poll immediately to check the host's status
      scheduleNextPoll(0);
    }
  });
  hostStatusChecks[serverUid] = statusCheck;
  return statusCheck;
}

function startPollingHosts() {
  var pollPromises = [];
  for (var hostUID in hosts) {
    pollPromises.push(beginBackgroundPollingOfHost(hosts[hostUID]));
  }
  return Promise.all(pollPromises);
}

function endBackgroundPollingOfHost(host) {
  console.log('%c[index.js, endBackgroundPollingOfHost]', 'color: green;', 'Stopping background polling of host ' + host.serverUid, host, '\n' + host.toString()); // Logging both object (for console) and toString-ed object (for text logs)
  var serverUid = host.serverUid;
  pollGenerations[serverUid] = (pollGenerations[serverUid] || 0) + 1;
  // Clear the host's polling interval and remove it from the activePolls object
  if (Object.prototype.hasOwnProperty.call(activePolls, serverUid)) {
    if (activePolls[serverUid]) {
      window.clearTimeout(activePolls[serverUid]);
    }
    delete activePolls[serverUid];
  }
}

function stopPollingHosts() {
  for (var hostUID in hosts) {
    endBackgroundPollingOfHost(hosts[hostUID]);
  }
}

function snackbarLog(...args) {
  const translatedMessage = t(...args);
  console.log('%c[index.js, snackbarLog]', 'color: green;', ...args);
  var data = {
    message: translatedMessage,
    timeout: 2500
  };
  document.querySelector('#snackbar').MaterialSnackbar.showSnackbar(data);
}

function snackbarLogLong(...args) {
  const translatedMessage = t(...args);
  console.log('%c[index.js, snackbarLogLong]', 'color: green;', ...args);
  var data = {
    message: translatedMessage,
    timeout: 5000
  };
  document.querySelector('#snackbar').MaterialSnackbar.showSnackbar(data);
}

// Handle layout elements when displaying the Hosts view
function showHostsMode() {
  console.log('%c[index.js, showHostsMode]', 'color: green;', 'Entering "Show Hosts" mode.');
  if (typeof stopLaunchScreenGamepadCancel === 'function') {
    stopLaunchScreenGamepadCancel();
  }
  if (typeof appsGenerationGate !== 'undefined' && appsGenerationGate && typeof appsGenerationGate.cancel === 'function') {
    appsGenerationGate.cancel();
  }
  if (typeof cancelBoxArtDownloads === 'function') {
    cancelBoxArtDownloads();
  }
  if (typeof activeAppsHost !== 'undefined') {
    activeAppsHost = null;
  }
  if (typeof activeAppsList !== 'undefined') {
    activeAppsList = [];
  }
  if (typeof revokeBoxArtObjectUrls === 'function') {
    revokeBoxArtObjectUrls();
  }
  setTvScreenSaver(true);
  $('#header-logo').show();
  $('#main-header').show();
  $('.nav-menu-parent').show();
  $('#updateAppBtn').show();
  $('#settingsBtn').show();
  $('#supportBtn').show();
  $('#main-content').children().not('#listener, #loadingSpinner, #wasmSpinner').show();
  $('#settings-list').hide();
  $('#apps-screen').hide();
  $('#goBackBtn').hide();
  $('#restoreDefaultsBtn').hide();
  $('#quitRunningAppBtn').hide();
  $('#connection-warnings').css('display', 'none');
  $('#performance-stats').css('display', 'none');
  $('#main-content').removeClass('fullscreen');
  $('#listener').removeClass('fullscreen');

  // The interface gamepad loop may still be paused from a stream that ended some other way
  if (typeof Controller !== 'undefined' && Controller) {
    Controller.startWatching();
  }
  Navigation.start();
  Navigation.pop();
  // Stop any existing polls before starting new ones to prevent setInterval leaks.
  // Without this, navigating back to the host view multiple times accumulates
  // duplicate polling intervals for each host, which causes race conditions in
  // _pollCompletionCallbacks and prevents the host from recovering to online.
  stopPollingHosts();
  startPollingHosts();
}

// Show the Hosts grid
function showHosts() {
  // Stop navigation before showing the loading screen
  Navigation.stop();

  // Hide the main header and content before showing a loading screen
  $('#main-header').children().hide();
  $('#settings-list, #apps-screen').hide();

  // Show a spinner while the host list loads
  $('#wasmSpinner').css('display', 'inline-block');
  $('#wasmSpinnerLogo').hide();
  $('#wasmSpinnerMessage').text(t('Loading Hosts...'));

  setTimeout(() => {
    // Hide the spinner after successfully retrieving the host list
    $('#wasmSpinner').hide();

    // Show the main header after the loading screen is complete
    $('#main-header').children().show();

    // Navigate to the Hosts view
    showHostsMode();
  }, 500);

  setTimeout(() => {
    var lastOpenedHost = localStorage.getItem('lastOpenedHost');
    // `Views` is a constant of the page, not a property of window: the check used to be `window.Views` and never passed
    if (lastOpenedHost && typeof Views !== 'undefined' && Views.Hosts && Views.Hosts.view) {
      // The cards of the row are the containers of the hosts (the id used to be the one of a part of the card, which is never found here)
      var children = Views.Hosts.view.func();
      for (var i = 0; i < children.length; i++) {
        if (children[i].id === 'host-container-' + lastOpenedHost) {
          selectHostCard(i);
          break;
        }
      }
    }
    Navigation.switch();
  }, 500);
}

function restoreUiAfterWasmLoad() {
  // Stop navigation before showing the loading screen
  Navigation.stop();

  $('#main-header').children().not('#goBackBtn, #restoreDefaultsBtn, #quitRunningAppBtn').show();
  $('#main-content').children().not('#listener, #wasmSpinner, #settings-list, #apps-screen').show();
  $('#wasmSpinner').hide();
  $('#loadingSpinner').css('display', 'none');

  // Navigate to the Hosts view
  Navigation.push(Views.Hosts);
  showHostsMode();
  // Warm the remaining WASM stream workers in the background now that Hosts UI is visible
  fillThreadPool();
  // Set focus to current item and/or scroll to the current host row
  setTimeout(() => Navigation.switch(), 100);

  // Find mDNS host discovered using ServiceFinder (network service discovery)
  // findNvService(function(finder, opt_error) {
  //   if (finder.byService_['_nvstream._tcp']) {
  //     var ips = Object.keys(finder.byService_['_nvstream._tcp']);
  //     for (var i in ips) {
  //       var ip = ips[i];
  //       if (finder.byService_['_nvstream._tcp'][ip]) {
  //         var mDnsDiscoveredHost = new NvHTTP(ip, myUniqueid);
  //         mDnsDiscoveredHost.pollServer(function(returnedDiscoveredHost) {
  //           // Just drop this if the host doesn't respond
  //           if (!returnedDiscoveredHost.online) {
  //             return;
  //           }
  //           if (hosts[returnedDiscoveredHost.serverUid] != null) {
  //             // If we're seeing a host we've already seen before, update it for the current local IP
  //             hosts[returnedDiscoveredHost.serverUid].address = returnedDiscoveredHost.address;
  //             hosts[returnedDiscoveredHost.serverUid].updateExternalAddressIP4();
  //           } else {
  //             // Host must be in the grid before starting background polling
  //             addHostToGrid(returnedDiscoveredHost, true);
  //             beginBackgroundPollingOfHost(returnedDiscoveredHost);
  //           }
  //           saveHosts();
  //         });
  //       }
  //     }
  //   }
  // });


  // Automatically check for a new update after 10 seconds delay at application startup once every 24 hours
  setTimeout(() => checkForAppUpdatesAtStartup(), 10000);
}

// Handles the selection of a host, manages the connection, pairing process, including error handling
function hostChosen(host, onSuccessCallback) {
  // Check if a host is already being opened to prevent concurrent executions
  if (isHostOpening) {
    return;
  }

  // Set the flag to indicate that a host is currently being opened
  isHostOpening = true;

  // Check if a pairing request is already in progress to prevent multiple pairing attempts
  if (isPairingInProgress) {
    // Set the flag to indicate that a host is unable to be opened due to an ongoing pairing request
    isHostOpening = false;
    snackbarLogLong('A pairing request is currently in progress. Please wait for it to timeout or finish before trying again.');
    return;
  }
  localStorage.setItem('lastOpenedHost', host.serverUid);

  // The host was not heard from yet (the application just started): its answer decides, not a guess that it is offline
  if (host.online == null && hostStatusChecks[host.serverUid]) {
    isHostOpening = false;
    hostStatusChecks[host.serverUid].then(function() {
      if (host.online != null) {
        hostChosen(host, onSuccessCallback);
      }
    });
    return;
  }

  // If the host is already offline or fails to connect, notify the user.
  if (!host.online) {
    // Set the flag to indicate that a host is unable to be opened due to being offline or failing to connect
    isHostOpening = false;
    // Only show the Wake PC dialog if the user has explicitly enabled per-host Auto WOL toggle
    if (host.autoWolEnabled === true) {
      autoWolDialog(host, function() {
        // Success callback: The host is now online.
        if (onSuccessCallback) {
          onSuccessCallback();
        } else {
          // Re-call hostChosen(host) to proceed normally.
          hostChosen(host);
        }
      });
    } else {
      // Let the user know what to do to bring the host back online and until then, we'll be back to the previous view.
      console.error('%c[index.js, hostChosen]', 'color: green;', 'Error: Connection to host failed or host is offline!');
      snackbarLogLong('Failed to connect to %1$s. Ensure Sunshine is running on your host PC or GameStream is enabled in GeForce Experience SHIELD settings.', 'the host');
    }
    return;
  }

  // Avoid delay from other polling during pairing
  stopPollingHosts();

  api = host;
  // If the host is not yet paired or has been removed from the server, go to the pairing flow.
  if (!host.paired) {
    // Continue with the pairing flow
    pairingDialog(host, function() {
      // After pairing the host, save the host object, show the apps, and navigate to the Apps view
      saveHosts();
      Navigation.push(Views.Apps);
      showApps(host).then(() => {
        // Scroll to the current game row
        Navigation.switch();
        // Switch to Apps view
        Navigation.change(Views.Apps);
      }, handleShowAppsNavigationFailure).catch(console.error).finally(() => {
        // Reset the flag once the apps list was shown or failed to show
        isHostOpening = false;
      });
    }, function() {
      // Reset the flag to indicate that a host failed due to unsuccessful pairing
      isHostOpening = false;
      // Resume background polling after the pairing flow
      startPollingHosts();
    });
  } else {
    // But if the host is already paired and online, then we show the apps and navigate to the Apps view as usual.
    Navigation.push(Views.Apps);
    showApps(host).then(() => {
      // Scroll to the current game row
      Navigation.switch();
      // Switch to Apps view
      Navigation.change(Views.Apps);
    }, handleShowAppsNavigationFailure).catch(console.error).finally(() => {
      // Reset the flag once the apps list was shown or failed to show
      isHostOpening = false;
    });
  }
}

// Handles the change of input mode based on the state of the IP address field mode switch
function handleIpAddressFieldMode() {
  // Finds the existing switch, input field, and select fields elements
  const ipAddressFieldModeSwitch = document.getElementById('ipAddressFieldModeSwitch');
  const ipAddressInputField = document.getElementById('ipAddressInputField');
  const ipAddressSelectFields = document.getElementById('ipAddressSelectFields');
  const ipAddressInput = document.getElementById('ipAddressTextInput');
  const textField = ipAddressInput ? ipAddressInput.closest('.mdl-textfield') : null;

  // Checks if the IP address field mode switch is checked
  if (ipAddressFieldModeSwitch.checked) {
    // Hides the input field and shows the select field
    ipAddressInputField.style.display = 'none';
    ipAddressSelectFields.style.display = 'block';
    if (ipAddressInput && textField) {
      ipAddressInput.setCustomValidity('');
      textField.classList.remove('is-invalid');
    }
  } else {
    // Shows the input field and hides the select field
    ipAddressInputField.style.display = 'block';
    ipAddressSelectFields.style.display = 'none';
    updateIpAddressInputValidationState();
  }
}

// Populates the select IP address fields with options from a specified range
function populateSelectFields(element, start, end, selectedValue) {
  // Iterate through the range from start to end
  for (let i = start; i <= end; i++) {
    // Create a new option element
    const option = document.createElement('option');
    // Set the value and text of the option to the current iteration value
    option.value = i;
    option.text = i;
    // Checks if the current iteration value matches the selected value
    if (i === selectedValue) {
      // Mark the option as selected
      option.selected = true;
    }
    // Append the created option to the select element
    element.appendChild(option);
  }
}

// Initialize the IP address select fields with predefined values
function initIpAddressFields() {
  // Find the existing select fields elements and set the values
  const ipAddressFields = [
    { element: 'ipAddressField1', selectedValue: 192 },
    { element: 'ipAddressField2', selectedValue: 168 },
    { element: 'ipAddressField3', selectedValue: 0 },
    { element: 'ipAddressField4', selectedValue: 0 },
  ];

  // Populate each IP address field with the selected values
  ipAddressFields.forEach(ipAddressField => {
    const element = document.getElementById(ipAddressField.element);
    populateSelectFields(element, 0, 255, ipAddressField.selectedValue);
  });
}

function filterUnsupportedResolutions() {
  $('.videoResolutionMenu li').each(function() {
    var resData = $(this).data('value');
    if (resData) {
      var resWidth = parseInt(resData.split(':')[0], 10);
      if (resWidth > maxSupportedWidth) {
        $(this).addClass('mdl-menu__item--full-bleed-divider unsupported-resolution');
        $(this).attr('disabled', 'disabled');
        $(this).text($(this).text() + ' [Unsupported]');
      }
    }
  });
}

function isValidPort(port) {
  return Number.isInteger(port) && port > 0 && port <= 65535;
}

function isValidHostAddress(address) {
  if (!address) {
    return false;
  }

  // IPv4 regex
  const ipv4Regex = /^(?:(?:25[0-5]|2[0-4][0-9]|[01]?[0-9][0-9]?)\.){3}(?:25[0-5]|2[0-4][0-9]|[01]?[0-9][0-9]?)$/;
  
  // IPv6 regex
  const ipv6Regex = /^(([0-9a-fA-F]{1,4}:){7,7}[0-9a-fA-F]{1,4}|([0-9a-fA-F]{1,4}:){1,7}:|([0-9a-fA-F]{1,4}:){1,6}:[0-9a-fA-F]{1,4}|([0-9a-fA-F]{1,4}:){1,5}(:[0-9a-fA-F]{1,4}){1,2}|([0-9a-fA-F]{1,4}:){1,4}(:[0-9a-fA-F]{1,4}){1,3}|([0-9a-fA-F]{1,4}:){1,3}(:[0-9a-fA-F]{1,4}){1,4}|([0-9a-fA-F]{1,4}:){1,2}(:[0-9a-fA-F]{1,4}){1,5}|[0-9a-fA-F]{1,4}:((:[0-9a-fA-F]{1,4}){1,6})|:((:[0-9a-fA-F]{1,4}){1,7}|:))$/;
  
  // Hostname regex (FQDN or short hostname)
  const hostnameRegex = /^(([a-zA-Z0-9]|[a-zA-Z0-9][a-zA-Z0-9\-]*[a-zA-Z0-9])\.)*([A-Za-z0-9]|[A-Za-z0-9][A-Za-z0-9\-]*[A-Za-z0-9])$/;

  return ipv4Regex.test(address) || ipv6Regex.test(address) || hostnameRegex.test(address);
}

function isPotentialAddressWithOptionalPort(rawInput) {
  const input = (rawInput || '').trim();
  if (!input) {
    return true;
  }

  // Relaxed validation while typing: allow alphanumeric, dots, hyphens, colons, and brackets
  return /^[a-zA-Z0-9.:\[\]\-]*$/.test(input);
}

function updateIpAddressInputValidationState() {
  const ipAddressInput = document.getElementById('ipAddressTextInput');
  const textField = ipAddressInput ? ipAddressInput.closest('.mdl-textfield') : null;
  const usingSelectFields = $('#ipAddressFieldModeSwitch').prop('checked');

  if (!ipAddressInput || !textField || usingSelectFields) {
    return;
  }

  const inputValue = ipAddressInput.value;
  const isPotentialValue = isPotentialAddressWithOptionalPort(inputValue);

  if (!inputValue.trim()) {
    ipAddressInput.setCustomValidity('');
    textField.classList.remove('is-invalid');
    return;
  }

  if (isPotentialValue) {
    ipAddressInput.setCustomValidity('');
    textField.classList.remove('is-invalid');
  } else {
    ipAddressInput.setCustomValidity('invalid-host');
    textField.classList.add('is-invalid');
  }
}

function parseHostAndPortInput(rawInput) {
  const input = (rawInput || '').trim();

  if (!input) {
    return { valid: false, error: t('Please enter a valid host address!') };
  }

  let hostPart = input;
  let portPart = '';

  // Check for IPv6 with port like [fe80::1]:47989
  const ipv6PortMatch = input.match(/^\[(.*)\]:(\d+)$/);
  // Check for IPv6 surrounded by brackets without port like [fe80::1]
  const ipv6BracketMatch = input.match(/^\[(.*)\]$/);
  
  if (ipv6PortMatch) {
    hostPart = ipv6PortMatch[1];
    portPart = ipv6PortMatch[2];
  } else if (ipv6BracketMatch) {
    hostPart = ipv6BracketMatch[1];
  } else {
    // Check if it has a port but is not an IPv6 address
    const firstColon = input.indexOf(':');
    const lastColon = input.lastIndexOf(':');
    
    if (firstColon > 0 && firstColon === lastColon) {
      hostPart = input.substring(0, firstColon).trim();
      portPart = input.substring(firstColon + 1).trim();
    } else {
      hostPart = input;
    }
  }

  if (!hostPart) {
    return { valid: false, error: t('Please enter a valid host address!') };
  }

  if (!isValidHostAddress(hostPart)) {
    return { valid: false, error: t('Please enter a valid host address!') };
  }

  if (portPart) {
    if (!/^\d{1,5}$/.test(portPart)) {
      return { valid: false, error: t('Port must be a numeric value between 1 and 65535!') };
    }

    const parsedPort = parseInt(portPart, 10);
    if (!isValidPort(parsedPort)) {
      return { valid: false, error: t('Please enter a valid port number between 1 and 65535!') };
    }

    return { valid: true, addr: hostPart, port: parsedPort };
  }

  return { valid: true, addr: hostPart, port: 47989 };
}

// If the `Add Host +` is selected on the host grid, then show the 
// Add Host dialog to enter the connection details for the host PC
function addHostDialog() {
  if (typeof window.abortSubnetScan === 'function') window.abortSubnetScan();
  // Find the existing overlay and dialog elements
  var addHostOverlay = document.querySelector('#addHostDialogOverlay');
  var addHostDialog = document.querySelector('#addHostDialog');

  function resetAddHostControls() {
    $('#continueAddHost').removeClass('mdl-button--disabled').prop('disabled', false);
    $('#ipAddressTextInput').val('');
    updateIpAddressInputValidationState();
    initIpAddressFields();
  }

  function finishAddHostOperation(generation) {
    if (addHostGenerationGate.isCurrent(generation)) {
      resetAddHostControls();
    }
  }
  
  // Show the dialog and push the view
  addHostOverlay.style.display = 'flex';
  addHostDialog.showModal();
  isDialogOpen = true;
  Navigation.push(Views.AddHostDialog);
  updateIpAddressInputValidationState();
  // Remove focus from any current active element
  document.activeElement.blur();

  // Cancel the operation if the Cancel button is pressed
  $('#cancelAddHost').off('click');
  $('#cancelAddHost').on('click', function() {
    console.log('%c[index.js, addHostDialog]', 'color: green;', 'Closing app dialog and returning.');
    addHostGenerationGate.cancel();
    addHostOverlay.style.display = 'none';
    addHostDialog.close();
    isDialogOpen = false;
    Navigation.pop();
    resetAddHostControls();
  });

  // Send a connection request if the Continue button is pressed
  $('#continueAddHost').off('click');
  $('#continueAddHost').on('click', function() {
    console.log('%c[index.js, addHostDialog]', 'color: green;', 'Adding host, closing app dialog, and returning.');
    // Get the IP address value from the input field or select fields
    var inputHost;
    if ($('#ipAddressFieldModeSwitch').prop('checked')) {
      var ipAddressField1 = $('#ipAddressField1').val();
      var ipAddressField2 = $('#ipAddressField2').val();
      var ipAddressField3 = $('#ipAddressField3').val();
      var ipAddressField4 = $('#ipAddressField4').val();
      inputHost = ipAddressField1 + '.' + ipAddressField2 + '.' + ipAddressField3 + '.' + ipAddressField4;
    } else {
      inputHost = $('#ipAddressTextInput').val();
    }
    // Get the IP address and port from the input and validate them
    var parsedHostInput;
    if ($('#ipAddressFieldModeSwitch').prop('checked')) {
      // Select fields only provide IP octets, so always use default HTTP port
      parsedHostInput = { valid: true, addr: inputHost, port: 47989 };
    } else {
      parsedHostInput = parseHostAndPortInput(inputHost);
    }
    // If the input is invalid, show an error message and return early
    if (!parsedHostInput.valid) {
      snackbarLog(parsedHostInput.error);
      return;
    }
    var addHostGeneration = addHostGenerationGate.begin();
    $('#continueAddHost').addClass('mdl-button--disabled').prop('disabled', true);
    Navigation.switch();
    // Send a connection request to the Host object based on the given IP address
    var _nvhttpHost = new NvHTTP(parsedHostInput.addr, myUniqueid, parsedHostInput.addr);
    _nvhttpHost.httpPort = parsedHostInput.port;
    console.log('%c[index.js, addHostDialog]', 'color: green;', 'Sending connection request to host address ' + _nvhttpHost.hostname);
    Promise.resolve().then(function() {
      return _nvhttpHost.refreshServerInfoAtAddress(parsedHostInput.addr);
    }).then(function(success) {
      if (!addHostGenerationGate.isCurrent(addHostGeneration)) return;
      // Explicit manual addition clears the session-only auto-discovery tombstone.
      delete removedHostUids[_nvhttpHost.serverUid];
      snackbarLog('Connecting to %1$s...', _nvhttpHost.hostname);
      // Close the dialog if the user has provided the IP address
      console.log('%c[index.js, addHostDialog]', 'color: green;', 'Closing app dialog and returning.');
      addHostOverlay.style.display = 'none';
      addHostDialog.close();
      isDialogOpen = false;
      Navigation.pop();
      // Avoid delay from other polling during pairing
      stopPollingHosts();
      // Check if we already have record of this host. If so, we'll
      // need the PPK string to ensure our pairing status is accurate.
      if (hosts[_nvhttpHost.serverUid] != null) {
        // Update the addresses
        hosts[_nvhttpHost.serverUid].address = _nvhttpHost.address;
        hosts[_nvhttpHost.serverUid].userEnteredAddress = _nvhttpHost.userEnteredAddress;
        hosts[_nvhttpHost.serverUid].httpPort = _nvhttpHost.httpPort;
        // Use the host in the array directly to ensure the PPK propagates after pairing
        pairingDialog(hosts[_nvhttpHost.serverUid], function() {
          saveHosts();
          startPollingHosts();
        }, function() {
          // Resume background polling after the pairing flow
          startPollingHosts();
        });
      } else {
        pairingDialog(_nvhttpHost, function() {
          // Add the host to the grid after successful pairing
          addHostToGrid(_nvhttpHost);
          saveHosts();
          startPollingHosts();
        }, function() {
          // Resume background polling after the pairing flow
          startPollingHosts();
        });
      }
    }.bind(this), function(failure) {
      if (!addHostGenerationGate.isCurrent(addHostGeneration)) return;
      console.error('%c[index.js, addHostDialog]', 'color: green;', 'Error: Failed API object:\n', _nvhttpHost, '\n' + _nvhttpHost.toString()); // Logging both object (for console) and toString-ed object (for text logs)
      snackbarLogLong('Failed to connect to %1$s. Ensure Sunshine is running on your host PC or GameStream is enabled in GeForce Experience SHIELD settings.', _nvhttpHost.hostname || t('the host'));
    }.bind(this)).then(function() {
      finishAddHostOperation(addHostGeneration);
    }, function(error) {
      if (addHostGenerationGate.isCurrent(addHostGeneration)) {
        console.error('%c[index.js, addHostDialog]', 'color: green;', 'Error: Add Host processing failed unexpectedly:', error);
      }
      finishAddHostOperation(addHostGeneration);
    });
  });
}

// Show the Pairing dialog before pairing with the given NvHTTP host object. Returns whether the pairing was successful or failed.
function pairingDialog(nvhttpHost, onSuccess, onFailure) {
  if (typeof window.abortSubnetScan === 'function') window.abortSubnetScan();
  if (!onFailure) {
    onFailure = function() {}
  }
  var pairingGeneration = pairingGenerationGate.begin();

  if (!pairingCert) {
    console.warn('%c[index.js, pairingDialog]', 'color: green;', 'Warning: Pairing certificate is not generated yet. Please ensure Wasm is initialized properly!');
    snackbarLogLong('Something went wrong with the pairing certificate. Please try pairing with the host PC again.');
    onFailure();
    return;
  }

  nvhttpHost.pollServer(function(returnedNvHTTPHost) {
    if (!pairingGenerationGate.isCurrent(pairingGeneration)) return;
    if (!returnedNvHTTPHost.online) {
      if (!pairingGenerationGate.isCurrent(pairingGeneration)) return;
      console.error('%c[index.js, pairingDialog]', 'color: green;', 'Error: Failed to connect to ' + nvhttpHost.hostname + '. Ensure your host PC is online!', nvhttpHost, '\n' + nvhttpHost.toString()); // Logging both object (for console) and toString-ed object (for text logs)
      snackbarLogLong('Failed to connect to %1$s. Ensure Sunshine is running on your host PC or GameStream is enabled in GeForce Experience SHIELD settings.', nvhttpHost.hostname || t('the host'));
      onFailure();
      return;
    }

    if (nvhttpHost.paired) {
      if (!pairingGenerationGate.isCurrent(pairingGeneration)) return;
      onSuccess();
      return;
    }

    if (nvhttpHost.currentGame != 0) {
      if (!pairingGenerationGate.isCurrent(pairingGeneration)) return;
      snackbarLogLong('%1$s is currently in a game session. Please quit the running app or restart the computer, then try again.', nvhttpHost.hostname);
      onFailure();
      return;
    }
    if (!pairingGenerationGate.isCurrent(pairingGeneration)) return;

    // Find the existing overlay and dialog elements
    var pairingOverlay = document.querySelector('#pairingDialogOverlay');
    var pairingDialog = document.querySelector('#pairingDialog');
    var pinValue = (typeof cryptoRand === 'function' && typeof window !== 'undefined' && window.crypto && typeof window.crypto.getRandomValues === 'function')
      ? cryptoRand(10000)
      : (Math.random() * 10000 | 0);
    var randomNumber = String('0000' + pinValue).slice(-4);

    // Rollback to 'Cancel' button text when opening
    $('#cancelPairing').text(t('Cancel'));

    // Change the dialog text element to include the random PIN number
    $('#pairingDialogText').html(
      t('Please enter the following PIN on the target PC: %1$s<br><br>', randomNumber) +
      t('If your host PC is running Sunshine (all GPUs), navigate to the Sunshine Web UI to enter the PIN.<br><br>') +
      t('Alternatively, if your host PC has NVIDIA GameStream (NVIDIA-only), navigate to the GeForce Experience to enter the PIN.<br><br>') +
      t('This dialog will close once the pairing is complete.')
    );

    // Show the dialog and push the view
    pairingOverlay.style.display = 'flex';
    pairingDialog.showModal();
    isDialogOpen = true;
    Navigation.push(Views.PairingDialog);

    isPairingInProgress = true;
    wasPairingCanceled = false;

    // Cancel the operation if the Cancel button is pressed
    $('#cancelPairing').off('click');
    $('#cancelPairing').on('click', function() {
      console.log('%c[index.js, pairingDialog]', 'color: green;', 'Closing app dialog and returning.');
      pairingGenerationGate.cancel();
      nvhttpHost.cancelPairingRequest();
      wasPairingCanceled = true;
      isPairingInProgress = false;
      pairingOverlay.style.display = 'none';
      pairingDialog.close();
      isDialogOpen = false;
      Navigation.pop();
    });

    console.log('%c[index.js, pairingDialog]', 'color: green;', 'Sending pairing request to ' + nvhttpHost.hostname);
    if (!pairingGenerationGate.isCurrent(pairingGeneration)) return;
    nvhttpHost.pair(randomNumber).then(function() {
      if (!pairingGenerationGate.isCurrent(pairingGeneration)) return;
      isPairingInProgress = false;
      snackbarLog('Successfully paired with %1$s', nvhttpHost.hostname);
      // Close the dialog if the pairing was successful
      console.log('%c[index.js, pairingDialog]', 'color: green;', 'Closing app dialog and returning.');
      pairingOverlay.style.display = 'none';
      pairingDialog.close();
      isDialogOpen = false;
      Navigation.pop();
      onSuccess();
    }, function(failedPairing) {
      if (!pairingGenerationGate.isCurrent(pairingGeneration)) return;
      isPairingInProgress = false;
      if (wasPairingCanceled) {
        console.log('%c[index.js, pairingDialog]', 'color: green;', 'Ignored pairing failure due to cancellation.');
        // Still let the caller recover, so the host can be selected again and the hosts are polled again
        onFailure();
        return;
      }
      console.error('%c[index.js, pairingDialog]', 'color: green;', 'Error: Failed API object:\n', nvhttpHost, '\n' + nvhttpHost.toString()); // Logging both object (for console) and toString-ed object (for text logs)
      snackbarLog('Failed to pair with %1$s', nvhttpHost.hostname);
      // Keep the modal opened, but change the button for "Close"
      $('#cancelPairing').text(t('Close'));

      // If the host is already in a streaming session or failed during pairing,
      // change the dialog text element to include the hostname and display the returned error message
      if (String(failedPairing) === '-10') {
        $('#pairingDialogText').html(t('Error: Wrong PIN for %1$s.<br><br>Check the PIN you entered on the host and try pairing again.', escapeHTML(nvhttpHost.hostname)));
      } else if (nvhttpHost.currentGame != 0) {
        $('#pairingDialogText').html(t('Error: %1$s is currently busy!<br><br>You must stop the running app in order to pair with the host.', escapeHTML(nvhttpHost.hostname)));
      } else {
        $('#pairingDialogText').html(t('Error: Failed to pair with %1$s.<br><br>Please, try pairing with the host again.', escapeHTML(nvhttpHost.hostname)));
      }
      onFailure();
    });
  });
}

function autoWolDialog(host, onSuccess, onCancel) {
  var autoWolGeneration = autoWolGenerationGate.begin();
  var autoWolOverlay = document.querySelector('#autoWolDialogOverlay');
  var autoWolDialog = document.querySelector('#autoWolDialog');

  var isCurrent = function() {
    if (!autoWolGenerationGate.isCurrent(autoWolGeneration)) return false;
    if (!host.serverUid) return true;
    if (removedHostUids[host.serverUid]) return false;
    return !hosts[host.serverUid] || hosts[host.serverUid] === host;
  };

  // Reset the button text to their default state
  $('#cancelAutoWol').html(t('Cancel'));
  Views.AutoWolDialog.view.reset();

  // Set the checkbox state based on the host's autoWolEnabled property
  if (host.autoWolEnabled === true) {
    document.querySelector('#autoWolCheckboxBtn').MaterialSwitch.on();
  } else {
    document.querySelector('#autoWolCheckboxBtn').MaterialSwitch.off();
  }

  // Attach onchange event listener to the Auto WOL checkbox
  $('#autoWolCheckboxSwitch').off('change');
  $('#autoWolCheckboxSwitch').on('change', function() {
    host.autoWolEnabled = $(this).prop('checked');
    console.log('%c[index.js, autoWolDialog]', 'color: green;', 'Host autoWolEnabled set to: ' + host.autoWolEnabled);
    saveHosts();
  });

  autoWolOverlay.style.display = 'flex';
  autoWolDialog.showModal();
  isDialogOpen = true;
  Navigation.push(Views.AutoWolDialog);
  focusElement('cancelAutoWol');

  var isPolling = true;
  var pollTimeout = null;
  var hasFailed = false;
  var errorMessage = '';

  var stopPollingTasks = function() {
    isPolling = false;
    if (pollTimeout) clearTimeout(pollTimeout);
  };

  var cleanup = function() {
    stopPollingTasks();
    if (!isCurrent()) return;
    autoWolGenerationGate.cancel();
    autoWolOverlay.style.display = 'none';
    autoWolDialog.close();
    isDialogOpen = false;
    Navigation.pop();
  };

  var sendWakeRequest = function() {
    $('#autoWolDialogText').html(t('Sending a Wake-on-LAN request to %1$s...', escapeHTML(host.hostname)));

    host.sendWOL().then(function(msg) {
      if (!isCurrent()) return;
      if (msg) console.log('%c[index.js, autoWolDialog]', 'color: green;', msg);
      $('#autoWolDialogText').html(
        t('Wake-on-LAN request sent to %1$s.', escapeHTML(host.hostname)) + '<br><br>' +
        t('Waiting for the host PC to wake up and connect to the network...')
      );

      var pollLoop = function() {
        if (!isPolling || !isCurrent()) return;

        // Continuously sweep the subnet to catch the host if it wakes up with a new DHCP IP
        var scanPromise = (typeof startSubnetScanner === 'function')
          ? Promise.resolve(startSubnetScanner()).catch(function(e){
              console.warn('%c[index.js, autoWolDialog]', 'color: orange;', 'Subnet scan failed during WOL wait, continuing to poll:', e);
            })
          : Promise.resolve();

        scanPromise.then(function() {
          if (!isPolling || !isCurrent()) return;
          
          host.pollServer(function(returnedHost) {
            if (!isPolling || !isCurrent()) return;

            if (returnedHost.online) {
              cleanup();
              if (onSuccess) onSuccess();

              // Instantly update the UI to remove the offline styling
              updateHostStatusIndicator(returnedHost);
            } else {
              // Wait 1 second AFTER the previous poll finished before starting the next one.
              // This prevents rapid CPU spinning if the network drops temporarily and requests 
              // fail instantly, while still keeping the WOL check feeling responsive.
              pollTimeout = setTimeout(pollLoop, 1000);
            }
          });
        });
      };

      // Kick off the sequential polling loop
      pollLoop();

    }).catch(function(error) {
      if (!isCurrent()) return;
      hasFailed = true;
      stopPollingTasks();

      errorMessage = typeof error === 'string' ? error : (error && error.message ? error.message : 'Unknown error');
      var translatedError = replaceKnownWolErrorLabels(errorMessage);
      $('#autoWolDialogText').html(
        t('Failed to send Wake-on-LAN request to %1$s!', escapeHTML(host.hostname)) + '<br><br>' +
        t('Error: %1$s', translatedError)
      );
      // Change the button text to "OK" to indicate that the user can acknowledge the failure
      $('#cancelAutoWol').html(t('OK'));
    });
  };

  $('#cancelAutoWol').off('click');
  $('#cancelAutoWol').on('click', function() {
    if (hasFailed) {
      console.error('%c[index.js, autoWolDialog]', 'color: green;', 'Wake-on-LAN request failed: ' + errorMessage);
    } else {
      console.log('%c[index.js, autoWolDialog]', 'color: green;', 'Wake-on-LAN request canceled by user.');
    }
    cleanup();
    if (onCancel) onCancel();
  });

  // Send wake request immediately since user explicitly opened the Wake PC menu
  sendWakeRequest();
}

// Selects the card at the given place of the row of hosts. The mark and the focus move with the selection when the row shows them,
// so that one card is highlighted and it is the one that the A button acts on
function selectHostCard(index) {
  var view = Views.Hosts.view;
  var cards = Array.prototype.slice.call(view.func());
  if (cards.length === 0) {
    return;
  }
  var marked = cards.filter(function(card) { return card.classList.contains('hovered'); });
  var focused = cards.indexOf(document.activeElement) >= 0;
  marked.forEach(function(card) { unmark(card); });
  view.index = Math.max(0, Math.min(index, cards.length - 1));
  if (marked.length > 0) {
    mark(cards[view.index]);
  }
  if (focused) {
    focusElement(cards[view.index]);
  }
}

// Add the new NvHTTP Host object inside the host grid
function addHostToGrid(host, ismDNSDiscovered) {
  // Create the host card with the appropriate attributes; its state is set by updateHostStatusIndicator()
  var hostContainer = $('<div>', {
    id: 'host-container-' + host.serverUid,
    class: 'host-container ui-card ui-fx',
    role: 'link',
    tabindex: 0,
    'aria-label': host.hostname,
    'data-state': 'unknown'
  });

  // The top row: the icon of a computer and the status pill
  var hostCell = $('<div>', {
    id: 'host-' + host.serverUid,
    class: 'ui-card__top'
  });
  var hostIcon = $('<div>', { class: 'ui-card__icon' }).html(
    '<svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/></svg>');
  var hostStatusIndicator = $('<span>', {
    id: 'host-status-' + host.serverUid,
    class: 'ui-pill'
  });
  hostCell.append(hostIcon, hostStatusIndicator);

  // The name and the address of the host
  var hostTitle = $('<div>', { class: 'host-title' });
  hostTitle.append($('<span>', { class: 'host-text', text: host.hostname }));
  var hostAddress = $('<div>', { class: 'host-address', text: host.address });
  var hostMain = $('<div>', { class: 'ui-card__main' }).append(hostTitle, hostAddress);

  // The foot: what the A button does, and the button that opens the menu of the host (the X button)
  var hostAction = $('<div>', {
    id: 'host-action-' + host.serverUid,
    class: 'host-action'
  });
  var hostMenu = $('<div>', {
    id: 'hostMenuButton-' + host.serverUid,
    class: 'host-menu',
    role: 'button',
    tabindex: 0,
    'aria-label': host.hostname + ' menu'
  });
  hostMenu.append(
    $('<span>', { class: 'ui-glyph', 'aria-hidden': 'true', text: 'X' }),
    $('<span>', { text: t('Options') }));
  var hostFoot = $('<div>', { class: 'ui-card__foot' }).append(hostAction, hostMenu);

  hostContainer.append(hostCell, hostMain, hostFoot);

  // Attach the click event listener to the host container
  hostContainer.off('click');
  hostContainer.on('click', function() {
    // Prevent further clicks
    if (isClickPrevented) {
      return;
    }
    // Block subsequent clicks immediately
    isClickPrevented = true;
    // Select the host when the Click key is pressed
    hostChosen(host);
    // Reset the click flag after 2 second delay
    setTimeout(() => isClickPrevented = false, 2000);
  });

  // Attach the click event listener to the host menu button
  hostMenu.off('click');
  hostMenu.on('click', function(e) {
    // Prevent the click event from propagating to the host container
    e.stopPropagation();
    // Select the host menu button when the Click key is pressed
    hostMenuDialog(host);
  });

  // The add host card stays the last one in the row. A card that is put before the selected one moves it one place on: the row
  // starts with the add host card alone and marked, and the first host used to take its place in the selection while the mark stayed
  // where it was, so two cards were highlighted. The selection stays on the card that had it, except that the first host of the row
  // takes it from the add host card, and so does the host that was opened last while the stored hosts are loaded.
  var cardsBefore = Array.prototype.slice.call(Views.Hosts.view.func());
  var selectedBefore = cardsBefore[Views.Hosts.view.index];
  $('#addHostContainer').before(hostContainer);
  var cardsAfter = Array.prototype.slice.call(Views.Hosts.view.func());
  var isFirstHost = cardsBefore.length <= 1;
  var isLastOpenedHost = !isHostsLoaded && localStorage.getItem('lastOpenedHost') === String(host.serverUid);
  var selectedAfter = (isFirstHost || isLastOpenedHost) ? cardsAfter.indexOf(hostContainer[0]) : cardsAfter.indexOf(selectedBefore);
  selectHostCard(selectedAfter >= 0 ? selectedAfter : 0);

  // Store the host object in the hosts array using its server UID as the key
  hosts[host.serverUid] = host;

  // Set initial status
  updateHostStatusIndicator(host);

  // Update the host's external IPv4 address if it was discovered via mDNS
  if (ismDNSDiscovered) {
    hosts[host.serverUid].updateExternalAddressIP4();
  }
}

// Function to correctly update and store the valid MAC address of the host in IndexedDB
function updateMacAddress(host) {
  getData('hosts', function(previousValue) {
    var dbHosts = previousValue.hosts != null ? previousValue.hosts : {};
    if (host.macAddress != '00:00:00:00:00:00') {
      if (dbHosts[host.serverUid] && dbHosts[host.serverUid].macAddress != host.macAddress) {
        console.log('%c[index.js, updateMacAddress]', 'color: green;', 'Updated MAC address for host ' + host.hostname + ' from ' + dbHosts[host.serverUid].macAddress + ' to ' + host.macAddress);
        if (hosts[host.serverUid]) {
          hosts[host.serverUid].macAddress = host.macAddress;
        }
        saveHosts();
      }
    }
  });
}

// Show the Host Menu dialog with host button options
function hostMenuDialog(host) {
  // Create an overlay for the dialog and append it to the body
  var hostMenuDialogOverlay = $('<div>', {
    id: 'hostMenuDialogOverlay-' + host.serverUid,
    class: 'dialog-overlay'
  }).appendTo(document.body);

  // Create the dialog element and append it to the overlay
  var hostMenuDialog = $('<dialog>', {
    id: 'hostMenuDialog-' + host.serverUid,
    class: 'mdl-dialog'
  }).appendTo(hostMenuDialogOverlay);

  // Add the dialog title with the host's name
  $('<h3>', {
    id: 'hostMenuDialogTitle-' + host.serverUid,
    class: 'mdl-dialog__title',
    text: host.hostname
  }).appendTo(hostMenuDialog);

  // Create a content section inside the dialog
  var hostMenuDialogContent = $('<div>', {
    class: 'mdl-dialog__content'
  }).appendTo(hostMenuDialog);

  // Define the options for the menu with the corresponding attributes
  var hostMenuDialogOptions = [
    {
      id: 'refreshApps-' + host.hostname,
      class: 'host-menu-button',
      'data-i18n': 'Refresh apps',
      text: t('Refresh apps'),
      disabled: !host.online,
      action: function() {
        // Refresh the list of apps for the target host
        snackbarLogLong('Refreshing the list of %1$s applications...', host.hostname);
        Promise.resolve(host.clearBoxArt()).catch(function() {}).then(function() {
          if (_isSmartHubSupported && _previewApps[host.serverUid] && _previewApps[host.serverUid].apps) {
            _previewApps[host.serverUid].apps.forEach(function(app) {
              delete app.imageUri;
              delete app.txtPath;
            });
          }
          return host.getAppListWithCacheFlush();
        }).then(function(appList) {
          if (typeof window.onHostAppListRefreshed === 'function') {
            window.onHostAppListRefreshed(host, appList, true);
          }
        }).catch(function(err) {
          console.error('%c[index.js, hostMenuDialog]', 'color: green;', 'Error refreshing app list for ' + host.hostname + ':', err);
        });
      }
    },
    {
      id: 'wakeHost-' + host.hostname,
      class: 'host-menu-button',
      'data-i18n': 'Wake PC',
      text: t('Wake PC'),
      disabled: host.online,
      action: function() {
        // Check if MAC is randomized
        if (isRandomMacAddress(host.macAddress)) {
          // Show warning dialog for randomized MAC addresses
          setTimeout(() => wakeOnLanWarningDialog(host), 100);
        } else {
          // Send a Wake-on-LAN request to the target host
          setTimeout(() => autoWolDialog(host, function() {}, function() {}), 100);
        }
      }
    },
    {
      id: 'sleepHost-' + host.hostname,
      class: 'host-menu-button',
      'data-i18n': 'Sleep PC',
      text: t('Sleep PC'),
      disabled: !(host.online && host.paired && host.powerActionVersion > 0 && host.sleepSupported),
      action: function() {
        snackbarLogLong('Putting %1$s to sleep...', host.hostname);
        host.sleepHost().then(function(result) {
          if (result && result.ok) {
            snackbarLogLong('Sleep request accepted by %1$s.', host.hostname);
            logDiagnostic('Power action: Sleep accepted by ' + host.hostname);
          } else {
            var reason = (result && result.message) ? result.message : t('Sleep request was refused by the host.');
            snackbarLogLong(reason);
            logDiagnostic('Power action: Sleep refused by ' + host.hostname + ' (' + (result && result.statusCode) + '): ' + reason);
          }
        }).catch(function(err) {
          console.error('%c[index.js, hostMenuDialog]', 'color: green;', 'Error sleeping host ' + host.hostname + ':', err);
          snackbarLogLong('Failed to put %1$s to sleep.', host.hostname);
        });
      }
    },
    {
      id: 'deleteHost-' + host.hostname,
      class: 'host-menu-button',
      'data-i18n': 'Delete PC',
      text: t('Delete PC'),
      action: function() {
        // Remove the selected host from the list
        setTimeout(() => deleteHostDialog(host), 100);
      }
    },
    {
      id: 'viewDetails-' + host.hostname,
      class: 'host-menu-button',
      'data-i18n': 'View Details',
      text: t('View Details'),
      action: function() {
        // View details of the selected host
        setTimeout(() => hostDetailsDialog(host), 100);
      }
    },
  ];

  // Loop through each option to create a button in the dialog
  hostMenuDialogOptions.forEach(function(menuOption) {
    var hostMenuDialogOption = $('<button>', {
      type: 'button',
      id: menuOption.id,
      class: 'mdl-button mdl-js-button mdl-button--raised mdl-button--colored mdl-js-ripple-effect',
      text: menuOption.text,
      disabled: menuOption.disabled || false
    });
    // Trigger the action if the Option button is pressed
    hostMenuDialogOption.off('click');
    hostMenuDialogOption.click(function() {
      Navigation.pop();
      menuOption.action();
      $(hostMenuDialogOverlay).css('display', 'none');
      hostMenuDialog[0].close();
      hostMenuDialogOverlay.remove();
      isDialogOpen = false;
    });
    // Append the button to the dialog content
    hostMenuDialogOption.appendTo(hostMenuDialogContent);
  });

  // Create the actions section inside the dialog
  var hostMenuDialogActions = $('<div>', {
    class: 'mdl-dialog__actions'
  }).appendTo(hostMenuDialog);

  // Create and set up the Close button
  var closeHostMenuDialog = $('<button>', {
    type: 'button',
    id: 'closeHostMenu',
    class: 'mdl-button mdl-js-button mdl-button--raised mdl-button--colored mdl-js-ripple-effect',
    'data-i18n': 'Close',
    text: t('Close')
  });

  // Close the dialog if the Close button is pressed
  closeHostMenuDialog.off('click');
  closeHostMenuDialog.click(function() {
    console.log('%c[index.js, hostMenuDialog]', 'color: green;', 'Closing app dialog and returning.');
    $(hostMenuDialogOverlay).css('display', 'none');
    hostMenuDialog[0].close();
    hostMenuDialogOverlay.remove();
    isDialogOpen = false;
    Navigation.pop();
  }).appendTo(hostMenuDialogActions);

  // If the dialog element doesn't support the showModal method, register it with dialogPolyfill
  if (!hostMenuDialog[0].showModal) {
    dialogPolyfill.registerDialog(hostMenuDialog[0]);
  }

  // Show the dialog and push the view
  $(hostMenuDialogOverlay).css('display', 'flex');
  hostMenuDialog[0].showModal();
  isDialogOpen = true;
  Navigation.push(Views.HostMenuDialog, host.hostname);
  setTimeout(() => Navigation.switch(), 5);
}

// Show a confirmation with the Delete Host dialog before removing the host object
function deleteHostDialog(host) {
  // Find the existing overlay and dialog elements
  var deleteHostOverlay = document.querySelector('#deleteHostDialogOverlay');
  var deleteHostDialog = document.querySelector('#deleteHostDialog');

  // Change the dialog title and text elements to include the hostname
  document.getElementById('deleteHostDialogTitle').innerHTML = t('Delete Host');
  document.getElementById('deleteHostDialogText').innerHTML = t('Are you sure you want to delete %1$s?', escapeHTML(host.hostname));

  // Show the dialog and push the view
  deleteHostOverlay.style.display = 'flex';
  deleteHostDialog.showModal();
  isDialogOpen = true;
  Navigation.push(Views.DeleteHostDialog);

  // Cancel the operation if the Cancel button is pressed
  $('#cancelDeleteHost').off('click');
  $('#cancelDeleteHost').on('click', function() {
    console.log('%c[index.js, deleteHostDialog]', 'color: green;', 'Closing app dialog and returning.');
    deleteHostOverlay.style.display = 'none';
    deleteHostDialog.close();
    isDialogOpen = false;
    Navigation.pop();
  });

  // Remove the host object if the Continue button is pressed
  // locally remove the hostname/ip from the saved `hosts` array
  // NOTE: this does not make the host forget the pairing to us
  // This means we can re-add the host, and will still be paired
  $('#continueDeleteHost').off('click');
  $('#continueDeleteHost').on('click', function() {
    console.log('%c[index.js, deleteHostDialog]', 'color: green;', 'Removing host, closing app dialog, and returning.');
    // Remove the host container from the grid
    $('#host-container-' + host.serverUid).remove();
    // Stop background polling for removed host
    endBackgroundPollingOfHost(host);
    // Clean up cached box art and Smart Hub preview files for the removed host
    if (typeof host.clearBoxArt === 'function') {
      Promise.resolve(host.clearBoxArt()).catch(function() {});
    }
    // Remove the host from the hosts object
    removedHostUids[host.serverUid] = true;
    delete hosts[host.serverUid];
    // Save the updated hosts
    saveHosts();
    // Remove the host from the preview app cache and update Smart Hub Preview
    delete _previewApps[host.serverUid];
    try {
      localStorage.removeItem('favoriteApps_' + host.serverUid);
      localStorage.removeItem('recentApps_' + host.serverUid);
      localStorage.removeItem('lastOpenedApp_' + host.serverUid);
    } catch (storageError) {
      // Storage cleanup failure must not block host deletion
    }
    savePreviewApps();
    updatePreviewData();
    // If host removed, show snackbar message
    snackbarLog('%1$s has been deleted successfully.', host.hostname);
    deleteHostOverlay.style.display = 'none';
    deleteHostDialog.close();
    isDialogOpen = false;
    Navigation.pop();
    // Reset the Hosts view navigation index to prevent possible out-of-bounds errors
    Views.Hosts.view.reset();
    Navigation.switch();
  });
}

// Show a confirmation with the Delete Host dialog before removing all hosts objects
function deleteAllHostsDialog() {
  if (Object.keys(hosts).length === 0) {
    // If there are no hosts, show snackbar message
    snackbarLog('No host exists.');
    return;
  } else {
    // Find the existing overlay and dialog elements
    var deleteHostOverlay = document.querySelector('#deleteHostDialogOverlay');
    var deleteHostDialog = document.querySelector('#deleteHostDialog');

    // Change the dialog title and text elements
    document.getElementById('deleteHostDialogTitle').innerHTML = t('Delete All Hosts');
    document.getElementById('deleteHostDialogText').innerHTML = t('Are you sure you want to delete all existing hosts?');
    
    // Show the dialog and push the view
    deleteHostOverlay.style.display = 'flex';
    deleteHostDialog.showModal();
    isDialogOpen = true;
    Navigation.push(Views.DeleteHostDialog);
  
    // Cancel the operation if the Cancel button is pressed
    $('#cancelDeleteHost').off('click');
    $('#cancelDeleteHost').on('click', function() {
      console.log('%c[index.js, deleteAllHostsDialog]', 'color: green;', 'Closing app dialog and returning.');
      deleteHostOverlay.style.display = 'none';
      deleteHostDialog.close();
      isDialogOpen = false;
      Navigation.pop();
      Navigation.switch();
    });
  
    // Remove all existing hosts if the Continue button is pressed
    $('#continueDeleteHost').off('click');
    $('#continueDeleteHost').on('click', function() {
      console.log('%c[index.js, deleteAllHostsDialog]', 'color: green;', 'Removing all hosts, closing app dialog, and returning.');
      // Stop background polling for all hosts before removing them
      stopPollingHosts();
      // Iterate through all hosts and remove them
      for (var serverUid in hosts) {
        if (hosts.hasOwnProperty(serverUid)) {
          var host = hosts[serverUid];
          // Remove the host container from the grid
          $('#host-container-' + host.serverUid).remove();
          // Clean up cached box art and Smart Hub preview files for each removed host
          if (typeof host.clearBoxArt === 'function') {
            Promise.resolve(host.clearBoxArt()).catch(function() {});
          }
          // Remove the host from the hosts object
          removedHostUids[host.serverUid] = true;
          delete hosts[host.serverUid];
          try {
            localStorage.removeItem('favoriteApps_' + host.serverUid);
            localStorage.removeItem('recentApps_' + host.serverUid);
            localStorage.removeItem('lastOpenedApp_' + host.serverUid);
          } catch (storageError) {
            // Storage cleanup failure must not block deleting all hosts
          }
          // Save the updated hosts (empty hosts object)
          saveHosts();
        }
      }
      // If all hosts removed, show snackbar message
      snackbarLog('All hosts have been deleted successfully.');
      // Clear the preview app cache and update Smart Hub Preview
      _previewApps = {};
      savePreviewApps();
      updatePreviewData();
      deleteHostOverlay.style.display = 'none';
      deleteHostDialog.close();
      isDialogOpen = false;
      Navigation.pop();
      // Reset the Hosts view navigation index to prevent possible out-of-bounds errors
      Views.Hosts.view.reset();
      Navigation.switch();
    });
  }
}

// Show the Host Details dialog with host information details
function hostDetailsDialog(host) {
  // Create an overlay for the dialog and append it to the body
  var hostDetailsDialogOverlay = $('<div>', {
    id: 'hostDetailsDialogOverlay-' + host.serverUid,
    class: 'dialog-overlay'
  }).appendTo(document.body);

  // Create the dialog element and append it to the overlay
  var hostDetailsDialog = $('<dialog>', {
    id: 'hostDetailsDialog-' + host.serverUid,
    class: 'mdl-dialog'
  }).appendTo(hostDetailsDialogOverlay);

  // Add a dialog title named Host Details
  $('<h3>', {
    id: 'hostDetailsDialogTitle-' + host.serverUid,
    class: 'mdl-dialog__title',
    'data-i18n': 'Host Details',
    text: t('Host Details')
  }).appendTo(hostDetailsDialog);

  // Create a content section inside the dialog
  var hostDetailsDialogContent = $('<div>', {
    class: 'mdl-dialog__content'
  }).appendTo(hostDetailsDialog);

  // Add a paragraph with multiple lines of text
  $('<p>', {
    id: 'hostDetailsDialogText-' + host.serverUid,
    class: 'host-details-text',
    html: [
      t('Name: %1$s', escapeHTML(host.hostname)),
      t('State: %1$s', host.online === true ? t('ONLINE') : t('OFFLINE')),
      t('Active Address: %1$s', escapeHTML(host.address) && escapeHTML(host.externalPort) ? escapeHTML(host.address) + ':' + escapeHTML(host.externalPort) : t('NULL')),
      t('UUID: %1$s', escapeHTML(host.serverUid) ? escapeHTML(host.serverUid) : t('NULL')),
      t('Local Address: %1$s', escapeHTML(host.localAddress) && escapeHTML(host.externalPort) ? escapeHTML(host.localAddress) + ':' + escapeHTML(host.externalPort) : t('NULL')),
      t('MAC Address: %1$s', escapeHTML(host.macAddress) ? escapeHTML(host.macAddress) : t('NULL')),
      t('Pair State: %1$s', escapeHTML(host.paired) ? t('PAIRED') : t('UNPAIRED')),
      t('Running Game ID: %1$s', escapeHTML(host.currentGame)),
      t('HTTP Port: %1$s', escapeHTML(host.httpPort) ? escapeHTML(host.httpPort) : t('NULL')),
      t('HTTPS Port: %1$s', escapeHTML(host.httpsPort) ? escapeHTML(host.httpsPort) : t('NULL'))
    ].join('<br>')
  }).appendTo(hostDetailsDialogContent);

  // Create the actions section inside the dialog
  var hostDetailsDialogActions = $('<div>', {
    class: 'mdl-dialog__actions'
  }).appendTo(hostDetailsDialog);

  // Create and set up the Close button
  var closeHostDetailsDialog = $('<button>', {
    type: 'button',
    id: 'closeHostDetails',
    class: 'mdl-button mdl-js-button mdl-button--raised mdl-button--colored mdl-js-ripple-effect',
    'data-i18n': 'Close',
    text: t('Close')
  });

  // Close the dialog if the Close button is pressed
  closeHostDetailsDialog.off('click');
  closeHostDetailsDialog.click(function() {
    console.log('%c[index.js, hostDetailsDialog]', 'color: green;', 'Closing app dialog and returning.');
    $(hostDetailsDialogOverlay).css('display', 'none');
    hostDetailsDialog[0].close();
    hostDetailsDialogOverlay.remove();
    isDialogOpen = false;
    Navigation.pop();
  }).appendTo(hostDetailsDialogActions);

  // If the dialog element doesn't support the showModal method, register it with dialogPolyfill
  if (!hostDetailsDialog[0].showModal) {
    dialogPolyfill.registerDialog(hostDetailsDialog[0]);
  }

  // Show the dialog and push the view
  $(hostDetailsDialogOverlay).css('display', 'flex');
  hostDetailsDialog[0].showModal();
  isDialogOpen = true;
  Navigation.push(Views.HostDetailsDialog);
  setTimeout(() => Navigation.switch(), 5);
}

// Show the Moonlight Support dialog
function appSupportDialog() {
  // Find the existing overlay and dialog elements
  var appSupportDialogOverlay = document.querySelector('#appSupportDialogOverlay');
  var appSupportDialog = document.querySelector('#appSupportDialog');

  // Show the dialog and push the view
  appSupportDialogOverlay.style.display = 'flex';
  appSupportDialog.showModal();
  isDialogOpen = true;
  Navigation.push(Views.MoonlightSupportDialog);

  // Close the dialog if the Close button is pressed
  $('#closeAppSupport').off('click');
  $('#closeAppSupport').on('click', function() {
    console.log('%c[index.js, appSupportDialog]', 'color: green;', 'Closing app dialog and returning.');
    appSupportDialogOverlay.style.display = 'none';
    appSupportDialog.close();
    isDialogOpen = false;
    Navigation.pop();
    Navigation.switch();
  });
}

// Handle layout elements when displaying the Settings view
function showSettingsMode() {
  console.log('%c[index.js, showSettingsMode]', 'color: green;', 'Entering "Show Settings" mode.');
  if (typeof appsGenerationGate !== 'undefined' && appsGenerationGate && typeof appsGenerationGate.cancel === 'function') {
    appsGenerationGate.cancel();
  }
  if (typeof cancelBoxArtDownloads === 'function') {
    cancelBoxArtDownloads();
  }
  if (typeof activeAppsHost !== 'undefined') {
    activeAppsHost = null;
  }
  if (typeof activeAppsList !== 'undefined') {
    activeAppsList = [];
  }
  if (typeof revokeBoxArtObjectUrls === 'function') {
    revokeBoxArtObjectUrls();
  }
  $('#header-logo').show();
  $('#main-header').show();
  $('#goBackBtn').show();
  $('#restoreDefaultsBtn').show();
  $('#main-content').children().not('#listener, #loadingSpinner, #wasmSpinner').show();
  $('#hosts-screen').hide();
  $('#apps-screen').hide();
  $('.nav-menu-parent').hide();
  $('#updateAppBtn').hide();
  $('#settingsBtn').hide();
  $('#supportBtn').hide();
  $('#quitRunningAppBtn').hide();
  $('#connection-warnings').css('display', 'none');
  $('#performance-stats').css('display', 'none');
  $('#main-content').removeClass('fullscreen');
  $('#listener').removeClass('fullscreen');

  tidySettingHints();
  updateSettingsTitle();
  stopPollingHosts();
  Navigation.start();
  // Register showSettingsMode to re-run every time the language changes
  if (window.i18n && typeof window.i18n.onRefresh === 'function') {
    window.i18n.onRefresh(showSettingsMode);
  }
}

// Show the Settings list
function showSettings() {
  // Stop navigation before showing the loading screen
  Navigation.stop();

  // Hide the main header and content before showing a loading screen
  $('#main-header').children().hide();
  $('#hosts-screen, #apps-screen').hide();

  // Show a spinner while the setting list loads
  $('#wasmSpinner').css('display', 'inline-block');
  $('#wasmSpinnerLogo').hide();
  $('#wasmSpinnerMessage').text(t('Loading Settings...'));

  setTimeout(() => {
    // Hide the spinner after successfully retrieving the setting list
    $('#wasmSpinner').hide();

    // Show the main header after the loading screen is complete
    $('#main-header').children().show();

    // Show the settings list section
    $('#settings-list').removeClass('hide-container');
    $('#settings-list').css('display', 'flex');
    $('#settings-list').show();

    // Navigate to the Settings view
    Navigation.push(Views.Settings);
    showSettingsMode();
  }, 500);
}

// The title above the options is the name of the chosen category
function updateSettingsTitle() {
  const selected = document.querySelector('.settings-category.selected label');
  document.getElementById('settings-title').textContent = selected ? selected.textContent : '';
}

// The hints of the options are written as "- text" in the strings, and the new interface shows the text without the dash
function tidySettingHints() {
  document.querySelectorAll('.settings-options .mdl-list__item-text-body').forEach(function(hint) {
    const text = hint.textContent;
    const tidy = text.replace(/^\s*-\s+/, '').trim();
    if (tidy !== text) {
      hint.textContent = tidy;
    }
  });
}

// Reset the current settings view by clearing the selection and hiding the right pane
function resetSettingsView() {
  // Hide all settings options from the right pane
  document.querySelectorAll('.settings-options').forEach(function(settingsOption) {
    settingsOption.style.display = 'none';
  });

  // Remove the 'selected' class from all settings categories
  document.querySelectorAll('.settings-category').forEach(function(settingsCategory) {
    settingsCategory.classList.remove('selected');
  });
}

// Navigate to the provided settings view by pushing the target view and set the focus to the setting
function navigateSettingsView(view) {
  Navigation.pop();
  Navigation.push(view);
  setTimeout(() => Navigation.switch(), 250);
}

// Handle category selection, display appropriate options, and navigate to the provided settings pane
function handleSettingsView(category) {
  // Reset the current settings view before navigating to the next settings view
  resetSettingsView();

  // Show appropriate settings options in the target pane based on the selected settings category
  const targetPaneOptions = document.getElementById(category);
  const selectedCategory = document.querySelector(`.settings-category[data-category="${category}"]`);

  // Show the target pane options if the target pane exists
  if (targetPaneOptions) {
    // Show the pane view
    targetPaneOptions.style.display = 'block';
  } else {
    // Otherwise, exit early
    return;
  }

  // Add the 'selected' class to the clicked settings category
  if (selectedCategory) {
    // Mark the category as selected
    selectedCategory.classList.add('selected');
    updateSettingsTitle();
  } else {
    // Otherwise, exit early
    return;
  }

  // Navigate to the corresponding settings view
  switch (category) {
    case 'basicSettings': // Navigate to the BasicSettings view
      navigateSettingsView(Views.BasicSettings);
      break;
    case 'interfaceSettings': // Navigate to the InterfaceSettings view
      navigateSettingsView(Views.InterfaceSettings);
      break;
    case 'hostSettings': // Navigate to the HostSettings view
      navigateSettingsView(Views.HostSettings);
      break;
    case 'inputSettings': // Navigate to the InputSettings view
      navigateSettingsView(Views.InputSettings);
      break;
    case 'audioSettings': // Navigate to the AudioSettings view
      navigateSettingsView(Views.AudioSettings);
      break;
    case 'videoSettings': // Navigate to the VideoSettings view
      navigateSettingsView(Views.VideoSettings);
      break;
    case 'advancedSettings': // Navigate to the AdvancedSettings view
      navigateSettingsView(Views.AdvancedSettings);
      break;
    case 'diagnosticSettings': // Navigate to the DiagnosticSettings view
      DiagnosticLogs.refreshView();
      navigateSettingsView(Views.DiagnosticSettings);
      break;
    case 'aboutSettings': // Navigate to the AboutSettings view
      navigateSettingsView(Views.AboutSettings);
      break;
    default:
      break;
  }
}

function beginDiagnosticStreamSession(host, streamWidth, streamHeight, frameRate, bitrate, framePacing,
                                      audioBackend, audioConfig, audioSync, audioJitterMs,
                                      videoCodec, speculativeRfi) {
  DiagnosticLogs.beginSession({
    host: host.address,
    codec: videoCodec,
    width: streamWidth,
    height: streamHeight,
    fps: frameRate,
    bitrateKbps: bitrate,
    framePacing: framePacing === 1,
    audioBackend: audioBackend,
    audioConfig: audioConfig,
    audioSync: audioSync === 1,
    audioJitterMs: audioJitterMs,
    speculativeRfi: speculativeRfi === 1,
    appVersion: appInfo.version,
    platformVersion: platformVer,
    model: modelName,
    startedAt: new Date().toISOString()
  });
}

// Show the Navigation Guide dialog
function navigationGuideDialog() {
  // Find the existing overlay and dialog elements
  var navGuideDialogOverlay = document.querySelector('#navGuideDialogOverlay');
  var navGuideDialog = document.querySelector('#navGuideDialog');

  // Show the dialog and push the view
  navGuideDialogOverlay.style.display = 'flex';
  navGuideDialog.showModal();
  isDialogOpen = true;
  Navigation.push(Views.NavigationGuideDialog);

  // Close the dialog if the Close button is pressed
  $('#closeNavGuide').off('click');
  $('#closeNavGuide').on('click', function() {
    console.log('%c[index.js, navigationGuideDialog]', 'color: green;', 'Closing app dialog and returning.');
    navGuideDialogOverlay.style.display = 'none';
    navGuideDialog.close();
    isDialogOpen = false;
    Navigation.pop();
    Navigation.switch();
  });
}

// Fetch the latest version and release notes from GitHub API
function fetchLatestRelease() {
  // Check if the REPO_OWNER and REPO_NAME are set to placeholders and apply fallback values
  const repoOwner = (REPO_OWNER === '__REPO_OWNER__') ? 'mmadej20' : REPO_OWNER;
  const repoName = (REPO_NAME === '__REPO_NAME__') ? 'moonlight-tizen-modern' : REPO_NAME;

  // GitHub API endpoint to get the latest released version
  const apiUrl = `https://api.github.com/repos/${repoOwner}/${repoName}/releases/latest`;

  // Fetch the latest release data from the GitHub API
  return fetch(apiUrl).then(response => {
    if (!response.ok) {
      throw new Error('Network response failed: ' + response.statusText);
    }
    // Parse JSON response
    return response.json();
  }).then(data => {
    // Get the latest version and release notes from the released update
    let latestVersion = data.tag_name.startsWith('v') ? data.tag_name.slice(1) : data.tag_name;
    const releaseNotes = extractReleaseNotes(data.body) || t('• No relevant changes found.');
    return { latestVersion, releaseNotes };
  });
}

// Compare the current version with the latest version to determine if an update is available
function checkVersionUpdate(currentVersion, latestVersion) {
  // Return false if either version is missing or invalid
  if (!currentVersion || !latestVersion) {
    return false;
  }

  const currentVerParts = currentVersion.split('.').map(Number);
  const latestVerParts = latestVersion.split('.').map(Number);

  // Compare each part of the version numbers
  for (let i = 0; i < latestVerParts.length; i++) {
    if (latestVerParts[i] > currentVerParts[i]) {
      // If latest version has a higher number in any part, an update is available
      return true;
    } else if (latestVerParts[i] < currentVerParts[i]) {
      // If the current version has a higher number, no update is needed
      return false;
    }
  }
  // If all parts are equal, no update is available
  return false;
}

// Extract only the release notes section from the released update
function extractReleaseNotes(releaseNotes) {
  // Extract the "What's Changed" section and exclude everything after "Full Changelog"
  const match = releaseNotes.match(/## What's Changed:\r?\n\r?\n([\s\S]+?)(?:\r?\n\r?\n\*\*Full Changelog\*\*|$)/);
  // Return null if release notes section is not found or does not match expected format
  if (!match) {
    return null;
  }
  // Clean and format each release note line into a user-friendly bullet list. The text comes from the network and is put into the
  // page as HTML, so it is escaped; the marks of Markdown that would show as they are (the ticks around code) are taken out
  return match[1].split('\n').map(line => {
    // A point under another point keeps its place under it
    const nested = /^\s{2,}[-*]\s/.test(line);
    let cleaned = line.trim().replace(/`/g, '');
    if (!cleaned) {
      return '';
    }
    // A heading of a group of changes (Added, Fixed, ...) is a line of its own, without a bullet
    const heading = cleaned.match(/^#{2,}\s*(.+)$/);
    if (heading) {
      return '<span class="release-notes__heading">' + escapeHTML(heading[1]) + '</span>';
    }
    // Remove contributor attribution and PR references
    cleaned = cleaned.replace(/\s+by\s+@[^]+$/i, '');
    // Take the mark of the list item off; the bullet is put back below
    cleaned = cleaned.replace(/^[-*]\s*/, '');
    // Add trailing period if missing
    if (cleaned && !/[.:!?]$/.test(cleaned)) {
      cleaned += '.';
    }
    return '<span class="release-notes__item' + (nested ? ' release-notes__item--nested' : '') + '">' +
      (nested ? '◦ ' : '• ') + escapeHTML(cleaned) + '</span>';
  }).filter(line => line !== '').join('');
}

// Format the update timestamp into a readable string as "dd/mm/yyyy hh:mm"
function formatUpdateTimestamp(ms) {
  var date = new Date(ms);
  var day = date.getDate().toString().padStart(2, '0');
  var month = (date.getMonth() + 1).toString().padStart(2, '0');
  var year = date.getFullYear();
  var hour = date.getHours().toString().padStart(2, '0');
  var minute = date.getMinutes().toString().padStart(2, '0');
  return `${day}/${month}/${year} ${hour}:${minute}`;
}

// The bar of the volume: a speaker, a track and a number, for a moment. It changes opacity and the scale of its fill only
var volumeBarTimer = null;
function showVolumeBar(state) {
  // The menu has a volume row of its own
  if (StreamMenu.isOpen()) {
    StreamMenu.refresh(state);
    return;
  }
  const bar = document.getElementById('volume-bar');
  if (!bar || !isInGame || !VolumeControl.handlesKeys()) {
    return;
  }
  const volume = Math.max(0, Math.min(100, Number(state.volume) || 0));
  document.getElementById('volume-bar-fill').style.transform = 'scaleX(' + (state.muted ? 0 : volume / 100) + ')';
  document.getElementById('volume-bar-value').textContent = state.muted ? '0' : String(volume);
  bar.classList.toggle('is-muted', !!state.muted);
  bar.classList.add('is-visible');
  clearTimeout(volumeBarTimer);
  volumeBarTimer = setTimeout(hideVolumeBar, 1800);
}

function hideVolumeBar() {
  clearTimeout(volumeBarTimer);
  volumeBarTimer = null;
  const bar = document.getElementById('volume-bar');
  if (bar) {
    bar.classList.remove('is-visible');
  }
}

// Show the Update App button when a new update is found
function updateAppButton(latestVersion) {
  // Prevent adding duplicate buttons if one already exists
  if ($('#updateAppBtn').length > 0) {
    console.log('%c[index.js, updateAppButton]', 'color: green;', 'Update App button already exists. Skipping duplicate creation!');
    return;
  }

  // Create the button dynamically
  var updateAppBtn = $('<button>', {
    type: 'button',
    id: 'updateAppBtn',
    class: 'ui-btn ui-fx',
    'aria-label': 'Update App'
  });
  // Create the icon dynamically
  var updateAppBtnBadge = $('<i>', {
    class: 'material-icons',
    text: 'update'
  });
  // Create the button text dynamically
  var updateAppBtnText = $('<span>', {
    id: 'updateAppBtnText',
    'data-i18n': 'New update v%1$s',
    'data-param': latestVersion,
    text: t('New update v%1$s', latestVersion)
  });
  // Create the button tooltip dynamically
  var updateAppBtnTooltip = $('<div>', {
    id: 'updateAppBtnTooltip',
    class: 'mdl-tooltip',
    'for': 'updateAppBtn',
    'data-i18n': 'Check what\'s new',
    text: t('Check what\'s new')
  });
  // Create the layout spacer dynamically
  var extraLayoutSpacer = $('<div>', {
    class: 'mdl-layout-spacer'
  });
  // Append elements inside the button
  updateAppBtn.append(updateAppBtnBadge, updateAppBtnText);
  // Insert elements after the existing layout spacer
  $('.mdl-layout-spacer').after(updateAppBtn, updateAppBtnTooltip, extraLayoutSpacer);
  // Upgrade the tooltip for MDL (the button is one of our own pills)
  componentHandler.upgradeElement(updateAppBtnTooltip[0]);
  componentHandler.upgradeDom();
  // Smoothly fade-in the button after inserting
  setTimeout(() => updateAppBtn.addClass('is-shown'), 1200);
  // Attach the click event listener to the Update App button
  updateAppBtn.off('click');
  updateAppBtn.on('click', function() {
    console.log('%c[index.js, updateAppButton]', 'color: green;', 'Checking for new update release notes...');
    // Fetch the latest release data from the GitHub API
    fetchLatestRelease().then(({ latestVersion, releaseNotes }) => {
      setTimeout(() => {
        // Check if a new version update is available
        if (checkVersionUpdate(appInfo.version, latestVersion)) {
          // Show the Update Moonlight dialog with new version and release notes to inform user to update the app
          updateAppDialog(latestVersion, releaseNotes);
        }
      }, 500);
    }).catch(error => {
      console.error('%c[index.js, updateAppButton]', 'color: green;', 'Error: Failed to fetch the release data!', error);
      snackbarLogLong('Unable to check update release notes at this time. Please try again later!');
    });
  });
}

// Show the Update Moonlight dialog
function updateAppDialog(latestVersion, releaseNotes) {
  // Find the existing overlay and dialog elements
  var updateAppDialogOverlay = $('#updateAppDialogOverlay');
  var updateAppDialog = $('#updateAppDialog');

  // Update the dialog text dynamically
  $('#updateAppDialogText').html(
	t('Version %1$s is now available! Update manually to enjoy new features and improvements.<br><br>', latestVersion) + 
	t('<strong>What\'s Changed:</strong><br>%1$s', '<span class="release-notes">' + releaseNotes + '</span>')
  );

  // Set up the Close button
  $('#closeUpdateApp').off('click').on('click', function() {
    console.log('%c[index.js, updateAppDialog]', 'color: green;', 'Closing app dialog and returning.');
    updateAppDialogOverlay.css('display', 'none');
    updateAppDialog[0].close();
    isDialogOpen = false;
    Navigation.pop();
    Navigation.switch();
  });

  // Check if the dialog element does not support the showModal method
  if (!updateAppDialog[0].showModal) {
    // Register the dialog with dialogPolyfill to enable modal functionality for older browsers
    dialogPolyfill.registerDialog(updateAppDialog[0]);
  }

  // Show the dialog and push the view
  updateAppDialogOverlay.css('display', 'flex');
  updateAppDialog[0].showModal();
  // Long notes scroll inside the dialog (Up and Down of the remote or the pad): every opening starts at the top, and the dialog
  // says with a class whether there is more to see below
  var updateAppDialogContent = updateAppDialog.find('.mdl-dialog__content')[0];
  updateAppDialogContent.scrollTop = 0;
  updateDialogScrollHints(updateAppDialogContent);
  isDialogOpen = true;
  Navigation.push(Views.UpdateMoonlightDialog);
}

// Moves the text of a dialog that is longer than the dialog. direction: -1 is up, 1 is down. A step is a third of what is visible,
// so that the eye keeps its place in the text
function scrollDialogContent(dialogId, direction) {
  var dialog = document.getElementById(dialogId);
  var content = dialog ? dialog.querySelector('.mdl-dialog__content') : null;
  if (!content) {
    return;
  }
  var step = Math.max(80, Math.round(content.clientHeight / 3));
  var last = Math.max(0, content.scrollHeight - content.clientHeight);
  content.scrollTop = Math.max(0, Math.min(last, content.scrollTop + direction * step));
  updateDialogScrollHints(content);
}

// Marks the text of a dialog with whether more of it is above and below what is visible: the style fades that edge
function updateDialogScrollHints(content) {
  var last = Math.max(0, content.scrollHeight - content.clientHeight);
  content.classList.toggle('has-more-above', content.scrollTop > 1);
  content.classList.toggle('has-more-below', content.scrollTop < last - 1);
}

// Check for updates when the Check for Updates button is pressed
function checkForAppUpdates() {
  console.log('%c[index.js, checkForAppUpdates]', 'color: green;', 'Checking for new application updates...');
  snackbarLog('Checking for available Moonlight updates...');
  // Fetch the latest release data from the GitHub API
  fetchLatestRelease().then(({ latestVersion, releaseNotes }) => {
    setTimeout(() => {
      // Check if a new version update is available
      if (checkVersionUpdate(appInfo.version, latestVersion)) {
        // Show the Update Moonlight dialog with new version and release notes to inform user to update the app
        updateAppDialog(latestVersion, releaseNotes);
        // Create and display the Update App button so they can access it later if they close the dialog
        updateAppButton(latestVersion);
      } else {
        // Otherwise, show a snackbar message to inform the user that the app is already up to date
        snackbarLogLong('Your app is already up to date! You\'re on the latest version.');
      }
    }, 1500);
  }).catch(error => {
    console.error('%c[index.js, checkForAppUpdates]', 'color: green;', 'Error: Failed to fetch the release data!', error);
    snackbarLogLong('Unable to check for updates right now. Please try again later!');
  });
}

// Automatically perform a scheduled app update check at startup if the interval condition is met and notify the user
function checkForAppUpdatesAtStartup() {
  // Fetch the current timestamp and stored version info
  getData(UPDATE_TIMESTAMP, function(tResult) {
    var lastChecked = tResult[UPDATE_TIMESTAMP];
    var currentTime = Date.now();
    // Log the last auto-check timestamp if it exists
    if (lastChecked) {
      console.log('%c[index.js, checkForAppUpdatesAtStartup]', 'color: green;', `Last auto-check performed: ${formatUpdateTimestamp(lastChecked)}`);
    }
    // Check if enough time has passed since the last update check
    if (!lastChecked || currentTime - lastChecked > UPDATE_INTERVAL) {
      console.log('%c[index.js, checkForAppUpdatesAtStartup]', 'color: green;', 'Performing auto-check for new application updates...');
      // Fetch the latest release data from the GitHub API
      fetchLatestRelease().then(({ latestVersion }) => {
        setTimeout(() => {
          // Check if a new version update is available
          if (checkVersionUpdate(appInfo.version, latestVersion)) {
            // Show snackbar message with new version to inform user to update the app
            snackbarLogLong('Version %1$s is now available! Check out the latest features & improvements.', latestVersion);
            // Create and display the Update App button with tooltip and additional layout spacer
            updateAppButton(latestVersion);
          }
        }, 100);
        // Save the fetched version as the last known update version
        storeData(UPDATE_VERSION, latestVersion);
      }).catch(error => {
        console.error('%c[index.js, checkForAppUpdatesAtStartup]', 'color: green;', 'Error: Failed to fetch the release data!', error);
        snackbarLogLong('Cannot automatically check for updates at this time!');
      });
      // Save the current time as the last update check timestamp
      storeData(UPDATE_TIMESTAMP, currentTime);
      console.log('%c[index.js, checkForAppUpdatesAtStartup]', 'color: green;', `New auto-check timestamp stored: ${formatUpdateTimestamp(currentTime)}`);
    } else {
      var timeLeft = UPDATE_INTERVAL - (currentTime - lastChecked);
      var hoursLeft = Math.floor(timeLeft / (1000 * 60 * 60));
      var minutesLeft = Math.floor((timeLeft % (1000 * 60 * 60)) / (1000 * 60));
      console.log(
        '%c[index.js, checkForAppUpdatesAtStartup]', 'color: green;', 
        'Auto-update check skipped as the last one was within the past 24 hours. ' + 
        `Next auto-check will occur in ${hoursLeft} hour${hoursLeft !== 1 ? 's' : ''} and ${minutesLeft} minute${minutesLeft !== 1 ? 's' : ''}.`
      );
      // Still show the Update App button if a newer version was previously cached
      getData(UPDATE_VERSION, function(vResult) {
        var cachedVersion = vResult[UPDATE_VERSION];
        // Check if the cached version is newer than the current app version
        if (cachedVersion !== undefined && checkVersionUpdate(appInfo.version, cachedVersion)) {
          setTimeout(() => {
            // Show snackbar message with cached version to inform user to update the app
            snackbarLogLong('Version %1$s is now available! Check out the latest features & improvements.', cachedVersion);
            // Create and display the cached Update App button with tooltip and additional layout spacer
            updateAppButton(cachedVersion);
          }, 100);
        }
      });
    }
  });
}

// Show a confirmation with the Restore Defaults dialog before restoring the default settings
function restoreDefaultsDialog() {
  // Find the existing overlay and dialog elements
  var restoreDefaultsDialogOverlay = document.querySelector('#restoreDefaultsDialogOverlay');
  var restoreDefaultsDialog = document.querySelector('#restoreDefaultsDialog');

  // Show the dialog and push the view
  restoreDefaultsDialogOverlay.style.display = 'flex';
  restoreDefaultsDialog.showModal();
  isDialogOpen = true;
  Navigation.push(Views.RestoreDefaultsDialog);

  // Cancel the operation if the Cancel button is pressed
  $('#cancelRestoreDefaults').off('click');
  $('#cancelRestoreDefaults').on('click', function() {
    console.log('%c[index.js, restoreDefaultsDialog]', 'color: green;', 'Closing app dialog and returning.');
    restoreDefaultsDialogOverlay.style.display = 'none';
    restoreDefaultsDialog.close();
    isDialogOpen = false;
    Navigation.pop();
    Navigation.switch();
  });

  // Restore all default settings if the Continue button is pressed
  $('#continueRestoreDefaults').off('click');
  $('#continueRestoreDefaults').on('click', function() {
    console.log('%c[index.js, restoreDefaultsDialog]', 'color: green;', 'Restoring default settings, closing app dialog, and returning.');
    // Reset any settings to their default state and save the updated values
    restoreDefaultsSettingsValues();
    // If the settings have been reset to default, show snackbar message
    snackbarLog('Settings have been restored to their default values.');
    restoreDefaultsDialogOverlay.style.display = 'none';
    restoreDefaultsDialog.close();
    isDialogOpen = false;
    Navigation.pop();
    Navigation.switch();
    // Show the required Restart Moonlight dialog and push the view
    setTimeout(() => requiredRestartAppDialog(), 2000);
  });
}

// Show the Warning dialog
function warningDialog(title, message) {
  // Find the existing overlay and dialog elements
  var warningDialogOverlay = document.querySelector('#warningDialogOverlay');
  var warningDialog = document.querySelector('#warningDialog');

  // Change the dialog title and text element with a custom warning message
  document.getElementById('warningDialogTitle').innerHTML = t(title);
  document.getElementById('warningDialogText').innerHTML = t(message);

  // Show the dialog and push the view
  warningDialogOverlay.style.display = 'flex';
  warningDialog.showModal();
  isDialogOpen = true;
  Navigation.push(Views.WarningDialog);

  // Ensure the continueWarning button is hidden for standard warnings
  $('#continueWarning').hide();
  // Add single-button class for CSS styling when only Close button is visible
  warningDialog.classList.add('single-button');

  // Cancel the operation if the Close button is pressed
  $('#closeWarning').off('click');
  $('#closeWarning').on('click', function() {
    console.log('%c[index.js, warningDialog]', 'color: green;', 'Closing app dialog and returning.');
    warningDialogOverlay.style.display = 'none';
    warningDialog.close();
    isDialogOpen = false;
    warningDialog.classList.remove('single-button');
    Navigation.pop();
    Navigation.switch();
  });
}

// Show a WoL warning dialog for randomized (locally administered) MAC addresses
function wakeOnLanWarningDialog(host) {
  var warningDialogOverlay = document.querySelector('#warningDialogOverlay');
  var warningDialog = document.querySelector('#warningDialog');

  // Set the title and message
  document.getElementById('warningDialogTitle').innerHTML = t('Wake-on-LAN Warning');
  document.getElementById('warningDialogText').innerHTML = t(
    'The MAC address of %1$s (%2$s) appears to be randomly generated.', escapeHTML(host.hostname), escapeHTML(host.macAddress)) + '<br><br>' +
    t('The Operating System may be using a random MAC address instead of the physical network card address.') + ' ' +
    t('Wake-on-LAN may be unable to wake up the machine since the MAC address does not match the one from the network card.');

  // Show the dialog and push the view
  warningDialogOverlay.style.display = 'flex';
  warningDialog.showModal();
  isDialogOpen = true;
  Navigation.push(Views.WarningDialog);

  // Dynamically swap buttons: show "Continue" and change "Close" to act as Cancel
  $('#continueWarning').show();
  // Remove single-button class since both buttons are now visible
  warningDialog.classList.remove('single-button');

  // Cancel — close dialog without sending WoL (using Close button)
  $('#closeWarning').off('click');
  $('#closeWarning').on('click', function() {
    console.log('%c[index.js, wakeOnLanWarningDialog]', 'color: green;', 'Closing WoL warning dialog and returning.');
    warningDialogOverlay.style.display = 'none';
    warningDialog.close();
    isDialogOpen = false;
    // Restore the default state for future non-WoL warnings
    $('#continueWarning').hide();
    Navigation.pop();
    Navigation.switch();
  });

  // Continue — send WoL despite randomized MAC
  $('#continueWarning').off('click');
  $('#continueWarning').on('click', function() {
    console.log('%c[index.js, wakeOnLanWarningDialog]', 'color: green;', 'User accepted WoL warning. Sending WoL to ' + host.hostname);
    warningDialogOverlay.style.display = 'none';
    warningDialog.close();
    isDialogOpen = false;
    // Restore the default state for future non-WoL warnings
    $('#continueWarning').hide();
    Navigation.pop();
    Navigation.switch();
    // Proceed with sending the WoL packet
    setTimeout(() => autoWolDialog(host, function() {}, function() {}), 100);
  });
}

// Restart the application
function restartApplication() {
  var restartApplication = window.location;
  restartApplication.reload(true);
}

// Show the Restart Moonlight dialog
function restartAppDialog() {
  // Find the existing overlay and dialog elements
  var restartAppDialogOverlay = document.querySelector('#restartAppDialogOverlay');
  var restartAppDialog = document.querySelector('#restartAppDialog');

  // Change the dialog text element to confirm whether the user wants to restart the application
  document.getElementById('restartAppDialogText').innerHTML = t('Are you sure you want to restart Moonlight?');

  // Show the dialog and push the view
  restartAppDialogOverlay.style.display = 'flex';
  restartAppDialog.showModal();
  isDialogOpen = true;
  Navigation.push(Views.RestartMoonlightDialog);

  // Cancel the operation if the Cancel button is pressed
  $('#cancelRestartApp').off('click');
  $('#cancelRestartApp').on('click', function() {
    console.log('%c[index.js, restartAppDialog]', 'color: green;', 'Closing app dialog and returning.');
    restartAppDialogOverlay.style.display = 'none';
    restartAppDialog.close();
    isDialogOpen = false;
    Navigation.pop();
    Navigation.switch();
  });

  // Restart the application if the Restart button is pressed
  $('#continueRestartApp').off('click');
  $('#continueRestartApp').on('click', function() {
    console.log('%c[index.js, restartAppDialog]', 'color: green;', 'Closing app dialog, restarting application, and returning.');
    restartAppDialogOverlay.style.display = 'none';
    restartAppDialog.close();
    isDialogOpen = false;
    Navigation.pop();
    restartApplication();
  });
}

// Show the required Restart Moonlight dialog
function requiredRestartAppDialog() {
  // Find the existing overlay and dialog elements
  var restartAppDialogOverlay = document.querySelector('#restartAppDialogOverlay');
  var restartAppDialog = document.querySelector('#restartAppDialog');

  // Change the dialog text element to inform the user that a restart is required
  document.getElementById('restartAppDialogText').innerHTML = t('In order for your changes to take effect, a restart of the application is required.<br><br>Would you like to proceed with the restart?');

  // Show the dialog and push the view
  restartAppDialogOverlay.style.display = 'flex';
  restartAppDialog.showModal();
  isDialogOpen = true;
  Navigation.push(Views.RestartMoonlightDialog);

  // Cancel the operation if the Cancel button is pressed
  $('#cancelRestartApp').off('click');
  $('#cancelRestartApp').on('click', function() {
    console.log('%c[index.js, restartAppDialog]', 'color: green;', 'Closing app dialog and returning.');
    restartAppDialogOverlay.style.display = 'none';
    restartAppDialog.close();
    isDialogOpen = false;
    Navigation.pop();
    Navigation.switch();
  });

  // Restart the application if the Restart button is pressed
  $('#continueRestartApp').off('click');
  $('#continueRestartApp').on('click', function() {
    console.log('%c[index.js, restartAppDialog]', 'color: green;', 'Closing app dialog, restarting application, and returning.');
    restartAppDialogOverlay.style.display = 'none';
    restartAppDialog.close();
    isDialogOpen = false;
    Navigation.pop();
    restartApplication();
  });
}

// Exit the application
function exitApplication() {
  var exitApplication = tizen.application.getCurrentApplication();
  exitApplication.exit();
}

// Show the Exit Moonlight dialog
function exitAppDialog() {
  // Find the existing overlay and dialog elements
  var exitAppOverlay = document.querySelector('#exitAppDialogOverlay');
  var exitAppDialog = document.querySelector('#exitAppDialog');

  // Show the dialog and push the view
  exitAppOverlay.style.display = 'flex';
  exitAppDialog.showModal();
  isDialogOpen = true;
  Navigation.push(Views.ExitMoonlightDialog);

  // Cancel the operation if the Cancel button is pressed
  $('#cancelExitApp').off('click');
  $('#cancelExitApp').on('click', function() {
    console.log('%c[index.js, exitAppDialog]', 'color: green;', 'Closing app dialog and returning');
    exitAppOverlay.style.display = 'none';
    exitAppDialog.close();
    isDialogOpen = false;
    Navigation.pop();
    Navigation.change(Views.Hosts);
  });

  // Exit the application if the Exit button is pressed
  $('#continueExitApp').off('click');
  $('#continueExitApp').on('click', function() {
    console.log('%c[index.js, exitAppDialog]', 'color: green;', 'Closing app dialog, exiting application, and returning to Smart Hub.');
    exitAppOverlay.style.display = 'none';
    exitAppDialog.close();
    isDialogOpen = false;
    Navigation.pop();
    exitApplication();
  });
}

// Puts the CSS style for current app on the app that's currently running
// and puts the CSS style for non-current app on the apps that aren't running
// this requires a hot-off-the-host `api`, and the appId we're going to stylize
// the function was made like this so that we can remove duplicated code, but
// not do N*N stylization of the box art, or make the code not flow very well
function stylizeBoxArts(freshApi, appIdsToStylize, appsGeneration) {
  if (!appsGenerationGate.isCurrent(appsGeneration) || appIdsToStylize.length === 0) {
    return Promise.resolve();
  }
  // Refresh server info once for the whole list and apply the CSS style to the current running game. The refresh used to
  // run for every app, so a list of 13 apps queued 13 identical requests (each with its own connection) on the one HTTP thread.
  return Promise.resolve().then(function() {
    if (!appsGenerationGate.isCurrent(appsGeneration)) return;
    return freshApi.refreshServerInfo();
  }).then(function(ret) {
    if (!appsGenerationGate.isCurrent(appsGeneration)) return;
    appIdsToStylize.forEach(function(appIdToStylize) {
      var appBox = document.querySelector('#game-container-' + appIdToStylize);
      if (!appBox) {
        console.warn('%c[index.js, stylizeBoxArts]', 'color: green;', 'Warning: No box art found for appId: ' + appIdToStylize);
        return;
      }
      // If the game is currently running, then apply CSS stylization
      if (freshApi.currentGame === appIdToStylize) {
        appBox.classList.add('current-game-active');
        appBox.title += t(' (Running)');
      } else {
        appBox.classList.remove('current-game-active');
      }
    });
  }).catch(function(failedRefreshInfo) {
    if (appsGenerationGate.isCurrent(appsGeneration)) {
      console.error('%c[index.js, stylizeBoxArts]', 'color: green;', 'Error: Failed to refresh server info! Returned error was: ' + failedRefreshInfo + '!');
    }
  });
}

var activeAppsHost = null;
var activeAppsList = [];
var activeBoxArtObjectUrls = [];

function revokeBoxArtObjectUrls() {
  if (typeof URL === 'undefined' || typeof URL.revokeObjectURL !== 'function') {
    activeBoxArtObjectUrls = [];
    return;
  }
  while (activeBoxArtObjectUrls.length > 0) {
    var url = activeBoxArtObjectUrls.pop();
    try {
      URL.revokeObjectURL(url);
    } catch (error) {
      // Ignore already-revoked or invalid object URLs
    }
  }
}

function getAppSortOrder() {
  var btn = typeof document !== 'undefined' ? document.getElementById('selectSortAppsList') : null;
  var value = btn ? (btn.getAttribute('data-value') || (btn.dataset && btn.dataset.value)) : null;
  if (typeof LibraryOrderSupport !== 'undefined') {
    return LibraryOrderSupport.parseAppSortOrder(value);
  }
  return value === 'za' || value === 'recent' || value === 'host' ? value : 'az';
}

function applyAppSortOrder(value) {
  var order = typeof LibraryOrderSupport !== 'undefined'
    ? LibraryOrderSupport.parseAppSortOrder(value)
    : (value === true ? 'za' : (value === 'za' || value === 'recent' || value === 'host' ? value : 'az'));
  var btn = typeof $ === 'function' ? $('#selectSortAppsList') : null;
  if (btn && btn.length) {
    var item = $('.sortAppsListMenu li[data-value="' + order + '"]');
    var label = item && item.length ? item.text() : order;
    btn.text(label).attr('data-value', order).data('value', order);
  }
  return order;
}

function orderHostApps(appList, serverUid, explicitFavorites) {
  if (!Array.isArray(appList)) {
    return [];
  }
  var order = getAppSortOrder();
  if (typeof LibraryOrderSupport !== 'undefined') {
    var favorites = Array.isArray(explicitFavorites)
      ? explicitFavorites
      : LibraryOrderSupport.loadFavoriteApps(serverUid);
    var recent = LibraryOrderSupport.loadRecentApps(serverUid);
    return LibraryOrderSupport.orderAppList(appList, order, favorites, recent);
  }
  return sortTitles(appList.slice(), order === 'za' ? 'DESC' : 'ASC');
}

function recordRecentAppLaunch(host, app) {
  if (!host || !host.serverUid || !app || typeof LibraryOrderSupport === 'undefined') {
    return;
  }
  var updatedRecent = LibraryOrderSupport.recordRecentApp(
    LibraryOrderSupport.loadRecentApps(host.serverUid),
    app
  );
  LibraryOrderSupport.saveRecentApps(host.serverUid, updatedRecent);
}

function toggleFocusedAppFavorite() {
  if ((typeof isInGame !== 'undefined' && isInGame) || (typeof isDialogOpen !== 'undefined' && isDialogOpen)) {
    return false;
  }
  if (typeof Navigation !== 'undefined' && typeof Navigation.current === 'function' &&
      typeof Views !== 'undefined' && Views.Apps && Navigation.current() !== Views.Apps) {
    return false;
  }
  var appsScreen = typeof document !== 'undefined' ? document.getElementById('apps-screen') : null;
  if (!appsScreen || (appsScreen.style && appsScreen.style.display === 'none')) {
    return false;
  }
  if (!activeAppsHost || !Array.isArray(activeAppsList) || activeAppsList.length === 0) {
    return false;
  }
  if (typeof LibraryOrderSupport === 'undefined' || typeof Views === 'undefined' || !Views.Apps || !Views.Apps.view) {
    return false;
  }
  var currentTile = Views.Apps.view.current();
  if (!currentTile || !currentTile.id) {
    return false;
  }
  var appId = String(currentTile.id).replace(/^game-container-/, '');
  var app = activeAppsList.find(function(candidate) {
    return String(candidate.id) === appId;
  });
  if (!app) {
    return false;
  }
  var serverUid = activeAppsHost.serverUid;
  var favorites = LibraryOrderSupport.loadFavoriteApps(serverUid);
  var result = LibraryOrderSupport.toggleFavoriteApp(favorites, app);
  if (!LibraryOrderSupport.saveFavoriteApps(serverUid, result.favorites)) {
    return false;
  }

  var grid = document.getElementById('game-grid');
  var ordered = orderHostApps(activeAppsList, serverUid, result.favorites);
  if (grid && typeof grid.appendChild === 'function') {
    ordered.forEach(function(entry) {
      var tile = document.getElementById('game-container-' + entry.id);
      if (tile) {
        if (tile.classList) {
          tile.classList.toggle('is-favorite', LibraryOrderSupport.isAppFavorite(result.favorites, entry));
        }
        grid.appendChild(tile);
      }
    });
  }

  // Keep focus on the toggled tile at its new position
  var nextIndex = -1;
  for (var i = 0; i < ordered.length; i++) {
    if (String(ordered[i].id) === appId) {
      nextIndex = i;
      break;
    }
  }
  if (nextIndex >= 0) {
    Views.Apps.view.index = nextIndex;
    var movedTile = document.getElementById('game-container-' + appId);
    if (movedTile) {
      if (typeof centerInRow === 'function') {
        centerInRow(movedTile, 'auto');
      }
      if (typeof movedTile.focus === 'function') {
        try {
          movedTile.focus({ preventScroll: true });
        } catch (err) {
          movedTile.focus();
        }
      }
    }
  }

  // Keep Smart Hub Preview order synchronized with favorites
  if (_isSmartHubSupported && _previewApps[serverUid] && Array.isArray(_previewApps[serverUid].apps)) {
    _previewApps[serverUid].apps = orderHostApps(_previewApps[serverUid].apps, serverUid, result.favorites);
    if (typeof savePreviewApps === 'function') savePreviewApps();
    if (typeof updatePreviewData === 'function') updatePreviewData();
  }
  return true;
}

// Sort the app titles
function sortTitles(list, sortOrder) {
  return list.sort((a, b) => {
    // Ascending order (A - Z)
    if (sortOrder === 'ASC') {
      return a.title.localeCompare(b.title, undefined, { numeric: true, sensitivity: 'base' });
    }

    // Descending order (Z - A)
    if (sortOrder === 'DESC') {
      return b.title.localeCompare(a.title, undefined, { numeric: true, sensitivity: 'base' });
    }

    return 0;
  });
}

// Handle layout elements when displaying the Apps view
function showAppsMode() {
  console.log('%c[index.js, showAppsMode]', 'color: green;', 'Entering "Show Apps" mode.');
  if (typeof stopLaunchScreenGamepadCancel === 'function') {
    stopLaunchScreenGamepadCancel();
  }
  setTvScreenSaver(true);
  $('#header-logo').show();
  $('#main-header').show();
  $('#goBackBtn').show();
  $('#quitRunningAppBtn').show();
  $('#main-content').children().not('#listener, #loadingSpinner, #wasmSpinner').show();
  $('#hosts-screen').hide();
  $('#settings-list').hide();
  $('.nav-menu-parent').hide();
  $('#updateAppBtn').hide();
  $('#settingsBtn').hide();
  $('#supportBtn').hide();
  $('#restoreDefaultsBtn').hide();
  $('#connection-warnings').css('display', 'none');
  $('#performance-stats').css('display', 'none');
  $('#main-content').removeClass('fullscreen');
  $('#listener').removeClass('fullscreen');
  $('#loadingSpinner').css('display', 'none');
  $('body').css('background', '');
  $('#wasm_module').css('display', 'none');

  var streamWasShown = isInGame;
  isInGame = false;
  VolumeControl.stop();
  LagWatch.stop();
  hideVolumeBar();
  if (streamWasShown) {
    // The stream is over: silence the controllers and write what the rumble throttle did
    rumbleThrottle.stopAll();
    logDiagnostic(rumbleThrottle.describe());
  }
  if (typeof Controller !== 'undefined' && Controller) {
    // Starting is idempotent, so this is also right when the stream view was never shown
    Controller.startWatching();
    if (isUiGamepadPaused) {
      isUiGamepadPaused = false;
      logDiagnostic('UI gamepad watching resumed after the stream');
    }
  }
  // We want to eventually poll on the app screen, but we can't now because
  // it slows down box art loading and we don't update the UI live anyway.
  stopPollingHosts();
  Navigation.start();
}

function handleShowAppsNavigationFailure(error) {
  if (!OperationGuard.isStaleOperationError(error)) {
    console.error('%c[index.js, showApps]', 'color: green;', 'Error: Failed to load the app list before navigation:', error);
  }
}

// Show the Apps grid
function showApps(host) {
  var appsGeneration = appsGenerationGate.begin();
  return new Promise((resolve, reject) => {
    // Safety checking should happen before attempting to show the app list
    if (!host || !host.paired) {
      console.error('%c[index.js, showApps]', 'color: green;', 'Error: Unable to initialize the host properly! Host object: ', host);
      reject('Unable to initialize the host properly');
      return;
    } else {
      console.log('%c[index.js, showApps]', 'color: green;', 'Current host object: \n', host, '\n' + host.toString()); // Logging both object (for console) and toString-ed object (for text logs)
    }

    // Stop navigation before showing the loading screen
    Navigation.stop();
    if (typeof window.abortSubnetScan === 'function') window.abortSubnetScan();

    // Hide the main header before showing a loading screen
    $('#main-header').children().hide();
    $('#hosts-screen, #settings-list').hide();

    // Show a spinner while the app list loads
    $('#wasmSpinner').css('display', 'inline-block');
    $('#wasmSpinnerLogo').hide();
    $('#wasmSpinnerMessage').text(t('Loading Apps...'));

    activeAppsHost = null;
    activeAppsList = [];
    // Release object URLs from the previous grid before clearing its DOM nodes
    if (typeof revokeBoxArtObjectUrls === 'function') {
      revokeBoxArtObjectUrls();
    }
    // Remove all game container elements from the game grid and from any other div elements
    $('#game-grid').empty();
    $('div.game-container').remove();

    Promise.resolve().then(function() {
      return host.getAppList();
    }).then(function(appList) {
        if (!appsGenerationGate.isCurrent(appsGeneration)) {
          reject(OperationGuard.createStaleOperationError());
          return;
        }
        if (!Array.isArray(appList)) {
          throw new TypeError('Host returned an invalid app list');
        }
        // Hide the spinner after the host has successfully retrieved the app list
        $('#wasmSpinner').hide();

        // Show the main header after the loading screen is complete
        $('#main-header').children().show();

        // Show the apps screen
        $('#apps-screen').show();

        if (appList.length == 0) {
          console.warn('%c[index.js, showApps]', 'Warning: Your app list is empty. Please add some apps to your list!');
          if (_isSmartHubSupported && Object.prototype.hasOwnProperty.call(_previewApps, host.serverUid)) {
            delete _previewApps[host.serverUid];
            if (typeof savePreviewApps === 'function') savePreviewApps();
            if (typeof updatePreviewData === 'function') updatePreviewData();
          }
          $('#apps-count').text('');
          $('#game-grid').append($('<div>', {
            class: 'ui-empty',
            text: t('Your list is currently empty. Please add your favorite apps to the list.')
          }));
          Views.Apps.view.reset();
          showAppsMode();
          resolve([]);
          return;
        }

        activeAppsHost = host;
        activeAppsList = appList.slice();
        const favoriteApps = typeof LibraryOrderSupport !== 'undefined'
          ? LibraryOrderSupport.loadFavoriteApps(host.serverUid)
          : [];
        const sortedAppList = typeof orderHostApps === 'function'
          ? orderHostApps(appList, host.serverUid)
          : sortTitles(appList, 'ASC');
        $('#apps-count').text(t('Apps: %1$d', sortedAppList.length));

        var previewSnapshot = null;
        if (_isSmartHubSupported) {
          var oldApps = (_previewApps[host.serverUid] && _previewApps[host.serverUid].apps) || [];

          previewSnapshot = {
            hostname: host.hostname,
            address: host.address,
            apps: sortedAppList.map(function(app) {
              var oldApp = oldApps.find(function(a) {
                return a.id === app.id;
              });
              var newApp = {
                id: app.id, title: app.title
              };
              if (app.uuid) {
                newApp.uuid = app.uuid;
              }
              if (oldApp) {
                if (oldApp.imageUri) {
                  newApp.imageUri = oldApp.imageUri;
                }
                if (oldApp.txtPath) {
                  newApp.txtPath = oldApp.txtPath;
                }
              }
              return newApp;
            })
          };
          _previewApps[host.serverUid] = previewSnapshot;
          // Persist and push the updated list immediately so removed apps vanish
          // even if the user starts a stream before box arts finish downloading.
          if (typeof savePreviewApps === 'function') savePreviewApps();
          if (typeof updatePreviewData === 'function') updatePreviewData();
        }

        // Pause background polling during box art downloads to prevent
        // the polling /serverinfo request from being queued behind 40+
        // concurrent image downloads, which would cause a 5-second timeout
        // and trigger cancelRequest, killing all in-flight downloads.
        endBackgroundPollingOfHost(host);

        var boxArtPromises = [];

        // Every list gets its own summary of cached and downloaded pictures
        if (typeof resetBoxArtStats === 'function') {
          resetBoxArtStats();
        }

        // Reset preview promises for this showApps invocation
        var previewPromisesForThisLoad = [];
        window.previewPromises = previewPromisesForThisLoad;

        var appIdsToStylize = [];

        sortedAppList.forEach(function(app) {
          // Double clicking the button will cause multiple box arts to appear.
          // To mitigate this, we ensure that we don't add a duplicate box art.
          // This isn't perfect: there's lots of RTTs before the logic prevents anything.
          if ($('#game-container-' + app.id).length === 0) {
            var isFavorite = typeof LibraryOrderSupport !== 'undefined' && LibraryOrderSupport.isAppFavorite(favoriteApps, app);
            // A tile: the box art with the title under it
            var gameContainer = $('<div>', {
              id: 'game-container-' + app.id,
              class: 'game-container ui-tile' + (isFavorite ? ' is-favorite' : ''),
              role: 'link',
              tabindex: 0,
              'aria-label': app.title
            });

            // The box art holds the placeholder, the picture once it is loaded, and the badge of the running app
            var gameArt = $('<div>', {
              id: 'game-' + app.id,
              class: 'ui-tile__art'
            });
            gameArt.append($('<span>', {
              class: 'ui-pill ui-pill--ok ui-tile__badge',
              text: t('Running')
            }));
            gameArt.append($('<span>', {
              class: 'ui-tile__fav',
              'aria-hidden': 'true',
              text: '\u2605'
            }));

            // The title is under the box art, on two lines at most
            var gameTitle = $('<div>', {
              class: 'game-title ui-tile__cap'
            });
            gameTitle.append($('<span>', {
              class: 'game-text',
              text: app.title
            }));

            gameContainer.append(gameArt);
            gameContainer.append(gameTitle);

            // Attach the click event listener to the game container
            gameContainer.off('click');
            gameContainer.on('click', function() {
              // Prevent further clicks
              if (isClickPrevented) {
                return;
              }
              // Block subsequent clicks immediately
              isClickPrevented = true;
              // Start the game when the Click key is pressed
              startGame(host, app.id);
              // Reset the click flag after 2 second delay
              setTimeout(() => isClickPrevented = false, 2000);
            });

            // Append the game container to the game grid
            $('#game-grid').append(gameContainer);
            // The style that tells whether the game is active is applied to the whole list afterwards
            appIdsToStylize.push(app.id);
          }
          // Load box art
          var boxArtPlaceholderImg = new Image();
          // The picture is decoded off the main thread, so that moving through the list does not wait for it
          boxArtPlaceholderImg.decoding = 'async';
          var appEntry = (_isSmartHubSupported && _previewApps[host.serverUid]) ? _previewApps[host.serverUid].apps.find(function(a) {
            return a.id === app.id;
          }) : null;
          var boxArtPromise = new Promise(function(resolveBoxArt) {
            Promise.resolve(host.getBoxArt(app.id, _isSmartHubSupported, function() {
              return !appsGenerationGate.isCurrent(appsGeneration);
            })).then(function(resolvedPromise) {
              var isCurrentView = appsGenerationGate.isCurrent(appsGeneration);
              var isBlobUrl = typeof resolvedPromise === 'string' && resolvedPromise.indexOf('blob:') === 0;
              if (isCurrentView) {
                if (isBlobUrl && typeof activeBoxArtObjectUrls !== 'undefined') {
                  activeBoxArtObjectUrls.push(resolvedPromise);
                }
                boxArtPlaceholderImg.src = resolvedPromise;
              } else if (isBlobUrl && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
                try {
                  URL.revokeObjectURL(resolvedPromise);
                } catch (revokeError) {
                  // Ignore invalid object URL
                }
              }
              // Keep updating this host's preview snapshot even if the user already entered a stream
              // (which cancels appsGenerationGate) so finished box arts are not lost for Smart Hub.
              if (_isSmartHubSupported && previewSnapshot && _previewApps[host.serverUid] === previewSnapshot && appEntry) {
                // Resolve real TV IP because Smart Hub might block 127.0.0.1
                var tvIp = '127.0.0.1';
                try {
                  if (typeof webapis !== 'undefined' && webapis.network) {
                    tvIp = webapis.network.getIp();
                  }
                } catch(e) {
                  console.log('%c[index.js, showApps]', 'color: green;', 'Failed to get TV IP: ', e);
                }

                // Use deterministic filename so the local HTTP server route stays stable
                var filename = host.getPreviewImageFileName(app.id);
                var cacheBuster = '?v=' + Date.now();

                // Determine local path from resolvedPromise if it's a file URI
                if (resolvedPromise && typeof resolvedPromise.startsWith === 'function' && resolvedPromise.startsWith('file://')) {
                  var localPngPath = resolvedPromise.replace('file://', '');
                  appEntry.txtPath = localPngPath;
                  appEntry.imageUri = 'http://' + tvIp + ':8888/' + filename + cacheBuster;
                  resolveBoxArt();
                } else {
                  try {
                    var documentsPath = tizen.filesystem.toURI('documents').replace('file://', '');
                    appEntry.txtPath = documentsPath + '/' + filename;
                    appEntry.imageUri = 'http://' + tvIp + ':8888/' + filename + cacheBuster;
                  } catch(err) {
                    appEntry.txtPath = '/opt/usr/home/owner/content/Documents/' + filename;
                    appEntry.imageUri = 'http://' + tvIp + ':8888/' + filename + cacheBuster;
                  }
                  resolveBoxArt();
                }

                // Early return to prevent the fallback synchronous resolveBoxArt from firing
                return;
              }
              resolveBoxArt();
            }, function(failedPromise) {
              if (!appsGenerationGate.isCurrent(appsGeneration)) {
                resolveBoxArt();
                return;
              }
              console.error('%c[index.js, showApps]', 'color: green;', 'Error: Failed to retrieve box art for app ID: ' + app.id + '. Returned value was: ' + failedPromise + '. Host object: ', host, '\n' + host.toString()); // Logging both object (for console) and toString-ed object (for text logs)
              try {
                boxArtPlaceholderImg.src = 'static/res/placeholder_error.svg';
              } catch (imageError) {
                console.error('%c[index.js, showApps]', 'color: green;', 'Error: Failed to apply the box art error placeholder:', imageError);
              }
              resolveBoxArt();
            });
          });

          boxArtPlaceholderImg.onload = function() {
            if (appsGenerationGate.isCurrent(appsGeneration)) {
              boxArtPlaceholderImg.classList.add('fade-in');
            }
          };
          $('#game-' + app.id).append(boxArtPlaceholderImg);
          boxArtPromises.push(boxArtPromise);
        });

        // Apply style to the game containers to indicate whether the game is active or not, with one request for the list
        setTimeout(() => {
          if (appsGenerationGate.isCurrent(appsGeneration)) {
            stylizeBoxArts(host, appIdsToStylize, appsGeneration);
          }
        }, 100);

        var settledPromises = boxArtPromises.map(function(p) {
          return p.catch(function(e) {
            console.error('%c[index.js, showApps]', 'color: green;', 'Error: Box art promise rejected with error: ', e);
            return e;
          });
        });

        // The list starts on the first app, unless an app runs or was the last one opened. Both the reset that came after this
        // choice and the check of `window.Views` (see showHosts) made it void, so the list always started on the first app
        Views.Apps.view.reset();
        var appToSelect = (host.currentGame != 0) ? host.currentGame : localStorage.getItem('lastOpenedApp_' + host.serverUid);
        if (appToSelect && typeof Views !== 'undefined' && Views.Apps && Views.Apps.view && typeof Views.Apps.view.func === 'function') {
          var children = Views.Apps.view.func();
          for (var i = 0; i < children.length; i++) {
            if (children[i].id === 'game-container-' + appToSelect) {
              Views.Apps.view.index = i;
              break;
            }
          }
        }

        // Navigate to the Apps view
        showAppsMode();
        resolve(sortedAppList);

        Promise.all(settledPromises).then(function() {
          // Written even when the list was left on the way, to show that the pictures were cut short
          if (typeof describeBoxArtStats === 'function') {
            logDiagnostic(describeBoxArtStats());
          }
          if (appsGenerationGate.isCurrent(appsGeneration)) {
            // Resume background polling now that all box art downloads are complete
            beginBackgroundPollingOfHost(host);
          }

          if (!_isSmartHubSupported || !previewSnapshot) {
            return;
          }

          // Wait for Smart Hub Preview JPEGs generated by this load to finish saving to disk
          // before sending the updated data to the background service. Do not gate on
          // appsGenerationGate here because starting a stream cancels it immediately.
          Promise.all(previewPromisesForThisLoad).then(function() {
            if (typeof removedHostUids !== 'undefined' && removedHostUids[host.serverUid]) return;
            if (typeof hosts !== 'undefined' && hosts[host.serverUid] && hosts[host.serverUid] !== host) return;
            if (_previewApps[host.serverUid] !== previewSnapshot) return;
            if (typeof savePreviewApps === 'function') savePreviewApps();
            if (typeof updatePreviewData === 'function') updatePreviewData();
          });
        });
      }).catch(function(failedAppList) {
        if (!appsGenerationGate.isCurrent(appsGeneration)) {
          reject(OperationGuard.createStaleOperationError());
          return;
        }
        // Hide the spinner if the host has failed to retrieve the app list
        $('#wasmSpinner').hide();

        // Show the main header after the loading screen is complete
        $('#main-header').children().show();

        console.error('%c[index.js, showApps]', 'color: green;', 'Error: Failed to get app list from ' + host.hostname + '. Host object: ', host, '\n' + host.toString()); // Logging both object (for console) and toString-ed object (for text logs)
        $('#apps-count').text('');
        $('#game-grid').append($('<div>', {
          class: 'ui-empty',
          text: t('Unable to retrieve your list of apps at this time. Please refresh the list of apps or try again later!')
        }));

        // Navigate to the Apps view
        Views.Apps.view.reset();
        showAppsMode();
        reject(failedAppList);
      });
  });
}

// Show a confirmation with the Quit App dialog before stopping the running app
// The stream menu asks it with hooks: {title, onCancel(), onConfirm()}. It knows which app it streams, while the data of the host may
// not have caught up with the launch yet. A click on the button of the library passes the event, which is not such an object.
function quitAppDialog(options) {
  var hooks = options && typeof options.onConfirm === 'function' ? options : null;
  if (!hooks && api.currentGame === 0) {
    // If no app is running, show snackbar message
    snackbarLog('No app is currently running.');
    return;
  } else {
    (hooks ? Promise.resolve({ title: hooks.title }) : api.getAppById(api.currentGame)).then(function(currentGame) {
      // Find the existing overlay and dialog elements
      var quitAppOverlay = document.querySelector('#quitAppDialogOverlay');
      var quitAppDialog = document.querySelector('#quitAppDialog');

      // Change the dialog text element to include the game title
      document.getElementById('quitAppDialogText').innerHTML = t('Are you sure you want to quit %1$s? All unsaved data will be lost.', escapeHTML(currentGame.title));
      
      // Show the dialog and push the view
      quitAppOverlay.style.display = 'flex';
      quitAppDialog.showModal();
      isDialogOpen = true;
      Views.QuitAppDialog.defaultFocusCancel = !!(hooks && hooks.defaultFocusCancel);
      Navigation.push(Views.QuitAppDialog);

      // Cancel the operation if the Cancel button is pressed
      $('#cancelQuitApp').off('click');
      $('#cancelQuitApp').on('click', function() {
        console.log('%c[index.js, quitAppDialog]', 'color: green;', 'Closing app dialog and returning.');
        quitAppOverlay.style.display = 'none';
        quitAppDialog.close();
        isDialogOpen = false;
        Views.QuitAppDialog.defaultFocusCancel = false;
        Navigation.pop();
        Navigation.switch();
        if (hooks && typeof hooks.onCancel === 'function') {
          hooks.onCancel();
        }
      });

      // Quit the running app if the Continue button is pressed
      $('#continueQuitApp').off('click');
      $('#continueQuitApp').on('click', function() {
        console.log('%c[index.js, quitAppDialog]', 'color: green;', 'Quitting game, closing app dialog, and returning.');
        quitAppOverlay.style.display = 'none';
        quitAppDialog.close();
        isDialogOpen = false;
        Views.QuitAppDialog.defaultFocusCancel = false;
        Navigation.pop();
        if (hooks) {
          hooks.onConfirm();
        }
        stopGame(api).then(function() {
          Navigation.switch();
        }).catch(function(error) {
          console.error('%c[index.js, quitAppDialog]', 'color: green;', 'Error: Failed to stop the running app!', error);
        });
      });
    });
  }
}

var isUiGamepadPaused = false; // True while the interface gamepad loop is paused for a stream

// Adds a line to the diagnostic log from JavaScript, for what the native side cannot see
function logDiagnostic(line) {
  try {
    DiagnosticLogs.appendLine(line);
  } catch (error) {
    // The log is an aid. A problem with it must never get in the way of the application.
  }
}

// What the stream menu says about the stream that runs: the app, the computer, and the settings of the stream
var currentStream = null;
var liveBitrateTimer = null;
var liveBitratePendingKbps = null;
var hostMetricsTimer = null;
var hostMetricsInFlight = false;
var hostMetricsErrorLogged = false;
var hostMetricsGeneration = 0;
var lastVideoStatsText = '';
var lastAudioStatsText = '';
var lastHostMetricsText = '';
var currentPerformanceStatsLevel = 0;
var statsOverlayCompact = false;
var statsOverlayGraph = typeof StatsOverlaySupport !== 'undefined' ? StatsOverlaySupport.createGraph() : null;
var statsTextRows = null;
var currentStatsPosition = 'top-left';

function getPerformanceStatsLevel() {
  return currentPerformanceStatsLevel;
}

function getStatsOverlayColors() {
  var bar = '#EFF2F7';
  var loss = '#FE8B83';
  if (typeof getComputedStyle === 'function' && typeof document !== 'undefined' && document.documentElement) {
    var computed = getComputedStyle(document.documentElement);
    var textColor = computed.getPropertyValue('--ui-text');
    var badColor = computed.getPropertyValue('--ui-bad');
    if (textColor && textColor.trim()) {
      bar = textColor.trim();
    }
    if (badColor && badColor.trim()) {
      loss = badColor.trim();
    }
  }
  return { bar: bar, loss: loss };
}

function clearStatsTextSizeLock(textElement) {
  if (statsTextRows && (!textElement || statsTextRows.element === textElement)) {
    if (statsTextRows.element && statsTextRows.element.style) {
      statsTextRows.element.style.minWidth = '';
      statsTextRows.element.style.minHeight = '';
    }
    statsTextRows = null;
  }
}

function writeStatsTextRows(element, text) {
  var lines = String(text || '').split('\n');
  while (lines.length > 0 && lines[lines.length - 1] === '') {
    lines.pop();
  }
  if (!statsTextRows || statsTextRows.element !== element) {
    element.textContent = '';
    statsTextRows = { element: element, rows: [], lines: [], width: 0, height: 0 };
  }
  var rows = statsTextRows;
  while (rows.rows.length < lines.length) {
    var row = document.createElement('div');
    row.className = 'stats-row';
    element.appendChild(row);
    rows.rows.push(row);
    rows.lines.push(null);
  }
  while (rows.rows.length > lines.length) {
    element.removeChild(rows.rows.pop());
    rows.lines.pop();
  }
  for (var i = 0; i < lines.length; i++) {
    if (rows.lines[i] !== lines[i]) {
      rows.rows[i].textContent = lines[i];
      rows.lines[i] = lines[i];
    }
  }
}

function keepStatsTextSize() {
  if (!statsTextRows || !statsTextRows.element || typeof statsTextRows.element.getBoundingClientRect !== 'function') {
    return;
  }
  var box = statsTextRows.element.getBoundingClientRect();
  if (box.width > statsTextRows.width) {
    statsTextRows.width = Math.ceil(box.width);
    statsTextRows.element.style.minWidth = statsTextRows.width + 'px';
  }
  if (box.height > statsTextRows.height) {
    statsTextRows.height = Math.ceil(box.height);
    statsTextRows.element.style.minHeight = statsTextRows.height + 'px';
  }
}

function applyStatsPosition(position) {
  var pos = typeof StatsOverlaySupport !== 'undefined'
    ? StatsOverlaySupport.normalizePosition(position)
    : (['top-left', 'top-right', 'bottom-left', 'bottom-right'].indexOf(position) >= 0 ? position : 'top-left');
  currentStatsPosition = pos;
  var overlay = typeof document !== 'undefined' ? document.getElementById('performance-stats') : null;
  if (overlay && overlay.classList) {
    overlay.classList.remove('stats-top-left', 'stats-top-right', 'stats-bottom-left', 'stats-bottom-right');
    overlay.classList.add('stats-' + pos);
  }
  var warnings = typeof document !== 'undefined' ? document.getElementById('connection-warnings') : null;
  if (warnings && warnings.classList) {
    warnings.classList.toggle('is-left', pos === 'top-right');
  }
  var btn = typeof $ === 'function' ? $('#selectStatsPosition') : null;
  if (btn && btn.length) {
    var item = $('.statsPositionMenu li[data-value="' + pos + '"]');
    var label = item && item.length ? item.text() : pos;
    btn.text(label).attr('data-value', pos).data('value', pos);
  }
}

function saveStatsPosition() {
  var chosenPosition = $(this).data('value');
  applyStatsPosition(chosenPosition);
  console.log('%c[index.js, saveStatsPosition]', 'color: green;', 'Saving statsPosition value: ' + currentStatsPosition);
  storeData('statsPosition', currentStatsPosition, null);
}

function onPerformanceStatsLevel(level, skipRefresh) {
  var normalized = typeof StatsOverlaySupport !== 'undefined'
    ? StatsOverlaySupport.normalizeLevel(level)
    : (level === 1 || level === 2 ? level : 0);
  currentPerformanceStatsLevel = normalized;
  var enabled = normalized > 0;
  var switchEl = $('#performanceStatsSwitch');
  var btnEl = $('#performanceStatsBtn')[0];
  if (switchEl.length && !!switchEl.prop('checked') !== enabled) {
    if (btnEl && btnEl.MaterialSwitch) {
      if (enabled) {
        btnEl.MaterialSwitch.on();
      } else {
        btnEl.MaterialSwitch.off();
      }
      savePerformanceStats();
    }
  }
  if (!enabled) {
    $('#performance-stats').css('display', 'none');
  } else {
    $('#performance-stats').css('display', 'inline-block');
  }
  if (normalized === 2 && typeof isInGame !== 'undefined' && isInGame) {
    var isCompact = typeof statsOverlayCompact !== 'undefined' && !!statsOverlayCompact;
    var hasVideo = typeof lastVideoStatsText !== 'undefined' && !!lastVideoStatsText;
    if (!isCompact && hasVideo && typeof startHostHardwareMetricsPolling === 'function') {
      startHostHardwareMetricsPolling();
    }
  } else if (typeof stopHostHardwareMetricsPolling === 'function') {
    stopHostHardwareMetricsPolling();
  }
  if (!skipRefresh && typeof StreamMenu !== 'undefined' && StreamMenu && typeof StreamMenu.isOpen === 'function' && StreamMenu.isOpen()) {
    StreamMenu.refresh();
  }
}

function formatHostHardwareMetrics(data) {
  if (!data || typeof data !== 'object') {
    return '';
  }
  var parts = [];
  if (data.cpu && typeof data.cpu.cpu_usage_percent === 'number' && isFinite(data.cpu.cpu_usage_percent)) {
    parts.push(t('Host CPU:') + ' ' + Math.round(data.cpu.cpu_usage_percent) + '%');
  }
  if (Array.isArray(data.gpus) && data.gpus.length > 0) {
    var gpu = data.gpus[0];
    var m = gpu && gpu.metrics;
    if (m && typeof m === 'object') {
      var gpuParts = [];
      if (typeof m.gpu_usage_percent === 'number' && isFinite(m.gpu_usage_percent)) {
        gpuParts.push(Math.round(m.gpu_usage_percent) + '%');
      }
      if (typeof m.gpu_temperature_c === 'number' && isFinite(m.gpu_temperature_c)) {
        gpuParts.push(Math.round(m.gpu_temperature_c) + '°C');
      }
      if (gpuParts.length > 0) {
        parts.push(t('Host GPU:') + ' ' + gpuParts.join(' · '));
      }
      if (typeof m.gpu_encoder_percent === 'number' && isFinite(m.gpu_encoder_percent)) {
        parts.push(t('Encoder:') + ' ' + Math.round(m.gpu_encoder_percent) + '%');
      }
      if (typeof m.gpu_vram_used_mb === 'number' && isFinite(m.gpu_vram_used_mb)) {
        var vramGb = (m.gpu_vram_used_mb / 1024).toFixed(1) + ' GB';
        if (typeof m.gpu_vram_usage_percent === 'number' && isFinite(m.gpu_vram_usage_percent)) {
          vramGb += ' (' + Math.round(m.gpu_vram_usage_percent) + '%)';
        }
        parts.push(t('VRAM:') + ' ' + vramGb);
      }
    }
  }
  return parts.join(' | ');
}

function renderPerformanceStatsOverlay() {
  var el = $('#performance-stats');
  var overlay = typeof document !== 'undefined' ? document.getElementById('performance-stats') : null;
  var compact = typeof statsOverlayCompact !== 'undefined' && !!statsOverlayCompact;
  var hasContent = compact
    ? !!lastVideoStatsText
    : !!(lastVideoStatsText || lastAudioStatsText || lastHostMetricsText);
  if (!hasContent) {
    if (typeof clearStatsTextSizeLock === 'function') {
      clearStatsTextSizeLock();
    }
    if (overlay && overlay.classList) {
      overlay.classList.remove('is-compact');
    }
    if (overlay) {
      overlay.textContent = '';
      if (overlay.style) {
        overlay.style.background = 'transparent';
        overlay.style.display = 'none';
      }
    }
    el.css({ background: 'transparent', display: 'none' }).text('');
    return;
  }
  var parts = [];
  if (lastVideoStatsText) {
    parts.push(String(lastVideoStatsText).replace(/\n+$/, ''));
  }
  if (!compact) {
    if (lastAudioStatsText) {
      parts.push(String(lastAudioStatsText).replace(/\n+$/, ''));
    }
    if (lastHostMetricsText) {
      parts.push(String(lastHostMetricsText).replace(/\n+$/, ''));
    }
  }
  var fullText = parts.join('\n');
  if (!overlay || typeof overlay.querySelector !== 'function' || typeof document.createElement !== 'function') {
    el.css({ background: '', display: 'inline-block' }).text(fullText);
    return;
  }
  if (overlay.classList) {
    overlay.classList.toggle('is-compact', compact);
  }
  overlay.style.background = '';
  var textElement = overlay.querySelector('.stats-text');
  var canvas = overlay.querySelector('.stats-graph');
  if (!textElement) {
    overlay.textContent = '';
    textElement = document.createElement('div');
    textElement.className = 'stats-text';
    overlay.appendChild(textElement);
    canvas = null;
  }
  if (compact) {
    if (typeof clearStatsTextSizeLock === 'function') {
      clearStatsTextSizeLock(textElement);
    }
    textElement.textContent = fullText;
    if (canvas && canvas.parentNode === overlay) {
      overlay.removeChild(canvas);
    }
  } else {
    if (typeof writeStatsTextRows === 'function') {
      writeStatsTextRows(textElement, fullText);
    } else {
      textElement.textContent = fullText;
    }
    var graph = typeof statsOverlayGraph !== 'undefined' ? statsOverlayGraph : null;
    var hasPoints = graph && graph.points().length > 0;
    if (hasPoints && typeof StatsOverlaySupport !== 'undefined') {
      if (!canvas) {
        canvas = document.createElement('canvas');
        canvas.className = 'stats-graph';
        canvas.width = 480;
        canvas.height = 72;
        overlay.insertBefore(canvas, textElement);
      }
      StatsOverlaySupport.drawGraph(canvas, graph, getStatsOverlayColors());
    } else if (canvas && canvas.parentNode === overlay) {
      overlay.removeChild(canvas);
    }
    overlay.style.display = 'inline-block';
    if (typeof keepStatsTextSize === 'function') {
      keepStatsTextSize();
    }
  }
  overlay.style.display = 'inline-block';
}

function getActiveStreamHost() {
  if (typeof streamLaunchHost !== 'undefined' && streamLaunchHost) {
    return streamLaunchHost;
  }
  return api || null;
}

function stopHostHardwareMetricsPolling() {
  hostMetricsGeneration++;
  if (hostMetricsTimer) {
    clearInterval(hostMetricsTimer);
    hostMetricsTimer = null;
  }
  hostMetricsInFlight = false;
  hostMetricsErrorLogged = false;
  lastHostMetricsText = '';
}

function pollHostHardwareMetricsOnce() {
  var metricsHost = typeof getActiveStreamHost === 'function' ? getActiveStreamHost() : (api || null);
  if (!isInGame || !metricsHost || !(metricsHost.hardwareMetricsVersion > 0) || typeof metricsHost.getHardwareMetrics !== 'function') {
    return;
  }
  if (hostMetricsInFlight) {
    return;
  }
  var gen = hostMetricsGeneration;
  hostMetricsInFlight = true;
  Promise.resolve().then(function() {
    return metricsHost.getHardwareMetrics();
  }).then(function(metrics) {
    if (gen !== hostMetricsGeneration || !isInGame || !hostMetricsTimer) {
      return;
    }
    hostMetricsInFlight = false;
    var compact = typeof statsOverlayCompact !== 'undefined' && !!statsOverlayCompact;
    if (compact) {
      return;
    }
    var formatted = formatHostHardwareMetrics(metrics);
    if (formatted !== lastHostMetricsText) {
      lastHostMetricsText = formatted;
      renderPerformanceStatsOverlay();
    }
  }).catch(function(err) {
    if (gen !== hostMetricsGeneration || !isInGame || !hostMetricsTimer) {
      return;
    }
    hostMetricsInFlight = false;
    if (!hostMetricsErrorLogged) {
      hostMetricsErrorLogged = true;
      if (typeof logDiagnostic === 'function') {
        logDiagnostic('Host hardware metrics poll failed: ' + (err && err.message ? err.message : err));
      }
    }
  });
}

function startHostHardwareMetricsPolling() {
  var metricsHost = typeof getActiveStreamHost === 'function' ? getActiveStreamHost() : (api || null);
  if (hostMetricsTimer || !isInGame || !metricsHost || !(metricsHost.hardwareMetricsVersion > 0)) {
    return;
  }
  hostMetricsTimer = setInterval(pollHostHardwareMetricsOnce, 1500);
  pollHostHardwareMetricsOnce();
}

function updateVideoStatsOverlay(text, options) {
  var graph = typeof statsOverlayGraph !== 'undefined' ? statsOverlayGraph : null;
  if (text === null || text === undefined || text === '') {
    lastVideoStatsText = '';
    lastAudioStatsText = '';
    if (typeof statsOverlayCompact !== 'undefined') {
      statsOverlayCompact = false;
    }
    if (graph) {
      graph.clear();
    }
    stopHostHardwareMetricsPolling();
    renderPerformanceStatsOverlay();
    return;
  }
  var opts = options && typeof options === 'object' ? options : {};
  var compact = !!opts.compact;
  if (typeof statsOverlayCompact !== 'undefined') {
    statsOverlayCompact = compact;
  }
  lastVideoStatsText = text;
  if (compact) {
    lastAudioStatsText = '';
    stopHostHardwareMetricsPolling();
  } else {
    if (typeof getAudioStatsLines === 'function') {
      lastAudioStatsText = getAudioStatsLines() || '';
    } else {
      lastAudioStatsText = '';
    }
    if (opts.graphPoint && graph) {
      graph.push(opts.graphPoint);
    }
    var metricsHost = typeof getActiveStreamHost === 'function' ? getActiveStreamHost() : (api || null);
    if (isInGame && metricsHost && metricsHost.hardwareMetricsVersion > 0) {
      startHostHardwareMetricsPolling();
    }
  }
  renderPerformanceStatsOverlay();
}

function onStreamOverlayReset() {
  if (liveBitrateTimer) {
    clearTimeout(liveBitrateTimer);
    liveBitrateTimer = null;
  }
  liveBitratePendingKbps = null;
  pendingReconnectBitrateMbps = null;
  reconnectBitrateNote = '';
  lastVideoStatsText = '';
  lastAudioStatsText = '';
  if (typeof statsOverlayCompact !== 'undefined') {
    statsOverlayCompact = false;
  }
  if (typeof statsOverlayGraph !== 'undefined' && statsOverlayGraph) {
    statsOverlayGraph.clear();
  }
  if (typeof clearStatsTextSizeLock === 'function') {
    clearStatsTextSizeLock();
  }
  if (typeof currentPerformanceStatsLevel !== 'undefined') {
    var switchEl = typeof $ === 'function' ? $('#performanceStatsSwitch') : null;
    currentPerformanceStatsLevel = (switchEl && switchEl.length && switchEl.prop('checked')) ? 2 : 0;
  }
  stopHostHardwareMetricsPolling();
  if (typeof renderPerformanceStatsOverlay === 'function') {
    renderPerformanceStatsOverlay();
  }
}

function onStreamConnected() {
  var metricsHost = typeof getActiveStreamHost === 'function' ? getActiveStreamHost() : (api || null);
  if (currentStream && metricsHost && typeof metricsHost.getAbrCapabilities === 'function' && !metricsHost.isNvidiaServerSoftware) {
    var connectedStream = currentStream;
    metricsHost.getAbrCapabilities().then(function(caps) {
      if (currentStream !== connectedStream) return;
      connectedStream.runtimeBitrateSupported = Boolean(caps && caps.runtimeBitrate);
      if (connectedStream.runtimeBitrateSupported) {
        logDiagnostic('Host supports dynamic runtime bitrate');
      }
      if (StreamMenu.isOpen()) {
        StreamMenu.refresh();
      }
    }).catch(function() {
      if (currentStream === connectedStream) {
        connectedStream.runtimeBitrateSupported = false;
      }
    });
  }
  if (metricsHost && !metricsHost.isNvidiaServerSoftware && typeof logDiagnostic === 'function') {
    if (metricsHost.hardwareMetricsVersion > 0) {
      logDiagnostic('Host hardware metrics: v' + metricsHost.hardwareMetricsVersion);
    } else {
      logDiagnostic('Host hardware metrics: disabled or unsupported on host (HardwareMetricsVersion=' + (metricsHost.hardwareMetricsVersion || 0) + ')');
    }
  }
  var isFullStats = typeof currentPerformanceStatsLevel !== 'undefined'
    ? currentPerformanceStatsLevel === 2
    : !!$('#performanceStatsSwitch').prop('checked');
  var isCompact = typeof statsOverlayCompact !== 'undefined' && !!statsOverlayCompact;
  var hasVideo = typeof lastVideoStatsText !== 'undefined' && !!lastVideoStatsText;
  if (isFullStats && !isCompact && hasVideo && metricsHost && metricsHost.hardwareMetricsVersion > 0) {
    startHostHardwareMetricsPolling();
  }
}

function applyLiveBitrateChange(deltaMbps) {
  if (!currentStream || !currentStream.runtimeBitrateSupported || !api || typeof api.setBitrate !== 'function') {
    return;
  }
  var minMbps = 1;
  var maxMbps = 250;
  var currentMbps = Number(currentStream.bitrateMbps) || 10;
  var nextMbps = Math.max(minMbps, Math.min(maxMbps, Math.round((currentMbps + deltaMbps) * 2) / 2));
  if (nextMbps === currentMbps) {
    return;
  }
  currentStream.bitrateMbps = nextMbps;
  if (currentStream.streamParams) {
    currentStream.streamParams.bitrateMbps = nextMbps;
    currentStream.summary = StreamMenuSupport.describeStream(currentStream.streamParams);
    updateStreamMenuChips();
  }
  liveBitratePendingKbps = Math.round(nextMbps * 1000);
  if (liveBitrateTimer) {
    clearTimeout(liveBitrateTimer);
  }
  var targetHost = api;
  var targetStream = currentStream;
  liveBitrateTimer = setTimeout(function() {
    liveBitrateTimer = null;
    var requestedKbps = liveBitratePendingKbps;
    liveBitratePendingKbps = null;
    if (!requestedKbps || !isInGame || currentStream !== targetStream) {
      return;
    }
    targetHost.setBitrate(requestedKbps).then(function(result) {
      if (currentStream !== targetStream) return;
      var appliedMbps = Math.round((result.appliedKbps / 1000) * 10) / 10;
      targetStream.bitrateMbps = appliedMbps;
      if (targetStream.streamParams) {
        targetStream.streamParams.bitrateMbps = appliedMbps;
        targetStream.summary = StreamMenuSupport.describeStream(targetStream.streamParams);
        updateStreamMenuChips();
      }
      logDiagnostic('Runtime bitrate updated to ' + result.appliedKbps + ' kbps');
      if (StreamMenu.isOpen()) {
        StreamMenu.refresh();
      }
    }).catch(function(err) {
      logDiagnostic('Runtime bitrate change failed: ' + (err && err.message ? err.message : err));
      snackbarLogLong('Failed to change bitrate: %1$s', (err && err.message) ? err.message : String(err));
    });
  }, 250);
}

function updateStreamMenuChips() {
  var chips = document.getElementById('stream-menu-chips');
  if (!chips || !currentStream || !Array.isArray(currentStream.summary)) {
    return;
  }
  chips.textContent = '';
  currentStream.summary.forEach(function(text) {
    var chip = document.createElement('span');
    chip.className = 'ui-streammenu__chip';
    chip.textContent = text;
    chips.appendChild(chip);
  });
}

// Keep the TV screensaver off during active playback and restore it in menus.
function setTvScreenSaver(enabled) {
  if (enabled ? tvScreenSaverEnabled !== false : tvScreenSaverEnabled === false) {
    return;
  }
  try {
    if (typeof webapis === 'undefined' || !webapis.appcommon ||
        typeof webapis.appcommon.setScreenSaver !== 'function' ||
        !webapis.appcommon.AppCommonScreenSaverState) {
      return;
    }
    var states = webapis.appcommon.AppCommonScreenSaverState;
    var requestedState = enabled ? states.SCREEN_SAVER_ON : states.SCREEN_SAVER_OFF;
    if (requestedState === undefined) {
      return;
    }
    var reqId = ++tvScreenSaverRequestId;
    webapis.appcommon.setScreenSaver(requestedState, function() {
      if (reqId === tvScreenSaverRequestId) {
        tvScreenSaverEnabled = enabled;
      }
      logDiagnostic('TV screensaver turned ' + (enabled ? 'on' : 'off'));
    }, function(error) {
      if (reqId === tvScreenSaverRequestId) {
        tvScreenSaverEnabled = null;
      }
      console.warn('%c[index.js, setTvScreenSaver]', 'color: green;',
        'Warning: Failed to turn screensaver ' + (enabled ? 'on' : 'off') + ': ' + (error && error.name) + ' ' + (error && error.message));
    });
  } catch (e) {
    console.warn('%c[index.js, setTvScreenSaver]', 'color: green;',
      'Warning: Failed to set screensaver: ' + (e && e.name) + ' ' + (e && e.message));
  }
}

function isLaunchScreenActive() {
  if (typeof isStreamStartPending === 'function' && isStreamStartPending()) {
    return true;
  }
  var spinner = document.getElementById('loadingSpinner');
  return !!(spinner && spinner.style && spinner.style.display && spinner.style.display !== 'none');
}

function cancelStartingStream() {
  stopLaunchScreenGamepadCancel();
  var wasNativeSent = typeof nativeStreamStartSent !== 'undefined' && nativeStreamStartSent;
  var cancelledRetry = typeof cancelPendingStreamRetry === 'function' && cancelPendingStreamRetry();
  if (wasNativeSent || !cancelledRetry) {
    if (typeof Module !== 'undefined' && Module && typeof Module.stopStream === 'function') {
      if (typeof nativeStreamStartSent !== 'undefined') {
        nativeStreamStartSent = false;
      }
      Module.stopStream();
      return true;
    }
  }
  return cancelledRetry;
}

// Lightweight launch-screen watcher allowing controller B to cancel while "Starting..." is shown.
function watchLaunchScreenGamepadCancel() {
  stopLaunchScreenGamepadCancel();
  if (typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') {
    return;
  }
  var prevB = [];
  var readPads = function() {
    try {
      return navigator.getGamepads() || [];
    } catch (e) {
      return [];
    }
  };
  var initialPads = readPads();
  for (var i = 0; i < initialPads.length; i++) {
    prevB[i] = !!(initialPads[i] && initialPads[i].buttons && initialPads[i].buttons[1] && initialPads[i].buttons[1].pressed);
  }
  launchCancelArmed = true;
  launchCancelTimer = setInterval(function() {
    if (!launchCancelArmed || !isInGame || !isLaunchScreenActive()) {
      stopLaunchScreenGamepadCancel();
      return;
    }
    var pads = readPads();
    for (var idx = 0; idx < pads.length; idx++) {
      var pad = pads[idx];
      var pressed = !!(pad && pad.buttons && pad.buttons[1] && pad.buttons[1].pressed);
      if (pressed && !prevB[idx]) {
        cancelStartingStream();
        return;
      }
      prevB[idx] = pressed;
    }
  }, 100);
}

function stopLaunchScreenGamepadCancel() {
  launchCancelArmed = false;
  if (launchCancelTimer !== null) {
    clearInterval(launchCancelTimer);
    launchCancelTimer = null;
  }
}

function applyBitrateSliderValue(mbps) {
  var clamped = Math.max(0.5, Math.min(250, Number(mbps) || 10));
  var slider = $('#bitrateSlider');
  if (slider && slider[0]) {
    if (slider[0].MaterialSlider && typeof slider[0].MaterialSlider.change === 'function') {
      slider[0].MaterialSlider.change(clamped);
    } else {
      slider.val(clamped);
    }
  }
  if (typeof saveBitrate === 'function') {
    saveBitrate();
  }
}

function restartStreamWithSettings(change) {
  if (!isInGame || !streamLaunchHost || streamLaunchAppId == null || !change) {
    return false;
  }
  if (typeof Module === 'undefined' || !Module || typeof Module.stopStream !== 'function') {
    return false;
  }
  if (change.bitrateMbps !== undefined) {
    applyBitrateSliderValue(change.bitrateMbps);
  }
  logDiagnostic('Reconnecting stream with new bitrate: ' + change.bitrateMbps + ' Mbps');
  pendingStreamRestart = { bitrateMbps: change.bitrateMbps };
  StreamMenu.close();
  Module.stopStream();
  return true;
}

function resumeStreamAfterSettingsChange(errorCode) {
  var change = pendingStreamRestart;
  pendingStreamRestart = null;
  if (settingsRestartTimer !== null) {
    clearTimeout(settingsRestartTimer);
    settingsRestartTimer = null;
  }
  var host = streamLaunchHost;
  var appID = streamLaunchAppId;
  if (!change || errorCode !== 0 || !host || appID == null ||
      (typeof document !== 'undefined' && document.visibilityState && document.visibilityState !== 'visible') ||
      wasStreamStoppedInBackground) {
    return false;
  }
  var launchId = streamLaunchId;
  streamLaunchPending = true;
  isInGame = true;
  $('#connection-warnings, #performance-stats').text('');
  $('#wasm_module').css('display', 'none');
  $('body').css('background', '');
  $('#loadingSpinner').css('display', 'inline-block');
  $('#loadingSpinnerMessage').text(t('Reconnecting with %1$s Mbps...', change.bitrateMbps));
  watchLaunchScreenGamepadCancel();
  settingsRestartTimer = setTimeout(function() {
    settingsRestartTimer = null;
    if (launchId !== streamLaunchId || isInGame !== true) {
      streamLaunchPending = false;
      return;
    }
    startGame(host, appID, 'settings');
  }, SETTINGS_RESTART_DELAY_MS);
  return true;
}

function scrollStreamMenuItem(id) {
  var el = id && typeof document !== 'undefined' ? document.getElementById(id) : null;
  if (el && typeof el.scrollIntoView === 'function') {
    el.scrollIntoView({ block: 'nearest' });
  }
}

function requestStreamKeyframe() {
  var requested = typeof Module !== 'undefined' && Module &&
    typeof Module.requestIdrFrame === 'function' && Module.requestIdrFrame() === true;
  logDiagnostic(requested ? 'Refresh picture: requested IDR frame' : 'Refresh picture: no running stream');
  return requested;
}

function sendKeyComboToHost(keyCodes) {
  if (!Array.isArray(keyCodes) || typeof Module === 'undefined' || !Module || typeof Module.sendKeyboardEvent !== 'function') {
    return;
  }
  StreamMenuSupport.buildKeyComboEvents(keyCodes).forEach(function(event) {
    Module.sendKeyboardEvent(event.keyCode, event.action, event.modifiers);
  });
}

function runStreamShortcut(buttonId) {
  if (isInGame !== true) {
    return;
  }
  var shortcuts = StreamMenuSupport.STREAM_MENU_SHORTCUTS;
  var fkeys = StreamMenuSupport.STREAM_FUNCTION_KEYS;
  var codes = Object.prototype.hasOwnProperty.call(shortcuts, buttonId) ? shortcuts[buttonId]
    : (Object.prototype.hasOwnProperty.call(fkeys, buttonId) ? fkeys[buttonId] : null);
  if (!codes) {
    return;
  }
  StreamMenu.close();
  sendKeyComboToHost(codes);
}

var STREAM_SUBPANEL_IDS = {
  text: 'streamMenuTextPanel',
  shortcuts: 'streamMenuShortcutsPanel',
  fkeys: 'streamMenuFKeysPanel'
};

function getStreamSubpanelView(id) {
  if (id === 'text') return Views.StreamText;
  if (id === 'shortcuts') return Views.StreamShortcuts;
  return Views.StreamFKeys;
}

function startStreamTextEditing() {
  var input = document.getElementById('streamTextInput');
  if (!input) return;
  input.readOnly = false;
  input.focus();
  if (typeof input.click === 'function') {
    input.click();
  }
}

function stopStreamTextEditing() {
  var input = document.getElementById('streamTextInput');
  if (!input) return;
  input.readOnly = true;
  if (typeof input.blur === 'function') {
    input.blur();
  }
}

function getStreamTextError(result) {
  switch (result) {
    case StreamMenuSupport.TEXT_INPUT_NO_STREAM:
      return t('The text can\'t be sent, since the stream has ended.');
    case StreamMenuSupport.TEXT_INPUT_EMPTY:
      return t('Type a text first.');
    case StreamMenuSupport.TEXT_INPUT_TOO_LONG:
      return t('The text is too long to send at once. Send it in shorter parts.');
    case StreamMenuSupport.TEXT_INPUT_INVALID:
      return t('The text has a character that can\'t be sent.');
    default:
      return t('The text couldn\'t be sent. Try again.');
  }
}

// Never log the text, its length, or its bytes because it may contain a password.
function sendStreamText() {
  if (streamMenuSubpanel !== 'text') {
    return;
  }
  var input = document.getElementById('streamTextInput');
  var status = document.getElementById('streamTextStatus');
  var text = input ? input.value : '';
  var result = StreamMenuSupport.checkStreamText(text);
  if (result === StreamMenuSupport.TEXT_INPUT_OK) {
    result = (typeof Module !== 'undefined' && Module && typeof Module.sendText === 'function')
      ? Module.sendText(text)
      : StreamMenuSupport.TEXT_INPUT_NOT_SENT;
  }
  logDiagnostic('Stream text send result: ' + result);
  if (result !== StreamMenuSupport.TEXT_INPUT_OK) {
    if (status) {
      status.textContent = getStreamTextError(result);
    }
    if (result === StreamMenuSupport.TEXT_INPUT_EMPTY) {
      if (typeof Views !== 'undefined' && Views && Views.StreamText && Views.StreamText.view) {
        if (typeof unmark === 'function') {
          unmark(Views.StreamText.view.current());
        }
        Views.StreamText.view.index = 0;
        if (typeof mark === 'function') {
          mark(Views.StreamText.view.current());
        }
      }
      startStreamTextEditing();
    }
    return;
  }
  StreamMenu.close();
  snackbarLog('Text sent to the PC');
}

function openStreamMenuSubpanel(id) {
  var panelId = STREAM_SUBPANEL_IDS[id];
  if (!panelId || !StreamMenu.isOpen() || streamMenuSubpanel !== null) {
    return;
  }
  var mainList = document.getElementById('streamMenuMainList');
  var endList = document.getElementById('streamMenuEndList');
  var panel = document.getElementById(panelId);
  if (!panel) return;
  if (mainList) mainList.hidden = true;
  if (endList) endList.hidden = true;
  panel.hidden = false;
  streamMenuSubpanel = id;
  if (id === 'text') {
    var input = document.getElementById('streamTextInput');
    var status = document.getElementById('streamTextStatus');
    if (input) input.value = '';
    if (status) status.textContent = '';
  }
  var view = getStreamSubpanelView(id);
  view.view.reset();
  Navigation.push(view);
  if (id === 'text') {
    startStreamTextEditing();
  }
}

function hideStreamMenuSubpanel() {
  if (streamMenuSubpanel === null) {
    return;
  }
  var panelId = STREAM_SUBPANEL_IDS[streamMenuSubpanel];
  if (streamMenuSubpanel === 'text') {
    stopStreamTextEditing();
    var input = document.getElementById('streamTextInput');
    var status = document.getElementById('streamTextStatus');
    if (input) input.value = '';
    if (status) status.textContent = '';
  }
  var panel = panelId ? document.getElementById(panelId) : null;
  if (panel) panel.hidden = true;
  var mainList = document.getElementById('streamMenuMainList');
  var endList = document.getElementById('streamMenuEndList');
  if (mainList) mainList.hidden = false;
  if (endList) endList.hidden = false;
  streamMenuSubpanel = null;
}

function closeStreamMenuSubpanel() {
  if (streamMenuSubpanel === null) {
    return;
  }
  hideStreamMenuSubpanel();
  Navigation.pop();
}

function isStreamTextFieldEvent(e) {
  if (streamMenuSubpanel !== 'text') return false;
  var input = document.getElementById('streamTextInput');
  return !!(input && !input.readOnly && e.target === input);
}

function handleStreamTextKeyCapture(e) {
  if (!isStreamTextFieldEvent(e) || e.isComposing || e.keyCode === 229) {
    return;
  }
  var code = e.keyCode;
  var isSend = code === 13 || code === 65376;
  var isCancel = code === 10009 || code === 65385 || code === 27;
  var isLeave = code === 40 || code === 9;
  if (e.repeat && (isSend || isCancel)) {
    e.preventDefault();
    e.stopPropagation();
    return;
  }
  if (isSend) {
    e.preventDefault();
    e.stopPropagation();
    sendStreamText();
  } else if (isCancel) {
    e.preventDefault();
    e.stopPropagation();
    closeStreamMenuSubpanel();
  } else if (isLeave) {
    e.preventDefault();
    e.stopPropagation();
    stopStreamTextEditing();
    if (Views && Views.StreamText && Views.StreamText.view) {
      Views.StreamText.view.next();
    }
  }
}

function initStreamMenuListeners() {
  $('#streamMenuResume').on('click', function() { StreamMenu.activate('resume'); });
  $('#streamMenuStats').on('click', function() { StreamMenu.activate('stats'); });
  $('#streamMenuMouse').on('click', function() { StreamMenu.activate('mouse'); });
  $('#streamMenuBitrate').on('click', function() { StreamMenu.activate('bitrate'); });
  $('#streamMenuRefresh').on('click', function() { StreamMenu.activate('refresh'); });
  $('#streamMenuText').on('click', function() { StreamMenu.activate('text'); });
  $('#streamMenuShortcuts').on('click', function() { StreamMenu.activate('shortcuts'); });
  $('#streamMenuFKeys').on('click', function() { StreamMenu.activate('fkeys'); });
  $('#streamMenuDisconnect').on('click', function() { StreamMenu.activate('disconnect'); });
  $('#streamMenuQuit').on('click', function() { StreamMenu.activate('quit'); });
  $('#streamTextSend').on('click', sendStreamText);
  $('#streamTextCancel').on('click', closeStreamMenuSubpanel);
  $('#streamMenuShortcutsBack').on('click', closeStreamMenuSubpanel);
  $('#streamMenuFKeysBack').on('click', closeStreamMenuSubpanel);
  Object.keys(StreamMenuSupport.STREAM_MENU_SHORTCUTS).forEach(function(id) {
    $('#' + id).on('click', function() { runStreamShortcut(id); });
  });
  Object.keys(StreamMenuSupport.STREAM_FUNCTION_KEYS).forEach(function(id) {
    $('#' + id).on('click', function() { runStreamShortcut(id); });
  });
}

// The stream menu: hold Select on the pad, or press the green key of the remote. What is in it and what the items do is in
// stream_menu.js; this is the page around it (the panel, the controls that it takes, the quit dialog)
const StreamMenu = StreamMenuSupport.createMenu({
  module: function() { return typeof Module !== 'undefined' ? Module : null; },
  volume: VolumeControl,
  bitrate: {
    read: function() {
      var hasStream = !!currentStream;
      var liveSupported = Boolean(hasStream && currentStream.runtimeBitrateSupported);
      var currentMbps = hasStream && typeof currentStream.bitrateMbps === 'number' ? currentStream.bitrateMbps : 0;
      if (liveSupported) {
        return {
          supported: true,
          mode: 'live',
          bitrateMbps: currentMbps,
          pendingMbps: currentMbps,
          note: ''
        };
      }
      if (!hasStream) {
        return { supported: false, mode: 'disabled', bitrateMbps: 0, pendingMbps: 0, note: '' };
      }
      var pendingMbps = (typeof pendingReconnectBitrateMbps !== 'undefined' && pendingReconnectBitrateMbps !== null)
        ? pendingReconnectBitrateMbps
        : currentMbps;
      var changed = pendingMbps !== currentMbps;
      var note = typeof reconnectBitrateNote !== 'undefined' ? reconnectBitrateNote : '';
      return {
        supported: false,
        mode: 'reconnect',
        bitrateMbps: currentMbps,
        pendingMbps: pendingMbps,
        note: changed ? t('OK: reconnect (now %1$s Mbps)', currentMbps) : note
      };
    },
    adjust: function(deltaMbps) {
      if (currentStream && currentStream.runtimeBitrateSupported) {
        if (typeof applyLiveBitrateChange === 'function') {
          applyLiveBitrateChange(deltaMbps);
        }
        return;
      }
      if (!currentStream) {
        return;
      }
      var base = (typeof pendingReconnectBitrateMbps !== 'undefined' && pendingReconnectBitrateMbps !== null)
        ? pendingReconnectBitrateMbps
        : (Number(currentStream.bitrateMbps) || 10);
      var minMbps = StreamMenuSupport.BITRATE_MIN_MBPS;
      var next;
      if (base <= 5 && deltaMbps < 0) {
        next = Math.max(minMbps, base <= 1 ? minMbps : Math.floor(base) - 1);
      } else if (base < 5 && deltaMbps > 0) {
        next = Math.min(5, base < 1 ? 1 : Math.floor(base) + 1);
      } else {
        next = Math.round((base + deltaMbps) / StreamMenuSupport.BITRATE_STEP_MBPS) * StreamMenuSupport.BITRATE_STEP_MBPS;
      }
      pendingReconnectBitrateMbps = Math.max(minMbps, Math.min(StreamMenuSupport.BITRATE_MAX_MBPS, next));
      reconnectBitrateNote = '';
    },
    apply: function() {
      if (!currentStream || currentStream.runtimeBitrateSupported) {
        return;
      }
      var currentMbps = Number(currentStream.bitrateMbps) || 0;
      if (typeof pendingReconnectBitrateMbps === 'undefined' || pendingReconnectBitrateMbps === null || pendingReconnectBitrateMbps === currentMbps) {
        reconnectBitrateNote = t('Use LEFT and RIGHT to adjust');
        return;
      }
      var nextMbps = pendingReconnectBitrateMbps;
      if (typeof restartStreamWithSettings === 'function' && restartStreamWithSettings({ bitrateMbps: nextMbps })) {
        pendingReconnectBitrateMbps = null;
        reconnectBitrateNote = '';
      }
    }
  },
  enter: enterStreamMenu,
  leave: leaveStreamMenu,
  render: renderStreamMenu,
  statsOn: function() { return $('#performanceStatsSwitch').prop('checked'); },
  statsLevel: function() {
    if (typeof getPerformanceStatsLevel === 'function') {
      return getPerformanceStatsLevel();
    }
    return $('#performanceStatsSwitch').prop('checked') ? 2 : 0;
  },
  mouseEnabled: function() { return $('#mouseEmulationSwitch').prop('checked'); },
  refreshPicture: function() {
    if (typeof requestStreamKeyframe === 'function') {
      requestStreamKeyframe();
    }
  },
  openSubpanel: function(id) {
    if (typeof openStreamMenuSubpanel === 'function') {
      openStreamMenuSubpanel(id);
    }
  },
  disconnect: function() {
    StreamMenu.close();
    if (typeof cancelPendingStreamRetry === 'function' && cancelPendingStreamRetry()) {
      return;
    }
    Module.stopStream();
  },
  quit: quitFromStreamMenu,
  log: logDiagnostic
});

// Whether the view of the menu is on the stack of the navigation: only a view that was pushed is popped
var streamMenuPushed = false;

// The menu takes the controls: the loop that reads the pads for the interface (paused for the stream) runs again, from fresh
// snapshots because the Select that opened the menu is still down, and the navigation works on the menu
function enterStreamMenu() {
  const menu = document.getElementById('stream-menu');
  if (!menu) return;
  if (typeof stopLaunchScreenGamepadCancel === 'function') {
    stopLaunchScreenGamepadCancel();
  }
  if (typeof pendingReconnectBitrateMbps !== 'undefined') {
    pendingReconnectBitrateMbps = null;
    reconnectBitrateNote = '';
  }
  const stream = currentStream || { title: '', host: '', summary: [] };
  document.getElementById('stream-menu-sub').textContent = [stream.title, stream.host].filter(Boolean).join(' · ');
  const chips = document.getElementById('stream-menu-chips');
  chips.textContent = '';
  stream.summary.forEach(function(text) {
    const chip = document.createElement('span');
    chip.className = 'ui-streammenu__chip';
    chip.textContent = text;
    chips.appendChild(chip);
  });
  if (typeof Controller !== 'undefined' && Controller) {
    Controller.resync();
    Controller.startWatching();
    isUiGamepadPaused = false;
  }
  Navigation.start();
  Views.StreamMenu.view.reset();
  Navigation.push(Views.StreamMenu);
  streamMenuPushed = true;
  Navigation.focus();
  hideVolumeBar();
  menu.classList.add('is-open');
  menu.setAttribute('aria-hidden', 'false');
  logDiagnostic('Stream menu opened');
}

// The controls go back to what they were during a stream: the loop of the pads is paused, the navigation is stopped
function leaveStreamMenu() {
  if (typeof streamMenuSubpanel !== 'undefined' && streamMenuSubpanel !== null) {
    if (typeof hideStreamMenuSubpanel === 'function') {
      hideStreamMenuSubpanel();
    }
    Navigation.pop();
  }
  // The stream may have ended while the quit dialog asked: it goes away with the menu that it was over
  const quitDialog = document.querySelector('#quitAppDialog');
  if (quitDialog && quitDialog.open) {
    document.querySelector('#quitAppDialogOverlay').style.display = 'none';
    quitDialog.close();
    isDialogOpen = false;
    if (typeof Views !== 'undefined' && Views && Views.QuitAppDialog) {
      Views.QuitAppDialog.defaultFocusCancel = false;
    }
    Navigation.pop();
  }
  if (streamMenuPushed) {
    streamMenuPushed = false;
    Navigation.pop();
  }
  if (typeof Controller !== 'undefined' && Controller) {
    Controller.stopWatching();
    isUiGamepadPaused = true;
  }
  Navigation.stop();
  const menu = document.getElementById('stream-menu');
  if (menu) {
    menu.classList.remove('is-open');
    menu.setAttribute('aria-hidden', 'true');
  }
  logDiagnostic('Stream menu closed');
}

// Draws what changes in the menu: the volume row, bitrate row (live or reconnect), and the two toggles
function renderStreamMenu(model) {
  const cells = document.querySelectorAll('#stream-menu-cells .ui-streammenu__cell');
  model.items.forEach(function(item) {
    if (item.id === 'volume') {
      const level = item.muted ? 0 : Math.max(0, Math.min(100, Number(item.volume) || 0));
      cells.forEach(function(cell, index) {
        cell.classList.toggle('is-on', index < Math.round(level / 10));
      });
      document.getElementById('stream-menu-volume').textContent = level + '%';
    } else if (item.id === 'bitrate') {
      const bitrateBtn = document.getElementById('streamMenuBitrate');
      const bitrateText = document.getElementById('stream-menu-bitrate');
      const bitrateNote = document.getElementById('stream-menu-bitrate-note');
      const shownMbps = item.mode === 'reconnect' && item.pendingMbps > 0 ? item.pendingMbps : item.bitrateMbps;
      if (bitrateBtn) bitrateBtn.classList.toggle('is-disabled', !item.enabled);
      if (bitrateText) bitrateText.textContent = shownMbps > 0 ? (shownMbps + ' Mbps') : '';
      if (bitrateNote) bitrateNote.textContent = item.note || '';
    } else if (item.id === 'stats' || item.id === 'mouse') {
      const prefix = item.id === 'stats' ? 'stats' : 'mouse';
      document.getElementById('stream-menu-' + prefix + '-toggle').classList.toggle('is-on', !!item.on);
      var stateLabel = item.on ? 'On' : 'Off';
      if (item.id === 'stats' && typeof item.level === 'number') {
        stateLabel = item.level === 1 ? 'Compact' : (item.level === 2 ? 'Full' : 'Off');
      }
      document.getElementById('stream-menu-' + prefix + '-text').textContent = t(stateLabel);
      // A switch that the setting keeps off says so under its name
      if (item.id === 'mouse') {
        document.getElementById('stream-menu-mouse-note').textContent = item.enabled ? '' : t('Off in settings');
      }
      document.getElementById(item.id === 'stats' ? 'streamMenuStats' : 'streamMenuMouse').classList.toggle('is-disabled', !item.enabled);
    }
  });
}

// Quit the game and disconnect: the dialog of the library asks first, over the video (the panel steps aside), and a cancel
// brings the panel back. Default focus is on Cancel to prevent accidental quits.
function quitFromStreamMenu() {
  const menu = document.getElementById('stream-menu');
  menu.classList.remove('is-open');
  quitAppDialog({
    title: currentStream ? currentStream.title : '',
    defaultFocusCancel: true,
    onCancel: function() {
      menu.classList.add('is-open');
    },
    onConfirm: function() {
      StreamMenu.close();
      if (typeof cancelPendingStreamRetry === 'function' && cancelPendingStreamRetry()) {
        return;
      }
      Module.stopStream();
    }
  });
}

// Times the stages between pressing an app and the connection being up
var startTimeline = StartTimeline.create({
  now: function() { return Date.now(); }
});

// Rumble from the host reaches a controller through this throttle: the latest value is applied at most every 50 ms,
// a start from silence and a stop at once. The effect is the one the interface always used.
var rumbleUnsupportedLogged = {};
var rumbleThrottle = RumbleThrottle.create({
  now: function() { return Date.now(); },
  setTimeout: function(callback, delay) { return window.setTimeout(callback, delay); },
  clearTimeout: function(timer) { window.clearTimeout(timer); },
  play: function(gamepadIdx, weakMagnitude, strongMagnitude) {
    const gamepads = navigator.getGamepads();
    const gamepad = gamepads[gamepadIdx];
    // Check if the gamepad exists and if it has a vibrationActuator associated with it
    if (gamepad && gamepad.vibrationActuator && typeof gamepad.vibrationActuator.playEffect === 'function') {
      return gamepad.vibrationActuator.playEffect('dual-rumble', {
        startDelay: 0,
        duration: 5000, // Moonlight should be sending another rumble event when stopping
        weakMagnitude: weakMagnitude,
        strongMagnitude: strongMagnitude,
      });
    }
    if (!rumbleUnsupportedLogged[gamepadIdx]) {
      rumbleUnsupportedLogged[gamepadIdx] = true;
      console.warn('%c[index.js, rumble]', 'color: green;', 'Warning: Gamepad ' + gamepadIdx + ' does not support the rumble feature!');
    }
    return undefined;
  }
});

// Called by the native side for every rumble change of the host. The two motors arrive as 16 bit numbers: the high
// frequency motor is the weak one and the low frequency motor is the strong one.
function logRumbleSummaryIfDue() {
  if (typeof rumbleThrottle !== 'undefined' && rumbleThrottle && typeof rumbleThrottle.takeLogSummary === 'function') {
    var rumbleSummary = rumbleThrottle.takeLogSummary();
    if (rumbleSummary) {
      logDiagnostic(rumbleSummary);
    }
  }
}

function handleRumble(controllerNumber, lowFreqMotor, highFreqMotor) {
  rumbleThrottle.update(controllerNumber, highFreqMotor / 65535, lowFreqMotor / 65535);
  logRumbleSummaryIfDue();
}

// The connection is up: write where the time of the start went
function finishStartTimeline() {
  startTimeline.mark('connection');
  var summary = startTimeline.finish();
  if (summary) {
    logDiagnostic(summary);
  }
}

// Handle layout elements when displaying the Stream view
function showStreamMode() {
  console.log('%c[index.js, showStreamMode]', 'color: green;', 'Entering "Show Stream" mode.');
  $('#main-header').hide();
  $('#main-content').children().not('#listener, #loadingSpinner').hide();
  $('#main-content').addClass('fullscreen');
  $('#listener').addClass('fullscreen');
  $('#loadingSpinner').css('display', 'inline-block');

  // The app list is left behind, so drop its box art downloads. They share one HTTP thread with the
  // requests that start the stream, which must not wait for them.
  appsGenerationGate.cancel();
  if (typeof cancelBoxArtDownloads === 'function') {
    cancelBoxArtDownloads();
  }
  if (typeof activeAppsHost !== 'undefined') {
    activeAppsHost = null;
  }
  if (typeof activeAppsList !== 'undefined') {
    activeAppsList = [];
  }
  if (typeof revokeBoxArtObjectUrls === 'function') {
    revokeBoxArtObjectUrls();
  }

  isInGame = true;

  // The volume of the TV is written to the diagnostic log while streaming; with the bar of Moonlight on, its keys are taken from
  // the system too, so that the bar of the system does not show over the stream. The main thread is watched for late timers
  VolumeControl.start(isVolumeBarEnabled());
  LagWatch.start();
  if (typeof rumbleThrottle !== 'undefined' && rumbleThrottle && typeof rumbleThrottle.resetLogWindow === 'function') {
    rumbleThrottle.resetLogWindow();
  }

  // The native input thread reads the controllers during the stream, so the loop that polls them for menu
  // navigation only costs the main thread work. It resumes together with the app list.
  if (typeof Controller !== 'undefined' && Controller) {
    Controller.stopWatching();
    isUiGamepadPaused = true;
    var uiGamepadStats = Controller.getStats();
    logDiagnostic('UI gamepad watching paused for the stream (polls=' + uiGamepadStats.polls +
      ' events=' + uiGamepadStats.events + ' since the app started)');
  }
  if (typeof watchLaunchScreenGamepadCancel === 'function') {
    watchLaunchScreenGamepadCancel();
  }
  fullscreenWasmModule();
  handleOnScreenOverlays();
  Navigation.stop();
}

// Maximize the size of the Wasm module by scaling and resizing appropriately
function fullscreenWasmModule() {
  var streamWidth = $('#selectResolution').data('value').split(':')[0];
  var streamHeight = $('#selectResolution').data('value').split(':')[1];
  var screenWidth = window.innerWidth;
  var screenHeight = window.innerHeight;

  var xRatio = screenWidth / streamWidth;
  var yRatio = screenHeight / streamHeight;

  var zoom = Math.min(xRatio, yRatio);

  var module = $('#wasm_module')[0];
  module.width = zoom * streamWidth;
  module.height = zoom * streamHeight;
  module.style.marginTop = ((screenHeight - module.height) / 2) + 'px';
}

// Handle on-screen overlays when the streaming session starts
function handleOnScreenOverlays() {
  // Find the existing toggle switch elements
  const disableWarningsSwitch = document.getElementById('disableWarningsSwitch');
  const performanceStatsSwitch = document.getElementById('performanceStatsSwitch');

  // Check if the disable warnings switch is checked, then hide or show the connection warning messages
  disableWarningsSwitch.checked ? $('#connection-warnings').css('display', 'none') : $('#connection-warnings').css('display', 'inline-block');

  // Check if the performance stats switch is checked, then show or hide the performance statistics information
  performanceStatsSwitch.checked ? $('#performance-stats').css('display', 'inline-block') : $('#performance-stats').css('display', 'none');
}

function showLaunchClientWarning($root) {
  if (!$root || typeof $root.find !== 'function') {
    return;
  }
  var warningCode = $root.find('clientWarning').text().trim();
  var warningMessage = $root.find('clientWarningMessage').text().trim();
  if (!warningCode && !warningMessage) {
    return;
  }
  var displayText = warningMessage || warningCode;
  if (typeof logDiagnostic === 'function') {
    logDiagnostic('Host warning' + (warningCode ? ' (' + warningCode + ')' : '') + ': ' + displayText);
  }
  snackbarLogLong(displayText);
}

var SURROUND_AUDIO_INFO = Object.freeze({
  'Stereo': 0x030002,
  '51Surround': 0x3F0006,
  '71Surround': 0x63F0008
});

function getSurroundAudioInfo(audioConfig) {
  if (audioConfig === '51Surround') {
    return SURROUND_AUDIO_INFO['51Surround'];
  }
  if (audioConfig === '71Surround') {
    return SURROUND_AUDIO_INFO['71Surround'];
  }
  return SURROUND_AUDIO_INFO['Stereo'];
}

function sendNextStreamOptions(videoQos, audioQos, hdrMetadata, efficientSurround) {
  if (typeof Module !== 'undefined' && Module && typeof Module.setNextStreamOptions === 'function') {
    Module.setNextStreamOptions(!!videoQos, !!audioQos, !!hdrMetadata, efficientSurround !== false);
  }
}

function sendNextControllerOptions(controllerType, controllerMappings) {
  if (typeof Module !== 'undefined' && Module && typeof Module.setNextControllerOptions === 'function') {
    Module.setNextControllerOptions(String(controllerType || 'Auto'), String(controllerMappings || ''));
  }
}

var threadPoolWaitTimedOut = false;

function normalizeCodecModes(modes) {
  return (typeof modes === 'number' && isFinite(modes)) ? (modes | 0) : 0;
}

// Lazily spawn the remaining Emscripten pthread workers after Hosts UI is visible so app startup is ~2x faster.
// Every call returns the same promise; it resolves to true when all THREAD_POOL_SIZE workers are ready, or false
// if worker creation failed (never rejects).
function fillThreadPool() {
  if (threadPoolFill) {
    return threadPoolFill;
  }
  threadPoolFill = new Promise(function(resolve) {
    if (typeof PThread === 'undefined' || !PThread ||
        !Array.isArray(PThread.unusedWorkers) || !Array.isArray(PThread.runningWorkers) ||
        typeof PThread.allocateUnusedWorkers !== 'function') {
      resolve(true);
      return;
    }
    var startTime = (typeof performance !== 'undefined' && typeof performance.now === 'function')
      ? performance.now()
      : Date.now();
    var missing = THREAD_POOL_SIZE - PThread.unusedWorkers.length - PThread.runningWorkers.length;
    if (missing <= 0) {
      resolve(true);
      return;
    }
    var loading = 0;
    var isComplete = true;
    var loadNext = function() {
      if (missing > 0) {
        var worker = null;
        var callbackFired = false;
        var beforeLen = PThread.unusedWorkers.length;
        missing--;
        loading++;
        try {
          PThread.allocateUnusedWorkers(1, function() {
            callbackFired = true;
            if (worker) {
              PThread.unusedWorkers.push(worker);
            }
            loading--;
            loadNext();
          });
          // Emscripten pushes the new worker onto unusedWorkers immediately before it finishes loading.
          // Pop it until its ready callback fires so no stream thread receives a half-loaded worker.
          if (!callbackFired && PThread.unusedWorkers.length > beforeLen) {
            worker = PThread.unusedWorkers.pop();
          }
          return;
        } catch (error) {
          if (PThread.unusedWorkers.length > beforeLen) {
            PThread.unusedWorkers.pop();
          }
          console.warn('%c[index.js, fillThreadPool]', 'color: green;',
            'Warning: Failed to load the threads of the module, so a stream creates the missing ones itself! Returned error was: ' + error);
          missing = 0;
          loading--;
          isComplete = false;
        }
      }
      if (loading === 0) {
        threadPoolWaitTimedOut = false;
        var elapsed = Math.round(((typeof performance !== 'undefined' && typeof performance.now === 'function')
          ? performance.now()
          : Date.now()) - startTime);
        if (isComplete) {
          console.log('%c[index.js, fillThreadPool]', 'color: green;',
            'All ' + THREAD_POOL_SIZE + ' threads of the module are loaded, ' + elapsed + ' ms after the hosts showed.');
        }
        resolve(isComplete);
      }
    };
    for (var i = Math.min(THREAD_POOL_PARALLEL_LOADS, missing); i > 0; i--) {
      loadNext();
    }
  });
  return threadPoolFill;
}

// Wait up to THREAD_POOL_WAIT_TIMEOUT_MS (5 s) for the lazy worker pool before starting a stream.
// If a previous wait already timed out and the pool still has not finished, skip stalling again.
function waitForThreadPool() {
  if (threadPoolWaitTimedOut) {
    return Promise.resolve();
  }
  var nowFn = (typeof performance !== 'undefined' && typeof performance.now === 'function')
    ? function() { return performance.now(); }
    : function() { return Date.now(); };
  var waitStartTime = nowFn();
  var timeoutId = null;
  var timeout = new Promise(function(resolve) {
    timeoutId = setTimeout(function() {
      timeoutId = null;
      resolve(null);
    }, THREAD_POOL_WAIT_TIMEOUT_MS);
  });
  return Promise.race([fillThreadPool(), timeout]).then(function(isComplete) {
    if (timeoutId !== null) {
      clearTimeout(timeoutId);
      timeoutId = null;
    }
    var waitTime = Math.round(nowFn() - waitStartTime);
    if (isComplete === null) {
      threadPoolWaitTimedOut = true;
      var loadedCount = (typeof PThread !== 'undefined' && PThread &&
        Array.isArray(PThread.unusedWorkers) && Array.isArray(PThread.runningWorkers))
        ? (PThread.unusedWorkers.length + PThread.runningWorkers.length)
        : 0;
      console.warn('%c[index.js, waitForThreadPool]', 'color: green;',
        'Warning: Only ' + loadedCount + ' of ' + THREAD_POOL_SIZE + ' threads of the module are loaded after ' + waitTime + ' ms, so the stream starts without the others.');
    } else if (waitTime >= THREAD_POOL_LOGGED_WAIT_MS) {
      console.log('%c[index.js, waitForThreadPool]', 'color: green;',
        'The start of the stream waited ' + waitTime + ' ms for the threads of the module.');
    }
  });
}

// Re-read ServerCodecModeSupport right after launch/resume succeeds (bounded by CODEC_MODES_REFRESH_TIMEOUT_MS)
// because Sunshine/Apollo may have just brought up a virtual display and re-probed 10-bit/AV1/HEVC encoders.
function refreshCodecModesBeforeStream(host) {
  var previousModes = normalizeCodecModes(host ? host.serverCodecModeSupport : 0);
  if (!host || typeof host.refreshServerInfo !== 'function') {
    return Promise.resolve(previousModes);
  }
  var timeoutId = null;
  var timeout = new Promise(function(resolve) {
    timeoutId = setTimeout(function() {
      timeoutId = null;
      resolve(false);
    }, CODEC_MODES_REFRESH_TIMEOUT_MS);
  });
  var refreshPromise;
  try {
    refreshPromise = Promise.resolve(host.refreshServerInfo());
  } catch (syncError) {
    clearTimeout(timeoutId);
    console.warn('%c[index.js, refreshCodecModesBeforeStream]', 'color: green;',
      'Warning: Failed to start server info refresh before the stream! Returned error was: ' + syncError);
    return Promise.resolve(previousModes);
  }
  var refresh = refreshPromise.then(function() {
    return true;
  }, function(failedRefreshInfo) {
    console.warn('%c[index.js, refreshCodecModesBeforeStream]', 'color: green;',
      'Warning: Failed to refresh the server info before the stream! Returned error was: ' + failedRefreshInfo);
    return false;
  });
  return Promise.race([refresh, timeout]).then(function(refreshed) {
    if (timeoutId !== null) {
      clearTimeout(timeoutId);
      timeoutId = null;
    }
    if (!refreshed) {
      console.warn('%c[index.js, refreshCodecModesBeforeStream]', 'color: green;',
        'Warning: Using the earlier codec modes of the host: ' + previousModes);
      return previousModes;
    }
    var refreshedModes = normalizeCodecModes(host.serverCodecModeSupport);
    console.log('%c[index.js, refreshCodecModesBeforeStream]', 'color: green;',
      'Codec modes of the host for this stream: ' + refreshedModes);
    return refreshedModes;
  });
}

function prepareStreamStart(host) {
  var threads = waitForThreadPool();
  return refreshCodecModesBeforeStream(host).then(function(codecModes) {
    return threads.then(function() {
      return normalizeCodecModes(codecModes);
    });
  });
}

function onControlStreamConnected() {
  if (isInGame === true) {
    streamControlConnected = true;
    streamLaunchAnsweredAt = 0;
    if (streamLaunchHost && streamLaunchHost.serverUid) {
      delete hostStartHeldUntil[streamLaunchHost.serverUid];
    }
  }
}

function onStreamTerminatedBeforeLeave(errorCode) {
  if (!streamControlConnected && streamLaunchAnsweredAt > 0 && streamLaunchHost && streamLaunchHost.serverUid) {
    if (errorCode !== -300) {
      hostStartHeldUntil[streamLaunchHost.serverUid] = streamLaunchAnsweredAt + HOST_START_HOLD_MS;
    }
  }
}

function clearStreamRetryTimer() {
  if (streamRetryTimer !== null) {
    clearTimeout(streamRetryTimer);
    streamRetryTimer = null;
  }
}

function isStreamStartPending() {
  return streamRetryTimer !== null || streamLaunchPending === true;
}

function resetStreamLoadingUi() {
  if (typeof nativeStreamStartSent !== 'undefined') {
    nativeStreamStartSent = false;
  }
  if (typeof stopLaunchScreenGamepadCancel === 'function') {
    stopLaunchScreenGamepadCancel();
  }
  if (typeof setTvScreenSaver === 'function') {
    setTvScreenSaver(true);
  }
  if (typeof VolumeControl !== 'undefined' && VolumeControl && typeof VolumeControl.stop === 'function') {
    VolumeControl.stop();
  }
  if (typeof LagWatch !== 'undefined' && LagWatch && typeof LagWatch.stop === 'function') {
    LagWatch.stop();
  }
  if (typeof hideVolumeBar === 'function') {
    hideVolumeBar();
  }
  if (typeof stopHostHardwareMetricsPolling === 'function') {
    stopHostHardwareMetricsPolling();
  }
  $('#connection-warnings, #performance-stats').css('display', 'none');
  $('#listener').removeClass('fullscreen');
  $('#loadingSpinner').css('display', 'none');
  $('#loadingSpinnerMessage').text('');
  $('body').css('background', '');
  $('#wasm_module').css('display', 'none');
}

function cancelPendingStreamRetry(stayInCurrentView) {
  var hasSettingsRestart = (typeof settingsRestartTimer !== 'undefined' && settingsRestartTimer !== null) ||
    (typeof pendingStreamRestart !== 'undefined' && !!pendingStreamRestart);
  if (streamRetryTimer === null && !hasSettingsRestart && !streamLaunchPending) {
    return false;
  }
  clearStreamRetryTimer();
  if (typeof settingsRestartTimer !== 'undefined' && settingsRestartTimer !== null) {
    clearTimeout(settingsRestartTimer);
    settingsRestartTimer = null;
  }
  if (typeof pendingStreamRestart !== 'undefined') {
    pendingStreamRestart = null;
  }
  streamLaunchPending = false;
  streamLaunchId++;
  isInGame = false;
  if (typeof stopAudioScheduler === 'function') {
    stopAudioScheduler();
  }
  if (typeof rumbleThrottle !== 'undefined' && rumbleThrottle && typeof rumbleThrottle.stopAll === 'function') {
    rumbleThrottle.stopAll();
  }
  resetStreamLoadingUi();
  if (!stayInCurrentView) {
    var host = streamLaunchHost || api;
    if (host) {
      showApps(host).then(function() {
        Navigation.switch();
        if (!window.isDialogOpen) {
          Navigation.change(Views.Apps);
        }
      }, handleShowAppsNavigationFailure);
    }
  }
  return true;
}

function endStreamRestart(restartKind, reason) {
  console.warn('%c[index.js, endStreamRestart]', 'color: green;', 'Warning: Stream restart aborted: ' + reason);
  clearStreamRetryTimer();
  if (typeof settingsRestartTimer !== 'undefined' && settingsRestartTimer !== null) {
    clearTimeout(settingsRestartTimer);
    settingsRestartTimer = null;
  }
  if (typeof pendingStreamRestart !== 'undefined') {
    pendingStreamRestart = null;
  }
  streamLaunchPending = false;
  streamLaunchId++;
  isInGame = false;
  if (typeof stopAudioScheduler === 'function') {
    stopAudioScheduler();
  }
  if (typeof rumbleThrottle !== 'undefined' && rumbleThrottle && typeof rumbleThrottle.stopAll === 'function') {
    rumbleThrottle.stopAll();
  }
  resetStreamLoadingUi();
  if (restartKind === 'settings') {
    snackbarLogLong('Unable to resume %1$s with the new bitrate. Start it again from the app list.', streamLaunchAppTitle || '');
  } else if (restartKind === 'heldStart') {
    snackbarLogLong('The PC is still holding an earlier start, e.g. from another device. Wait a few seconds and start again.');
  } else {
    snackbarLogLong('No video received from host. Check the host PC\'s firewall and port forwarding rules.');
  }
  var host = streamLaunchHost || api;
  if (host) {
    showApps(host).then(function() {
      Navigation.switch();
      if (!window.isDialogOpen) {
        Navigation.change(Views.Apps);
      }
    }, handleShowAppsNavigationFailure);
  }
}

function handleRejectedStartRequest(host, launchId, isRestart, restartKind, error) {
  if (launchId !== streamLaunchId) {
    return;
  }
  streamLaunchPending = false;
  if (isRestart) {
    endStreamRestart(restartKind, 'startRequest rejected: ' + error);
    return;
  }
  isInGame = false;
  if (typeof stopAudioScheduler === 'function') {
    stopAudioScheduler();
  }
  resetStreamLoadingUi();
  snackbarLogLong('Connection terminated');
  if (host) {
    showApps(host).then(function() {
      Navigation.switch();
      if (!window.isDialogOpen) {
        Navigation.change(Views.Apps);
      }
    }, handleShowAppsNavigationFailure);
  }
}

function retryStreamStart(restartKind) {
  if (restartKind !== 'noVideo' && restartKind !== 'heldStart') {
    return false;
  }
  if (!streamLaunchHost || streamLaunchAppId == null || streamRetried[restartKind]) {
    return false;
  }
  streamRetried[restartKind] = true;
  var host = streamLaunchHost;
  var appID = streamLaunchAppId;
  var launchId = streamLaunchId;
  var delayMs = STREAM_RETRY_DELAY_MS;
  if (restartKind === 'heldStart') {
    var heldUntil = (host.serverUid && hostStartHeldUntil[host.serverUid]) || 0;
    var remaining = heldUntil > Date.now() ? (heldUntil - Date.now()) : HOST_START_HOLD_MS;
    delayMs = Math.max(STREAM_RETRY_DELAY_MS, Math.min(HOST_START_HOLD_MS, remaining));
  }
  console.warn('%c[index.js, retryStreamStart]', 'color: green;',
    'Warning: Retrying stream start (' + restartKind + ') in ' + delayMs + ' ms.');
  streamLaunchPending = true;
  isInGame = true;
  $('#connection-warnings, #performance-stats').text('');
  $('#wasm_module').css('display', 'none');
  $('body').css('background', '');
  $('#loadingSpinner').css('display', 'inline-block');
  $('#loadingSpinnerMessage').text(restartKind === 'heldStart'
    ? t('Waiting for the PC to release the earlier start...')
    : t('Starting %1$s...', streamLaunchAppTitle || host.hostname));
  if (typeof watchLaunchScreenGamepadCancel === 'function') {
    watchLaunchScreenGamepadCancel();
  }
  clearStreamRetryTimer();
  streamRetryTimer = setTimeout(function() {
    streamRetryTimer = null;
    if (launchId !== streamLaunchId || isInGame !== true) {
      streamLaunchPending = false;
      return;
    }
    startGame(host, appID, restartKind);
  }, delayMs);
  return true;
}

// Start the given appID. If another app is running, offer to quit it. Otherwise, if the given app is already running, just resume it.
function startGame(host, appID, restartKind) {
  var isRestart = !!restartKind;
  if (!host || !host.paired) {
    console.error('%c[index.js, startGame]', 'color: green;', 'Error: Attempted to start a game, but the host was not initialized properly! Host object: ', host);
    return;
  }
  clearStreamRetryTimer();
  if (settingsRestartTimer !== null) {
    clearTimeout(settingsRestartTimer);
    settingsRestartTimer = null;
  }
  pendingStreamRestart = null;
  nativeStreamStartSent = false;
  var launchId = ++streamLaunchId;
  streamLaunchPending = true;
  streamLaunchHost = host;
  streamLaunchAppId = appID;
  streamLaunchAnsweredAt = 0;
  streamControlConnected = false;
  if (typeof rejectedVideoTrack !== 'undefined') {
    rejectedVideoTrack = null;
  }
  if (typeof streamCodecFallback !== 'undefined') {
    streamCodecFallback = '';
  }
  if (!isRestart) {
    streamRetried = {};
    streamLaunchAppTitle = '';
  } else {
    streamRetried[restartKind] = true;
  }

  localStorage.setItem('lastOpenedApp_' + host.serverUid, appID);
  startTimeline.begin();

  // Say right away that the press was understood. The spinner only appears after the server info
  // request below, which can take a moment on a slow network.
  var pressedTitle = $('#game-container-' + appID + ' .game-text').first().text() || host.hostname;
  if (!isRestart) {
    snackbarLog('Starting %1$s...', pressedTitle);
  }

  // Start the audio scheduler of the Web Audio backend while we are still running inside the
  // handler of the key press that started the stream, because the audio context of a device
  // with an autoplay policy can only be created from a user gesture
  if (isWebAudioBackendSelected()) {
    window._mlAudioClockSync = $('#audioClockSyncSwitch').parent().hasClass('is-checked');
    if (isRestart && typeof _audContext !== 'undefined' && _audContext && typeof resetAudioSchedulerForRetry === 'function') {
      resetAudioSchedulerForRetry();
    } else {
      startAudioScheduler();
    }
  }

  // Refresh the server info, because the user might have quit the game
  host.refreshServerInfo().then(function(ret) {
    if (launchId !== streamLaunchId) {
      return;
    }
    startTimeline.mark('server info');
    host.getAppById(appID).then(function(appToStart) {
      if (launchId !== streamLaunchId) {
        return;
      }
      startTimeline.mark('app lookup');
      var matchesCurrentGame = (host.currentGame == appID)
        || Boolean(appToStart && appToStart.uuid && host.currentGameUuid && host.currentGameUuid === appToStart.uuid);
      if (isRestart && (!appToStart || (host.currentGame != 0 && !matchesCurrentGame))) {
        endStreamRestart(restartKind, 'app unavailable or another app is running on host');
        return;
      }
      if (host.currentGame != 0 && !matchesCurrentGame) {
        host.getAppById(host.currentGame).then(function(currentApp) {
          if (launchId !== streamLaunchId) {
            return;
          }
          streamLaunchPending = false;
          // Find the existing overlay and dialog elements
          var quitAppOverlay = document.querySelector('#quitAppDialogOverlay');
          var quitAppDialog = document.querySelector('#quitAppDialog');

          // Change the dialog text element to include the game title
          document.getElementById('quitAppDialogText').innerHTML = t('%1$s is already running. Would you like to quit it and start %2$s?', escapeHTML(currentApp.title), escapeHTML(appToStart.title));

          // Show the dialog and push the view
          quitAppOverlay.style.display = 'flex';
          quitAppDialog.showModal();
          isDialogOpen = true;
          Views.QuitAppDialog.defaultFocusCancel = false;
          Navigation.push(Views.QuitAppDialog);

          // Cancel the operation if the Cancel button is pressed
          $('#cancelQuitApp').off('click');
          $('#cancelQuitApp').on('click', function() {
            console.log('%c[index.js, startGame]', 'color: green;', 'Closing app dialog and returning.');
            if (typeof stopAudioScheduler === 'function') {
              stopAudioScheduler();
            }
            quitAppOverlay.style.display = 'none';
            quitAppDialog.close();
            isDialogOpen = false;
            Navigation.pop();
          });

          // Quit the running app if the Continue button is pressed
          $('#continueQuitApp').off('click');
          $('#continueQuitApp').on('click', function() {
            console.log('%c[index.js, startGame]', 'color: green;', 'Quitting game, closing app dialog, and returning.');
            stopGame(host).then(function() {
              Navigation.switch();
              Navigation.change(Views.Apps);
              startGame(host, appID);
            }).catch(function(error) {
              if (typeof stopAudioScheduler === 'function') {
                stopAudioScheduler();
              }
              console.error('%c[index.js, startGame]', 'color: green;', 'Error: Failed to stop the running app before starting another!', error);
            });
            quitAppOverlay.style.display = 'none';
            quitAppDialog.close();
            isDialogOpen = false;
            Navigation.pop();
          });

          return;
        }, function(failedCurrentApp) {
          if (launchId !== streamLaunchId) {
            return;
          }
          streamLaunchPending = false;
          if (typeof stopAudioScheduler === 'function') {
            stopAudioScheduler();
          }
          console.error('%c[index.js, startGame]', 'color: green;', 'Error: Failed to get the current running app from ' + host.hostname + '\n Returned error was: ' + failedCurrentApp + '!', '\n Host object: ' + '\n', host, '\n' + host.toString()); // Logging both object (for console) and toString-ed object (for text logs)
          return;
        });
        return;
      }

      // Retrieve all stream configuration options from the Settings view
      var streamWidth = $('#selectResolution').data('value').split(':')[0];
      var streamHeight = $('#selectResolution').data('value').split(':')[1];
      var frameRate = $('#selectFramerate').data('value').toString();
      var bitrate = parseFloat($('#bitrateSlider').val()) * 1000;
      var rikey = generateRemoteInputKey();
      var rikeyid = generateRemoteInputKeyId();
      var gamepadMask = getConnectedGamepadMask();
      const framePacing = $('#framePacingSwitch').parent().hasClass('is-checked') ? 1 : 0;
      const optimizeGames = $('#optimizeGamesSwitch').parent().hasClass('is-checked') ? 1 : 0;
      const rumbleFeedback = $('#rumbleFeedbackSwitch').parent().hasClass('is-checked') ? 1 : 0;
      const mouseEmulation = $('#mouseEmulationSwitch').parent().hasClass('is-checked') ? 1 : 0;
      const flipABfaceButtons = $('#flipABfaceButtonsSwitch').parent().hasClass('is-checked') ? 1 : 0;
      const flipXYfaceButtons = $('#flipXYfaceButtonsSwitch').parent().hasClass('is-checked') ? 1 : 0;
      var audioBackend = $('#selectAudioBackend').data('value').toString();
      var audioConfig = $('#selectAudio').data('value').toString();
      var surroundQuality = ($('#selectSurroundQuality').data('value') || 'Efficient').toString();
      const efficientSurround = surroundQuality !== 'High';
      const audioSync = $('#audioSyncSwitch').parent().hasClass('is-checked') ? 1 : 0;
      const audioJitterMs = parseInt($('#jitterSlider').val());
      const audioClockSync = $('#audioClockSyncSwitch').parent().hasClass('is-checked') ? 1 : 0;
      const playHostAudio = $('#playHostAudioSwitch').parent().hasClass('is-checked') ? 1 : 0;
      const decryptHostAudio = $('#decryptHostAudioSwitch').parent().hasClass('is-checked') ? 1 : 0;
      const audioQos = $('#audioQosSwitch').parent().hasClass('is-checked') ? 1 : 0;
      var videoCodec = $('#selectCodec').data('value').toString();
      const hdrMode = $('#hdrModeSwitch').parent().hasClass('is-checked') ? 1 : 0;
      const hdrMetadata = $('#hdrMetadataSwitch').parent().hasClass('is-checked') ? 1 : 0;
      const sdr10Bit = $('#sdr10BitSwitch').parent().hasClass('is-checked') ? 1 : 0;
      const fullRange = $('#fullRangeSwitch').parent().hasClass('is-checked') ? 1 : 0;
      const gameMode = $('#gameModeSwitch').parent().hasClass('is-checked') ? 1 : 0;
      const videoQos = $('#videoQosSwitch').parent().hasClass('is-checked') ? 1 : 0;
      const disableWarnings = $('#disableWarningsSwitch').parent().hasClass('is-checked') ? 1 : 0;
      const performanceStats = $('#performanceStatsSwitch').parent().hasClass('is-checked') ? 1 : 0;
      const speculativeRfi = $('#speculativeRfiSwitch').parent().hasClass('is-checked') ? 1 : 0;
      const virtualDisplay = ($('#selectVirtualDisplay').data('value') || 'auto').toString();
      const scaleFactor = parseInt($('#selectScaleFactor').data('value'), 10) || 100;
      const continuousAudio = $('#continuousAudioSwitch').parent().hasClass('is-checked') ? 1 : 0;
      const gcPersist = $('#gcPersistSwitch').parent().hasClass('is-checked') ? 1 : 0;
      const psEmulation = $('#psEmulationSwitch').parent().hasClass('is-checked') ? 1 : 0;
      const controllerType = ($('#selectControllerType').data('value') || 'Auto').toString();
      const controllerMappings = (typeof ButtonMapping !== 'undefined' && ButtonMapping && typeof ButtonMapping.getSerialized === 'function')
        ? ButtonMapping.getSerialized()
        : '';
      const psGamepadMask = controllerType === 'PlayStation'
        ? (psEmulation ? gamepadMask : 0)
        : (controllerType === 'Xbox' || controllerType === 'Nintendo')
          ? 0
          : ((psEmulation && typeof getPlayStationGamepadMask === 'function') ? getPlayStationGamepadMask(gamepadMask) : 0);
      const launchOptions = {
        appUuid: (appToStart && appToStart.uuid) ? appToStart.uuid : '',
        psGamepadMask: psGamepadMask,
        virtualDisplay: virtualDisplay,
        scaleFactor: scaleFactor,
        continuousAudio: continuousAudio,
        gcPersist: gcPersist
      };

      console.log('%c[index.js, startGame]', 'color: green;', 'startRequest:' + 
      '\n Host address: ' + host.address + ':' + host.httpPort + 
      '\n Video resolution: ' + streamWidth + 'x' + streamHeight + 
      '\n Video frame rate: ' + frameRate + ' FPS' + 
      '\n Video bitrate: ' + bitrate + ' Kbps' + 
      '\n Video frame pacing: ' + framePacing + 
      '\n Optimize game settings: ' + optimizeGames + 
      '\n Rumble feedback: ' + rumbleFeedback + 
      '\n Mouse emulation: ' + mouseEmulation + 
      '\n Flip A/B face buttons: ' + flipABfaceButtons + 
      '\n Flip X/Y face buttons: ' + flipXYfaceButtons + 
      '\n Audio backend: ' + audioBackend + 
      '\n Audio configuration: ' + audioConfig + 
      '\n Surround audio quality: ' + surroundQuality + 
      '\n Audio synchronization: ' + audioSync + 
      '\n Audio jitter buffer: ' + audioJitterMs + ' ms' +
      '\n Audio clock sync: ' + audioClockSync +
      '\n Play host audio: ' + playHostAudio + 
      '\n Decrypt host audio: ' + decryptHostAudio + 
      '\n Prioritize sound on Wi-Fi: ' + audioQos + 
      '\n Video codec: ' + videoCodec + 
      '\n Video HDR mode: ' + hdrMode + 
      '\n HDR static metadata: ' + hdrMetadata + 
      '\n Full color range: ' + fullRange + 
      '\n Game Mode: ' + gameMode + 
      '\n Prioritize picture on Wi-Fi: ' + videoQos + 
      '\n Disable connection warnings: ' + disableWarnings + 
      '\n Performance statistics: ' + performanceStats +
      '\n Experimental RFI recovery: ' + speculativeRfi);

      // Hide on-screen overlays until the streaming session begins
      $('#connection-warnings, #performance-stats').css('background', 'transparent').text('');

      // What the stream menu says about this stream
      var streamParams = {
        width: parseInt(streamWidth, 10),
        height: parseInt(streamHeight, 10),
        fps: parseInt(frameRate, 10),
        codec: videoCodec,
        hdr: !!hdrMode,
        sdr10Bit: !!sdr10Bit,
        bitrateMbps: bitrate / 1000
      };
      currentStream = {
        title: appToStart.title,
        host: host.hostname,
        summary: StreamMenuSupport.describeStream({
          width: streamParams.width,
          height: streamParams.height,
          fps: streamParams.fps,
          codec: streamParams.codec,
          hdr: streamParams.hdr,
          sdr10Bit: streamParams.sdr10Bit,
          bitrateMbps: streamParams.bitrateMbps
        }),
        bitrateMbps: bitrate / 1000,
        runtimeBitrateSupported: false,
        streamParams: streamParams
      };

      // Shows a loading message to launch the application and start stream mode
      streamLaunchAppTitle = appToStart.title;
      $('#loadingSpinnerMessage').text(t('Starting %1$s...', appToStart.title));
      showStreamMode();

      // Check if user wants to resume the already-running app
      if (matchesCurrentGame) {
        // If the app is already running, we can just resume it
        return host.resumeApp(
          streamWidth + 'x' + streamHeight + 'x' + frameRate, // Resolution and frame rate
          optimizeGames, // Optimize game settings (SOPS)
          rikey, rikeyid, // Remote input key and key ID
          hdrMode, // Auto HDR video streaming
          playHostAudio, // Play audio on host and client device
          getSurroundAudioInfo(audioConfig), // Surround channel mask << 16 | Surround channel count
          gamepadMask, // Connect gamepad mask
          launchOptions
        ).then(function(launchResult) {
          if (launchId !== streamLaunchId) {
            return;
          }
          startTimeline.mark('launch');
          $xml = $($.parseXML(launchResult.toString()));
          $root = $xml.find('root');
          var status_code = $root.attr('status_code');
          var status_message = $root.attr('status_message');
          if (status_code != 200) {
            streamLaunchPending = false;
            isInGame = false;
            if (typeof stopAudioScheduler === 'function') {
              stopAudioScheduler();
            }
            resetStreamLoadingUi();
            snackbarLogLong('Error %1$s: %2$s', status_code, status_message);
            showApps(host).then(() => {
              // Scroll to the current game row
              Navigation.switch();
              // Switch to Apps view
              Navigation.change(Views.Apps);
            }, handleShowAppsNavigationFailure);
            return;
          }
          showLaunchClientWarning($root);
          if (!isRestart && typeof recordRecentAppLaunch === 'function') {
            recordRecentAppLaunch(host, appToStart);
          }
          streamLaunchAnsweredAt = Date.now();
          var sessionUrl = $root.find('sessionUrl0').text().trim();
          // Wait for lazy WASM workers and fresh host codec modes before native stream start
          prepareStreamStart(host).then(function(codecModes) {
            if (launchId !== streamLaunchId) {
              return;
            }
            beginDiagnosticStreamSession(host, streamWidth, streamHeight, frameRate, bitrate, framePacing,
              audioBackend, audioConfig, audioSync, audioJitterMs, videoCodec, speculativeRfi);
            nativeStreamStartSent = true;
            sendNextControllerOptions(controllerType, controllerMappings);
          sendNextStreamOptions(videoQos, audioQos, hdrMetadata, efficientSurround);
            sendMessage('startRequest', [
              host.address, host.httpPort, streamWidth, streamHeight, frameRate, bitrate.toString(), rikey, rikeyid.toString(),
              host.appVersion, host.gfeVersion, sessionUrl, codecModes,
              framePacing, optimizeGames, rumbleFeedback, mouseEmulation, flipABfaceButtons, flipXYfaceButtons,
              audioBackend, audioConfig, audioSync, audioJitterMs, playHostAudio, decryptHostAudio, videoCodec, hdrMode, fullRange,
              gameMode, disableWarnings, performanceStats, speculativeRfi, sdr10Bit
            ]).then(function() {
              if (launchId === streamLaunchId) {
                streamLaunchPending = false;
              }
              startTimeline.mark('native start');
            }, function(error) {
              logDiagnostic('Stream start request was rejected: ' + error);
              handleRejectedStartRequest(host, launchId, isRestart, restartKind, error);
            });
          }, function(error) {
            logDiagnostic('Stream preparation failed: ' + error);
            handleRejectedStartRequest(host, launchId, isRestart, restartKind, error);
          });
        }, function(failedResumeApp) {
          if (launchId !== streamLaunchId) {
            return;
          }
          streamLaunchPending = false;
          console.error('%c[index.js, startGame]', 'color: green;', 'Error: Failed to resume app with id: ' + appID + '\n Returned error was: ' + failedResumeApp + '!');
          if (isRestart) {
            endStreamRestart(restartKind, 'resume request failed: ' + failedResumeApp);
            return;
          }
          isInGame = false;
          if (typeof stopAudioScheduler === 'function') {
            stopAudioScheduler();
          }
          resetStreamLoadingUi();
          snackbarLog('Failed to resume %1$s', appToStart.title);
          showApps(host).then(() => {
            // Scroll to the current game row
            Navigation.switch();
            // Switch to Apps view
            Navigation.change(Views.Apps);
          }, handleShowAppsNavigationFailure);
          return;
        });
      }

      // If the user wants to launch the app, then we start launching it
      host.launchApp(
        appID, // App ID
        streamWidth + 'x' + streamHeight + 'x' + frameRate, // Resolution and frame rate
        optimizeGames, // Optimize game settings (SOPS)
        rikey, rikeyid, // Remote input key and key ID
        hdrMode, // Auto HDR video streaming
        playHostAudio, // Play audio on host and client device
        getSurroundAudioInfo(audioConfig), // Surround channel mask << 16 | Surround channel count
        gamepadMask, // Connect gamepad mask
        launchOptions
      ).then(function(launchResult) {
        if (launchId !== streamLaunchId) {
          return;
        }
        startTimeline.mark('launch');
        $xml = $($.parseXML(launchResult.toString()));
        $root = $xml.find('root');
        var status_code = $root.attr('status_code');
        var status_message = $root.attr('status_message');
        if (status_code != 200) {
          streamLaunchPending = false;
          isInGame = false;
          if (typeof stopAudioScheduler === 'function') {
            stopAudioScheduler();
          }
          if (status_code == 4294967295 && status_message == 'Invalid') {
            // Special case handling an audio capture error which GFE doesn't provide any useful status message
            status_code = 418;
            status_message = t('Audio capture device is missing. Please reinstall the audio drivers.');
          }
          resetStreamLoadingUi();
          snackbarLogLong('Error %1$s: %2$s', status_code, status_message);
          showApps(host).then(() => {
            // Scroll to the current game row
            Navigation.switch();
            // Switch to Apps view
            Navigation.change(Views.Apps);
          }, handleShowAppsNavigationFailure);
          return;
        }
        showLaunchClientWarning($root);
        if (!isRestart && typeof recordRecentAppLaunch === 'function') {
          recordRecentAppLaunch(host, appToStart);
        }
        streamLaunchAnsweredAt = Date.now();
        var sessionUrl = $root.find('sessionUrl0').text().trim();
        // Wait for lazy WASM workers and fresh host codec modes before native stream start
        prepareStreamStart(host).then(function(codecModes) {
          if (launchId !== streamLaunchId) {
            return;
          }
          beginDiagnosticStreamSession(host, streamWidth, streamHeight, frameRate, bitrate, framePacing,
            audioBackend, audioConfig, audioSync, audioJitterMs, videoCodec, speculativeRfi);
          nativeStreamStartSent = true;
          sendNextControllerOptions(controllerType, controllerMappings);
          sendNextStreamOptions(videoQos, audioQos, hdrMetadata, efficientSurround);
          sendMessage('startRequest', [
            host.address, host.httpPort, streamWidth, streamHeight, frameRate, bitrate.toString(), rikey, rikeyid.toString(),
            host.appVersion, host.gfeVersion, sessionUrl, codecModes,
            framePacing, optimizeGames, rumbleFeedback, mouseEmulation, flipABfaceButtons, flipXYfaceButtons,
            audioBackend, audioConfig, audioSync, audioJitterMs, playHostAudio, decryptHostAudio, videoCodec, hdrMode, fullRange,
            gameMode, disableWarnings, performanceStats, speculativeRfi, sdr10Bit
          ]).then(function() {
            if (launchId === streamLaunchId) {
              streamLaunchPending = false;
            }
            startTimeline.mark('native start');
          }, function(error) {
            logDiagnostic('Stream start request was rejected: ' + error);
            handleRejectedStartRequest(host, launchId, isRestart, restartKind, error);
          });
        }, function(error) {
          logDiagnostic('Stream preparation failed: ' + error);
          handleRejectedStartRequest(host, launchId, isRestart, restartKind, error);
        });
      }, function(failedLaunchApp) {
        if (launchId !== streamLaunchId) {
          return;
        }
        streamLaunchPending = false;
        console.error('%c[index.js, startGame]', 'color: green;', 'Error: Failed to launch app with id: ' + appID + '\n Returned error was: ' + failedLaunchApp + '!');
        if (isRestart) {
          endStreamRestart(restartKind, 'launch request failed: ' + failedLaunchApp);
          return;
        }
        isInGame = false;
        if (typeof stopAudioScheduler === 'function') {
          stopAudioScheduler();
        }
        resetStreamLoadingUi();
        snackbarLog('Failed to launch %1$s', appToStart.title);
        showApps(host).then(() => {
          // Scroll to the current game row
          Navigation.switch();
          // Switch to Apps view
          Navigation.change(Views.Apps);
        }, handleShowAppsNavigationFailure);
        return;
      });
    }, function(failedAppLookup) {
      if (launchId !== streamLaunchId) {
        return;
      }
      streamLaunchPending = false;
      if (isRestart) {
        endStreamRestart(restartKind, 'app lookup failed: ' + failedAppLookup);
      } else if (typeof stopAudioScheduler === 'function') {
        stopAudioScheduler();
      }
    });
  }, function(failedRefreshInfo) {
    if (launchId !== streamLaunchId) {
      return;
    }
    streamLaunchPending = false;
    console.error('%c[index.js, startGame]', 'color: green;', 'Error: Failed to refresh server info! Returned error was: ' + failedRefreshInfo + ' and failed server was: ' + '\n', host, '\n' + host.toString()); // Logging both object (for console) and toString-ed object (for text logs)
    if (isRestart) {
      endStreamRestart(restartKind, 'server info refresh failed: ' + failedRefreshInfo);
    } else if (typeof stopAudioScheduler === 'function') {
      stopAudioScheduler();
    }
  });
}

// Stop the running app title, refresh the server info, and then return to Apps grid
function stopGame(host) {
  isInGame = false;

  if (!host || !host.paired) {
    return Promise.reject(new Error('Host is not paired'));
  }

  return host.refreshServerInfo().then(function() {
    return host.getAppById(host.currentGame);
  }).then(function(runningApp) {
      if (!runningApp) {
        snackbarLog('No app is currently running.');
        return showApps(host);
      }
      var appTitle = runningApp.title;
      snackbarLog('Quitting %1$s...', appTitle);
      return host.quitApp().then(function() {
        snackbarLog('Successfully quit %1$s', appTitle);
        return host.refreshServerInfo();
      }).then(function() {
        return showApps(host);
      });
  });
}

// Send the Escape key using the keyboard event to the host
function sendEscapeKeyToHost() {
  Module.sendKeyboardEvent(0x80 << 8 | 0x1B, 0x03, 0); // Key down
  Module.sendKeyboardEvent(0x80 << 8 | 0x1B, 0x04, 0); // Key up
}

let indexedDB = null;
const dbVersion = 1.0;
let db = null;
const dbName = 'GameStreamingDB';
const storeName = 'GameStreamingStore';

// Based on example from https://hacks.mozilla.org/2012/02/storing-images-and-files-in-indexeddb/
function createObjectStore(dataBase) {
  if (!dataBase.objectStoreNames.contains(storeName)) {
    dataBase.createObjectStore(storeName);
  }
}

function openIndexDB(callback) {
  if (db) {
    // Database already opened
    callback(true);
    return;
  }

  console.log('%c[index.js, openIndexDB]', 'color: green;', 'Opening IndexedDB...');
  if (navigator.storage && navigator.storage.persist) {
    navigator.storage.persisted().then(persistent => {
      if (persistent) {
        console.log('%c[index.js, openIndexDB]', 'color: green;', 'Storage will not be cleared except by explicit user action.');
      } else {
        console.log('%c[index.js, openIndexDB]', 'color: green;', 'Storage may be cleared by the UA under storage pressure.');
      }
    });
  } else {
    console.warn('%c[index.js, openIndexDB]', 'color: green;', 'Warning: Persistent storage is not available!');
  }

  if (!indexedDB) {
    indexedDB = self.indexedDB || self.webkitIndexedDB || self.mozIndexedDB || self.OIndexedDB || self.msIndexedDB;
  }

  if (!indexedDB) {
    console.error('%c[index.js, openIndexDB]', 'color: green;', 'Error: IndexedDB is unavailable.');
    callback(false);
    return;
  }

  let request;
  try {
    request = indexedDB.open(dbName, dbVersion);
  } catch (error) {
    console.error('%c[index.js, openIndexDB]', 'color: green;', 'Error: Cannot open the IndexedDB database: ', error);
    callback(false);
    return;
  }

  request.onerror = function(e) {
    console.error('%c[index.js, openIndexDB]', 'color: green;', 'Error: Cannot create or access the IndexedDB database: ', e);
    callback(false);
  };

  request.onsuccess = function(e) {
    console.log('%c[index.js, openIndexDB]', 'color: green;', 'Successfully created or accessed the IndexedDB database: ', e);
    db = request.result;

    db.onerror = function(e) {
      console.error('%c[index.js, openIndexDB]', 'color: green;', 'Error: Failed to create or access the IndexedDB database: ', e);
    };

    // Interim solution to create an objectStore
    if (db.setVersion && db.version != dbVersion) {
      const setVersion = db.setVersion(dbVersion);
      setVersion.onsuccess = function() {
        createObjectStore(db);
        callback(true);
      };
      setVersion.onerror = function() {
        callback(false);
      };
    } else {
      callback(true);
    }
  };

  request.onupgradeneeded = function(e) {
    createObjectStore(e.target.result);
  };
}

function callCb(key, value, callbackFunction) {
  let obj = {};
  obj[key] = value;
  callbackFunction(obj);
}

function getData(key, callbackFunction) {
  let settled = false;
  let finish = function(value) {
    if (settled) return;
    settled = true;
    callCb(key, value, callbackFunction);
  };
  let cb = function(opened) {
    if (opened === false || !db) {
      finish(null);
      return;
    }
    let value = null;
    try {
      // Open a transaction to the database
      const transaction = db.transaction(storeName, 'readonly');
      const readRequest = transaction.objectStore(storeName).get(key);

      // Retrieve the data that was stored
      readRequest.onsuccess = function(e) {
        console.log('%c[index.js, getData]', 'color: green;', 'Reading data from DB key: ' + key + ' with value: ' + readRequest.result);
        if (readRequest.result) {
          value = OperationGuard.parseStoredJson(readRequest.result, function(error) {
            console.error('%c[index.js, getData]', 'color: green;', 'Error: Unable to parse data at the key: ' + key + ' from IndexedDB: ', error);
          });
        }
        finish(value);
      };

      readRequest.onerror = function(e) {
        console.error('%c[index.js, getData]', 'color: green;', 'Error: Unable to read data at the: ' + key + ' from IndexedDB: ' + e);
        finish(null);
      };

      transaction.onerror = function(e) {
        console.error('%c[index.js, getData]', 'color: green;', 'Error: Unable to read data at the: ' + key + ' from IndexedDB: ' + e);
        finish(null);
      };
      transaction.onabort = function(e) {
        console.error('%c[index.js, getData]', 'color: green;', 'Error: IndexedDB read transaction was aborted at the key: ' + key + ': ' + e);
        finish(null);
      };
    } catch (err) {
      console.error('%c[index.js, getData]', 'color: green;', 'Error: Something went wrong while reading data at the key: ' + key + ' from IndexedDB: ' + err);
      finish(null);
    }
  };

  if (db) {
    cb(true);
  } else {
    openIndexDB(cb);
  }
}

function storeData(key, data, callbackFunction) {
  let settled = false;
  let finish = function(success) {
    if (settled) return;
    settled = true;
    if (callbackFunction) {
      callbackFunction(success);
    }
  };
  let cb = function(opened) {
    if (opened === false || !db) {
      finish(false);
      return;
    }
    try {
      // Open a transaction to the database
      const transaction = db.transaction(storeName, 'readwrite');
      // Put the text into the database
      const put = transaction.objectStore(storeName).put(JSON.stringify(data), key);

      transaction.oncomplete = function(e) {
        console.log('%c[index.js, storeData]', 'color: green;', 'Storing data at key: ' + key + ' with data: ' + JSON.stringify(data));
        finish(true);
      };

      transaction.onerror = function(e) {
        console.error('%c[index.js, storeData]', 'color: green;', 'Error: Unable to store data in IndexedDB: ' + e);
        finish(false);
      };
      transaction.onabort = function(e) {
        console.error('%c[index.js, storeData]', 'color: green;', 'Error: IndexedDB write transaction was aborted: ' + e);
        finish(false);
      };
    } catch (err) {
      console.error('%c[index.js, storeData]', 'color: green;', 'Error: Something went wrong while storing data at the key: ' + key + ' from IndexedDB: ' + err);
      finish(false);
    }
  };

  if (db) {
    cb(true);
  } else {
    openIndexDB(cb);
  }
}

// Storing data takes the data as an object, and shoves it into JSON to store.
// Unfortunately, objects with function instances (classes) are stripped of their function instances
// when converted to a raw object, so we cannot forget to revive the object after we load it.
function saveHosts() {
  storeData('hosts', hosts, null);
}

function savePreviewApps() {
  if (!_isSmartHubSupported) {
    return;
  }
  console.log('%c[index.js, savePreviewApps]', 'color: green;', 'Saving preview apps data: ' + JSON.stringify(_previewApps));
  storeData('previewApps', _previewApps, null);
}

function saveResolution() {
  var chosenResolution = $(this).data('value');
  $('#selectResolution').text($(this).text()).attr('data-value', chosenResolution).data('value', chosenResolution);
  console.log('%c[index.js, saveResolution]', 'color: green;', 'Saving resolution value: ' + chosenResolution);
  storeData('resolution', chosenResolution, null);

  // Update the bitrate value based on the selected resolution
  $('#optimizeBitrateSwitch').prop('checked') ? optimizeBitratePresets() : standardBitratePresets();
  // Trigger warning check after changing video resolution
  warnResolutionFramerate();
}

function saveFramerate() {
  var chosenFramerate = $(this).data('value');
  $('#selectFramerate').text($(this).text()).attr('data-value', chosenFramerate).data('value', chosenFramerate);
  console.log('%c[index.js, saveFramerate]', 'color: green;', 'Saving framerate value: ' + chosenFramerate);
  storeData('frameRate', chosenFramerate, null);

  // Update the bitrate value based on the selected frame rate
  $('#optimizeBitrateSwitch').prop('checked') ? optimizeBitratePresets() : standardBitratePresets();
  // Trigger warning check after changing video frame rate
  warnResolutionFramerate();
}

function warnResolutionFramerate() {
  var chosenResolutionWidth = parseInt($('#selectResolution').data('value').split(':')[0], 10);
  var chosenResolutionHeight = parseInt($('#selectResolution').data('value').split(':')[1], 10);
  var chosenFramerate = parseInt($('#selectFramerate').data('value'), 10);

  // Video resolution and frame rate warning
  if (!resFpsWarning && chosenResolutionWidth > 1920 && chosenResolutionHeight > 1080 && chosenFramerate > 60) {
    // Warn only if video resolution is greater than 1080p and frame rate is greater than 60 FPS
    snackbarLogLong('Warning: This resolution and frame rate may not perform well on lower-end devices or slower connections!');
    // Set flag for video resolution and frame rate warning
    resFpsWarning = true;
  } else if (resFpsWarning && (chosenResolutionWidth <= 1920 || chosenResolutionHeight <= 1080 || chosenFramerate <= 60)) {
    // Reset the flag for video resolution and frame rate warning if the condition goes back to normal (1080p and 60 FPS)
    resFpsWarning = false;
  }
}

function saveBitrate() {
  var chosenBitrate = $('#bitrateSlider').val();
  $('#selectBitrate').html(chosenBitrate + ' Mbps');
  console.log('%c[index.js, saveBitrate]', 'color: green;', 'Saving bitrate value: ' + chosenBitrate);
  storeData('bitrate', chosenBitrate, null);

  // Trigger warning check after changing video bitrate
  warnBitrate();
}

function warnBitrate() {
  var chosenBitrate = $('#bitrateSlider').val();

  // Video bitrate warning
  if (!bitrateWarning && chosenBitrate > 100) {
    // Warn only if video bitrate is greater than 100 Mbps
    snackbarLogLong('Warning: Higher bitrate may cause playback interruptions and performance issues, please try with caution!');
    // Set flag for video bitrate warning
    bitrateWarning = true;
  } else if (bitrateWarning && chosenBitrate <= 100) {
    // Reset the flag for video bitrate warning if the condition goes back to normal (100 Mbps)
    bitrateWarning = false;
  }
}

function standardBitratePresets() {
  console.log('%c[index.js, standardBitratePresets]', 'color: green;', 'Applying standard bitrate presets...');
  var res = $('#selectResolution').data('value');
  var frameRate = $('#selectFramerate').data('value').toString();

  // Set the bitrate based on the selected resolution and frame rate
  if (res === '854:480') { // 480p
    if (frameRate === '30') { // 30 FPS
      $('#bitrateSlider')[0].MaterialSlider.change('2');
    } else if (frameRate === '60') { // 60 FPS
      $('#bitrateSlider')[0].MaterialSlider.change('4');
    } else if (frameRate === '90') { // 90 FPS
      $('#bitrateSlider')[0].MaterialSlider.change('5');
    } else if (frameRate === '120') { // 120 FPS
      $('#bitrateSlider')[0].MaterialSlider.change('6');
    }
  } else if (res === '1280:720') { // 720p
    if (frameRate === '30') { // 30 FPS
      $('#bitrateSlider')[0].MaterialSlider.change('5');
    } else if (frameRate === '60') { // 60 FPS
      $('#bitrateSlider')[0].MaterialSlider.change('10');
    } else if (frameRate === '90') { // 90 FPS
      $('#bitrateSlider')[0].MaterialSlider.change('12');
    } else if (frameRate === '120') { // 120 FPS
      $('#bitrateSlider')[0].MaterialSlider.change('15');
    }
  } else if (res === '1920:1080') { // 1080p
    if (frameRate === '30') { // 30 FPS
      $('#bitrateSlider')[0].MaterialSlider.change('10');
    } else if (frameRate === '60') { // 60 FPS
      $('#bitrateSlider')[0].MaterialSlider.change('20');
    } else if (frameRate === '90') { // 90 FPS
      $('#bitrateSlider')[0].MaterialSlider.change('25');
    } else if (frameRate === '120') { // 120 FPS
      $('#bitrateSlider')[0].MaterialSlider.change('30');
    }
  } else if (res === '2560:1440') { // 1440p
    if (frameRate === '30') { // 30 FPS
      $('#bitrateSlider')[0].MaterialSlider.change('20');
    } else if (frameRate === '60') { // 60 FPS
      $('#bitrateSlider')[0].MaterialSlider.change('40');
    } else if (frameRate === '90') { // 90 FPS
      $('#bitrateSlider')[0].MaterialSlider.change('50');
    } else if (frameRate === '120') { // 120 FPS
      $('#bitrateSlider')[0].MaterialSlider.change('60');
    }
  } else if (res === '3200:1800') { // 1800p
    if (frameRate === '30') { // 30 FPS
      $('#bitrateSlider')[0].MaterialSlider.change('30');
    } else if (frameRate === '60') { // 60 FPS
      $('#bitrateSlider')[0].MaterialSlider.change('60');
    } else if (frameRate === '90') { // 90 FPS
      $('#bitrateSlider')[0].MaterialSlider.change('80');
    } else if (frameRate === '120') { // 120 FPS
      $('#bitrateSlider')[0].MaterialSlider.change('100');
    }
  } else if (res === '3840:2160') { // 2160p
    if (frameRate === '30') { // 30 FPS
      $('#bitrateSlider')[0].MaterialSlider.change('40');
    } else if (frameRate === '60') { // 60 FPS
      $('#bitrateSlider')[0].MaterialSlider.change('80');
    } else if (frameRate === '90') { // 90 FPS
      $('#bitrateSlider')[0].MaterialSlider.change('100');
    } else if (frameRate === '120') { // 120 FPS
      $('#bitrateSlider')[0].MaterialSlider.change('120');
    }
  } else {
    // Unrecognized option! In case someone screws with the JS to add custom resolutions.
    $('#bitrateSlider')[0].MaterialSlider.change('10');
  }

  // Update the bitrate value
  saveBitrate();
}

function optimizeBitratePresets() {
  console.log('%c[index.js, optimizeBitratePresets]', 'color: green;', 'Applying optimize bitrate presets...');
  var width = parseInt($('#selectResolution').data('value').split(':')[0]);
  var height = parseInt($('#selectResolution').data('value').split(':')[1]);
  var frameRate = $('#selectFramerate').data('value').toString();
  var videoCodec = $('#selectCodec').data('value').toString();
  var hdrMode = $('#hdrModeSwitch').parent().hasClass('is-checked') ? 1 : 0;

  // Multiplier to adjust bitrate based on codec efficiency
  // Sweet-spot formula reference: https://www.reddit.com/r/MoonlightStreaming/comments/1gg2cdy/sweet_spot_bitrate/
  var codecMultiplier = {
    "H264": 1.0,
    "HEVC": 0.6,
    "AV1": 0.4
  }[videoCodec];

  // Bitrate factor depends on HDR state
  var bitrateFactor = hdrMode ? 6630.5 : 8309;

  // Calculate optimized bitrate based on resolution, framerate, codec efficiency, and HDR state
  var baseBitrate = width * height * frameRate / bitrateFactor;
  var finalBitrate = Math.round(baseBitrate * codecMultiplier);

  // Apply the default bitrate value in case of invalid calculation
  if (!isFinite(finalBitrate) || finalBitrate <= 0) {
    finalBitrate = 10000;
  }

  // Clamp to the slider range (0.5 - 250 Mbps)
  var sliderMbps = Math.max(0.5, Math.min(250, finalBitrate / 1000));

  // Set the bitrate slider value based on the calculated optimized bitrate
  $('#bitrateSlider')[0].MaterialSlider.change(sliderMbps);

  // Update the bitrate value
  saveBitrate();
}

function saveFramePacing() {
  setTimeout(() => {
    const chosenFramePacing = $('#framePacingSwitch').parent().hasClass('is-checked');
    console.log('%c[index.js, saveFramePacing]', 'color: green;', 'Saving frame pacing state: ' + chosenFramePacing);
    storeData('framePacing', chosenFramePacing, null);
  }, 100);
}

function saveLanguagePreference() {
  var chosenLanguage = $(this).data('value') || 'auto';
  $('#selectLanguage').text($(this).text()).attr('data-value', chosenLanguage).data('value', chosenLanguage);
  console.log('%c[index.js, saveLanguagePreference]', 'color: green;', 'Saving language preference value: ' + chosenLanguage);
  if (window.i18n && typeof window.i18n.applyLanguagePreference === 'function') {
    window.i18n.applyLanguagePreference(chosenLanguage).catch((error) => {
      console.warn('%c[index.js, saveLanguagePreference]', 'color: green;', 'Warning: failed to apply language: ' + error);
    });
  }
}

function saveIpAddressFieldMode() {
  setTimeout(() => {
    const chosenIpAddressFieldMode = $('#ipAddressFieldModeSwitch').parent().hasClass('is-checked');
    console.log('%c[index.js, saveIpAddressFieldMode]', 'color: green;', 'Saving IP address field mode state: ' + chosenIpAddressFieldMode);
    storeData('ipAddressFieldMode', chosenIpAddressFieldMode, null);
  }, 100);
}

function saveSortAppsList() {
  var rawOrder = $(this).data('value');
  var chosenOrder = typeof applyAppSortOrder === 'function'
    ? applyAppSortOrder(rawOrder)
    : (rawOrder === 'za' || rawOrder === 'recent' || rawOrder === 'host' ? rawOrder : 'az');
  console.log('%c[index.js, saveSortAppsList]', 'color: green;', 'Saving sort apps list order: ' + chosenOrder);
  storeData('sortAppsList', chosenOrder, null);

  // Instantly update the Smart Hub Preview to reflect the new sort order and favorites
  let updated = false;
  Object.keys(_previewApps).forEach(function(serverUid) {
    if (_previewApps[serverUid] && _previewApps[serverUid].apps) {
      _previewApps[serverUid].apps = typeof orderHostApps === 'function'
        ? orderHostApps(_previewApps[serverUid].apps, serverUid)
        : sortTitles(_previewApps[serverUid].apps, chosenOrder === 'za' ? 'DESC' : 'ASC');
      updated = true;
    }
  });
  if (updated) {
    savePreviewApps();
    updatePreviewData();
  }
}

function saveOptimizeGames() {
  setTimeout(() => {
    const chosenOptimizeGames = $('#optimizeGamesSwitch').parent().hasClass('is-checked');
    console.log('%c[index.js, saveOptimizeGames]', 'color: green;', 'Saving optimize games state: ' + chosenOptimizeGames);
    storeData('optimizeGames', chosenOptimizeGames, null);
  }, 100);
}

function saveQuitAppAfter() {
  setTimeout(() => {
    const chosenQuitAppAfter = $('#quitAppAfterSwitch').parent().hasClass('is-checked');
    console.log('%c[index.js, saveQuitAppAfter]', 'color: green;', 'Saving quit app after session state: ' + chosenQuitAppAfter);
    storeData('quitAppAfter', chosenQuitAppAfter, null);

    // Show a warning message when enabling quit app on host
    if (chosenQuitAppAfter) {
      snackbarLogLong('Warning: Enabling this setting may result in losing any unsaved progress when the running app is automatically closed!');
    }
  }, 100);
}

function saveRumbleFeedback() {
  setTimeout(() => {
    const chosenRumbleFeedback = $('#rumbleFeedbackSwitch').parent().hasClass('is-checked');
    console.log('%c[index.js, saveRumbleFeedback]', 'color: green;', 'Saving rumble feedback state: ' + chosenRumbleFeedback);
    storeData('rumbleFeedback', chosenRumbleFeedback, null);
  }, 100);
}

function saveMouseEmulation() {
  setTimeout(() => {
    const chosenMouseEmulation = $('#mouseEmulationSwitch').parent().hasClass('is-checked');
    console.log('%c[index.js, saveMouseEmulation]', 'color: green;', 'Saving mouse emulation state: ' + chosenMouseEmulation);
    storeData('mouseEmulation', chosenMouseEmulation, null);
  }, 100);
}

function saveFlipABfaceButtons() {
  setTimeout(() => {
    const chosenFlipABfaceButtons = $('#flipABfaceButtonsSwitch').parent().hasClass('is-checked');
    console.log('%c[index.js, saveFlipABfaceButtons]', 'color: green;', 'Saving flip A/B face buttons state: ' + chosenFlipABfaceButtons);
    storeData('flipABfaceButtons', chosenFlipABfaceButtons, null);
  }, 100);
}

function saveFlipXYfaceButtons() {
  setTimeout(() => {
    const chosenFlipXYfaceButtons = $('#flipXYfaceButtonsSwitch').parent().hasClass('is-checked');
    console.log('%c[index.js, saveFlipXYfaceButtons]', 'color: green;', 'Saving flip X/Y face buttons state: ' + chosenFlipXYfaceButtons);
    storeData('flipXYfaceButtons', chosenFlipXYfaceButtons, null);
  }, 100);
}

function saveControllerType() {
  var chosenType = $(this).data('value');
  $('#selectControllerType').text($(this).text()).attr('data-value', chosenType).data('value', chosenType);
  console.log('%c[index.js, saveControllerType]', 'color: green;', 'Saving controllerType value: ' + chosenType);
  storeData('controllerType', chosenType, null);
}

function saveAudioBackend() {
  var chosenAudioBackend = $(this).data('value');
  $('#selectAudioBackend').text($(this).text()).attr('data-value', chosenAudioBackend).data('value', chosenAudioBackend);
  console.log('%c[index.js, saveAudioBackend]', 'color: green;', 'Saving audioBackend value: ' + chosenAudioBackend);
  storeData('audioBackend', chosenAudioBackend, null);

  // Show only the settings that apply to the selected audio backend
  updateAudioBackendSettings();
}

// The audio backends do not share their tuning settings, so only show the
// settings that the selected backend actually uses while streaming
function updateAudioBackendSettings() {
  // Check if the audio output is disabled in the audio backend setting
  if (isAudioOutputDisabled()) {
    // Neither setting applies when the audio stream is discarded
    $('#audioConfigOption').hide();
    $('#surroundQualityOption').hide();
    $('#audioSyncOption').hide();
    $('#audioJitterOption').hide();
    $('#audioClockSyncOption').hide();
    $('#decryptHostAudioOption').hide();
  } else {
    // These settings apply to all active backends
    $('#audioConfigOption').show();
    $('#decryptHostAudioOption').show();
    if (isSurroundAudioSelected()) {
      $('#surroundQualityOption').show();
    } else {
      $('#surroundQualityOption').hide();
    }
    // Check which backend is selected and show the appropriate setting for that backend
    if (isWebAudioBackendSelected()) {
      // The Web Audio backend schedules the audio itself using the jitter buffer
      $('#audioSyncOption').hide();
      $('#audioJitterOption').show();
      $('#audioClockSyncOption').show();
    } else {
      // The EMSS backend drops audio packets to stay in sync instead of buffering them
      $('#audioJitterOption').hide();
      $('#audioClockSyncOption').hide();
      $('#audioSyncOption').show();
    }
  }
}

// Check whether the Web Audio backend is the currently selected audio backend
function isWebAudioBackendSelected() {
  return $('#selectAudioBackend').data('value') === 'WebAudio';
}

// Check whether 5.1 or 7.1 surround audio is currently selected
function isSurroundAudioSelected() {
  var cfg = $('#selectAudio').data('value');
  return cfg === '51Surround' || cfg === '71Surround';
}

// Check whether the audio output is disabled in the audio backend setting
function isAudioOutputDisabled() {
  return $('#selectAudioBackend').data('value') === 'Disabled';
}

function saveAudioConfiguration() {
  var chosenAudioConfig = $(this).data('value');
  $('#selectAudio').text($(this).text()).attr('data-value', chosenAudioConfig).data('value', chosenAudioConfig);
  console.log('%c[index.js, saveAudioConfiguration]', 'color: green;', 'Saving audioConfig value: ' + chosenAudioConfig);
  storeData('audioConfig', chosenAudioConfig, null);
  updateAudioBackendSettings();

  // Trigger warning check after changing audio configuration
  warnAudioConfiguration();
}

function saveSurroundQuality() {
  var chosenQuality = $(this).data('value');
  $('#selectSurroundQuality').text($(this).text()).attr('data-value', chosenQuality).data('value', chosenQuality);
  console.log('%c[index.js, saveSurroundQuality]', 'color: green;', 'Saving surroundQuality value: ' + chosenQuality);
  storeData('surroundQuality', chosenQuality, null);
}

function saveAudioClockSync() {
  setTimeout(() => {
    const chosenClockSync = $('#audioClockSyncSwitch').parent().hasClass('is-checked');
    console.log('%c[index.js, saveAudioClockSync]', 'color: green;', 'Saving audio clock sync state: ' + chosenClockSync);
    storeData('audioClockSync', chosenClockSync, null);
  }, 100);
}

function warnAudioConfiguration() {
  var chosenAudioConfig = $('#selectAudio').data('value');

  // Audio configuration warning
  if (!audioWarning && (chosenAudioConfig === '71Surround' || chosenAudioConfig === '51Surround')) {
    // Warn only if audio configuration is selected to 5.1 or 7.1 Surround
    snackbarLogLong('Warning: Surround Sound (5.1/7.1) may not be supported by your TV and is not guaranteed to work due to platform limitations!');
    // Set flag for audio configuration warning
    audioWarning = true;
  } else if (audioWarning && (chosenAudioConfig === 'Stereo')) {
    // Reset the flag for audio configuration warning if the condition goes back to normal (Stereo)
    audioWarning = false;
  }
}

function saveAudioSync() {
  setTimeout(() => {
    const chosenAudioSync = $('#audioSyncSwitch').parent().hasClass('is-checked');
    console.log('%c[index.js, saveAudioSync]', 'color: green;', 'Saving audio sync state: ' + chosenAudioSync);
    storeData('audioSync', chosenAudioSync, null);
  }, 100);
}

function saveAudioJitter() {
  var chosenAudioJitter = $('#jitterSlider').val();
  $('#selectAudioJitter').html(chosenAudioJitter + ' ms');
  console.log('%c[index.js, saveAudioJitter]', 'color: green;', 'Saving audio jitter buffer: ' + chosenAudioJitter);
  storeData('audioJitter', chosenAudioJitter, null);
}

function savePlayHostAudio() {
  setTimeout(() => {
    const chosenPlayHostAudio = $('#playHostAudioSwitch').parent().hasClass('is-checked');
    console.log('%c[index.js, savePlayHostAudio]', 'color: green;', 'Saving play host audio state: ' + chosenPlayHostAudio);
    storeData('playHostAudio', chosenPlayHostAudio, null);
  }, 100);
}

function saveDecryptHostAudio() {
  setTimeout(() => {
    const chosenDecryptHostAudio = $('#decryptHostAudioSwitch').parent().hasClass('is-checked');
    console.log('%c[index.js, saveDecryptHostAudio]', 'color: green;', 'Saving decrypt host audio state: ' + chosenDecryptHostAudio);
    storeData('decryptHostAudio', chosenDecryptHostAudio, null);

    // Warning when enabling decrypt host audio for non-Wolf/Punktfunk-style hosts
    if (chosenDecryptHostAudio) {
      // Show a warning message when enabling decrypt host audio
      snackbarLogLong('Warning: Enable this only for Wolf or Punktfunk-style hosts, and leave it disabled for Sunshine or GameStream hosts to avoid audio streaming issues!');
    }
  }, 100);
}

function saveAudioQos() {
  setTimeout(() => {
    const chosenAudioQos = $('#audioQosSwitch').parent().hasClass('is-checked');
    console.log('%c[index.js, saveAudioQos]', 'color: green;', 'Saving prioritize sound on Wi-Fi state: ' + chosenAudioQos);
    storeData('audioQos', chosenAudioQos, null);
  }, 100);
}

function saveVideoQos() {
  setTimeout(() => {
    const chosenVideoQos = $('#videoQosSwitch').parent().hasClass('is-checked');
    console.log('%c[index.js, saveVideoQos]', 'color: green;', 'Saving prioritize picture on Wi-Fi state: ' + chosenVideoQos);
    storeData('videoQos', chosenVideoQos, null);
  }, 100);
}

function saveVideoCodec() {
  var chosenVideoCodec = $(this).data('value');
  const selectedH264Codec = $('#h264').data('value');
  const enabledHdrMode = $('#hdrModeSwitch').parent().hasClass('is-checked');
  const enabledSdr10Bit = $('#sdr10BitSwitch').parent().hasClass('is-checked');

  // Check if HDR mode or 10-bit SDR is enabled and prevent H.264 incompatibility
  if ((enabledHdrMode || enabledSdr10Bit) && chosenVideoCodec === selectedH264Codec) {
    updateVideoCodec('#h264', selectedH264Codec);
    if (enabledHdrMode) {
      snackbarLog('HDR has been disabled due to unsupported H.264 codec.');
      document.querySelector('#hdrModeBtn').MaterialSwitch.off();
      updateHdrMode();
    }
    if (enabledSdr10Bit) {
      snackbarLog('10-bit SDR has been disabled due to unsupported H.264 codec.');
      document.querySelector('#sdr10BitBtn').MaterialSwitch.off();
      storeData('sdr10Bit', false, null);
    }
  } else {
    updateVideoCodec(this, chosenVideoCodec);
  }
}

function updateVideoCodec(chosenCodecId, chosenCodecValue) {
  $('#selectCodec').text($(chosenCodecId).text()).attr('data-value', chosenCodecValue).data('value', chosenCodecValue);
  console.log('%c[index.js, updateVideoCodec]', 'color: green;', 'Saving video codec value: ' + chosenCodecValue);
  storeData('videoCodec', chosenCodecValue, null);

  // Update the bitrate value based on the selected codec
  if ($('#optimizeBitrateSwitch').prop('checked')) {
    optimizeBitratePresets();
  }
  // Trigger warning check after changing video codec
  warnVideoCodec();
}

function warnVideoCodec() {
  var chosenVideoCodec = $('#selectCodec').data('value');

  // Video codec warning
  if (!codecWarning && (chosenVideoCodec === 'AV1')) {
    // Warn only if video codec is selected to AV1
    snackbarLogLong('Warning: Selected codec may not be supported by your host PC and may significantly slow down performance!');
    // Set flag for video codec warning
    codecWarning = true;
  } else if (codecWarning && (chosenVideoCodec === 'HEVC' || chosenVideoCodec === 'H264')) {
    // Reset the flag for video codec warning if the condition goes back to normal (HEVC or H.264)
    codecWarning = false;
  }
}

function saveHdrMode() {
  setTimeout(() => {
    var selectedVideoCodec = $('#selectCodec').data('value');
    const chosenH264Codec = $('#h264').data('value');
    const chosenHevcCodec = $('#hevc').data('value');
    const chosenAv1Codec = $('#av1').data('value');

    // Handle HDR mode switch based on the selected codec
    if (selectedVideoCodec === chosenH264Codec) { // H.264
      // H.264 does not support HDR profile, so stay on H.264 codec
      snackbarLog('H.264 codec does not support the HDR profile.');
      // Turn off the HDR mode switch and save the state
      document.querySelector('#hdrModeBtn').MaterialSwitch.off();
      updateHdrMode();
    } else if (selectedVideoCodec === chosenHevcCodec) { // HEVC
      // Select the HDR profile of the HEVC codec (HEVC Main10)
      // Toggle the HDR mode switch and save the state
      updateHdrMode();
    } else if (selectedVideoCodec === chosenAv1Codec) { // AV1
      // Select the HDR profile of the AV1 codec (AV1 Main10)
      // Toggle the HDR mode switch and save the state
      updateHdrMode();
    } else { // Undefined
      // Unknown codec format does not support HDR profile
      snackbarLog('Selected codec does not support the HDR profile.');
      // Turn off the HDR mode switch and save the state
      document.querySelector('#hdrModeBtn').MaterialSwitch.off();
      updateHdrMode();
    }
  }, 100);
}

function updateHdrMode() {
  setTimeout(() => {
    const chosenHdrMode = $('#hdrModeSwitch').parent().hasClass('is-checked');
    console.log('%c[index.js, updateHdrMode]', 'color: green;', 'Saving HDR mode state: ' + chosenHdrMode);
    storeData('hdrMode', chosenHdrMode, null);

    // Update the bitrate value based on the selected HDR state
    if ($('#optimizeBitrateSwitch').prop('checked')) {
      optimizeBitratePresets();
    }
  }, 100);
}

function saveHdrMetadata() {
  setTimeout(() => {
    const chosenHdrMetadata = $('#hdrMetadataSwitch').parent().hasClass('is-checked');
    console.log('%c[index.js, saveHdrMetadata]', 'color: green;', 'Saving HDR static metadata state: ' + chosenHdrMetadata);
    storeData('hdrMetadata', chosenHdrMetadata, null);
  }, 100);
}

function saveSdr10Bit() {
  setTimeout(() => {
    const chosenSdr10Bit = $('#sdr10BitSwitch').parent().hasClass('is-checked');
    const selectedVideoCodec = $('#selectCodec').data('value');
    const chosenH264Codec = $('#h264').data('value');
    if (chosenSdr10Bit && selectedVideoCodec === chosenH264Codec) {
      snackbarLog('H.264 codec does not support 10-bit SDR.');
      document.querySelector('#sdr10BitBtn').MaterialSwitch.off();
      storeData('sdr10Bit', false, null);
      return;
    }
    console.log('%c[index.js, saveSdr10Bit]', 'color: green;', 'Saving 10-bit SDR state: ' + chosenSdr10Bit);
    storeData('sdr10Bit', chosenSdr10Bit, null);
  }, 100);
}

function saveVirtualDisplay() {
  var chosenValue = $(this).data('value');
  $('#selectVirtualDisplay').text($(this).text()).attr('data-value', chosenValue).data('value', chosenValue);
  console.log('%c[index.js, saveVirtualDisplay]', 'color: green;', 'Saving virtual display mode: ' + chosenValue);
  storeData('virtualDisplay', chosenValue, null);
}

function saveScaleFactor() {
  var chosenValue = String($(this).data('value'));
  $('#selectScaleFactor').text($(this).text()).attr('data-value', chosenValue).data('value', chosenValue);
  console.log('%c[index.js, saveScaleFactor]', 'color: green;', 'Saving display scale factor: ' + chosenValue);
  storeData('scaleFactor', chosenValue, null);
}

function saveContinuousAudio() {
  setTimeout(() => {
    const chosenContinuousAudio = $('#continuousAudioSwitch').parent().hasClass('is-checked');
    console.log('%c[index.js, saveContinuousAudio]', 'color: green;', 'Saving continuous audio state: ' + chosenContinuousAudio);
    storeData('continuousAudio', chosenContinuousAudio, null);
  }, 100);
}

function saveGcPersist() {
  setTimeout(() => {
    const chosenGcPersist = $('#gcPersistSwitch').parent().hasClass('is-checked');
    console.log('%c[index.js, saveGcPersist]', 'color: green;', 'Saving persistent virtual gamepad state: ' + chosenGcPersist);
    storeData('gcPersist', chosenGcPersist, null);
  }, 100);
}

function savePsEmulation() {
  setTimeout(() => {
    const chosenPsEmulation = $('#psEmulationSwitch').parent().hasClass('is-checked');
    console.log('%c[index.js, savePsEmulation]', 'color: green;', 'Saving PlayStation controller emulation state: ' + chosenPsEmulation);
    storeData('psEmulation', chosenPsEmulation, null);
  }, 100);
}

function saveFullRange() {
  setTimeout(() => {
    const chosenFullRange = $('#fullRangeSwitch').parent().hasClass('is-checked');
    console.log('%c[index.js, saveFullRange]', 'color: green;', 'Saving full range state: ' + chosenFullRange);
    storeData('fullRange', chosenFullRange, null);
  }, 100);
}

function saveGameMode() {
  setTimeout(() => {
    const chosenGameMode = $('#gameModeSwitch').parent().hasClass('is-checked');
    console.log('%c[index.js, saveGameMode]', 'color: green;', 'Saving game mode state: ' + chosenGameMode);
    storeData('gameMode', chosenGameMode, null);

    // Check if the Tizen version is 9.0 or higher and the Game Mode is turned on
    if (parseFloat(platformVer) >= 9.0 && chosenGameMode) {
      // Show a warning dialog when turning on Game Mode on Tizen 9.0 or higher
      setTimeout(() => {
        warningDialog(t('Compatibility Warning'),
          t('Game Mode (Ultra Low Latency) is not compatible with Tizen %1$s due to platform changes introduced by Samsung.', platformVer) +
          t('Enabling this option may result in video freezing on the first rendered frame, black screen, unstable performance, and other streaming issues.<br><br>') +
          t('For more information about this incompatibility, including available workarounds and potential limitations, please refer to the <b>Known Issues &amp; Limitations</b> page on the Wiki.')
        );
      }, 250);
    } else if (parseFloat(platformVer) < 9.0 && !chosenGameMode) { // Check if the Tizen version is lower than 9.0 and the Game Mode is turned off
      // Show a warning message when turning off Game Mode on compatible Tizen versions
      snackbarLogLong('Warning: Disabling game mode may increase latency and affect your game streaming performance!');
    }
  }, 100);
}

function saveUnlockAllFps() {
  setTimeout(() => {
    const chosenUnlockAllFps = $('#unlockAllFpsSwitch').parent().hasClass('is-checked');
    console.log('%c[index.js, saveUnlockAllFps]', 'color: green;', 'Saving unlock all FPS state: ' + chosenUnlockAllFps);
    storeData('unlockAllFps', chosenUnlockAllFps, null);

    // Warning when enabling higher FPS options
    if (chosenUnlockAllFps) {
      // Show a warning message when enabling higher FPS options
      snackbarLogLong('Warning: Higher frame rates may not be fully supported by your TV and do not guarantee a smoother experience. Performance issues may occur due to platform limitations!');
    }
  }, 100);
}

function handleUnlockAllFps() {
  var currentFps = $('#selectFramerate').data('value');
  const addFramerate = $('.videoFramerateMenu').find('li[data-value="60"]');

  // Check if the Unlock all FPS switch is checked
  if ($('#unlockAllFpsSwitch').prop('checked')) {
    console.log('%c[index.js, handleUnlockAllFps]', 'color: green;', 'Adding higher frame rate options...');
    // Check if any of the higher FPS options are absent to avoid duplicates
    if (!$('.videoFramerateMenu').find('li[data-value="90"], li[data-value="120"]').length) {
      // Insert all higher FPS options in correct order after the 60 FPS option
      addFramerate.after(`
        <li class="mdl-menu__item" data-value="90" data-i18n="90 FPS">90 FPS</li>
        <li class="mdl-menu__item" data-value="120" data-i18n="120 FPS">120 FPS</li>
      `);
      // Attach click listeners only to the newly added FPS options
      $('.videoFramerateMenu li[data-value="90"], li[data-value="120"]').on('click', saveFramerate);
    }
  } else {
    console.log('%c[index.js, handleUnlockAllFps]', 'color: green;', 'Removing higher frame rate options...');
    // If unchecked, remove the higher FPS options from the selection menu
    $('.videoFramerateMenu li[data-value="90"], li[data-value="120"]').remove();
    // After removal, if a higher FPS option remains selected, then reset it to the default option
    if (['90', '120'].includes(String(currentFps))) {
      $('#selectFramerate').text('60 FPS').attr('data-value', '60').data('value', '60');
      console.log('%c[index.js, handleUnlockAllFps]', 'color: green;', 'Resetting frame rate value to 60 FPS');
      storeData('frameRate', '60', null);
      // Update the bitrate value based on the selected frame rate
      $('#optimizeBitrateSwitch').prop('checked') ? optimizeBitratePresets() : standardBitratePresets();
    }
  }
}

function saveOptimizeBitrate() {
  setTimeout(() => {
    const chosenOptimizeBitrate = $('#optimizeBitrateSwitch').parent().hasClass('is-checked');
    console.log('%c[index.js, saveOptimizeBitrate]', 'color: green;', 'Saving optimize bitrate state: ' + chosenOptimizeBitrate);
    storeData('optimizeBitrate', chosenOptimizeBitrate, null);

    // Update the bitrate value based on the selected preset mode
    chosenOptimizeBitrate ? optimizeBitratePresets() : standardBitratePresets();
  }, 100);
}

function saveVolumeBar() {
  setTimeout(() => {
    const chosenVolumeBar = $('#volumeBarSwitch').parent().hasClass('is-checked');
    console.log('%c[index.js, saveVolumeBar]', 'color: green;', 'Saving volume bar state: ' + chosenVolumeBar);
    storeData('volumeBar', chosenVolumeBar, null);
  }, 100);
}

// The volume bar of Moonlight takes the volume keys from the system while streaming: on by default
function isVolumeBarEnabled() {
  return $('#volumeBarSwitch').parent().hasClass('is-checked');
}

function saveDisableWarnings() {
  setTimeout(() => {
    const chosenDisableWarnings = $('#disableWarningsSwitch').parent().hasClass('is-checked');
    console.log('%c[index.js, saveDisableWarnings]', 'color: green;', 'Saving disable warnings state: ' + chosenDisableWarnings);
    storeData('disableWarnings', chosenDisableWarnings, null);
  }, 100);
}

function savePerformanceStats() {
  setTimeout(() => {
    const chosenPerformanceStats = $('#performanceStatsSwitch').parent().hasClass('is-checked');
    if (typeof currentPerformanceStatsLevel !== 'undefined') {
      currentPerformanceStatsLevel = chosenPerformanceStats ? (currentPerformanceStatsLevel || 2) : 0;
    }
    console.log('%c[index.js, savePerformanceStats]', 'color: green;', 'Saving performance stats state: ' + chosenPerformanceStats);
    storeData('performanceStats', chosenPerformanceStats, null);
  }, 100);
}

function saveSpeculativeRfi() {
  setTimeout(() => {
    const chosenSpeculativeRfi = $('#speculativeRfiSwitch').parent().hasClass('is-checked');
    console.log('%c[index.js, saveSpeculativeRfi]', 'color: green;', 'Saving speculative RFI state: ' + chosenSpeculativeRfi);
    storeData('speculativeRfi', chosenSpeculativeRfi, null);
  }, 100);
}

// Reset all settings to their default state and save the value data
function restoreDefaultsSettingsValues() {
  const defaultResolution = '1280:720';
  $('#selectResolution').text('1280 x 720 (720p)').attr('data-value', defaultResolution).data('value', defaultResolution);
  storeData('resolution', defaultResolution, null);

  const defaultFramerate = '60';
  $('#selectFramerate').text('60 FPS').attr('data-value', defaultFramerate).data('value', defaultFramerate);
  storeData('frameRate', defaultFramerate, null);

  const defaultBitrate = '10';
  $('#selectBitrate').html(defaultBitrate + ' Mbps');
  $('#bitrateSlider')[0].MaterialSlider.change(defaultBitrate);
  storeData('bitrate', defaultBitrate, null);

  const defaultFramePacing = true;
  document.querySelector('#framePacingBtn').MaterialSwitch.off();
  storeData('framePacing', defaultFramePacing, null);

  const defaultIpAddressFieldMode = true;
  document.querySelector('#ipAddressFieldModeBtn').MaterialSwitch.off();
  storeData('ipAddressFieldMode', defaultIpAddressFieldMode, null);

  const defaultSortAppsList = 'az';
  if (typeof applyAppSortOrder === 'function') {
    applyAppSortOrder(defaultSortAppsList);
  }
  storeData('sortAppsList', defaultSortAppsList, null);
  if (typeof _previewApps !== 'undefined' && _previewApps && typeof orderHostApps === 'function') {
    let previewReordered = false;
    Object.keys(_previewApps).forEach(function(serverUid) {
      if (_previewApps[serverUid] && _previewApps[serverUid].apps) {
        _previewApps[serverUid].apps = orderHostApps(_previewApps[serverUid].apps, serverUid);
        previewReordered = true;
      }
    });
    if (previewReordered) {
      if (typeof savePreviewApps === 'function') savePreviewApps();
      if (typeof updatePreviewData === 'function') updatePreviewData();
    }
  }

  const defaultOptimizeGames = false;
  document.querySelector('#optimizeGamesBtn').MaterialSwitch.off();
  storeData('optimizeGames', defaultOptimizeGames, null);

  const defaultQuitAppAfter = false;
  document.querySelector('#quitAppAfterBtn').MaterialSwitch.off();
  storeData('quitAppAfter', defaultQuitAppAfter, null);

  const defaultRumbleFeedback = false;
  document.querySelector('#rumbleFeedbackBtn').MaterialSwitch.off();
  storeData('rumbleFeedback', defaultRumbleFeedback, null);

  const defaultMouseEmulation = false;
  document.querySelector('#mouseEmulationBtn').MaterialSwitch.off();
  storeData('mouseEmulation', defaultMouseEmulation, null);

  const defaultFlipABfaceButtons = false;
  document.querySelector('#flipABfaceButtonsBtn').MaterialSwitch.off();
  storeData('flipABfaceButtons', defaultFlipABfaceButtons, null);

  const defaultFlipXYfaceButtons = false;
  document.querySelector('#flipXYfaceButtonsBtn').MaterialSwitch.off();
  storeData('flipXYfaceButtons', defaultFlipXYfaceButtons, null);

  const defaultControllerType = 'Auto';
  $('#selectControllerType').text(typeof t === 'function' ? t('Auto') : 'Auto').attr('data-value', defaultControllerType).data('value', defaultControllerType);
  storeData('controllerType', defaultControllerType, null);

  if (typeof ButtonMapping !== 'undefined' && ButtonMapping) {
    ButtonMapping.load(ButtonMapping.emptyMappings());
    storeData('buttonMappings', ButtonMapping.emptyMappings(), null);
  }

  const defaultAudioBackend = 'EMSS';
  $('#selectAudioBackend').text('EMSS').attr('data-value', defaultAudioBackend).data('value', defaultAudioBackend);
  storeData('audioBackend', defaultAudioBackend, null);

  const defaultAudioConfig = 'Stereo';
  $('#selectAudio').text('Stereo').attr('data-value', defaultAudioConfig).data('value', defaultAudioConfig);
  storeData('audioConfig', defaultAudioConfig, null);

  const defaultSurroundQuality = 'Efficient';
  $('#selectSurroundQuality').text(typeof t === 'function' ? t('Efficient') : 'Efficient').attr('data-value', defaultSurroundQuality).data('value', defaultSurroundQuality);
  storeData('surroundQuality', defaultSurroundQuality, null);

  const defaultAudioSync = false;
  document.querySelector('#audioSyncBtn').MaterialSwitch.off();
  storeData('audioSync', defaultAudioSync, null);

  const defaultAudioJitter = '100';
  $('#selectAudioJitter').html(defaultAudioJitter + ' ms');
  $('#jitterSlider')[0].MaterialSlider.change(defaultAudioJitter);
  storeData('audioJitter', defaultAudioJitter, null);

  const defaultAudioClockSync = false;
  document.querySelector('#audioClockSyncBtn').MaterialSwitch.off();
  storeData('audioClockSync', defaultAudioClockSync, null);
  updateAudioBackendSettings();

  const defaultPlayHostAudio = false;
  document.querySelector('#playHostAudioBtn').MaterialSwitch.off();
  storeData('playHostAudio', defaultPlayHostAudio, null);

  const defaultDecryptHostAudio = false;
  document.querySelector('#decryptHostAudioBtn').MaterialSwitch.off();
  storeData('decryptHostAudio', defaultDecryptHostAudio, null);

  const defaultAudioQos = true;
  document.querySelector('#audioQosBtn').MaterialSwitch.on();
  storeData('audioQos', defaultAudioQos, null);

  const defaultVideoQos = true;
  document.querySelector('#videoQosBtn').MaterialSwitch.on();
  storeData('videoQos', defaultVideoQos, null);

  const defaultVideoCodec = 'H264';
  $('#selectCodec').text('H.264').attr('data-value', defaultVideoCodec).data('value', defaultVideoCodec);
  storeData('videoCodec', defaultVideoCodec, null);

  // Reset default Video HDR based on TV capability
  if (isHdrCapable) {
    const defaultHdrMode = false;
    document.querySelector('#hdrModeBtn').MaterialSwitch.off();
    storeData('hdrMode', defaultHdrMode, null);
  } else {
    // Keep turned off and disabled for TVs that are not HDR compatible
  }

  const defaultHdrMetadata = false;
  document.querySelector('#hdrMetadataBtn').MaterialSwitch.off();
  storeData('hdrMetadata', defaultHdrMetadata, null);

  const defaultFullRange = false;
  document.querySelector('#fullRangeBtn').MaterialSwitch.off();
  storeData('fullRange', defaultFullRange, null);

  // Reset default Game Mode based on Tizen platform version
  if (parseFloat(platformVer) >= 9.0) {
    // Turn off for Tizen 9.0 and newer to avoid compatibility issues
    const incompatibleGameMode = false;
    document.querySelector('#gameModeBtn').MaterialSwitch.off();
    storeData('gameMode', incompatibleGameMode, null);
  } else if (checkForceGMVariant() || parseFloat(platformVer) === 5.5) {
    // Keep turned off and disabled for ForceGM variant and Tizen 5.5 due to lack of support
  } else {
    // Turn on for compatible Tizen versions (e.g., 6.0, 6.5, 7.0, 8.0)
    const defaultGameMode = true;
    document.querySelector('#gameModeBtn').MaterialSwitch.on();
    storeData('gameMode', defaultGameMode, null);
  }

  const defaultUnlockAllFps = false;
  document.querySelector('#unlockAllFpsBtn').MaterialSwitch.off();
  storeData('unlockAllFps', defaultUnlockAllFps, null);

  const defaultOptimizeBitrate = false;
  document.querySelector('#optimizeBitrateBtn').MaterialSwitch.off();
  storeData('optimizeBitrate', defaultOptimizeBitrate, null);

  const defaultVolumeBar = true;
  document.querySelector('#volumeBarBtn').MaterialSwitch.on();
  storeData('volumeBar', defaultVolumeBar, null);

  const defaultDisableWarnings = false;
  document.querySelector('#disableWarningsBtn').MaterialSwitch.off();
  storeData('disableWarnings', defaultDisableWarnings, null);

  const defaultPerformanceStats = false;
  document.querySelector('#performanceStatsBtn').MaterialSwitch.off();
  if (typeof currentPerformanceStatsLevel !== 'undefined') {
    currentPerformanceStatsLevel = 0;
  }
  storeData('performanceStats', defaultPerformanceStats, null);

  const defaultStatsPosition = 'top-left';
  if (typeof applyStatsPosition === 'function') {
    applyStatsPosition(defaultStatsPosition);
  }
  storeData('statsPosition', defaultStatsPosition, null);

  const defaultSpeculativeRfi = false;
  document.querySelector('#speculativeRfiBtn').MaterialSwitch.off();
  storeData('speculativeRfi', defaultSpeculativeRfi, null);

  const defaultSdr10Bit = false;
  document.querySelector('#sdr10BitBtn').MaterialSwitch.off();
  storeData('sdr10Bit', defaultSdr10Bit, null);

  const defaultVirtualDisplay = 'auto';
  $('#selectVirtualDisplay').text(t('Auto (Host default)')).attr('data-value', defaultVirtualDisplay).data('value', defaultVirtualDisplay);
  storeData('virtualDisplay', defaultVirtualDisplay, null);

  const defaultScaleFactor = '100';
  $('#selectScaleFactor').text(t('Auto (100%)')).attr('data-value', defaultScaleFactor).data('value', defaultScaleFactor);
  storeData('scaleFactor', defaultScaleFactor, null);

  const defaultContinuousAudio = false;
  document.querySelector('#continuousAudioBtn').MaterialSwitch.off();
  storeData('continuousAudio', defaultContinuousAudio, null);

  const defaultGcPersist = false;
  document.querySelector('#gcPersistBtn').MaterialSwitch.off();
  storeData('gcPersist', defaultGcPersist, null);

  const defaultPsEmulation = true;
  document.querySelector('#psEmulationBtn').MaterialSwitch.on();
  storeData('psEmulation', defaultPsEmulation, null);
}

function initSamsungKeys() {
  console.log('%c[index.js, initSamsungKeys]', 'color: green;', 'Initializing TV keys...');

  // For explanation on ordering, see: https://developer.samsung.com/smarttv/develop/guides/user-interaction/keyboardime.html
  var handler = {
    initRemoteController: true,
    buttonsToRegister: [
      'ColorF0Red',      // F1
      'ColorF1Green',    // F2
      'ColorF2Yellow',   // F3
      'ColorF3Blue',     // F4
      //'SmartHub',      // F5
      'Source',          // F6
      'ChannelList',     // F7
      'Info',            // Opens the stream menu (the green key does too)
      //'VolumeMute',    // F8
      //'VolumeDown',    // F9
      //'VolumeUp',      // F10
      'ChannelDown',     // F11
      'ChannelUp',       // F12
    ],
    onKeydownListener: remoteControllerHandler
  };

  console.log('%c[index.js, initSamsungKeys]', 'color: green;', 'Initializing TV platform...');
  platformOnLoad(handler);
}

function initSpecialKeys() {
  console.log('%c[index.js, initSpecialKeys]', 'color: green;', 'Initializing special TV input keys...');

  // Find the video element that displays the streaming session
  var videoElement = document.getElementById('wasm_module');

  // Listen for keydown events on the video element
  videoElement.addEventListener('keydown', function(e) {
    // Check if the 'Back' key has been pressed and the streaming is currently active
    if (e.key === 'XF86Back' && isInGame === true && !StreamMenu.isOpen()) {
      // Send the Escape key (ESC) to the host while streaming
      sendEscapeKeyToHost();
      // Simulate mouse to move focus back to the streaming session
      videoElement.dispatchEvent(new MouseEvent('mousedown', {
        bubbles: true, cancelable: true, view: window, clientX: 0, clientY: 0
      }));
    }
  });
}

function loadSystemInfo() {
  console.log('%c[index.js, loadSystemInfo]', 'color: green;', 'Loading system information...');
  const systemInfoPlaceholder = document.getElementById('systemInfoBtn');
  const isForceGMVariant = checkForceGMVariant(); // Check if the currently installed app is the ForceGM variant
  const buildVer = getBuildVersion(appInfo.version);

  // Get the system information from the TV
  if (systemInfoPlaceholder) {
    console.log('%c[index.js, loadSystemInfo]', 'color: green;', 'App Version: ' + appInfo.name + (isForceGMVariant ? '-ForceGM' : '') + ' v' + buildVer);
    console.log('%c[index.js, loadSystemInfo]', 'color: green;', 'Platform Version: Tizen ' + (platformVer ? platformVer : 'Unknown'));
    console.log('%c[index.js, loadSystemInfo]', 'color: green;', 'TV Model Series: ' + (modelSeries ? modelSeries : 'Unknown'));
    console.log('%c[index.js, loadSystemInfo]', 'color: green;', 'TV Model Name: ' + (modelName ? modelName : 'Unknown'));
    console.log('%c[index.js, loadSystemInfo]', 'color: green;', 'TV Model Group: ' + (modelGroup ? modelGroup : 'Unknown'));
    console.log('%c[index.js, loadSystemInfo]', 'color: green;', '4K Panel: ' + (is4kPanel ? 'Yes' : 'No'));
    console.log('%c[index.js, loadSystemInfo]', 'color: green;', 'HDR Capable: ' + (isHdrCapable ? 'Yes' : 'No'));
    // Insert the system information into the placeholder
    systemInfoPlaceholder.innerText =
      t('App Version: %1$s v%2$s', appInfo.name + (isForceGMVariant ? '-ForceGM' : ''), buildVer) + '\n' +
      t('Platform Version: Tizen %1$s', platformVer ? platformVer : t('Unknown')) + '\n' +
      t('TV Model Series: %1$s', modelSeries ? modelSeries : t('Unknown')) + '\n' +
      t('TV Model Name: %1$s', modelName ? modelName : t('Unknown')) + '\n' +
      t('TV Model Group: %1$s', modelGroup ? modelGroup : t('Unknown'));
  } else {
    console.error('%c[index.js, loadSystemInfo]', 'color: green;', 'Error: Failed to load system information!');
    systemInfoPlaceholder.innerText = t('Failed to load system information!');
  }
}

function loadUserData() {
  console.log('%c[index.js, loadUserData]', 'color: green;', 'Loading stored user data...');
  openIndexDB(loadUserDataCb);
}

function loadUserDataCb() {
  console.log('%c[index.js, loadUserDataCb]', 'color: green;', 'Load stored resolution preferences.');
  getData('resolution', function(previousValue) {
    if (previousValue.resolution != null) {
      var resWidth = parseInt(previousValue.resolution.split(':')[0], 10);
      if (resWidth > maxSupportedWidth) {
        previousValue.resolution = maxSupportedWidth >= 3840 ? '3840:2160' : '1920:1080';
        storeData('resolution', previousValue.resolution, null);
      }
      $('.videoResolutionMenu li').each(function() {
        if ($(this).data('value') === previousValue.resolution) {
          // Update the video resolution field based on the given value
          $('#selectResolution').text($(this).text()).attr('data-value', previousValue.resolution).data('value', previousValue.resolution);
        }
      });
    }
  });

  console.log('%c[index.js, loadUserDataCb]', 'color: green;', 'Load stored unlockAllFps preferences.');
  getData('unlockAllFps', function(previousValue) {
    if (previousValue.unlockAllFps == null) {
      document.querySelector('#unlockAllFpsBtn').MaterialSwitch.off(); // Set the default state
    } else if (previousValue.unlockAllFps == false) {
      document.querySelector('#unlockAllFpsBtn').MaterialSwitch.off();
    } else {
      document.querySelector('#unlockAllFpsBtn').MaterialSwitch.on();
    }
    // Handle the Unlocked FPS visibility based on switch state
    handleUnlockAllFps();
  });

  console.log('%c[index.js, loadUserDataCb]', 'color: green;', 'Load stored frameRate preferences.');
  getData('frameRate', function(previousValue) {
    if (previousValue.frameRate != null) {
      $('.videoFramerateMenu li').each(function() {
        if ($(this).data('value') === previousValue.frameRate) {
          // Update the video frame rate field based on the given value
          $('#selectFramerate').text($(this).text()).attr('data-value', previousValue.frameRate).data('value', previousValue.frameRate);
        }
      });
    }
  });

  console.log('%c[index.js, loadUserDataCb]', 'color: green;', 'Load stored bitrate preferences.');
  getData('bitrate', function(previousValue) {
    $('#bitrateSlider')[0].MaterialSlider.change(previousValue.bitrate != null ? previousValue.bitrate : '10');
    // Update the video bitrate field based on the given value
    $('#selectBitrate').html($('#bitrateSlider').val() + ' Mbps');
  });

  console.log('%c[index.js, loadUserDataCb]', 'color: green;', 'Load stored framePacing preferences.');
  getData('framePacing', function(previousValue) {
    if (previousValue.framePacing == null) {
      document.querySelector('#framePacingBtn').MaterialSwitch.on(); // Set the default state
    } else if (previousValue.framePacing == false) {
      document.querySelector('#framePacingBtn').MaterialSwitch.off();
    } else {
      document.querySelector('#framePacingBtn').MaterialSwitch.on();
    }
  });

  console.log('%c[index.js, loadUserDataCb]', 'color: green;', 'Load stored ipAddressFieldMode preferences.');
  getData('ipAddressFieldMode', function(previousValue) {
    if (previousValue.ipAddressFieldMode == null) {
      document.querySelector('#ipAddressFieldModeBtn').MaterialSwitch.on(); // Set the default state
    } else if (previousValue.ipAddressFieldMode == false) {
      document.querySelector('#ipAddressFieldModeBtn').MaterialSwitch.off();
    } else {
      document.querySelector('#ipAddressFieldModeBtn').MaterialSwitch.on();
    }
    // Handle the IP address field visibility based on switch state
    handleIpAddressFieldMode();
  });

  console.log('%c[index.js, loadUserDataCb]', 'color: green;', 'Load stored sortAppsList preferences.');
  getData('sortAppsList', function(previousValue) {
    if (typeof applyAppSortOrder === 'function') {
      applyAppSortOrder(previousValue ? previousValue.sortAppsList : 'az');
    }
  });

  console.log('%c[index.js, loadUserDataCb]', 'color: green;', 'Load stored optimizeGames preferences.');
  getData('optimizeGames', function(previousValue) {
    if (previousValue.optimizeGames == null) {
      document.querySelector('#optimizeGamesBtn').MaterialSwitch.off(); // Set the default state
    } else if (previousValue.optimizeGames == false) {
      document.querySelector('#optimizeGamesBtn').MaterialSwitch.off();
    } else {
      document.querySelector('#optimizeGamesBtn').MaterialSwitch.on();
    }
  });

  console.log('%c[index.js, loadUserDataCb]', 'color: green;', 'Load stored quitAppAfter preferences.');
  getData('quitAppAfter', function(previousValue) {
    if (previousValue.quitAppAfter == null) {
      document.querySelector('#quitAppAfterBtn').MaterialSwitch.off(); // Set the default state
    } else if (previousValue.quitAppAfter == false) {
      document.querySelector('#quitAppAfterBtn').MaterialSwitch.off();
    } else {
      document.querySelector('#quitAppAfterBtn').MaterialSwitch.on();
    }
  });

  console.log('%c[index.js, loadUserDataCb]', 'color: green;', 'Load stored rumbleFeedback preferences.');
  getData('rumbleFeedback', function(previousValue) {
    if (previousValue.rumbleFeedback == null) {
      document.querySelector('#rumbleFeedbackBtn').MaterialSwitch.off(); // Set the default state
    } else if (previousValue.rumbleFeedback == false) {
      document.querySelector('#rumbleFeedbackBtn').MaterialSwitch.off();
    } else {
      document.querySelector('#rumbleFeedbackBtn').MaterialSwitch.on();
    }
  });

  console.log('%c[index.js, loadUserDataCb]', 'color: green;', 'Load stored mouseEmulation preferences.');
  getData('mouseEmulation', function(previousValue) {
    if (previousValue.mouseEmulation == null) {
      document.querySelector('#mouseEmulationBtn').MaterialSwitch.off(); // Set the default state
    } else if (previousValue.mouseEmulation == false) {
      document.querySelector('#mouseEmulationBtn').MaterialSwitch.off();
    } else {
      document.querySelector('#mouseEmulationBtn').MaterialSwitch.on();
    }
  });

  console.log('%c[index.js, loadUserDataCb]', 'color: green;', 'Load stored flipABfaceButtons preferences.');
  getData('flipABfaceButtons', function(previousValue) {
    if (previousValue.flipABfaceButtons == null) {
      document.querySelector('#flipABfaceButtonsBtn').MaterialSwitch.off(); // Set the default state
    } else if (previousValue.flipABfaceButtons == false) {
      document.querySelector('#flipABfaceButtonsBtn').MaterialSwitch.off();
    } else {
      document.querySelector('#flipABfaceButtonsBtn').MaterialSwitch.on();
    }
  });

  console.log('%c[index.js, loadUserDataCb]', 'color: green;', 'Load stored flipXYfaceButtons preferences.');
  getData('flipXYfaceButtons', function(previousValue) {
    if (previousValue.flipXYfaceButtons == null) {
      document.querySelector('#flipXYfaceButtonsBtn').MaterialSwitch.off(); // Set the default state
    } else if (previousValue.flipXYfaceButtons == false) {
      document.querySelector('#flipXYfaceButtonsBtn').MaterialSwitch.off();
    } else {
      document.querySelector('#flipXYfaceButtonsBtn').MaterialSwitch.on();
    }
  });

  console.log('%c[index.js, loadUserDataCb]', 'color: green;', 'Load stored controllerType preferences.');
  getData('controllerType', function(previousValue) {
    var ctype = previousValue.controllerType;
    if (ctype !== 'Xbox' && ctype !== 'PlayStation' && ctype !== 'Nintendo') {
      ctype = 'Auto';
    }
    $('.controllerTypeMenu li').each(function() {
      if ($(this).data('value') === ctype) {
        $('#selectControllerType').text($(this).text()).attr('data-value', ctype).data('value', ctype);
      }
    });
  });

  console.log('%c[index.js, loadUserDataCb]', 'color: green;', 'Load stored buttonMappings preferences.');
  getData('buttonMappings', function(previousValue) {
    if (typeof ButtonMapping !== 'undefined' && ButtonMapping && previousValue && previousValue.buttonMappings) {
      ButtonMapping.load(previousValue.buttonMappings);
    }
  });

  console.log('%c[index.js, loadUserDataCb]', 'color: green;', 'Load stored audioBackend preferences.');
  getData('audioBackend', function(previousValue) {
    if (previousValue.audioBackend != null) {
      $('.audioBackendMenu li').each(function() {
        if ($(this).data('value') === previousValue.audioBackend) {
          // Update the audio backend field based on the given value
          $('#selectAudioBackend').text($(this).text()).attr('data-value', previousValue.audioBackend).data('value', previousValue.audioBackend);
        }
      });
    }
    // Show the settings of the stored audio backend
    updateAudioBackendSettings();
  });

  console.log('%c[index.js, loadUserDataCb]', 'color: green;', 'Load stored audioConfig preferences.');
  getData('audioConfig', function(previousValue) {
    if (previousValue.audioConfig != null) {
      $('.audioConfigMenu li').each(function() {
        if ($(this).data('value') === previousValue.audioConfig) {
          // Update the audio configuration field based on the given value
          $('#selectAudio').text($(this).text()).attr('data-value', previousValue.audioConfig).data('value', previousValue.audioConfig);
        }
      });
    }
    updateAudioBackendSettings();
  });

  console.log('%c[index.js, loadUserDataCb]', 'color: green;', 'Load stored surroundQuality preferences.');
  getData('surroundQuality', function(previousValue) {
    var quality = (previousValue.surroundQuality === 'High' || previousValue.surroundQuality === 'Efficient')
      ? previousValue.surroundQuality : 'Efficient';
    $('.surroundQualityMenu li').each(function() {
      if ($(this).data('value') === quality) {
        $('#selectSurroundQuality').text($(this).text()).attr('data-value', quality).data('value', quality);
      }
    });
  });

  console.log('%c[index.js, loadUserDataCb]', 'color: green;', 'Load stored audioSync preferences.');
  getData('audioSync', function(previousValue) {
    if (previousValue.audioSync == null) {
      document.querySelector('#audioSyncBtn').MaterialSwitch.off(); // Set the default state
    } else if (previousValue.audioSync == false) {
      document.querySelector('#audioSyncBtn').MaterialSwitch.off();
    } else {
      document.querySelector('#audioSyncBtn').MaterialSwitch.on();
    }
  });

  console.log('%c[index.js, loadUserDataCb]', 'color: green;', 'Load stored audioJitter preferences.');
  getData('audioJitter', function(previousValue) {
    $('#jitterSlider')[0].MaterialSlider.change(previousValue.audioJitter != null ? previousValue.audioJitter : '100');
    // Update the audio jitter buffer field based on the given value
    $('#selectAudioJitter').html($('#jitterSlider').val() + ' ms');
  });

  console.log('%c[index.js, loadUserDataCb]', 'color: green;', 'Load stored audioClockSync preferences.');
  getData('audioClockSync', function(previousValue) {
    if (previousValue.audioClockSync === true) {
      document.querySelector('#audioClockSyncBtn').MaterialSwitch.on();
    } else {
      document.querySelector('#audioClockSyncBtn').MaterialSwitch.off();
    }
  });

  console.log('%c[index.js, loadUserDataCb]', 'color: green;', 'Load stored playHostAudio preferences.');
  getData('playHostAudio', function(previousValue) {
    if (previousValue.playHostAudio == null) {
      document.querySelector('#playHostAudioBtn').MaterialSwitch.off(); // Set the default state
    } else if (previousValue.playHostAudio == false) {
      document.querySelector('#playHostAudioBtn').MaterialSwitch.off();
    } else {
      document.querySelector('#playHostAudioBtn').MaterialSwitch.on();
    }
  });

  console.log('%c[index.js, loadUserDataCb]', 'color: green;', 'Load stored decryptHostAudio preferences.');
  getData('decryptHostAudio', function(previousValue) {
    if (previousValue.decryptHostAudio == null) {
      document.querySelector('#decryptHostAudioBtn').MaterialSwitch.off(); // Set the default state
    } else if (previousValue.decryptHostAudio == false) {
      document.querySelector('#decryptHostAudioBtn').MaterialSwitch.off();
    } else {
      document.querySelector('#decryptHostAudioBtn').MaterialSwitch.on();
    }
  });

  console.log('%c[index.js, loadUserDataCb]', 'color: green;', 'Load stored audioQos preferences.');
  getData('audioQos', function(previousValue) {
    if (previousValue.audioQos == null) {
      document.querySelector('#audioQosBtn').MaterialSwitch.on(); // On by default
    } else if (previousValue.audioQos == false) {
      document.querySelector('#audioQosBtn').MaterialSwitch.off();
    } else {
      document.querySelector('#audioQosBtn').MaterialSwitch.on();
    }
  });

  console.log('%c[index.js, loadUserDataCb]', 'color: green;', 'Load stored videoQos preferences.');
  getData('videoQos', function(previousValue) {
    if (previousValue.videoQos == null) {
      document.querySelector('#videoQosBtn').MaterialSwitch.on(); // On by default
    } else if (previousValue.videoQos == false) {
      document.querySelector('#videoQosBtn').MaterialSwitch.off();
    } else {
      document.querySelector('#videoQosBtn').MaterialSwitch.on();
    }
  });

  console.log('%c[index.js, loadUserDataCb]', 'color: green;', 'Load stored videoCodec preferences.');
  getData('videoCodec', function(previousValue) {
    if (previousValue.videoCodec != null) {
      $('.videoCodecMenu li').each(function() {
        if ($(this).data('value') === previousValue.videoCodec) {
          // Update the video codec field based on the given value
          $('#selectCodec').text($(this).text()).attr('data-value', previousValue.videoCodec).data('value', previousValue.videoCodec);
        }
      });
    }
  });

  console.log('%c[index.js, loadUserDataCb]', 'color: green;', 'Load stored hdrMode preferences.');
  getData('hdrMode', function(previousValue) {
    if (previousValue.hdrMode == null) {
      if (isHdrCapable) {
        document.querySelector('#hdrModeBtn').MaterialSwitch.off(); // Set the default state
      } else {
        document.querySelector('#hdrModeBtn').MaterialSwitch.off(); // Turn off for TVs that are not HDR compatible
        document.querySelector('#hdrModeBtn').MaterialSwitch.disable(); // Disable the switch to prevent user interaction
      }
    } else if (previousValue.hdrMode == false) {
      document.querySelector('#hdrModeBtn').MaterialSwitch.off();
    } else {
      document.querySelector('#hdrModeBtn').MaterialSwitch.on();
    }
  });

  console.log('%c[index.js, loadUserDataCb]', 'color: green;', 'Load stored hdrMetadata preferences.');
  getData('hdrMetadata', function(previousValue) {
    if (!isHdrCapable) {
      document.querySelector('#hdrMetadataBtn').MaterialSwitch.off();
      document.querySelector('#hdrMetadataBtn').MaterialSwitch.disable();
    } else if (previousValue.hdrMetadata == null || previousValue.hdrMetadata == false) {
      document.querySelector('#hdrMetadataBtn').MaterialSwitch.off(); // Off by default (experimental)
    } else {
      document.querySelector('#hdrMetadataBtn').MaterialSwitch.on();
    }
  });

  console.log('%c[index.js, loadUserDataCb]', 'color: green;', 'Load stored fullRange preferences.');
  getData('fullRange', function(previousValue) {
    if (previousValue.fullRange == null) {
      document.querySelector('#fullRangeBtn').MaterialSwitch.off(); // Set the default state
    } else if (previousValue.fullRange == false) {
      document.querySelector('#fullRangeBtn').MaterialSwitch.off();
    } else {
      document.querySelector('#fullRangeBtn').MaterialSwitch.on();
    }
  });

  console.log('%c[index.js, loadUserDataCb]', 'color: green;', 'Load stored gameMode preferences.');
  getData('gameMode', function(previousValue) {
    const isForceGMVariant = checkForceGMVariant();
    if (isForceGMVariant) {
      // The ForceGM variant makes the TV use its Game Mode by itself, and the setting does not go together with that: it is off for
      // the streams of this variant and its row is not shown. The stored choice is kept for the standard variant.
      document.querySelector('#gameModeBtn').MaterialSwitch.off();
      $('#gameModeMenu').closest('.setting-option').addClass('hide-container');
      return;
    }
    if (previousValue.gameMode == null) {
      document.querySelector('#gameModeBtn').MaterialSwitch.off(); // Never force Game Mode without an explicit user choice
      if (isForceGMVariant || parseFloat(platformVer) === 5.5) {
        document.querySelector('#gameModeBtn').MaterialSwitch.disable(); // Disable the switch to prevent user interaction
      }
    } else if (previousValue.gameMode == false) {
      document.querySelector('#gameModeBtn').MaterialSwitch.off();
    } else {
      document.querySelector('#gameModeBtn').MaterialSwitch.on();
    }
  });

  console.log('%c[index.js, loadUserDataCb]', 'color: green;', 'Load stored optimizeBitrate preferences.');
  getData('optimizeBitrate', function(previousValue) {
    if (previousValue.optimizeBitrate == null) {
      document.querySelector('#optimizeBitrateBtn').MaterialSwitch.off(); // Set the default state
    } else if (previousValue.optimizeBitrate == false) {
      document.querySelector('#optimizeBitrateBtn').MaterialSwitch.off();
    } else {
      document.querySelector('#optimizeBitrateBtn').MaterialSwitch.on();
    }
  });

  console.log('%c[index.js, loadUserDataCb]', 'color: green;', 'Load stored volumeBar preferences.');
  getData('volumeBar', function(previousValue) {
    if (previousValue.volumeBar == null || previousValue.volumeBar == true) {
      document.querySelector('#volumeBarBtn').MaterialSwitch.on(); // On by default
    } else {
      document.querySelector('#volumeBarBtn').MaterialSwitch.off();
    }
  });

  console.log('%c[index.js, loadUserDataCb]', 'color: green;', 'Load stored disableWarnings preferences.');
  getData('disableWarnings', function(previousValue) {
    if (previousValue.disableWarnings == null) {
      document.querySelector('#disableWarningsBtn').MaterialSwitch.off(); // Set the default state
    } else if (previousValue.disableWarnings == false) {
      document.querySelector('#disableWarningsBtn').MaterialSwitch.off();
    } else {
      document.querySelector('#disableWarningsBtn').MaterialSwitch.on();
    }
  });

  console.log('%c[index.js, loadUserDataCb]', 'color: green;', 'Load stored performanceStats preferences.');
  getData('performanceStats', function(previousValue) {
    if (previousValue.performanceStats == null) {
      document.querySelector('#performanceStatsBtn').MaterialSwitch.off(); // Set the default state
      if (typeof currentPerformanceStatsLevel !== 'undefined') {
        currentPerformanceStatsLevel = 0;
      }
    } else if (previousValue.performanceStats == false) {
      document.querySelector('#performanceStatsBtn').MaterialSwitch.off();
      if (typeof currentPerformanceStatsLevel !== 'undefined') {
        currentPerformanceStatsLevel = 0;
      }
    } else {
      document.querySelector('#performanceStatsBtn').MaterialSwitch.on();
      if (typeof currentPerformanceStatsLevel !== 'undefined') {
        currentPerformanceStatsLevel = 2;
      }
    }
  });

  console.log('%c[index.js, loadUserDataCb]', 'color: green;', 'Load stored statsPosition preferences.');
  getData('statsPosition', function(previousValue) {
    if (typeof applyStatsPosition === 'function') {
      applyStatsPosition(previousValue ? previousValue.statsPosition : 'top-left');
    }
  });

  console.log('%c[index.js, loadUserDataCb]', 'color: green;', 'Load stored speculativeRfi preferences.');
  getData('speculativeRfi', function(previousValue) {
    if (previousValue.speculativeRfi == null) {
      document.querySelector('#speculativeRfiBtn').MaterialSwitch.off(); // Set the default state
    } else if (previousValue.speculativeRfi == false) {
      document.querySelector('#speculativeRfiBtn').MaterialSwitch.off();
    } else {
      document.querySelector('#speculativeRfiBtn').MaterialSwitch.on();
    }
  });

  console.log('%c[index.js, loadUserDataCb]', 'color: green;', 'Load stored sdr10Bit preferences.');
  getData('sdr10Bit', function(previousValue) {
    if (previousValue.sdr10Bit == true) {
      document.querySelector('#sdr10BitBtn').MaterialSwitch.on();
    } else {
      document.querySelector('#sdr10BitBtn').MaterialSwitch.off();
    }
  });

  console.log('%c[index.js, loadUserDataCb]', 'color: green;', 'Load stored virtualDisplay preferences.');
  getData('virtualDisplay', function(previousValue) {
    if (previousValue.virtualDisplay != null) {
      $('.virtualDisplayMenu li').each(function() {
        if ($(this).data('value') === previousValue.virtualDisplay) {
          $('#selectVirtualDisplay').text($(this).text()).attr('data-value', previousValue.virtualDisplay).data('value', previousValue.virtualDisplay);
        }
      });
    }
  });

  console.log('%c[index.js, loadUserDataCb]', 'color: green;', 'Load stored scaleFactor preferences.');
  getData('scaleFactor', function(previousValue) {
    if (previousValue.scaleFactor != null) {
      var storedScale = String(previousValue.scaleFactor);
      $('.scaleFactorMenu li').each(function() {
        if (String($(this).data('value')) === storedScale) {
          $('#selectScaleFactor').text($(this).text()).attr('data-value', storedScale).data('value', storedScale);
        }
      });
    }
  });

  console.log('%c[index.js, loadUserDataCb]', 'color: green;', 'Load stored continuousAudio preferences.');
  getData('continuousAudio', function(previousValue) {
    if (previousValue.continuousAudio == true) {
      document.querySelector('#continuousAudioBtn').MaterialSwitch.on();
    } else {
      document.querySelector('#continuousAudioBtn').MaterialSwitch.off();
    }
  });

  console.log('%c[index.js, loadUserDataCb]', 'color: green;', 'Load stored gcPersist preferences.');
  getData('gcPersist', function(previousValue) {
    if (previousValue.gcPersist == true) {
      document.querySelector('#gcPersistBtn').MaterialSwitch.on();
    } else {
      document.querySelector('#gcPersistBtn').MaterialSwitch.off();
    }
  });

  console.log('%c[index.js, loadUserDataCb]', 'color: green;', 'Load stored psEmulation preferences.');
  getData('psEmulation', function(previousValue) {
    if (previousValue.psEmulation == null || previousValue.psEmulation == true) {
      document.querySelector('#psEmulationBtn').MaterialSwitch.on();
    } else {
      document.querySelector('#psEmulationBtn').MaterialSwitch.off();
    }
  });
}

function loadHTTPCerts() {
  console.log('%c[index.js, loadHTTPCerts]', 'color: green;', 'Loading stored HTTP certificates...');
  openIndexDB(loadHTTPCertsCb);
}

function loadHTTPCertsCb() {
  console.log('%c[index.js, loadHTTPCertsCb]', 'color: green;', 'Load the HTTP certificate and unique ID if they are already available.');
  getData('cert', function(savedCert) {
    if (savedCert && savedCert.cert &&
        typeof savedCert.cert.cert === 'string' && savedCert.cert.cert &&
        typeof savedCert.cert.privateKey === 'string' && savedCert.cert.privateKey) { // We have a valid saved cert
      pairingCert = savedCert.cert;
    }

    getData('uniqueid', function(savedUniqueid) {
      if (savedUniqueid && savedUniqueid.uniqueid != null) { // We have a saved uniqueid
        myUniqueid = savedUniqueid.uniqueid;
      } else {
        myUniqueid = uniqueid();
        storeData('uniqueid', myUniqueid, null);
      }

      if (!pairingCert) { // We couldn't load a cert. Let's attempt to generate a new one.
        console.warn('%c[index.js, loadHTTPCertsCb]', 'color: green;', 'Warning: Local certificate not found! Generating a new one...');
        sendMessage('makeCert', []).then(function(cert) {
          if (!cert || !cert.cert || !cert.privateKey) {
            throw new Error('Generated pairing certificate is incomplete');
          }
          storeData('cert', cert, null);
          pairingCert = cert;
          console.info('%c[index.js, loadHTTPCertsCb]', 'color: green;', 'Generated new certificate.');
          return sendMessage('httpInit', [pairingCert.cert, pairingCert.privateKey, myUniqueid]);
        }).then(function() {
          restoreUiAfterWasmLoad();
        }, function(failedCertOrInit) {
          console.error('%c[index.js, loadHTTPCertsCb]', 'color: green;', 'Error: Failed certificate generation or HTTP initialization! Returned error was: ', failedCertOrInit + '!');
          $('#wasmSpinnerMessage').text(t('Moonlight could not create its pairing certificate. Please restart Moonlight.'));
        });
      } else {
        sendMessage('httpInit', [pairingCert.cert, pairingCert.privateKey, myUniqueid]).then(function(ret) {
          restoreUiAfterWasmLoad();
        }, function(failedInit) {
          console.error('%c[index.js, loadHTTPCertsCb]', 'color: green;', 'Error: Failed HTTP initialization! Returned error was: ', failedInit + '!');
          $('#wasmSpinnerMessage').text(t('Moonlight could not create its pairing certificate. Please restart Moonlight.'));
        });
      }

      // load previously connected hosts, which have been killed into an object, and revive them back into a class
      getData('hosts', function(previousValue) {
        hosts = previousValue.hosts != null ? previousValue.hosts : {};
        for (var hostUID in hosts) { // Programmatically add each new host
          if (!Object.prototype.hasOwnProperty.call(hosts, hostUID)) {
            continue;
          }
          if ((typeof isValidServerUid === 'function' && !isValidServerUid(hostUID)) ||
              !hosts[hostUID] || typeof hosts[hostUID] !== 'object') {
            console.warn('%c[index.js, loadHTTPCertsCb]', 'color: green;', 'Warning: Skipping stored host with invalid server UID.');
            delete hosts[hostUID];
            continue;
          }
          var revivedHost = new NvHTTP(hosts[hostUID].address, myUniqueid, hosts[hostUID].userEnteredAddress, hosts[hostUID].macAddress);
          Object.assign(revivedHost, hosts[hostUID]);
          revivedHost._memCachedApplist = null; // Prevent using the app list cache from a previous session
          // Reset transient runtime fields so serialized null poll callbacks never stall future polling
          revivedHost._pollCompletionCallbacks = [];
          revivedHost._pollCount = 0;
          revivedHost._consecutivePollFailures = 0;
          revivedHost._pairingRequest = null;
          revivedHost._pairingGeneration = 0;
          revivedHost.currentGame = 0;
          revivedHost.currentGameUuid = '';
          revivedHost.httpPort = hosts[hostUID].httpPort || ((hosts[hostUID].httpsPort || 47984) + 5);
          revivedHost.httpsPort = hosts[hostUID].httpsPort || (revivedHost.httpPort - 5);
          revivedHost.externalPort = hosts[hostUID].externalPort || revivedHost.httpPort;
          revivedHost.serverUid = hostUID;
          revivedHost.externalIP = hosts[hostUID].externalIP;
          revivedHost.hostname = hosts[hostUID].hostname;
          revivedHost.ppkstr = hosts[hostUID].ppkstr;
          revivedHost.autoWolEnabled = hosts[hostUID].autoWolEnabled || false;
          // Whether the host is online is not known until it answers: what was stored is the state of the last session, and a
          // computer that is switched off showed as online until the first request to it timed out
          revivedHost.online = null;
          hosts[hostUID] = revivedHost;
          addHostToGrid(revivedHost);
        }
        isHostsLoaded = true;
        // Load stored preview app lists and update Smart Hub Preview tiles.
        // Using the persisted list avoids requiring live host connections at startup.
        getData('previewApps', function(storedPreview) {
          var loadedPreview = (storedPreview.previewApps != null) ? storedPreview.previewApps : {};
          var prunedOrphans = false;
          Object.keys(loadedPreview).forEach(function(uid) {
            if (!hosts[uid]) {
              prunedOrphans = true;
              return;
            }
            if (!Object.prototype.hasOwnProperty.call(_previewApps, uid)) {
              _previewApps[uid] = loadedPreview[uid];
            }
          });
          _isPreviewAppsLoaded = true;
          if (prunedOrphans) {
            savePreviewApps();
          }
          updatePreviewData();
        });
        console.log('%c[index.js, loadHTTPCertsCb]', 'color: green;', 'Loading previously connected hosts...');

        // Immediately start polling known hosts so they are ready for Smart Hub or instant clicks.
        // We wait for all known hosts to finish their initial ping before launching the subnet scanner
        // to guarantee that the 254 scanner requests don't choke the network stack and cause known hosts to timeout.
        startPollingHosts().then(() => {
          if (typeof startSubnetScanner === 'function') {
            if (!shouldRunStartupSubnetScan(hosts)) {
              // Every known host just answered, so the sweep of 254 addresses would find nothing new
              isSubnetScanFinished = true;
              logDiagnostic('Subnet scan skipped: every known host is online');
              return;
            }
            snackbarLog('Scanning the local network to discover new hosts...');
            // Stop background polling while sweeping the subnet to prevent network exhaustion
            stopPollingHosts();
            var subnetScanStartedAt = Date.now();
            logDiagnostic('Subnet scan started (' + Object.keys(hosts).length + ' known hosts, not all online)');
            var finishSubnetScan = function(outcome) {
              isSubnetScanFinished = true;
              logDiagnostic('Subnet scan finished in ' + (Date.now() - subnetScanStartedAt) + ' ms' + outcome);
              startPollingHosts();
            };
            startSubnetScanner().then(() => {
              finishSubnetScan('');
            }).catch(() => {
              finishSubnetScan(' (failed)');
            });
          } else {
            isSubnetScanFinished = true;
          }
        });
      });
    });
  });
}

// The sweep of the local network is 254 probes, 8 at a time, up to 3 s each on a quiet address, with the polling of
// the known hosts paused meanwhile. It is needed to find a host that is new or has a new address, so it only runs
// when there is no known host or one of them did not answer.
function shouldRunStartupSubnetScan(knownHosts) {
  var knownCount = 0;
  for (var serverUid in knownHosts) {
    if (!knownHosts[serverUid]) {
      continue;
    }
    knownCount += 1;
    if (!knownHosts[serverUid].online) {
      return true;
    }
  }
  return knownCount === 0;
}

function isPreviewDeepLinkOperationCurrent(generation, serverUid, host) {
  return previewDeepLinkGenerationGate.isCurrent(generation)
    && !removedHostUids[serverUid]
    && hosts[serverUid] === host;
}

function removeMissingHostFromPreview(serverUid) {
  if (Object.prototype.hasOwnProperty.call(_previewApps, serverUid)) {
    delete _previewApps[serverUid];
    savePreviewApps();
  }
  if (typeof updatePreviewData === 'function') updatePreviewData();
}

// Navigates to a specific host once it has been loaded and becomes available.
// Polls the hosts object at 1-second intervals for up to 30 seconds.
function waitForHostAndNavigate(serverUid) {
  var deepLinkGeneration = previewDeepLinkGenerationGate.begin();
  var attempts = 0;
  var interval = setInterval(function() {
    if (!previewDeepLinkGenerationGate.isCurrent(deepLinkGeneration)) {
      clearInterval(interval);
      return;
    }
    attempts++;
    var host = hosts[serverUid];

    if (host && (host.online || isSubnetScanFinished)) {
      clearInterval(interval);
      if (!isPreviewDeepLinkOperationCurrent(deepLinkGeneration, serverUid, host)) return;
      console.log('%c[index.js, waitForHostAndNavigate]', 'color: green;', 'Host found for deep link, navigating: ' + serverUid);
      hostChosen(host);
    } else if (!host && isHostsLoaded) {
      clearInterval(interval);
      console.warn('%c[index.js, waitForHostAndNavigate]', 'color: orange;', 'Host ' + serverUid + ' no longer exists in Moonlight.');
      snackbarLogLong('The selected host is no longer available on Moonlight.');
      removeMissingHostFromPreview(serverUid);
    } else if (attempts > 30) {
      clearInterval(interval);
      console.warn('%c[index.js, waitForHostAndNavigate]', 'color: orange;', 'Warning: Timed out waiting for host ' + serverUid + ' to load.');
      if (host && isPreviewDeepLinkOperationCurrent(deepLinkGeneration, serverUid, host)) {
        hostChosen(host); // Fallback to trigger offline error or Auto WOL
      }
    }
  }, 1000);
}

// Navigates to a specific app on a host from a Smart Hub Preview deep link.
// Waits for the host to load, then checks availability and whether the app still exists.
// - If the host is offline: removes it from preview and returns to the Moonlight home screen.
// - If the app no longer exists on the server: connects to the host and shows the current app list.
// - If the app exists: connects to the host and navigates directly to the app list.
function waitForHostAndNavigateToApp(serverUid, appId, appUuid) {
  var deepLinkGeneration = previewDeepLinkGenerationGate.begin();
  var attempts = 0;
  var interval = setInterval(function() {
    if (!previewDeepLinkGenerationGate.isCurrent(deepLinkGeneration)) {
      clearInterval(interval);
      return;
    }
    attempts++;
    var host = hosts[serverUid];

    if (host && (host.online || isSubnetScanFinished)) {
      clearInterval(interval);
      if (!isPreviewDeepLinkOperationCurrent(deepLinkGeneration, serverUid, host)) return;
      console.log('%c[index.js, waitForHostAndNavigateToApp]', 'color: green;', 'Host found for deep link, checking availability: ' + serverUid);

      // Check whether the host is online before trying to connect
      if (!host.online) {
        if (!isPreviewDeepLinkOperationCurrent(deepLinkGeneration, serverUid, host)) return;
        hostChosen(host, function() {
          // Success callback: The host is now online. Retry the deep link navigation.
          if (isPreviewDeepLinkOperationCurrent(deepLinkGeneration, serverUid, host)) {
            waitForHostAndNavigateToApp(serverUid, appId, appUuid);
          }
        });
        return;
      }

      // Host is online: check whether the requested app still exists
      host.getAppListWithCacheFlush().then(function(appList) {
        if (!isPreviewDeepLinkOperationCurrent(deepLinkGeneration, serverUid, host)) return;
        const sortedAppList = typeof orderHostApps === 'function'
          ? orderHostApps(appList, serverUid)
          : sortTitles(appList, 'ASC');

        if (_isSmartHubSupported) {
          // Preserve existing image paths from the previous preview cache
          var oldApps = (_previewApps[serverUid] && _previewApps[serverUid].apps) || [];

          // Update the preview with the latest app list from this successful connection
          _previewApps[serverUid] = {
            hostname: host.hostname,
            address: host.address,
            apps: sortedAppList.map(function(app) {
              var oldApp = oldApps.find(function(a) {
                return (app.uuid && a.uuid && a.uuid === app.uuid) || a.id === app.id;
              });
              var newApp = {
                id: app.id, title: app.title
              };
              if (app.uuid) {
                newApp.uuid = app.uuid;
              }
              if (oldApp) {
                if (oldApp.imageUri) {
                  newApp.imageUri = oldApp.imageUri;
                }
                if (oldApp.txtPath) {
                  newApp.txtPath = oldApp.txtPath;
                }
              }
              return newApp;
            })
          };
          savePreviewApps();
          updatePreviewData();
        }

        // Prefer stable Vibepollo UUID matching when available, falling back to numeric appId.
        var matchedApp = (appUuid && appList.find(function(app) {
          return app.uuid && app.uuid === appUuid;
        })) || appList.find(function(app) {
          return app.id === appId;
        });
        var targetAppId = matchedApp ? matchedApp.id : appId;
        if (matchedApp) {
          // App still exists: connect, show the app list, and auto-launch the app
          console.log('%c[index.js, waitForHostAndNavigateToApp]', 'color: green;', 'App ' + targetAppId + ' found, launching app from deep link.');
          if (!isPreviewDeepLinkOperationCurrent(deepLinkGeneration, serverUid, host)) return;
          hostChosen(host);
          // Wait for the app list to render, then scroll to the app and launch it automatically.
          // This ensures the app list is in the navigation stack so Back returns correctly:
          // streaming session → app list → Moonlight home screen.
          var gameStartAttempts = 0;
          var gameStartInterval = setInterval(function() {
            if (!isPreviewDeepLinkOperationCurrent(deepLinkGeneration, serverUid, host)) {
              clearInterval(gameStartInterval);
              return;
            }
            gameStartAttempts++;
            var gameContainer = document.getElementById('game-container-' + targetAppId);
            if (gameContainer) {
              clearInterval(gameStartInterval);
              gameContainer.scrollIntoView({ behavior: 'smooth', block: 'center' });
              if (isPreviewDeepLinkOperationCurrent(deepLinkGeneration, serverUid, host)) {
                startGame(host, targetAppId);
              }
            } else if (gameStartAttempts > 30) {
              clearInterval(gameStartInterval);
              console.warn('%c[index.js, waitForHostAndNavigateToApp]', 'color: orange;', 'Warning: Timed out waiting for game container for app ' + targetAppId + ' to appear.');
            }
          }, 200);
        } else {
          // App no longer exists: connect to host and show the current app list
          console.warn('%c[index.js, waitForHostAndNavigateToApp]', 'color: orange;', 'App ' + appId + ' not found on host, showing current app list.');
          snackbarLogLong('The selected app is no longer available on this host. Showing the current app list.');
          if (isPreviewDeepLinkOperationCurrent(deepLinkGeneration, serverUid, host)) hostChosen(host);
        }
      }, function() {
        // Could not fetch app list (host may have gone offline during the check)
        if (isPreviewDeepLinkOperationCurrent(deepLinkGeneration, serverUid, host)) hostChosen(host);
      });
    } else if (!host && isHostsLoaded) {
      clearInterval(interval);
      console.warn('%c[index.js, waitForHostAndNavigateToApp]', 'color: orange;', 'Host ' + serverUid + ' no longer exists in Moonlight.');
      snackbarLogLong('The selected host is no longer available on Moonlight.');
      removeMissingHostFromPreview(serverUid);
    } else if (attempts > 30) { // 30s timeout
      clearInterval(interval);
      console.warn('%c[index.js, waitForHostAndNavigateToApp]', 'color: orange;', 'Warning: Timed out waiting for host ' + serverUid + ' to load.');
      if (host && isPreviewDeepLinkOperationCurrent(deepLinkGeneration, serverUid, host)) {
        hostChosen(host); // Fallback to trigger offline error or Auto WOL
      }
    }
  }, 1000);
}

// Handles deep link navigation when the app is launched from a Smart Hub Preview tile.
// Reads the PAYLOAD from AppControl data and navigates to the appropriate host and app.
function handleDeepLink() {
  if (!_isSmartHubSupported) {
    return;
  }
  try {
    var reqAppControl = tizen.application.getCurrentApplication().getRequestedAppControl();
    if (!reqAppControl) {
      console.warn('%c[index.js, handleDeepLink]', 'color: green;', 'Warning: No requested app control found, skipping deep link handling!');
      return;
    }

    var appControlData = reqAppControl.appControl.data;
    console.log('%c[index.js, handleDeepLink]', 'color: green;', 'App control data: ' + JSON.stringify(appControlData));

    for (var i = 0; i < appControlData.length; i++) {
      if (appControlData[i].key === 'PAYLOAD') {
        var payload = JSON.parse(appControlData[i].value[0]);
        var actionData = JSON.parse(payload.values);
        console.log('%c[index.js, handleDeepLink]', 'color: green;', 'Deep link action data: ', actionData);

        if (actionData.serverUid && (actionData.appUuid || (actionData.appId !== null && actionData.appId !== undefined))) {
          // App-level deep link from a preview tile: navigate to the specific host and app
          waitForHostAndNavigateToApp(actionData.serverUid, actionData.appId, actionData.appUuid);
        } else if (actionData.serverUid) {
          // Host-level deep link: navigate to the host's app list
          waitForHostAndNavigate(actionData.serverUid);
        }
        break;
      }
    }
  } catch (e) {
    console.error('%c[index.js, handleDeepLink]', 'color: green;', 'Error: No deep link or error processing it: ' + e.message);
  }
}

// Builds Smart Hub Preview tiles from the cached per-host app lists and sends the
// preview data to the background service, which calls webapis.preview.setPreviewData().
// The webapis.preview API is only accessible from within a Tizen background service.
// The preview is populated only from successfully connected hosts (stored in _previewApps).
function updatePreviewData() {
  try {
    var packageId = tizen.application.getCurrentApplication().appInfo.packageId;
    if (!_isSmartHubSupported) {
      console.log('%c[index.js, updatePreviewData]', 'color: green;', 'Smart Hub Preview is not supported on this device. Skipping!');
      return;
    }

    // Build one section per host that has a cached app list
    // Smart Hub supports a maximum of 40 tiles across all sections
    var sections = [];
    var totalTiles = 0;
    var SMART_HUB_MAX_TILES = 40;
    Object.keys(_previewApps).forEach(function(serverUid) {
      var entry = _previewApps[serverUid];
      if (!entry || !entry.apps || entry.apps.length === 0) {
        console.error('%c[index.js, updatePreviewData]', 'color: green;', 'Error: No apps found for host ' + serverUid);
        return;
      }

      // Stop adding sections once the Smart Hub tile limit is reached
      if (totalTiles >= SMART_HUB_MAX_TILES) {
        return;
      }

      // Only include apps that have a valid image_url because Samsung Smart Hub
      // rejects preview payloads containing tiles without the mandatory image_url.
      var remainingTiles = SMART_HUB_MAX_TILES - totalTiles;
      var apps = entry.apps.filter(function(app) {
        return Boolean(app && app.imageUri);
      }).slice(0, remainingTiles);

      // Create a tile for each app in the host's app list, including the title, subtitle, and action data
      var tiles = apps.map(function(app, index) {
        // Each tile object accepts a `position` attribute. By explicitly setting
        // the global position, we override the native behavior and enforce our
        // custom sorting (A-Z or Z-A).
        var tileAction = {
          serverUid: serverUid, address: entry.address, appId: app.id
        };
        if (app.uuid) {
          tileAction.appUuid = app.uuid;
        }
        var tile = {
          title: app.title,
          subtitle: entry.hostname,
          action_data: JSON.stringify(tileAction),
          is_playable: true,
          position: totalTiles + index
        };
        if (app.imageUri) {
          tile.image_url = app.imageUri;
        }
        if (app.txtPath) {
          tile.txtPath = app.txtPath;
        }
        return tile;
      });

      // Update the total tile count after adding this host's tiles
      totalTiles += tiles.length;

      // Only add the section if it contains tiles
      if (tiles.length > 0) {
        sections.push({
          title: entry.hostname, tiles: tiles
        });
      }
    });

    if (sections.length === 0) {
      console.log('%c[index.js, updatePreviewData]', 'color: green;', 'No preview app data found, clearing Smart Hub Preview.');
    }

    var previewData = {
      sections: sections
    };
    var serviceId = packageId + '.service';

    console.log('%c[index.js, updatePreviewData]', 'color: green;', 'Launching Smart Hub service with preview data: ', previewData);

    // Set up local message port to receive responses from the service
    if (_smartHubLocalMessagePort && _smartHubMessagePortListener !== null) {
      try {
        _smartHubLocalMessagePort.removeMessagePortListener(_smartHubMessagePortListener);
      } catch (e) {
        // Ignore listener removal errors
        console.error('%c[index.js, updatePreviewData]', 'color: green;', 'Error removing previous Smart Hub message port listener: ' + e.message);
      }
    }
    _smartHubLocalMessagePort = tizen.messageport.requestLocalMessagePort(packageId);
    _smartHubMessagePortListener = _smartHubLocalMessagePort.addMessagePortListener(function(uiData) {
      var serviceMsg = uiData && uiData[0] ? uiData[0].value : '';
      console.log('%c[index.js, updatePreviewData]', 'color: green;', 'Received from Smart Hub service: ' + serviceMsg);
      if (typeof logDiagnostic === 'function' && (
        serviceMsg.indexOf('Preview set successfully') === 0
        || serviceMsg.indexOf('Preview data setting failed') === 0
        || serviceMsg.indexOf('Preview data setting exception') === 0
      )) {
        logDiagnostic('Smart Hub: ' + serviceMsg);
      }
      if (serviceMsg === 'Service stopping...' || serviceMsg === 'Service exiting...') {
        try {
          _smartHubLocalMessagePort.removeMessagePortListener(_smartHubMessagePortListener);
          _smartHubMessagePortListener = null;
        } catch (e) {
          // Ignore listener removal errors
          console.error('%c[index.js, updatePreviewData]', 'color: green;', 'Error removing Smart Hub message port listener: ' + e.message);
        }
      }
    });

    // Launch the background service with the preview data via AppControl
    tizen.application.launchAppControl(
      new tizen.ApplicationControl(
        'http://tizen.org/appcontrol/operation/pick', null, 'image/jpeg', null,
        [new tizen.ApplicationControlData('Preview', [JSON.stringify(previewData)])]
      ),
      serviceId, function() {
        console.log('%c[index.js, updatePreviewData]', 'color: green;', 'Preview data sent to service: ' + serviceId);
      }, function(err) {
        console.error('%c[index.js, updatePreviewData]', 'color: green;', 'Failed to launch Smart Hub service: ' + err.message);
        if (typeof logDiagnostic === 'function') {
          logDiagnostic('Smart Hub: Failed to launch service: ' + err.message);
        }
      }
    );
  } catch (e) {
    console.error('%c[index.js, updatePreviewData]', 'color: green;', 'Error while updating Smart Hub preview data: ' + e.message);
  }
}

// Synchronizes Smart Hub Preview cache when a host's app list is refreshed outside showApps()
// (for example via Host Menu "Refresh apps" or background polling).
function syncPreviewAppsForHost(host, appList, forceUpdate) {
  if (!_isSmartHubSupported || !host || !host.serverUid || !Array.isArray(appList)) {
    return;
  }
  if (typeof removedHostUids !== 'undefined' && removedHostUids[host.serverUid]) {
    return;
  }
  if (typeof hosts !== 'undefined' && hosts[host.serverUid] && hosts[host.serverUid] !== host) {
    return;
  }

  if (appList.length === 0) {
    if (Object.prototype.hasOwnProperty.call(_previewApps, host.serverUid)) {
      delete _previewApps[host.serverUid];
      savePreviewApps();
      updatePreviewData();
    } else if (forceUpdate) {
      updatePreviewData();
    }
    return;
  }

  var sortedAppList = typeof orderHostApps === 'function'
    ? orderHostApps(appList, host.serverUid)
    : sortTitles(appList, 'ASC');
  var existingEntry = _previewApps[host.serverUid];
  var oldApps = (existingEntry && existingEntry.apps) || [];

  var nextApps = sortedAppList.map(function(app) {
    var oldApp = oldApps.find(function(a) {
      return (app.uuid && a.uuid && a.uuid === app.uuid) || a.id === app.id;
    });
    var newApp = {
      id: app.id,
      title: app.title
    };
    if (app.uuid) {
      newApp.uuid = app.uuid;
    }
    if (oldApp) {
      if (oldApp.imageUri) newApp.imageUri = oldApp.imageUri;
      if (oldApp.txtPath) newApp.txtPath = oldApp.txtPath;
    }
    return newApp;
  });

  var changed = Boolean(forceUpdate)
    || !existingEntry
    || existingEntry.hostname !== host.hostname
    || existingEntry.address !== host.address
    || oldApps.length !== nextApps.length
    || nextApps.some(function(app, idx) {
      return !oldApps[idx] || oldApps[idx].id !== app.id || oldApps[idx].title !== app.title;
    });

  if (!changed) {
    return;
  }

  _previewApps[host.serverUid] = {
    hostname: host.hostname,
    address: host.address,
    apps: nextApps
  };
  savePreviewApps();
  updatePreviewData();
}

window.onHostAppListRefreshed = syncPreviewAppsForHost;

function probeSmartHubSupport() {
  return new Promise(function(resolve) {
    // Check localStorage cache first
    var cached = localStorage.getItem('smartHubSupported');
    if (cached !== null) {
      _isSmartHubSupported = cached === 'true';
      console.log('%c[index.js, probeSmartHubSupport]', 'color: green;', 'Smart Hub support (cached): ' + _isSmartHubSupported);
      resolve();
      return;
    }

    // First launch: probe the service
    var packageId = tizen.application.getCurrentApplication().appInfo.packageId;
    var serviceId = packageId + '.service';

    try {
      var probePort = tizen.messageport.requestLocalMessagePort(packageId);
      var probeListener = probePort.addMessagePortListener(function(data) {
        var key = data[0].key;
        if (key !== 'PROBE') {
          return;
        }

        var value = data[0].value;
        _isSmartHubSupported = (value === 'SMART_HUB_SUPPORTED');
        localStorage.setItem('smartHubSupported', String(_isSmartHubSupported));
        console.log('%c[index.js, probeSmartHubSupport]', 'color: green;', 'Smart Hub support (probed): ' + _isSmartHubSupported);
        try {
          probePort.removeMessagePortListener(probeListener);
        } catch(e) {
          console.error('%c[index.js, probeSmartHubSupport]', 'color: green;', 'Error removing Smart Hub probe listener: ' + e.message);
        }
        resolve();
      });

      // Launch service with Probe request
      tizen.application.launchAppControl(
        new tizen.ApplicationControl(
          'http://tizen.org/appcontrol/operation/pick', null, null, null,
          [new tizen.ApplicationControlData('Probe', ['check'])]
        ),
        serviceId, function() {
          console.log('%c[index.js, probeSmartHubSupport]', 'color: green;', 'Probe sent to service.');
        }, function(err) {
          // Service launch failed — assume not supported
          console.warn('%c[index.js, probeSmartHubSupport]', 'color: green;', 'Probe failed: ' + err.message);
          _isSmartHubSupported = false;
          localStorage.setItem('smartHubSupported', 'false');
          resolve();
        }
      );
    } catch (e) {
      console.warn('%c[index.js, probeSmartHubSupport]', 'color: green;', 'Error probing Smart Hub support: ' + e.message);
      _isSmartHubSupported = false;
      localStorage.setItem('smartHubSupported', 'false');
      resolve();
    }
  });
}

function onWindowLoad() {
  console.log('%c[index.js, onWindowLoad]', 'color: green;', 'Moonlight\'s main window loaded.');

  initSamsungKeys();
  initSpecialKeys();
  loadUserData();

  probeSmartHubSupport().then(function() {
    // If stored preview apps finished loading before the Smart Hub probe completed,
    // push them to Smart Hub now that _isSmartHubSupported is known.
    if (_isSmartHubSupported && _isPreviewAppsLoaded) {
      updatePreviewData();
    }
    // Handle deep links from Smart Hub Preview tile clicks (initial launch)
    handleDeepLink();
    // Also handle deep links when the app is brought to the foreground via Smart Hub
    window.addEventListener('appcontrol', handleDeepLink);
  });
}

window.onload = onWindowLoad;

// Log visibility changes and stop an active stream when the app goes to the background to prevent TV resource issues
document.addEventListener('visibilitychange', function() {
  var isHidden = document.visibilityState === 'hidden';
  if (typeof Module !== 'undefined' && Module && typeof Module.setPageHidden === 'function') {
    Module.setPageHidden(isHidden);
  }
  var details = 'Page visibility changed to ' + document.visibilityState + ' (stream active: ' + isInGame + ')';

  // Record when the page becomes hidden
  if (isHidden) {
    pageHiddenTimestamp = Date.now();
  } else if (pageHiddenTimestamp !== 0) {
    // Calculate how long the page was hidden
    details += ' after being hidden for ' + (Date.now() - pageHiddenTimestamp) + ' ms';
    pageHiddenTimestamp = 0;
  }

  console.log('%c[index.js, visibilitychange]', 'color: green;', details + '.');
  logDiagnostic(details);

  // Check if the page becomes hidden while a stream session is active
  if (isHidden && isInGame === true) {
    console.log('%c[index.js, visibilitychange]', 'color: green;', 'Stopping the stream session because Moonlight went to the background.');
    if (cancelPendingStreamRetry(false)) {
      wasStreamStoppedInBackground = true;
    } else {
      try {
        // Stop the stream to prevent background video decoding and network usage
        Module.stopStream();
        wasStreamStoppedInBackground = true;
      } catch (error) {
        console.error('%c[index.js, visibilitychange]', 'color: green;', 'Error: Failed to stop the stream session: ' + error);
        setTvScreenSaver(true);
      }
    }
  } else if (isHidden && isStreamStartPending()) {
    cancelPendingStreamRetry(false);
    wasStreamStoppedInBackground = true;
  } else if (!isHidden && wasStreamStoppedInBackground) {
    // Notify the user that they can resume the game
    wasStreamStoppedInBackground = false;
    snackbarLogLong('The stream was stopped because Moonlight went to the background. Select the game again to resume streaming.');
  }
});

// Gamepad connected events
window.addEventListener('gamepadconnected', function(e) {
  const connectedGamepad = e.gamepad;
  const gamepadIndex = connectedGamepad.index;
  const rumbleFeedbackSwitch = document.getElementById('rumbleFeedbackSwitch');
  console.log('%c[index.js, gamepadconnected]', 'color: green;', 'Gamepad connected:\n' + JSON.stringify(connectedGamepad), connectedGamepad);
  logDiagnostic('Gamepad connected: ' + describeGamepad(connectedGamepad));
  snackbarLog('Gamepad %1$s has been connected.', gamepadIndex);
  // Check if the rumble feedback switch is checked
  if (rumbleFeedbackSwitch.checked) {
    // Check if the connected gamepad has a vibrationActuator associated with it
    if (connectedGamepad.vibrationActuator) {
      console.log('%c[index.js, gamepadconnected]', 'color: green;', 'Playing rumble on the connected gamepad ' + gamepadIndex + '...');
      connectedGamepad.vibrationActuator.playEffect('dual-rumble', {
        startDelay: 0,
        duration: 500,
        weakMagnitude: 0.5,
        strongMagnitude: 0.5,
      });
    } else {
      console.warn('%c[index.js, gamepadconnected]', 'color: green;', 'Warning: Connected gamepad ' + gamepadIndex + ' does not support the rumble feature!');
    }
  }
});

// Gamepad disconnected events
window.addEventListener('gamepaddisconnected', function(e) {
  const disconnectedGamepad = e.gamepad;
  const gamepadIndex = disconnectedGamepad.index;
  console.log('%c[index.js, gamepaddisconnected]', 'color: green;', 'Gamepad disconnected:\n' + JSON.stringify(disconnectedGamepad), disconnectedGamepad);
  snackbarLog('Gamepad %1$s has been disconnected.', gamepadIndex);
  console.warn('%c[index.js, gamepaddisconnected]', 'color: green;', 'Warning: Lost connection to gamepad ' + gamepadIndex + '. Please reconnect your gamepad!');
});
