"""Fits against known transforms, and the JSON shape."""

import json
import pickle

import numpy as np
import pytest

from geokit_geo.problem import Problem
from geokit_geo.registration import Registration, RegistrationPoint, fit

RNG = np.random.default_rng(7)


def _rotation(angles: tuple[float, float, float]) -> np.ndarray:
    a, b, c = angles
    rx = np.array([[1, 0, 0], [0, np.cos(a), -np.sin(a)], [0, np.sin(a), np.cos(a)]])
    ry = np.array([[np.cos(b), 0, np.sin(b)], [0, 1, 0], [-np.sin(b), 0, np.cos(b)]])
    rz = np.array([[np.cos(c), -np.sin(c), 0], [np.sin(c), np.cos(c), 0], [0, 0, 1]])
    return rz @ ry @ rx


def _points(src, dst, use=None) -> list[RegistrationPoint]:
    use = use or {}
    return [
        RegistrationPoint(f"p{i}", tuple(s), tuple(d), use.get(i, "control"))
        for i, (s, d) in enumerate(zip(src, dst, strict=True))
    ]


# A Frame 1.5 times too small, turned and far from World zero
SCALE = 1.5
TURN = _rotation((0.1, -0.2, 0.7))
SHIFT = np.array([500_300.0, 7_000_400.0, 820.0])
SRC = RNG.uniform(-50, 50, (12, 3))
DST = SCALE * SRC @ TURN.T + SHIFT


def test_recovers_a_3d_similarity():
    r = fit("similarity3d", _points(SRC, DST), crs="EPSG:31983")
    assert np.allclose(r.linear, SCALE * TURN, atol=1e-10)
    assert np.allclose(r.translation, SHIFT, atol=1e-6)
    assert r.scale == pytest.approx(SCALE)
    assert r.rms_fit == pytest.approx(0, abs=1e-6)
    assert r.rms_check is None
    assert r.crs == "EPSG:31983"
    assert np.allclose(r.apply(SRC), DST, atol=1e-6)


def test_the_rotation_is_never_a_reflection():
    mirrored = DST * np.array([1, 1, -1])
    r = fit("similarity3d", _points(SRC, mirrored))
    assert np.linalg.det(r.linear) > 0


def test_residuals_are_placed_less_world_and_check_points_stay_out():
    dst = DST.copy()
    dst[3] += [0.0, 0.0, 9.0]  # a check point far off
    r = fit("similarity3d", _points(SRC, dst, {3: "check"}))
    assert r.rms_fit == pytest.approx(0, abs=1e-6)
    assert r.points[3].residual == pytest.approx((0.0, 0.0, -9.0), abs=1e-6)
    assert r.rms_check == pytest.approx(9.0)


def test_rms_fit_is_over_the_control_points():
    noise = RNG.normal(0, 0.01, DST.shape)
    r = fit("similarity3d", _points(SRC, DST + noise))
    res = np.array([p.residual for p in r.points])
    assert r.rms_fit == pytest.approx(np.sqrt((res**2).sum(1).mean()))
    assert 0.005 < r.rms_fit < 0.03


def test_a_robust_fit_rejects_the_points_that_disagree():
    dst = DST + RNG.normal(0, 0.01, DST.shape)
    dst[[2, 8]] += [40.0, -25.0, 5.0]
    r = fit("similarity3d", _points(SRC, dst), max_error=0.5)
    assert [p.rejected for p in r.points] == [i in (2, 8) for i in range(12)]
    assert np.allclose(r.linear, SCALE * TURN, atol=1e-3)
    assert r.rms_fit < 0.03
    assert np.linalg.norm(r.points[2].residual) > 10


def test_a_robust_fit_with_no_agreement_is_a_problem():
    dst = DST + RNG.normal(0, 30, DST.shape)
    with pytest.raises(Problem) as e:
        fit("similarity3d", _points(SRC, dst), max_error=0.01)
    assert e.value.code == "registration.no_consensus"
    assert e.value.params["need"] == 3


def test_too_few_control_points():
    with pytest.raises(Problem) as e:
        fit("similarity3d", _points(SRC[:3], DST[:3], {2: "check"}))
    assert e.value.code == "registration.too_few_points"
    assert e.value.params == {"model": "similarity3d", "need": 3, "got": 2}


def test_points_on_one_line_are_degenerate():
    line = np.outer(np.arange(5.0), [1.0, 2.0, 3.0])
    with pytest.raises(Problem) as e:
        fit("similarity3d", _points(line, line))
    assert e.value.code == "registration.degenerate"


def test_points_on_one_plane_fit_in_3d():
    flat = SRC * np.array([1, 1, 0])
    r = fit("similarity3d", _points(flat, SCALE * flat @ TURN.T + SHIFT))
    assert np.allclose(r.linear, SCALE * TURN, atol=1e-9)


def test_recovers_a_2d_similarity_and_passes_heights_through():
    a = 0.4
    turn = np.array([[np.cos(a), -np.sin(a)], [np.sin(a), np.cos(a)]])
    src = SRC[:, :2]
    dst = 0.25 * src @ turn.T + [300.0, -40.0]
    r = fit("similarity2d", _points(src[:2], dst[:2]))
    assert np.allclose(r.linear, 0.25 * turn)
    out = r.apply(np.array([[*src[5], 123.0]]))
    assert np.allclose(out, [[*dst[5], 123.0]])


def test_recovers_an_affine():
    linear = np.array([[1.2, 0.3], [-0.1, 0.8]])
    src = SRC[:, :2]
    dst = src @ linear.T + [10.0, 20.0]
    r = fit("affine2d", _points(src, dst))
    assert np.allclose(r.linear, linear)
    assert np.allclose(r.translation, [10.0, 20.0])
    assert r.scale == pytest.approx(np.sqrt(np.linalg.det(linear)))


def test_points_of_the_wrong_size_are_invalid():
    with pytest.raises(Problem) as e:
        fit("affine2d", _points(SRC, DST))
    assert e.value.code == "registration.invalid"


def test_survives_json_and_pickle():
    r = fit("similarity3d", _points(SRC, DST, {0: "check"}), crs="EPSG:31983", max_error=1.0)
    text = json.dumps(r.to_json())
    back = Registration.from_json(json.loads(text))
    assert back.to_json() == r.to_json()
    assert pickle.loads(pickle.dumps(back)).to_json() == r.to_json()


def test_every_registration_python_makes_is_one_the_readers_accept():
    points = _points(SRC[:4], DST[:4])
    twice = [*points, RegistrationPoint("p0", tuple(SRC[5]), tuple(DST[5]))]
    for bad in ({"points": twice}, {"points": points, "crs": ""}):
        with pytest.raises(Problem) as e:
            fit("similarity3d", **bad)
        assert e.value.code == "registration.invalid"
    with pytest.raises(Problem) as e:
        Registration("similarity3d", np.eye(3), np.zeros(3), rms_fit=float("inf"))
    assert e.value.code == "registration.invalid"


def test_a_point_that_is_not_finite_is_invalid_whatever_its_use():
    dst = DST.copy()
    dst[0] = np.nan
    with pytest.raises(Problem) as e:
        fit("similarity3d", _points(SRC, dst, {0: "check"}))
    assert e.value.code == "registration.invalid"


def test_a_robust_fit_keeps_its_last_good_transform_when_a_refit_is_degenerate(monkeypatch):
    import geokit_geo.registration as module

    solve = module._solve

    def minimal_only(model, src, dst):
        if len(src) > module._NEED[model]:
            raise Problem("registration.degenerate", "on one line", model=model)
        return solve(model, src, dst)

    monkeypatch.setattr(module, "_solve", minimal_only)
    r = fit("similarity3d", _points(SRC, DST), max_error=1.0)
    assert np.allclose(r.apply(SRC), DST, atol=1e-6)


def test_registrations_compare_without_raising():
    a = fit("similarity3d", _points(SRC, DST))
    b = fit("similarity3d", _points(SRC, DST))
    assert a == a
    assert a != b  # compared by identity: the numbers are compared through to_json
    assert len({a, b}) == 2
