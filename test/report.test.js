// @ts-check
import assert from "node:assert/strict";
import { test } from "node:test";

import { EXAMPLE, MINIFLEX600_EXAMPLE, g, parseNumber, percent, report } from "../src/report.js";

/** @typedef {import("../src/report.js").Inputs} Inputs */

/** @param {Partial<Inputs>} [over] @returns {Inputs} */
function inputs(over = {}) {
  return {
    radius: EXAMPLE.radius,
    offset: EXAMPLE.offset,
    open: EXAMPLE.open,
    opening: "extend",
    bore: 32,
    mode: "pivot",
    px: EXAMPLE.px,
    py: EXAMPLE.py,
    retracted: "",
    stroke: "",
    solution: 0,
    ...over,
  };
}

/** The MiniFlex600 example as the button enters it. @param {Partial<Inputs>} [over] */
const miniflex = (over = {}) =>
  inputs({
    radius: MINIFLEX600_EXAMPLE.radius,
    stroke: MINIFLEX600_EXAMPLE.stroke,
    retracted: MINIFLEX600_EXAMPLE.retracted,
    bore: MINIFLEX600_EXAMPLE.bore,
    mode: "cylinder",
    ...over,
  });

const text = (/** @type {{ lines: string[] }} */ r) => r.lines.join("\n");

test("the first example fits the assumed CG1", () => {
  const r = report(inputs());
  assert.ok(r.analysis?.works);
  assert.ok(r.buyable, text(r));
  assert.ok(text(r).includes("前提：買いやすい SMC CG1"));
  assert.ok(r.summary);
});

test("the MiniFlex600 example takes the retracted length from CG1 φ32", () => {
  // MiniFlex600: door 395 mm wide, pin 20 mm in from the edge.
  assert.equal(MINIFLEX600_EXAMPLE.radius, "375");
  const r = report(miniflex());
  const t = text(r);
  assert.ok(!t.includes("入力を確かめてください"), t);
  const a = r.analysis;
  assert.ok(a?.works);
  // Body 131 + 30 - 10.5 = 150.5 mm plus the 350 mm stroke.
  assert.ok(Math.abs(a.strokeMm - 350) < 1e-6);
  assert.ok(Math.abs(a.retractedMm - 500.5) < 1e-6);
  assert.ok(t.includes("150.5 ＋ ストローク 350 ＝ 500.5 mm"), t);
  assert.ok(r.buyable);
  assert.equal(r.summary?.headline, "ストローク 350 mm（受注生産）");
  assert.ok(r.summary?.usage.startsWith("使用率 100%"));
  assert.ok(r.lines[0].startsWith("■ 買うシリンダ：CG1 φ32"), r.lines[0]);
  assert.ok(r.lines[0].includes("ストローク 350 mm（受注生産）、ストローク使用率 100%"));
  assert.ok(t.includes("入れた値：回転半径 r 375 mm"), t);
  assert.ok(t.includes("縮めたときのピン間 （空欄。CG1 で 500.5） mm"), t);
  assert.equal(r.solutions.length, 2);
});

test("a retracted length 0.5 mm short fits by screwing the knuckle", () => {
  const r = report(miniflex({ retracted: "500" }));
  assert.ok(Math.abs((r.analysis?.retractedMm ?? 0) - 500) < 1e-6);
  assert.ok(r.buyable);
  assert.ok(text(r).includes("ナックルのねじ込みを 0.5 mm 深くして付ける"), text(r));
});

test("a retracted length 20 mm short does not fit even with the adjustment", () => {
  const r = report(miniflex({ retracted: "480" }));
  assert.ok(!r.buyable);
  assert.ok(r.lines[0].includes("が付きません"), r.lines[0]);
  assert.ok(r.problemReason?.includes("±5 mm"));
  assert.equal(r.summary, null);
});

test("the second solution can be chosen", () => {
  const [one, two] = [0, 1].map((solution) => report(miniflex({ solution })).analysis?.pivot);
  assert.ok(one && two);
  assert.notDeepEqual(one, two);
});

test("a stroke that cannot fit inside the cylinder is not designable", () => {
  const r = report(inputs({ px: "300", py: "-300" }));
  assert.ok(r.analysis && !r.analysis.designable);
  assert.ok(r.lines[0].startsWith("■ この支点では設計できません"));
  assert.ok(r.problemReason?.includes("シリンダはありません"));
  const c = report(inputs({ mode: "cylinder", retracted: "300", stroke: "400" }));
  assert.equal(c.analysis, null);
  assert.ok(c.problemReason?.includes("シリンダはありません"), c.problemReason ?? "");
});

test("bad input is reported, not thrown", () => {
  for (const over of [{ radius: "abc" }, { radius: "" }, { open: "200" }, { px: "1e999" }]) {
    const r = report(inputs(over));
    assert.equal(r.analysis, null);
    assert.equal(r.problem, "設計できません");
    assert.ok(r.problemReason?.startsWith("入力を確かめてください："), JSON.stringify(over));
  }
});

test("no pivot when the cylinder cannot span the attachment's travel", () => {
  const r = report(inputs({ mode: "cylinder", retracted: "1000", stroke: "900" }));
  assert.equal(r.analysis, null);
  assert.ok(r.problemReason?.includes("届く支点がありません"));
});

test("there is no force or pressure input any more", () => {
  const t = text(report(miniflex()));
  for (const word of ["MPa", "トルク", "推力", "負荷率"]) assert.ok(!t.includes(word), word);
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
