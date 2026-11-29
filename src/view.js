// @ts-check
/**
 * 図の見え方（mm → 画面の px）と、ホイール・トラックパッドの拡大縮小。DOM は触らない。
 */

/** @typedef {import("./mechanism.js").Point} Point */

// ホイール・トラックパッドの縦の量 1 px ごとの倍率。マウスの1目盛り（多くのブラウザで
// deltaY ≒ 100 px）で約 1.2 倍、Mac のトラックパッドの細かい量では少しずつ変わる。
export const WHEEL_PX_ZOOM = 1.0018;
// ピンチ（ブラウザは ctrlKey 付きの wheel で送る）は量が小さいので強めに効かせる。
export const PINCH_PX_ZOOM = 1.01;
// 1回のイベントで変える倍率の上限（トラックパッドの勢いで飛ばないように）。
export const MAX_EVENT_ZOOM = 1.25;
// 拡大・縮小のボタン1回の倍率。
export const BUTTON_ZOOM = 1.25;
// deltaMode が行（1）・ページ（2）のときの、1単位の px。
const LINE_PX = 16;
const PAGE_PX = 400;
// 1 mm が 0.01〜50 px の間に収める（行き過ぎて何も見えなくならないように）。
export const MIN_SCALE = 0.01;
export const MAX_SCALE = 50;

/**
 * wheel イベントから拡大の倍率を出す。上へ（deltaY が負）で拡大。
 * @param {number} deltaY
 * @param {number} deltaMode 0：px、1：行、2：ページ（WheelEvent.deltaMode）
 * @param {boolean} pinch ctrlKey 付き（トラックパッドのピンチ）
 */
export function wheelZoomFactor(deltaY, deltaMode, pinch) {
  const px = deltaY * (deltaMode === 1 ? LINE_PX : deltaMode === 2 ? PAGE_PX : 1);
  const factor = (pinch ? PINCH_PX_ZOOM : WHEEL_PX_ZOOM) ** -px;
  return Math.min(MAX_EVENT_ZOOM, Math.max(1 / MAX_EVENT_ZOOM, factor));
}

/**
 * 図の見え方。scale は 1 mm あたりの px、(cxMm, cyMm) が描く範囲の真ん中に来る。
 * 画面の y は下向き、図の y（扉が開く側）は上向き。上の topPx は値の帯に使う。
 * mirrored なら左右を反転して描く（蝶番が右の扉）：図の +x（閉じた扉の向き）が画面の左。
 */
export class View {
  /**
   * @param {number} scale
   * @param {number} cxMm
   * @param {number} cyMm
   * @param {boolean} [mirrored]
   */
  constructor(scale, cxMm, cyMm, mirrored = false) {
    this.scale = scale;
    this.cxMm = cxMm;
    this.cyMm = cyMm;
    this.mirrored = mirrored;
  }

  /** 画面の x の向き：+1 で図の +x が右、-1 で左。 */
  get sign() {
    return this.mirrored ? -1 : 1;
  }

  /**
   * 点がすべて入る見え方。左右 marginXPx、上下 marginYPx を空ける。
   * @param {Point[]} points
   * @param {{ widthPx: number, heightPx: number, topPx: number, marginXPx: number, marginYPx: number }} box
   * @param {boolean} [mirrored]
   */
  static fit(points, box, mirrored = false) {
    const xs = points.map((p) => p.xMm);
    const ys = points.map((p) => p.yMm);
    const w = Math.max(...xs) - Math.min(...xs);
    const h = Math.max(...ys) - Math.min(...ys);
    const scale = Math.min(
      Math.max(box.widthPx - 2 * box.marginXPx, 10) / Math.max(w, 1),
      Math.max(box.heightPx - box.topPx - 2 * box.marginYPx, 10) / Math.max(h, 1),
    );
    return new View(
      Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale)),
      (Math.max(...xs) + Math.min(...xs)) / 2,
      (Math.max(...ys) + Math.min(...ys)) / 2,
      mirrored,
    );
  }

  /**
   * @param {Point} p
   * @param {{ widthPx: number, heightPx: number, topPx: number }} box
   * @returns {[number, number]}
   */
  toScreen(p, box) {
    const midY = box.topPx + (box.heightPx - box.topPx) / 2;
    return [box.widthPx / 2 + this.sign * (p.xMm - this.cxMm) * this.scale, midY - (p.yMm - this.cyMm) * this.scale];
  }

  /**
   * @param {number} x
   * @param {number} y
   * @param {{ widthPx: number, heightPx: number, topPx: number }} box
   * @returns {Point}
   */
  toWorld(x, y, box) {
    const midY = box.topPx + (box.heightPx - box.topPx) / 2;
    return {
      xMm: this.cxMm + (this.sign * (x - box.widthPx / 2)) / this.scale,
      yMm: this.cyMm - (y - midY) / this.scale,
    };
  }

  /**
   * 画面で (dx, dy) px だけ図を動かした見え方。
   * @param {number} dxPx
   * @param {number} dyPx
   */
  panned(dxPx, dyPx) {
    return new View(this.scale, this.cxMm - (this.sign * dxPx) / this.scale, this.cyMm + dyPx / this.scale, this.mirrored);
  }

  /**
   * 画面の (x, y) の下の点を動かさずに factor 倍した見え方。
   * @param {number} x
   * @param {number} y
   * @param {number} factor
   * @param {{ widthPx: number, heightPx: number, topPx: number }} box
   */
  zoomedAt(x, y, factor, box) {
    const before = this.toWorld(x, y, box);
    const scale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, this.scale * factor));
    const next = new View(scale, this.cxMm, this.cyMm, this.mirrored);
    const after = next.toWorld(x, y, box);
    return new View(scale, this.cxMm + before.xMm - after.xMm, this.cyMm + before.yMm - after.yMm, this.mirrored);
  }
}

/**
 * グリッドの点がすべて描ける（数が maxPoints 以下になる）いちばん小さい倍率（1 mm あたりの px）。
 * これより縮小すると点が多すぎて描かないので、「全体を表示」はこれより小さくしない。
 * 端で1列・1行増える分を見込んで、少し大きめにする。
 * @param {{ widthPx: number, heightPx: number, topPx: number }} box
 * @param {number} pitchMm
 * @param {number} maxPoints
 */
export function gridMinScale(box, pitchMm, maxPoints) {
  const areaPx = Math.max(box.widthPx, 1) * Math.max(box.heightPx - box.topPx, 1);
  return (1.15 * Math.sqrt(areaPx / maxPoints)) / pitchMm;
}
