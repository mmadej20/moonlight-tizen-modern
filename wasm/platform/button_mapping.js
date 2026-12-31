// Button mapping and stick calibration (Settings > Input Settings > Button mapping).
// Serializes profiles as "<16 targets>;<calibration or empty>;<63-byte id or *>" lines
// matching wasm/controller_mapping.hpp. Menus always use physical controller buttons.

var ButtonMapping = (function() {
  var MAPPED_BUTTON_COUNT = 16;
  var MAPPED_BUTTON_NONE = -1;
  var ALL_CONTROLLERS_ID = '*';
  var CONTROLLER_ID_BYTES = 63;
  var MAPPED_BUTTON_NAMES = [
    'A', 'B', 'X', 'Y', 'LB', 'RB', 'LT', 'RT',
    'SELECT', 'START', 'LS', 'RS',
    'D-PAD UP', 'D-PAD DOWN', 'D-PAD LEFT', 'D-PAD RIGHT'
  ];
  var CALIBRATION_MIN_RANGE = 0.25;
  var CALIBRATION_MAX_CENTRE = 0.5;
  var POLL_MS = 40;

  var state = emptyMappings();
  var selectedId = ALL_CONTROLLERS_ID;
  var openFlag = false;
  var calibrating = false;
  var calStep = 0; // 0: rest center, 1: rotate sticks, 2: confirm
  var calTimer = null;
  var calSamples = null;
  var calPadId = '';
  var calPadFullName = '';
  var calFocusIndex = 0;
  var focusIndex = 0;
  var rowIds = [];

  function identityButtons() {
    var buttons = [];
    for (var i = 0; i < MAPPED_BUTTON_COUNT; i++) {
      buttons.push(i);
    }
    return buttons;
  }

  function isIdentityButtons(buttons) {
    for (var i = 0; i < MAPPED_BUTTON_COUNT; i++) {
      if (buttons[i] !== i) {
        return false;
      }
    }
    return true;
  }

  function emptyMappings() {
    return { version: 1, controllers: Object.create(null) };
  }

  function isValidButtons(buttons) {
    if (!Array.isArray(buttons) || buttons.length !== MAPPED_BUTTON_COUNT) {
      return false;
    }
    for (var i = 0; i < buttons.length; i++) {
      var target = buttons[i];
      if (typeof target !== 'number' || !isFinite(target) || Math.floor(target) !== target ||
          target < MAPPED_BUTTON_NONE || target >= MAPPED_BUTTON_COUNT) {
        return false;
      }
    }
    return true;
  }

  function isCalibratedAxis(centre, minimum, maximum) {
    return typeof centre === 'number' && isFinite(centre) &&
      typeof minimum === 'number' && isFinite(minimum) &&
      typeof maximum === 'number' && isFinite(maximum) &&
      Math.abs(centre) <= CALIBRATION_MAX_CENTRE &&
      minimum >= -1 && maximum <= 1 &&
      centre - minimum >= CALIBRATION_MIN_RANGE &&
      maximum - centre >= CALIBRATION_MIN_RANGE;
  }

  function isValidStick(stick) {
    return !!stick &&
      isCalibratedAxis(stick.centreX, stick.minX, stick.maxX) &&
      isCalibratedAxis(stick.centreY, stick.minY, stick.maxY);
  }

  function normalize(value) {
    var result = emptyMappings();
    if (!value || typeof value !== 'object' || !value.controllers || typeof value.controllers !== 'object') {
      return result;
    }
    Object.keys(value.controllers).forEach(function(id) {
      var entry = value.controllers[id];
      if (!entry || typeof entry !== 'object' || !id || /[\r\n]/.test(id)) {
        return;
      }
      var normalized = { name: typeof entry.name === 'string' ? entry.name : '' };
      if (isValidButtons(entry.buttons)) {
        normalized.buttons = entry.buttons.slice();
      }
      if (id !== ALL_CONTROLLERS_ID && Array.isArray(entry.sticks) && entry.sticks.length === 2 &&
          (isValidStick(entry.sticks[0]) || isValidStick(entry.sticks[1]))) {
        normalized.sticks = [
          isValidStick(entry.sticks[0]) ? Object.assign({}, entry.sticks[0]) : null,
          isValidStick(entry.sticks[1]) ? Object.assign({}, entry.sticks[1]) : null
        ];
      }
      var key = id === ALL_CONTROLLERS_ID ? ALL_CONTROLLERS_ID : streamControllerId(id);
      if (key && (normalized.buttons || normalized.sticks)) {
        result.controllers[key] = normalized;
      }
    });
    return result;
  }

  // Truncate to at most 63 UTF-8 bytes without splitting a multi-byte character.
  function streamControllerId(id) {
    var text = String(id || '');
    var bytes = 0;
    var end = 0;
    var i = 0;
    while (i < text.length) {
      var code = text.charCodeAt(i);
      var step = 1;
      if (code >= 0xD800 && code <= 0xDBFF && i + 1 < text.length) {
        var next = text.charCodeAt(i + 1);
        if (next >= 0xDC00 && next <= 0xDFFF) {
          code = ((code - 0xD800) << 10) + (next - 0xDC00) + 0x10000;
          step = 2;
        }
      }
      var length = code < 0x80 ? 1 : (code < 0x800 ? 2 : (code < 0x10000 ? 3 : 4));
      if (bytes + length > CONTROLLER_ID_BYTES) {
        break;
      }
      bytes += length;
      end += step;
      i += step;
    }
    return text.slice(0, end);
  }

  function formatStick(stick) {
    if (!isValidStick(stick)) {
      return '0,0,-1,1,-1,1';
    }
    return [
      stick.centreX.toFixed(4), stick.centreY.toFixed(4),
      stick.minX.toFixed(4), stick.maxX.toFixed(4),
      stick.minY.toFixed(4), stick.maxY.toFixed(4)
    ].join(',');
  }

  function serialize(mappings) {
    var normalized = normalize(mappings || state);
    var lines = [];
    Object.keys(normalized.controllers).forEach(function(id) {
      var entry = normalized.controllers[id];
      var buttons = isValidButtons(entry.buttons) ? entry.buttons : identityButtons();
      var cal = '';
      if (id !== ALL_CONTROLLERS_ID && Array.isArray(entry.sticks) &&
          (isValidStick(entry.sticks[0]) || isValidStick(entry.sticks[1]))) {
        cal = formatStick(entry.sticks[0]) + ',' + formatStick(entry.sticks[1]);
      }
      var safeId = streamControllerId(id).replace(/[\r\n]/g, '');
      if (safeId && (!isIdentityButtons(buttons) || cal !== '')) {
        lines.push(buttons.join(',') + ';' + cal + ';' + safeId);
      }
    });
    return lines.join('\n');
  }

  function translate(key) {
    return typeof t === 'function' ? t(key) : key;
  }

  function getConnectedPads() {
    var nav = typeof navigator !== 'undefined' ? navigator : null;
    if (!nav) {
      return [];
    }
    var raw = null;
    try {
      raw = typeof nav.getGamepads === 'function' ? nav.getGamepads() :
        (typeof nav.webkitGetGamepads === 'function' ? nav.webkitGetGamepads() : null);
    } catch (e) {
      return [];
    }
    if (!raw) {
      return [];
    }
    var list = [];
    var seen = {};
    for (var i = 0; i < raw.length; i++) {
      var pad = raw[i];
      if (pad && pad.connected !== false && pad.id) {
        var cid = streamControllerId(pad.id);
        if (cid && !seen[cid]) {
          seen[cid] = true;
          list.push({ id: cid, name: pad.id });
        }
      }
    }
    return list;
  }

  function getEntry(id, create) {
    if (!state.controllers[id]) {
      if (!create) {
        return { name: id === ALL_CONTROLLERS_ID ? '' : id, buttons: identityButtons(), sticks: null };
      }
      state.controllers[id] = { name: id === ALL_CONTROLLERS_ID ? '' : id, buttons: identityButtons(), sticks: null };
    }
    if (!isValidButtons(state.controllers[id].buttons)) {
      state.controllers[id].buttons = identityButtons();
    }
    return state.controllers[id];
  }

  function persist() {
    Object.keys(state.controllers).forEach(function(id) {
      var entry = state.controllers[id];
      var hasButtons = isValidButtons(entry.buttons) && !isIdentityButtons(entry.buttons);
      var hasSticks = id !== ALL_CONTROLLERS_ID && Array.isArray(entry.sticks) &&
        (isValidStick(entry.sticks[0]) || isValidStick(entry.sticks[1]));
      if (!hasButtons && !hasSticks) {
        delete state.controllers[id];
      }
    });
    if (typeof storeData === 'function') {
      storeData('buttonMappings', state, null);
    }
  }

  function load(raw) {
    state = normalize(raw);
  }

  function getMappings() {
    return state;
  }

  function getSerialized() {
    return serialize(state);
  }

  function availableTargets() {
    var targets = [{ id: ALL_CONTROLLERS_ID, label: translate('All controllers') }];
    var seen = {};
    seen[ALL_CONTROLLERS_ID] = true;
    getConnectedPads().forEach(function(pad) {
      if (!seen[pad.id]) {
        seen[pad.id] = true;
        targets.push({ id: pad.id, label: pad.name });
      }
    });
    Object.keys(state.controllers).forEach(function(id) {
      if (!seen[id]) {
        seen[id] = true;
        targets.push({ id: id, label: state.controllers[id].name || id });
      }
    });
    return targets;
  }

  function targetName(value) {
    if (value === MAPPED_BUTTON_NONE) {
      return translate('None');
    }
    return MAPPED_BUTTON_NAMES[value] || String(value);
  }

  function renderPanel() {
    if (typeof document === 'undefined') {
      return;
    }
    var listEl = document.getElementById('buttonMappingList');
    if (!listEl) {
      return;
    }
    var targets = availableTargets();
    var currentTarget = targets[0];
    for (var ti = 0; ti < targets.length; ti++) {
      if (targets[ti].id === selectedId) {
        currentTarget = targets[ti];
        break;
      }
    }
    selectedId = currentTarget.id;

    var entry = getEntry(selectedId, false);
    rowIds = ['mappingTarget'];
    var frag = document.createDocumentFragment();

    function makeRow(id, label, valueText) {
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.id = id;
      btn.className = 'ui-modal-row ui-fx';
      btn.setAttribute('role', 'menuitem');
      var lbl = document.createElement('span');
      lbl.className = 'ui-modal-row__label';
      lbl.textContent = label;
      var val = document.createElement('span');
      val.className = 'ui-modal-row__value';
      val.textContent = valueText;
      btn.appendChild(lbl);
      btn.appendChild(val);
      btn.addEventListener('click', function() {
        var idx = rowIds.indexOf(id);
        if (idx >= 0) {
          focusIndex = idx;
          applyFocus();
          accept();
        }
      });
      return btn;
    }

    frag.appendChild(makeRow('mappingTarget', translate('Controller'), currentTarget.label));

    for (var i = 0; i < MAPPED_BUTTON_COUNT; i++) {
      var rid = 'mappingBtn_' + i;
      rowIds.push(rid);
      frag.appendChild(makeRow(rid, MAPPED_BUTTON_NAMES[i], targetName(entry.buttons[i])));
    }

    if (selectedId !== ALL_CONTROLLERS_ID) {
      rowIds.push('buttonMappingCalibrate');
      var hasCal = Array.isArray(entry.sticks) && (isValidStick(entry.sticks[0]) || isValidStick(entry.sticks[1]));
      frag.appendChild(makeRow('buttonMappingCalibrate', translate('Calibrate sticks'),
        hasCal ? translate('Calibrated') : translate('Not calibrated')));
    }

    rowIds.push('buttonMappingReset');
    frag.appendChild(makeRow('buttonMappingReset', translate('Reset controller mapping'), ''));
    rowIds.push('buttonMappingClose');
    frag.appendChild(makeRow('buttonMappingClose', translate('Close'), ''));

    listEl.innerHTML = '';
    listEl.appendChild(frag);
    if (focusIndex >= rowIds.length) {
      focusIndex = rowIds.length - 1;
    }
    if (focusIndex < 0) {
      focusIndex = 0;
    }
    applyFocus();
  }

  function applyFocus() {
    var listEl = document.getElementById('buttonMappingList');
    if (!listEl) {
      return;
    }
    var items = listEl.querySelectorAll('.ui-modal-row');
    for (var i = 0; i < items.length; i++) {
      var active = i === focusIndex;
      items[i].classList.toggle('hovered', active);
      if (active && typeof items[i].scrollIntoView === 'function') {
        items[i].scrollIntoView({ block: 'nearest' });
      }
    }
  }

  function stepValue(delta) {
    if (calibrating) {
      return;
    }
    var rowId = rowIds[focusIndex];
    if (!rowId) {
      return;
    }
    if (rowId === 'mappingTarget') {
      var targets = availableTargets();
      var idx = 0;
      for (var i = 0; i < targets.length; i++) {
        if (targets[i].id === selectedId) {
          idx = i;
          break;
        }
      }
      idx = (idx + delta + targets.length) % targets.length;
      selectedId = targets[idx].id;
      renderPanel();
      return;
    }
    if (rowId.indexOf('mappingBtn_') === 0) {
      var bIndex = parseInt(rowId.slice('mappingBtn_'.length), 10);
      var entry = getEntry(selectedId, true);
      var range = MAPPED_BUTTON_COUNT + 1; // -1..15
      var cur = entry.buttons[bIndex] + 1;
      cur = (cur + delta + range) % range;
      entry.buttons[bIndex] = cur - 1;
      persist();
      renderPanel();
    }
  }

  function applyCalibrationFocus() {
    var contBtn = document.getElementById('buttonCalibrationContinue');
    var cancelBtn = document.getElementById('buttonCalibrationCancel');
    if (contBtn) contBtn.classList.toggle('hovered', calFocusIndex === 0);
    if (cancelBtn) cancelBtn.classList.toggle('hovered', calFocusIndex === 1);
  }

  function move(delta) {
    if (calibrating) {
      calFocusIndex = (calFocusIndex + (delta > 0 ? 1 : -1) + 2) % 2;
      applyCalibrationFocus();
      return;
    }
    if (rowIds.length === 0) {
      return;
    }
    focusIndex = (focusIndex + delta + rowIds.length) % rowIds.length;
    applyFocus();
  }

  function stopCalibrationTimer() {
    if (calTimer !== null) {
      clearInterval(calTimer);
      calTimer = null;
    }
  }

  function readCalPadAxes() {
    var nav = typeof navigator !== 'undefined' ? navigator : null;
    if (!nav) {
      return null;
    }
    var raw = null;
    try {
      raw = typeof nav.getGamepads === 'function' ? nav.getGamepads() :
        (typeof nav.webkitGetGamepads === 'function' ? nav.webkitGetGamepads() : null);
    } catch (e) {
      return null;
    }
    if (!raw) {
      return null;
    }
    for (var i = 0; i < raw.length; i++) {
      var p = raw[i];
      if (p && p.id && streamControllerId(p.id) === calPadId && p.axes && p.axes.length >= 4) {
        var out = [];
        for (var a = 0; a < 4; a++) {
          if (typeof p.axes[a] !== 'number' || !isFinite(p.axes[a])) {
            return null;
          }
          out.push(Math.max(-1, Math.min(1, p.axes[a])));
        }
        calPadFullName = p.id;
        return out;
      }
    }
    return null;
  }

  function renderCalibration() {
    var titleEl = document.getElementById('buttonCalibrationTitle');
    var textEl = document.getElementById('buttonCalibrationText');
    var valuesEl = document.getElementById('buttonCalibrationValues');
    var contEl = document.getElementById('buttonCalibrationContinueLabel');
    if (!titleEl || !textEl || !valuesEl || !contEl) {
      return;
    }
    titleEl.textContent = translate('Calibrate sticks');
    if (calStep === 0) {
      textEl.textContent = translate('Release both sticks so they rest in the center, then press OK.');
      contEl.textContent = translate('Capture center');
    } else {
      textEl.textContent = translate('Move both sticks in full circles to their edges, then press OK.');
      contEl.textContent = translate('Save calibration');
    }
    if (calSamples) {
      var ls = calSamples[0];
      var rs = calSamples[1];
      valuesEl.textContent =
        'L: center (' + ls.centreX.toFixed(2) + ', ' + ls.centreY.toFixed(2) + ') ' +
        'range [' + ls.minX.toFixed(2) + '..' + ls.maxX.toFixed(2) + ', ' + ls.minY.toFixed(2) + '..' + ls.maxY.toFixed(2) + ']\n' +
        'R: center (' + rs.centreX.toFixed(2) + ', ' + rs.centreY.toFixed(2) + ') ' +
        'range [' + rs.minX.toFixed(2) + '..' + rs.maxX.toFixed(2) + ', ' + rs.minY.toFixed(2) + '..' + rs.maxY.toFixed(2) + ']';
    }
  }

  function startCalibration() {
    if (selectedId === ALL_CONTROLLERS_ID) {
      return;
    }
    calPadId = selectedId;
    calPadFullName = selectedId;
    calibrating = true;
    calStep = 0;
    calFocusIndex = 0;
    applyCalibrationFocus();
    calSamples = [
      { centreX: 0, centreY: 0, minX: 0, maxX: 0, minY: 0, maxY: 0 },
      { centreX: 0, centreY: 0, minX: 0, maxX: 0, minY: 0, maxY: 0 }
    ];
    var panel = document.getElementById('buttonMappingPanel');
    var calPanel = document.getElementById('buttonCalibrationPanel');
    if (panel) panel.style.display = 'none';
    if (calPanel) calPanel.style.display = 'flex';
    renderCalibration();
    stopCalibrationTimer();
    calTimer = setInterval(function() {
      if (typeof document !== 'undefined' && document.hidden) {
        return;
      }
      var axes = readCalPadAxes();
      if (!axes || !calSamples) {
        return;
      }
      if (calStep === 0) {
        calSamples[0].centreX = axes[0];
        calSamples[0].centreY = axes[1];
        calSamples[1].centreX = axes[2];
        calSamples[1].centreY = axes[3];
      } else if (calStep === 1) {
        calSamples[0].minX = Math.min(calSamples[0].minX, axes[0]);
        calSamples[0].maxX = Math.max(calSamples[0].maxX, axes[0]);
        calSamples[0].minY = Math.min(calSamples[0].minY, axes[1]);
        calSamples[0].maxY = Math.max(calSamples[0].maxY, axes[1]);
        calSamples[1].minX = Math.min(calSamples[1].minX, axes[2]);
        calSamples[1].maxX = Math.max(calSamples[1].maxX, axes[2]);
        calSamples[1].minY = Math.min(calSamples[1].minY, axes[3]);
        calSamples[1].maxY = Math.max(calSamples[1].maxY, axes[3]);
      }
      renderCalibration();
    }, POLL_MS);
  }

  function closeCalibration() {
    stopCalibrationTimer();
    calibrating = false;
    var panel = document.getElementById('buttonMappingPanel');
    var calPanel = document.getElementById('buttonCalibrationPanel');
    if (calPanel) calPanel.style.display = 'none';
    if (panel) panel.style.display = 'flex';
    renderPanel();
  }

  function advanceCalibration() {
    if (calStep === 0) {
      var axes = readCalPadAxes();
      if (!axes) {
        if (typeof snackbarLog === 'function') {
          snackbarLog(translate('Connect this controller before calibrating its sticks.'));
        }
        return;
      }
      calSamples[0].centreX = axes[0];
      calSamples[0].centreY = axes[1];
      calSamples[0].minX = axes[0];
      calSamples[0].maxX = axes[0];
      calSamples[0].minY = axes[1];
      calSamples[0].maxY = axes[1];
      calSamples[1].centreX = axes[2];
      calSamples[1].centreY = axes[3];
      calSamples[1].minX = axes[2];
      calSamples[1].maxX = axes[2];
      calSamples[1].minY = axes[3];
      calSamples[1].maxY = axes[3];
      calStep = 1;
      renderCalibration();
      return;
    }
    var sticks = [
      isValidStick(calSamples[0]) ? Object.assign({}, calSamples[0]) : null,
      isValidStick(calSamples[1]) ? Object.assign({}, calSamples[1]) : null
    ];
    if (!sticks[0] && !sticks[1]) {
      if (typeof snackbarLog === 'function') {
        snackbarLog(translate('Move at least one stick across its full range before saving.'));
      }
      return;
    }
    if ((!sticks[0] || !sticks[1]) && typeof snackbarLog === 'function') {
      snackbarLog(translate('Move at least one stick across its full range before saving.'));
    }
    var entry = getEntry(calPadId, true);
    if (calPadFullName) {
      entry.name = calPadFullName;
    }
    entry.sticks = sticks;
    persist();
    closeCalibration();
  }

  function accept() {
    if (calibrating) {
      if (calFocusIndex === 1) {
        closeCalibration();
      } else {
        advanceCalibration();
      }
      return;
    }
    var rowId = rowIds[focusIndex];
    if (rowId === 'buttonMappingClose') {
      close();
    } else if (rowId === 'buttonMappingReset') {
      delete state.controllers[selectedId];
      persist();
      renderPanel();
    } else if (rowId === 'buttonMappingCalibrate') {
      startCalibration();
    } else {
      stepValue(1);
    }
  }

  function back() {
    if (calibrating) {
      closeCalibration();
      return;
    }
    close();
  }

  function open() {
    if (openFlag) {
      return;
    }
    openFlag = true;
    calibrating = false;
    focusIndex = 0;
    var overlay = document.getElementById('buttonMappingOverlay');
    var panel = document.getElementById('buttonMappingPanel');
    var calPanel = document.getElementById('buttonCalibrationPanel');
    if (panel) panel.style.display = 'flex';
    if (calPanel) calPanel.style.display = 'none';
    if (overlay) overlay.style.display = 'flex';
    renderPanel();
    if (typeof Navigation !== 'undefined' && typeof Views !== 'undefined' && Views.ButtonMappingPanel) {
      Navigation.push(Views.ButtonMappingPanel);
      if (typeof Navigation.focus === 'function') {
        Navigation.focus();
      }
    }
  }

  function close() {
    if (!openFlag) {
      return;
    }
    stopCalibrationTimer();
    openFlag = false;
    calibrating = false;
    var overlay = document.getElementById('buttonMappingOverlay');
    if (overlay) overlay.style.display = 'none';
    if (typeof Navigation !== 'undefined' && typeof Views !== 'undefined' && Views.ButtonMappingPanel &&
        typeof Navigation.pop === 'function') {
      Navigation.pop();
    }
  }

  return {
    MAPPED_BUTTON_COUNT: MAPPED_BUTTON_COUNT,
    MAPPED_BUTTON_NONE: MAPPED_BUTTON_NONE,
    ALL_CONTROLLERS_ID: ALL_CONTROLLERS_ID,
    MAPPED_BUTTON_NAMES: MAPPED_BUTTON_NAMES,
    emptyMappings: emptyMappings,
    normalize: normalize,
    serialize: serialize,
    streamControllerId: streamControllerId,
    load: load,
    getMappings: getMappings,
    getSerialized: getSerialized,
    open: open,
    close: close,
    isOpen: function() { return openFlag; },
    isCalibrating: function() { return calibrating; },
    move: move,
    stepValue: stepValue,
    accept: accept,
    back: back
  };
})();

if (typeof module !== 'undefined' && module.exports) {
  module.exports = ButtonMapping;
}
