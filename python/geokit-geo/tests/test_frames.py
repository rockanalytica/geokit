"""Fitting several Frames together, against known transforms."""

import numpy as np
import pytest

from geokit_geo.frames import fit_frames
from geokit_geo.problem import Problem

RNG = np.random.default_rng(11)
WORLD = {
    f"p{i}": RNG.uniform(-100, 100, 3) + np.array([500_000.0, 7_000_000.0, 800.0]) for i in range(9)
}


def _turn(a: float) -> np.ndarray:
    return np.array([[np.cos(a), -np.sin(a), 0], [np.sin(a), np.cos(a), 0], [0, 0, 1]])


def _frame(names, scale, turn, shift):
    """Each point's own coordinates in a Frame whose Registration is (scale, turn, shift)."""
    return {p: (WORLD[p] - shift) @ turn / scale for p in names}


A = _frame(
    ["p0", "p1", "p2", "p3", "p4"], 2.0, _turn(0.3), np.array([500_010.0, 7_000_020.0, 790.0])
)
B = _frame(
    ["p3", "p4", "p5", "p6", "p7"], 0.5, _turn(-1.1), np.array([499_900.0, 6_999_950.0, 805.0])
)


def test_fits_a_frame_through_link_points():
    # B shares p3 and p4 with A and knows p5 in World coordinates: three
    # targets once A is fitted
    world = {p: WORLD[p] for p in ["p0", "p1", "p2", "p5"]}
    out = fit_frames({"A": A, "B": B}, world, crs="EPSG:31983")
    assert out.unfitted == {}
    for name, own in (("A", A), ("B", B)):
        r = out.registrations[name]
        assert r.crs == "EPSG:31983"
        for p, xyz in own.items():
            assert np.allclose(r.apply(xyz), WORLD[p], atol=1e-6)
    uses = {p.id: p.use for p in out.registrations["B"].points}
    assert uses == {"p3": "link", "p4": "link", "p5": "control"}
    assert out.registrations["B"].rms_fit == pytest.approx(0, abs=1e-6)


def test_with_no_world_points_the_reference_keeps_its_own_coordinates():
    out = fit_frames({"A": A, "B": B}, {}, reference="B")
    assert np.allclose(out.registrations["B"].linear, np.eye(3))
    assert out.registrations["B"].crs is None
    # A sees only two of B's points: it cannot be fitted
    assert out.unfitted["A"].code == "registration.too_few_points"
    assert out.unfitted["A"].params["got"] == 2


def test_check_points_stay_out_and_are_measured():
    world = {p: WORLD[p] for p in ["p0", "p1", "p2", "p3"]}
    world["p3"] = WORLD["p3"] + [0.0, 0.0, 5.0]
    out = fit_frames({"A": A}, world, check={"p3"})
    r = out.registrations["A"]
    assert r.rms_fit == pytest.approx(0, abs=1e-6)
    assert r.rms_check == pytest.approx(5.0)


def test_a_frame_on_one_line_is_left_with_why():
    line = {f"q{i}": np.array([i, 2 * i, 3 * i], float) for i in range(4)}
    out = fit_frames({"L": line}, {p: xyz + 1000 for p, xyz in line.items()})
    assert out.unfitted["L"].code == "registration.degenerate"


def test_an_unknown_reference_is_a_problem():
    with pytest.raises(Problem) as e:
        fit_frames({"A": A}, {}, reference="Z")
    assert e.value.code == "registration.unknown_frame"


def test_check_points_alone_place_no_frame():
    world = {p: WORLD[p] for p in ["p0", "p1", "p2"]}
    out = fit_frames({"A": A}, world, check={"p0", "p1", "p2"})
    assert out.registrations == {}
    assert out.unfitted["A"].code == "registration.too_few_points"
    assert out.unfitted["A"].params["got"] == 0
