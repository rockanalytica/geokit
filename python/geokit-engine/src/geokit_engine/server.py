"""The Engine's loop: read requests, dispatch them, answer, notify.

Threading model. One rule: **only the loop thread touches an app's state.**

- A reader thread turns input lines into events on a queue.
- The loop thread takes events one at a time and runs the handler.
- A handler that would take long returns a :class:`Deferred`: its ``work``
  runs on a small thread pool against snapshots, reporting progress (which
  is also where cancellation lands), and its ``finish`` runs back on the
  loop thread. The response is sent after ``finish``.

So requests can overlap (a cancel arrives while work runs) without the state
ever being touched from two threads. An app subclasses :class:`Engine` to
hold its state, through the hooks ``hello``, ``run_deferred``, ``tick`` and
``close``.
"""

from __future__ import annotations

import json
import logging
import math
import queue
import threading
import time
from collections.abc import Callable, Iterable, Iterator
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from pathlib import Path
from typing import IO, Any

from geokit_engine import PROTOCOL_VERSION, __version__, paths, protocol
from geokit_engine.protocol import InvalidParams, Problem

log = logging.getLogger("geokit_engine")

MAX_LINE_BYTES = 64 << 20

ProgressFn = Callable[..., None]


class Cancelled(Exception):
    """Raised inside a Deferred's work when its request was cancelled."""


@dataclass
class Deferred:
    """A handler's answer that takes a while (see module docstring).

    ``work(progress)`` runs off the loop thread and must not touch the app's
    state; ``progress(fraction, message="")`` sends a progress notification
    and raises :class:`Cancelled` once the request is cancelled.
    ``finish(value)`` runs on the loop thread; its return is the response.
    """

    work: Callable[[ProgressFn], Any]
    finish: Callable[[Any], Any] | None = None


@dataclass
class Method:
    name: str
    fn: Callable[[Engine, dict], Any]


#: The app's methods, unless its Engine is given a registry of its own.
METHODS: dict[str, Method] = {}
_BUILTINS: dict[str, Method] = {}


def method(name: str, registry: dict[str, Method] = METHODS):
    """Register ``fn(engine, params)`` as the JSON-RPC method ``name``."""

    def register(fn):
        registry[name] = Method(name, fn)
        return fn

    return register


def require(params: dict, key: str, kind: type | tuple[type, ...]) -> Any:
    """``params[key]``, checked to be of ``kind`` (bool is not an int)."""
    if key not in params:
        raise InvalidParams(f"missing param {key!r}", param=key)
    value = params[key]
    kinds = kind if isinstance(kind, tuple) else (kind,)
    if (isinstance(value, bool) and bool not in kinds) or not isinstance(value, kinds):
        raise InvalidParams(f"param {key!r} has the wrong type", param=key)
    return value


def optional(params: dict, key: str, kind: type | tuple[type, ...], default: Any) -> Any:
    if params.get(key) is None:
        return default
    return require(params, key, kind)


def read_lines(stream: IO[bytes], limit: int = MAX_LINE_BYTES) -> Iterator[bytes | None]:
    """The stream's lines; None in place of one over ``limit`` bytes, which is
    read past without being kept."""
    while line := stream.readline(limit + 1):
        if len(line) <= limit:
            yield line
            continue
        while line and not line.endswith(b"\n"):
            line = stream.readline(limit)
        yield None


def _failure(req_id: Any, exc: BaseException) -> dict:
    """The error response for what a handler raised. A bug's message and
    traceback hold file paths, so they go to the log only."""
    if isinstance(exc, Cancelled):
        exc = Problem("request.cancelled", "Cancelled.")
    try:
        data = protocol.problem_data(exc)
    except Exception:  # a param with no text: the request must still be answered
        log.exception("a Problem's params could not be written")
        data = None
    if data is None:
        log.error("request %r failed", req_id, exc_info=exc)
        return protocol.error(
            req_id,
            protocol.INTERNAL_ERROR,
            f"internal error ({type(exc).__name__}); see the Engine's log",
        )
    code = protocol.INVALID_PARAMS if isinstance(exc, InvalidParams) else protocol.PROBLEM
    return protocol.error(req_id, code, data["english"], data)


def _valid_id(req_id: Any) -> bool:
    """Whether ``req_id`` can be written back in an answer."""
    if isinstance(req_id, str):
        return not any("\ud800" <= c <= "\udfff" for c in req_id)
    return req_id is None or type(req_id) is int


def _not_json(constant: str):
    raise ValueError(f"{constant} is not JSON")


def _finite(number: str) -> float:
    """``1e999`` is JSON to the letter but reads as Infinity."""
    value = float(number)
    if not math.isfinite(value):
        raise ValueError("a number is too large")
    return value


class Engine:
    """One Engine: its methods and its pending requests.

    ``scratch`` is the folder for Array files; ``root`` the one folder that
    may be read through :meth:`stored`. Both are the core's to choose.
    """

    version = __version__  # an app's own
    max_line = MAX_LINE_BYTES
    tick_s: float | None = None  # how often ``tick`` runs, if at all

    def __init__(
        self,
        write: Callable[[bytes], None],
        *,
        scratch: Path | None = None,
        root: Path | None = None,
        methods: dict[str, Method] | None = None,
        workers: int = 2,
    ) -> None:
        self.scratch = scratch
        self.root = root
        self.methods = {**(METHODS if methods is None else methods), **_BUILTINS}
        self._write = write
        self._write_lock = threading.Lock()
        self._events: queue.Queue = queue.Queue()
        self._pool = ThreadPoolExecutor(max_workers=workers, thread_name_prefix="engine-work")
        self._cancel_flags: dict[Any, threading.Event] = {}
        self._drops: dict[Any, Callable[[], None]] = {}
        self._running = True

    def stored(self, relative: object) -> Path:
        """The file a request names inside ``root``, to be opened for reading only."""
        if self.root is None:
            raise Problem("request.no_root", "The Engine was given no folder to read.")
        return paths.inside(self.root, relative)

    # -- hooks (loop thread) ----------------------------------------------
    def hello(self) -> dict:
        return {
            "protocol": PROTOCOL_VERSION,
            "version": self.version,
            "methods": sorted(self.methods),
            "maxLine": self.max_line,
        }

    def tick(self) -> None:
        """Runs every ``tick_s`` seconds, while requests keep coming too."""

    def close(self) -> None:
        """Runs once, as the Engine stops."""

    # -- output (any thread) ----------------------------------------------
    def send(self, message: dict) -> None:
        try:
            data = protocol.encode(message)
        except Exception:
            log.exception("a message could not be written as JSON")
            if "id" not in message:  # a note is dropped; an answer must arrive
                return
            data = protocol.encode(
                protocol.error(
                    message["id"],
                    protocol.INTERNAL_ERROR,
                    "the answer could not be written as JSON; see the Engine's log",
                )
            )
        with self._write_lock:
            try:
                self._write(data)
            except (OSError, ValueError):
                self._events.put(("eof", None))  # the app is gone

    def notify(self, name: str, params: dict) -> None:
        self.send(protocol.notification(name, params))

    def post(self, fn: Callable[[], None]) -> None:
        """Run ``fn`` on the loop thread (from any thread)."""
        self._events.put(("call", fn))

    # -- the loop -----------------------------------------------------------
    def serve(self, lines: Iterable[bytes | None]) -> None:
        """Answer requests read from ``lines`` until shutdown or end of input.
        None stands for a line that was too long (:func:`read_lines`)."""

        def reader() -> None:
            try:
                for line in lines:
                    self._events.put(("line", line))
            finally:
                self._events.put(("eof", None))

        threading.Thread(target=reader, name="engine-stdin", daemon=True).start()
        self.notify("engine.ready", self.hello())
        next_tick = time.monotonic() + (self.tick_s or 0)
        while self._running:
            timeout = max(0.0, next_tick - time.monotonic()) if self.tick_s else None
            try:
                kind, payload = self._events.get(timeout=timeout)
            except queue.Empty:
                kind, payload = None, None
            if self.tick_s and time.monotonic() >= next_tick:
                self._guarded(self.tick)
                next_tick = time.monotonic() + self.tick_s
            if kind == "line":
                self._handle_line(payload)
            elif kind == "call":
                self._guarded(payload)
            elif kind == "eof":
                break
        self.shutdown()

    def stop(self) -> None:
        self._running = False

    def shutdown(self) -> None:
        self._running = False
        self._guarded(self.close)
        self._pool.shutdown(wait=False, cancel_futures=True)

    def _guarded(self, fn: Callable[[], None]) -> None:
        try:
            fn()
        except Exception as exc:
            log.exception("engine callback failed")
            self.notify(
                "engine.log",
                {
                    "level": "error",
                    "message": f"internal error ({type(exc).__name__}); see the Engine's log",
                },
            )

    # -- dispatch -------------------------------------------------------------
    def _handle_line(self, raw: bytes | str | None) -> None:
        if raw is None:
            self.send(
                protocol.error(
                    None,
                    protocol.INVALID_REQUEST,
                    "the line is too long",
                    {"maxLine": self.max_line},
                )
            )
            return
        try:
            text = (raw.decode("utf-8") if isinstance(raw, bytes) else raw).strip()
            if not text:
                return
            msg = json.loads(text, parse_constant=_not_json, parse_float=_finite)
        except (ValueError, RecursionError) as exc:  # too deep, or a number too long
            self.send(protocol.error(None, protocol.PARSE_ERROR, f"parse error: {exc}"))
            return
        req_id = msg.get("id") if isinstance(msg, dict) else None
        if not _valid_id(req_id):
            msg, req_id = None, None
        if (
            not isinstance(msg, dict)
            or msg.get("jsonrpc") != "2.0"
            or not isinstance(msg.get("method"), str)
        ):
            self.send(
                protocol.error(req_id, protocol.INVALID_REQUEST, "not a JSON-RPC 2.0 request")
            )
            return
        self._dispatch(req_id, msg["method"], msg.get("params"), is_notification="id" not in msg)

    def _dispatch(self, req_id: Any, name: str, params: Any, is_notification: bool) -> None:
        def reply(message: dict) -> None:
            if not is_notification:
                self.send(message)

        entry = self.methods.get(name)
        if entry is None:
            reply(
                protocol.error(
                    req_id, protocol.METHOD_NOT_FOUND, f"no method {name!r}", {"method": name}
                )
            )
            return
        if params is None:
            params = {}
        if not isinstance(params, dict):
            reply(protocol.error(req_id, protocol.INVALID_PARAMS, "params must be an object"))
            return
        try:
            result = entry.fn(self, params)
        except Exception as exc:
            reply(_failure(req_id, exc))
            return
        if isinstance(result, Deferred):
            self.run_deferred(req_id, result, reply)
        else:
            reply(protocol.response(req_id, result))

    def run_deferred(self, req_id: Any, deferred: Deferred, reply: Callable[[dict], None]) -> None:
        """A hook: an app wraps ``deferred.finish`` here to check, for every
        method, that what the work started from is still there."""
        flag = threading.Event()
        if req_id is not None:
            self._cancel_flags[req_id] = flag

        def progress(fraction: float, message: str = "") -> None:
            if flag.is_set():
                raise Cancelled()
            if req_id is not None:
                self.notify(
                    "request.progress",
                    {"id": req_id, "fraction": float(fraction), "message": message},
                )

        def finish(value: Any, failed: BaseException | None) -> None:
            self._cancel_flags.pop(req_id, None)
            self._drops.pop(req_id, None)
            if failed is not None:
                reply(_failure(req_id, failed))
                return
            try:
                result = deferred.finish(value) if deferred.finish else value
            except Exception as exc:
                reply(_failure(req_id, exc))
                return
            reply(protocol.response(req_id, result))

        def work() -> None:
            try:
                if flag.is_set():  # cancelled just as a worker took it
                    raise Cancelled()
                value = deferred.work(progress)
            except BaseException as exc:  # sys.exit too: a call has no timeout
                failed = exc  # ``exc`` is unbound once the block ends
                self.post(lambda: finish(None, failed))
                return
            self.post(lambda: finish(value, None))

        future = self._pool.submit(work)

        def drop() -> None:
            """Cancelled while still waiting for a worker: answered now, never run."""
            if future.cancel():
                self.post(lambda: finish(None, Cancelled()))

        if req_id is not None:
            self._drops[req_id] = drop

    def cancel_request(self, req_id: Any) -> bool:
        flag = self._cancel_flags.get(req_id)
        if flag is None:
            return False
        flag.set()
        drop = self._drops.get(req_id)
        if drop is not None:
            drop()
        return True


@method("engine.hello", _BUILTINS)
def _hello(engine: Engine, params: dict) -> dict:
    return engine.hello()


@method("engine.shutdown", _BUILTINS)
def _shutdown(engine: Engine, params: dict) -> dict:
    engine.stop()
    return {}


@method("engine.cancel", _BUILTINS)
def _cancel(engine: Engine, params: dict) -> dict:
    return {"cancelled": engine.cancel_request(require(params, "id", (int, str)))}
