# Vibink 2.4.1

Agents now get explicit instructions for seeing the paired browser screen during ordinary development, and selected areas can be adjusted and shared for delegated work.

- Move an existing capture area by dragging inside it. Resize with its edge or corner handles, or focus a control and use arrow keys; Shift moves ten pixels. Escape cancels a drag. Interaction mode leaves the underlying page accessible.
- Screenshots show their bounds before capture and flash afterward. A short shutter sound plays when browser audio is enabled by an interaction with Vibink. The controls and capture indicator are excluded from the image; no microphone or voice capture is involved.
- Snapshot and Copy deliver the area PNG to the paired agent as well as saving or copying it locally. Each capture gets its own identity. The latest image stays in memory for two minutes or until replaced or invalidated by page/session changes.
- `vibink_get_view` supports the selected area, visible viewport, or a specific normalized rectangle. Tool descriptions and plugin instructions make screen access discoverable outside walkthrough intake.
- `vibink_export_capture` exports the exact current image for an authorized delegated task on the same computer. It returns a private temporary path, crop, viewport, checksum and expiry. Exports are limited to four files of 3 MiB each and removed after 30 minutes or bridge shutdown. Nothing is sent or published automatically.
- The Chrome action's ON badge is replaced by a small green dot tucked against the icon's top-right corner, clear of the white mark. Error status uses an amber dot and its existing tooltip.

## Update both parts

Replace the files in your unpacked-extension folder with `vibink-2.4.1.zip`, click **Reload** at `chrome://extensions`, and refresh the application tab.

Update the bridge checkout to 2.4.1. In Codex **Settings → MCP servers**, restart **Vibink** to load the updated tools and instructions. If the intended chat still exposes the older schema, fully quit and reopen Codex, then check discovery again. Re-pairing in the extension alone does not restart the bridge; even a successful new PIN can belong to an older running process.

Before reconnecting, verify that the intended chat exposes `vibink_get_view` with `region` and `rect` parameters plus `vibink_export_capture`. Obtain a new connection string from that chat and use it to reconnect the extension. See [setup troubleshooting](setup.md#troubleshooting) for the named-area capture flow.

## Distribution and verification

This is a GitHub ZIP release. No permissions or dependencies were added. The ZIP contains the extension; the bridge runs from the repository with Node.js 22.

Validation covers static checks, the Node test suite, package verification and isolated Chromium checks for real screenshot capture, copied/downloaded PNG dimensions, exact-image handoff, area movement/resizing/keyboard edits, HTTP/HTTPS action activation, restricted-page rejection, recording, pairing and context invalidation. Physical Surface Hub behavior, audible speaker output, cross-chat acceptance in a live Codex session and Chrome Web Store publication are not claimed as tested.
