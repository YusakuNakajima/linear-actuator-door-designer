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

    app.previous_part()
    app.vars["retracted"].set("500")
    assert app.analysis is not None
    assert abs(app.analysis.stroke_mm - 350) < 1e-6
    assert abs(app.analysis.retracted_mm - 500) < 1e-6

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
    assert app.analysis.pivot.x_mm > before.x_mm
    assert abs(app.analysis.pivot.y_mm - before.y_mm) < 5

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
