import assert from "node:assert/strict";
import test from "node:test";
import { appendChunk } from "../extension/video-disk.js";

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
