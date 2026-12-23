import time

import numpy as np
import pytest

from geokit_geo import (
    Problem,
    find_sets,
    fisher_concentration,
    plane_attitudes,
    plane_normals,
    pole_density,
    sampling_weights,
)


def fisher_sample(direction, dip, k, n, seed):
    """n Attitudes whose Poles gather about one, as Fisher's distribution does."""
    rng = np.random.default_rng(seed)
    cos = 1 + np.log(rng.uniform(np.exp(-2 * k), 1, n)) / k
    turn = rng.uniform(0, 2 * np.pi, n)
    sin = np.sqrt(1 - cos**2)
    axis = plane_normals(np.array([[direction, dip]]))[0]
    side = np.cross(axis, [0, 0, 1] if abs(axis[2]) < 0.9 else [1, 0, 0])
    side /= np.linalg.norm(side)
    other = np.cross(axis, side)
    flat = np.cos(turn)[:, None] * side + np.sin(turn)[:, None] * other
    return plane_attitudes(cos[:, None] * axis + sin[:, None] * flat)


def apart(a, b):
    """The angle between two planes, degrees."""
    n = plane_normals(np.array([a, b], float))
    return np.degrees(np.arccos(min(1, abs(n[0] @ n[1]))))


# the first set's Poles stand on both sides of the net's edge
ACROSS = fisher_sample(90, 89, 150, 120, 1)
OTHER = fisher_sample(200, 40, 150, 80, 2)
BOTH = np.vstack([ACROSS, OTHER])


def test_attitudes_and_normals_agree():
    a = np.array([[0, 0], [0, 45], [90, 90], [135, 1e-7], [359.5, 30]])
    n = plane_normals(a)
    assert np.allclose(n[1], [0, np.sqrt(0.5), np.sqrt(0.5)])
    assert np.allclose(plane_attitudes(n), a, atol=1e-9)
    assert np.allclose(plane_attitudes(-5 * n[1:2]), a[1:2])


def test_a_direction_a_hair_before_north_is_not_360():
    assert plane_attitudes(np.array([[-1e-17, 1.0, 1.0]]))[0, 0] == 0


@pytest.mark.parametrize("count", [None, 2])
def test_finds_two_sets_one_across_the_edge(count):
    assert len(set((ACROSS[:, 0] // 180).tolist())) == 2  # it does straddle it
    r = find_sets(BOTH, count=count)
    assert [s.count for s in r.sets] == [120, 80]
    assert apart((r.sets[0].dip_direction, r.sets[0].dip), (90, 89)) < 1
    assert apart((r.sets[1].dip_direction, r.sets[1].dip), (200, 40)) < 1
    assert r.assigned == (0,) * 120 + (1,) * 80
    assert not r.sampled
    for s in r.sets:
        assert 110 < s.concentration < 200


def test_sets_do_not_depend_on_how_the_rows_are_ordered():
    order = np.random.default_rng(3).permutation(len(BOTH))
    a, b = find_sets(BOTH), find_sets(BOTH[order])
    assert [s.count for s in a.sets] == [s.count for s in b.sets]
    assert np.array_equal(np.array(a.assigned)[order], b.assigned)


def test_an_attitude_far_from_every_set_belongs_to_none():
    r = find_sets(np.vstack([BOTH, [[320, 60]]]), max_angle=25)
    assert len(r.sets) == 2
    assert r.assigned[-1] == -1
    assert find_sets(np.vstack([BOTH, [[320, 60]]])).assigned[-1] != -1


def test_too_few_to_be_a_set():
    assert find_sets(np.empty((0, 2))).sets == ()
    r = find_sets(np.array([[10, 20], [100, 80]]))
    assert r.sets == () and r.assigned == (-1, -1)


def test_no_set_is_too_small_once_the_far_ones_are_left_out():
    for seed in range(20):
        rng = np.random.default_rng(seed)
        scattered = np.column_stack([rng.uniform(0, 360, 60), rng.uniform(0, 90, 60)])
        r = find_sets(scattered, max_angle=5)
        assert all(s.count >= 3 for s in r.sets)
        assert sum(s.count for s in r.sets) == sum(i >= 0 for i in r.assigned)


def test_more_sets_asked_for_than_there_are_attitudes():
    # vertical planes facing opposite ways are one plane
    with pytest.raises(Problem) as e:
        find_sets(np.array([[0, 90], [180, 90], [0, 90]]), count=2)
    assert e.value.code == "orientation.too_few"
    assert e.value.params == {"need": 2, "got": 1}
    assert len(find_sets(np.array([[0, 90], [90, 90], [0, 10]]), count=3).sets) == 3


def test_a_weight_of_zero_counts_for_nothing():
    w = np.r_[np.ones(120), np.zeros(80)]
    r = find_sets(BOTH, weights=w, count=1)
    assert apart((r.sets[0].dip_direction, r.sets[0].dip), (90, 89)) < 1


def test_a_hundred_thousand_attitudes_in_under_five_seconds():
    many = np.vstack(
        [fisher_sample(90, 89, 150, 60_000, 4), fisher_sample(200, 40, 150, 40_000, 5)]
    )
    start = time.perf_counter()
    r = find_sets(many)
    assert time.perf_counter() - start < 5
    assert r.sampled
    assert len(r.sets) == 2
    assert apart((r.sets[0].dip_direction, r.sets[0].dip), (90, 89)) < 0.2


@pytest.mark.parametrize("k", [20, 100, 500])
def test_concentration_is_that_of_the_sample(k):
    assert fisher_concentration(fisher_sample(90, 89, k, 5000, 6)) == pytest.approx(k, rel=0.06)


def test_concentration_where_there_is_none():
    assert fisher_concentration(np.array([[10, 20], [12, 21]])) is None
    assert fisher_concentration(np.array([[10, 20]] * 5)) is None


def test_a_weight_is_so_many_rows():
    a = fisher_sample(30, 60, 50, 40, 7)
    twice = fisher_concentration(a, weights=np.full(40, 2.0))
    assert twice == pytest.approx(fisher_concentration(np.vstack([a, a])))


def test_sampling_weights():
    # a level line to the east: square to a plane dipping 90 toward it, 60
    # degrees from the Pole of one facing 60 away, and along one facing north
    w = sampling_weights(np.array([[90, 90], [30, 90], [0, 90]]), 90, 0, max_weight=5)
    assert np.allclose(w / w[0], [1, 2, 5])
    assert w.mean() == pytest.approx(1)
    # its opposite is the same line, and each row may have its own
    assert np.allclose(
        w, sampling_weights([[90, 90], [30, 90], [0, 90]], [270] * 3, [0] * 3, max_weight=5)
    )


@pytest.mark.parametrize("bandwidth", [2, 8, 40])
def test_density_averages_one_over_the_hemisphere(bandwidth):
    step = 1 if bandwidth == 2 else 3
    d = pole_density(BOTH, bandwidth=bandwidth, step=step)
    area = np.cos(np.radians(np.arange(d.values.shape[0]) * step))
    area[0] /= 2
    mean = (d.values.mean(axis=1) * area).sum() / area.sum()
    assert mean == pytest.approx(1, abs=0.01)


def test_density_is_highest_at_the_pole_and_the_same_on_both_edges():
    d = pole_density(fisher_sample(200, 40, 150, 200, 8))
    row, col = np.unravel_index(d.values.argmax(), d.values.shape)
    assert (col * 3, row * 3) == (pytest.approx(20, abs=3), pytest.approx(50, abs=3))
    d = pole_density(ACROSS)
    assert np.allclose(d.values[0, :60], d.values[0, 60:])
    assert np.allclose(d.values[-1], d.values[-1, 0])


@pytest.mark.parametrize(
    "call",
    [
        lambda: find_sets(np.array([[10, 95]])),
        lambda: find_sets(np.array([[10, np.nan]])),
        lambda: find_sets(np.array([10, 20, 30])),
        lambda: find_sets(BOTH, weights=np.ones(3)),
        lambda: find_sets(BOTH, weights=-np.ones(200)),
        lambda: find_sets(BOTH, count=0),
        lambda: find_sets(BOTH, bandwidth=0),
        lambda: pole_density(BOTH, step=7),
        lambda: pole_density(np.empty((0, 2))),
        lambda: sampling_weights(BOTH, [1, 2], 0),
        lambda: plane_attitudes(np.zeros((1, 3))),
    ],
)
def test_refuses_what_is_not_orientation_data(call):
    with pytest.raises(Problem) as e:
        call()
    assert e.value.code == "orientation.invalid"
