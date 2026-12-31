# Vibink privacy and data handling

Vibink is designed to communicate visual intent without building a record of browsing activity. Its browser transport and bridge are local, collection is user-activated, and page-derived state is ephemeral except for explicit walkthrough evidence and temporary delegation exports.

## Core commitments

- No Vibink cloud service, Firebase project, Redis relay, hosted database, analytics pipeline, ad tracking, or voice backend.
- No Vibink account and no background browsing-history collection.
- Codex voice stays native. [Screen reviews](narrated-reviews.md) can record separate, explicitly enabled microphone narration and camera video locally. No transcription, system audio or media relay.
- No durable storage of page-derived data outside owner-started screen reviews, explicit walkthrough issue evidence and time-limited capture exports for owner-authorized delegation. Diagnostics are never saved as structured records; structured form values are never read. Images still require an owner sensitivity check.
- No automatic persistence of page state, captures, voice or transcripts, selections, annotations, or diagnostics into the repository brain.
- No access to cookies, saved passwords, browser storage, authorization headers, request/response bodies, or page form values in Vibink context.
- **Open local toolbar** enables drawing and local media only. The toolbar never registers a shared page, polls the agent or uploads local marks. Local capture checks the requesting tab and document. The connection popup can still check bridge health and saved pairing status.
- Opening the paired toolbar enables on-demand current-visible-tab sharing. Hiding it stops sharing. Area recording and diagnostics require separate actions.
- Durable brain entries are limited to append-only, owner-confirmed, non-PII reusable learnings in the installed Vibink repository; Vibink never chooses an arbitrary target repository.

## What Vibink handles

| Data | When it is handled | Local retention | Destination |
| --- | --- | --- | --- |
| Route and viewport | While Vibink is active | Current in-memory session | Local bridge; Codex only when explicitly read |
| Drawings and shapes | When the user creates them | Current in-memory session | Local bridge; Codex only when explicitly read |
| Selected target metadata | When the user selects a target | Bounded, sanitized in-memory session | Local bridge; Codex only when explicitly read |
| Selected copy and alternatives | Owner selects text and clicks Suggest; agent supplies alternatives | Session memory; alternatives expire after two minutes | Paired agent/browser only; no source mutation from previewing |
| Area selection | Select drag/marquee | Bounded normalized geometry and at most 12 minimal candidates | Local bridge; Codex only when explicitly read |
| CSS draft proposal | Owner explicitly sends a local preview | Bounded property deltas in current session | Paired task only; no source mutation |
| Live CSS draft | Owner adjusts the CSS panel | Same bounded deltas, previewing until Send | Paired task only; no source mutation |
| Legacy handwriting metadata | Older compatible extension only; Write is retired from the current extension | Target, mode, status, and stroke count only | Local bridge; transcription text excluded |
| Screenshot | Toolbar-open Share view or area Snapshot/Copy/Download | The toolbar keeps one Snapshot in memory for up to two minutes for Copy and Download. The bridge capture expires separately; recorded issue evidence persists locally | Codex only on explicit retrieval; no automatic publication |
| Capture handoff | Explicit `vibink_export_capture` for authorized delegation | Private temporary file, four maximum, 3 MiB each; expires in 30 minutes or on bridge shutdown | Local path returned only to requesting agent; shared with another chat only within the owner's authorization |
| Diagnostics | Separate diagnostics opt-in | Bounded current session | Codex only when explicitly retrieved |
| Pairing/session credentials | During an active local session | Session-scoped memory only | Extension and local bridge |
| Extension preferences | When the user changes settings | `chrome.storage.local` | This browser profile only |
| Assistant message | Codex deliberately sends a concise suggestion | Active authenticated session | Paired browser only; 500 characters maximum |
| Assistant drawing/proposal | Codex deliberately publishes bounded visual feedback | Current page/context; proposal expires in five minutes | Paired browser only; separate from user ink |
| Assistant PNG overlay | Codex deliberately publishes an eligible local PNG | In-memory; two minutes maximum | Paired authenticated browser only |
| Repo learning | Owner explicitly confirms a specific non-PII learning | Append-only repository content | `brain/design`, `brain/interaction`, `brain/project`, or `brain/workflow` |
| Voice | Native Codex Voice action | Not handled by Vibink | Outside Vibink |

Extension preferences must never contain page content, pairing secrets, captures, diagnostics, or personal data.

## Assistant feedback privacy

`vibink_send_message` is capped at 500 characters. `vibink_draw` uses a bounded opaque palette and separate assistant layer. `vibink_publish_proposal` carries only normalized bounds, a bounded label/color, identifiers, and expiry; user adjustment/approval returns similarly bounded metadata. `vibink_publish_overlay` reads a PNG only from the exact per-bridge private directory and enforces the documented file/dimension/pixel/count/combined limits. Proposals expire after five minutes and PNG overlays after two.

Every feedback path requires the authenticated active browser session and exact page/activation/context scope. MCP state summaries never contain an overlay path/base64 image or handwriting transcription. User annotations and assistant feedback stay separate. Visual-proposal approval confirms intent only; implementation completion clearing occurs after the trusted owner chooses **Looks good**. Walkthrough intake can separately clear the exact recorded marks after a successful durable issue save. **Needs tweaks** preserves context, and pairing remains active either way.

## Consent is specific

Mobile/Laptop responsive preview additionally uses Chrome's required `debugger` permission, activated only by the paired page's toolbar control. The worker accepts a fixed mode enum, not arbitrary debugger commands. It sets/clears layout metrics and takes authorized viewport screenshots; it does not enable network inspection or read credentials, cookies or page storage. Chrome displays its own debugging notice. Full, toolbar shutdown, disconnect and cross-origin navigation release the owned attachment. Tab/mode/origin/dimension metadata is session-scoped. See [responsive preview](responsive-preview.md) for permission and DevTools behavior.

Opening the toolbar enables on-demand view sharing with the paired agent. Sharing follows toolbar visibility; closing or hiding the toolbar ends sharing, and reopening it resumes sharing. Opening the toolbar does not start GIF recording or enable diagnostics.

Diagnostics consent must be visible and session-bounded. Vibink may summarize sanitized warnings/errors, route/viewport state, and selected element geometry. It must not collect full console history, network bodies, cookies, storage, headers, form values, or cross-tab activity.

## Personal and sensitive data

Vibink is not a system of record and is not designed to ingest personal information. Do not activate screenshot or diagnostics sharing on screens containing:

- customer or employee names, contact details, identifiers, or messages;
- financial, credit, banking, payment-card, deal, payroll, or HR information;
- medical, disability, immigration, background-check, or employment records;
- passwords, one-time codes, access tokens, API keys, cookies, or private keys; or
- any information you would not intentionally place in the active Codex task.

Structured redaction removes common secret and PII patterns, blanks form values, truncates text, and bounds payloads. Redaction is best-effort defense in depth; it cannot guarantee that an arbitrary screenshot or page-specific identifier is safe.

If Vibink cannot safely sanitize a value, it should omit the value or reject the payload rather than retain raw content.

## Local-first versus Codex task context

Vibink does not relay browser data through its own cloud service. However, when the user asks Codex to retrieve Vibink state, that selected context becomes part of the active Codex task and follows the applicable OpenAI/Codex workspace retention, security, and governance settings.

This boundary is especially important for screenshots. A capture held in bridge memory remains local until an MCP read explicitly retrieves it. Once retrieved, stopping Vibink does not retroactively remove it from the task.

## Pairing and LAN use

- The bridge listens on loopback unless LAN mode is explicitly enabled.
- LAN mode is for a trusted private network, such as a development PC paired with a Surface Hub.
- Pairing uses a random six-digit PIN that expires after five minutes and rotates after a successful connection. The resulting opaque session credential remains expiring and session-scoped.
- Credentials are kept out of logs and durable browser storage and are discarded on expiry or shutdown.
- The bridge must never be publicly exposed, port-forwarded, or placed behind a public tunnel.

LAN access changes reachability, not retention: Vibink still keeps browser state in local session memory and uses no Redis, Firebase, or hosted relay.

## Retention and deletion

- Current route, viewport, annotations, selections, CSS/handwriting draft metadata, and diagnostics are in-memory session state.
- Captures have a short time-to-live and should be cleared immediately after use.
- Assistant messages are session feedback, and assistant PNG overlays expire within two minutes; page-context change, overlay shutdown, and disconnect clear overlay feedback earlier.
- Navigation, viewport changes, explicit clear, session expiry, browser close, or bridge shutdown invalidates relevant state.
- Uninstalling Vibink removes extension-held preferences through the browser. Stopping the bridge discards its in-memory session.
- Vibink does not create a durable transcript, automatic screenshot archive, diagnostic history, or user profile. Explicitly recorded walkthrough issues retain their media until the owner deletes the local issue directories.

The repo brain is a deliberate durable exception for reusable learnings. Walkthrough issue evidence is a separate owner-enabled exception outside repositories. `vibink_list_learnings` reads it; `vibink_record_learning` appends only an explicitly owner-confirmed, sanitized non-PII learning to one of the four documented categories. It does not capture session material automatically, and it does not overwrite or delete earlier entries.

Repository logs, tests, fixtures, examples, issues, and documentation must use fictitious data only. Never copy a live page payload into a bug report.

## User controls

A user can stop Vibink data handling by:

- turning off the overlay;
- declining or ending diagnostics;
- choosing not to invoke capture or clearing the current capture;
- choosing **Disconnect this session**, which sends authenticated revocation to the bridge, clears server-side session state/capture/feedback, then clears the extension session credential;
- closing or navigating the tab;
- stopping the local bridge/Codex task; or
- uninstalling the extension.

Turning off Vibink must not break the host page. Turning off the overlay clears local viewport-bound marks and selection as well as shared browser state; navigating does the same. Closing the active tab also attempts authenticated revocation. These actions are not a substitute for **Disconnect this session**, which confirms server-session revocation and clear. If a navigation clear is interrupted, the bridge expires browser state after 90 seconds without a heartbeat. Otherwise the paired session remains until expiry or bridge shutdown. Any late assistant feedback for an inactive or stale page revision is rejected.

If the bridge cannot confirm an explicit Disconnect because the private connection is interrupted, Vibink clears the visible page context but keeps the session token only in Chrome's session-scoped storage so the user can retry revocation. Changing bridge addresses is likewise refused until the old reachable session is revoked or is authoritatively reported expired.

## Future changes

Any proposal for cloud sync, shared remote sessions, telemetry, automatic or page-derived learning, browser-history access, automatic capture, broader host permissions, or embedded voice requires explicit owner approval, an updated threat model, and a privacy review before implementation.

## Walkthrough issue intake

Owner-enabled walkthrough sharing, private durable issue evidence, save-then-clear and selected-area looping GIFs are documented in [walkthrough.md](walkthrough.md). Recording issue evidence still requires an explicit record-issue action, separately from on-demand viewing, one-shot Capture and repository brain learnings.

Explicit capture handoffs save only the image outside repositories. Their paths and bytes never appear in MCP state summaries. These exports remain available for the delegated task after toolbar close or disconnect until their expiry or bridge shutdown; disconnect still clears the live session and in-memory capture. Already retrieved images cannot be withdrawn from another chat. A crash or forced process termination can leave temporary files under the operating system's temporary directory; remove the corresponding `vibink-handoff-*` directory locally when no longer needed.
