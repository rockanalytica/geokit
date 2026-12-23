import json
from pathlib import Path

import numpy as np
import pytest

from geokit_geo import (
    Problem,
    estimate_normals,
    facets_from_json,
    facets_to_json,
    fit_facet,
    grow_facet,
    plane_normals,
)

FIXTURES = Path(__file__).parents[3] / "fixtures" / "facets"
UTM = np.array([500_300.0, 7_000_400.0, 820.0])


@pytest.mark.parametrize("path", sorted(FIXTURES.glob("valid/*.json")), ids=lambda p: p.stem)
def test_reads_and_writes_the_fixtures_typescript_reads(path):
    data = json.loads(path.read_text("utf8"))
    assert facets_to_json(facets_from_json(data)) == data


@pytest.mark.parametrize("path", sorted(FIXTURES.glob("invalid/*.json")), ids=lambda p: p.stem)
def test_refuses_the_fixtures_typescript_refuses(path):
    assert code(lambda: facets_from_json(json.loads(path.read_text("utf8")))) == "facet.invalid"


def near(offset):
    return UTM + np.array(offset)


def code(call):
    with pytest.raises(Problem) as e:
        call()
    return e.value.code


def plane(direction, dip, n=4000, half=5.0, noise=0.02, centre=UTM, seed=0):
    """Points on a square of a plane, ``half`` to each side."""
    rng = np.random.default_rng(seed)
    normal = plane_normals(np.array([[direction, dip]]))[0]
    a, d = np.radians(direction), np.radians(dip)
    down = np.array([np.sin(a) * np.cos(d), np.cos(a) * np.cos(d), -np.sin(d)])
    along = np.cross(normal, down)
    s = rng.uniform(-half, half, (n, 2))
    return centre + s @ np.stack([along, down]) + rng.normal(0, noise, n)[:, None] * normal


def apart(facet, direction, dip):
    a, b = plane_normals(np.array([[facet.dip_direction, facet.dip], [direction, dip]]))
    return np.degrees(np.arccos(min(1, abs(a @ b))))


class TestFit:
    @classmethod
    def setup_class(cls):
        pytest.importorskip("scipy")

    @pytest.mark.parametrize(("direction", "dip"), [(0, 0), (90, 45), (215, 72), (358, 90)])
    def test_finds_the_plane_among_strays(self, direction, dip):
        on = plane(direction, dip)
        strays = UTM + np.random.default_rng(1).uniform(-5, 5, (2500, 3))
        facet, used = fit_facet(np.vstack([on, strays]))
        assert apart(facet, direction, dip) < 0.5
        assert facet.count == len(used)
        assert (used < len(on)).sum() > 0.95 * len(on)
        assert facet.rms < 0.03

    def test_outline_and_centre_lie_on_its_plane(self):
        facet, _ = fit_facet(plane(120, 60))
        normal = plane_normals(np.array([[facet.dip_direction, facet.dip]]))[0]
        corners = np.array(facet.outline)
        assert np.abs((corners - facet.centre) @ normal).max() < 1e-6
        assert np.abs(np.array(facet.centre) - UTM).max() < 0.3
        # a square 10 across, nearly all of it
        ring = np.roll(corners, -1, axis=0) - facet.centre
        area = np.cross(corners - facet.centre, ring).sum(axis=0) @ normal / 2
        assert 97 < abs(area) < 100.5

    def test_an_exact_plane_of_three_points(self):
        facet, used = fit_facet(np.array([[0, 0, 0], [1, 0, 0], [0, 1, 0]]) + UTM)
        assert (facet.dip, facet.count, len(facet.outline)) == (0, 3, 3)
        assert used.tolist() == [0, 1, 2]

    def test_refuses_what_has_no_plane(self):
        line = UTM + np.arange(9)[:, None] * [1.0, 2.0, 3.0]
        assert code(lambda: fit_facet(line)) == "facet.degenerate"
        assert code(lambda: fit_facet(np.tile(UTM, (9, 1)))) == "facet.degenerate"
        assert code(lambda: fit_facet(line[:2])) == "facet.too_few"
        assert code(lambda: fit_facet(plane(0, 0), max_distance=0)) == "facet.invalid"


class TestGrow:
    @classmethod
    def setup_class(cls):
        pytest.importorskip("scipy")

    def test_fills_its_face_and_stops_at_the_next(self):
        # two walls that meet along a line, and scatter about them
        a = plane(90, 60, half=4)
        b = plane(180, 70, half=4, centre=near([6, -5, 0]), seed=1)
        points = np.vstack([a, b, UTM + np.random.default_rng(2).uniform(-8, 8, (800, 3))])
        normals, _ = estimate_normals(points)
        facet, on = grow_facet(points, near([0.1, 0.2, 0]), 1, 0.06, normals=normals)
        assert apart(facet, 90, 60) < 0.5
        assert (on < len(a)).sum() > 0.93 * len(a)
        assert (on >= len(a)).sum() < 0.03 * len(on)

    def test_crosses_a_small_gap_and_not_a_wide_one(self):
        points = plane(0, 0, n=20_000)
        x = points[:, 0] - UTM[0]
        seed = near([-2, 0, 0])
        small = points[np.abs(x) > 0.2]
        assert len(grow_facet(small, seed, 1, 0.1)[1]) > 0.99 * len(small)
        wide = points[np.abs(x) > 0.8]
        grown = grow_facet(wide, seed, 1, 0.1)[1]
        assert (wide[grown, 0] < UTM[0]).all()
        assert len(grown) > 0.48 * len(wide)

    def test_leaves_out_what_is_skipped(self):
        points = plane(0, 0)
        skip = points[:, 0] > UTM[0]
        facet, on = grow_facet(points, near([-2, 0, 0]), 1, 0.1, skip=skip)
        assert not skip[on].any()
        assert max(p[0] for p in facet.outline) <= UTM[0]
        assert code(lambda: grow_facet(points, near([3, 0, 0]), 1, 0.1, skip=skip)) == (
            "facet.too_few"
        )

    def test_says_when_the_seed_is_off_the_surface_or_on_rough_ground(self):
        points = plane(0, 0)
        assert code(lambda: grow_facet(points, near([0, 0, 9]), 1, 0.1)) == "facet.too_few"
        rough = UTM + np.random.default_rng(0).uniform(-2, 2, (3000, 3))
        assert code(lambda: grow_facet(rough, UTM, 1, 0.05)) == "facet.not_flat"

    @pytest.mark.parametrize(
        "bad",
        [
            {"radius": 0},
            {"max_distance": -1},
            {"seed": [0, 0]},
            {"skip": [True]},
            {"normals": np.zeros((2, 3))},
        ],
    )
    def test_refuses_what_it_cannot_use(self, bad):
        given = {"seed": UTM, "radius": 1, "max_distance": 0.1, **bad}
        assert code(lambda: grow_facet(plane(0, 0), **given)) == "facet.invalid"
