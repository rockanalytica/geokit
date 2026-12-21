"""Geoid models and other PROJ grids: which a conversion needs, fetching
them, and converting heights once they are here. A local server stands in
for PROJ's, so only the last tests reach the real one."""

from __future__ import annotations

import hashlib
import http.server
import itertools
import json
import os
import socket
import threading
import time
import urllib.request
from pathlib import Path

import numpy as np
import pyproj
import pytest

from geokit_geo import (
    fetch_grids,
    grids,
    grids_installed,
    grids_needed,
    reproject,
    use_grids,
)
from geokit_geo.grids import SERVER, _ipv4_first
from geokit_geo.problem import Problem

EGM96 = "us_nga_egm96_15.tif"
TO_EGM96 = ("EPSG:4979", "EPSG:4326+5773")
README = """# us_nga_README.txt

## Included grids

### Worldwide: EGM96 geoid model

*Source*: [NGA](http://earth-info.nga.mil/GandG/wgs84/gravitymod/egm96/egm96.html)
*License*: Public Domain

* us_nga_egm96_15.tif

### A grid with a credit

*License*: [Creative Commons Attribution 4.0](https://creativecommons.org/licenses/by/4.0/)
*Credit*: (c) Somebody - Somewhere

* us_nga_credit.tif
"""


@pytest.fixture(autouse=True)
def _own_data_dir():
    """Each test starts with PROJ's own data only, whatever use_grids added."""
    before = pyproj.datadir.get_data_dir()
    yield
    pyproj.datadir.set_data_dir(before)


@pytest.fixture
def server(tmp_path):
    """A stand-in for cdn.proj.org: its file list, a README and two small grids."""
    root = tmp_path / "server"
    root.mkdir()
    grids = {
        EGM96: os.urandom(3000),
        "us_nga_credit.tif": os.urandom(1500),
        "us_nga_broken.tif": os.urandom(3000),
    }
    features = []
    for name, body in grids.items():
        (root / name).write_bytes(body)
        features.append(
            {
                "type": "Feature",
                "properties": {
                    "name": name,
                    "url": f"https://cdn.proj.org/{name}",
                    "file_size": len(body),
                    "sha256sum": hashlib.sha256(body).hexdigest(),
                    "source": "US National Geospatial Intelligence Agency (NGA)",
                    "source_id": "us_nga",
                },
            }
        )
    (root / "files.geojson").write_text(json.dumps({"features": features}))
    (root / "us_nga_README.txt").write_text(README, encoding="utf-8")

    class Quiet(http.server.SimpleHTTPRequestHandler):
        def __init__(self, *a, **kw):
            super().__init__(*a, directory=str(root), **kw)

        def do_GET(self):
            if self.path.endswith("us_nga_broken.tif"):
                # promise 3000 bytes, send 100, then fall silent
                self.send_response(200)
                self.send_header("Content-Length", "3000")
                self.end_headers()
                self.wfile.write(b"x" * 100)
                self.wfile.flush()
                time.sleep(2)
                return
            super().do_GET()

        def log_message(self, *_):
            pass

    httpd = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Quiet)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    yield {"url": f"http://127.0.0.1:{httpd.server_address[1]}/", "root": root, "grids": grids}
    httpd.shutdown()


def test_needs_nothing_where_proj_needs_no_grid():
    assert grids_needed("EPSG:4326", "EPSG:31983", server="http://127.0.0.1:9/") == []


def test_names_the_geoid_model_with_its_size_licence_and_producer(server):
    [g] = grids_needed(*TO_EGM96, server=server["url"])
    assert g.name == EGM96
    assert g.on_server
    assert g.size == 3000
    assert g.licence == "Public Domain"
    assert g.credit is None
    assert g.producer == "US National Geospatial Intelligence Agency (NGA)"


def test_fetches_with_progress_and_lists_what_it_installed(server, tmp_path):
    seen: list[tuple[int, int]] = []
    into = tmp_path / "grids"
    paths = fetch_grids(
        [EGM96, "us_nga_credit.tif"], into, lambda d, t: seen.append((d, t)), server=server["url"]
    )
    assert [p.name for p in paths] == [EGM96, "us_nga_credit.tif"]
    assert paths[0].read_bytes() == server["grids"][EGM96]
    assert seen[-1] == (4500, 4500)
    assert all(a[0] <= b[0] for a, b in itertools.pairwise(seen))
    assert not list(into.glob("*.part"))
    installed = {g.name: g for g in grids_installed(into)}
    assert installed["us_nga_credit.tif"].credit == "(c) Somebody - Somewhere"
    assert installed["us_nga_credit.tif"].licence == "Creative Commons Attribution 4.0"


def test_fetching_again_downloads_nothing(server, tmp_path):
    into = tmp_path / "grids"
    fetch_grids([EGM96], into, server=server["url"])
    (server["root"] / EGM96).unlink()  # gone from the server: must not be asked for
    calls: list[tuple[int, int]] = []
    fetch_grids([EGM96], into, lambda d, t: calls.append((d, t)), server=server["url"])
    assert calls[-1] == (3000, 3000)


def test_refuses_a_grid_the_server_does_not_list(server, tmp_path):
    with pytest.raises(Problem) as e:
        fetch_grids(["xx_nobody.tif"], tmp_path, server=server["url"])
    assert e.value.code == "grid.unknown"
    assert e.value.params == {"grid": "xx_nobody.tif"}


def test_leaves_nothing_behind_when_the_bytes_are_wrong(server, tmp_path):
    (server["root"] / EGM96).write_bytes(b"x" * 3000)  # right size, wrong bytes
    into = tmp_path / "grids"
    with pytest.raises(Problem) as e:
        fetch_grids([EGM96], into, server=server["url"])
    assert e.value.code == "grid.download_failed"
    assert list(into.iterdir()) == []


def test_says_so_when_the_server_cannot_be_reached(tmp_path):
    with pytest.raises(Problem) as e:
        fetch_grids([EGM96], tmp_path, server="http://127.0.0.1:9/")
    assert e.value.code == "grid.download_failed"


def test_fetching_what_is_installed_needs_no_server(server, tmp_path):
    into = tmp_path / "grids"
    fetch_grids([EGM96], into, server=server["url"])
    # offline now: nothing to fetch, so nothing to ask the server
    seen: list[tuple[int, int]] = []
    paths = fetch_grids(
        [EGM96], into, lambda d, t: seen.append((d, t)), server="http://127.0.0.1:9/"
    )
    assert [p.name for p in paths] == [EGM96]
    assert seen[-1] == (3000, 3000)


def test_a_download_that_stalls_is_a_problem_and_leaves_nothing(server, tmp_path, monkeypatch):
    monkeypatch.setattr(grids, "_TIMEOUT", 0.5)
    into = tmp_path / "grids"
    with pytest.raises(Problem) as e:
        fetch_grids(["us_nga_broken.tif"], into, server=server["url"])
    assert e.value.code == "grid.download_failed"
    assert [p.name for p in into.iterdir()] == []


def test_goes_through_the_system_proxy(server, tmp_path, monkeypatch):
    used: list[str] = []

    class Proxy(http.server.BaseHTTPRequestHandler):
        def do_GET(self):  # a plain HTTP proxy gets the whole URL
            used.append(self.path)
            # forwarded straight, not through HTTP_PROXY, which is this proxy
            direct = urllib.request.build_opener(urllib.request.ProxyHandler({}))
            with direct.open(self.path, timeout=10) as r:
                body = r.read()
            self.send_response(200)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def log_message(self, *_):
            pass

    proxy = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Proxy)
    threading.Thread(target=proxy.serve_forever, daemon=True).start()
    for name in ("NO_PROXY", "no_proxy", "http_proxy"):
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setenv("HTTP_PROXY", f"http://127.0.0.1:{proxy.server_address[1]}")
    try:
        fetch_grids([EGM96], tmp_path / "grids", server=server["url"])
    finally:
        proxy.shutdown()
    assert any(u.endswith("/files.geojson") for u in used)
    assert any(u.endswith("/" + EGM96) for u in used)


def test_tries_ipv4_before_ipv6():
    # where IPv6 is routed nowhere, Python waits out every IPv6 address first
    v6 = (socket.AF_INET6, socket.SOCK_STREAM, 6, "", ("::1", 443, 0, 0))
    v4 = (socket.AF_INET, socket.SOCK_STREAM, 6, "", ("127.0.0.1", 443))
    assert _ipv4_first([v6, v4, v6]) == [v4, v6, v6]


# ---- the real server and real grids ---------------------------------------

CACHE = Path(os.environ.get("GEOKIT_GRID_CACHE", Path(__file__).parent.parent / ".grids"))


@pytest.fixture(scope="module")
def egm96():
    """EGM96 (2.7 MB) from PROJ's server, fetched once into a cache kept between runs."""
    fetch_grids([EGM96], CACHE)
    return CACHE


def test_the_real_server_lists_egm96_as_public_domain():
    [g] = grids_needed(*TO_EGM96)
    assert (g.name, g.licence, g.on_server) == (EGM96, "Public Domain", True)
    assert g.size == 2_710_815
    assert SERVER == "https://cdn.proj.org/"


def test_converts_ellipsoidal_to_egm96_heights_once_installed(egm96):
    use_grids(egm96)
    # the geoid lies about 17.16 m above the ellipsoid at 0° N, 0° E
    out = reproject(np.array([[0.0, 0.0, 0.0]]), "EPSG:4979", "EPSG:4326+5773")
    assert out[0, 2] == pytest.approx(-17.16, abs=0.05)
    back = reproject(out, "EPSG:4326+5773", "EPSG:4979")
    assert back[0, 2] == pytest.approx(0.0, abs=1e-6)
    assert grids_needed(*TO_EGM96) == []


def test_converts_a_utm_survey_to_egm96_heights(egm96):
    use_grids(egm96)
    pts = np.array([[712_345.678, 7_456_789.012, 900.0]])
    out = reproject(pts, "EPSG:31983", "EPSG:31983+5773")
    # horizontal unchanged; SIRGAS 2000 heights unspecified pass through
    np.testing.assert_allclose(out, pts)
    geo = reproject(np.array([[-43.0, -23.0, 900.0]]), "EPSG:4979", "EPSG:31983+5773")
    assert 890 < geo[0, 2] < 910  # the geoid is a few metres off the ellipsoid there


@pytest.mark.skipif(
    os.environ.get("GEOKIT_TEST_EGM2008") != "1",
    reason="downloads EGM2008 (81 MB): set GEOKIT_TEST_EGM2008=1",
)
def test_converts_egm96_to_egm2008_heights():
    fetch_grids([EGM96, "us_nga_egm08_25.tif"], CACHE)
    use_grids(CACHE)
    out = reproject(np.array([[0.0, 0.0, 0.0]]), "EPSG:4326+5773", "EPSG:4326+3855")
    # the two models agree to within a metre almost everywhere
    assert abs(out[0, 2]) < 1.0
