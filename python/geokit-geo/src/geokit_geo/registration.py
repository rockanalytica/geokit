"""Registrations: transforms fitted from a Frame's own coordinates to World
coordinates, with the points they were fitted to and their residuals.

Three models, each ``world ≈ linear @ frame + translation``:

- ``similarity3d``: a scale, a rotation and a translation in three
  dimensions (Umeyama 1991), from 3 or more points not all on one line;
- ``similarity2d``: the same in the x-y plane, from 2 or more points;
- ``affine2d``: any linear map of the x-y plane and a translation, from 3 or
  more points not all on one line.

A two-dimensional model moves x and y; a height passes through it unchanged.

A point's ``use`` says what it does: a **control** point takes part in the
fit, a **check** point is kept out of it to measure it, and a **link** point
(placed by other Frames, see :mod:`geokit_geo.frames`) ties Frames together.
The **residual** of a point is where the Registration puts it less where it
should be, in World coordinates. A robust fit (``max_error``) **rejects** the
control points that disagree with the rest; they stay in the Registration
with their residuals, out of the fit.

A Registration crosses to TypeScript as JSON, the shape set out in
``docs/registration.md``; both languages read the same fixtures.
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass, field, replace
from typing import Any, Literal, get_args

import numpy as np

from geokit_geo.problem import Problem

Model = Literal["similarity3d", "similarity2d", "affine2d"]
Use = Literal["control", "check", "link"]

#: The version of the JSON shape this module reads and writes.
VERSION = 1

_DIMENSIONS: dict[str, int] = {"similarity3d": 3, "similarity2d": 2, "affine2d": 2}
#: The fewest points each model is fitted from, and the fewest independent
#: directions they must span (3D: not all on one line; 2D: not all on one point).
_NEED: dict[str, int] = {"similarity3d": 3, "similarity2d": 2, "affine2d": 3}
_SPAN: dict[str, int] = {"similarity3d": 2, "similarity2d": 1, "affine2d": 2}


@dataclass(frozen=True)
class RegistrationPoint:
    """One point of a Registration: its id, what it is used for, and where it
    is in the Frame's own coordinates and in World coordinates (2 or 3 values
    each, as the model has dimensions). ``residual`` is filled by a fit."""

    id: str
    frame: tuple[float, ...]
    world: tuple[float, ...]
    use: Use = "control"
    residual: tuple[float, ...] | None = None
    rejected: bool = False

    def to_json(self) -> dict[str, Any]:
        out: dict[str, Any] = {
            "id": self.id,
            "use": self.use,
            "frame": list(self.frame),
            "world": list(self.world),
            "residual": None if self.residual is None else list(self.residual),
        }
        if self.rejected:
            out["rejected"] = True
        return out


# eq=False: the generated == and hash would compare numpy arrays and raise;
# two Registrations are compared through to_json.
@dataclass(frozen=True, eq=False)
class Registration:
    """A fitted transform, ``world ≈ linear @ frame + translation``, with its
    points and the root-mean-square residuals: ``rms_fit`` over the points
    that took part in the fit, ``rms_check`` over the check points (None when
    there are none). ``crs`` is the World CRS as text, or None when World
    coordinates are a reference Frame's own."""

    model: Model
    linear: np.ndarray
    translation: np.ndarray
    points: tuple[RegistrationPoint, ...] = ()
    crs: str | None = None
    rms_fit: float | None = None
    rms_check: float | None = None
    _dims: int = field(init=False, repr=False, compare=False)

    def __post_init__(self) -> None:
        if not isinstance(self.model, str) or self.model not in _DIMENSIONS:
            raise _invalid(f"model must be one of {', '.join(_DIMENSIONS)}")
        n = _DIMENSIONS[self.model]
        object.__setattr__(self, "_dims", n)
        linear = np.asarray(self.linear, np.float64)
        translation = np.asarray(self.translation, np.float64)
        if linear.shape != (n, n) or translation.shape != (n,):
            raise _invalid(f"{self.model} needs a {n} by {n} linear part and {n} translations")
        if not (np.isfinite(linear).all() and np.isfinite(translation).all()):
            raise _invalid("the transform is not finite")
        object.__setattr__(self, "linear", linear)
        object.__setattr__(self, "translation", translation)
        # what the readers (from_json, parseRegistration) refuse is refused
        # here too, so every Registration Python makes can be read back
        if self.crs is not None and not (isinstance(self.crs, str) and self.crs):
            raise _invalid("crs must be text or null")
        for what, v in (("fit", self.rms_fit), ("check", self.rms_check)):
            if v is not None and not (np.isfinite(v) and v >= 0):
                raise _invalid(f"rms.{what} must be a finite number, zero or more, or null")
        ids = [p.id for p in self.points]
        if len(set(ids)) != len(ids):
            raise _invalid("point ids must be unique")
        for p in self.points:
            _check_point(p, n)

    @property
    def dimensions(self) -> int:
        """2 or 3: how many coordinates the model moves."""
        return self._dims

    def apply(self, xyz: np.ndarray) -> np.ndarray:
        """(N, 2) or (N, 3) Frame coordinates to World coordinates, float64.
        A two-dimensional model passes a third column through unchanged."""
        pts = np.asarray(xyz, np.float64)
        one = pts.ndim == 1
        pts = np.atleast_2d(pts)
        n = self._dims
        if pts.shape[1] < n:
            raise _invalid(f"{self.model} needs {n} coordinates per point")
        out = pts.copy()
        out[:, :n] = pts[:, :n] @ self.linear.T + self.translation
        return out[0] if one else out

    @property
    def scale(self) -> float:
        """How much the transform stretches lengths, on average: the
        similarity's scale, or the square root of an affine's area ratio."""
        return float(abs(np.linalg.det(self.linear)) ** (1.0 / self._dims))

    def to_json(self) -> dict[str, Any]:
        """The JSON shape of ``docs/registration.md``."""
        return {
            "version": VERSION,
            "model": self.model,
            "crs": self.crs,
            "linear": self.linear.tolist(),
            "translation": self.translation.tolist(),
            "points": [p.to_json() for p in self.points],
            "rms": {"fit": self.rms_fit, "check": self.rms_check},
        }

    @classmethod
    def from_json(cls, data: Any) -> Registration:
        """Read the JSON shape; anything else is a ``registration.invalid``
        Problem naming what is wrong."""
        if not isinstance(data, dict):
            raise _invalid("a Registration is a JSON object")
        version = data.get("version")
        if isinstance(version, bool) or version != VERSION:
            raise _invalid(f"version must be {VERSION}")
        crs = data.get("crs")
        if crs is not None and not (isinstance(crs, str) and crs):
            raise _invalid("crs must be text or null")
        rms = data.get("rms")
        if not isinstance(rms, dict):
            raise _invalid("rms must be an object")
        points = data.get("points")
        if not isinstance(points, list):
            raise _invalid("points must be a list")
        ids = [_point(p) for p in points]
        if len({p.id for p in ids}) != len(ids):
            raise _invalid("point ids must be unique")
        return cls(
            model=data.get("model"),  # type: ignore[arg-type]  # checked in __post_init__
            linear=_matrix(data.get("linear"), "linear"),
            translation=_numbers(data.get("translation"), "translation"),
            points=tuple(ids),
            crs=crs,
            rms_fit=_rms(rms.get("fit"), "fit"),
            rms_check=_rms(rms.get("check"), "check"),
        )


def fit(
    model: Model,
    points: Sequence[RegistrationPoint],
    *,
    crs: str | None = None,
    max_error: float | None = None,
    iterations: int = 500,
    seed: int = 0,
) -> Registration:
    """Fit ``model`` to the control points, by least squares.

    With ``max_error`` (World units) the fit is robust (RANSAC): it tries
    ``iterations`` minimal samples of the control points, keeps the largest
    set that agrees within ``max_error``, and fits those by least squares;
    the others are rejected. Check and link points never take part.

    Problems: ``registration.too_few_points`` (``model``, ``need``, ``got``),
    ``registration.degenerate`` (``model``: the points lie on one line, or
    one point), ``registration.no_consensus`` (``need``, ``got``,
    ``max_error``), ``registration.invalid``.
    """
    if model not in _DIMENSIONS:
        raise _invalid(f"model must be one of {', '.join(_DIMENSIONS)}")
    n = _DIMENSIONS[model]
    if crs is not None and not (isinstance(crs, str) and crs):
        raise _invalid("crs must be text or null")
    ids = [p.id for p in points]
    if len(set(ids)) != len(ids):
        raise _invalid("point ids must be unique")
    for p in points:
        _check_point(p, n)
    control = [i for i, p in enumerate(points) if p.use == "control"]
    need = _NEED[model]
    if len(control) < need:
        raise Problem(
            "registration.too_few_points",
            f"{model} needs {need} control points, got {len(control)}",
            model=model,
            need=need,
            got=len(control),
        )
    src = np.array([points[i].frame for i in control], np.float64)
    dst = np.array([points[i].world for i in control], np.float64)

    if max_error is None:
        keep = np.ones(len(control), bool)
        linear, translation = _solve(model, src, dst)
    else:
        if not max_error > 0:
            raise _invalid("max_error must be positive")
        linear, translation, keep = _robust(model, src, dst, max_error, iterations, seed)

    rejected = {control[i] for i in np.flatnonzero(~keep)}
    placed = np.array([p.frame for p in points], np.float64) @ linear.T + translation
    world = np.array([p.world for p in points], np.float64)
    residuals = placed - world
    done = tuple(
        replace(p, residual=tuple(residuals[i].tolist()), rejected=i in rejected)
        for i, p in enumerate(points)
    )
    used = [i for i in control if i not in rejected]
    check = [i for i, p in enumerate(points) if p.use == "check"]
    return Registration(
        model=model,
        linear=linear,
        translation=translation,
        points=done,
        crs=crs,
        rms_fit=_rms_of(residuals[used]),
        rms_check=_rms_of(residuals[check]) if check else None,
    )


def _solve(model: str, src: np.ndarray, dst: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """The least-squares ``(linear, translation)`` of ``model`` taking src to dst."""
    mu_s, mu_d = src.mean(0), dst.mean(0)
    xs, xd = src - mu_s, dst - mu_d
    # Points spanning too few directions leave the fit undetermined: rank by
    # singular values relative to the largest, so the test holds at any scale
    sv = np.linalg.svd(xs, compute_uv=False)
    rank = int((sv > 1e-9 * max(sv[0], 1e-300)).sum()) if sv.size else 0
    if rank < _SPAN[model] or sv[0] == 0:
        raise Problem(
            "registration.degenerate",
            f"the control points of {model} lie on one line or one point",
            model=model,
        )
    if model == "affine2d":
        linear = np.linalg.lstsq(xs, xd, rcond=None)[0].T
    else:
        linear = _umeyama(xs, xd)
    return linear, mu_d - linear @ mu_s


def _umeyama(xs: np.ndarray, xd: np.ndarray) -> np.ndarray:
    """``s·R`` of the least-squares similarity between centred point sets
    (Umeyama 1991), in any number of dimensions."""
    cov = xd.T @ xs / len(xs)
    u, d, vt = np.linalg.svd(cov)
    sign = np.ones(len(d))
    if np.linalg.det(u) * np.linalg.det(vt) < 0:
        sign[-1] = -1.0  # a reflection: turn it into the nearest rotation
    rotation = (u * sign) @ vt
    var_s = (xs**2).sum() / len(xs)
    return float((d * sign).sum() / var_s) * rotation


def _robust(
    model: str, src: np.ndarray, dst: np.ndarray, max_error: float, iterations: int, seed: int
) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """RANSAC over minimal samples, then least squares on the agreeing set,
    refitted until that set settles (at most twice more)."""
    count = len(src)
    need = _NEED[model]

    def agree(linear: np.ndarray, translation: np.ndarray) -> np.ndarray:
        return np.linalg.norm(src @ linear.T + translation - dst, axis=1) < max_error

    rng = np.random.default_rng(seed)
    best: np.ndarray | None = None
    best_fit: tuple[np.ndarray, np.ndarray] | None = None
    for _ in range(iterations):
        sample = rng.choice(count, need, replace=False)
        try:
            linear, translation = _solve(model, src[sample], dst[sample])
        except Problem:
            continue  # a degenerate sample
        mask = agree(linear, translation)
        if best is None or mask.sum() > best.sum():
            best, best_fit = mask, (linear, translation)
    got = 0 if best is None else int(best.sum())
    if best is None or best_fit is None or got < need:
        raise Problem(
            "registration.no_consensus",
            f"fewer than {need} control points agree within {max_error:g}",
            need=need,
            got=got,
            max_error=max_error,
        )
    # Refit on the agreeing set until it settles (at most three times). An
    # agreeing set that turns out to lie on one line keeps the last good
    # transform, and the set that agrees with it.
    linear, translation = best_fit
    for _ in range(3):
        try:
            linear, translation = _solve(model, src[best], dst[best])
        except Problem:
            break
        mask = agree(linear, translation)
        if mask.sum() < need or (mask == best).all():
            break
        best = mask
    return linear, translation, best


def _check_point(p: RegistrationPoint, n: int) -> None:
    """A point of n finite coordinates, with a known use."""
    if p.use not in get_args(Use):
        raise _invalid(f"point {p.id} has no such use: {p.use}")
    sizes = {len(p.frame), len(p.world)} | (set() if p.residual is None else {len(p.residual)})
    if sizes != {n}:
        raise _invalid(f"point {p.id} does not have {n} coordinates")
    values = [*p.frame, *p.world, *(p.residual or ())]
    if not np.isfinite(np.asarray(values, np.float64)).all():
        raise _invalid(f"point {p.id} is not finite")


def _rms_of(residuals: np.ndarray) -> float | None:
    if len(residuals) == 0:
        return None
    return float(np.sqrt((residuals**2).sum(axis=1).mean()))


def _invalid(reason: str) -> Problem:
    return Problem("registration.invalid", f"not a valid Registration: {reason}", reason=reason)


def _numbers(value: Any, what: str) -> tuple[float, ...]:
    if not isinstance(value, list) or not all(
        isinstance(v, int | float) and not isinstance(v, bool) for v in value
    ):
        raise _invalid(f"{what} must be a list of numbers")
    out = tuple(float(v) for v in value)
    if not all(np.isfinite(out)):
        raise _invalid(f"{what} must be finite")
    return out


def _matrix(value: Any, what: str) -> np.ndarray:
    if not isinstance(value, list) or not value:
        raise _invalid(f"{what} must be a list of rows")
    rows = [_numbers(row, what) for row in value]
    if len({len(row) for row in rows}) != 1:
        raise _invalid(f"{what} must have rows of one length")
    return np.array(rows, np.float64)


def _rms(value: Any, what: str) -> float | None:
    if value is None:
        return None
    if isinstance(value, bool) or not isinstance(value, int | float):
        raise _invalid(f"rms.{what} must be a finite number, zero or more, or null")
    return float(value)


def _point(data: Any) -> RegistrationPoint:
    if not isinstance(data, dict):
        raise _invalid("a point is a JSON object")
    pid = data.get("id")
    if not isinstance(pid, str) or not pid:
        raise _invalid("a point needs an id")
    use = data.get("use")
    if use not in get_args(Use):
        raise _invalid(f"point {pid} has no such use: {use}")
    rejected = data.get("rejected", False)
    if not isinstance(rejected, bool):
        raise _invalid(f"point {pid}: rejected must be true or false")
    residual = data.get("residual")
    return RegistrationPoint(
        id=pid,
        use=use,
        frame=_numbers(data.get("frame"), f"point {pid} frame"),
        world=_numbers(data.get("world"), f"point {pid} world"),
        residual=None if residual is None else _numbers(residual, f"point {pid} residual"),
        rejected=rejected,
    )
