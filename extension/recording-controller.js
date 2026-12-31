import "./lifecycle.js";
// Runs only in the extension service worker. Never exposes stream IDs to pages.
export function createRecordingController({ assertActivePage, getBridgeSession, viewport }) {
  let owner = null;
  let frameSource = null;
  let generation = 0;
  const { createSerialQueue, sameOwner, validArea } = globalThis.__VIBINK_LIFECYCLE__;
  const serial = createSerialQueue();
  const dispatch = (message) => chrome.runtime.sendMessage({ target: "vibink-recorder", ...message });
  async function close() {
    if (!await chrome.offscreen.hasDocument()) return;
    // Tab switching and GIF cleanup must never tear down a long recording.
    if (chrome.runtime.getContexts) {
      const contexts = await chrome.runtime.getContexts({ contextTypes: ["OFFSCREEN_DOCUMENT"] });
      if (!contexts.some(c => c.documentUrl === chrome.runtime.getURL("recorder.html"))) return;
    }
    await chrome.offscreen.closeDocument();
  }
  function stop(expected = null) {
    if (expected && !sameOwner(owner, expected)) return Promise.resolve();
    generation++; owner = null; frameSource = null; return serial(close);
  }
  async function handle(message, sender) {
    if (message.localOnly && message.action === "cancel") {
      if (owner?.localOnly) await stop({ ...message, tabId: sender.tab?.id });
      return { ok: true };
    }
    const validate = () => assertActivePage(sender, message.pageInstanceId, message.activationEpoch, message.localOnly);
    const current = await validate();
    if (!current.localOnly && !(await getBridgeSession())) throw new Error("Reconnect Vibink first.");
    if (message.action === "cancel") { await stop(current); return { ok: true }; }
    const ticket = generation;
    return serial(async () => {
      if (ticket !== generation) throw new Error("Recording context changed.");
      await validate();
      const [visible] = await chrome.tabs.query({ active: true, windowId: sender.tab.windowId });
      if (visible?.id !== current.tabId) { await close(); owner = null; frameSource = null; throw new Error("Return to the Vibink tab."); }
      if (message.action === "start") {
        if (!validArea(message.rect)) throw new Error("Select an area first.");
        frameSource = null;
        owner = { ...current };
        await close();
        if (await chrome.offscreen.hasDocument()) throw new Error("Stop the screen recording before recording a GIF.");
        const responsive = !current.localOnly && viewport && (await viewport.status(current.tabId)).mode !== "full";
        await chrome.offscreen.createDocument({ url: "recorder.html", reasons: [responsive ? "BLOBS" : "USER_MEDIA"], justification: "Record the owner-selected tab area as a local silent GIF." });
        try {
          const streamId = responsive ? null : await chrome.tabCapture.getMediaStreamId({ targetTabId: current.tabId });
          const firstFrame = responsive ? await viewport.capture(current.tabId,message.rect) : null;
          if(responsive && !firstFrame)throw new Error("Recording viewport changed.");
          await validate();
          if (ticket !== generation) throw new Error("Recording context changed.");
          if(responsive)frameSource={sender,message:{pageInstanceId:message.pageInstanceId,activationEpoch:message.activationEpoch},rect:message.rect,ticket};
          const result = await dispatch({ action: "start", streamId, firstFrame, rect: message.rect, pointer: message.pointer });
          if (!result?.ok || ticket !== generation) throw new Error(result?.error || "Recording context changed.");
          owner = { ...current };
          return result;
        } catch (error) { owner = null; frameSource = null; await close(); throw error; }
      }
      if (!sameOwner(owner, current)) throw new Error("No recording for this page.");
      if (!["pointer", "stop", "status"].includes(message.action)) throw new Error("Unknown recording action.");
      const result = await dispatch({ action: message.action, pointer: message.pointer });
      if (message.action === "stop" || (message.action === "status" && !result?.recording)) {
        // The reply now owns the complete GIF. Release Chrome's one offscreen
        // document so Record can start without switching tabs first.
        frameSource = null;
        await close();
      }
      await validate();
      if (ticket !== generation) throw new Error("Recording context changed.");
      return result;
    });
  }
  async function frame() {
    if(!(await getBridgeSession()))throw new Error("Reconnect Vibink first.");
    const source=frameSource;
    return serial(async()=>{
      if(!source || source!==frameSource || source.ticket!==generation)throw new Error("Recording context changed.");
      const current=await assertActivePage(source.sender,source.message.pageInstanceId,source.message.activationEpoch);
      const [visible]=await chrome.tabs.query({active:true,windowId:source.sender.tab.windowId});
      if(visible?.id!==current.tabId)throw new Error("Return to the Vibink tab.");
      const dataUrl=await viewport.capture(current.tabId,source.rect);
      await assertActivePage(source.sender,source.message.pageInstanceId,source.message.activationEpoch);
      if(source!==frameSource || source.ticket!==generation || !dataUrl)throw new Error("Recording context changed.");
      return {ok:true,dataUrl};
    });
  }
  return { handle, stop, frame };
}
