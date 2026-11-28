// @ts-check
/**
 * 入力（文字列のまま）から、図と結果の欄に出すものを作る。DOM は触らない。
 * 以前の tkinter 版（inou_part_design/door_cylinder_gui.py、履歴に残る）の update・describe を移したもの（力の欄は除いた）。
 */

import { ADJUST_MM, CATALOGUE, GOOD_TRANSMISSION_DEG, buyable, cg1, strokeRange } from "./cg1.js";
import { InputError, analyse, pivotsFor, point } from "./mechanism.js";

/** @typedef {import("./mechanism.js").Analysis} Analysis */
/** @typedef {import("./mechanism.js").Door} Door */
/** @typedef {import("./mechanism.js").Opening} Opening */
/** @typedef {import("./mechanism.js").Point} Point */
/** @typedef {import("./cg1.js").Cg1} Cg1 */
/** @typedef {"left" | "right"} Hand 上から見た図で、蝶番が左（閉じた扉は右へ延びる）か右か。 */
/** @typedef {import("./cg1.js").StrokeRange} StrokeRange */

/**
 * @typedef {object} Inputs 画面の入力。数値も入れられた文字列のまま。
 * @property {string} width ドアの長さ mm（蝶番から扉の端まで）
 * @property {string} ox ドアの端からシリンダ固定点までのオフセット x mm：扉に沿って蝶番の側へ
 *   （空欄は 0。回転半径 ＝ 長さ − これ）
 * @property {string} oy 同じく y mm：扉に直角に、開く側へ（空欄は 0。ブラケットの分）
 * @property {string} open 開き角 °
 * @property {Opening} opening
 * @property {Hand} hand 図で蝶番が左か右か（計算は変わらず、図を左右反転するだけ）
 * @property {number} bore 前提の CG1 の内径 mm
 * @property {string} px 支点 x mm
 * @property {string} py 支点 y mm
 */

// 最初に入っている値は図を出すための例で、実測でも推奨でもない。
// グリッドの間隔は選びやすさのための画面の設定で、設計の値ではない。
// 長さ 320・オフセット x 20 は、回転半径 300 にするための例。
export const EXAMPLE = Object.freeze({
  width: "320",
  ox: "20",
  oy: "0",
  open: "90",
  px: "500",
  py: "-550",
  grid: "50",
});

// MiniFlex600 のドア開けの例（ユーザーのセル）。
// シリンダ：CDG1CA32-350Z1-M9BWL（「XRD ドア開閉 物品要件リスト」2026-11-10 のユーザーの
//   文書）。内径 32 mm、ストローク 350 mm、1山クレビス形。縮めたときのピン間はその文書に
//   無いので、前提の CG1 から出す。支点は、このシリンダが閉で縮み切り・開で伸び切る
//   （縮んで開くなら逆）ところに置く（`miniflexPivot`）。
// 扉：幅（蝶番から先端まで）395 mm、ロッド先のピンは先端から 20 mm 内側
//   （2026-11-13 にユーザーがチャットで）。回転半径はその差の 375 mm。
//   開き角とオフセットは聞いていないので、入っている値のままにする。
export const MINIFLEX600_DOOR_WIDTH_MM = 395;
export const MINIFLEX600_PIN_FROM_EDGE_MM = 20;
export const MINIFLEX600_EXAMPLE = Object.freeze({
  width: String(MINIFLEX600_DOOR_WIDTH_MM),
  ox: String(MINIFLEX600_PIN_FROM_EDGE_MM),
  strokeMm: 350,
  bore: 32,
});

// 前提のシリンダの内径の初めの値。ユーザーが前に選んだ φ32（上の物品リスト）に合わせる。
export const DEFAULT_BORE_MM = MINIFLEX600_EXAMPLE.bore;

export const DISCLAIMER =
  "設計の補助です。平面のピン機構として幾何だけを出しています。" +
  "力・摩擦・慣性・速度・強度・ナックルのガタは見ていません。現物で確かめてください。";

export const CANDIDATES_HELP =
  "最有力＝全開でストロークの端。可能＝全閉でストロークの端、全開は途中（残りが余力）。" +
  `標準と、その上を 50 mm 刻みの受注生産。伝達角 ${GOOD_TRANSMISSION_DEG}°（目安）以上を先に、その中で` +
  "使用率の高い順（100% ならオンとオフだけで止まる）、同じ使用率なら標準を先に、短い順。" +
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
  const widthMm = parseNumber(inputs.width, "ドアの長さ");
  const oxMm = inputs.ox.trim() ? parseNumber(inputs.ox, "オフセット x") : 0;
  const oyMm = inputs.oy.trim() ? parseNumber(inputs.oy, "オフセット y") : 0;
  if (!(widthMm > 0)) throw new InputError("ドアの長さは 0 より大きくしてください");
  if (!(oxMm < widthMm)) {
    throw new InputError("オフセット x はドアの長さより短くしてください（シリンダ固定点が蝶番より先に来るように）");
  }
  return { radiusMm: widthMm - oxMm, openDeg: parseNumber(inputs.open, "開き角"), offsetMm: oyMm };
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
 * @property {number | null} doorWidthMm ドアの長さ（図に扉を描く長さ）
 * @property {Cg1} cylinder
 * @property {StrokeRange | null} range
 * @property {boolean} buyable 設計できて、前提の CG1 が付く
 * @property {string | null} problem 設計できないときの見出し
 * @property {string | null} problemReason その理由（図の下に出す）
 * @property {string | null} warning 設計はできるが気をつけること（図の上に橙で出す）。今は伝達角が小さいとき
 * @property {Summary | null} summary
 * @property {string[]} lines 結果の全文（計算の詳細）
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
    doorWidthMm: null,
    cylinder,
    range: null,
    buyable: false,
    problem: null,
    problemReason: null,
    warning: null,
    summary: null,
    lines: [],
  };
  const lines = out.lines;
  try {
    const door = doorOf(inputs);
    out.door = door;
    out.doorWidthMm = parseNumber(inputs.width, "ドアの長さ");
    const pivot = point(parseNumber(inputs.px, "支点 x"), parseNumber(inputs.py, "支点 y"));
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
      out.warning = transmissionWarning(a);
    }
    lines.push(...describe(a, r, inputs));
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
 * 伝達角の最小が目安を下回るときの注意。下回らなければ null。
 * @param {Analysis} a
 */
export function transmissionWarning(a) {
  if (a.minTransmissionDeg >= GOOD_TRANSMISSION_DEG) return null;
  return (
    `⚠ 伝達角の最小 ${f(a.minTransmissionDeg)}°（開き角 ${f(a.worstTransmissionAtDeg)}° で、` +
    `${g(GOOD_TRANSMISSION_DEG)}° 未満）：死点に近く、扉を回すのに大きな力が要ります` +
    `（${g(GOOD_TRANSMISSION_DEG)}° は目安で、計算や試験から決めた閾値ではありません）。`
  );
}

/**
 * MiniFlex600 の例のシリンダ（前提の CG1 の内径とストローク）が、閉と開でちょうど
 * ストロークの両端になる支点。2つあれば 1 つめ、無ければ null。
 * @param {Door} door
 * @param {Opening} opening
 * @returns {Point | null}
 */
export function miniflexPivot(door, opening) {
  const c = cg1(MINIFLEX600_EXAMPLE.bore);
  const strokeMm = MINIFLEX600_EXAMPLE.strokeMm;
  return pivotsFor(door, { retractedMm: c.retractedMm(strokeMm), strokeMm }, opening)[0] ?? null;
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
 * @returns {string[]}
 */
function describe(a, r, inputs) {
  const out = [
    `支点 (${f(a.pivot.xMm)}, ${f(a.pivot.yMm)}) mm`,
    `ピン間：閉 ${f(a.closedMm)} mm ／ 開 ${f(a.openMm)} mm`,
    `→ 開けるのに要るストローク ${f(a.strokeMm)} mm（ピン間の差）`,
    `シリンダの首振り角 ${f(a.swingDeg)}°、ロッド先のピンの回り角 ${f(a.rodEndSwingDeg)}°` +
      "（クレビス・ナックルの許容角と比べる）",
    `最小の伝達角 ${f(a.minTransmissionDeg)}°（開き角 ${f(a.worstTransmissionAtDeg)}°）、` +
      `開ける向きの腕の最小 ${f(a.minArmMm)} mm`,
  ];
  const warning = a.designable ? transmissionWarning(a) : null;
  if (warning) out.push(warning);
  out.push(...describeStroke(a, r));
  const d = a.door;
  out.push(
    "",
    `入れた値：ドアの長さ ${inputs.width.trim()} mm、ドアの端からシリンダ固定点までのオフセット ` +
      `x ${g(Number(inputs.width) - d.radiusMm)} mm・y ${g(d.offsetMm)} mm（→ 回転半径 r ${g(d.radiusMm)} mm）、` +
      `開き角 θ ${g(d.openDeg)}°、` +
      `支点 (${g(a.pivot.xMm)}, ${g(a.pivot.yMm)}) mm、` +
      `蝶番が${inputs.hand === "right" ? "右（図は左右反転、x は閉じた扉の向き）" : "左"}`,
  );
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
        "標準にしたければ「配置とシリンダの候補」から選ぶか、支点を動かしてください。",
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
