(() => {
  function create({ toolbar, state, send, showToast }) {
    const bar = document.createElement("div");
    bar.className = "vb-video";
    bar.innerHTML = `
      <button type="button" data-video="start" title="Record a screen, window or tab"><i></i><span class="vb-control-label">Record</span></button>
      <div class="vb-transport" hidden>
        <button type="button" data-video="pause" aria-label="Pause"><i></i></button>
        <button type="button" data-video="stop" title="Stop and save" aria-label="Stop"><i></i></button>
      </div>
      <button type="button" data-video="settings" title="Recording settings" aria-label="Recording settings" aria-expanded="false"><span></span></button>
      <div class="vb-devices" hidden>
        <button type="button" data-video="mic" aria-pressed="false">Mic</button>
        <button type="button" data-video="cam" aria-pressed="false">Camera</button>
        <small>Local only. Record with consent.</small>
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
    toolbar.getRootNode().append(camera);
    const button = name => bar.querySelector('[data-video="' + name + '"]');
    const chosen = { mic: false, cam: false };
    const { box, layout } = globalThis.__VIBINK_CAMERA__;
    let position = layout(), drag = null, pending = null, sending = false;
    function place() {
      const { left, top, diameter } = box(position, innerWidth, innerHeight);
      Object.assign(camera.style, { left: left + "px", top: top + "px", width: diameter + "px" });
    }
    // Paint locally immediately. Keep at most one message in flight, always
    // forwarding the latest position even if pointerup lands between frames.
    async function move(next) {
      position = pending = layout(next);
      place();
      if (sending) return;
      sending = true;
      try {
        while (pending) {
          const value = pending;
          pending = null;
          const result = await command("layout", value);
          if (!result?.ok && !pending && !camera.hidden) {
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
      drag = { id: event.pointerId, x: event.clientX, y: event.clientY, position, travelX, travelY };
    });
    function dragTo(event) {
      if (!event.isTrusted || drag?.id !== event.pointerId) return;
      event.stopPropagation();
      void move({
        x: drag.position.x + (event.clientX - drag.x) / Math.max(1, drag.travelX),
        y: drag.position.y + (event.clientY - drag.y) / Math.max(1, drag.travelY),
        size: position.size,
      });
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
      const box = toolbar.getBoundingClientRect();
      const x = box.left >= menu.offsetWidth + 16 ? box.left - menu.offsetWidth - 8 : box.right + 8;
      menu.style.left = Math.max(8, Math.min(innerWidth - menu.offsetWidth - 8, x)) + "px";
      menu.style.top = Math.max(8, Math.min(innerHeight - 8, bar.getBoundingClientRect().bottom) - menu.offsetHeight) + "px";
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
    function render(result) {
      phase = result.phase;
      const live = phase === "Recording" || phase === "Paused";
      bar.dataset.phase = phase;
      bar.querySelector(".vb-transport").hidden = !live;
      button("start").hidden = live;
      button("start").querySelector("span").textContent = phase === "Closed" ? "Record" : phase;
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
      if (live && result.cam && result.frame) {
        if (camera.hidden) {
          position = layout(result.layout);
          place();
        }
        camera.src = result.frame;
        camera.hidden = false;
      } else if (!live || !result.cam) {
        release();
        pending = null;
        camera.hidden = true;
        camera.removeAttribute("src");
      }
      if (result.warning && result.warning !== warning) showToast(result.warning, 5000);
      warning = result.warning;
    }
    function hide() {
      clearTimeout(timer);
      revision++;
      settings(false);
      chosen.mic = chosen.cam = false;
      render({ phase: "Closed" });
    }
    const command = (action, layout) => send({ type: "VIBINK_VIDEO", action, layout, ...chosen,
      pageInstanceId: state.pageInstanceId, activationEpoch: state.activationEpoch });
    async function request(action = "status") {
      clearTimeout(timer);
      const n = ++revision;
      if (action === "start") {
        settings(false);
        render({ phase: "Starting" });
      }
      const result = await command(action);
      if (revision !== n || !state.enabled) return;
      if (!result?.ok) {
        if (action !== "status") showToast(result?.error || "Recorder unavailable.");
        if (phase === "Starting" || action === "status") hide();
        if (phase !== "Closed") timer = setTimeout(request, 1000);
        return;
      }
      if (result.phase === "Closed" && phase !== "Closed") hide();
      render(result);
      if (result.phase !== "Closed") timer = setTimeout(request, result.cam ? 125 : 400);
    }
    bar.addEventListener("click", event => {
      const action = event.target.closest("button")?.dataset.video;
      if (!action || !event.isTrusted || !state.enabled) return;
      if (action === "settings") return settings(bar.querySelector(".vb-devices").hidden);
      if (phase === "Closed" && (action === "mic" || action === "cam")) {
        chosen[action] = !chosen[action];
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
    function refresh() {
      const area = toolbar.querySelector("[data-action=record-area]");
      if (area) {
        if (state.localOnly) menu.insertBefore(area, menu.querySelector("small"));
        else controls.insertBefore(area, bar);
      }
      return request();
    }
    return { refresh, hide, done, shortcut, dragging: id => drag?.id === id };
  }
  globalThis.__VIBINK_VIDEO__ = { create };
})();
