import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

export async function runAnnotationCaptureChecks({ page, cdp, tool, snapshot, clickShadow, eventually, report, artifacts }) {
  await page.evaluate(() => {
    const background=document.createElement("div"); background.id="annotation-matrix-fixture";
    background.style.cssText="position:fixed;inset:0;background:white;z-index:100";document.body.append(background);
  });
  const ownerTypes=["pen","highlighter","arrow","rectangle","rounded","circle","ruler","text","ellipse"];
  for(const [index,type] of ownerTypes.entries()) {
    const y=130+index*80;
    await clickShadow(page,cdp,"data-tool","hand");
    const shape=["rectangle","rounded","circle"].includes(type);
    if(type==="ellipse") await page.keyboard.press("Shift+o");
    else await clickShadow(page,cdp,"data-tool",shape?"rectangle":type);
    if(shape) {
      await clickShadow(page,cdp,"data-tool","rectangle");
      await clickShadow(page,cdp,"data-shape",type);
    }
    if(type==="text") {
      await page.mouse.click(200,y);await page.keyboard.type("Owner text label");await page.keyboard.press("Enter");
    } else {
      await page.mouse.move(200,y);await page.mouse.down();await page.mouse.move(350,y+25,{steps:8});await page.mouse.up();
    }
    const committed=await eventually(snapshot,state=>state.browser.annotations.length===index+1 && !state.browser.drawing,`owner ${type} committed`);
    if(type==="text") assert.equal(committed.browser.annotations.at(-1).text,"Owner text label");
    if(type==="ellipse") assert.equal(committed.browser.annotations.at(-1).type,"ellipse");
  }
  await clickShadow(page,cdp,"data-tool","hand");
  const requestId=(await tool("vibink_begin_request")).request.requestId;
  const assistantTypes=["pen","highlighter","arrow","rectangle","ellipse","circle","ruler","text","laser"];
  const annotations=assistantTypes.map((type,index)=>{
    const x=650/1280,y=(130+index*80)/900,x2=800/1280,y2=y+25/900;
    return {type,color:"#fb7185",width:type==="highlighter"?16:5,
      ...(["pen","highlighter"].includes(type)?{points:[{x,y},{x:x2,y:y2}]}:type==="text"?{x,y,text:"Assistant text label",fontSize:18}:{x,y,x2,y2})};
  });
  await tool("vibink_draw",{request_id:requestId,annotations});
  await page.waitForTimeout(800); // Allow authenticated feedback polling and captureVisibleTab quota.
  const capture=async rect=>{
    const result=await tool.raw("vibink_get_view",{rect});
    return {meta:JSON.parse(result.content.find(block=>block.type==="text").text),image:result.content.find(block=>block.type==="image")};
  };
  const full=await capture({x:150/1280,y:100/900,width:850/1280,height:750/900});
  await page.waitForTimeout(550);
  const clipped=await capture({x:280/1280,y:100/900,width:440/1280,height:750/900});
  const proof=await page.evaluate(async ({full,clipped,ownerTypes,assistantTypes})=>{
    const decode=async image=>{
      const bitmap=new Image();bitmap.src=`data:${image.mimeType};base64,${image.data}`;await bitmap.decode();
      const canvas=document.createElement("canvas");canvas.width=bitmap.width;canvas.height=bitmap.height;
      const ctx=canvas.getContext("2d");ctx.drawImage(bitmap,0,0);return {ctx,width:bitmap.width,height:bitmap.height};
    };
    const wide=await decode(full),narrow=await decode(clipped);
    const rows=(types,left,width)=>types.map((type,index)=>{
      const pixels=wide.ctx.getImageData(left,20+index*80,width,60).data;
      let inkPixels=0;for(let i=0;i<pixels.length;i+=4) if(Math.min(pixels[i],pixels[i+1],pixels[i+2])<235) inkPixels++;
      return {type,inkPixels};
    });
    const expected=wide.ctx.getImageData(130,0,440,750).data,actual=narrow.ctx.getImageData(0,0,440,750).data;
    let differentPixels=0;for(let i=0;i<actual.length;i+=4) if([0,1,2].some(channel=>Math.abs(actual[i+channel]-expected[i+channel])>8)) differentPixels++;
    return {full:{width:wide.width,height:wide.height},clipped:{width:narrow.width,height:narrow.height},owner:rows(ownerTypes,25,425),assistant:rows(assistantTypes,475,375),differentPixels};
  },{full:full.image,clipped:clipped.image,ownerTypes,assistantTypes});
  assert.deepEqual(proof.full,{width:850,height:750});assert.deepEqual(proof.clipped,{width:440,height:750});
  for(const source of ["owner","assistant"]) for(const row of proof[source]) assert.ok(row.inkPixels>30,`${source} ${row.type} missing: ${JSON.stringify(proof)}`);
  assert.ok(proof.differentPixels<440*750*.005,`Crop positioning/clipping differs: ${proof.differentPixels}`);
  const bytes=Buffer.from(clipped.image.data,"base64");
  const exported=await tool("vibink_export_capture",{capture_id:clipped.meta.captureId});
  assert.deepEqual(await readFile(exported.path),bytes);
  await writeFile(join(artifacts,"annotation-matrix.png"),Buffer.from(full.image.data,"base64"));
  await writeFile(join(artifacts,"annotation-matrix-clipped.png"),bytes);
  await writeFile(join(artifacts,"annotation-matrix-proof.json"),JSON.stringify(proof,null,2));
  await clickShadow(page,cdp,"data-tool","select");
  await page.mouse.move(150,100);await page.mouse.down();await page.mouse.move(1000,850,{steps:8});await page.mouse.up();
  await eventually(snapshot,state=>Boolean(state.browser.areaSelection) && !state.browser.drawing,"annotated area ready for Snapshot");
  const downloads=[];const onDownload=item=>downloads.push(item);page.on("download",onDownload);
  await page.waitForTimeout(550);
  await clickShadow(page,cdp,"data-area-action","snapshot");
  await eventually(snapshot,state=>state.browser.capture?.id && state.browser.capture.id!==clipped.meta.captureId,"annotated Snapshot held");
  const held=(await tool.raw("vibink_get_state",{include_capture:true})).content.find(block=>block.type==="image");
  assert.deepEqual(Buffer.from(held.data,"base64"),Buffer.from(full.image.data,"base64"),"Snapshot holds every annotation type with the same crop and without selection chrome");
  assert.equal(downloads.length,0);page.off("download",onDownload);
  report.checks.push("Snapshot held the complete annotated matrix for the paired agent, exactly matching native crop bytes, with no automatic download or delegation.");
  report.checks.push("Native images contain owner pen, highlighter, arrow, rectangle, rounded rectangle, circle, ellipse, ruler/readout and text; assistant pen, highlighter, arrow, rectangle, ellipse, circle, ruler/readout, text and laser. Offset crop clips both columns with matching pixels and exact export bytes.");
}
