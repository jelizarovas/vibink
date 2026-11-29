import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";
import { parseConnectionString } from "../extension/connection-string.js";

const valid = "http://127.0.0.1:59645?pin=012345";
const tick = () => new Promise(resolve => setImmediate(resolve));
async function harness({ permission = true, pairError = null, configureError = null, delayedStatus = false, clipboard = async () => valid, writeClipboard = async () => {} } = {}) {
  const elements = new Map(), calls = [], windowEvents = {}, timers = new Set();
  let paired = false, closed = false, finishStatus;
  const document = { body: { dataset: {} }, activeElement: null,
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
  const status = () => ({ ok:true,health:{ok:true},paired,config:{baseUrl:"http://127.0.0.1:59645"} });
  const context = vm.createContext({ document, URL, parseConnectionString,
    setTimeout(fn) { timers.add(fn); return fn; }, clearTimeout(fn) { timers.delete(fn); },
    window: { close() { closed = true; }, confirm: () => true, addEventListener(type,fn) { windowEvents[type] = fn; } },
    navigator: { clipboard: { writeText: writeClipboard, readText: clipboard } },
    chrome: { permissions: { async request(value) { calls.push({ type: "permission", ...value }); return permission; } },
      runtime: { id: "a".repeat(32), sendMessage(message, callback) {
        calls.push(message);
        if (message.type === "VIBINK_GET_STATUS") { if (delayedStatus) finishStatus=()=>callback(status()); else callback(status()); }
        else if (message.type === "VIBINK_CONFIGURE_BRIDGE") callback(configureError ? {ok:false,error:configureError} : {ok:true});
        else if (message.type === "VIBINK_PAIR") { if (!pairError) paired = true; callback(pairError ? {ok:false,error:pairError} : {ok:true}); }
        else if (message.type === "VIBINK_DISCONNECT") { paired=false; callback({ok:true}); }
        else if (message.type === "VIBINK_TOGGLE_ACTIVE") callback({ok:false,error:"Open an ordinary webpage."});
        else callback({ok:true});
      } },
    },
  });
  const source = (await readFile(new URL("../extension/popup.js",import.meta.url),"utf8")).replace(/^import .*;\r?\n/gm, "");
  vm.runInContext(source, context);
  await tick();
  const input = elements.get("#connection-string");
  return { elements, calls, document, input, windowEvents, finishStatus:()=>finishStatus(), fireTimers() { for (const fn of timers) fn(); timers.clear(); }, get closed() { return closed; },
    async submit(value = valid) { input.value=value; elements.get("#connection-form").handlers.submit({preventDefault(){}}); await tick(); },
  };
}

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
  assert.deepEqual(h.calls.slice(1).map(c=>c.type),["permission","VIBINK_CONFIGURE_BRIDGE","VIBINK_PAIR","VIBINK_TOGGLE_ACTIVE"]);
  assert.equal(h.calls[2].baseUrl,"http://127.0.0.1:59645");
  assert.equal(h.calls[3].pin,"012345");
  assert.equal(JSON.stringify(h.calls[1]).includes("012345"),false);
  assert.equal(JSON.stringify(h.calls[2]).includes("012345"),false);
  assert.equal(h.input.value,"");
  assert.equal(h.document.body.dataset.connectionState,"paired");
  assert.equal(h.elements.get("#connected-actions").hidden,false);
  assert.equal(h.elements.get("#connection-form").hidden,true);
  assert.match(h.elements.get("#message").textContent,/Connected/);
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
  assert.match(expired.elements.get("#message").textContent,/expired/);
  assert.equal(expired.input.disabled,false); assert.equal(expired.input.value,valid);
  expired.windowEvents.pagehide(); assert.equal(expired.input.value,"");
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
  assert.equal([...html.matchAll(/<input\b/g)].length,1);
  assert.match(html, /<form[^>]+method="post"/); assert.match(html,/form-action 'none'/);
  assert.match(html,/for="connection-string"/); assert.match(html,/aria-describedby="connection-hint"/);
  assert.doesNotMatch(html, /find-tasks|local-task|pairing-pin|<details|build-origin|build-fingerprint/);
  assert.match(html,/aria-label="Close popup"/); assert.match(html,/aria-label="Help"/); assert.match(html,/aria-label="Vibink on GitHub"/);
  assert.match(html,/id="status-label"[^>]+role="img"/); assert.match(html,/id="installed-version"/);
  assert.match(css,/min-block-size: 48px/); assert.match(css,/:focus-visible/);
  assert.doesNotMatch(source,/VIBINK_FIND_TASKS|chrome\.storage|fetch\(|chrome\.tabs/);
  for(const match of source.matchAll(/document\.querySelector\("#([^"\)]+)"\)/g)) assert.ok(html.includes(`id="${match[1]}"`), match[1]);
});
