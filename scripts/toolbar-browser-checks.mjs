import assert from "node:assert/strict";
import { verifySelectionOutline } from "./selection-browser-checks.mjs";
import { join } from "node:path";

export async function runToolbarChecks({ page, cdp, tool, snapshot, clickShadow, eventually, report, artifacts, findNode, setZoom, reloadReview, reactivate }) {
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
      const icons = [this.querySelector(".vb-logo"), this.querySelector("[data-action='close'] .vb-icon")];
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
    for (const [index,icon] of headerIcons.entries()) { assert.equal(icon.width,index===0?36:24); assert.equal(icon.height,index===0?36:24); assert.equal(icon.y,headerIcons[0].y); }
    assert.equal(headerIcons.length, 2);
    const rows = await toolbar(function () {
      const box = selector => { const r = this.querySelector(selector).getBoundingClientRect(); return {x:r.x,y:r.y,width:r.width,height:r.height}; };
      return { eraser:box("[data-tool='eraser']"), color:box("[data-action='color']"), record:box("[data-action='record-area']"), info:box("[data-action='info']") };
    });
    assert.equal(rows.eraser.y, rows.color.y); assert.equal(rows.eraser.width, rows.color.width);
    assert.ok(rows.record.y > rows.info.y); assert.equal(rows.record.width,rows.info.width);
    assert.ok(rows.color.x < rows.eraser.x); assert.equal(rows.info.x, rows.record.x);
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
    for (const [attribute, value] of [["data-tool", "pen"], ["data-action", "color"], ["data-action", "record-area"], ["data-video", "open"], ["data-action", "info"], ["data-action", "close"]]) {
      await inspect(attribute, value, function () { this.scrollIntoView({ block: "nearest" }); });
      const box = await inspect(attribute, value, function () { const r = this.getBoundingClientRect(); return { x: r.x, y: r.y }; });
      await page.mouse.move(box.x + (value === "info" ? 7 : 1), box.y + (value === "info" ? 7 : 1));
      // Hover surfaces now fade in; inspect the settled presentation.
      await page.waitForTimeout(160);
      const hover = await inspect(attribute, value, function () {
        const r = this.getBoundingClientRect(), css = getComputedStyle(this), root = this.getRootNode();
        const radii = [css.borderTopLeftRadius, css.borderTopRightRadius, css.borderBottomLeftRadius, css.borderBottomRightRadius].map(parseFloat);
        const inside = radii.map((radius) => Math.max(1, radius * .4));
        const points = [[r.left + inside[0], r.top + inside[0]], [r.right - inside[1], r.top + inside[1]], [r.left + inside[2], r.bottom - inside[2]], [r.right - inside[3], r.bottom - inside[3]]];
        return { radii, background: css.backgroundColor, hovered: this.matches(":hover"), cornersHit: points.every(([x, y]) => root.elementFromPoint(x, y)?.closest("button") === this) };
      });
      const hoverLabel = `${name}/${value}: ${JSON.stringify(hover)}`;
      const outerRadius = touch ? 15 : 11;
      assert.deepEqual(hover.radii, value === "close" ? [0, outerRadius, 0, 0] : value === "open" ? [0, 0, 0, outerRadius] : value === "info" ? [outerRadius, 0, 0, 0] : [0, 0, 0, 0], hoverLabel);
      assert.equal(hover.hovered, true, hoverLabel); assert.equal(hover.cornersHit, true, hoverLabel);
      if (!touch) assert.notEqual(hover.background, "rgba(0, 0, 0, 0)", `${name}: hover must fill button corners`);
    }
    await page.screenshot({ path: join(artifacts, `toolbar-hover-${name}.png`) });
    await clickShadow(page, cdp, "data-action", "color");
    assert.equal(await toolbar(function () { return this.querySelector("[data-action='color']").getAttribute("aria-expanded"); }), "true");
    const palette=await inspect("class","vb-color-hex",function(){
      const panel=this.closest('.vb-panel'),head=this.parentElement,r=this.getBoundingClientRect(),bucket=head.querySelector('.vb-color-bucket').getBoundingClientRect(),close=head.querySelector('button').getBoundingClientRect();
      const swatches=[...panel.querySelectorAll('[data-annotation-color]')];
      return {count:swatches.length,unique:new Set(swatches.map(b=>b.dataset.annotationColor)).size,hex:this.value,selected:swatches.filter(b=>b.getAttribute('aria-pressed')==='true').map(b=>b.dataset.annotationColor),headerAligned:Math.abs(r.y+r.height/2-(close.y+close.height/2))<1&&bucket.right<=r.left&&r.right<=close.left,rows:new Set(swatches.map(b=>b.getBoundingClientRect().top)).size,minWidth:Math.min(...swatches.map(b=>b.getBoundingClientRect().width))};
    });
    assert.equal(palette.count,24);assert.equal(palette.unique,24);assert.equal(palette.rows,4);assert.ok(palette.minWidth>=44);assert.equal(palette.headerAligned,true);assert.deepEqual(palette.selected,[palette.hex]);
    if(name==='desktop'){
      const hoverAt=await inspect('data-annotation-color','#b91c1c',function(){const r=this.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2};});
      await page.mouse.move(hoverAt.x,hoverAt.y);await page.waitForTimeout(180);
      const hoverColor=await inspect('data-annotation-color','#b91c1c',function(){return {overlay:getComputedStyle(this,'::after').opacity,icon:getComputedStyle(this.querySelector('svg')).opacity,hex:this.closest('.vb-panel').querySelector('input').value};});
      assert.equal(hoverColor.overlay,'0.16');assert.equal(hoverColor.icon,'0.45');assert.equal(hoverColor.hex,palette.hex,'hover does not change saved color');
      await page.screenshot({path:join(artifacts,'palette-hover.png')});
    }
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
  const grip = await inspect("data-action", "info", function () { const r = this.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
  const beforeDrag = await toolbar(function () { const r = this.getBoundingClientRect(); return { x: r.x, y: r.y }; });
  assert.equal(await inspect("data-action","info",function(){return this.querySelector(".vb-eraser-ring");}),null,"logo has no hold ring");
  const holdDrag=async(x,y,x2,y2)=>{await page.mouse.move(x,y);await page.mouse.down();await page.mouse.move(x2,y2,{steps:5});await page.mouse.up();};
  await holdDrag(grip.x, grip.y, grip.x - 80, grip.y + 50);
  const afterDrag = await toolbar(function () { const r = this.getBoundingClientRect(); return { x: r.x, y: r.y }; });
  assert.equal(afterDrag.x, beforeDrag.x - 80); assert.equal(afterDrag.y, beforeDrag.y + 50);
  assert.equal(await toolbar(function(){return this.querySelector("[data-action='info']").getAttribute("aria-expanded");}),"false","holding logo drags without opening Info");
  await holdDrag(grip.x - 80, grip.y + 50, grip.x, grip.y);
  await inspect("data-action","info",function(){this.focus();});await page.keyboard.press("Enter");
  assert.equal(await toolbar(function(){return this.querySelector("[data-action='info']").getAttribute("aria-expanded");}),"true","keyboard Info");
  await page.keyboard.press("Enter");
  assert.equal(await toolbar(function(){return this.querySelector("[data-action='info']").getAttribute("aria-expanded");}),"false");
  const errorButton=()=>inspect("data-action","diagnostics",function(){const r=this.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2,active:this.getAttribute("aria-pressed"),holding:this.querySelector(".vb-eraser-slot").dataset.holding,progress:parseFloat(getComputedStyle(this.querySelector("[data-action-hold-meter]")).strokeDashoffset)};});
  let unexpectedDialogs=0;const rejectDialog=dialog=>{unexpectedDialogs++;void dialog.dismiss();};page.on("dialog",rejectDialog);
  await clickShadow(page,cdp,"data-action","diagnostics");assert.equal((await errorButton()).active,"false","Errors tap never enables diagnostics");
  const errorsAt=await errorButton();await page.mouse.move(errorsAt.x,errorsAt.y);await page.mouse.down();await page.waitForTimeout(220);
  const errorsHolding=await errorButton();assert.equal(errorsHolding.holding,"true");assert.ok(errorsHolding.progress>0&&errorsHolding.progress<1);
  await page.mouse.up();assert.equal((await errorButton()).active,"false","early release declines sharing");
  await page.mouse.down();await page.waitForTimeout(100);await page.keyboard.press("Escape");await page.waitForTimeout(450);await page.mouse.up();
  assert.equal((await errorButton()).active,"false","Escape cancels the pending hold");
  await inspect("data-action","diagnostics",function(){this.focus();});await page.keyboard.down("Space");await page.waitForTimeout(100);await page.keyboard.press("Tab");await page.waitForTimeout(450);await page.keyboard.up("Space");
  assert.equal((await errorButton()).active,"false","moving keyboard focus cancels the pending hold");
  await page.mouse.down();await page.waitForTimeout(550);await page.mouse.up();
  assert.equal((await errorButton()).active,"true","completed hold enables errors");
  await clickShadow(page,cdp,"data-action","diagnostics");assert.equal((await errorButton()).active,"false","tap stops errors");
  await inspect("data-action","diagnostics",function(){this.focus();});await page.keyboard.down("Space");await page.waitForTimeout(550);await page.keyboard.up("Space");
  assert.equal((await errorButton()).active,"true","keyboard hold enables errors");
  await clickShadow(page,cdp,"data-action","diagnostics");page.off("dialog",rejectDialog);assert.equal(unexpectedDialogs,0,"hold replaces native confirm dialog");
  await toolbar(function () { this.style.left = ""; this.style.top = ""; this.style.right = ""; });
  await clickShadow(page, cdp, "data-action", "close");
  await eventually(snapshot, (s) => !s.browser.enabled, "icon-only Hide action");
  assert.equal((await reactivate()).ok, true);
  await eventually(snapshot, (s) => s.browser.enabled, "reactivate after Hide");
  await clickShadow(page, cdp, "data-tool", "select");
  const hoverTarget = await page.locator("#smoke-target").boundingBox();
  const hoverState = () => toolbar(function () {
    const root = this.getRootNode(), hover = root.querySelector(".vb-select-hover");
    return { hidden: hover.hidden, id: hover.dataset.annotationId, cursor: root.querySelector(".vb-canvas").style.cursor, opacity: getComputedStyle(hover).opacity };
  });
  const hoverBefore = (await snapshot()).browser.target;
  await page.mouse.move(hoverTarget.x + hoverTarget.width / 2, hoverTarget.y + hoverTarget.height / 2);
  await page.waitForTimeout(60);
  const hovered = await hoverState();
  assert.equal(hovered.cursor, "pointer"); assert.equal(hovered.hidden, true, "No annotation preview over ordinary DOM");
  assert.deepEqual((await snapshot()).browser.target, hoverBefore, "Hover must not select or publish a target");
  await page.mouse.down(); assert.equal((await hoverState()).hidden, true); await page.mouse.up();
  await eventually(snapshot, s => s.browser.target?.selector?.includes("smoke-target"), "hovered element matches click selection");
  await verifySelectionOutline({page,cdp,findNode,rect:hoverTarget,label:"component",artifacts,report});
  await clickShadow(page,cdp,"data-action","css");
  const panelGeometry=await inspect("data-css-action","submit",function(){
    const panel=this.closest(".vb-panel"),actions=this.parentElement,r=panel.getBoundingClientRect(),a=actions.getBoundingClientRect();
    return {title:panel.querySelector(".vb-panel-title").textContent,left:a.left-r.left,right:r.right-a.right,bottom:r.bottom-a.bottom,gap:getComputedStyle(actions).gap,
      buttons:[...actions.children].map(b=>({radius:getComputedStyle(b).borderRadius,height:b.getBoundingClientRect().height})),colorWidth:panel.querySelector("select").getBoundingClientRect().width};
  });
  assert.equal(panelGeometry.title,"CSS preview");assert.equal(panelGeometry.gap,"0px");
  for(const edge of [panelGeometry.left,panelGeometry.right,panelGeometry.bottom])assert.ok(edge<=1,JSON.stringify(panelGeometry));
  assert.ok(panelGeometry.colorWidth>120);for(const b of panelGeometry.buttons){assert.equal(b.radius,"0px");assert.ok(b.height>=48);}
  await page.screenshot({path:join(artifacts,"css-panel.png")});
  await clickShadow(page,cdp,"data-css-action","cancel");
  // A tap on selected text now requests copy options. Isolate the visual
  // suggestion hold test with a non-text component of the same dimensions.
  await page.locator("#smoke-target").evaluate(node => { node.textContent = ""; });
  await clickShadow(page,cdp,"data-action","suggest");
  assert.equal(await toolbar(function(){return this.getRootNode().querySelector('.vb-feedback-panel').hidden;}),true,"Suggest tap does not open a panel");
  const suggestAt=await inspect("data-action","suggest",function(){const r=this.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2};});
  const priorRequest=(await snapshot()).request?.requestId;
  await page.mouse.move(suggestAt.x,suggestAt.y);await page.mouse.down();await page.waitForTimeout(200);await page.mouse.up();
  assert.equal((await snapshot()).request?.requestId,priorRequest,"short hold does not request suggestions");
  await page.mouse.down();await page.waitForTimeout(550);await page.mouse.up();
  await eventually(snapshot,s=>Boolean(s.request?.requestId&&s.request.requestId!==priorRequest),"hold Suggest submits selection directly");
  assert.equal(await toolbar(function(){return this.getRootNode().querySelector('.vb-feedback-panel').hidden;}),true);
  await page.keyboard.press("Escape");
  await eventually(snapshot,s=>!s.browser.target,"Escape clears selected component");
  await page.locator("#smoke-target").evaluate(node => { node.textContent = "Fixture component"; });
  assert.equal((await snapshot()).browser.tool,"select","first Escape preserves tool");
  await page.keyboard.press("Escape");await eventually(snapshot,s=>s.browser.tool==="interact","second Escape exits tool");
  await clickShadow(page,cdp,"data-tool","select");await clickShadow(page,cdp,"data-tool","select");
  assert.equal(await inspect("data-action","stylus",function(){return this.closest('section').hidden;}),false,"second Select opens pen options");
  await clickShadow(page,cdp,"data-action","stylus");assert.equal(await inspect("data-action","stylus",function(){return this.getAttribute('aria-pressed');}),"true");
  await clickShadow(page,cdp,"data-action","stylus");await page.keyboard.press("Escape");
  await clickShadow(page,cdp,"data-tool","pen");
  const selectAt=await inspect("data-tool","select",function(){const r=this.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2};});
  const selectHolding=()=>inspect("data-tool","select",function(){return this.querySelector('.vb-eraser-slot').dataset.holding;});
  await page.mouse.move(selectAt.x,selectAt.y);await page.mouse.down();await page.waitForTimeout(100);
  assert.equal(await selectHolding(),"false","Select ring stays hidden during a normal tap");
  await page.mouse.up();await page.waitForTimeout(120);
  assert.equal(await selectHolding(),"false","released tap never reveals a delayed ring");
  await clickShadow(page,cdp,"data-tool","pen");
  await page.mouse.move(selectAt.x,selectAt.y);await page.mouse.down();await page.waitForTimeout(230);
  assert.equal(await selectHolding(),"true","ring appears only during a deliberate hold");
  await page.waitForTimeout(320);await page.mouse.up();
  assert.equal(await inspect("data-action","stylus",function(){return this.closest('section').hidden;}),false,"hold Select opens pen options");
  await page.screenshot({path:join(artifacts,"select-options.png")});await page.keyboard.press("Escape");
  report.checks.push("CSS footer actions reach panel edges. Suggest completed hold sends context without opening a panel; early release cancels. Escape clears selection before leaving the tool. Select repeat-click and hold reveal the relocated Stylus toggle.");
  await clickShadow(page, cdp, "data-tool", "pen");
  assert.equal((await hoverState()).hidden, true, "toolbar/tool change hides hover");
  report.checks.push("Select uses a pointing hand. Ordinary page elements have no annotation highlight and remain selectable.");
  report.checks.push("Logo drags immediately with no ring and no accidental feedback opening; click/Enter still opens actual feedback. Select taps never flash a ring; deliberate holds reveal it after 180ms. Badges remain aligned. Errors consent and cancellation remain unchanged.");
  assert.equal(await toolbar(function () { return Boolean(this.querySelector("[data-tool='handwriting']")); }), false);
  await page.keyboard.press("s");
  await eventually(snapshot, s => s.browser.tool === "highlighter", "S activates highlighter");
  await page.keyboard.press("a");
  await eventually(snapshot, s => s.browser.tool === "pen", "A activates pen");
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
    const picker = await toolbar(function () {
      const panel = this.getRootNode().querySelector(".vb-shape-picker");
      return { width: panel.getBoundingClientRect().width, header: Boolean(panel.querySelector(".vb-panel-head")), buttons: [...panel.querySelectorAll("button")].map((button) => ({ label: button.getAttribute("aria-label"), text: button.textContent.trim(), iconWidth: button.querySelector("svg").getBoundingClientRect().width, selected: button.getAttribute("aria-pressed") })) };
    });
    assert.equal(picker.header, false);
    assert.ok(picker.width <= 148, "compact shape picker");
    assert.deepEqual(picker.buttons.map((b) => b.label), ["Rectangle", "Rounded rectangle", "Circle"]);
    assert.ok(picker.buttons.every((b) => !b.text && b.iconWidth === 24), "icon-only shape choices retain accessible labels");
    assert.equal(picker.buttons.filter((b) => b.selected === "true").length, 1);
    await clickShadow(page, cdp, "data-shape", shape);
    await drag(x, 100, x + 160, 180);
  }
  const shapes = await eventually(snapshot, (s) => s.browser.annotations.length === 3, "shape variants");
  assert.deepEqual(shapes.browser.annotations.map((a) => a.type), ["rectangle", "rectangle", "circle"]);
  assert.equal(shapes.browser.annotations[1].cornerRadius, 16);
  assert.equal(shapes.browser.annotations[0].color, "#a78bfa");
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
  await page.keyboard.press("Delete");
  await eventually(snapshot, (s) => s.browser.annotations.filter((a) => a.type === "ruler").length === 2, "label select/Delete key");
  await inspect("data-ruler-id", rulerIds[2], function () { this.focus(); });
  await page.keyboard.press("Enter"); await page.keyboard.press("Backspace");
  await eventually(snapshot, (s) => s.browser.annotations.filter((a) => a.type === "ruler").length === 1, "keyboard label select/backspace");
  await clickShadow(page, cdp, "data-tool", "eraser"); await page.mouse.click(250, 300);
  await eventually(snapshot, (s) => !s.browser.annotations.some((a) => a.type === "ruler"), "existing ruler eraser");
  report.checks.push("Horizontal/diagonal rulers kept labels within viewport; line selection + Delete, label selection + Delete key, keyboard label activation + Backspace, undo, and existing Eraser all worked.");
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
  assert.equal(await toolbar(function () { return Boolean(this.querySelector("[data-action='delete-ruler']")); }), false);
  assert.equal(await toolbar(function () { return Boolean(this.querySelector("[data-action='capture']")); }), false);
  assert.equal(await toolbar(function () { return Boolean(this.querySelector("[data-action='walkthrough']")); }), false);
  for (const type of ["pen", "highlighter", "arrow", "rectangle", "ellipse", "text", "ruler"]) {
    await clickShadow(page, cdp, "data-tool", "eraser");
    await clickShadow(page, cdp, "data-tool", "eraser");
    await clickShadow(page, cdp, "data-tool", type === "ellipse" ? "rectangle" : type);
    if (type === "rectangle" || type === "ellipse") {
      await clickShadow(page, cdp, "data-tool", "rectangle");
      await clickShadow(page, cdp, "data-shape", type === "ellipse" ? "circle" : "rectangle");
    }
    if (type === "text") {
      await page.mouse.click(180, 240); await page.keyboard.type("Delete this note"); await page.keyboard.press("Enter");
    } else await drag(160, 220, 360, 300);
    const drawn = await eventually(snapshot, s => s.browser.annotations.length === 1, `${type} created`);
    const id = drawn.browser.annotations[0].id;
    await clickShadow(page, cdp, "data-tool", "select");
    const pickX = type === "text" ? 210 : 260, pickY = type === "text" ? 247 : 260;
    await page.mouse.move(pickX,pickY);
    const preview = await eventually(hoverState,s => !s.hidden && Boolean(s.id),`${type} hover matches clickable annotation`);
    assert.equal(preview.opacity,"1");
    if(type==="pen") await page.screenshot({path:join(artifacts,"annotation-hover.png")});
    await drag(pickX,pickY,pickX+80,pickY+40);
    const moved = await eventually(snapshot,s => s.browser.annotations[0]?.x > drawn.browser.annotations[0].x + .05,`${type} moved`);
    assert.equal(moved.browser.annotations[0].id,id);
    assert.ok(Math.abs(moved.browser.annotations[0].x-drawn.browser.annotations[0].x-80/1280)<.001);
    assert.ok(Math.abs(moved.browser.annotations[0].y-drawn.browser.annotations[0].y-40/900)<.001);
    assert.equal((await hoverState()).hidden,true);
    await page.keyboard.press("Control+z");
    await eventually(snapshot,s => Math.abs(s.browser.annotations[0]?.x-drawn.browser.annotations[0].x)<.001,`${type} move undo`);
    if(type==="pen") {
      await page.mouse.move(pickX,pickY); await page.mouse.down(); await page.mouse.move(pickX+50,pickY+30);
      await page.keyboard.press("Escape"); await page.mouse.up();
      assert.equal((await snapshot()).browser.annotations[0].x,drawn.browser.annotations[0].x,"Escape cancels move");
      await clickShadow(page,cdp,"data-tool","select");
    }
    await page.mouse.click(pickX,pickY);
    const resizeKey = ["arrow","ruler"].includes(type) ? "end" : "se";
    const handlePoint = () => inspect("data-resize-handle",resizeKey,function(){const r=this.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2,width:r.width,hidden:this.hidden||this.parentElement.hidden,cursor:getComputedStyle(this).cursor};});
    const handle = await handlePoint(); assert.equal(handle.hidden,false); assert.equal(handle.cursor,"pointer");
    const original = (await snapshot()).browser.annotations[0];
    const resized = annotation => type==="text" ? annotation?.fontSize > original.fontSize : annotation?.x2 > original.x2 + .02;
    await drag(handle.x,handle.y,handle.x+90,handle.y+50);
    const resizeState = await eventually(snapshot,s => resized(s.browser.annotations[0]),`${type} resize`);
    assert.equal(resizeState.browser.annotations.length,1);
    assert.equal(resizeState.browser.annotations[0].x,original.x,`${type} opposite corner stays anchored`);
    assert.equal(resizeState.browser.annotations[0].y,original.y);
    if(type==="text") await page.screenshot({path:join(artifacts,"text-resize-handles.png")});
    await page.keyboard.press("Control+z");
    await eventually(snapshot,s => JSON.stringify(s.browser.annotations[0])===JSON.stringify(original),`${type} resize undo`);
    if(type==="rectangle") {
      const northwest = await inspect("data-resize-handle","nw",function(){const r=this.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};});
      await drag(northwest.x,northwest.y,northwest.x-40,northwest.y-30);
      const fromNorthwest = await eventually(snapshot,s => s.browser.annotations[0]?.x<original.x,"opposite corner resize");
      assert.equal(fromNorthwest.browser.annotations[0].x2,original.x2);assert.equal(fromNorthwest.browser.annotations[0].y2,original.y2);
      await page.keyboard.press("Control+z");
      await eventually(snapshot,s => JSON.stringify(s.browser.annotations[0])===JSON.stringify(original),"opposite corner undo");
      await inspect("data-resize-handle",resizeKey,function(){this.focus();});
      await page.keyboard.press("Shift+ArrowRight");
      await eventually(snapshot,s => s.browser.annotations[0]?.x2>original.x2, "keyboard resize");
      await page.keyboard.press("Control+z");
      await eventually(snapshot,s => JSON.stringify(s.browser.annotations[0])===JSON.stringify(original),"keyboard resize undo");
      const cancel = await handlePoint();
      await page.mouse.move(cancel.x,cancel.y);await page.mouse.down();await page.mouse.move(cancel.x+60,cancel.y+40);
      await page.keyboard.press("Escape");await page.mouse.up();
      assert.deepEqual((await snapshot()).browser.annotations[0],original,"Escape cancels resize");
      await clickShadow(page,cdp,"data-tool","select");await page.mouse.click(pickX,pickY);
      await cdp.send("Emulation.setTouchEmulationEnabled",{enabled:true,maxTouchPoints:1});
      const touchHandle=await handlePoint();assert.ok(touchHandle.width>=44);
      await cdp.send("Input.dispatchTouchEvent",{type:"touchStart",touchPoints:[{x:touchHandle.x,y:touchHandle.y}]});
      await cdp.send("Input.dispatchTouchEvent",{type:"touchMove",touchPoints:[{x:touchHandle.x+90,y:touchHandle.y+50}]});
      await cdp.send("Input.dispatchTouchEvent",{type:"touchEnd",touchPoints:[]});
      await eventually(snapshot,s => resized(s.browser.annotations[0]),"touch resize");
      await cdp.send("Emulation.setTouchEmulationEnabled",{enabled:false});
      await page.keyboard.press("Control+z");
      await eventually(snapshot,s => JSON.stringify(s.browser.annotations[0])===JSON.stringify(original),"touch resize undo");
    }
    await page.keyboard.press("Delete");
    await eventually(snapshot, s => s.browser.annotations.length === 0, `${type} select/Delete`);
    await page.keyboard.press("Control+z");
    await eventually(snapshot, s => s.browser.annotations[0]?.id === id, `${type} undo`);
    await page.mouse.click(type === "text" ? 210 : 260, type === "text" ? 247 : 260);
    await page.keyboard.press("Backspace");
    await eventually(snapshot, s => s.browser.annotations.length === 0, `${type} select/Backspace`);
  }
  report.checks.push("All seven annotation types moved and resized with one-step Undo. Text/circle use corner scaling, arrows/rulers use endpoints. Keyboard resize, Escape cancellation and 44px emulated-touch handles passed.");
  await clickShadow(page, cdp, "data-tool", "pen"); await drag(160, 220, 360, 300);
  assert.equal(await toolbar(function(){return this.getRootNode().querySelector(".vb-canvas").style.cursor;}),"default","Drawing uses a regular pointer, never a crosshair");
  await eventually(snapshot, s => s.browser.annotations.length === 1, "typing guard ink");
  await clickShadow(page, cdp, "data-tool", "select"); await page.mouse.click(260, 260);
  await page.evaluate(() => { const input = document.createElement("input"); input.id = "delete-typing-fixture"; input.value = "abc"; document.body.append(input); input.focus({ preventScroll: true }); input.setSelectionRange(0, 0); });
  await page.keyboard.press("Delete");
  assert.equal(await page.locator("#delete-typing-fixture").inputValue(), "bc");
  assert.equal((await snapshot()).browser.annotations.length, 1, "typing must not delete ink");
  // Selecting ink must take keyboard focus back from the editable field.
  await page.mouse.click(260, 260); await page.keyboard.press("Delete");
  await eventually(snapshot, s => s.browser.annotations.length === 0, "annotation owns Delete after explicit selection");
  await page.evaluate(() => document.querySelector("#delete-typing-fixture").remove());
  report.checks.push("Select + Delete/Backspace removed pen, highlight, arrow, rectangle, circle and text; undo restored each mark. Delete in a focused input edited text without deleting ink. No toolbar Delete button remains.");
  await clickShadow(page,cdp,"data-tool","pen"); await drag(100,300,240,300);
  const shiftOriginal = (await eventually(snapshot,s => s.browser.annotations.length===1,"ink for Shift selection")).browser.annotations;
  for(const activeTool of ["hand","pen","highlighter","arrow","rectangle","text","ruler","eraser","select"]) {
    const publishedTool = activeTool === "hand" ? "interact" : activeTool;
    await clickShadow(page,cdp,"data-tool",activeTool);
    await eventually(snapshot,s => s.browser.tool===publishedTool,`${activeTool}: tool activated before Shift`);
    await page.keyboard.down("Shift");await page.mouse.move(170,300);
    await eventually(hoverState,s => !s.hidden,`${activeTool}: Shift hover`);
    await page.mouse.click(170,300);await page.keyboard.up("Shift");
    assert.equal(await toolbar(function(){return this.getRootNode().querySelector(".vb-resize-handles").hidden;}),false,`${activeTool}: Shift selected ink`);
    assert.equal(await inspect("data-tool",activeTool,function(){return this.getAttribute("aria-pressed");}),"true",`${activeTool}: toolbar tool retained`);
    const shiftSelected = await snapshot();
    assert.equal(shiftSelected.browser.tool,publishedTool,`${activeTool}: active tool retained`);
    assert.deepEqual(shiftSelected.browser.annotations,shiftOriginal,`${activeTool}: Shift click never draws or erases`);
    await page.keyboard.down("Shift");await page.mouse.click(40,800);await page.keyboard.up("Shift");
    assert.deepEqual((await snapshot()).browser.annotations,shiftOriginal,`${activeTool}: Shift miss leaves annotations unchanged`);
    assert.equal(await toolbar(function(){return this.getRootNode().querySelector(".vb-text-editor").hidden;}),true,`${activeTool}: no text editor on Shift miss`);
  }
  await clickShadow(page,cdp,"data-tool","pen");await page.keyboard.down("Shift");
  await page.mouse.move(170,300);await page.mouse.down();await page.keyboard.up("Shift");await page.mouse.move(230,340);await page.mouse.up();
  await eventually(snapshot,s => s.browser.annotations[0]?.x>shiftOriginal[0].x+.04,"Shift drag survives modifier release before pointerup");
  assert.equal((await snapshot()).browser.tool,"pen");
  await page.keyboard.press("Control+z");await eventually(snapshot,s => JSON.stringify(s.browser.annotations)===JSON.stringify(shiftOriginal),"Shift drag Undo");
  await page.keyboard.press("Delete");await eventually(snapshot,s => s.browser.annotations.length===0,"remove Shift-selected ink");
  report.checks.push("Shift-click and hover select owner annotations from all nine visible tools without drawing, erasing, opening text or changing tools. Shift-drag survives early modifier release and remains undoable; empty Shift-clicks leave marks intact.");
  await clickShadow(page,cdp,"data-tool","rectangle");await clickShadow(page,cdp,"data-tool","rectangle");await clickShadow(page,cdp,"data-shape","rectangle");
  await drag(260,100,460,200);
  await clickShadow(page,cdp,"data-tool","arrow");await drag(100,350,200,450);
  await clickShadow(page,cdp,"data-tool","text");await page.mouse.click(400,350);await page.keyboard.insertText("Group");await page.keyboard.press("Enter");
  await clickShadow(page,cdp,"data-tool","pen");await drag(700,600,820,650);
  const groupOriginal=(await eventually(snapshot,s => s.browser.annotations.length===4,"group fixtures")).browser.annotations;
  const selectionCount=()=>toolbar(function(){return Number(this.getRootNode().querySelector(".vb-resize-handles").dataset.selectionCount);});
  const selectGroup=async()=>{
    await clickShadow(page,cdp,"data-tool","select");await page.mouse.click(350,150);
    await page.keyboard.down("Shift");await page.mouse.click(150,400);await page.mouse.click(420,357);await page.keyboard.up("Shift");
    assert.equal(await selectionCount(),3);
  };
  await selectGroup();
  await page.keyboard.down("Shift");await page.mouse.click(150,400);await page.keyboard.up("Shift");assert.equal(await selectionCount(),2,"Shift-click removes selected member");
  await page.keyboard.down("Shift");await page.mouse.click(150,400);await page.keyboard.up("Shift");assert.equal(await selectionCount(),3,"Shift-click adds member back");
  await page.screenshot({path:join(artifacts,"multi-selection.png")});
  await page.keyboard.down("Shift");await drag(420,357,460,387);await page.keyboard.up("Shift");
  const groupMoved=(await eventually(snapshot,s => s.browser.annotations.find(a=>a.type==="text")?.x>groupOriginal.find(a=>a.type==="text").x+.02,"group move")).browser.annotations;
  for(let i=0;i<groupOriginal.length;i++) {
    if(groupOriginal[i].type==="pen") assert.deepEqual(groupMoved[i],groupOriginal[i],"unselected ink stays put");
    else {assert.ok(Math.abs(groupMoved[i].x-groupOriginal[i].x-40/1280)<.001);assert.ok(Math.abs(groupMoved[i].y-groupOriginal[i].y-30/900)<.001);}
  }
  assert.equal(await selectionCount(),3,"Shift-drag never toggles a member out");
  await page.keyboard.press("Control+z");await eventually(snapshot,s => JSON.stringify(s.browser.annotations)===JSON.stringify(groupOriginal),"one Undo restores group move");
  const groupHandle=await inspect("data-resize-handle","se",function(){const r=this.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2};});
  await drag(groupHandle.x,groupHandle.y,groupHandle.x+110,groupHandle.y+110);
  const groupResized=(await eventually(snapshot,s => s.browser.annotations.find(a=>a.type==="text")?.fontSize>groupOriginal.find(a=>a.type==="text").fontSize,"group resize")).browser.annotations;
  const originalBox=groupOriginal.find(a=>a.type==="rectangle"),resizedBox=groupResized.find(a=>a.type==="rectangle");
  const groupScale=(resizedBox.x2-resizedBox.x)/(originalBox.x2-originalBox.x);
  assert.ok(Math.abs((resizedBox.y2-resizedBox.y)/(originalBox.y2-originalBox.y)-groupScale)<.01,"group scales proportionally");
  assert.ok(Math.abs(groupResized.find(a=>a.type==="text").fontSize/groupOriginal.find(a=>a.type==="text").fontSize-groupScale)<.01,"text shares group scale");
  assert.deepEqual(groupResized.find(a=>a.type==="pen"),groupOriginal.find(a=>a.type==="pen"));
  await page.keyboard.press("Control+z");await eventually(snapshot,s => JSON.stringify(s.browser.annotations)===JSON.stringify(groupOriginal),"one Undo restores group resize");
  await page.keyboard.press("Control+y");await eventually(snapshot,s => JSON.stringify(s.browser.annotations)===JSON.stringify(groupResized),"group resize Redo");
  await page.keyboard.press("Control+z");await eventually(snapshot,s => JSON.stringify(s.browser.annotations)===JSON.stringify(groupOriginal),"restore before group cancel");
  await page.mouse.move(groupHandle.x,groupHandle.y);await page.mouse.down();await page.mouse.move(groupHandle.x+60,groupHandle.y+50);await page.keyboard.press("Escape");await page.mouse.up();
  assert.deepEqual((await snapshot()).browser.annotations,groupOriginal,"Escape cancels whole group resize");
  await page.keyboard.press("Escape");assert.equal(await toolbar(function(){return this.getRootNode().querySelector('.vb-resize-handles').hidden;}),true,"Escape clears group selection");
  await selectGroup();await page.keyboard.press("Delete");
  await eventually(snapshot,s => s.browser.annotations.length===1 && s.browser.annotations[0].type==="pen","Delete removes only selected group");
  await page.keyboard.press("Control+z");await eventually(snapshot,s => JSON.stringify(s.browser.annotations)===JSON.stringify(groupOriginal),"one Undo restores group delete");
  await clickShadow(page,cdp,"data-tool","eraser");await clickShadow(page,cdp,"data-tool","eraser");
  await eventually(snapshot,s => s.browser.annotations.length===0,"clear group fixtures");
  report.checks.push("Shift-click toggles a mixed three-item selection. Group move and proportional resize preserve unselected ink, text proportions and member count. One-step Undo/Redo, Escape cancellation and group-only Delete passed.");
  await clickShadow(page,cdp,"data-tool","pen"); await drag(100,300,240,300);
  await eventually(snapshot,s => s.browser.annotations.length===1,"ink for eraser gestures");
  await clickShadow(page,cdp,"data-tool","eraser");
  assert.equal((await snapshot()).browser.annotations.length,1,"first Eraser click only selects");
  await clickShadow(page,cdp,"data-tool","eraser");
  await eventually(snapshot,s => s.browser.annotations.length===0,"second Eraser click clears");
  await page.keyboard.press("Control+z");
  await eventually(snapshot,s => s.browser.annotations.length===1,"Undo restores cleared marks");
  await clickShadow(page,cdp,"data-tool","pen");
  const eraserPoint=await inspect("data-tool","eraser",function(){const r=this.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};});
  await page.mouse.move(eraserPoint.x,eraserPoint.y);await page.mouse.down();await page.waitForTimeout(220);
  const midHold = await inspect("data-hold-meter","",function(){return {offset:parseFloat(getComputedStyle(this).strokeDashoffset),visible:this.parentElement.parentElement.dataset.holding};});
  assert.ok(midHold.offset>0 && midHold.offset<1,JSON.stringify(midHold)); assert.equal(midHold.visible,"true");
  const eraserLabels = () => inspect("data-tool","eraser",function(){const label=this.querySelector(".vb-eraser-label");return {holding:label.dataset.holding,normal:getComputedStyle(label.querySelector("[data-label='normal']")).opacity,clear:getComputedStyle(label.querySelector("[data-label='clear']")).opacity};});
  assert.deepEqual(await eraserLabels(),{holding:"true",normal:"0",clear:"1"});
  await page.screenshot({path:join(artifacts,"eraser-hold-progress.png")});
  await page.waitForTimeout(350);await page.mouse.up();
  assert.equal(await inspect("data-tool","eraser",function(){return this.querySelector(".vb-eraser-slot").dataset.holding;}),"false");
  await eventually(snapshot,s => s.browser.annotations.length===0 && s.browser.tool==="eraser","hold Eraser clears and selects");
  await eventually(eraserLabels,s => s.holding==="false" && s.normal==="1" && s.clear==="0","Eraser label returns after clear");
  await page.keyboard.press("Control+z");
  await eventually(snapshot,s => s.browser.annotations.length===1,"held clear is one undo step");
  await page.mouse.move(eraserPoint.x,eraserPoint.y);await page.mouse.down();await page.waitForTimeout(180);await page.mouse.move(20,850);await page.mouse.up();await page.waitForTimeout(160);
  assert.equal(await inspect("data-tool","eraser",function(){return this.querySelector(".vb-eraser-slot").dataset.holding;}),"false");
  assert.equal((await snapshot()).browser.annotations.length,1,"moving away cancels hold");
  assert.deepEqual(await eraserLabels(),{holding:"false",normal:"1",clear:"0"});
  await inspect("data-tool","eraser",function(){this.focus();});await page.keyboard.press("Enter");
  await eventually(snapshot,s => s.browser.annotations.length===0,"keyboard repeat activation clears");
  assert.equal(await toolbar(function(){return Boolean(this.querySelector("[data-action='clear']"));}),false);
  report.checks.push("Eraser first click selects, second clears; 500ms hold clears in one undoable step, moving away cancels, and keyboard Enter works. Separate Clear is removed.");
  const selectedColor = () => toolbar(function () { return this.getRootNode().querySelector(".vb-color-hex").value; });
  const toolDots=()=>toolbar(function(){return [...this.querySelectorAll('.vb-tool-color')].map(dot=>{const r=dot.getBoundingClientRect(),icon=dot.parentElement.querySelector('svg').getBoundingClientRect();return{tool:dot.closest('button').dataset.tool,color:dot.dataset.color,width:r.width,height:r.height,right:r.right-icon.right,bottom:r.bottom-icon.bottom};});});
  const defaults=await toolDots();assert.equal(defaults.length,6);
  for(const dot of defaults){assert.equal(dot.width,7);assert.equal(dot.height,7);assert.equal(dot.right,2);assert.equal(dot.bottom,1);}
  assert.equal(defaults.find(d=>d.tool==='arrow').color,'#ef4444');assert.equal(defaults.find(d=>d.tool==='highlighter').color,'#facc15');
  for (const [drawingTool, expected] of [["pen","#38bdf8"],["highlighter","#facc15"],["arrow","#ef4444"],["text","#ffffff"],["ruler","#34d399"]]) {
    await clickShadow(page,cdp,"data-tool",drawingTool);
    assert.equal(await selectedColor(),expected,`${drawingTool} default`);
  }
  await clickShadow(page,cdp,"data-tool","pen");
  await clickShadow(page,cdp,"data-action","color");
  await clickShadow(page,cdp,"class","vb-color-hex");await page.keyboard.press("Control+a");await page.keyboard.type("#123456");
  const custom=await inspect('class','vb-color-hex',function(){const panel=this.closest('.vb-panel');return{hex:this.value,bucket:getComputedStyle(panel.querySelector('.vb-color-bucket')).color,selected:panel.querySelectorAll('[aria-pressed="true"]').length};});
  assert.deepEqual(custom,{hex:'#123456',bucket:'rgb(18, 52, 86)',selected:0});
  await clickShadow(page,cdp,"data-annotation-color","#34d399"); await page.keyboard.press("Escape");
  assert.equal(await inspect('data-annotation-color','#34d399',function(){return this.getAttribute('aria-pressed');}),'true');
  await clickShadow(page,cdp,"data-tool","highlighter"); assert.equal(await selectedColor(),"#facc15");
  assert.equal((await toolDots()).find(d=>d.tool==='pen').color,'#34d399',"inactive pen dot updates to its saved color");
  await page.screenshot({path:join(artifacts,"tool-color-indicators.png")});
  await drag(100,300,240,300);
  await eventually(snapshot,state => state.browser.annotations.at(-1)?.type==="highlighter","yellow highlight stroke");
  assert.equal((await snapshot()).browser.annotations.at(-1).color,"#facc15");
  await clickShadow(page,cdp,"data-tool","pen"); assert.equal(await selectedColor(),"#34d399");
  await drag(100,400,240,400);
  await eventually(snapshot,state => state.browser.annotations.at(-1)?.type==="pen","remembered pen stroke");
  assert.equal((await snapshot()).browser.annotations.at(-1).color,"#34d399");
  for (const [drawingTool, initial, thickness] of [["pen", 3, 6], ["highlighter", 14, 9], ["arrow", 3, 12]]) {
    await clickShadow(page,cdp,"data-tool","hand");
    await clickShadow(page,cdp,"data-tool",drawingTool);
    assert.equal(await inspect("class","vb-panel vb-color-panel",function(){return this.hidden;}),true,"first click only selects tool");
    await clickShadow(page,cdp,"data-tool",drawingTool);
    assert.equal(await inspect("class","vb-panel vb-color-panel",function(){return this.hidden;}),false,"repeat click opens color and thickness");
    assert.equal(await inspect("class","vb-thickness-input",function(){return Number(this.value);}),initial);
    await clickShadow(page,cdp,"class","vb-thickness-input");
    await page.keyboard.press("Home");
    for(let n=1;n<thickness;n++)await page.keyboard.press("ArrowRight");
    assert.equal(await inspect("class","vb-thickness-input",function(){return this.getAttribute("aria-valuetext");}),`${thickness} pixels`);
    const sliderVisual = await inspect("class","vb-thickness-input",function(){const css=getComputedStyle(this);return{border:css.borderTopWidth,background:css.backgroundColor,line:css.getPropertyValue("--stroke-size"),knob:css.getPropertyValue("--knob-size"),text:this.parentElement.textContent.trim()};});
    assert.deepEqual(sliderVisual,{border:"0px",background:"rgba(0, 0, 0, 0)",line:`${thickness}px`,knob:`${Math.max(14,thickness+8)}px`,text:""},"borderless visual thickness control");
    assert.equal(await inspect("class","vb-thickness-input",function(){return getComputedStyle(this).getPropertyValue("--stroke-color");}),await selectedColor(),"slider follows selected tool color");
    await page.screenshot({path:join(artifacts,`${drawingTool}-thickness.png`)});
    await page.keyboard.press("Escape");
    await drag(150,500,300,550);
    await eventually(snapshot,s=>s.browser.annotations.at(-1)?.type===drawingTool && s.browser.annotations.at(-1)?.width===thickness,`${drawingTool} stroke thickness published`);
  }
  await reloadReview();
  await eventually(snapshot,state => state.browser.enabled,"restore after preference reload");
  assert.equal((await toolDots()).find(d=>d.tool==='pen').color,'#34d399',"saved color dot restores before selecting tool");
  await clickShadow(page,cdp,"data-tool","pen"); assert.equal(await selectedColor(),"#34d399");
  await clickShadow(page,cdp,"data-tool","arrow"); assert.equal(await selectedColor(),"#ef4444");
  for(const [drawingTool,thickness] of [["pen",6],["highlighter",9],["arrow",12]]) {
    await clickShadow(page,cdp,"data-tool",drawingTool);
    assert.equal(await inspect("class","vb-thickness-input",function(){return Number(this.value);}),thickness,`${drawingTool} thickness survives reload independently`);
  }
  report.checks.push("Pen, Highlight and Arrow repeat-click open color and thickness; keyboard slider changes affect actual published strokes, including thin highlights, and each tool remembers its thickness after reload.");
  report.checks.push("Pen, Highlight, Arrow, Text and Ruler defaults verified; changed Pen remained independent of Highlight and persisted after reload. Actual strokes used their tool colors.");

}
