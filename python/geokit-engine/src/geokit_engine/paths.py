"""Paths named by a request, held inside a folder the Engine was handed."""

from __future__ import annotations

import re
from pathlib import Path

from geokit_engine.protocol import InvalidParams

# Windows opens these as devices, extension or not, in any folder on older
# versions. Refused everywhere, so a path means the same on every computer.
_DEVICES = {"CON", "PRN", "AUX", "NUL", "CONIN$", "CONOUT$"} | {
    f"{name}{digit}" for name in ("COM", "LPT") for digit in "123456789\u00b9\u00b2\u00b3"
}


def inside(folder: Path, relative: object) -> Path:
    """``folder / relative`` with links and junctions followed, or InvalidParams
    unless that is inside ``folder``."""
    refused = InvalidParams("not a relative path inside the folder", path=str(relative))
    # A drive, a root or a share is refused before the file system sees it
    # (resolving a share would reach over to another computer); ":" also
    # names a drive or a hidden stream on Windows.
    if (
        not isinstance(relative, str)
        or not relative
        or relative.startswith(("/", "\\"))
        or ":" in relative
        or "\0" in relative
        or any(
            part.split(".")[0].rstrip(" ").upper() in _DEVICES
            for part in re.split(r"[/\\]", relative)
        )
    ):
        raise refused
    try:
        base = Path(folder).resolve()
        path = (base / relative).resolve()
    except (OSError, RuntimeError, ValueError):
        raise refused from None
    if base not in path.parents:
        raise refused
    return path
