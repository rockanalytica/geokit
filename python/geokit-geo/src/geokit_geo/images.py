"""Images in another CRS than the scene's.

An Image's Registration takes its Frame (column, -row, pixels) to World
coordinates in the CRS its file declares (ADR 0003). When that is not the
scene's CRS, no affine places it exactly: a map projection bends straight
lines. Over the extent of one sheet it bends them very little, so the Image
is placed by the affine that best fits a grid of its points carried across
exactly, and the fit's own residuals say how far that is off. Beyond half a
pixel it is refused, rather than drawn wrong without a word.
"""

from __future__ import annotations

import numpy as np

from geokit_geo.crs import reproject
from geokit_geo.problem import Problem
from geokit_geo.registration import Registration, RegistrationPoint, _rms_of, fit

#: Points a side of the grid carried across.
GRID = 11
#: The most an affine may be off, root-mean-square, in pixels.
MAX_RMS_PIXELS = 0.5


def reproject_registration(
    registration: Registration, crs: str, width: float, height: float
) -> Registration:
    """``registration`` of an Image ``width`` x ``height`` pixels, as an
    ``affine2d`` into ``crs``.

    The Image's corners, edges and inside, a ``GRID`` by ``GRID`` grid of
    its Frame, are placed by ``registration``, reprojected exactly into
    ``crs`` (longitude first, for one in degrees), and an ``affine2d`` is
    fitted to them. Its Control and check points come across too: their World
    coordinates reprojected, their residuals against the new transform.

    Problems: ``registration.not_2d`` (``model``); ``registration.no_crs``;
    ``registration.not_affine`` (``rms``, ``limit``, both in pixels): the
    affine is more than half a pixel off; and those of ``reproject``.
    """
    if registration.model not in ("similarity2d", "affine2d"):
        raise Problem(
            "registration.not_2d",
            f"an Image's Registration is 2D, not {registration.model}",
            model=registration.model,
        )
    if registration.crs is None:
        raise Problem("registration.no_crs", "the Registration names no CRS to reproject it from")
    if not (np.isfinite([width, height]).all() and width > 0 and height > 0):
        raise Problem(
            "registration.invalid",
            "not a valid Registration: the Image must have a size",
            reason="the Image must have a size",
        )

    u, v = np.meshgrid(np.linspace(0, width, GRID), np.linspace(-height, 0, GRID))
    frame = np.column_stack([u.ravel(), v.ravel()])
    grid = fit(
        "affine2d",
        [
            RegistrationPoint(id=f"g{i}", frame=tuple(f), world=tuple(w))
            for i, (f, w) in enumerate(zip(frame, _across(registration, frame, crs), strict=True))
        ],
        crs=crs,
    )
    # the size of a pixel in the new CRS, to say the error in pixels
    pixel = float(np.sqrt(abs(np.linalg.det(grid.linear))))
    off = (grid.rms_fit or 0.0) / pixel
    if off > MAX_RMS_PIXELS:
        raise Problem(
            "registration.not_affine",
            f"in {crs} the Image is {off:.2g} pixels off any affine, more than"
            f" {MAX_RMS_PIXELS}: it is too large for its projection to be undone flat",
            rms=off,
            limit=MAX_RMS_PIXELS,
        )
    # the Registration's own points, moved across with it
    points = tuple(p for p in registration.points if p.use != "link")
    if not points:
        return Registration(
            model="affine2d", linear=grid.linear, translation=grid.translation, crs=crs
        )
    world = reproject(
        np.column_stack([[p.world for p in points], np.zeros(len(points))]),
        registration.crs,
        crs,
    )[:, :2]
    placed = np.array([p.frame for p in points], np.float64) @ grid.linear.T + grid.translation
    residuals = placed - world
    moved = tuple(
        RegistrationPoint(
            id=p.id,
            frame=p.frame,
            world=tuple(world[i].tolist()),
            use=p.use,
            residual=tuple(residuals[i].tolist()),
            rejected=p.rejected,
        )
        for i, p in enumerate(points)
    )
    control = [i for i, p in enumerate(points) if p.use == "control" and not p.rejected]
    check = [i for i, p in enumerate(points) if p.use == "check"]
    return Registration(
        model="affine2d",
        linear=grid.linear,
        translation=grid.translation,
        points=moved,
        crs=crs,
        rms_fit=_rms_of(residuals[control]),
        rms_check=_rms_of(residuals[check]) if check else None,
    )


def _across(registration: Registration, frame: np.ndarray, crs: str) -> np.ndarray:
    """Frame points placed by ``registration`` and reprojected into ``crs``, (N, 2)."""
    placed = registration.apply(frame)
    flat = np.column_stack([placed, np.zeros(len(placed))])
    return reproject(flat, str(registration.crs), crs)[:, :2]
