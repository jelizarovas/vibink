(() => {
  function create({ toolbar, state, send, showToast }) {
    const bar = document.createElement("div");
    bar.className = "vb-video";
    bar.innerHTML = `
      <button type="button" data-video="open" title="Open screen recorder and local videos"><i></i><span>Video</span></button>
      <div hidden>
        <button type="button" data-video="pause">Pause</button>
        <button type="button" data-video="stop">Stop</button>
        <button type="button" data-video="mic">Mic</button>
        <button type="button" data-video="cam">Cam</button>
      </div>`;
    toolbar.querySelector(".vb-toolbar-head").after(bar);
    let timer, revision = 0;
    function hide() {
      clearTimeout(timer);
      revision++;
    }
    async function request(action = "status") {
      hide();
      const n = revision;
      const result = await send({ type: "VIBINK_VIDEO", action,
        pageInstanceId: state.pageInstanceId, activationEpoch: state.activationEpoch });
      if (revision !== n || !state.enabled) return;
      if (action !== "status" && !result?.ok) showToast("Use the Video window to manage this recording.");
      if (action === "open") {
        timer = setTimeout(request, 500);
        return;
      }
      const active = ["Recording", "Paused"].includes(result?.phase);
      bar.querySelector("div").hidden = !active;
      bar.querySelector("span").textContent = active ? result.time : "Video";
      bar.dataset.phase = result?.phase || "";
      bar.querySelector('[data-video="pause"]').textContent = result?.phase === "Paused" ? "Resume" : "Pause";
      for (const name of ["mic","cam"]) {
        const button = bar.querySelector('[data-video="' + name + '"]');
        button.setAttribute("aria-pressed", String(!!result?.[name]));
        button.title = (name === "mic" ? "Microphone" : "Camera") + (result?.[name] ? " on" : " off");
      }
      if (result?.ok && result.phase !== "Closed") timer = setTimeout(request, 1000);
    }
    bar.addEventListener("click", event => {
      const action = event.target.closest("button")?.dataset.video;
      if (action && event.isTrusted && state.enabled) void request(action);
    });
    return { refresh: request, hide };
  }
  globalThis.__VIBINK_VIDEO__ = { create };
})();
