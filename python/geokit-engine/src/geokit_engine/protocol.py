"""JSON-RPC 2.0 framing and Problems.

One JSON object per line, UTF-8, ``\\n``-terminated, in both directions.
Batches are not supported. The JSON-RPC codes are for protocol faults, and
``-32000`` for every Problem. A Problem's ``data`` is ``{code, english,
params}``, as ``geokit-env`` and ``geokit_geo`` have it, so a page matches
on ``data.code`` and words the message itself.
"""

from __future__ import annotations

import json
from typing import Any

PARSE_ERROR = -32700
INVALID_REQUEST = -32600
METHOD_NOT_FOUND = -32601
INVALID_PARAMS = -32602
INTERNAL_ERROR = -32603
PROBLEM = -32000


class Problem(Exception):
    """Something the page should tell the user about, by ``code``.

    ``english`` is a fallback message; ``params`` carries the values the
    page needs to word it (names, counts).
    """

    def __init__(self, code: str, english: str, **params: Any) -> None:
        super().__init__(english)
        self.code = code
        self.english = english
        self.params = params


class InvalidParams(Problem):
    """A request whose params don't fit the method (JSON-RPC -32602)."""

    def __init__(self, english: str, **params: Any) -> None:
        super().__init__("request.invalid_params", english, **params)


def _param(value: Any) -> str | int:
    """A Problem's param as the other languages read it: text or a whole number."""
    if isinstance(value, str):
        return value
    if hasattr(value, "tolist"):  # a numpy scalar or array
        value = value.tolist()
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, float) and value.is_integer() and abs(value) < 2**53:
        return int(value)
    if isinstance(value, int) and -(2**63) <= value < 2**63:
        return value
    if isinstance(value, (list, tuple)):
        return ", ".join(str(_param(v)) for v in value)
    return str(value)


def problem_data(exc: BaseException) -> dict | None:
    """A Problem's ``data``, or None if ``exc`` is not one.

    Told by its attributes, not its class: other packages have their own
    ``Problem``, and this one depends on none of them.
    """
    code, english, params = (getattr(exc, a, None) for a in ("code", "english", "params"))
    if not (isinstance(code, str) and isinstance(english, str) and isinstance(params, dict)):
        return None
    return {
        "code": code,
        "english": english,
        "params": {str(k): _param(v) for k, v in params.items() if v is not None},
    }


def _default(obj: Any) -> Any:
    """Let numpy scalars, small arrays and paths through ``json.dumps``."""
    if hasattr(obj, "tolist"):
        return obj.tolist()
    if hasattr(obj, "__fspath__"):
        return str(obj)
    raise TypeError(f"{type(obj).__name__} is not JSON serialisable")


def encode(message: dict) -> bytes:
    """One message as a line of UTF-8 JSON (no embedded newlines).

    Raises for what is not JSON, NaN and Infinity included: a reader would
    drop such a line and wait for ever.
    """
    text = json.dumps(
        message, default=_default, ensure_ascii=False, allow_nan=False, separators=(",", ":")
    )
    return (text + "\n").encode("utf-8")


def response(req_id: Any, result: Any) -> dict:
    return {"jsonrpc": "2.0", "id": req_id, "result": result}


def error(req_id: Any, code: int, message: str, data: dict | None = None) -> dict:
    err: dict = {"code": code, "message": message}
    if data is not None:
        err["data"] = data
    return {"jsonrpc": "2.0", "id": req_id, "error": err}


def notification(method: str, params: dict) -> dict:
    return {"jsonrpc": "2.0", "method": method, "params": params}
