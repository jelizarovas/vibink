import { mkdir, lstat, readdir, readFile, writeFile, rename, rm, open, unlink } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { randomUUID, createHash } from "node:crypto";

const ID = /^issue-[a-f0-9-]{36}$/;
export const DEFAULT_EVIDENCE_ROOT = path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), ".local", "share"), "Vibink", "walkthroughs");

export function parseRecording(dataUrl) {
  if (dataUrl == null) return null;
  if (typeof dataUrl !== "string" || dataUrl.length > 12 * 1024 * 1024 || !/^data:image\/gif;base64,[A-Za-z0-9+/]+={0,2}$/.test(dataUrl)) throw new Error("Invalid GIF evidence.");
  const bytes = Buffer.from(dataUrl.slice(22), "base64");
  if (bytes.length > 8 * 1024 * 1024 || bytes.length < 32 || bytes.toString("ascii", 0, 6) !== "GIF89a") throw new Error("GIF exceeds evidence limits.");
  const width = bytes.readUInt16LE(6), height = bytes.readUInt16LE(8);
  if (!width || !height || width > 384 || height > 216) throw new Error("GIF dimensions exceed limits.");
  let position = 13 + ((bytes[10] & 128) ? 3 * (2 ** ((bytes[10] & 7) + 1)) : 0);
  let frames = 0, loop = false, durationMs = 0;
  const blocks = () => {
    const chunks = [];
    while (true) {
      if (position >= bytes.length) throw new Error("Truncated GIF.");
      const size = bytes[position++]; if (!size) return Buffer.concat(chunks);
      if (position + size > bytes.length) throw new Error("Truncated GIF.");
      chunks.push(bytes.subarray(position, position + size)); position += size;
    }
  };
  while (position < bytes.length) {
    const marker = bytes[position++];
    if (marker === 0x3b) {
      if (position !== bytes.length || frames < 2 || frames > 80 || !loop || durationMs > 12000) throw new Error("GIF must contain a bounded looping animation.");
      return { bytes, width, height, frames, durationMs, loop: true };
    }
    if (marker === 0x21) {
      const label = bytes[position++]; const data = blocks();
      if (label === 0xff && data.toString("ascii", 0, 11) === "NETSCAPE2.0" && data.length === 14 && data[11] === 1 && data.readUInt16LE(12) === 0) loop = true;
      if (label === 0xf9) { if (data.length !== 4) throw new Error("Invalid GIF timing."); durationMs += data.readUInt16LE(1) * 10; }
    } else if (marker === 0x2c) {
      if (position + 10 > bytes.length || ++frames > 80) throw new Error("Invalid GIF frames.");
      const x = bytes.readUInt16LE(position), y = bytes.readUInt16LE(position + 2);
      const w = bytes.readUInt16LE(position + 4), h = bytes.readUInt16LE(position + 6), packed = bytes[position + 8];
      if (!w || !h || x + w > width || y + h > height) throw new Error("GIF frame escapes its canvas.");
      position += 9 + ((packed & 128) ? 3 * (2 ** ((packed & 7) + 1)) : 0);
      if (bytes[position++] !== 8 || !blocks().length) throw new Error("Unsupported GIF frame encoding.");
    } else throw new Error("Invalid GIF block.");
  }
  throw new Error("Truncated GIF.");
}

// This store is deliberately separate from the repository brain and releases.
// Callers pass only sanitized issue fields, a captured snapshot and validated media.
export function createEvidenceStore({ root = DEFAULT_EVIDENCE_ROOT } = {}) {
  let queue = Promise.resolve();
  const serial = (task) => { const result = queue.then(task); queue = result.catch(() => {}); return result; };
  async function directory(folder) {
    let ancestor = path.resolve(folder);
    while (true) {
      const details = await lstat(ancestor).catch((error) => { if (error.code === "ENOENT") return null; throw error; });
      if (details?.isSymbolicLink()) throw new Error("Evidence links are not allowed.");
      const parent = path.dirname(ancestor); if (parent === ancestor) break; ancestor = parent;
    }
    await mkdir(folder, { recursive: true, mode: 0o700 });
    const stat = await lstat(folder);
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error("Evidence directory must be a real local directory.");
  }
  async function read(issueId) {
    if (!ID.test(issueId)) throw new Error("Invalid issue ID.");
    const folder = path.join(root, issueId);
    for (const file of [root, folder, path.join(folder, "issue.json")]) {
      if ((await lstat(file)).isSymbolicLink()) throw new Error("Evidence links are not allowed.");
    }
    const file = path.join(folder, "issue.json");
    if ((await lstat(file)).size > 512 * 1024) throw new Error("Issue metadata is too large.");
    const issue = JSON.parse(await readFile(file, "utf8"));
    if (issue.issueId !== issueId) throw new Error("Issue ID mismatch.");
    if (!Number.isSafeInteger(issue.bytes) || issue.bytes < 1 || issue.bytes > 12 * 1024 * 1024) throw new Error("Invalid stored evidence size.");
    return { ...issue, directory: folder };
  }
  async function list() {
    await directory(root);
    const entries = (await readdir(root)).filter((name) => ID.test(name));
    if (entries.length > 500) throw new Error("Evidence store limit reached; review and remove old evidence locally.");
    const issues = [];
    for (const id of entries) { const issue = await read(id); issues.push({ issueId: id, walkthroughId: issue.walkthroughId, title: issue.title, savedAt: issue.savedAt, bytes: issue.bytes }); }
    return issues.sort((a, b) => b.savedAt.localeCompare(a.savedAt));
  }
  function save({ issueId, walkthroughId, title, concern, desiredResult, snapshot, capture, recording, stillCurrent = () => true }) {
    return serial(async () => {
      if (!ID.test(issueId)) throw new Error("Invalid issue ID.");
      await directory(root);
      const lockPath = path.join(root, ".write.lock");
      const lock = await open(lockPath, "wx", 0o600).catch((error) => {
        if (error.code === "EEXIST") throw new Error("Evidence store is busy. Retry after the active save finishes.");
        throw error;
      });
      try {
        const existing = await read(issueId).catch((error) => { if (error.code === "ENOENT") return null; throw error; });
        if (existing) {
          if (existing.walkthroughId !== walkthroughId || existing.title !== title || existing.concern !== concern || existing.desiredResult !== desiredResult) throw new Error("Issue ID already belongs to different notes.");
          return { ...existing, alreadySaved: true };
        }
        const all = await list();
        const screenshot = Buffer.from(capture.data, "base64");
        const gif = recording?.bytes;
        const bytes = screenshot.length + (gif?.length || 0);
        if (all.length >= 500 || all.reduce((sum, issue) => sum + issue.bytes, 0) + bytes > 250 * 1024 * 1024) throw new Error("Evidence store is full; remove old evidence locally before retrying.");
        const imageName = `screenshot.${{ "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" }[capture.mimeType]}`;
        const metadata = { issueId, walkthroughId, title, concern, desiredResult, savedAt: new Date().toISOString(), bytes, snapshot,
          screenshot: { file: imageName, mimeType: capture.mimeType, sha256: createHash("sha256").update(screenshot).digest("hex") },
          recording: gif ? { file: "recording.gif", rect: recording.rect || null, frames: recording.frames, width: recording.width, height: recording.height, durationMs: recording.durationMs, loop: true, cursor: "synthetic; top-level page pointer events only", sha256: createHash("sha256").update(gif).digest("hex") } : null };
        const json = JSON.stringify(metadata, null, 2);
        if (Buffer.byteLength(json) > 512 * 1024) throw new Error("Issue snapshot exceeds the evidence limit.");
        const staging = path.join(root, `.pending-${randomUUID()}`);
        await directory(staging);
        try {
          await writeFile(path.join(staging, imageName), screenshot, { flag: "wx", mode: 0o600 });
          if (gif) await writeFile(path.join(staging, "recording.gif"), gif, { flag: "wx", mode: 0o600 });
          await writeFile(path.join(staging, "issue.json"), json, { flag: "wx", mode: 0o600 });
          if (!stillCurrent()) throw new Error("Sharing stopped or the page changed before saving. Marks were kept.");
          await rename(staging, path.join(root, issueId));
        } finally { await rm(staging, { recursive: true, force: true }); }
        return { ...metadata, directory: path.join(root, issueId), alreadySaved: false };
      } finally { await lock.close(); await unlink(lockPath); }
    });
  }
  return { read, list, save };
}
