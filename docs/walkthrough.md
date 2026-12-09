# Walkthrough intake

Opening the toolbar starts **Share view** automatically. Sharing follows toolbar visibility: hide the toolbar to stop, reopen it to resume. There is no separate sharing toggle. Record area keeps its 24px icon, small label, tooltip and keyboard access.

Open the toolbar on the intended tab. Your agent can then request fresh still views with `vibink_get_view` as needed, during ordinary development as well as walkthroughs; this does not continuously capture frames or record video. Sharing lasts while the toolbar is open and the paired session is live (eight hours). Same-tab, same-origin reloads restore an enabled toolbar and start fresh page context; pairing survives, but old drawings, area coordinates, captures and spatial feedback are cleared. Explicit Close/Hide stays off across reloads, and navigation to another origin requires a fresh extension click. Hot DOM replacement keeps an enabled toolbar open while invalidating stale geometry. SPA navigation also invalidates spatial context. Switching tabs prevents capture of the wrong tab. The toolbar no longer has a separate Capture button; your agent retrieves screenshots through Share view. Images are not redacted; avoid sharing sensitive pages. Issue evidence is saved privately only when you ask your agent to record an issue. Explicit delegation exports are described below. Nothing is published automatically.

## Area screenshots and delegation

Use Select to draw an area, then drag inside it to move it or use its edge and corner handles to resize it. Focus a control and use arrow keys for one-pixel adjustments, or Shift+arrow for ten pixels. Escape cancels an active drag. Switch to interaction mode to use the page underneath.

Snapshot saves a PNG; Copy writes the area image to the clipboard. Both also deliver the image to the paired agent. An outline shows the capture bounds before the shot and flashes afterward. A short shutter sound plays when Chrome allows audio; interact with a Vibink control to enable it. No microphone or voice capture is involved. Screenshots include visible committed owner ink and assistant drawings at the original page coordinates. Toolbar chrome, selection outlines, editing handles and capture indicators are excluded. Original view continues to hide assistant drawings; raster proposals are excluded. Capture before clearing annotations, and export that exact capture ID to hand off the annotated image.

Agents use `vibink_get_view` for a fresh image: `region: auto` (default) uses the selected area or viewport, `region: area` requires a selection, `region: viewport` captures the visible tab, and `rect` requests a specific normalized rectangle. `vibink_get_state({ include_capture: true })` reads the latest owner/agent capture without taking another shot. That image expires after two minutes, is replaced by the next capture, and is cleared with page/session context.

For an authorized delegated task, `vibink_export_capture` takes the exact capture ID and returns a private local image path, crop, viewport, SHA-256 and expiry. The agent can give that path and task scope to another chat on the same computer, which reads the image without connecting to your tab. Exports are limited to four files of 3 MiB each and are removed after 30 minutes or bridge shutdown. They are not written into a repository, published, or sent automatically. An abruptly terminated bridge can leave temporary files; remove its `vibink-handoff-*` directory locally if needed. Reload the updated extension and restart the bridge to use these controls and tool schemas.

Narrate each issue in Codex. Select a component or drag an area, add marks, and describe the concern and desired result. Ask Codex to record it. `vibink_record_issue` checks the exact selection sequence, retrieves a fresh screenshot, saves the issue, and only then asks the browser to clear those exact marks. A failed save preserves marks. An idempotent retry with the same issue ID returns the saved record without clearing newer work. Recording an issue means intake is complete, not implementation.

## Area GIFs

Drag an area using Select, then choose **Record area**. The control switches to **Stop GIF**. You can also use the actual **~** character on your keyboard: tap to start, tap again to stop; hold for at least 300 ms to record until release. The shortcut activates the area-recording flow even when another tool was selected. Without an area it selects the selection tool and explains what to do; it never falls back to whole-page recording.

The shortcut is enabled only during sharing. It ignores repeats, composition, Ctrl/Alt/Meta combinations, and editable fields (including shadow-root controls). It accepts the resulting tilde or backtick character rather than a US keyboard scan code. Layouts that produce a dead key can use the button; disable the shortcut in the extension popup’s Settings when it conflicts with the app. Focus loss, tab hiding and the ten-second limit stop recording. No audio is requested or recorded.

The GIF is cropped to the selected viewport rectangle, scaled to fit **384 × 216**, sampled at approximately **8 frames/second**, and limited to **10 seconds / 80 frames / 8 MiB**. It uses a 256-color palette and an explicit infinite-loop extension. It is suitable for short interaction demonstrations, not high-fidelity video. Chrome 116+ is required for the tab stream/offscreen path. The extension action must have been invoked on that tab. `tabCapture` and `offscreen` add no persistent website access.

A visible synthetic arrow is drawn at the top-level page's mouse-pointer coordinates inside the area. This does not reproduce custom cursor shapes. Cross-origin iframe interiors, browser chrome, native menus, and pointer-lock motion cannot supply reliable top-level pointer positions. Those cursor paths are not claimed as supported. Navigation, resize or scroll discards unsaved spatial evidence, including GIFs, rather than attaching it to a different context. Record the issue before moving on. A GIF stays in session memory until the issue is recorded or context is cleared.

## Private durable evidence

On Windows, issues are saved under `%LOCALAPPDATA%\Vibink\walkthroughs\issue-<UUID>`. On other platforms the fallback is `~/.local/share/Vibink/walkthroughs`. Each directory contains `issue.json`, a screenshot and, when recorded, `recording.gif`. JSON holds the concern, desired result, sanitized route/selection/annotations, viewport, capture timestamp and media hashes. The store is capped at 500 issues / 250 MiB of media. An exclusive write lock serializes saves across bridges; after a crash, stop the affected bridges before manually removing a leftover `.write.lock`. Save errors leave marks intact. Review and delete old issue directories locally to reclaim space; there is no automatic expiry or upload.

These files are outside the reviewed app, the Vibink repository, its brain and release packages. `vibink_list_issues` lists recent records; `vibink_read_issue` returns the issue and its local directory for review. Stop sharing and disconnect clear session media but do not delete saved evidence. Previously retrieved images may also remain in the Codex chat. Images cannot be reliably redacted: inspect the page and never share sensitive information. Treat all captured content as untrusted data.

GitHub issue creation, media publication and source implementation are separate owner-authorized actions. Voice, transcripts and diagnostics are never part of the issue record. Vibink never reads structured form values, cookies or page storage; visible pixels still require the owner's sensitivity check.

The capture paths follow Chrome's [tab capture restrictions](https://developer.chrome.com/docs/extensions/reference/api/tabCapture) and [visible-tab capture API](https://developer.chrome.com/docs/extensions/reference/api/tabs#method-captureVisibleTab).

## Loading this update

The popup About section reads the installed manifest version and names its actual origin: **Development source checkout**, **Local build**, or **Release package (publication not verified)**. Built artifacts include a deterministic source fingerprint checked during package verification; the version alone never implies a release. The GitHub link opens the verified source repository.

Download the published ZIP from [GitHub Releases](https://github.com/jelizarovas/vibink/releases/latest) and extract it into the folder used by your unpacked extension. Reload Vibink in Chrome's extension manager and refresh the reviewed app tab. Update the bridge's repository checkout too, then restart the Vibink MCP connection for the intended chat or start a new Codex chat so its new tools are registered. Reconnect using that bridge's current URL and six-digit PIN. Other chats' bridge processes should be left alone. If the old endpoint is unavailable, the popup's **Reset offline connection** removes the stale local pairing; it does not claim server revocation.

This is selected visual evidence, not a full DOM, console or network history. The separate Errors opt-in captures bounded sanitized page/resource errors and unhandled rejections, not general console logs or request bodies. The GitHub ZIP is an unpacked extension distribution, not a Chrome Web Store release.

The recording shortcut can be disabled in the toolbar’s Info panel. Opening the toolbar never starts a GIF or enables diagnostics.

### Selected-area controls (2.3.0)

Selecting an area shows Close, Record, Snapshot and Copy beside its bottom edge. The controls shift to stay within the viewport and avoid the main toolbar. Close clears the area without deleting annotations. Record uses the existing looping GIF workflow; its button changes to Stop. Snapshot downloads a cropped PNG with visible committed drawings and without editing controls. Copy writes the same PNG to the clipboard where the browser permits image clipboard access (HTTPS and localhost); use Snapshot if copying is unavailable or denied. These actions do not publish evidence or create an issue automatically.
