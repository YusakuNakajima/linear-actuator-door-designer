// @ts-check
import assert from "node:assert/strict";
import { test } from "node:test";

import { BUTTON_ZOOM, MAX_EVENT_ZOOM, MAX_SCALE, View, gridMinScale, wheelZoomFactor } from "../src/view.js";

const BOX = { widthPx: 800, heightPx: 600, topPx: 100 };

test("screen and world are inverse, with y up on the plan", () => {
  const v = new View(0.5, 100, -200);
  const [x, y] = v.toScreen({ xMm: 300, yMm: 0 }, BOX);
  assert.ok(x > BOX.widthPx / 2);
  assert.ok(y < 100 + 250); // +y on the plan is up on the screen
  const back = v.toWorld(x, y, BOX);
  assert.ok(Math.abs(back.xMm - 300) < 1e-9 && Math.abs(back.yMm) < 1e-9);
});

test("fit puts every point inside the margins below the top band", () => {
  const pts = [
    { xMm: 0, yMm: 0 },
    { xMm: 400, yMm: 400 },
    { xMm: 600, yMm: -650 },
  ];
  const v = View.fit(pts, { ...BOX, marginXPx: 70, marginYPx: 45 });
  for (const p of pts) {
    const [x, y] = v.toScreen(p, BOX);
    assert.ok(x >= 70 - 1e-9 && x <= BOX.widthPx - 70 + 1e-9, `${x}`);
    assert.ok(y >= BOX.topPx + 45 - 1e-9 && y <= BOX.heightPx - 45 + 1e-9, `${y}`);
  }
});

test("zooming keeps the point under the cursor", () => {
  const v = new View(0.4, 200, -100);
  const under = v.toWorld(300, 300, BOX);
  const z = v.zoomedAt(300, 300, 1.2, BOX);
  const again = z.toWorld(300, 300, BOX);
  assert.ok(Math.abs(under.xMm - again.xMm) < 1e-9 && Math.abs(under.yMm - again.yMm) < 1e-9);
  assert.ok(Math.abs(z.scale - 0.48) < 1e-12);
  assert.equal(new View(MAX_SCALE, 0, 0).zoomedAt(1, 1, 2, BOX).scale, MAX_SCALE);
});

test("panning moves the plan with the pointer", () => {
  const v = new View(0.5, 0, 0);
  const p = { xMm: 10, yMm: 20 };
  const [x, y] = v.toScreen(p, BOX);
  const [x2, y2] = v.panned(30, -40).toScreen(p, BOX);
  assert.ok(Math.abs(x2 - x - 30) < 1e-9 && Math.abs(y2 - y + 40) < 1e-9);
});

test("wheel up zooms in, down zooms out, by a capped step", () => {
  assert.ok(wheelZoomFactor(-100, 0, false) > 1);
  assert.ok(wheelZoomFactor(100, 0, false) < 1);
  // A mouse notch (≈ 100 px) is about 1.2×.
  assert.ok(Math.abs(wheelZoomFactor(-100, 0, false) - 1.197) < 0.01);
  // A Mac trackpad sends many small deltas: each one changes the view a little.
  assert.ok(wheelZoomFactor(-2, 0, false) < 1.01);
  // A fling or a line-mode wheel never jumps more than the cap.
  assert.equal(wheelZoomFactor(-5000, 0, false), MAX_EVENT_ZOOM);
  assert.equal(wheelZoomFactor(5000, 0, false), 1 / MAX_EVENT_ZOOM);
  assert.ok(wheelZoomFactor(-3, 1, false) > wheelZoomFactor(-3, 0, false));
  // A pinch (ctrlKey) is stronger per px than a scroll.
  assert.ok(wheelZoomFactor(-5, 0, true) > wheelZoomFactor(-5, 0, false));
});

test("a mirrored view puts +x on the left and maps back to the same point", () => {
  const box = { widthPx: 400, heightPx: 300, topPx: 0 };
  const plain = new View(2, 0, 0);
  const mirror = new View(2, 0, 0, true);
  const p = { xMm: 30, yMm: 10 };
  const [x, y] = plain.toScreen(p, box);
  const [mx, my] = mirror.toScreen(p, box);
  assert.equal(mx, 400 - x);
  assert.equal(my, y);
  assert.deepEqual(mirror.toWorld(mx, my, box), p);
  // Panning right moves the drawing right on screen, mirrored or not.
  assert.equal(mirror.panned(10, 0).toScreen(p, box)[0], mx + 10);
  const zoomed = mirror.zoomedAt(mx, my, 2, box);
  assert.ok(zoomed.mirrored);
  const back = zoomed.toWorld(mx, my, box);
  assert.ok(Math.abs(back.xMm - p.xMm) < 1e-9 && Math.abs(back.yMm - p.yMm) < 1e-9);
  assert.ok(View.fit([p, { xMm: 0, yMm: 0 }], { ...box, marginXPx: 10, marginYPx: 10 }, true).mirrored);
});

test("a zoom button step and its inverse return to the same view", () => {
  const box = { widthPx: 400, heightPx: 300, topPx: 40 };
  const v = new View(2, 10, -20);
  const cx = box.widthPx / 2;
  const cy = box.topPx + (box.heightPx - box.topPx) / 2;
  const back = v.zoomedAt(cx, cy, BUTTON_ZOOM, box).zoomedAt(cx, cy, 1 / BUTTON_ZOOM, box);
  assert.ok(Math.abs(back.scale - v.scale) < 1e-9);
  assert.ok(Math.abs(back.cxMm - v.cxMm) < 1e-9 && Math.abs(back.cyMm - v.cyMm) < 1e-9);
  // Zooming about the middle keeps the middle where it was.
  assert.deepEqual(v.zoomedAt(cx, cy, BUTTON_ZOOM, box).toWorld(cx, cy, box), v.toWorld(cx, cy, box));
});

test("at the grid's least scale every grid point fits under the limit", () => {
  for (const [w, h, pitch] of [
    [900, 640, 50],
    [356, 589, 50],
    [1200, 900, 10],
    [900, 640, 200],
  ]) {
    const box = { widthPx: w, heightPx: h, topPx: 104 };
    const scale = gridMinScale(box, pitch, 1600);
    // The columns and rows drawGrid would count across the drawing, ends included.
    const cols = Math.floor(w / (scale * pitch)) + 1;
    const rows = Math.floor((h - 104) / (scale * pitch)) + 1;
    assert.ok(cols * rows <= 1600, `${w}x${h} pitch ${pitch}: ${cols * rows}`);
  }
});

