"""Making a Mesh lighter. Needs the ``meshes`` extra."""

from __future__ import annotations

import numpy as np

from geokit_geo.extras import need
from geokit_geo.problem import Problem


def simplify_mesh(
    vertices: np.ndarray, faces: np.ndarray, target_faces: int, keep_border: bool = True
) -> tuple[np.ndarray, np.ndarray]:
    """The Mesh with about ``target_faces`` triangles, those that shape it
    least taken out first (quadric error, Garland and Heckbert 1997).

    ``vertices`` are (N, 3) float64, World coordinates, and ``faces`` (M, 3)
    indices into them; so are the two returned. Only the shape is kept:
    colours, textures and values at the vertices have no place on the new
    ones. ``keep_border`` keeps the triangles along an open edge, so pieces
    that met still do; a Mesh that is mostly edge then stays larger than
    asked. One already small enough comes back as it is.

    Raises the Problem ``mesh.invalid`` for faces that do not fit the vertices.
    """
    vertices = np.asarray(vertices, dtype=np.float64)
    faces = np.asarray(faces)
    if vertices.ndim != 2 or vertices.shape[1] != 3 or not np.isfinite(vertices).all():
        raise _invalid("vertices must be (N, 3) finite numbers")
    if faces.ndim != 2 or faces.shape[1] != 3 or not np.issubdtype(faces.dtype, np.integer):
        raise _invalid("faces must be (M, 3) whole numbers")
    # checked here: the library reads past the end of its memory instead
    if len(faces) and (faces.min() < 0 or faces.max() >= len(vertices)):
        raise _invalid("a face names a vertex that is not there")
    if target_faces < 1:
        raise _invalid("target_faces must be 1 or more")
    if len(faces) <= target_faces:
        return vertices, faces
    # near zero, where the squares it sums keep their digits
    origin = vertices.mean(axis=0)
    work = need("pyfqmr", "meshes").Simplify()
    work.setMesh(vertices - origin, faces.astype(np.int32))
    work.simplify_mesh(target_count=int(target_faces), preserve_border=keep_border, verbose=False)
    out, triangles, _ = work.getMesh()
    return np.asarray(out, dtype=np.float64) + origin, np.asarray(triangles, dtype=np.int64)


def _invalid(reason: str) -> Problem:
    return Problem("mesh.invalid", f"not a valid Mesh: {reason}", reason=reason)
