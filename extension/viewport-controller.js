// Only fixed responsive presets and viewport screenshots; no page-supplied CDP commands.
export const VIEWPORT_PRESETS = Object.freeze({ mobile: { width:390, height:844 }, laptop: { width:1366, height:768 } });
const KEY = "vibink.viewport";

export function createViewportController(api = chrome) {
  let tail = Promise.resolve();
  const serial = task => { const result=tail.then(task); tail=result.catch(()=>{}); return result; };
  const read = async () => (await api.storage.session.get(KEY))[KEY] || null;
  const notify = async (tabId, reason) => {
    try { await api.tabs.sendMessage(tabId,{type:"VIBINK_VIEWPORT_CHANGED",mode:"full",reason}); } catch { /* Navigating/closed tab. */ }
  };
  async function reset(tabId, reason = "") {
    const current=await read();
    if (!current || current.tabId!==tabId) return {ok:true,mode:"full"};
    let cleared=false,detached=false;
    try { await api.debugger.sendCommand({tabId},"Emulation.clearDeviceMetricsOverride"); cleared=true; } catch { /* Detach also removes our emulation. */ }
    try { await api.debugger.detach({tabId}); detached=true; } catch { /* Already detached by Chrome/DevTools. */ }
    if (!cleared && !detached) {
      const targets=await api.debugger.getTargets();
      if (targets.some(target=>target.tabId===tabId && target.attached)) throw new Error("Could not restore Full view. Close the debugging session and retry.");
    }
    await api.storage.session.remove(KEY);
    await notify(tabId,reason);
    return {ok:true,mode:"full"};
  }
  api.debugger.onDetach.addListener(source => {
    void serial(async()=>{
      const current=await read();
      if (current?.tabId!==source.tabId) return;
      await api.storage.session.remove(KEY);
      await notify(source.tabId,"Responsive preview ended. Full view restored; your chat stays connected.");
    });
  });
  return {
    status: tabId => serial(async()=>{const current=await read();return {ok:true,mode:current?.tabId===tabId?current.mode:"full"};}),
    stop: (tabId,reason) => serial(()=>reset(tabId,reason)),
    navigation: (tabId,url) => serial(async()=>{
      const current=await read();
      if (!current || current.tabId!==tabId || !url) return;
      let origin;try { origin=new URL(url).origin; } catch { origin=""; }
      if(origin!==current.origin) await reset(tabId);
    }),
    set: (tabId,mode,natural,validate) => serial(async()=>{
      if(mode!=="full" && !Object.hasOwn(VIEWPORT_PRESETS,mode)) throw new Error("Choose Mobile, Laptop or Full.");
      const owner=await validate();
      let current=await read();
      if(mode==="full") return reset(tabId);
      if(current && current.tabId!==tabId) throw new Error("Finish the existing Vibink preview before changing this tab.");
      if(!current) {
        // Let Chrome arbitrate ownership atomically. getTargets().attached also
        // includes compatible automation clients, not just conflicting DevTools.
        try { await api.debugger.attach({tabId},"1.3"); }
        catch { throw new Error("Chrome could not start responsive preview. Close DevTools or another debugger on this tab and try again."); }
        current={tabId,origin:owner.origin,mode:"full",natural:{width:Math.max(320,Math.min(16000,Number(natural?.width)||1280)),height:Math.max(320,Math.min(16000,Number(natural?.height)||900))}};
        await api.storage.session.set({[KEY]:current});
      }
      try {
        await validate();
        const {width,height}=VIEWPORT_PRESETS[mode];
        // Responsive layout, not UA/touch emulation. mobile:false also works on pages without viewport meta.
        await api.debugger.sendCommand({tabId},"Emulation.setDeviceMetricsOverride",{width,height,deviceScaleFactor:0,mobile:false,scale:Math.min(1,current.natural.width/width,current.natural.height/height)});
        await validate();
        await api.storage.session.set({[KEY]:{...current,mode}});
        return {ok:true,mode,width,height};
      } catch(error) { await reset(tabId);throw error; }
    }),
    capture: (tabId,rect=null) => serial(async()=>{
      const current=await read();
      if(!current || current.tabId!==tabId || current.mode==="full") return null;
      const {cssVisualViewport:viewport}=await api.debugger.sendCommand({tabId},"Page.getLayoutMetrics");
      if(!viewport || viewport.clientWidth<1 || viewport.clientHeight<1) throw new Error("Responsive viewport is not ready. Try the capture again.");
      const clip={x:viewport.pageX,y:viewport.pageY,width:viewport.clientWidth,height:viewport.clientHeight,scale:1};
      if(rect) {
        if(![rect.x,rect.y,rect.width,rect.height].every(Number.isFinite) || rect.x<0 || rect.y<0 || rect.width<=0 || rect.height<=0 || rect.x+rect.width>1.001 || rect.y+rect.height>1.001)throw new Error("Select an area first.");
        clip.x=Math.round(clip.x+rect.x*viewport.clientWidth);clip.y=Math.round(clip.y+rect.y*viewport.clientHeight);
        clip.width=Math.max(1,Math.round(clip.width*rect.width));clip.height=Math.max(1,Math.round(clip.height*rect.height));
        clip.scale=Math.min(1,384/clip.width,216/clip.height);
      }
      const result=await api.debugger.sendCommand({tabId},"Page.captureScreenshot",{format:"png",fromSurface:true,captureBeyondViewport:true,clip});
      return `data:image/png;base64,${result.data}`;
    }),
  };
}
