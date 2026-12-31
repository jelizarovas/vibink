import assert from "node:assert/strict";

export async function checkStraightInk(page, inspect) {
  const { mouse, keyboard } = page;
  const ink = (...points) => inspect(".vb-canvas", points);
  for (const key of ["a", "s"]) {
    await keyboard.press(key);
    await mouse.click(300, 300);
    await keyboard.down("Shift");
    await mouse.click(500, 400);
    await mouse.click(700, 420);
    await keyboard.up("Shift");
    assert.deepEqual(await ink([300, 300], [400, 350], [500, 400], [600, 410], [700, 420]),
      [true, true, true, true, true], "successive Shift-clicks connect the exact endpoints");
    await keyboard.press("Control+z");
    assert.deepEqual(await ink([400, 350], [600, 410]), [true, false]);
    await keyboard.press("Control+z");
    assert.deepEqual(await ink([300, 300], [400, 350], [500, 400]), [false, false, false], "no leftover dot");

    await mouse.move(300, 300);
    if (key === "s") await keyboard.down("Shift");
    await mouse.down();
    await mouse.move(380, 343);
    await mouse.move(490, 315);
    if (key === "a") await keyboard.down("Shift"); // Straighten an existing freehand draft.
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    assert.deepEqual(await inspect(".vb-live-ink", [[380, 300], [380, 343]]), [true, false], "straight live preview");
    await keyboard.up("Shift");
    await mouse.move(520, 318);
    await mouse.up();
    assert.deepEqual(await ink([380, 300], [520, 300], [520, 318]), [true, true, false], "no freehand tail on release");

    await keyboard.down("Shift");
    await mouse.move(400, 300);
    await mouse.down();
    await mouse.move(400, 370);
    await mouse.up();
    await keyboard.up("Shift");
    assert.deepEqual(await ink([380, 300], [380, 370], [400, 340]), [false, true, false], "Shift-drag on ink still moves it");
    await keyboard.press("Control+z");
    await keyboard.press("Control+z");
    assert.deepEqual(await ink([380, 300], [380, 370]), [false, false]);
  }
  console.log("PASS pen and highlighter straight preview, Shift-click segments, Shift-drag, selection and undo");
}
