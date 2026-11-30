# Vibink 2.3.0

Connect with one pasted string, then work from a smaller toolbar with direct controls for drawing and annotation editing.

- The popup combines address, port and PIN in one field. Copy an agent prompt containing your extension ID, paste the returned connection string, and connect. Recovery prompts explain offline bridges, expired PINs, denied permissions and restricted pages. Settings controls the recording shortcut.
- The two-column toolbar has small labels, larger branding, immediate dragging and per-tool color dots. Click Pen, Highlight or Arrow again for 24 colors, editable hex and a thickness slider. Each remembers its color and thickness. Shape choices are three icon buttons.
- Select annotations to move or resize them. Shift-click selects multiple annotations from any tool; move, resize or delete the group. Escape clears selection before leaving the tool. Eraser supports hold-to-clear with progress feedback and Undo.
- Sharing follows toolbar visibility. Your agent can request fresh views while the toolbar is open; hiding it stops sharing. Area recording and diagnostics remain separate actions. The selected-area controls offer recording, snapshot and image copy. Hold Suggest to request feedback and hold Errors to enable page diagnostics.
- The local dev preview includes Popup, Toolbar and Launch website routes, with tabs and grids for comparing states without packaging.

## Update

Download `vibink-2.3.0.zip`, extract it into your existing unpacked-extension folder, then click Reload for Vibink at `chrome://extensions`. Refresh the application tab. Updating the same folder preserves the extension ID and preferences.

Update the bridge checkout to 2.3.0 and start a new coding-agent chat so its MCP process loads the new connection-string and sharing guidance. Existing chats keep their existing bridge process; this release does not restart them. Use the new popup's copy prompt to pair with the new chat.

## Distribution and limits

This is a GitHub ZIP release for loading unpacked in Chrome, not a Chrome Web Store publication. The ZIP contains the extension; the local MCP bridge runs from the repository with Node.js 22.

GIFs remain silent, selected-area recordings: up to 10 seconds, approximately 8 fps, within 384 × 216, with a synthetic pointer. Native menus, custom cursors and cross-origin iframe pointer motion have limits. Vibink does not record full DOM, console or network history. Saved issue evidence stays in private local storage and is never published automatically.

Validation covers the Node suite, package checks, isolated browser pairing, toolbar interactions, recording and evidence flow. Physical Surface Hub behavior, Chrome Web Store installation and a live coding-agent source-edit cycle are not claimed as tested.
