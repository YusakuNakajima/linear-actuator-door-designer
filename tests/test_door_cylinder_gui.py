"""The GUI builds, computes, and moves the pivot when dragged.

Run in a child process: a Tk that cannot talk to the X server aborts the
process (uv's own CPython 3.13 does on some X servers), and that must not take
the rest of the suite with it. Skipped when there is no display, as in CI.
"""

import os
import subprocess
import sys
import textwrap

import pytest

SCRIPT = textwrap.dedent(
    """
    import tkinter as tk
    from inou_part_design.door_cylinder_gui import App

    root = tk.Tk()
    app = App(root)
    text = app.result.get("1.0", "end")
    assert "ストローク" in text, text
    assert app.analysis is not None and app.analysis.works
    assert app.buyable, text  # the first example fits the assumed CG1
    assert "前提：買いやすい SMC CG1" in text

    app.miniflex600_example()
    # The retracted pin-to-pin length is blank: it comes from the assumed CG1 φ32,
    # body 131 + 30 - 10.5 = 150.5 mm plus the 350 mm stroke.
    text = app.result.get("1.0", "end")
    assert "入力を確かめてください" not in text, text
    assert app.cg1_retracted is not None and abs(app.cg1_retracted - 500.5) < 1e-9
    assert app.analysis is not None and app.analysis.works
    assert abs(app.analysis.stroke_mm - 350) < 1e-6
    assert abs(app.analysis.retracted_mm - 500.5) < 1e-6
    assert app.buyable and app.range is not None
    plan = app.plan
    labels = [plan.itemcget(i, "text") for i in plan.find_all() if plan.type(i) == "text"]
    # MiniFlex600: door 395 mm wide, pin 20 mm in from the edge.
    assert any("r（回転半径）= 375" in t for t in labels), labels
    assert any("閉のピン間" in t for t in labels) and any("開のピン間" in t for t in labels)
    assert any("θ（開き角）= 90" in t for t in labels)
    # What to buy stands out: the stroke to buy and how much of it is used.
    assert any(t.startswith("ストローク 350 mm（受注生産）") for t in labels), labels
    assert any(t.startswith("使用率 100%") for t in labels), labels
    head = app.result.get("1.0", "1.end")
    assert head.startswith("■ 買うシリンダ：CG1 φ32"), head
    assert "ストローク 350 mm（受注生産）、ストローク使用率 100%" in head, head
    assert "入れた値：回転半径 r 375 mm" in app.result.get("1.0", "end")

    app.vars["retracted"].set("500")
    assert app.analysis is not None
    assert abs(app.analysis.stroke_mm - 350) < 1e-6
    assert abs(app.analysis.retracted_mm - 500) < 1e-6
    # 500 mm holds a CG1 φ32 with a 350 mm stroke (500.5) by screwing the knuckle
    # 0.5 mm deeper, within the ±5 mm allowed.
    assert app.buyable
    assert "ナックルのねじ込みを 0.5 mm 深くして付ける" in app.result.get("1.0", "end")
    # 480 mm does not, even with the adjustment.
    app.vars["retracted"].set("480")
    assert not app.buyable
    assert "が付きません" in app.result.get("1.0", "1.end")
    app.vars["retracted"].set("")

    # Forces use the assumed CG1's bore and rod: φ32 pushes 0.5·π·32²/4 = 402.1 N.
    app.vars["torque"].set("3")
    app.vars["pressure"].set("0.5")
    assert "理論推力 402.1 N" in app.result.get("1.0", "end")

    # Candidate layouts: best ones (open at the stroke end) first; choosing one sets it.
    rows = app.candidates.get_children()
    assert rows and app.candidates.set(rows[0], "kind") == "最有力"
    app.candidates.selection_set(rows[0])
    app._choose_candidate()
    assert app.mode.get() == "pivot" and app.buyable
    chosen = app._layouts[0]
    assert abs(app.analysis.pivot.x_mm - chosen.pivot.x_mm) < 0.06
    stroke, _ = app.range.pick()
    assert abs(app.range.usage(stroke) - chosen.usage) < 0.01
    app.mode.set("cylinder")

    app.mode.set("pivot")
    app.update()
    app._dragging = True
    before = app.analysis.pivot
    x, y = app._to_canvas(before)

    class Event:
        pass

    e = Event()
    e.x, e.y = x + 20, y
    app._move_pivot(e)
    assert app.mode.get() == "pivot"
    # Snapped to the 50 mm grid by default.
    assert app.analysis.pivot.x_mm % 50 == 0 and app.analysis.pivot.y_mm % 50 == 0
    assert app.analysis.pivot.x_mm >= before.x_mm
    green = [i for i in plan.find_all() if plan.itemcget(i, "fill") == "#3a9d4a"]
    assert green, "grid points that work are drawn"

    app.snap.set(False)
    e.x, e.y = x + 7, y + 3
    app._move_pivot(e)
    assert app.analysis.pivot.x_mm % 50 != 0 or app.analysis.pivot.y_mm % 50 != 0
    assert app.analysis.pivot.x_mm > before.x_mm
    assert abs(app.analysis.pivot.y_mm - before.y_mm) < 10
    app._dragging = False

    # A pivot whose stroke would not fit inside the cylinder: said, in red, on the plan.
    app.vars["px"].set("300")
    app.vars["py"].set("-300")
    assert app.analysis is not None and not app.analysis.designable
    assert app.result.get("1.0", "1.end").startswith("■ この支点では設計できません")
    labels = [plan.itemcget(i, "text") for i in plan.find_all() if plan.type(i) == "text"]
    assert any("設計できません" in t for t in labels), labels
    # The reason is on the plan too, since the details start closed.
    assert app.problem_reason and app.problem_reason in labels, labels

    app.vars["retracted"].set("300")
    app.vars["stroke"].set("400")
    app.mode.set("cylinder")
    app.update()
    assert "シリンダはありません" in app.result.get("1.0", "end")
    labels = [plan.itemcget(i, "text") for i in plan.find_all() if plan.type(i) == "text"]
    assert any("設計できません" in t for t in labels), labels
    app.mode.set("pivot")
    app.update()

    # Dragging the pivot off the plan: on release the view refits so the cylinder shows.
    app._dragging = True
    e.x, e.y = 600, 530
    app._move_pivot(e)
    app._release(e)
    assert app._shows_whole(app.analysis)

    # Moving and zooming the whole plan, then fitting it again.
    fitted = app._view
    app._pan_start(e)
    e.x, e.y = e.x - 100, e.y - 40
    app._pan(e)
    app._pan_end(e)
    assert app._manual_view and app._view[1] > fitted[1]
    under = app._to_world(300, 300)
    app._zoom(300, 300, 1.2)
    again = app._to_world(300, 300)
    assert abs(under.x_mm - again.x_mm) < 1e-6 and abs(under.y_mm - again.y_mm) < 1e-6
    panned = app._view
    app.vars["offset"].set("5")  # an input change keeps the hand-set view
    assert app._view == panned
    # Shift + left drag moves the plan too (for a Mac trackpad), without moving the pivot.
    pivot_before, view_before = app.analysis.pivot, app._view
    app._pan_start(e)
    e.x, e.y = e.x + 30, e.y
    app._pan(e)
    app._release(e)
    assert app.analysis.pivot == pivot_before and app._view[1] < view_before[1]
    app.fit_all()
    assert not app._manual_view and app._shows_whole(app.analysis)
    app.vars["offset"].set("0")

    # The details (full text, candidates) are for checking: closed at first, they
    # open and close, and keep updating while closed.
    assert not app.details_open and not app.tabs.grid_info()
    app.toggle_details()
    assert app.details_open and app.tabs.grid_info()
    assert app.details_button.cget("text") == "計算の詳細を閉じる"
    app.toggle_details()
    assert not app.details_open and not app.tabs.grid_info()
    assert app.details_button.cget("text") == "計算の詳細を開く"
    app.vars["offset"].set("1")
    assert "入れた値：回転半径" in app.result.get("1.0", "end")
    app.vars["offset"].set("0")

    app.vars["radius"].set("abc")
    assert "入力を確かめてください" in app.result.get("1.0", "end")
    root.destroy()
    print("gui ok")
    """
)


@pytest.mark.skipif(not os.environ.get("DISPLAY"), reason="no X display")
def test_the_gui_builds_and_computes() -> None:
    run = subprocess.run([sys.executable, "-c", SCRIPT], capture_output=True, text=True, timeout=60)
    if run.returncode < 0 and "xcb" in run.stderr:
        pytest.skip(f"this Python's Tk cannot use this X server: {run.stderr.strip()[:200]}")
    assert run.returncode == 0, run.stdout + run.stderr
    assert "gui ok" in run.stdout
