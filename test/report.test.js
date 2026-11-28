// @ts-check
import assert from "node:assert/strict";
import { test } from "node:test";

import { cg1 } from "../src/cg1.js";
import { pivotsFor } from "../src/mechanism.js";
import { EXAMPLE, MINIFLEX600_EXAMPLE, doorOf, g, miniflexPivot, parseNumber, percent, report } from "../src/report.js";

/** @typedef {import("../src/report.js").Inputs} Inputs */

/** @param {Partial<Inputs>} [over] @returns {Inputs} */
function inputs(over = {}) {
  return {
    width: EXAMPLE.width,
    ox: EXAMPLE.ox,
    oy: EXAMPLE.oy,
    open: EXAMPLE.open,
    opening: "extend",
    hand: "left",
    bore: 32,
    px: EXAMPLE.px,
    py: EXAMPLE.py,
    ...over,
  };
}

/**
 * The MiniFlex600 example as the button enters it: the door's length, offset x and bore, and the
 * pivot where the example cylinder spans closed to open, written as the button writes it.
 * @param {Partial<Inputs>} [over]
 */
function miniflex(over = {}) {
  const door = { width: MINIFLEX600_EXAMPLE.width, ox: MINIFLEX600_EXAMPLE.ox };
  const base = inputs({ ...door, bore: MINIFLEX600_EXAMPLE.bore, ...over });
  const p = miniflexPivot(doorOf(base), base.opening);
  assert.ok(p);
  return { ...base, px: p.xMm.toFixed(2), py: p.yMm.toFixed(2), ...over };
}

/**
 * The pivot where a cylinder with this retracted length and the example's stroke spans
 * closed to open, at full precision.
 * @param {number} retractedMm
 */
function spanning(retractedMm) {
  const door = { width: MINIFLEX600_EXAMPLE.width, ox: MINIFLEX600_EXAMPLE.ox };
  const base = inputs(door);
  const [p] = pivotsFor(doorOf(base), { retractedMm, strokeMm: MINIFLEX600_EXAMPLE.strokeMm }, "extend");
  assert.ok(p);
  return inputs({ ...door, px: String(p.xMm), py: String(p.yMm) });
}

const text = (/** @type {{ lines: string[] }} */ r) => r.lines.join("\n");

test("the first example fits the assumed CG1", () => {
  const r = report(inputs());
  assert.ok(r.analysis?.works);
  assert.ok(r.buyable, text(r));
  assert.ok(text(r).includes("前提：買いやすい SMC CG1"));
  assert.ok(r.summary);
});

test("the MiniFlex600 example puts the pivot where CG1 φ32 st350 spans the door", () => {
  // MiniFlex600: door 395 mm wide, the fixing point 20 mm in from the edge.
  assert.equal(doorOf(miniflex()).radiusMm, 375);
  // Body 131 + 30 - 10.5 = 150.5 mm plus the 350 mm stroke.
  assert.equal(cg1(32).retractedMm(350), 500.5);
  const r = report(miniflex());
  const t = text(r);
  assert.ok(!t.includes("入力を確かめてください"), t);
  const a = r.analysis;
  assert.ok(a?.works);
  // The pivot is written to 0.01 mm, so the lengths are the cylinder's within that.
  assert.ok(Math.abs(a.retractedMm - 500.5) < 0.2, String(a.retractedMm));
  assert.ok(Math.abs(a.strokeMm - 350) < 0.2, String(a.strokeMm));
  assert.ok(r.buyable);
  assert.equal(r.summary?.headline, "ストローク 350 mm（受注生産）");
  assert.ok(r.lines[0].startsWith("■ 買うシリンダ：CG1 φ32"), r.lines[0]);
  assert.ok(r.lines[0].includes("ストローク 350 mm（受注生産）"), r.lines[0]);
  assert.ok(t.includes("入れた値：ドアの長さ 395 mm、ドアの端からシリンダ固定点までのオフセット x 20 mm・y 0 mm（→ 回転半径 r 375 mm）"), t);
});

test("the MiniFlex600 pivot follows the opening direction", () => {
  const extend = miniflex({ opening: "extend" });
  const retract = miniflex({ opening: "retract" });
  assert.notDeepEqual([extend.px, extend.py], [retract.px, retract.py]);
  assert.ok(report(retract).buyable);
});

test("a retracted length 0.5 mm short fits by screwing the knuckle", () => {
  const r = report(spanning(500));
  assert.ok(Math.abs((r.analysis?.retractedMm ?? 0) - 500) < 1e-6);
  assert.ok(r.buyable);
  assert.ok(text(r).includes("ナックルのねじ込みを 0.5 mm 深くして付ける"), text(r));
});

test("a retracted length 20 mm short does not fit even with the adjustment", () => {
  const r = report(spanning(480));
  assert.ok(!r.buyable);
  assert.ok(r.lines[0].includes("が付きません"), r.lines[0]);
  assert.ok(r.problemReason?.includes("±5 mm"));
  assert.equal(r.summary, null);
});

test("a stroke that cannot fit inside the cylinder is not designable", () => {
  const r = report(inputs({ px: "300", py: "-300" }));
  assert.ok(r.analysis && !r.analysis.designable);
  assert.ok(r.lines[0].startsWith("■ この支点では設計できません"));
  assert.ok(r.problemReason?.includes("シリンダはありません"));
});

test("bad input is reported, not thrown", () => {
  for (const over of [
    { width: "abc" },
    { width: "" },
    { ox: "abc" },
    { ox: "320" },
    { oy: "x" },
    { open: "200" },
    { px: "1e999" },
  ]) {
    const r = report(inputs(over));
    assert.equal(r.analysis, null);
    assert.equal(r.problem, "設計できません");
    assert.ok(r.problemReason?.startsWith("入力を確かめてください："), JSON.stringify(over));
  }
});

test("no MiniFlex600 pivot when the cylinder cannot span the door's travel", () => {
  // Opening 90° on a 100 mm radius moves the pin 141 mm: less than the 350 mm stroke.
  assert.equal(miniflexPivot({ radiusMm: 100, openDeg: 90, offsetMm: 0 }, "extend"), null);
});

test("there is no force or pressure input any more", () => {
  const t = text(report(miniflex()));
  for (const word of ["MPa", "トルク", "推力", "負荷率"]) assert.ok(!t.includes(word), word);
});

test("the radius is the door's length less the offset x from its edge", () => {
  assert.equal(doorOf(inputs()).radiusMm, 300);
  assert.equal(doorOf(inputs({ width: "395", ox: "" })).radiusMm, 395);
  // A bracket past the edge is a negative x.
  assert.equal(doorOf(inputs({ width: "395", ox: "-10" })).radiusMm, 405);
  assert.equal(doorOf(inputs({ oy: "15" })).offsetMm, 15);
  assert.equal(doorOf(inputs({ oy: "" })).offsetMm, 0);
  const t = text(report(inputs()));
  assert.ok(t.includes("ドアの長さ 320 mm、ドアの端からシリンダ固定点までのオフセット x 20 mm・y 0 mm（→ 回転半径 r 300 mm）"), t);
  assert.equal(report(inputs()).doorWidthMm, 320);
});

test("a pivot with a small transmission angle is warned about, not hidden", () => {
  // The first example passes 5°; this hand-placed pivot, near the hinge's line, fits the CG1
  // but only reaches about 3°.
  assert.equal(report(inputs()).warning, null);
  // About 15° was warned of under the old 30° guide; under 5° it is not.
  assert.equal(report(inputs({ px: "250", py: "-600" })).warning, null);
  const r = report(inputs({ px: "50", py: "-600" }));
  assert.ok(r.buyable);
  assert.ok(r.warning?.startsWith("⚠ 伝達角の最小 3.2°"), r.warning ?? "");
  assert.ok(r.warning?.includes("大きな力が要ります"));
  // The same words stay in the details too.
  assert.ok(text(r).includes(r.warning ?? "-"));
  // A pivot that cannot be designed reports the problem instead.
  assert.equal(report(inputs({ px: "300", py: "-300" })).warning, null);
});

test("number formatting matches the Python tool", () => {
  assert.equal(g(150.5), "150.5");
  assert.equal(g(500), "500");
  assert.equal(g(1 / 3), "0.333333");
  assert.equal(percent(0.995), "100%");
  assert.equal(percent(0.84), "84%");
  assert.equal(parseNumber(" 12.5 ", "x"), 12.5);
  assert.throws(() => parseNumber("12mm", "x"));
});
