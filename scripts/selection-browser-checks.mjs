import assert from "node:assert/strict";
import { join } from "node:path";

export async function verifySelectionOutline({ page, cdp, findNode, rect, label, artifacts, report, animate = true }) {
  const read = async () => {
    const {root}=await cdp.send("DOM.getDocument",{depth:-1,pierce:true});
    const node=findNode(root,"class","vb-selection-outline");assert.ok(node);
    const {object}=await cdp.send("DOM.resolveNode",{nodeId:node.nodeId});
    const result=await cdp.send("Runtime.callFunctionOn",{objectId:object.objectId,returnByValue:true,arguments:[{value:rect}],functionDeclaration:function (rect) {
      const ratio=this.width/innerWidth,pixels=this.getContext("2d").getImageData(0,0,this.width,this.height).data;
      const left=rect.x*ratio,top=rect.y*ratio,right=(rect.x+rect.width)*ratio,bottom=(rect.y+rect.height)*ratio,tolerance=2*ratio;
      let painted=0,unexpected=0,wrongColor=0,hash=2166136261;
      for(let y=0;y<this.height;y++)for(let x=0;x<this.width;x++) {
        const at=(y*this.width+x)*4,alpha=pixels[at+3];
        hash=Math.imul(hash^alpha,16777619);
        if(!alpha)continue;painted++;
        const alongX=x>=left-tolerance && x<=right+tolerance,alongY=y>=top-tolerance && y<=bottom+tolerance;
        const edge=alongX && alongY && (Math.abs(x-left)<=tolerance || Math.abs(x-right)<=tolerance || Math.abs(y-top)<=tolerance || Math.abs(y-bottom)<=tolerance);
        if(!edge)unexpected++;
        if(alpha>240 && [139,92,246].some((channel,index)=>Math.abs(channel-pixels[at+index])>2))wrongColor++;
      }
      return {painted,unexpected,wrongColor,hash};
    }.toString()});
    assert.ok(!result.exceptionDetails);return result.result.value;
  };
  const initial=await read();assert.ok(initial.painted>50,`${label}: no outline`);
  assert.equal(initial.unexpected,0,`${label}: fill, outside dimming or extra canvas chrome found`);
  assert.equal(initial.wrongColor,0,`${label}: outline must be purple`);
  if(animate) {
    await page.emulateMedia({reducedMotion:"no-preference"});await page.waitForTimeout(150);
    const moving=await read();await page.waitForTimeout(180);
    assert.notEqual((await read()).hash,moving.hash,`${label}: outline should move`);
    await page.emulateMedia({reducedMotion:"reduce"});await page.waitForTimeout(180);
    const still=await read();await page.waitForTimeout(260);
    assert.equal((await read()).hash,still.hash,`${label}: reduced motion keeps outline still`);
    await page.emulateMedia({reducedMotion:"no-preference"});
  }
  await page.screenshot({path:join(artifacts,`selection-purple-${label}.png`)});
  report.checks.push(`${label} selection paints only purple edge pixels, with no interior fill or outside dimming${animate?"; marching outline moves normally and stays still for reduced motion":""}.`);
}
