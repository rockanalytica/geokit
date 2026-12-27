"""Array files: how large arrays cross between the app and the Engine.

An Array file is raw little-endian, C-ordered bytes with no header, in the
Engine's scratch folder. The message carries its descriptor::

    {"path": "points.bin", "dtype": "float64", "shape": [1000, 3]}

``path`` is relative to the folder and uses ``/``, so it means the same file
on both sides of the Windows/WSL boundary. The folder is the core's to make
and to delete; the Engine deletes each inbound file once it has read it.
"""

from __future__ import annotations

import math
from pathlib import Path

import numpy as np

from geokit_engine.paths import inside
from geokit_engine.protocol import InvalidParams

DTYPES = ("uint8", "int8", "uint16", "int16", "uint32", "int32", "float32", "float64")

MAX_BYTES = 1 << 30
MAX_DIMS = 32


def write(folder: Path, name: str, array: np.ndarray) -> dict:
    """Write ``array`` as ``<name>.bin`` in ``folder``; return its descriptor."""
    array = np.asarray(array)
    if array.dtype.name not in DTYPES:
        raise TypeError(f"dtype {array.dtype.name} is not an Array file dtype")
    rel = f"{name}.bin"
    path = inside(folder, rel)
    path.parent.mkdir(parents=True, exist_ok=True)
    data = np.ascontiguousarray(array.astype(array.dtype.newbyteorder("<"), copy=False))
    part = path.with_name(path.name + ".part")
    data.tofile(part)
    part.replace(path)  # a reader never sees a half-written file
    return {"path": rel, "dtype": array.dtype.name, "shape": list(array.shape)}


def read(
    folder: Path,
    ref: object,
    *,
    dtype: str | None = None,
    ndim: int | None = None,
    consume: bool = True,
    max_bytes: int = MAX_BYTES,
) -> np.ndarray:
    """Read the inbound Array file that ``ref`` describes.

    The path must lie inside ``folder``; the size must match dtype x shape.
    ``consume`` deletes the file once read.
    """
    if not isinstance(ref, dict) or not {"path", "dtype", "shape"} <= set(ref):
        raise InvalidParams("an Array file needs path, dtype and shape")
    if ref["dtype"] not in DTYPES:
        raise InvalidParams("not an Array file dtype", dtype=str(ref["dtype"]))
    if dtype is not None and ref["dtype"] != dtype:
        raise InvalidParams(
            f"expected dtype {dtype}, got {ref['dtype']}", expected=dtype, got=ref["dtype"]
        )
    shape = ref["shape"]
    # bounded before math.prod: huge factors, or very many, would stall the loop
    if (
        not isinstance(shape, list)
        or len(shape) > MAX_DIMS
        or not all(type(s) is int and 0 <= s < 2**63 for s in shape)
    ):
        raise InvalidParams(f"shape must be a list of up to {MAX_DIMS} non-negative integers")
    if ndim is not None and len(shape) != ndim:
        raise InvalidParams(
            f"expected {ndim} dimensions, got {len(shape)}", expected=ndim, got=len(shape)
        )

    path = inside(folder, ref["path"])
    if not path.is_file():
        raise InvalidParams("the Array file does not exist", path=ref["path"])
    dt = np.dtype(ref["dtype"]).newbyteorder("<")
    expected = math.prod(shape) * dt.itemsize
    if expected > max_bytes:
        raise InvalidParams("the Array file is too large", expected=expected, limit=max_bytes)
    size = path.stat().st_size
    if size != expected:
        raise InvalidParams(
            "the Array file's size does not match its dtype and shape",
            path=ref["path"],
            expected=expected,
            got=size,
        )
    try:  # an empty array may still claim a shape numpy cannot hold
        array = np.fromfile(path, dtype=dt).reshape(shape).astype(ref["dtype"])
    except (ValueError, OverflowError):
        raise InvalidParams("not a shape an array can have") from None
    if consume:
        path.unlink(missing_ok=True)
    return array
