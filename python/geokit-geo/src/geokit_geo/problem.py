"""The one error of the package.

A page cannot word anything in its reader's language from a bare string, so
what goes wrong is a code and what fills it, which the app words through its
strings as ``problem.<code>``, with the English alongside for logs and tests.
It mirrors ``Problem`` in ``@geokit/viewer`` and the ``geokit-env`` crate
(``code``, ``english``, ``params``), and serialises as they do.
"""

from __future__ import annotations

from typing import Any

Param = str | int | float


class Problem(Exception):
    """An error a person may read: a dotted code (the module first, as in
    ``crs.unknown``), the English, and what fills the words, by name."""

    def __init__(self, code: str, english: str, **params: Param) -> None:
        super().__init__(english)
        self.code = code
        self.english = english
        self.params: dict[str, Param] = dict(params)

    def __reduce__(self):
        # Exception pickles only its args (the English): give back all three,
        # so a Problem crosses from a worker process whole
        return (_rebuild, (self.code, self.english, self.params))

    def to_json(self) -> dict[str, Any]:
        """The shape the other languages read: params left out when there are none."""
        out: dict[str, Any] = {"code": self.code, "english": self.english}
        if self.params:
            out["params"] = dict(self.params)
        return out

    def __repr__(self) -> str:
        return f"Problem({self.code!r}, {self.english!r}, {self.params!r})"


def _rebuild(code: str, english: str, params: dict[str, Param]) -> Problem:
    return Problem(code, english, **params)
