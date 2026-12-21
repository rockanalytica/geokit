"""Write the Image fixtures: tiny GeoTIFFs and a PNG with a world file, each
with the `.expected.json` a reader must produce from it.

Run from the repo root:  uv run --project python/geokit-geo python fixtures/image/make.py

The files are written byte by byte with the standard library (and pyproj for
the `.prj` text), so what is in them is exactly what this script says, and
the expected Registrations are worked out here from each file's own
georeferencing, independently of the readers under test. An Image's Frame is
(column, -row) from the top-left corner of the top-left pixel (ADR 0003).
"""

from __future__ import annotations

import json
import math
import struct
import zlib
from pathlib import Path

import pyproj

HERE = Path(__file__).parent

SHORT, LONG, ASCII, DOUBLE = 3, 4, 2, 12
_SIZE = {SHORT: 2, LONG: 4, ASCII: 1, DOUBLE: 8}
_FMT = {SHORT: "H", LONG: "I", DOUBLE: "d"}

# GeoKeys
MODEL_TYPE, RASTER_TYPE, GEOGRAPHIC, PROJECTED = 1024, 1025, 2048, 3072


def tiff(name: str, *pages: tuple[list, bytes]) -> None:
    """A little-endian, uncompressed TIFF of one or more pages (IFDs), each
    given as ``page(...)`` gives it: the first the Image, the others its
    overviews or masks."""
    out = bytearray(b"II*\0" + struct.pack("<I", 8))
    link = 4  # where the offset of the next IFD is written
    for tags, pixels in pages:
        if len(out) % 2:
            out += b"\0"
        ifd_at = len(out)
        out[link : link + 4] = struct.pack("<I", ifd_at)
        # the IFD, then the values too large to sit in it, then the pixels
        after = ifd_at + 2 + 12 * len(tags) + 4
        blobs: list[bytes] = []
        entries = []
        for tag, kind, values in tags:
            count = len(values)
            raw = (
                bytes(values)
                if kind == ASCII
                else struct.pack(f"<{count}{_FMT[kind]}", *values)
            )
            if len(raw) <= 4:
                entries.append((tag, kind, count, raw.ljust(4, b"\0")))
            else:
                if after % 2:
                    blobs.append(b"\0")
                    after += 1
                entries.append((tag, kind, count, struct.pack("<I", after)))
                blobs.append(raw)
                after += len(raw)
        out += struct.pack("<H", len(entries))
        for tag, kind, count, value in entries:
            if tag == 273:
                value = struct.pack("<I", after)
            out += struct.pack("<HHI", tag, kind, count) + value
        link = len(out)
        out += struct.pack("<I", 0)
        for b in blobs:
            out += b
        assert len(out) == after
        out += pixels
    (HERE / name).write_bytes(bytes(out))


def page(
    width: int,
    height: int,
    pixels: bytes,
    *,
    samples: int,
    bits: int = 8,
    photometric: int,
    subfile: int | None = None,
    extra: int | None = None,
    scale: tuple[float, float] | None = None,
    tiepoint: tuple[float, float] | None = None,
    transform: list[float] | None = None,
    keys: list[tuple[int, int]] = (),
    nodata: str | None = None,
    colormap: list[int] | None = None,
) -> tuple[list, bytes]:
    """One page's tags, sorted, and its pixels: a single uncompressed strip."""
    tags: list[tuple[int, int, list | bytes]] = [
        (256, LONG, [width]),
        (257, LONG, [height]),
        (258, SHORT, [bits] * samples),
        (259, SHORT, [1]),
        (262, SHORT, [photometric]),
        (273, LONG, [0]),  # strip offset, written by tiff()
        (277, SHORT, [samples]),
        (278, LONG, [height]),
        (279, LONG, [len(pixels)]),
        (284, SHORT, [1]),
        (339, SHORT, [1] * samples),
    ]
    if subfile is not None:
        tags.append((254, LONG, [subfile]))
    if colormap is not None:
        tags.append((320, SHORT, colormap))
    if extra is not None:
        tags.append((338, SHORT, [extra]))
    if scale is not None:
        tags.append((33550, DOUBLE, [scale[0], scale[1], 0.0]))
    if tiepoint is not None:
        tags.append((33922, DOUBLE, [0.0, 0.0, 0.0, tiepoint[0], tiepoint[1], 0.0]))
    if transform is not None:
        tags.append((34264, DOUBLE, transform))
    if keys:
        directory = [1, 1, 0, len(keys)]
        for key, value in sorted(keys):
            directory += [key, 0, 1, value]
        tags.append((34735, SHORT, directory))
    if nodata is not None:
        tags.append((42113, ASCII, nodata.encode() + b"\0"))
    tags.sort()
    return tags, pixels


def png(name: str, width: int, height: int, rgb: bytes) -> None:
    def chunk(kind: bytes, data: bytes) -> bytes:
        return (
            struct.pack(">I", len(data))
            + kind
            + data
            + struct.pack(">I", zlib.crc32(kind + data) & 0xFFFFFFFF)
        )

    rows = b"".join(
        b"\0" + rgb[r * width * 3 : (r + 1) * width * 3] for r in range(height)
    )
    data = (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0))
        + chunk(b"IDAT", zlib.compress(rows, 9))
        + chunk(b"IEND", b"")
    )
    (HERE / name).write_bytes(data)


def registration(
    affine: tuple[float, float, float, float, float, float], crs: str | None
) -> dict:
    """The Registration of a file's transform, given in the file's own
    (column, row) from the top-left corner: X = a col + b row + c,
    Y = d col + e row + f. In the Image's Frame (u, v) = (col, -row)."""
    a, b, c, d, e, f = affine
    return {
        "version": 1,
        "model": "affine2d",
        "crs": crs,
        "linear": [[a, 0.0 - b], [d, 0.0 - e]],
        "translation": [c, f],
        "points": [],
        "rms": {"fit": None, "check": None},
    }


def expected(name: str, **fields) -> None:
    body = {
        "width": None,
        "height": None,
        "crs": None,
        "registration": None,
        "rgba": None,
    }
    body["problem"] = None
    body.update(fields)
    (HERE / f"{name}.expected.json").write_text(
        json.dumps(body, indent=2) + "\n", newline="\n"
    )


def main() -> None:
    # 4 x 3 RGB, 10 m pixels, top-left corner at (500 000, 7 000 030), UTM 23S
    rgb = bytes(v for i in range(12) for v in (i * 20, 255 - i * 20, (i * 7) % 256))
    tiff(
        "utm-rgb.tif",
        page(
            4,
            3,
            rgb,
            samples=3,
            photometric=2,
            scale=(10, 10),
            tiepoint=(500_000, 7_000_030),
            keys=[(MODEL_TYPE, 1), (RASTER_TYPE, 1), (PROJECTED, 31983)],
        ),
    )
    expected(
        "utm-rgb",
        width=4,
        height=3,
        crs="EPSG:31983",
        registration=registration((10, 0, 500_000, 0, -10, 7_000_030), "EPSG:31983"),
        rgba=[v for i in range(12) for v in (*rgb[i * 3 : i * 3 + 3], 255)],
    )

    # 3 x 2 grey, PixelIsPoint: the tie point is the top-left pixel's centre,
    # so the corner is half a pixel up and left of it; 0 is no data
    grey = bytes([0, 50, 100, 150, 200, 250])
    tiff(
        "point-grey.tif",
        page(
            3,
            2,
            grey,
            samples=1,
            photometric=1,
            scale=(2, 2),
            tiepoint=(1000, 2000),
            nodata="0",
            keys=[(MODEL_TYPE, 1), (RASTER_TYPE, 2), (PROJECTED, 31983)],
        ),
    )
    expected(
        "point-grey",
        width=3,
        height=2,
        crs="EPSG:31983",
        registration=registration((2, 0, 999, 0, -2, 2001), "EPSG:31983"),
        rgba=[v for g in grey for v in (g, g, g, 0 if g == 0 else 255)],
    )

    # 2 x 2 RGBA, turned 30 degrees, 5 m pixels, by ModelTransformation
    s, t = 5.0, math.radians(30)
    a, b, c = s * math.cos(t), s * math.sin(t), 100.0
    d, e, f = s * math.sin(t), -s * math.cos(t), 200.0
    rgba = bytes([255, 0, 0, 255, 0, 255, 0, 128, 0, 0, 255, 0, 9, 9, 9, 255])
    tiff(
        "rotated-rgba.tif",
        page(
            2,
            2,
            rgba,
            samples=4,
            photometric=2,
            extra=2,
            transform=[a, b, 0, c, d, e, 0, f, 0, 0, 0, 0, 0, 0, 0, 1],
            keys=[(MODEL_TYPE, 1), (RASTER_TYPE, 1), (PROJECTED, 31983)],
        ),
    )
    expected(
        "rotated-rgba",
        width=2,
        height=2,
        crs="EPSG:31983",
        registration=registration((a, b, c, d, e, f), "EPSG:31983"),
        rgba=list(rgba),
    )

    # 2 x 2 grey in longitude and latitude, 0.001 degree pixels
    tiff(
        "lonlat.tif",
        page(
            2,
            2,
            bytes([10, 20, 30, 40]),
            samples=1,
            photometric=1,
            scale=(0.001, 0.001),
            tiepoint=(-45.0, -23.0),
            keys=[(MODEL_TYPE, 2), (RASTER_TYPE, 1), (GEOGRAPHIC, 4326)],
        ),
    )
    expected(
        "lonlat",
        width=2,
        height=2,
        crs="EPSG:4326",
        registration=registration((0.001, 0, -45.0, 0, -0.001, -23.0), "EPSG:4326"),
        rgba=[v for g in (10, 20, 30, 40) for v in (g, g, g, 255)],
    )

    # 2 x 1 palette: index 0 red, index 1 blue; 16-bit colour map entries
    cmap = [0] * 768
    cmap[0], cmap[256 + 1 + 256] = 65535, 65535  # red[0], blue[1]
    tiff(
        "palette.tif",
        page(2, 1, bytes([0, 1]), samples=1, photometric=3, colormap=cmap),
    )
    expected("palette", width=2, height=1, rgba=[255, 0, 0, 255, 0, 0, 255, 255])

    # 2 x 2 16-bit values: a grid of values, not an Image
    tiff(
        "values-16bit.tif",
        page(
            2,
            2,
            struct.pack("<4H", 1, 2, 3, 4),
            samples=1,
            bits=16,
            photometric=1,
            scale=(1, 1),
            tiepoint=(0, 0),
            keys=[(MODEL_TYPE, 1), (RASTER_TYPE, 1), (PROJECTED, 31983)],
        ),
    )
    expected("values-16bit", problem="image.not_colours")

    # 2 x 1 grey with an alpha band: the second pixel is see-through
    tiff(
        "grey-alpha.tif",
        page(2, 1, bytes([100, 255, 200, 0]), samples=2, photometric=1, extra=2),
    )
    expected(
        "grey-alpha", width=2, height=1, rgba=[100, 100, 100, 255, 200, 200, 200, 0]
    )

    # 4 x 4 RGB with, after it, a 2 x 2 mask overview (1-bit) and a 2 x 2
    # overview of its own colour: read reduced, only the overview will do
    tiff(
        "overviews.tif",
        page(4, 4, bytes([10, 20, 30]) * 16, samples=3, photometric=2),
        page(2, 2, bytes([0xC0, 0xC0]), samples=1, bits=1, photometric=4, subfile=5),
        page(2, 2, bytes([77, 77, 77]) * 4, samples=3, photometric=2, subfile=1),
    )
    expected(
        "overviews",
        width=4,
        height=4,
        rgba=[10, 20, 30, 255] * 16,
        reduced={"ceiling": 4, "rgba": [77, 77, 77, 255] * 4},
    )

    # 3 x 2 PNG with a world file (its C, F the top-left pixel's centre) and a .prj
    png("scan.png", 3, 2, bytes(range(0, 180, 10)))
    (HERE / "scan.pgw").write_text(
        "0.5\n0\n0\n-0.5\n300000.25\n7000000.75\n", newline="\n"
    )
    prj = pyproj.CRS("EPSG:31983").to_wkt("WKT1_ESRI")
    (HERE / "scan.prj").write_text(prj, newline="\n")
    expected(
        "scan",
        width=3,
        height=2,
        crs=prj,
        registration=registration((0.5, 0, 300_000, 0, -0.5, 7_000_001), prj),
    )


if __name__ == "__main__":
    main()
