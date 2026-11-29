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

test("late cleanup from an old page cannot stop the successor recording", async () => {
  let closed = 0, present = false;
  const owner = { tabId: 2, pageInstanceId: "new-page", activationEpoch: 3 };
  const context = vm.createContext({ chrome: {
    runtime: { async sendMessage() { return { ok: true }; } },
    offscreen: { async hasDocument() { return present; }, async closeDocument() { present = false; closed++; }, async createDocument() { present = true; } },
    tabs: { async query() { return [{ id: 2 }]; } }, tabCapture: { async getMediaStreamId() { return "synthetic-stream"; } },
  } });
  vm.runInContext((await readFile(new URL("../extension/recording-controller.js", import.meta.url), "utf8")).replace("export function", "function"), context);
  const controller = context.createRecordingController({ assertActivePage: async () => owner, getBridgeSession: async () => ({}) });
  await controller.handle({ action: "start", pageInstanceId: owner.pageInstanceId, activationEpoch: owner.activationEpoch }, { tab: { id: 2, windowId: 1 } });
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
