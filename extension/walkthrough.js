(() => {
  if (globalThis.__VIBINK_WALKTHROUGH__) return;
  function create({ state, toolbar, shadow, send, pageState, publishState, clearMarks, selectTool, showToast, isEditable, iconSvg }) {
    let session = null, recording = false, gif = null, busy = false, lastCommand = null, pointer = null;
    let startPromise = null, heartbeat = null, keyDown = null, lastPointerAt = 0, invalidation = 0;
    let recordingArea = null;
    const button = (label, title) => {
      const element = document.createElement("button"); element.type = "button"; element.className = "vb-action";
      element.textContent = label; element.title = title; element.setAttribute("aria-label", title); return element;
    };
    const shareButton = button("Walkthrough", "Start a walkthrough: share fresh views and save issues locally"); shareButton.dataset.action = "walkthrough";
    const recordButton = button("Record area", "Record selected area as a looping GIF (tap ~ to toggle; hold ~ then release to stop)"); recordButton.dataset.action = "record-area";
    const shortcutLabel = document.createElement("label"); shortcutLabel.className = "vb-panel-note";
    const shortcut = document.createElement("input"); shortcut.type = "checkbox"; shortcut.checked = true;
    shortcutLabel.append(shortcut, document.createTextNode(" Enable ~ recording shortcut (tap or hold)"));
    const panel = document.createElement("section"); panel.className = "vb-panel"; panel.hidden = true; panel.setAttribute("aria-label", "Walkthrough sharing consent");
    const copy = document.createElement("p"); copy.className = "vb-panel-copy";
    copy.textContent = "Share fresh views of this tab with Codex until Stop sharing. Codex can save issue notes, selected context, screenshots and GIFs in private local storage outside your repositories. Nothing is published automatically. Do not share sensitive pages; images cannot be automatically redacted. Voice stays in Codex.";
    const start = button("Start sharing", "Allow walkthrough visual sharing and private local issue evidence"); start.dataset.walkthrough = "start";
    const cancel = button("Cancel", "Cancel walkthrough sharing"); cancel.dataset.walkthrough = "cancel";
    panel.append(copy, shortcutLabel, start, cancel); shadow.append(panel);
    const status = document.createElement("p"); status.className = "vb-panel-note"; status.setAttribute("role", "status"); status.setAttribute("aria-live", "polite");
    const controls = document.createElement("div"); controls.className = "vb-action-grid vb-walkthrough-controls";
    controls.append(shareButton, recordButton); toolbar.append(controls, status);
    function refresh() {
      shareButton.innerHTML = iconSvg(session ? "stopSharing" : "walkthrough");
      shareButton.setAttribute("aria-pressed", String(Boolean(session)));
      shareButton.setAttribute("aria-label", session ? "Stop walkthrough visual sharing" : "Start walkthrough visual sharing");
      shareButton.title = session ? "Stop walkthrough visual sharing" : "Walkthrough: share fresh views and save issues locally";
      recordButton.innerHTML = iconSvg(recording ? "stopRecording" : gif ? "recordingReady" : "recordArea");
      recordButton.setAttribute("aria-pressed", String(recording));
      recordButton.dataset.ready = String(Boolean(gif) && !recording);
      const recordLabel = recording ? "Stop GIF recording" : gif ? "Replace selected-area GIF" : "Record selected area as a looping GIF";
      recordButton.setAttribute("aria-label", recordLabel);
      recordButton.title = `${recordLabel} (tap ~ to toggle; hold ~ then release to stop)`;
      status.textContent = session ? recording ? "Sharing · GIF recording · 10s max" : gif ? "Sharing · GIF ready for next issue" : "Sharing · intake only · ~ tap/hold" : "";
    }
    const recordMessage = (action, extra = {}) => send({ type: "VIBINK_RECORDING", action, pageInstanceId: state.pageInstanceId, activationEpoch: state.activationEpoch, ...extra });
    async function cancelRecording() {
      invalidation++; recording = false; gif = null; keyDown = null; clearInterval(heartbeat); heartbeat = null; refresh();
      await recordMessage("cancel");
    }
    async function stopSharing() {
      session = null; state.sequence++; refresh(); const stopped = publishState(true); await cancelRecording(); await stopped;
    }
    async function stopRecording() {
      if (!recording) return;
      const ticket = invalidation;
      if (startPromise) await startPromise;
      if (ticket !== invalidation || !recording) return;
      const result = await recordMessage("stop");
      if (ticket !== invalidation) return;
      recording = false; clearInterval(heartbeat); heartbeat = null;
      if (result.ok && result.gif) { gif = { ...result.gif, area: recordingArea }; showToast("Looping GIF ready. Ask Codex to record the issue to save it locally."); }
      else showToast(result.error || "Recording was too short. Record for at least a moment.");
      state.sequence++; refresh(); await publishState(true);
    }
    async function startRecording() {
      if (!session) { panel.hidden = false; start.focus(); return; }
      // Selecting the recording control always activates its area-selection or interaction tool.
      if (!state.areaSelection?.rect) { selectTool("select"); showToast("Record area selected: drag an area with Select, then tap or hold ~ again. No whole-page recording was started."); return; }
      selectTool("hand");
      if (recording) return;
      recording = true; gif = null; refresh();
      recordingArea = JSON.stringify(state.areaSelection.rect);
      const ticket = invalidation;
      startPromise = recordMessage("start", { rect: state.areaSelection.rect, pointer });
      const result = await startPromise; startPromise = null;
      if (ticket !== invalidation) return;
      if (!result.ok) { recording = false; refresh(); showToast(result.error || "Click the extension action on this tab, then retry recording."); return; }
      state.sequence++; await publishState(true);
      if (!recording || ticket !== invalidation) return;
      let pulseBusy = false;
      heartbeat = setInterval(async () => {
        if (!recording || pulseBusy) return;
        pulseBusy = true;
        try {
          await recordMessage("pointer", { pointer });
          const statusResult = await recordMessage("status");
          if (ticket !== invalidation) return;
          if (!statusResult.ok || !statusResult.recording) {
            recording = false; gif = statusResult.gif ? { ...statusResult.gif, area: recordingArea } : null; clearInterval(heartbeat); heartbeat = null;
            state.sequence++; refresh(); await publishState(true);
            showToast(gif ? "Looping GIF ready for this issue." : statusResult.error || "Recording stopped.");
          }
        } finally { pulseBusy = false; }
      }, 300);
    }
    function toggleRecording() { return recording ? stopRecording() : startRecording(); }
    recordButton.addEventListener("click", (event) => { if (event.isTrusted) void toggleRecording(); });
    shareButton.addEventListener("click", (event) => {
      if (!event.isTrusted) return;
      if (session) { void stopSharing(); return; }
      panel.hidden = false; panel.style.left = "16px"; panel.style.top = "16px"; start.focus();
    });
    start.addEventListener("click", async (event) => {
      if (!event.isTrusted || !state.enabled) return;
      session = globalThis.__VIBINK_COMPAT__.randomUuid(); panel.hidden = true; state.sequence++; refresh();
      const result = await publishState(true);
      if (!result.ok) { session = null; refresh(); showToast("Sharing could not start. Reconnect and retry."); }
    });
    cancel.addEventListener("click", () => { panel.hidden = true; shareButton.focus(); });
    panel.addEventListener("keydown", (event) => { if (event.key === "Escape") { panel.hidden = true; shareButton.focus(); event.stopPropagation(); } });
    window.addEventListener("pointermove", (event) => {
      if (!event.isTrusted) return;
      pointer = { x: event.clientX / innerWidth, y: event.clientY / innerHeight };
      if (recording && performance.now() - lastPointerAt >= 50) { lastPointerAt = performance.now(); void recordMessage("pointer", { pointer }); }
    }, { capture: true, passive: true });
    document.addEventListener("pointerleave", () => { pointer = null; });
    window.addEventListener("keydown", (event) => {
      if (!event.isTrusted || !state.enabled || !session || !shortcut.checked || event.defaultPrevented || event.isComposing
        || event.repeat || event.ctrlKey || event.metaKey || event.altKey || !["~", "`"].includes(event.key) || isEditable(event)) return;
      event.preventDefault(); event.stopPropagation();
      if (keyDown) return;
      keyDown = { code: event.code, at: performance.now(), wasRecording: recording };
      void toggleRecording();
    });
    window.addEventListener("keyup", (event) => {
      if (!keyDown || event.code !== keyDown.code) return;
      const held = keyDown; keyDown = null;
      if (!held.wasRecording && performance.now() - held.at >= 300) void stopRecording();
    });
    window.addEventListener("blur", () => { keyDown = null; void stopRecording(); });
    document.addEventListener("visibilitychange", () => { if (document.hidden) { keyDown = null; void stopRecording(); } });

    async function handleCommand(command) {
      if (!command || !session || busy || lastCommand === command.id) return;
      const current = pageState(), expected = command.context;
      if (expected.walkthroughId !== session || expected.pageInstanceId !== current.pageInstanceId || expected.activationEpoch !== current.activationEpoch
        || expected.contextRevision !== current.contextRevision || expected.sequence !== current.sequence) return;
      busy = true;
      const matches = () => session === expected.walkthroughId && state.enabled && state.activationEpoch === expected.activationEpoch
        && pageState().contextRevision === expected.contextRevision && state.sequence === expected.sequence;
      const post = (body) => send({ type: "VIBINK_BRIDGE_REQUEST", pageInstanceId: state.pageInstanceId, activationEpoch: state.activationEpoch,
        path: "/browser/walkthrough", options: { method: "POST", timeoutMs: 10000, body: { commandId: command.id, pageInstanceId: expected.pageInstanceId,
          activationEpoch: expected.activationEpoch, contextRevision: expected.contextRevision, sequence: expected.sequence, ...body } } });
      try {
        if (command.kind === "clear" && command.issueId) {
          if (!matches()) return;
          clearMarks(); gif = null; refresh();
          void recordMessage("cancel");
          const result = await post({ cleared: true });
          if (result.ok) lastCommand = command.id;
          await publishState(true);
          showToast("Issue saved locally. Ready for the next issue.");
        } else if (command.kind === "view") {
          if (recording) { await post({ error: "Stop the GIF recording before capturing this issue." }); return; }
          if (gif && gif.area !== JSON.stringify(state.areaSelection?.rect)) {
            await post({ error: "The GIF belongs to the previous selected area. Restore that area or replace the GIF before saving this issue." }); return;
          }
          toolbar.style.visibility = "hidden";
          await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
          const captured = await send({ type: "VIBINK_CAPTURE", pageInstanceId: state.pageInstanceId, activationEpoch: state.activationEpoch });
          if (!captured.ok) { await post({ error: captured.error || "Capture failed." }); return; }
          if (!matches()) { await post({ error: "Page or selection changed during capture. Marks were kept." }); return; }
          const result = await post({ captureDataUrl: captured.dataUrl, recordingDataUrl: gif?.dataUrl || null });
          if (result.ok) lastCommand = command.id;
          else showToast(result.error || "Issue capture was not accepted; marks were kept.");
        }
      } finally { toolbar.style.visibility = ""; busy = false; }
    }
    refresh();
    return {
      summary: () => session ? { id: session, recording, hasRecording: Boolean(gif) } : null,
      handleCommand,
      invalidate() { if (recording || gif) showToast("Page context changed. The unsaved GIF was discarded; record the issue before navigating."); void cancelRecording(); },
      stop() { session = null; panel.hidden = true; void cancelRecording(); refresh(); },
    };
  }
  globalThis.__VIBINK_WALKTHROUGH__ = { create };
})();
