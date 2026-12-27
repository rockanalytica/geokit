"""The host over a real pipe, and on a thread."""

import io
import json
import os
import subprocess
import sys
import time
import tomllib
from pathlib import Path

import numpy as np
import pytest

import geokit_engine
from geokit_engine import PROTOCOL_VERSION, __version__, arrays, protocol
from geokit_engine.harness import InProcess, RpcError
from geokit_engine.server import Deferred, Engine, Method, method, read_lines

SRC = str(Path(geokit_engine.__file__).resolve().parents[1])


def error_of(client, name, params=None) -> RpcError:
    with pytest.raises(RpcError) as err:
        client.call(name, params)
    return err.value


def test_hello(engine):
    client = engine()
    hello = client.call("engine.hello")
    assert hello == client.hello
    assert hello["protocol"] == PROTOCOL_VERSION
    assert {"engine.hello", "engine.cancel", "engine.shutdown", "standin.echo"} <= set(
        hello["methods"]
    )


def test_the_package_and_its_project_name_one_version():
    project = Path(__file__).resolve().parents[1] / "pyproject.toml"
    assert tomllib.loads(project.read_text(encoding="utf-8"))["project"]["version"] == __version__


def test_the_stand_in_starts_without_numpy():
    code = "import sys, geokit_engine.standin; assert 'numpy' not in sys.modules"
    subprocess.run([sys.executable, "-c", code], check=True, env={**os.environ, "PYTHONPATH": SRC})


def test_text_goes_and_comes_back(engine):
    params = {"name": "Sao João\nsecond line \u2028", "n": [1, 2.5, None, True]}
    assert engine().call("standin.echo", params) == params


@pytest.mark.parametrize(
    "line",
    [
        "{not json",
        "NaN",
        '{"id": NaN}',
        '{"jsonrpc": "2.0", "id": 1, "method": "standin.echo", "params": {"x": -1e999}}',
        "[" * 100_000,
        '{"id": ' + "9" * 5000 + "}",
    ],
)
def test_a_line_that_is_not_json(engine, line):
    client = engine()
    client.send_raw(line)
    answer = client.wait_response(None)
    assert answer["error"]["code"] == protocol.PARSE_ERROR
    assert client.call("standin.echo") == {}


def test_bytes_that_are_not_utf_8_are_refused_not_replaced(engine):
    client = engine()
    client.proc.stdin.write(
        b'{"jsonrpc": "2.0", "id": 1, "method": "standin.echo", "params": {"a": "\xff"}}\n'
    )
    client.proc.stdin.flush()
    assert client.wait_response(None)["error"]["code"] == protocol.PARSE_ERROR


def test_the_log_is_utf_8_whatever_the_locale(engine, tmp_path):
    client = engine(
        "import logging\n"
        "from geokit_engine import standin\n"
        "from geokit_engine.server import method\n"
        "method('test.log', standin.METHODS)("
        "lambda e, p: logging.getLogger('t').warning(p['text']))\n"
        "standin.main(standin.factory)\n"
    )
    client.call("test.log", {"text": "S\u00e3o \u0394"})
    assert client.close() == 0
    assert "S\u00e3o \u0394" in (tmp_path / "stderr0.log").read_text(encoding="utf-8")


def test_the_harness_drains_and_matches_notes():
    methods = {}

    def noisy(engine, params):
        for n in (1, 2, 3):
            engine.notify("test.note", {"n": n})

    method("test.noisy", methods)(noisy)
    client = in_process(methods)
    client.call("test.noisy")
    assert client.wait_notification("test.note", n=2)["params"] == {"n": 2}
    assert [note["params"]["n"] for note in client.drained("test.note")] == [1, 3]
    assert client.drained("test.note") == []
    client.close()


@pytest.mark.parametrize(
    "message",
    [
        [],
        3,
        {"jsonrpc": "1.0", "id": 1, "method": "engine.hello"},
        {"jsonrpc": "2.0", "id": 1},
        {"jsonrpc": "2.0", "id": {"a": 1}, "method": "engine.hello"},
        {"jsonrpc": "2.0", "id": "\ud800", "method": "engine.hello"},
    ],
)
def test_a_line_that_is_not_a_request(engine, message):
    client = engine()
    client.send_raw(json.dumps(message))
    answer = client.incoming.get(timeout=30)
    assert answer["error"]["code"] == protocol.INVALID_REQUEST
    assert client.call("standin.echo") == {}


def test_a_line_too_long_is_refused_and_the_next_one_read(engine):
    client = engine(
        "from geokit_engine import standin; from geokit_engine.server import Engine;"
        "Engine.max_line = 1000; standin.main(standin.factory)"
    )
    assert client.hello["maxLine"] == 1000
    client.send_raw("x" * 50_000)
    answer = client.wait_response(None)
    assert answer["error"]["code"] == protocol.INVALID_REQUEST
    assert answer["error"]["data"] == {"maxLine": 1000}
    assert client.call("standin.echo") == {}


def test_read_lines_at_the_limit():
    stream = io.BytesIO(b"abc\n" + b"abcd\n" + b"ab\n" + b"abcdefghij")
    assert list(read_lines(stream, 4)) == [b"abc\n", None, b"ab\n", None]


def test_unknown_method_and_params_that_are_no_object(engine):
    client = engine()
    assert error_of(client, "no.such.method").code == protocol.METHOD_NOT_FOUND
    assert error_of(client, "standin.echo", [1]).code == protocol.INVALID_PARAMS
    err = error_of(client, "engine.cancel", {"id": [1]})
    assert err.code == protocol.INVALID_PARAMS
    assert err.data["params"] == {"param": "id"}


def test_a_notification_gets_no_answer(engine):
    client = engine()
    client.send_raw(json.dumps({"jsonrpc": "2.0", "method": "standin.echo"}))
    client.send_raw(json.dumps({"jsonrpc": "2.0", "method": "standin.fail"}))
    assert client.call("standin.echo") == {}  # the next answer is this one's


def test_a_problem(engine):
    err = error_of(engine(), "standin.problem")
    assert err.code == protocol.PROBLEM
    assert err.data == {
        "code": "standin.refused",
        "english": "The stand-in refuses.",
        "params": {"what": "this", "count": 2},
    }


def test_a_method_that_raises_keeps_its_paths_in_the_log(engine, tmp_path):
    client = engine()
    err = error_of(client, "standin.fail")
    assert err.code == protocol.INTERNAL_ERROR
    assert err.data == {}
    assert "standin" not in err.message
    assert client.call("standin.echo") == {}
    client.close()
    log = (tmp_path / "stderr0.log").read_text(encoding="utf-8")
    assert "Traceback" in log and "the stand-in failed in" in log


def test_what_a_library_prints_goes_to_the_log(engine, tmp_path):
    client = engine()
    client.call("standin.print")
    assert client.close() == 0
    log = (tmp_path / "stderr0.log").read_bytes()
    assert b"a library prints" in log and b"native code writes" in log


def test_shutdown(engine):
    client = engine()
    assert client.call("engine.shutdown") == {}
    assert client.wait() == 0  # with its stdin still open


@pytest.mark.parametrize("busy", [False, True])
def test_the_app_going_away_ends_the_engine(engine, busy):
    client = engine()
    if busy:
        client.send("standin.slow", {"steps": 1, "seconds": 600})
        client.call("standin.echo")
    started = time.monotonic()
    assert client.close() == 0
    assert time.monotonic() - started < 20


def test_progress_and_cancel(engine):
    client = engine()
    req = client.send("standin.slow", {"steps": 2000, "seconds": 0.01})
    note = client.wait_notification("request.progress")
    assert note["params"]["id"] == req
    assert client.call("engine.cancel", {"id": req}) == {"cancelled": True}
    assert client.wait_response(req)["error"]["data"]["code"] == "request.cancelled"
    assert client.call("engine.cancel", {"id": req}) == {"cancelled": False}
    assert client.call("standin.slow", {"steps": 3, "seconds": 0}) == {"steps": 3}


def test_a_call_cancelled_while_it_waits_for_a_worker_is_answered_at_once(engine):
    client = engine()
    for _ in range(2):  # both workers taken, for longer than the test runs
        client.send("standin.slow", {"steps": 1, "seconds": 600})
    queued = client.send("standin.slow", {"steps": 1, "seconds": 0})
    assert client.call("engine.cancel", {"id": queued}) == {"cancelled": True}
    assert client.wait_response(queued)["error"]["data"]["code"] == "request.cancelled"


def test_an_array_through_the_stand_in(engine, scratch):
    client = engine()
    ref = arrays.write(scratch, "in/values", np.array([1.5, -2.0, np.inf]))
    out = client.call("standin.double", {"array": ref})["array"]
    assert arrays.read(scratch, out).tolist() == [3.0, -4.0, np.inf]
    assert not (scratch / ref["path"]).exists()


def test_no_socket_is_made_and_proj_stays_off_line(engine):
    client = engine(
        "import sys\n"
        "def watch(event, args):\n"
        "    if event.startswith('socket.'): raise RuntimeError(event)\n"
        "sys.addaudithook(watch)\n"
        "import os\n"
        "from geokit_engine import standin\n"
        "from geokit_engine.server import method\n"
        "method('test.proj', standin.METHODS)(lambda e, p: os.environ.get('PROJ_NETWORK'))\n"
        "standin.main(standin.factory)\n"
    )
    assert client.call("test.proj") == "OFF"
    client.call("standin.slow", {"steps": 2, "seconds": 0})
    client.call("standin.print")
    assert client.close() == 0


def test_the_root_and_the_scratch_folder_must_be_apart(engine, scratch, tmp_path):
    with pytest.raises(EOFError):  # it ends before saying it is ready
        engine(None, "--root", str(scratch.parent))
    assert "must be apart" in (tmp_path / "stderr0.log").read_text(encoding="utf-8")


def test_stored_stays_inside_the_root(tmp_path):
    (tmp_path / "root").mkdir()
    host = Engine(lambda data: None, root=tmp_path / "root", methods={})
    assert host.stored("a/b.bin") == (tmp_path / "root" / "a" / "b.bin").resolve()
    with pytest.raises(protocol.InvalidParams):
        host.stored("../secret")
    with pytest.raises(protocol.Problem, match="no folder"):
        Engine(lambda data: None, methods={}).stored("a")


# -- on a thread ------------------------------------------------------------------
def in_process(methods, cls=Engine):
    return InProcess(lambda write: cls(write, methods=methods))


def test_finish_runs_on_the_loop_and_both_halves_may_fail():
    methods: dict[str, Method] = {}

    def boom(*_):
        raise protocol.Problem("test.no", "No.")

    method("test.finish", methods)(lambda e, p: Deferred(lambda pr: 1, lambda v: v + 1))
    method("test.work", methods)(lambda e, p: Deferred(boom))
    method("test.end", methods)(lambda e, p: Deferred(lambda pr: 1, boom))
    client = in_process(methods)
    assert client.call("test.finish") == 2
    assert error_of(client, "test.work").data["code"] == "test.no"
    assert error_of(client, "test.end").data["code"] == "test.no"
    client.close()


def test_tick_runs_while_requests_keep_coming_and_close_runs_once():
    seen = []

    class App(Engine):
        tick_s = 0.1

        def tick(self):
            seen.append("tick")

        def close(self):
            seen.append("close")

    client = in_process({}, App)
    deadline = time.monotonic() + 0.6
    while time.monotonic() < deadline:  # never idle for 0.1 s
        client.call("engine.hello")
        time.sleep(0.01)
    client.close()
    assert seen.count("tick") >= 2 and seen.count("close") == 1


def test_a_broken_pipe_ends_the_loop():
    def write(data):
        raise BrokenPipeError

    Engine(write, methods={}).serve(iter(lambda: time.sleep(600), None))
