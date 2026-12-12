import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, readFile, readdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import vm from "node:vm";
import { encodeGif, indexedPixels } from "../extension/gif.js";
import { createEvidenceStore, parseRecording } from "../bridge/evidence-store.mjs";
import { createWalkthroughCommands, walkthroughContext } from "../bridge/walkthrough.mjs";

const gifUrl = (frames = 2) => `data:image/gif;base64,${Buffer.from(encodeGif(2, 2, Array.from({ length: frames }, (_, i) => ({ pixels: Uint8Array.of(i, 7, 224, 255), delay: 125 })))).toString("base64")}`;

test("responsive recording uses private bounded frames and rejects stale or hidden-page requests",async()=>{
  const owner={tabId:2,pageInstanceId:"page",activationEpoch:3};
  const calls=[];let visible=2,present=false,paired=true;
  const context=vm.createContext({chrome:{
    runtime:{async sendMessage(message){calls.push(message);return {ok:true};}},
    offscreen:{async hasDocument(){return present;},async closeDocument(){present=false;},async createDocument(options){present=true;calls.push(options);}},
    tabs:{async query(){return [{id:visible}];}},tabCapture:{async getMediaStreamId(){throw Error("Must not use the letterboxed stream");}}
  }});
  vm.runInContext(await readFile(new URL("../extension/lifecycle.js", import.meta.url), "utf8"), context);
  vm.runInContext((await readFile(new URL("../extension/recording-controller.js",import.meta.url),"utf8")).replace(/^import .*;\r?\n/gm,"").replace("export function","function"),context);
  const rect={x:.1,y:.2,width:.3,height:.4};
  const viewport={async status(){return {mode:"mobile"};},async capture(tabId,area){assert.equal(tabId,2);assert.equal(area,rect);return "data:image/png;base64,fixture";}};
  const controller=context.createRecordingController({assertActivePage:async()=>owner,getBridgeSession:async()=>paired?{}:null,viewport});
  await assert.rejects(controller.handle({action:"start"},{tab:{id:2,windowId:1}}),/Select an area/);
  assert.equal(calls.length,0);
  await controller.handle({action:"start",pageInstanceId:"page",activationEpoch:3,rect},{tab:{id:2,windowId:1}});
  assert.equal(calls[0].reasons[0],"BLOBS");assert.ok(calls[1].firstFrame);assert.equal(calls[1].streamId,null);
  assert.ok((await controller.frame()).dataUrl);
  visible=9;await assert.rejects(controller.frame(),/Return to the Vibink tab/);visible=2;
  paired=false;await assert.rejects(controller.frame(),/Reconnect/);paired=true;
  let release,started;
  const capturing=new Promise(resolve=>{started=resolve;});
  viewport.capture=async()=>{started();return new Promise(resolve=>{release=()=>resolve("data:image/png;base64,late");});};
  const late=controller.frame();await capturing;
  const stopped=controller.stop(owner);release();
  await assert.rejects(late,/context changed/);await stopped;
  await assert.rejects(controller.frame(),/context changed/);
});

test("late cleanup from an old page cannot stop the successor recording", async () => {
  let closed = 0, present = false;
  const owner = { tabId: 2, pageInstanceId: "new-page", activationEpoch: 3 };
  const context = vm.createContext({ chrome: {
    runtime: { async sendMessage() { return { ok: true }; } },
    offscreen: { async hasDocument() { return present; }, async closeDocument() { present = false; closed++; }, async createDocument() { present = true; } },
    tabs: { async query() { return [{ id: 2 }]; } }, tabCapture: { async getMediaStreamId() { return "synthetic-stream"; } },
  } });
  vm.runInContext(await readFile(new URL("../extension/lifecycle.js", import.meta.url), "utf8"), context);
  vm.runInContext((await readFile(new URL("../extension/recording-controller.js", import.meta.url), "utf8")).replace(/^import .*;\r?\n/gm,"").replace("export function", "function"), context);
  const controller = context.createRecordingController({ assertActivePage: async () => owner, getBridgeSession: async () => ({}) });
  await controller.handle({ action: "start", pageInstanceId: owner.pageInstanceId, activationEpoch: owner.activationEpoch, rect:{x:0,y:0,width:.5,height:.5} }, { tab: { id: 2, windowId: 1 } });
  const old = { ...owner, pageInstanceId: "old-page", activationEpoch: 2 };
  const delayed = context.createRecordingController({
    assertActivePage: async (_sender, id) => id === old.pageInstanceId ? old : owner,
    getBridgeSession: async () => ({}),
  });
  await delayed.handle({ action:"start", ...owner, rect:{ x:0,y:0,width:.5,height:.5 } }, { tab:{ id:2,windowId:1 } });
  const before = closed;
  await delayed.handle({ action:"cancel", ...old }, { tab:{id:2,windowId:1} });
  assert.equal(closed, before);
  closed = 0;
  await controller.stop({ tabId: 1, pageInstanceId: "old-page", activationEpoch: 2 });
  assert.equal(closed, 0); assert.equal(present, true);
  await controller.stop(owner);
  assert.equal(closed, 1); assert.equal(present, false);
});

test("GIF output has bounded frames, actual delays, dimensions and infinite looping", () => {
  const gif = parseRecording(gifUrl());
  assert.equal(gif.frames, 2); assert.equal(gif.width, 2); assert.equal(gif.height, 2); assert.equal(gif.loop, true); assert.equal(gif.durationMs, 260);
  assert.deepEqual([...indexedPixels(Uint8Array.of(255, 0, 0, 255, 0, 255, 0, 255))], [224, 28]);
  assert.throws(() => parseRecording(gifUrl(1)), /looping animation/);
  assert.throws(() => parseRecording(gifUrl().slice(0, -4)), /Truncated|Invalid/);
  const bytes = Buffer.from(gif.bytes); bytes[6] = 255; bytes[7] = 255;
  assert.throws(() => parseRecording(`data:image/gif;base64,${bytes.toString("base64")}`), /dimensions/);
});

test("issue evidence survives store restart; failed commits leave no issue; retries do not overwrite", async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "vibink-evidence-test-")); t.after(() => rm(root, { recursive: true, force: true }));
  const store = createEvidenceStore({ root });
  const input = { issueId: `issue-${randomUUID()}`, walkthroughId: randomUUID(), title: "Panel clipped", concern: "Menu clips.", desiredResult: "Show the menu.",
    snapshot: { route: "/fixture", annotations: [{ type: "rectangle" }] }, capture: { data: "eHl6", mimeType: "image/png" }, recording: parseRecording(gifUrl()) };
  await assert.rejects(store.save({ ...input, stillCurrent: () => false }), /Sharing stopped/);
  assert.deepEqual(await readdir(root), []);
  const saved = await store.save(input);
  assert.equal(saved.alreadySaved, false);
  assert.equal((await store.save(input)).alreadySaved, true);
  await assert.rejects(store.save({ ...input, title: "Different" }), /different notes/);
  const restarted = createEvidenceStore({ root });
  assert.equal((await restarted.list()).length, 1);
  assert.equal((await restarted.read(input.issueId)).snapshot.route, "/fixture");
  assert.deepEqual(await readFile(path.join(saved.directory, "recording.gif")), input.recording.bytes);
  await assert.rejects(restarted.read("../../escape"), /Invalid issue/);
});

test("walkthrough commands bind session, selection and consent; timeouts do not authorize clearing", async () => {
  let state = { enabled: true, sessionId: "one", pageInstanceId: "page", activationEpoch: 1, contextRevision: 1, pageUrl: "https://fixture.test/", route: "/", sequence: 7, walkthrough: { id: "walk" } };
  const commands = createWalkthroughCommands({ getState: () => state, notify() {}, timeoutMs: 30 });
  const context = walkthroughContext(state);
  const first = commands.request("view", context);
  const id = commands.current().id;
  assert.throws(() => commands.accept(id, "other-session", {}), /another session/);
  assert.throws(() => commands.request("clear", context), /pending/);
  commands.accept(id, "one", { capture: "fixture" });
  assert.equal((await first).capture, "fixture");
  state = { ...state, sequence: 8 };
  assert.throws(() => commands.request("clear", context), /context changed/);
  const timeout = commands.request("view", walkthroughContext(state));
  state = { ...state, walkthrough: null };
  assert.equal(commands.current(), null);
  const keepAlive = setTimeout(() => {}, 100);
  await assert.rejects(timeout, /did not acknowledge/); clearTimeout(keepAlive);
});

test("repeated colors compress well below one byte per pixel", () => {
  const frame = { pixels:new Uint8Array(384 * 216), delay:125 };
  assert.ok(encodeGif(384,216,[frame,frame]).length < 4096);
});

test("high-entropy GIF frames stay within the evidence store budget at 80 frames", () => {
  const pixels = new Uint8Array(384 * 216);
  let seed = 17;
  for (let i=0; i<pixels.length; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    pixels[i] = seed >>> 24;
  }
  const frame = { pixels, delay:125 };
  const header = 801;
  const frameBytes = encodeGif(384,216,[frame]).length - header;
  assert.ok(header + frameBytes * 80 < 8 * 1024 * 1024);
});
