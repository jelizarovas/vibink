(() => {
  if (globalThis.__VIBINK_WALKTHROUGH__) return;
  function create({ state, toolbar, areaActions, selectionHover, resizeHandles, send, pageState, publishState, clearMarks, selectTool, showToast, isEditable, iconSvg, captureView }) {
    let session = null, recording = false, gif = null, busy = false, lastCommand = null, pointer = null;
    let startPromise = null, heartbeat = null, keyDown = null, lastPointerAt = 0, invalidation = 0;
    let recordingArea = null;
    const button = (label, title) => {
      const element = document.createElement("button"); element.type = "button"; element.className = "vb-action";
      element.textContent = label; element.title = title; element.setAttribute("aria-label", title); return element;
    };
    const recordButton = button("Record area", "Record selected area as a looping GIF (tap ~ to toggle; hold ~ then release to stop)"); recordButton.dataset.action = "record-area";
    const shortcutPreference = "vibink.recordingShortcut";
    let shortcutEnabled = false, preferenceRevision = 0;
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== "local" || !Object.hasOwn(changes, shortcutPreference)) return;
      preferenceRevision++;
      shortcutEnabled = changes[shortcutPreference].newValue !== false;
      if (!shortcutEnabled && keyDown) { keyDown = null; void stopRecording(); }
    });
    const loadedRevision = preferenceRevision;
    void chrome.storage.local.get(shortcutPreference).then(stored => {
      if (loadedRevision === preferenceRevision) shortcutEnabled = stored[shortcutPreference] !== false;
    }).catch(() => {});
    const status = document.createElement("p"); status.className = "vb-panel-note"; status.setAttribute("role", "status"); status.setAttribute("aria-live", "polite");
    const controls = toolbar.querySelector(".vb-walkthrough-controls");
    controls.append(recordButton); toolbar.append(status);
    function refresh() {
      const save = state.localOnly && gif && !recording;
      recordButton.innerHTML = iconSvg(recording ? "stopRecording" : gif ? "recordingReady" : "recordArea") + `<span class="vb-control-label">${recording ? "Stop" : save ? "Save GIF" : gif ? "GIF ready" : "Record area"}</span>`;
      recordButton.setAttribute("aria-pressed", String(recording));
      recordButton.dataset.ready = String(Boolean(gif) && !recording);
      const recordLabel = save ? "Download recording as GIF" : recording ? "Stop GIF recording" : gif ? "Replace selected-area GIF" : "Record selected area as a looping GIF";
      recordButton.setAttribute("aria-label", recordLabel);
      recordButton.title = `${recordLabel} (tap ~ to toggle; hold ~ then release to stop)`;
      const areaRecord = areaActions.querySelector("[data-area-action='record']");
      areaRecord.innerHTML = iconSvg(recording ? "stopRecording" : "recordArea") + `<span class="vb-control-label">${recording ? "Stop" : save ? "Save GIF" : "Record"}</span>`;
      areaRecord.setAttribute("aria-pressed", String(recording));
      areaRecord.title = save ? recordLabel : recording ? "Stop GIF recording" : "Record selected area as a looping GIF";
      areaRecord.setAttribute("aria-label", areaRecord.title);
      for (const action of ["snapshot", "copy", "download"]) areaActions.querySelector(`[data-area-action='${action}']`).disabled = recording;
      status.textContent = recording ? "Recording GIF (10s max)" : gif ? (save ? "Save before scrolling" : "GIF ready for next issue") : "";
    }
    const recordMessage = (action, extra = {}) => send({ type: "VIBINK_RECORDING", action, pageInstanceId: state.pageInstanceId, activationEpoch: state.activationEpoch, ...extra });
    async function cancelRecording() {
      invalidation++; recording = false; gif = null; keyDown = null; clearInterval(heartbeat); heartbeat = null; refresh();
      await recordMessage("cancel");
    }
    async function stopRecording() {
      if (!recording) return;
      const ticket = invalidation;
      if (startPromise) await startPromise;
      if (ticket !== invalidation || !recording) return;
      const result = await recordMessage("stop");
      if (ticket !== invalidation) return;
      recording = false; clearInterval(heartbeat); heartbeat = null;
      if (result.ok && result.gif) { gif = { ...result.gif, area: recordingArea }; showToast(state.localOnly ? "Choose Save GIF to download the recording." : "Looping GIF ready. Ask Codex to record the issue to save it locally."); }
      else showToast(result.error || "Recording was too short. Record for at least a moment.");
      state.sequence++; refresh(); await publishState(true);
    }
    async function startRecording() {
      if (!session && !state.localOnly) { showToast("Reconnect and reopen the toolbar before recording an area."); return; }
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
            showToast(gif ? (state.localOnly ? "Choose Save GIF to download the recording." : "Looping GIF ready for this issue.") : statusResult.error || "Recording stopped.");
          }
        } finally { pulseBusy = false; }
      }, 300);
    }
    function toggleRecording() {
      if (state.localOnly && gif && !recording) {
        if (!gif.dataUrl?.startsWith("data:image/gif;base64,")) return;
        const link = document.createElement("a");
        link.href = gif.dataUrl;
        link.download = "Vibink-" + Date.now() + ".gif";
        toolbar.append(link);
        link.click();
        link.remove();
        gif = null;
        refresh();
        return;
      }
      return recording ? stopRecording() : startRecording();
    }
    recordButton.addEventListener("click", (event) => { if (event.isTrusted) void toggleRecording(); });
    async function startSharing() {
      if (!state.enabled || !state.activationEpoch || session) return;
      const startedSession = globalThis.__VIBINK_COMPAT__.randomUuid();
      session = startedSession; state.sequence++; refresh();
      const result = await publishState(true);
      // A late reply must never restart sharing after toolbar shutdown.
      if (session !== startedSession) return;
      if (!result.ok) {
        session = null; state.sequence++; refresh();
        // The enabled toolbar heartbeat retries sharing with the existing pairing.
      }
    }
    window.addEventListener("pointermove", (event) => {
      if (!event.isTrusted) return;
      pointer = { x: event.clientX / innerWidth, y: event.clientY / innerHeight };
      if (recording && performance.now() - lastPointerAt >= 50) { lastPointerAt = performance.now(); void recordMessage("pointer", { pointer }); }
    }, { capture: true, passive: true });
    document.addEventListener("pointerleave", () => { pointer = null; });
    window.addEventListener("keydown", (event) => {
      if (!event.isTrusted || !state.enabled || (!session && !state.localOnly) || !shortcutEnabled || event.defaultPrevented || event.isComposing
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
          const includeRecording = command.options?.includeRecording ?? !command.options;
          if (includeRecording && gif && gif.area !== JSON.stringify(state.areaSelection?.rect)) {
            await post({ error: "The GIF belongs to the previous selected area. Restore that area or replace the GIF before saving this issue." }); return;
          }
          const rect = command.options?.rect || (command.options?.region === "area" || command.options?.region === "auto" ? state.areaSelection?.rect : null);
          if (command.options?.region === "area" && !rect) { await post({ error: "Select a capture area first." }); return; }
          const captureDataUrl = await captureView(rect || null, matches);
          if (!matches()) { await post({ error: "Page or selection changed during capture. Marks were kept." }); return; }
          const result = await post({ captureDataUrl, recordingDataUrl: includeRecording ? gif?.dataUrl || null : null });
          if (result.ok) lastCommand = command.id;
          else showToast(result.error || "Issue capture was not accepted; marks were kept.");
        }
      } catch (error) { await post({ error: error.message || "Capture failed." }); }
      finally { busy = false; }
    }
    refresh();
    return {
      summary: () => (session || state.localOnly) ? { id: session, recording, hasRecording: Boolean(gif) } : null,
      handleCommand,
      toggleRecording,
      start: startSharing,
      invalidate() { if (!recording && !gif && !startPromise && !busy) return; if (recording || gif) showToast(state.localOnly ? "Page changed. Save the GIF before scrolling or navigating." : "Page context changed. The unsaved GIF was discarded; record the issue before navigating."); void cancelRecording(); },
      stop() { session = null; void cancelRecording(); refresh(); },
    };
  }
  globalThis.__VIBINK_WALKTHROUGH__ = { create };
})();
