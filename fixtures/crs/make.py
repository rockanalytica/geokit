"""Write the CRS fixtures: for each CRS, what `crs_definition` gives the page
and a few positions in it with their longitude and latitude worked out by
pyproj, which the viewer's `lonLat` must reproduce with proj4js.

Run from the repo root:  uv run --project python/geokit-geo python fixtures/crs/make.py
"""

from __future__ import annotations

import json
from pathlib import Path

import pyproj
from geokit_geo import crs_definition

HERE = Path(__file__).parent

# a CRS, and positions in it (x, y): metres, or degrees for a geographic CRS
CASES = {
    "utm-23s-sirgas": (
        "EPSG:31983",
        [(500_000, 7_000_000), (712_345.678, 7_456_789.012)],
    ),
    "utm-23s-sirgas-compound": ("EPSG:31983+5773", [(612_000, 7_300_000)]),
    "utm-23s-wgs84": ("EPSG:32723", [(712_345, 7_456_789)]),
    "polyconic-sirgas": ("EPSG:5880", [(5_000_000, 7_400_000)]),
    "utm-23s-sad69": ("EPSG:29193", [(650_000, 7_800_000)]),
    "sirgas-geographic": ("EPSG:4674", [(-45.1, -23.2)]),
    # a .prj as GDAL writes it, with a shift to WGS 84 that must be left out
    "utm-23s-sad69-towgs84": (
        "+proj=utm +zone=23 +south +ellps=aust_SA "
        "+towgs84=-57,1,-41,0,0,0,0 +units=m +no_defs +type=crs",
        [(650_000, 7_800_000)],
    ),
    "web-mercator": ("EPSG:3857", [(-5_000_000, -2_600_000)]),
}


def main() -> None:
    for name, (crs, points) in CASES.items():
        d = crs_definition(crs)
        to_geo = pyproj.Transformer.from_crs(
            pyproj.CRS.from_json_dict(d["crs"]),
            pyproj.CRS.from_json_dict(d["geographic"]),
            always_xy=True,
        )
        expected = [list(to_geo.transform(x, y)) for x, y in points]
        out = {
            "crs": crs,
            "definition": d,
            "points": [list(p) for p in points],
            "lonLat": expected,
        }
        (HERE / f"{name}.json").write_text(
            json.dumps(out, indent=2) + "\n", newline="\n"
        )


if __name__ == "__main__":
    main()
