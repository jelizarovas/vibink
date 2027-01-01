# Screen reviews

Click Vibink on the page. When unpaired, choose **Open local toolbar**. Open the arrow next to **Record** to enable the microphone or live camera inset. If Chrome needs permission, use **Gallery → Device access**, then return to the toolbar. Hold **Record** or **R** for half a second to start recording the active tab. Release once started. Press **R** during a video to pause or resume. Shift-hold the button to open the browser picker for another tab, window or screen. A short tap or keypress before recording opens area selection or records a GIF of an existing selection. The recorder survives navigation, toolbar closure, bridge disconnect and service worker suspension. Reopen Vibink on the originating tab after navigation. Stop via the toolbar, Gallery or the browser sharing controls when available. Closing the originating tab also stops the recording.

Use **Pause** for interruptions. Pause omits media from the file but keeps devices available. Toggle Mic and Cam off to release them. There is no session timer. After Stop, Vibink adds the duration and seek index. Use **Gallery** on the toolbar or **Settings → Recording gallery** in the popup to play or download videos. Gallery builds a seekable copy of older recordings where possible, stopping at the last complete media block if a write was interrupted. If Chrome rejects that copy, Gallery retries the original. The saved file stays unchanged. If capture is interrupted, reopen Gallery in the same browser profile and extension installation. A partial recording can lose unflushed bytes or have limited seeking. Nothing is recoverable before the first successful write.

To review with Astra, download the recording, check it for sensitive material and attach it to a video-capable conversation. Ask for a timestamped issue list with the observed behavior, intended change and any uncertainty. Nothing is sent automatically.

## Device settings

The arrow turns green when a device is selected. Review Mic and Camera before recording. The last choices apply to your next recording in this browser profile. Only an explicit recording start or device toggle turns on capture.

Active-tab video records the visible bubble directly. Keep the toolbar open to include the camera and reopen it after navigating. In the optional screen picker mode, the recorder draws the camera into the output. Pause to see and reposition it on the toolbar page.

## Move the camera

Drag the camera bubble with a mouse, pen or finger while recording or paused. Press **[** to shrink it, **]** to enlarge it or **0** to restore its default size and bottom-right position. The shortcuts work on the originating tab while the bubble is visible and leave text fields alone.

The bubble ranges from 10% to 40% of the shorter side in 5% steps. The recording uses the same relative placement within the chosen surface. Sharing a tab that contains the toolbar gives the closest match. Vibink remembers the relative position and size in this browser profile. Press **0** to save the default bottom-right position at 20%.

## Privacy review and threat model

- Screen pixels can include private fields, customer records, notifications, other windows and the recorder itself. Use a test account and the smallest appropriate surface. Avoid sensitive content and get permission from everyone who may be seen or heard. Never use this mode to record Codex conversations. No system or tab audio is requested.
- Only the owner starts a session with a deliberate hold on the active tab. The optional screen picker also requires a surface choice. No automatic capture, remotely supplied source ID or background device activation. Mic and camera default off on first use. Vibink stores their on/off choices locally, including changes made during recording. Opening the toolbar never activates a device. The browser mediates device permissions. The toolbar shows elapsed time, controls and a small live camera preview when enabled. A page cannot access the recorder, stored media or its controls through DOM messages.
- Controls are restricted to the originating toolbar and the extension gallery. Videos stay local. The live thumbnail appears in an isolated toolbar and may be visible in screen shares or captures. Normal toolbar sharing remains a separate feature.
- The recording is sensitive local data. The extension writes WebM chunks to origin-private browser storage, flushing each chunk. The bounded write queue stops capture on sustained disk pressure. Browser storage can be evicted, cleared or lost on extension removal. Download promptly. Anyone with profile or download access may be able to read the files. Delete both copies when no longer needed.
- No extra manifest permissions or new remote endpoints. The original silent area GIF and native Codex voice workflows remain separate.
