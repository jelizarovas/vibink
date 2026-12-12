import test from 'node:test';
import assert from 'node:assert/strict';
import {createViewportController} from '../extension/viewport-controller.js';

function fixture({attachError=false}={}) {
  const stored={},calls=[];let detached;
  const api={storage:{session:{async get(key){return {[key]:stored[key]};},async set(values){Object.assign(stored,values);},async remove(key){delete stored[key];}}},
    tabs:{async sendMessage(tab,message){calls.push(['notify',tab,message]);}},
    debugger:{onDetach:{addListener(fn){detached=fn;}},async attach(target){calls.push(['attach',target]);if(attachError)throw Error('Already attached');},async detach(target){calls.push(['detach',target]);},async getTargets(){return [];},
      async sendCommand(target,method,params){calls.push([method,target,params]);if(method==='Page.getLayoutMetrics')return {cssVisualViewport:{pageX:0,pageY:240,clientWidth:390,clientHeight:844}};if(method==='Page.captureScreenshot')return {data:'png'};return {};}}};
  return {api,controller:createViewportController(api),calls,stored,detach:()=>detached({tabId:1}),validate:async()=>({origin:'https://example.test'})};
}
test('fixed viewport presets reuse one debugger attachment and Full clears only the owned tab',async()=>{
  const f=fixture();await f.controller.set(1,'mobile',{width:1280,height:900},f.validate);
  await f.controller.set(1,'laptop',{width:390,height:844},f.validate);
  const presets=f.calls.filter(call=>call[0]==='Emulation.setDeviceMetricsOverride');
  assert.equal(presets[0][2].width,390);assert.equal(presets[1][2].width,1366);assert.equal(presets[1][2].scale,1280/1366);
  assert.equal(f.calls.filter(call=>call[0]==='attach').length,1);
  await f.controller.stop(2);assert.equal((await f.controller.status(1)).mode,'laptop');
  await f.controller.stop(1);assert.equal((await f.controller.status(1)).mode,'full');
  assert.ok(f.calls.findIndex(call=>call[0]==='Emulation.clearDeviceMetricsOverride')<f.calls.findIndex(call=>call[0]==='detach'));
});
test('unknown modes, unauthorized pages and conflicting debugger attachment cannot change viewport',async()=>{
  const f=fixture();await assert.rejects(f.controller.set(1,'arbitrary-command',{},f.validate));
  await assert.rejects(f.controller.set(1,'mobile',{},async()=>{throw Error('Inactive page');}));assert.equal(f.calls.length,0);
  const conflict=fixture({attachError:true});await assert.rejects(conflict.controller.set(1,'mobile',{},conflict.validate),/Close DevTools/);
  assert.equal(conflict.calls.some(call=>call[0]==='detach'),false);
});
test('a revoked owner during switching rolls back emulation instead of affecting a successor page',async()=>{
  const f=fixture();let checks=0;
  await assert.rejects(f.controller.set(1,'mobile',{},async()=>{if(++checks===3)throw Error('Owner changed');return {origin:'https://example.test'};}),/Owner changed/);
  assert.equal((await f.controller.status(1)).mode,'full');assert.ok(f.calls.some(call=>call[0]==='detach'));
});
test('same-origin reload retains mode; cross-origin navigation and external detach end it',async()=>{
  const f=fixture();await f.controller.set(1,'mobile',{},f.validate);
  await f.controller.navigation(1,'https://example.test/next');assert.equal((await f.controller.status(1)).mode,'mobile');
  await f.controller.navigation(1,'https://other.test/');assert.equal((await f.controller.status(1)).mode,'full');
  await f.controller.set(1,'laptop',{},f.validate);f.detach();assert.equal((await f.controller.status(1)).mode,'full');
});
test('responsive screenshots use the live scrolled viewport and fixed screenshot commands',async()=>{
  const f=fixture();assert.equal(await f.controller.capture(1),null);
  await f.controller.set(1,'mobile',{},f.validate);assert.equal(await f.controller.capture(2),null);
  assert.equal(await f.controller.capture(1),'data:image/png;base64,png');
  assert.deepEqual(f.calls.find(call=>call[0]==='Page.captureScreenshot')[2].clip,{x:0,y:240,width:390,height:844,scale:1});
});
test('recording frames crop the logical viewport with stable pixel rounding and bounded size',async()=>{
  const f=fixture();await f.controller.set(1,'mobile',{},f.validate);
  await f.controller.capture(1,{x:20/390,y:520/844,width:160/390,height:120/844});
  assert.deepEqual(f.calls.findLast(call=>call[0]==='Page.captureScreenshot')[2].clip,{x:20,y:760,width:160,height:120,scale:1});
  await f.controller.capture(1,{x:0,y:0,width:1,height:1});
  const clip=f.calls.findLast(call=>call[0]==='Page.captureScreenshot')[2].clip;
  assert.ok(clip.width*clip.scale<=384 && clip.height*clip.scale<=216);
  const before=f.calls.length;
  await assert.rejects(f.controller.capture(1,{x:-1,y:0,width:1,height:1}),/Select an area/);
  assert.equal(f.calls.slice(before).some(call=>call[0]==='Page.captureScreenshot'),false);
});

test("storage failure after debugger attach restores the viewport and releases Chrome", async () => {
  const f = fixture();
  f.api.storage.session.set = async () => { throw Error("Storage unavailable"); };
  await assert.rejects(f.controller.set(1, "mobile", {}, f.validate), /Storage unavailable/);
  assert.equal((await f.controller.status(1)).mode, "full");
  assert.equal(f.calls.filter(([action]) => action === "detach").length, 1);
});
