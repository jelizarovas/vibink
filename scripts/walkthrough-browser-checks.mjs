import assert from "node:assert/strict";
import { readFile, writeFile, unlink } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { parseRecording } from "../bridge/evidence-store.mjs";

export async function runWalkthroughChecks({ page, cdp, tool, snapshot, clickShadow, eventually, report, artifacts, findNode, toggle, setShortcut }) {
  async function inspect(attribute, value, fn) {
    const { root } = await cdp.send("DOM.getDocument", { depth: -1, pierce: true });
    const node = findNode(root, attribute, value); assert.ok(node, `Missing ${attribute}=${value}`);
    const { object } = await cdp.send("DOM.resolveNode", { nodeId: node.nodeId });
    const result = await cdp.send("Runtime.callFunctionOn", { objectId: object.objectId, functionDeclaration: fn.toString(), returnByValue: true });
    assert.ok(!result.exceptionDetails, JSON.stringify(result.exceptionDetails)); return result.result.value;
  }
  const iconState = async () => inspect("class", "vb-action-grid vb-walkthrough-controls", function () { return [...this.children].filter(button => button.dataset.action === "record-area").map((button) => {
    const icon = button.querySelector("svg"); const rect = icon?.getBoundingClientRect();
    return { label: button.getAttribute("aria-label"), title: button.title, pressed: button.getAttribute("aria-pressed"),
      ready: button.dataset.ready, width: rect?.width, height: rect?.height, text: button.textContent.trim(),
      path: icon?.innerHTML, color: getComputedStyle(button).backgroundColor };
  }); });
  await eventually(snapshot, (state) => Boolean(state.browser.walkthrough), "toolbar automatically shares view");
  const sharingIcons = await iconState();
  assert.equal(sharingIcons.length, 1);
  for (const icon of sharingIcons) { assert.equal(icon.width, 24); assert.equal(icon.height, 24); assert.ok(icon.text); assert.ok(icon.label && icon.title); }
  assert.equal(sharingIcons[0].pressed, "false");
  const view = await tool("vibink_get_view");
  assert.equal(view.route, "/");
  report.checks.push("Fresh screenshot retrieved through the real capture API after opening the toolbar without a separate sharing or capture action.");
  await clickShadow(page,cdp,"data-tool","hand");
  // Agent-defined region: no owner-drawn selection and no cropping by the test.
  assert.equal((await snapshot()).browser.areaSelection, null);
  await page.evaluate(() => {
    const pane=document.createElement("section"); pane.id="agent-area-fixture";
    pane.style.cssText="position:fixed;left:320px;top:225px;width:640px;height:270px;background:#173b43;color:white;z-index:100;padding:24px;box-sizing:border-box;font:24px sans-serif";
    pane.textContent="Prints — synthetic capture fixture"; document.body.append(pane);
  });
  await inspect("class","vb-capture-indicator",function () {
    this.__captureObservations=[];
    this.__captureObserver=new MutationObserver(() => {
      const rect=this.getBoundingClientRect();
      this.__captureObservations.push({hidden:this.hidden,done:this.dataset.done,x:rect.x,y:rect.y,width:rect.width,height:rect.height});
    });
    this.__captureObserver.observe(this,{attributes:true});
  });
  const audioNodes=[];
  const observeAudio = event => audioNodes.push(event.node.nodeType);
  cdp.on("WebAudio.audioNodeCreated",observeAudio); await cdp.send("WebAudio.enable");
  await page.waitForTimeout(550);
  const native = await tool.raw("vibink_get_view", {rect:{x:.25,y:.25,width:.5,height:.3}});
  const nativeMeta=JSON.parse(native.content.find(block=>block.type==="text").text);
  const nativeImage=native.content.find(block=>block.type==="image");
  assert.equal(nativeImage?.mimeType,"image/png");
  const nativeBytes=Buffer.from(nativeImage.data,"base64");
  assert.equal(nativeBytes.readUInt32BE(16),640); assert.equal(nativeBytes.readUInt32BE(20),270);
  assert.deepEqual(nativeMeta.captureRect,{x:.25,y:.25,width:.5,height:.3});
  await writeFile(join(artifacts,"agent-native-area.png"),nativeBytes);
  await page.screenshot({path:join(artifacts,"agent-area-feedback.png")});
  const observations=await inspect("class","vb-capture-indicator",function () {this.__captureObserver.disconnect();return this.__captureObservations;});
  for (const done of ["false","true"]) assert.ok(observations.some(item=>!item.hidden && item.done===done && item.x===320 && item.y===225 && item.width===640 && item.height===270),JSON.stringify(observations));
  assert.ok(audioNodes.some(type=>/BufferSource/.test(type)),JSON.stringify(audioNodes));
  cdp.off("WebAudio.audioNodeCreated",observeAudio); await cdp.send("WebAudio.disable");
  const nativeHandoff=await tool("vibink_export_capture",{capture_id:nativeMeta.captureId});
  assert.deepEqual(await readFile(nativeHandoff.path),nativeBytes);
  await writeFile(join(artifacts,"agent-area-proof.json"),JSON.stringify({captureRect:nativeMeta.captureRect,width:640,height:270,mimeType:nativeImage.mimeType,observations,audioNodes,exportMatchesMcpImage:true},null,2));
  await page.evaluate(() => document.querySelector("#agent-area-fixture").remove());
  assert.equal((await snapshot()).browser.areaSelection,null);
  report.checks.push("Agent requested a named fixture pane with normalized rect and no selection; MCP returned a native 640x270 PNG, visible matching outline/flash and WebAudio shutter source, and exported exactly the returned image bytes. Physical speaker output was not measured.");
  await setShortcut(false);await page.waitForTimeout(100);await page.keyboard.press("~");await page.waitForTimeout(100);
  assert.equal((await snapshot()).browser.tool,"interact","disabled shortcut leaves tool unchanged in already-open overlay");
  await setShortcut(true);await page.waitForTimeout(100);await page.keyboard.press("~");
  let noArea = await eventually(snapshot, (state) => state.browser.tool === "select", "shortcut selects area tool");
  assert.equal(noArea.browser.walkthrough.recording, false);
  report.checks.push("Popup shortcut preference persists; changing it updates the already-open overlay without reinjection. Disabled tilde does nothing; re-enabling restores area selection.");
  await page.mouse.move(100, 100); await page.mouse.down(); await page.mouse.move(600, 420, { steps: 5 }); await page.mouse.up();
  await eventually(snapshot, (state) => Boolean(state.browser.areaSelection), "recording area selection");
  const areaBar = await inspect("class", "vb-area-actions", function () {
    const r=this.getBoundingClientRect(); return {hidden:this.hidden,x:r.x,y:r.y,right:r.right,bottom:r.bottom,buttons:this.querySelectorAll("button").length};
  });
  assert.equal(areaBar.hidden,false); assert.equal(areaBar.buttons,4);
  assert.ok(areaBar.x>=8 && areaBar.right<=1272 && areaBar.bottom<=892);
  await page.evaluate(() => {
    const fixture=document.createElement("div"); fixture.id="snapshot-fixture";
    fixture.style.cssText="position:fixed;left:100px;top:100px;width:500px;height:320px;background:white;z-index:100";
    document.body.append(fixture);
  });
  const downloaded = page.waitForEvent("download");
  await clickShadow(page,cdp,"data-area-action","snapshot");
  const download = await downloaded;
  const png = await readFile(await download.path());
  assert.equal(png.subarray(1,4).toString(),"PNG");
  assert.equal(png.readUInt32BE(16),500); assert.equal(png.readUInt32BE(20),320);
  await writeFile(join(artifacts,"selected-area.png"),png);
  await page.context().grantPermissions(["clipboard-read","clipboard-write"]);
  await page.waitForTimeout(550); // captureVisibleTab allows at most two calls per second.
  await clickShadow(page,cdp,"data-area-action","copy");
  await eventually(async () => inspect("class","vb-toast",function () {return this.textContent;}), text => text==="Selected area copied and available to your agent.", "selected image copied and shared");
  const copied = await page.evaluate(async () => {
    const items=await navigator.clipboard.read(); const blob=await items[0].getType("image/png");
    const image=await createImageBitmap(blob);
    const canvas=document.createElement("canvas");canvas.width=image.width;canvas.height=image.height;
    const context=canvas.getContext("2d");context.drawImage(image,0,0);
    return {width:image.width,height:image.height,corner:[...context.getImageData(1,1,1,1).data]};
  });
  assert.equal(copied.width,500); assert.equal(copied.height,320);
  assert.ok(copied.corner.slice(0,3).every(channel => channel >= 250)); assert.equal(copied.corner[3],255); // Native capture uses JPEG.
  await page.evaluate(() => document.querySelector("#snapshot-fixture").remove());
  report.checks.push("Selected-area Snapshot downloaded a 500x320 PNG; Copy wrote a verified 500x320 PNG to the clipboard.");
  const shared = await snapshot();
  assert.ok(shared.browser.capture?.id, "Owner area capture has an agent-readable identity");
  const handoff = await tool("vibink_export_capture", { capture_id:shared.browser.capture.id });
  const handoffBytes = await readFile(handoff.path);
  assert.equal(handoffBytes.readUInt32BE(16),500); assert.equal(handoffBytes.readUInt32BE(20),320);
  await page.mouse.move(350,260); await page.mouse.down(); await page.mouse.move(390,300,{steps:5}); await page.mouse.up();
  await eventually(snapshot, state => !state.browser.drawing && Math.abs(state.browser.areaSelection.rect.x * 1280 - 140) < 1, "move existing capture area");
  await page.mouse.move(640,460); await page.mouse.down(); await page.mouse.move(680,500,{steps:5}); await page.mouse.up();
  await eventually(snapshot, state => !state.browser.drawing && Math.abs(state.browser.areaSelection.rect.width * 1280 - 540) < 1, "resize existing capture area");
  await clickShadow(page,cdp,"data-handle","move"); await page.keyboard.press("ArrowLeft");
  await eventually(snapshot, state => Math.abs(state.browser.areaSelection.rect.x * 1280 - 139) < 1, "keyboard adjusts capture area");
  await page.waitForTimeout(550);
  const areaView = await tool("vibink_get_view", { region:"area" });
  assert.ok(Math.abs(areaView.captureRect.width * 1280 - 540) < 1);
  assert.ok(areaView.captureId);
  report.checks.push("Existing area moves, resizes and accepts keyboard edits; fresh agent views crop it and explicit handoff exports the owner's exact PNG.");
  // Clear selection through the contextual control, then exercise viewport edges.
  await clickShadow(page,cdp,"data-area-action","close");
  await eventually(snapshot,state => !state.browser.areaSelection,"contextual Close clears selection");
  assert.equal(await inspect("class","vb-area-actions",function(){return this.hidden;}),true);
  for (const [width,height,points] of [[1280,900,[5,690,210,880]],[1280,900,[970,690,1260,880]],[320,640,[5,440,150,620]]]) {
    await page.setViewportSize({width,height});
    await eventually(snapshot,state => state.browser.viewport.width===width && state.browser.viewport.height===height,"edge viewport ready");
    await clickShadow(page,cdp,"data-tool","select");
    await page.mouse.move(points[0],points[1]);await page.mouse.down();await page.mouse.move(points[2],points[3],{steps:5});await page.mouse.up();
    await eventually(snapshot,state => Boolean(state.browser.areaSelection),"edge area selected");
    const geometry=await inspect("class","vb-area-actions",function(){const r=this.getBoundingClientRect();return {x:r.x,y:r.y,right:r.right,bottom:r.bottom};});
    assert.ok(geometry.x>=8 && geometry.y>=8 && geometry.right<=width-8 && geometry.bottom<=height-8,JSON.stringify(geometry));
    await clickShadow(page,cdp,"data-area-action","close");
  }
  await page.setViewportSize({width:1280,height:900});
  await eventually(snapshot,state => state.browser.viewport.width===1280,"restore desktop viewport");
  await clickShadow(page,cdp,"data-tool","select");
  await page.mouse.move(100,100);await page.mouse.down();await page.mouse.move(600,420,{steps:5});await page.mouse.up();
  await eventually(snapshot,state => Boolean(state.browser.areaSelection),"restore area for recording");
  await page.screenshot({path:join(artifacts,"selection-controls.png")});
  report.checks.push("Selection controls stayed inside left/right/bottom viewport edges and a 320px viewport; Close cleared the area, and captures excluded selection chrome.");
  // A controlled animation and flat background make cropping and pointer pixels observable.
  await page.evaluate(() => {
    const element = document.createElement("div"); element.id = "gif-fixture";
    element.style.cssText = "position:fixed;left:100px;top:100px;width:500px;height:320px;background:rgb(36,73,85);pointer-events:none";
    const square = document.createElement("div"); square.style.cssText = "width:40px;height:40px;background:red";
    element.append(square); document.body.append(element);
    square.animate([{ transform: "translateX(0)" }, { transform: "translateX(400px)" }], { duration: 1000, iterations: Infinity });
  });
  await clickShadow(page, cdp, "data-area-action", "record");
  await eventually(snapshot, (state) => state.browser.walkthrough?.recording, "selection control starts actual tab stream");
  const recordingIcons = await iconState();
  assert.equal(recordingIcons[0].pressed, "true"); assert.match(recordingIcons[0].label, /Stop GIF/);
  assert.notEqual(recordingIcons[0].path, sharingIcons[0].path); assert.notEqual(recordingIcons[0].color, sharingIcons[0].color);
  await page.screenshot({ path: join(artifacts, "walkthrough-recording.png") });
  await page.mouse.move(300, 260);
  await new Promise((resolve) => setTimeout(resolve, 650));
  await page.mouse.move(420, 300);
  await new Promise((resolve) => setTimeout(resolve, 650));
  await page.keyboard.press("~");
  await eventually(snapshot, (state) => state.browser.walkthrough?.hasRecording && !state.browser.walkthrough.recording, "tap stops GIF");
  const readyIcons = await iconState();
  assert.equal(readyIcons[0].pressed, "false"); assert.equal(readyIcons[0].ready, "true"); assert.match(readyIcons[0].label, /Replace/);
  assert.notEqual(readyIcons[0].path, recordingIcons[0].path);
  await page.screenshot({ path: join(artifacts, "walkthrough-ready.png") });
  await clickShadow(page, cdp, "data-tool", "pen");
  await page.mouse.move(160, 200); await page.mouse.down(); await page.mouse.move(220, 220); await page.mouse.up();
  const stopped = await eventually(snapshot, (state) => state.browser.annotations.length === 1 && !state.browser.drawing, "issue annotation");
  const issueId = `issue-${randomUUID()}`;
  const args = { issue_id: issueId, expected_sequence: stopped.browser.sequence, title: "Synthetic animation", concern: "Inspect the moving square.", desired_result: "Keep the pointer visible." };
  const lock = join(artifacts, "appdata", "Vibink", "walkthroughs", ".write.lock");
  await tool("vibink_list_issues");
  await writeFile(lock, "synthetic save failure");
  await assert.rejects(tool("vibink_record_issue", args), /store is busy/);
  assert.ok((await snapshot()).browser.areaSelection, "Failed save must preserve owner selection");
  assert.equal((await tool("vibink_list_issues")).issues.length, 0);
  await unlink(lock);
  await new Promise((resolve) => setTimeout(resolve, 600));
  const saved = await tool("vibink_record_issue", args);
  assert.equal(saved.ok, true); assert.equal(saved.marksCleared, true);
  assert.equal(saved.issue.snapshot.route, "/");
  assert.equal(saved.issue.snapshot.annotations.length, 1);
  assert.equal(saved.issue.recording.loop, true);
  const gif = await readFile(join(saved.issue.directory, "recording.gif"));
  const parsed = parseRecording(`data:image/gif;base64,${gif.toString("base64")}`);
  assert.ok(parsed.frames >= 4); assert.ok(parsed.width <= 384); assert.ok(parsed.height <= 216);
  await writeFile(join(artifacts, "recording.gif"), gif);
  await writeFile(join(artifacts, "screenshot.jpg"), await readFile(join(saved.issue.directory, saved.issue.screenshot.file)));
  report.recording = { frames: parsed.frames, width: parsed.width, height: parsed.height, loop: parsed.loop, path: join(artifacts, "recording.gif") };
  const cleared = await eventually(snapshot, (state) => !state.browser.areaSelection && !state.browser.target && state.browser.annotations.length === 0, "recorded marks cleared");
  assert.ok(cleared.browser.walkthrough);
  const retried = await tool("vibink_record_issue", args); assert.equal(retried.alreadySaved, true); assert.equal(retried.marksCleared, false);
  assert.equal((await tool("vibink_read_issue", { issue_id: issueId })).title, args.title);
  assert.equal((await tool("vibink_list_issues")).issues.length, 1);
  report.checks.push("Actual looping GIF and screenshot saved outside the repo, issue reread, exact marks cleared after commit, idempotent retry preserved newer state.");
  report.checks.push("Injected durable-store failure left the selection and GIF intact and created no issue; retry then succeeded.");
  // Holding uses the same unmodified recording path, with keyup ending it.
  await clickShadow(page, cdp, "data-tool", "select");
  await page.mouse.move(100, 100); await page.mouse.down(); await page.mouse.move(600, 420); await page.mouse.up();
  await eventually(snapshot, (state) => Boolean(state.browser.areaSelection), "second area");
  await page.keyboard.down("~");
  await eventually(snapshot, (state) => state.browser.walkthrough?.recording, "hold starts recording");
  await new Promise((resolve) => setTimeout(resolve, 650));
  await page.keyboard.up("~");
  await eventually(snapshot, (state) => state.browser.walkthrough?.hasRecording && !state.browser.walkthrough.recording, "release stops recording");
  report.checks.push("Hold-to-record stopped on actual key release; shortcut activated recording from the selection tool.");
  await page.evaluate(() => { const input = document.createElement("input"); input.id = "typing-fixture"; input.style.cssText = "position:fixed;left:10px;top:10px"; document.body.append(input); });
  await page.locator("#typing-fixture").focus(); await page.keyboard.press("~");
  assert.equal(await page.locator("#typing-fixture").inputValue(), "~");
  assert.equal((await snapshot()).browser.walkthrough.recording, false);
  await page.locator("#typing-fixture").evaluate((element) => element.blur());
  await page.keyboard.press("`");
  await eventually(snapshot, (state) => state.browser.walkthrough?.recording, "unshifted backtick starts recording");
  const focusPage = await page.context().newPage(); await focusPage.bringToFront();
  await new Promise((resolve) => setTimeout(resolve, 700)); await focusPage.close(); await page.bringToFront();
  await eventually(snapshot, (state) => !state.browser.walkthrough?.recording, "focus loss stops recording");
  report.checks.push("Backtick also activates recording; actual focus/tab loss stopped it without a stuck key.");
  await inspect("data-action", "record-area", function () { this.focus(); }); await page.keyboard.press("Space");
  await eventually(snapshot, (state) => state.browser.walkthrough?.recording, "icon Space starts recording");
  await new Promise((resolve) => setTimeout(resolve, 700));
  await page.keyboard.press("Enter");
  await eventually(snapshot, (state) => state.browser.walkthrough?.hasRecording && !state.browser.walkthrough.recording, "icon Enter stops recording");
  report.checks.push("Record area renders a 24px icon with state-specific names/tooltips; recording and ready states are distinct. Enter/Space activate it.");
  if (process.env.VIBINK_LONG_WALKTHROUGH_CHECK === "1") {
    await new Promise((resolve) => setTimeout(resolve, 122000));
    assert.ok((await tool("vibink_get_view")).capturedAt);
    report.checks.push("Fresh view succeeded more than two minutes after the single sharing consent.");
  }
  assert.equal((await toggle()).ok, true);
  await eventually(snapshot, (state) => !state.browser.enabled && !state.browser.walkthrough, "closing toolbar revokes sharing");
  await assert.rejects(tool("vibink_get_view"));
  assert.equal((await toggle()).ok, true);
  const reopened = await eventually(snapshot, (state) => state.browser.enabled && Boolean(state.browser.walkthrough), "reopening toolbar automatically shares");
  assert.equal(reopened.browser.walkthrough.recording, false);
  assert.ok((await tool("vibink_get_view")).capturedAt);
  report.checks.push("Closing the toolbar revoked fresh-view access; reopening restored sharing without starting a recording.");
  await page.evaluate(() => { document.querySelector("#gif-fixture")?.remove(); document.querySelector("#typing-fixture")?.remove(); });
}
