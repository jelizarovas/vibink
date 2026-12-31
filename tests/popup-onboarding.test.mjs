import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";
import { parseConnectionString } from "../extension/connection-string.js";

const valid = "http://127.0.0.1:59645?pin=012345";
const tick = () => new Promise(resolve => setImmediate(resolve));
async function harness({ permission = true, pairError = null, configureError = null, delayedStatus = false, clipboard = async () => valid, writeClipboard = async () => {}, offline = false, confirmReset = true, resetError = null, recovered = false, disconnectError = null } = {}) {
  const elements = new Map(), calls = [], windowEvents = {}, timers = new Set(), intervals = new Set(), preferences = {};
  let paired = false, closed = false, finishStatus;
  let bridgeOffline = offline, storedSession = offline, statusReads = 0;
  const document = { body: { dataset: {} }, activeElement: null,
    addEventListener(type, handler) { windowEvents[type] = handler; },
    querySelector(selector) {
      if (!elements.has(selector)) elements.set(selector, {
        value: "", textContent: selector === "#prompt-label" ? "Connect Vibink to this chat." : "", hidden: false, inert: selector === "#agent-prompt-panel", disabled: false, dataset: {}, attrs: {}, handlers: {},
        classList: { toggle() {} }, setAttribute(key,value) { this.attrs[key] = value; },
        setCustomValidity(value) { this.validationMessage = value; }, focus() { document.activeElement = this; }, select() { this.selected = true; },
        setSelectionRange(start, end) { this.selectionStart = start; this.selectionEnd = end; },
        addEventListener(type,handler) { this.handlers[type] = handler; },
      });
      return elements.get(selector);
    },
  };
  const status = () => { if (++statusReads > 1 && recovered) bridgeOffline = false; return { ok:true,health:{ok:!bridgeOffline},hasStoredSession:storedSession,paired:paired || storedSession && !bridgeOffline,config:{baseUrl:"http://127.0.0.1:59645"} }; };
  const context = vm.createContext({ document, URL, parseConnectionString,
    setTimeout(fn) { timers.add(fn); return fn; }, clearTimeout(fn) { timers.delete(fn); },
    setInterval(fn) { intervals.add(fn); return fn; }, clearInterval(fn) { intervals.delete(fn); },
    window: { close() { closed = true; }, confirm() { calls.push({type:"confirm"}); return confirmReset; }, addEventListener(type,fn) { windowEvents[type] = fn; } },
    navigator: { clipboard: { writeText: writeClipboard, readText: clipboard } },
    chrome: { storage: { local: { async get(){return preferences;},async set(values){Object.assign(preferences,values);} } }, permissions: { async request(value) { calls.push({ type: "permission", ...value }); return permission; } },
      runtime: { id: "a".repeat(32), sendMessage(message, callback) {
        calls.push(message);
        if (message.type === "VIBINK_GET_STATUS") { if (delayedStatus) finishStatus=()=>callback(status()); else callback(status()); }
        else if (message.type === "VIBINK_CONFIGURE_BRIDGE") callback(configureError ? {ok:false,error:configureError} : {ok:true});
        else if (message.type === "VIBINK_PAIR") { if (!pairError) paired = true; callback(pairError ? {ok:false,error:pairError} : {ok:true}); }
        else if (message.type === "VIBINK_DISCONNECT") { if (!disconnectError) paired=false; callback(disconnectError ? {ok:false,error:disconnectError} : {ok:true}); }
        else if (message.type === "VIBINK_FORGET_OFFLINE_SESSION") { if (!resetError) { storedSession=false; bridgeOffline=false; } callback(resetError ? {ok:false,error:resetError} : {ok:true}); }
        else if (message.type === "VIBINK_TOGGLE_ACTIVE") callback({ok:false,error:"Open an ordinary webpage."});
        else callback({ok:true});
      } },
    },
  });
  const source = (await readFile(new URL("../extension/popup.js",import.meta.url),"utf8")).replace(/^import .*;\r?\n/gm, "");
  vm.runInContext(source, context);
  await tick();
  const input = elements.get("#connection-string");
  return { elements, calls, document, input, windowEvents, preferences, async pollRecovery() { for (const fn of intervals) fn(); await tick(); }, finishStatus:()=>finishStatus(), fireTimers() { for (const fn of timers) fn(); timers.clear(); }, get closed() { return closed; },
    async submit(value = valid) { input.value=value; elements.get("#connection-form").handlers.submit({preventDefault(){}}); await tick(); },
  };
}

test("unpaired and offline users can open a local toolbar without touching pairing", async () => {
  for (const offline of [false, true]) {
    const h = await harness({offline});
    const button = h.elements.get("#open-local");
    assert.equal(button.hidden, false);
    await button.handlers.click({isTrusted:false});
    assert.equal(h.closed, false);
    await button.handlers.click({isTrusted:true});
    assert.equal(h.closed, true);
    assert.deepEqual(h.calls.map(m => m.type), ["VIBINK_GET_STATUS", "VIBINK_OPEN_LOCAL"]);
  }
});

test("one connection string separates the PIN from the permitted request origin", () => {
  assert.deepEqual(parseConnectionString(valid), { baseUrl:"http://127.0.0.1:59645", originPattern:"http://127.0.0.1:59645/*", pin:"012345" });
  for (const host of ["localhost", "10.0.0.2", "172.16.0.2", "192.168.1.2", "[::1]", "[fd00::1]"]) {
    assert.equal(parseConnectionString(`http://${host}:59645/?pin=012345`).pin, "012345");
  }
  for (const value of ["", "59645", "http://127.0.0.1:59645", "http://127.0.0.1:59645?pin=12345",
    "http://127.0.0.1:59645?pin=123456&pin=654321", "http://127.0.0.1:59645?pin=123456&extra=x",
    "http://127.0.0.1:59645/pair?pin=123456", "http://127.0.0.1:59645?pin=123456#x",
    "http://user:pass@127.0.0.1:59645?pin=123456", "https://127.0.0.1:59645?pin=123456",
    "http://127.0.0.1.example.com:59645?pin=123456", "http://8.8.8.8:59645?pin=123456",
    "http://localhost?pin=123456", "http://127.0.0.1:0?pin=123456", "http://127.0.0.1:70000?pin=123456",
    "http://127.0.0.1:59645?pin=123 456", "x".repeat(513)]) assert.throws(()=>parseConnectionString(value), undefined, value);
});

test("popup connects only on submit, requests permission first and never persists or fetches a PIN-bearing URL", async () => {
  const h=await harness();
  h.input.value=valid; h.input.handlers.input(); await tick();
  assert.deepEqual(h.calls.map(c=>c.type),["VIBINK_GET_STATUS"]);
  await h.submit();
  assert.deepEqual(h.calls.slice(1).map(c=>c.type),["permission","VIBINK_GET_STATUS","VIBINK_CONFIGURE_BRIDGE","VIBINK_PAIR","VIBINK_TOGGLE_ACTIVE"]);
  assert.equal(h.calls[3].baseUrl,"http://127.0.0.1:59645");
  assert.equal(h.calls[4].pin,"012345");
  assert.equal(JSON.stringify(h.calls[1]).includes("012345"),false);
  assert.equal(JSON.stringify(h.calls[3]).includes("012345"),false);
  assert.equal(h.input.value,"");
  assert.equal(h.document.body.dataset.connectionState,"paired");
  assert.equal(h.elements.get("#connected-actions").hidden,false);
  assert.equal(h.elements.get("#connection-form").hidden,true);
  assert.equal(h.elements.get("#message").textContent,"");
  assert.equal(h.elements.get("#prompt-label").textContent,"Page restricted. Get help.");
});

test("invalid input, denied permission, configuration failure and expired PIN remain recoverable", async () => {
  const invalid=await harness(); await invalid.submit("https://example.com?pin=123456");
  assert.equal(invalid.calls.length,1); assert.equal(invalid.elements.get("#pair").disabled,true);
  assert.equal(invalid.elements.get("#message").textContent, "");
  for (const value of ["", "http://127.0.0.1:59645?pin=12", "http://example.com:59645?pin=123456", valid]) {
    invalid.input.value = value; invalid.input.handlers.input();
    assert.equal(invalid.elements.get("#pair").disabled, value !== valid);
    assert.equal(invalid.elements.get("#message").textContent, "");
  }
  invalid.input.value = ""; invalid.input.handlers.input();
  assert.equal(invalid.elements.get("#pair").disabled, true);
  const denied=await harness({permission:false}); await denied.submit();
  assert.deepEqual(denied.calls.map(c=>c.type),["VIBINK_GET_STATUS","permission"]);
  assert.equal(denied.input.disabled,false); assert.equal(denied.input.value,valid);
  const failed=await harness({configureError:"Existing session could not be revoked"}); await failed.submit();
  assert.equal(failed.calls.some(c=>c.type==="VIBINK_PAIR"),false);
  assert.match(failed.elements.get("#message").textContent,/revoked/);
  const expired=await harness({pairError:"The PIN has expired"}); await expired.submit();
  assert.match(expired.elements.get("#prompt-label").textContent,/expired/);
  assert.equal(expired.elements.get("#message").textContent, "");
  assert.equal(expired.input.disabled,false); assert.equal(expired.input.value,valid);
  expired.windowEvents.pagehide(); assert.equal(expired.input.value,"");
});

test("Connect handles offline recovery with confirmation and a guarded reset, without extra action buttons", async () => {
  const h = await harness({offline:true});
  assert.equal(h.elements.get("#prompt-label").textContent, "Connection saved. Waiting for bridge…");
  await h.submit();
  assert.deepEqual(h.calls.slice(1).map(c=>c.type), ["permission","VIBINK_GET_STATUS","confirm","VIBINK_FORGET_OFFLINE_SESSION","VIBINK_CONFIGURE_BRIDGE","VIBINK_PAIR","VIBINK_TOGGLE_ACTIVE"]);
  const cancel = await harness({offline:true,confirmReset:false}); await cancel.submit();
  assert.equal(cancel.calls.some(c=>c.type==="VIBINK_FORGET_OFFLINE_SESSION"),false);
  assert.equal(cancel.calls.some(c=>c.type==="VIBINK_CONFIGURE_BRIDGE"),false);
  assert.equal(cancel.input.value,valid);
  const refused = await harness({offline:true,resetError:"Bridge is reachable. Use Disconnect."}); await refused.submit();
  assert.equal(refused.calls.some(c=>c.type==="VIBINK_PAIR"),false);
  assert.equal(refused.calls.some(c=>c.type==="VIBINK_CONFIGURE_BRIDGE"),false);
  const online = await harness({offline:true,recovered:true}); await online.submit();
  assert.equal(online.calls.some(c=>c.type==="confirm"||c.type==="VIBINK_FORGET_OFFLINE_SESSION"),false);
  assert.equal(online.calls.some(c=>c.type==="VIBINK_PAIR"),true);
});

test("saved session reconnects without a PIN and offline status recovers automatically", async () => {
  const resume = await harness({offline:true,recovered:true});
  assert.equal(resume.elements.get("#pair").disabled,false);
  await resume.submit("");
  assert.ok(resume.calls.some(call=>call.type==="VIBINK_TOGGLE_ACTIVE"));
  assert.equal(resume.calls.some(call=>/PAIR|CONFIGURE|FORGET/.test(call.type)),false);
  const automatic = await harness({offline:true,recovered:true});
  await automatic.pollRecovery();
  assert.equal(automatic.elements.get("#status-label").attrs["aria-label"],"Connected");
  assert.equal(automatic.calls.some(call=>/PAIR|CONFIGURE|FORGET/.test(call.type)),false);
  const waiting = await harness({offline:true});
  await waiting.submit("");
  assert.match(waiting.elements.get("#message").textContent,/no new PIN needed/);
  assert.equal(waiting.calls.some(call=>/PAIR|CONFIGURE|FORGET/.test(call.type)),false);
});

test("recovery prompts include the current problem, match expanded text, and preserve existing pairing on restricted pages", async () => {
  for (const scenario of [
    { options:{offline:true}, problem:/local bridge is unreachable/ },
    { options:{pairError:"The PIN has expired"}, submit:true, problem:/pairing PIN expired/ },
    { options:{permission:false}, submit:true, problem:/denied Vibink permission/ },
    { options:{}, submit:true, problem:/Chrome blocked its toolbar/ },
    { options:{disconnectError:"Bridge not reachable"}, submit:true, disconnect:true, problem:/could not confirm disconnection/ },
  ]) {
    let copied;
    const h = await harness({...scenario.options, writeClipboard: async value => { copied=value; }});
    if (scenario.submit) await h.submit();
    if (scenario.disconnect) await h.elements.get("#disconnect").handlers.click();
    await h.elements.get("#copy-agent-prompt").handlers.click();
    assert.match(copied,scenario.problem);
    assert.equal(copied,h.elements.get("#agent-prompt-fallback").value);
    assert.match(copied,/extension ID is a{32}/);
    assert.equal(copied.includes("012345"),false);
    h.fireTimers(); assert.notEqual(h.elements.get("#prompt-label").textContent,"Prompt copied");
    if (scenario.problem.source.includes("Chrome blocked")) {
      assert.match(copied,/Keep the current pairing/);
      assert.doesNotMatch(copied,/Call vibink_connection_info/);
      assert.equal(h.document.body.dataset.connectionState,"paired");
    }
    if (scenario.disconnect) assert.equal(h.document.body.dataset.connectionState,"paired");
  }
});

test("late status never overwrites typed credentials and Close does not disconnect", async () => {
  const h=await harness({delayedStatus:true}); h.input.value=valid; h.input.handlers.input();
  h.finishStatus(); await tick(); assert.equal(h.input.value,valid);
  h.elements.get("#close-popup").handlers.click(); assert.equal(h.closed,true);
  assert.equal(h.calls.some(c=>c.type==="VIBINK_DISCONNECT"),false);
});

test("Disconnect delegates revocation and returns to the one-field form", async () => {
  const h=await harness(); await h.submit();
  await h.elements.get("#disconnect").handlers.click();
  assert.equal(h.calls.filter(c=>c.type==="VIBINK_DISCONNECT").length,1);
  assert.equal(h.document.body.dataset.connectionState,"ready");
  assert.equal(h.elements.get("#connection-form").hidden,false);
  assert.equal(h.elements.get("#message").textContent,"Disconnected.");
});

test("Paste reads only on click, never connects automatically and preserves newer typing", async () => {
  let reads = 0, finishPaste;
  const h = await harness({ clipboard: async () => { reads++; return ` \n\t${valid}\r\n `; } });
  assert.equal(reads, 0);
  await h.elements.get("#paste-connection").handlers.click();
  assert.equal(h.input.value, valid); assert.equal(reads, 1);
  assert.equal(h.elements.get("#pair").disabled, false);
  assert.equal(h.calls.some(call => call.type === "VIBINK_PAIR"), false);
  const denied = await harness({ clipboard: async () => { throw Error("denied"); } });
  await denied.elements.get("#paste-connection").handlers.click();
  assert.match(denied.elements.get("#message").textContent, /Ctrl\+V/);
  const delayed = await harness({ clipboard: () => new Promise(resolve => { finishPaste = resolve; }) });
  const paste = delayed.elements.get("#paste-connection").handlers.click();
  delayed.input.value = "newer input"; delayed.input.handlers.input();
  finishPaste(valid); await paste; assert.equal(delayed.input.value, "newer input");
});

test("keyboard paste trims surrounding whitespace, preserves selected replacement and enforces the length limit", async () => {
  const h = await harness();
  let prevented = false;
  const paste = text => h.input.handlers.paste({ preventDefault() { prevented = true; }, clipboardData: { getData: () => text } });
  paste(` \n\t${valid}\r\n `);
  assert.equal(prevented, true); assert.equal(h.input.value, valid);
  assert.equal(h.elements.get("#pair").disabled, false);
  h.input.setSelectionRange(valid.length - 6, valid.length);
  paste(" 654321 "); assert.equal(h.input.value, valid.slice(0, -6) + "654321");
  assert.equal(h.input.selectionStart, h.input.value.length);
  const before = h.input.value;
  paste("x".repeat(513)); assert.equal(h.input.value, before);
  assert.match(h.elements.get("#message").textContent, /too long/);
  assert.equal(h.calls.some(call => call.type === "VIBINK_PAIR"), false);
});

test("agent prompt includes this browser's extension ID and can be copied manually if clipboard access fails", async () => {
  let copied;
  const h = await harness({ writeClipboard: async text => { copied = text; } });
  await h.elements.get("#copy-agent-prompt").handlers.click();
  assert.match(copied, new RegExp(`extension ID is ${"a".repeat(32)}`));
  assert.match(copied, /vibink_connection_info/);
  assert.match(copied, /http:\/\/IP:port\?pin=PIN/);
  assert.match(copied, /Preserve other authorized extension IDs/);
  assert.equal(h.elements.get("#prompt-label").textContent, "Prompt copied");
  assert.equal(h.elements.get("#message").textContent, "");
  h.fireTimers(); assert.equal(h.elements.get("#prompt-label").textContent, "Connect Vibink to this chat.");
  const toggle = h.elements.get("#toggle-agent-prompt"), preview = h.elements.get("#agent-prompt-fallback"), panel = h.elements.get("#agent-prompt-panel");
  toggle.handlers.click(); assert.equal(panel.inert, false); assert.equal(preview.value, copied);
  assert.equal(panel.dataset.expanded, "true"); assert.equal(panel.attrs["aria-hidden"], "false");
  assert.equal(toggle.attrs["aria-expanded"], "true");
  toggle.handlers.click(); assert.equal(panel.inert, true); assert.equal(toggle.attrs["aria-expanded"], "false");
  assert.equal(panel.dataset.expanded, "false"); assert.equal(panel.attrs["aria-hidden"], "true");
  assert.equal(h.calls.some(call => call.type === "VIBINK_PAIR"), false);
  const denied = await harness({ writeClipboard: async () => { throw Error("denied"); } });
  await denied.elements.get("#copy-agent-prompt").handlers.click();
  const fallback = denied.elements.get("#agent-prompt-fallback");
  assert.equal(denied.elements.get("#agent-prompt-panel").inert, false); assert.equal(fallback.selected, true);
  assert.equal(fallback.value, copied); assert.equal(denied.document.activeElement, fallback);
});

test("popup exposes a single labeled field, compact header controls and no build panel", async () => {
  const [html,css,source]=await Promise.all(["popup.html","popup.css","popup.js"].map(file=>readFile(new URL(`../extension/${file}`,import.meta.url),"utf8")));
  assert.equal([...html.matchAll(/<input\b[^>]*type="text"/g)].length,1);
  assert.match(html, /<form[^>]+method="post"/); assert.match(html,/form-action 'none'/);
  assert.match(html,/for="connection-string"/); assert.match(html,/aria-describedby="connection-hint"/);
  assert.doesNotMatch(html, /find-tasks|local-task|pairing-pin|<details|build-origin|build-fingerprint|offline-actions|forget-offline|id="retry"/);
  assert.match(html,/aria-label="Close popup"/); assert.match(html,/aria-label="Help"/); assert.match(html,/aria-label="Vibink on GitHub"/);
  assert.match(html,/id="status-label"[^>]+role="img"/); assert.match(html,/id="installed-version"/);
  assert.match(css,/min-block-size: 48px/); assert.match(css,/:focus-visible/);
  assert.doesNotMatch(source,/VIBINK_FIND_TASKS|fetch\(|chrome\.tabs/);
  for(const match of source.matchAll(/document\.querySelector\("#([^"\)]+)"\)/g)) assert.ok(html.includes(`id="${match[1]}"`), match[1]);
});

test("popup settings persist only the recording shortcut preference",async()=>{
  const h=await harness(),toggle=h.elements.get("#recording-shortcut");
  assert.equal(toggle.checked,true);assert.equal(toggle.disabled,false);
  toggle.checked=false;await toggle.handlers.change();
  assert.deepEqual(h.preferences,{"vibink.recordingShortcut":false});
  toggle.checked=true;await toggle.handlers.change();assert.equal(h.preferences["vibink.recordingShortcut"],true);
});
