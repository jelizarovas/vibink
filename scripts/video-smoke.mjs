// Synthetic-only capture. No real page pixels, camera or microphone.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { cp, mkdir, readFile, writeFile } from "node:fs/promises";
import { startBridge } from "./smoke-bridge.mjs";
import { checkPenHover, checkTouchScroll } from "./pen-browser-checks.mjs";
import { checkArrowAnchors } from "./arrow-browser-checks.mjs";
import { checkStraightInk } from "./straight-ink-browser-checks.mjs";
import { once } from "node:events";
import { createServer } from "node:http";

const modules = process.env.VIBINK_PLAYWRIGHT_MODULES || join(process.env.USERPROFILE, ".cache", "codex-runtimes", "codex-primary-runtime", "dependencies", "node", "node_modules");
const { chromium } = createRequire(join(modules, "package.json"))("playwright");
const inkOnly = process.argv.includes("--ink-only");
const dir = resolve(".validation", "video-" + Date.now());
await mkdir(dir, { recursive: true });
const tabCamera = process.argv.includes("--tab-camera");
const extension = tabCamera ? join(dir, "fixture") : resolve("extension");
if (tabCamera) {
  // Chromium's fake device flag also replaces tab capture. Instead keep
  // real tab capture and supply synthetic devices in an isolated test copy.
  await cp(resolve("extension"), extension, {recursive:true});
  const path = join(extension, "video-engine.js");
  await writeFile(path, `
    const getMedia = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async constraints => {
      if (constraints.video?.mandatory?.chromeMediaSource === "tab") return getMedia(constraints);
      if (constraints.audio) return new AudioContext().createMediaStreamDestination().stream;
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 320;
      const ctx = canvas.getContext("2d");
      let n = 0;
      setInterval(() => {
        ctx.fillStyle = n++ % 2 ? "#00cc44" : "#00ff44";
        ctx.fillRect(0,0,320,320);
      }, 80);
      return canvas.captureStream(12);
    };
  ` + await readFile(path,"utf8"));
}
const server = createServer((req,res) => {
  res.setHeader("content-type","text/html");
  res.end('<style>body{height:3200px;margin:0} main{margin:240px;width:420px;height:180px;overflow:auto;background:#eee} article{height:900px}</style><main><article>Fixture</article></main>');
});
server.listen(0,"127.0.0.1");
await once(server, "listening");
let browser, bridge;
try {
  browser = await chromium.launchPersistentContext(join(dir, "profile"), {
    executablePath: process.env.VIBINK_CHROMIUM_EXECUTABLE, headless: true, channel: "chromium",
    args: [...(inkOnly || tabCamera ? [] : ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"]), "--enable-unsafe-extension-debugging","--disable-extensions-except="+extension, "--load-extension="+extension],
  });
  const isVibink = worker => worker.url().endsWith("/background.js");
  const worker = browser.serviceWorkers().find(isVibink) || await browser.waitForEvent("serviceworker", isVibink);
  const local = process.argv.includes("--local");
  const tool = local ? null : (await startBridge(new URL(worker.url()).hostname, resolve("."), dir, child => { bridge = child; })).tool;
  const url = worker.url().replace(/background\.js$/, "video.html");
  const errors = [];
  browser.on("weberror", e => errors.push(String(e.error())));
  const page = await browser.newPage();
  await page.goto("http://127.0.0.1:" + server.address().port);
  await page.bringToFront();
  const popup = await browser.newPage();
  await popup.goto(url.replace("video.html", "popup.html"));
  // Use a persistent extension page for inspection. Chrome can suspend or
  // restart its MV3 worker independently of the recording.
  await page.bringToFront();
  const tab = await popup.evaluate(async () => (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0].id);
  if (!local) {
    await popup.bringToFront();
    const info = await tool("vibink_connection_info");
    await popup.locator("#connection-string").fill(info.connectionString);
    await popup.getByRole("button", { name:"Connect", exact:true }).click();
    await popup.locator("#status-label[aria-label=Connected]").waitFor({state:"attached"});
  } else {
    await popup.locator("#open-local").waitFor();
    await popup.evaluate(() => {
      globalThis.sharedRequests = [];
      chrome.runtime.onMessage.addListener(m => {
        if (["VIBINK_BRIDGE_REQUEST", "VIBINK_STATE_CHANGED"].includes(m.type)) sharedRequests.push(m.type);
      });
    });
  }
  await page.bringToFront();
  if (local) {
    const cdp = await browser.browser().newBrowserCDPSession();
    const {targetInfos} = await cdp.send("Target.getTargets", {filter:[{ type: "tab", exclude: false }]});
    const target = targetInfos.find(info => info.url === page.url());
    await cdp.send("Extensions.triggerAction", {id: new URL(worker.url()).hostname, targetId: target.targetId});
    await page.bringToFront();
  }
  const activated = await popup.evaluate(local => chrome.runtime.sendMessage({ type: local ? "VIBINK_OPEN_LOCAL" : "VIBINK_TOGGLE_ACTIVE" }), local);
  assert.ok(activated.ok, activated.error);
  const inspect = (selector, prop = "rect") => popup.evaluate(async ({tab,selector,prop}) => {
    const [result] = await chrome.scripting.executeScript({ target: {tabId: tab}, args: [selector,prop],
      func: (sel, key) => {
        const host = document.querySelector("[data-vibink]");
        const node = chrome.dom.openOrClosedShadowRoot(host).querySelector(sel);
        if (key === "rect") return node.getBoundingClientRect().toJSON();
        if (key === "width") return node.naturalWidth;
        if (key === "color") return getComputedStyle(node).backgroundColor;
        if (Array.isArray(key)) {
          const ctx = node.getContext("2d");
          return key.map(([x, y]) => ctx.getImageData(x - 1, y - 1, 3, 3).data.some((v, i) => i % 4 === 3 && v > 0));
        }
        if (key === "text") return node.textContent;
        if (key === "ink") {
          const ctx = node.getContext("2d");
          // Sample the same stroke inside the panel and beyond its left edge.
          return [350, 200].map(x => [310, 260, 210].map(y => ctx.getImageData(x,y,1,1).data[3]));
        }
        return node.getAttribute(key);
      } });
    return result.result;
  }, {tab,selector,prop});
  const click = async action => {
    const box = await inspect('[data-video="' + action + '"]');
    assert.ok(box.width && box.height, action);
    await page.mouse.click(box.x + box.width/2, box.y + box.height/2);
  };
  const ink = async () => {
    const [inside, outside] = await inspect(".vb-canvas", "ink");
    assert.deepEqual(outside, inside, "ink crosses the scroll panel boundary intact");
    return inside;
  };
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  async function phase(expected) {
    for (let i = 0; i < 120; i++) {
      if (await inspect(".vb-video","data-phase") === expected) return;
      await wait(100);
    }
    assert.fail("Expected " + expected + ", got " + await inspect(".vb-video","data-phase") + " " + await inspect(".vb-toast","text") + " " + errors);
  }
  async function holdRecord(chooseScreen = false) {
    const button = await inspect("[data-video=start]");
    if (chooseScreen) await page.keyboard.down("Shift");
    await page.mouse.move(button.x + 20, button.y + 26);
    await page.mouse.down();
    await wait(650);
    await page.mouse.up();
    if (chooseScreen) await page.keyboard.up("Shift");
    await phase("Recording");
  }
  async function checkInk() {
    if (local) await checkTouchScroll(page, inspect);
    if (local) await checkStraightInk(page, inspect);
    for (const [key, tool] of Object.entries({
      a: "pen", s: "highlighter", d: "eraser", f: "ruler", g: "text",
      z: "arrow", x: "rectangle", c: "hand", v: "select",
    })) {
      const selector = '[data-tool="' + tool + '"]';
      assert.equal(await inspect(selector, "aria-keyshortcuts"), key.toUpperCase());
      await page.keyboard.press(key);
      assert.equal(await inspect(selector, "aria-pressed"), "true", key + " selects " + tool);
    }
    await page.keyboard.press("a");
    await page.keyboard.press("a");
    assert.equal(await inspect('[data-tool="pen"]', "aria-expanded"), "true");
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("=");
    await page.keyboard.press("Escape");
    await page.mouse.move(390,310);
    await page.mouse.down(); await page.mouse.move(170,310,{steps:16}); await page.mouse.up();
    assert.deepEqual(await ink(), [255,0,0]);
    await page.locator("main").evaluate(node => node.scrollTop = 100);
    await wait(150);
    assert.deepEqual(await ink(), [0,0,255], "ink follows its anchor above the panel");
    await page.locator("main").evaluate(node => node.scrollTop = 50);
    await wait(150);
    assert.deepEqual(await ink(), [0,255,0]);
    await page.evaluate(() => scrollTo(0,50));
    await wait(150);
    assert.deepEqual(await ink(), [0,0,255]);
    await page.keyboard.press("d");
    await page.mouse.click(200,210); // Erase from the part drawn outside the panel.
    assert.deepEqual(await ink(), [0,0,0]);
    await page.keyboard.press("Control+z");
    assert.deepEqual(await ink(), [0,0,255]);
    await page.keyboard.down("d");
    await wait(150);
    assert.equal(await inspect("[data-tool=eraser] .vb-eraser-slot","data-holding"), "true");
    await page.keyboard.up("d");
    await wait(450);
    assert.deepEqual(await ink(), [0,0,255]);
    await page.keyboard.down("d"); await wait(610); await page.keyboard.up("d");
    assert.deepEqual(await ink(), [0,0,0]);
    await page.evaluate(() => scrollTo(0,0));
    await wait(150);
    await page.keyboard.press("Control+z");
    assert.deepEqual(await ink(), [0,255,0]);
    console.log("PASS keyboard, scroll anchoring, eraser undo and hold cancellation");
    if (local) {
      await page.keyboard.down("r");
      await page.keyboard.press("Escape");
      await wait(600);
      await page.keyboard.up("r");
      assert.equal(await inspect(".vb-video","data-phase"), "Closed");
      assert.equal(await inspect("[data-tool=select]","aria-pressed"), "false");
      await click("start");
      assert.equal(await inspect("[data-tool=select]","aria-pressed"), "true");
      await page.keyboard.press("c");
      await page.keyboard.press("r");
      assert.equal(await inspect("[data-tool=select]","aria-pressed"), "true");
      await page.mouse.move(280, 280);
      await page.mouse.down();
      await page.mouse.move(520, 370, {steps: 8});
      await page.mouse.up();
      const gifButton = await inspect('[data-action="record-area"]');
      await page.mouse.click(gifButton.x+10, gifButton.y+10);
      await wait(1800);
      assert.equal(await inspect('[data-action="record-area"]', "aria-pressed"), "true", await inspect(".vb-toast", "text"));
      await page.mouse.click(gifButton.x+10, gifButton.y+10);
      await wait(1000);
      const selector = '[data-action="record-area"]';
      assert.equal(await inspect(selector, "data-ready"), "true", await inspect(".vb-toast", "text"));
      const box = await inspect(selector);
      const saving = page.waitForEvent("download", {timeout: 5000});
      await page.mouse.click(box.x + box.width/2, box.y + box.height/2);
      const download = await saving;
      assert.match(download.suggestedFilename(), /\.gif$/);
      await download.saveAs(join(dir, "area.gif"));
      console.log("PASS unpaired GIF capture and download");
      await page.keyboard.down("r");
      await wait(650);
      await page.keyboard.up("r");
      await phase("Recording");
      await page.keyboard.press("r");
      await phase("Paused");
      await page.keyboard.press("r");
      await phase("Recording");
      await wait(1300);
      await click("stop");
      await phase("Closed");
      await holdRecord();
      await wait(1300);
      await click("stop");
      await phase("Closed");
      const opening = browser.waitForEvent("page", { timeout: 6000 });
      await click("open");
      const saved = await opening;
      await saved.waitForURL(url);
      await saved.locator("#download[href]").waitFor({ timeout: 8000 });
      assert.equal(await saved.locator("#list button").count(), 2);
      await saved.waitForFunction(() => {
        const player = document.querySelector("#player");
        return player?.videoWidth > 0 && Number.isFinite(player.duration) && player.duration > 0;
      }, null, { timeout: 6000 });
      await saved.close();
      await page.bringToFront();
      console.log("PASS active tab recording from hold-R and held Record");
      await checkArrowAnchors(page, inspect);
      await checkPenHover(page, inspect);
    }
  }
  async function checkVideo() {
    async function checkSavedDevices(expected) {
      const saved = await popup.evaluate(() => chrome.storage.local.get(["vibink.video.cam", "vibink.video.mic"]));
      assert.deepEqual(saved, { "vibink.video.cam": expected, "vibink.video.mic": expected });
    }
    if (tabCamera) await page.evaluate(() => document.body.style.background = "#101020");
    async function startWithPreview() {
      await holdRecord(!tabCamera);
      if (!tabCamera) {
        await wait(1800);
        assert.equal((await inspect(".vb-camera-preview")).height, 0);
        await click("pause");
        await phase("Paused");
      }
      for (let n = 0; n < 60 && !await inspect(".vb-camera-preview","width"); n++) await wait(100);
    }
    const pages = browser.pages().length;
    const size = await inspect(".vb-toolbar");
    await page.screenshot({path:join(dir,"idle.png")});
    await click("settings");
    await page.screenshot({path:join(dir,"menu.png")});
    await click("mic");
    await click("cam");
    assert.equal(await inspect("[data-video=cam]", "aria-pressed"), "true");
    await startWithPreview();
    await wait(2200);
    assert.equal(browser.pages().length, pages);
    assert.ok(await inspect(".vb-camera-preview","width"));
    assert.ok((await inspect(".vb-camera-preview")).height);
    await page.screenshot({path:join(dir,"recording.png")});
    const bubble = () => inspect(".vb-camera-preview");
    const initial = await bubble();
    const center = b => [b.x + b.width / 2, b.y + b.height / 2];
    await page.keyboard.press("a");
    await page.mouse.move(...center(initial));
    await page.mouse.down();
    await page.mouse.move(300, 230, {steps: 10});
    await page.mouse.up();
    const moved = await bubble();
    assert.ok(center(moved).every((v, i) => Math.abs(v - [300, 230][i]) < 2), JSON.stringify(moved));
    assert.deepEqual(await inspect(".vb-canvas", [[300,230]]), [false]);
    await page.keyboard.press("[");
    assert.ok((await bubble()).width < initial.width);
    await page.keyboard.press("0");
    assert.deepEqual(await bubble(), initial);
    await page.keyboard.press("c");
    await page.evaluate(() => document.body.append(document.createElement("input")));
    await page.locator("input").focus();
    await page.keyboard.press("]");
    await page.keyboard.press("r");
    assert.equal(await page.locator("input").inputValue(), "]r");
    assert.equal(await inspect(".vb-video","data-phase"), tabCamera ? "Recording" : "Paused");
    assert.deepEqual(await bubble(), initial);
    await page.locator("input").evaluate(el => el.remove());
    assert.equal((await inspect(".vb-toolbar")).height, size.height);
    if (tabCamera) await click("pause");
    await phase("Paused");
    await page.screenshot({path:join(dir,"paused.png")});
    await page.keyboard.press("]");
    assert.ok((await bubble()).width > initial.width);
    const large = await bubble();
    const cdp = await page.context().newCDPSession(page);
    const touch = (type, ...touchPoints) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints });
    const [x, y] = center(large);
    await touch("touchStart", { x, y });
    await touch("touchMove", { x: 500, y: 400 });
    await touch("touchEnd");
    assert.ok(Math.abs(center(await bubble())[0] - 500) < 2, "finger moves bubble");
    const pen = (type, x, y, buttons) => cdp.send("Input.dispatchMouseEvent", {
      type, x, y, pointerType: "pen", button: "left", buttons, force: buttons ? .5 : 0,
    });
    await pen("mousePressed", 500, 400, 1);
    await pen("mouseMoved", 330, 340, 1);
    await pen("mouseReleased", 330, 340, 0);
    assert.ok(Math.abs(center(await bubble())[0] - 330) < 2, "stylus moves bubble");
    await cdp.detach();
    await page.mouse.move(...center(await bubble()));
    await page.mouse.down();
    await page.mouse.move(1, 1, {steps: 6});
    await page.mouse.up();
    const corner = await bubble();
    assert.ok(corner.x > 0 && corner.x < 20 && corner.y > 0 && corner.y < 20);
    await wait(900);
    await click("pause");
    await phase("Recording");
    await wait(2200);
    await click("stop");
    await phase("Closed");
    await checkSavedDevices(true);
    console.log("PASS inline recording, live camera, pause and resume", dir);
    const pending = browser.waitForEvent("page", {timeout:6000});
    await click("open");
    const gallery = await pending;
    await gallery.waitForURL(url);
    await gallery.locator("#download[href]").waitFor({timeout:8000});
    async function save(view, filename) {
      const download = view.waitForEvent("download");
      await view.locator("#download").click();
      await (await download).saveAs(join(dir,filename));
    }
    assert.equal(await gallery.locator("#live").isVisible(), false);
    await save(gallery,"normal.webm");
    await gallery.screenshot({path:join(dir,"gallery.png")});
    const seek = async view => view.locator("#player").evaluate(async video => {
      if (!video.readyState) await new Promise(r => video.addEventListener("loadedmetadata", r, {once:true}));
      if (video.hidden || video.error) return false;
      if (!Number.isFinite(video.duration)) return false;
      const target = video.duration * .6;
      video.currentTime = target;
      await new Promise((resolve,reject) => {
        video.onseeked = resolve;
        setTimeout(() => reject(new Error("seek timed out")),5000);
      });
      return Math.abs(video.currentTime - target) < .1 && video.duration;
    }, undefined, {timeout:10000});
    const duration = await seek(gallery);
    assert.ok(duration > 3 && duration < 15, String(duration));
    console.log("PASS seek with duration",duration);
    const rim = await gallery.locator("#player").evaluate(async (video, tabCamera) => {
      video.currentTime = video.duration * .9;
      await new Promise(resolve => video.onseeked = resolve);
      const ctx = new OffscreenCanvas(video.videoWidth, video.videoHeight).getContext("2d");
      ctx.drawImage(video, 0, 0);
      // The tab fixture has a dark background and one solid green camera.
      // Count its pixels so a second offset bubble cannot pass a rim check.
      if (tabCamera) {
        const pixels = ctx.getImageData(0,0,video.videoWidth,video.videoHeight).data;
        let green = 0;
        for (let i = 0; i < pixels.length; i += 4) {
          if (pixels[i] < 60 && pixels[i+1] > 145 && pixels[i+2] < 110) green++;
        }
        const ratio = green / (Math.PI * (Math.min(video.videoWidth,video.videoHeight) / 8) ** 2);
        if (Math.abs(1 - ratio) > .05) throw new Error("Unexpected camera coverage " + ratio);
      }
      // Sample the white camera border on the
      // right and bottom of a 25% bubble at the top left, with a 2% inset.
      const side = Math.min(video.videoWidth, video.videoHeight);
      const mid = Math.round(side * .145), edge = Math.round(side * .27);
      return [[edge,mid], [mid,edge]].map(([x,y]) => {
        const pixels = ctx.getImageData(x-3,y-3,7,7).data;
        return pixels.some((v,i) => i%4 === 0 && v>175 && pixels[i+2]>175);
      });
    }, tabCamera, {timeout:10000});
    assert.deepEqual(rim, [true,true]);
    console.log("PASS camera drag, resize, reset, editable input, and decoded recording position");
    await gallery.close();
    await page.bringToFront();
    await click("settings");
    for (const device of ["cam","mic"]) assert.equal(await inspect("[data-video="+device+"]","aria-pressed"), "true");
    await startWithPreview();
    assert.deepEqual(await bubble(), corner);
    console.log("PASS remembered camera geometry and enabled devices");
    if (!tabCamera) {
      await click("pause");
      await phase("Recording");
    }
    await click("settings");
    for (const device of ["mic","cam"]) {
      await click(device);
      for (let i = 0; i < 40 && await inspect("[data-video="+device+"]","aria-pressed") === "true"; i++) await wait(50);
      assert.equal(await inspect("[data-video="+device+"]","aria-pressed"), "false");
    }
    await click("settings");
    const liveTab = browser.waitForEvent("page", {timeout:6000});
    await click("open");
    const controls = await liveTab;
    await controls.waitForURL(url);
    await controls.locator("#pause").click({ timeout: 6000 });
    await phase("Paused");
    await controls.getByText("Resume", {exact:true}).click();
    await phase("Recording");
    await controls.close();
    await page.bringToFront();
    await wait(3600);
    await popup.evaluate(() => chrome.offscreen.closeDocument());
    await phase("Closed");
    await checkSavedDevices(false);
    for (const device of ["cam","mic"]) assert.equal(await inspect("[data-video="+device+"]","aria-pressed"), "false");
    await popup.bringToFront();
    const reopened = browser.waitForEvent("page", {timeout:6000});
    await popup.locator("#toggle-settings").click();
    await popup.locator("#open-video").click();
    const recovered = await reopened;
    await recovered.waitForURL(url);
    await recovered.locator("#download[href]").waitFor({timeout:12000}).catch(async error => {
      console.log("Recovery status", await recovered.locator("#notice").textContent(),
        await recovered.locator("#count").textContent(), errors);
      throw error;
    });
    assert.equal(await recovered.locator("#list button").count(), 2);
    assert.ok(await seek(recovered), "recovered recording has a seekable timeline");
    await save(recovered,"interrupted.webm");
    // Simulate Chrome rejecting a worker-prepared playback copy. The
    // Gallery should retry the intact original once without a user action.
    await recovered.evaluate(() => {
      const create = URL.createObjectURL.bind(URL);
      window.attempts = 0;
      URL.createObjectURL = blob => create(++window.attempts === 1 ? new Blob(["invalid"]) : blob);
      document.querySelector("#list button").click();
    });
    await recovered.waitForFunction(() => {
      const video = document.querySelector("#player");
      return window.attempts === 2 && !video.hidden && video.videoWidth && !video.error;
    }, null, {timeout:10000});
    assert.equal(await recovered.locator("#notice").textContent(), "");
    console.log("PASS automatic playback fallback to original");
    console.log("PASS interrupted file recovered",dir);
  }
  if (inkOnly) await checkInk();
  else await checkVideo();
  if (local) assert.deepEqual(await popup.evaluate(()=>sharedRequests),[]);
  assert.deepEqual(errors, []);
} finally {
  await browser?.close();
  bridge?.stdin.end();
  server.close();
}
