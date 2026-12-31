// Synthetic-only capture. No real page pixels, camera or microphone.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { mkdir } from "node:fs/promises";
import { startBridge } from "./smoke-bridge.mjs";
import { checkPenHover } from "./pen-browser-checks.mjs";
import { checkArrowAnchors } from "./arrow-browser-checks.mjs";
import { checkStraightInk } from "./straight-ink-browser-checks.mjs";
import { once } from "node:events";
import { createServer } from "node:http";

const modules = process.env.VIBINK_PLAYWRIGHT_MODULES || join(process.env.USERPROFILE, ".cache", "codex-runtimes", "codex-primary-runtime", "dependencies", "node", "node_modules");
const { chromium } = createRequire(join(modules, "package.json"))("playwright");
const extension = resolve("extension");
const dir = resolve(".validation", "video-" + Date.now());
await mkdir(dir, { recursive: true });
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
    args: ["--enable-unsafe-extension-debugging","--disable-extensions-except="+extension, "--load-extension="+extension],
  });
  const worker = browser.serviceWorkers()[0] || await browser.waitForEvent("serviceworker");
  const local = process.argv.includes("--local");
  const tool = local ? null : (await startBridge(new URL(worker.url()).hostname, resolve("."), dir, child => { bridge = child; })).tool;
  const url = worker.url().replace(/background\.js$/, "video.html");
  const errors = [];
  browser.on("weberror", e => errors.push(String(e.error())));
  const page = await browser.newPage();
  await page.goto("http://127.0.0.1:" + server.address().port);
  await page.bringToFront();
  const tab = await worker.evaluate(async () => (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0].id);
  const popup = await browser.newPage();
  await popup.goto(url.replace("video.html", "popup.html"));
  if (!local) {
    const info = await tool("vibink_connection_info");
    await popup.locator("#connection-string").fill(info.connectionString);
    await popup.getByRole("button", { name:"Connect", exact:true }).click();
    await popup.locator("#status-label[aria-label=Connected]").waitFor({state:"attached"});
  } else {
    await popup.locator("#open-local").waitFor();
    await worker.evaluate(() => {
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
  const inspect = (selector, prop = "rect") => worker.evaluate(async ({tab,selector,prop}) => {
    const [result] = await chrome.scripting.executeScript({ target: {tabId: tab}, args: [selector,prop],
      func: (sel, key) => {
        const host = document.querySelector("[data-vibink]");
        const node = chrome.dom.openOrClosedShadowRoot(host).querySelector(sel);
        if (key === "rect") return node.getBoundingClientRect().toJSON();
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
    await page.keyboard.press("v");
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
    await checkArrowAnchors(page, inspect);
    await checkPenHover(page, inspect);
  }
  const pending = browser.waitForEvent("page", {timeout:6000});
  await click("open");
  const video = await pending;
  await video.waitForURL(url + "#"+tab);
  const fakeDevices = async () => video.evaluate(() => {
    function pixels(color, w) {
      const c = document.createElement("canvas");
      c.width = w; c.height = 360;
      const ctx = c.getContext("2d");
      let i=0;
      setInterval(() => {
        ctx.fillStyle = color; ctx.fillRect(0,0,w,360);
        ctx.fillStyle = "white"; ctx.fillRect(i++ % w,0,20,80);
      },40);
      return c.captureStream(25);
    }
    navigator.mediaDevices.getDisplayMedia = async () => pixels("#0055ff",640);
    navigator.mediaDevices.getUserMedia = async options => {
      if (options.video) return pixels("#ff2200",360);
      const audio = new AudioContext();
      const out = audio.createMediaStreamDestination();
      const tone = audio.createOscillator();
      tone.connect(out); tone.start();
      return out.stream;
    };
  });
  await fakeDevices();
  await video.click("#mic"); await video.click("#cam"); await video.click("#start");
  await video.waitForFunction(() => document.querySelector("#phase").textContent === "Recording",null,{timeout:6000});
  await video.setViewportSize({width: 424, height: 640});
  assert.ok(await video.locator("#stop").isVisible());
  assert.ok(await video.locator("#pause").isVisible());
  await wait(2600);
  await video.screenshot({path:join(dir,"recording.png")});
  await page.bringToFront();
  await page.screenshot({path:join(dir,"toolbar.png")});
  await click("pause");
  await video.waitForFunction(() => document.querySelector("#phase").textContent === "Paused");
  await click("mic"); await click("cam");
  await video.waitForFunction(() => document.querySelectorAll('[aria-pressed=false]').length === 2);
  await click("pause");
  await wait(1500);
  await click("stop");
  await video.locator("article a").first().waitFor({timeout:6000});
  async function save(name) {
    const pending = video.waitForEvent("download");
    await video.locator("article a").first().click();
    await (await pending).saveAs(join(dir,name));
  }
  await save("normal.webm");
  console.log("PASS recording, toolbar controls, pause, resume and save");
  await video.click("#start");
  await wait(3500);
  await video.waitForFunction(() => !document.querySelector("#saved").textContent.startsWith("0 KB"));
  await video.close({runBeforeUnload:false});
  // Recovery must not depend on an active bridge or the original page.
  await popup.bringToFront();
  if (!local) await popup.getByRole("button", {name: "Disconnect", exact: true}).click();
  else {
    assert.deepEqual(await worker.evaluate(() => sharedRequests), []);
    assert.deepEqual(await worker.evaluate(() => chrome.storage.session.get(["vibink.activePage", "vibink.session"])), {});
    console.log("PASS no bridge traffic or shared activation from local toolbar");
  }
  await popup.locator("#status-label[aria-label=Disconnected]").waitFor({state: "attached"});
  await popup.locator("#toggle-settings").click();
  const libraryWindow = browser.waitForEvent("page", {timeout:6000});
  await popup.locator("#open-video").click();
  const recovered = await libraryWindow;
  await recovered.locator("article a").nth(1).waitFor({timeout:6000});
  const download = recovered.waitForEvent("download");
  await recovered.locator("article a").first().click();
  await (await download).saveAs(join(dir,"interrupted.webm"));
  console.log("PASS interrupted file recovered",dir);
  assert.deepEqual(errors, []);
} finally {
  await browser?.close();
  bridge?.stdin.end();
  server.close();
}
