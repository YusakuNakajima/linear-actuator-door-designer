import pytest

from inou_part_design.door_cylinder_gui import (
    AQUA_UNIT_ZOOM,
    MAX_EVENT_ZOOM,
    WHEEL_NOTCH_ZOOM,
    wheel_zoom_factor,
)


def test_one_mouse_notch_is_one_step() -> None:
    assert wheel_zoom_factor(120, "win32") == pytest.approx(WHEEL_NOTCH_ZOOM)
    assert wheel_zoom_factor(-120, "x11") == pytest.approx(1 / WHEEL_NOTCH_ZOOM)


def test_a_mac_trackpad_zooms_a_little_per_event() -> None:
    # Two-finger scrolling on a Mac sends many small deltas: each one moves a little,
    # and scrolling back by the same amount returns to the same zoom.
    assert wheel_zoom_factor(1, "aqua") == pytest.approx(AQUA_UNIT_ZOOM)
    assert wheel_zoom_factor(3, "aqua") * wheel_zoom_factor(-3, "aqua") == pytest.approx(1)
    assert 1 < wheel_zoom_factor(1, "aqua") < wheel_zoom_factor(120, "win32")


def test_a_fast_flick_is_capped() -> None:
    assert wheel_zoom_factor(60, "aqua") == pytest.approx(MAX_EVENT_ZOOM)
    assert wheel_zoom_factor(-1200, "win32") == pytest.approx(1 / MAX_EVENT_ZOOM)
