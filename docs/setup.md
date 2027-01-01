# Vibink setup

For drawing and recording alone, click the extension on an HTTP or HTTPS page and choose **Open local toolbar**. You can skip the bridge setup below. The local toolbar does not poll for agent feedback or publish annotations. To share with Codex, close the local toolbar and connect explicitly. Save your work before switching modes.

Vibink has two local pieces: the Chrome extension that overlays the selected page and the MCP bridge that connects that browser session to a Codex task. Voice stays in Codex.

## Prerequisites

- A trusted local checkout at `C:\apps\vibink`.
- Node.js 22, matching the repository's dependency-free build and release scripts.
- Google Chrome with permission to load an unpacked development extension.
- Codex desktop, CLI, or IDE support for local MCP servers.
- For Surface Hub use, both devices on the same trusted private network.

## Install the development extension on each outlet

1. From the Vibink repository, run `npm run check` when you want the dependency-free static validation.
2. Run `npm run build`; no third-party package installation is required by the build script.
3. Open `chrome://extensions`.
4. Enable **Developer mode**.
5. Choose **Load unpacked** and select `C:\apps\vibink\dist`.
6. Pin Vibink to the Chrome toolbar so its click remains the visible activation gesture.
7. Open Vibink's popup and copy the displayed 32-character extension ID.

Build `dist` once on the trusted development PC. For a laptop or Surface Hub, copy the entire resulting `dist` folder—not individual files—to a stable local folder on that device, then choose **Load unpacked** and select that copied folder. Each unpacked installation can receive a different Extension ID, so copy the ID shown by Vibink on every browser you intend to use. A copied folder is not an automatic updater; after a future build, replace the copied folder contents, choose **Reload** for Vibink in `chrome://extensions` on that device, and refresh the ordinary web page where Vibink will run.

Chrome does not allow Vibink to inject into protected pages such as `chrome://` settings or the Chrome Web Store. Test on a normal HTTP or HTTPS page.

## Register Vibink globally in Codex

Vibink belongs to the development workflow, not to one application repository. Register it once in the global Codex MCP configuration so a fresh task opened in LotPro, a sales site, an extension, or another trusted checkout receives the same tools. See the [official OpenAI Codex MCP documentation](https://developers.openai.com/codex/mcp) for current global configuration, restart, and `/mcp` behavior.

From `C:\apps\vibink`, preview the registration first:

```powershell
powershell.exe -NoProfile -File scripts\register-global-mcp.ps1 `
  -ExtensionId "YOUR_32_CHARACTER_EXTENSION_ID" `
  -WhatIf
```

Then run the same command without `-WhatIf`. The script:

- requires Node.js 22 or newer and resolves absolute Node, Codex, checkout, and bridge paths;
- stores only the non-secret extension identity in the global MCP entry;
- defaults to loopback so only Chrome on this computer can reach the bridge;
- refuses to replace an existing global `vibink` entry unless `-Replace` is explicit; and
- backs up the existing Codex config before an authorized replacement.

For alternate unpacked installations on this PC, laptop, or Surface Hub, pass up to eight exact IDs:

```powershell
powershell.exe -NoProfile -File scripts\register-global-mcp.ps1 `
  -ExtensionId "PC_EXTENSION_ID","HUB_EXTENSION_ID" `
  -AllowLan
```

When adding a laptop or another browser later, rerun the command with the complete retained list and explicit replacement:

```powershell
powershell.exe -NoProfile -File scripts\register-global-mcp.ps1 `
  -ExtensionId "PC_EXTENSION_ID","LAPTOP_EXTENSION_ID","HUB_EXTENSION_ID" `
  -AllowLan `
  -Replace
```

Do not pass only the new ID: replacement intentionally rewrites Vibink's allowlist. Keep every outlet that should continue to connect, then restart Codex and start a fresh task so the new bridge receives that list. Confirm `vibink` appears in `/mcp` before pairing.

`-AllowLan` is an explicit security choice. Use it only on the development host that must accept a browser outlet over a trusted private network. Never port-forward the bridge or allow Node on a Public Windows Firewall profile.

After registration, restart Codex, open the target source repository, create a fresh task, and confirm `vibink` appears in `/mcp`. Ask the task to **Connect Vibink**; the MCP instructions make Codex call `vibink_connection_info` and return one `connectionString` containing the exact private address, port and current PIN.

Multiple open Codex tasks each start their own private bridge. The first normally uses port `59645`; later tasks choose a private fallback port and report it through `vibink_connection_info`. Always use the address reported by the intended task rather than guessing or scanning ports.

## Use Vibink on the development PC

1. Open Codex in the source repository you intend to change and start a fresh task.
2. Start the development server yourself, or explicitly ask Codex to start it, keep its terminal attached, monitor its output, and report the URL after readiness. The target repository's instructions still control whether Codex may run that server.
3. Say **Connect Vibink**. Codex provides one copyable connection string, `http://IP:port?pin=PIN`. Paste it into Vibink, not the browser address bar.
4. Open the page you want to discuss. Codex may open the URL when browser control is available and you authorize it.
5. Click the Vibink extension action. This is the required temporary `activeTab` access gesture; there is no safe URL flag that silently starts the extension.
6. On first use or after disconnecting, paste the complete string into **Connection string** and choose **Connect**. There is no task picker or separate PIN field in Vibink 2.3.0.
7. After pairing, clicking Vibink while the toolbar is idle opens it directly. When the toolbar is already open on the current tab, the icon opens the management card; choose **Hide toolbar** to stay paired or **Disconnect** to revoke the session.
8. Use the compact vertical labelled toolbar. Select taps one component and drag-selects an area. Drag inside an existing area to move it, use its handles to resize, or use its Close control to clear it. Pen, Highlight, Arrow, Shape, Text, Ruler, and Eraser remain separate tools. Shape activates on the first click; click it again to choose Rectangle, Rounded rectangle, or Circle. On a mouse laptop the toolbar stays dense; Surface Hub / touch-only screens keep the larger targets.
9. Let Codex inspect Vibink state. Review and authorize source changes using the normal Codex workflow.
10. Refresh and review. Codex may publish colored assistant marks or one adjustable visual proposal. Proposal approval confirms visual direction only. When Codex asks **Is this good enough?**, choose **Needs tweaks** to keep selection/ink or **Looks good** to clear the current user context while staying paired.

The toolbar X means **Hide toolbar — still connected**. Hiding clears the visible, viewport-bound context but preserves the paired task session. Use the prominent Disconnect action in Vibink's management card when the task should lose access entirely.

An enabled toolbar restores automatically after a refresh or development reload in the same tab and origin. Pairing and saved control preferences survive; old drawings, capture areas, screenshots and spatial feedback are cleared because the page may have changed. Hot DOM replacement keeps the toolbar open and invalidates stale geometry. Explicit Hide/Close stays off after reload. Navigation to a different origin requires a fresh extension click.

Opening the toolbar enables Share view: the paired agent may request fresh visible-tab or bounded-area screenshots while it stays open. Hiding or closing the toolbar stops sharing. There is no separate Capture button or sharing toggle. Area recording and diagnostics each require their own explicit action.

## Assistant suggestions

Codex may send a brief question, status, warning, or suggestion through `vibink_send_message`. Messages are limited to 500 characters and are delivered only to the authenticated active browser session.

Codex can use `vibink_draw` for safe-palette pen, highlighter, arrow, circle/shape, ruler, and text callouts. These assistant marks are a separate layer: normal assistant replace/clear operations do not remove user ink. `vibink_publish_proposal` creates one five-minute translucent draft rectangle. The owner can drag, resize, relabel, approve, or reject it; no host DOM or source is changed. The notification logo opens actual agent feedback, proposal status and review actions when available. There is no standalone Info panel.

Vibink keeps sanitized route, viewport, component/area selection, an `editFocus` summary (selector, class hints including test ids, parent path, CSS deltas), stylus/drawing flags, user ink, and bounded draft metadata warm in the intended task's bridge. Selection updates publish immediately; CSS slider deltas follow after a short debounce; the heartbeat keeps readiness fresh. Codex still has to call `vibink_get_state` or `vibink_wait_for_update`. When `editFocus` names a component or CSS draft, the task should search those class hints first. This mechanism never captures page pixels.

### Input and draft controls

- In Pen or Highlight, Shift-drag from an unmarked spot for a straight line. You can also press Shift during a stroke to straighten it until release. For an exact angle, click the start and Shift-click the end. Further Shift-clicks add connected segments. Undo removes one segment at a time. Shift-drag on an existing mark moves it.

- Press **Z** and drag from a sidebar item to a file, for example. The tail stays on the sidebar item while the tip follows the file. Select the arrow and drag either handle to change just that endpoint. A tip can travel offscreen and return. If a page removes either target from the DOM, Vibink hides the arrow until the same element returns.

- When drawing, a dot under the pen shows the current color and thickness. Vibink blocks page hover while the pen is in range, including between strokes. With no pen in range, one finger uses the selected tool to draw, highlight, select or erase. Drag two fingers in parallel to scroll the page or a panel. Spread them apart to zoom in or pinch them together to zoom out. Chrome controls the zoom range. Ink scales with the page and the toolbar stays the same size. Adding the second finger cancels the unfinished stroke or erase gesture. Lift both fingers to draw again with the same tool. Choose **Interact** (C) for normal page gestures. After a pen is detected, the stylus keeps its own tool so Interact can stay on mouse; click Select again (or hold it) and use **Separate pen tool** to turn that split off. Compatibility mouse events that follow a pen are ignored for 900ms.
- Use A for Pen, S for Highlight, D for Eraser, F for Ruler and G for Text. The lower row has Z for Arrow, X for Shape, C for Interact and V for Select. Shift+X draws an ellipse. Hold D for half a second to clear your marks. Ctrl+Z undoes ink and Ctrl+Shift+Z or Ctrl+Y redoes it, including while Interact is selected, unless a page field is focused.
- On compatible pens, holding the barrel button temporarily enters Select; a tip tap selects one component and a tip drag creates the marquee. Releasing restores the earlier tool. Mouse context menus are not intercepted.
- A recognized inverted/eraser end temporarily erases only user Vibink annotations. Use the labelled Eraser tool when hardware/browser eraser signals are unavailable.
- Ruler uses adaptive CSS-pixel tick spacing (at least 16 px, at most 40 intervals), a readable viewport-clamped label, `rem` from the root font, and `em` from the selected component font when available. In Select or Ruler, click a ruler line or its label, then use Delete/Backspace. Labels support Tab and Enter/Space selection. Measurements are not physical DPI.
- Select can also select your ink, arrows, shapes and text. A dashed outline marks the selected annotation; Delete/Backspace removes it and Ctrl+Z restores it. Typing in fields is unaffected. Eraser removes marks you point at. Hold Eraser or click it again while selected to clear all annotations. Page elements and agent overlays are not deleted by this shortcut.
- Toolbar icons are 24×24 CSS pixels, with at least 44 px button height and larger touch targets. Internal buttons are square; outer buttons conform only where they meet the rounded toolbar corners. Buttons meet their group edges, with content padding and keyboard focus indicators inside. The title bar contains the Vibink logo and Hide. The logo is 36×36 CSS pixels. Drag it to move the toolbar immediately; its dots show connection and unread feedback. Tooltips and accessible descriptions retain their meanings. Connection and unread badges never change icon placement. Each drawing icon shows its saved color in a small bottom-right dot, including when inactive. Color toggles a palette with swatches and custom hex entry; Escape or its close button dismisses it.
- CSS opens a movable, touch-friendly, reversible preview for bounded padding, margin, radius, border, color, and gap values. Reset/Cancel restores properties Vibink still owns. Slider changes stream sanitized deltas into warm context; Send to agent marks the draft submitted. Neither grants code-change authority.
- Write has been removed from the offered tools and keyboard shortcuts; Text still adds an ordinary annotation.
- Hold Errors for half a second to share errors for this session; its progress ring and Share errors label show the pending action. Release early, move away, or press Escape to cancel. Tap Errors while enabled to stop. This is a separate session opt-in for page errors, failed resource tags, and unhandled promise rejections exposed to the injected listener. It retains at most 30 redacted messages, 260 characters each. It does not collect general console logs, request bodies, or historical DevTools output.

Toolbar pointer activation avoids focus changes and bubble-phase page events, preserving most application menus. Browser-native selects and applications that dismiss menus from document capture-phase listeners may still close before the isolated toolbar receives the event; Vibink does not bypass browser event security.

For a visual comparison, call `vibink_connection_info`, place the proposed PNG in the exact returned `overlayDirectory`, and ask Codex to publish it with `vibink_publish_overlay`. That private directory sits under `%TEMP%\vibink\overlays` and is unique to the current bridge process. The tool accepts PNG only and enforces all of these limits:

- 1 MiB maximum per PNG;
- 4096 pixels maximum on either axis;
- 8 megapixels maximum;
- four active overlays maximum;
- 3 MiB maximum across active overlays; and
- two minutes maximum lifetime.

The overlay source path and base64 bytes are not included in MCP state summaries. A successful publication consumes the staged PNG, and bridge shutdown removes its validated private staging directory. Page-context change, turning Vibink off, or disconnecting clears published overlays. Publication is authenticated session feedback, not proof that the application or source code changed.

## Repo brain

Use `vibink_list_learnings` to review reusable learnings in the installed Vibink repository. Use `vibink_record_learning` only after the owner explicitly confirms the exact non-PII learning to preserve and its category: `design`, `interaction`, `project`, or `workflow`. The tool appends under this repository's matching `brain/` folder, never the separate application repository open in Codex, and does not rewrite earlier entries.

Do not record voice or transcripts, page content, captures, selections, annotations, diagnostics, credentials, personal data, or unverified runtime conclusions. Vibink never writes these automatically. A brain entry informs future work but does not authorize a code edit, command, Git action, deployment, or other change outside the normal Codex workspace boundary.

## Surface Hub flow

The development PC runs Codex, the source checkout, and the Vibink Bridge. The Surface Hub runs Chrome with Vibink installed.

1. Put the development PC and Surface Hub on the same trusted private network.
2. Start a fresh native Codex Voice task in the source project you want to change and confirm `vibink` in `/mcp`.
3. Ask Codex for the connection string for the exact LAN endpoint.
4. If Windows Firewall prompts for Node, allow only the **Private networks** profile.
5. On the Surface Hub, open the web application you want to work on.
6. Click Vibink, paste the complete LAN connection string, and choose **Connect**.
7. Use a finger to operate and scroll the page while a pen annotates or selects. Leave Interact selected for mouse and touch; the pen keeps its own tool after it is detected. Supported barrel/eraser signals temporarily switch pen behavior without changing the mouse tool.
8. Request screenshots or diagnostics only as one-off, visible actions when the structured selection and annotations are insufficient.
9. **Looks good** clears task-specific user marks/selection but stays paired. When the task should lose access entirely, click Vibink and choose **Disconnect**. The toolbar X only hides and is not Disconnect.

Use the PC's numeric private IPv4 address, not `localhost`, from the Surface Hub. Use the exact port and current PIN reported by the intended Codex task.

## Diagnostics consent

Diagnostics are a bounded snapshot, not continuous browser surveillance. When explicitly enabled, Vibink may share sanitized warning/error summaries, route and viewport metadata, and selected element geometry. It must exclude cookies, storage, authorization headers, request/response bodies, form values, and full browsing history.

Stop diagnostics immediately after the current issue is understood. A user denial is a normal supported path.

## Screenshot consent

Opening the toolbar intentionally enables on-demand screenshots for the paired agent. It does not start recording or diagnostics. Close or hide the toolbar to stop Share view; Disconnect also revokes the paired session.

For “screenshot the Prints pane,” the agent locates its bounds, then calls `vibink_get_view` with a viewport-normalized `rect`. Vibink shows that rectangle, captures and crops inside the extension, flashes and plays its shutter sound when browser audio is enabled, and returns the region image directly. The agent must not replace this flow with an external crop. A prior owner-drawn selection is optional; `region: area` captures it when present. Snapshot and Copy also make the selected-area image available to the agent.

The MCP image can be displayed directly. For owner-authorized delegation, `vibink_export_capture` exports its exact `captureId` to a private temporary local path. Other chats on the same computer can read that image without reconnecting the browser. Export does not itself send a message or authorize delegation; see [walkthrough.md](walkthrough.md) for lifetime and privacy limits.

Captured pixels can contain information that structured redaction cannot recognize. Inspect the page first and do not capture customer, employee, financial, medical, authentication, or other sensitive information. Clear the capture after Codex inspects it.

## Release preparation

- `npm run check` runs static manifest/source checks.
- `npm test` runs the Node test suite used by CI and the release workflow.
- `npm run build` clean-copies `extension/` to `dist/`.
- `npm run verify:package` verifies the generated extension tree.
- `npm run release` asks for the intended version bump and release notes, synchronizes `package.json`, `package-lock.json`, and `extension/manifest.json`, runs checks/tests/build/package verification, then creates `releases/vibink-VERSION.zip` and `releases/vibink-VERSION.zip.sha256`.
- `npm run release:auto` selects the default patch bump and creates the same package without version prompts. It does not publish unless `--publish` is explicitly passed.

Before either command, start from a clean `main` checkout after CI passes. Confirm that `package.json`, the lockfile, and the Chrome manifest use the same version. Inspect the output ZIP and record its SHA-256 digest.

These commands prepare a local release artifact. The explicit `--publish` path freshly fetches the matching remote `vVERSION` tag and `origin/main` before packaging and again immediately before `gh release create`. It proceeds only from a clean checkout whose `HEAD` equals that remote tag commit and whose commit is on `origin/main`. It does not stage, commit, tag, or push.

For an authorized workflow publication, the package job records the exact tagged commit and ZIP SHA-256 and uploads the ZIP plus checksum. The publish job downloads those same files, validates their digest and ZIP contents against `extension/` at the packaged commit, re-fetches the tag and `origin/main` to reject tag movement, and publishes the downloaded files without rebuilding. Workflow actions use immutable full commit pins with readable version comments. A Chrome Web Store upload or domain change is separate external work and requires an explicit request. Publisher credentials remain outside the repository.

## Troubleshooting

- **`vibink` is absent from `/mcp`:** inspect the global MCP registration, rerun `scripts\register-global-mcp.ps1` only when replacement is intended, restart Codex, and start a fresh task in the target repository.
- **The old chat exited before Disconnect:** copy the popup's recovery prompt, obtain a fresh connection string, paste it and press **Connect**. Vibink 2.3.0 rechecks the old bridge and asks before clearing an unreachable connection. That clears only the browser credential and local overlay; the old server session remains until its bridge stops or the session expires.
- **Saving a learning says the brain is busy:** wait for the active save to finish. If a crashed process left the lock behind, stop every Vibink bridge first, then remove only `<Vibink repository>\brain\.vibink-write.lock` and retry; never remove an active lock.
- **The action says the page is unsupported:** switch from a Chrome-protected page, PDF viewer, or store page to a normal HTTP/HTTPS tab.
- **The icon shows an amber dot:** click it to open recovery, copy the prompt to your agent, then paste its current connection string and press **Connect**.
- **The Hub cannot reach the bridge:** use the exact numeric private IP and reported port, confirm both devices are on the same private network, and allow Node on the Private firewall profile only.
- **The agent sees `vibink_get_view({})` without region parameters, or the popup reports an older bridge:** updating files, reloading Chrome, and re-pairing do not restart an existing MCP process. Open Codex **Settings → MCP servers** and restart **Vibink** ([official MCP setup](https://learn.chatgpt.com/docs/extend/mcp)). If the intended chat still exposes the old schema, fully quit and reopen Codex. Verify `vibink_get_view` exposes `region` and `rect`, and `vibink_export_capture` exists, before asking that chat for a new connection string. Reconnect with that exact value. A successful pairing or new PIN alone is not proof of a bridge upgrade.
- **Pairing fails:** ask Codex for a fresh connection string and paste the complete value before its PIN expires.
- **The overlay cannot control the page:** switch back to Interact mode, then reload and click Vibink again if the page navigated.
- **No diagnostics appear:** diagnostics are off by default; explicitly consent for this session, and remember that only bounded sanitized categories are eligible.
- **Capture was discarded:** return to the intended visible tab with its toolbar open and retry the agent view or selected-area Snapshot without switching tabs or changing page context during capture.
- **Marks point to stale content:** reload/reselect after navigation, resize, or scroll; Vibink intentionally invalidates old spatial context.

## Reuse an established connection

The toolbar's **Mobile / Laptop / Full** controls change the current tab's responsive layout while keeping its paired chat. This feature adds Chrome's debugger permission and debugging notice; see [responsive preview](responsive-preview.md) for presets, cleanup and DevTools limitations.

The five-minute PIN is only for initial pairing. The endpoint is remembered; the paired credential stays in extension session storage for up to eight hours. Ordinary refreshes, hard refreshes and brief transport failures reuse that session. During a transient drop, leave the Connection string field empty and press Connect to retry the saved session; the toolbar and open popup also retry automatically. Paste a new connection string only to deliberately update the endpoint or establish a genuinely new pairing.

Close/Hide stops sharing but keeps pairing. Explicit Disconnect revokes it. A bridge restart, expired/revoked session or loss of extension session storage requires a fresh pairing; an expired initial PIN alone does not. Credentials are not saved durably. Recovery targets the saved endpoint and does not discover, switch to or revoke another chat's bridge.

For agents, `browserConnections` counts pages currently sharing, not authenticated pairings. Check `bridge.pairingActive` in state (or `pairingActive` in connection info) before suggesting another PIN. Zero sharing pages with active pairing calls for reopening the toolbar or waiting for reload/transport recovery.

## Walkthrough issue intake

Owner-enabled walkthrough sharing, private durable issue evidence, save-then-clear and selected-area looping GIFs are documented in [walkthrough.md](walkthrough.md). Issue recording is a separate explicit action from ordinary Share view and repository brain learnings.

## Preview the UI without bundling

Run `npm run dev`, then open [the local preview](http://127.0.0.1:4174/). `npm run dev:popup` remains an alias. The server binds only to loopback, serves allowlisted source files, and refreshes open previews after edits. Stop it with Ctrl+C.

- **[Popup](http://127.0.0.1:4174/popup):** individual state tabs or All states, with Reset per card. Error states automatically exercise the real popup using synthetic connection input.
- **[Toolbar](http://127.0.0.1:4174/toolbar):** real extension toolbar on a sample workspace. Compare Copy suggestions, Copy waiting, Ready, Pen, Select, Stylus options, Suggest ready, CSS preview, Errors on, Shape options, Colors, Agent feedback and Bridge offline. Draw, select, drag the toolbar and open its panels. Reset restores each fixture. Chrome transport and storage are mocked in memory: no bridge requests, permissions, screenshots, recordings or saved evidence. Recording reports that it needs the installed extension. Walkthrough sharing can be explored but remains simulated.
- **[Launch website](http://127.0.0.1:4174/website):** actual `docs/` page with available-space, desktop, tablet and mobile views, or All sizes. Fixed viewports scale visually to fit their cards; **Open full page** gives an unscaled view. Copy actions and external download/documentation links remain real. Website release text still describes the published extension.

The routes are development tooling only and are not copied into the extension package or public website. Toolbar presets cover common UI states, not end-to-end Chrome/MCP verification.

Click **Connect Vibink to this chat** to copy an agent prompt containing this browser's extension ID. The same row offers a fresh connection when the bridge is offline or a PIN expires. Paste the prompt into your coding agent, then paste its connection string into Vibink and press **Connect**. The logo dot identifies connection status through its tooltip and accessible name; the version tooltip identifies build provenance. The header X closes only the popup. **Disconnect** revokes the authenticated browser session. Connect rechecks an old offline connection and asks before clearing it; the bridge rejects that reset if it has become reachable.

The old task picker listed bridge processes belonging to open Codex chats, not jobs managed by Vibink. Removing that picker does not stop any chat or bridge. To stop a bridge process, use the owning client's MCP controls. Do not stop another chat's process without the owner's instruction.

The connection string is pasted data, not a navigation link. The extension separates its PIN before requesting permission or saving the origin, then sends the PIN in the pairing POST body. It clears the field after pairing or when the popup closes. No PIN is saved in browser preferences.

The toolbar remembers a color for each drawing tool across pages: Pen starts blue, Highlight yellow, Arrow red, Shape purple, Text white and Ruler green. Shape variants share the Shape color. Color sits to the left of Eraser and edits the active drawing tool (or the last drawing tool while using Interact, Select or Eraser). Click Pen, Highlight or Arrow again to open its color palette and thickness slider. Thickness ranges from 1 to 32 CSS pixels and applies to new strokes; defaults are 3 px for Pen and Arrow and 14 px for Highlight. Each tool remembers its own thickness across pages. Only non-sensitive color and thickness preferences are saved.

Clear is part of Eraser in the toolbar: hold Eraser for half a second, or click it again while selected, to clear your annotations. Selection remains intact and Undo restores the cleared marks. Moving away or losing focus cancels a pending hold.

While holding Eraser, its progress ring fills and its label changes to **Erase all**, then returns to **Eraser**. In Select mode, hovering over an annotation adds a faint highlight. Drag the annotation to move it; release to save its position, Escape to cancel, or Undo to restore its previous position.

Selected annotations also have resize handles: corners for shapes, text and pen marks; endpoints for arrows and rulers. Text and circles keep their proportions. Drag a handle or focus it and use the arrow keys (Shift for larger steps). Resize follows the same release, Escape and Undo behavior as moving. Drawing uses the regular mouse arrow; selection and resize handles use a pointing hand.

Hold **Shift** to hover and click annotations from any tool, including Interact and Eraser. Shift-click adds or removes an item from the selection. Drag a selected member in Select mode (or Shift-drag from another tool) to move the group; shared corner handles resize it proportionally. Group moves, resizes and deletion each undo in one step. Clicking empty space with Shift does not draw or erase a mark.

Hold **Suggest** for half a second to request suggestions for the selected component, area or annotations. Early release cancels; no send panel opens. Popup **Settings** controls the `~` recording shortcut. The preference is saved and applies immediately to open toolbars. Select has a dropdown indicator: click it again while selected, or hold it, to open the separate pen toggle. Its hold ring appears after a short delay so normal taps do not flash it. Tap Record or R for an area GIF, or hold either for half a second for an active-tab video. Escape cancels an active gesture first, then clears selection, then returns to Interact on a further press. CSS, Color, Shape and review panels use edge-reaching actions and thin scrollbars.
