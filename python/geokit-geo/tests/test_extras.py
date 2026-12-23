"""What needs an extra says which; run with the extras and without them."""

import subprocess
import sys

import numpy as np
import pytest

import geokit_geo as g

SQUARE = np.array([[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0]], dtype=float)
TWO = np.array([[0, 1, 2], [0, 2, 3]])


@pytest.mark.parametrize(
    ("hidden", "extra", "call"),
    [
        ("laspy", "clouds", lambda: g.read_las("any.las")),
        ("lazrs", "clouds", lambda: g.read_las("any.laz")),
        ("scipy.spatial", "clouds", lambda: g.estimate_normals(SQUARE)),
        ("scipy.spatial", "clouds", lambda: g.fit_facet(SQUARE)),
        ("pyfqmr", "meshes", lambda: g.simplify_mesh(SQUARE, TWO, 1)),
    ],
)
def test_a_missing_extra_is_named(monkeypatch, hidden, extra, call):
    if hidden == "lazrs":
        pytest.importorskip("laspy")
    # None in sys.modules is how Python marks what must not be found
    monkeypatch.setitem(sys.modules, hidden, None)
    with pytest.raises(g.Problem) as e:
        call()
    assert e.value.code == "extra.missing"
    assert e.value.params == {"package": hidden, "extra": extra}


def test_the_package_loads_none_of_them():
    code = (
        "import sys, geokit_geo; "
        "sys.exit(any(m in sys.modules for m in ('laspy', 'lazrs', 'scipy', 'pyfqmr')))"
    )
    assert subprocess.run([sys.executable, "-c", code], check=False).returncode == 0
