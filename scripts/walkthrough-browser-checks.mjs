import assert from "node:assert/strict";
import { readFile, writeFile, unlink } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { parseRecording } from "../bridge/evidence-store.mjs";

export async function runWalkthroughChecks({ page, cdp, tool, snapshot, clickShadow, eventually, report, artifacts, findNode }) {
  async function inspect(attribute, value, fn) {
    const { root } = await cdp.send("DOM.getDocument", { depth: -1, pierce: true });
    const node = findNode(root, attribute, value); assert.ok(node, `Missing ${attribute}=${value}`);
    const { object } = await cdp.send("DOM.resolveNode", { nodeId: node.nodeId });
    const result = await cdp.send("Runtime.callFunctionOn", { objectId: object.objectId, functionDeclaration: fn.toString(), returnByValue: true });
    assert.ok(!result.exceptionDetails, JSON.stringify(result.exceptionDetails)); return result.result.value;
  }
  const iconState = async () => inspect("class", "vb-action-grid vb-walkthrough-controls", function () { return [...this.children].map((button) => {
    const icon = button.querySelector("svg"); const rect = icon?.getBoundingClientRect();
    return { label: button.getAttribute("aria-label"), title: button.title, pressed: button.getAttribute("aria-pressed"),
      ready: button.dataset.ready, width: rect?.width, height: rect?.height, text: button.textContent.trim(),
      path: icon?.innerHTML, color: getComputedStyle(button).backgroundColor };
  }); });
  const idleIcons = await iconState();
  assert.equal(idleIcons.length, 2);
  for (const icon of idleIcons) { assert.equal(icon.width, 24); assert.equal(icon.height, 24); assert.equal(icon.text, ""); assert.ok(icon.label && icon.title); }
  await inspect("data-action", "walkthrough", function () { this.focus(); }); await page.keyboard.press("Enter");
  assert.equal(await inspect("aria-label", "Walkthrough sharing consent", function () { return !this.hidden; }), true);
  await page.keyboard.press("Escape");
  assert.equal(await inspect("aria-label", "Walkthrough sharing consent", function () { return !this.hidden; }), false);
  await assert.rejects(tool("vibink_get_view"), /Walkthrough/);
  await clickShadow(page, cdp, "data-action", "walkthrough");
  await clickShadow(page, cdp, "data-walkthrough", "start");
  await eventually(snapshot, (state) => Boolean(state.browser.walkthrough), "walkthrough consent");
  const sharingIcons = await iconState();
  assert.equal(sharingIcons[0].pressed, "true"); assert.notEqual(sharingIcons[0].path, idleIcons[0].path);
  assert.match(sharingIcons[0].title, /Stop walkthrough/);
  const view = await tool("vibink_get_view");
  assert.equal(view.route, "/");
  report.checks.push("Fresh screenshot retrieved through the real capture API after one walkthrough consent.");
  await page.keyboard.press("~");
  let noArea = await eventually(snapshot, (state) => state.browser.tool === "select", "shortcut selects area tool");
  assert.equal(noArea.browser.walkthrough.recording, false);
  await page.mouse.move(100, 100); await page.mouse.down(); await page.mouse.move(600, 420, { steps: 5 }); await page.mouse.up();
  await eventually(snapshot, (state) => Boolean(state.browser.areaSelection), "recording area selection");
  // A controlled animation and flat background make cropping and pointer pixels observable.
  await page.evaluate(() => {
    const element = document.createElement("div"); element.id = "gif-fixture";
    element.style.cssText = "position:fixed;left:100px;top:100px;width:500px;height:320px;background:rgb(36,73,85);pointer-events:none";
    const square = document.createElement("div"); square.style.cssText = "width:40px;height:40px;background:red";
    element.append(square); document.body.append(element);
    square.animate([{ transform: "translateX(0)" }, { transform: "translateX(400px)" }], { duration: 1000, iterations: Infinity });
  });
  await page.keyboard.press("~");
  await eventually(snapshot, (state) => state.browser.walkthrough?.recording, "tap starts actual tab stream");
  const recordingIcons = await iconState();
  assert.equal(recordingIcons[1].pressed, "true"); assert.match(recordingIcons[1].label, /Stop GIF/);
  assert.notEqual(recordingIcons[1].path, idleIcons[1].path); assert.notEqual(recordingIcons[1].color, idleIcons[1].color);
  await page.screenshot({ path: join(artifacts, "walkthrough-recording.png") });
  await page.mouse.move(300, 260);
  await new Promise((resolve) => setTimeout(resolve, 650));
  await page.mouse.move(420, 300);
  await new Promise((resolve) => setTimeout(resolve, 650));
  await page.keyboard.press("~");
  await eventually(snapshot, (state) => state.browser.walkthrough?.hasRecording && !state.browser.walkthrough.recording, "tap stops GIF");
  const readyIcons = await iconState();
  assert.equal(readyIcons[1].pressed, "false"); assert.equal(readyIcons[1].ready, "true"); assert.match(readyIcons[1].label, /Replace/);
  assert.notEqual(readyIcons[1].path, recordingIcons[1].path);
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
  report.checks.push("Both walkthrough controls render 24px icons with state-specific names/tooltips; sharing, recording and ready states are distinct. Enter/Space activate the controls.");
  if (process.env.VIBINK_LONG_WALKTHROUGH_CHECK === "1") {
    await new Promise((resolve) => setTimeout(resolve, 122000));
    assert.ok((await tool("vibink_get_view")).capturedAt);
    report.checks.push("Fresh view succeeded more than two minutes after the single sharing consent.");
  }
  await clickShadow(page, cdp, "data-action", "walkthrough");
  await eventually(snapshot, (state) => !state.browser.walkthrough, "sharing stopped");
  await assert.rejects(tool("vibink_get_view"), /Walkthrough/);
  report.checks.push("Typing ~ in a field was preserved, and Stop sharing revoked fresh-view access.");
  await page.evaluate(() => { document.querySelector("#gif-fixture")?.remove(); document.querySelector("#typing-fixture")?.remove(); });
}
