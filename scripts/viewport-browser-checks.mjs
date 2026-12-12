import assert from 'node:assert/strict';
import {encodeGif} from '../extension/gif.js';
import {writeFile} from 'node:fs/promises';
import {join} from 'node:path';

export async function runViewportChecks({page,cdp,worker,tool,snapshot,clickShadow,eventually,report,artifacts,findNode}) {
  // Remove Playwright's viewport override so Full can restore the actual browser viewport.
  await cdp.send('Emulation.clearDeviceMetricsOverride');
  await page.waitForTimeout(200);
  const original=await page.evaluate(()=>({width:innerWidth,height:innerHeight,url:location.href}));
  // Exercise code-width transitions and dictionary resets with an independent decoder.
  const pixels = new Uint8Array(384*216);
  let seed = 17;
  for (let i=0; i<pixels.length; i++) {
    seed = (Math.imul(seed,1664525)+1013904223) >>> 0;
    pixels[i] = seed >>> 24;
  }
  const gif = encodeGif(384,216,[{pixels,delay:125},{pixels,delay:125}]);
  const matches = await page.evaluate(async encoded => {
    const data = Uint8Array.from(atob(encoded), c=>c.charCodeAt(0));
    const decoder = new ImageDecoder({data,type:"image/gif"});
    const {image} = await decoder.decode({frameIndex:1});
    const canvas = document.createElement("canvas");
    canvas.width=384;canvas.height=216;
    const ctx = canvas.getContext("2d");
    ctx.drawImage(image,0,0);image.close();decoder.close();
    const rgba=ctx.getImageData(0,0,384,216).data;
    let seed=17;
    for(let i=0;i<rgba.length;i+=4){
      seed=(Math.imul(seed,1664525)+1013904223)>>>0;
      const value=seed>>>24;
      if(rgba[i]!==Math.round((value>>5)*255/7) || rgba[i+1]!==Math.round(((value>>2)&7)*255/7) || rgba[i+2]!== (value&3)*85)return false;
    }
    return true;
  },Buffer.from(gif).toString("base64"));
  assert.ok(matches,"GIF dictionary resets preserve every palette index");
  report.checks.push("Chrome decoded all 82,944 high-entropy GIF pixels exactly.");
  const initial=(await snapshot()).browser;
  await page.evaluate(()=>{globalThis.__VIBINK_RESPONSIVE_STATE__=73;});
  const tabs=await worker.evaluate(()=>chrome.tabs.query({active:true,currentWindow:true}));
  const tabId=tabs[0].id;
  const scaleNow=async()=>{
    const stored=await worker.evaluate(()=>chrome.storage.session.get('vibink.viewport'));
    const mode=stored['vibink.viewport'];
    const size=mode?.mode==='mobile'?{width:390,height:844}:mode?.mode==='laptop'?{width:1366,height:768}:null;
    return size?Math.min(1,mode.natural.width/size.width,mode.natural.height/size.height):1;
  };
  const press=async(attribute,value)=>{
    const scale=await scaleNow();
    const {root}=await cdp.send('DOM.getDocument',{depth:-1,pierce:true});
    const node=findNode(root,attribute,value);assert.ok(node,`Missing ${attribute}=${value}`);
    const {object}=await cdp.send('DOM.resolveNode',{nodeId:node.nodeId});
    const result=await cdp.send('Runtime.callFunctionOn',{objectId:object.objectId,returnByValue:true,functionDeclaration:'function(){const r=this.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};}'});
    await page.mouse.click(result.result.value.x*scale,result.result.value.y*scale);
  };
  report.checks.push(`Responsive fixture debugger targets before preview: ${JSON.stringify(await worker.evaluate(tabId=>chrome.debugger.getTargets().then(targets=>targets.filter(t=>t.tabId===tabId).map(t=>({type:t.type,attached:t.attached}))),tabId))}`);
  // A debugger attachment not owned by the viewport controller must not be displaced.
  await press('data-tool','pen');
  await page.mouse.move(25,300); await page.mouse.down(); await page.mouse.move(120,360,{steps:5}); await page.mouse.up();
  const marked = await eventually(snapshot,s=>s.browser.annotations.length===1 && !s.browser.drawing,'ink before failed preview');
  await worker.evaluate(tabId=>chrome.debugger.attach({tabId},'1.3'),tabId);
  await press('data-viewport','mobile');
  let lastToast='';
  try { await eventually(async()=>{const {root}=await cdp.send('DOM.getDocument',{depth:-1,pierce:true});const node=findNode(root,'class','vb-toast');if(!node)return '';const {object}=await cdp.send('DOM.resolveNode',{nodeId:node.nodeId});lastToast=(await cdp.send('Runtime.callFunctionOn',{objectId:object.objectId,returnByValue:true,functionDeclaration:'function(){return this.textContent;}'})).result.value;return lastToast;},text=>text.includes('Close DevTools'),'conflicting attachment gets a clear error'); } catch(error){throw Error(error.message+'; toast='+lastToast+'; mode='+JSON.stringify(await worker.evaluate(async()=>({stored:await chrome.storage.session.get('vibink.viewport')}))));}
  assert.equal(await page.evaluate(()=>innerWidth),original.width);
  assert.deepEqual((await snapshot()).browser.annotations,marked.browser.annotations);
  assert.equal((await snapshot()).browser.contextRevision,marked.browser.contextRevision);
  assert.equal((await worker.evaluate(()=>chrome.storage.session.get('vibink.viewport')))['vibink.viewport'],undefined);
  assert.ok(await worker.evaluate(tabId=>chrome.debugger.sendCommand({tabId},'Page.getLayoutMetrics'),tabId));
  await worker.evaluate(tabId=>chrome.debugger.detach({tabId}),tabId);
  await page.waitForTimeout(100);
  const inspectImage=async(image,color)=>page.evaluate(async({image,color})=>{
    const img=new Image();img.src=`data:${image.mimeType};base64,${image.data}`;await img.decode();
    const canvas=document.createElement('canvas');canvas.width=img.width;canvas.height=img.height;
    const ctx=canvas.getContext('2d');ctx.drawImage(img,0,0);const pixels=ctx.getImageData(0,0,img.width,img.height).data;
    const rgb=color.match(/\w\w/g).map(part=>parseInt(part,16));let colored=0,left=img.width,right=0,top=img.height,bottom=0;
    for(let y=0;y<img.height;y++)for(let x=0;x<img.width;x++){const at=(y*img.width+x)*4;if(rgb.every((channel,i)=>Math.abs(channel-pixels[at+i])<45)){colored++;left=Math.min(left,x);right=Math.max(right,x);top=Math.min(top,y);bottom=Math.max(bottom,y);}}
    return {width:img.width,height:img.height,colored,left,right,top,bottom};
  },{image,color:color.replace('#','')});
  for(const [mode,width,height] of [['mobile',390,844],['laptop',1366,768],['full',original.width,original.height]]) {
    await press('data-viewport',mode);
    try {await eventually(()=>page.evaluate(()=>({width:innerWidth,height:innerHeight})),size=>size.width===width && size.height===height,`${mode} real layout viewport`);}
    catch(error){throw Error(`${error.message}: expected ${width}x${height}, actual ${JSON.stringify(await page.evaluate(()=>({width:innerWidth,height:innerHeight})))}; mode ${JSON.stringify(await worker.evaluate(()=>chrome.storage.session.get('vibink.viewport')))}`);}
    try { await eventually(snapshot,state=>state.browser.viewport?.width===width && state.browser.viewport?.height===height,`${mode} MCP viewport`); }
    catch(error){const s=await snapshot();throw Error(`${error.message}: ${JSON.stringify({enabled:s.browser.enabled,viewport:s.browser.viewport,pairing:s.bridge.pairingActive})}`);}
    assert.equal(await page.evaluate(()=>matchMedia('(max-width:600px)').matches),mode==='mobile');
    assert.equal(await page.evaluate(()=>globalThis.__VIBINK_RESPONSIVE_STATE__),73);
    assert.equal(page.url(),original.url);
    const state=await snapshot();assert.equal(state.browser.pageInstanceId,initial.pageInstanceId);assert.equal(state.browser.sessionId,initial.sessionId);
    assert.equal(state.browser.annotations.length,0);assert.equal(state.browser.areaSelection,null);
    await press('data-tool','pen');const scale=await scaleNow();
    await page.mouse.move(40*scale,550*scale);await page.mouse.down();await page.mouse.move(140*scale,600*scale,{steps:6});await page.mouse.up();
    const ink=await eventually(snapshot,s=>s.browser.annotations.length===1 && !s.browser.drawing,`${mode} pointer ink`);
    const annotation=ink.browser.annotations[0];
    assert.ok(Math.abs(annotation.points[0].x-40/width)<.01,`${mode}: pointer coordinates match layout`);
    await page.waitForTimeout(650);
    const result=await tool.raw('vibink_get_view',{region:'viewport'});
    const image=result.content.find(item=>item.type==='image'),metrics=await inspectImage(image,annotation.color);
    await writeFile(join(artifacts,`viewport-${mode}-capture.${image.mimeType==='image/png'?'png':'jpg'}`),Buffer.from(image.data,'base64'));
    assert.equal(metrics.width,width);assert.equal(metrics.height,height);assert.ok(metrics.colored>80,`${mode} ink: ${JSON.stringify({color:annotation.color,metrics,annotation})}`);
    await page.waitForTimeout(650);
    const crop=await tool.raw('vibink_get_view',{rect:{x:20/width,y:520/height,width:160/width,height:120/height}});
    const cropped=await inspectImage(crop.content.find(item=>item.type==='image'),annotation.color);
    assert.equal(cropped.width,160);assert.equal(cropped.height,120);assert.ok(cropped.colored>80);
    assert.ok(Math.abs(cropped.left-20)<6 && Math.abs(cropped.top-30)<6,`${mode}: ink aligns inside native crop`);
    await page.waitForTimeout(650);
    // Playwright page.screenshot changes device metrics; use Chrome's visible-tab image instead.
    const visible=await worker.evaluate(()=>chrome.tabs.captureVisibleTab(undefined,{format:'png'}));
    await writeFile(join(artifacts,`viewport-${mode}-toolbar.png`),Buffer.from(visible.split(',')[1],'base64'));
    // A bounded animation with exact color landmarks detects letterbox/scale crop errors.
    await page.evaluate(()=>{
      const fixture=document.createElement('div');fixture.id='responsive-recording-fixture';
      fixture.style.cssText='position:fixed;left:20px;top:520px;width:160px;height:120px;background:rgb(36,73,85);z-index:1000;pointer-events:none';
      const mark=document.createElement('div');mark.style.cssText='position:absolute;left:20px;top:20px;width:20px;height:20px;background:rgb(255,0,0)';
      fixture.append(mark);document.body.append(fixture);
      mark.animate([{transform:'translateX(0)'},{transform:'translateX(90px)'}],{duration:600,iterations:Infinity,direction:'alternate'});
    });
    await press('data-tool','select');
    await page.mouse.move(20*scale,520*scale);await page.mouse.down();await page.mouse.move(180*scale,640*scale,{steps:5});await page.mouse.up();
    await eventually(snapshot,s=>Boolean(s.browser.areaSelection) && !s.browser.drawing,'recording region selected');
    await press('data-area-action','record');
    try { await eventually(snapshot,s=>s.browser.walkthrough?.recording,`${mode} recording starts`); } catch(error){const {root}=await cdp.send('DOM.getDocument',{depth:-1,pierce:true});const node=findNode(root,'class','vb-toast');const {object}=await cdp.send('DOM.resolveNode',{nodeId:node.nodeId});const state=(await snapshot()).browser;throw Error(error.message+'; '+JSON.stringify({area:state.areaSelection?.rect,tool:state.tool,walkthrough:state.walkthrough,offscreen:await worker.evaluate(()=>chrome.offscreen.hasDocument())})+'; '+JSON.stringify((await cdp.send('Runtime.callFunctionOn',{objectId:object.objectId,returnByValue:true,functionDeclaration:'function(){return this.textContent;}'})).result.value));}
    await page.mouse.move(100*scale,610*scale);await page.waitForTimeout(1200);
    await press('data-action','record-area');
    await eventually(snapshot,s=>s.browser.walkthrough?.hasRecording && !s.browser.walkthrough.recording,`${mode} recording completes`);
    const recording=await worker.evaluate(()=>chrome.runtime.sendMessage({target:'vibink-recorder',action:'status'}));
    assert.ok(recording.gif,JSON.stringify(recording));
    await writeFile(join(artifacts,`viewport-${mode}-recording.gif`),Buffer.from(recording.gif.dataUrl.split(',')[1],'base64'));
    const decoded=await page.evaluate(async dataUrl=>{
      const data=new Uint8Array(await (await fetch(dataUrl)).arrayBuffer());
      const decoder=new ImageDecoder({data,type:'image/gif'});await decoder.tracks.ready;
      const frames=[];
      for(let index=0;index<decoder.tracks.selectedTrack.frameCount;index++){
        const {image}=await decoder.decode({frameIndex:index});const canvas=document.createElement('canvas');canvas.width=image.displayWidth;canvas.height=image.displayHeight;
        const ctx=canvas.getContext('2d');ctx.drawImage(image,0,0);image.close();
        const pixels=ctx.getImageData(0,0,canvas.width,canvas.height).data;
        let red=0,redX=0,background=0;
        for(let y=0;y<canvas.height;y++)for(let x=0;x<canvas.width;x++){const i=(y*canvas.width+x)*4;if(pixels[i]>200 && pixels[i+1]<40 && pixels[i+2]<40){red++;redX+=x;}if(Math.abs(pixels[i]-36)<15 && Math.abs(pixels[i+1]-73)<15 && Math.abs(pixels[i+2]-85)<15)background++;}
        frames.push({width:canvas.width,height:canvas.height,red,redX:redX/red,background});
      }
      decoder.close();return frames;
    },recording.gif.dataUrl);
    await writeFile(join(artifacts,`viewport-${mode}-recording-proof.json`),JSON.stringify(decoded,null,2));
    assert.ok(decoded.length>=4,`${mode} animated frames`);
    assert.ok(decoded.every(f=>(mode==='full' ? f.width<=160 && f.height<=120 : f.width===160 && f.height===120) && f.background>f.width*f.height*.8 && f.red>f.width*f.height*.01),`${mode} recording crop: ${JSON.stringify(decoded)}`);
    assert.ok(Math.max(...decoded.map(f=>f.redX))-Math.min(...decoded.map(f=>f.redX))>decoded[0].width*.1,`${mode} animation advances`);
    report.checks.push(`${mode}: decoded ${decoded.length} GIF frames; ${decoded[0].width}x${decoded[0].height} bounded crop contains the animated landmark and selected background.`);
    await page.evaluate(()=>document.querySelector('#responsive-recording-fixture').remove());
  }
  await press('data-viewport','mobile');
  await eventually(()=>page.evaluate(()=>innerWidth),width=>width===390,'mobile before explicit close');
  await press('data-tool','select');
  await page.mouse.move(20,520);await page.mouse.down();await page.mouse.move(180,640,{steps:5});await page.mouse.up();
  await eventually(snapshot,s=>Boolean(s.browser.areaSelection) && !s.browser.drawing,'selection before cancellation');
  await press('data-action','record-area');
  await eventually(snapshot,s=>s.browser.walkthrough?.recording,'responsive recording before switch');
  await press('data-viewport','laptop');
  await eventually(snapshot,s=>s.browser.viewport.width===1366 && !s.browser.walkthrough?.recording && !s.browser.walkthrough?.hasRecording,'mode switch discards recording');
  await eventually(()=>worker.evaluate(()=>chrome.offscreen.hasDocument()),exists=>!exists,'recorder closed after mode switch');
  await press('data-viewport','mobile');
  await eventually(snapshot,s=>s.browser.viewport.width===390,'mobile restored after cancellation check');
  report.checks.push('Switching viewport during responsive recording discarded the GIF, closed the private recorder and retained the same pairing.');
  const beforeReload=(await snapshot()).browser.pageInstanceId;
  await cdp.send('Page.reload',{ignoreCache:true});
  await eventually(snapshot,s=>s.browser.enabled && s.browser.pageInstanceId!==beforeReload && s.browser.viewport.width===390,'mobile survives hard reload with same pairing');
  assert.equal((await snapshot()).browser.sessionId,initial.sessionId);
  await press('data-action','close');
  await eventually(()=>page.evaluate(()=>innerWidth),width=>width===original.width,'Close restores natural viewport');
  assert.equal((await snapshot()).bridge.pairingActive,true);
  report.checks.push('Mobile 390x844, Laptop 1366x768 and Full changed real layout/media queries in the same document and session; pointer ink and native crops align in all modes. Hard reload retained Mobile and pairing; Close restored Full. An existing debugger attachment was rejected without displacement. Chrome-generated detach handling is unit-tested, not an automated real DevTools frontend/Cancel interaction.');
  // The standard suite reopens the toolbar through its existing paired action.
  await worker.evaluate(async tabId=>{await chrome.tabs.sendMessage(tabId,{type:'VIBINK_TOGGLE'});},tabId);
  await eventually(snapshot,state=>state.browser.enabled,'reopen after viewport checks');
  await page.setViewportSize({width:1280,height:900});
}
