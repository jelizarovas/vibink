// Runs only in the extension service worker. Never exposes stream IDs to pages.
export function createRecordingController({ assertActivePage, getBridgeSession, viewport }) {
  let owner = null;
  let frameSource = null;
  let generation = 0;
  let queue = Promise.resolve();
  const serial = (task) => { const result = queue.then(task); queue = result.catch(() => {}); return result; };
  const dispatch = (message) => chrome.runtime.sendMessage({ target: "vibink-recorder", ...message });
  async function close() { if (await chrome.offscreen.hasDocument()) await chrome.offscreen.closeDocument(); }
  function stop(expected = null) {
    if (expected && (!owner || owner.tabId !== expected.tabId || owner.pageInstanceId !== expected.pageInstanceId || owner.activationEpoch !== expected.activationEpoch)) return Promise.resolve();
    generation++; owner = null; frameSource = null; return serial(close);
  }
  async function handle(message, sender) {
    const current = await assertActivePage(sender, message.pageInstanceId, message.activationEpoch);
    if (!(await getBridgeSession())) throw new Error("Reconnect Vibink first.");
    if (message.action === "cancel") { await stop(); return { ok: true }; }
    const ticket = generation;
    return serial(async () => {
      if (ticket !== generation) throw new Error("Recording context changed.");
      const [visible] = await chrome.tabs.query({ active: true, windowId: sender.tab.windowId });
      if (visible?.id !== current.tabId) { await close(); owner = null; frameSource = null; throw new Error("Return to the Vibink tab."); }
      if (message.action === "start") {
        const r=message.rect;
        if(!r || ![r.x,r.y,r.width,r.height].every(Number.isFinite) || r.x<0 || r.y<0 || r.width<=0 || r.height<=0 || r.x+r.width>1.001 || r.y+r.height>1.001)throw new Error("Select an area first.");
        frameSource = null;
        owner = { ...current };
        await close();
        const responsive = viewport && (await viewport.status(current.tabId)).mode !== "full";
        await chrome.offscreen.createDocument({ url: "recorder.html", reasons: [responsive ? "BLOBS" : "USER_MEDIA"], justification: "Record the owner-selected tab area as a local silent GIF." });
        try {
          const streamId = responsive ? null : await chrome.tabCapture.getMediaStreamId({ targetTabId: current.tabId });
          const firstFrame = responsive ? await viewport.capture(current.tabId,message.rect) : null;
          if(responsive && !firstFrame)throw new Error("Recording viewport changed.");
          await assertActivePage(sender,message.pageInstanceId,message.activationEpoch);
          if (ticket !== generation) throw new Error("Recording context changed.");
          if(responsive)frameSource={sender,message:{pageInstanceId:message.pageInstanceId,activationEpoch:message.activationEpoch},rect:message.rect,ticket};
          const result = await dispatch({ action: "start", streamId, firstFrame, rect: message.rect, pointer: message.pointer });
          if (!result?.ok || ticket !== generation) throw new Error(result?.error || "Recording context changed.");
          owner = { ...current };
          return result;
        } catch (error) { owner = null; frameSource = null; await close(); throw error; }
      }
      if (!owner || owner.tabId !== current.tabId || owner.pageInstanceId !== current.pageInstanceId || owner.activationEpoch !== current.activationEpoch) throw new Error("No recording for this page.");
      if (!["pointer", "stop", "status"].includes(message.action)) throw new Error("Unknown recording action.");
      const result = await dispatch({ action: message.action, pointer: message.pointer });
      if(message.action === "stop" || (message.action === "status" && !result?.recording))frameSource=null;
      await assertActivePage(sender, message.pageInstanceId, message.activationEpoch);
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
