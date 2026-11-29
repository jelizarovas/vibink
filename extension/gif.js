// Dependency-free GIF89a encoder. Fixed 3/3/2 palette; dictionary resets keep
// LZW codes at nine bits. Bounded frames trade compression for predictable work.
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
    const packed = []; let bits = 0; let count = 0;
    const code = (value) => { bits |= value << count; count += 9; while (count >= 8) { packed.push(bits & 255); bits >>>= 8; count -= 8; } };
    for (let offset = 0; offset < frame.pixels.length; offset += 250) {
      code(256);
      for (const pixel of frame.pixels.subarray(offset, offset + 250)) code(pixel);
    }
    code(257); if (count) packed.push(bits & 255);
    for (let i = 0; i < packed.length; i += 255) { const part = packed.slice(i, i + 255); byte(part.length, ...part); }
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
