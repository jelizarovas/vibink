# Vibink 2.4.0

Select page text, click **Suggest**, and compare your agent's copy alternatives directly in the page.

- Previous and upcoming alternatives sit above and below the selected text. They fade with distance over a feathered black backdrop, with a directional slide as you cycle. There is no dropdown box or confirmation footer.
- Scroll, swipe, or use Up/Down to preview. Click the selected text or press Enter to choose it; Escape, clicking outside, or choosing Original cancels. Reduced-motion settings disable the slide.
- Choosing sends the wording to the agent and restores the original while the agent updates the source. Previews preserve existing markup and stop on context changes, page edits, disconnect or expiry. If the application changes the same text, its change wins.
- The new `vibink_suggest_copy` tool accepts up to eight plain-text alternatives of 500 characters each, scoped to the current request and selection. Options expire after two minutes. Text and choices stay in session memory; fields and editable content are excluded.
- The dev gallery includes Copy suggestions and Copy waiting. Holding Suggest still requests visual feedback.

## Update both parts

Download `vibink-2.4.0.zip`, replace the files in your existing unpacked-extension folder, click **Reload** at `chrome://extensions`, and refresh the application tab.

Update your bridge checkout to 2.4.0. Start a new coding-agent chat, or restart the Vibink MCP connection for the intended chat, to load `vibink_suggest_copy`. Pair using the popup's copy prompt and the new connection string. Existing chats keep their running bridge; this release does not stop them.

## Distribution and verification

This is a GitHub ZIP release, not a Chrome Web Store publication. The ZIP contains the extension; the bridge runs from the repository with Node.js 22. No permissions or dependencies were added.

Validation covers static checks, the Node suite, package verification and isolated Chromium checks for pairing, toolbar controls, recording, inline copy positioning, wheel/keyboard selection, animation, reduced motion, stale responses, literal text rendering, cancellation and page-edit conflicts. A live coding-agent source-edit cycle and physical Surface Hub interaction are not claimed as tested.
