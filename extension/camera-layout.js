// The preview and the output can have different dimensions. Measure the
// diameter against the shorter side and position within the remaining space.
(() => {
  const clamp = (v, low, high) => Math.min(high, Math.max(low, v));
  function layout({ x = 1, y = 1, size = 20 } = {}) {
    return { x: clamp(x, 0, 1), y: clamp(y, 0, 1), size: clamp(size, 10, 40) };
  }
  function box({ x, y, size }, width, height) {
    const unit = Math.min(width, height) / 100;
    const diameter = unit * size, margin = unit * 2;
    const travelX = width - diameter - 2 * margin, travelY = height - diameter - 2 * margin;
    return { left: margin + x * travelX, top: margin + y * travelY, diameter, travelX, travelY };
  }
  globalThis.__VIBINK_CAMERA__ = { layout, box };
})();
