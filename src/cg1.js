// @ts-check
/**
 * SMC CG1 シリーズ（クレビス形＋二山ナックル）を買う前提で、ストロークを決める。
 *
 * エアシリンダは、ストロークが決まると縮めたときのピン間も決まる（本体の長さ＋ストローク）。
 * だから支点を置いて出た「閉と開のピン間」から、買えるストロークの範囲が出る。逆に、
 * カタログの標準ストロークから支点の候補が出る。
 *
 * 前提（ここに書いた寸法はすべて SMC「Air Cylinder: Standard Type CG1 Series」
 * CG1-Z1_cat_EU.pdf、2021 年版から。https://static.smc.eu/pdf/CG1-Z1_cat_EU.pdf）
 *   - 取付はクレビス形 C□G1D（ゴムクッション、ロッドはおねじ）。p.11 の Z は、
 *     クレビスのピン中心からロッド先端（おねじの先）まで、縮め切ったときの長さから
 *     ストロークを引いたもの。
 *   - ロッド先は二山ナックル Y-G□（p.13）。L1 はナックルのねじ側の面からピン中心、
 *     A1 はその面からの寸法。ロッドのねじが A1 の深さまで入るとみなし、ロッド先端から
 *     ナックルのピン中心までを L1 − A1 とする。これは図からの読みで、ねじ込み量
 *     （ロッドエンドナット）で数 mm 変わる。
 *   - 標準ストロークと最大製作ストロークは p.4。標準以外も 1 mm 刻みで受注生産。
 *
 * この前提は買いやすさのための仮定で、実際に買う型番（エアクッション形など）では寸法が
 * 違う。買う前にその型番のカタログで確かめる。
 *
 * 以前の Python 版（inou_part_design/cg1.py、履歴に残る）の計算を移したもの。
 */

import { analyse, attachment, distanceMm, pivotsFor } from "./mechanism.js";

/** @typedef {import("./mechanism.js").Analysis} Analysis */
/** @typedef {import("./mechanism.js").Door} Door */
/** @typedef {import("./mechanism.js").Opening} Opening */
/** @typedef {import("./mechanism.js").Cylinder} Cylinder */

export const CATALOGUE = "SMC CG1 シリーズ カタログ（CG1-Z1_cat_EU.pdf）";

// p.4 Standard Strokes。φ20 だけ 200 まで、φ25 以上は 300 まで。最大はどれも 1000。
const STANDARD_20 = Object.freeze([25, 50, 75, 100, 125, 150, 200]);
const STANDARD = Object.freeze([25, 50, 75, 100, 125, 150, 200, 250, 300]);

/** CG1 の1サイズ。クレビス形 C□G1D と二山ナックル Y-G□ の組み合わせ。 */
export class Cg1 {
  /**
   * @param {number} boreMm
   * @param {number} clevisZMm p.11：クレビスのピン中心からロッド先端まで（＋ストローク）。
   * @param {string} knuckle
   * @param {number} knuckleL1Mm p.13：ナックルのねじ側の面からピン中心まで。
   * @param {number} knuckleA1Mm p.13：ナックルのねじ側の面からの A1。ロッドのねじがここまで入るとみなす。
   * @param {readonly number[]} standardStrokesMm
   * @param {number} [maxStrokeMm]
   */
  constructor(boreMm, clevisZMm, knuckle, knuckleL1Mm, knuckleA1Mm, standardStrokesMm, maxStrokeMm = 1000) {
    this.boreMm = boreMm;
    this.clevisZMm = clevisZMm;
    this.knuckle = knuckle;
    this.knuckleL1Mm = knuckleL1Mm;
    this.knuckleA1Mm = knuckleA1Mm;
    this.standardStrokesMm = standardStrokesMm;
    this.maxStrokeMm = maxStrokeMm;
  }

  /** 縮めたときのピン間からストロークを引いた分（本体・クレビス・ナックルの分）。 */
  get bodyMm() {
    return this.clevisZMm + this.knuckleL1Mm - this.knuckleA1Mm;
  }

  /** @param {number} strokeMm */
  retractedMm(strokeMm) {
    return this.bodyMm + strokeMm;
  }

  /**
   * @param {number} strokeMm
   * @returns {Cylinder}
   */
  cylinder(strokeMm) {
    return { retractedMm: this.retractedMm(strokeMm), strokeMm };
  }

  get name() {
    return `CG1 φ${this.boreMm}（CG1D＋${this.knuckle}）`;
  }
}

/** @type {ReadonlyMap<number, Cg1>} 内径 → サイズ。値は p.11 の Z、p.13 の Y-G□ の L1・A1。 */
export const CG1 = new Map([
  [20, new Cg1(20, 118, "Y-G02", 25, 8.5, STANDARD_20)],
  [25, new Cg1(25, 125, "Y-G03", 30, 10.5, STANDARD)],
  [32, new Cg1(32, 131, "Y-G03", 30, 10.5, STANDARD)],
  [40, new Cg1(40, 150, "Y-G04", 30, 16, STANDARD)],
  [50, new Cg1(50, 173, "Y-G05", 40, 20, STANDARD)],
  [63, new Cg1(63, 178, "Y-G05", 40, 20, STANDARD)],
]);

/** @param {number} boreMm */
export function cg1(boreMm) {
  const c = CG1.get(boreMm);
  if (!c) throw new RangeError(`CG1 に内径 φ${boreMm} はありません`);
  return c;
}

// ロッド先のナックルのねじ込み量で、縮めたときのピン間（本体の分）を前後に変えられる量。
// 2026-11-13 にユーザーが「5 mm くらいは許容」と決めた値で、カタログの値ではない。
// 実物のロッドのねじの長さ・ナットの厚みで確かめる。
export const ADJUST_MM = 5.0;

/**
 * ある支点に付けられる CG1 のストロークの範囲。
 *
 * 閉と開のピン間を短い方 short・長い方 long とすると、ストローク s の
 * シリンダは body + s から body + 2s まで伸び縮みするので、
 * body + s <= short かつ body + 2s >= long、つまり
 * (long - body) / 2 <= s <= short - body なら付く。
 * 下限では長い端が、上限では短い端がストロークの端になる。
 *
 * ナックルのねじ込みで本体の分を d（|d| <= ADJUST_MM）変えられるとして、
 * body + d で上の式を満たす d があれば、そのストロークも付くとする。
 */
export class StrokeRange {
  /**
   * @param {object} f
   * @param {Cg1} f.cylinder
   * @param {number} f.shortMm ピン間の短い方（閉と開のうち）。
   * @param {number} f.longMm
   * @param {number} f.needMm 開けるのに要るストローク（閉と開のピン間の差）。
   * @param {number} f.shortestMm 調整なしで付く最短のストローク（長い端がストロークの端）。
   * @param {number} f.longestMm 調整なしで付く最長のストローク（短い端がストロークの端）。
   * @param {number} f.openAtEndMm 開いたときにストロークの端（伸び切り・縮み切り）になるストローク。
   * @param {number} f.closedAtEndMm
   * @param {number} [f.adjustMm]
   */
  constructor({ cylinder, shortMm, longMm, needMm, shortestMm, longestMm, openAtEndMm, closedAtEndMm, adjustMm = ADJUST_MM }) {
    this.cylinder = cylinder;
    this.shortMm = shortMm;
    this.longMm = longMm;
    this.needMm = needMm;
    this.shortestMm = shortestMm;
    this.longestMm = longestMm;
    this.openAtEndMm = openAtEndMm;
    this.closedAtEndMm = closedAtEndMm;
    this.adjustMm = adjustMm;
  }

  /**
   * ストローク strokeMm を付けるのに要る、本体の分の変え方（mm）。
   * 正ならねじ込みを浅く（ピン間を長く）、負なら深く。0 に最も近い値。付かなければ null。
   * @param {number} strokeMm
   * @returns {number | null}
   */
  adjustment(strokeMm) {
    const body = this.cylinder.bodyMm;
    const low = Math.max(-this.adjustMm, this.longMm - body - 2 * strokeMm);
    const high = Math.min(this.adjustMm, this.shortMm - body - strokeMm);
    if (strokeMm > this.cylinder.maxStrokeMm || low > high + 1e-6) return null;
    return Math.min(Math.max(0, low), high);
  }

  /**
   * ねじ込みの調整を入れて付くストロークの下限・上限。
   * @returns {[number, number]}
   */
  bounds() {
    const body = this.cylinder.bodyMm;
    const low = Math.max(this.needMm, (this.longMm - body - this.adjustMm) / 2);
    const high = Math.min(this.shortMm - body + this.adjustMm, this.cylinder.maxStrokeMm);
    return [low, high];
  }

  get fits() {
    const [low, high] = this.bounds();
    return low <= high + 1e-6 && high > 0;
  }

  get fitsWithoutAdjusting() {
    return this.shortestMm <= this.longestMm + 1e-6 && this.longestMm > 0;
  }

  /**
   * ストローク使用率（開けるのに要るストローク ÷ シリンダのストローク）。
   * @param {number} strokeMm
   */
  usage(strokeMm) {
    return this.needMm / strokeMm;
  }

  /** @returns {number[]} */
  standardStrokes() {
    return this.cylinder.standardStrokesMm.filter((s) => this.adjustment(s) !== null);
  }

  /**
   * 買うストロークと、それが標準ストロークか。
   *
   * 付く標準ストロークがあれば、開いたときにストロークの端になる長さに最も近いもの。
   * 無ければ、その長さを 1 mm に丸め、付く範囲に収めて受注生産とする。
   * @returns {{ strokeMm: number, standard: boolean }}
   */
  pick() {
    const standard = this.standardStrokes();
    if (standard.length) {
      let best = standard[0];
      for (const s of standard) {
        if (Math.abs(s - this.openAtEndMm) < Math.abs(best - this.openAtEndMm)) best = s;
      }
      return { strokeMm: best, standard: true };
    }
    const [low, high] = this.bounds();
    const stroke = Math.min(
      Math.max(Math.round(this.openAtEndMm), Math.ceil(low - 1e-6)),
      Math.floor(high + 1e-6),
    );
    return { strokeMm: stroke, standard: false };
  }
}

/**
 * @param {Analysis} a
 * @param {Cg1} cylinder
 */
export function strokeRange(a, cylinder) {
  const short = a.retractedMm;
  const long = a.extendedMm;
  const shortEnd = short - cylinder.bodyMm; // 短い方でストロークの端
  const longEnd = (long - cylinder.bodyMm) / 2; // 長い方でストロークの端
  const [openEnd, closedEnd] = a.opening === "extend" ? [longEnd, shortEnd] : [shortEnd, longEnd];
  return new StrokeRange({
    cylinder,
    shortMm: short,
    longMm: long,
    needMm: a.strokeMm,
    shortestMm: longEnd,
    longestMm: Math.min(shortEnd, cylinder.maxStrokeMm),
    openAtEndMm: openEnd,
    closedAtEndMm: closedEnd,
  });
}

/**
 * 扉を回せて、前提の CG1 が付く。
 * @param {Analysis} a
 * @param {Cg1} cylinder
 */
export function buyable(a, cylinder) {
  return a.designable && strokeRange(a, cylinder).fits;
}

/**
 * @typedef {"best" | "possible"} LayoutKind
 *   best：開いたときにストロークの端（全開＝伸び切り・縮み切り）。
 *   possible：閉じたときにストロークの端で、開くのはストロークの途中。
 */

/**
 * @typedef {object} Layout シリンダの置き方の候補。
 * @property {LayoutKind} kind
 * @property {number} strokeMm
 * @property {boolean} standard カタログの標準ストロークか（でなければ受注生産）。
 * @property {number} usage
 * @property {Analysis} analysis
 */

/**
 * 候補に使うストローク：標準ストロークと、その上を 50 mm 刻みで受注生産の分。
 *
 * 取付点が閉から開まで動く距離（弦）より長いストロークは要らないので、弦の 1.5 倍
 * （使用率 70% でも弦の分が出る長さ）まで。50 mm 刻みは候補を絞るための選び方で、
 * 受注生産は 1 mm 刻みでできる（カタログ p.4）。
 * @param {Door} door
 * @param {Cg1} cylinder
 * @returns {number[]}
 */
export function candidateStrokesMm(door, cylinder) {
  const chord = distanceMm(attachment(door, door.openDeg), attachment(door, 0));
  const top = Math.min(cylinder.maxStrokeMm, Math.ceil((chord * 1.5) / 50) * 50);
  const standard = [...cylinder.standardStrokesMm];
  const last = standard[standard.length - 1];
  for (let s = (Math.floor(last / 50) + 1) * 50; s <= top; s += 50) standard.push(s);
  return standard;
}

// 伝達角の目安。これ以上を先に並べ、下回ると注意を出す。下回ると死点に近く、扉を回すのに
// 力が要る。5° はユーザーの判断（2026-11-28：MiniFlex600 のセルは伝達角の最小 11.7° で
// 問題なく開け閉めできた。5° くらいだときつい）。計算や試験から決めた閾値ではない。
// 以前は 30°（一般的な目安）だったが、実物で動いた設計まで注意の対象になっていた。
export const GOOD_TRANSMISSION_DEG = 5.0;

/**
 * 並べる順（2026-11-28 のユーザーの判断）：
 * 0. 伝達角の最小が目安（GOOD_TRANSMISSION_DEG）以上のものを先に。下回るものは後ろに同じ順で。
 * 1. 使用率の高い順。エアシリンダは途中で止めにくく、全開・全閉ともストロークの端
 *    （オンかオフか）がいちばん楽なので、100% に近いものを先に。
 * 2. 標準ストロークを受注生産より先に。
 * 3. 短いストロークを先に。
 * 残りの同順位は、最有力（全開でストロークの端）を可能より先に、伝達角の大きい順。
 * @param {Layout} a
 * @param {Layout} b
 */
function compareLayouts(a, b) {
  /** @param {Layout} lay @returns {number[]} */
  const key = (lay) => [
    lay.analysis.minTransmissionDeg >= GOOD_TRANSMISSION_DEG ? 0 : 1,
    -lay.usage,
    lay.standard ? 0 : 1,
    lay.strokeMm,
    lay.kind === "best" ? 0 : 1,
    -lay.analysis.minTransmissionDeg,
  ];
  const ka = key(a);
  const kb = key(b);
  for (let i = 0; i < ka.length; i++) if (ka[i] !== kb[i]) return ka[i] - kb[i];
  return 0;
}

/**
 * ストロークと使用率ごとに支点を出し、設計できるものを良い順に並べる。
 * @param {Door} door
 * @param {Opening} opening
 * @param {Cg1} cylinder
 * @param {readonly number[]} [usages]
 * @returns {Layout[]}
 */
export function layouts(door, opening, cylinder, usages = [1.0, 0.9, 0.8, 0.7]) {
  /** @type {Layout[]} */
  const found = [];
  for (const stroke of candidateStrokesMm(door, cylinder)) {
    const standard = cylinder.standardStrokesMm.includes(stroke);
    for (const usage of usages) {
      const need = usage * stroke;
      /** @type {LayoutKind[]} */
      const kinds = usage >= 1.0 ? ["best"] : ["best", "possible"];
      for (const kind of kinds) {
        // ピン間の短い方（縮め側）の長さ。全開か全閉のどちらかがストロークの端。
        const atEndShort = (kind === "best") === (opening === "retract");
        const short = atEndShort ? cylinder.retractedMm(stroke) : cylinder.bodyMm + 2 * stroke - need;
        for (const p of pivotsFor(door, { retractedMm: short, strokeMm: need }, opening)) {
          const a = analyse(door, p, opening);
          if (a.designable) found.push({ kind, strokeMm: stroke, standard, usage, analysis: a });
        }
      }
    }
  }
  // Array.prototype.sort は安定なので、同じ順位のものは見つけた順（Python の sort と同じ）。
  return found.sort(compareLayouts);
}
