"""``python -m geokit_engine.standin --scratch DIR``: an Engine of no app, for
the tests of the host and of whatever starts Engines. Its methods have a
registry of their own, so importing this adds nothing to an app's."""

from __future__ import annotations

import os
import time
from typing import Any

from geokit_engine.bootstrap import main
from geokit_engine.protocol import Problem
from geokit_engine.server import Deferred, Engine, Method, method, optional, require

METHODS: dict[str, Method] = {}


@method("standin.echo", METHODS)
def _echo(engine: Engine, params: dict) -> dict:
    return params


@method("standin.double", METHODS)
def _double(engine: Engine, params: dict) -> dict:
    from geokit_engine import arrays  # numpy, only when arrays are asked for

    values = arrays.read(engine.scratch, require(params, "array", dict))
    return {"array": arrays.write(engine.scratch, "double", values + values)}


@method("standin.problem", METHODS)
def _problem(engine: Engine, params: dict) -> Any:
    raise Problem("standin.refused", "The stand-in refuses.", what="this", count=2)


@method("standin.fail", METHODS)
def _fail(engine: Engine, params: dict) -> Any:
    raise RuntimeError(f"the stand-in failed in {__file__}")


@method("standin.nan", METHODS)
def _nan(engine: Engine, params: dict) -> dict:
    return {"value": float("nan")}


@method("standin.print", METHODS)
def _print(engine: Engine, params: dict) -> dict:
    print("a library prints")
    os.write(1, b"native code writes\n")
    return {}


@method("standin.slow", METHODS)
def _slow(engine: Engine, params: dict) -> Deferred:
    steps = optional(params, "steps", int, 100)
    seconds = optional(params, "seconds", (int, float), 0.05)

    def work(progress):
        for i in range(steps):
            progress(i / steps)
            time.sleep(seconds)
        return {"steps": steps}

    return Deferred(work)


@method("standin.crash", METHODS)
def _crash(engine: Engine, params: dict) -> Any:
    os._exit(3)


def factory(write, scratch, root) -> Engine:
    return Engine(write, scratch=scratch, root=root, methods=METHODS)


if __name__ == "__main__":
    main(factory)
