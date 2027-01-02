# Changelog

All notable changes to Moonlight Tizen Modern are documented in this file. This project is a fork of [brightcraft/moonlight-tizen](https://github.com/brightcraft/moonlight-tizen): its version numbers start again at 1.0.0, and what happened before the fork is kept below under [Upstream changelog](#upstream-changelog).

## v1.30.0

Port of improvements and fixes from [Emperior90/moonlight-tizen-Plus](https://github.com/Emperior90/moonlight-tizen-Plus) (up to v2.4.0) and community forks into Moonlight Tizen Modern, while preserving all Vibepollo / Apollo features and Samsung Smart Hub Preview sync.

### What's New
- **Video & HDR10** ([Emperior90/moonlight-tizen-Plus](https://github.com/Emperior90/moonlight-tizen-Plus), Moonlight Tizen Modern):
  - Static HDR10 metadata injection (HEVC SEI / AV1 metadata OBU) and lazy WASM thread-pool initialization (from `moonlight-tizen-Plus`)
  - **3200×1800 (1800p)** resolution option and **250 Mbps** bitrate cap (added in Moonlight Tizen Modern)
  - Default WASM optimization changed to **`-O3`** (override with `--build-arg OPT_LEVEL=-O2` or `-Os`; from `moonlight-tizen-Plus`)
- **Network & Protocol** ([Emperior90/moonlight-tizen-Plus](https://github.com/Emperior90/moonlight-tizen-Plus), [moonlight-common-c](https://github.com/moonlight-stream/moonlight-common-c)):
  - Upgraded `moonlight-common-c` FEC repair, RTSP parser, larger network receive buffers, and IDR request limiting
  - Client **Prioritize picture on Wi-Fi** / **Prioritize sound on Wi-Fi** (QoS) toggles and silent stream retry logic
- **Audio** ([Emperior90/moonlight-tizen-Plus](https://github.com/Emperior90/moonlight-tizen-Plus)):
  - **Surround audio quality** selector, EMSS audio stability improvements, and Web Audio clock-sync / downmix improvements
- **Input & Gamepads** ([Emperior90/moonlight-tizen-Plus](https://github.com/Emperior90/moonlight-tizen-Plus)):
  - **Controller type sent to PC** selector (`Auto`, `Xbox`, `PlayStation`, `Nintendo`), per-controller **Button mapping** and stick calibration screen, **Input test** screen, and rumble refresh/summary diagnostics
- **Stream Menu Tools** ([Emperior90/moonlight-tizen-Plus](https://github.com/Emperior90/moonlight-tizen-Plus)):
  - On-demand **Refresh picture (IDR)**, **Type text…** input (`sendText` with UTF-8/control validation), **Shortcuts…** subpanel, **Function keys… (F1–F12)** grid, and reconnect bitrate fallback for hosts without live ABR
- **Performance Statistics & Diagnostics**:
  - 3-level overlay (**Off → Compact → Full**) — inspired by [moonlight-tv](https://github.com/mariotaku/moonlight-tv) / Artemis / StreamLight and ported via [Emperior90/moonlight-tizen-Plus](https://github.com/Emperior90/moonlight-tizen-Plus)
  - 60-bar RTT / packet-loss `<canvas>` graph and inline graph payload — concept from [fidoboy/moonlight-tizen-ac3](https://github.com/fidoboy/moonlight-tizen-ac3) via `moonlight-tizen-Plus`
  - Host vs. TV player frame-interval deviation, p95, and off-cadence metrics — concept from [samirmartins/moonlight-tizen](https://github.com/samirmartins/moonlight-tizen) via `moonlight-tizen-Plus`
  - Microsecond frame timings (`PltGetMicroseconds`/`LiGetMicroseconds`), FEC/IDR/client-drop diagnostics, and 4-corner **Statistics position** dropdown (keeping [Nonary/Vibepollo](https://github.com/Nonary/Vibepollo) host hardware metrics and audio stats lines in Full mode)
- **Library UX** ([Emperior90/moonlight-tizen-Plus](https://github.com/Emperior90/moonlight-tizen-Plus)):
  - Per-host **Favorites** (`YELLOW` key / gamepad `Y`, star badge, pinned first in both the library grid and Smart Hub Preview)
  - 4-mode **Sort the list of apps** dropdown (`Name (A–Z)`, `Name (Z–A)`, `Recently played`, `Host order`) with legacy boolean migration
  - Box art `URL.createObjectURL` rendering with revocation, 680-byte-only SHA-256 placeholder checks, `canvas.toBlob` thumbnails, idle preview generation, and `requestAnimationFrame`-gated arrow-key auto-repeat filtering

### Fixed
- **Security, pairing, and stability** ([Emperior90/moonlight-tizen-Plus](https://github.com/Emperior90/moonlight-tizen-Plus)): pairing/certificate verification hardening, dead-code cleanup, and Emscripten 1.39.4.7 fastcomp atomics/embind safety
- **Audio 7.1 mapping** ([Emperior90/moonlight-tizen-Plus](https://github.com/Emperior90/moonlight-tizen-Plus)): fixed 7.1 surround channel mapping order and EMSS edge cases
- **Stream Menu, stats, and library regressions** ([Emperior90/moonlight-tizen-Plus](https://github.com/Emperior90/moonlight-tizen-Plus), Moonlight Tizen Modern): fixed `tvScreenSaver` state tracking, Quit App dialog default-cancel focus, stale Compact/Full stats message reversion, concurrent `TogglePerformanceStats` level delivery ordering, dropdown `Back` trapping in `SelectSortAppsListMenu` / `SelectStatsPositionMenu`, premature `recentApps` recording, and stale `blob:` URL leaks on view switches
- **Emscripten 1.39.4.7 `-O3` compilation** (Moonlight Tizen Modern): added forward declaration for `FormatCompactVideoStatsMessage` and read-only `GetPerformanceStatsLevel()` getter in `wasm/moonlight_wasm.hpp` / `wasm/wasmplayer.cpp`
- **TV hardware testing UI & Vibepollo metrics polish** (Moonlight Tizen Modern):
  - Styled **Configure** (`#buttonMappingBtn`) and **Open test** (`#inputTestBtn`) with theme tokens (`--ui-bg`, `--ui-text`, `--ui-moon` focus border) instead of black default MDL text
  - Added focus-ring padding and `scroll-margin` inside `.ui-modal-list` and Stream Menu lists/subpanels, and tightened Stream Menu vertical spacing so all 9 main items fit above **Disconnect** without clipping
  - Moved launch-screen cancel hint (`.ui-loading-hint`) lower (`top: 196px`) away from the center spinner text
  - Tightened performance stats and connection warnings corner insets to `24px` top/bottom and `28px` left/right
  - Added `getActiveStreamHost()` (`streamLaunchHost || api`), generation-guarded polling, Compact/Full gating, `resetStreamLoadingUi()` cleanup, and diagnostic logging for Vibepollo `HardwareMetricsVersion` and `/api/hardware-metrics` poll failures

### Additional Notes
- **Packaging & signing (`Dockerfile`):** Tizen Studio 6.1's bundled developer CA expired on `2027-01-01`. `Dockerfile` now falls back to generating a self-signed PKCS12 author keystore via the bundled JDK `keytool` so builds keep succeeding; **Apps2Samsung** and **Tizen Studio** re-sign `.wgt` packages with your own Samsung certificate on install.
- **Vibepollo host hardware metrics:** [Nonary/Vibepollo](https://github.com/Nonary/Vibepollo) (≥ 2.18.9) disables `hardware_metrics` by default (`<HardwareMetricsVersion>0</HardwareMetricsVersion>`). Enable `hardware_metrics` in Vibepollo's configuration to show live host CPU / GPU / temperature / encoder / VRAM stats in Full overlay mode.
- **Bitrates above 100 Mbps:** Many Samsung TVs use a 100 Mbps Fast Ethernet port. For 100–250 Mbps streaming, use Wi-Fi 5/6 GHz or a USB Gigabit Ethernet adapter.
- **Credits:** Major thanks to [Emperior90](https://github.com/Emperior90/moonlight-tizen-Plus), [brightcraft](https://github.com/brightcraft/moonlight-tizen), [fidoboy](https://github.com/fidoboy/moonlight-tizen-ac3), [samirmartins](https://github.com/samirmartins/moonlight-tizen), [Diogo8500](https://github.com/Diogo8500/moonlight-tizen), [fophillips](https://github.com/fophillips), [ruanformigoni](https://github.com/ruanformigoni), [moonlight-tv](https://github.com/mariotaku/moonlight-tv), [Nonary / Vibepollo](https://github.com/Nonary/Vibepollo), and [Apollo](https://github.com/ClassicOldSong/Apollo).

## v1.20.1

### Added
- Support for Vibepollo / Apollo host features:
  - **10-bit SDR** toggle in Video Settings: requests HEVC Main10 or AV1 Main10 in SDR mode (keeping Rec. 709 color space) to reduce color banding on 10-bit TVs when supported by the host
  - **Live bitrate control** in the Stream Menu (`GET /api/abr/capabilities` and `GET /bitrate`): adjust the stream bitrate in 5 Mbps steps without disconnecting when the host supports runtime bitrate changes
  - **Sleep PC** in the Host Menu (`GET /power-actions/v1` and empty-body `POST /power-actions/v1/sleep`): put a paired host PC to sleep directly from the TV when permitted by the host
  - **Host hardware metrics** on the performance statistics overlay (`GET /api/hardware-metrics`): displays live host CPU, GPU usage/temperature, encoder load, and VRAM usage alongside TV decoder stats
  - **PlayStation controller emulation** (`psmap` with `gcmap`): detects connected DualSense and DualShock controllers (excluding Xbox/Nintendo pads) and reports them as PlayStation gamepads on supported hosts
  - **Virtual display** mode (`Auto`, `Force on`, `Force off`) and **Display scaling** (`100%`–`300%`) in Video Settings (`virtualDisplay` and `scaleFactor` launch parameters), plus capability parsing from `/serverinfo`
  - **Continuous audio** (`continuousAudio=1`) in Audio Settings and **Persistent virtual gamepad** (`gcpersist=1`) in Input Settings
  - **Stable application UUIDs** (`UUID`, `appuuid`, `currentgameuuid`): tracks running apps and Smart Hub Preview deep links by stable UUID with fallback to numeric app ID
  - **Host launch warnings** (`clientWarning` / `clientWarningMessage`): surfaces host warnings from `/launch` and `/resume` responses as TV notifications and diagnostic log entries

### Changed
- Raised the HTTP timeout for `/launch`, `/resume`, and `/cancel` from 10 s to 15 s to accommodate slower virtual display initialization on the host

### Fixed
- First stream launch attempt failed after ~2 s against hosts that initialize a virtual display on `/launch` (such as Vibepollo with Display Helper v2): `libcurl`'s 2-second `CURLOPT_LOW_SPEED_TIME` stall cutoff was active during silent server startup wait, aborting `/launch` before the first response byte while the second attempt succeeded immediately via `/resume`. The 2-second low-speed cutoff now applies only to short polling requests (`< 10 s`), while long host operations wait for their full deadline
- Samsung Smart Hub Preview kept displaying stale app lists even after apps changed on the host:
  - Entering a stream cancelled `appsGenerationGate`, skipping IndexedDB persistence and `updatePreviewData()` before box art finished; `showApps()` now persists and pushes list changes immediately and still commits newly generated preview artwork after stream start
  - Tiles missing the mandatory `image_url` field are skipped so incomplete box art does not cause Samsung Smart Hub to reject the entire update
  - Host Menu "Refresh apps", background app-list polling, empty app lists, orphaned entries for deleted hosts, and the startup race with `probeSmartHubSupport()` now all synchronize Smart Hub Preview
  - The background preview service resets `routeMap` on each update, refreshes the TV IP (rewriting stale cached IPs after DHCP changes), and sends `Cache-Control: no-store, no-cache, must-revalidate`
- Settings dropdown menus on bottom rows (such as Display scaling and Virtual display) were clipped below the scrollable pane: dropdowns now open upward automatically whenever there is insufficient room below the row
- In the Host Menu dialog, "Sleep PC" could not be focused while the disabled "Wake PC" button remained selectable: `Views.HostMenuDialog` now includes `sleepHost`, filters out disabled buttons, and resets focus when opening
- Long release notes were cut off in the dialog of an update: the text could not be moved with the remote. The title and the Close button stay in place now, and Up and Down move the notes between them. An edge of the text fades where more of it waits
- The notes are laid out as the changelog writes them: a heading for every group of changes, and points under points. The marks of Markdown no longer show, and the text is put into the page as text

## v1.1.1

### Fixed
- A computer that was switched off showed as online when the application started, until the first request to it timed out: the state of the last session was loaded with the host. A card now shows no status until its host has answered, and a card that is chosen before that waits for the answer
- Two cards were highlighted on the screen of the hosts after the start: the add host card, which is alone at first, kept its mark when the stored host took its place in the selection. One card is selected now, and the first host takes the selection from the add host card
- Coming back to the hosts selects the host that was opened last (it was looked up by an id that no card has)
- The details of a host said "online" whatever its state was

### Changed
- The ForceGM variant does not show the Game Mode setting: the TV uses its Game Mode by itself there, and the setting does not go together with that. The streams of this variant run with the setting off, whatever was chosen before; the choice is kept for the standard variant

## v1.1.0

### Added
- The changes of upstream v1.20.0, except those listed under "Not taken":
  - The colour space follows the HDR switch: Rec. 709 for SDR instead of Rec. 601, Rec. 2020 for HDR
  - An optional setting quits the app on the host when a stream ends normally (off by default)
  - A stream stops when the application goes to the background, and a message says so when it comes back
  - Video HDR is switched off and locked on a TV that cannot show HDR
  - The Game Mode switch is locked in the ForceGM variant
  - Albanian, French, German, Italian and Spanish. The strings that only this fork has show in English in these languages
- The diagnostic log counts the FEC status reports that go to the host every 10 seconds (blocks recovered and blocks lost). A host that adapts its packet pacing to the client, such as Vibepollo with `host_adaptive_pacing`, uses these reports

### Changed
- With the setting that quits the app on the host, a stream that stopped because the application went to the background keeps its app running, so that it can be resumed

### Fixed
- Frame pacing kept the picture 30 to 60 ms behind for seconds after a short disturbance. Three causes, found in a log of the TV:
  - The time that a frame waited behind the frame that the pacing held was counted as lateness of the network, which raised the hold and made the next frames wait longer. One slow moment (the stream menu opening, a stall of 100 ms) cost 10 to 15 seconds of extra delay. The arrival of a frame is now the time that it was received
  - While the picture is still, the host repeats the last frame with a timestamp that it makes up, so these frames look late. The frames of the move that followed were held for them. Such frames no longer count
  - The frames that arrive together after a stall counted as that many late frames. They are one event now, and only lateness that keeps coming raises the hold
- The statistics overlay made the thread that feeds the decoder wait for the page once a second
- The stream menu asked the TV for its volume at every step through the menu and several times for one change of the volume. Each question is a call that the page waits for. It asks once when it opens
- A direction held on a stick started one more repeat loop with every small move of the stick

### Removed
- The 144 FPS option: the TV cannot start a stream at that frame rate

### Not taken from upstream v1.20.0
- The stream menu opened with the Play/Pause key: this fork has its own stream menu
- The recognition of controllers with zero timestamps on Tizen 5.5: this fork supports Tizen 9 and has a different controller path

## v1.0.1

### Fixed
- The on-screen keyboard did not open for the text field of the Add Host dialog. Since upstream v1.18 the handler of the remote stops the native click that the TV sends after Enter, and that click is what opens the keyboard for a text field. Enter on a text field now keeps it, and every other element is handled as before

### Added
- The focus, click and blur of that text field are written to the diagnostic log, with whether the click was sent by the TV itself

## v1.0.0

The first release of the fork. It is based on upstream v1.19.0 (plus the Embind fix that upstream accepted afterwards), and this is everything that differs from it.

### Added
- A new interface, written from scratch with its own components: the hosts screen, the library of apps as one row of tiles that glides under the focus, the settings, the dialogs and the loading screen. Box art is shown from a lighter copy of 360 px
- A new application icon: the moon of the new interface with the name under it
- A menu during a stream, opened by holding **Select** on a gamepad for one second or by the **green** or **Info** key of the remote: back to the game, volume, statistics, mouse from the controller, disconnect, and quit the game and disconnect
- A volume bar of Moonlight during a stream instead of the bar of the TV, which caused small stutters (setting "Volume bar in the stream", on by default)
- Diagnostic Logs: the logs of the current and of the previous session are kept on the TV and can be sent to a computer with `tools/Receive-MoonlightLogs.ps1`. The address and the port of the computer are set with the keys of the remote, with no keyboard. Turning the logs off deletes them
- Telemetry in the log: health of the stream, the pipelines of the audio and the video, the timing of HTTP requests, late timers of the main thread, the stages of the start of a stream, and the name of a connected gamepad with the vibration effects of the browser
- The experimental setting "Speculative RFI recovery", off by default: the decoder advertises RFI for the selected codec
- Polish translation
- Automated tests: about 70 suites for the JavaScript side and for the C and C++ code that compiles on a computer

### Changed
- Frame pacing follows the frames of the last two seconds instead of anchoring every frame to the first one, and the wait is capped. The average packet queue delay fell from about 136 ms to under 1 ms on the TV where it was measured. The spin window of the pacer adapts, and a pacing reset keeps the timestamps of the video
- Speculative RFI is used only when the decoder advertises RFI. A single late packet in a 4K60 HEVC stream no longer throws away valid reference frames and freezes the picture for about two seconds
- Audio synchronization pulls back audio that runs ahead with an occasional single dropped packet, and drops more only past a hard limit. EMSS is the default audio backend, and Web Audio is optional
- Controllers cost less: all gamepads are read with one call, the poll is slow while no gamepad is used, the state is sent to the host only when it changes, and rumble is deduplicated and applied at most every 50 ms
- The scan of the local network at start runs only when no known host answers
- The server info is refreshed once per list of apps, and box art is downloaded two at a time so it cannot delay the start of a stream
- Game Mode is never forced and is off by default
- The module is built with `-O2` instead of `-Os`
- The build uses jQuery 2.2.0 and the Emscripten 1.39.4.7 toolchain of Samsung
- The check for an update looks at the releases of this repository
- The README, the contributing guide, the security policy and the other files that came from upstream describe this repository

### Fixed
- A freeze caused by memory corruption: reading a `std::string` that C++ returns to JavaScript through Embind wrote a byte past its buffer (also accepted upstream as pull request #185)
- Stopping a stream is one owned sequence, so the teardown cannot race with the start of the next stream, and a failed start gives its slot back
- Waits for the media pipeline are bounded, can be cancelled, and report an error that says what failed
- HTTP requests have an id and a deadline and can be cancelled. Pairing parsing is hardened, and there is no time limit for entering the PIN
- A log file that filled up could stall the application: repeated lines are collapsed and the file is cut down in one step
- The controller could stay dead after the stream menu was opened with a held **Select**

### Removed
- The old stylesheet of the interface
- The workflows of the bots, the funding file and the support section of upstream

---

# Upstream changelog

The changelog of [brightcraft/moonlight-tizen](https://github.com/brightcraft/moonlight-tizen) up to v1.19.0, which is where this fork started.

## v1.20.0

### Added
- Introduced a new 'Quit app on host' setting to close the running app after the streaming ends
- Added Albanian (sq-AL) and Spanish (es-ES) language support to the language selector
- Added color space configuration to properly handle HDR and standard HD video streams

### Changed
- Disabled 'Video HDR' setting for incompatible TVs due to lack of display capabilities
- Disabled 'Game mode' setting in the ForceGM variant to avoid conflicts with its metadata

### Removed
- Removed the unsupported '144 FPS' option as it causes streaming initialization to fail

### Fixed
- Fixed a heap corruption that occasionally caused freezes during the streaming session
- Fixed an issue where gamepads reporting zero timestamps were not detected during streaming
- Fixed an issue where the Wake-on-LAN dialog could remain open after the host became available
- Fixed an issue where the stream continued running in the background when Moonlight was hidden

## v1.19.0

### Added
- Added gamepad identification reporting for use with automatic profile selection in Sunshine

### Changed
- Enabled 'Video frame pacing' and 'Host address field mode' settings as the default
- Improved gamepad handling when connecting, disconnecting, or replacing a gamepad while streaming

### Removed
- Removed the obsolete USB release workflow, which was no longer functional and usable

### Fixed
- Fixed pairing failures caused by concurrent HTTP requests interrupting the pairing process
- Fixed a bug where release checking could fail if repository placeholders were not configured
- Fixed host polling during pairing, including pairing failures and host selection after cancellation
- Fixed commit SHA injection in development builds by ensuring correct directory ownership in Docker
- Fixed freezes and connection failures when the TV cannot start the video stream with the selected settings

## v1.18.0

### Added
- Added automatic selection of the last opened host and app when navigating between views
- Introduced a new 'Decrypt host audio' setting intended for Wolf and Punktfunk-style hosts
- Added a 'Disabled' option to the 'Audio backend' setting to disable audio output from the TV

### Changed
- Improved video frame pacing efficiency by reducing CPU usage when frame pacing is enabled

### Removed
- Removed the always-zero network jitter frame drop statistic from the performance stats

### Fixed
- Fixed dialogs stretching to the full screen height instead of sizing to their content
- Fixed incorrect bitrate calculations in the performance stats when enabled mid-stream
- Fixed Docker image tagging in release workflows for forks with uppercase repository names
- Fixed a startup crash when checking for cached app updates with an invalid or missing version

## v1.17.2

### Added
- Added ForceGM variant detection to the System Info panel for easier identification

### Changed
- Improved build metadata injection in the Dockerfile for development and release builds
- Prevented paired hosts from falling back to unauthenticated HTTP when refreshing server metadata

### Fixed
- Fixed a security vulnerability that allowed untrusted host metadata to be executed within the application

## v1.17.1

### Added
- Reintroduced i18n workflow to synchronize locale files from the source of truth

### Changed
- Extended the Game Mode restrictions to newer platform versions (Tizen 9.0+)
- Refactored the 'Update Moonlight' dialog to use static HTML for cleaner code structure

### Fixed
- Fixed EMSS pipeline cleanup when connections terminate unexpectedly
- Fixed last frame number not resetting on new streams to prevent stats underflow
- Fixed decoding time statistic displaying incorrect values due to integer underflow
- Fixed the 'Update App' button notification not being restored after restarting the app
- Fixed the 'Update App' button not being displayed after manually checking for updates
- Fixed an issue where rapid or multiple clicks on a host could trigger concurrent executions

## v1.17.0

### Added
- Added an intermediate hamburger menu highlight when navigating up from a host card
- Added automatic Wake-on-LAN support to wake offline hosts with a per-host toggle
- Added host availability polling to the wake-up process to detect when a host becomes reachable
- Added a warning when Wake-on-LAN is used with hosts configured with randomized MAC addresses

### Changed
- Improved the manual Wake PC action with an interactive wake-up dialog and visual feedback
- Handled enabling/disabling of 'Wake PC' and 'Refresh Apps' options based on the host's online status

### Fixed
- Fixed default Sunshine box art remaining cached after custom app box art was added
- Fixed localhost addresses being used as connection candidates causing failed connections
- Fixed zero MAC addresses being stored for unpaired hosts causing invalid Wake-on-LAN requests
- Fixed Wake-on-LAN failing to send magic packets in some cases due to a socket initialization error

## v1.16.1

### Changed
- Improved host polling and subnet scanning reliability and performance
- Improved Smart Hub deep link handling during host discovery at app startup
- Improved translation extraction and synchronization for more reliable string handling
- Prevented i18n initialization from delaying the initial loading screen at app launch

### Fixed
- Fixed an unnecessary database write for the language preference on startup
- Fixed corrupted PNG box art affecting the Apps list and Smart Hub Previews
- Fixed experimental badges disappearing from settings labels after translation
- Fixed UI freezes and hosts incorrectly appearing offline due to network timeouts
- Fixed system info translation when Auto is set and prevented duplicate language initialization
- Fixed toast messages being translated twice and translated strings appearing in browser console

## v1.16.0

### Added
- Introduced a new 'Audio backend' setting for switching between EMSS and Web Audio
- Added Web Audio as an alternative audio backend alongside the existing EMSS implementation
- Introduced a new 'Audio jitter buffer' setting for tuning Web Audio playback buffering
- Retained the existing 'Audio synchronization' setting for the default EMSS backend
- Handled backend-specific audio settings dynamically based on the selected audio backend

### Fixed
- Fixed selection menu settings not being preserved after restoring defaults
- Fixed a race condition causing missing Smart Hub Preview box art for newly added apps
- Fixed an issue causing toggle switches to revert to their previous state after being selected
- Fixed background polling failures caused by stale host addresses and missing local IP fallback

## v1.15.0

### Added
- Added Smart Hub Preview support with app tiles, box art, and native tile ordering (Tizen 5.5–6.0)
- Added Deep Link support for launching apps directly from the Smart Hub Preview home screen
- Added offline persistence to preserve Smart Hub Preview apps when hosts are unavailable
- Handled unsupported Tizen versions to prevent Smart Hub Preview background service processes

### Changed
- Improved sorting of the app list for titles containing numbers for a more natural ordering

### Fixed
- Fixed selection menu settings not being preserved after application restart
- Fixed an issue causing the memory-cached app list to persist across application restarts
- Fixed an issue causing system info to be loaded multiple times during application startup
- Fixed a race condition causing some box arts to fail when retrieving multiple apps at once
- Fixed polling failures after the subnet scanner detects a known host with a changed IP address

## v1.14.1

### Added
- Added a warning message when unlocking higher frame rate options
- Added the ForceGM variant release packaging for release workflows
- Reintroduced translation synchronization tooling for maintaining locale files

### Changed
- Moved the 'Host address field mode' setting to the 'UI Settings' category
- Improved the warning message when selecting 5.1 or 7.1 surround sound options
- Optimized Docker build caching to reduce build times by reusing the Tizen SDK layer

## v1.14.0

### Added
- Added a new 'UI Settings' category for interface customization options
- Introduced a new 'Language' setting to manually change the application language
- Added support for automatic language detection based on the TV system language
- Added translations for the application interface and backend-generated messages
- Added the ability to change the application language without restarting the app
- Added Portuguese Brazilian (pt-BR) language support to the language selector
- Preserved English (en-US) as the base and fallback language for untranslated strings

### Changed
- Moved the 'Language' setting into the new 'UI Settings' category
- Configured workflow for automated comments on issues and pull requests when opened or closed

## v1.13.1

### Fixed
- Fixed an issue where hosts could fail to recover correctly after coming back online
- Fixed an issue where offline hosts could incorrectly appear as online after becoming unreachable
- Fixed an issue where cached app lists could remain accessible after the host was disconnected
- Fixed an issue where streaming sessions could fail to reconnect after disconnecting in some cases
- Fixed an issue where automatic host discovery could occasionally fail to find new hosts
- Fixed an issue where gamepad shortcuts did not work when multiple gamepads were connected
- Fixed an issue where certain gamepads could unexpectedly stop responding during streaming
- Fixed an issue where gamepad action buttons would trigger rapidly when held down during UI navigation

## v1.13.0

### Added
- Added automatic local network host discovery using a HTTP subnet scanner
- Added support for IPv6 addresses and DNS hostname when connecting to hosts
- Added Wake-on-LAN (WoL) support for hosts connected via IPv6 networks
- Added centered status icons to indicate whether hosts are offline or unpaired

### Changed
- Optimized dependency downloads to significantly reduce Docker image build times

### Fixed
- Fixed an issue where automatic host discovery could occasionally restore outdated IP addresses
- Fixed a race condition where the first app was selected before the app list had fully loaded
- Fixed pairing deadlocks causing pairing requests to remain stuck after canceling
- Fixed network hangs that could leave the app stuck on the 'Loading Apps' screen

## v1.12.1

### Changed
- Optimized the Docker build process with persistent cache mounts for faster builds
- Prevented selection of resolutions unsupported by the TV's hardware capabilities
- Excluded hidden files and directories to prevent unnecessary Docker cache busting
- Updated the Tizen certificate keystore password to meet minimum password requirements

### Fixed
- Fixed pairing failures with Sunshine using a randomly generated unique client ID
- Fixed an issue where canceling the pairing dialog would cause subsequent pairing attempts
- Fixed logging in the NvHTTP constructor to prevent undefined values from being printed
- Fixed a deserialization bug where newly revived hosts failed to inherit their properties correctly

## v1.12.0

### Added
- Introduced a new 'Optimize bitrate presets' setting to calculate optimal bitrate values
- Implemented handling of standard and optimized bitrate presets based on toggle state

### Changed
- Improved release notes extraction and formatting for better readability
- Updated 'System info' placeholder and reduced redundant API calls across the codebase
- Updated versioning logic to inject build metadata for identifying pre-releases
- Disabled 'Game mode' setting for Tizen 5.5 due to lack of support from WASM player
- Updated bot-stale workflow to restrict exempted issue labels
- Configured workflow to close issues if the author does not respond to a request for more information

### Fixed
- Fixed broken OpenSSL download URL in Emscripten SDK ports
- Fixed an issue where multiple elements could remain focused during navigation

## v1.11.1

### Added
- Added helper functions to resolve DOM elements from various target types
- Added helpers for resolving element ID and safely handling focus and blur
- Added helper for safely clicking elements with disabled state checks

### Changed
- Refactored mark and unmark to use resolve element function and removed duplication
- Applying DOM helper utilities across views and improve navigation behavior
- Enhanced MDL dropdown menu handling for selection and closing
- Improved navigation and UI behavior in 'Add Host' dialog and applied style fixes
- Unifying gamepad and remote control selection logic using a single view handler

### Fixed
- Fixed toggle switch behavior and ensured consistent handling across Tizen versions

## v1.11.0

### Added
- Added support for custom ports when connecting and pairing with a host
- Added HTTP port sanitization and fallback to default on invalid values
- Added input validation for IP address and optional port in the text field

### Changed
- Fallback to default port when entering an IP address using numeric fields

### Fixed
- Fixed host polling execution in background after deletion
- Fixed navigation index out of bounds upon host deletion
- Fixed navigation input being active during loading screens
- Fixed a bug in the pairing process that was causing random pairing failures

## v1.10.3

### Added
- Added the Patreon platform for project support

### Changed
- Refactored Dockerfile to remove unused dependencies and steps
- Disabled monthly USB package release schedule and enabled manual trigger
- Replaced the snackbar with a proper dialog in DialogMsg and ignored .DS_Store
- Optimized Dockerfile to cache backend build layers during frontend changes
- Improved issue templates and included 'Discussions' link for quick interaction

## v1.10.2

### Changed
- Updated QR code in the 'Support' dialog that redirects to the correct Wiki page

### Fixed
- Fixed issue where SDB and other Tizen Studio tools were removed during Docker image cleanup

## v1.10.1

### Changed
- Configured workflow to mark inactive issues as stale and close them after a certain period of time
- Updated 'Compatibility Warning' dialog to simplify message for affected Tizen platform
- Updated 'h264bitstream' library to fix a potential memory leak and improving stability
- Improved Dockerfile by refining multi-stage build and cleanup to reduce image size
- Disabled USB package creation due to the USB Demo packaging tool being discontinued by Samsung

### Removed
- Eliminated the need to restart Moonlight after selecting a video codec or audio configuration

## v1.10.0

### Added
- Introduced a new 'Game mode' setting that allows changing the game mode state
- Added a new 'Warning' dialog and corresponding view to display warning messages
- Implemented functionality for the game mode switch with proper handling across Tizen versions
- Handled video latency modes based on toggle switch state during stream start request

### Changed
- Refactored media source pipelines and reinitialized video decoding configuration at stream startup
- Renamed 'UI Settings' category to 'Advanced Settings' and adjusted its order
- Reorganized settings by relocating options into better structured categories
- Reordered Tizen privileges, settings, and metadata entries in the app configuration

## v1.9.2

### Added
- Added workflow for building and publishing development releases with associated files

### Changed
- Reverted HEVC and AV1 codec profiles to previous level to allow higher stream settings

### Fixed
- Fixed issue where the 'Add Host' container wasn't focused after splash screen loaded
- Fixed issue with 'Quit Running App' button not focused properly after stopping the game
- Fixed issue where cancelling 'Exit Moonlight' dialog added double focus to host containers
- Fixed issue with the running game card not correctly reflecting the active game session

## v1.9.1

### Added
- Added badges to settings options to indicate new, preview, or experimental features

### Changed
- Refined multiple settings descriptions to provide clearer context and usability
- Updated the workflow file for stable releases and changed to manual trigger for the master branch
- Improved the workflow process for USB releases, updated the release notes, and made minor fixes

## v1.9.0

### Added
- Added a new 'UI Settings' category for interface customization options
- Introduced a new 'Unlock all frame rates' setting to enable higher FPS options
- Implemented handling for unlocking all FPS options based on toggle switch state
- Expanded the 'Unlock all frame rates' setting with a new '144 FPS' option

### Changed
- Rearranged settings by moving options into more appropriate categories
- Adjusted high-resolution scroll event scaling factor for smoother wheel input

## v1.8.1

### Added
- Added extra buffer space for IDR frames to accommodate potential SPS fixup

### Changed
- Expanded initial decode buffer size from 128 KB to 1 MB to improve playback stability
- Reduced the level profiles of all video formats to ensure better device compatibility
- Refined on-screen overlays for better alignment to screen edges and improved readability

### Fixed
- Fixed an issue where server polling continued in the background during an active stream session

## v1.8.0

### Added
- Introduced a new 'Performance statistics' setting that displays performance information while streaming
- Implemented functionality to toggle the performance stats switch and save changes
- Added on-screen overlay for performance statistics shown only during streaming sessions
- Added functionality to aggregate metrics and present detailed statistics in a formatted output
- Added accurate tracking, calculation, and measurement logic for video performance statistics
- Handled performance stats updates and displayed metrics derived from stream performance
- Implemented shortcut functionality to toggle performance stats via remote control, keyboard, and gamepad

## v1.7.1

### Added
- Added loading screens to 'Hosts', 'Apps', and 'Settings' views for smoother transitions
- Added functionality to support posting messages asynchronously to the main thread
- Defined MIN and MAX macros for cleaner value comparisons across the codebase

### Changed
- Improved handling of stream termination to prevent video display from remaining stuck

### Fixed
- Minor bug fixes, code refactoring and general improvements

## v1.7.0

### Added
- Introduced a new 'Connection warnings' setting that disables warning messages while streaming
- Implemented functionality to toggle the connection warnings switch and save the changes
- Added on-screen overlay for connection warnings shown only during streaming sessions
- Handled connection status changes and provided warnings based on connection quality

### Changed
- Extended host object with additional server info and applied validation checks
- Updated 'Host Details' dialog to display additional server info with fallback validation

## v1.6.1

### Added
- Added encryption flag to stream configurations that disables encryption support

### Changed
- Updated 'Restart Moonlight' dialog to display appropriate message based on the restart request

### Fixed
- Fixed image tag setup in scheduled workflow to use the correct Docker image tag
- Fixed navigation view issues caused by pressing the RED key outside stream session
- Fixed mouse wheel scroll direction issue caused by previously disabled floating menu

## v1.6.0

### Added
- Introduced a new 'Audio configuration' setting that allows selection of audio channels
- Added a navigation view to interact with the new 'Audio configuration' setting
- Implemented functionality to save value and initiate the stream with preferred audio config
- Added a warning message when selecting 5.1 or 7.1 surround sound options
- Handling of audio channels based on the selected audio configuration option

### Changed
- Enhanced audio decoding logic to support 5.1 and 7.1 surround audio channels

## v1.5.1

### Added
- Added issue templates for bug report and feature request with selection options
- Added workflow for scheduled release USB method with associated file

### Changed
- Improved pull request template with structured sections and helpful instructions
- Improved workflow for automated release publishing with associated file

### Removed
- Removed the 'Buy Me a Coffee' funding platform due to regional restrictions

### Fixed
- Minor bug fixes, code refactoring and general improvements

## v1.5.0

### Added
- Introduced a new 'Color range' setting that enables full color range while streaming
- Implemented full color range handling based on toggle switch state
- Added hardware decoding mode flag for audio and video playback configurations

### Changed
- Increased the maximum bitrate slider for the bitrate menu from '120 Mbps' to '150 Mbps'

### Fixed
- Fixed focus issue on 'Continue' button after toggling its disabled state in the 'Add Host' dialog
- Fixed an issue with the running game card style not being applied when navigating to the 'Apps' view

## v1.4.1

### Added
- Implemented auto-checking for new Moonlight updates at application startup
- Notify and add a new 'Update Moonlight' button to view update release notes

### Changed
- Preventing API requests by limiting the interval when performing update checks at startup
- Ensured that server information is refreshed before background polling of the host begins
- Renamed 'Advanced Settings' category to 'Video Settings' to better align with the relevant settings

### Dependencies
- Updated 'tizen-studio' tool from v5.6 to v6.1

## v1.4.0

### Added
- Added a new 'Audio Settings' category which will contain audio settings
- Added 'HDR mode' parameter to launch and resume requests to auto-toggle HDR on host PC

### Changed
- Reorganized settings by moving options across different categories for better grouping
- Improved handling of video codec selection and HDR mode state for better value determination
- Enhanced server codec mode support for proper value handling based on the selected video format

### Fixed
- Fixed validation of non-pinned TLS trusted certificates

## v1.3.1

### Changed
- Improved manual release update checking and eliminated redundant code
- Renamed 'Decoder Settings' category to 'Advanced Settings' for better understanding
- Improved settings view handling, navigation control, and reduced repetitive code
- Refined setting labels and option names for improved clarity and usability
- Improved Java configuration for Emscripten and bypassed Java check for Tizen Studio

### Fixed
- Fixed incorrect conditions causing toggle switches to misinterpret their default state

## v1.3.0

### Added
- Added a new 'System Update' icon for the 'Check for Updates' button
- Introduced a new 'Check for Updates' button to check for new Moonlight updates
- Implemented version comparison and release notes extraction for new updates
- Introduced a new 'Update Moonlight' dialog and its corresponding view
- Implemented version info and release notes in the 'Update Moonlight' dialog

### Fixed
- Minor improvements, code refactoring, and rearrangement across the application

## v1.2.20

### Added
- Added warning messages for resolution, frame rate, bitrate, and codec selection

### Changed
- Simplified setting descriptions to improve readability and reduce unnecessary details
- Updated '480p' video resolution setting for better standardization and compatibility
- Rearranged elements for better code structure, organization, and readability

### Fixed
- Fixed an issue where the bitrate slider was ignoring decimal values due to incorrect parsing

## v1.2.19

### Added
- Added more system details and improved structure in the 'System Info' placeholder

### Changed
- Changed the default video resolution setting from '1080p' to '720p'
- Increased the minimum bitrate slider for the bitrate menu from '0 Mbps' to '0.5 Mbps'
- Changed the default video bitrate setting from '20 Mbps' to '10 Mbps'
- Improved Dockerfile with the 'wgt-to-usb' tool for generating a USB installer

### Fixed
- Minor bug fixes, code refactoring and general improvements

## v1.2.18

### Added
- Added a new 'Tizen' metadata: 'Floating Navigation' to disable the floating menu in the app
- Added 'Optimize Games Settings' and 'Play Audio on PC' settings to the stream start request

### Changed
- Improved handling of layout elements for displaying the stream view

### Fixed
- Fixed an issue where stream settings and parameters did not apply when resuming an app
- Fixed an issue where repeated clicks on host and game containers caused multiple instances of streaming sessions

## v1.2.17

### Added
- Added new snackbar messages for additional cases of unexpected streaming termination

### Changed
- Partially reverted audio sync and video player changes to their original implementation
- Enhanced comments, console logs, and snackbar messages for improved debugging and clarity

### Dependencies
- Updated 'opus' module from v1.4 `c854997` to v1.5.2 `ddbe483`

## v1.2.16

### Added
- Implemented scrolling navigation to the previous or next card in the 'Hosts' and 'Apps' views
- Implemented scrolling navigation to the current card row in the 'Hosts' and 'Apps' views

### Fixed
- Fixed an issue where the game card was not focused when entering or returning to the 'Apps' view
- Fixed an issue where the focused card row did not scroll when entering or returning to the 'Hosts' and 'Apps' views
- Fixed an issue where the app list was not refreshed after selecting the host container
- Fixed an issue where the 'Quit App' dialog would appear even if no app or game was running

## v1.2.15

### Added
- Added a scrolling text animation for host and game titles when focusing on the card

### Changed
- Improved the structure of the host and game containers by refining all their elements
- Enhanced styling and visibility in the 'Hosts' and 'Apps' views for rows, cards, and titles
- Improved navigation in the 'Hosts' and 'Apps' views while reducing repetitive code

### Fixed
- Fixed a scrolling issue with host and game cards due to navigation delay
- Fixed minor navigation issues across different views to improve stability

## v1.2.14

### Changed
- Enhanced styling and visibility for the header, navigation bar, and buttons
- Improved size and styling of snackbar logs, tooltips, and dialogs for better readability
- Enhanced button styling across the app and refined dialog text appearance
- Improved styling in the 'Add Host' dialog for both IP address field modes to ensure clarity
- Updated the content and style of the 'Navigation Guide' dialog for better readability
- Enhanced visibility and styling in the 'Settings' view for categories, options, menus, and icons

## v1.2.13

### Added
- Added the application logo with animation to the splash screen

### Changed
- Increased the spinner size with rounded corners and enhanced text visibility
- Adjusted the size of the 'Add Host' and 'Host Container' icons for better visibility
- Moved the 'icons' folder to the 'static' directory for better organization of assets
- Replaced the function to stop the streaming session with the correct one for keyboard input

### Removed
- Removed unused styling properties and incompatible event listeners

### Fixed
- Fixed a performance issue when navigating game cards in the 'Apps' view

## v1.2.12

### Added
- Added the 'Tizen' profile: 'TV Samsung' to determine the type of device used in the application

### Changed
- Disabled the 'ChromeOS' network service discovery feature, which is not compatible with Tizen OS

### Removed
- Removed the 'Exit app' button from 'Settings' that was used to immediately terminate the app
- Removed the 'Game Mode' metadata to prevent app crash issue when starting streaming on newer Tizen OS

### Fixed
- Fixed an issue with the application icon file path causing a configuration error
- Fixed an issue during address polling when the host status is online or offline
- Fixed a focus issue on the 'Settings' button when returning to the 'Hosts' navigation bar

## v1.2.11

### Added
- Introduced a new 'HDR mode' setting that allows HDR streaming on HDR-capable devices
- Implemented logic to load the stored HDR value and start the stream in HDR mode
- Implemented functionality to update and save the video codec value and the HDR state

### Changed
- Handled switching between standard and Main10 codec profiles based on selected codec and HDR state
- Improved the 'Video codec' setting to better handle codec switching during HDR state changes
- Updated the QR code in the 'Support' dialog that redirects to the new guide

## v1.2.10

### Added
- Introduced a new 'Wake On LAN' feature for waking up the host PC
- Implemented functionality to update and store the valid MAC address for the host PC
- Added a new 'Wake PC' option to the 'Host Menu' dialog to allow waking the host PC
- Introduced a new 'Host Details' dialog and its corresponding view
- Added a new 'View details' option to the 'Host Menu' dialog to view host details

### Fixed
- Minor bug fixes, code refactoring and general improvements

## v1.2.9

### Added
- Added a new 'Menu' icon for the 'Host Menu' button
- Introduced a 'Host Menu' button to show host button options
- Introduced a new 'Host Menu' dialog and its corresponding view
- Implemented functionality to clear box arts from internal storage
- Added a new 'Refresh apps' option to the 'Host Menu' dialog to refresh apps and games
- Added a new 'Delete PC' option to the 'Host Menu' dialog to allow removing the host PC

## v1.2.8

### Added
- Introduced a new 'Flip A/B face buttons' setting that swaps the 'A' and 'B' button mapping for the gamepad
- Introduced a new 'Flip X/Y face buttons' setting that swaps the 'X' and 'Y' button mapping for the gamepad
- Implemented logic to handle different layouts of gamepad face buttons based on toggle state

### Changed
- Optimized functionality to save and load box arts to internal storage for better performance

## v1.2.7

### Added
- Added a new 'Input Settings' category which will be used to hold input settings
- Introduced a new 'Rumble feedback' setting that allows changing the state of the rumble feature for the gamepad
- Introduced a new 'Mouse emulation' setting that allows changing the state of the mouse feature for the gamepad

### Fixed
- Minor bug fixes, improved visual styling and general improvements

### Dependencies
- Updated 'material-icons' library to the latest version

## v1.2.6

### Added
- Introduced a new 'Sort apps and games' setting to change the sorting order of apps and games
- Implemented functionality to change the sort order for the list of apps and games

### Fixed
- Fixed a warning issue where casing did not match for 'as' and 'FROM' keywords

### Dependencies
- Updated 'moonlight-common-c' module from `48d7f1a` to `8599b60`

## v1.2.5

### Added
- Implemented functionality to handle repeat actions and navigation delay for gamepad while in-app
- Implemented a workaround to send the escape key to the host by pressing the ESC key twice on the keyboard

### Removed
- Removed global navigation delay from remote control while in-app

### Fixed
- Minor bug fixes and refactored code for improved readability

### Dependencies
- Updated 'tizen-studio' tool from v5.5 to v5.6

## v1.2.4

### Added
- Added a new 'Navigation' icon for the 'Navigation Guide' button
- Introduced a new 'Navigation Guide' button to learn about navigation controls
- Introduced a new 'Navigation Guide' dialog and its corresponding view
- Implemented functionality for handling the 'Navigation Guide' dialog

### Changed
- Minor enhancements in visual stylization and general improvements

## v1.2.3

### Added
- Added a new 'Tizen' metadata: 'Game Mode' which enables the app to use game mode
- Added the 'Buy Me a Coffee' platform for developer support

### Changed
- Show the 'Restart Moonlight' dialog after restoring default settings instead of the snackbar
- Quick switching to the alternate IP address field can now be done by pressing 'Channel Up/P+' or 'Select/Back' button

### Fixed
- Fixed an issue with the server codec mode support value not displaying correctly

## v1.2.2

### Added
- Added a new 'Tizen' privilege: 'Media Storage' that gives access to the TV's internal storage
- Added additional detailed logging for debugging purposes

### Changed
- Improved existing logs for better debugging and understanding

### Fixed
- Refactored code for improved readability and maintainability

## v1.2.1

### Added
- Introduced a new 'Mouse Emulation' feature for gamepad input
- Added snackbar notifications for mouse emulation state changes
- Implemented logic to handle mouse movements with the Left Stick
- Implemented logic to handle mouse scrolls with the Right Stick
- Implemented logic to handle mouse buttons with the Face Buttons

## v1.2.0

### Added
- Introduced 'AV1' as a new video codec option in the 'Video codec' settings
- Implemented logic to handle server codec mode support checks
- Added the High Level 5.1 profiles for AV1 and AV1 Main10 codecs

### Fixed
- Fixed navigation issues when switching between views

## v1.1.20

### Added
- Added a new 'Tizen' metadata: 'Voice Guide' which disables the voice guide in the app
- Implemented navigation to go to the previous or next row in 'Hosts' view
- Added a navigation delay for the bitrate slider when adjusting the value
- Implemented navigation to go to the previous or next option in 'Settings' view

### Fixed
- Refactored code for improved structure and readability

## v1.1.19

### Added
- Added a new 'Tizen' privilege: 'Fullscreen' which allows the application to use the full screen view
- Disabled the 'Continue' button to prevent multiple connection requests when adding a host
- Re-enabled the 'Continue' button upon successful, failed or cancel processing when adding a host

### Changed
- Enhanced visual styling across multiple elements in the application

### Fixed
- Fixed a navigation issue to ensure proper bound checking for previous/next row

## v1.1.18

### Added
- Added a FUNDING file to enable project funding based on supported model platforms
- Implemented logic to handle focus for the active element based on the IP address switch state

### Changed
- Enhanced navigation controls for the 'Add Host' dialog view
- Updated implementation logic to initialize IP address fields with predefined values

### Fixed
- Fixed navigation issue after removing a host, preventing focus from shifting out of view

## v1.1.17

### Added
- Introduced a new 'IP address field mode' setting to change the field mode when entering the IP address
- Implemented functionality to toggle and save the preferred mode for the IP address field

### Changed
- Enhanced the 'Add Host' dialog to provide two different IP address fields
- Improved navigation for the 'Add Host' dialog view to support both IP address fields

## v1.1.16

### Added
- Added additional navigation controls for special cases
- Added the ability to remove a host by pressing 'Channel Up/P+' (remote) or 'Select/Back' (gamepad) while hovering over the host
- Implemented a rumble vibration effect when the gamepad is connected

### Fixed
- Minor bug fixes and general improvements

## v1.1.15

### Added
- Added a new 'Restart' icon for the 'Restart App' button
- Introduced a 'Restart App' button for instant application restart
- Added additional query parameters for launch and resume requests

### Fixed
- Refactored code for improved structure and readability

## v1.1.14

### Added
- Added a new 'Drop Down' icon for multi-select buttons

### Changed
- Adjusted the size of the 'Add Host' and 'Host Container' icons for better visibility
- Changed the color of the 'Power Off' icon to white as the default
- Enhanced the visual stylization application-wide

## v1.1.13

### Added
- Expanded settings: Reintroduced '90 FPS' frame rate option
- Added bitrate presets for '90 FPS' frame rate option

### Changed
- Improved visibility and readability of tooltips
- Improved snackbar design for enhanced user experience

## v1.1.12

### Added
- Introduced a new 'Video codec' setting that allows selection of video codec
- Implemented functionality to select, save, and initiate the stream with the preferred video codec
- Introduced a new 'Restart Moonlight' dialog and its corresponding view
- Implemented functionality for handling the 'Restart Moonlight' with confirmation dialog
- Added a navigation view for interacting with the new 'Video codec' setting

## v1.1.11

### Added
- Added snackbar notification to warn user to restart app after restoring default settings

### Changed
- Updated the icon of the 'Quit Running App' button for improved appearance
- Improved the snackbar notifications when quitting the running app to provide better clarity
- Upgraded H.264 codec from High Level 4.2 to High Level 5.1 profile

### Removed
- Removed audio encryption flags from stream configurations

### Fixed
- Minor bug fixes and general improvements

## v1.1.10

### Added
- Added bitrate presets for '120 FPS' frame rate option
- Added workflow for automated Docker image publishing

### Changed
- Optimized Dockerfile using multi-stage build to reduce Docker image size

### Fixed
- Fixed gamepad button mapping issue with 'X' and 'Y' buttons

## v1.1.9

### Added
- Added a new 'Power Off' icon for the 'Exit App' button
- Introduced a 'Exit App' button for immediate application termination

### Changed
- Enhanced the visual stylization of the 'Settings' container

### Fixed
- Fixed control navigation issues in multiple views

## v1.1.8

### Added
- Introduced a new 'Restore Defaults' button in the 'Settings' navigation bar
- Introduced a new 'Restore Defaults' dialog and its corresponding view
- Implemented a function to reset all settings to their default values
- Implemented functionality for handling the 'Restore Defaults' with confirmation dialog

## v1.1.7

### Added
- Added a new 'About' category that contains a 'System Info' button as a placeholder
- Added three new 'Tizen' privileges that grant access to app and system information
- Implemented functionality to load system information in the 'System Info' button
- Implemented all navigation views for full interaction within the 'Settings' container
- Implemented navigation to go to the previous or next category in 'Settings' view
- Implemented functionality to handle category clicks and show the settings options in the right pane

## v1.1.6

### Added
- Introduced a new 'Settings' button and created a 'Settings' container
- Implemented functionality for managing the 'Settings' container
- Grouped all settings categories and added them to the left pane of the container
- Expanded settings: Reintroduced '120 FPS' frame rate option

### Changed
- Increased the maximum bitrate slider for the bitrate menu from '100 Mbps' to '120 Mbps'
- Grouped and migrated existing settings options to the right pane of the container
- Converted all settings using 'Material Icon Toggle' to the 'Material Switch' for improved appearance

## v1.1.5

### Added
- Introduced a new way to stop the streaming session using the RED key on the remote control
- Implemented a reusable function for terminating the application

### Changed
- Improved host deletion functionality

### Fixed
- Minor bug fixes and general improvements
- Refactored code for improved structure and readability

### Dependencies
- Updated 'moonlight-common-c' module from `3ed3ba6` to `48d7f1a`

## v1.1.4

### Added
- Added gamepad timestamp for accurate detection of valid gamepads

### Changed
- Rearranged elements for improved structure
- Minor enhancements in visual stylization application-wide

### Fixed
- Fixed header display issues during the loading of host and game views
- Refactored code for improved structure and readability

## v1.1.3

### Changed
- Improved the header style for better appearance
- Updated the navigation logo and title to dynamically change based on the current view
- Enhanced the visual presentation of the host and game grids
- Enhanced the appearance of buttons in the navigation bar

### Removed
- Removed unnecessary media queries from the styling

## v1.1.2

### Changed
- Changed the root directory name for the build package
- Updated directory paths for certain core files

### Removed
- Removed all unnecessary core files of the 'ChromeOS' version
- Removed all unnecessary code components of the 'ChromeOS' version

### Fixed
- Fixed spelling errors in the code

## v1.1.1

### Changed
- Decreased the maximum bitrate slider for the bitrate menu from '150 Mbps' to '100 Mbps'
- Improved text readability of the 'Pairing' and 'Support' dialogs
- Improved the stream settings structure for better clarity

### Dependencies
- Updated 'tizen-studio' tool from v5.1 to v5.5

## v1.1.0

### Changed
- Updated stream configurations to align with the latest versions of modules

### Dependencies
- Updated 'moonlight-common-c' module from `50c0a51` to `3ed3ba6`
- Updated 'opus' module from v1.4 `82ac57d` to v1.4 `c854997`

## v1.0.20

### Changed
- Improved audio synchronization for a better streaming experience
- Reverted the order of combination keys for keyboard to the previous configuration for stopping streaming sessions
- Adjusted the bitrate presets for each resolution and frame rate options
- Improved the structure of the 'Wasm Player' and added comments to improve code clarity and understanding

### Removed
- Temporarily removed the '90 FPS' and '120 FPS' frame rate options due to functionality issues causing screen freezes

## v1.0.19

### Added
- Added additional TV key buttons and associated key codes
- Added and included a favicon created for the homepage
- Added snackbar notifications for gamepad connection and disconnection events

### Changed
- Improved navigation functionality for both remote control and gamepad input methods

### Removed
- Removed the sound effects to resolve a black screen issue occurring during stream startup

## v1.0.18

### Added
- Added a validation for 'IP Address' input field which allows only a maximum of 15 numerical characters
- Implemented the action of clearing the 'IP Address' input field after successful processing

### Changed
- Minor enhancements in visual stylization

### Fixed
- Fixed the gamepad disconnection issue
- Fixed the 'Volume UI' issue where it would not appear when changing the volume on the TV
- Refactored code for improved structure and readability

## v1.0.17

### Added
- Added a new 'Tizen' privilege: 'IME' which allows entering characters and symbols into text field
- Implemented navigation to go to the previous or next row in 'Apps' view

### Changed
- Improved error handling for missing audio capture device

### Fixed
- Fixed navigation blockage caused by bitrate slider sticking issue in 'Hosts' navigation bar

## v1.0.16

### Added
- Added additional app icon sizes
- Introduced sound effects to enhance the app experience

### Changed
- Minor enhancements in visual stylization

### Fixed
- Refactored code for improved structure and readability

## v1.0.15

### Added
- Added a snackbar notification for offline hosts
- Implemented logic to handle the Left Stick axis for in-app navigation
- Implemented a delay for smoother in-app navigation

### Changed
- Changed bitrate to custom presets for more options
- Updated tooltip text for all 'Settings' options

### Fixed
- Fixed spelling errors in the code

## v1.0.14

### Added
- Expanded settings: Introduced '90 FPS' and '120 FPS' frame rate options

### Changed
- Increased the maximum bitrate slider for the bitrate menu from '100 Mbps' to '150 Mbps'
- Updated server codec and video format

### Fixed
- Fixed focus navigation issue for settings items
- Fixed bitrate presets for '90 FPS' and '120 FPS' frame rate options
- Fixed the order of combination keys for both keyboard and gamepad buttons to stop streaming sessions

## v1.0.13

### Changed
- Updated all core implementation files for 'Tizen'

### Dependencies
- Updated 'opus' module from v1.1.3 `f6f8487` to v1.4 `82ac57d`

## v1.0.12

### Added
- Introduced a new 'Rumble Feedback' feature for gamepad input

### Changed
- Updated video codecs to a newer version
- Updated all core implementation files for 'ChromeOS'

### Removed
- Removed the 'SLOW_AUDIO_DECODER' condition to resolve a garbled audio playback issue occurring at the beginning of the stream

## v1.0.11

### Added
- Introduced a new 'Support' button and a new 'Support' dialog
- Added the QR code to 'Support' dialog which redirects to a guide
- Implemented functionality for handling the 'Support' dialog

### Changed
- Minor enhancements in visual stylization application-wide

## v1.0.10

### Added
- Introduced a new button: 'Remove All Hosts' in the navigation bar
- Implemented functionality for handling the 'Remove All Hosts' with confirmation

### Fixed
- Fixed control navigation issues in multiple views
- Refactored code for improved structure and readability

## v1.0.9

### Added
- Introduced a new 'Pointing Device' feature for mouse input
- Added tooltip for 'Back' icon button
- Enhancement the UI: Added 'Overlay' for all dialogs

### Changed
- Enhanced overall visual stylization application-wide

## v1.0.8

### Added
- Disabled text selection highlighting application-wide

### Changed
- Reverted a change and added comments for improved code clarity
- Optimized control navigation application-wide

### Fixed
- Refactored code for improved structure and readability

## v1.0.7

### Added
- Enhanced card hover styles for better appearance

### Changed
- Aligned 'Add Host' and 'Hosts PC' text to the center
- Increased the font size application-wide for better readability
- Changed the text content in the 'Pairing' dialog for better clarity
- Improved the readability of dialog texts and snack bar logs

## v1.0.6

### Added
- Enhanced button focus styles for better appearance

### Changed
- Adjusted the width of dialogs application-wide
- Adjusted padding for title and content text in dialogs
- Increased the width of the input field in the 'Add Host' dialog
- Adjusted dialog buttons to increase their size

## v1.0.5

### Added
- Introduced a new 'Exit Moonlight' dialog
- Implemented dynamic handling for 'Exit Moonlight' dialog
- Show 'Exit Moonlight' dialog via 'Back' button on 'Hosts' view

## v1.0.4

### Added
- Added comments to improve code clarity and understanding

### Changed
- Updated '480p' resolution setting
- Updated default bitrate setting from '10 Mbps' to '20 Mbps'
- Reordered 'STOP_STREAM_BUTTONS_FLAGS' buttons

## v1.0.3

### Added
- Expanded settings: Introduced '480p' resolution option
- Added bitrate presets for '480p' resolution option

### Changed
- Changed default bitrate presets and resolution settings from '720p' to '1080p'

## v1.0.2

### Changed
- Updated the 'Frame Pacing' icon for better appearance in the Settings menu
- Enhanced dialog and error messages application-wide

### Removed
- Removed extra white spaces and code formatting

### Fixed
- Fixed spelling errors in the code

## v1.0.1

### Changed
- Dockerfile has been updated for the build process
- Updated widget name and description
- Improved app logo icons for enhanced appearance in the Smart Hub

## v1.0.0

### Added
- Expanded settings: Introduced '1440p' resolution option
- Added bitrate presets for '1440p' resolution option
- Added a new 'Tizen' privilege: 'TV Audio' which allows to change the volume in the application
- Expanded TV key functionality to allow changing the volume from the remote control
- Implemented 'STOP_STREAM_BUTTONS_FLAGS' condition to specify a combination of buttons on the gamepad for stopping streaming sessions
