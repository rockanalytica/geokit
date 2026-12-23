"""Facets: flat pieces of a surface, fitted to its points, or grown from a
place on it.

A fit has to stand points that are not on the plane: vegetation, the edge of
the next face. So it starts from the plane that half the points lie nearest
to, of many through three of them (least median of squares, Rousseeuw 1984),
and is then the least-squares plane of the points that agree with it.
Growing is the region growing of Rabbani, van den Heuvel and Vosselman
(2006), with the plane fitted again as it spreads.

Facets cross to TypeScript as JSON, the shape set out in ``docs/facets.md``;
both languages read the same fixtures. Fitting needs the ``clouds`` extra;
reading and writing the JSON does not.
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from typing import Any

import numpy as np

from geokit_geo.clouds import _checked, _sampled, cell_keys
from geokit_geo.extras import need
from geokit_geo.orientation import plane_attitudes
from geokit_geo.problem import Problem

#: The version of the JSON shape this module reads and writes.
VERSION = 1

#: Planes through three points tried by a fit: with half the points astray,
#: the odds that none of them is a good one are 1 in 10^17.
_TRIES = 300

#: How many times a growing Facet's plane is fitted again, at most.
_ROUNDS = 50


@dataclass(frozen=True)
class Facet:
    """Its Attitude; its ``centre`` and its convex ``outline``, both on its
    plane, World coordinates; the ``count`` of points it was fitted to, and
    their root-mean-square distance from it."""

    dip_direction: float
    dip: float
    centre: tuple[float, float, float]
    outline: tuple[tuple[float, float, float], ...]
    count: int
    rms: float

    def to_json(self) -> dict[str, Any]:
        return {
            "dipDirection": self.dip_direction,
            "dip": self.dip,
            "centre": list(self.centre),
            "outline": [list(p) for p in self.outline],
            "count": self.count,
            "rms": self.rms,
        }


def facets_to_json(facets: Sequence[Facet]) -> dict[str, Any]:
    return {"version": VERSION, "facets": [f.to_json() for f in facets]}


def facets_from_json(data: Any) -> tuple[Facet, ...]:
    """Raises the Problem ``facet.invalid`` for anything else."""
    if not isinstance(data, dict) or not isinstance(data.get("facets"), list):
        raise _invalid("they are a JSON object with a list of facets")
    if isinstance(data.get("version"), bool) or data.get("version") != VERSION:
        raise _invalid(f"version must be {VERSION}")
    return tuple(_facet(f) for f in data["facets"])


def _facet(data: Any) -> Facet:
    if not isinstance(data, dict):
        raise _invalid("a facet is a JSON object")
    outline, count = data.get("outline"), data.get("count")
    if not isinstance(outline, list) or len(outline) < 3:
        raise _invalid("an outline has 3 corners or more")
    if isinstance(count, bool) or not isinstance(count, int) or count < 0:
        raise _invalid("count must be a whole number")
    direction, dip = _number(data.get("dipDirection")), _number(data.get("dip"))
    rms = _number(data.get("rms"))
    if not (0 <= direction < 360 and 0 <= dip <= 90 and rms >= 0):
        raise _invalid(
            "a dip direction is from 0 to under 360, a dip from 0 to 90, an rms not negative"
        )
    return Facet(
        direction, dip, _place(data.get("centre")), tuple(map(_place, outline)), count, rms
    )


def fit_facet(points: np.ndarray, max_distance: float | None = None) -> tuple[Facet, np.ndarray]:
    """The Facet through most of ``points``, (N, 3), and the indices of those
    it was fitted to. The rest lie farther than ``max_distance`` from it:
    where that is not given, than 2.5 times the spread of the half nearest
    to it. As many as half may be astray.

    Raises the Problem ``facet.too_few`` for fewer than 3 points and
    ``facet.degenerate`` for points on one line.
    """
    points = _checked(points)
    if max_distance is not None:
        _positive(max_distance, "max_distance")
    if len(points) < 3:
        raise Problem("facet.too_few", "a facet needs 3 points or more", need=3, got=len(points))
    origin = points.mean(axis=0)
    local = points - origin
    normal, centre = _most(local)
    off = np.abs((local - centre) @ normal)
    if max_distance is None:
        # 1.4826 times the median is the standard deviation, for normal noise
        max_distance = max(2.5 * 1.4826 * float(np.median(off)), 1e-9 * _size(local))
    on = np.flatnonzero(off <= max_distance)
    normal, centre = _plane(local[on])
    return _made(local[on], normal, centre, origin), on


def grow_facet(
    points: np.ndarray,
    seed: Sequence[float],
    radius: float,
    max_distance: float,
    normals: np.ndarray | None = None,
    max_angle: float = 20,
    skip: np.ndarray | None = None,
) -> tuple[Facet, np.ndarray]:
    """The Facet that the surface forms around ``seed``, a World place on it,
    and the indices of its points.

    It starts from the points within ``radius`` of the seed and takes in
    those within ``max_distance`` of its plane that are joined to it: a gap
    under half of ``radius`` is crossed, one over one and a half times it is
    not. With ``normals`` (:func:`~geokit_geo.clouds.estimate_normals`),
    a point whose own is more than ``max_angle`` degrees from the plane's is
    left out, which stops it at a gentle bend. ``skip`` (N,) bool marks points
    not to be used, such as those of Facets already kept.

    The cost of each round grows with the points; a few rounds are usual.

    Raises the Problem ``facet.too_few`` when there are too few points at the
    seed, and ``facet.not_flat`` when they do not lie on one plane.
    """
    points = _checked(points)
    _positive(radius, "radius")
    _positive(max_distance, "max_distance")
    origin = np.asarray(seed, dtype=np.float64)
    if origin.shape != (3,) or not np.isfinite(origin).all():
        raise _invalid("the seed must be three finite numbers")
    usable = np.ones(len(points), dtype=bool)
    if skip is not None:
        skip = np.asarray(skip)
        if skip.shape != (len(points),) or skip.dtype != bool:
            raise _invalid("skip must be one true or false for each point")
        usable = ~skip
    if normals is not None:
        normals = np.asarray(normals)
        if normals.shape != points.shape:
            raise _invalid("there must be one normal for each point")
        if not 0 < max_angle <= 90:
            raise _invalid("max_angle must be over 0 and not over 90")
    steepest = np.cos(np.radians(max_angle))

    local = points - origin
    near = np.flatnonzero(usable & ((local**2).sum(axis=1) <= radius**2))
    if len(near) < 3:
        raise Problem(
            "facet.too_few",
            f"only {len(near)} points lie within {radius} of the seed",
            need=3,
            got=len(near),
        )
    normal, centre = _most(_sampled(local[near], 5000))

    def on_plane() -> np.ndarray:
        on = usable & (np.abs((local - centre) @ normal) <= max_distance)
        if normals is not None:
            on &= np.abs(normals @ normal) >= steepest
        return np.flatnonzero(on)

    members = np.intersect1d(near, on_plane(), assume_unique=True)
    if len(members) < max(3, len(near) / 2):
        raise Problem(
            "facet.not_flat",
            "the points around the seed do not lie on one plane",
            on=len(members),
            of=len(near),
        )
    normal, centre = _plane(local[members])
    for _ in range(_ROUNDS):
        grown = _joined_to(local, on_plane(), members, normal, radius / 2)
        if len(grown) < 3:
            break
        settled = np.array_equal(grown, members)
        members = grown
        normal, centre = _plane(local[members])
        if settled:
            break
    return _made(local[members], normal, centre, origin), members


def _joined_to(
    local: np.ndarray, on: np.ndarray, members: np.ndarray, normal: np.ndarray, side: float
) -> np.ndarray:
    """Of the points ``on`` the plane, those joined to most of the
    ``members``, through squares of the plane, ``side`` across, that touch."""
    if len(on) == 0:
        return on
    sparse = need("scipy.sparse", "clouds")
    squares = np.floor(local[on] @ np.stack(_axes(normal), axis=1) / side).astype(np.int64)
    # one square of room on every side, so a neighbour's number is never another row's
    room = np.concatenate([squares, squares.min(axis=0)[None] - 1, squares.max(axis=0)[None] + 1])
    keys = cell_keys(room)
    across = int(np.ptp(room[:, 1])) + 1
    used, which = np.unique(keys[:-2], return_inverse=True)
    pairs = []
    for step in (1, across - 1, across, across + 1):
        to = np.searchsorted(used, used + step)
        found = np.flatnonzero(used[np.minimum(to, len(used) - 1)] == used + step)
        pairs.append(np.stack([found, to[found]]))
    a, b = np.concatenate(pairs, axis=1)
    graph = sparse.coo_matrix((np.ones(len(a), dtype=bool), (a, b)), shape=(len(used),) * 2)
    piece = need("scipy.sparse.csgraph", "clouds").connected_components(graph, directed=False)[1]
    piece = piece[which]
    held = piece[np.isin(on, members, assume_unique=True)]
    if len(held) == 0:
        return on[:0]
    return on[piece == np.bincount(held).argmax()]


def _most(local: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """The plane, of many through three of the points, that half of them lie nearest to."""
    rng = np.random.default_rng(0)
    three = local[rng.integers(0, len(local), (_TRIES, 3))]
    normals = np.cross(three[:, 1] - three[:, 0], three[:, 2] - three[:, 0])
    size = np.linalg.norm(normals, axis=1)
    good = size > 1e-9 * _size(local) ** 2
    if not good.any():
        # few points, or most in one place: the least-squares plane, if there is one
        return _plane(local)
    normals = normals[good] / size[good, None]
    judges = _sampled(local, 1000)
    off = np.abs(judges @ normals.T - (three[good, 0] * normals).sum(axis=1))
    best = np.median(off, axis=0).argmin()
    return normals[best], three[good, 0][best]


def _plane(local: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """The least-squares plane: its unit normal, and the mean of the points."""
    centre = local.mean(axis=0)
    values, vectors = np.linalg.eigh(np.cov((local - centre).T, bias=True))
    if not values[1] > 1e-12 * values[2]:
        raise Problem("facet.degenerate", "the points lie on one line, which has no plane")
    return vectors[:, 0], centre


def _made(local: np.ndarray, normal: np.ndarray, centre: np.ndarray, origin: np.ndarray) -> Facet:
    u, v = _axes(normal)
    flat = (local - centre) @ np.stack([u, v], axis=1)
    hull = need("scipy.spatial", "clouds").ConvexHull(flat)
    corners = origin + centre + flat[hull.vertices] @ np.stack([u, v])
    direction, dip = plane_attitudes(normal[None])[0]
    return Facet(
        dip_direction=float(direction),
        dip=float(dip),
        centre=_row(origin + centre),
        outline=tuple(map(_row, corners)),
        count=len(local),
        rms=float(np.sqrt(np.mean(((local - centre) @ normal) ** 2))),
    )


def _axes(normal: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Two unit vectors in the plane, square to each other."""
    u = np.cross(normal, np.eye(3)[np.abs(normal).argmin()])
    u /= np.linalg.norm(u)
    return u, np.cross(normal, u)


def _size(local: np.ndarray) -> float:
    return float(np.ptp(local, axis=0).max())


def _row(p: np.ndarray) -> tuple[float, float, float]:
    return (float(p[0]), float(p[1]), float(p[2]))


def _place(data: Any) -> tuple[float, float, float]:
    if not isinstance(data, list) or len(data) != 3:
        raise _invalid("a place is three numbers")
    x, y, z = map(_number, data)
    return (x, y, z)


def _number(value: Any) -> float:
    if isinstance(value, bool) or not isinstance(value, int | float) or not np.isfinite(value):
        raise _invalid("a number is missing or not finite")
    return float(value)


def _positive(value: float, what: str) -> None:
    if not (np.isfinite(value) and value > 0):
        raise _invalid(f"{what} must be a positive number")


def _invalid(reason: str) -> Problem:
    return Problem("facet.invalid", f"not a valid facet: {reason}", reason=reason)
