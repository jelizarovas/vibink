import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

const taskId = "a".repeat(32);
const endpoint = "http://127.0.0.1:59650";

async function harness(fetchImpl) {
  const local = { "vibink.bridge": { baseUrl: "http://127.0.0.1:59645" } };
  const session = {};
  const area = (values) => ({
    async get(key) { return { [key]: values[key] }; },
    async set(data) { Object.assign(values, data); },
    async remove(key) { delete values[key]; },
  });
  const event = { addListener() {} };
  const chrome = {
    debugger: { onDetach:event },
    offscreen: { async hasDocument() { return false; } },
    storage: { local: area(local), session: area(session) },
    permissions: { async contains() { return true; } },
    tabs: { async query() { return []; }, async sendMessage() { return { ok: true }; },
      onActivated: event, onRemoved: event, onUpdated: event },
    action: { onClicked: event, async setPopup() {}, async setBadgeText() {},
      async setBadgeBackgroundColor() {}, async setTitle() {} },
    commands: { onCommand: event },
    runtime: { id: "a".repeat(32), onInstalled: event, onMessage: event,
      getURL: (path) => `chrome-extension://${"a".repeat(32)}/${path}` },
  };
  const context = vm.createContext({ chrome, fetch: fetchImpl, URL, Headers, Response, TextDecoder,
    Uint8Array, AbortController, setTimeout, clearTimeout, console });
  context.isPrivateHostname = (await import("../extension/shared-network.js")).isPrivateHostname;
  for (const file of ["compat.js", "lifecycle.js"]) {
    vm.runInContext(await readFile(new URL(`../extension/${file}`, import.meta.url), "utf8"), context);
  }
  vm.runInContext((await readFile(new URL("../extension/recording-controller.js", import.meta.url), "utf8")).replace(/^import .*;\r?\n/gm,"").replace("export function", "function"), context);
  vm.runInContext((await readFile(new URL("../extension/viewport-controller.js", import.meta.url), "utf8")).replace(/^import .*;\r?\n/gm,"").replace(/^export /gm,""), context);
  const source = (await readFile(new URL("../extension/background.js", import.meta.url), "utf8"))
    .replace(/^import .*;\r?\n/gm, "")
    .replace("void syncActionMode();", "");
  vm.runInContext(`const DEFAULT_BRIDGE_URL = 'http://127.0.0.1:59645';
    const TASK_DIRECTORY_URL = 'http://127.0.0.1:59644';\n${source}
    globalThis.testApi = { configureBridge, pairBridge, findLocalTasks, restoreActivePageAfterNavigation, syncActionMode };`, context);
  return { api: context.testApi, local, session, chrome };
}
const json = (data, status = 200) => new Response(JSON.stringify(data), { status });

test("action refresh skips stale tab IDs after a tab closes", async () => {
  const { api, chrome } = await harness();
  const updated = [];
  chrome.tabs.query = async () => [{ id: 9 }];
  chrome.action.setIcon = async ({ tabId }) => updated.push(tabId);
  await api.syncActionMode({ resetTabIds: [42] });
  assert.deepEqual(updated, [9]);
});

test("switching tasks verifies identity and revokes the old authenticated session before saving the new address", async () => {
  const calls = [];
  const h = await harness(async (url, options) => {
    calls.push({ url, options });
    if (url === `${endpoint}/health`) return json({ ok: true, name: "vibink", taskId });
    if (url.endsWith("/disconnect")) return json({ ok: true });
    throw new Error(`Unexpected URL ${url}`);
  });
  h.session["vibink.session"] = { token: "old-token", sessionId: "old", expiresAt: Date.now() + 10000 };
  await h.api.configureBridge(endpoint, taskId);
  assert.deepEqual(calls.map((call) => call.url), [`${endpoint}/health`, "http://127.0.0.1:59645/disconnect"]);
  assert.equal(calls[1].options.headers.get("Authorization"), "Bearer old-token");
  assert.equal(h.local["vibink.bridge"].baseUrl, endpoint);
  assert.equal(h.session["vibink.session"], undefined);
  assert.equal(h.session["vibink.selectedTask"].taskId, taskId);
});

test("failed revocation preserves the old task and session", async () => {
  const h = await harness(async (url) => url.endsWith("/health")
    ? json({ ok: true, name: "vibink", taskId }) : json({ error: "offline" }, 503));
  h.session["vibink.session"] = { token: "old-token", sessionId: "old", expiresAt: Date.now() + 10000 };
  await assert.rejects(h.api.configureBridge(endpoint, taskId), /could not be revoked/);
  assert.equal(h.local["vibink.bridge"].baseUrl, "http://127.0.0.1:59645");
  assert.equal(h.session["vibink.session"].token, "old-token");
  assert.equal(h.session["vibink.selectedTask"], undefined);
});

test("a reused port never silently pairs to a different discovered task", async () => {
  const calls = [];
  const h = await harness(async (url) => {
    calls.push(url);
    return json({ ok: true, name: "vibink", taskId: "b".repeat(32) });
  });
  h.local["vibink.bridge"] = { baseUrl: endpoint };
  h.session["vibink.selectedTask"] = { baseUrl: endpoint, taskId };
  await assert.rejects(h.api.pairBridge("000000"), /task has stopped or changed/);
  assert.deepEqual(calls, [`${endpoint}/health`]);
  assert.equal(h.session["vibink.session"], undefined);
});

test("discovery rejects remote endpoints, expired leases and oversized directory responses", async () => {
  let oversized = false;
  const h = await harness(async () => oversized ? json({ extra: "x".repeat(17000) }) : json({ ok: true, tasks: [
    { taskId, baseUrl: endpoint, expiresAt: Date.now() + 10000, label: "Untrusted page title" },
    { taskId, baseUrl: "http://192.168.50.20:59645", expiresAt: Date.now() + 10000 },
    { taskId, baseUrl: endpoint, expiresAt: Date.now() - 1000 },
  ] }));
  const result = await h.api.findLocalTasks();
  assert.equal(result.tasks.length, 1);
  assert.equal(result.tasks[0].label, "Task aaaaaa");
  oversized = true;
  await assert.rejects(h.api.findLocalTasks(), /too large/);
});

test("failed reinjection releases the preview and preserves the paired session", async () => {
  const { api, chrome, session } = await harness(async () => json({ok:true}));
  const calls = [];
  const origin = "https://example.test";
  session["vibink.session"] = { token:"fixture", sessionId:"test", expiresAt:Date.now()+60000 };
  session["vibink.activePage"] = { tabId:42, pageInstanceId:"page", activationEpoch:3, origin, navigationPending:true };
  session["vibink.viewport"] = { tabId:42, origin, mode:"mobile" };
  chrome.tabs.get = async () => ({id:42, url:origin + "/", status:"complete"});
  chrome.tabs.sendMessage = async () => { throw Error("missing content script"); };
  chrome.scripting = { async executeScript() { throw Error("Cannot access page"); } };
  chrome.debugger.sendCommand = async (_, command) => calls.push(command);
  chrome.debugger.detach = async target => calls.push(target.tabId);
  await api.restoreActivePageAfterNavigation(42);
  assert.deepEqual(calls, ["Emulation.clearDeviceMetricsOverride", 42]);
  assert.equal(session["vibink.viewport"], undefined);
  assert.equal(session["vibink.activePage"], undefined);
  assert.equal(session["vibink.session"].sessionId, "test");
});
