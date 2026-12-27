"""Run an Engine on stdin and stdout: what an app's ``__main__`` calls.

stdin and stdout belong to the protocol alone. Before anything that loads
native code is imported, both are duplicated to private file descriptors:

- fd 1 is pointed at stderr, so a stray ``print`` from a library (or native
  code writing to fd 1) lands in the log instead of corrupting the stream.
- fd 0 is pointed at NUL. On Windows a synchronous read on a pipe blocks
  every other call on that pipe, and native runtimes probe fd 0 when they
  load: SciPy's Fortran BLAS, loaded on a worker thread while the reader
  sat in ``readline``, hung the Engine for ever.
- Both copies are taken before either redirect, so neither reuses the
  value of a startup handle that native runtimes probe as they load.

Logs go to stderr.
"""

from __future__ import annotations

import argparse
import logging
import os
import sys
from collections.abc import Callable
from pathlib import Path


def _log_to_stderr() -> None:
    logging.basicConfig(
        level=logging.INFO,
        stream=sys.stderr,
        format="%(asctime)s %(levelname)s %(name)s: %(message)s",
    )


def main(
    factory: Callable,
    argv: list[str] | None = None,
    setup_log: Callable[[], None] = _log_to_stderr,
) -> None:
    """Serve ``factory(write, scratch, root)`` until shutdown or end of input,
    then end the process. ``argv`` is ``--scratch DIR [--root DIR]``."""
    # Both copies first, before a dup2 frees a startup handle: Windows reuses
    # handle values, and a copy taken after ``dup2(2, 1)`` got the value of
    # the startup stdout. Native runtimes probe the startup handles (from
    # STARTUPINFO) when their DLL loads; probing the protocol pipe while the
    # reader sat in a read blocked for ever, holding the loader lock.
    proto_in = os.dup(sys.stdin.fileno())
    proto_out = os.dup(sys.stdout.fileno())
    sys.stdout.flush()
    os.dup2(sys.stderr.fileno(), sys.stdout.fileno())
    sys.stdout = sys.stderr
    # the log is UTF-8, not the locale's encoding
    sys.stderr.reconfigure(encoding="utf-8", errors="backslashreplace")
    out = os.fdopen(proto_out, "wb", buffering=0)

    null = os.open(os.devnull, os.O_RDONLY)
    os.dup2(null, sys.stdin.fileno())
    os.close(null)
    sys.stdin = open(os.devnull, encoding="utf-8")
    inp = os.fdopen(proto_in, "rb")

    # an Engine downloads nothing by itself, PROJ's grids included
    os.environ["PROJ_NETWORK"] = "OFF"

    parser = argparse.ArgumentParser(description="An Engine on stdin and stdout.")
    parser.add_argument("--scratch", type=Path, required=True, help="the folder for Array files")
    parser.add_argument("--root", type=Path, help="the one folder that may be read")
    args = parser.parse_args(argv)
    scratch = args.scratch.resolve()
    root = args.root.resolve() if args.root else None
    if root and (scratch.is_relative_to(root) or root.is_relative_to(scratch)):
        parser.error("the scratch folder and the root must be apart")

    setup_log()

    from geokit_engine.server import read_lines

    def write(data: bytes) -> None:
        view = memoryview(data)
        while view:  # an unbuffered pipe may take only part of a long line
            view = view[out.write(view) :]

    engine = factory(write, scratch, root)
    code = 0
    try:
        engine.serve(read_lines(inp, engine.max_line))
    except BaseException:
        logging.getLogger("geokit_engine").exception("the Engine failed")
        code = 1
    # End here, without interpreter finalisation: the reader thread may still
    # be blocked in readline (after engine.shutdown the app keeps the pipe
    # open), and finalising under it aborts the process ("could not acquire
    # lock for <stdin> at interpreter shutdown").
    logging.shutdown()
    sys.stderr.flush()
    out.close()
    os._exit(code)
