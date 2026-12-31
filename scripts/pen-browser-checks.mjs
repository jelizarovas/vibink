import assert from "node:assert/strict";

// Runs on the isolated offline fixture in video-smoke.mjs --local.
export async function checkPenHover(page, inspect) {
  const cdp = await page.context().newCDPSession(page);
  const pen = (x, type = "mouseMoved", buttons = 0, y = 480) => cdp.send("Input.dispatchMouseEvent", {
    type, x, y, pointerType: "pen", buttons, button: type === "mouseMoved" && !buttons ? "none" : "left",
    force: buttons ? 0.5 : 0,
  });
  const tip = ".vb-pen-cursor";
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
  await pen(-5);
  assert.equal(await inspect(tip, "data-open"), "false");
  await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: 420, y: 480 }] });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await page.waitForFunction(() => document.querySelector("#hover-menu").dataset.clicked === "yes", null, { timeout: 2000 });
  await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: false });
  await menu.evaluate(node => node.remove());
  await cdp.detach();
  console.log("PASS stylus hover, live brush preview and native touch after pen exit");
}
