import assert from "node:assert/strict";

// Synthetic sidebar and file list on the isolated video-smoke.mjs --local page.
export async function checkArrowAnchors(page, inspect) {
  await page.evaluate(() => {
    for (const [id, left] of [["sidebar", 240], ["files", 640]]) {
      const panel = document.createElement("section");
      panel.id = id;
      panel.style.cssText = `position:fixed;top:360px;left:${left}px;width:150px;height:200px;overflow:auto`;
      const target = document.createElement("div");
      target.style.cssText = "margin-top:100px;width:120px;height:40px;margin-bottom:900px;background:gray";
      panel.append(target);
      document.body.append(panel);
    }
  });
  const check = async (present, absent = []) => {
    const points = [...present, ...absent];
    const expected = points.map((_, i) => i < present.length);
    for (let i = 0; i < 30; i++) {
      const pixels = await inspect(".vb-canvas", points);
      if (pixels.every((value, j) => value === expected[j])) return;
      if (i === 29) assert.deepEqual(pixels, expected, "arrow pixels at " + JSON.stringify(points));
      await page.waitForTimeout(50);
    }
  };
  const scroll = (selector, y) => page.locator(selector).evaluate((el, offset) => el.scrollTop = offset, y);
  await page.keyboard.press("z");
  await page.mouse.move(300, 480);
  await page.mouse.down();
  await page.mouse.move(700, 480, { steps: 8 });
  await page.mouse.up();
  await check([[300, 480], [500, 480], [700, 480]]);
  await scroll("#files", 80);
  await check([[300, 480], [500, 440], [700, 400]], [[700, 480], [500, 480]]);
  await scroll("#sidebar", 40);
  await check([[300, 440], [500, 420], [700, 400]], [[300, 480]]);
  await page.keyboard.press("Control+z");
  await check([], [[500, 420]]);
  await scroll("#files", 0);
  await page.keyboard.press("Control+Shift+z");
  await check([[300, 440], [500, 460], [700, 480]]);
  await page.locator("#files").evaluate(el => el.style.left = "700px");
  await check([[300, 440], [760, 480]], [[700, 480]]);
  await scroll("#files", 600);
  await check([[300, 440], [530, 160]], [[760, 480], [530, 220]]);
  await scroll("#files", 0);
  await check([[300, 440], [760, 480]]);
  const size = page.viewportSize();
  await page.setViewportSize({ width: size.width - 80, height: size.height });
  await check([[300, 440], [530, 460], [760, 480]]);
  await page.setViewportSize(size);
  await page.keyboard.down("d");
  await page.waitForTimeout(650);
  await page.keyboard.up("d");
  await check([], [[530, 460]]);
  await page.evaluate(() => { document.querySelector("#sidebar").remove(); document.querySelector("#files").remove(); });
  console.log("PASS dual-anchor arrow, independent scroll, undo/redo, layout, offscreen and resize");
}
