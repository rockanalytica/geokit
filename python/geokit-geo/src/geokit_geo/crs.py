"""Coordinate reference systems, reprojection and local East-North-Up frames.

A CRS crosses between the kit's languages as text (ADR 0001): an authority
code, compound when heights have a datum of their own (``EPSG:31983``,
``EPSG:31983+5773``), or WKT2 where there is no code. Only this module reads
it; TypeScript keeps it whole.

Coordinates are (N, 3) float64 arrays in the CRS's x-y order whatever its
axis order says: easting and northing, or longitude and latitude in degrees,
then the height in metres.

Heights are measured from a vertical datum. A height is **ellipsoidal** in
a three-dimensional geographic or geocentric CRS, from a named vertical
datum in a compound one, and unspecified in a two-dimensional one. Between
two CRSs whose datums are known and differ, PROJ converts the heights
through a geoid model when its best transformation can run; with the grid
not installed this fails with ``crs.grid_missing`` naming it (see
``grids``), and where PROJ knows no way but its ballpark, which keeps the
height as it is, with ``height.datum_mismatch``. Where
either side leaves heights unspecified, only the horizontal coordinates are
reprojected and every height passes through unchanged; going into a
geocentric CRS, such heights are taken as ellipsoidal. A transformation that
needs a PROJ grid that is not installed fails with ``crs.grid_missing``,
never falling back silently to a rougher one.
"""

from __future__ import annotations

import json
import warnings
from functools import lru_cache

import numpy as np
import pyproj
from pyproj.aoi import AreaOfInterest
from pyproj.crs import GeographicCRS
from pyproj.crs.coordinate_system import Ellipsoidal3DCS
from pyproj.database import query_crs_info, query_utm_crs_info
from pyproj.enums import TransformDirection, WktVersion
from pyproj.exceptions import CRSError

from geokit_geo.grids import SERVER, missing_grids
from geokit_geo.problem import Problem

#: Heights from the ellipsoid, in a 3D geographic or geocentric CRS.
ELLIPSOIDAL = "ellipsoidal"

# When several UTM variants cover a place, the modern national datum is
# suggested first, as the one local maps use; WGS 84 is always there last.
_PREFERRED_DATUMS = (
    "SIRGAS 2000",
    "ETRS89",
    "NAD83(2011)",
    "NAD83",
    "GDA2020",
    "GDA94",
    "WGS 84",
)


def crs_of(text: str) -> pyproj.CRS:
    """The CRS a text names: an authority code, compound or not, or WKT."""
    try:
        return pyproj.CRS.from_user_input(text)
    except CRSError as e:
        raise Problem(
            "crs.unknown", f"{text!r} names no known coordinate reference system", crs=text
        ) from e


def crs_name(text: str) -> str:
    """What a CRS is called, for a page to show: ``SIRGAS 2000 / UTM zone 23S``."""
    return crs_of(text).name


def vertical_datum(text: str) -> str | None:
    """What a CRS's heights are measured from: ``ELLIPSOIDAL``, a vertical datum's
    name, or None where the CRS leaves heights unspecified (two-dimensional)."""
    return _vertical(crs_of(text))


def _vertical(crs: pyproj.CRS) -> str | None:
    if crs.is_compound:
        for sub in crs.sub_crs_list:
            if sub.is_vertical:
                return sub.datum.name if sub.datum else sub.name
    if crs.is_vertical:
        return crs.datum.name if crs.datum else crs.name
    return ELLIPSOIDAL if len(crs.axis_info) == 3 else None


def suggest_utm(longitude: float, latitude: float) -> str:
    """The UTM zone over a place, as ``EPSG:<code>``, on the modern national
    datum where there is one (SIRGAS 2000 in Brazil), else on WGS 84."""
    aoi = AreaOfInterest(
        west_lon_degree=longitude,
        south_lat_degree=latitude,
        east_lon_degree=longitude,
        north_lat_degree=latitude,
    )
    infos = [i for i in query_utm_crs_info(area_of_interest=aoi) if not i.deprecated]
    for datum in _PREFERRED_DATUMS:
        for info in infos:
            if info.name.startswith(datum + " /"):
                return f"{info.auth_name}:{info.code}"
    if infos:
        return f"{infos[0].auth_name}:{infos[0].code}"
    # beyond the database's areas (near a pole): the WGS 84 zone by arithmetic
    zone = min(max(int((longitude + 180.0) // 6) + 1, 1), 60)
    return f"EPSG:{(32600 if latitude >= 0 else 32700) + zone}"


@lru_cache(maxsize=1)
def _projected_catalogue() -> tuple[tuple[str, str], ...]:
    infos = query_crs_info(auth_name="EPSG", pj_types="PROJECTED_CRS")
    return tuple(
        sorted(
            ((f"EPSG:{i.code}", i.name) for i in infos if not i.deprecated),
            key=lambda item: item[1].lower(),
        )
    )


def search_projected(query: str, limit: int = 50) -> list[tuple[str, str]]:
    """Projected CRSs matching ``query``, as (code, name), in name order.

    Every word of the query must occur, in any case, in ``"EPSG:<code> <name>"``:
    "SIRGAS 23S" finds SIRGAS 2000 / UTM zone 23S, and "31983" finds it by code.
    An empty query matches every one, up to ``limit``.
    """
    words = query.lower().split()
    out: list[tuple[str, str]] = []
    for code, name in _projected_catalogue():
        text = f"{code} {name}".lower()
        if all(w in text for w in words):
            out.append((code, name))
            if len(out) >= limit:
                break
    return out


def crs_definition(text: str) -> dict:
    """What a page needs to turn positions in a CRS into longitude and
    latitude with proj4js, for display: the CRS's horizontal part and its own
    geographic CRS, both as PROJJSON, and that geographic CRS's short name
    to show (``SIRGAS 2000``, ``WGS 84``). Longitude and
    latitude are on the CRS's own datum, so no datum shift is needed (a
    TOWGS84 shift in the CRS's text is left out). A CRS with no longitude and
    latitude (geocentric, vertical) fails with ``crs.not_horizontal``; one
    proj4js would show wrong (axes not east and north, a prime meridian
    other than Greenwich, longitudes not in degrees), with
    ``crs.not_on_page``."""
    crs = crs_of(text)
    horizontal = crs.sub_crs_list[0] if crs.is_compound else crs
    # a datum shift to WGS 84 (TOWGS84) would move the answers off the CRS's own datum
    if horizontal.is_bound:
        horizontal = horizontal.source_crs
    if not (horizontal.is_projected or horizontal.is_geographic) or horizontal.is_geocentric:
        raise Problem(
            "crs.not_horizontal",
            f"{text!r} gives no longitude and latitude to show",
            crs=text,
        )
    geographic = horizontal.geodetic_crs
    # proj4js reads neither axis directions nor a prime meridian other than
    # Greenwich's correctly: refuse rather than let the page show a wrong place
    directions = {a.direction.lower() for a in horizontal.axis_info[:2]}
    meridian = geographic.prime_meridian
    if (
        directions != {"east", "north"}
        or meridian.longitude != 0
        or geographic.axis_info[0].unit_name != "degree"
    ):
        raise Problem(
            "crs.not_on_page",
            f"{text!r} cannot be shown as longitude and latitude on the page: "
            "its axes are not east and north, or its longitudes are not "
            "degrees from Greenwich",
            crs=text,
        )
    return {
        "crs": json.loads(horizontal.to_json()),
        "geographic": json.loads(geographic.to_json()),
        "datum": geographic.name,
    }


def prj_wkt(text: str) -> str:
    """The WKT a ``.prj`` file beside exported data holds: ESRI WKT1, the
    convention there, where the CRS has one, else WKT2 (a compound CRS often
    has none)."""
    crs = crs_of(text)
    try:
        wkt = crs.to_wkt(WktVersion.WKT1_ESRI)
    except CRSError:
        wkt = None
    return wkt or crs.to_wkt(WktVersion.WKT2_2019)


def _points(xyz: np.ndarray) -> np.ndarray:
    a = np.asarray(xyz, np.float64)
    if a.ndim != 2 or a.shape[1] != 3:
        raise Problem("crs.bad_points", "coordinates are not an (N, 3) array", shape=str(a.shape))
    return a


def _transform(t: pyproj.Transformer, *columns: np.ndarray, **kw) -> tuple[np.ndarray, ...]:
    # pyproj sends 1-element arrays down a deprecated scalar path: pad to 2
    if len(columns[0]) == 1:
        out = t.transform(*(np.repeat(c, 2) for c in columns), **kw)
        return tuple(np.asarray(v)[:1] for v in out)
    return tuple(np.asarray(v) for v in t.transform(*columns, **kw))


def _checked(src: pyproj.CRS, dst: pyproj.CRS, src_text: str, dst_text: str) -> pyproj.Transformer:
    """The best transformation from src to dst that can run here, refusing
    the rough one PROJ falls back to when a grid is missing."""
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")  # pyproj warns about the grids it lacks
        group = pyproj.transformer.TransformerGroup(src, dst, always_xy=True)
    if not group.best_available:
        raise _grid_missing(missing_grids(src, dst) or [], src_text, dst_text)
    return group.transformers[0]


def _grid_missing(grids: list, src_text: str, dst_text: str) -> Problem:
    """Which grids are missing, and whether PROJ's grid server has them all,
    so the app can offer to fetch them (``grids_needed`` gives their sizes
    and credits) and try again."""
    names = [g.short_name for g in grids]
    fetchable = bool(grids) and all(g.direct_download and g.url.startswith(SERVER) for g in grids)
    return Problem(
        "crs.grid_missing",
        f"{', '.join(names) or 'a PROJ grid'}, needed from {src_text} to {dst_text}, "
        "is not installed",
        source=src_text,
        target=dst_text,
        grids=",".join(names),
        fetchable=int(fetchable),
    )


def reproject(xyz: np.ndarray, source: str, target: str) -> np.ndarray:
    """(N, 3) coordinates in ``source`` as (N, 3) float64 in ``target``.

    Heights are kept to their vertical datum (see the module's notes): known
    and different on the two sides, this fails with ``height.datum_mismatch``.
    """
    pts = _points(xyz)
    src, dst = crs_of(source), crs_of(target)
    above, below = _vertical(src), _vertical(dst)
    if above is not None and below is not None and above != below:
        # PROJ converts, through a geoid model; the kit only makes sure the
        # grid is here and refuses PROJ's ballpark, which keeps the heights
        missing = missing_grids(src, dst)
        if missing is None:
            raise Problem(
                "height.datum_mismatch",
                f"PROJ knows no way to give heights from {above} from {below}",
                source=above,
                target=below,
            )
        if missing:
            raise _grid_missing(missing, source, target)
    if above is not None and below is not None:
        return _moved(pts, src, dst, source, target)
    # Geocentric X, Y and Z only convert together: go by longitude, latitude
    # and ellipsoidal height on the same datum, where the height is an axis
    # of its own that the horizontal step can leave alone.
    if src.is_geocentric:
        geo = _geographic_3d(src)
        pts, src = _moved(pts, src, geo, source, target), geo
    end = _geographic_3d(dst) if dst.is_geocentric else dst
    out = np.empty_like(pts)
    t = _checked(src.to_2d(), end.to_2d(), source, target)
    out[:, 0], out[:, 1] = _transform(t, pts[:, 0], pts[:, 1])
    out[:, 2] = pts[:, 2]
    return out if end is dst else _moved(out, end, dst, source, target)


def _moved(pts: np.ndarray, src: pyproj.CRS, dst: pyproj.CRS, source: str, target: str):
    """All three coordinates from src to dst, together."""
    t = _checked(src, dst, source, target)
    out = np.empty_like(pts)
    out[:, 0], out[:, 1], out[:, 2] = _transform(t, pts[:, 0], pts[:, 1], pts[:, 2])
    return out


def _geographic_3d(crs: pyproj.CRS) -> pyproj.CRS:
    """Longitude, latitude and ellipsoidal height on a CRS's own datum."""
    return GeographicCRS(datum=crs.datum, ellipsoidal_cs=Ellipsoidal3DCS())


#: Longitude, latitude and ellipsoidal height on WGS 84.
WGS84_3D = "EPSG:4979"


class EnuFrame:
    """A local East-North-Up frame: metres from a place on the WGS 84
    ellipsoid, x east, y north and z up along its normal there. It is the
    frame a set of GNSS positions is usually fitted in, before a map
    projection.

    ``origin`` is (longitude, latitude, ellipsoidal height): degrees, metres.
    """

    def __init__(self, longitude: float, latitude: float, height: float) -> None:
        self.origin = (float(longitude), float(latitude), float(height))
        to_ecef = pyproj.Transformer.from_crs(WGS84_3D, "EPSG:4978", always_xy=True)
        ex, ey, ez = _transform(
            to_ecef, np.array([longitude]), np.array([latitude]), np.array([height])
        )
        x0, y0, z0 = float(ex[0]), float(ey[0]), float(ez[0])
        # forward: ENU to geodetic; inverse: geodetic to ENU
        self._pipeline = pyproj.Transformer.from_pipeline(
            "+proj=pipeline "
            "+step +inv +proj=topocentric +ellps=WGS84 "
            f"+X_0={x0!r} +Y_0={y0!r} +Z_0={z0!r} "
            "+step +inv +proj=cart +ellps=WGS84"
        )

    def to_geodetic(self, enu: np.ndarray) -> np.ndarray:
        """(N, 3) East-North-Up metres as (N, 3) longitude, latitude, ellipsoidal height."""
        pts = _points(enu)
        return np.column_stack(_transform(self._pipeline, pts[:, 0], pts[:, 1], pts[:, 2]))

    def from_geodetic(self, lon_lat_h: np.ndarray) -> np.ndarray:
        """(N, 3) longitude, latitude, ellipsoidal height as (N, 3) East-North-Up metres."""
        pts = _points(lon_lat_h)
        return np.column_stack(
            _transform(
                self._pipeline,
                pts[:, 0],
                pts[:, 1],
                pts[:, 2],
                direction=TransformDirection.INVERSE,
            )
        )

    def to_crs(self, enu: np.ndarray, target: str) -> np.ndarray:
        """(N, 3) East-North-Up metres as (N, 3) coordinates in ``target``.
        Heights stay ellipsoidal, or unspecified in a 2D target."""
        return reproject(self.to_geodetic(enu), WGS84_3D, target)

    def from_crs(self, xyz: np.ndarray, source: str) -> np.ndarray:
        """(N, 3) coordinates in ``source`` as (N, 3) East-North-Up metres. A 2D
        source's heights are taken as ellipsoidal."""
        return self.from_geodetic(reproject(xyz, source, WGS84_3D))


def choose_origin(xyz: np.ndarray) -> np.ndarray:
    """A Scene origin for points in World coordinates: the median x and y
    rounded down to the kilometre, and z = 0, as ``chooseOrigin`` in
    ``@geokit/viewer`` chooses it. Assumes metres. No finite point: zero."""
    pts = _points(xyz)
    keep = np.isfinite(pts[:, 0]) & np.isfinite(pts[:, 1])
    if not keep.any():
        return np.zeros(3)
    x, y = np.median(pts[keep, :2], axis=0)
    return np.array([np.floor(x / 1000.0) * 1000.0, np.floor(y / 1000.0) * 1000.0, 0.0])
