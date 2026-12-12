import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFile, mkdtemp, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createCaptureHandoffs } from "../bridge/capture-handoff.mjs";
import { validateToolArguments } from "../bridge/vibink-bridge.mjs";

const source = await readFile(new URL("../extension/capture-controls.js", import.meta.url), "utf8");
function fixture(onCapture = () => {}) {
  class Element {
    constructor() { this.style = {}; this.dataset = {}; this.listeners = {}; this.children = []; this.attributes = {}; }
    append(...nodes) { this.children.push(...nodes); }
    setAttribute(key, value) { this.attributes[key] = value; }
    removeAttribute(key) { delete this.attributes[key]; }
    getAttribute(key) { return this.attributes[key]; }
    addEventListener(type, listener) { (this.listeners[type] ||= []).push(listener); }
    focus() {}
    setPointerCapture(id) { this.pointer = id; }
    hasPointerCapture(id) { return this.pointer === id; }
    releasePointerCapture() { this.pointer = null; }
    emit(type, values = {}) {
      const event = { isTrusted:true, button:0, pointerId:1, clientX:300, clientY:200, preventDefault() {}, stopPropagation() {}, ...values };
      for (const listener of this.listeners[type] || []) listener(event);
    }
  }
  const shadow = new Element(), host = new Element(), window = new Element();
  const sandbox = vm.createContext({ document:{ createElement:() => new Element() }, window, innerWidth:1000, innerHeight:800,
    setTimeout, clearTimeout, requestAnimationFrame:fn => fn(), AudioContext:class { constructor() { this.state = "suspended"; } resume() { return Promise.resolve(); } } });
  vm.runInContext(source, sandbox);
  const state = { enabled:true, tool:"select", sequence:1, areaSelection:{ rect:{ x:.2, y:.2, width:.3, height:.3 } } };
  let published = 0, committed = 0, captures = 0, current = true;
  const renderModes = [];
  let controls;
  controls = sandbox.__VIBINK_CAPTURE_CONTROLS__.create({ shadow, host, state,
    send:async () => { captures++; onCapture({ host, state, window }); return { ok:true, dataUrl:"data:image/png;base64,eHl6" }; },
    render:() => { renderModes.push(Object.hasOwn(host.attributes,"data-vibink-snapshot")); controls.refresh(); }, publishState:async () => { published++; }, onCommit:() => { committed++; }, isBusy:() => false });
  const editor = shadow.children.find(node => node.className === "vb-capture-editor");
  return { controls, state, editor, host, window, renderModes, transform:sandbox.__VIBINK_CAPTURE_CONTROLS__.transform,
    counts:() => ({ published, committed, captures }), current:() => current, invalidate:() => { current = false; } };
}
const plain = value => JSON.parse(JSON.stringify(value));

test("download names use safe site and route labels with capture time", () => {
  const sandbox=vm.createContext({});vm.runInContext(source,sandbox);
  const filename=sandbox.__VIBINK_CAPTURE_CONTROLS__.downloadFilename;
  const capturedAt=new Date(2026,11,9,13,30,45).getTime();
  assert.equal(filename({hostname:"app.lotpro.app",pathname:"/settings/api-keys?token=do-not-save#private",capturedAt}),"lotpro-settings-api-keys-2026-12-09-133045.png");
  assert.equal(filename({hostname:"www.example.co.uk",pathname:"/prints",capturedAt}),"example-prints-2026-12-09-133045.png");
  assert.equal(filename({hostname:"127.0.0.1",pathname:"/",capturedAt}),"local-app-page-2026-12-09-133045.png");
  assert.equal(filename({capturedAt}),"local-app-page-2026-12-09-133045.png");
  for(const segment of ["123456", "550e8400-e29b-41d4-a716-446655440000", "deadbeefdeadbeef", "aBcdEFghIJklMNopQRst", "bearer-credential", "test%40example.com", "%3C%3E%3A%22%5C%7C%3F%2A", "%broken"]) {
    assert.equal(filename({hostname:"app.lotpro.app",pathname:`/records/${segment}/prints`,capturedAt}),"lotpro-records-prints-2026-12-09-133045.png");
  }
});

test("area move and resize stay within the viewport without flipping edges", () => {
  const { transform } = fixture();
  const rect = { x:.2, y:.2, width:.3, height:.3 };
  assert.deepEqual(plain(transform(rect,"move",-2,2,.024,.03)), { x:0, y:.7, width:.3, height:.3 });
  for (const handle of ["nw","n","ne","e","se","s","sw","w"]) {
    for (const dx of [-2,0,2]) for (const dy of [-2,0,2]) {
      const next = transform(rect,handle,dx,dy,.024,.03);
      assert.ok(next.x >= 0 && next.y >= 0 && next.width > 0 && next.height > 0);
      assert.ok(next.x + next.width <= 1.000001 && next.y + next.height <= 1.000001);
    }
  }
});

test("drag cancel restores the area and page changes never resurrect it", () => {
  const f = fixture(), move = f.editor.children[0], before = plain(f.state.areaSelection.rect);
  move.emit("pointerdown"); move.emit("pointermove", { clientX:450, clientY:280 });
  assert.equal(f.controls.dragging, true);
  assert.notDeepEqual(plain(f.state.areaSelection.rect), before);
  move.emit("pointercancel");
  assert.deepEqual(plain(f.state.areaSelection.rect), before);
  assert.equal(f.counts().committed, 0);
  move.emit("pointerdown"); f.state.areaSelection = null; f.controls.refresh();
  move.emit("pointerup");
  assert.equal(f.state.areaSelection, null); assert.equal(f.controls.dragging, false);
});

test("keyboard controls commit bounded edits and disappear in interaction mode", () => {
  const f = fixture(), move = f.editor.children[0];
  move.emit("keydown", { key:"ArrowRight", shiftKey:true });
  assert.ok(Math.abs(f.state.areaSelection.rect.x - .21) < 1e-10);
  assert.equal(f.counts().committed, 1);
  f.state.tool = "hand"; f.controls.refresh(); assert.equal(f.editor.hidden, true);
});

test("a stale capture never requests a frame; capture lock prevents parallel shots", async () => {
  const f = fixture();
  const pending = f.controls.capture(null, f.current);
  await assert.rejects(f.controls.capture(null, f.current), /current screenshot/);
  f.invalidate();
  await assert.rejects(pending, /changed before capture/);
  assert.equal(f.counts().captures, 0);
  assert.equal(Object.hasOwn(f.host.attributes,"data-vibink-snapshot"), false);
});

test("capture hides its UI only during the shot and restores it on success and viewport change", async () => {
  const ok = fixture(({host}) => assert.equal(Object.hasOwn(host.attributes,"data-vibink-snapshot"),true));
  assert.equal(await ok.controls.capture(null, () => true),"data:image/png;base64,eHl6");
  assert.equal(Object.hasOwn(ok.host.attributes,"data-vibink-snapshot"),false);
  assert.equal(ok.editor.hidden,false);
  assert.deepEqual(ok.renderModes,[true,false]);
  const changed = fixture(({window}) => { window.scrollY = 400; });
  await assert.rejects(changed.controls.capture(null, () => true), /changed during capture/);
  assert.equal(Object.hasOwn(changed.host.attributes,"data-vibink-snapshot"),false);
  assert.equal(changed.editor.hidden,false);
  assert.deepEqual(changed.renderModes,[true,false]);
  const failed=fixture(()=>{throw new Error("Capture rejected");});
  await assert.rejects(failed.controls.capture(null,()=>true),/Capture rejected/);
  assert.deepEqual(failed.renderModes,[true,false]);
  assert.equal(Object.hasOwn(failed.host.attributes,"data-vibink-snapshot"),false);
});

test("crop schemas reject zero, negative, nonfinite and unbounded coordinates", () => {
  for (const rect of [ { x:0,y:0,width:0,height:.2 }, { x:-.1,y:0,width:.2,height:.2 },
    { x:0,y:0,width:.2,height:Infinity }, { x:0,y:0,width:2,height:.2 } ]) {
    assert.throws(() => validateToolArguments("vibink_get_view", { rect }));
  }
  assert.doesNotThrow(() => validateToolArguments("vibink_get_view", { region:"area" }));
  assert.throws(() => validateToolArguments("vibink_export_capture", { path:"arbitrary.png" }));
});

test("handoffs preserve exact bytes, are bounded and retry without duplicate files", async t => {
  const parent = await mkdtemp(path.join(os.tmpdir(),"vibink-handoff-test-"));
  const store = createCaptureHandoffs({ parent });
  t.after(async () => { await store.close(); await rm(parent,{ recursive:true,force:true }); });
  const capture = { id:"one", mimeType:"image/png", data:Buffer.from("image fixture").toString("base64"), rect:{ x:.1,y:.2,width:.3,height:.4 } };
  await assert.rejects(store.save(capture, () => false), /changed|stopped/);
  assert.deepEqual(await readdir(parent), []);
  const result = await store.save(capture);
  assert.equal((await readFile(result.path)).toString(),"image fixture");
  assert.deepEqual(await store.save(capture),result);
  assert.equal((await readdir(path.dirname(result.path))).length,1);
  for (const id of ["two","three","four"]) await store.save({ ...capture,id });
  await assert.rejects(store.save({ ...capture,id:"five" }), /Four handoffs/);
  assert.equal((await readdir(path.dirname(result.path))).length,4);
  await store.close(); assert.deepEqual(await readdir(parent),[]);
});

test("handoff rejects context changes during IO and prunes expired exports", async t => {
  const parent = await mkdtemp(path.join(os.tmpdir(),"vibink-handoff-test-"));
  let now = 1000;
  const store = createCaptureHandoffs({ parent, now:() => now, ttlMs:60000 });
  t.after(async () => { await store.close(); await rm(parent,{ recursive:true,force:true }); });
  const capture = { id:"one", mimeType:"image/png", data:"eHl6" };
  let checks = 0;
  await assert.rejects(store.save(capture, () => ++checks === 1), /changed|stopped/);
  const saved = await store.save(capture); now += 60001;
  const replacement = await store.save({ ...capture,id:"two" });
  await assert.rejects(readFile(saved.path), { code:"ENOENT" });
  assert.equal((await readFile(replacement.path)).toString(),"xyz");
});

test("a locked expired handoff is retried without requiring another export", async t => {
  const parent = await mkdtemp(path.join(os.tmpdir(),"vibink-lock-test-"));
  let attempts = 0, removed = false;
  const store = createCaptureHandoffs({parent, ttlMs:20, deleteFile: async file => {
    if (++attempts === 1) throw Object.assign(Error("locked"), {code:"EBUSY"});
    await rm(file);
    removed = true;
  }});
  t.after(async () => { await store.close(); await rm(parent,{ recursive:true,force:true }); });
  const saved = await store.save({ id:"one", mimeType:"image/png", data:"eHl6" });
  for (let i=0; i<40 && !removed; i++) await new Promise(resolve=>setTimeout(resolve,50));
  assert.equal(attempts,2);
  await assert.rejects(readFile(saved.path),{code:"ENOENT"});
});
