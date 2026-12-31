// A dedicated worker owns the only writer. A crashed window leaves its flushed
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
  let file, offset = 0;
  let queue = Promise.resolve();
  self.onmessage = ({ data }) => {
    queue = queue.then(async () => {
      if (data.open) {
        const root = await navigator.storage.getDirectory();
        const handle = await root.getFileHandle(data.open, { create: true });
        file = await handle.createSyncAccessHandle();
        if (file.getSize()) throw new Error("File exists");
      } else if (data.close) {
        file?.close();
        file = null;
      } else {
        const bytes = new Uint8Array(await data.chunk.arrayBuffer());
        offset = appendChunk(file, bytes, offset);
      }
      self.postMessage({ offset, size: data.chunk?.size || 0, closed: !!data.close });
    }).catch(() => {
      try { file?.close(); } finally { self.postMessage({ failed: true }); self.close(); }
    });
  };
}
