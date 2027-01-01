import { reserveIndex, webmIndex } from "./video-webm.js";

// A dedicated worker owns the only writer. A crash leaves its flushed
// WebM prefix in the extension's private filesystem, without a final rename.
export function appendChunk(handle, bytes, offset) {
  let written = 0;
  while (written < bytes.length) {
    const n = handle.write(bytes.subarray(written), { at: offset + written });
    if (!n) throw new Error("Short disk write");
    written += n;
  }
  handle.flush();
  return offset + written;
}

if (typeof DedicatedWorkerGlobalScope !== "undefined" && self instanceof DedicatedWorkerGlobalScope) {
  let file, offset = 0, indexed = false;
  let queue = Promise.resolve();
  self.onmessage = ({ data }) => {
    queue = queue.then(async () => {
      if (data.playback) {
        // Older recordings stay untouched. Assemble a seekable view from
        // slices of the local File without loading the whole movie into RAM.
        const original = data.playback;
        let playback = null;
        try {
          const reader = new FileReaderSync();
          const index = webmIndex(original.size, (at, n) =>
            new Uint8Array(reader.readAsArrayBuffer(original.slice(at, at + n))), 0, { recover: true });
          if (index) playback = new Blob([index.prefix, original.slice(index.mediaStart, index.mediaEnd), index.cueBytes], { type: "video/webm" });
        } catch { /* An interrupted recording may have only a partial block. */ }
        self.postMessage({ playback });
        return;
      } else if (data.open) {
        const root = await navigator.storage.getDirectory();
        const handle = await root.getFileHandle(data.open, { create: true });
        file = await handle.createSyncAccessHandle();
        if (file.getSize()) throw new Error("File exists");
      } else if (data.close) {
        if (file && offset) {
          try {
            const index = webmIndex(offset, (at, n) => {
              const bytes = new Uint8Array(n);
              if (file.read(bytes, { at }) !== n) throw new Error("Short read");
              return bytes;
            }, data.elapsed);
            if (index?.reserved && index.prefix.length === index.mediaStart) {
              offset = appendChunk(file, index.cueBytes, offset);
              appendChunk(file, index.prefix, 0);
              indexed = true;
            }
          } catch { /* Preserve the flushed recording if indexing fails. */ }
        }
        file?.close();
        file = null;
      } else {
        const bytes = new Uint8Array(await data.chunk.arrayBuffer());
        offset = appendChunk(file, offset ? bytes : reserveIndex(bytes), offset);
      }
      self.postMessage({ offset, size: data.chunk?.size || 0, closed: !!data.close, indexed });
    }).catch(() => {
      try { file?.close(); } finally { self.postMessage({ failed: true }); self.close(); }
    });
  };
}
