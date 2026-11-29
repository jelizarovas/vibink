import assert from "node:assert/strict";
import { join } from "node:path";

export async function runToolbarChecks({ page, cdp, tool, snapshot, clickShadow, eventually, report, artifacts, findNode, setZoom, reactivate }) {
  async function inspect(attribute, value, fn, args = []) {
    const { root } = await cdp.send("DOM.getDocument", { depth: -1, pierce: true });
    const node = findNode(root, attribute, value);
    assert.ok(node, `Missing ${attribute}=${value}`);
    const { object } = await cdp.send("DOM.resolveNode", { nodeId: node.nodeId });
    const result = await cdp.send("Runtime.callFunctionOn", { objectId: object.objectId, functionDeclaration: fn.toString(), arguments: args.map((value) => ({ value })), returnByValue: true });
    assert.ok(!result.exceptionDetails, JSON.stringify(result.exceptionDetails));
    return result.result.value;
  }
  const toolbar = (fn, args) => inspect("class", "vb-toolbar", fn, args);
  const drag = async (x, y, x2, y2) => { await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x2, y2, { steps: 5 }); await page.mouse.up(); };
  report.toolbar = [];
  for (const [name, width, height, touch] of [["desktop", 1280, 900, false], ["narrow", 320, 640, false], ["touch", 390, 844, true]]) {
    await page.setViewportSize({ width, height });
    await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: touch, maxTouchPoints: 1 });
    await eventually(snapshot, (state) => state.browser.viewport.width === width && state.browser.viewport.height === height, `${name}: viewport published`);
    const headerGeometry = await toolbar(function () {
      const icons = [this.querySelector(".vb-logo"), this.querySelector("[data-action='info'] .vb-icon"), this.querySelector("[data-action='close'] .vb-icon")];
      const measure = () => icons.map((icon) => { const r = icon.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2, width: r.width, height: r.height }; });
      const dot = this.querySelector(".vb-dot");
      const present = measure(); dot.hidden = true; const absent = measure(); dot.hidden = false;
      const info = this.querySelector("[data-action='info']");
      const prior = info.dataset.unread; info.dataset.unread = "true"; const unread = measure();
      const unreadPosition = getComputedStyle(info, "::after").position; info.dataset.unread = prior;
      return { present, absent, unread, unreadPosition, badgePosition: getComputedStyle(dot).position,
        visibleLabels: this.querySelectorAll(".vb-toolbar-head .vb-control-label").length,
        modeClipped: getComputedStyle(this.querySelector(".vb-input-mode")).clipPath };
    });
    report.headerGeometry ||= [];
    report.headerGeometry.push({ name, ...headerGeometry });
    assert.deepEqual(headerGeometry.present, headerGeometry.absent, `${name}: connection badge shifts icons`);
    assert.deepEqual(headerGeometry.present, headerGeometry.unread, `${name}: unread badge shifts icons`);
    assert.equal(headerGeometry.badgePosition, "absolute"); assert.equal(headerGeometry.unreadPosition, "absolute");
    assert.equal(headerGeometry.visibleLabels, 0); assert.equal(headerGeometry.modeClipped, "inset(50%)");
    const headerIcons = headerGeometry.present;
    for (const icon of headerIcons) { assert.equal(icon.width, 24); assert.equal(icon.height, 24); assert.equal(icon.y, headerIcons[0].y); }
    assert.ok(Math.abs((headerIcons[1].x - headerIcons[0].x) - (headerIcons[2].x - headerIcons[1].x)) < 1);
    const dimensions = await toolbar(function () {
      const box = this.getBoundingClientRect();
      return { coarse: matchMedia("(pointer:coarse)").matches, width: box.width, left: box.left, right: box.right,
        overflowX: this.scrollWidth > this.clientWidth,
        icons: [...this.querySelectorAll(".vb-icon")].map((icon) => {
          const r = icon.getBoundingClientRect(), b = icon.closest("button").getBoundingClientRect();
          return { width: r.width, height: r.height, buttonWidth: b.width, buttonHeight: b.height, contained: r.left >= b.left && r.right <= b.right && r.top >= b.top && r.bottom <= b.bottom };
        }) };
    });
    assert.equal(dimensions.coarse, touch);
    assert.ok(dimensions.left >= 0 && dimensions.right <= width);
    assert.equal(dimensions.overflowX, false, `${name}: horizontal overflow`);
    for (const icon of dimensions.icons) {
      assert.equal(icon.width, 24, name); assert.equal(icon.height, 24, name); assert.ok(icon.contained, name);
      assert.ok(icon.buttonHeight >= (touch ? 54 : 44)); assert.ok(icon.buttonWidth >= (touch ? 44 : 24));
    }
    const edges = await toolbar(function () {
      const r = this.getBoundingClientRect();
      return [...this.querySelectorAll(".vb-toolbar-head,.vb-tool-grid,.vb-action-grid")].map((group) => {
        const children = [...group.children].map((item) => item.getBoundingClientRect());
        const box = group.getBoundingClientRect();
        return { left: box.left - r.left, right: r.right - box.right,
          insetLeft: Math.min(...children.map((b) => b.left)) - box.left,
          insetRight: box.right - Math.max(...children.map((b) => b.right)),
          insetTop: Math.min(...children.map((b) => b.top)) - box.top };
      });
    });
    for (const edge of edges) {
      assert.ok(edge.left <= 1 && edge.right <= 1, `${name}: group must reach toolbar border`);
      assert.equal(edge.insetLeft, 0); assert.equal(edge.insetRight, 0); assert.ok(edge.insetTop <= 1);
    }
    for (const [attribute, value] of [["data-tool", "pen"], ["data-action", "color"], ["data-action", "record-area"], ["data-action", "close"]]) {
      await inspect(attribute, value, function () { this.scrollIntoView({ block: "nearest" }); });
      const box = await inspect(attribute, value, function () { const r = this.getBoundingClientRect(); return { x: r.x, y: r.y }; });
      await page.mouse.move(box.x + 1, box.y + 1);
      const hover = await inspect(attribute, value, function () {
        const r = this.getBoundingClientRect(), css = getComputedStyle(this), root = this.getRootNode();
        const radii = [css.borderTopLeftRadius, css.borderTopRightRadius, css.borderBottomLeftRadius, css.borderBottomRightRadius].map(parseFloat);
        const inside = radii.map((radius) => Math.max(1, radius * .4));
        const points = [[r.left + inside[0], r.top + inside[0]], [r.right - inside[1], r.top + inside[1]], [r.left + inside[2], r.bottom - inside[2]], [r.right - inside[3], r.bottom - inside[3]]];
        return { radii, background: css.backgroundColor, hovered: this.matches(":hover"), cornersHit: points.every(([x, y]) => root.elementFromPoint(x, y)?.closest("button") === this) };
      });
      const hoverLabel = `${name}/${value}: ${JSON.stringify(hover)}`;
      const outerRadius = touch ? 15 : 11;
      assert.deepEqual(hover.radii, value === "close" ? [0, outerRadius, 0, 0] : value === "record-area" ? [0, 0, outerRadius, outerRadius] : [0, 0, 0, 0], hoverLabel);
      assert.equal(hover.hovered, true, hoverLabel); assert.equal(hover.cornersHit, true, hoverLabel);
      if (!touch) assert.equal(hover.background, "rgb(42, 42, 48)", `${name}: hover must fill button corners`);
    }
    await page.screenshot({ path: join(artifacts, `toolbar-hover-${name}.png`) });
    await clickShadow(page, cdp, "data-action", "color");
    assert.equal(await toolbar(function () { return this.querySelector("[data-action='color']").getAttribute("aria-expanded"); }), "true");
    await clickShadow(page, cdp, "data-action", "color");
    assert.equal(await toolbar(function () { return this.querySelector("[data-action='color']").getAttribute("aria-expanded"); }), "false");
    report.toolbar.push({ name, ...dimensions });
  }
  await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: false });
  await page.setViewportSize({ width: 1280, height: 900 });
  await eventually(snapshot, (state) => state.browser.viewport.width === 1280, "desktop restored");
  await tool("vibink_send_message", { message: "Synthetic unread feedback for header verification." });
  await eventually(() => toolbar(function () { const b = this.querySelector("[data-action='info']"); return b.dataset.unread === "true" && b.getAttribute("aria-label").includes("unread"); }), Boolean, "unread notification and accessible name");
  await clickShadow(page, cdp, "data-action", "info");
  assert.equal(await toolbar(function () { const b = this.querySelector("[data-action='info']"); return b.dataset.unread === "false" && b.getAttribute("aria-expanded") === "true"; }), true);
  await clickShadow(page, cdp, "data-action", "info");
  const grip = await inspect("class", "vb-grip", function () { const r = this.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
  const beforeDrag = await toolbar(function () { const r = this.getBoundingClientRect(); return { x: r.x, y: r.y }; });
  await drag(grip.x, grip.y, grip.x - 80, grip.y + 50);
  const afterDrag = await toolbar(function () { const r = this.getBoundingClientRect(); return { x: r.x, y: r.y }; });
  assert.equal(afterDrag.x, beforeDrag.x - 80); assert.equal(afterDrag.y, beforeDrag.y + 50);
  await drag(grip.x - 80, grip.y + 50, grip.x, grip.y);
  await toolbar(function () { this.style.left = ""; this.style.top = ""; this.style.right = ""; });
  await clickShadow(page, cdp, "data-action", "close");
  await eventually(snapshot, (s) => !s.browser.enabled, "icon-only Hide action");
  assert.equal((await reactivate()).ok, true);
  await eventually(snapshot, (s) => s.browser.enabled, "reactivate after Hide");
  report.checks.push("Header icons align in three equal cells with no visible labels. Connection/unread badge presence does not move icons. Actual unread feedback, Info acknowledgement, drag, and Hide/reopen all passed; outer corner buttons conform only at their exterior corners.");
  assert.equal(await toolbar(function () { return Boolean(this.querySelector("[data-tool='handwriting']")); }), false);
  await page.keyboard.press("w");
  assert.notEqual((await snapshot()).browser.tool, "handwriting");
  await clickShadow(page, cdp, "data-action", "color");
  await clickShadow(page, cdp, "data-annotation-color", "#38bdf8");
  await page.keyboard.press("Escape");
  assert.equal(await toolbar(function () { return this.querySelector("[data-action='color']").getAttribute("aria-expanded"); }), "false");
  report.checks.push("All toolbar icons rendered at 24×24 CSS px without clipping/overflow on desktop, 320px narrow, and emulated coarse-pointer layouts. Square buttons reached group edges with zero inset gutters; trusted hover and all four corner hit-tests passed. Color toggled open/closed in all three. Write and its shortcut are retired.");

  await clickShadow(page, cdp, "data-tool", "rectangle");
  assert.equal(await toolbar(function () { return this.querySelector("[data-tool='rectangle']").getAttribute("aria-expanded"); }), "false");
  await drag(100, 100, 260, 180);
  await eventually(snapshot, (s) => s.browser.annotations.length === 1, "square rectangle");
  for (const [shape, x] of [["rounded", 310], ["circle", 520]]) {
    await clickShadow(page, cdp, "data-tool", "rectangle");
    assert.equal(await toolbar(function () { return this.querySelector("[data-tool='rectangle']").getAttribute("aria-expanded"); }), "true");
    await clickShadow(page, cdp, "data-shape", shape);
    await drag(x, 100, x + 160, 180);
  }
  const shapes = await eventually(snapshot, (s) => s.browser.annotations.length === 3, "shape variants");
  assert.deepEqual(shapes.browser.annotations.map((a) => a.type), ["rectangle", "rectangle", "circle"]);
  assert.equal(shapes.browser.annotations[1].cornerRadius, 16);
  assert.equal(shapes.browser.annotations[0].color, "#38bdf8");
  await clickShadow(page, cdp, "data-tool", "arrow"); await drag(740, 100, 900, 180);
  await eventually(snapshot, (s) => s.browser.annotations.at(-1)?.type === "arrow", "separate arrow");
  report.checks.push("First Shape click activates drawing; second opens options. Square rectangle, rounded rectangle (radius preserved in bridge), circle, and separate Arrow rendered and published.");

  await clickShadow(page, cdp, "data-tool", "ruler");
  await drag(100, 300, 450, 300);
  await drag(500, 400, 1274, 650);
  await drag(100, 800, 480, 450);
  await eventually(snapshot, (s) => s.browser.annotations.filter((a) => a.type === "ruler").length === 3, "three rulers");
  const rulerIds = await toolbar(function () { return [...this.getRootNode().querySelectorAll(".vb-ruler-label")].map((b) => b.dataset.rulerId); });
  for (const rulerId of rulerIds) {
    const box = await inspect("data-ruler-id", rulerId, function () { const r = this.getBoundingClientRect(); return { x: r.x, y: r.y, right: r.right, bottom: r.bottom, height: r.height }; });
    assert.ok(box.x >= 4 && box.y >= 4 && box.right <= 1276 && box.bottom <= 896);
    assert.ok(box.height >= 28);
  }
  await page.screenshot({ path: join(artifacts, "toolbar-rulers.png") });
  await clickShadow(page, cdp, "data-tool", "select");
  await page.mouse.click(250, 300); await page.keyboard.press("Delete");
  await eventually(snapshot, (s) => s.browser.annotations.filter((a) => a.type === "ruler").length === 2, "line select/delete");
  await page.keyboard.press("Control+z");
  await eventually(snapshot, (s) => s.browser.annotations.filter((a) => a.type === "ruler").length === 3, "undo ruler deletion");
  await clickShadow(page, cdp, "data-ruler-id", rulerIds[1]);
  await clickShadow(page, cdp, "data-action", "delete-ruler");
  await eventually(snapshot, (s) => s.browser.annotations.filter((a) => a.type === "ruler").length === 2, "label select/delete button");
  await inspect("data-ruler-id", rulerIds[2], function () { this.focus(); });
  await page.keyboard.press("Enter"); await page.keyboard.press("Backspace");
  await eventually(snapshot, (s) => s.browser.annotations.filter((a) => a.type === "ruler").length === 1, "keyboard label select/backspace");
  await clickShadow(page, cdp, "data-tool", "eraser"); await page.mouse.click(250, 300);
  await eventually(snapshot, (s) => !s.browser.annotations.some((a) => a.type === "ruler"), "existing ruler eraser");
  report.checks.push("Horizontal/diagonal rulers kept labels within viewport; line selection + Delete, label selection + Delete button, keyboard label activation + Backspace, undo, and existing Eraser all worked.");
  await setZoom(1.5);
  await eventually(snapshot, (s) => s.browser.viewport.width < 1000 && s.browser.annotations.length === 0, "zoom invalidates old spatial marks");
  await clickShadow(page, cdp, "data-tool", "ruler");
  const viewport = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
  await drag(100, 150, viewport.width - 5, viewport.height - 50);
  await eventually(snapshot, (s) => s.browser.annotations.filter((a) => a.type === "ruler").length === 1, "zoomed ruler");
  const zoomed = await toolbar(function () { const r = this.getRootNode().querySelector(".vb-ruler-label").getBoundingClientRect(); return { x: r.x, y: r.y, right: r.right, bottom: r.bottom }; });
  assert.ok(zoomed.x >= 4 && zoomed.y >= 4 && zoomed.right <= viewport.width - 4 && zoomed.bottom <= viewport.height - 4);
  const chrome = await toolbar(function () { const r = this.getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom }; });
  assert.ok(zoomed.right <= chrome.left || zoomed.x >= chrome.right || zoomed.bottom <= chrome.top || zoomed.y >= chrome.bottom, "Ruler label must not hide behind toolbar");
  await page.screenshot({ path: join(artifacts, "ruler-150-percent.png") });
  await setZoom(1);
  await eventually(snapshot, (s) => s.browser.viewport.width === 1280 && s.browser.annotations.length === 0, "zoom restored");
  report.checks.push("At actual 150% tab zoom, ruler labels remained fully inside the viewport; zoom changes invalidated old spatial marks.");
}
