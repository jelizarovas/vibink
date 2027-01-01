import { createMixer } from "./video-media.js";

// The service worker authenticates toolbar requests. Only this offscreen
// document owns live tracks and the disk writer, independent of tab focus.
let session = null;

// Only the initiating toolbar can request a frame, after the worker has
// authorized that document. The tab itself records its one visible preview.
function canPreview(s) {
  return s.mixer?.devices().cam && (s.phase === "Paused" || (s.captureTab && s.phase === "Recording"));
}

chrome.runtime.onConnect.addListener(port => {
  if (port.name !== "vibink-camera") return;
  const s = session, sender = port.sender;
  const allowed = () => s && session === s && sender?.id === chrome.runtime.id &&
    sender.frameId === 0 && sender.tab?.id === s.tabId && s.documentId && sender.documentId === s.documentId;
  if (!allowed()) return port.disconnect();
  let closed = false, busy = false;
  port.onDisconnect.addListener(() => { closed = true; });
  port.onMessage.addListener(async () => {
    if (closed || busy || !allowed()) return;
    busy = true;
    try {
      const frame = canPreview(s) ? await s.mixer.preview() : null;
      if (!closed && allowed()) port.postMessage(canPreview(s) ? frame || null : null);
    } catch { port.disconnect(); }
    finally { busy = false; }
  });
});

function status() {
  const s = session;
  if (!s) return { ok: true, phase: "Closed" };
  const ms = s.elapsed + (s.since == null ? 0 : performance.now() - s.since);
  const seconds = Math.floor(ms / 1000);
  const time = [Math.floor(seconds / 60), seconds % 60].map(n => String(n).padStart(2, "0")).join(":");
  return { ok: true, phase: s.phase, time, ...s.mixer?.devices(), captureTab: s.captureTab,
    preview: !!canPreview(s), layout: s.mixer?.cameraPosition(), warning: s.warning };
}

function openDisk(s) {
  const worker = s.worker = new Worker("video-disk.js", { type: "module" });
  return new Promise((resolve, reject) => {
    const fail = () => {
      if (session !== s) return;
      s.failed = true;
      reject(new Error("Storage unavailable"));
      stop(s, "Disk full or unavailable. Check Gallery for a partial recording.");
      if (s.finalizing) finish(s);
    };
    worker.onerror = fail;
    worker.onmessage = ({ data }) => {
      if (session !== s) return;
      if (data.failed) return fail();
      s.offset = data.offset;
      s.pending -= data.size;
      if (data.closed) finish(s, data.indexed);
      resolve();
    };
    worker.postMessage({ open: s.name });
  });
}

function finish(s, indexed) {
  if (session !== s) return;
  s.worker?.terminate();
  session = null;
  const notice = s.error || (indexed ? "Saved in Gallery." : s.offset ? "Saved. Seeking may be limited." : "No video saved.");
  void chrome.runtime.sendMessage({ type: "VIBINK_VIDEO_DONE", tabId: s.tabId, notice }).catch(() => {});
}

function finalize(s) {
  if (session !== s || s.finalizing) return;
  s.finalizing = true;
  s.mixer?.close();
  s.display?.getTracks().forEach(t => t.stop());
  if (!s.worker || s.failed) finish(s);
  else s.worker.postMessage({ close: true, elapsed: s.elapsed });
}

function stop(s, error = "") {
  if (!s || session !== s) return;
  if (error) s.error = error;
  if (s.phase === "Saving") return;
  s.phase = "Saving";
  if (s.since != null) s.elapsed += performance.now() - s.since;
  s.since = null;
  if (s.recorder && s.recorder.state !== "inactive") s.recorder.stop();
  else if (!s.started) finalize(s);
}

async function toggle(s, kind) {
  if (s.changing) return;
  s.changing = true;
  s.warning = "";
  try { await s.mixer.toggle(kind); }
  catch { s.warning = (kind === "cam" ? "Camera" : "Microphone") + " unavailable. Check access in Gallery."; }
  finally { s.changing = false; }
}

async function start(message) {
  const s = session = { tabId: message.tabId, captureTab: !message.chooseScreen,
    phase: "Starting", offset: 0, pending: 0, elapsed: 0,
    name: "Review-" + Date.now() + "-" + crypto.randomUUID() + ".webm" };
  try {
    const display = message.chooseScreen
      ? await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: { ideal: 24, max: 24 }, width: { max: 1920 }, height: { max: 1080 } }, audio: false,
      })
      : await navigator.mediaDevices.getUserMedia({
        video: { mandatory: { chromeMediaSource: "tab", chromeMediaSourceId: message.streamId,
          maxWidth: message.maxWidth, maxHeight: message.maxHeight, maxFrameRate: 24 } }, audio: false,
      });
    if (session !== s) { display.getTracks().forEach(t => t.stop()); return; }
    s.display = display;
    const [track] = display.getVideoTracks();
    track.onended = () => stop(s);
    s.mixer = createMixer(display, () => stop(s, "Processing interrupted. Check Gallery."), { captureTab: s.captureTab });
    if (message.layout) s.mixer.moveCamera(message.layout);
    await s.mixer.resume();
    if (track.readyState === "ended") return stop(s);
    for (const kind of ["mic", "cam"]) {
      if (session !== s) return;
      if (message[kind]) {
        await toggle(s, kind);
        if (s.warning) return stop(s, s.warning);
      }
    }
    if (session !== s) return;
    await openDisk(s);
    if (session !== s || s.finalizing) return;
    const recorder = s.recorder = new MediaRecorder(s.mixer.stream, {
      mimeType: "video/webm;codecs=vp8,opus", videoBitsPerSecond: 4000000, audioBitsPerSecond: 96000,
      videoKeyFrameIntervalDuration: 2000,
    });
    recorder.ondataavailable = ({ data }) => {
      if (!data.size || s.failed || s.finalizing) return;
      s.pending += data.size;
      s.worker.postMessage({ chunk: data });
      if (s.pending > 32 * 1024 * 1024) stop(s, "Disk is too slow. Check Gallery.");
    };
    recorder.onerror = () => stop(s, "Recording interrupted. Check Gallery.");
    recorder.onstop = () => finalize(s);
    recorder.start(1000);
    s.started = true;
    s.since = performance.now();
    s.phase = "Recording";
  } catch (error) {
    stop(s, !s.display && error.name === "NotAllowedError" ? "Screen sharing cancelled." : "Could not start. Check screen and disk access.");
  }
}

async function control(message) {
  const { action, tabId, gallery } = message;
  const s = session;
  if (action === "idle") return { idle: !s };
  if (s && !gallery && s.tabId !== tabId) return { ok: false, error: "A recording is active in another tab." };
  if (s && !gallery && message.documentId) s.documentId = message.documentId;
  if (action === "start") {
    if (s) return { ok: false, error: "A recording is already active." };
    void start(message);
  } else if (s && action === "stop") {
    stop(s);
  } else if (s && ["Recording", "Paused"].includes(s.phase)) {
    if (action === "layout") {
      s.mixer.moveCamera(message.layout);
      return { ok: true, moved: true };
    }
    if (action === "pause") {
      if (s.phase === "Recording") {
        s.recorder.pause();
        s.mixer.setPaused(true);
        s.elapsed += performance.now() - s.since;
        s.since = null;
        s.phase = "Paused";
      } else {
        s.mixer.setPaused(false);
        s.recorder.resume();
        s.since = performance.now();
        s.phase = "Recording";
      }
    }
    if (action === "mic" || action === "cam") await toggle(s, action);
  }
  const result = status();
  if (gallery) result.activeFile = s?.name;
  return result;
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.tab || sender.id !== chrome.runtime.id || message?.type !== "VIBINK_VIDEO_CONTROL") return false;
  control(message).then(respond, () => respond({ ok: false, error: "Recorder unavailable." }));
  return true;
});
