(() => {
  // Only the viewport bounds the ink. Arrows pin both ends independently;
  // every other mark translates as one piece with its starting element.
  function create({ locate, start, end, map, bounds }) {
    const entries = new WeakMap();
    const pendingTails = new WeakMap();
    const root = node => !node || node === document.documentElement || node === document.body;
    function measure(node) {
      if (root(node)) return { x: -scrollX, y: -scrollY };
      if (!node.isConnected || !node.getClientRects().length) return null;
      const rect = node.getBoundingClientRect();
      return { x: rect.left - node.scrollLeft, y: rect.top - node.scrollTop,
        width: rect.width, height: rect.height };
    }
    function pin(point) {
      const x = point.x * innerWidth, y = point.y * innerHeight;
      let element = locate(x, y);
      if (element?.ownerDocument !== document) element = null;
      const origin = measure(element) || measure(null);
      return { element: root(element) ? null : new WeakRef(element), origin,
        offsetX: x - origin.x, offsetY: y - origin.y };
    }
    function beginArrow(draft) {
      // Remember what was under the pen before the user drags to another panel.
      pendingTails.set(draft, pin(start(draft)));
    }
    function attach(item, original, handle) {
      const previous = original && entries.get(original)?.anchor;
      const tail = (handle === "end" && previous?.tail) || pendingTails.get(item) || pin(start(item));
      pendingTails.delete(item);
      const anchor = { item, tail, width: innerWidth, height: innerHeight };
      if (item.type === "arrow") {
        anchor.tip = (handle === "start" && previous?.tip) || pin(end(item));
      }
      entries.set(item, { anchor, box: bounds(item) });
      return item;
    }
    function position(pin, positions) {
      const el = pin.element?.deref();
      if (pin.element && !el) return null;
      if (!positions.has(el)) positions.set(el, measure(el));
      return positions.get(el);
    }
    function endpoint(pin, pos) {
      // Keep the same relative spot on a resized component. Page anchors use
      // document pixels. Never clamp an offscreen tip to the viewport edge.
      const sx = pin.origin.width && pos.width ? pos.width / pin.origin.width : 1;
      const sy = pin.origin.height && pos.height ? pos.height / pin.origin.height : 1;
      return { x: (pos.x + pin.offsetX * sx) / innerWidth, y: (pos.y + pin.offsetY * sy) / innerHeight };
    }
    function project(items, { arrowsOnly = false } = {}) {
      const positions = new Map();
      let projected = items;
      items.forEach((item, index) => {
        if (arrowsOnly && item.type !== "arrow") return;
        const entry = entries.get(item);
        const anchor = entry?.anchor;
        if (!anchor) return;
        const pos = position(anchor.tail, positions);
        const tip = anchor.tip && position(anchor.tip, positions);
        let next;
        if (!pos || (anchor.tip && !tip)) {
          if (!entry.box) return;
          // Hide without changing the prior snapshot used by Undo.
          next = { ...item };
          entries.set(next, { anchor });
        } else if (anchor.tip) {
          const a = endpoint(anchor.tail, pos), b = endpoint(anchor.tip, tip);
          const oldA = start(item), oldB = end(item);
          if (arrowsOnly && entry.box && oldA.x === a.x && oldA.y === a.y && oldB.x === b.x && oldB.y === b.y) return;
          next = { ...item, start: a, end: b, x: a.x, y: a.y, x2: b.x, y2: b.y };
          entries.set(next, { anchor, box: bounds(next) });
        } else {
          const dx = pos.x - anchor.tail.origin.x, dy = pos.y - anchor.tail.origin.y;
          next = map(anchor.item, p => ({
            x: (p.x * anchor.width + dx) / innerWidth,
            y: (p.y * anchor.height + dy) / innerHeight,
          }));
          entries.set(next, { anchor, box: bounds(next) });
        }
        if (projected === items) projected = items.slice();
        projected[index] = next;
      });
      return projected;
    }
    function visible(item, point, padding = 24) {
      const entry = entries.get(item);
      if (!entry) return true;
      const { box } = entry;
      if (!box) return false; // Disconnected or hidden anchor.
      if (point && (point.x < 0 || point.x > innerWidth || point.y < 0 || point.y > innerHeight)) return false;
      return box.left <= (point?.x ?? innerWidth) + padding && box.right >= (point?.x ?? 0) - padding
        && box.top <= (point?.y ?? innerHeight) + padding && box.bottom >= (point?.y ?? 0) - padding;
    }
    return { beginArrow, attach, project, visible };
  }
  globalThis.__VIBINK_ANCHORS__ = { create };
})();
