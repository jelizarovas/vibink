import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";
import { sanitizeAnnotationForBridge, sanitizeHandwritingDraftForBridge } from "../bridge/vibink-bridge.mjs";

const content = await readFile(new URL("../extension/content.js", import.meta.url), "utf8");

function between(start, end) {
  const startIndex = content.indexOf(start);
  const endIndex = content.indexOf(end, startIndex);
  assert.notEqual(startIndex, -1, `missing ${start}`);
  assert.notEqual(endIndex, -1, `missing ${end}`);
  return content.slice(startIndex, endIndex);
}

test("Ruler reports CSS pixels, rem, and target-relative em without claiming physical DPI", () => {
  const ruler = between("function measurementForAnnotation", "function drawAnnotation");
  const serialization = between("function serializableAnnotation", "function addHistory");

  assert.match(content, /ruler: \{ label: "Measure CSS-pixel distance", shortLabel: "Ruler"/);
  assert.match(ruler, /Math\.hypot\(end\.x - start\.x, end\.y - start\.y\)/);
  assert.match(ruler, /getComputedStyle\(document\.documentElement\)\.fontSize/);
  assert.match(ruler, /getComputedStyle\(state\.selectedElement\)\.fontSize/);
  assert.match(ruler, /const spacing = rulerTickSpacing\(distance\)/);
  assert.match(ruler, /index % 5 === 0/);
  assert.match(ruler, /em n\/a/);
  assert.match(serialization, /annotation\.type === "ruler"/);
  assert.doesNotMatch(ruler, /devicePixelRatio|dpi|physical/i);
});

test("ruler ticks stay sparse for short, diagonal, and long CSS-pixel spans", () => {
  const spacing = vm.runInNewContext(`(${between("function rulerTickSpacing", "function rulerLabelLayout")})`);
  for (const distance of [1, 10, 40, 264.1, 636.5, 894.7, 1920, 5000, 100000]) {
    const step = spacing(distance);
    assert.ok(step >= 16);
    assert.ok(Math.floor(distance / step) <= 40);
  }
});

test("rounded rectangle intent survives sanitization with bounded radius", () => {
  const rectangle = { type: "rectangle", x: .1, y: .2, x2: .5, y2: .6, cornerRadius: 16 };
  assert.equal(sanitizeAnnotationForBridge(rectangle).cornerRadius, 16);
  assert.equal(sanitizeAnnotationForBridge({ ...rectangle, cornerRadius: 999 }).cornerRadius, 64);
  assert.equal(sanitizeAnnotationForBridge({ ...rectangle, type: "circle" }).cornerRadius, undefined);
});

test("pen, mouse, and touch keep separate tools with a compatibility-mouse window and rAF strokes", () => {
  const pointer = between("function withinPenCompatibilityWindow", 'textEditor.addEventListener("keydown"');

  assert.match(content, /PEN_MOUSE_COMPATIBILITY_WINDOW_MS = 900/);
  assert.match(content, /MIN_POINT_DISTANCE_PX = 0\.75/);
  assert.match(content, /let stylusTool = "pen"/);
  assert.match(content, /function resolvePointerTool/);
  assert.match(content, /function isCompatibilityMouse/);
  assert.match(content, /function queueStrokeRender/);
  assert.match(content, /requestAnimationFrame/);
  assert.match(content, /function appendStrokePoints/);
  assert.match(content, /function smoothStrokePoints/);
  assert.match(content, /if \(tool !== "hand"\) stylusTool = tool/);
  assert.match(content, /button\.dataset\.stylus = String\(stylusEnabled && button\.dataset\.tool === stylusTool/);
  assert.match(content, /\.vb-tool\[data-stylus='true'\]/);
  assert.match(content, /function toggleStylusEnabled/);
  assert.match(content, /stylusManualOverride = true/);
  assert.match(content, /lostpointercapture/);
  assert.match(content, /function redo\(/);
  assert.match(content, /TOOL_SHORTCUTS/);
  assert.match(content, /penTipDown/);
  assert.match(pointer, /if \(event\.pointerType === "pen"\) \{\s*if \(!stylusEnabled\) return state\.tool;/);
  assert.match(pointer, /suppressTouchDuringPenStroke/);
  assert.match(content, /touchstart", "touchmove", "touchend", "touchcancel/);
  assert.doesNotMatch(content, /inspect-hover|hoverTarget|highlightElement/);
});

test("straight ink uses screen pixels, ignores trackpad wobble and keeps intentional diagonals", () => {
  const straighten = vm.runInNewContext(`(${between("function straightStroke", "function smoothStrokePoints")})`,
    { innerWidth: 1200, innerHeight: 600 });
  const start = { x: .5, y: .5 };
  const draft = { points: [start, { x: .4, y: .06 }] };
  straighten(draft, { x: .25, y: .6 }); // 300px left, 60px down
  assert.equal(draft.straight, true);
  assert.equal(draft.points.length, 2);
  assert.equal(draft.points[0], start);
  assert.equal(draft.points[1].x, .25);
  assert.equal(draft.points[1].y, .5);
  straighten(draft, { x: .52, y: .25 });
  assert.equal(draft.points[1].x, .5);
  assert.equal(draft.points[1].y, .25);
  const diagonal = { x: .65, y: .8 };
  straighten(draft, diagonal);
  assert.equal(draft.points[1], diagonal);
  assert.equal(draft.points.length, 2);
});

test("select pierces same-origin frames and open shadows and publishes test ids", () => {
  assert.match(content, /function deepestElementFromPoint/);
  assert.match(content, /function pierceFromRoot/);
  assert.match(content, /candidate\.contentDocument/);
  assert.match(content, /candidate\.shadowRoot/);
  assert.match(content, /data-testid/);
  assert.match(content, /labelledByText/);
  assert.match(content, /function handleCapturedScroll/);
  assert.match(content, /visualViewport\?\.addEventListener\("scroll"/);
  assert.match(content, /document\.addEventListener\("scroll", handleCapturedScroll/);
});

test("pen eraser and toolbar Eraser remove only user annotations while touch passes through", () => {
  const eraser = between("function annotationHitByEraser", "function applyStroke");
  const pointer = between("function penBarrelSelectRequested", 'textEditor.addEventListener("keydown"');

  assert.match(content, /eraser: \{ label: "Erase my annotations", shortLabel: "Eraser"/);
  assert.match(pointer, /event\.button === 5/);
  assert.match(pointer, /event\.buttons & 32/);
  assert.match(pointer, /event\.inverted === true/);
  assert.match(pointer, /event\.eraser === true/);
  assert.match(eraser, /state\.annotations\.filter/);
  assert.doesNotMatch(eraser, /assistantAnnotations|activeProposal|selectedElement/);
  assert.match(pointer, /event\.pointerType === "touch"/);
  assert.match(pointer, /suppressTouchDuringPenStroke/);
  assert.match(pointer, /restoreTemporaryPenEraser/);
  assert.match(pointer, /event\.pointerType === "mouse"/);
  assert.match(pointer, /window\.addEventListener\("contextmenu"/);
});

test("component and area selection toggle off without clearing annotations and use reduced-motion-safe marching dashes", () => {
  const select = between("function chooseTarget", "function openTextEditor");
  const outlineRenderer = between("function strokeSelectionOutline", "function renderTarget");

  assert.match(select, /candidate === state\.selectedElement/);
  assert.match(select, /clickedInsideSelectedArea/);
  assert.match(select, /sameArea/);
  assert.match(select, /Your annotations are unchanged/);
  assert.doesNotMatch(select, /state\.annotations =/);
  assert.match(content, /prefers-reduced-motion: reduce/);
  assert.match(outlineRenderer, /context\.lineDashOffset = reducedMotionQuery\?\.matches \? 0 : selectionDashOffset/);
  assert.match(content, /selectionDashOffset = \(selectionDashOffset - 1\) % 20/);
});

test("Write is retired while legacy handwriting metadata still excludes transcription", () => {
  assert.doesNotMatch(content, /handwriting: \{|w: "handwriting"|function applyHandwritingDraft|data-handwriting-panel/);
  assert.match(content, /text: \{ label: "Add text note"/);

  const safe = sanitizeHandwritingDraftForBridge({
    draftId: "handwriting-safe",
    target: { tagName: "INPUT", role: "textbox", rect: { x: 0.1, y: 0.2, width: 0.3, height: 0.1 } },
    strokeCount: 3,
    mode: "replace",
    status: "ready_for_confirmation",
    text: "must not cross bridge",
  });
  assert.deepEqual(safe, {
    draftId: "handwriting-safe",
    target: safe.target,
    strokeCount: 3,
    mode: "replace",
    status: "ready_for_confirmation",
    recognition: "local-engine-unavailable",
  });
  assert.equal(Object.hasOwn(safe, "text"), false);
});
