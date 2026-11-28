// @ts-check
/**
 * 扉シリンダ設計のページ。入力を読み、report.js で計算し、canvas に描く。
 * 以前の tkinter 版（inou_part_design/door_cylinder_gui.py、履歴に残る）をブラウザに移したもの。力の欄は除いた。
 */

import { CG1, GOOD_TRANSMISSION_DEG, buyable, layouts } from "./cg1.js";
import { InputError, analyse, attachment, distanceMm, point, snap } from "./mechanism.js";
import {
  CANDIDATES_HELP,
  DEFAULT_BORE_MM,
  DISCLAIMER,
  EXAMPLE,
  MINIFLEX600_EXAMPLE,
  doorOf,
  g,
  miniflexPivot,
  percent,
  report,
} from "./report.js";
import { BUTTON_ZOOM, View, gridMinScale, wheelZoomFactor } from "./view.js";

/** @typedef {import("./mechanism.js").Analysis} Analysis */
/** @typedef {import("./mechanism.js").Door} Door */
/** @typedef {import("./mechanism.js").Opening} Opening */
/** @typedef {import("./mechanism.js").Point} Point */
/** @typedef {import("./cg1.js").Layout} Layout */
/** @typedef {import("./report.js").Inputs} Inputs */
/** @typedef {import("./report.js").Report} Report */

const LEGEND_PX = 104; // 図の上に値の帯を置く高さ
const MAX_GRID_POINTS = 1600;
const TOUCH_SLOP_PX = 6; // 指がこれだけ動いたら支点のドラッグとみなす // これより多いと描かない（間隔を広げてもらう）
const COLOUR = {
  given: "#1b7f3b", // 入れた値
  found: "#b35c00", // 出た値
  warn: "#c26a00", // 設計はできるが気をつけること
  cylinder: "#d9822b",
  bad: "#d33",
  door: "#2a6fdb",
  muted: "#777",
};
/** @typedef {"good" | "weak" | "bad"} GridKind 付いて伝達角が目安以上・付くが目安未満・付かない */
/** @type {Record<GridKind, string>} */
const GRID_COLOUR = { good: "#3a9d4a", weak: "#e0a800", bad: "#ccc" };
const FONT = '"Hiragino Sans", "Noto Sans JP", "Yu Gothic UI", system-ui, sans-serif';

/**
 * @template {Element} T
 * @param {string} selector
 * @param {new (...args: any[]) => T} type
 * @returns {T}
 */
function $(selector, type) {
  const el = document.querySelector(selector);
  if (!(el instanceof type)) throw new Error(`${selector} がありません`);
  return el;
}

const form = $("#form", HTMLFormElement);
const plan = $("#plan", HTMLCanvasElement);
const plot = $("#plot", HTMLCanvasElement);
const angleInput = $("#angle", HTMLInputElement);
const angleLabel = $("#angle-label", HTMLElement);
const resultEl = $("#result", HTMLElement);
const rowsEl = $("#candidate-rows", HTMLElement);

/** @param {string} name */
const field = (name) => {
  const el = form.elements.namedItem(name);
  if (!(el instanceof HTMLInputElement || el instanceof HTMLSelectElement)) throw new Error(`入力 ${name} がありません`);
  return el;
};
/** @param {string} name */
const radios = (name) => /** @type {HTMLInputElement[]} */ ([...form.querySelectorAll(`input[name="${name}"]`)]);
/** @param {string} name */
const checked = (name) => radios(name).find((r) => r.checked)?.value ?? "";
/** @param {string} name @param {string} value */
const check = (name, value) => radios(name).forEach((r) => (r.checked = r.value === value));

// ---- state ------------------------------------------------------------------------

/** @type {Report | null} */
let current = null;
/** @type {View | null} */
let view = null;
let manualView = false; // 手で動かした・拡大したら、入力を変えても勝手に合わせ直さない
/** @type {null | { kind: "pivot" } | { kind: "touch", x: number, y: number } | { kind: "pan", x: number, y: number }} */
let gesture = null;
/** @type {{ key: string, known: Map<string, GridKind> } | null} */
let gridCache = null;
/** @type {{ key: string, list: Layout[] } | null} */
let layoutCache = null;

/** @returns {Inputs} */
function readInputs() {
  return {
    width: field("width").value,
    ox: field("ox").value,
    oy: field("oy").value,
    open: field("open").value,
    opening: checked("opening") === "retract" ? "retract" : "extend",
    hand: checked("hand") === "right" ? "right" : "left",
    bore: Number(field("bore").value),
    px: field("px").value,
    py: field("py").value,
  };
}

/** グリッドに合わせるときの間隔。合わせない・空欄・不正なら null。 */
function gridPitchMm() {
  if (!(/** @type {HTMLInputElement} */ (field("snap")).checked)) return null;
  const pitch = Number(field("grid").value);
  return Number.isFinite(pitch) && pitch > 0 ? pitch : null;
}

// ---- update -----------------------------------------------------------------------

function update() {
  const inputs = readInputs();
  const r = report(inputs);
  current = r;
  const c = r.cylinder;
  $("#cg1-note", HTMLElement).textContent = `${c.name}　縮めピン間 ≒ ${g(c.bodyMm)} ＋ ストローク（推定）`;
  showResult(r);
  $("#radius-note", HTMLElement).textContent = r.door
    ? `→ 回転半径 r ＝ ${g(r.door.radiusMm)} mm（蝶番から固定点まで、扉に沿って）`
    : "";
  refreshCandidates(inputs);
  if (r.analysis) {
    const open = r.analysis.door.openDeg;
    angleInput.max = String(open);
    if (Number(angleInput.value) > open) angleInput.value = String(open);
  }
  if (gesture?.kind !== "pivot" && !manualView) view = null;
  // 蝶番の側を変えたら、手で動かした後でも全体を描き直す。
  if (view && view.mirrored !== mirrored()) {
    view = null;
    manualView = false;
  }
  draw();
}

/** @param {Report} r */
function showResult(r) {
  resultEl.replaceChildren();
  r.lines.forEach((line, i) => {
    const span = document.createElement("span");
    span.textContent = line + "\n";
    if (i === 0) span.className = r.problem ? "problem" : "buy";
    resultEl.append(span);
  });
}

/** 扉・向き・内径が変わったときだけ、配置とシリンダの候補を解き直す。 @param {Inputs} inputs */
function refreshCandidates(inputs) {
  let door;
  try {
    door = doorOf(inputs);
    analyse(door, point(0, 0.5), inputs.opening, 1); // 扉の値の確かめだけ
  } catch {
    rowsEl.replaceChildren();
    layoutCache = null;
    return;
  }
  const key = JSON.stringify([door, inputs.opening, inputs.bore]);
  if (layoutCache?.key === key) return;
  const cyl = /** @type {import("./cg1.js").Cg1} */ (CG1.get(inputs.bore));
  const list = layouts(door, inputs.opening, cyl);
  layoutCache = { key, list };
  rowsEl.replaceChildren(
    ...list.map((lay, i) => {
      const a = lay.analysis;
      const tr = document.createElement("tr");
      tr.dataset.index = String(i);
      tr.tabIndex = 0;
      for (const text of [
        lay.kind === "best" ? "最有力" : "可能",
        `${lay.strokeMm} mm`,
        lay.standard ? "標準" : "受注生産",
        percent(lay.usage),
        a.pivot.xMm.toFixed(1),
        a.pivot.yMm.toFixed(1),
        `${a.minTransmissionDeg.toFixed(1)}°`,
        `${a.swingDeg.toFixed(1)}°`,
      ]) {
        const td = document.createElement("td");
        td.textContent = text;
        tr.append(td);
      }
      return tr;
    }),
  );
  $("#candidates-note", HTMLElement).textContent = `${cyl.name} で ${list.length} 件。${CANDIDATES_HELP}`;
}

/** @param {Element} tr */
function chooseCandidate(tr) {
  const lay = layoutCache?.list[Number(/** @type {HTMLElement} */ (tr).dataset.index)];
  if (!lay) return;
  for (const row of rowsEl.children) row.setAttribute("aria-selected", String(row === tr));
  field("px").value = lay.analysis.pivot.xMm.toFixed(1);
  field("py").value = lay.analysis.pivot.yMm.toFixed(1);
  manualView = false;
  update();
}

// ---- canvas -----------------------------------------------------------------------

/**
 * canvas を表示の大きさ × devicePixelRatio にし、CSS px で描けるようにする。
 * @param {HTMLCanvasElement} canvas
 */
function context(canvas) {
  const ratio = window.devicePixelRatio || 1;
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  if (canvas.width !== Math.round(w * ratio) || canvas.height !== Math.round(h * ratio)) {
    canvas.width = Math.round(w * ratio);
    canvas.height = Math.round(h * ratio);
  }
  const ctx = /** @type {CanvasRenderingContext2D} */ (canvas.getContext("2d"));
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.clearRect(0, 0, w, h);
  return { ctx, w, h };
}

/** 蝶番が右の扉：図を左右反転して描く。 */
const mirrored = () => checked("hand") === "right";

function box() {
  return { widthPx: plan.clientWidth, heightPx: plan.clientHeight, topPx: LEGEND_PX };
}

/** 図に扉を描く長さ：ドアの長さ。 @param {Analysis} a */
const doorLength = (a) => Math.max(current?.doorWidthMm ?? a.door.radiusMm, 1);

/** @param {Analysis} a */
function fitView(a) {
  const doorLen = doorLength(a);
  const pts = [point(0, 0), point(doorLen, doorLen), a.pivot, point(-doorLen * 0.2, -doorLen * 0.2)];
  const step = Math.max(1, Math.floor(a.samples.length / 12));
  for (let i = 0; i < a.samples.length; i += step) pts.push(attachment(a.door, a.samples[i].angleDeg));
  const t = (a.door.openDeg * Math.PI) / 180;
  pts.push(point(doorLen * Math.cos(t), doorLen * Math.sin(t)));
  // 縁に寸法線とラベルの分（左右 70 px、上下 45 px）を空ける。
  const frame = { ...box(), marginXPx: 70, marginYPx: 45 };
  // 「全体」には、置ける配置（配置とシリンダの候補の支点）も入れる（2026-11-28 のユーザー）。
  // 候補はこの見え方を作る前に解いてある（update が refreshCandidates を先に呼ぶ）。
  const all = View.fit([...pts, ...(layoutCache?.list ?? []).map((lay) => lay.analysis.pivot)], frame, mirrored());
  // ただしグリッドが描けなくなるほどは縮小しない（2026-11-28 のユーザー：少なくとも
  // グリッドは見える大きさに）。入りきらないときは扉とシリンダを真ん中にして、グリッドが
  // 描ける倍率で止める。グリッドが細かく画面が狭ければ、扉やシリンダの端がはみ出すこともある。
  const pitch = gridPitchMm();
  if (pitch === null) return all;
  const least = gridMinScale(frame, pitch, MAX_GRID_POINTS);
  if (all.scale >= least) return all;
  const core = View.fit(pts, frame, mirrored());
  return new View(Math.max(least, core.scale), core.cxMm, core.cyMm, mirrored());
}

/** @param {Analysis} a */
function showsWhole(a) {
  if (!view) return false;
  const b = box();
  const margin = 16;
  const pts = [a.pivot, ...a.samples.filter((_, i) => i % 10 === 0).map((s) => attachment(a.door, s.angleDeg))];
  return pts.every((p) => {
    const [x, y] = /** @type {View} */ (view).toScreen(p, b);
    return x >= margin && x <= b.widthPx - margin && y >= LEGEND_PX && y <= b.heightPx - margin;
  });
}

/**
 * @param {CanvasRenderingContext2D} ctx
 * @param {number} sizePx
 * @param {boolean} [bold]
 */
function font(ctx, sizePx, bold = false) {
  ctx.font = `${bold ? "700 " : ""}${sizePx}px ${FONT}`;
}

/**
 * 白地の上の文字（線に重なっても読めるように）。
 * @param {CanvasRenderingContext2D} ctx
 * @param {number} x
 * @param {number} y
 * @param {string} text
 * @param {string} colour
 * @param {"center" | "left" | "right"} [align] (x, y) が文字の真ん中・左端・右端
 */
function label(ctx, x, y, text, colour, align = "center") {
  font(ctx, 12);
  const w = ctx.measureText(text).width;
  const left = align === "center" ? x - w / 2 : align === "right" ? x - w : x;
  ctx.fillStyle = "rgba(255,255,255,0.92)";
  ctx.fillRect(left - 3, y - 9, w + 6, 18);
  ctx.fillStyle = colour;
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillText(text, left, y);
}

/**
 * @param {CanvasRenderingContext2D} ctx
 * @param {[number, number][]} pts
 * @param {{ colour: string, width?: number, dash?: number[] }} style
 */
function polyline(ctx, pts, { colour, width = 1, dash = [] }) {
  ctx.beginPath();
  pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  ctx.strokeStyle = colour;
  ctx.lineWidth = width;
  ctx.lineCap = width > 2 ? "round" : "butt";
  ctx.setLineDash(dash);
  ctx.stroke();
  ctx.setLineDash([]);
}

/**
 * @param {CanvasRenderingContext2D} ctx
 * @param {number} x
 * @param {number} y
 * @param {number} r
 * @param {string} colour
 */
function dot(ctx, x, y, r, colour) {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, 2 * Math.PI);
  ctx.fillStyle = colour;
  ctx.fill();
}

/**
 * 矢印の頭。(x, y) が先、(fx, fy) から来る向き。
 * @param {CanvasRenderingContext2D} ctx
 * @param {number} x @param {number} y @param {number} fx @param {number} fy
 * @param {string} colour
 */
function arrowHead(ctx, x, y, fx, fy, colour) {
  const d = Math.hypot(x - fx, y - fy) || 1;
  const ux = (x - fx) / d;
  const uy = (y - fy) / d;
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x - ux * 8 - uy * 3, y - uy * 8 + ux * 3);
  ctx.lineTo(x - ux * 8 + uy * 3, y - uy * 8 - ux * 3);
  ctx.closePath();
  ctx.fillStyle = colour;
  ctx.fill();
}

function draw() {
  const { ctx, w, h } = context(plan);
  const r = current;
  const a = r?.analysis;
  if (!r || !a) {
    angleLabel.textContent = "";
    font(ctx, 18, true);
    ctx.fillStyle = COLOUR.bad;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(r?.problem ?? "設計できません", w / 2, h / 2);
    drawReason(ctx, w, h);
    context(plot);
    return;
  }
  if (!view) view = fitView(a);
  const v = view;
  const b = box();
  /** @param {Point} p */
  const S = (p) => v.toScreen(p, b);
  const doorLen = doorLength(a);
  drawGrid(ctx, a, w, h);

  /** @param {number} angle */
  const doorEnd = (angle) => {
    const t = (angle * Math.PI) / 180;
    return point(doorLen * Math.cos(t), doorLen * Math.sin(t));
  };
  const hinge = point(0, 0);
  // 筐体の前面：閉じた扉が乗る線を、蝶番の後ろまで延ばしたもの。
  polyline(ctx, [S(point(-doorLen * 0.2, 0)), S(point(doorLen, 0))], { colour: "#bbb", dash: [4, 3] });
  polyline(ctx, [S(hinge), S(doorEnd(0))], { colour: "#999", width: 5 });
  polyline(ctx, [S(hinge), S(doorEnd(a.door.openDeg))], { colour: "#ddd", width: 5 });
  polyline(
    ctx,
    a.samples.map((s) => S(attachment(a.door, s.angleDeg))),
    { colour: "#999", dash: [2, 2] },
  );

  const angle = Number(angleInput.value);
  const at = attachment(a.door, angle);
  polyline(ctx, [S(hinge), S(doorEnd(angle))], { colour: COLOUR.door, width: 6 });
  polyline(ctx, [S(hinge), S(at)], { colour: COLOUR.door });

  // シリンダ：縮めたときのピン間に収まる長さの本体と、その先のロッド。
  const length = distanceMm(at, a.pivot);
  const ux = (at.xMm - a.pivot.xMm) / length;
  const uy = (at.yMm - a.pivot.yMm) / length;
  const bodyLen = Math.min(length, a.retractedMm * 0.85);
  const bodyEnd = point(a.pivot.xMm + ux * bodyLen, a.pivot.yMm + uy * bodyLen);
  const colour = r.buyable ? COLOUR.cylinder : COLOUR.bad;
  polyline(ctx, [S(a.pivot), S(bodyEnd)], { colour, width: 12 });
  polyline(ctx, [S(bodyEnd), S(at)], { colour: "#555", width: 3 });

  drawDimensions(ctx, a, angle, length, S, v);

  dot(ctx, ...S(hinge), 6, "black");
  dot(ctx, ...S(a.pivot), 6, colour);
  dot(ctx, ...S(at), 4, COLOUR.door);
  const [hx, hy] = S(hinge);
  const side = v.sign;
  label(ctx, hx + 8 * side, hy + 14, "蝶番", "#333", side > 0 ? "left" : "right");
  const [px, py] = S(a.pivot);
  label(ctx, px + 10 * side, py + 14, "支点", "#333", side > 0 ? "left" : "right");

  // 上の帯は白く塗って値を出す。図を動かしても、図が値に重ならない。
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, w, LEGEND_PX - 4);
  polyline(ctx, [[0, LEGEND_PX - 4], [w, LEGEND_PX - 4]], { colour: "#ddd" });
  drawSummary(ctx, w, h);
  drawWarning(ctx, w);
  // 操作の説明は右上に。狭い画面では買うシリンダの値に重なるので出さない。
  if (w >= 640) drawHelp(ctx, w);

  const arm = at.xMm * uy - at.yMm * ux;
  angleLabel.textContent = `開き角 ${angle.toFixed(1)}°：ピン間 ${length.toFixed(1)} mm、腕 ${arm.toFixed(1)} mm`;
  drawPlot(a, angle);
}

/**
 * @param {CanvasRenderingContext2D} ctx
 * @param {number} w
 */
function drawHelp(ctx, w) {
  font(ctx, 12);
  ctx.fillStyle = COLOUR.muted;
  ctx.textAlign = "right";
  ctx.textBaseline = "top";
  [
    "上から見た図",
    `+x：閉じた扉の向き（図の${mirrored() ? "左" : "右"}）　+y：扉が開く側`,
    "右ドラッグか Shift＋ドラッグ：移動",
    "スクロール・ピンチ：拡大縮小",
  ].forEach((t, i) => ctx.fillText(t, w - 8, 8 + i * 17));
}

/**
 * 図に見えている範囲のグリッドの点に、そこを支点にしたら設計できるかを描く。
 * @param {CanvasRenderingContext2D} ctx
 * @param {Analysis} a
 * @param {number} w
 * @param {number} h
 */
function drawGrid(ctx, a, w, h) {
  const pitch = gridPitchMm();
  if (pitch === null || !view || !current) return;
  const b = box();
  const topLeft = view.toWorld(0, LEGEND_PX, b);
  const bottomRight = view.toWorld(w, h, b);
  const key = JSON.stringify([a.door, a.opening, pitch, current.cylinder.boreMm]);
  if (gridCache?.key !== key) gridCache = { key, known: new Map() };
  const known = gridCache.known;
  // 左右反転のときは画面の左端が図の x の大きい側。
  const i0 = Math.ceil(Math.min(topLeft.xMm, bottomRight.xMm) / pitch);
  const i1 = Math.floor(Math.max(topLeft.xMm, bottomRight.xMm) / pitch);
  const j0 = Math.ceil(bottomRight.yMm / pitch);
  const j1 = Math.floor(topLeft.yMm / pitch);
  if ((i1 - i0 + 1) * (j1 - j0 + 1) > MAX_GRID_POINTS) {
    label(ctx, w / 2, h - 14, "グリッドが細かすぎて描けません。間隔を広げるか拡大してください。", COLOUR.bad);
    return;
  }
  for (let i = i0; i <= i1; i++) {
    for (let j = j0; j <= j1; j++) {
      const id = `${i},${j}`;
      let kind = known.get(id);
      if (kind === undefined) {
        try {
          const at = analyse(a.door, point(i * pitch, j * pitch), a.opening, 45);
          kind = !buyable(at, current.cylinder) ? "bad" : at.minTransmissionDeg >= GOOD_TRANSMISSION_DEG ? "good" : "weak";
        } catch {
          kind = "bad";
        }
        known.set(id, kind);
      }
      const [x, y] = view.toScreen(point(i * pitch, j * pitch), b);
      dot(ctx, x, y, kind === "bad" ? 1.5 : 2.5, GRID_COLOUR[kind]);
    }
  }
}

/**
 * p1 から p2 への寸法線を、shiftPx だけ横へずらして描く。
 * @param {CanvasRenderingContext2D} ctx
 * @param {[number, number]} s1
 * @param {[number, number]} s2
 * @param {number} shiftPx
 * @param {string} text
 * @param {string} colour
 */
function dimension(ctx, [x1, y1], [x2, y2], shiftPx, text, colour) {
  const d = Math.hypot(x2 - x1, y2 - y1);
  if (d < 1) return;
  const nx = (-(y2 - y1) / d) * shiftPx;
  const ny = ((x2 - x1) / d) * shiftPx;
  if (shiftPx) {
    for (const [x, y] of [
      [x1, y1],
      [x2, y2],
    ]) {
      polyline(ctx, [[x, y], [x + nx * 1.15, y + ny * 1.15]], { colour, dash: [1, 2] });
    }
  }
  const a = /** @type {[number, number]} */ ([x1 + nx, y1 + ny]);
  const b = /** @type {[number, number]} */ ([x2 + nx, y2 + ny]);
  polyline(ctx, [a, b], { colour });
  arrowHead(ctx, ...a, ...b, colour);
  arrowHead(ctx, ...b, ...a, colour);
  // r だけは扉の線と離すために、さらに外へ。
  const out = Math.abs(shiftPx) > 30 || !shiftPx ? 1 : 1.6;
  if (!text) return; // 文字は呼ぶ側が別の場所に置く
  label(ctx, (x1 + x2) / 2 + nx * out, (y1 + y2) / 2 + ny * out, text, colour);
}

/**
 * 入れた数値と出た長さを、図のどこの寸法かが分かるように描く。
 * @param {CanvasRenderingContext2D} ctx
 * @param {Analysis} a
 * @param {number} angle
 * @param {number} lengthMm
 * @param {(p: Point) => [number, number]} S
 * @param {View} v
 */
function drawDimensions(ctx, a, angle, lengthMm, S, v) {
  const door = a.door;
  const scale = v.scale;
  // 左右反転すると、画面の向きから作る寸法線の「横」も反対を向く。図の同じ側に描くため、
  // ずらす量の符号を合わせる。
  const side = v.sign;
  const align = side > 0 ? "left" : "right";
  const hinge = point(0, 0);
  const { given, found } = COLOUR;
  // 入れた寸法はドアの長さと、ドアの端からシリンダ固定点までのオフセット x・y だけ。
  const widthMm = current?.doorWidthMm ?? door.radiusMm;
  const edge = point(widthMm, 0);
  // どちらも扉の下（閉じる側）に、長さは外の段、オフセット x は内の段に描いて文字を重ねない。
  const oxMm = widthMm - door.radiusMm;
  const hasOx = Math.abs(oxMm) > 1e-9;
  dimension(ctx, S(hinge), S(edge), (hasOx ? 48 : 22) * side, `ドアの長さ ${g(widthMm)} mm`, given);
  // オフセットは短く、真ん中に文字を置くとシリンダやピン間の文字に重なるので、
  // 文字はドアの端の外側（蝶番と反対の側）に並べて置く。
  const [ex, ey] = S(edge);
  if (hasOx) dimension(ctx, S(point(door.radiusMm, 0)), S(edge), 22 * side, "", given);
  if (door.offsetMm) dimension(ctx, S(point(door.radiusMm, 0)), S(attachment(door, 0)), 0, "", given);
  if (hasOx || door.offsetMm) {
    // 1行にまとめる：2行目は閉のピン間の文字に重なりやすい。
    label(ctx, ex + 10 * side, ey + 20, `オフセット x ${g(oxMm)}・y ${g(door.offsetMm)} mm`, given, align);
  }
  // θ：開き角の円弧（画面の y は下向きなので、角度は負の向きに描く。左右反転なら画面の
  // 左（π）から、正の向きに）。
  const [hx, hy] = S(hinge);
  const rad = Math.max(28, door.radiusMm * scale * 0.35);
  const openRad = (door.openDeg * Math.PI) / 180;
  ctx.beginPath();
  if (side > 0) ctx.arc(hx, hy, rad, 0, -openRad, true);
  else ctx.arc(hx, hy, rad, Math.PI, Math.PI + openRad, false);
  ctx.strokeStyle = given;
  ctx.lineWidth = 1;
  ctx.stroke();
  const mid = (door.openDeg / 2) * (Math.PI / 180);
  label(ctx, hx + side * (rad + 14) * Math.cos(mid), hy - (rad + 14) * Math.sin(mid), `θ（開き角）= ${g(door.openDeg)}°`, given, align);

  // 支点の x・y：蝶番からの距離。入れた値。
  const pivotColour = given;
  const sx = a.pivot.xMm >= 0 ? 1 : -1;
  if (Math.abs(a.pivot.xMm) > 1e-9) {
    dimension(
      ctx,
      S(point(0, a.pivot.yMm)),
      S(a.pivot),
      34 * side * sx * (a.pivot.yMm < 0 ? 1 : -1),
      `支点 x = ${a.pivot.xMm.toFixed(0)} mm`,
      pivotColour,
    );
    polyline(ctx, [S(hinge), S(point(0, a.pivot.yMm))], { colour: pivotColour, dash: [1, 2] });
  }
  if (Math.abs(a.pivot.yMm) > 1e-9) {
    dimension(
      ctx,
      S(point(a.pivot.xMm, 0)),
      S(a.pivot),
      34 * side * sx * (a.pivot.yMm < 0 ? -1 : 1),
      `支点 y = ${a.pivot.yMm.toFixed(0)} mm`,
      pivotColour,
    );
  }

  // 閉と開のときのシリンダ（ピン間）。ラベルは線の取付点の側に置く：閉と開の取付点は
  // 離れているので、2本の線がほぼ重なっても（首振りが小さくても）ラベルは重ならない。
  const [px, py] = S(a.pivot);
  for (const [atDeg, name] of /** @type {[number, string][]} */ ([
    [0, "閉"],
    [door.openDeg, "開"],
  ])) {
    const end = attachment(door, atDeg);
    const [ex, ey] = S(end);
    polyline(ctx, [[px, py], [ex, ey]], { colour: found, dash: [5, 3] });
    const d = Math.hypot(px - ex, py - ey) || 1;
    const ux = (px - ex) / d;
    const uy = (py - ey) / d;
    // 蝶番から離れる側へ、線に直角に。
    let nx = -uy;
    let ny = ux;
    if ((ex + nx - hx) ** 2 + (ey + ny - hy) ** 2 < (ex - hx) ** 2 + (ey - hy) ** 2) {
      nx = -nx;
      ny = -ny;
    }
    const along = Math.min(60, d / 2);
    label(ctx, ex + ux * along + nx * 16, ey + uy * along + ny * 16, `${name}のピン間 ${distanceMm(end, a.pivot).toFixed(1)}`, found);
  }

  // 今の角度のピン間。
  const [x, y] = S(attachment(door, angle));
  label(ctx, x + 8 * side, y - 12, `L = ${lengthMm.toFixed(1)}（${angle.toFixed(0)}°）`, COLOUR.door, align);
}

/**
 * 図の左上に、買うシリンダを決める値（出た値）だけを大きく出す。
 * @param {CanvasRenderingContext2D} ctx
 * @param {number} w
 * @param {number} h
 */
function drawSummary(ctx, w, h) {
  const r = current;
  if (!r) return;
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  const s = r.summary;
  if (!r.buyable || !s) {
    ctx.fillStyle = COLOUR.bad;
    font(ctx, 13);
    ctx.fillText("買うシリンダ", 8, 8);
    font(ctx, 24, true);
    ctx.fillText("設計できません", 8, 26);
    font(ctx, 13);
    ctx.fillText("赤い線の支点。理由は図の下に", 8, 62);
    drawReason(ctx, w, h);
    return;
  }
  // 狭い画面では、見出しが図の幅に収まるように小さくする。
  const narrow = w < 640;
  ctx.fillStyle = COLOUR.found;
  font(ctx, narrow ? 12 : 13);
  ctx.fillText(s.title, 8, 8);
  font(ctx, narrow ? 19 : 24, true);
  ctx.fillText(s.headline, 8, 26);
  font(ctx, narrow ? 13 : 15, true);
  ctx.fillText(s.usage, 8, 58);
  ctx.fillStyle = COLOUR.muted;
  font(ctx, narrow ? 12 : 13);
  ctx.fillText(s.detail, 8, 82);
}

/**
 * 設計できない理由を図の下に出す（計算の詳細を閉じていても分かるように）。
 * @param {CanvasRenderingContext2D} ctx
 * @param {number} w
 * @param {number} h
 */
function drawReason(ctx, w, h) {
  const text = current?.problemReason;
  if (text) drawBox(ctx, w, text, COLOUR.bad, h);
}

/**
 * 設計はできるが気をつけること（伝達角が小さい）を、図の上（値の帯の下）に出す。
 * @param {CanvasRenderingContext2D} ctx
 * @param {number} w
 */
function drawWarning(ctx, w) {
  const text = current?.warning;
  if (text) drawBox(ctx, w, text, COLOUR.warn);
}

/**
 * 枠で囲んだ文。bottom を渡せば図の下に、渡さなければ値の帯のすぐ下に置く。
 * @param {CanvasRenderingContext2D} ctx
 * @param {number} w
 * @param {string} text
 * @param {string} colour
 * @param {number} [bottom]
 */
function drawBox(ctx, w, text, colour, bottom) {
  font(ctx, 13);
  // 日本語は語の切れ目に空白が無いので、1文字ずつ詰めて折り返す。
  const maxW = w - 32;
  /** @type {string[]} */
  const lines = [];
  let line = "";
  for (const ch of text) {
    if (ctx.measureText(line + ch).width > maxW && line) {
      lines.push(line);
      line = ch;
    } else line += ch;
  }
  if (line) lines.push(line);
  const lh = 18;
  const top = bottom === undefined ? LEGEND_PX + 8 : bottom - 12 - lines.length * lh;
  ctx.fillStyle = "#fff";
  ctx.fillRect(10, top - 6, w - 20, lines.length * lh + 10);
  ctx.strokeStyle = colour;
  ctx.lineWidth = 1;
  ctx.strokeRect(10, top - 6, w - 20, lines.length * lh + 10);
  ctx.fillStyle = colour;
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  lines.forEach((t, i) => ctx.fillText(t, 16, top + i * lh));
}

/**
 * 開ける向きに効く腕の長さを、開き角に対して描く。
 * @param {Analysis} a
 * @param {number} angle
 */
function drawPlot(a, angle) {
  const { ctx, w, h } = context(plot);
  const left = 50;
  const right = w - 10;
  const top = 10;
  const bottom = h - 26;
  const sign = a.opening === "extend" ? 1 : -1;
  const arms = a.samples.map((s) => sign * s.armMm);
  const hi = Math.max(...arms, 0);
  const lo = Math.min(...arms, 0);
  const span = Math.max(hi - lo, 1);
  /** @param {number} d @param {number} v @returns {[number, number]} */
  const xy = (d, v) => [left + ((right - left) * d) / a.door.openDeg, bottom - ((bottom - top) * (v - lo)) / span];
  polyline(ctx, [[left, bottom], [right, bottom]], { colour: "#999" });
  polyline(ctx, [[left, top], [left, bottom]], { colour: "#999" });
  polyline(ctx, [xy(0, 0), xy(a.door.openDeg, 0)], { colour: COLOUR.bad, dash: [3, 3] });
  polyline(
    ctx,
    a.samples.map((s, i) => xy(s.angleDeg, arms[i])),
    { colour: COLOUR.door, width: 2 },
  );
  const [cx] = xy(angle, 0);
  polyline(ctx, [[cx, top], [cx, bottom]], { colour: "#aaa" });
  font(ctx, 12);
  ctx.fillStyle = "#333";
  ctx.textAlign = "right";
  ctx.textBaseline = "top";
  ctx.fillText(hi.toFixed(0), left - 4, top);
  ctx.textBaseline = "bottom";
  ctx.fillText(lo.toFixed(0), left - 4, bottom);
  ctx.textAlign = "left";
  ctx.fillText("0°", left, h - 4);
  ctx.textAlign = "right";
  ctx.fillText(`${g(a.door.openDeg)}°`, right, h - 4);
  ctx.textAlign = "center";
  const caption =
    w >= 640
      ? "開ける向きに効く腕の長さ [mm]（0 より上なら回せる。小さいほど力が要る）"
      : "開ける向きの腕 [mm]（0 より上で回せる）";
  ctx.fillText(caption, (left + right) / 2, h - 4);
}

// ---- interaction -------------------------------------------------------------------

/**
 * @param {PointerEvent} e
 * @returns {[number, number]}
 */
function local(e) {
  const rect = plan.getBoundingClientRect();
  return [e.clientX - rect.left, e.clientY - rect.top];
}

/** @param {PointerEvent} e */
function movePivot(e) {
  if (!view) return;
  let p = view.toWorld(...local(e), box());
  const pitch = gridPitchMm();
  if (pitch !== null) p = snap(p, pitch);
  // 図の見え方はドラッグの間は止めておき、支点がマウスから逃げないようにする。
  field("px").value = p.xMm.toFixed(0);
  field("py").value = p.yMm.toFixed(0);
  update();
}

// タッチの指の位置（2本指で図を動かし・拡大縮小する）。
/** @type {Map<number, [number, number]>} */
const touches = new Map();
/** @type {null | { x: number, y: number, d: number }} */
let pinch = null;

function pinchState() {
  const [[x1, y1], [x2, y2]] = [...touches.values()];
  return { x: (x1 + x2) / 2, y: (y1 + y2) / 2, d: Math.hypot(x2 - x1, y2 - y1) };
}

plan.addEventListener("pointerdown", (e) => {
  if (!view) return;
  plan.setPointerCapture(e.pointerId);
  e.preventDefault();
  if (e.pointerType === "touch") {
    touches.set(e.pointerId, local(e));
    if (touches.size === 2) {
      // 2本目の指：支点のドラッグをやめて、図を動かす・拡大縮小する。
      gesture = null;
      pinch = pinchState();
      return;
    }
    if (touches.size > 2) return;
  }
  if (e.pointerType === "touch") {
    // 1本目の指では、動かすか離すまで支点を動かさない（2本指の拡大で支点が飛ばないように）。
    const [x, y] = local(e);
    gesture = { kind: "touch", x, y };
  } else if (e.button === 1 || e.button === 2 || (e.button === 0 && e.shiftKey)) {
    const [x, y] = local(e);
    gesture = { kind: "pan", x, y };
  } else if (e.button === 0) {
    gesture = { kind: "pivot" };
    movePivot(e);
  }
});

plan.addEventListener("pointermove", (e) => {
  if (e.pointerType === "touch" && touches.has(e.pointerId)) {
    touches.set(e.pointerId, local(e));
    if (pinch && touches.size === 2 && view) {
      const now = pinchState();
      const factor = pinch.d > 0 && now.d > 0 ? now.d / pinch.d : 1;
      view = view.panned(now.x - pinch.x, now.y - pinch.y).zoomedAt(now.x, now.y, factor, box());
      pinch = now;
      manualView = true;
      draw();
      return;
    }
  }
  if (!gesture) return;
  if (gesture.kind === "touch") {
    const [x, y] = local(e);
    if (Math.hypot(x - gesture.x, y - gesture.y) < TOUCH_SLOP_PX) return;
    gesture = { kind: "pivot" };
  }
  if (gesture.kind === "pivot") {
    movePivot(e);
    return;
  }
  if (!view) return;
  const [x, y] = local(e);
  view = view.panned(x - gesture.x, y - gesture.y);
  gesture = { kind: "pan", x, y };
  manualView = true;
  draw();
});

/** @param {PointerEvent} e */
function release(e) {
  if (plan.hasPointerCapture(e.pointerId)) plan.releasePointerCapture(e.pointerId);
  touches.delete(e.pointerId);
  if (touches.size < 2) pinch = null;
  const was = gesture;
  gesture = null;
  if (was?.kind === "touch") movePivot(e); // 指で軽く触れたところへ支点を置く
  // 自動で合わせている間は、支点が図の外へ出たら全体が見えるように合わせ直す。
  const a = current?.analysis;
  if ((was?.kind === "pivot" || was?.kind === "touch") && a && !manualView && !showsWhole(a)) {
    view = null;
    draw();
  }
}
plan.addEventListener("pointerup", release);
plan.addEventListener("pointercancel", release);
plan.addEventListener("contextmenu", (e) => e.preventDefault());

plan.addEventListener(
  "wheel",
  (e) => {
    if (!view) return;
    e.preventDefault();
    // 横のスクロールでは拡大しない。
    if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
    const rect = plan.getBoundingClientRect();
    view = view.zoomedAt(e.clientX - rect.left, e.clientY - rect.top, wheelZoomFactor(e.deltaY, e.deltaMode, e.ctrlKey), box());
    manualView = true;
    draw();
  },
  { passive: false },
);

// 拡大・縮小のボタン：図の真ん中（値の帯の下）を動かさずに BUTTON_ZOOM 倍する。
/** @param {number} factor */
function zoomByButton(factor) {
  const a = current?.analysis;
  if (!a) return;
  if (!view) view = fitView(a);
  const b = box();
  view = view.zoomedAt(b.widthPx / 2, b.topPx + (b.heightPx - b.topPx) / 2, factor, b);
  manualView = true;
  draw();
}
$("#zoom-in", HTMLButtonElement).addEventListener("click", () => zoomByButton(BUTTON_ZOOM));
$("#zoom-out", HTMLButtonElement).addEventListener("click", () => zoomByButton(1 / BUTTON_ZOOM));

$("#fit", HTMLButtonElement).addEventListener("click", () => {
  manualView = false;
  view = null;
  draw();
});

rowsEl.addEventListener("click", (e) => {
  const tr = e.target instanceof Element ? e.target.closest("tr") : null;
  if (tr) chooseCandidate(tr);
});
rowsEl.addEventListener("keydown", (e) => {
  if ((e.key === "Enter" || e.key === " ") && e.target instanceof HTMLTableRowElement) {
    e.preventDefault();
    chooseCandidate(e.target);
  }
});

$("#miniflex", HTMLButtonElement).addEventListener("click", () => {
  field("bore").value = String(MINIFLEX600_EXAMPLE.bore);
  field("width").value = MINIFLEX600_EXAMPLE.width;
  field("ox").value = MINIFLEX600_EXAMPLE.ox;
  // 支点は例のシリンダがストロークの両端で閉・開になるところ。扉の他の値が今の入力で
  // 読めないか、そういう支点が無ければ、支点は今のままにする（結果の欄が理由を言う）。
  try {
    const pivot = miniflexPivot(doorOf(readInputs()), readInputs().opening);
    // 0.01 mm まで書く：0.1 mm に丸めると要るストロークが 350 を僅かに超え、351 を買うと出る。
    if (pivot) {
      field("px").value = pivot.xMm.toFixed(2);
      field("py").value = pivot.yMm.toFixed(2);
    }
  } catch (e) {
    if (!(e instanceof InputError)) throw e;
  }
  manualView = false;
  update();
});

form.addEventListener("input", update);
form.addEventListener("change", update);
// 支点の操作は図の下（form の外）にあるので、そこでも拾う。
const pivotControls = $("#pivot-controls", HTMLElement);
pivotControls.addEventListener("input", update);
pivotControls.addEventListener("change", update);
// 支点の数値は「数値で入れる」を付けたときだけ打てる。ふだんはドラッグの値を見せるだけ。
const direct = /** @type {HTMLInputElement} */ (field("direct"));
const showDirect = () => {
  for (const name of ["px", "py"]) /** @type {HTMLInputElement} */ (field(name)).disabled = !direct.checked;
};
direct.addEventListener("change", showDirect);
form.addEventListener("submit", (e) => e.preventDefault());
angleInput.addEventListener("input", draw);
new ResizeObserver(() => {
  if (!manualView) view = null;
  draw();
}).observe(plan);

// ---- start -------------------------------------------------------------------------

const bore = /** @type {HTMLSelectElement} */ (field("bore"));
bore.replaceChildren(
  ...[...CG1.keys()].map((b) => {
    const o = document.createElement("option");
    o.value = String(b);
    o.textContent = String(b);
    return o;
  }),
);
bore.value = String(DEFAULT_BORE_MM);
for (const [k, v] of Object.entries(EXAMPLE)) field(k).value = v;
/** @type {HTMLInputElement} */ (field("snap")).checked = true;
direct.checked = false;
showDirect();
check("opening", "extend");
check("hand", "left");
$("#disclaimer", HTMLElement).textContent = DISCLAIMER;
update();
