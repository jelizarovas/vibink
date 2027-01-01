# Vibink

**Vibe it. Ink it. Ship it.**

Vibink is a standalone Chrome extension and local MCP bridge that gives a Codex development task visual context from the page in front of you. Open any supported web page, click Vibink, mark or select what you mean, and continue the conversation with native Codex Voice. Codex can inspect the shared context and make the requested source change through its normal workspace tools.

Vibink is local-first. It does not add voice to a website, and it is not embedded inside LotPro.

**[Download Vibink 2.4.15 for Chrome](https://github.com/jelizarovas/vibink/releases/download/v2.4.15/vibink-2.4.15.zip)** · [Installation guide](https://jelizarovas.github.io/vibink/) · [Release notes](https://github.com/jelizarovas/vibink/releases/tag/v2.4.15) · [SHA-256 checksum](https://github.com/jelizarovas/vibink/releases/download/v2.4.15/vibink-2.4.15.zip.sha256)

## Use Vibink without a bridge

On a regular web page, click Vibink and choose **Open local toolbar**. Use the drawing and selection tools, save or copy a selected area, record an area and choose **Save GIF**, or hold **Record** for a longer tab review. The Local label means the toolbar is not sharing with an agent. Opening it leaves saved pairings alone.

Reopen the local toolbar after a page reload. Starting a shared toolbar clears local marks. To keep a copy, download the selected area first. Hiding the toolbar leaves recording running. Use the toolbar or Gallery to pause or stop.

## Install or update

1. Use Chrome 116 or newer. Extract the release ZIP into a permanent local folder. Open `chrome://extensions`, enable **Developer mode**, choose **Load unpacked**, and select that folder.
2. For an existing unpacked installation, replace the files in its existing folder with the extracted release and click **Reload** on its extension card. Refresh the app tab before opening Vibink again. The popup shows the version beneath its name; hover the version for build provenance. Its GitHub icon links to the source.
3. Update the local bridge checkout to the matching release and follow [bridge setup](docs/setup.md) if it is not registered with Codex. Restart the Vibink MCP connection for the intended chat, or start a new Codex chat so the updated tools are loaded. Leave other chats' bridges running.
4. Ask that chat to connect Vibink and paste its complete connection string into the popup. Connect checks an old offline connection and asks before clearing an unreachable pairing.

The ZIP contains the browser extension. The local bridge runs from the repository, not from the ZIP. Loading or reloading the extension does not update a running bridge process. See [walkthrough intake](docs/walkthrough.md) for evidence storage and recording limits, and [the 2.0 workflow](docs/v2-workflow.md) for request progress and review controls.

## The loop

1. Click the Vibink extension action on the tab you want to discuss. The first click opens connection setup when needed; once paired, an idle toolbar opens directly from that click.
2. Use Select, Pen, Highlight, Arrow, Shape, Text, Ruler, or Eraser to show what you mean. A tap in Select chooses one component; a drag creates an area selection with bounded likely targets.
3. Hold Suggest to request visual feedback, or select page text and click Suggest for inline copy alternatives. Continue in the active coding-agent chat. The agent can also begin a request after reading the current context.
4. Codex uses that request's snapshot and reports actual progress. **Original / Preview** compares an available temporary preview; **Keep**, **Request changes**, and **Revert source** send an intent for Codex to handle through workspace tools.
5. Refresh, react, and repeat. When Codex asks **Is this good enough?**, **Needs tweaks** keeps the visual context and **Looks good** clears only the current user selection and marks while pairing stays active.

The extension uses Chrome's temporary `activeTab` grant to inject Vibink only after a user click. Opening the paired toolbar enables on-demand view sharing; hiding it stops sharing. Area recording and diagnostics each require a separate action.

**Mobile / Laptop / Full** in the toolbar changes the same live tab's layout viewport without another tab or pairing. Responsive preview uses Chrome's debugger permission and notice; [read the behavior and limitations](docs/responsive-preview.md).

## Record a narrated review

Use the arrow next to **Record** to choose Mic or Camera. Tap **Record** or **R** for a selected-area GIF. Hold either for half a second to record the active tab. Press **R** to pause or resume, then choose **Stop**. Shift-hold the button to choose another surface. Open **Gallery** to scrub through your WebM or download it for Astra. See [recording, recovery and privacy](docs/narrated-reviews.md).

Your marks follow the page or nested scrolling component. With **Z** (Arrow), drag from one component to another. Each end follows its own component as you scroll or resize. Other marks clear when the viewport size changes. Navigation and closing the overlay clear the drawing. Use these two keyboard rows outside text fields.

| Row | 1 | 2 | 3 | 4 | 5 |
|---|---|---|---|---|---|
| Home | **A** Pen | **S** Highlight | **D** Eraser | **F** Ruler | **G** Text |
| Lower | **Z** Arrow | **X** Shape | **C** Interact | **V** Select | |

With **A** (Pen) or **S** (Highlight), **Shift-drag** from an unmarked spot for a straight line. Slight drift snaps to horizontal or vertical. For precise endpoints, click once, then **Shift-click** where the line should end. Keep Shift-clicking to add segments. Starting a Shift-drag on existing ink still moves it.

Tap the active drawing shortcut again for colors. Use arrows to cycle the palette and + or − to change pen, highlighter or arrow width. Hold D for half a second to clear your marks. Release early to cancel. Ctrl+Z restores an eraser stroke or a full clear. Shift+X draws an ellipse. Q and E still work for pen and eraser.

## Local architecture

```text
Chrome tab + Vibink overlay
          |
          | authenticated local HTTP session
          v
Vibink Bridge on the development PC
          |
          | STDIO MCP
          v
Codex task + native Codex Voice
          |
          | normal reviewed workspace tools
          v
Source repository
```

There is no Vibink cloud service, Redis relay, Firebase backend, hosted voice proxy, or background telemetry. Browser context crosses into a Codex task only when the user activates Vibink and the task explicitly retrieves it. See [Architecture](docs/architecture.md) and [Privacy](docs/privacy.md) for the exact boundaries.

Codex can return deliberately bounded feedback to the active paired browser. `vibink_send_message` carries at most 500 characters. `vibink_draw` adds separate assistant pen, highlight, arrow, circle, shape, ruler, or text marks in a visible safe-color palette without replacing user ink. `vibink_publish_proposal` creates one translucent, pulsing, five-minute visual draft that the owner may move, resize, relabel, approve, or reject; approval confirms visual direction only and never edits the DOM or authorizes source work. `vibink_publish_overlay` publishes a local PNG only from the exact per-bridge `overlayDirectory`, with the documented type, dimension, size, count, and two-minute lifetime limits. Feedback is authenticated and page/context scoped. MCP summaries never expose overlay paths or base64 bytes.

While paired and active, component taps, area marquees, user annotations, route, viewport, and a sniper `editFocus` payload (selector, class hints, parent path, live CSS deltas) are pushed into a sanitized task-owned in-memory cache immediately; a four-second equal-sequence heartbeat keeps its readiness fresh. Codex must still explicitly call `vibink_get_state` or wait for an update—the bridge cannot inject data into a task automatically. Screenshots remain outside automatic warm context: your agent requests a fresh view while the toolbar is open.

The vertical two-column toolbar uses the product mark, one SVG icon system, labels under tool controls, and an icon-only title bar with accessible names and tooltips. Laptop chrome is compact; larger 64px targets apply only on touch-only devices (`hover: none` and `pointer: coarse`). While the pen hovers over the page, a dot previews the ink color and width. Vibink shields the page from hover menus between strokes. With the pen out of range, draw with one finger, drag two fingers together to scroll, or pinch to zoom. Ink stays anchored and the toolbar stays in reach. Lift both fingers to draw again. Choose **Interact** for normal page gestures. After a pen is detected it keeps its own tool (toggle with **Stylus**), so Interact can stay on mouse while the pen draws; a cyan marker shows which tool the stylus will use. Compatibility mouse echoes after pen activity are ignored for 900ms. Ink is coalesced on animation frames. Ctrl+Z / Ctrl+Shift+Z undo and redo marks even in Interact. A supported pen barrel button temporarily selects components/areas, and an inverted/eraser end temporarily erases only user Vibink annotations. The labelled Select and Eraser controls are the hardware-independent fallback. The green selected outline uses a subtle reduced-motion-aware marching dash.

CSS is a local visual draft for the selected component: only bounded padding, margin, radius, border, color, and gap values may be previewed, and Vibink restores only values it still owns. Slider changes stream sanitized deltas into warm context so Codex can snipe the matching source rule; sending the structured draft still does not authorize a source edit.

## Repository map

```text
extension/            Manifest V3 extension and injected visual overlay
bridge/               Local MCP and browser bridge
scripts/              Packaging and release preparation
docs/                 Architecture, setup, and privacy guidance
brain/                Owner-confirmed, non-PII reusable learnings
```

## Laptop quick start: Codex and Chrome on the same computer

Clone Vibink into a stable folder. The global Codex registration points back to this checkout.

```powershell
New-Item -ItemType Directory -Path C:\apps -Force | Out-Null
Set-Location C:\apps
git clone https://github.com/jelizarovas/vibink.git
Set-Location .\vibink
```

Vibink requires Node.js 22 or newer and the Codex CLI command, even if you mainly use Codex desktop, because the registration helper calls `codex mcp`. It currently has no third-party runtime or build packages: its npm scripts use Node's built-in modules. `npm ci` is therefore optional today, but it is safe to run and keeps this setup future-compatible with the lockfile.

```powershell
node --version
codex --version
npm ci
npm run check
npm test
npm run build
npm run verify:package
```

Load the extension:

1. Open `chrome://extensions` in Chrome.
2. Enable **Developer mode**.
3. Choose **Load unpacked** and select `C:\apps\vibink\dist`.
4. Pin Vibink, open it once, and copy its 32-character Extension ID.

Preview the same-computer Codex registration from the Vibink checkout, then run it for real by removing `-WhatIf`:

```powershell
powershell.exe -NoProfile -File .\scripts\register-global-mcp.ps1 `
  -ExtensionId "YOUR_32_CHARACTER_EXTENSION_ID" `
  -VibinkPath (Get-Location).Path `
  -WhatIf
```

Do **not** add `-AllowLan` when Codex and Chrome are on the same laptop. If `vibink` is already registered, inspect it first with `codex mcp get vibink`; use `-Replace` only when you intentionally want this checkout and Extension ID to replace the old registration.

Fully restart Codex after registration. Open the source repository you actually want to change—not necessarily the Vibink repository—start a fresh task, confirm `vibink` appears in `/mcp`, and say **Connect Vibink**. The task will report its exact local bridge address, normally `http://127.0.0.1:59645`; another open Codex task may cause it to use a different reported port.

Start the target application's development server using that application's own README, then open its local URL in Chrome. Click Vibink on that ordinary HTTP/HTTPS page. paste the agent's entire connection string into the one **Connection string** field and choose **Connect**. The PIN expires after five minutes and rotates after a successful connection. The string contains the exact private address, port and PIN.

Now select or mark the page and speak in the same Codex task. Codex reads the paired visual context, edits the source in the target repository through its normal tools, and the application's hot reload—or a browser refresh—shows the tweak on that same laptop.

When changing Vibink itself, rebuild with `npm run build`, press **Reload** on Vibink's `chrome://extensions` card, and refresh the test page. When changing only the target web application, follow that application's normal development-server workflow; Vibink does not need to be rebuilt for each app tweak.

## Different-device setup

For a Surface Hub or a browser running on another trusted private-network device, copy the complete built `dist` folder to that device and load it unpacked there. Register every intended Extension ID, add `-AllowLan` on the Codex host, and use the exact numeric private-network endpoint reported by the intended fresh task. Never add `-AllowLan` for the same-computer laptop workflow, port-forward the bridge, or expose it on a Public Windows Firewall profile.

Detailed desktop, multi-device, and Surface Hub steps are in [Setup](docs/setup.md).

## Daily workflow

1. Open Codex in the source repository you want to change and start a new task.
2. Start the development server yourself, or explicitly ask Codex to start it, keep its terminal attached, monitor its output, and report the ready URL. Repository-specific instructions still win.
3. Ask Codex to **Connect Vibink**. Codex provides one copyable connection string for that chat.
4. Open the development URL. Codex may open it when browser control is available and you authorize that action.
5. Click the Vibink extension icon. If setup opens, paste the connection string and choose **Connect**. On later paired visits, clicking the icon opens an idle toolbar directly.
6. Start native Codex Voice, draw, measure, add text annotations, or select what you mean, and iterate. Click the logo to read assistant feedback; hold Suggest for visual feedback or click it for selected-text alternatives. CSS opens the selected-component draft editor.

While the toolbar is open on the current tab, clicking Vibink opens its management card: choose **Hide toolbar** to clear the visible page context while staying paired, or **Disconnect** to revoke the task session. The toolbar X is also Hide, not Disconnect.

The extension click remains manual because it is Chrome's temporary `activeTab` permission gesture. A URL flag must not silently activate Vibink, capture the page, or enable diagnostics.

## Install the Codex skill

The repository includes an installable Vibink workflow skill at [`plugins/vibink/skills/vibink`](plugins/vibink/skills/vibink). In Codex, invoke `$skill-installer` and ask it to install:

```text
https://github.com/jelizarovas/vibink/tree/main/plugins/vibink/skills/vibink
```

Start a new Codex task after installation so the skill is available. The skill teaches Codex how to use Vibink's request and review flow. The local MCP bridge still needs the one-time registration above because its Chrome extension ID is specific to each installation.

## Consent model

- **Open Vibink:** grants temporary access to the active tab and injects the overlay.
- **Share view:** opening the toolbar enables fresh visible-tab views on agent request. Hiding the toolbar stops sharing.
- **Share diagnostics:** one explicit opt-in for a bounded, sanitized diagnostic snapshot.
- **Turn off overlay:** stops browser-state sharing and clears viewport-bound page context, but does not claim to revoke the paired server session.
- **Disconnect this session:** sends an authenticated revocation request to the bridge, clears the bridge's in-memory session state/capture/feedback, then clears the extension session credential and disables the overlay.
- **Offline recovery:** Paste a fresh connection string and press **Connect**; it rechecks the old bridge and asks before clearing an unreachable browser-side connection. Neither path claims to revoke an unreachable server session.

Vibink does not read cookies, saved passwords, browser storage, authorization headers, or page form values into its context. Do not use capture or diagnostics on a page containing sensitive personal, customer, employee, financial, medical, or authentication data.

Up to eight explicitly listed unpacked-extension identities may be trusted for alternate PC, laptop, or Hub installations. Only one browser outlet can be active for a task at a time; a new successful pair replaces the prior browser session.

When adding another outlet later, keep every previously trusted ID in the command and rerun the registration script with `-Replace`. Omitting an earlier ID removes that browser from the next bridge process. Restart Codex and begin a fresh task after every registration change.

## Repo brain

Vibink has an intentionally narrow folder brain for reusable knowledge shared across the development sites where you use Vibink. `vibink_list_learnings` reads from this Vibink repository only, and `vibink_record_learning` appends an owner-confirmed, non-PII learning under exactly one of `brain/design`, `brain/interaction`, `brain/project`, or `brain/workflow`. It never writes a brain folder into the separate application repository currently open in Codex.

Recording requires explicit owner confirmation for the specific learning. Vibink does not infer confirmation and does not automatically preserve voice, page content, captures, diagnostics, selections, or session state. Brain entries are append-only; correction happens through a new confirmed entry rather than silent rewriting. A saved learning provides context only—it does not authorize a source edit or bypass normal Codex workspace permissions.

Learning writes are serialized across bridge processes. If a crashed process leaves `brain/.vibink-write.lock`, stop every Vibink bridge before removing that exact ignored file manually; an active or merely old lock must never be removed.

## Release scripts

- `npm run check` performs dependency-free static checks of the manifest and source.
- `npm test` runs the Node test suite used by CI and release verification.
- `npm run build` clean-copies the extension into `dist/`.
- `npm run verify:package` checks the generated extension tree.
- `npm run release` prepares an interactive version bump, release notes, checks/tests/build/package verification, `releases/vibink-VERSION.zip`, and `releases/vibink-VERSION.zip.sha256`.
- `npm run release:auto` prepares the default patch release without version prompts. It does not publish unless `--publish` is explicitly supplied.

Release preparation is local. The optional `--publish` path freshly fetches the matching remote `vVERSION` tag and `origin/main` before packaging and again immediately before `gh release create`. It requires a clean checkout whose `HEAD` exactly matches that remote tag and is contained in `origin/main`; it never stages, commits, tags, or pushes Git changes.

The release workflow records the tagged commit and ZIP SHA-256 in the package job. When publication is authorized, the publish job downloads that exact uploaded ZIP and checksum, validates the digest and ZIP contents against the tagged `extension/` tree, rechecks that the remote tag still resolves to the packaged commit on `origin/main`, and publishes the downloaded files without rebuilding them. All `actions/*` dependencies are pinned to reviewed immutable commit IDs. Chrome Web Store publication remains a separate external action and requires an explicit request, publisher credentials outside the repository, a clean commit from `main`, and passing CI. Vibink release tooling must not upload to Firebase or rely on LotPro's updater.

## Documentation

- [Architecture](docs/architecture.md)
- [Setup and Surface Hub flow](docs/setup.md)
- [Privacy and data handling](docs/privacy.md)
- [Security policy](SECURITY.md)

## Walkthrough issue intake

Use this flow to collect a batch of issues while navigating an app, then review and implement them later:

1. Opening the toolbar starts **Share view** automatically. Codex can retrieve fresh screenshots as needed without repeated Capture clicks or a two-minute sharing timeout. Hide the toolbar to stop sharing and reopen it to resume; there is no separate sharing button. A full navigation/reload, closing the overlay, or session expiry stops sharing; SPA navigation invalidates old marks while sharing continues.
2. Select a component or area, add annotations, and narrate the concern and desired result in Codex. Ask Codex to record the issue. A successful save preserves the screenshot, route, selection, annotations and description, then clears those exact marks for the next issue. A failed save preserves your marks. Saving does not mean the issue has been implemented.
3. To demonstrate motion, select an area and choose **Record / Stop**. During sharing, tap tilde or backtick to toggle recording, or hold for at least 300 ms and release to stop. The shortcut activates recording from other tools, ignores editable fields and key repeat, and requires an area. A discoverable button remains available for keyboard conflicts or dead-key layouts.
4. Ask Codex to list and review saved issues when the walkthrough is complete. Evidence stays privately under `%LOCALAPPDATA%\Vibink\walkthroughs` on Windows, outside the repository. GitHub issue creation, uploading media and implementation are separate actions.

GIFs loop indefinitely, fit within **384 × 216**, and record approximately **8 fps** for up to **10 seconds**. A synthetic arrow shows the top-level mouse pointer; custom cursors, cross-origin iframe interiors and native menus are not faithfully reproduced. Save an issue before scrolling, resizing or navigating, which invalidates unsaved spatial evidence. No audio is recorded.

Vibink records selected visual evidence, not a full DOM, console or network history. The separate Errors opt-in captures bounded, sanitized page/resource errors and unhandled rejections; it does not collect general console logs or network request bodies. Images cannot be reliably redacted, so inspect the page before sharing. See [the full walkthrough guide](docs/walkthrough.md) for limits, storage and recovery.

## Inline copy suggestions

Highlight page text or select a text element, then click Suggest. Your agent offers alternatives above and below the selected text, with fading and a sliding transition. Scroll or use Up/Down to see each replacement in the page's real layout. Click the selected text or press Enter to choose it; Escape cancels. Choosing restores the original while the agent updates the source. See [copy suggestions](docs/copy-preview.md) for controls and limits.

Update both the extension and local bridge to the same release, then start a new chat or restart that chat's MCP connection to load `vibink_suggest_copy`. Existing bridge processes are not updated by reloading the extension.

## Drawing and toolbar controls

The toolbar has two columns, small labels and 24px icons. Drag its larger logo immediately to move it. The logo dot shows connection and unread feedback; click it to read an agent response. Recording shortcut settings live in the extension popup.

Each drawing tool remembers its color. Click Pen, Highlight or Arrow again for a 24-color palette, editable hex and thickness slider. The slider uses the selected color and grows with the stroke width. Shape opens a compact icon row for rectangle, rounded rectangle or circle.

Select annotations to move or resize them. Shift-click adds or removes items from a group, from any tool; move or resize the group together. Delete removes selected annotations, and Escape clears selection before leaving the tool. Eraser removes individual marks; hold it or click it again while selected to clear all. Undo restores the cleared marks.

Selected areas offer Close, Record, Snapshot and Copy controls. Hold Suggest to ask your agent for suggestions about the selection. Hold Errors to enable sanitized page diagnostics; tap it again to stop. Opening the toolbar starts on-demand view sharing, and hiding it stops sharing.

Run `npm run dev` for the persistent [local UI preview](http://127.0.0.1:4174/): [Popup](http://127.0.0.1:4174/popup), [Toolbar](http://127.0.0.1:4174/toolbar), and [Launch website](http://127.0.0.1:4174/website). Tabs and an All states/sizes grid compare live source views without bundling. `npm run dev:popup` remains an alias. See [dev preview details](docs/setup.md#preview-the-ui-without-bundling).
