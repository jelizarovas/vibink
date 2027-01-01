import assert from "node:assert/strict";

export async function checkTouchScroll(page, inspect) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
  const touch = (type, ...points) => cdp.send("Input.dispatchTouchEvent", {
    type, touchPoints: points.map(([x, y], id) => ({ x, y, id })),
  });
  const ink = (...points) => inspect(".vb-canvas", points);
  const pan = async (x, y, dy) => {
    await touch("touchStart", [x, y], [x + 60, y]);
    await touch("touchMove", [x, y - dy], [x + 60, y - dy]);
    await touch("touchEnd");
    await page.waitForTimeout(100);
  };
  await page.keyboard.press("a");
  const viewport = () => page.evaluate(() => ({
    scale: visualViewport.scale, x: visualViewport.offsetLeft, y: visualViewport.offsetTop,
    width: visualViewport.width, height: visualViewport.height,
  }));
  // CDP scales touch coordinates on dispatch. Keep the finger positions
  // in screen pixels as Chrome updates the visual viewport each frame.
  const pinch = async (start, step) => {
    for (let i = 0; i <= 8; i++) {
      const { scale } = await viewport();
      const radius = start + step * i;
      await touch(i ? "touchMove" : "touchStart",
        [(550 - radius) / scale, 350 / scale], [(550 + radius) / scale, 350 / scale]);
      await page.waitForTimeout(45);
    }
    await touch("touchEnd");
    await page.waitForTimeout(200);
  };
  await touch("touchStart", [300, 350]);
  await touch("touchMove", [500, 350]);
  await touch("touchEnd");
  assert.deepEqual(await ink([400,350]), [true]);
  await page.keyboard.press("z");
  await touch("touchStart", [500, 320]);
  await touch("touchMove", [720, 320]);
  await touch("touchEnd");
  await page.keyboard.press("a");
  assert.deepEqual(await ink([610,320]), [true]);
  const toolbar = await inspect(".vb-toolbar");
  await pinch(100, 16);
  const zoom = await viewport();
  assert.ok(zoom.scale > 1.5, JSON.stringify(zoom));
  const controls = await inspect(".vb-toolbar");
  assert.ok(controls.left >= zoom.x && controls.right <= zoom.x + zoom.width &&
    controls.top >= zoom.y && controls.bottom <= zoom.y + zoom.height);
  assert.ok(Math.abs(controls.width * zoom.scale - toolbar.width) < 1);
  assert.deepEqual(await ink([400,350]), [true]);
  await touch("touchStart", [380 - zoom.x, 380 - zoom.y]);
  await touch("touchMove", [480 - zoom.x, 380 - zoom.y]);
  await touch("touchEnd");
  assert.deepEqual(await ink([400,350], [400,380]), [true,true], "draw under the finger while zoomed");
  await pan(400 - zoom.x, 335 - zoom.y, 30);
  assert.deepEqual(await ink([400,320], [400,350], [400,380]), [true,true,false], "both strokes track the panel");
  assert.deepEqual(await ink([500,290], [610,305], [720,320]), [true,true,true], "only the arrow tail scrolls");
  await touch("touchStart", [710 - zoom.x, 340 - zoom.y], [760 - zoom.x, 340 - zoom.y]);
  await touch("touchMove", [660 - zoom.x, 340 - zoom.y], [710 - zoom.x, 340 - zoom.y]);
  await touch("touchEnd");
  await page.waitForTimeout(300);
  assert.ok((await viewport()).x > zoom.x, "pan horizontally across a zoomed page");
  await pinch(250, -25);
  assert.equal((await viewport()).scale, 1);
  assert.equal(await page.locator("main").evaluate(node => node.scrollTop), 30);
  assert.deepEqual(await ink([400,320], [400,350]), [true,true], "zooming back preserves both anchors");
  await page.keyboard.press("Control+z");
  assert.deepEqual(await ink([400,320], [400,350]), [true,false], "pinch adds no undo entries");
  assert.deepEqual(await ink([610,305]), [true]);
  await page.keyboard.press("Control+z");
  await pan(400, 320, -30);
  assert.deepEqual(await ink([400,350]), [true]);
  console.log("PASS pinch in and out, zoomed finger drawing, toolbar bounds and anchored scrolling");
  // Put the second finger down after the first has already drawn a draft.
  await touch("touchStart", [320, 390]);
  await touch("touchMove", [350, 390]);
  await touch("touchStart", [350, 390], [420, 390]);
  await touch("touchMove", [350, 330], [420, 330]);
  await touch("touchEnd");
  await page.waitForTimeout(120);
  assert.equal(await page.locator("main").evaluate(node => node.scrollTop), 60);
  assert.equal(await page.evaluate(() => scrollY), 0);
  assert.deepEqual(await ink([400,290], [400,350], [335,390], [335,330]), [true,false,false,false]);
  assert.equal(await inspect('[data-tool="pen"]', "aria-pressed"), "true");
  await pan(800, 510, 80);
  assert.equal(await page.evaluate(() => scrollY), 80);
  assert.deepEqual(await ink([400,210], [800,430], [800,510]), [true,false,false]);
  await touch("touchStart", [750, 460]);
  await touch("touchMove", [900, 460]);
  await touch("touchEnd");
  assert.deepEqual(await ink([810,460]), [true], "one finger draws again after scrolling");
  await page.keyboard.press("Control+z");
  await page.keyboard.press("d");
  await pan(400, 210, -60);
  assert.deepEqual(await ink([400,270]), [true], "panning with Eraser does not erase");
  await page.keyboard.press("Control+Shift+z");
  assert.deepEqual(await ink([810,460]), [true], "scrolling preserves Redo");
  await page.keyboard.press("Control+z");
  await page.keyboard.press("Control+z");
  assert.deepEqual(await ink([400,270]), [false], "no extra undo entry for scrolling");
  await pan(800, 400, -80);
  assert.equal(await page.evaluate(() => scrollY), 0);
  const panel = page.locator("main");
  await panel.evaluate(node => {
    node.firstChild.style.width = "1200px";
    node.scrollTop = node.scrollHeight - node.clientHeight - 20;
    node.style.overscrollBehaviorY = "contain";
  });
  await page.keyboard.press("s");
  await touch("touchStart", [420, 370], [500, 370]);
  await touch("touchMove", [360, 310], [440, 310]);
  await touch("touchEnd");
  await page.waitForTimeout(100);
  assert.deepEqual(await panel.evaluate(node => [node.scrollLeft, node.scrollTop, scrollY]),
    [60, 720, 0], "two axes scroll within a contained panel");
  await panel.evaluate(node => { node.style.overscrollBehaviorY = "auto"; node.scrollTop -= 20; });
  await pan(380, 360, 60);
  assert.equal(await page.evaluate(() => scrollY), 40, "only the remaining motion scrolls the parent");
  await panel.evaluate(node => {
    node.firstChild.style.width = "";
    node.style.overscrollBehaviorY = "";
    node.scrollTo(0, 0);
    window.scrollTo(0, 0);
  });
  await page.waitForTimeout(100);
  await page.keyboard.press("c");
  await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: false });
  await cdp.detach();
  console.log("PASS one-finger ink, two-finger panel and page scrolling, anchors, erase rollback and undo/redo");
}

// Runs on the isolated offline fixture in video-smoke.mjs --local.
export async function checkPenHover(page, inspect) {
  const cdp = await page.context().newCDPSession(page);
  const pen = (x, type = "mouseMoved", buttons = 0, y = 480) => cdp.send("Input.dispatchMouseEvent", {
    type, x, y, pointerType: "pen", buttons, button: type === "mouseMoved" && !buttons ? "none" : "left",
    force: buttons ? 0.5 : 0,
  });
  const tip = ".vb-pen-cursor";
  await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true });
  const touch = (type, x, y) => cdp.send("Input.dispatchTouchEvent", {
    type, touchPoints: x === undefined ? [] : [{ x, y }],
  });
  const stroke = async y => {
    await touch("touchStart", 630, y);
    await touch("touchMove", 690, y);
    await touch("touchMove", 750, y);
    await touch("touchEnd");
    return inspect(".vb-canvas", [[650, y], [720, y]]);
  };
  await page.evaluate(() => {
    const menu = document.createElement("button");
    menu.id = "hover-menu";
    menu.style.cssText = "position:fixed;left:330px;top:440px;width:260px;height:90px";
    for (const name of ["pointerover", "pointerenter", "pointermove", "mouseover", "mouseenter", "mousemove"]) {
      menu.addEventListener(name, () => menu.dataset.leak = name);
    }
    menu.onclick = () => menu.dataset.clicked = "yes";
    document.body.append(menu);
  });
  const menu = page.locator("#hover-menu");
  await page.keyboard.press("a");
  assert.deepEqual(await stroke(540), [true, true], "touch draws before any pen is detected");
  await page.keyboard.press("Control+z");
  assert.deepEqual(await inspect(".vb-canvas", [[650,540], [720,540]]), [false, false]);
  await page.keyboard.press("c"); // Start with the page exposed and the stylus set to pen.
  await pen(370);
  await pen(400);
  const dot = await inspect(tip);
  assert.equal(dot.width, 4); // Previous keyboard test increased the default width.
  assert.equal(dot.x + dot.width / 2, 400);
  assert.equal(dot.y + dot.height / 2, 480);
  const color = await inspect(tip, "color");
  await page.keyboard.press("a");
  await page.keyboard.press("a");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("=");
  await page.keyboard.press("Escape");
  assert.equal((await inspect(tip)).width, 5);
  assert.notEqual(await inspect(tip, "color"), color);
  await pen(400, "mousePressed", 1);
  await pen(480, "mouseMoved", 1);
  await pen(480, "mouseReleased");
  await page.waitForTimeout(1050); // Hold still past the compatibility mouse window.
  assert.equal(await inspect(tip, "data-open"), "true");
  assert.equal(await menu.evaluate(node => node.matches(":hover")), false);
  assert.equal(await menu.getAttribute("data-leak"), null);
  assert.equal(await menu.getAttribute("data-clicked"), null);
  const button = await inspect('[data-tool="pen"]');
  await pen(button.x + 10, "mouseMoved", 0, button.y + 10);
  assert.equal(await inspect(tip, "data-open"), "false", "the toolbar stays accessible");
  await pen(400);
  assert.equal(await inspect(tip, "data-open"), "true");
  assert.deepEqual(await stroke(550), [false, false], "a nearby pen prevents palm ink");
  await pen(-5);
  assert.equal(await inspect(tip, "data-open"), "false");
  assert.deepEqual(await stroke(560), [true, true], "touch resumes immediately after pen exit");
  await page.keyboard.press("d");
  await touch("touchStart", 690, 560);
  await touch("touchEnd");
  assert.deepEqual(await inspect(".vb-canvas", [[650,560], [720,560]]), [false, false]);
  await page.keyboard.press("c");
  await touch("touchStart", 420, 480);
  await touch("touchEnd");
  await page.waitForFunction(() => document.querySelector("#hover-menu").dataset.clicked === "yes", null, { timeout: 2000 });
  await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: false });
  await menu.evaluate(node => node.remove());
  await cdp.detach();
  console.log("PASS stylus hover, live brush preview, finger drawing, erasing and native touch in Interact");
}
