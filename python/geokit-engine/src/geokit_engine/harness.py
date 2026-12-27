"""Harnesses for an Engine's tests.

- :class:`Pipe` runs an Engine as a process and talks to it over stdin and
  stdout, as an app does. Every line it writes must be a JSON-RPC message.
- :class:`InProcess` runs an :class:`~geokit_engine.server.Engine` on a
  thread, for what the pipe can't reach: a method added by the test, timing.
"""

from __future__ import annotations

import json
import queue
import subprocess
import threading
from collections.abc import Callable
from pathlib import Path

from geokit_engine.server import Engine


class RpcError(Exception):
    def __init__(self, error: dict) -> None:
        super().__init__(error.get("message"))
        self.code = error["code"]
        self.message = error["message"]
        self.data = error.get("data") or {}


def _not_json(constant: str):
    raise ValueError(f"{constant} is not JSON")


def parse(line: bytes) -> dict:
    """A line as a strict reader takes it: Python's own takes NaN too."""
    message = json.loads(line, parse_constant=_not_json)
    if not isinstance(message, dict) or message.get("jsonrpc") != "2.0":
        raise ValueError("not a JSON-RPC 2.0 message")
    return message


class Client:
    """Requests and answers over a queue of incoming messages."""

    def __init__(self) -> None:
        self.incoming: queue.Queue = queue.Queue()
        self.notifications: list[dict] = []
        self.bad_lines: list[bytes] = []
        self._next = 0

    def receive(self, line: bytes) -> None:
        try:
            self.incoming.put(parse(line))
        except ValueError:
            self.bad_lines.append(line)

    def send_raw(self, text: str) -> None:
        raise NotImplementedError

    def _next_message(self, timeout: float) -> dict:
        message = self.incoming.get(timeout=timeout)
        if message is None:
            self.incoming.put(None)  # and for whoever asks next
            raise EOFError("the Engine has ended")
        return message

    def send(self, method: str, params: dict | None = None, *, req_id=None):
        """Send a request without waiting; returns its id."""
        if req_id is None:
            self._next += 1
            req_id = self._next
        message = {"jsonrpc": "2.0", "id": req_id, "method": method}
        if params is not None:
            message["params"] = params
        self.send_raw(json.dumps(message))
        return req_id

    def wait_response(self, req_id, timeout: float = 30) -> dict:
        while True:
            message = self._next_message(timeout)
            if "method" in message:
                self.notifications.append(message)
            elif message.get("id") == req_id:
                return message
            else:
                raise AssertionError(f"unexpected response {message}")

    def call(self, method: str, params: dict | None = None, *, timeout: float = 30):
        message = self.wait_response(self.send(method, params), timeout)
        if "error" in message:
            raise RpcError(message["error"])
        return message["result"]

    def wait_notification(self, method: str, timeout: float = 30, **match) -> dict:
        """The next note of this name whose params hold every ``match``."""

        def wanted(note: dict) -> bool:
            return note["method"] == method and all(
                note["params"].get(k) == v for k, v in match.items()
            )

        for note in self.notifications:
            if wanted(note):
                self.notifications.remove(note)
                return note
        while True:
            message = self._next_message(timeout)
            if "method" not in message:
                raise AssertionError(f"unexpected response {message}")
            if wanted(message):
                return message
            self.notifications.append(message)

    def drained(self, method: str) -> list[dict]:
        """The notes of this name received so far, which are then forgotten."""
        while True:
            try:
                message = self.incoming.get_nowait()
            except queue.Empty:
                break
            if message is None or "method" not in message:
                self.incoming.put(message)  # the end, or an answer: not ours to take
                break
            self.notifications.append(message)
        hits = [n for n in self.notifications if n["method"] == method]
        self.notifications = [n for n in self.notifications if n["method"] != method]
        return hits


class Pipe(Client):
    """``command`` is the whole of it, the Engine's arguments included."""

    def __init__(
        self, command: list[str], stderr: Path, *, env: dict | None = None, ready_s: float = 120
    ) -> None:
        super().__init__()
        self.stderr = open(stderr, "wb")
        self.proc = subprocess.Popen(
            command,
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=self.stderr,
            env=env,
        )
        self._reader = threading.Thread(target=self._read, daemon=True)
        self._reader.start()
        try:
            self.hello = self.wait_notification("engine.ready", timeout=ready_s)["params"]
        except BaseException:
            self.proc.kill()
            self.stderr.close()
            raise

    def _read(self) -> None:
        for line in iter(self.proc.stdout.readline, b""):
            self.receive(line)
        self.incoming.put(None)

    def send_raw(self, text: str) -> None:
        self.proc.stdin.write(text.encode("utf-8") + b"\n")
        self.proc.stdin.flush()

    def wait(self, timeout: float = 30) -> int:
        """The exit code, once the Engine has ended."""
        try:
            code = self.proc.wait(timeout=timeout)
        except subprocess.TimeoutExpired:
            self.proc.kill()
            raise
        finally:
            self.stderr.close()
        self._reader.join(timeout=timeout)
        return code

    def close(self) -> int:
        """Close its stdin, as an app that goes away does."""
        self.proc.stdin.close()
        return self.wait()


class InProcess(Client):
    """``make(write)`` builds the Engine."""

    def __init__(self, make: Callable[[Callable[[bytes], None]], Engine]) -> None:
        super().__init__()
        self._lines: queue.Queue = queue.Queue()
        self.engine = make(self.receive)
        self._thread = threading.Thread(
            target=self.engine.serve, args=(iter(self._lines.get, b""),), daemon=True
        )
        self._thread.start()
        self.wait_notification("engine.ready")

    def send_raw(self, text: str) -> None:
        self._lines.put(text.encode("utf-8") + b"\n")

    def close(self) -> None:
        self._lines.put(b"")
        self._thread.join(timeout=30)
