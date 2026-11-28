// @ts-check
import assert from "node:assert/strict";
import { test } from "node:test";

import { ADJUST_MM, GOOD_TRANSMISSION_DEG, candidateStrokesMm, cg1, layouts, strokeRange } from "../src/cg1.js";
import { analyse, pivotsFor, point } from "../src/mechanism.js";

/** @param {number} actual @param {number} expected @param {number} [tol] */
function near(actual, expected, tol = 1e-6) {
  assert.ok(Math.abs(actual - expected) <= tol * Math.max(1, Math.abs(expected)), `${actual} ≉ ${expected}`);
}

/** @param {number} radiusMm @param {number} openDeg */
const door = (radiusMm, openDeg) => ({ radiusMm, openDeg, offsetMm: 0 });

const PHI32 = cg1(32);

test("the body length comes from the catalogue", () => {
  // p.11 clevis Z = 131, p.13 Y-G03 L1 = 30, A1 = 10.5.
  near(PHI32.bodyMm, 131 + 30 - 10.5);
  near(PHI32.retractedMm(350), 500.5);
  assert.equal(PHI32.standardStrokesMm.at(-1), 300);
  assert.equal(cg1(20).standardStrokesMm.at(-1), 200);
  assert.throws(() => cg1(33));
});

test("the range of strokes that fit between the pins", () => {
  const a = analyse(door(300, 90), point(500, -550));
  const r = strokeRange(a, PHI32);
  // Retracted no longer than the short pin length, extended at least the long one.
  near(r.longestMm, a.retractedMm - PHI32.bodyMm);
  near(r.shortestMm, (a.extendedMm - PHI32.bodyMm) / 2);
  assert.ok(r.fits);
  const { strokeMm, standard } = r.pick();
  assert.ok(r.shortestMm - 0.5 <= strokeMm && strokeMm <= r.longestMm + 0.5);
  near(r.usage(strokeMm), a.strokeMm / strokeMm);
  // Extending opens: the shortest stroke is the one fully out when the door is open.
  near(r.openAtEndMm, r.shortestMm);
  assert.ok(!standard); // about 406-418 mm, above the standard 300
});

test("pins too close for the stroke do not fit", () => {
  // Closed 495 mm, open 919 mm: a 424 mm stroke needs at least 574.5 mm retracted.
  const a = analyse(door(300, 90), point(650, -350));
  const r = strokeRange(a, PHI32);
  assert.ok(!r.fits);
  near(r.shortMm, a.retractedMm);
});

test("a standard stroke in range is picked", () => {
  const d = door(300, 90);
  const best = layouts(d, "extend", PHI32).find((lay) => lay.standard);
  assert.ok(best);
  assert.deepEqual(strokeRange(best.analysis, PHI32).pick(), { strokeMm: best.strokeMm, standard: true });
});

for (const opening of /** @type {const} */ (["extend", "retract"])) {
  test(`layouts put the stroke end where they say (${opening})`, () => {
    const found = layouts(door(375, 90), opening, PHI32);
    assert.ok(found.length && found[0].kind === "best");
    let seenPossible = false;
    for (const lay of found) {
      const a = lay.analysis;
      const s = lay.strokeMm;
      assert.ok(a.designable);
      near(a.strokeMm, lay.usage * s);
      const fullOut = PHI32.bodyMm + 2 * s;
      const fullIn = PHI32.bodyMm + s;
      if (lay.kind === "best") {
        near(a.openMm, opening === "extend" ? fullOut : fullIn);
      } else {
        seenPossible = true;
        near(a.closedMm, opening === "extend" ? fullIn : fullOut);
        assert.ok(lay.usage < 1);
      }
    }
    assert.ok(seenPossible);
  });
}

for (const [radius, opening] of /** @type {const} */ ([
  [375, "extend"],
  [300, "extend"],
  [375, "retract"],
])) {
  test(`layouts rank by usage, then standard, then shorter stroke (${radius}, ${opening})`, () => {
    const found = layouts(door(radius, 90), opening, PHI32);
    assert.ok(found.length > 1);
    const good = (/** @type {typeof found[0]} */ lay) => lay.analysis.minTransmissionDeg >= GOOD_TRANSMISSION_DEG;
    for (let i = 1; i < found.length; i++) {
      const [p, q] = [found[i - 1], found[i]];
      assert.ok(good(p) || !good(q), "transmission at or above the guide first");
      if (good(p) !== good(q)) continue;
      assert.ok(p.usage >= q.usage, `usage ${p.usage} before ${q.usage}`);
      if (p.usage !== q.usage) continue;
      assert.ok(p.standard || !q.standard, "standard before made-to-order");
      if (p.standard !== q.standard) continue;
      assert.ok(p.strokeMm <= q.strokeMm, `stroke ${p.strokeMm} before ${q.strokeMm}`);
    }
  });
}

test("the first is the best usage among layouts at or above the transmission guide", () => {
  for (const radius of [300, 375]) {
    const found = layouts(door(radius, 90), "extend", PHI32);
    const good = found.filter((lay) => lay.analysis.minTransmissionDeg >= GOOD_TRANSMISSION_DEG);
    assert.ok(good.length);
    assert.equal(found[0], good[0]);
    assert.equal(found[0].usage, Math.max(...good.map((lay) => lay.usage)));
  }
});

test("the transmission guide is 5°: the MiniFlex600 cell ran fine at 11.7°", () => {
  assert.equal(GOOD_TRANSMISSION_DEG, 5);
  // With 5°, a 100% standard stroke leads for the MiniFlex600 door (radius 375).
  const [first] = layouts(door(375, 90), "extend", PHI32);
  assert.equal(first.usage, 1);
  assert.ok(first.standard);
  assert.ok(first.analysis.minTransmissionDeg >= 5);
});

test("candidate strokes add made-to-order lengths above the standard", () => {
  const strokes = candidateStrokesMm(door(375, 90), PHI32);
  const n = PHI32.standardStrokesMm.length;
  assert.deepEqual(strokes.slice(0, n), [...PHI32.standardStrokesMm]);
  assert.equal(strokes[n], 350);
  for (let i = n; i + 1 < strokes.length; i++) assert.equal(strokes[i + 1] - strokes[i], 50);
  assert.ok(/** @type {number} */ (strokes.at(-1)) <= PHI32.maxStrokeMm);
});

/**
 * An analysis whose pins are shortMm apart closed and needMm longer open.
 * @param {number} shortMm @param {number} needMm
 */
function between(shortMm, needMm) {
  const d = door(300, 90);
  const pivot = pivotsFor(d, { retractedMm: shortMm, strokeMm: needMm })[0];
  return analyse(d, pivot);
}

test("a standard stroke a few mm off fits by screwing the knuckle", () => {
  assert.equal(ADJUST_MM, 5.0); // the user's allowance, 2026-11-13
  const body = PHI32.bodyMm;
  // Short side 297 mm of stroke room, 290 mm needed: without adjusting only
  // 293.5-297 mm fits, so the standard 300 mm needs the knuckle 3 mm deeper.
  const r = strokeRange(between(body + 297, 290), PHI32);
  near(r.longestMm, 297);
  near(r.shortestMm, 293.5);
  near(/** @type {number} */ (r.adjustment(300)), -3);
  near(/** @type {number} */ (r.adjustment(295)), 0);
  assert.deepEqual(r.pick(), { strokeMm: 300, standard: true });
  // 306 mm would need 9 mm: too much.
  assert.equal(r.adjustment(306), null);
});

test("the adjustment also decides whether anything fits", () => {
  const body = PHI32.bodyMm;
  // Need 290 but only 287 of room: fits by 3 mm deeper, not by 6.
  assert.ok(strokeRange(between(body + 287, 290), PHI32).fits);
  assert.ok(!strokeRange(between(body + 284, 290), PHI32).fits);
});

test("a made-to-order stroke stays within the 1000 mm maximum", () => {
  const r = strokeRange(analyse(door(1500, 90), point(1600, -2600)), PHI32);
  if (r.fits) assert.ok(r.pick().strokeMm <= PHI32.maxStrokeMm);
  assert.equal(r.adjustment(1001), null);
});
