import { createMixer } from "./video-media.js";

const ui = Object.fromEntries([...document.querySelectorAll("[id]")].map(el => [el.id, el]));
const tabId = Number(location.hash.slice(1));
const filePattern = /^Review-(\d+)-[a-f0-9-]+\.webm$/;
const sizeLabel = bytes => bytes < 1048576 ? Math.ceil(bytes / 1024) + " KB" : (bytes / 1048576).toFixed(1) + " MB";
const chosen = { mic: false, cam: false };
let session = null, changing = false;
const urls = [];
const notify = message => { ui.notice.textContent = message; };

async function library() {
  const root = await navigator.storage.getDirectory();
  const files = [];
  for await (const [name, handle] of root.entries()) {
    if (!filePattern.test(name) || session?.name === name) continue;
    files.push(await handle.getFile());
  }
  urls.splice(0).forEach(url => URL.revokeObjectURL(url));
  ui.library.replaceChildren();
  for (const file of files.sort((a,b) => b.lastModified - a.lastModified)) {
    const row = document.createElement("article");
    const label = document.createElement("span");
    label.textContent = new Date(Number(file.name.match(filePattern)[1])).toLocaleString();
    const size = document.createElement("small");
    size.textContent = file.size ? sizeLabel(file.size) : "No data written";
    label.append(document.createElement("br"), size);
    const download = document.createElement("a");
    download.textContent = "Download";
    download.download = file.name;
    download.href = URL.createObjectURL(file);
    urls.push(download.href);
    const remove = document.createElement("button");
    remove.textContent = "Delete";
    remove.onclick = async () => {
      if (!confirm("Delete this local recording? Downloaded copies will remain.")) return;
      try { await root.removeEntry(file.name); await library(); }
      catch { notify("Could not delete the local copy."); }
    };
    row.append(label, download, remove);
    ui.library.append(row);
  }
  if (!files.length) ui.library.textContent = "No recordings yet.";
}

function status() {
  const s = session;
  const ms = s ? s.elapsed + (s.since == null ? 0 : performance.now() - s.since) : 0;
  const seconds = Math.floor(ms / 1000);
  const time = [Math.floor(seconds / 60), seconds % 60].map(n => String(n).padStart(2,"0")).join(":");
  return { ok: true, phase: s?.phase || "Ready", time, ...s?.mixer?.devices() };
}

function render() {
  const { time, phase } = status();
  const running = phase === "Recording" || phase === "Paused";
  document.body.toggleAttribute("data-live", running);
  ui.time.textContent = time;
  ui.phase.textContent = phase;
  ui.start.hidden = !!session;
  ui.transport.hidden = !running;
  ui.pause.textContent = phase === "Paused" ? "Resume" : "Pause";
  ui.saved.textContent = session ? sizeLabel(session.offset) + " on disk" : "Local WebM · no time limit";
  const devices = session?.mixer?.devices() || chosen;
  for (const kind of ["mic", "cam"]) {
    ui[kind].disabled = changing || (!!session && !running);
    ui[kind].setAttribute("aria-pressed", String(devices[kind]));
    ui[kind].textContent = (kind === "mic" ? "Mic" : "Camera") + (devices[kind] ? " on" : " off");
  }
}

function openDisk(s) {
  const worker = new Worker("video-disk.js", { type: "module" });
  s.worker = worker;
  return new Promise((resolve, reject) => {
    const fail = () => {
      if (session !== s) return;
      s.failed = true;
      reject(new Error("Storage unavailable"));
      stop(s, "Disk write failed. Check free space and download the partial file.");
      if (s.finalizing) finish(s);
    };
    worker.onerror = fail;
    worker.onmessage = ({ data }) => {
      if (session !== s) return;
      if (data.failed) return fail();
      s.offset = data.offset;
      s.pending -= data.size;
      if (data.closed) finish(s);
      resolve();
    };
    worker.postMessage({ open: s.name });
  });
}

function finish(s) {
  if (session !== s) return;
  s.worker?.terminate();
  session = null;
  chosen.mic = chosen.cam = false;
  render();
  notify(s.error || (s.offset ? "Saved on this device. Download your video below." : "No video saved."));
  void library().catch(() => notify("Could not list local recordings. Reopen Video."));
}

function finalize(s) {
  if (session !== s || s.finalizing) return;
  s.finalizing = true;
  s.mixer?.close();
  s.display?.getTracks().forEach(t => t.stop());
  if (!s.worker || s.failed) finish(s);
  else s.worker.postMessage({ close: true });
}

function stop(s, error = "") {
  if (!s || session !== s) return;
  if (error) s.error = error;
  if (s.phase === "Saving") return;
  s.phase = "Saving";
  if (s.since != null) s.elapsed += performance.now() - s.since;
  s.since = null;
  render();
  if (s.recorder && s.recorder.state !== "inactive") s.recorder.stop();
  else if (!s.started) finalize(s);
}

async function start() {
  if (session) return;
  notify("");
  const s = session = {
    phase: "Starting", offset: 0, pending: 0, elapsed: 0,
    name: "Review-" + Date.now() + "-" + crypto.randomUUID() + ".webm",
  };
  render();
  try {
    s.display = await navigator.mediaDevices.getDisplayMedia({
      video: { frameRate: { ideal: 24, max: 30 } }, audio: false,
    });
    const [track] = s.display.getVideoTracks();
    track.onended = () => stop(s);
    s.mixer = createMixer(s.display, () => stop(s, "Video processing stopped. Check the saved recording."));
    await s.mixer.resume();
    if (track.readyState === "ended") return stop(s);
    for (const kind of ["mic", "cam"]) {
      if (session !== s) return;
      if (chosen[kind]) await s.mixer.toggle(kind);
    }
    if (session !== s) return;
    await openDisk(s);
    if (session !== s || s.finalizing) return;
    const recorder = s.recorder = new MediaRecorder(s.mixer.stream, {
      mimeType: "video/webm;codecs=vp8,opus", videoBitsPerSecond: 4000000, audioBitsPerSecond: 96000,
    });
    recorder.ondataavailable = ({ data }) => {
      if (!data.size || s.failed || s.finalizing) return;
      s.pending += data.size;
      s.worker.postMessage({ chunk: data });
      if (s.pending > 32 * 1024 * 1024) stop(s, "Disk is too slow. Check the saved recording.");
    };
    recorder.onerror = () => stop(s, "Recording interrupted. Check the saved recording.");
    recorder.onstop = () => finalize(s);
    recorder.start(1000);
    s.started = true;
    s.since = performance.now();
    s.phase = "Recording";
    render();
  } catch {
    stop(s, "Could not start. Check screen, device and disk access, or try with devices off.");
  }
}

async function control(action) {
  const s = session;
  if (!s) {
    if (action === "mic" || action === "cam") chosen[action] = !chosen[action];
  } else if (["Recording","Paused"].includes(s.phase)) {
    if (action === "stop") stop(s);
    if (action === "pause") {
      if (s.phase === "Recording") {
        s.recorder.pause();
        s.elapsed += performance.now() - s.since;
        s.since = null;
        s.phase = "Paused";
      } else {
        s.recorder.resume();
        s.since = performance.now();
        s.phase = "Recording";
      }
    }
    if (!changing && (action === "mic" || action === "cam")) {
      changing = true;
      render();
      try { await s.mixer.toggle(action); }
      catch { notify("Device unavailable. Check camera or microphone access."); }
      finally { changing = false; }
    }
  }
  render();
  return status();
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.tab || sender.id !== chrome.runtime.id || message?.type !== "VIBINK_VIDEO_CONTROL"
      || message.tabId !== tabId) return false;
  if (message.action === "status" || !session) { respond(status()); return false; }
  control(message.action).then(respond, () => respond({ ok: false }));
  return true;
});
for (const key of ["mic", "cam", "pause", "stop"]) ui[key].onclick = () => control(key);
ui.start.onclick = start;
addEventListener("beforeunload", event => {
  if (session) { event.preventDefault(); event.returnValue = true; }
});
setInterval(() => { if (session) render(); }, 500);
render();
void library().catch(() => notify("Local storage unavailable. Check your browser profile."));
