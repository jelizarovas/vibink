import { encodeGif, indexedPixels, drawPointer } from "./gif.js";

let active = null;
let completed = null;
function stop(discard = false) {
  const current = active;
  active = null;
  if (!current) { if (discard) completed = null; return; }
  clearInterval(current.timer);
  current.stream?.getTracks().forEach((track) => track.stop());
  if(current.video)current.video.srcObject = null;
  if (!discard && current.frames.length >= 2) {
    const bytes = encodeGif(current.canvas.width, current.canvas.height, current.frames);
    let binary = "";
    for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
    completed = { dataUrl: `data:image/gif;base64,${btoa(binary)}`, frames: current.frames.length,
      width: current.canvas.width, height: current.canvas.height, durationMs: current.frames.reduce((sum, frame) => sum + frame.delay, 0),
      cursor: "synthetic pointer from top-level page events", loop: true };
  }
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (message?.target !== "vibink-recorder" || sender.id !== chrome.runtime.id || sender.tab) return false;
  const run = async () => {
    if (message.action === "stop") { stop(message.discard); return { ok: true, recording: false, gif: completed }; }
    if (message.action === "status") return { ok: true, recording: Boolean(active), gif: active ? null : completed };
    if (message.action === "pointer") { if (active) { active.pointer = message.pointer; active.heartbeat = Date.now(); } return { ok: true }; }
    if (message.action !== "start" || active) throw new Error("Recorder is unavailable.");
    completed = null;
    const r = message.rect;
    if (!r || ![r.x, r.y, r.width, r.height].every(Number.isFinite) || r.x < 0 || r.y < 0 || r.width <= 0 || r.height <= 0 || r.x + r.width > 1.001 || r.y + r.height > 1.001) throw new Error("Select an area first.");
    const responsive=Boolean(message.firstFrame);
    const stream = responsive ? null : await navigator.mediaDevices.getUserMedia({ audio: false, video: { mandatory: { chromeMediaSource: "tab", chromeMediaSourceId: message.streamId } } });
    const decode = async dataUrl => createImageBitmap(await (await fetch(dataUrl)).blob());
    let first=null;
    try {
      const video = responsive ? null : document.createElement("video");
      if(video){video.muted = true; video.srcObject = stream; await video.play();}
      if(responsive)first=await decode(message.firstFrame);
      const width = responsive ? first.width : video.videoWidth * r.width, height = responsive ? first.height : video.videoHeight * r.height;
      const scale = Math.min(1, 384 / width, 216 / height);
      const canvas = document.createElement("canvas"); canvas.width = Math.max(1, Math.round(width * scale)); canvas.height = Math.max(1, Math.round(height * scale));
      const context = canvas.getContext("2d", { willReadFrequently: true });
      const current = { stream, video, canvas, frames: [], pointer: message.pointer || null, heartbeat: Date.now(), started: Date.now(), last: Date.now(), timer: null };
      active = current;
      stream?.getVideoTracks()[0].addEventListener("ended", () => stop());
      let pending=false;
      const frame = async () => {
        if (active !== current) return;
        if (Date.now() - current.heartbeat > 1500 || Date.now() - current.started >= 10000 || current.frames.length >= 80) { stop(); return; }
        if(pending)return;
        pending=true;
        let bitmap=null;
        try {
          if(responsive) {
            if(first){bitmap=first;first=null;}
            else {
              const result=await chrome.runtime.sendMessage({type:"VIBINK_RECORDING_FRAME"});
              if(!result?.ok)throw new Error(result?.error || "Recording stopped.");
              bitmap=await decode(result.dataUrl);
            }
            if(active!==current)return;
            if(bitmap.width!==width || bitmap.height!==height)throw new Error("Recording viewport changed.");
            context.drawImage(bitmap,0,0,canvas.width,canvas.height);
          } else context.drawImage(video, r.x * video.videoWidth, r.y * video.videoHeight, width, height, 0, 0, canvas.width, canvas.height);
          const p = current.pointer;
          if (p && Number.isFinite(p.x) && Number.isFinite(p.y) && p.x >= r.x && p.x <= r.x + r.width && p.y >= r.y && p.y <= r.y + r.height) {
            drawPointer(context, (p.x - r.x) / r.width * canvas.width, (p.y - r.y) / r.height * canvas.height);
          }
          const now = Date.now();
          if (current.frames.length) current.frames.at(-1).delay = now - current.last;
          current.last = now;
          current.frames.push({ pixels: indexedPixels(context.getImageData(0, 0, canvas.width, canvas.height).data), delay: 125 });
        } catch { if(active===current)stop(true); }
        finally {bitmap?.close();pending=false;}
      };
      await frame();
      if(active!==current)throw new Error("Could not start recording this area.");
      current.timer = setInterval(frame, 125);
      return { ok: true, recording: true };
    } catch (error) { first?.close();stream?.getTracks().forEach((track) => track.stop()); throw error; }
  };
  run().then(respond, (error) => respond({ ok: false, error: error.message }));
  return true;
});
