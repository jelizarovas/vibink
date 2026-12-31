(() => {
  // The anchor moves the entire annotation. Only the viewport bounds the ink,
  // even when a stroke crosses multiple independently scrolling panels.
  function create({ locate, start, map, bounds }) {
    const entries = new WeakMap();
    const root = node => !node || node === document.documentElement || node === document.body;
    function measure(node) {
      if (root(node)) return { x: -scrollX, y: -scrollY };
      if (!node.isConnected || !node.getClientRects().length) return null;
      const rect = node.getBoundingClientRect();
      return { x: rect.left - node.scrollLeft, y: rect.top - node.scrollTop };
    }
    function attach(item) {
      const point = start(item);
      let element = locate(point.x * innerWidth, point.y * innerHeight);
      if (element?.ownerDocument !== document) element = null;
      const origin = measure(element) || measure(null);
      const anchor = { item, element: root(element) ? null : new WeakRef(element), origin,
        width: innerWidth, height: innerHeight };
      entries.set(item, { anchor, box: bounds(item) });
      return item;
    }
    function project(items) {
      const positions = new Map();
      return items.map(item => {
        const anchor = entries.get(item)?.anchor;
        if (!anchor) return item;
        const el = anchor.element?.deref();
        if (anchor.element && !el) {
          entries.set(item, { anchor });
          return item;
        }
        if (!positions.has(el)) positions.set(el, measure(el));
        const pos = positions.get(el);
        if (!pos) {
          entries.set(item, { anchor });
          return item;
        }
        const dx = pos.x - anchor.origin.x, dy = pos.y - anchor.origin.y;
        const next = map(anchor.item, p => ({
          x: (p.x * anchor.width + dx) / innerWidth,
          y: (p.y * anchor.height + dy) / innerHeight,
        }));
        entries.set(next, { anchor, box: bounds(next) });
        return next;
      });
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
    return { attach, project, visible };
  }
  globalThis.__VIBINK_ANCHORS__ = { create };
})();
