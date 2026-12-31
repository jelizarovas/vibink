import assert from 'node:assert/strict';
import {join} from 'node:path';

export async function runCopyChecks({page,cdp,tool,snapshot,clickShadow,eventually,report,artifacts,findNode}) {
  async function inspect(fn) {
    const {root}=await cdp.send('DOM.getDocument',{depth:-1,pierce:true});
    const node=findNode(root,'class','vb-copy-picker'); assert.ok(node);
    const {object}=await cdp.send('DOM.resolveNode',{nodeId:node.nodeId});
    const result=await cdp.send('Runtime.callFunctionOn',{objectId:object.objectId,functionDeclaration:fn.toString(),returnByValue:true});
    assert.ok(!result.exceptionDetails,JSON.stringify(result.exceptionDetails));return result.result.value;
  }
  await page.evaluate(()=>{
    const node=document.createElement('h2');node.id='copy-fixture';node.style.cssText='position:fixed;left:40px;top:200px;z-index:2;background:#fff;color:#111';
    node.innerHTML='Welcome <em>aboard</em> today';document.body.append(node);
    window.copyOriginalEm=node.querySelector('em');
  });
  await clickShadow(page,cdp,'data-tool','hand');
  async function request(partial=false) {
    const previous = await snapshot();
    await page.evaluate(partial=>{
      const el=document.querySelector('#copy-fixture'),range=document.createRange();
      if(partial){range.setStart(el.firstChild,0);range.setEnd(el.firstChild,7);}else range.selectNodeContents(el);
      const selection=getSelection();selection.removeAllRanges();selection.addRange(range);
    },partial);
    await clickShadow(page,cdp,'data-action','suggest');
    return eventually(snapshot,s=>Boolean(s.browser.copySelection && s.request?.requestId
      && s.request.requestId !== previous.request?.requestId
      && s.browser.copySelection.id !== previous.browser.copySelection?.id),'copy selection and request');
  }
  async function offer(state,options=['Hello everyone','Step inside']) {
    await tool('vibink_suggest_copy',{request_id:state.request.requestId,selection_id:state.browser.copySelection.id,options});
    await eventually(()=>page.locator('#copy-fixture').textContent(),v=>v.startsWith(options[0]),'live first alternative');
  }
  let state=await request();assert.equal(state.browser.copySelection.text,'Welcome aboard today');
  await assert.rejects(()=>tool('vibink_suggest_copy',{request_id:'stale',selection_id:state.browser.copySelection.id,options:['Wrong request']}));
  await assert.rejects(()=>tool('vibink_suggest_copy',{request_id:state.request.requestId,selection_id:'00000000-0000-4000-8000-000000000000',options:['Wrong selection']}));
  await offer(state);
  const anchored=await inspect(function(){
    const active=this.querySelector('[aria-selected=true]'),r=active.getBoundingClientRect();
    return {x:r.x,y:r.y,height:r.height,background:getComputedStyle(this).backgroundColor,
      duplicateOpacity:getComputedStyle(active.firstChild).opacity,
      neighbors:[...this.querySelectorAll('[role=option]')].filter(x=>x!==active).map(x=>({offset:Number(x.dataset.offset),top:x.getBoundingClientRect().top,bottom:x.getBoundingClientRect().bottom}))};
  });
  const actual=await page.locator('#copy-fixture').evaluate(el=>{const range=document.createRange();range.selectNodeContents(el);const r=range.getBoundingClientRect();return{x:r.x,y:r.y,height:r.height};});
  assert.equal(anchored.x,actual.x);assert.equal(anchored.y,actual.y);assert.equal(anchored.height,actual.height);
  assert.equal(anchored.background,'rgba(0, 0, 0, 0)');assert.equal(anchored.duplicateOpacity,'0');
  for(const row of anchored.neighbors)assert.ok(row.offset<0?row.bottom<actual.y:row.top>actual.y+actual.height,'alternatives sit above/below the actual selected text');
  await inspect(function(){this.querySelector('[role=listbox]').focus();});
  await page.keyboard.press('ArrowDown');assert.equal(await page.locator('#copy-fixture').textContent(),'Step inside');
  const motion=await inspect(function(){return this.getAnimations({subtree:true}).map(a=>({duration:a.effect.getTiming().duration,from:a.effect.getKeyframes()[0].transform}));});
  assert.ok(motion.some(a=>a.duration===220&&/translateY\([1-9]/.test(a.from)),'next alternatives slide up from their prior positions');
  await page.waitForTimeout(240);
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.keyboard.press('ArrowUp');
  assert.equal(await inspect(function(){return this.getAnimations({subtree:true}).length;}),0,'reduced motion changes copy without sliding');
  await page.keyboard.press('ArrowDown');await page.emulateMedia({reducedMotion:'no-preference'});
  const wheel=await inspect(function(){const r=this.querySelector('[role=listbox]').getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2};});
  await page.mouse.move(wheel.x,wheel.y);await page.mouse.wheel(0,-60);
  await eventually(()=>page.locator('#copy-fixture').textContent(),v=>v==='Hello everyone','wheel up previews prior copy');
  await page.waitForTimeout(130);await page.mouse.wheel(0,60);
  await eventually(()=>page.locator('#copy-fixture').textContent(),v=>v==='Step inside','wheel down previews next copy');
  assert.equal(await page.evaluate(()=>document.querySelector('#copy-fixture em')===window.copyOriginalEm),true);
  await page.screenshot({path:join(artifacts,'copy-suggestions.png')});
  assert.equal(await inspect(function(){return this.querySelectorAll('button').length;}),0,'minimal wheel has no extra buttons');
  await clickShadow(page,cdp,'class','vb-copy-wheel');
  state=await eventually(snapshot,s=>s.browser.copyChoice?.status==='chosen','agent receives chosen copy');
  assert.equal(state.browser.copyChoice.text,'Step inside');
  assert.equal(await page.locator('#copy-fixture').textContent(),'Welcome aboard today');
  state=await request(true);assert.equal(state.browser.copySelection.text,'Welcome');
  await offer(state,['Hello','<img src=x onerror=alert(1)>']);
  assert.equal(await page.locator('#copy-fixture').textContent(),'Hello aboard today');
  await inspect(function(){this.querySelector('[role=listbox]').focus();});await page.keyboard.press('ArrowDown');
  assert.equal(await page.locator('#copy-fixture img').count(),0);
  assert.equal(await page.locator('#copy-fixture').textContent(),'<img src=x onerror=alert(1)> aboard today');
  await page.keyboard.press('Escape');assert.equal(await page.locator('#copy-fixture').textContent(),'Welcome aboard today');
  state=await request();await offer(state);
  await page.evaluate(()=>{document.querySelector('#copy-fixture').firstChild.data='App update';});
  await eventually(()=>inspect(function(){return this.hidden;}),v=>v,'page mutation closes preview');
  assert.equal(await page.locator('#copy-fixture').textContent(),'App updateaboard today');
  await page.evaluate(()=>document.querySelector('#copy-fixture').remove());
  report.checks.push('Copy alternatives: authenticated MCP round trip, stale request/selection rejection, native partial selection, live keyboard and wheel cycling, chosen option returned, markup preserved, literal HTML text, Escape restoration and page-mutation conflict verified.');
}
