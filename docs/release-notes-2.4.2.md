# Vibink 2.4.2

Captures preserve your visible drawings, review sessions recover after reloads, and ordinary reconnection no longer asks for another PIN.

- Native area captures and explicit exports include all supported committed owner and assistant annotations, aligned and clipped to the selected region. Toolbar chrome and selection handles stay out.
- Snapshot holds the annotated image for the connected agent without downloading. Download beside Copy saves a PNG named from a safe site label, readable route and capture time, excluding query parameters and opaque IDs.
- Enabled toolbars restore after same-origin page refresh, including cache-bypassing reloads, with the existing pairing and fresh spatial context. Hot DOM replacement keeps the toolbar open. Explicit Close and Disconnect remain respected.
- A brief bridge outage, including one spanning a reload, automatically recovers screenshot sharing using the existing session. Connect can retry the saved endpoint/session with an empty connection field. The popup no longer directs a paired user to obtain another PIN for a transient failure.
- Agent state reports pairing separately from whether a page is currently sharing. The five-minute PIN is for initial pairing only; established sessions last eight hours. Session expiry, revocation, a bridge restart or loss of extension session storage still requires fresh pairing. Credentials remain session-scoped, not durable.
- Selections use a purple moving outline and hollow handles, with no tint or outside dimming. Reduced motion keeps the outline still. Annotation colors are unchanged.
- Text-entry shortcuts no longer consume letters inside the annotation editor.

## Update both parts

Replace the unpacked extension files with this ZIP and choose Reload at chrome://extensions. Update the bridge checkout to v2.4.2 and restart Vibink in Codex Settings → MCP servers. If discovery remains stale, fully quit and reopen Codex. Restarting the bridge invalidates its old in-memory session, so pair once after this update; ordinary application reloads and transient drops thereafter reuse the established session.

The ZIP contains the extension; the bridge runs from the repository with Node.js 22. No new permissions or dependencies were added. No Chrome Web Store publication is included.

## Verification

167 Node tests, static checks, clean build/package verification, and isolated Chromium extension checks cover native region capture, all supported annotation types, exact-image exports, Snapshot/Download/Copy, purple outline pixels and reduced motion, repeated cache-bypassing reloads, same-session transport recovery, empty-field Connect, and explicit Close/Disconnect. Hard reload was exercised through CDP Page.reload with ignoreCache:true, not a physical Ctrl+Shift+R keystroke. Physical speaker output, Surface Hub, framework-specific HMR and live owner-application acceptance were not verified.

Mobile/Full emulation and synchronized desktop/phone panes remain separate design work and are not included.
