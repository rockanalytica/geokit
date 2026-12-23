"""Point clouds: reading LAS and LAZ files, thinned when they are large, and
what the points say of the surface they were taken from.

Points are (N, 3) float64, World coordinates, metres or the CRS's own unit.
They stay float64: a northing in the millions is only good to half a metre
in float32. Needs the ``clouds`` extra.
"""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
from os import PathLike

import numpy as np

from geokit_geo.extras import need
from geokit_geo.problem import Problem

#: Points read at a time, about 60 MB of them.
CHUNK = 2_000_000

#: Points whose neighbours are looked at, at a time.
_BATCH = 200_000


@dataclass(frozen=True)
class CloudData:
    """A Point Cloud as read. What the file does not carry is None.

    ``crs`` is the file's own CRS as text (an authority code where it has
    one, else WKT), or None when it gives none that PROJ can read: what to
    do then is the app's to ask. ``total`` is how many points the file has;
    ``cell`` is the side of the cells it was thinned by, or None when every
    point is here.
    """

    points: np.ndarray
    #: (N, 3) uint8
    colours: np.ndarray | None
    #: (N,) uint16, as the file has it: its scale is the scanner's own
    intensity: np.ndarray | None
    #: (N,) uint8, the ASPRS classes
    classification: np.ndarray | None
    crs: str | None
    total: int
    cell: float | None = None


def read_las(
    path: str | PathLike[str],
    max_points: int | None = None,
    on_progress: Callable[[int, int], None] | None = None,
    chunk: int = CHUNK,
) -> CloudData:
    """A LAS or LAZ file. With ``max_points``, a larger file is thinned to at
    most that many: space is cut into cells and the first point of each is
    kept, as it is, so its class and intensity are ones that were measured.
    Only the points kept and one ``chunk`` are held at once.

    ``on_progress`` is given the points read and the total.

    Raises the Problem ``cloud.unreadable`` for a file that is not LAS or is
    cut short; a file that is not there is Python's own ``FileNotFoundError``.
    """
    if max_points is not None and max_points < 1:
        raise Problem("cloud.invalid", "max_points must be 1 or more", reason="max_points")
    laspy = need("laspy", "clouds")
    # laspy calls on lazrs by itself, and says little when it is missing
    lazrs = need("lazrs", "clouds")
    try:
        with laspy.open(path) as reader:
            return _read(reader, max_points, on_progress, chunk)
    except (laspy.errors.LaspyException, lazrs.LazrsError, ValueError, EOFError) as e:
        reason = str(e) or type(e).__name__
        raise Problem(
            "cloud.unreadable", f"not a readable LAS file: {reason}", reason=reason
        ) from e


def _read(reader, max_points, on_progress, chunk) -> CloudData:
    header = reader.header
    total = int(header.point_count)
    names = set(header.point_format.dimension_names)
    fields = {"intensity": np.uint16, "classification": np.uint8}
    fields = {k: t for k, t in fields.items() if k in names}
    coloured = {"red", "green", "blue"} <= names
    origin = np.asarray(header.mins, dtype=np.float64)

    cell = None
    if max_points is not None and total > max_points:
        extent = np.asarray(header.maxs, dtype=np.float64) - origin
        # what a level surface this large would need, and finer, as most are
        # not spread evenly; never finer than a millionth of the whole
        level = np.sqrt(max(extent[0] * extent[1], 0) / max_points) / 8
        cell = float(max(level, extent.max() / 2**20)) or 1.0

    kept: dict[str, np.ndarray] = {}
    parts: list[dict[str, np.ndarray]] = []
    brightest = 0
    done = 0
    for las in reader.chunk_iterator(chunk):
        part = {"points": np.column_stack([las.x, las.y, las.z]).astype(np.float64, copy=False)}
        for k, t in fields.items():
            part[k] = np.asarray(las[k]).astype(t)
        if coloured:
            part["colours"] = np.column_stack([las.red, las.green, las.blue])
            brightest = max(brightest, int(part["colours"].max(initial=0)))
        done += len(part["points"])
        if cell is None:
            parts.append(part)
        else:
            kept = _joined([kept, part] if kept else [part])
            kept = _first_of_each(kept, cell, origin)
            # doubled from one origin, each cell is eight whole smaller ones:
            # the first point of the eight is the first of the large, however
            # the file was cut into chunks
            while len(kept["points"]) > max_points:
                cell *= 2
                kept = _first_of_each(kept, cell, origin)
        if on_progress:
            on_progress(done, total)
    if done != total:
        raise ValueError(f"{done} of its {total} points could be read")
    if cell is None:
        kept = _joined(parts)

    colours = kept.get("colours")
    if colours is not None:
        # LAS colours are 16-bit, but many programs write 8-bit ones; only the
        # whole file tells, not a chunk of it that happens to be dark
        colours = (colours // 257 if brightest > 255 else colours).astype(np.uint8)
    return CloudData(
        points=kept.get("points", np.empty((0, 3))),
        colours=colours,
        intensity=kept.get("intensity"),
        classification=kept.get("classification"),
        crs=_crs_text(header),
        total=total,
        cell=cell,
    )


def _joined(parts: list[dict[str, np.ndarray]]) -> dict[str, np.ndarray]:
    if len(parts) == 1:
        return parts[0]
    return {k: np.concatenate([p[k] for p in parts]) for k in (parts[0] if parts else {})}


def _first_of_each(part: dict[str, np.ndarray], cell: float, origin: np.ndarray):
    """The first point of each cell, in the file's order."""
    keys = cell_keys(np.floor((part["points"] - origin) / cell).astype(np.int64))
    first = np.sort(np.unique(keys, return_index=True)[1])
    return {k: v[first] for k, v in part.items()}


def cell_keys(cells: np.ndarray) -> np.ndarray:
    """One whole number for each row of whole numbers, the same for the same row."""
    low = cells.min(axis=0)
    span = [int(n) for n in cells.max(axis=0) - low + 1]
    if np.prod(np.asarray(span, dtype=float)) >= 2**62:
        # too many cells to number: a stray point very far from the rest
        return np.unique(cells, axis=0, return_inverse=True)[1].reshape(-1)
    key = np.zeros(len(cells), dtype=np.int64)
    for axis, n in enumerate(span):
        key = key * n + (cells[:, axis] - low[axis])
    return key


def _crs_text(header) -> str | None:
    from pyproj.exceptions import CRSError

    try:
        crs = header.parse_crs()
    except CRSError:
        return None
    if crs is None:
        return None
    code = crs.to_authority(min_confidence=100)
    return ":".join(code) if code else crs.to_wkt()


def estimate_normals(points: np.ndarray, neighbours: int = 16) -> tuple[np.ndarray, np.ndarray]:
    """The surface's normal at each point, from its ``neighbours`` nearest:
    (N, 3) float32 unit vectors, never downward, and the planarity (N,)
    float32, from 0 (scattered, or on an edge) to 1 (on a plane)."""
    points = _checked(points)
    k = _neighbours(points, neighbours)
    tree = need("scipy.spatial", "clouds").cKDTree(points)
    normals = np.empty((len(points), 3), dtype=np.float32)
    planarity = np.empty(len(points), dtype=np.float32)
    for start in range(0, len(points), _BATCH):
        at = slice(start, start + _BATCH)
        values, vectors = np.linalg.eigh(_spread(points, tree, points[at], k))
        n = vectors[:, :, 0]
        normals[at] = np.where(n[:, 2:] < 0, -n, n)
        # three points on a line have no plane: 0, not 0/0
        across = values[:, 1]
        flat = across > 1e-12 * values[:, 2]
        ratio = np.divide(values[:, 0], across, out=np.ones_like(across), where=flat)
        planarity[at] = np.clip(1 - ratio, 0, 1)
    return normals, planarity


def point_noise(points: np.ndarray, neighbours: int = 16, sample: int = 20_000) -> float:
    """How far the points stand from the surface they were taken from: the
    median, over a sample, of the root-mean-square distance from the plane
    through each one's ``neighbours`` nearest. A start for the
    ``max_distance`` of a Facet: three times this."""
    points = _checked(points)
    k = _neighbours(points, neighbours)
    tree = need("scipy.spatial", "clouds").cKDTree(points)
    values = np.linalg.eigvalsh(_spread(points, tree, _sampled(points, sample), k))
    return float(np.median(np.sqrt(np.maximum(values[:, 0], 0))))


def point_spacing(points: np.ndarray, sample: int = 50_000) -> float:
    """The median distance, over a sample, from a point to its nearest
    neighbour, points in the same place left out."""
    points = _checked(points)
    points = np.unique(points, axis=0)
    if len(points) < 2:
        raise Problem("cloud.too_few", "spacing needs 2 points in different places", need=2)
    tree = need("scipy.spatial", "clouds").cKDTree(points)
    distance, _ = tree.query(_sampled(points, sample), k=2, workers=-1)
    return float(np.median(distance[:, 1]))


def _spread(points: np.ndarray, tree, at: np.ndarray, k: int) -> np.ndarray:
    """(M, 3, 3): how the k points nearest each of ``at`` spread about their mean."""
    near = points[tree.query(at, k=k, workers=-1)[1]]
    # about their mean first: squares of coordinates in the millions would
    # leave nothing of the millimetres
    near = near - near.mean(axis=1, keepdims=True)
    return np.einsum("nki,nkj->nij", near, near) / k


def _sampled(points: np.ndarray, sample: int) -> np.ndarray:
    """At most ``sample`` of them, the same ones each time."""
    if len(points) <= sample:
        return points
    return points[np.random.default_rng(0).choice(len(points), sample, replace=False)]


def _neighbours(points: np.ndarray, k: int) -> int:
    if k < 3:
        raise Problem("cloud.invalid", "a plane needs 3 neighbours or more", reason="neighbours")
    if len(points) < 3:
        raise Problem("cloud.too_few", "a plane needs 3 points or more", need=3)
    return min(k, len(points))


def _checked(points: np.ndarray) -> np.ndarray:
    points = np.asarray(points, dtype=np.float64)
    if points.ndim != 2 or points.shape[1] != 3 or not np.isfinite(points).all():
        raise Problem("cloud.invalid", "points must be (N, 3) finite numbers", reason="points")
    return points
