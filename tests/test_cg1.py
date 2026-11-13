import pytest

from inou_part_design.cg1 import CG1, candidate_strokes_mm, layouts, stroke_range
from inou_part_design.door_cylinder import Door, Opening, Point, analyse

PHI32 = CG1[32]


def test_the_body_length_comes_from_the_catalogue() -> None:
    # p.11 clevis Z = 131, p.13 Y-G03 L1 = 30, A1 = 10.5.
    assert PHI32.body_mm == pytest.approx(131 + 30 - 10.5)
    assert PHI32.retracted_mm(350) == pytest.approx(500.5)
    assert PHI32.rod_mm == 12
    assert PHI32.standard_strokes_mm[-1] == 300
    assert CG1[20].standard_strokes_mm[-1] == 200


def test_the_range_of_strokes_that_fit_between_the_pins() -> None:
    door = Door(radius_mm=300, open_deg=90)
    a = analyse(door, Point(500, -550))
    r = stroke_range(a, PHI32)
    # Retracted no longer than the short pin length, extended at least the long one.
    assert r.longest_mm == pytest.approx(a.retracted_mm - PHI32.body_mm)
    assert r.shortest_mm == pytest.approx((a.extended_mm - PHI32.body_mm) / 2)
    assert r.fits
    stroke, standard = r.pick()
    assert r.shortest_mm - 0.5 <= stroke <= r.longest_mm + 0.5
    assert r.usage(stroke) == pytest.approx(a.stroke_mm / stroke)
    # Extending opens: the shortest stroke is the one fully out when the door is open.
    assert r.open_at_end_mm == pytest.approx(r.shortest_mm)
    assert not standard  # about 406-418 mm, above the standard 300


def test_pins_too_close_for_the_stroke_do_not_fit() -> None:
    # Closed 495 mm, open 919 mm: a 424 mm stroke needs at least 574.5 mm retracted.
    a = analyse(Door(radius_mm=300, open_deg=90), Point(650, -350))
    r = stroke_range(a, PHI32)
    assert not r.fits
    assert r.short_mm == pytest.approx(a.retracted_mm)


def test_a_standard_stroke_in_range_is_picked() -> None:
    door = Door(radius_mm=300, open_deg=90)
    best = next(lay for lay in layouts(door, "extend", PHI32) if lay.standard)
    r = stroke_range(best.analysis, PHI32)
    assert r.pick() == (float(best.stroke_mm), True)


@pytest.mark.parametrize("opening", ["extend", "retract"])
def test_layouts_put_the_stroke_end_where_they_say(opening: Opening) -> None:
    door = Door(radius_mm=375, open_deg=90)
    found = layouts(door, opening, PHI32)
    assert found and found[0].kind == "best"
    seen_possible = False
    for lay in found:
        a, s = lay.analysis, lay.stroke_mm
        assert a.designable
        assert a.stroke_mm == pytest.approx(lay.usage * s)
        full_out, full_in = PHI32.body_mm + 2 * s, PHI32.body_mm + s
        if lay.kind == "best":
            assert a.open_mm == pytest.approx(full_out if opening == "extend" else full_in)
        else:
            seen_possible = True
            assert a.closed_mm == pytest.approx(full_in if opening == "extend" else full_out)
            assert lay.usage < 1
    assert seen_possible


def test_candidate_strokes_add_made_to_order_lengths_above_the_standard() -> None:
    strokes = candidate_strokes_mm(Door(radius_mm=375, open_deg=90), PHI32)
    assert strokes[: len(PHI32.standard_strokes_mm)] == list(PHI32.standard_strokes_mm)
    assert strokes[len(PHI32.standard_strokes_mm)] == 350
    assert all(b - a == 50 for a, b in zip(strokes[8:], strokes[9:], strict=False))
    assert strokes[-1] <= PHI32.max_stroke_mm
