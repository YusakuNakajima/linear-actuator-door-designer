"""扉シリンダ設計の GUI（tkinter）。

    inou-door-cylinder
    python -m inou_part_design.door_cylinder_gui

扉の回転半径と開き角を入れ、支点の位置を入れる（図の上でドラッグしてもよい）か、
選んだシリンダのピン間とストロークから支点を決める。上から見た図と、要るピン間・
ストローク・首振り角・伝達角・力を出す。
"""

from __future__ import annotations

import math
import tkinter as tk
from collections.abc import Callable
from tkinter import ttk
from typing import Literal

from .cg1 import ADJUST_MM, CATALOGUE, CG1, Cg1, Layout, StrokeRange, layouts, stroke_range
from .door_cylinder import (
    Air,
    Analysis,
    Cylinder,
    Door,
    Opening,
    Point,
    analyse,
    attachment,
    forces,
    pivots_for,
    snap,
)

# 最初に入っている値は図を出すための例で、実測でも推奨でもない。
EXAMPLE = {
    "radius": "300",
    "offset": "0",
    "open": "90",
    "px": "500",
    "py": "-550",
    # グリッドの間隔は選びやすさのための画面の設定で、設計の値ではない。
    "grid": "50",
}

# ホイール1目盛り（Windows・Linux のマウス、delta は 120 の倍数）で何倍にするか。
WHEEL_NOTCH_ZOOM = 1.2
# Mac（aqua）のトラックパッドとマウスは細かい delta を何回も送る。1単位あたりの倍率。
AQUA_UNIT_ZOOM = 1.02
# 1回のイベントで変える倍率の上限（トラックパッドの勢いで飛ばないように）。
MAX_EVENT_ZOOM = 1.25


def wheel_zoom_factor(delta: int, windowing: str) -> float:
    """``<MouseWheel>`` の ``delta`` から拡大の倍率を出す。上へ（正）で拡大。

    Windows と Tk 9 の X11 は1目盛り 120。Mac の Tk 8.6 は2本指スクロールで小さな
    delta を連続で送るので、そのまま1目盛りとすると一気に拡大してしまう。
    """
    if windowing == "aqua" and abs(delta) < 120:
        factor = AQUA_UNIT_ZOOM**delta
    else:
        factor = WHEEL_NOTCH_ZOOM ** (delta / 120)
    return min(MAX_EVENT_ZOOM, max(1 / MAX_EVENT_ZOOM, factor))


# Tk 9 のトラックパッド（<TouchpadScroll>）で、縦に 1 px 動かすごとの倍率。
TOUCHPAD_PX_ZOOM = 1.01


def touchpad_deltas_px(delta: int) -> tuple[int, int]:
    """``<TouchpadScroll>`` の ``%D`` を横・縦の量（px）に分ける。

    Tk 9 は横を上位 16 bit、縦を下位 16 bit（符号付き）に詰めて送る。Tk の
    ``tk::PreciseScrollDeltas`` と同じ分け方（TIP 684）。
    """
    dx = delta >> 16
    low = delta & 0xFFFF
    dy = low if low < 0x8000 else low - 0x10000
    return dx, dy


def touchpad_zoom_factor(dy_px: int) -> float:
    """トラックパッドの縦の量から拡大の倍率を出す。上へ（正）で拡大。"""
    factor = TOUCHPAD_PX_ZOOM**dy_px
    return min(MAX_EVENT_ZOOM, max(1 / MAX_EVENT_ZOOM, factor))


# 図に描くグリッドの点の数の上限。これより多いと描かない（間隔を広げてもらう）。
MAX_GRID_POINTS = 1600

# MiniFlex600 のドア開けの例（ユーザーのセル）。
# シリンダ：CDG1CA32-350Z1-M9BWL（「XRD ドア開閉 物品要件リスト」2026-11-10 のユーザーの
#   文書）。内径 32 mm、ストローク 350 mm、1山クレビス形。縮めたときのピン間とロッド径は
#   その文書に無いので、SMC のカタログか実物から入れる。
# 扉：幅（蝶番から先端まで）395 mm、ロッド先のピンは先端から 20 mm 内側
#   （2026-11-13 にユーザーがチャットで）。回転半径はその差の 375 mm。
#   開き角とオフセットは聞いていないので、入っている値のままにする。
MINIFLEX600_DOOR_WIDTH_MM = 395.0
MINIFLEX600_PIN_FROM_EDGE_MM = 20.0
MINIFLEX600_EXAMPLE = {
    "radius": f"{MINIFLEX600_DOOR_WIDTH_MM - MINIFLEX600_PIN_FROM_EDGE_MM:g}",
    "stroke": "350",
}
MINIFLEX600_BORE_MM = 32

# 前提のシリンダの内径の初めの値。ユーザーが前に選んだ φ32（上の物品リスト）に合わせる。
DEFAULT_BORE_MM = MINIFLEX600_BORE_MM

CANDIDATES_HELP = (
    "最有力＝全開でストロークの端。可能＝全閉でストロークの端、全開は途中（残りが余力）。"
    "標準と、その上を 50 mm 刻みの受注生産。伝達角 30°（目安）以上で短い順。"
    "行を選ぶとその支点にします。"
)

CG1_ASSUMPTION = (
    "前提：買いやすい SMC CG1（クレビス形 CG1D、ロッド先は二山ナックル Y-G□）を使うとして、"
    "縮めたときのピン間 ＝ 本体の分 ＋ ストローク で決めています（{name}：本体の分 "
    "{body:g} mm ＝ クレビスのピン中心からロッド先端 {z:g} ＋ ナックル {l1:g} − ねじ込み "
    "{a1:g}。" + CATALOGUE + " p.11・p.13 から。ねじ込み量は図からの読みで、ロッドエンド"
    "ナットで数 mm 変わります）。ねじ込みで本体の分を ±{adj:g} mm は調整できるとして、"
    "付くかどうかと標準ストロークかを判定しています（2026-11-13 に決めた許容で、"
    "カタログの値ではありません）。実際に買う型番が違えば寸法も違うので、そのカタログで"
    "確かめてください。"
)

Anchor = Literal["nw", "n", "ne", "w", "center", "e", "sw", "s", "se"]

PLAN_W, PLAN_H = 620, 540
LEGEND_PX = 104  # 図の上に凡例を置く高さ
PLOT_W, PLOT_H = 620, 120

DISCLAIMER = (
    "設計の補助です。平面のピン機構として幾何と静的な力だけを出しています。"
    "摩擦の内訳・慣性・速度・強度・ナックルのガタは見ていません。現物で確かめてください。"
)


def _number(text: str, what: str) -> float:
    try:
        value = float(text)
    except ValueError:
        raise ValueError(f"{what} が数字ではありません") from None
    if not math.isfinite(value):
        raise ValueError(f"{what} が有限の数ではありません")
    return value


def _optional(text: str, what: str) -> float | None:
    return None if not text.strip() else _number(text, what)


class App:
    def __init__(self, root: tk.Tk) -> None:
        self.root = root
        root.title("扉シリンダ設計 — inou-part-design")
        self.vars: dict[str, tk.StringVar] = {}
        self.opening = tk.StringVar(value="extend")
        self.mode = tk.StringVar(value="pivot")
        self.solution = tk.IntVar(value=0)
        self.angle = tk.DoubleVar(value=0.0)
        self.analysis: Analysis | None = None
        self.cg1_retracted: float | None = None  # 縮めピン間を CG1 から出したとき
        self.bore = tk.StringVar(value=str(DEFAULT_BORE_MM))
        self.range: StrokeRange | None = None
        self.buyable = False
        self._layouts_key: object = None
        self._layouts: list[Layout] = []
        self.problem: str | None = None  # 設計できないときの見出し
        self.problem_reason: str | None = None  # その理由（図の下に出す）
        self._view: tuple[float, float, float] | None = None  # scale, cx, cy
        self._dragging = False
        self.snap = tk.BooleanVar(value=True)
        # グリッドの点ごとの「設計できるか」。扉・向き・間隔が変わるまで使い回す
        # （図を動かすたびに解き直さない）。
        self._grid_cache: tuple[object, dict[tuple[int, int], bool]] | None = None
        # 図を手で動かした・拡大したら、入力を変えても勝手に合わせ直さない。
        self._manual_view = False
        self._pan_from: tuple[float, float] | None = None

        form = ttk.Frame(root, padding=8)
        form.grid(row=0, column=0, sticky="ns")
        right = ttk.Frame(root, padding=8)
        right.grid(row=0, column=1, sticky="nsew")
        root.columnconfigure(1, weight=1)
        root.rowconfigure(0, weight=1)

        row = 0

        def heading(text: str) -> None:
            nonlocal row
            ttk.Label(form, text=text, font=("", 10, "bold")).grid(
                row=row, column=0, columnspan=3, sticky="w", pady=(8, 2)
            )
            row += 1

        def entry(key: str, label: str, unit: str, value: str = "") -> None:
            nonlocal row
            var = tk.StringVar(value=value)
            var.trace_add("write", lambda *_: self.update())
            self.vars[key] = var
            ttk.Label(form, text=label).grid(row=row, column=0, sticky="w")
            ttk.Entry(form, textvariable=var, width=10).grid(row=row, column=1)
            ttk.Label(form, text=unit).grid(row=row, column=2, sticky="w")
            row += 1

        def radio(var: tk.Variable, value: str | int, label: str) -> None:
            nonlocal row
            ttk.Radiobutton(form, text=label, variable=var, value=value, command=self.update).grid(
                row=row, column=0, columnspan=3, sticky="w"
            )
            row += 1

        heading("扉（上から見て、蝶番が原点）")
        entry("radius", "回転半径", "mm", EXAMPLE["radius"])
        entry("offset", "取付の外側オフセット", "mm", EXAMPLE["offset"])
        entry("open", "開き角", "°", EXAMPLE["open"])
        ttk.Label(
            form, text="初めの値は図を出すための例です（実測ではない）", foreground="#777"
        ).grid(row=row, column=0, columnspan=3, sticky="w")
        row += 1

        heading("シリンダの動き")
        radio(self.opening, "extend", "伸びて開く")
        radio(self.opening, "retract", "縮んで開く")

        heading("前提のシリンダ（買いやすい SMC CG1 とする）")
        bore_row = ttk.Frame(form)
        bore_row.grid(row=row, column=0, columnspan=3, sticky="w")
        row += 1
        ttk.Label(bore_row, text="内径 φ").pack(side="left")
        bore_box = ttk.Combobox(
            bore_row,
            textvariable=self.bore,
            values=[str(b) for b in CG1],
            width=5,
            state="readonly",
        )
        bore_box.pack(side="left")
        bore_box.bind("<<ComboboxSelected>>", lambda _: self.update())
        ttk.Label(bore_row, text="mm").pack(side="left")
        self.cg1_note = ttk.Label(form, text="", foreground="#777")
        self.cg1_note.grid(row=row, column=0, columnspan=3, sticky="w")
        row += 1

        heading("支点の決め方")
        radio(self.mode, "pivot", "支点の位置を入れる（図でドラッグも可）")
        entry("px", "支点 x", "mm", EXAMPLE["px"])
        entry("py", "支点 y", "mm", EXAMPLE["py"])
        ttk.Checkbutton(
            form,
            text="ドラッグをグリッドに合わせる（外すとフリー）",
            variable=self.snap,
            command=self.update,
        ).grid(row=row, column=0, columnspan=3, sticky="w")
        row += 1
        entry("grid", "グリッドの間隔", "mm", EXAMPLE["grid"])
        ttk.Label(
            form,
            text="グリッドの点：緑＝設計できる支点、灰＝できない",
            foreground="#777",
        ).grid(row=row, column=0, columnspan=3, sticky="w")
        row += 1
        radio(self.mode, "cylinder", "選んだシリンダから決める")
        entry("retracted", "縮めたときのピン間", "mm")
        ttk.Label(form, text="（空欄なら CG1 の 本体の分＋ストローク）", foreground="#777").grid(
            row=row, column=0, columnspan=3, sticky="w"
        )
        row += 1
        entry("stroke", "ストローク", "mm")
        sol = ttk.Frame(form)
        sol.grid(row=row, column=0, columnspan=3, sticky="w")
        row += 1
        ttk.Label(sol, text="解：").pack(side="left")
        for i in (0, 1):
            ttk.Radiobutton(
                sol, text=f"{i + 1}", variable=self.solution, value=i, command=self.update
            ).pack(side="left")

        heading("力（空欄なら出さない）")
        entry("torque", "扉を回すトルク", "N·m")
        entry("pressure", "空気圧", "MPa")
        ttk.Label(
            form,
            text="トルク ＝ 扉を押して動かす力 × 蝶番からの距離\n（プッシュプルゲージで測る）\n"
            "ボアとロッド径は前提のシリンダ（CG1）のもの",
            foreground="#777",
        ).grid(row=row, column=0, columnspan=3, sticky="w")
        row += 1

        ttk.Button(
            form, text="MiniFlex600 のドア開けの例を入れる", command=self.miniflex600_example
        ).grid(row=row, column=0, columnspan=3, sticky="we", pady=(10, 0))
        row += 1
        ttk.Label(
            form,
            text="扉の幅 395 mm、ピンは先端から 20 mm（r = 375）\n"
            "シリンダ CDG1CA32-350Z1（φ32、ストローク 350）",
            foreground="#777",
        ).grid(row=row, column=0, columnspan=3, sticky="w")
        row += 1

        self.plan = tk.Canvas(right, width=PLAN_W, height=PLAN_H, background="white")
        self.plan.grid(row=0, column=0, sticky="nsew")
        self.plan.bind("<Configure>", self._resized)
        self.plan.bind("<ButtonPress-1>", self._press)
        self.plan.bind("<B1-Motion>", self._drag)
        self.plan.bind("<ButtonRelease-1>", self._release)
        # 図を動かす：右か中ボタンでドラッグ。拡大縮小：ホイール。
        for button in (2, 3):
            self.plan.bind(f"<ButtonPress-{button}>", self._pan_start)
            self.plan.bind(f"<B{button}-Motion>", self._pan)
            self.plan.bind(f"<ButtonRelease-{button}>", self._pan_end)
        # Shift＋左ドラッグでも動かす（Mac のトラックパッドでは右ドラッグがしにくい）。
        self.plan.bind("<Shift-ButtonPress-1>", self._pan_start)
        self.plan.bind("<Shift-B1-Motion>", self._pan)
        self.plan.bind("<MouseWheel>", self._wheel)  # Windows・macOS・Tk 9 の X11
        # 横のスクロール（Mac は Shift 付きで届く）では拡大しない。
        self.plan.bind("<Shift-MouseWheel>", lambda e: "break")
        if tk.TkVersion >= 9.0:
            # Tk 9 の Mac では、トラックパッドの2本指スクロールは <MouseWheel> でなく
            # <TouchpadScroll> で届く（Tk 8.6 にはこのイベントが無いので結ばない）。
            self.plan.bind("<TouchpadScroll>", self._touchpad)
        self.plan.bind("<Button-4>", lambda e: self._zoom(e.x, e.y, WHEEL_NOTCH_ZOOM))  # X11
        self.plan.bind("<Button-5>", lambda e: self._zoom(e.x, e.y, 1 / WHEEL_NOTCH_ZOOM))
        self.slider = ttk.Scale(
            right, from_=0, to=90, variable=self.angle, command=lambda _: self.draw()
        )
        self.slider.grid(row=1, column=0, sticky="we")
        self.angle_label = ttk.Label(right, text="")
        self.angle_label.grid(row=2, column=0, sticky="w")
        # 操作の説明は図の右上に書く（ここに置くと開き角の表示と重なる）。
        buttons = ttk.Frame(right)
        buttons.grid(row=2, column=0, sticky="e")
        # 計算の詳細（結果の全文・配置の候補）は確かめ用なので、初めは閉じておく。
        # 買うシリンダと設計できない理由は図の上に出るので、閉じていても分かる。
        self.details_button = ttk.Button(
            buttons, text="計算の詳細を開く", command=self.toggle_details
        )
        self.details_button.pack(side="left", padx=(0, 6))
        ttk.Button(buttons, text="全体を表示", command=self.fit_all).pack(side="left")
        self.plot = tk.Canvas(right, width=PLOT_W, height=PLOT_H, background="white")
        self.plot.grid(row=3, column=0, sticky="we", pady=(6, 0))
        tabs = ttk.Notebook(right)
        tabs.grid(row=4, column=0, sticky="nsew", pady=(6, 0))
        tabs.grid_remove()
        self.details_open = False
        self.result = tk.Text(tabs, width=80, height=11, wrap="word")
        tabs.add(self.result, text="結果")
        pick = ttk.Frame(tabs)
        tabs.add(pick, text="配置の候補（CG1）")
        self.tabs = tabs
        columns = ("kind", "stroke", "std", "usage", "x", "y", "trans", "swing")
        heads = ("区分", "ストローク", "", "使用率", "支点 x", "支点 y", "伝達角の最小", "首振り")
        widths = (70, 70, 60, 55, 65, 65, 90, 55)
        self.candidates = ttk.Treeview(pick, columns=columns, show="headings", height=7)
        for col, head, w in zip(columns, heads, widths, strict=True):
            self.candidates.heading(col, text=head)
            self.candidates.column(col, width=w, anchor="e" if col not in ("kind", "std") else "w")
        bar = ttk.Scrollbar(pick, orient="vertical", command=self.candidates.yview)
        self.candidates.configure(yscrollcommand=bar.set)
        self.candidates.grid(row=0, column=0, sticky="nsew")
        bar.grid(row=0, column=1, sticky="ns")
        self.candidates_note = ttk.Label(
            pick, text=CANDIDATES_HELP, foreground="#777", wraplength=600
        )
        self.candidates_note.grid(row=1, column=0, columnspan=2, sticky="w")
        pick.rowconfigure(0, weight=1)
        pick.columnconfigure(0, weight=1)
        self.candidates.bind("<<TreeviewSelect>>", self._choose_candidate)
        right.rowconfigure(0, weight=1)
        right.columnconfigure(0, weight=1)

        self.update()

    # ---- inputs ---------------------------------------------------------------

    def text(self, key: str) -> str:
        return self.vars[key].get()

    def cg1(self) -> Cg1:
        return CG1[int(self.bore.get())]

    def miniflex600_example(self) -> None:
        self.bore.set(str(MINIFLEX600_BORE_MM))
        for key, value in MINIFLEX600_EXAMPLE.items():
            self.vars[key].set(value)
        self.mode.set("cylinder")
        self.update()

    def grid_pitch_mm(self) -> float | None:
        """グリッドに合わせるときの間隔。合わせない・空欄・不正なら None。"""
        if not self.snap.get():
            return None
        try:
            pitch = float(self.text("grid"))
        except ValueError:
            return None
        return pitch if pitch > 0 else None

    def door(self) -> Door:
        return Door(
            radius_mm=_number(self.text("radius"), "回転半径"),
            open_deg=_number(self.text("open"), "開き角"),
            offset_mm=_number(self.text("offset") or "0", "オフセット"),
        )

    def pivot(self, door: Door, opening: Opening) -> tuple[Point, list[str]]:
        notes: list[str] = []
        if self.mode.get() == "pivot":
            return Point(
                _number(self.text("px"), "支点 x"), _number(self.text("py"), "支点 y")
            ), notes
        stroke = _number(self.text("stroke"), "ストローク")
        travel = attachment(door, door.open_deg).minus(attachment(door, 0.0)).length_mm()
        if self.text("retracted").strip():
            retracted = _number(self.text("retracted"), "縮めたときのピン間")
        else:
            # 縮めピン間はストロークで決まる（前提の CG1 の本体の分＋ストローク）。
            retracted = self.cg1().retracted_mm(stroke)
            self.cg1_retracted = retracted
            notes.append(
                f"縮めたときのピン間は空欄なので、{self.cg1().name} の "
                f"本体の分 {self.cg1().body_mm:g} ＋ ストローク {stroke:g} ＝ {retracted:g} mm"
                " としています。"
            )
        cyl = Cylinder(retracted_mm=retracted, stroke_mm=stroke)
        if cyl.stroke_mm > cyl.retracted_mm:
            raise ValueError(
                f"ストローク {cyl.stroke_mm:g} mm が縮めたときのピン間 {cyl.retracted_mm:g} mm "
                "より長いシリンダはありません（ロッドが縮み切って本体に収まるので）。"
                "ピン間かストロークを見直してください。"
            )
        found = pivots_for(door, cyl, opening)
        if not found:
            raise ValueError(
                "このシリンダでは、閉と開の取付点にちょうど届く支点がありません"
                f"（ストロークが取付点の動く距離 {travel:.1f} mm より長い、"
                "またはピン間が短すぎる）。"
            )
        works = [self._buyable(analyse(door, p, opening)) for p in found]
        notes.append(
            "支点の解："
            + "、".join(
                f"{i + 1} = ({p.x_mm:.1f}, {p.y_mm:.1f}) {'使える' if ok else '死点を通る'}"
                for i, (p, ok) in enumerate(zip(found, works, strict=True))
            )
        )
        pick = min(self.solution.get(), len(found) - 1)
        return found[pick], notes

    # ---- update -----------------------------------------------------------------

    def update(self) -> None:
        lines: list[str] = []
        self.problem = None
        self.problem_reason = None
        self.analysis = None
        self.range = None
        self.buyable = False
        self.cg1_retracted = None
        cyl = self.cg1()
        self.cg1_note.configure(
            text=f"{cyl.name}\n縮めピン間 ≒ {cyl.body_mm:g} ＋ ストローク（推定）"
        )
        try:
            door = self.door()
            opening: Opening = "extend" if self.opening.get() == "extend" else "retract"
            self.refresh_candidates(door, opening)
            pivot, notes = self.pivot(door, opening)
            a = analyse(door, pivot, opening)
            self.analysis = a
            r = self.range = stroke_range(a, cyl)
            self.buyable = self._buyable(a)
            if not a.designable:
                self.problem = "この支点では設計できません"
                self.problem_reason = a.problems()[0] if a.problems() else None
                lines.append(f"■ {self.problem}")
                lines += [f"・{t}" for t in a.problems()]
                lines.append("")
            elif not r.fits:
                self.problem = f"この支点には {cyl.name} が付きません"
                self.problem_reason = self._why_not_fits(r)
                lines += [f"■ {self.problem}", f"・{self.problem_reason}", ""]
            else:
                stroke, standard = r.pick()
                lines += [
                    f"■ 買うシリンダ：{cyl.name} ストローク {stroke:g} mm"
                    f"（{'標準' if standard else '受注生産'}）、"
                    f"ストローク使用率 {r.usage(stroke):.0%}",
                    "",
                ]
            lines += notes
            lines += self.describe(a)
        except ValueError as e:
            self.problem = "設計できません"
            self.problem_reason = f"入力を確かめてください：{e}"
            lines.append(f"■ {self.problem}。{self.problem_reason}")
        lines += [
            "",
            CG1_ASSUMPTION.format(
                name=cyl.name,
                body=cyl.body_mm,
                z=cyl.clevis_z_mm,
                l1=cyl.knuckle_l1_mm,
                a1=cyl.knuckle_a1_mm,
                adj=ADJUST_MM,
            ),
            "",
            DISCLAIMER,
        ]
        self.result.configure(state="normal")
        self.result.delete("1.0", "end")
        self.result.insert("1.0", "\n".join(lines))
        self.result.configure(state="disabled")
        self.result.tag_configure("problem", foreground="#d33", font=("", 10, "bold"))
        self.result.tag_configure("buy", foreground="#b35c00", font=("", 11, "bold"))
        self.result.tag_add("problem" if self.problem else "buy", "1.0", "1.end")
        if self.analysis:
            self.slider.configure(to=self.analysis.door.open_deg)
            if self.angle.get() > self.analysis.door.open_deg:
                self.angle.set(self.analysis.door.open_deg)
        if not self._dragging and not self._manual_view:
            self._view = None
        self.draw()

    def describe(self, a: Analysis) -> list[str]:
        worst_t = min(a.samples, key=lambda s: s.transmission_deg)
        out = [
            f"支点 ({a.pivot.x_mm:.1f}, {a.pivot.y_mm:.1f}) mm",
            f"ピン間：閉 {a.closed_mm:.1f} mm ／ 開 {a.open_mm:.1f} mm",
            f"→ 開けるのに要るストローク {a.stroke_mm:.1f} mm（ピン間の差）",
            f"シリンダの首振り角 {a.swing_deg:.1f}°、"
            f"ロッド先のピンの回り角 {a.rod_end_swing_deg:.1f}°"
            "（クレビス・ナックルの許容角と比べる）",
            f"最小の伝達角 {a.min_transmission_deg:.1f}°（開き角 {worst_t.angle_deg:.1f}°）、"
            f"開ける向きの腕の最小 {a.min_arm_mm:.1f} mm",
        ]
        if a.designable and a.min_transmission_deg < 30:
            out.append(
                "伝達角が 30° を下回るところがあります。そこで要る力が大きくなります"
                "（30° は目安で、根拠のある閾値ではありません）。"
            )
        out += self.describe_stroke(a)
        out += self.describe_forces(a)
        d = a.door
        given = (
            f"入れた値：回転半径 r {d.radius_mm:g} mm、オフセット e {d.offset_mm:g} mm、"
            f"開き角 θ {d.open_deg:g}°、"
        )
        if self.mode.get() == "cylinder":
            given += (
                f"縮めたときのピン間 {self._retracted_text()} mm、"
                f"ストローク {self.text('stroke')} mm"
            )
        else:
            given += f"支点 ({a.pivot.x_mm:g}, {a.pivot.y_mm:g}) mm"
        out += ["", given]
        return out

    def describe_stroke(self, a: Analysis) -> list[str]:
        """ピン間 L に付く CG1 のストロークと、使用率。"""
        r = self.range
        if r is None:
            return []
        cyl = r.cylinder
        low, high = r.bounds()
        open_end = "伸び切り" if a.opening == "extend" else "縮み切り"
        closed_end = "縮み切り" if a.opening == "extend" else "伸び切り"
        out = [
            "",
            f"ピン間 L に付く {cyl.name} のストローク："
            f"{low:.1f}〜{high:.1f} mm（ねじ込みの調整 ±{ADJUST_MM:g} mm 込み）",
            (
                f"   調整なしなら {r.shortest_mm:.1f}〜{r.longest_mm:.1f} mm"
                if r.fits_without_adjusting
                else "   調整なしでは付きません"
            )
            + f"（全開で{open_end}になるのは {r.open_at_end_mm:.1f} mm、"
            f"全閉で{closed_end}になるのは {r.closed_at_end_mm:.1f} mm。"
            "あいだの長さは両端とも行き切らない）",
        ]
        if not r.fits:
            return out + [f"付きません：{self._why_not_fits(r)}"]
        stroke, standard = r.pick()
        spare = stroke - r.need_mm
        out.append(
            f"買うストローク {stroke:g} mm（{'標準' if standard else '受注生産、1 mm 刻み'}）"
            f"→ ストローク使用率 {r.usage(stroke):.0%}、余り {spare:.1f} mm"
        )
        adjust = r.adjustment(stroke) or 0.0
        if abs(adjust) >= 0.05:
            out.append(f"   {self._adjust_text(adjust)}（±{ADJUST_MM:g} mm の調整の範囲）")
        if not standard:
            near = ", ".join(str(s) for s in cyl.standard_strokes_mm)
            out.append(
                f"   この L には標準ストローク（{near} mm）が付きません。標準にしたければ"
                "「配置の候補」から選ぶか、支点を動かしてください。"
            )
        if spare > 1:
            out.append(
                "   余りの分は、全開か全閉の手前でシリンダが止まらず扉に当たって止まるので、"
                "扉側にストッパーが要ります。"
            )
        return out

    @staticmethod
    def _adjust_text(adjust_mm: float) -> str:
        """本体の分の変え方を、ナックルのねじ込みの言葉で。"""
        how = "浅く" if adjust_mm > 0 else "深く"
        return f"ナックルのねじ込みを {abs(adjust_mm):.1f} mm {how}して付ける"

    def _why_not_fits(self, r: StrokeRange) -> str:
        cyl = r.cylinder
        if r.need_mm > cyl.max_stroke_mm:
            return (
                f"開けるのに要るストローク {r.need_mm:.1f} mm が、CG1 の最大製作ストローク "
                f"{cyl.max_stroke_mm} mm を超えます。"
            )
        return (
            f"開けるのに要るストローク {r.need_mm:.1f} mm のシリンダは、縮めたときのピン間が "
            f"{cyl.body_mm + r.need_mm:.1f} mm 以上になりますが、ここのピン間の短い方は "
            f"{r.short_mm:.1f} mm しかありません（ねじ込みの調整 ±{ADJUST_MM:g} mm を入れても"
            "足りない）。支点を扉の取付点から遠ざけてください。"
        )

    def _buyable(self, a: Analysis) -> bool:
        return a.designable and stroke_range(a, self.cg1()).fits

    def describe_forces(self, a: Analysis) -> list[str]:
        keys = ("torque", "pressure")
        if not all(self.text(k).strip() for k in keys):
            return ["力：トルクと空気圧を入れると出します（ボアとロッド径は CG1 のもの）。"]
        if not a.designable:
            return []
        torque = _number(self.text("torque"), "トルク")
        cyl = self.cg1()
        air = Air(
            pressure_mpa=_number(self.text("pressure"), "空気圧"),
            bore_mm=cyl.bore_mm,
            rod_mm=cyl.rod_mm,
        )
        f = forces(a, torque, air)
        return [
            f"要る力の最大 {f.peak_n:,.1f} N（開き角 {f.peak_at_deg:.1f}°）",
            f"理論推力 {air.push_n:.1f} N、理論引力 {air.pull_n:.1f} N（{air.pressure_mpa:g} MPa）",
            f"負荷率：開けるとき {f.open_load_ratio:.2f}、閉めるとき {f.close_load_ratio:.2f}"
            "（どこまで許すかはメーカーの選定資料で決める）",
        ] + (
            ["要る力が理論力を超えます。このままでは扉は動きません（死点に近いか、径が足りない）。"]
            if max(f.open_load_ratio, f.close_load_ratio) > 1
            else []
        )

    # ---- drawing ----------------------------------------------------------------

    def _fit(self, a: Analysis) -> tuple[float, float, float]:
        if self._view is not None:
            return self._view
        door_len = max(a.door.radius_mm * 1.15, 1.0)
        xs = [0.0, door_len, a.pivot.x_mm, -door_len * 0.2]
        ys = [0.0, door_len, a.pivot.y_mm, -door_len * 0.2]
        for s in a.samples[:: max(1, len(a.samples) // 12)]:
            p = attachment(a.door, s.angle_deg)
            xs.append(p.x_mm)
            ys.append(p.y_mm)
        c = math.cos(math.radians(a.door.open_deg))
        s_ = math.sin(math.radians(a.door.open_deg))
        xs.append(door_len * c)
        ys.append(door_len * s_)
        w, h = max(xs) - min(xs), max(ys) - min(ys)
        # 縁に寸法線とラベルの分（左右 70 px、上下 45 px）を空ける。
        scale = min(
            (self._plan_w() - 140) / max(w, 1.0), (self._plan_h() - LEGEND_PX - 90) / max(h, 1.0)
        )
        self._view = (scale, (max(xs) + min(xs)) / 2, (max(ys) + min(ys)) / 2)
        return self._view

    def _plan_w(self) -> int:
        """図の実際の幅。窓が画面に収まらないと Tk が欄を縮めるので、決め打ちにしない。"""
        w = self.plan.winfo_width()
        return w if w > 1 else PLAN_W

    def _plan_h(self) -> int:
        h = self.plan.winfo_height()
        return h if h > 1 else PLAN_H

    def _resized(self, _event: object) -> None:
        if self.analysis is None or self._dragging:
            return
        if not self._manual_view:
            self._view = None
        self.draw()

    def _to_canvas(self, p: Point) -> tuple[float, float]:
        assert self._view is not None
        scale, cx, cy = self._view
        mid_y = LEGEND_PX + (self._plan_h() - LEGEND_PX) / 2
        return self._plan_w() / 2 + (p.x_mm - cx) * scale, mid_y - (p.y_mm - cy) * scale

    def _to_world(self, x: float, y: float) -> Point:
        assert self._view is not None
        scale, cx, cy = self._view
        mid_y = LEGEND_PX + (self._plan_h() - LEGEND_PX) / 2
        return Point(cx + (x - self._plan_w() / 2) / scale, cy - (y - mid_y) / scale)

    def draw(self) -> None:
        self.plan.delete("all")
        self.plot.delete("all")
        a = self.analysis
        if a is None:
            self.angle_label.configure(text="")
            self.plan.create_text(
                self._plan_w() / 2,
                self._plan_h() / 2,
                text=self.problem or "設計できません",
                fill="#d33",
                font=("", 16, "bold"),
                justify="center",
            )
            self.draw_reason()
            return
        self._fit(a)
        c = self.plan
        line: Callable[..., int] = c.create_line
        door_len = a.door.radius_mm * 1.15
        if self.mode.get() == "pivot":
            self.draw_grid(a)

        def door_end(angle: float) -> Point:
            r = math.radians(angle)
            return Point(door_len * math.cos(r), door_len * math.sin(r))

        hinge = Point(0, 0)
        # The cabinet's front: the line the closed door lies on, carried back past the hinge.
        line(
            *self._to_canvas(Point(-door_len * 0.2, 0)),
            *self._to_canvas(Point(door_len, 0)),
            fill="#bbb",
            dash=(4, 3),
        )
        line(*self._to_canvas(hinge), *self._to_canvas(door_end(0)), fill="#999", width=5)
        line(
            *self._to_canvas(hinge),
            *self._to_canvas(door_end(a.door.open_deg)),
            fill="#ddd",
            width=5,
        )
        path = [self._to_canvas(attachment(a.door, s.angle_deg)) for s in a.samples]
        line(*[v for xy in path for v in xy], fill="#999", dash=(2, 2))

        angle = self.angle.get()
        at = attachment(a.door, angle)
        line(*self._to_canvas(hinge), *self._to_canvas(door_end(angle)), fill="#2a6fdb", width=6)
        line(*self._to_canvas(hinge), *self._to_canvas(at), fill="#2a6fdb", width=1)

        # The cylinder: a body as long as the retracted length allows, the rod beyond.
        length = at.minus(a.pivot).length_mm()
        ux, uy = (at.x_mm - a.pivot.x_mm) / length, (at.y_mm - a.pivot.y_mm) / length
        body = min(length, a.retracted_mm * 0.85)
        body_end = Point(a.pivot.x_mm + ux * body, a.pivot.y_mm + uy * body)
        colour = "#d9822b" if self.buyable else "#d33"
        line(*self._to_canvas(a.pivot), *self._to_canvas(body_end), fill=colour, width=12)
        line(*self._to_canvas(body_end), *self._to_canvas(at), fill="#555", width=3)

        self.draw_dimensions(a, angle, length)

        for p, r, fill in ((hinge, 6, "black"), (a.pivot, 6, colour), (at, 4, "#2a6fdb")):
            x, y = self._to_canvas(p)
            c.create_oval(x - r, y - r, x + r, y + r, fill=fill, outline="")
        hx, hy = self._to_canvas(hinge)
        c.create_text(hx + 8, hy + 12, text="蝶番", anchor="w")
        px, py = self._to_canvas(a.pivot)
        c.create_text(px + 10, py + 12, text="支点", anchor="w")
        # 上の帯は白く塗って値を出す。図を動かしても、図が値に重ならない。
        c.create_rectangle(0, 0, self._plan_w(), LEGEND_PX - 4, fill="white", outline="")
        c.create_line(0, LEGEND_PX - 4, self._plan_w(), LEGEND_PX - 4, fill="#ddd")
        self.draw_summary(a, "#b35c00")
        c.create_text(
            self._plan_w() - 8,
            8,
            anchor="ne",
            fill="#777",
            text="上から見た図\n+x：閉じた扉の向き\n+y：扉が開く側\n"
            "右か Shift＋ドラッグ：移動\nスクロール：拡大縮小",
        )

        arm = at.x_mm * uy - at.y_mm * ux
        self.angle_label.configure(
            text=f"開き角 {angle:.1f}°：ピン間 {length:.1f} mm、腕 {arm:.1f} mm"
        )
        self.draw_plot(a, angle)

    def grid_points(self, a: Analysis, pitch_mm: float) -> list[tuple[Point, bool]]:
        """図に見えている範囲のグリッドの点と、そこを支点にしたら設計できるか。"""
        top_left = self._to_world(0, LEGEND_PX)
        bottom_right = self._to_world(self._plan_w(), self._plan_h())
        key = (a.door, a.opening, pitch_mm, self.bore.get())
        if self._grid_cache is None or self._grid_cache[0] != key:
            self._grid_cache = (key, {})
        known = self._grid_cache[1]
        ix = range(
            math.ceil(top_left.x_mm / pitch_mm), math.floor(bottom_right.x_mm / pitch_mm) + 1
        )
        iy = range(
            math.ceil(bottom_right.y_mm / pitch_mm), math.floor(top_left.y_mm / pitch_mm) + 1
        )
        points: list[tuple[Point, bool]] = []
        if len(ix) * len(iy) > MAX_GRID_POINTS:
            return points
        for i in ix:
            for j in iy:
                p = Point(i * pitch_mm, j * pitch_mm)
                if (i, j) not in known:
                    try:
                        known[i, j] = self._buyable(analyse(a.door, p, a.opening, steps=45))
                    except ValueError:
                        known[i, j] = False
                points.append((p, known[i, j]))
        return points

    def draw_grid(self, a: Analysis) -> None:
        pitch = self.grid_pitch_mm()
        if pitch is None:
            return
        points = self.grid_points(a, pitch)
        if not points:
            self._label(
                self._plan_w() / 2,
                self._plan_h() - 12,
                "グリッドが細かすぎて描けません。間隔を広げてください。",
                "#d33",
            )
            return
        for p, ok in points:
            x, y = self._to_canvas(p)
            r = 2.5 if ok else 1.5
            self.plan.create_oval(
                x - r, y - r, x + r, y + r, fill="#3a9d4a" if ok else "#ccc", outline=""
            )

    # ---- dimensions ------------------------------------------------------------------

    def _label(self, x: float, y: float, text: str, colour: str, anchor: Anchor = "center") -> None:
        """A label on a white patch, so it stays readable over the lines."""
        c = self.plan
        item = c.create_text(x, y, text=text, fill=colour, anchor=anchor, tags="dim")
        box = c.bbox(item)
        if box:
            patch = c.create_rectangle(
                box[0] - 2, box[1] - 1, box[2] + 2, box[3] + 1, fill="white", outline=""
            )
            c.tag_lower(patch, item)

    def _dimension(self, p1: Point, p2: Point, shift_px: float, text: str, colour: str) -> None:
        """A dimension line between ``p1`` and ``p2``, moved ``shift_px`` to one side."""
        c = self.plan
        x1, y1 = self._to_canvas(p1)
        x2, y2 = self._to_canvas(p2)
        d = math.hypot(x2 - x1, y2 - y1)
        if d < 1:
            return
        nx, ny = -(y2 - y1) / d * shift_px, (x2 - x1) / d * shift_px
        if shift_px:
            for x, y in ((x1, y1), (x2, y2)):
                c.create_line(x, y, x + nx * 1.15, y + ny * 1.15, fill=colour, dash=(1, 2))
        c.create_line(
            x1 + nx, y1 + ny, x2 + nx, y2 + ny, fill=colour, arrow="both", arrowshape=(7, 8, 3)
        )
        # ずらした寸法線の上に置く（白地なので線が文字を消さない）。r だけは扉の線と
        # 離すために、さらに外へ。
        out = 1.0 if abs(shift_px) > 30 or not shift_px else 1.6
        self._label((x1 + x2) / 2 + nx * out, (y1 + y2) / 2 + ny * out, text, colour)

    def _retracted_text(self) -> str:
        if self.cg1_retracted is not None:
            return f"（空欄。CG1 で {self.cg1_retracted:g}）"
        return self.text("retracted")

    def draw_dimensions(self, a: Analysis, angle: float, length_mm: float) -> None:
        """入れた数値と出た長さを、図のどこの寸法かが分かるように描く。"""
        c = self.plan
        door = a.door
        hinge = Point(0, 0)
        given, found = "#1b7f3b", "#b35c00"  # 入れた値は緑、出た値は橙

        # r：蝶番から取付点まで、閉じた扉に沿って（扉の内側へずらす）。
        self._dimension(
            hinge, Point(door.radius_mm, 0), 22, f"r（回転半径）= {door.radius_mm:g} mm", given
        )
        # e：扉から取付点まで、扉に直角に。
        closed_at = attachment(door, 0)
        if door.offset_mm:
            self._dimension(
                Point(door.radius_mm, 0), closed_at, 0, f"e = {door.offset_mm:g} mm", given
            )
        # θ：開き角の円弧。
        hx, hy = self._to_canvas(hinge)
        scale = self._view[0] if self._view else 1.0
        rad = max(28.0, door.radius_mm * scale * 0.35)
        c.create_arc(
            hx - rad,
            hy - rad,
            hx + rad,
            hy + rad,
            start=0,
            extent=door.open_deg,
            style="arc",
            outline=given,
        )
        mid = math.radians(door.open_deg / 2)
        self._label(
            hx + (rad + 14) * math.cos(mid),
            hy - (rad + 14) * math.sin(mid),
            f"θ（開き角）= {door.open_deg:g}°",
            given,
            anchor="w",
        )
        # 支点の x・y：蝶番からの距離。支点を入れたときは入れた値、シリンダから決めたときは出た値。
        pivot_colour = given if self.mode.get() == "pivot" else found
        corner = Point(a.pivot.x_mm, 0)
        # 寸法線は支点から外へ 34 px 離し、シリンダの線と重ならないようにする。
        sx = 1.0 if a.pivot.x_mm >= 0 else -1.0
        if abs(a.pivot.x_mm) > 1e-9:
            self._dimension(
                Point(0, a.pivot.y_mm),
                a.pivot,
                34 * sx * (1 if a.pivot.y_mm < 0 else -1),
                f"支点 x = {a.pivot.x_mm:.0f} mm",
                pivot_colour,
            )
            c.create_line(
                *self._to_canvas(hinge),
                *self._to_canvas(Point(0, a.pivot.y_mm)),
                fill=pivot_colour,
                dash=(1, 2),
            )
        if abs(a.pivot.y_mm) > 1e-9:
            self._dimension(
                corner,
                a.pivot,
                34 * sx * (-1 if a.pivot.y_mm < 0 else 1),
                f"支点 y = {a.pivot.y_mm:.0f} mm",
                pivot_colour,
            )

        # 閉と開のときのシリンダ（ピン間）。
        # ラベルは線の取付点の側に置く：閉と開の取付点は離れているので、2本の線が
        # ほぼ重なっても（首振りが小さくても）ラベルは重ならない。
        for at_deg, name in ((0.0, "閉"), (door.open_deg, "開")):
            end = attachment(door, at_deg)
            c.create_line(*self._to_canvas(a.pivot), *self._to_canvas(end), fill=found, dash=(5, 3))
            ex, ey = self._to_canvas(end)
            px_, py_ = self._to_canvas(a.pivot)
            d = math.hypot(px_ - ex, py_ - ey) or 1.0
            ux_, uy_ = (px_ - ex) / d, (py_ - ey) / d
            # 蝶番から離れる側へ、線に直角に。
            nx_, ny_ = -uy_, ux_
            if (ex + nx_ - hx) ** 2 + (ey + ny_ - hy) ** 2 < (ex - hx) ** 2 + (ey - hy) ** 2:
                nx_, ny_ = -nx_, -ny_
            ln = end.minus(a.pivot).length_mm()
            self._label(
                ex + ux_ * min(60.0, d / 2) + nx_ * 16,
                ey + uy_ * min(60.0, d / 2) + ny_ * 16,
                f"{name}のピン間 {ln:.1f}",
                found,
            )

        # 今の角度のピン間。
        at = attachment(door, angle)
        x, y = self._to_canvas(at)
        self._label(x + 8, y - 12, f"L = {length_mm:.1f}（{angle:.0f}°）", "#2a6fdb", anchor="w")

    def draw_summary(self, a: Analysis, found: str) -> None:
        """図の左上に、買うシリンダを決める値（出た値）だけを大きく出す。

        入れた値の細かい数値は図の寸法線と下の欄に出す。
        """
        c = self.plan
        r = self.range
        if not self.buyable or r is None:
            c.create_text(8, 8, anchor="nw", fill="#d33", text="買うシリンダ")
            c.create_text(
                8, 26, anchor="nw", fill="#d33", font=("", 18, "bold"), text="設計できません"
            )
            c.create_text(8, 60, anchor="nw", fill="#d33", text="赤い線の支点。理由は図の下に")
            self.draw_reason()
            return
        stroke, standard = r.pick()
        low, high = r.bounds()
        c.create_text(
            8, 8, anchor="nw", fill=found, text=f"買うシリンダ（{r.cylinder.name} の前提）"
        )
        c.create_text(
            8,
            26,
            anchor="nw",
            fill=found,
            font=("", 18, "bold"),
            text=f"ストローク {stroke:g} mm（{'標準' if standard else '受注生産'}）",
        )
        c.create_text(
            8,
            58,
            anchor="nw",
            fill=found,
            font=("", 12, "bold"),
            text=f"使用率 {r.usage(stroke):.0%}（開けるのに要る {r.need_mm:.1f} mm）",
        )
        c.create_text(
            8,
            82,
            anchor="nw",
            fill="#777",
            text=f"L に付くストローク {low:.0f}〜{high:.0f} mm"
            + (
                f"、ねじ込みを {abs(adjust):.1f} mm {'浅く' if adjust > 0 else '深く'}"
                if abs(adjust := r.adjustment(stroke) or 0.0) >= 0.05
                else f"（ピン間 {a.retracted_mm:.0f}〜{a.extended_mm:.0f}）"
            ),
        )

    def draw_reason(self) -> None:
        """設計できない理由を図の下に出す（計算の詳細を閉じていても分かるように）。"""
        if not self.problem_reason:
            return
        c = self.plan
        item = c.create_text(
            12,
            self._plan_h() - 10,
            anchor="sw",
            width=self._plan_w() - 24,
            fill="#d33",
            text=self.problem_reason,
        )
        box = c.bbox(item)
        if box:
            patch = c.create_rectangle(
                box[0] - 4, box[1] - 3, box[2] + 4, box[3] + 3, fill="white", outline="#d33"
            )
            c.tag_lower(patch, item)

    # ---- candidates ------------------------------------------------------------------

    def refresh_candidates(self, door: Door, opening: Opening) -> None:
        """扉・向き・内径が変わったときだけ、配置の候補を解き直す。"""
        key = (door, opening, self.bore.get())
        if key == self._layouts_key:
            return
        self._layouts_key = key
        self._layouts = layouts(door, opening, self.cg1())
        tree = self.candidates
        tree.delete(*tree.get_children())
        for i, lay in enumerate(self._layouts):
            a = lay.analysis
            tree.insert(
                "",
                "end",
                iid=str(i),
                values=(
                    "最有力" if lay.kind == "best" else "可能",
                    f"{lay.stroke_mm} mm",
                    "標準" if lay.standard else "受注生産",
                    f"{lay.usage:.0%}",
                    f"{a.pivot.x_mm:.1f}",
                    f"{a.pivot.y_mm:.1f}",
                    f"{a.min_transmission_deg:.1f}°",
                    f"{a.swing_deg:.1f}°",
                ),
            )
        self.candidates_note.configure(
            text=f"{self.cg1().name} で {len(self._layouts)} 件。\n" + CANDIDATES_HELP
        )

    def _choose_candidate(self, _event: object = None) -> None:
        chosen = self.candidates.selection()
        if not chosen:
            return
        lay = self._layouts[int(chosen[0])]
        self.mode.set("pivot")
        self._manual_view = False
        # One write per variable: each runs update().
        self.vars["px"].set(f"{lay.pivot.x_mm:.1f}")
        self.vars["py"].set(f"{lay.pivot.y_mm:.1f}")

    def draw_plot(self, a: Analysis, angle: float) -> None:
        c = self.plot
        left, right, top, bottom = 50, PLOT_W - 10, 10, PLOT_H - 25
        sign = 1.0 if a.opening == "extend" else -1.0
        arms = [sign * s.arm_mm for s in a.samples]
        hi, lo = max(max(arms), 0.0), min(min(arms), 0.0)
        span = max(hi - lo, 1.0)

        def xy(deg: float, v: float) -> tuple[float, float]:
            return (
                left + (right - left) * deg / a.door.open_deg,
                bottom - (bottom - top) * (v - lo) / span,
            )

        c.create_line(left, bottom, right, bottom, fill="#999")
        c.create_line(left, top, left, bottom, fill="#999")
        c.create_line(*xy(0, 0), *xy(a.door.open_deg, 0), fill="#d33", dash=(3, 3))
        pts = [v for s, m in zip(a.samples, arms, strict=True) for v in xy(s.angle_deg, m)]
        c.create_line(*pts, fill="#2a6fdb", width=2)
        cx, _ = xy(angle, 0)
        c.create_line(cx, top, cx, bottom, fill="#aaa")
        c.create_text(left - 4, top, text=f"{hi:.0f}", anchor="ne")
        c.create_text(left - 4, bottom, text=f"{lo:.0f}", anchor="se")
        c.create_text(left, PLOT_H - 4, anchor="sw", text="0°")
        c.create_text(right, PLOT_H - 4, anchor="se", text=f"{a.door.open_deg:g}°")
        c.create_text(
            (left + right) / 2,
            PLOT_H - 4,
            anchor="s",
            text="開ける向きに効く腕の長さ [mm]（0 より上なら回せる。小さいほど力が要る）",
        )

    # ---- dragging the pivot -----------------------------------------------------------

    def _press(self, event: tk.Event[tk.Canvas]) -> None:
        if self._view is None:
            return
        self._dragging = True
        self._move_pivot(event)

    def _drag(self, event: tk.Event[tk.Canvas]) -> None:
        if self._dragging:
            self._move_pivot(event)

    def _release(self, _event: tk.Event[tk.Canvas]) -> None:
        self._pan_from = None  # Shift＋ドラッグで動かしていたとき
        if not self._dragging:
            return
        self._dragging = False
        # 自動で合わせている間は、支点が図の外へ出たら全体が見えるように合わせ直す。
        a = self.analysis
        if a is not None and not self._manual_view and not self._shows_whole(a):
            self._view = None
            self.draw()

    def _shows_whole(self, a: Analysis) -> bool:
        """支点と取付点の通り道が、図の見えている所（凡例の下）に入っているか。"""
        margin = 16
        points = [a.pivot] + [attachment(a.door, s.angle_deg) for s in a.samples[::10]]
        for p in points:
            x, y = self._to_canvas(p)
            if not (
                margin <= x <= self._plan_w() - margin and LEGEND_PX <= y <= self._plan_h() - margin
            ):
                return False
        return True

    # ---- moving and zooming the plan --------------------------------------------------

    def toggle_details(self) -> None:
        """計算の詳細（結果の全文・配置の候補）を開く・閉じる。閉じても計算は続ける。"""
        self.details_open = not self.details_open
        if self.details_open:
            self.tabs.grid()
            self.details_button.configure(text="計算の詳細を閉じる")
        else:
            self.tabs.grid_remove()
            self.details_button.configure(text="計算の詳細を開く")

    def fit_all(self) -> None:
        """手で動かした図をやめ、全体が入るように合わせ直す。"""
        self._manual_view = False
        self._view = None
        self.draw()

    def _pan_start(self, event: tk.Event[tk.Canvas]) -> None:
        if self._view is not None:
            self._pan_from = (event.x, event.y)

    def _pan(self, event: tk.Event[tk.Canvas]) -> None:
        if self._pan_from is None or self._view is None:
            return
        scale, cx, cy = self._view
        dx, dy = event.x - self._pan_from[0], event.y - self._pan_from[1]
        self._pan_from = (event.x, event.y)
        self._manual_view = True
        self._view = (scale, cx - dx / scale, cy + dy / scale)
        self.draw()

    def _pan_end(self, _event: tk.Event[tk.Canvas]) -> None:
        self._pan_from = None

    def _wheel(self, event: tk.Event[tk.Canvas]) -> None:
        windowing = str(self.root.tk.call("tk", "windowingsystem"))
        self._zoom(event.x, event.y, wheel_zoom_factor(int(event.delta), windowing))

    def _touchpad(self, event: tk.Event[tk.Canvas]) -> None:
        _dx, dy = touchpad_deltas_px(int(event.delta))
        if dy:  # 横だけの動きでは拡大しない
            self._zoom(event.x, event.y, touchpad_zoom_factor(dy))

    def _zoom(self, x: float, y: float, factor: float) -> None:
        """カーソルの下の点を動かさずに ``factor`` 倍する。"""
        if self._view is None:
            return
        before = self._to_world(x, y)
        scale, cx, cy = self._view
        # 1 mm が 0.01〜50 px の間に収める（行き過ぎて何も見えなくならないように）。
        factor = min(50 / scale, max(0.01 / scale, factor))
        self._view = (scale * factor, cx, cy)
        after = self._to_world(x, y)
        self._manual_view = True
        self._view = (scale * factor, cx + before.x_mm - after.x_mm, cy + before.y_mm - after.y_mm)
        self.draw()

    def _move_pivot(self, event: tk.Event[tk.Canvas]) -> None:
        p = self._to_world(event.x, event.y)
        pitch = self.grid_pitch_mm()
        if pitch is not None:
            p = snap(p, pitch)
        self.mode.set("pivot")
        # One write per variable: each write runs update(), and the view stays
        # fixed while dragging so the pivot does not run away from the mouse.
        self.vars["px"].set(f"{p.x_mm:.0f}")
        self.vars["py"].set(f"{p.y_mm:.0f}")


def main() -> None:
    root = tk.Tk()
    App(root)
    root.mainloop()


if __name__ == "__main__":
    main()
