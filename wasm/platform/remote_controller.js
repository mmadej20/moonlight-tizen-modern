// A held arrow key repeats faster than a slow TV presents focus changes, so repeats sent before the last arrow step
// reached the screen are dropped. Capped at ARROW_REPEAT_DROP_MAX_MS so held keys still move if Event.timeStamp uses
// a different clock than performance.now() or a frame never arrives.
const ARROW_REPEAT_DROP_MAX_MS = 500;
let arrowStepShownAt = 0;
let arrowStepsPending = 0;
let arrowStepAt = -Infinity;

function isStaleArrowRepeat(e) {
  if (!e || e.repeat !== true || typeof e.timeStamp !== 'number' || e.timeStamp <= 0) {
    return false;
  }
  if (typeof performance === 'undefined' || typeof performance.now !== 'function') {
    return false;
  }
  const now = performance.now();
  // Skip stale comparison if Event.timeStamp uses an epoch clock instead of monotonic performance.now()
  if (Math.abs(e.timeStamp - now) > 60000) {
    return false;
  }
  return e.timeStamp < arrowStepShownAt && now - arrowStepAt < ARROW_REPEAT_DROP_MAX_MS;
}

function noteArrowStep() {
  if (typeof requestAnimationFrame !== 'function' || typeof setTimeout !== 'function' ||
      typeof performance === 'undefined' || typeof performance.now !== 'function') {
    return;
  }
  arrowStepAt = performance.now();
  arrowStepShownAt = Infinity;
  arrowStepsPending++;
  requestAnimationFrame(function() {
    setTimeout(function() {
      arrowStepsPending--;
      if (arrowStepsPending === 0) {
        arrowStepShownAt = performance.now();
      }
    }, 0);
  });
}

// The TV follows the Enter key with a native click. For a text field that click is what opens the on-screen keyboard, and a click
// that a script makes does not, so a text field keeps it.
function opensKeyboardOnClick(element) {
  return !!element && element.tagName === 'INPUT' && /^(text|search|tel|url|email|password|number)$/i.test(element.type || 'text');
}

function remoteControllerHandler(e) {
  isGamepadActive = false;
  const keyCode = e.keyCode;
  const isArrowKey = keyCode === tvKey.KEY_UP || keyCode === tvKey.KEY_DOWN ||
    keyCode === tvKey.KEY_LEFT || keyCode === tvKey.KEY_RIGHT;
  if (isArrowKey && (typeof isInGame === 'undefined' || isInGame !== true)) {
    if (isStaleArrowRepeat(e)) {
      return;
    }
    noteArrowStep();
  }

  switch (keyCode) {
    case tvKey.KEY_UP:
      // Navigate in the up direction
      Navigation.up();
      break;
    case tvKey.KEY_DOWN:
      // Navigate in the down direction
      Navigation.down();
      break;
    case tvKey.KEY_LEFT:
      // Navigate in the left direction
      Navigation.left();
      break;
    case tvKey.KEY_RIGHT:
      // Navigate in the right direction
      Navigation.right();
      break;
    case tvKey.KEY_ENTER:
    case tvKey.KEY_REMOTE_ENTER:
      // Stop the native asynchronous click: the interface clicks by itself, and a second click would press a button twice
      if (!opensKeyboardOnClick(typeof document !== 'undefined' ? document.activeElement : null)) {
        e.preventDefault();
      }
      // Select the current item
      Navigation.accept();
      break;
    case tvKey.KEY_RETURN:
      if (e.repeat) {
        break;
      }
      if (typeof isInGame !== 'undefined' && isInGame === true && typeof isLaunchScreenActive === 'function' && isLaunchScreenActive()) {
        if (typeof cancelStartingStream === 'function') {
          cancelStartingStream();
        }
        break;
      }
      // Go back or cancel the operation
      Navigation.back();
      break;
    // The volume keys come here only while the application has taken them from the system (during a stream, with the bar of
    // Moonlight): then the application changes the volume and shows its bar. Otherwise the system handles them and shows its own
    case tvKey.KEY_VOLUME_UP:
      // Increase the volume
      VolumeControl.up();
      break;
    case tvKey.KEY_VOLUME_DOWN:
      // Decrease the volume
      VolumeControl.down();
      break;
    case tvKey.KEY_VOLUME_MUTE:
      // Mute or unmute
      VolumeControl.toggleMute();
      break;
    case tvKey.KEY_CHANNEL_UP:
      // Triggers the press action
      Navigation.press();
      break;
    case tvKey.KEY_CHANNEL_DOWN:
      // Triggers the switch action
      Navigation.switch();
      break;
    case tvKey.KEY_RED:
      // Terminate the connection (or cancel a pending silent retry before native stream starts)
      if (isInGame === true) {
        if (typeof cancelPendingStreamRetry === 'function' && cancelPendingStreamRetry()) {
          break;
        }
        Module.stopStream();
      }
      break;
    case tvKey.KEY_YELLOW:
      // Toggle performance stats overlay during a stream, or toggle favorite app in the library
      if (typeof isInGame !== 'undefined' && isInGame === true) {
        if (!(typeof isStreamStartPending === 'function' && isStreamStartPending())) {
          Module.toggleStats();
        }
      } else if (!e.repeat && typeof toggleFocusedAppFavorite === 'function') {
        toggleFocusedAppFavorite();
      }
      break;
    case tvKey.KEY_GREEN:
    case tvKey.KEY_INFO:
      // Open or close the stream menu (ignored while launch or silent retry is still pending)
      if (isInGame === true && !(typeof isStreamStartPending === 'function' && isStreamStartPending())) {
        StreamMenu.toggle();
      }
      break;
    default:
      break;
  }
}
