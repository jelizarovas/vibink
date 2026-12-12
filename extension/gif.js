// GIF89a with a fixed 3/3/2 palette and a bounded 10-bit LZW dictionary.
export function encodeGif(width, height, frames) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1
    || width > 384 || height > 216 || !frames.length || frames.length > 80) throw new Error("GIF limits exceeded.");
  const out = [];
  const byte = (...values) => out.push(...values);
  const word = (value) => byte(value & 255, value >> 8);
  const text = (value) => { for (const char of value) byte(char.charCodeAt(0)); };
  text("GIF89a"); word(width); word(height); byte(0xf7, 0, 0);
  for (let i = 0; i < 256; i++) byte(Math.round((i >> 5) * 255 / 7), Math.round(((i >> 2) & 7) * 255 / 7), (i & 3) * 85);
  byte(0x21, 0xff, 11); text("NETSCAPE2.0"); byte(3, 1, 0, 0, 0); // zero = loop forever
  for (const frame of frames) {
    if (frame.pixels.length !== width * height) throw new Error("GIF frame size mismatch.");
    byte(0x21, 0xf9, 4, 4); word(Math.max(2, Math.min(1000, Math.round(frame.delay / 10)))); byte(0, 0);
    byte(0x2c); word(0); word(0); word(width); word(height); byte(0, 8);
    // Stream GIF sub-blocks directly into the output. The decoder creates
    // each dictionary entry one code later than the encoder.
    const dictionary = new Map();
    let bits = 0, count = 0, size = 9, next = 258, block = 0, length = 0;
    function emit(value) {
      if (!length) { block = out.length; byte(0); }
      byte(value);
      out[block] = ++length;
      if (length === 255) length = 0;
    }
    function code(value) {
      bits |= value << count;
      count += size;
      while (count >= 8) { emit(bits & 255); bits >>>= 8; count -= 8; }
      if (next === (1 << size) && size < 10) size++;
    }
    code(256);
    let prefix = frame.pixels[0];
    for (let i = 1; i < frame.pixels.length; i++) {
      const value = frame.pixels[i];
      const key = (prefix << 8) | value;
      const combined = dictionary.get(key);
      if (combined !== undefined) { prefix = combined; continue; }
      code(prefix);
      // Even uncompressible 384×216×80 input stays below the bridge's
      // 8 MiB limit, including clear codes and GIF sub-block headers.
      if (next < 1022) dictionary.set(key, next++);
      else { code(256); dictionary.clear(); next = 258; size = 9; }
      prefix = value;
    }
    code(prefix);
    code(257);
    if (count) emit(bits & 255);
    byte(0);
  }
  byte(0x3b);
  return new Uint8Array(out);
}

export function indexedPixels(rgba) {
  const pixels = new Uint8Array(rgba.length / 4);
  for (let i = 0; i < pixels.length; i++) pixels[i] = (rgba[i * 4] & 224) | ((rgba[i * 4 + 1] >> 3) & 28) | (rgba[i * 4 + 2] >> 6);
  return pixels;
}

export function drawPointer(context, x, y) {
  context.save(); context.translate(x, y);
  context.beginPath(); context.moveTo(0, 0); context.lineTo(0, 17); context.lineTo(4, 13);
  context.lineTo(8, 21); context.lineTo(11, 19); context.lineTo(7, 12); context.lineTo(13, 12); context.closePath();
  context.fillStyle = "#fff"; context.strokeStyle = "#111"; context.lineWidth = 1.5; context.fill(); context.stroke(); context.restore();
}
