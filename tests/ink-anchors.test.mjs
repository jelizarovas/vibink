import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

const code = await readFile(new URL("../extension/ink-anchors.js", import.meta.url), "utf8");

test("ink anchored inside a panel stays editable beyond either edge as the panel scrolls", () => {
  const document = { body: {}, documentElement: {} };
  const panel = {
    ownerDocument: document, parentElement: document.body, isConnected: true,
    scrollLeft: 0, scrollTop: 0, clientLeft: 0, clientTop: 0, clientWidth: 300, clientHeight: 200,
    getClientRects: () => [{}], getBoundingClientRect: () => ({ left: 200, top: 200 }),
  };
  const page = { document, innerWidth: 1000, innerHeight: 1000,
    getComputedStyle: () => ({ overflowX: "auto", overflowY: "auto" }) };
  vm.runInNewContext(code, page);
  const anchors = page.__VIBINK_ANCHORS__.create({
    locate: () => panel, start: points => points[0], map: (points, fn) => points.map(fn),
    bounds: ([a, b]) => ({ left: b.x * 1000, right: a.x * 1000, top: b.y * 1000, bottom: a.y * 1000 }),
  });
  const line = anchors.attach([{ x: .3, y: .3 }, { x: .1, y: .1 }]);
  assert.ok(anchors.visible(line, { x: 100, y: 100 }, 0));
  panel.scrollLeft = 50;
  panel.scrollTop = 150;
  const [moved] = anchors.project([line]);
  assert.equal(moved[0].x, .25);
  assert.equal(moved[0].y, .15);
  assert.ok(anchors.visible(moved, null, 0), "above the panel but still on screen");
  assert.ok(anchors.visible(moved, { x: 150, y: 50 }, 0));
  assert.equal(anchors.visible(moved, { x: 50, y: -50 }), false);
  panel.scrollTop = 500;
  assert.equal(anchors.visible(anchors.project([moved])[0]), false, "outside the viewport");
  panel.scrollTop = 0;
  panel.isConnected = false;
  assert.equal(anchors.visible(anchors.project([line])[0]), false, "detached anchor");
});
