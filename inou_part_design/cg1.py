"""SMC CG1 シリーズ（クレビス形＋二山ナックル）を買う前提で、ストロークを決める。

エアシリンダは、ストロークが決まると縮めたときのピン間も決まる（本体の長さ＋ストローク）。
だから支点を置いて出た「閉と開のピン間」から、買えるストロークの範囲が出る。逆に、
カタログの標準ストロークから支点の候補が出る。

前提（ここに書いた寸法はすべて SMC「Air Cylinder: Standard Type CG1 Series」
CG1-Z1_cat_EU.pdf、2021 年版から。https://static.smc.eu/pdf/CG1-Z1_cat_EU.pdf）
    - 取付はクレビス形 C□G1D（ゴムクッション、ロッドはおねじ）。p.11 の Z は、
      クレビスのピン中心からロッド先端（おねじの先）まで、縮め切ったときの長さから
      ストロークを引いたもの。
    - ロッド先は二山ナックル Y-G□（p.13）。L1 はナックルのねじ側の面からピン中心、
      A1 はその面からの寸法。**ロッドのねじが A1 の深さまで入るとみなし**、ロッド先端から
      ナックルのピン中心までを L1 − A1 とする。これは図からの読みで、ねじ込み量
      （ロッドエンドナット）で数 mm 変わる。
    - 標準ストロークと最大製作ストロークは p.4。標準以外も 1 mm 刻みで受注生産。
    - ロッド径は p.6 の基本形の寸法表の D。

この前提は買いやすさのための仮定で、実際に買う型番（エアクッション形など）では寸法が
違う。買う前にその型番のカタログで確かめる。
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Literal

from .door_cylinder import (
    Analysis,
    Cylinder,
    Door,
    Opening,
    Point,
    analyse,
    attachment,
    pivots_for,
)

CATALOGUE = "SMC CG1 シリーズ カタログ（CG1-Z1_cat_EU.pdf）"

# p.4 Standard Strokes。φ20 だけ 200 まで、φ25 以上は 300 まで。最大はどれも 1000。
_STANDARD_20 = (25, 50, 75, 100, 125, 150, 200)
_STANDARD = (25, 50, 75, 100, 125, 150, 200, 250, 300)


@dataclass(frozen=True)
class Cg1:
    """CG1 の1サイズ。クレビス形 C□G1D と二山ナックル Y-G□ の組み合わせ。"""

    bore_mm: int
    rod_mm: float
    """p.6 の D：ロッド径（引く力の計算に使う）。"""
    clevis_z_mm: float
    """p.11：クレビスのピン中心からロッド先端まで（＋ストローク）。"""
    knuckle: str
    knuckle_l1_mm: float
    """p.13：ナックルのねじ側の面からピン中心まで。"""
    knuckle_a1_mm: float
    """p.13：ナックルのねじ側の面からの A1。ロッドのねじがここまで入るとみなす。"""
    standard_strokes_mm: tuple[int, ...]
    max_stroke_mm: int = 1000

    @property
    def body_mm(self) -> float:
        """縮めたときのピン間からストロークを引いた分（本体・クレビス・ナックルの分）。"""
        return self.clevis_z_mm + self.knuckle_l1_mm - self.knuckle_a1_mm

    def retracted_mm(self, stroke_mm: float) -> float:
        return self.body_mm + stroke_mm

    def cylinder(self, stroke_mm: float) -> Cylinder:
        return Cylinder(retracted_mm=self.retracted_mm(stroke_mm), stroke_mm=stroke_mm)

    @property
    def name(self) -> str:
        return f"CG1 φ{self.bore_mm}（CG1D＋{self.knuckle}）"


CG1 = {
    20: Cg1(20, 8, 118, "Y-G02", 25, 8.5, _STANDARD_20),
    25: Cg1(25, 10, 125, "Y-G03", 30, 10.5, _STANDARD),
    32: Cg1(32, 12, 131, "Y-G03", 30, 10.5, _STANDARD),
    40: Cg1(40, 16, 150, "Y-G04", 30, 16, _STANDARD),
    50: Cg1(50, 20, 173, "Y-G05", 40, 20, _STANDARD),
    63: Cg1(63, 20, 178, "Y-G05", 40, 20, _STANDARD),
}


# ロッド先のナックルのねじ込み量で、縮めたときのピン間（本体の分）を前後に変えられる量。
# 2026-11-13 にユーザーが「5 mm くらいは許容」と決めた値で、カタログの値ではない。
# 実物のロッドのねじの長さ・ナットの厚みで確かめる。
ADJUST_MM = 5.0


@dataclass(frozen=True)
class StrokeRange:
    """ある支点に付けられる CG1 のストロークの範囲。

    閉と開のピン間を短い方 ``short``・長い方 ``long`` とすると、ストローク s の
    シリンダは ``body + s`` から ``body + 2s`` まで伸び縮みするので、
    ``body + s <= short`` かつ ``body + 2s >= long``、つまり
    ``(long - body) / 2 <= s <= short - body`` なら付く。
    下限では長い端が、上限では短い端がストロークの端になる。

    ナックルのねじ込みで本体の分を d（|d| <= ``ADJUST_MM``）変えられるとして、
    ``body + d`` で上の式を満たす d があれば、そのストロークも付くとする。
    """

    cylinder: Cg1
    short_mm: float
    """ピン間の短い方（閉と開のうち）。"""
    long_mm: float
    need_mm: float
    """開けるのに要るストローク（閉と開のピン間の差）。"""
    shortest_mm: float
    """調整なしで付く最短のストローク（長い端がストロークの端）。"""
    longest_mm: float
    """調整なしで付く最長のストローク（短い端がストロークの端）。"""
    open_at_end_mm: float
    """開いたときにストロークの端（伸び切り・縮み切り）になるストローク。"""
    closed_at_end_mm: float
    adjust_mm: float = ADJUST_MM

    def adjustment(self, stroke_mm: float) -> float | None:
        """ストローク ``stroke_mm`` を付けるのに要る、本体の分の変え方（mm）。

        正ならねじ込みを浅く（ピン間を長く）、負なら深く。0 に最も近い値。付かなければ None。
        """
        body = self.cylinder.body_mm
        low = max(-self.adjust_mm, self.long_mm - body - 2 * stroke_mm)
        high = min(self.adjust_mm, self.short_mm - body - stroke_mm)
        if stroke_mm > self.cylinder.max_stroke_mm or low > high + 1e-6:
            return None
        return min(max(0.0, low), high)

    def bounds(self) -> tuple[float, float]:
        """ねじ込みの調整を入れて付くストロークの下限・上限。"""
        body = self.cylinder.body_mm
        low = max(self.need_mm, (self.long_mm - body - self.adjust_mm) / 2)
        high = min(self.short_mm - body + self.adjust_mm, float(self.cylinder.max_stroke_mm))
        return low, high

    @property
    def fits(self) -> bool:
        low, high = self.bounds()
        return low <= high + 1e-6 and high > 0

    @property
    def fits_without_adjusting(self) -> bool:
        return self.shortest_mm <= self.longest_mm + 1e-6 and self.longest_mm > 0

    def usage(self, stroke_mm: float) -> float:
        """ストローク使用率（開けるのに要るストローク ÷ シリンダのストローク）。"""
        return self.need_mm / stroke_mm

    def standard_strokes(self) -> list[int]:
        return [s for s in self.cylinder.standard_strokes_mm if self.adjustment(s) is not None]

    def pick(self) -> tuple[float, bool]:
        """買うストロークと、それが標準ストロークか。

        付く標準ストロークがあれば、開いたときにストロークの端になる長さに最も近いもの。
        無ければ、その長さを 1 mm に丸め、付く範囲に収めて受注生産とする。
        """
        standard = self.standard_strokes()
        if standard:
            return float(min(standard, key=lambda s: abs(s - self.open_at_end_mm))), True
        low, high = self.bounds()
        stroke = float(round(self.open_at_end_mm))
        stroke = min(max(stroke, float(math.ceil(low - 1e-6))), float(math.floor(high + 1e-6)))
        return stroke, False


def stroke_range(a: Analysis, cylinder: Cg1) -> StrokeRange:
    short, long = a.retracted_mm, a.extended_mm
    short_end = short - cylinder.body_mm  # 短い方でストロークの端
    long_end = (long - cylinder.body_mm) / 2  # 長い方でストロークの端
    open_end, closed_end = (long_end, short_end) if a.opening == "extend" else (short_end, long_end)
    return StrokeRange(
        cylinder=cylinder,
        short_mm=short,
        long_mm=long,
        need_mm=a.stroke_mm,
        shortest_mm=long_end,
        longest_mm=min(short_end, float(cylinder.max_stroke_mm)),
        open_at_end_mm=open_end,
        closed_at_end_mm=closed_end,
    )


LayoutKind = Literal["best", "possible"]


@dataclass(frozen=True)
class Layout:
    """標準ストロークのシリンダの置き方の候補。"""

    kind: LayoutKind
    """best：開いたときにストロークの端（全開＝伸び切り・縮み切り）。
    possible：閉じたときにストロークの端で、開くのはストロークの途中。"""
    stroke_mm: int
    standard: bool
    """カタログの標準ストロークか（でなければ受注生産）。"""
    usage: float
    analysis: Analysis

    @property
    def pivot(self) -> Point:
        return self.analysis.pivot


def candidate_strokes_mm(door: Door, cylinder: Cg1) -> list[int]:
    """候補に使うストローク：標準ストロークと、その上を 50 mm 刻みで受注生産の分。

    取付点が閉から開まで動く距離（弦）より長いストロークは要らないので、弦の 1.5 倍
    （使用率 70% でも弦の分が出る長さ）まで。50 mm 刻みは候補を絞るための選び方で、
    受注生産は 1 mm 刻みでできる（カタログ p.4）。
    """
    chord = attachment(door, door.open_deg).minus(attachment(door, 0.0)).length_mm()
    top = min(cylinder.max_stroke_mm, math.ceil(chord * 1.5 / 50) * 50)
    standard = list(cylinder.standard_strokes_mm)
    extra = range((standard[-1] // 50 + 1) * 50, top + 1, 50)
    return standard + list(extra)


def layouts(
    door: Door,
    opening: Opening,
    cylinder: Cg1,
    usages: tuple[float, ...] = (1.0, 0.9, 0.8, 0.7),
) -> list[Layout]:
    """ストロークと使用率ごとに支点を出し、設計できるものを良い順に並べる。

    best（全開でストロークの端）を先に、その中は伝達角の最小が大きい順。
    """
    found: list[Layout] = []
    for stroke in candidate_strokes_mm(door, cylinder):
        standard = stroke in cylinder.standard_strokes_mm
        for usage in usages:
            need = usage * stroke
            kinds: list[LayoutKind] = ["best"] if usage >= 1.0 else ["best", "possible"]
            for kind in kinds:
                # ピン間の短い方（縮め側）の長さ。全開か全閉のどちらかがストロークの端。
                at_end_short = (kind == "best") == (opening == "retract")
                if at_end_short:
                    short = cylinder.retracted_mm(stroke)
                else:
                    short = cylinder.body_mm + 2 * stroke - need
                for p in pivots_for(door, Cylinder(retracted_mm=short, stroke_mm=need), opening):
                    a = analyse(door, p, opening)
                    if a.designable:
                        found.append(Layout(kind, stroke, standard, usage, a))
    found.sort(key=_rank)
    return found


# 伝達角の目安。これ以上なら「力が無理なく伝わる」とみなして短いストロークを先に出す。
# 30° は GUI の注意書きと同じ目安で、根拠のある閾値ではない。
GOOD_TRANSMISSION_DEG = 30.0


def _rank(lay: Layout) -> tuple[bool, bool, float]:
    """best を先に。その中で伝達角が目安以上なら短いストロークから（小さく安い）、
    目安を下回るものは後ろに伝達角の大きい順。"""
    good = lay.analysis.min_transmission_deg >= GOOD_TRANSMISSION_DEG
    return (
        lay.kind != "best",
        not good,
        lay.stroke_mm if good else -lay.analysis.min_transmission_deg,
    )
