"""Fitting several Frames to World coordinates at once, tied by Link points.

The app gives, for each Frame, where each point lies in that Frame's own
coordinates (it finds them as it can, by triangulating photos, say), and
the World coordinates of the points known there. The fit then works
outward:

1. Points with World coordinates, other than check points, are targets.
   With no World point at all, the reference Frame keeps its own
   coordinates (its Registration is the identity, with no CRS) and its
   points become the targets. Check points alone place no Frame.
2. Each Frame that sees three or more targets gets a 3D similarity fitted
   to them.
3. A point without World coordinates (a Link point), once fitted Frames
   place it, becomes a target at the mean of where they put it; step 2
   repeats until no Frame gains.

A Frame that never sees three targets, or whose targets lie on one line,
is left unfitted, with the Problem that says why. In each fitted Frame's
Registration, a Link point's World coordinates are the mean of where the
*other* fitted Frames put it, so its residual is how far this Frame
disagrees with them. Check points never take part in a fit.
"""

from __future__ import annotations

from collections.abc import Collection, Mapping, Sequence
from dataclasses import dataclass

import numpy as np

from geokit_geo.problem import Problem
from geokit_geo.registration import Registration, RegistrationPoint, Use, fit

_MODEL = "similarity3d"
_NEED = 3


@dataclass(frozen=True)
class FrameFit:
    """What :func:`fit_frames` gives: a Registration for each Frame it
    fitted, and for each one it left, the Problem that says why."""

    registrations: dict[str, Registration]
    unfitted: dict[str, Problem]


def fit_frames(
    frames: Mapping[str, Mapping[str, Sequence[float]]],
    world: Mapping[str, Sequence[float]],
    *,
    check: Collection[str] = (),
    reference: str | None = None,
    crs: str | None = None,
) -> FrameFit:
    """Fit each Frame as the module says.

    ``frames[frame][point]`` is a point's xyz in that Frame's own
    coordinates; ``world[point]`` its World coordinates, where known.
    ``check`` names the points kept out of every fit. ``reference`` names
    the Frame that keeps its own coordinates when no point is known in World
    coordinates (absent: the first Frame); it is ignored otherwise.

    Problem: ``registration.unknown_frame`` (``frame``) for a reference that
    is not one of ``frames``.
    """
    if reference is not None and reference not in frames:
        raise Problem(
            "registration.unknown_frame", f"there is no Frame {reference}", frame=reference
        )
    own = {
        f: {p: np.asarray(xyz, np.float64).reshape(3) for p, xyz in pts.items()}
        for f, pts in frames.items()
    }
    known = {p: np.asarray(xyz, np.float64).reshape(3) for p, xyz in world.items()}
    targets = {p: xyz for p, xyz in known.items() if p not in check}
    fitted: dict[str, Registration] = {}
    where_crs = crs

    # Only with no World point at all, check points included: check points
    # are in the CRS, so they cannot be measured against a Frame's own
    if not known and own:
        ref = reference if reference is not None else next(iter(own))
        fitted[ref] = Registration(_MODEL, np.eye(3), np.zeros(3))
        where_crs = None  # World coordinates are the reference Frame's own

    def placed(f: str, p: str) -> np.ndarray:
        return fitted[f].apply(own[f][p])

    def link(p: str, besides: str | None = None) -> np.ndarray | None:
        """The mean of where the fitted Frames (other than ``besides``) put point p."""
        seen = [placed(f, p) for f in fitted if f != besides and p in own[f]]
        return np.mean(seen, axis=0) if seen else None

    def tie() -> None:
        """Place every Link point the fitted Frames see, again, as more are fitted."""
        for p in {p for f in fitted for p in own[f]} - known.keys() - set(check):
            there = link(p)
            if there is not None:
                targets[p] = there

    tie()
    unfitted: dict[str, Problem] = {}
    progress = True
    while progress:
        progress = False
        for f, pts in own.items():
            if f in fitted:
                continue
            use = [p for p in pts if p in targets]
            if len(use) < _NEED:
                continue
            points = [RegistrationPoint(p, tuple(pts[p]), tuple(targets[p])) for p in use]
            try:
                fitted[f] = fit(_MODEL, points)
            except Problem as e:
                unfitted[f] = e
                continue
            unfitted.pop(f, None)
            tie()
            progress = True

    for f, pts in own.items():
        if f not in fitted and f not in unfitted:
            got = sum(1 for p in pts if p in targets)
            unfitted[f] = Problem(
                "registration.too_few_points",
                f"{_MODEL} needs {_NEED} control points, got {got}",
                model=_MODEL,
                need=_NEED,
                got=got,
            )

    registrations = {
        f: _final(f, r, own[f], known, check, link, where_crs) for f, r in fitted.items()
    }
    return FrameFit(registrations, unfitted)


def _final(f, r, pts, known, check, link, crs) -> Registration:
    """Frame f's Registration with every point it sees and its residual."""
    points: list[RegistrationPoint] = []
    for p, xyz in pts.items():
        use: Use
        if p in known:
            use, target = ("check" if p in check else "control"), known[p]
        elif p in check:
            continue  # a check point with nothing to check against
        else:
            use, target = "link", link(p, besides=f)
            if target is None:
                continue  # seen by no other fitted Frame
        here = r.apply(xyz)
        points.append(
            RegistrationPoint(
                p, tuple(xyz.tolist()), tuple(target.tolist()), use, tuple((here - target).tolist())
            )
        )
    fit_res = [np.asarray(q.residual) for q in points if q.use != "check"]
    check_res = [np.asarray(q.residual) for q in points if q.use == "check"]
    return Registration(
        r.model,
        r.linear,
        r.translation,
        tuple(points),
        crs=crs,
        rms_fit=_rms(fit_res),
        rms_check=_rms(check_res),
    )


def _rms(residuals: list[np.ndarray]) -> float | None:
    if not residuals:
        return None
    return float(np.sqrt(np.mean([float(v @ v) for v in residuals])))
