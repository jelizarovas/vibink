# Copy suggestions

Available in Vibink 2.4.0. Update both the extension and bridge to use it.

Highlight page text, or select a text element with Vibink, then click **Suggest**. Your agent supplies alternatives; scrolling the picker or pressing Up/Down replaces that text in the page so you can compare it in context. Click an alternative to preview it directly.

Alternatives appear directly above and below the selected page text, using its typography and color. The live page text is the center choice; it is not duplicated in a dropdown. Click it (or press Enter) to send your choice back to the agent. The original returns while the agent updates the source. Escape, clicking outside or choosing Original cancels. Holding Suggest still requests visual suggestions. There is no floating box, title bar, footer or separate confirmation button; nearby alternatives fade as they move away from the selected text.

The dev gallery at `http://127.0.0.1:4174/toolbar#copy` uses labelled sample alternatives. The adjacent **Copy waiting** tab shows the pending response. These fixtures do not contact an agent.

A softly feathered black backdrop keeps nearby alternatives legible. Cycling slides the surrounding alternatives in the scroll direction; reduced-motion settings disable the slide.

The updated bridge exposes `vibink_suggest_copy` with the current `request_id`, `selection_id` from `browser.copySelection`, and 1–8 plain-text alternatives of up to 500 characters each. The agent reads `browser.copyChoice` for the chosen option. Existing bridge processes need a new chat/restart to load this tool; development does not restart them automatically.

Text and alternatives stay in session memory. Form fields, editable regions and selections requiring redaction are excluded. Existing markup stays intact. A page edit, selection change, navigation, scroll, toolbar close or two-minute option expiry cancels the preview. If the app changes the same text during preview, its change is preserved.
