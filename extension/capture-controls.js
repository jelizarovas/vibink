(() => {
  if (globalThis.__VIBINK_CAPTURE_CONTROLS__) return;
  const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
  function downloadFilename({ hostname = "", pathname = "", capturedAt = Date.now() } = {}) {
    const safePart = value => {
      const text=String(value).normalize("NFKD").replace(/[\u0300-\u036f]/g,"").toLowerCase();
      if (text.length>48 || /\d/.test(text) || /^[a-f-]{12,}$/.test(text) || /(?:token|secret|password|credential|bearer|session|signature|authorization)/i.test(text)) return "";
      if (!/^[a-z]+(?:[-_ ][a-z]+)*$/.test(text) || text.split(/[-_ ]/).some(word=>word.length>16)) return "";
      return text.replace(/[_ ]+/g,"-");
    };
    const labels=String(hostname).toLowerCase().replace(/\.$/,"").split(".");
    const second=labels.at(-2), countryDomain=labels.at(-1)?.length===2 && ["co","com","org","net","gov","ac"].includes(second);
    const domain=labels.length>1 ? labels.at(countryDomain?-3:-2) : "";
    const site=safePart(domain) || "local-app";
    const path=String(pathname).split(/[?#]/,1)[0];
    const segments=path.split("/").filter(Boolean).flatMap(segment=>{
      try { const part=safePart(decodeURIComponent(segment)); return part?[part]:[]; } catch { return []; }
    }).slice(-3);
    const page=segments.join("-") || "page";
    const time=new Date(capturedAt), valid=Number.isFinite(time.getTime())?time:new Date();
    const pad=number=>String(number).padStart(2,"0");
    const stamp=`${valid.getFullYear()}-${pad(valid.getMonth()+1)}-${pad(valid.getDate())}-${pad(valid.getHours())}${pad(valid.getMinutes())}${pad(valid.getSeconds())}`;
    return `${site}-${page.slice(0,72)}-${stamp}.png`;
  }
  function transform(rect, handle, dx, dy, minWidth, minHeight) {
    if (handle === "move") return { ...rect, x: clamp(rect.x + dx, 0, 1 - rect.width), y: clamp(rect.y + dy, 0, 1 - rect.height) };
    let left = rect.x, top = rect.y, right = left + rect.width, bottom = top + rect.height;
    if (handle.includes("w")) left = clamp(left + dx, 0, right - Math.min(minWidth, rect.width));
    if (handle.includes("e")) right = clamp(right + dx, left + Math.min(minWidth, rect.width), 1);
    if (handle.includes("n")) top = clamp(top + dy, 0, bottom - Math.min(minHeight, rect.height));
    if (handle.includes("s")) bottom = clamp(bottom + dy, top + Math.min(minHeight, rect.height), 1);
    return { x: left, y: top, width: right - left, height: bottom - top };
  }
  function create({ shadow, host, state, send, render, publishState, onCommit, isBusy }) {
    const style = document.createElement("style");
    style.textContent = `.vb-capture-editor{position:fixed;z-index:5;pointer-events:none}.vb-capture-editor[hidden]{display:none}
      .vb-capture-editor button{position:absolute;margin:0;border:0;background:transparent;color:#fff;pointer-events:auto;touch-action:none;min-width:0;min-height:0;padding:0}
      .vb-capture-editor [data-handle=move]{inset:0;width:100%;height:100%;cursor:move}
      .vb-capture-editor [data-handle]:not([data-handle=move]){width:44px;height:44px;transform:translate(-50%,-50%)}
      .vb-capture-editor [data-handle]:not([data-handle=move])::after{content:'';display:block;width:10px;height:10px;margin:auto;background:transparent;border:2px solid var(--vb-selection-color,#8b5cf6);box-sizing:border-box}
      .vb-capture-editor button:focus-visible{outline:2px solid var(--vb-selection-color,#8b5cf6);outline-offset:-3px;background:transparent}
      .vb-capture-indicator{position:fixed;z-index:2147483647;pointer-events:none;border:3px solid #fbbf24;box-sizing:border-box;box-shadow:0 0 0 1px #111}
      .vb-capture-indicator[data-done=true]{border-color:#fff;box-shadow:0 0 0 3px #34d399}
      .vb-capture-indicator[hidden]{display:none}`;
    shadow.append(style);
    const editor = document.createElement("div"); editor.className = "vb-capture-editor"; editor.hidden = true;
    editor.setAttribute("role", "group"); editor.setAttribute("aria-label", "Adjust capture area");
    const positions = { move: null, nw:[0,0], n:[50,0], ne:[100,0], e:[100,50], se:[100,100], s:[50,100], sw:[0,100], w:[0,50] };
    let drag = null, captureBusy = false, audio = null, indicatorTimer = null;
    const indicator = document.createElement("div"); indicator.className = "vb-capture-indicator"; indicator.hidden = true;
    indicator.setAttribute("role", "status"); indicator.setAttribute("aria-label", "Taking screenshot");
    shadow.append(editor, indicator);
    function unlockAudio(event) {
      if (!event.isTrusted || !state.enabled) return;
      try { audio ||= new AudioContext(); if (audio.state === "suspended") void audio.resume().catch(() => {}); } catch { /* Visual feedback remains available. */ }
    }
    for (const type of ["click", "pointerup", "keydown"]) shadow.addEventListener(type, unlockAudio, true);
    function shutter() {
      if (audio?.state !== "running") return;
      // Two short noise bursts resemble a mechanical shutter; no media input.
      const buffer = audio.createBuffer(1, Math.ceil(audio.sampleRate * .09), audio.sampleRate);
      const samples = buffer.getChannelData(0);
      for (let i = 0; i < samples.length; i++) { const t = i / audio.sampleRate; samples[i] = (Math.random() * 2 - 1) * (t < .025 ? 1 - t / .025 : t > .045 ? (1 - (t - .045) / .045) * .6 : 0); }
      const source = audio.createBufferSource(), gain = audio.createGain();
      source.buffer = buffer; gain.gain.value = .16; source.connect(gain); gain.connect(audio.destination);
      source.onended = () => { source.disconnect(); gain.disconnect(); }; source.start();
    }
    function position(element, rect) {
      Object.assign(element.style, { left:`${rect.x * innerWidth}px`, top:`${rect.y * innerHeight}px`, width:`${rect.width * innerWidth}px`, height:`${rect.height * innerHeight}px` });
    }
    function refresh() {
      if (drag && (!state.enabled || state.areaSelection !== drag.area)) finish(false);
      editor.hidden = !state.enabled || !state.areaSelection || state.tool !== "select" || isBusy() || captureBusy;
      if (!editor.hidden) position(editor, state.areaSelection.rect);
      if (!state.enabled) indicator.hidden = true;
    }
    function finish(commit) {
      if (!drag) return;
      const ended = drag; drag = null;
      if (ended.button.hasPointerCapture?.(ended.pointerId)) ended.button.releasePointerCapture(ended.pointerId);
      if (state.enabled && state.areaSelection === ended.area) {
        if (!commit) state.areaSelection.rect = ended.rect;
        else onCommit(state.areaSelection.rect);
        state.sequence++; render(); void publishState(true);
      }
    }
    for (const [handle, at] of Object.entries(positions)) {
      const button = document.createElement("button"); button.type = "button"; button.dataset.handle = handle;
      button.setAttribute("aria-label", `${handle === "move" ? "Move capture area" : `Resize capture area ${handle}`} (arrow keys; Shift for larger steps)`);
      button.title = button.getAttribute("aria-label");
      if (at) Object.assign(button.style, { left:`${at[0]}%`, top:`${at[1]}%`, cursor:`${handle}-resize` });
      editor.append(button);
      button.addEventListener("pointerdown", event => {
        if (!event.isTrusted || event.button !== 0 || drag || isBusy() || captureBusy || !state.areaSelection) return;
        event.preventDefault(); event.stopPropagation(); button.focus({ preventScroll:true });
        drag = { button, pointerId:event.pointerId, handle, x:event.clientX, y:event.clientY, rect:{ ...state.areaSelection.rect }, area:state.areaSelection };
        button.setPointerCapture(event.pointerId); state.sequence++; void publishState(true);
      });
      button.addEventListener("pointermove", event => {
        if (!drag || event.pointerId !== drag.pointerId) return;
        event.preventDefault(); event.stopPropagation();
        if (state.areaSelection !== drag.area || !state.enabled) { finish(false); return; }
        state.areaSelection.rect = transform(drag.rect, handle, (event.clientX-drag.x)/innerWidth, (event.clientY-drag.y)/innerHeight, 24/innerWidth, 24/innerHeight);
        render();
      });
      button.addEventListener("pointerup", event => { if (event.pointerId === drag?.pointerId) finish(true); });
      for (const type of ["pointercancel", "lostpointercapture"]) button.addEventListener(type, () => finish(false));
      button.addEventListener("keydown", event => {
        if (!event.isTrusted) return;
        if (event.key === "Escape" && drag) { event.preventDefault(); event.stopPropagation(); finish(false); return; }
        const direction = { ArrowLeft:[-1,0], ArrowRight:[1,0], ArrowUp:[0,-1], ArrowDown:[0,1] }[event.key];
        if (!direction || !state.areaSelection || isBusy() || captureBusy || drag) return;
        event.preventDefault(); event.stopPropagation();
        const step = event.shiftKey ? 10 : 1;
        state.areaSelection.rect = transform(state.areaSelection.rect, handle, direction[0]*step/innerWidth, direction[1]*step/innerHeight, 24/innerWidth, 24/innerHeight);
        onCommit(state.areaSelection.rect); state.sequence++; render(); void publishState(true);
      });
    }
    for (const type of ["pointerdown", "pointermove", "pointerup", "click", "mousedown", "mouseup", "touchstart", "touchend"]) editor.addEventListener(type, event => event.stopPropagation());
    window.addEventListener("blur", () => finish(false));
    async function capture(rect, matches) {
      if (captureBusy || drag) throw new Error("Finish adjusting the area or wait for the current screenshot.");
      const viewport = () => `${innerWidth}:${innerHeight}:${window.scrollX}:${window.scrollY}`;
      const originalViewport = viewport(), contextMatches = matches;
      matches = () => !document.hidden && viewport() === originalViewport && contextMatches();
      if (!matches()) throw new Error("Page or selection changed before capture.");
      captureBusy = true; refresh(); clearTimeout(indicatorTimer);
      position(indicator, rect || { x:0, y:0, width:1, height:1 }); indicator.hidden = false; indicator.dataset.done = "false";
      try {
        await new Promise(resolve => setTimeout(resolve, 180));
        if (!matches()) throw new Error("Page or selection changed before capture.");
        host.setAttribute("data-vibink-snapshot", "");
        let result;
        try {
          render();
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
          if (!matches()) throw new Error("Page or selection changed before capture.");
          result = await send({ type:"VIBINK_CAPTURE", pageInstanceId:state.pageInstanceId, activationEpoch:state.activationEpoch });
        } finally { host.removeAttribute("data-vibink-snapshot"); render(); }
        if (!result.ok) throw new Error(result.error || "Screenshot failed.");
        if (!matches()) throw new Error("Page or selection changed during capture.");
        let dataUrl = result.dataUrl;
        if (rect) {
          const image = new Image(); image.src = dataUrl; await image.decode();
          const output = document.createElement("canvas");
          const x = Math.floor(rect.x*image.naturalWidth), y = Math.floor(rect.y*image.naturalHeight);
          output.width = Math.max(1, Math.min(image.naturalWidth-x, Math.round(rect.width*image.naturalWidth)));
          output.height = Math.max(1, Math.min(image.naturalHeight-y, Math.round(rect.height*image.naturalHeight)));
          output.getContext("2d").drawImage(image,x,y,output.width,output.height,0,0,output.width,output.height);
          dataUrl = output.toDataURL("image/png");
        }
        if (!matches()) throw new Error("Page or selection changed during capture.");
        if (dataUrl.length > 4*1024*1024) throw new Error("Screenshot exceeds the 3 MiB limit. Select a smaller area.");
        indicator.dataset.done = "true";
        try { shutter(); } catch { /* Audio failure must not discard a valid screenshot. */ }
        indicatorTimer = setTimeout(() => { indicator.hidden = true; }, 500);
        return dataUrl;
      } catch (error) { indicator.hidden = true; throw error; }
      finally { captureBusy = false; refresh(); }
    }
    return { refresh, capture, cancel: () => finish(false), get dragging() { return Boolean(drag); } };
  }
  globalThis.__VIBINK_CAPTURE_CONTROLS__ = { create, transform, downloadFilename };
})();
