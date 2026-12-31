(() => {
  // Geometry is immutable after commit. Keep DOM identity and clipping rectangles
  // outside the annotation protocol and share the original geometry across undo.
  function create({ locate, start, map, bounds }) {
    const entries = new WeakMap();
    const root = node => !node || node === document.documentElement || node === document.body;
    function measure(node) {
      const clip = { left: 0, top: 0, right: innerWidth, bottom: innerHeight };
      if (root(node)) return { x: -scrollX, y: -scrollY, clip };
      if (!node.isConnected || !node.getClientRects().length) return null;
      const rect = node.getBoundingClientRect();
      for (let el = node; !root(el); el = el.parentElement || el.getRootNode().host) {
        const style = getComputedStyle(el);
        // A leaf with ellipsized text is not a scrolling panel. Let the stroke
        // extend outside it (e.g. a circle around a button).
        const scrolls = value => ["auto", "scroll", "overlay"].includes(value);
        const x = scrolls(style.overflowX) || (style.overflowX === "hidden" && el.scrollLeft !== 0);
        const y = scrolls(style.overflowY) || (style.overflowY === "hidden" && el.scrollTop !== 0);
        if (!x && !y) {
          if (style.position === "fixed") break;
          continue;
        }
        const r = el.getBoundingClientRect();
        if (x) {
          clip.left = Math.max(clip.left, r.left + el.clientLeft);
          clip.right = Math.min(clip.right, r.left + el.clientLeft + el.clientWidth);
        }
        if (y) {
          clip.top = Math.max(clip.top, r.top + el.clientTop);
          clip.bottom = Math.min(clip.bottom, r.top + el.clientTop + el.clientHeight);
        }
        if (style.position === "fixed") break;
      }
      return { x: rect.left - node.scrollLeft, y: rect.top - node.scrollTop, clip };
    }
    function attach(item) {
      const point = start(item);
      let element = locate(point.x * innerWidth, point.y * innerHeight);
      if (element?.ownerDocument !== document) element = null;
      const origin = measure(element) || measure(null);
      const anchor = { item, element: root(element) ? null : new WeakRef(element), origin,
        width: innerWidth, height: innerHeight };
      entries.set(item, { anchor, clip: origin.clip, box: bounds(item) });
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
        entries.set(next, { anchor, clip: pos.clip, box: bounds(next) });
        return next;
      });
    }
    function visible(item, point, padding = 24) {
      const entry = entries.get(item);
      if (!entry) return true;
      const { box, clip } = entry;
      if (!clip || clip.left >= clip.right || clip.top >= clip.bottom) return false;
      if (point && (point.x < clip.left || point.x > clip.right || point.y < clip.top || point.y > clip.bottom)) return false;
      const area = point ? { left: point.x, right: point.x, top: point.y, bottom: point.y } : clip;
      return box.left <= area.right + padding && box.right >= area.left - padding
        && box.top <= area.bottom + padding && box.bottom >= area.top - padding;
    }
    function clipToScrollport(ctx, item) {
      const clip = entries.get(item)?.clip;
      if (!clip || (!clip.left && !clip.top && clip.right === innerWidth && clip.bottom === innerHeight)) return;
      ctx.beginPath();
      ctx.rect(clip.left, clip.top, clip.right - clip.left, clip.bottom - clip.top);
      ctx.clip();
    }
    return { attach, project, visible, clipToScrollport };
  }
  globalThis.__VIBINK_ANCHORS__ = { create };
})();
