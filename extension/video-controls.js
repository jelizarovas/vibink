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
    camera.className = "vb-camera-preview";
    camera.hidden = true;
    toolbar.getRootNode().append(camera);
    const button = name => bar.querySelector('[data-video="' + name + '"]');
    const chosen = { mic: false, cam: false };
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
    window.addEventListener("resize", () => settings(false));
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
        camera.src = result.frame;
        camera.hidden = false;
      } else if (!live || !result.cam) {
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
    const command = action => send({ type: "VIBINK_VIDEO", action, ...chosen,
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
    return { refresh, hide, done };
  }
  globalThis.__VIBINK_VIDEO__ = { create };
})();
