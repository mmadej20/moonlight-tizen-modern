// The TV follows the Enter key with a native click. For a text field that click is what opens the on-screen keyboard, and a click
// that a script makes does not, so a text field keeps it.
function opensKeyboardOnClick(element) {
  return !!element && element.tagName === 'INPUT' && /^(text|search|tel|url|email|password|number)$/i.test(element.type || 'text');
}

function remoteControllerHandler(e) {
  isGamepadActive = false;
  const keyCode = e.keyCode;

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
      // Toggle performance stats overlay (ignored while launch or silent retry is still pending)
      if (isInGame === true && !(typeof isStreamStartPending === 'function' && isStreamStartPending())) {
        Module.toggleStats();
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
