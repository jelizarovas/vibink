import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
import {join} from 'node:path';

export async function runViewportChecks({page,cdp,worker,tool,snapshot,clickShadow,eventually,report,artifacts,findNode}) {
  // Remove Playwright's viewport override so Full can restore the actual browser viewport.
  await cdp.send('Emulation.clearDeviceMetricsOverride');
  await page.waitForTimeout(200);
  const original=await page.evaluate(()=>({width:innerWidth,height:innerHeight,url:location.href}));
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
  await worker.evaluate(tabId=>chrome.debugger.attach({tabId},'1.3'),tabId);
  await press('data-viewport','mobile');
  await eventually(async()=>{const {root}=await cdp.send('DOM.getDocument',{depth:-1,pierce:true});const node=findNode(root,'class','vb-toast');if(!node)return '';const {object}=await cdp.send('DOM.resolveNode',{nodeId:node.nodeId});return (await cdp.send('Runtime.callFunctionOn',{objectId:object.objectId,returnByValue:true,functionDeclaration:'function(){return this.textContent;}'})).result.value;},text=>text.includes('Close DevTools'),'conflicting attachment gets a clear error');
  assert.equal(await page.evaluate(()=>innerWidth),original.width);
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
  }
  await press('data-viewport','mobile');
  await eventually(()=>page.evaluate(()=>innerWidth),width=>width===390,'mobile before explicit close');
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
