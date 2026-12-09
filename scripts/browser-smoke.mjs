#!/usr/bin/env node
// Optional real-browser verification. Uses an existing Playwright installation,
// never installs packages, and never opens the owner's browser profile.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";
import { access, mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { runWalkthroughChecks } from "./walkthrough-browser-checks.mjs";
import { runCopyChecks } from "./copy-browser-checks.mjs";
import { runToolbarChecks } from "./toolbar-browser-checks.mjs";
import { runAnnotationCaptureChecks } from "./annotation-capture-browser-checks.mjs";
import { runViewportChecks } from "./viewport-browser-checks.mjs";

const project = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const runtimeModules = process.env.VIBINK_PLAYWRIGHT_MODULES || join(process.env.USERPROFILE || "", ".cache", "codex-runtimes", "codex-primary-runtime", "dependencies", "node", "node_modules");
const require = createRequire(pathToFileURL(join(runtimeModules, "package.json")));
let chromium;
try { ({ chromium } = require("playwright")); }
catch { throw new Error("Playwright is unavailable. Set VIBINK_PLAYWRIGHT_MODULES to an existing node_modules directory. This script does not install dependencies."); }

const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const artifacts = join(project, ".validation", `browser-smoke-${stamp}`);
await mkdir(artifacts, { recursive: true });
const report = { startedAt: new Date().toISOString(), fixture: "isolated synthetic HTTP page", checks: [], limitations: [
  "Activation uses the extension popup message path. The browser toolbar action gesture and its activeTab grant are not automated.",
  "Timing includes browser automation dispatch overhead and is not a physical pen or Surface Hub measurement.",
  "No real Codex task, source edit, screenshot capture, or Chrome Web Store flow is exercised.",
] };
let context;
let bridge;
let server;
const errors = [];

function rpcClient(child) {
  let buffer = "";
  let sequence = 0;
  const pending = new Map();
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk) => {
    buffer += chunk;
    for (let index; (index = buffer.indexOf("\n")) !== -1;) {
      const line = buffer.slice(0, index).trim();
      buffer = buffer.slice(index + 1);
      if (!line) continue;
      let message;
      try { message = JSON.parse(line); } catch { continue; }
      const waiter = pending.get(message.id);
      if (!waiter) continue;
      pending.delete(message.id);
      clearTimeout(waiter.timer);
      if (message.error) waiter.reject(new Error(message.error.message));
      else waiter.resolve(message.result);
    }
  });
  child.once("exit", () => {
    for (const waiter of pending.values()) {
      clearTimeout(waiter.timer);
      waiter.reject(new Error("Isolated bridge exited."));
    }
    pending.clear();
  });
  const rpc = async (method, params = {}) => {
    const id = ++sequence;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { pending.delete(id); reject(new Error(`Bridge request timed out: ${method}`)); }, 10000);
      pending.set(id, { resolve, reject, timer });
      child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
    });
  };
  const raw = async (name, args = {}) => {
    const result = await rpc("tools/call", { name, arguments: args });
    if (result.isError) throw new Error(`Bridge rejected ${name}: ${result.content?.[0]?.text}`);
    return result;
  };
  return Object.assign(async (name, args = {}) => JSON.parse((await raw(name, args)).content[0].text), { rpc, raw });
}

async function startBridge(extensionId) {
  const child = spawn(process.execPath, [join(project, "bridge", "vibink-bridge.mjs")], {
    cwd: project,
    env: { ...process.env, LOCALAPPDATA: join(artifacts, "appdata"), VIBINK_EXTENSION_ID: extensionId, VIBINK_EXTENSION_IDS: "", VIBINK_HOST: "127.0.0.1" },
    stdio: ["pipe", "pipe", "pipe"], windowsHide: true,
  });
  bridge = child;
  const tool = rpcClient(child);
  child.stderr.setEncoding("utf8");
  const baseUrl = await new Promise((resolve, reject) => {
    let output = "";
    const timer = setTimeout(() => reject(new Error(`Isolated bridge did not start in 10 seconds. ${output.slice(-500)}`)), 10000);
    child.stderr.on("data", (chunk) => {
      output = (output + chunk).slice(-8000);
      const match = output.match(/Bridge listening on (http:\/\/[^\s]+)/);
      if (match) { clearTimeout(timer); resolve(match[1]); }
    });
    child.once("error", (error) => { clearTimeout(timer); reject(error); });
    child.once("exit", (code) => { clearTimeout(timer); reject(new Error(`Isolated bridge exited at startup: ${code}`)); });
  });
  return { baseUrl, tool };
}

async function eventually(read, predicate, label, timeout = 10000) {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    const result = await read();
    if (predicate(result)) return result;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`Timed out: ${label}`);
}

function findNode(node, attribute, value) {
  const attributes = node.attributes || [];
  for (let index = 0; index < attributes.length; index += 2) {
    if (attributes[index] === attribute && attributes[index + 1] === value) return node;
  }
  for (const child of [...(node.children || []), ...(node.shadowRoots || []), ...(node.contentDocument ? [node.contentDocument] : [])]) {
    const match = findNode(child, attribute, value);
    if (match) return match;
  }
  return null;
}

async function shadowCenter(cdp, attribute, value) {
  const { root } = await cdp.send("DOM.getDocument", { depth: -1, pierce: true });
  const node = findNode(root, attribute, value);
  assert.ok(node, `Missing extension control ${attribute}=${value}`);
  await cdp.send("DOM.scrollIntoViewIfNeeded", { nodeId: node.nodeId });
  const { model } = await cdp.send("DOM.getBoxModel", { nodeId: node.nodeId });
  const quad = model.border;
  return { x: (quad[0] + quad[2] + quad[4] + quad[6]) / 4, y: (quad[1] + quad[3] + quad[5] + quad[7]) / 4 };
}

async function clickShadow(page, cdp, attribute, value) {
  const point = await shadowCenter(cdp, attribute, value);
  await page.mouse.click(point.x, point.y);
}

const percentile = (values, percent) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted.length ? Math.round(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * percent))] * 100) / 100 : null;
};

async function existingChromium() {
  const candidates = [process.env.VIBINK_CHROMIUM_EXECUTABLE, chromium.executablePath()].filter(Boolean);
  const cache = join(process.env.LOCALAPPDATA || "", "ms-playwright");
  for (const name of (await readdir(cache).catch(() => [])).filter((name) => /^chromium-\d+$/.test(name)).sort().reverse()) {
    candidates.push(join(cache, name, "chrome-win64", "chrome.exe"));
  }
  for (const candidate of candidates) {
    try { await access(candidate); return candidate; } catch { /* Try another already installed binary. */ }
  }
  throw new Error("No installed Chromium binary found. Set VIBINK_CHROMIUM_EXECUTABLE to an existing Chromium executable.");
}

try {
  for (const name of ["compat.js", "lifecycle.js", "selection.js", "performance.js", "review.js", "walkthrough.js", "copy-preview.js", "capture-controls.js", "content.js"]) await access(join(project, "extension", name));
  const fixture = await readFile(join(project, "tests", "browser-smoke", "fixture.html"));
  server = createServer((request, response) => {
    response.writeHead(200, { "Content-Type": request.url === "/favicon.ico" ? "image/x-icon" : "text/html; charset=utf-8", "Cache-Control": "no-store" });
    response.end(request.url === "/favicon.ico" ? "" : fixture);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const fixtureUrl = `http://127.0.0.1:${server.address().port}/`;
  context = await chromium.launchPersistentContext(join(artifacts, "profile"), {
    channel: "chromium", executablePath: await existingChromium(), headless: true, viewport: process.env.VIBINK_RESPONSIVE_SMOKE==='1'?null:{ width: 1280, height: 900 },
    args: ["--window-size=1280,1000", "--enable-unsafe-extension-debugging", `--disable-extensions-except=${join(project, "extension")}`, `--load-extension=${join(project, "extension")}`],
  });
  context.on("weberror", (event) => errors.push(String(event.error()?.message || "Browser error").slice(0, 240)));
  const worker = context.serviceWorkers()[0] || await context.waitForEvent("serviceworker", { timeout: 10000 });
  const extensionId = new URL(worker.url()).hostname;
  await worker.evaluate(() => {
    const setIcon = chrome.action.setIcon.bind(chrome.action);
    chrome.action.setIcon = async details => {
      const result = await setIcon(details);
      globalThis.__VIBINK_TEST_ACTION_ICON__ = details.imageData
        ? { tabId:details.tabId, pixels:Array.from(details.imageData[32].data), size:32 }
        : { tabId:details.tabId, path:details.path };
      return result;
    };
  });
  const { baseUrl, tool } = await startBridge(extensionId);
  const initialized = await tool.rpc("initialize", { protocolVersion:"2024-11-05", capabilities:{}, clientInfo:{name:"vibink-browser-smoke",version:"1.0.0"} });
  const catalog = await tool.rpc("tools/list");
  const viewSchema = catalog.tools.find(entry => entry.name === "vibink_get_view")?.inputSchema;
  assert.deepEqual(viewSchema?.properties.region.enum, ["auto", "area", "viewport"]);
  assert.deepEqual(Object.keys(viewSchema.properties.rect.properties).sort(), ["height", "width", "x", "y"]);
  assert.ok(catalog.tools.some(entry => entry.name === "vibink_export_capture"));
  assert.match(initialized.instructions, /You CAN see/);
  assert.equal(initialized.serverInfo.version, JSON.parse(await readFile(join(project,"package.json"),"utf8")).version);
  await writeFile(join(artifacts,"fresh-mcp-schema.json"), JSON.stringify({serverInfo:initialized.serverInfo,viewSchema,exportSchema:catalog.tools.find(entry => entry.name === "vibink_export_capture").inputSchema,instructions:initialized.instructions},null,2));
  report.checks.push(`Fresh STDIO initialize/tools-list handshake advertises ${initialized.serverInfo.version}, native rectangle capture, exact-image export and screen-access instructions.`);
  const info = await tool("vibink_connection_info");
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(error.message.slice(0, 240)));
  page.on("console", (message) => { if (message.type() === "error") errors.push(message.text().slice(0, 240)); });
  await page.goto(fixtureUrl);
  const popup = await context.newPage();
  await popup.goto(`chrome-extension://${extensionId}/popup.html`);
  const installedVersion = JSON.parse(await readFile(join(project, "extension", "manifest.json"), "utf8")).version;
  assert.equal(await popup.locator("#installed-version").textContent(), installedVersion);
  assert.equal(await popup.locator("#installed-version").getAttribute("title"), "Development source checkout");
  assert.equal(await popup.getByRole("link", { name: "Vibink on GitHub" }).getAttribute("href"), "https://github.com/jelizarovas/vibink");
  await popup.getByRole("button",{name:"Settings",exact:true}).click();
  await popup.locator("#recording-shortcut").uncheck();
  await eventually(()=>popup.evaluate(async()=> (await chrome.storage.local.get("vibink.recordingShortcut"))["vibink.recordingShortcut"]),v=>v===false,"shortcut preference saved");
  await popup.reload();await popup.getByRole("button",{name:"Settings",exact:true}).click();assert.equal(await popup.locator("#recording-shortcut").isChecked(),false);
  await popup.locator("#recording-shortcut").check();await popup.keyboard.press("Escape");
  const message = (payload) => popup.evaluate((input) => chrome.runtime.sendMessage(input), payload);
  const bridgeRequests = [];
  context.on("request", request => { if (request.url().startsWith(baseUrl)) bridgeRequests.push(request.url()); });
  await popup.locator("#connection-string").fill("http://example.com:59645?pin=123456");
  assert.equal(await popup.getByRole("button", { name: "Connect", exact: true }).isEnabled(), false);
  assert.equal(await popup.locator("#message").textContent(), "");
  await popup.locator("#connection-string").fill(info.connectionString);
  assert.equal(await popup.getByRole("button", { name: "Connect", exact: true }).isEnabled(), true);
  await popup.locator("#connection-string").press("Enter");
  await eventually(() => popup.locator("#status-label").getAttribute("aria-label"), value => value === "Connected", "one-field popup pairing");
  assert.equal(await popup.locator("#connection-string").inputValue(), "");
  const storedConfig = await popup.evaluate(() => chrome.storage.local.get("vibink.bridge"));
  assert.equal(storedConfig["vibink.bridge"].baseUrl, baseUrl);
  assert.equal(JSON.stringify(storedConfig).includes(info.pairingPin), false);
  assert.equal(bridgeRequests.some(url => url.includes("pin=")), false);
  const oldSession = await popup.evaluate(async () => (await chrome.storage.session.get("vibink.session"))["vibink.session"]);
  await popup.getByRole("button", { name: "Disconnect", exact: true }).click();
  await eventually(() => popup.locator("#status-label").getAttribute("aria-label"), value => value === "Disconnected", "popup disconnect");
  const revoked = await fetch(`${baseUrl}/feedback`, { method: "POST", headers: { Origin: `chrome-extension://${extensionId}`, Authorization: `Bearer ${oldSession.token}`, "Content-Type": "application/json" }, body: "{}" });
  assert.equal(revoked.status, 401);
  const freshInfo = await tool("vibink_connection_info");
  await popup.locator("#connection-string").fill(freshInfo.connectionString);
  await popup.getByRole("button", { name: "Connect", exact: true }).click();
  await eventually(() => popup.locator("#status-label").getAttribute("aria-label"), value => value === "Connected", "popup reconnect");
  await popup.screenshot({ path: join(artifacts, "popup-connected.png") });
  report.checks.push("Actual one-field popup pairing and reconnect succeeded; Disconnect revoked the old token. PIN was absent from request URLs and saved preferences.");
  await page.bringToFront();
  if (process.env.VIBINK_WALKTHROUGH_SMOKE === "1") {
    const actionSession = await context.browser().newBrowserCDPSession();
    const { targetInfos } = await actionSession.send("Target.getTargets", { filter: [{ type: "tab", exclude: false }] });
    const targetInfo = targetInfos.find((target) => target.url === page.url());
    assert.ok(targetInfo, "Fixture tab target not found");
    await actionSession.send("Extensions.triggerAction", { id: extensionId, targetId: targetInfo.targetId });
    report.limitations = ["Synthetic desktop Chromium verification; no physical Surface Hub or live Codex voice session tested."];
  } else {
    const activated = await message({ type: "VIBINK_TOGGLE_ACTIVE" });
    assert.equal(activated.ok, true, activated.error);
  }
  const snapshot = () => tool("vibink_get_state");
  await eventually(snapshot, (state) => state.bridge.browserConnections === 1 && state.browser.viewport?.width > 0, "authenticated HTTP injection");
  report.checks.push("Real extension source injected into the HTTP fixture and published authenticated viewport context.");
  const actionIcon = await eventually(() => worker.evaluate(() => globalThis.__VIBINK_TEST_ACTION_ICON__), value => Boolean(value?.pixels), "active corner status icon");
  assert.equal(await worker.evaluate(tabId => chrome.action.getBadgeText({ tabId }), actionIcon.tabId), "");
  let greenPixels = 0;
  for (let offset = 0; offset < actionIcon.pixels.length; offset += 4) {
    const [r,g,b,a] = actionIcon.pixels.slice(offset,offset+4);
    if (a > 128 && r < 80 && g > 150 && b < 150) {
      greenPixels++;
      const pixel = offset / 4;
      assert.ok(pixel % 32 >= 23 && Math.floor(pixel / 32) < 9, "Status dot must stay tucked at the tile's top-right corner");
    }
  }
  assert.ok(greenPixels > 0);
  const iconPng = await page.evaluate(({pixels,size}) => {
    const canvas = document.createElement("canvas"); canvas.width = size; canvas.height = size;
    canvas.getContext("2d").putImageData(new ImageData(new Uint8ClampedArray(pixels),size,size),0,0);
    return canvas.toDataURL("image/png").split(",")[1];
  }, actionIcon);
  await writeFile(join(artifacts,"action-active-icon.png"),Buffer.from(iconPng,"base64"));
  report.checks.push("The Chrome action uses no text badge; its green notification dot sits against the tile's top-right corner, clear of the white mark.");
  const cdp = await context.newCDPSession(page);
  if(process.env.VIBINK_RESPONSIVE_SMOKE==='1') await runViewportChecks({page,cdp,worker,tool,snapshot,clickShadow,eventually,report,artifacts,findNode});
  const reloadReview = async ({ hard = false } = {}) => {
    const previous = await snapshot();
    const pairing = await message({type:"VIBINK_GET_STATUS"});
    assert.equal(pairing.paired,true);
    const pairRequests = bridgeRequests.filter(url=>new URL(url).pathname==="/pair").length;
    if (hard) await cdp.send("Page.reload",{ignoreCache:true});
    else await page.reload();
    const restored = await eventually(snapshot, state => state.browser.enabled && state.browser.pageInstanceId !== previous.browser.pageInstanceId && state.browser.activationEpoch > previous.browser.activationEpoch, `enabled toolbar automatically restored after ${hard ? "cache-bypassing" : "full"} refresh`);
    assert.equal(restored.browser.annotations.length,0);
    assert.equal(restored.browser.areaSelection,null);
    assert.equal(restored.browser.capture,null);
    assert.ok(restored.browser.walkthrough);
    const afterPairing = await message({type:"VIBINK_GET_STATUS"});
    assert.equal(afterPairing.paired,true);
    assert.equal(afterPairing.sessionId,pairing.sessionId,"Reload preserves the authenticated bridge session");
    assert.equal(restored.bridge.browserConnections,1);
    assert.equal(bridgeRequests.filter(url=>new URL(url).pathname==="/pair").length,pairRequests,"Reload must not re-pair");
    return restored;
  };
  // A hot module replacement that remounts DOM must not turn an enabled overlay off.
  await clickShadow(page,cdp,"data-tool","pen");
  await page.mouse.move(400,400);await page.mouse.down();await page.mouse.move(500,450);await page.mouse.up();
  const beforeHmr=await eventually(snapshot,state=>state.browser.annotations.length===1 && !state.browser.drawing,"mark before hot DOM replacement");
  await page.evaluate(()=>{
    const main=document.querySelector("main");main.replaceWith(main.cloneNode(true));
    document.querySelector('[data-vibink="overlay"]').remove();
  });
  await eventually(snapshot,state=>state.browser.enabled && state.browser.contextRevision>beforeHmr.browser.contextRevision && state.browser.annotations.length===0,"hot DOM replacement restores toolbar and clears stale ink");
  assert.equal(await page.locator('[data-vibink="overlay"]').count(),1);
  await reloadReview();
  for(let attempt=0;attempt<3;attempt++) {
    await reloadReview({hard:true});
    assert.equal(await page.locator('[data-vibink="overlay"]').count(),1);
    await page.waitForTimeout(1100); // Keep repeated verification shots below Chrome's captureVisibleTab quota.
    const freshView=await tool.raw("vibink_get_view",{region:"viewport"});
    assert.ok(freshView.content.some(item=>item.type==="image"),"Hard refresh restores fresh image sharing");
  }
  report.checks.push("Three actual cache-bypassing reloads (CDP Page.reload ignoreCache:true) retained the same authenticated session without a pairing request, restored exactly one toolbar with a new page activation, cleared stale capture/geometry and returned fresh MCP screenshots. Physical Ctrl+Shift+R key dispatch was not tested.");
  // Explicit off stays off after reload, while the authenticated pairing survives.
  await clickShadow(page,cdp,"data-action","close");
  await eventually(snapshot,state=>!state.browser.enabled,"explicit toolbar close");
  const closedPairing=await message({type:"VIBINK_GET_STATUS"});
  await cdp.send("Page.reload",{ignoreCache:true});await page.waitForTimeout(350);
  assert.equal((await snapshot()).browser.enabled,false);
  assert.equal(await page.locator('[data-vibink="overlay"]').count(),0);
  const afterClosedReload=await message({type:"VIBINK_GET_STATUS"});
  assert.equal(afterClosedReload.paired,true);
  assert.equal(afterClosedReload.sessionId,closedPairing.sessionId);
  assert.equal((await snapshot()).bridge.pairingActive,true,"No sharing page must not imply lost pairing");
  assert.equal((await message({type:"VIBINK_TOGGLE_ACTIVE"})).ok,true);
  await eventually(snapshot,state=>state.browser.enabled,"owner reopens toolbar after explicit close");
  report.checks.push("Same-tab refresh restores the enabled toolbar with fresh activation and empty spatial context; hot DOM replacement keeps it open while clearing stale ink; explicit Close stays off after refresh and pairing survives.");
  const beforeDrop=await message({type:"VIBINK_GET_STATUS"});
  const beforeDropPage=(await snapshot()).browser.pageInstanceId;
  const pairsBeforeDrop=bridgeRequests.filter(url=>new URL(url).pathname==="/pair").length;
  await worker.evaluate(baseUrl=>{
    const original=globalThis.fetch;
    globalThis.__VIBINK_TEST_DROP_BRIDGE__=true;
    globalThis.fetch=(input,...args)=>globalThis.__VIBINK_TEST_DROP_BRIDGE__ && String(input).startsWith(baseUrl)
      ? Promise.reject(new TypeError("Synthetic bridge transport interruption")) : original(input,...args);
  },baseUrl);
  await popup.reload();
  await eventually(()=>popup.locator("#status-label").getAttribute("aria-label"),value=>value==="Offline","popup retains offline session");
  assert.match(await popup.locator("#prompt-label").textContent(),/Connection saved/);
  assert.equal(await popup.locator("#connection-string").inputValue(),"");
  assert.equal(await popup.getByRole("button",{name:"Connect",exact:true}).isEnabled(),true);
  await popup.getByRole("button",{name:"Connect",exact:true}).click();
  await eventually(()=>popup.locator("#message").textContent(),text=>text.includes("no new PIN needed"),"empty-field Connect retries saved session without form validation blocking it");
  await page.bringToFront();
  await cdp.send("Page.reload",{ignoreCache:true});
  await eventually(()=>page.locator('[data-vibink="overlay"]').count(),count=>count===1,"hard reload restores enabled toolbar during transport drop");
  const offline=await message({type:"VIBINK_GET_STATUS"});
  assert.equal(offline.hasStoredSession,true);
  assert.equal(offline.paired,false,"Unreachable transport is distinct from stored pairing");
  assert.equal((await snapshot()).bridge.pairingActive,true);
  await worker.evaluate(()=>{globalThis.__VIBINK_TEST_DROP_BRIDGE__=false;});
  await eventually(snapshot,state=>state.browser.enabled && state.browser.walkthrough && state.browser.pageInstanceId!==beforeDropPage,"automatic same-session recovery after transport drop");
  await eventually(()=>popup.locator("#status-label").getAttribute("aria-label"),value=>value==="Connected","popup automatically recognizes recovered session");
  const afterDrop=await message({type:"VIBINK_GET_STATUS"});
  assert.equal(afterDrop.sessionId,beforeDrop.sessionId);
  assert.equal(bridgeRequests.filter(url=>new URL(url).pathname==="/pair").length,pairsBeforeDrop);
  assert.ok((await tool.raw("vibink_get_view",{region:"viewport"})).content.some(item=>item.type==="image"));
  report.checks.push("A synthetic bridge transport outage spanning a real cache-bypassing reload retained the authenticated session. Toolbar sharing and popup Connected status recovered automatically, with no PIN or pairing POST; fresh screenshot succeeded. Offline Connect was available with an empty field.");
  const setZoom = (factor) => worker.evaluate(async ({ url, factor }) => {
    const tabs = await chrome.tabs.query({});
    const tab = tabs.find((item) => item.url === url);
    if (!tab) throw new Error("Fixture tab not found for zoom check.");
    await chrome.tabs.setZoom(tab.id, factor);
  }, { url: page.url(), factor });
  await runCopyChecks({ page, cdp, tool, snapshot, clickShadow, eventually, report, artifacts, findNode });
  await reloadReview();
  await eventually(snapshot, state => state.browser.enabled && state.browser.target === null, "fresh fixture after copy checks");
  await runToolbarChecks({ page, cdp, tool, snapshot, clickShadow, eventually, report, artifacts, findNode, setZoom, reloadReview, reactivate: () => message({ type: "VIBINK_TOGGLE_ACTIVE" }) });
  await reloadReview();
  await eventually(snapshot, (state) => state.browser.enabled && state.browser.annotations.length === 0, "fresh fixture after toolbar checks");
  if (process.env.VIBINK_WALKTHROUGH_SMOKE === "1") {
    await runWalkthroughChecks({ page, cdp, tool, snapshot, clickShadow, eventually, report, artifacts, findNode, toggle: () => message({ type: "VIBINK_TOGGLE_ACTIVE" }), setShortcut: enabled => worker.evaluate(value => chrome.storage.local.set({"vibink.recordingShortcut":value}),enabled) });
    await runAnnotationCaptureChecks({ page, cdp, tool, snapshot, clickShadow, eventually, report, artifacts });
    await reloadReview();
    await eventually(snapshot, (state) => state.browser.enabled && state.browser.target === null, "fresh fixture for regression checks");
  }
  await clickShadow(page, cdp, "data-tool", "select");
  const targetRect = await page.locator("#smoke-target").boundingBox();
  await page.mouse.click(targetRect.x + targetRect.width / 2, targetRect.y + targetRect.height / 2);
  let selected;
  try { selected = await eventually(snapshot, (state) => state.browser.target?.selector?.includes("smoke-target"), "selected fixture target"); }
  catch (error) {
    const state = await snapshot();
    const { root } = await cdp.send("DOM.getDocument", { depth: -1, pierce: true });
    report.selectionDebug = { targetRect, tool: state.browser.tool, selectionMode: state.browser.selectionMode, targetSelector: state.browser.target?.selector || null, control: findNode(root, "data-tool", "select")?.attributes };
    throw error;
  }
  const targetSelector = selected.browser.target.selector;
  report.checks.push("Trusted pointer selection reached the bridge with the fixture component identity.");

  await page.evaluate(() => {
    globalThis.__vibinkSmokeFrames = { gaps: [], running: true, last: null };
    const tick = (now) => {
      const data = globalThis.__vibinkSmokeFrames;
      if (!data.running) return;
      if (data.last !== null && data.gaps.length < 4000) data.gaps.push(now - data.last);
      data.last = now;
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  await clickShadow(page, cdp, "data-tool", "pen");
  const durations = [];
  for (let index = 0; index < 200; index += 1) {
    const x = 510 + index % 20 * 11;
    const y = 335 + Math.floor(index / 20) * 16;
    const started = performance.now();
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 7, y + 8, { steps: 2 });
    await page.mouse.up();
    durations.push(performance.now() - started);
  }
  const drawn = await eventually(snapshot, (state) => state.browser.annotations?.length === 200 && state.browser.drawing === false, "200 completed strokes", 15000);
  const frames = await page.evaluate(() => {
    globalThis.__vibinkSmokeFrames.running = false;
    return globalThis.__vibinkSmokeFrames.gaps;
  });
  report.performance = { strokes: drawn.browser.annotations.length, strokeDispatchMs: { median: percentile(durations, .5), p95: percentile(durations, .95), max: percentile(durations, 1) }, animationFrameGapMs: { median: percentile(frames, .5), p95: percentile(frames, .95), max: percentile(frames, 1), samples: frames.length } };
  report.checks.push("200 trusted mouse strokes completed and published drawing=false.");
  const internalMetrics = await worker.evaluate(async (url) => {
    const [tab] = await chrome.tabs.query({ url });
    if (!tab?.id) return null;
    const result = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () => globalThis.__VIBINK__?.getPerformance?.() || null });
    return result[0]?.result || null;
  }, fixtureUrl);
  if (internalMetrics) report.performance.extension = internalMetrics;

  const begun = await tool("vibink_begin_request");
  const requestId = begun.request.requestId;
  await tool("vibink_update_request", { request_id: requestId, status: "working", message: "Checking the synthetic component." });
  await clickShadow(page, cdp, "data-action", "info");
  await eventually(async () => {
    const { root } = await cdp.send("DOM.getDocument", { depth: -1, pierce: true });
    return JSON.stringify(root);
  }, (dom) => dom.includes("Working"), "request acknowledgement in browser");
  report.checks.push("MCP request acknowledgement reached the rendered review controls.");

  await clickShadow(page, cdp, "data-panel-close", "feedback");
  await clickShadow(page, cdp, "data-tool", "hand");
  await page.mouse.move(800, 650);
  await page.mouse.wheel(0, 120);
  const scrolled = await eventually(snapshot, (state) => state.browser.contextRevision > drawn.browser.contextRevision && state.browser.annotations?.length === 0, "scroll invalidates spatial marks");
  assert.equal(scrolled.browser.target?.selector, targetSelector, "Scroll should retain the selected component identity");
  assert.equal(scrolled.request, null, "Scroll should invalidate the request's spatial context");
  report.checks.push("Scroll cleared spatial marks and the old request while retaining selected component identity.");

  const originalPadding = await page.locator("#smoke-target").evaluate((element) => getComputedStyle(element).paddingTop);
  await clickShadow(page, cdp, "data-action", "css");
  await clickShadow(page, cdp, "data-css-number", "paddingPx");
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.type("24");
  await page.keyboard.press("Tab");
  await eventually(() => page.locator("#smoke-target").evaluate((element) => getComputedStyle(element).paddingTop), (padding) => padding === "24px", "local CSS preview");
  const handle = await shadowCenter(cdp, "data-css-drag", "");
  await page.mouse.move(handle.x, handle.y);
  await page.mouse.down();
  await page.mouse.move(190, 510, { steps: 8 });
  await page.mouse.up();
  const suggestPoint=await shadowCenter(cdp,"data-action","suggest");
  await page.mouse.move(suggestPoint.x,suggestPoint.y);await page.mouse.down();await page.waitForTimeout(550);await page.mouse.up();
  const comparisonRequest = await eventually(snapshot, (state) => Boolean(state.request?.requestId && state.request.requestId !== requestId), "owner starts comparison request");
  const comparisonId = comparisonRequest.request.requestId;
  await clickShadow(page, cdp, "data-action", "info");
  await clickShadow(page, cdp, "data-review-action", "original");
  await eventually(() => page.locator("#smoke-target").evaluate((element) => getComputedStyle(element).paddingTop), (padding) => padding === originalPadding, "Original restores CSS");
  await clickShadow(page, cdp, "data-review-action", "preview");
  await eventually(() => page.locator("#smoke-target").evaluate((element) => getComputedStyle(element).paddingTop), (padding) => padding === "24px", "Preview reapplies CSS");
  await clickShadow(page, cdp, "data-review-action", "keep");
  const kept = await eventually(snapshot, (state) => state.request?.ownerReviewIntent?.action === "keep", "owner Keep intent");
  assert.equal(kept.request.requestId, comparisonId);
  assert.equal(kept.request.ownerReviewIntent.sourceChangeApplied, false);
  report.checks.push("Trusted CSS Original/Preview restored and reapplied the draft; Keep published owner intent without claiming source changed.");
  await clickShadow(page, cdp, "data-panel-close", "feedback");
  await clickShadow(page, cdp, "data-css-action", "cancel");

  const beforeReplacement = await snapshot();
  await page.locator("#smoke-target").evaluate((element) => {
    const replacement = element.cloneNode(true);
    replacement.style.transform = "translateX(18px)";
    element.replaceWith(replacement);
  });
  await eventually(snapshot, (state) => state.browser.contextRevision > beforeReplacement.browser.contextRevision && state.browser.target?.selector === targetSelector, "unique replacement retains selection");
  report.checks.push("Replacing a selected node with one matching unique explicit identity retained selection.");
  await page.evaluate(() => {
    const target = document.querySelector("#smoke-target");
    const box = document.createElement("div");
    box.id = "smoke-scrollbox";
    box.style.cssText = "position:fixed;top:140px;left:280px;width:250px;height:140px;overflow:auto;background:white";
    const inner = document.createElement("div");
    inner.style.height = "600px";
    inner.append(target);
    box.append(inner);
    document.body.append(box);
  });
  const beforeInner = await snapshot();
  await page.locator("#smoke-scrollbox").evaluate((element) => { element.scrollTop = 35; });
  await eventually(snapshot, (state) => state.browser.contextRevision > beforeInner.browser.contextRevision && state.browser.target?.selector === targetSelector, "inner scroll refreshes selection");
  report.checks.push("Inner scrolling refreshed context while retaining the selected component.");
  await page.locator("#smoke-target").evaluate((element) => element.replaceWith(element.cloneNode(true), element.cloneNode(true)));
  await eventually(snapshot, (state) => state.browser.target === null && state.browser.selectionMode === "none", "ambiguous replacement clears selection");
  report.checks.push("Ambiguous replacement cleared selection instead of choosing another component.");

  const restricted = await context.newPage();
  await restricted.goto("chrome://version/");
  await restricted.bringToFront();
  const denied = await message({ type: "VIBINK_TOGGLE_ACTIVE" });
  assert.equal(denied.ok, false);
  assert.match(denied.error, /regular HTTP and HTTPS/);
  report.checks.push("Restricted Chrome page activation failed with the expected clear message.");
  if (process.env.VIBINK_WALKTHROUGH_SMOKE === "1") {
    const httpsPage = await context.newPage();
    await httpsPage.route("https://vibink-fixture.test/**", (route) => route.fulfill({ contentType: "text/html", body: fixture }));
    await httpsPage.goto("https://vibink-fixture.test/");
    await httpsPage.bringToFront();
    const browserCdp = await context.browser().newBrowserCDPSession();
    const { targetInfos } = await browserCdp.send("Target.getTargets", { filter: [{ type: "tab", exclude: false }] });
    const tabTarget = targetInfos.find((entry) => entry.url === httpsPage.url());
    await browserCdp.send("Extensions.triggerAction", { id: extensionId, targetId: tabTarget.targetId });
    await eventually(snapshot, (state) => state.browser.enabled && state.browser.pageUrl.startsWith("https://vibink-fixture.test"), "HTTPS action-click injection");
    report.checks.push("Action-click injection succeeded on a routed synthetic HTTPS page with real activeTab permission; restricted chrome:// injection was denied.");
    if(process.env.VIBINK_RESPONSIVE_SMOKE==='1') {
      const httpsCdp=await context.newCDPSession(httpsPage);
      await clickShadow(httpsPage,httpsCdp,'data-viewport','mobile');
      await eventually(()=>httpsPage.evaluate(()=>innerWidth),width=>width===390,'HTTPS Mobile viewport');
    }
    await httpsPage.goto(`${fixtureUrl}/different-origin`);
    await eventually(snapshot,state=>!state.browser.enabled,"cross-origin navigation ends sharing");
    await httpsPage.waitForTimeout(350);
    assert.equal(await httpsPage.locator('[data-vibink="overlay"]').count(),0);
    await httpsPage.goto("https://vibink-fixture.test/");
    await httpsPage.waitForTimeout(350);
    assert.equal(await httpsPage.locator('[data-vibink="overlay"]').count(),0);
    assert.equal((await snapshot()).browser.enabled,false);
    await assert.rejects(tool("vibink_get_view"));
    if(process.env.VIBINK_RESPONSIVE_SMOKE==='1') assert.equal((await worker.evaluate(()=>chrome.storage.session.get('vibink.viewport')))['vibink.viewport'],undefined,'cross-origin navigation releases debugger ownership');
    report.checks.push("Cross-origin navigation stops sharing and cancels reload restoration; returning to the former origin does not silently reopen Vibink.");
  } else report.limitations.push("HTTPS activeTab injection is not verified by this headless popup-message path.");
  await message({type:"VIBINK_DISCONNECT"});
  assert.equal((await message({type:"VIBINK_GET_STATUS"})).paired,false);
  await cdp.send("Page.reload",{ignoreCache:true});await page.waitForTimeout(350);
  assert.equal((await message({type:"VIBINK_GET_STATUS"})).paired,false);
  assert.equal((await snapshot()).bridge.browserConnections,0);
  assert.equal((await snapshot()).bridge.pairingActive,false);
  assert.equal((await snapshot()).browser.enabled,false);
  assert.equal(await page.locator('[data-vibink="overlay"]').count(),0);
  report.checks.push("Explicit Disconnect remains unpaired after cache-bypassing reload; no toolbar or live bridge browser session is restored.");
  assert.deepEqual(errors, [], "Unexpected browser errors");
  report.checks.push("No fixture page console errors or browser page errors were observed.");
  report.passed = true;
} catch (error) {
  report.passed = false;
  report.error = String(error.message || error).slice(0, 500);
  report.browserErrors = errors;
  process.exitCode = 1;
} finally {
  await context?.close().catch(() => {});
  if (bridge && bridge.exitCode === null) {
    bridge.stdin.end();
    let timer;
    await Promise.race([once(bridge, "exit"), new Promise((resolve) => { timer = setTimeout(() => { bridge.kill(); resolve(); }, 2000); })]);
    clearTimeout(timer);
  }
  await new Promise((resolve) => server?.listening ? server.close(resolve) : resolve());
  report.finishedAt = new Date().toISOString();
  await writeFile(join(artifacts, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify({ ...report, reportPath: join(artifacts, "report.json"), preservedIsolatedProfile: join(artifacts, "profile") }, null, 2));
}
