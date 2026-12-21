"""PROJ grids, geoid models among them: which a conversion needs, fetching
them from PROJ's grid server, and telling PROJ where they are.

PROJ knows which grid turns which datum into which, so the kit keeps no list
of its own: what a conversion needs comes from PROJ's database, and sizes,
checksums, licences and credits from the server (its ``files.geojson`` and
each producer's README). Nothing is fetched unless an app asks: PROJ's own
on-demand downloads stay off, as pyproj leaves them unless the
``PROJ_NETWORK`` variable turns them on, so a conversion never waits on a
download and works offline once its grids are in place. Grids live in a directory the app names,
not PROJ's per-user one.
"""

from __future__ import annotations

import hashlib
import http.client
import json
import os
import re
import socket
import urllib.parse
import urllib.request
import warnings
from collections.abc import Callable, Iterable, Iterator
from contextlib import contextmanager
from dataclasses import asdict, dataclass
from pathlib import Path

import pyproj

from geokit_geo.problem import Problem

SERVER = "https://cdn.proj.org/"
"""PROJ's grid server, a mirror of the PROJ-data repository."""

# Written beside the grids by fetch_grids, so their licences and credits are
# known offline afterwards.
_INSTALLED = "geokit-grids.json"
_TIMEOUT = 20.0  # seconds without a byte before a download is given up
_CHUNK = 1 << 16


@dataclass(frozen=True)
class Grid:
    """One grid file: its name, and what the server says of it (sizes in
    bytes; ``licence`` and ``credit`` as its producer's README words them,
    None where it says nothing)."""

    name: str
    on_server: bool
    size: int | None = None
    sha256: str | None = None
    producer: str | None = None
    licence: str | None = None
    credit: str | None = None


def missing_grids(source: pyproj.CRS, target: pyproj.CRS) -> list[pyproj.crs.Grid] | None:
    """The grids PROJ's best transformation from source to target needs and
    cannot find; [] when it can run; None when PROJ has no transformation
    but a ballpark one (which keeps heights as they are)."""
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")  # pyproj warns about the grids it lacks
        group = pyproj.transformer.TransformerGroup(source, target, always_xy=True)
    if group.best_available:
        best = group.transformers[0] if group.transformers else None
        # PROJ names its ballpark operations so; a Transformer has no flag for it
        return None if best is None or "ballpark" in best.description.lower() else []
    for op in group.unavailable_operations:
        if not op.has_ballpark_transformation:
            return [g for g in op.grids if not g.available]
    return None


def grids_needed(source: str, target: str, server: str = SERVER) -> list[Grid]:
    """The grids a conversion from ``source`` to ``target`` needs and that are
    not installed, with what the server says of each (one request, only when
    something is missing). A grid the server does not have comes back with
    ``on_server`` False, so an app can say why instead of offering it."""
    from geokit_geo.crs import crs_of

    missing = missing_grids(crs_of(source), crs_of(target)) or []
    if not missing:
        return []
    listed = _server_list(server)
    out = []
    for g in missing:
        props = listed.get(g.short_name)
        out.append(_described(g.short_name, props, server) if props else Grid(g.short_name, False))
    return out


def fetch_grids(
    names: Iterable[str],
    directory: str | os.PathLike,
    progress: Callable[[int, int], None] | None = None,
    server: str = SERVER,
) -> list[Path]:
    """Download the named grids from the server into ``directory``, once:
    a grid already there with the server's size is kept. ``progress(done,
    total)`` is called in bytes, over all of them. Each is written to a
    ``.part`` file, checked against the server's SHA-256 and only then
    renamed, so a cancelled or failed download leaves nothing half-written.
    Fails with ``grid.unknown`` for a name the server does not list and
    ``grid.download_failed`` when the server cannot be reached or sends
    wrong bytes."""
    names = list(names)
    into = Path(directory)
    # what an earlier fetch put here and is still whole needs no server
    here = {g.name: g for g in grids_installed(into) if (into / g.name).stat().st_size == g.size}
    listed = _server_list(server) if any(n not in here for n in names) else {}
    grids = []
    for name in names:
        if name in here:
            grids.append(here[name])
            continue
        props = listed.get(name)
        if not props:
            raise Problem("grid.unknown", f"PROJ's grid server has no grid {name!r}", grid=name)
        grids.append(_described(name, props, server))
    total = sum(g.size or 0 for g in grids)
    done = 0
    into.mkdir(parents=True, exist_ok=True)
    paths = []
    for g in grids:
        path = into / g.name
        if not (path.is_file() and path.stat().st_size == g.size):
            done = _download(g, path, server, done, total, progress)
        else:
            done += g.size or 0
        if progress:
            progress(done, total)
        if g.name not in here:
            _remember(into, g)
        paths.append(path)
    return paths


def use_grids(directory: str | os.PathLike) -> None:
    """Have PROJ look for grids in ``directory`` too, from now on in this
    process, after its own data."""
    d = str(Path(directory).resolve())
    if d not in pyproj.datadir.get_data_dir().split(os.pathsep):
        pyproj.datadir.append_data_dir(d)


def grids_installed(directory: str | os.PathLike) -> list[Grid]:
    """The grids ``fetch_grids`` put in ``directory`` and that are still
    there, with their licences and credits, read offline."""
    into = Path(directory)
    try:
        known = json.loads((into / _INSTALLED).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return []
    return [Grid(**g) for g in known.values() if (into / g["name"]).is_file()]


# ---- the server ---------------------------------------------------------


def _server_list(server: str) -> dict[str, dict]:
    """The server's grids by name, from its files.geojson."""
    body = _read(urllib.parse.urljoin(server, "files.geojson"))
    try:
        features = json.loads(body)["features"]
    except (ValueError, KeyError) as exc:
        raise Problem(
            "grid.download_failed",
            "PROJ's grid server sent an unreadable file list",
            reason=str(exc),
        ) from exc
    return {f["properties"]["name"]: f["properties"] for f in features}


def _described(name: str, props: dict, server: str) -> Grid:
    licence, credit = _licence(props.get("source_id"), name, server)
    return Grid(
        name=name,
        on_server=True,
        size=int(props["file_size"]),
        sha256=props.get("sha256sum"),
        producer=props.get("source"),
        licence=licence,
        credit=credit,
    )


def _licence(source_id: str | None, name: str, server: str) -> tuple[str | None, str | None]:
    """A grid's licence and credit, from its producer's README on the server:
    the ``*License*`` and ``*Credit*`` lines of the section listing it."""
    if not source_id:
        return None, None
    try:
        text = _read(urllib.parse.urljoin(server, f"{source_id}_README.txt")).decode("utf-8")
    except Problem:
        return None, None
    for section in re.split(r"\n(?=### )", text):
        if re.search(rf"^\* {re.escape(name)}\s*$", section, re.M):
            return _field(section, "License"), _field(section, "Credit")
    return None, None


def _field(section: str, key: str) -> str | None:
    m = re.search(rf"^\*{key}\*:\s*(.+?)\s*$", section, re.M)
    if not m:
        return None
    return re.sub(r"\[([^\]]*)\]\([^)]*\)", r"\1", m.group(1)).strip()  # a link's text


def _remember(into: Path, g: Grid) -> None:
    path = into / _INSTALLED
    try:
        known = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        known = {}
    known[g.name] = asdict(g)
    tmp = path.with_suffix(".part")
    tmp.write_text(json.dumps(known, indent=2), encoding="utf-8")
    os.replace(tmp, path)


def _download(g: Grid, path: Path, server: str, done: int, total: int, progress) -> int:
    part = path.with_name(path.name + ".part")
    digest = hashlib.sha256()
    try:
        url = urllib.parse.urljoin(server, g.name)
        with _open(url) as r, part.open("wb") as out:
            while chunk := _chunk(r, url):
                out.write(chunk)
                digest.update(chunk)
                done += len(chunk)
                if progress:
                    progress(done, total)
        if g.sha256 and digest.hexdigest() != g.sha256:
            raise Problem(
                "grid.download_failed",
                f"{g.name} arrived different from what PROJ's grid server lists",
                grid=g.name,
                reason="checksum",
            )
        os.replace(part, path)
    finally:
        part.unlink(missing_ok=True)
    return done


def _read(url: str) -> bytes:
    with _open(url) as r:
        return _chunk(r, url, -1)


def _chunk(r: http.client.HTTPResponse, url: str, size: int = _CHUNK) -> bytes:
    """The next bytes of a response; a connection that drops or falls silent
    partway is a Problem like any other failed download."""
    try:
        return r.read(size) if size >= 0 else r.read()
    except (OSError, http.client.HTTPException) as exc:
        raise Problem(
            "grid.download_failed",
            f"the download from PROJ's grid server broke off: {exc}",
            url=url,
            reason=str(exc) or type(exc).__name__,
        ) from exc


@contextmanager
def _open(url: str) -> Iterator[http.client.HTTPResponse]:
    """An HTTP(S) GET that connects by IPv4 first: where IPv6 is routed
    nowhere, Python's own connection waits out every IPv6 address
    (minutes) before trying IPv4."""
    u = urllib.parse.urlsplit(url)
    host = u.hostname or ""
    path = (u.path or "/") + (f"?{u.query}" if u.query else "")
    cls = _HTTPS if u.scheme == "https" else _HTTP
    # the system's proxy, as urllib finds it (environment, or Windows' settings)
    proxy = urllib.request.getproxies().get(u.scheme)
    if proxy and not urllib.request.proxy_bypass(host):
        p = urllib.parse.urlsplit(proxy if "://" in proxy else f"http://{proxy}")
        if u.scheme == "https":
            # through a CONNECT tunnel: TLS still ends at the server
            conn = cls(p.hostname or "", p.port or 80, timeout=_TIMEOUT)
            conn.set_tunnel(host, u.port or 443)
        else:
            # a plain HTTP proxy is asked for the whole URL
            conn = _HTTP(p.hostname or "", p.port or 80, timeout=_TIMEOUT)
            path = url
    else:
        conn = cls(host, u.port, timeout=_TIMEOUT)
    try:
        try:
            conn.request("GET", path, headers={"User-Agent": "geokit-geo"})
            response = conn.getresponse()
        except (OSError, http.client.HTTPException) as exc:
            raise Problem(
                "grid.download_failed",
                f"PROJ's grid server could not be reached: {exc}",
                url=url,
                reason=str(exc),
            ) from exc
        if response.status != 200:
            raise Problem(
                "grid.download_failed",
                f"PROJ's grid server answered {response.status} for {url}",
                url=url,
                reason=str(response.status),
            )
        yield response
    finally:
        conn.close()


def _ipv4_first(addresses: list) -> list:
    return sorted(addresses, key=lambda a: a[0] != socket.AF_INET)


def _connect(host: str, port: int, timeout: float) -> socket.socket:
    errors: list[OSError] = []
    for family, kind, proto, _, address in _ipv4_first(
        socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
    ):
        s = socket.socket(family, kind, proto)
        s.settimeout(min(timeout, 5.0))  # one dead route must not eat the whole wait
        try:
            s.connect(address)
        except OSError as exc:
            s.close()
            errors.append(exc)
            continue
        s.settimeout(timeout)
        return s
    raise errors[-1] if errors else OSError(f"no address for {host}")


def _ipv4_connection(address, timeout, source_address=None) -> socket.socket:
    return _connect(address[0], address[1], timeout)


# http.client's own connect (proxy tunnels, TLS) stays; only how the socket
# is opened changes, set per connection as http.client itself does
class _HTTP(http.client.HTTPConnection):
    def __init__(self, *a, **kw) -> None:
        super().__init__(*a, **kw)
        self._create_connection = _ipv4_connection


class _HTTPS(http.client.HTTPSConnection):
    def __init__(self, *a, **kw) -> None:
        super().__init__(*a, **kw)
        self._create_connection = _ipv4_connection
