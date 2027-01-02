// Input test overlay (Settings > Input Settings > Input test):
// Shows live remote/keyboard keys (name, keyCode, held ms, repeat count, history) and connected
// controllers (SVG buttons 0..17, analog triggers, sticks, pressed labels). Exit with RETURN/ESC
// or holding controller B for 2 seconds.

var InputTest = (function() {
  var POLL_MS = 50;
  var LEAVE_HOLD_MS = 2000;
  var LEAVE_DELAY_MS = 600;
  var HISTORY_LENGTH = 8;
  var LEAVE_KEY_CODES = [10009, 27];
  var STICK_TRAVEL = 12;
  var BUTTON_NAMES = [
    'A', 'B', 'X', 'Y', 'LB', 'RB', 'LT', 'RT',
    'SELECT', 'START', 'LS', 'RS',
    'D-PAD UP', 'D-PAD DOWN', 'D-PAD LEFT', 'D-PAD RIGHT',
    'Guide', 'Touchpad/Misc'
  ];

  var isOpen = false;
  var timer = null;
  var leaveTimer = null;
  var held = {};
  var history = [];
  var leaveHoldSince = 0;

  var PAD_SVG = '<svg class="pad-svg" viewBox="0 0 300 200" aria-hidden="true">' +
    '<rect x="44" y="6" width="64" height="18" rx="7"/><rect data-t="6" class="pad-fill" x="44" y="6" width="0" height="18" rx="7"/>' +
    '<rect x="192" y="6" width="64" height="18" rx="7"/><rect data-t="7" class="pad-fill" x="192" y="6" width="0" height="18" rx="7"/>' +
    '<rect data-b="4" x="44" y="32" width="64" height="12" rx="6"/><rect data-b="5" x="192" y="32" width="64" height="12" rx="6"/>' +
    '<path class="pad-body" d="M76 52H224A46 46 0 0 1 268 88L284 150A24 24 0 0 1 242 170L218 142H82L58 170A24 24 0 0 1 16 150L32 88A46 46 0 0 1 76 52Z"/>' +
    '<circle data-b="10" cx="86" cy="94" r="20"/><circle data-s="0" class="pad-dot" cx="86" cy="94" r="8"/>' +
    '<circle data-b="11" cx="190" cy="136" r="20"/><circle data-s="1" class="pad-dot" cx="190" cy="136" r="8"/>' +
    '<rect data-b="12" x="104" y="115" width="14" height="14" rx="3"/><rect data-b="13" x="104" y="143" width="14" height="14" rx="3"/>' +
    '<rect data-b="14" x="90" y="129" width="14" height="14" rx="3"/><rect data-b="15" x="118" y="129" width="14" height="14" rx="3"/>' +
    '<circle data-b="3" cx="214" cy="76" r="9"/><text class="pad-label" x="214" y="76" font-size="11">Y</text>' +
    '<circle data-b="0" cx="214" cy="112" r="9"/><text class="pad-label" x="214" y="112" font-size="11">A</text>' +
    '<circle data-b="2" cx="196" cy="94" r="9"/><text class="pad-label" x="196" y="94" font-size="11">X</text>' +
    '<circle data-b="1" cx="232" cy="94" r="9"/><text class="pad-label" x="232" y="94" font-size="11">B</text>' +
    '<rect data-b="8" x="128" y="88" width="16" height="10" rx="5"/><rect data-b="9" x="156" y="88" width="16" height="10" rx="5"/>' +
    '<circle data-b="16" cx="150" cy="68" r="8"/><rect data-b="17" x="143" y="106" width="14" height="7" rx="3"/>' +
    '</svg>';

  function tr(key) {
    return typeof t === 'function' ? t(key) : key;
  }

  function keyName(e) {
    return e && e.key && e.key !== 'Unidentified' ? e.key : tr('Unidentified');
  }

  function renderKeys() {
    var keyEl = document.getElementById('inputTestKey');
    var infoEl = document.getElementById('inputTestKeyInfo');
    var histEl = document.getElementById('inputTestHistory');
    if (!keyEl || !infoEl || !histEl) {
      return;
    }
    var codes = Object.keys(held);
    var current = codes.length > 0 ? held[codes[codes.length - 1]] : history[0];
    var now = Date.now();
    if (!current) {
      keyEl.textContent = tr('Press a key of the remote');
      infoEl.textContent = '';
    } else {
      var heldMs = current.upAt ? current.upAt - current.downAt : now - current.downAt;
      keyEl.textContent = current.key;
      infoEl.textContent = 'keyCode ' + current.keyCode + ' · ' + heldMs + ' ms' +
        (current.repeats > 0 ? ' · ' + current.repeats + ' repeats' : '') +
        (current.upAt ? '' : ' · held');
    }
    histEl.textContent = history.map(function(entry) {
      return entry.key + ' · ' + entry.keyCode + ' · ' + (entry.upAt - entry.downAt) + ' ms' +
        (entry.repeats > 0 ? ' · ' + entry.repeats + ' repeats' : '');
    }).join('\n');
  }

  function leaveSoon() {
    if (!leaveTimer) {
      leaveTimer = setTimeout(close, LEAVE_DELAY_MS);
    }
  }

  function onKey(e) {
    if (!isOpen) {
      return;
    }
    if (typeof e.preventDefault === 'function') e.preventDefault();
    if (typeof e.stopPropagation === 'function') e.stopPropagation();
    var now = Date.now();
    if (e.type === 'keydown') {
      var entry = held[e.keyCode];
      if (entry) {
        entry.repeats++;
      } else {
        held[e.keyCode] = { key: keyName(e), keyCode: e.keyCode, downAt: now, upAt: 0, repeats: 0 };
      }
      if (LEAVE_KEY_CODES.indexOf(e.keyCode) >= 0) {
        leaveSoon();
      }
    } else {
      var released = held[e.keyCode];
      if (!released) {
        return;
      }
      delete held[e.keyCode];
      released.upAt = now;
      history.unshift(released);
      history = history.slice(0, HISTORY_LENGTH);
    }
    renderKeys();
  }

  function pressedNames(gamepad) {
    var names = [];
    var standard = gamepad.mapping === 'standard';
    for (var i = 0; i < gamepad.buttons.length; i++) {
      if (gamepad.buttons[i] && gamepad.buttons[i].pressed) {
        names.push(standard && i < BUTTON_NAMES.length ? BUTTON_NAMES[i] : String(i));
      }
    }
    return names;
  }

  function updatePadElement(card, pad) {
    var titleEl = card.querySelector('.input-test-pad-title');
    var pressedEl = card.querySelector('.input-test-pad-pressed');
    if (titleEl) {
      titleEl.textContent = '#' + pad.index + ' ' + (pad.id || '');
    }
    if (pressedEl) {
      var names = pressedNames(pad);
      pressedEl.textContent = names.length > 0 ? names.join(' · ') : '—';
    }
    var btnNodes = card.querySelectorAll('[data-b]');
    for (var i = 0; i < btnNodes.length; i++) {
      var idx = parseInt(btnNodes[i].getAttribute('data-b'), 10);
      var on = !!(pad.buttons[idx] && pad.buttons[idx].pressed);
      btnNodes[i].classList.toggle('is-pressed', on);
    }
    var trigNodes = card.querySelectorAll('[data-t]');
    for (var tIdx = 0; tIdx < trigNodes.length; tIdx++) {
      var tidx = parseInt(trigNodes[tIdx].getAttribute('data-t'), 10);
      var val = (pad.buttons[tidx] && typeof pad.buttons[tidx].value === 'number') ? pad.buttons[tidx].value : 0;
      trigNodes[tIdx].setAttribute('width', String(Math.round(Math.max(0, Math.min(1, val)) * 64)));
    }
    var dots = card.querySelectorAll('[data-s]');
    for (var s = 0; s < dots.length; s++) {
      var sid = parseInt(dots[s].getAttribute('data-s'), 10);
      var baseX = sid === 0 ? 86 : 190;
      var baseY = sid === 0 ? 94 : 136;
      var ax = (pad.axes && typeof pad.axes[sid * 2] === 'number') ? pad.axes[sid * 2] : 0;
      var ay = (pad.axes && typeof pad.axes[sid * 2 + 1] === 'number') ? pad.axes[sid * 2 + 1] : 0;
      dots[s].setAttribute('cx', String(baseX + ax * STICK_TRAVEL));
      dots[s].setAttribute('cy', String(baseY + ay * STICK_TRAVEL));
    }
  }

  function pollPads() {
    var padsEl = document.getElementById('inputTestPads');
    if (!padsEl) {
      return;
    }
    var nav = typeof navigator !== 'undefined' ? navigator : null;
    var raw = null;
    try {
      raw = nav && typeof nav.getGamepads === 'function' ? nav.getGamepads() :
        (nav && typeof nav.webkitGetGamepads === 'function' ? nav.webkitGetGamepads() : null);
    } catch (e) {
      raw = null;
    }
    var active = [];
    var bHeld = false;
    if (raw) {
      for (var i = 0; i < raw.length; i++) {
        var pad = raw[i];
        if (pad && pad.connected !== false) {
          active.push(pad);
          if (pad.buttons && pad.buttons[1] && pad.buttons[1].pressed) {
            bHeld = true;
          }
        }
      }
    }
    if (bHeld) {
      if (!leaveHoldSince) {
        leaveHoldSince = Date.now();
      } else if (Date.now() - leaveHoldSince >= LEAVE_HOLD_MS) {
        close();
        return;
      }
    } else {
      leaveHoldSince = 0;
    }

    if (active.length === 0) {
      padsEl.textContent = tr('No controllers connected');
      renderKeys();
      return;
    }
    if (padsEl.querySelectorAll('.input-test-pad').length !== active.length) {
      padsEl.innerHTML = '';
      for (var c = 0; c < active.length; c++) {
        var card = document.createElement('div');
        card.className = 'input-test-pad';
        var title = document.createElement('div');
        title.className = 'input-test-pad-title';
        var wrap = document.createElement('div');
        wrap.innerHTML = PAD_SVG;
        var pressed = document.createElement('div');
        pressed.className = 'input-test-pad-pressed';
        card.appendChild(title);
        card.appendChild(wrap);
        card.appendChild(pressed);
        padsEl.appendChild(card);
      }
    }
    var cards = padsEl.querySelectorAll('.input-test-pad');
    for (var j = 0; j < active.length; j++) {
      updatePadElement(cards[j], active[j]);
    }
    renderKeys();
  }

  function onVisibilityChange() {
    if (!isOpen) {
      return;
    }
    if (typeof document !== 'undefined' && document.hidden) {
      held = {};
      if (timer !== null) {
        clearInterval(timer);
        timer = null;
      }
    } else if (timer === null) {
      timer = setInterval(pollPads, POLL_MS);
      pollPads();
    }
  }

  function onBlur() {
    if (isOpen) {
      held = {};
      renderKeys();
    }
  }

  function open() {
    if (isOpen) {
      return;
    }
    isOpen = true;
    held = {};
    history = [];
    leaveHoldSince = 0;
    if (typeof Controller !== 'undefined' && Controller && typeof Controller.stopWatching === 'function') {
      Controller.stopWatching();
    }
    var overlay = document.getElementById('inputTestOverlay');
    if (overlay) {
      overlay.style.display = 'flex';
    }
    renderKeys();
    pollPads();
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('keyup', onKey, true);
    window.addEventListener('blur', onBlur);
    if (typeof document !== 'undefined' && document.addEventListener) {
      document.addEventListener('visibilitychange', onVisibilityChange);
    }
    timer = setInterval(pollPads, POLL_MS);
  }

  function close() {
    if (!isOpen) {
      return;
    }
    isOpen = false;
    if (timer !== null) {
      clearInterval(timer);
      timer = null;
    }
    if (leaveTimer !== null) {
      clearTimeout(leaveTimer);
      leaveTimer = null;
    }
    window.removeEventListener('keydown', onKey, true);
    window.removeEventListener('keyup', onKey, true);
    window.removeEventListener('blur', onBlur);
    if (typeof document !== 'undefined' && document.removeEventListener) {
      document.removeEventListener('visibilitychange', onVisibilityChange);
    }
    held = {};
    leaveHoldSince = 0;
    var overlay = document.getElementById('inputTestOverlay');
    if (overlay) {
      overlay.style.display = 'none';
    }
    if (typeof Controller !== 'undefined' && Controller) {
      if (typeof Controller.resync === 'function') {
        Controller.resync();
      }
      if (typeof Controller.startWatching === 'function') {
        Controller.startWatching();
      }
    }
  }

  return {
    open: open,
    close: close,
    isOpen: function() { return isOpen; }
  };
})();

if (typeof module !== 'undefined' && module.exports) {
  module.exports = InputTest;
}
