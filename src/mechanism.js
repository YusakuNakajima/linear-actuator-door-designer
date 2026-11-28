// @ts-check
/**
 * 扉をエアシリンダで開け閉めする機構の寸法を出す。
 *
 * ユーザーの XRD セル（MiniFlex の扉、2026-11-12 の動画）と同じ形：扉は縦の蝶番で
 * 回り、シリンダは扉の上で水平に置かれ、後ろの端が固定の支点で首を振る。ロッドの
 * 先から下りたピンが扉の取付点を押し引きする。上から見た平面の機構として解く
 * （シリンダが水平でピンが鉛直なら、高さは長さに効かない）。
 *
 * 座標（上から見て、mm）
 *   蝶番が原点。閉じた扉は蝶番から +x へ延び、扉の外側（開く側）が +y。
 *   開き角 θ は閉じた位置から +y へ回る向きを正とする。
 *
 * 取付点は扉に沿って蝶番から radiusMm、扉に直角に外側へ offsetMm。
 *
 * ここで出すのは幾何だけ。力・摩擦・慣性・速度・クッション・強度は見ていない。
 * 設計の補助であって、機構が動くことの確認ではない。
 *
 * 以前の Python 版（inou_part_design/door_cylinder.py、履歴に残る）の計算を移したもの（力の計算は除いた）。
 */

/** @typedef {"extend" | "retract"} Opening シリンダが伸びて扉を開けるか、縮んで開けるか。 */

/** @typedef {{ xMm: number, yMm: number }} Point */

/**
 * @typedef {object} Door
 * @property {number} radiusMm 蝶番の軸から取付点までの、扉に沿った距離（回転半径）。
 * @property {number} openDeg 閉じた位置からの開き角。
 * @property {number} offsetMm 取付点を扉から外側（開く側）へ出す量。ブラケットの分。
 */

/**
 * @typedef {object} Cylinder 選んだシリンダ。
 * @property {number} retractedMm 縮めたときのピン間（支点の中心からロッド先のピンの中心まで）。
 * @property {number} strokeMm
 */

/**
 * @typedef {object} Sample
 * @property {number} angleDeg
 * @property {number} lengthMm 支点から取付点までの長さ（ピン間）。
 * @property {number} armMm シリンダの力の、蝶番まわりの腕の長さ（符号付き）。dL/dθ（mm/rad）に
 *   等しい。正なら、伸びる向きの力が扉を開ける向きに回す。
 * @property {number} transmissionDeg シリンダの線と、蝶番から取付点への線とのなす角（90° が最もよい）。
 * @property {number} cylinderDeg 支点から見たシリンダの向き（+x から反時計回り）。
 */

/** 入力が使えないときに投げる。message はそのまま画面に出す。 */
export class InputError extends Error {}

/**
 * @param {number} xMm
 * @param {number} yMm
 * @returns {Point}
 */
export function point(xMm, yMm) {
  return { xMm, yMm };
}

/**
 * @param {Point} a
 * @param {Point} b
 */
export function distanceMm(a, b) {
  return Math.hypot(a.xMm - b.xMm, a.yMm - b.yMm);
}

/** @param {Door} door */
export function checkDoor(door) {
  if (!(door.radiusMm > 0)) throw new InputError("回転半径は 0 より大きくしてください");
  if (!(door.openDeg > 0 && door.openDeg <= 180)) {
    throw new InputError("開き角は 0 より大きく 180° 以下にしてください");
  }
}

/** @param {Cylinder} cyl */
export function checkCylinder(cyl) {
  if (!(cyl.retractedMm > 0) || !(cyl.strokeMm > 0)) {
    throw new InputError("ピン間とストロークは 0 より大きくしてください");
  }
}

/** @param {Cylinder} cyl */
export function extendedMm(cyl) {
  return cyl.retractedMm + cyl.strokeMm;
}

/** @param {number} deg */
const rad = (deg) => (deg * Math.PI) / 180;
/** @param {number} r */
const deg = (r) => (r * 180) / Math.PI;

/**
 * 開き角 angleDeg のときの取付点。
 * @param {Door} door
 * @param {number} angleDeg
 * @returns {Point}
 */
export function attachment(door, angleDeg) {
  const a = rad(angleDeg);
  const c = Math.cos(a);
  const s = Math.sin(a);
  const r = door.radiusMm;
  const e = door.offsetMm;
  return point(r * c - e * s, r * s + e * c);
}

/**
 * 取付点が閉から開まで動く距離（弦）。
 * @param {Door} door
 */
export function travelMm(door) {
  return distanceMm(attachment(door, door.openDeg), attachment(door, 0));
}

/** @param {number} a */
function wrapDeg(a) {
  return ((((a + 180) % 360) + 360) % 360) - 180;
}

/** 閉から開までの各角度の長さ・腕・伝達角と、そこから出る値。 */
export class Analysis {
  /**
   * @param {Door} door
   * @param {Point} pivot
   * @param {Opening} opening
   * @param {Sample[]} samples
   */
  constructor(door, pivot, opening, samples) {
    this.door = door;
    this.pivot = pivot;
    this.opening = opening;
    this.samples = samples;
  }

  get closedMm() {
    return this.samples[0].lengthMm;
  }

  get openMm() {
    return this.samples[this.samples.length - 1].lengthMm;
  }

  /** シリンダが縮んだときのピン間。 */
  get retractedMm() {
    return Math.min(this.closedMm, this.openMm);
  }

  get extendedMm() {
    return Math.max(this.closedMm, this.openMm);
  }

  get strokeMm() {
    return this.extendedMm - this.retractedMm;
  }

  /** シリンダが支点まわりに首を振る角度（閉から開まで）。 */
  get swingDeg() {
    const first = this.samples[0];
    const last = this.samples[this.samples.length - 1];
    return Math.abs(wrapDeg(last.cylinderDeg - first.cylinderDeg));
  }

  /** ロッド先のピンで、扉とシリンダが互いに回る角度（閉から開まで）。 */
  get rodEndSwingDeg() {
    const first = this.samples[0];
    const last = this.samples[this.samples.length - 1];
    const turn = last.angleDeg - first.angleDeg;
    return Math.abs(turn - wrapDeg(last.cylinderDeg - first.cylinderDeg));
  }

  get minTransmissionDeg() {
    return Math.min(...this.samples.map((s) => s.transmissionDeg));
  }

  /** 伝達角が最も小さくなる開き角。 */
  get worstTransmissionAtDeg() {
    let worst = this.samples[0];
    for (const s of this.samples) if (s.transmissionDeg < worst.transmissionDeg) worst = s;
    return worst.angleDeg;
  }

  /** 開ける向きに効く腕の長さの最小。0 以下なら死点を越える・逆向きに効く。 */
  get minArmMm() {
    const sign = this.opening === "extend" ? 1 : -1;
    return Math.min(...this.samples.map((s) => sign * s.armMm));
  }

  /** 全範囲でシリンダが一方向に動き、その向きに扉を回せる（死点を通らない）。 */
  get works() {
    return this.minArmMm > 0;
  }

  /**
   * ストロークが縮めたときのピン間に収まる。
   *
   * 縮めたときのピン間には、少なくともストローク分のロッドが本体に収まっている。
   * だからストロークがピン間より長いシリンダは無い。これは下限の確かめだけ。
   */
  get fitsACylinder() {
    // 1e-6 mm は計算の丸めの分（ストローク＝ピン間ちょうどの境目を落とさない）。
    return this.strokeMm <= this.retractedMm + 1e-6;
  }

  /** 扉を回せて、しかもその長さのシリンダがありうる。 */
  get designable() {
    return this.works && this.fitsACylinder;
  }

  /** @returns {string[]} */
  problems() {
    /** @type {string[]} */
    const out = [];
    if (!this.fitsACylinder) {
      out.push(
        `ストローク ${this.strokeMm.toFixed(1)} mm が縮めたときのピン間 ` +
          `${this.retractedMm.toFixed(1)} mm より長いので、そういうシリンダはありません` +
          "（ロッドが縮み切って本体に収まるので、ピン間は少なくともストロークより長い）。" +
          "支点を扉の取付点から遠ざけてください。",
      );
    }
    if (!this.works) {
      const what = this.opening === "extend" ? "伸びる" : "縮む";
      out.push(
        `シリンダが${what}向きでは、範囲のどこかで扉を開ける向きに回せません` +
          "（死点を通るか、逆向きに効きます）。支点を動かしてください。",
      );
    }
    return out;
  }
}

/**
 * 閉から開までを steps 等分して、各角度の長さ・腕・伝達角を出す。
 * @param {Door} door
 * @param {Point} pivot
 * @param {Opening} [opening]
 * @param {number} [steps]
 */
export function analyse(door, pivot, opening = "extend", steps = 180) {
  checkDoor(door);
  if (!(steps >= 1)) throw new RangeError("steps は 1 以上");
  /** @type {Sample[]} */
  const samples = [];
  for (let i = 0; i <= steps; i++) {
    const angle = (door.openDeg * i) / steps;
    const a = attachment(door, angle);
    const dx = a.xMm - pivot.xMm;
    const dy = a.yMm - pivot.yMm;
    const length = Math.hypot(dx, dy);
    if (length === 0) {
      throw new InputError(`開き角 ${angle.toFixed(1)}° で取付点が支点に重なります`);
    }
    const ux = dx / length;
    const uy = dy / length;
    const arm = a.xMm * uy - a.yMm * ux;
    const radius = Math.hypot(a.xMm, a.yMm);
    const transmission = radius ? deg(Math.asin(Math.min(1, Math.abs(arm) / radius))) : 0;
    samples.push({
      angleDeg: angle,
      lengthMm: length,
      armMm: arm,
      transmissionDeg: transmission,
      cylinderDeg: deg(Math.atan2(uy, ux)),
    });
  }
  return new Analysis(door, pivot, opening, samples);
}

/**
 * p を蝶番を原点とする pitchMm 間隔の格子の、いちばん近い点に寄せる。
 * @param {Point} p
 * @param {number} pitchMm
 * @returns {Point}
 */
export function snap(p, pitchMm) {
  if (!(pitchMm > 0)) throw new RangeError("グリッドの間隔は 0 より大きく");
  return point(Math.round(p.xMm / pitchMm) * pitchMm, Math.round(p.yMm / pitchMm) * pitchMm);
}

/**
 * 選んだシリンダが、閉で一方の端・開でもう一方の端になる支点の位置。
 *
 * 閉じた取付点と開いた取付点を中心とする2つの円の交点で、0・1・2 個ある。
 * 交点にあっても途中で死点を通ることはあるので、analyse で確かめること。
 * @param {Door} door
 * @param {Cylinder} cyl
 * @param {Opening} [opening]
 * @returns {Point[]}
 */
export function pivotsFor(door, cyl, opening = "extend") {
  checkDoor(door);
  checkCylinder(cyl);
  const [closedLen, openLen] =
    opening === "extend"
      ? [cyl.retractedMm, extendedMm(cyl)]
      : [extendedMm(cyl), cyl.retractedMm];
  const a0 = attachment(door, 0);
  const a1 = attachment(door, door.openDeg);
  const d = distanceMm(a1, a0);
  if (d === 0 || d > closedLen + openLen || d < Math.abs(closedLen - openLen)) return [];
  const along = (closedLen ** 2 - openLen ** 2 + d ** 2) / (2 * d);
  const across = Math.sqrt(Math.max(0, closedLen ** 2 - along ** 2));
  const ex = (a1.xMm - a0.xMm) / d;
  const ey = (a1.yMm - a0.yMm) / d;
  const mx = a0.xMm + along * ex;
  const my = a0.yMm + along * ey;
  if (across === 0) return [point(mx, my)];
  return [point(mx - across * ey, my + across * ex), point(mx + across * ey, my - across * ex)];
}
