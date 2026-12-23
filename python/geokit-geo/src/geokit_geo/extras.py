"""The packages only some of the modules need, which an app installs as an
extra (``geokit-geo[clouds]``), found when they are first used."""

from __future__ import annotations

from importlib import import_module
from typing import Any

from geokit_geo.problem import Problem


def need(package: str, extra: str) -> Any:
    """The module ``package``; the Problem ``extra.missing`` when its extra
    is not installed."""
    try:
        return import_module(package)
    except ModuleNotFoundError as e:
        raise Problem(
            "extra.missing",
            f"{package} is not installed: install geokit-geo[{extra}]",
            package=package,
            extra=extra,
        ) from e
