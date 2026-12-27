"""Every request is answered, and every Problem can be worded."""

import sys

import numpy as np
import pytest

from geokit_engine import protocol
from geokit_engine.harness import InProcess, RpcError
from geokit_engine.server import Deferred, Engine, method

UNWRITABLE = {
    "nan": float("nan"),
    "infinity": [1.0, float("inf")],
    "numpy": np.array([np.nan]),
    "object": object(),
    "surrogate": "\ud800",
}


def app(methods) -> InProcess:
    return InProcess(lambda write: Engine(write, methods=methods))


def failed(client, name) -> RpcError:
    with pytest.raises(RpcError) as err:
        client.call(name, timeout=10)
    return err.value


@pytest.mark.parametrize("kind", UNWRITABLE)
@pytest.mark.parametrize("deferred", [False, True])
def test_an_answer_that_is_not_json_is_an_error_not_silence(kind, deferred):
    methods = {}
    value = UNWRITABLE[kind]
    method("test.bad", methods)(
        lambda e, p: Deferred(lambda progress: value) if deferred else value
    )
    client = app(methods)
    assert failed(client, "test.bad").code == protocol.INTERNAL_ERROR
    assert client.call("engine.hello")  # the loop is still there
    assert client.bad_lines == []
    client.close()


def test_a_nan_over_the_pipe(engine):
    client = engine()
    assert failed(client, "standin.nan").code == protocol.INTERNAL_ERROR
    assert client.call("standin.echo") == {}


def test_a_note_that_is_not_json_is_dropped():
    methods = {}

    def noisy(engine, params):
        engine.notify("test.note", {"value": float("nan")})
        return 1

    method("test.noisy", methods)(noisy)
    client = app(methods)
    assert client.call("test.noisy") == 1
    assert client.notifications == [] and client.bad_lines == []
    client.close()


class Elsewhere(Exception):  # noqa: N818
    """Another package's Problem: the same shape, not the same class."""

    def __init__(self, code, english, **params):
        super().__init__(english)
        self.code, self.english, self.params = code, english, params


def raising(exc) -> RpcError:
    methods = {}

    def bad(engine, params):
        raise exc

    method("test.bad", methods)(bad)
    client = app(methods)
    err = failed(client, "test.bad")
    client.close()
    return err


def test_params_are_text_or_whole_numbers():
    err = raising(
        protocol.Problem(
            "test.no",
            "No.",
            half=0.5,
            whole=3.0,
            list=["a", 2],
            flag=True,
            none=None,
            nan=float("nan"),
            count=np.int64(4),
            huge=2**70,
        )
    )
    assert err.code == protocol.PROBLEM
    assert err.data["params"] == {
        "half": "0.5",
        "whole": 3,
        "list": "a, 2",
        "flag": "true",
        "nan": "nan",
        "count": 4,
        "huge": str(2**70),
    }


def test_another_packages_problem_keeps_its_code():
    err = raising(Elsewhere("other.code", "Words.", crs="EPSG:1"))
    assert err.code == protocol.PROBLEM
    assert err.data == {"code": "other.code", "english": "Words.", "params": {"crs": "EPSG:1"}}


def test_geokit_geos_problem_keeps_its_code():
    geo = pytest.importorskip("geokit_geo.problem")
    err = raising(geo.Problem("crs.unknown", "No such CRS.", crs="x"))
    assert err.data["code"] == "crs.unknown"


def test_a_code_alone_does_not_make_a_problem():
    class Coded(Exception):  # noqa: N818
        code = "ENOENT"

    assert raising(Coded()).code == protocol.INTERNAL_ERROR


class Unprintable:
    def __str__(self):
        raise RuntimeError("no text")


@pytest.mark.parametrize("value", [10**5000, Unprintable()], ids=["huge", "unprintable"])
@pytest.mark.parametrize("deferred", [False, True])
def test_a_problem_whose_param_has_no_text_is_still_answered(value, deferred):
    methods = {}

    def bad(progress=None):
        raise protocol.Problem("test.no", "No.", n=value)

    method("test.bad", methods)(lambda e, p: Deferred(bad) if deferred else bad())
    client = app(methods)
    assert failed(client, "test.bad").code == protocol.INTERNAL_ERROR
    assert client.call("engine.hello")
    client.close()


def test_work_that_exits_is_still_answered():
    methods = {}
    method("test.exit", methods)(lambda e, p: Deferred(lambda progress: sys.exit(1)))
    client = app(methods)
    assert failed(client, "test.exit").code == protocol.INTERNAL_ERROR
    client.close()
