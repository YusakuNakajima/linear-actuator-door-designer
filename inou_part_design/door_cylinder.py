"""扉をエアシリンダで開け閉めする機構の寸法を出す。

ユーザーの XRD セル（MiniFlex の扉、2026-11-12 の動画）と同じ形：扉は縦の蝶番で
回り、シリンダは扉の上で水平に置かれ、後ろの端が固定の支点で首を振る。ロッドの
先から下りたピンが扉の取付点を押し引きする。上から見た平面の機構として解く
（シリンダが水平でピンが鉛直なら、高さは長さに効かない）。

座標（上から見て、mm）
    蝶番が原点。閉じた扉は蝶番から +x へ延び、扉の外側（開く側）が +y。
    開き角 θ は閉じた位置から +y へ回る向きを正とする。

取付点は扉に沿って蝶番から ``radius_mm``、扉に直角に外側へ ``offset_mm``。

ここで出すのは幾何と静的な力だけ。摩擦の内訳・慣性・速度・クッション・強度は
見ていない。設計の補助であって、機構が動くことの確認ではない。
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Literal

Opening = Literal["extend", "retract"]
"""シリンダが伸びて扉を開けるか（動画の機構）、縮んで開けるか。"""


@dataclass(frozen=True)
class Point:
    x_mm: float
    y_mm: float

    def minus(self, other: Point) -> Point:
        return Point(self.x_mm - other.x_mm, self.y_mm - other.y_mm)

    def length_mm(self) -> float:
        return math.hypot(self.x_mm, self.y_mm)


@dataclass(frozen=True)
class Door:
    radius_mm: float
    """蝶番の軸から取付点までの、扉に沿った距離（回転半径）。"""
    open_deg: float
    """閉じた位置からの開き角。"""
    offset_mm: float = 0.0
    """取付点を扉から外側（開く側）へ出す量。ブラケットの分。"""

    def check(self) -> None:
        if not self.radius_mm > 0:
            raise ValueError("回転半径は 0 より大きくしてください")
        if not 0 < self.open_deg <= 180:
            raise ValueError("開き角は 0 より大きく 180° 以下にしてください")


@dataclass(frozen=True)
class Cylinder:
    """選んだシリンダ。カタログの値を人が入れる（ここに既定値は無い）。"""

    retracted_mm: float
    """縮めたときのピン間（支点の中心からロッド先のピンの中心まで）。"""
    stroke_mm: float

    @property
    def extended_mm(self) -> float:
        return self.retracted_mm + self.stroke_mm

    def check(self) -> None:
        if not self.retracted_mm > 0 or not self.stroke_mm > 0:
            raise ValueError("ピン間とストロークは 0 より大きくしてください")


def attachment(door: Door, angle_deg: float) -> Point:
    """開き角 ``angle_deg`` のときの取付点。"""
    a = math.radians(angle_deg)
    c, s = math.cos(a), math.sin(a)
    r, e = door.radius_mm, door.offset_mm
    return Point(r * c - e * s, r * s + e * c)


@dataclass(frozen=True)
class Sample:
    angle_deg: float
    length_mm: float
    """支点から取付点までの長さ（ピン間）。"""
    arm_mm: float
    """シリンダの力の、蝶番まわりの腕の長さ（符号付き）。dL/dθ（mm/rad）に等しい。
    正なら、伸びる向きの力が扉を開ける向きに回す。"""
    transmission_deg: float
    """シリンダの線と、蝶番から取付点への線とのなす角（90° が最もよい）。"""
    cylinder_deg: float
    """支点から見たシリンダの向き（+x から反時計回り）。"""


@dataclass(frozen=True)
class Analysis:
    door: Door
    pivot: Point
    opening: Opening
    samples: tuple[Sample, ...]

    @property
    def closed_mm(self) -> float:
        return self.samples[0].length_mm

    @property
    def open_mm(self) -> float:
        return self.samples[-1].length_mm

    @property
    def retracted_mm(self) -> float:
        """シリンダが縮んだときのピン間。"""
        return min(self.closed_mm, self.open_mm)

    @property
    def extended_mm(self) -> float:
        return max(self.closed_mm, self.open_mm)

    @property
    def stroke_mm(self) -> float:
        return self.extended_mm - self.retracted_mm

    @property
    def swing_deg(self) -> float:
        """シリンダが支点まわりに首を振る角度（閉から開まで）。"""
        return abs(_wrap_deg(self.samples[-1].cylinder_deg - self.samples[0].cylinder_deg))

    @property
    def rod_end_swing_deg(self) -> float:
        """ロッド先のピンで、扉とシリンダが互いに回る角度（閉から開まで）。"""
        turn = self.samples[-1].angle_deg - self.samples[0].angle_deg
        return abs(turn - _wrap_deg(self.samples[-1].cylinder_deg - self.samples[0].cylinder_deg))

    @property
    def min_transmission_deg(self) -> float:
        return min(s.transmission_deg for s in self.samples)

    @property
    def min_arm_mm(self) -> float:
        """開ける向きに効く腕の長さの最小。0 以下なら死点を越える・逆向きに効く。"""
        sign = 1.0 if self.opening == "extend" else -1.0
        return min(sign * s.arm_mm for s in self.samples)

    @property
    def works(self) -> bool:
        """全範囲でシリンダが一方向に動き、その向きに扉を回せる（死点を通らない）。"""
        return self.min_arm_mm > 0

    @property
    def fits_a_cylinder(self) -> bool:
        """ストロークが縮めたときのピン間に収まる。

        縮めたときのピン間には、少なくともストローク分のロッドが本体に収まっている。
        だからストロークがピン間より長いシリンダは無い。実際のピン間はこれに本体の
        ヘッド・クレビス・ロッド先金具の分が足されて、さらに長い（その分は型番ごとに
        カタログで違うので、ここでは足さない）。これは下限の確かめだけ。
        """
        # 1e-6 mm は計算の丸めの分（ストローク＝ピン間ちょうどの境目を落とさない）。
        return self.stroke_mm <= self.retracted_mm + 1e-6

    @property
    def designable(self) -> bool:
        """扉を回せて、しかもその長さのシリンダがありうる。"""
        return self.works and self.fits_a_cylinder

    def problems(self) -> list[str]:
        out: list[str] = []
        if not self.fits_a_cylinder:
            out.append(
                f"ストローク {self.stroke_mm:.1f} mm が縮めたときのピン間 "
                f"{self.retracted_mm:.1f} mm より長いので、そういうシリンダはありません"
                "（ロッドが縮み切って本体に収まるので、ピン間は少なくともストロークより長い）。"
                "支点を扉の取付点から遠ざけてください。"
            )
        if not self.works:
            what = "伸びる" if self.opening == "extend" else "縮む"
            out.append(
                f"シリンダが{what}向きでは、範囲のどこかで扉を開ける向きに回せません"
                "（死点を通るか、逆向きに効きます）。支点を動かしてください。"
            )
        return out


def analyse(door: Door, pivot: Point, opening: Opening = "extend", steps: int = 180) -> Analysis:
    """閉から開までを ``steps`` 等分して、各角度の長さ・腕・伝達角を出す。"""
    door.check()
    if steps < 1:
        raise ValueError("steps は 1 以上")
    samples: list[Sample] = []
    for i in range(steps + 1):
        angle = door.open_deg * i / steps
        a = attachment(door, angle)
        d = a.minus(pivot)
        length = d.length_mm()
        if length == 0:
            raise ValueError(f"開き角 {angle:.1f}° で取付点が支点に重なります")
        ux, uy = d.x_mm / length, d.y_mm / length
        arm = a.x_mm * uy - a.y_mm * ux
        radius = a.length_mm()
        transmission = math.degrees(math.asin(min(1.0, abs(arm) / radius))) if radius else 0.0
        samples.append(
            Sample(
                angle_deg=angle,
                length_mm=length,
                arm_mm=arm,
                transmission_deg=transmission,
                cylinder_deg=math.degrees(math.atan2(uy, ux)),
            )
        )
    return Analysis(door=door, pivot=pivot, opening=opening, samples=tuple(samples))


def snap(p: Point, pitch_mm: float) -> Point:
    """``p`` を蝶番を原点とする ``pitch_mm`` 間隔の格子の、いちばん近い点に寄せる。"""
    if pitch_mm <= 0:
        raise ValueError("グリッドの間隔は 0 より大きく")
    return Point(round(p.x_mm / pitch_mm) * pitch_mm, round(p.y_mm / pitch_mm) * pitch_mm)


def pivots_for(door: Door, cylinder: Cylinder, opening: Opening = "extend") -> list[Point]:
    """選んだシリンダが、閉で一方の端・開でもう一方の端になる支点の位置。

    閉じた取付点と開いた取付点を中心とする2つの円の交点で、0・1・2 個ある。
    交点にあっても途中で死点を通ることはあるので、``analyse`` で確かめること。
    """
    door.check()
    cylinder.check()
    closed_len, open_len = (
        (cylinder.retracted_mm, cylinder.extended_mm)
        if opening == "extend"
        else (cylinder.extended_mm, cylinder.retracted_mm)
    )
    a0, a1 = attachment(door, 0.0), attachment(door, door.open_deg)
    d = a1.minus(a0).length_mm()
    if d == 0 or d > closed_len + open_len or d < abs(closed_len - open_len):
        return []
    along = (closed_len**2 - open_len**2 + d**2) / (2 * d)
    across_sq = closed_len**2 - along**2
    across = math.sqrt(max(0.0, across_sq))
    ex, ey = (a1.x_mm - a0.x_mm) / d, (a1.y_mm - a0.y_mm) / d
    mx, my = a0.x_mm + along * ex, a0.y_mm + along * ey
    if across == 0:
        return [Point(mx, my)]
    return [Point(mx - across * ey, my + across * ex), Point(mx + across * ey, my - across * ex)]


@dataclass(frozen=True)
class Air:
    """空気圧と、選んだシリンダの径。"""

    pressure_mpa: float
    bore_mm: float
    rod_mm: float

    def check(self) -> None:
        if not self.pressure_mpa > 0:
            raise ValueError("空気圧は 0 より大きくしてください")
        if not self.bore_mm > self.rod_mm >= 0:
            raise ValueError("ボアはロッド径より大きく、ロッド径は 0 以上にしてください")

    @property
    def push_n(self) -> float:
        """伸びる向きの理論推力（圧力×ピストン面積。損失は入れない）。"""
        return self.pressure_mpa * math.pi * self.bore_mm**2 / 4

    @property
    def pull_n(self) -> float:
        """縮む向きの理論引力（ロッドの面積を引く）。"""
        return self.pressure_mpa * math.pi * (self.bore_mm**2 - self.rod_mm**2) / 4


@dataclass(frozen=True)
class Forces:
    torque_nm: float
    peak_n: float
    """扉を回すのに要るシリンダの力の最大（腕が最も短いところ）。"""
    peak_at_deg: float
    open_load_ratio: float
    """開けるときの負荷率：要る力 ÷ 開ける向きの理論力。"""
    close_load_ratio: float


def forces(analysis: Analysis, torque_nm: float, air: Air) -> Forces:
    """蝶番まわりのトルク ``torque_nm`` で扉を回すのに要る力と、負荷率。

    トルクは開けるときも閉めるときも同じとみなす（摩擦が主で、重力は縦の蝶番に
    効かない）。要る力 = トルク ÷ 腕の長さ。死点を通る機構には出さない。
    """
    air.check()
    if not torque_nm >= 0:
        raise ValueError("トルクは 0 以上にしてください")
    if not analysis.works:
        raise ValueError("この支点では扉を回せないので、力は出せません")
    worst = min(analysis.samples, key=lambda s: abs(s.arm_mm))
    peak = torque_nm * 1000 / abs(worst.arm_mm)
    opens, closes = (
        (air.push_n, air.pull_n) if analysis.opening == "extend" else (air.pull_n, air.push_n)
    )
    return Forces(
        torque_nm=torque_nm,
        peak_n=peak,
        peak_at_deg=worst.angle_deg,
        open_load_ratio=peak / opens,
        close_load_ratio=peak / closes,
    )


def _wrap_deg(a: float) -> float:
    return (a + 180.0) % 360.0 - 180.0


@dataclass(frozen=True)
class RetractedOption:
    retracted_mm: float
    pivot: Point
    min_transmission_deg: float


def retracted_options(
    door: Door, stroke_mm: float, opening: Opening = "extend", step_mm: float = 2.0
) -> list[RetractedOption]:
    """ストロークだけ決まっているとき、使える「縮めたときのピン間」を並べる。

    縮めピン間ごとに ``pivots_for`` の支点を試し、死点を通らないもののうち伝達角の
    最小が大きい方を残す。短い方の端は、ストローク S より長く、かつ2つの円が交わる
    限り（取付点の動く距離 d に対して (d − S) / 2）。長い方は回転半径とストロークの
    和の4倍まで見る。実際の縮めピン間は S ＋ 本体の長さ（カタログ）なので、ここで
    出す範囲は幾何の上で使える範囲にすぎない。
    """
    door.check()
    if not stroke_mm > 0 or not step_mm > 0:
        raise ValueError("ストロークと刻みは 0 より大きくしてください")
    travel = attachment(door, door.open_deg).minus(attachment(door, 0.0)).length_mm()
    if stroke_mm > travel:
        return []
    # 縮めたピン間はストロークより長い（ロッドが縮み切って本体に収まる長さ＋本体）。
    low = max((travel - stroke_mm) / 2, stroke_mm)
    high = low + 4 * (door.radius_mm + stroke_mm)
    out: list[RetractedOption] = []
    length = low
    while length <= high:
        best: RetractedOption | None = None
        for p in pivots_for(door, Cylinder(retracted_mm=length, stroke_mm=stroke_mm), opening):
            try:
                a = analyse(door, p, opening, steps=60)
            except ValueError:
                continue
            if a.works and (best is None or a.min_transmission_deg > best.min_transmission_deg):
                best = RetractedOption(length, p, a.min_transmission_deg)
        if best:
            out.append(best)
        length += step_mm
    return out


def suggest_retracted(options: list[RetractedOption]) -> RetractedOption | None:
    """伝達角の最小が最も大きいもの（同じなら短い方）。"""
    if not options:
        return None
    return max(options, key=lambda o: (round(o.min_transmission_deg, 3), -o.retracted_mm))
