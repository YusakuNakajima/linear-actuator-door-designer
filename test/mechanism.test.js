// @ts-check
import assert from "node:assert/strict";
import { test } from "node:test";

import { InputError, analyse, attachment, pivotsFor, point, snap } from "../src/mechanism.js";

/** @param {number} actual @param {number} expected @param {number} [tol] */
function near(actual, expected, tol = 1e-6) {
  assert.ok(Math.abs(actual - expected) <= tol * Math.max(1, Math.abs(expected)), `${actual} ≉ ${expected}`);
}

/** @param {number} radiusMm @param {number} openDeg @param {number} [offsetMm] */
const door = (radiusMm, openDeg, offsetMm = 0) => ({ radiusMm, openDeg, offsetMm });

test("attachment turns with the door", () => {
  const d = door(200, 90, 10);
  const closed = attachment(d, 0);
  const opened = attachment(d, 90);
  near(closed.xMm, 200);
  near(closed.yMm, 10);
  near(opened.xMm, -10);
  near(opened.yMm, 200);
});

test("lengths and stroke by hand", () => {
  // Pivot straight behind the hinge line: closed (300,0) is 300 away from (0,-300)
  // along a diagonal, open (0,300) is 600 straight up.
  const a = analyse(door(300, 90), point(0, -300));
  near(a.closedMm, Math.hypot(300, 300));
  near(a.openMm, 600);
  near(a.retractedMm, Math.hypot(300, 300));
  near(a.strokeMm, 600 - Math.hypot(300, 300));
  assert.ok(a.works);
});

test("arm is the rate of change of length", () => {
  const d = door(250, 100, 15);
  const a = analyse(d, point(320, -180), "extend", 1000);
  const stepRad = ((d.openDeg / 1000) * Math.PI) / 180;
  for (const i of [100, 500, 900]) {
    const rate = (a.samples[i + 1].lengthMm - a.samples[i - 1].lengthMm) / (2 * stepRad);
    near(a.samples[i].armMm, rate, 1e-4);
  }
});

test("a pivot that passes dead centre is refused", () => {
  // Pivot out in front of the door: the length first shrinks, then grows.
  const a = analyse(door(300, 90), point(400, 400));
  assert.ok(!a.works);
  assert.ok(a.problems().length > 0);
  assert.ok(!a.designable);
});

test("retract to open is the mirror case", () => {
  const d = door(300, 90);
  // Pivot ahead, toward where the door opens: the cylinder shortens as it opens.
  const a = analyse(d, point(-300, 300), "retract");
  assert.ok(a.closedMm > a.openMm);
  assert.ok(a.works);
  assert.ok(!analyse(d, point(-300, 300), "extend").works);
});

test("pivots for a chosen cylinder give its two lengths", () => {
  const d = door(300, 90, 20);
  const found = pivotsFor(d, { retractedMm: 450, strokeMm: 350 });
  assert.equal(found.length, 2);
  for (const p of found) {
    const a = analyse(d, p);
    near(a.closedMm, 450);
    near(a.openMm, 800);
  }
  assert.ok(found.some((p) => analyse(d, p).works));
});

test("retract-to-open pivots swap the two lengths", () => {
  const d = door(300, 90);
  for (const p of pivotsFor(d, { retractedMm: 450, strokeMm: 350 }, "retract")) {
    const a = analyse(d, p, "retract");
    near(a.closedMm, 800);
    near(a.openMm, 450);
  }
});

test("no pivot when the stroke cannot reach", () => {
  // The attachment moves 300*sqrt(2) = 424 mm; a 450 mm stroke cannot span it.
  assert.deepEqual(pivotsFor(door(300, 90), { retractedMm: 100, strokeMm: 450 }), []);
});

test("swing angles", () => {
  const a = analyse(door(300, 90), point(0, -300));
  // From pointing at (300,300) — 45° — to pointing straight up — 90°.
  near(a.swingDeg, 45);
  near(a.rodEndSwingDeg, 45);
});

test("swing wraps across ±180°", () => {
  // Pivot to the right of the open attachment, slightly above and below: the cylinder
  // direction goes from just below 180° to just above -180°, a small swing.
  const a = analyse(door(300, 10), point(600, 25));
  assert.ok(a.swingDeg < 20, `${a.swingDeg}`);
});

for (const [r, deg] of [
  [0, 90],
  [100, 0],
  [100, 190],
  [Number.NaN, 90],
]) {
  test(`a bad door (r=${r}, θ=${deg}) is refused`, () => {
    assert.throws(() => analyse(door(r, deg), point(0, -100)), InputError);
  });
}

test("a pivot on the attachment path is refused", () => {
  assert.throws(() => analyse(door(300, 90), point(300, 0)), InputError);
});

test("snap goes to the nearest grid point", () => {
  const p = snap(point(123, -76), 50);
  assert.deepEqual(p, { xMm: 100, yMm: -100 });
  assert.throws(() => snap(point(0, 0), 0));
});

test("a stroke longer than the retracted length is not a cylinder", () => {
  const d = door(300, 90);
  // Pivot right behind the closed attachment: closed 300, open 300*sqrt(5) = 671,
  // so the stroke 371 would have to fit inside 300.
  const a = analyse(d, point(300, -300));
  assert.ok(a.works);
  assert.ok(a.strokeMm > a.retractedMm);
  assert.ok(!a.fitsACylinder && !a.designable);
  assert.ok(a.problems().some((t) => t.includes("シリンダはありません")));
  const ok = analyse(d, point(650, -350));
  assert.ok(ok.fitsACylinder && ok.designable);
});
