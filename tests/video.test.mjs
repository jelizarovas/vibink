import assert from "node:assert/strict";
import test from "node:test";
import { appendChunk } from "../extension/video-disk.js";
import { reserveIndex, webmIndex } from "../extension/video-webm.js";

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
