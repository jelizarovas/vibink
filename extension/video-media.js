import "./camera-layout.js";

// Drive composition from actual media frames. requestAnimationFrame is suspended
// in background windows, and a static screen may emit no frames while talking.
export function createMixer(display, onFailure) {
  const screen = display.getVideoTracks()[0];
  const output = new MediaStreamTrackGenerator({ kind: "video" });
  const writer = output.writable.getWriter();
  const canvas = new OffscreenCanvas(2, 2);
  const ctx = canvas.getContext("2d", { alpha: false });
  const audio = new AudioContext();
  const destination = audio.createMediaStreamDestination();
  // Keep a stable audio track even when the mic is disconnected mid-session.
  const silence = audio.createConstantSource();
  silence.offset.value = 0;
  silence.connect(destination);
  silence.start();
  const stream = new MediaStream([output, ...destination.stream.getAudioTracks()]);
  let stopped = false, busy = false, last = -Infinity;
  let background, portrait, mic, cam, source;
  const { layout, box } = globalThis.__VIBINK_CAMERA__;
  let position = layout();
  const thumbnail = new OffscreenCanvas(192, 192);
  async function preview() {
    const frame = portrait;
    if (!frame || stopped) return;
    const w = frame.displayWidth, h = frame.displayHeight, d = Math.min(w, h);
    thumbnail.getContext("2d").drawImage(frame, (w - d) / 2, (h - d) / 2, d, d, 0, 0, 192, 192);
    const image = await thumbnail.convertToBlob({ type: "image/jpeg", quality: .72 });
    if (!cam || stopped || image.size > 65536) return;
    const bytes = new Uint8Array(await image.arrayBuffer());
    return "data:image/jpeg;base64," + btoa(String.fromCharCode(...bytes));
  }

  function paint() {
    const now = performance.now();
    if (stopped || busy || !background || now - last < 30) return;
    const w = background.displayWidth, h = background.displayHeight;
    if (canvas.width === 2) {
      const scale = Math.min(1, 1920 / w, 1080 / h);
      canvas.width = Math.max(2, 2 * Math.floor(w * scale / 2));
      canvas.height = Math.max(2, 2 * Math.floor(h * scale / 2));
    }
    const width = canvas.width, height = canvas.height;
    const fit = Math.min(width / w, height / h);
    ctx.fillStyle = "#100d15";
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(background, (width - w * fit) / 2, (height - h * fit) / 2, w * fit, h * fit);
    if (portrait) {
      const { left: x, top: y, diameter: d } = box(position, width, height);
      const pw = portrait.displayWidth, ph = portrait.displayHeight;
      const side = Math.min(pw, ph);
      ctx.save();
      ctx.beginPath();
      ctx.arc(x + d / 2, y + d / 2, d / 2, 0, Math.PI * 2);
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = 5;
      ctx.stroke();
      ctx.clip();
      ctx.drawImage(portrait, (pw - side) / 2, (ph - side) / 2, side, side, x, y, d, d);
      ctx.restore();
    }
    busy = true;
    last = now;
    writer.write(new VideoFrame(canvas, { timestamp: Math.round(now * 1000) }))
      .catch(() => { if (!stopped) onFailure(); })
      .finally(() => { busy = false; });
  }

  async function consume(track, inset) {
    const reader = new MediaStreamTrackProcessor({ track, maxBufferSize: 1 }).readable.getReader();
    try {
      while (!stopped) {
        const { value, done } = await reader.read();
        if (done) break;
        if (stopped || (inset && cam !== track)) { value.close(); break; }
        if (inset) { portrait?.close(); portrait = value; }
        else { background?.close(); background = value; }
        paint();
      }
    } catch { if (!stopped && (!inset || cam === track)) onFailure(); }
    finally { reader.releaseLock(); }
  }

  function release(kind) {
    if (kind === "mic") {
      source?.disconnect(); source = null;
      mic?.stop(); mic = null;
    } else {
      cam?.stop(); cam = null;
      portrait?.close(); portrait = null;
      if (!stopped) paint();
    }
  }
  async function toggle(kind) {
    if (kind === "mic" ? mic : cam) return release(kind);
    const constraints = kind === "mic" ? { audio: true }
      : { video: { width: 480, height: 360, frameRate: 20 } };
    const device = await navigator.mediaDevices.getUserMedia(constraints);
    const [track] = device.getTracks();
    if (stopped) { track.stop(); return; }
    track.onended = () => release(kind);
    if (kind === "mic") {
      mic = track;
      source = audio.createMediaStreamSource(device);
      source.connect(destination);
    } else {
      cam = track;
      void consume(cam, true);
    }
  }
  void consume(screen, false);
  // Periodic keyframe opportunities for a still screen, or a dropped last frame.
  const tick = setInterval(paint, 500);
  return {
    stream, toggle, preview, resume: () => audio.resume(),
    cameraPosition: () => position,
    moveCamera(next) {
      position = layout(next);
      paint();
    },
    devices: () => ({ mic: !!mic, cam: !!cam }),
    close() {
      stopped = true;
      clearInterval(tick);
      release("mic"); release("cam");
      background?.close();
      display.getTracks().forEach(track => track.stop());
      stream.getTracks().forEach(track => track.stop());
      void audio.close();
    },
  };
}
