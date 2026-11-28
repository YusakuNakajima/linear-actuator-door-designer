// @ts-check
/**
 * 入力（文字列のまま）から、図と結果の欄に出すものを作る。DOM は触らない。
 * 以前の tkinter 版（inou_part_design/door_cylinder_gui.py、履歴に残る）の update・describe を移したもの（力の欄は除いた）。
 */

import { ADJUST_MM, CATALOGUE, buyable, cg1, strokeRange } from "./cg1.js";
import { InputError, analyse, pivotsFor, point, travelMm } from "./mechanism.js";

/** @typedef {import("./mechanism.js").Analysis} Analysis */
/** @typedef {import("./mechanism.js").Door} Door */
/** @typedef {import("./mechanism.js").Opening} Opening */
/** @typedef {import("./mechanism.js").Point} Point */
/** @typedef {import("./cg1.js").Cg1} Cg1 */
/** @typedef {import("./cg1.js").StrokeRange} StrokeRange */

/**
 * @typedef {object} Inputs 画面の入力。数値も入れられた文字列のまま。
 * @property {string} radius 回転半径 mm
 * @property {string} offset 取付の外側オフセット mm（空欄は 0）
 * @property {string} open 開き角 °
 * @property {Opening} opening
 * @property {number} bore 前提の CG1 の内径 mm
 * @property {"pivot" | "cylinder"} mode 支点の位置を入れるか、選んだシリンダから決めるか
 * @property {string} px 支点 x mm
 * @property {string} py 支点 y mm
 * @property {string} retracted 縮めたときのピン間 mm（空欄なら CG1 の本体の分＋ストローク）
 * @property {string} stroke ストローク mm
 * @property {number} solution 支点の解の番号（0 か 1）
 */

// 最初に入っている値は図を出すための例で、実測でも推奨でもない。
// グリッドの間隔は選びやすさのための画面の設定で、設計の値ではない。
export const EXAMPLE = Object.freeze({ radius: "300", offset: "0", open: "90", px: "500", py: "-550", grid: "50" });

// MiniFlex600 のドア開けの例（ユーザーのセル）。
// シリンダ：CDG1CA32-350Z1-M9BWL（「XRD ドア開閉 物品要件リスト」2026-11-10 のユーザーの
//   文書）。内径 32 mm、ストローク 350 mm、1山クレビス形。縮めたときのピン間はその文書に
//   無いので、空欄にして前提の CG1 から出す。
// 扉：幅（蝶番から先端まで）395 mm、ロッド先のピンは先端から 20 mm 内側
//   （2026-11-13 にユーザーがチャットで）。回転半径はその差の 375 mm。
//   開き角とオフセットは聞いていないので、入っている値のままにする。
export const MINIFLEX600_DOOR_WIDTH_MM = 395;
export const MINIFLEX600_PIN_FROM_EDGE_MM = 20;
export const MINIFLEX600_EXAMPLE = Object.freeze({
  radius: String(MINIFLEX600_DOOR_WIDTH_MM - MINIFLEX600_PIN_FROM_EDGE_MM),
  stroke: "350",
  retracted: "",
  bore: 32,
});

// 前提のシリンダの内径の初めの値。ユーザーが前に選んだ φ32（上の物品リスト）に合わせる。
export const DEFAULT_BORE_MM = MINIFLEX600_EXAMPLE.bore;

export const DISCLAIMER =
  "設計の補助です。平面のピン機構として幾何だけを出しています。" +
  "力・摩擦・慣性・速度・強度・ナックルのガタは見ていません。現物で確かめてください。";

export const CANDIDATES_HELP =
  "最有力＝全開でストロークの端。可能＝全閉でストロークの端、全開は途中（残りが余力）。" +
  "標準と、その上を 50 mm 刻みの受注生産。伝達角 30°（目安）以上で短い順。" +
  "行を選ぶとその支点にします。";

/** @param {Cg1} c */
export function cg1Assumption(c) {
  return (
    "前提：買いやすい SMC CG1（クレビス形 CG1D、ロッド先は二山ナックル Y-G□）を使うとして、" +
    `縮めたときのピン間 ＝ 本体の分 ＋ ストローク で決めています（${c.name}：本体の分 ` +
    `${g(c.bodyMm)} mm ＝ クレビスのピン中心からロッド先端 ${g(c.clevisZMm)} ＋ ナックル ` +
    `${g(c.knuckleL1Mm)} − ねじ込み ${g(c.knuckleA1Mm)}。${CATALOGUE} p.11・p.13 から。` +
    "ねじ込み量は図からの読みで、ロッドエンドナットで数 mm 変わります）。" +
    `ねじ込みで本体の分を ±${g(ADJUST_MM)} mm は調整できるとして、付くかどうかと標準ストロークかを` +
    "判定しています（2026-11-13 に決めた許容で、カタログの値ではありません）。" +
    "実際に買う型番が違えば寸法も違うので、そのカタログで確かめてください。"
  );
}

/**
 * Python の書式 ``:g`` と同じく、有効数字 6 桁で余計な 0 を付けない。
 * @param {number} x
 */
export function g(x) {
  return String(Number(x.toPrecision(6)));
}

/** @param {number} x @param {number} [digits] */
const f = (x, digits = 1) => x.toFixed(digits);

/** @param {number} ratio */
export const percent = (ratio) => `${Math.round(ratio * 100)}%`;

/**
 * @param {string} text
 * @param {string} what
 */
export function parseNumber(text, what) {
  const t = text.trim();
  if (!t) throw new InputError(`${what} が空欄です`);
  const value = Number(t);
  if (Number.isNaN(value)) throw new InputError(`${what} が数字ではありません`);
  if (!Number.isFinite(value)) throw new InputError(`${what} が有限の数ではありません`);
  return value;
}

/**
 * @param {Inputs} inputs
 * @returns {Door}
 */
export function doorOf(inputs) {
  return {
    radiusMm: parseNumber(inputs.radius, "回転半径"),
    openDeg: parseNumber(inputs.open, "開き角"),
    offsetMm: inputs.offset.trim() ? parseNumber(inputs.offset, "オフセット") : 0,
  };
}

/**
 * 本体の分の変え方を、ナックルのねじ込みの言葉で。
 * @param {number} adjustMm
 */
export function adjustText(adjustMm) {
  return `ナックルのねじ込みを ${f(Math.abs(adjustMm))} mm ${adjustMm > 0 ? "浅く" : "深く"}して付ける`;
}

/** @param {StrokeRange} r */
export function whyNotFits(r) {
  const c = r.cylinder;
  if (r.needMm > c.maxStrokeMm) {
    return `開けるのに要るストローク ${f(r.needMm)} mm が、CG1 の最大製作ストローク ${c.maxStrokeMm} mm を超えます。`;
  }
  return (
    `開けるのに要るストローク ${f(r.needMm)} mm のシリンダは、縮めたときのピン間が ` +
    `${f(c.bodyMm + r.needMm)} mm 以上になりますが、ここのピン間の短い方は ` +
    `${f(r.shortMm)} mm しかありません（ねじ込みの調整 ±${g(ADJUST_MM)} mm を入れても` +
    "足りない）。支点を扉の取付点から遠ざけてください。"
  );
}

/**
 * @typedef {object} Summary 図の左上に大きく出す、買うシリンダ。
 * @property {string} title
 * @property {string} headline
 * @property {string} usage
 * @property {string} detail
 */

/**
 * @typedef {object} Report
 * @property {Analysis | null} analysis
 * @property {Door | null} door
 * @property {Cg1} cylinder
 * @property {StrokeRange | null} range
 * @property {boolean} buyable 設計できて、前提の CG1 が付く
 * @property {string | null} problem 設計できないときの見出し
 * @property {string | null} problemReason その理由（図の下に出す）
 * @property {Summary | null} summary
 * @property {string[]} lines 結果の全文（計算の詳細）
 * @property {Point[]} solutions シリンダから決めたときの支点の解
 */

/**
 * @param {Inputs} inputs
 * @returns {Report}
 */
export function report(inputs) {
  const cylinder = cg1(inputs.bore);
  /** @type {Report} */
  const out = {
    analysis: null,
    door: null,
    cylinder,
    range: null,
    buyable: false,
    problem: null,
    problemReason: null,
    summary: null,
    lines: [],
    solutions: [],
  };
  const lines = out.lines;
  try {
    const door = doorOf(inputs);
    out.door = door;
    const { pivot, notes, retractedText } = pivotOf(inputs, door, cylinder, out);
    const a = analyse(door, pivot, inputs.opening);
    out.analysis = a;
    const r = strokeRange(a, cylinder);
    out.range = r;
    out.buyable = buyable(a, cylinder);
    if (!a.designable) {
      out.problem = "この支点では設計できません";
      out.problemReason = a.problems()[0] ?? null;
      lines.push(`■ ${out.problem}`, ...a.problems().map((t) => `・${t}`), "");
    } else if (!r.fits) {
      out.problem = `この支点には ${cylinder.name} が付きません`;
      out.problemReason = whyNotFits(r);
      lines.push(`■ ${out.problem}`, `・${out.problemReason}`, "");
    } else {
      const { strokeMm, standard } = r.pick();
      lines.push(
        `■ 買うシリンダ：${cylinder.name} ストローク ${g(strokeMm)} mm` +
          `（${standard ? "標準" : "受注生産"}）、ストローク使用率 ${percent(r.usage(strokeMm))}`,
        "",
      );
      out.summary = summaryOf(a, r);
    }
    lines.push(...notes, ...describe(a, r, inputs, retractedText));
  } catch (e) {
    if (!(e instanceof InputError)) throw e;
    out.analysis = null;
    out.problem = "設計できません";
    out.problemReason = `入力を確かめてください：${e.message}`;
    lines.push(`■ ${out.problem}。${out.problemReason}`);
  }
  lines.push("", cg1Assumption(cylinder), "", DISCLAIMER);
  return out;
}

/**
 * @param {Inputs} inputs
 * @param {Door} door
 * @param {Cg1} cylinder
 * @param {Report} out
 * @returns {{ pivot: Point, notes: string[], retractedText: string }}
 */
function pivotOf(inputs, door, cylinder, out) {
  /** @type {string[]} */
  const notes = [];
  if (inputs.mode === "pivot") {
    return {
      pivot: point(parseNumber(inputs.px, "支点 x"), parseNumber(inputs.py, "支点 y")),
      notes,
      retractedText: "",
    };
  }
  const stroke = parseNumber(inputs.stroke, "ストローク");
  let retracted;
  let retractedText;
  if (inputs.retracted.trim()) {
    retracted = parseNumber(inputs.retracted, "縮めたときのピン間");
    retractedText = inputs.retracted.trim();
  } else {
    // 縮めピン間はストロークで決まる（前提の CG1 の本体の分＋ストローク）。
    retracted = cylinder.retractedMm(stroke);
    retractedText = `（空欄。CG1 で ${g(retracted)}）`;
    notes.push(
      `縮めたときのピン間は空欄なので、${cylinder.name} の本体の分 ${g(cylinder.bodyMm)} ＋ ` +
        `ストローク ${g(stroke)} ＝ ${g(retracted)} mm としています。`,
    );
  }
  if (stroke > retracted) {
    throw new InputError(
      `ストローク ${g(stroke)} mm が縮めたときのピン間 ${g(retracted)} mm より長いシリンダは` +
        "ありません（ロッドが縮み切って本体に収まるので）。ピン間かストロークを見直してください。",
    );
  }
  const found = pivotsFor(door, { retractedMm: retracted, strokeMm: stroke }, inputs.opening);
  out.solutions = found;
  if (!found.length) {
    throw new InputError(
      "このシリンダでは、閉と開の取付点にちょうど届く支点がありません" +
        `（ストロークが取付点の動く距離 ${f(travelMm(door))} mm より長い、またはピン間が短すぎる）。`,
    );
  }
  const ok = found.map((p) => buyable(analyse(door, p, inputs.opening), cylinder));
  notes.push(
    "支点の解：" +
      found
        .map((p, i) => `${i + 1} = (${f(p.xMm)}, ${f(p.yMm)}) ${ok[i] ? "使える" : "使えない"}`)
        .join("、"),
  );
  const pick = Math.min(inputs.solution, found.length - 1);
  return { pivot: found[pick], notes, retractedText };
}

/**
 * @param {Analysis} a
 * @param {StrokeRange} r
 * @returns {Summary}
 */
function summaryOf(a, r) {
  const { strokeMm, standard } = r.pick();
  const [low, high] = r.bounds();
  const adjust = r.adjustment(strokeMm) ?? 0;
  return {
    title: `買うシリンダ（${r.cylinder.name} の前提）`,
    headline: `ストローク ${g(strokeMm)} mm（${standard ? "標準" : "受注生産"}）`,
    usage: `使用率 ${percent(r.usage(strokeMm))}（開けるのに要る ${f(r.needMm)} mm）`,
    detail:
      `L に付くストローク ${f(low, 0)}〜${f(high, 0)} mm` +
      (Math.abs(adjust) >= 0.05
        ? `、ねじ込みを ${f(Math.abs(adjust))} mm ${adjust > 0 ? "浅く" : "深く"}`
        : `（ピン間 ${f(a.retractedMm, 0)}〜${f(a.extendedMm, 0)}）`),
  };
}

/**
 * @param {Analysis} a
 * @param {StrokeRange} r
 * @param {Inputs} inputs
 * @param {string} retractedText
 * @returns {string[]}
 */
function describe(a, r, inputs, retractedText) {
  const out = [
    `支点 (${f(a.pivot.xMm)}, ${f(a.pivot.yMm)}) mm`,
    `ピン間：閉 ${f(a.closedMm)} mm ／ 開 ${f(a.openMm)} mm`,
    `→ 開けるのに要るストローク ${f(a.strokeMm)} mm（ピン間の差）`,
    `シリンダの首振り角 ${f(a.swingDeg)}°、ロッド先のピンの回り角 ${f(a.rodEndSwingDeg)}°` +
      "（クレビス・ナックルの許容角と比べる）",
    `最小の伝達角 ${f(a.minTransmissionDeg)}°（開き角 ${f(a.worstTransmissionAtDeg)}°）、` +
      `開ける向きの腕の最小 ${f(a.minArmMm)} mm`,
  ];
  if (a.designable && a.minTransmissionDeg < 30) {
    out.push(
      "伝達角が 30° を下回るところがあります。そこで要る力が大きくなります" +
        "（30° は目安で、根拠のある閾値ではありません）。",
    );
  }
  out.push(...describeStroke(a, r));
  const d = a.door;
  let given = `入れた値：回転半径 r ${g(d.radiusMm)} mm、オフセット e ${g(d.offsetMm)} mm、開き角 θ ${g(d.openDeg)}°、`;
  given +=
    inputs.mode === "cylinder"
      ? `縮めたときのピン間 ${retractedText} mm、ストローク ${inputs.stroke.trim()} mm`
      : `支点 (${g(a.pivot.xMm)}, ${g(a.pivot.yMm)}) mm`;
  out.push("", given);
  return out;
}

/**
 * ピン間 L に付く CG1 のストロークと、使用率。
 * @param {Analysis} a
 * @param {StrokeRange} r
 * @returns {string[]}
 */
function describeStroke(a, r) {
  const c = r.cylinder;
  const [low, high] = r.bounds();
  const openEnd = a.opening === "extend" ? "伸び切り" : "縮み切り";
  const closedEnd = a.opening === "extend" ? "縮み切り" : "伸び切り";
  const out = [
    "",
    `ピン間 L に付く ${c.name} のストローク：${f(low)}〜${f(high)} mm（ねじ込みの調整 ±${g(ADJUST_MM)} mm 込み）`,
    (r.fitsWithoutAdjusting
      ? `   調整なしなら ${f(r.shortestMm)}〜${f(r.longestMm)} mm`
      : "   調整なしでは付きません") +
      `（全開で${openEnd}になるのは ${f(r.openAtEndMm)} mm、全閉で${closedEnd}になるのは ` +
      `${f(r.closedAtEndMm)} mm。あいだの長さは両端とも行き切らない）`,
  ];
  if (!r.fits) return [...out, `付きません：${whyNotFits(r)}`];
  const { strokeMm, standard } = r.pick();
  const spare = strokeMm - r.needMm;
  out.push(
    `買うストローク ${g(strokeMm)} mm（${standard ? "標準" : "受注生産、1 mm 刻み"}）` +
      `→ ストローク使用率 ${percent(r.usage(strokeMm))}、余り ${f(spare)} mm`,
  );
  const adjust = r.adjustment(strokeMm) ?? 0;
  if (Math.abs(adjust) >= 0.05) out.push(`   ${adjustText(adjust)}（±${g(ADJUST_MM)} mm の調整の範囲）`);
  if (!standard) {
    out.push(
      `   この L には標準ストローク（${c.standardStrokesMm.join(", ")} mm）が付きません。` +
        "標準にしたければ「配置の候補」から選ぶか、支点を動かしてください。",
    );
  }
  if (spare > 1) {
    out.push(
      "   余りの分は、全開か全閉の手前でシリンダが止まらず扉に当たって止まるので、" +
        "扉側にストッパーが要ります。",
    );
  }
  return out;
}
