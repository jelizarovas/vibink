// Runs only in the extension service worker. Never exposes stream IDs to pages.
export function createRecordingController({ assertActivePage, getBridgeSession }) {
  let owner = null;
  let generation = 0;
  let queue = Promise.resolve();
  const serial = (task) => { const result = queue.then(task); queue = result.catch(() => {}); return result; };
  const dispatch = (message) => chrome.runtime.sendMessage({ target: "vibink-recorder", ...message });
  async function close() { if (await chrome.offscreen.hasDocument()) await chrome.offscreen.closeDocument(); }
  function stop(expected = null) {
    if (expected && (!owner || owner.tabId !== expected.tabId || owner.pageInstanceId !== expected.pageInstanceId || owner.activationEpoch !== expected.activationEpoch)) return Promise.resolve();
    generation++; owner = null; return serial(close);
  }
  async function handle(message, sender) {
    const current = await assertActivePage(sender, message.pageInstanceId, message.activationEpoch);
    if (!(await getBridgeSession())) throw new Error("Reconnect Vibink first.");
    if (message.action === "cancel") { await stop(); return { ok: true }; }
    const ticket = generation;
    return serial(async () => {
      if (ticket !== generation) throw new Error("Recording context changed.");
      const [visible] = await chrome.tabs.query({ active: true, windowId: sender.tab.windowId });
      if (visible?.id !== current.tabId) { await close(); owner = null; throw new Error("Return to the Vibink tab."); }
      if (message.action === "start") {
        owner = { ...current };
        await close();
        await chrome.offscreen.createDocument({ url: "recorder.html", reasons: ["USER_MEDIA"], justification: "Record the owner-selected tab area as a local silent GIF." });
        try {
          const streamId = await chrome.tabCapture.getMediaStreamId({ targetTabId: current.tabId });
          if (ticket !== generation) throw new Error("Recording context changed.");
          const result = await dispatch({ action: "start", streamId, rect: message.rect, pointer: message.pointer });
          if (!result?.ok || ticket !== generation) throw new Error(result?.error || "Recording context changed.");
          owner = { ...current };
          return result;
        } catch (error) { owner = null; await close(); throw error; }
      }
      if (!owner || owner.tabId !== current.tabId || owner.pageInstanceId !== current.pageInstanceId || owner.activationEpoch !== current.activationEpoch) throw new Error("No recording for this page.");
      if (!["pointer", "stop", "status"].includes(message.action)) throw new Error("Unknown recording action.");
      const result = await dispatch({ action: message.action, pointer: message.pointer });
      await assertActivePage(sender, message.pageInstanceId, message.activationEpoch);
      if (ticket !== generation) throw new Error("Recording context changed.");
      return result;
    });
  }
  return { handle, stop };
}
