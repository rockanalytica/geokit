import os
import sys
from pathlib import Path

import pytest

import geokit_engine
from geokit_engine.harness import Pipe

SRC = str(Path(geokit_engine.__file__).resolve().parents[1])


@pytest.fixture
def scratch(tmp_path):
    folder = tmp_path / "scratch"
    folder.mkdir()
    return folder


@pytest.fixture
def engine(tmp_path, scratch):
    """Starts Engines as processes: the stand-in, or a script that makes one."""
    env = {**os.environ, "PYTHONPATH": SRC}
    env.pop("PROJ_NETWORK", None)
    env.pop("PYTHONIOENCODING", None)
    env.pop("PYTHONUTF8", None)
    started = []

    def start(script: str | None = None, *args: str) -> Pipe:
        what = ["-c", script] if script else ["-m", "geokit_engine.standin"]
        command = [sys.executable, "-u", *what, "--scratch", str(scratch), *args]
        client = Pipe(command, tmp_path / f"stderr{len(started)}.log", env=env)
        started.append(client)
        return client

    yield start
    for client in started:
        if client.proc.poll() is None:
            client.close()
        assert client.bad_lines == [], "the Engine wrote lines that are not protocol"
