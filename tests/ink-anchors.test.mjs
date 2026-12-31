import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

const code = await readFile(new URL("../extension/ink-anchors.js", import.meta.url), "utf8");

function arrowFixture() {
  const document = { body: {}, documentElement: {} };
  const page = { document, innerWidth: 1000, innerHeight: 1000, scrollX: 0, scrollY: 0 };
  vm.runInNewContext(code, page);
  function target(left) {
    return {
      ownerDocument: document, isConnected: true, scrollLeft: 0, scrollTop: 0,
      rect: { left, top: 100, width: 100, height: 100 },
      getClientRects() { return [this.rect]; },
      getBoundingClientRect() { return this.rect; },
    };
  }
  const sidebar = target(50), file = target(650), other = target(850);
  const hits = [];
  const anchors = page.__VIBINK_ANCHORS__.create({
    locate(x) { hits.push(x); return x < 200 ? sidebar : x < 600 ? null : x < 800 ? file : other; },
    start: item => item.start, end: item => item.end,
    bounds: ({ start, end }) => ({
      left: Math.min(start.x, end.x) * page.innerWidth, right: Math.max(start.x, end.x) * page.innerWidth,
      top: Math.min(start.y, end.y) * page.innerHeight, bottom: Math.max(start.y, end.y) * page.innerHeight,
    }),
  });
  const arrow = { type: "arrow", start: { x: .1, y: .15 }, end: { x: .7, y: .15 } };
  return { page, sidebar, file, other, hits, anchors, arrow };
}

test("arrow tracks each component across scroll, reflow, resizing and reattachment without drift", () => {
  const { page, sidebar, file, hits, anchors, arrow } = arrowFixture();
  anchors.beginArrow(arrow);
  sidebar.rect.left += 200; // Moves during the gesture.
  anchors.attach(arrow);
  file.rect.top -= 300;
  file.rect.width *= 2;
  const moved = anchors.project([arrow]);
  assert.equal(moved[0].start.x, .3);
  assert.equal(moved[0].start.y, .15);
  assert.equal(moved[0].end.x, .75);
  assert.equal(moved[0].end.y, -.15);
  assert.equal(anchors.project(moved, { arrowsOnly: true }), moved, "stationary endpoints reuse cached ink");
  file.isConnected = false;
  const hidden = anchors.project(moved);
  assert.equal(anchors.visible(hidden[0]), false);
  assert.equal(anchors.visible(moved[0]), true, "undo snapshot remains intact");
  file.isConnected = true;
  file.rect.top += 300;
  page.innerWidth = 1500;
  const [restored] = anchors.project(hidden);
  assert.ok(anchors.visible(restored));
  assert.equal(restored.start.x, .2);
  assert.equal(restored.end.x, .5);
  assert.equal(restored.end.y, .15);
  assert.deepEqual(hits, [100, 700], "never retarget to the element under a moving endpoint");
});

test("moving one arrow handle preserves the opposite pin and history", () => {
  const { sidebar, file, other, hits, anchors, arrow } = arrowFixture();
  anchors.attach(arrow);
  sidebar.rect.left += 400;
  const [moved] = anchors.project([arrow]);
  const edited = anchors.attach({ ...moved, end: { x: .9, y: .15 } }, moved, "end");
  assert.deepEqual(hits, [100, 700, 900]);
  sidebar.rect.top += 10;
  file.rect.top += 20;
  other.rect.top += 30;
  const [before, after] = anchors.project([arrow, edited]);
  assert.equal(before.end.y, .17);
  assert.equal(after.end.y, .18);
  assert.equal(after.start.y, .16);
  assert.equal(after.y2, after.end.y);
});

test("document and component endpoints move separately", () => {
  const { page, anchors, arrow } = arrowFixture();
  arrow.start.x = .4;
  anchors.attach(arrow);
  page.scrollY = 200;
  const [next] = anchors.project([arrow]);
  assert.equal(next.start.y, -.05);
  assert.equal(next.end.y, .15);
});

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
