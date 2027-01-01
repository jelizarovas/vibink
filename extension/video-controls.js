(() => {
  function create({ toolbar, state, send, showToast, toggleArea, shortcuts, controlRect }) {
    const bar = document.createElement("div");
    bar.className = "vb-video";
    bar.innerHTML = `
      <button type="button" class="vb-action" data-video="start" data-action="record-area" aria-keyshortcuts="R">
        <span class="vb-key" aria-hidden="true">R</span><span class="vb-record-icon"></span><span class="vb-control-label">Record</span>
      </button>
      <div class="vb-transport" hidden>
        <button type="button" data-video="pause" aria-label="Pause"><i></i></button>
        <button type="button" data-video="stop" title="Stop and save" aria-label="Stop"><i></i></button>
      </div>
      <button type="button" data-video="settings" title="Recording settings" aria-label="Recording settings" aria-expanded="false"><span></span></button>
      <div class="vb-devices" hidden>
        <button type="button" data-video="mic" aria-pressed="false">Mic</button>
        <button type="button" data-video="cam" aria-pressed="false">Camera</button>
      </div>`;
    const controls = toolbar.querySelector(".vb-walkthrough-controls");
    controls.append(bar);
    const gallery = document.createElement("button");
    gallery.type = "button";
    gallery.className = "vb-action vb-gallery";
    gallery.dataset.video = "open";
    gallery.title = "Open local recordings";
    gallery.innerHTML = '<svg class="vb-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="7" width="18" height="14" rx="3"/><path d="M6 3h12M10 11l5 3-5 3z"/></svg><span class="vb-control-label">Gallery</span>';
    controls.append(gallery);
    const camera = document.createElement("img");
    camera.alt = "Live camera preview";
    camera.draggable = false;
    camera.title = "Drag to move · [ smaller · ] larger · 0 reset";
    camera.setAttribute("aria-keyshortcuts", "[ ] 0");
    camera.className = "vb-camera-preview";
    camera.hidden = true;
    toolbar.parentElement.append(camera);
    const button = name => bar.querySelector('[data-video="' + name + '"]');
    const chosen = { mic: false, cam: false };
    const preferences = { mic: "vibink.video.mic", cam: "vibink.video.cam" };
    function remember(kind, enabled) {
      chosen[kind] = enabled;
      void chrome.storage.local.set({ [preferences[kind]]: enabled }).catch(() => {
        showToast("Could not save device settings.");
      });
    }
    const { box, layout } = globalThis.__VIBINK_CAMERA__;
    let position = layout(), drag = null, pending = null, sending = false, captureTab = true;
    function place() {
      const { left, top, diameter } = box(position, innerWidth, innerHeight);
      Object.assign(camera.style, { left: left + "px", top: top + "px", width: diameter + "px" });
    }
    // Paint locally immediately. Keep at most one message in flight, always
    // forwarding the latest position even if pointerup lands between frames.
    async function move(next, save = true) {
      position = layout(next);
      place();
      if (captureTab && !save) return;
      pending = { layout: position, save };
      if (sending) return;
      sending = true;
      try {
        while (pending) {
          const value = pending;
          pending = null;
          const result = await command("layout", value);
          if ((!result?.ok || !result.moved) && !pending && !camera.hidden) {
            showToast("Could not update the recorded camera position.");
          }
        }
      } finally { sending = false; }
    }
    function release() {
      const current = drag;
      drag = null;
      if (current && camera.hasPointerCapture(current.id)) camera.releasePointerCapture(current.id);
    }
    camera.addEventListener("pointerdown", event => {
      if (!event.isTrusted || drag || event.button !== 0 || !state.enabled) return;
      event.preventDefault();
      event.stopPropagation();
      camera.setPointerCapture(event.pointerId);
      const { travelX, travelY } = box(position, innerWidth, innerHeight);
      drag = { id: event.pointerId, x: event.clientX, y: event.clientY, position,
        travelX: travelX / visualViewport.scale, travelY: travelY / visualViewport.scale };
    });
    function dragTo(event) {
      if (!event.isTrusted || drag?.id !== event.pointerId) return;
      event.stopPropagation();
      void move({
        x: drag.position.x + (event.clientX - drag.x) / Math.max(1, drag.travelX),
        y: drag.position.y + (event.clientY - drag.y) / Math.max(1, drag.travelY),
        size: position.size,
      }, event.type === "pointerup");
      if (event.type === "pointerup") release();
    }
    camera.addEventListener("pointermove", dragTo);
    camera.addEventListener("pointerup", dragTo);
    camera.addEventListener("click", event => event.stopPropagation());
    for (const type of ["lostpointercapture", "pointercancel"]) {
      camera.addEventListener(type, event => { if (event.pointerId === drag?.id) release(); });
    }
    window.addEventListener("blur", release);
    function shortcut(event) {
      if (event.key === "Escape" && (hold || !menu.hidden)) {
        cancelHold();
        settings(false);
        return true;
      }
      if (event.key.toLowerCase() === "r" && shortcuts() && !event.defaultPrevented
          && !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey) {
        if (!event.repeat) {
          if (phase === "Recording" || phase === "Paused") void request("pause");
          else beginHold("key");
        }
        return true;
      }
      if (camera.hidden || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return false;
      if (!["[", "]", "0"].includes(event.key)) return false;
      release();
      void move(event.key === "0" ? layout() : { ...position, size: position.size + (event.key === "]" ? 5 : -5) });
      return true;
    }
    let timer, revision = 0, phase = "Closed", warning = "";
    const menu = bar.querySelector(".vb-devices");
    function settings(open) {
      menu.hidden = !open;
      button("settings").setAttribute("aria-expanded", String(open));
      if (!open) return;
      const box = controlRect(toolbar);
      const x = box.left >= menu.offsetWidth + 16 ? box.left - menu.offsetWidth - 8 : box.right + 8;
      menu.style.left = Math.max(8, Math.min(innerWidth - menu.offsetWidth - 8, x)) + "px";
      menu.style.top = Math.max(8, Math.min(innerHeight - 8, controlRect(bar).bottom) - menu.offsetHeight) + "px";
    }
    toolbar.getRootNode().addEventListener("pointerdown", event => {
      if (!menu.hidden && !bar.contains(event.target)) settings(false);
    }, true);
    bar.addEventListener("keydown", event => {
      if (event.key === "Escape" && !menu.hidden) {
        event.stopPropagation();
        settings(false);
        button("settings").focus();
      }
    });
    window.addEventListener("resize", () => {
      settings(false);
      release();
      if (!camera.hidden) place();
    });
    let previewPort, previewTimer;
    function endPreview() {
      clearTimeout(previewTimer);
      previewPort?.disconnect();
      previewPort = null;
      release();
      pending = null;
      camera.hidden = true;
      camera.removeAttribute("src");
    }
    function preview(result) {
      if (!result.preview) {
        if (previewPort || !camera.hidden) endPreview();
        return;
      }
      if (previewPort) return;
      position = layout(result.layout);
      place();
      // Pull one small frame at a time. Never queue images behind a slow
      // decoder or re-render toolbar controls for each camera frame.
      const port = previewPort = chrome.runtime.connect({ name: "vibink-camera" });
      const pull = () => {
        if (previewPort === port) port.postMessage("frame");
      };
      port.onMessage.addListener(frame => {
        if (previewPort !== port) return;
        if (frame) {
          camera.src = frame;
          camera.hidden = false;
        }
        previewTimer = setTimeout(pull, 80);
      });
      port.onDisconnect.addListener(() => {
        void chrome.runtime.lastError;
        if (previewPort === port) endPreview();
      });
      pull();
    }
    function render(result) {
      phase = result.phase;
      captureTab = result.captureTab !== false;
      const live = phase === "Recording" || phase === "Paused";
      bar.dataset.phase = phase;
      bar.querySelector(".vb-transport").hidden = !live;
      button("start").hidden = live;
      const label = button("start").querySelector(".vb-control-label");
      label.textContent = phase === "Closed" ? button("start").dataset.label || "Record" : phase;
      button("settings").querySelector("span").textContent = live ? result.time : "";
      button("start").disabled = phase !== "Closed";
      button("pause").setAttribute("aria-label", phase === "Paused" ? "Resume" : "Pause");
      button("pause").title = phase === "Paused" ? "Resume recording" : "Pause recording (devices stay on)";
      for (const kind of ["mic", "cam"]) {
        const enabled = live ? result[kind] : chosen[kind];
        const el = button(kind);
        el.disabled = !live && phase !== "Closed";
        el.setAttribute("aria-pressed", String(!!enabled));
        el.dataset.value = enabled ? "On" : "Off";
      }
      const devices = live ? result : chosen;
      button("settings").title = "Mic " + (devices.mic ? "on" : "off") + " · Camera " + (devices.cam ? "on" : "off");
      button("settings").dataset.enabled = String(devices.cam || devices.mic);
      preview(result);
      if (result.warning && result.warning !== warning) showToast(result.warning, 5000);
      warning = result.warning;
    }
    function hide() {
      cancelHold();
      clearTimeout(timer);
      revision++;
      settings(false);
      render({ phase: "Closed" });
    }
    const command = (action, options) => send({ type: "VIBINK_VIDEO", action, ...options, ...chosen,
      ...(action === "start" ? { width: innerWidth, height: innerHeight } : {}),
      pageInstanceId: state.pageInstanceId, activationEpoch: state.activationEpoch });
    async function request(action = "status", options) {
      clearTimeout(timer);
      const n = ++revision;
      if (action === "start") {
        settings(false);
        render({ phase: "Starting" });
      }
      if (action === "pause" && phase === "Paused" && !captureTab) endPreview();
      const result = await command(action, options);
      if ((action === "mic" || action === "cam") && result?.ok && !result.warning && typeof result[action] === "boolean") {
        remember(action, result[action]);
      }
      if (revision !== n || !state.enabled) return;
      if (!result?.ok) {
        if (action !== "status") showToast(result?.error || "Recorder unavailable.");
        if (phase === "Starting" || action === "status") hide();
        if (phase !== "Closed") timer = setTimeout(request, 1000);
        return;
      }
      if (result.phase === "Closed" && phase !== "Closed") hide();
      render(result);
      if (result.phase !== "Closed") timer = setTimeout(request, result.phase === "Starting" ? 120 : 600);
    }
    const record = button("start");
    let hold = null;
    function cancelHold() {
      if (!hold) return;
      const { timer, source } = hold;
      hold = null;
      clearTimeout(timer);
      delete record.dataset.holding;
      if (typeof source === "number" && record.hasPointerCapture(source)) record.releasePointerCapture(source);
    }
    function beginHold(source, chooseScreen = false) {
      if (hold || !state.enabled || phase !== "Closed") return;
      settings(false);
      // While a GIF is recording, this cell only stops that GIF.
      const stopOnly = record.getAttribute("aria-pressed") === "true";
      hold = { source };
      if (stopOnly) return;
      record.dataset.holding = "true";
      hold.timer = setTimeout(() => {
        cancelHold();
        if (!state.enabled || phase !== "Closed" || document.hidden || record.getAttribute("aria-pressed") === "true") return;
        void request("start", { chooseScreen });
      }, 500);
    }
    function tap(source) {
      if (!hold || source !== hold.source) return;
      cancelHold();
      if (phase === "Closed" && state.enabled) void toggleArea();
    }
    record.addEventListener("pointerdown", event => {
      if (!event.isTrusted || event.button !== 0 || !event.isPrimary || hold) return;
      record.setPointerCapture(event.pointerId);
      beginHold(event.pointerId, event.shiftKey);
    });
    record.addEventListener("pointermove", event => {
      if (!hold || event.pointerId !== hold.source) return;
      const rect = record.getBoundingClientRect();
      if (event.clientX < rect.left || event.clientX > rect.right ||
          event.clientY < rect.top || event.clientY > rect.bottom) cancelHold();
    });
    record.addEventListener("pointerup", event => { if (event.isTrusted) tap(event.pointerId); });
    for (const type of ["pointercancel", "lostpointercapture"]) {
      record.addEventListener(type, event => { if (event.pointerId === hold?.source) cancelHold(); });
    }
    window.addEventListener("keyup", event => {
      if (event.isTrusted && event.key.toLowerCase() === "r" && hold?.source === "key") {
        event.preventDefault();
        event.stopPropagation();
        tap("key");
      }
    }, true);
    window.addEventListener("blur", cancelHold);
    document.addEventListener("visibilitychange", () => { if (document.hidden) cancelHold(); });
    bar.addEventListener("click", event => {
      const action = event.target.closest("button")?.dataset.video;
      if (!action || !event.isTrusted || !state.enabled) return;
      if (action === "start") {
        // Keyboard and assistive activation have no pointerup.
        if (event.detail === 0 && phase === "Closed" && !hold) void toggleArea();
        return;
      }
      if (action === "settings") return settings(bar.querySelector(".vb-devices").hidden);
      if (phase === "Closed" && (action === "mic" || action === "cam")) {
        remember(action, !chosen[action]);
        render({ phase });
        return;
      }
      void request(action);
    });
    gallery.addEventListener("click", async event => {
      if (!event.isTrusted || !state.enabled) return;
      settings(false);
      if (!(await command("open"))?.ok) showToast("Could not open Gallery.");
    });
    function done(notice) {
      hide();
      if (state.enabled) showToast(notice);
    }
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== "local") return;
      for (const [kind, key] of Object.entries(preferences)) {
        if (!Object.hasOwn(changes, key)) continue;
        chosen[kind] = changes[key].newValue === true;
        if (phase === "Closed" && state.enabled) render({ phase });
      }
    });
    async function refresh() {
      const n = revision;
      const values = await chrome.storage.local.get(Object.values(preferences)).catch(() => ({}));
      if (!state.enabled || n !== revision) return;
      for (const [kind, key] of Object.entries(preferences)) chosen[kind] = values[key] === true;
      if (phase === "Closed") render({ phase });
      return request();
    }
    return { refresh, cancelHold, hide, done, shortcut, dragging: id => drag?.id === id };
  }
  globalThis.__VIBINK_VIDEO__ = { create };
})();
