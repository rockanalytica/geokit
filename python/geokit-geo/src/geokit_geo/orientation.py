"""Attitudes of planes: Orientation sets, how tightly a set gathers, the
weights that undo a survey line's bias, and the density of Poles.

Attitudes are (N, 2) float64, degrees: the dip direction, clockwise from
north, then the dip below the horizontal, 0 to 90. Vectors are x east, y
north, z up. A Pole is an axis: it and its opposite are one, so a steep set
whose Poles stand on both sides of the net is still one set.

A **weight** is how many Attitudes a row stands for: 1 where none is given.

Sets and densities cross to TypeScript as JSON, the shapes set out in
``docs/orientation.md``; both languages read the same fixtures.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

import numpy as np

from geokit_geo.problem import Problem

#: The version of the JSON shapes this module reads and writes.
VERSION = 1

#: The most Attitudes the search for sets climbs from: it costs their square.
SAMPLE = 1000

#: Two axes closer than this (a cosine) are one: about 0.03 degrees.
_SAME = 1 - 1e-7


@dataclass(frozen=True)
class OrientationSet:
    """One set: its mean Attitude, how many Attitudes are in it, and its
    Fisher ``concentration`` (None where it has none, see
    :func:`fisher_concentration`)."""

    dip_direction: float
    dip: float
    count: int
    concentration: float | None = None


@dataclass(frozen=True)
class OrientationSets:
    """The sets found, by dip direction then dip, and for each Attitude the
    index of its set, or -1 for none. ``sampled`` says that the search
    climbed from a sample of the Attitudes, so a very small set may be
    missing."""

    sets: tuple[OrientationSet, ...]
    assigned: tuple[int, ...]
    sampled: bool = False

    def __post_init__(self) -> None:
        for s in self.sets:
            _check_attitude(s.dip_direction, s.dip)
            if s.count < 0:
                raise _invalid("a count must be zero or more")
            if s.concentration is not None and not (
                np.isfinite(s.concentration) and s.concentration >= 0
            ):
                raise _invalid("concentration must be a finite number, zero or more, or null")
        if any(not -1 <= i < len(self.sets) for i in self.assigned):
            raise _invalid("assigned names a set that is not there")

    def to_json(self) -> dict[str, Any]:
        """The JSON shape of ``docs/orientation.md``."""
        return {
            "version": VERSION,
            "sets": [
                {
                    "dipDirection": s.dip_direction,
                    "dip": s.dip,
                    "count": s.count,
                    "concentration": s.concentration,
                }
                for s in self.sets
            ],
            "assigned": list(self.assigned),
            "sampled": self.sampled,
        }

    @classmethod
    def from_json(cls, data: Any) -> OrientationSets:
        """Read the JSON shape; anything else is an ``orientation.invalid``
        Problem naming what is wrong."""
        _check_version(data, "Orientation sets are")
        sets, assigned, sampled = data.get("sets"), data.get("assigned"), data.get("sampled")
        if not isinstance(sets, list) or not all(isinstance(s, dict) for s in sets):
            raise _invalid("sets must be a list of objects")
        if not isinstance(assigned, list) or not all(_is_int(i) for i in assigned):
            raise _invalid("assigned must be a list of whole numbers")
        if not isinstance(sampled, bool):
            raise _invalid("sampled must be true or false")
        return cls(
            sets=tuple(
                OrientationSet(
                    dip_direction=_number(s.get("dipDirection"), "dipDirection"),
                    dip=_number(s.get("dip"), "dip"),
                    count=_whole(s.get("count"), "count"),
                    concentration=None
                    if s.get("concentration") is None
                    else _number(s["concentration"], "concentration"),
                )
                for s in sets
            ),
            assigned=tuple(assigned),
            sampled=sampled,
        )


# eq=False: the generated == would compare numpy arrays and raise
@dataclass(frozen=True, eq=False)
class PoleDensity:
    """How densely Poles gather, in multiples of an even spread, on a grid of
    the lower hemisphere: a row per plunge, 0 to 90, and a column per
    azimuth, 0 to under 360, each ``step`` degrees from the last. The mean
    over the hemisphere's area is 1."""

    step: float
    values: np.ndarray

    def __post_init__(self) -> None:
        rows = _grid_rows(self.step)
        values = np.asarray(self.values, np.float64)
        if values.shape != (rows + 1, 4 * rows):
            raise _invalid(f"a step of {self.step:g} needs {rows + 1} rows of {4 * rows} values")
        if not (np.isfinite(values).all() and (values >= 0).all()):
            raise _invalid("a density must be a finite number, zero or more")
        object.__setattr__(self, "values", values)

    def to_json(self) -> dict[str, Any]:
        """The JSON shape of ``docs/orientation.md``."""
        return {"version": VERSION, "step": self.step, "values": self.values.tolist()}

    @classmethod
    def from_json(cls, data: Any) -> PoleDensity:
        """Read the JSON shape; anything else is an ``orientation.invalid``
        Problem naming what is wrong."""
        _check_version(data, "a density is")
        rows = data.get("values")
        if not isinstance(rows, list) or not all(isinstance(r, list) for r in rows):
            raise _invalid("values must be a list of rows")
        if len({len(r) for r in rows}) != 1:
            raise _invalid("values must have rows of one length")
        values = np.array([[_number(v, "values") for v in r] for r in rows], np.float64)
        return cls(step=_number(data.get("step"), "step"), values=values)


def plane_normals(attitudes: np.ndarray) -> np.ndarray:
    """(N, 3) upward unit normals of (N, 2) Attitudes. The Pole of each, as a
    line that plunges, is its opposite."""
    direction, dip = np.radians(_attitudes(attitudes)).T
    return np.column_stack(
        [np.sin(dip) * np.sin(direction), np.sin(dip) * np.cos(direction), np.cos(dip)]
    )


def plane_attitudes(normals: np.ndarray) -> np.ndarray:
    """(N, 2) Attitudes from either normal of each plane, of any length but
    zero; a level plane has dip direction 0."""
    n = np.atleast_2d(np.asarray(normals, np.float64))
    if n.ndim != 2 or n.shape[1] != 3 or not np.isfinite(n).all():
        raise _invalid("normals must be finite, three to a row")
    length = np.linalg.norm(n, axis=1, keepdims=True)
    if (length == 0).any():
        raise _invalid("a normal has no length")
    n = n / length
    n = np.where(n[:, 2:] < 0, -n, n)
    # atan2, not acos of z: exact where the plane is nearly level
    flat = np.hypot(n[:, 0], n[:, 1])
    dip = np.degrees(np.arctan2(flat, n[:, 2]))
    direction = np.degrees(np.arctan2(n[:, 0], n[:, 1])) % 360
    # a hair below 0 comes back from % as 360 itself
    direction[(flat < 1e-12) | (direction == 360)] = 0
    return np.column_stack([direction, dip])


def find_sets(
    attitudes: np.ndarray,
    *,
    count: int | None = None,
    weights: np.ndarray | None = None,
    max_angle: float | None = None,
    bandwidth: float = 8.0,
    merge_angle: float = 10.0,
    min_count: int = 3,
    max_sets: int = 6,
    seed: int = 0,
) -> OrientationSets:
    """The Orientation sets of (N, 2) Attitudes.

    Without ``count`` their number is found: Poles climb to where Poles
    gather most (mean shift, with a kernel of ``bandwidth`` degrees), places
    within ``merge_angle`` are one, the ``max_sets`` largest are kept, and a
    set of fewer than ``min_count`` is no set. With ``count`` there are that
    many (k-means on axes, started from the places found).

    An Attitude goes to the nearest set, or to none when its Pole is more
    than ``max_angle`` degrees from every set's.

    The climb costs the square of the Attitudes, so it uses at most
    ``SAMPLE`` of them, drawn with ``seed``; every Attitude is then assigned.

    Problems: ``orientation.too_few`` (``need``, ``got``: fewer different
    Attitudes than sets asked for), ``orientation.invalid``.
    """
    normals = plane_normals(attitudes)
    w = _weights(weights, len(normals))
    _positive(bandwidth, "bandwidth")
    _positive(merge_angle, "merge_angle")
    if max_angle is not None:
        _positive(max_angle, "max_angle")
    if max_sets < 1 or (count is not None and count < 1):
        raise _invalid("the number of sets must be 1 or more")

    sampled = len(normals) > SAMPLE
    climb = slice(None)
    if sampled:
        climb = np.random.default_rng(seed).choice(len(normals), SAMPLE, replace=False)
    centres = _merged(_climb(normals[climb], w[climb], np.radians(bandwidth)), merge_angle)
    if len(centres):
        size = np.bincount(_nearest(normals, centres)[0], w, minlength=len(centres))
        centres = centres[np.argsort(-size, kind="stable")]

    if count is None:
        centres = _large_enough(normals, centres[:max_sets], max_angle, min_count)
        # onto the mean of what each gathered, once; which may leave some out of its reach
        centres = _means(normals, w, centres, max_angle)
        centres = _large_enough(normals, centres, max_angle, min_count)
    else:
        centres = _k_means(normals, w, _spread(normals, centres[:count], count))

    assigned = _assign(normals, centres, max_angle)
    centres = _means(normals, w, centres, max_angle)
    places = plane_attitudes(centres) if len(centres) else np.empty((0, 2))
    order = [int(i) for i in np.lexsort((places[:, 1], places[:, 0])) if (assigned == i).any()]
    index = np.full(len(centres) + 1, -1)  # the last stands for -1, no set
    index[order] = np.arange(len(order))
    return OrientationSets(
        sets=tuple(
            OrientationSet(
                dip_direction=float(places[i, 0]),
                dip=float(places[i, 1]),
                count=int((assigned == i).sum()),
                concentration=_concentration(normals[assigned == i], w[assigned == i]),
            )
            for i in order
        ),
        assigned=tuple(index[assigned].tolist()),
        sampled=sampled,
    )


def fisher_concentration(
    attitudes: np.ndarray, *, weights: np.ndarray | None = None
) -> float | None:
    """How tightly the Poles of one set gather: Fisher's (1953) estimate
    ``(N - 1) / (N - R)``, with N the sum of the weights and R the length of
    the weighted sum of the Poles, all turned to one side. The larger, the
    tighter. None for fewer than three Attitudes, or when all are the same."""
    normals = plane_normals(attitudes)
    return _concentration(normals, _weights(weights, len(normals)))


def sampling_weights(
    attitudes: np.ndarray,
    azimuth: float | np.ndarray,
    plunge: float | np.ndarray,
    *,
    max_weight: float = 6.0,
) -> np.ndarray:
    """(N,) weights that undo the bias of measuring along a straight line
    (Terzaghi 1965): a line meets fewer of the planes that lie along it, so
    each counts ``1 / |cos|`` of the angle between its Pole and the line, at
    most ``max_weight``. The line's azimuth and plunge are one for all the
    Attitudes, or one each. The weights' mean is 1."""
    normals = plane_normals(attitudes)
    if not (np.isfinite(max_weight) and max_weight >= 1):
        raise _invalid("max_weight must be 1 or more")
    a, p = np.radians(np.asarray(azimuth, np.float64)), np.radians(np.asarray(plunge, np.float64))
    if not (np.isfinite(a).all() and np.isfinite(p).all()):
        raise _invalid("the line's direction must be finite")
    if any(v.shape not in ((), (len(normals),)) for v in (a, p)):
        raise _invalid("the line needs one direction, or one per Attitude")
    line = np.stack(
        np.broadcast_arrays(np.cos(p) * np.sin(a), np.cos(p) * np.cos(a), -np.sin(p)), axis=-1
    )
    out = 1 / np.maximum(np.abs((normals * line).sum(axis=1)), 1 / max_weight)
    return out / out.mean() if len(out) else out


def pole_density(
    attitudes: np.ndarray,
    *,
    weights: np.ndarray | None = None,
    bandwidth: float = 8.0,
    step: float = 3.0,
) -> PoleDensity:
    """The density of the Poles, worked out on the sphere, so that no
    projection changes it.

    Each Pole is spread by a Fisher kernel, on it and on its opposite, whose
    standard deviation is about ``bandwidth`` degrees. ``step`` divides 90
    and should be well under ``bandwidth``. The cost is the Attitudes times
    the grid's places (3,720 at 3 degrees).
    """
    normals = plane_normals(attitudes)
    w = _weights(weights, len(normals))
    if not w.sum() > 0:
        raise _invalid("a density needs at least one Attitude")
    _positive(bandwidth, "bandwidth")
    rows = _grid_rows(step)
    plunge = np.radians(np.arange(rows + 1) * step)
    azimuth = np.radians(np.arange(4 * rows) * step)
    p, a = (v.ravel() for v in np.meshgrid(plunge, azimuth, indexing="ij"))
    places = np.column_stack([np.cos(p) * np.sin(a), np.cos(p) * np.cos(a), -np.sin(p)])
    # k cosh(k c) / sinh(k), whose mean over the sphere is 1, written so that
    # a large k does not overflow
    k = 1 / np.radians(bandwidth) ** 2
    total = np.zeros(len(places))
    for at in range(0, len(normals), 2000):  # in parts, to bound the memory
        c = np.abs(places @ normals[at : at + 2000].T)
        total += (np.exp(k * (c - 1)) + np.exp(-k * (c + 1))) @ w[at : at + 2000]
    total *= k / (1 - np.exp(-2 * k)) / w.sum()
    return PoleDensity(step=float(step), values=total.reshape(rows + 1, 4 * rows))


def _climb(axes: np.ndarray, w: np.ndarray, bandwidth: float) -> np.ndarray:
    """Mean shift on axes: every one climbs to the place its neighbours
    gather about, each neighbour turned to its side first."""
    at = axes.copy()
    for _ in range(100):
        cos = np.clip(at @ axes.T, -1, 1)
        pull = np.exp(-0.5 * (np.arccos(np.abs(cos)) / bandwidth) ** 2) * np.sign(cos) * w
        new = pull @ axes
        length = np.linalg.norm(new, axis=1, keepdims=True)
        new = np.where(length > 1e-12, new / np.maximum(length, 1e-12), at)
        moved = np.linalg.norm(np.cross(at, new), axis=1)
        at = new
        if not len(at) or moved.max() < 1e-5:
            break
    return at


def _merged(centres: np.ndarray, angle: float) -> np.ndarray:
    """The centres, leaving out each within ``angle`` degrees of one before it."""
    near = np.cos(np.radians(angle))
    kept = np.empty((0, 3))
    for c in centres:
        if not (np.abs(kept @ c) > near).any():
            kept = np.vstack([kept, c])
    return kept


def _spread(axes: np.ndarray, centres: np.ndarray, count: int) -> np.ndarray:
    """``count`` centres: those given, then the axis farthest from all so far."""
    while len(centres) < count:
        cos = np.abs(axes @ centres.T).max(axis=1) if len(centres) else np.zeros(len(axes))
        if not len(axes) or cos.min() > _SAME:
            raise Problem(
                "orientation.too_few",
                f"{count} sets need {count} different Attitudes, got {len(centres)}",
                need=count,
                got=len(centres),
            )
        centres = np.vstack([centres, axes[cos.argmin()]])
    return centres


def _k_means(axes: np.ndarray, w: np.ndarray, centres: np.ndarray) -> np.ndarray:
    """k-means on axes: each to the nearest centre, each centre to its axes' mean."""
    last = None
    for _ in range(100):
        nearest, _cos = _nearest(axes, centres)
        if last is not None and (nearest == last).all():
            break
        last = nearest
        centres = _means(axes, w, centres, None)
    return centres


def _nearest(axes: np.ndarray, centres: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """For each axis, the nearest centre and the cosine of the angle to it."""
    cos = np.abs(axes @ centres.T)
    nearest = cos.argmax(axis=1)
    return nearest, cos[np.arange(len(axes)), nearest]


def _assign(axes: np.ndarray, centres: np.ndarray, max_angle: float | None) -> np.ndarray:
    """For each axis the index of its centre, or -1."""
    if not len(centres):
        return np.full(len(axes), -1)
    nearest, cos = _nearest(axes, centres)
    if max_angle is not None:
        nearest = np.where(cos < np.cos(np.radians(max_angle)), -1, nearest)
    return nearest


def _large_enough(
    axes: np.ndarray, centres: np.ndarray, max_angle: float | None, min_count: int
) -> np.ndarray:
    """The centres that ``min_count`` axes or more go to."""
    while len(centres):
        size = np.bincount(_assign(axes, centres, max_angle) + 1, minlength=len(centres) + 1)[1:]
        if (size >= min_count).all():
            break
        centres = centres[size >= min_count]
    return centres


def _means(
    axes: np.ndarray, w: np.ndarray, centres: np.ndarray, max_angle: float | None
) -> np.ndarray:
    """Each centre moved to the mean of its axes; one with none stays."""
    assigned = _assign(axes, centres, max_angle)
    out = centres.copy()
    for i in range(len(centres)):
        mine = assigned == i
        if w[mine].sum() > 0:
            out[i] = _mean_axis(axes[mine], w[mine])
    return out


def _mean_axis(axes: np.ndarray, w: np.ndarray) -> np.ndarray:
    """The mean of axes, whichever way each points: the first eigenvector of
    their weighted scatter."""
    return np.linalg.eigh((axes * w[:, None]).T @ axes)[1][:, -1]


def _concentration(axes: np.ndarray, w: np.ndarray) -> float | None:
    total = float(w.sum())
    if len(axes) < 3 or total <= 1:
        return None
    mean = _mean_axis(axes, w)
    one_side = np.where((axes @ mean)[:, None] < 0, -axes, axes)
    short = total - float(np.linalg.norm(w @ one_side))
    return None if short < 1e-9 * total else (total - 1) / short


def _attitudes(value: np.ndarray) -> np.ndarray:
    a = np.asarray(value, np.float64)
    if a.size == 0:
        return np.empty((0, 2))
    if a.ndim != 2 or a.shape[1] != 2:
        raise _invalid("Attitudes must be two to a row: dip direction, dip")
    if not np.isfinite(a).all():
        raise _invalid("an Attitude is not finite")
    if (a[:, 1] < 0).any() or (a[:, 1] > 90).any():
        raise _invalid("a dip must be from 0 to 90")
    return a


def _weights(value: np.ndarray | None, n: int) -> np.ndarray:
    if value is None:
        return np.ones(n)
    w = np.asarray(value, np.float64)
    if w.shape != (n,):
        raise _invalid("there must be one weight per Attitude")
    if not (np.isfinite(w).all() and (w >= 0).all()):
        raise _invalid("a weight must be a finite number, zero or more")
    return w


def _grid_rows(step: float) -> int:
    """How many steps make 90 degrees."""
    _positive(step, "step")
    rows = round(90 / step)
    if rows < 1 or abs(rows * step - 90) > 1e-9:
        raise _invalid("step must divide 90")
    return rows


def _check_attitude(direction: float, dip: float) -> None:
    if not (0 <= direction < 360 and 0 <= dip <= 90):
        raise _invalid("a set needs a dip direction from 0 to under 360 and a dip from 0 to 90")


def _check_version(data: Any, what: str) -> None:
    if not isinstance(data, dict):
        raise _invalid(f"{what} a JSON object")
    if isinstance(data.get("version"), bool) or data.get("version") != VERSION:
        raise _invalid(f"version must be {VERSION}")


def _positive(value: float, what: str) -> None:
    if not (np.isfinite(value) and value > 0):
        raise _invalid(f"{what} must be a positive number")


def _is_int(value: Any) -> bool:
    return isinstance(value, int) and not isinstance(value, bool)


def _whole(value: Any, what: str) -> int:
    if not _is_int(value):
        raise _invalid(f"{what} must be a whole number")
    return value


def _number(value: Any, what: str) -> float:
    if isinstance(value, bool) or not isinstance(value, int | float) or not np.isfinite(value):
        raise _invalid(f"{what} must be a finite number")
    return float(value)


def _invalid(reason: str) -> Problem:
    return Problem("orientation.invalid", f"not valid orientation data: {reason}", reason=reason)
