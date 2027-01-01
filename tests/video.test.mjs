import assert from "node:assert/strict";
import test from "node:test";
import { appendChunk } from "../extension/video-disk.js";
import { reserveIndex, webmIndex } from "../extension/video-webm.js";
import "../extension/camera-layout.js";
import { createMixer } from "../extension/video-media.js";

test("active-tab capture records the original track without full-frame JS composition", async () => {
  // Node provides no canvas, video generator or track processor. None are
  // needed to forward the screen, even when adjusting the camera geometry.
  const originals = { AudioContext: globalThis.AudioContext, MediaStream: globalThis.MediaStream };
  const screen = { kind: "video", stop() {} };
  const audio = { kind: "audio", stop() {} };
  globalThis.AudioContext = class {
    createMediaStreamDestination() { return { stream: { getAudioTracks: () => [audio] } }; }
    createConstantSource() { return { offset: {}, connect() {}, start() {} }; }
    close() {}
  };
  globalThis.MediaStream = class {
    constructor(tracks) { this.getTracks = () => tracks; }
  };
  try {
    const mixer = createMixer({ getVideoTracks: () => [screen], getTracks: () => [screen] },
      assert.fail, { captureTab: true });
    assert.equal(mixer.stream.getTracks()[0], screen);
    assert.equal(mixer.stream.getTracks()[1], audio);
    mixer.setPaused(true);
    mixer.moveCamera({ x: 0, y: 1, size: 30 });
    mixer.setPaused(false);
    assert.equal(mixer.stream.getTracks()[0], screen);
    assert.equal(await mixer.preview(), undefined);
    mixer.close();
  } finally {
    for (const [key, original] of Object.entries(originals)) {
      if (original === undefined) delete globalThis[key];
      else globalThis[key] = original;
    }
  }
});

test("camera coordinates stay inside portrait and landscape frames at both size limits", () => {
  const { box, layout } = globalThis.__VIBINK_CAMERA__;
  assert.deepEqual(layout(), { x: 1, y: 1, size: 20 });
  assert.deepEqual(layout({ x: -1, y: 2, size: 0 }), { x: 0, y: 1, size: 10 });
  assert.deepEqual(layout({ size: 80 }), { x: 1, y: 1, size: 40 });
  for (const [w, h] of [[320,640], [1920,1080], [800,800]]) {
    for (const x of [0, .5, 1]) {
      for (const size of [10, 20, 40]) {
        const position = layout({ x, y: 1-x, size });
        const { left, top, diameter } = box(position, w, h);
        assert.ok(left > 0 && top > 0 && left + diameter < w && top + diameter < h);
        const scaled = box(position, w * 2, h * 2);
        assert.equal(scaled.left, left * 2);
        assert.equal(scaled.top, top * 2);
        assert.equal(scaled.diameter, diameter * 2);
      }
    }
  }
});

// Streaming segment, empty Info, one video track and two SimpleBlocks.
const sample = Buffer.from(
  "1a45dfa3801853806701ffffffffffffff1549a966801654ae6b88ae86d78101838101" +
  "1f43b675ffe78100a3858100008000a3858103e80000", "hex");
const indexOf = bytes => webmIndex(bytes.length, (at, n) => bytes.subarray(at, at + n));

test("finishing WebM preserves frame offsets and indexes only keyframes", () => {
  const streaming = reserveIndex(sample);
  const { prefix, mediaStart, cueBytes, reserved } = indexOf(streaming);
  assert.equal(reserved, true);
  assert.equal(prefix.length, mediaStart);
  const head = Buffer.from(prefix);
  const duration = head.indexOf(Buffer.from("448988","hex"));
  assert.equal(head.readDoubleBE(duration + 3), 1020);
  assert.equal(Buffer.from(cueBytes).readUInt32BE(), 0x1c53bb6b);
  assert.equal(cueBytes[4] - 128, cueBytes[6] - 128 + 2);
  const result = Buffer.concat([head, streaming.subarray(mediaStart), cueBytes]);
  assert.equal(indexOf(result), null);
  const older = indexOf(sample);
  assert.equal(older.reserved, false);
  assert.deepEqual(Buffer.concat([older.prefix, sample.subarray(older.mediaStart), older.cueBytes]), result);
});

test("unknown or interrupted recordings stay available for raw playback", () => {
  const unknown = Uint8Array.of(1, 2, 3);
  assert.equal(reserveIndex(unknown), unknown);
  assert.throws(() => indexOf(sample.subarray(0,-1)), /Interrupted/);
});

test("Gallery rebuilds an interrupted legacy recording through its last complete block", () => {
  for (const source of [sample, reserveIndex(sample)]) {
    const complete = indexOf(source);
    for (const extra of ["a3", "a340", "a3858100", "1f43b675ffe78100a3858100"]) {
      const bytes = Buffer.concat([source, Buffer.from(extra, "hex")]);
      const result = webmIndex(bytes.length, (at, n) => bytes.subarray(at, at+n), 0, { recover: true });
      assert.equal(result.mediaEnd, source.length);
      assert.deepEqual(result.prefix, complete.prefix);
      assert.deepEqual(result.cueBytes, complete.cueBytes);
    }
  }
  const noKeyframe = sample.subarray(0, -8);
  assert.throws(() => webmIndex(noKeyframe.length, () => noKeyframe, 0, { recover: true }));
});

test("30 minutes of one-second chunks survive short writes and flush individually", () => {
  let count = 0, offset = 0;
  const data = new Uint8Array(1800 * 257);
  const file = {
    write(bytes, { at }) {
      const n = Math.min(bytes.length, 111);
      data.set(bytes.subarray(0, n), at);
      return n;
    },
    flush() { count++; },
  };
  for (let second = 0; second < 1800; second++) {
    const chunk = new Uint8Array(257).fill(second % 256);
    const next = appendChunk(file, chunk, offset);
    assert.deepEqual(data.subarray(offset, next), chunk);
    assert.equal(count, second + 1);
    offset = next;
  }
  assert.equal(offset, data.length);
});

test("disk failure cannot report a successful append", () => {
  assert.throws(() => appendChunk({write: () => 0}, new Uint8Array(16), 0), /Short disk write/);
  assert.throws(() => appendChunk({write: () => 16, flush() { throw new Error("Disk full"); }},
    new Uint8Array(16), 0), /Disk full/);
});
