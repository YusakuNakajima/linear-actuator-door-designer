import math

import pytest

from inou_part_design.door_cylinder import (
    Air,
    Cylinder,
    Door,
    Point,
    analyse,
    attachment,
    forces,
    pivots_for,
    snap,
)


def test_attachment_turns_with_the_door() -> None:
    door = Door(radius_mm=200, open_deg=90, offset_mm=10)
    closed, opened = attachment(door, 0), attachment(door, 90)
    assert (closed.x_mm, closed.y_mm) == pytest.approx((200, 10))
    assert (opened.x_mm, opened.y_mm) == pytest.approx((-10, 200))


def test_lengths_and_stroke_by_hand() -> None:
    # Pivot straight behind the hinge line: closed (300,0) is 300 away from (0,-300)
    # along a diagonal, open (0,300) is 600 straight up.
    a = analyse(Door(radius_mm=300, open_deg=90), Point(0, -300))
    assert a.closed_mm == pytest.approx(math.hypot(300, 300))
    assert a.open_mm == pytest.approx(600)
    assert a.retracted_mm == pytest.approx(math.hypot(300, 300))
    assert a.stroke_mm == pytest.approx(600 - math.hypot(300, 300))
    assert a.works


def test_arm_is_the_rate_of_change_of_length() -> None:
    door = Door(radius_mm=250, open_deg=100, offset_mm=15)
    a = analyse(door, Point(320, -180), steps=1000)
    step_rad = math.radians(door.open_deg / 1000)
    for i in (100, 500, 900):
        rate = (a.samples[i + 1].length_mm - a.samples[i - 1].length_mm) / (2 * step_rad)
        assert a.samples[i].arm_mm == pytest.approx(rate, rel=1e-4)


def test_a_pivot_that_passes_dead_centre_is_refused() -> None:
    # Pivot out in front of the door: the length first shrinks, then grows.
    a = analyse(Door(radius_mm=300, open_deg=90), Point(400, 400))
    assert not a.works
    assert a.problems()
    with pytest.raises(ValueError):
        forces(a, 1.0, Air(pressure_mpa=0.5, bore_mm=32, rod_mm=12))


def test_retract_to_open_is_the_mirror_case() -> None:
    door = Door(radius_mm=300, open_deg=90)
    # Pivot ahead, toward where the door opens: the cylinder shortens as it opens.
    a = analyse(door, Point(-300, 300), opening="retract")
    assert a.closed_mm > a.open_mm
    assert a.works
    assert not analyse(door, Point(-300, 300), opening="extend").works


def test_pivots_for_a_chosen_cylinder_give_its_two_lengths() -> None:
    door = Door(radius_mm=300, open_deg=90, offset_mm=20)
    cyl = Cylinder(retracted_mm=450, stroke_mm=350)
    found = pivots_for(door, cyl)
    assert len(found) == 2
    for p in found:
        a = analyse(door, p)
        assert a.closed_mm == pytest.approx(450)
        assert a.open_mm == pytest.approx(800)
    assert any(analyse(door, p).works for p in found)


def test_no_pivot_when_the_stroke_cannot_reach() -> None:
    # The attachment moves 300*sqrt(2) = 424 mm; a 450 mm stroke cannot span it
    # between two circles whose difference is the stroke.
    door = Door(radius_mm=300, open_deg=90)
    assert pivots_for(door, Cylinder(retracted_mm=100, stroke_mm=450)) == []


def test_forces_from_torque_and_air() -> None:
    a = analyse(Door(radius_mm=300, open_deg=90), Point(0, -300))
    air = Air(pressure_mpa=0.5, bore_mm=32, rod_mm=12)
    assert air.push_n == pytest.approx(0.5 * math.pi * 32**2 / 4)
    assert air.pull_n == pytest.approx(0.5 * math.pi * (32**2 - 12**2) / 4)
    f = forces(a, torque_nm=3.0, air=air)
    worst = min(abs(s.arm_mm) for s in a.samples)
    assert f.peak_n == pytest.approx(3000 / worst)
    assert f.open_load_ratio == pytest.approx(f.peak_n / air.push_n)
    assert f.close_load_ratio == pytest.approx(f.peak_n / air.pull_n)


def test_swing_angles() -> None:
    a = analyse(Door(radius_mm=300, open_deg=90), Point(0, -300))
    # From pointing at (300,300) — 45° — to pointing straight up — 90°.
    assert a.swing_deg == pytest.approx(45)
    assert a.rod_end_swing_deg == pytest.approx(45)


@pytest.mark.parametrize(
    "door",
    [Door(radius_mm=0, open_deg=90), Door(radius_mm=100, open_deg=0), Door(100, 190)],
)
def test_bad_doors_are_refused(door: Door) -> None:
    with pytest.raises(ValueError):
        analyse(door, Point(0, -100))


def test_bad_air_is_refused() -> None:
    with pytest.raises(ValueError):
        Air(pressure_mpa=0.5, bore_mm=10, rod_mm=12).check()


def test_retracted_options_when_only_the_stroke_is_known() -> None:
    from inou_part_design.door_cylinder import retracted_options, suggest_retracted

    door = Door(radius_mm=300, open_deg=90)
    options = retracted_options(door, stroke_mm=350)
    assert options
    best = suggest_retracted(options)
    assert best is not None
    # The suggestion really is a pivot where the cylinder spans closed to open.
    a = analyse(door, best.pivot)
    assert a.works
    assert a.closed_mm == pytest.approx(best.retracted_mm)
    assert a.stroke_mm == pytest.approx(350)
    assert best.min_transmission_deg == max(o.min_transmission_deg for o in options)
    assert all(o.retracted_mm >= 350 for o in options)


def test_no_retracted_option_when_the_stroke_is_too_long() -> None:
    from inou_part_design.door_cylinder import retracted_options

    # The attachment moves 300 * sqrt(2) = 424 mm; a 500 mm stroke cannot be used end to end.
    assert retracted_options(Door(radius_mm=300, open_deg=90), stroke_mm=500) == []


def test_snap_goes_to_the_nearest_grid_point() -> None:
    p = snap(Point(123, -76), 50)
    assert (p.x_mm, p.y_mm) == (100, -100)
    with pytest.raises(ValueError):
        snap(Point(0, 0), 0)


def test_a_stroke_longer_than_the_retracted_length_is_not_a_cylinder() -> None:
    door = Door(radius_mm=300, open_deg=90)
    # Pivot right behind the closed attachment: closed 300, open 300*sqrt(5) = 671,
    # so the stroke 371 would have to fit inside 300.
    a = analyse(door, Point(300, -300))
    assert a.works
    assert a.stroke_mm > a.retracted_mm
    assert not a.fits_a_cylinder and not a.designable
    assert any("シリンダはありません" in t for t in a.problems())
    ok = analyse(door, Point(650, -350))
    assert ok.fits_a_cylinder and ok.designable
