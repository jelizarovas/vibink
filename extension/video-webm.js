// Chrome MediaRecorder emits streaming WebM. Reserve space ahead of the
// clusters so finishing a long recording never has to shift the media bytes.
const SEGMENT = 0x18538067, INFO = 0x1549a966, TRACKS = 0x1654ae6b;
const CLUSTER = 0x1f43b675, CUES = 0x1c53bb6b, SEEK = 0x114d9b74;
const RESERVED = 128;

function concat(...parts) {
  const bytes = new Uint8Array(parts.reduce((n, part) => n + part.length, 0));
  let i = 0;
  for (const part of parts) { bytes.set(part, i); i += part.length; }
  return bytes;
}
function uint(n, length = 1) {
  while (n >= 256 ** length) length++;
  const bytes = new Uint8Array(length);
  for (let i = length - 1; i >= 0; i--) { bytes[i] = n % 256; n = Math.floor(n / 256); }
  return bytes;
}
function size(n, length = 1) {
  while (n >= 128 ** length - 1) length++;
  const bytes = uint(n, length);
  bytes[0] |= 128 >> (length - 1);
  return bytes;
}
const element = (id, payload) => concat(uint(id), size(payload.length), payload);
const padding = n => element(0xec, new Uint8Array(n - 2));
function number(bytes, start, length) {
  if (length > 8 || start + length > bytes.length) throw new Error("Invalid WebM number");
  let value = 0;
  for (let i = start; i < start + length; i++) value = value * 256 + bytes[i];
  return value;
}
function vint(bytes, start, id = false) {
  const len = Math.clz32(bytes[start]) - 23;
  if (len > (id ? 4 : 8) || start + len > bytes.length) throw new Error("Invalid WebM header");
  const first = id ? bytes[start] : bytes[start] & (255 >> len);
  const value = first * 256 ** (len - 1) + number(bytes, start + 1, len - 1);
  return { len, value: !id && value >= 128 ** len - 1 ? Infinity : value };
}
function header(bytes, start) {
  const id = vint(bytes, start, true), length = vint(bytes, start + id.len);
  const data = start + id.len + length.len;
  return { id: id.value, start, data, end: data + length.value, sizeBytes: length.len };
}
function segment(bytes) {
  const ebml = header(bytes, 0);
  if (ebml.id !== 0x1a45dfa3) throw new Error("Not WebM");
  const seg = header(bytes, ebml.end);
  if (seg.id !== SEGMENT || seg.sizeBytes !== 8) throw new Error("Unexpected segment");
  return seg;
}
export function reserveIndex(bytes) {
  try {
    const seg = segment(bytes);
    if (seg.end === Infinity && header(bytes, seg.data).id === INFO) {
      return concat(bytes.subarray(0, seg.data), padding(RESERVED), bytes.subarray(seg.data));
    }
  } catch { /* Leave unrecognized output playable as originally written. */ }
  return bytes;
}

function seekHead(info, tracks, cues) {
  const entry = (id, position) => element(0x4dbb, concat(element(0x53ab, uint(id)), element(0x53ac, uint(position, 8))));
  return element(SEEK, concat(entry(INFO, info), entry(TRACKS, tracks), entry(CUES, cues)));
}

// Reads only bounded windows, skips frame payloads, and indexes actual video
// keyframes. Timestamps come from the file so paused time is not added twice.
export function webmIndex(length, read, elapsed = 0, { recover = false } = {}) {
  const first = read(0, Math.min(length, 65536));
  const seg = segment(first);
  let info = header(first, seg.data);
  if (info.id === SEEK) return null;
  const reserved = info.id === 0xec && info.end - info.start === RESERVED;
  if (reserved) info = header(first, info.end);
  const tracks = header(first, info.end);
  if (info.id !== INFO || tracks.id !== TRACKS || tracks.end > first.length) throw new Error("Unexpected WebM layout");
  let scale = 1000000, video;
  function fields(container, visit) {
    for (let p = container.data; p < container.end;) {
      const field = header(first, p);
      if (field.end > container.end) throw new Error("Incomplete header");
      visit(field, () => number(first, field.data, field.end - field.data));
      p = field.end;
    }
  }
  fields(info, (field, value) => { if (field.id === 0x2ad7b1) scale = value(); });
  fields(tracks, field => {
    if (field.id !== 0xae) return;
    let type, id;
    fields(field, (prop, value) => {
      if (prop.id === 0x83) type = value();
      if (prop.id === 0xd7) id = value();
    });
    if (type === 1) video = id;
  });
  if (!video || !scale) throw new Error("Missing video track");
  const shift = reserved ? 0 : RESERVED;
  let base = 0, bytes = first, cluster, clusterData, time = 0, lastTime = 0;
  let mediaEnd = length, lastComplete = 0;
  const cues = [];
  for (let p = tracks.end; p < length;) {
    if (p + 32 > base + bytes.length) {
      base = p;
      bytes = read(p, Math.min(length - p, 256 * 1024));
    }
    let block;
    try {
      block = header(bytes, p - base);
      if (block.id !== CLUSTER && base + block.end > length) throw new Error("Interrupted WebM block");
    } catch (error) {
      // A flushed MediaRecorder chunk can end in the middle of a block.
      // Trim only the playback view, never the writer or the original File.
      if (!recover || !cues.length || !lastComplete) throw error;
      mediaEnd = lastComplete;
      break;
    }
    if (block.id === CLUSTER) {
      cluster = p + shift - seg.data;
      clusterData = p = base + block.data;
      continue;
    }
    if (block.id === 0xe7) time = number(bytes, block.data, block.end - block.data);
    if (block.id === 0xa3 && clusterData !== undefined) {
      const track = vint(bytes, block.data), at = block.data + track.len;
      if (at + 3 >= block.end) throw new Error("Invalid WebM block");
      lastComplete = base + block.end;
      const stamp = time + new DataView(bytes.buffer, bytes.byteOffset + at, 2).getInt16(0);
      lastTime = Math.max(lastTime, stamp);
      if (track.value === video && (bytes[at + 2] & 0x80) && stamp >= 0) {
        cues.push(element(0xbb, concat(element(0xb3, uint(stamp)), element(0xb7, concat(
          element(0xf7, uint(video)), element(0xf1, uint(cluster)), element(0xf0, uint(p - clusterData)))))));
      }
    }
    p = base + block.end;
  }
  if (!cues.length) throw new Error("No video keyframe");
  const cueBytes = element(CUES, concat(...cues));
  const duration = new Uint8Array(8);
  const ticks = 1000000 / scale;
  new DataView(duration.buffer).setFloat64(0, lastTime ? lastTime + 20 * ticks : Math.max(1, elapsed * ticks));
  const metadata = element(INFO, concat(first.subarray(info.data, info.end), element(0x4489, duration)));
  const seekSize = seekHead(0, 0, 0).length;
  const tracksPosition = tracks.start + shift - seg.data;
  const seek = seekHead(seekSize, tracksPosition, mediaEnd + shift - seg.data);
  // Chrome emits open-ended clusters, which require an open-ended segment.
  // Duration and the cue table supply the end time and seek positions.
  const prefix = concat(first.subarray(0, seg.data),
    seek, metadata, padding(tracksPosition - seek.length - metadata.length));
  return { prefix, mediaStart: tracks.start, mediaEnd, cueBytes, reserved };
}
