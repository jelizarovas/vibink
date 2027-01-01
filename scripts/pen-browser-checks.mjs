import assert from "node:assert/strict";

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
