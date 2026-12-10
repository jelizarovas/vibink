# Same-tab responsive preview

Use **Mobile**, **Laptop** or **Full** directly below the toolbar header:

| Mode | Layout viewport |
| --- | --- |
| Mobile | 390 × 844 CSS pixels |
| Laptop | 1366 × 768 CSS pixels |
| Full | The browser's natural viewport |

The presets change actual layout and viewport media queries in the current document. They do not open another tab, reload the application, change its route or login, or create another chat connection. The preview scales to fit the available space when selected. Full clears Vibink's emulation; it does not resize the browser window. This is responsive layout review, not a simulated mobile operating system, user agent or touch device.

Mode changes invalidate prior drawings, selections, capture regions and spatial suggestions. Draw or select again after switching. Captures use the current emulated viewport and include committed annotations, with toolbar chrome excluded. Mobile/Laptop use Chrome's native screenshot command for the exact logical viewport, avoiding letterboxing and scale errors from capturing the whole browser surface.

Area GIF recording works in Mobile, Laptop and Full. Responsive modes encode bounded native viewport crops, avoiding the scaling and unused space in Chrome's tab video stream; Full retains its tab-stream recording. Recordings remain silent, local, at most 10 seconds/80 frames and 384 � 216 pixels. The pointer uses the same selected-area coordinates. Switching viewport cancels an active recording and discards its unsaved GIF rather than retaining obsolete coordinates.

## Chrome permission and lifecycle

Chrome requires the `debugger` permission for viewport emulation and does not allow it as an optional permission. Installing/updating this build may therefore require accepting Chrome's expanded permission warning. Chrome displays a debugging notice while preview is attached. The tooltip on Mobile and Laptop identifies this behavior.

Vibink attaches only after a trusted toolbar click on its active paired page. It exposes no arbitrary debugger command channel. Its fixed commands set/clear viewport dimensions, read layout metrics, and capture the authorized viewport. It does not enable network inspection, read cookies or storage, change the user agent, or instrument another tab.

Chrome arbitrates debugger conflicts. If DevTools or another debugger prevents attachment, Vibink reports the failure without displacing that tool. Opening DevTools or cancelling Chrome's debugger session can end preview; Vibink returns its controls to Full and keeps the chat pairing. It never repeatedly reattaches after cancellation.

Same-origin reloads retain the preview while the enabled toolbar restores with fresh geometry. Close, Disconnect, a successor Vibink tab, tab closure and cross-origin navigation release Vibink's debugger ownership. Only non-sensitive tab/mode/origin/dimension metadata lives in extension session storage; no preview preferences silently re-enable debugging after a new browser session.

## Verification boundary

The isolated Chromium suite checks real viewport/media-query changes, unchanged document and session on switching, owner pointer ink, cropped capture alignment and decoded animated GIF crops in every mode, Full restoration, and reload/cleanup behavior. Unit tests cover unauthorized callers, unsupported modes, debugger attachment failure, stale ownership rollback, and fixed screenshot commands. Physical-device parity and real DevTools frontend interaction are not claimed by synthetic debugger-detach checks.

The separate desktop + phone side-by-side design is not part of this feature.

Sources: [Chrome debugger API](https://developer.chrome.com/docs/extensions/reference/api/debugger), [permissions that cannot be optional](https://developer.chrome.com/docs/extensions/reference/api/permissions), [CDP Emulation](https://raw.githubusercontent.com/ChromeDevTools/devtools-protocol/master/pdl/domains/Emulation.pdl).
