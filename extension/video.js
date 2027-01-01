const $ = id => document.getElementById(id);
const command = action => chrome.runtime.sendMessage({ type: "VIBINK_VIDEO", action });
const player = $("player");
let root, active, selected, url, worker, timer;
function release() {
  worker?.terminate();
  worker = null;
  player.hidden = true;
  player.onerror = player.onloadedmetadata = null;
  player.pause();
  player.removeAttribute("src");
  player.load();
  $("download").removeAttribute("href");
  if (url) URL.revokeObjectURL(url);
  url = null;
}

function select(file, button) {
  release();
  selected = file.name;
  $("title").textContent = button.firstChild.textContent;
  for (const other of $("list").children) other.setAttribute("aria-current", String(other === button));
  const play = prepared => {
    worker?.terminate();
    worker = null;
    if (url) URL.revokeObjectURL(url);
    url = URL.createObjectURL(prepared || file.slice(0, file.size, "video/webm"));
    player.onloadedmetadata = () => {
      if (player.currentSrc !== url || !player.readyState) return;
      player.hidden = false;
      $("notice").textContent = "";
    };
    player.onerror = () => {
      if (player.currentSrc !== url || !player.error) return;
      player.hidden = true;
      if (prepared) {
        $("notice").textContent = "Opening original recording…";
        play(null);
      } else {
        $("notice").textContent = "Playback unavailable. You can still download the original.";
      }
    };
    player.src = url;
    $("download").href = url;
    $("download").download = file.name;
  };
  $("notice").textContent = "Preparing playback…";
  worker = new Worker("video-disk.js", { type: "module" });
  worker.onmessage = event => {
    if (event.target === worker) play(event.data.playback);
  };
  worker.onerror = event => {
    if (event.target === worker) play(null);
  };
  worker.postMessage({ playback: file });
}

async function list() {
  root ||= await navigator.storage.getDirectory();
  const files = [];
  for await (const [name, handle] of root.entries()) {
    const match = /^Review-(\d+)-[a-f0-9-]+\.webm$/.exec(name);
    if (!match || name === active || handle.kind !== "file") continue;
    const file = await handle.getFile();
    if (file.size) files.push({ file, date: new Date(Number(match[1])) });
  }
  files.sort((a,b) => b.date - a.date);
  $("count").textContent = files.length + " on this device";
  $("library").hidden = !files.length;
  $("list").replaceChildren();
  if (!files.length) {
    release();
    $("notice").textContent = active ? "Your recording will appear here when you stop." : "Choose Record in the Vibink toolbar to get started.";
    return;
  }
  for (const { file, date } of files) {
    const button = document.createElement("button"), size = document.createElement("small");
    size.textContent = (file.size / 1048576).toFixed(1) + " MB";
    button.append(date.toLocaleString(), size);
    button.onclick = () => select(file, button);
    $("list").append(button);
  }
  $("list").firstChild.click();
}

async function update(action = "status") {
  clearTimeout(timer);
  try {
    const result = await command(action);
    if (!result?.ok) throw new Error();
    const live = ["Recording","Paused"].includes(result.phase);
    $("live").hidden = !live;
    $("phase").textContent = live ? result.phase + " · " + result.time : "";
    $("pause").textContent = result.phase === "Paused" ? "Resume" : "Pause";
    const next = result.activeFile || null;
    if (next !== active) {
      const refresh = !next || active === undefined;
      active = next;
      if (refresh) await list();
    }
  } catch { $("notice").textContent = "Gallery unavailable. Reload to try again."; }
  timer = setTimeout(update, active ? 500 : 2000);
}
for (const action of ["pause", "stop"]) $(action).onclick = () => update(action);
$("delete").onclick = async () => {
  if (!selected || !confirm("Delete this recording from Vibink?")) return;
  release();
  try { await root.removeEntry(selected); await list(); }
  catch { $("notice").textContent = "Could not delete this recording."; }
};
for (const button of document.querySelectorAll("[data-device]")) {
  button.onclick = async event => {
    if (!event.isTrusted) return;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ [button.dataset.device]: true });
      stream.getTracks().forEach(track => track.stop());
      $("access").textContent = "Access granted. Turn it on in the toolbar.";
    } catch { $("access").textContent = "Check device permissions in Chrome."; }
  };
}
void update();
