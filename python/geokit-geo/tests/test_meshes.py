import numpy as np
import pytest

from geokit_geo import Problem, simplify_mesh

UTM = np.array([500_300.0, 7_000_400.0, 820.0])


def hill(n=60):
    x, y = np.meshgrid(np.linspace(0, 100, n), np.linspace(0, 100, n))
    z = 10 * np.exp(-((x - 50) ** 2 + (y - 50) ** 2) / 500)
    at = np.arange(n * n).reshape(n, n)
    a, b, c, d = (p.ravel() for p in (at[:-1, :-1], at[:-1, 1:], at[1:, 1:], at[1:, :-1]))
    faces = np.vstack([np.column_stack([a, b, c]), np.column_stack([a, c, d])])
    return UTM + np.column_stack([x.ravel(), y.ravel(), z.ravel()]), faces


def area(v, f):
    return np.linalg.norm(np.cross(v[f[:, 1]] - v[f[:, 0]], v[f[:, 2]] - v[f[:, 0]]), axis=1).sum()


def test_keeps_the_shape_with_fewer_triangles():
    pytest.importorskip("pyfqmr")
    v, f = hill()
    out, faces = simplify_mesh(v, f, 1500)
    assert len(faces) <= 1600
    assert faces.max() < len(out)
    assert np.abs(out.min(axis=0) - v.min(axis=0)).max() < 0.05
    assert np.abs(out.max(axis=0) - v.max(axis=0)).max() < 0.3
    assert area(out, faces) == pytest.approx(area(v, f), rel=0.01)


def test_one_small_enough_comes_back_as_it_is():
    v, f = hill(5)
    assert simplify_mesh(v, f, 1000)[1] is f


@pytest.mark.parametrize(
    ("change", "target"),
    [
        ({"faces": [[0, 1, 99]]}, 1),
        ({"faces": [[0, 1, -1]]}, 1),
        ({"faces": [[0.5, 1, 2]]}, 1),
        ({"vertices": [[0, 0]]}, 1),
        ({}, 0),
    ],
)
def test_refuses_what_is_not_a_mesh(change, target):
    v, f = hill(3)
    given = {"vertices": v, "faces": f, **{k: np.array(x) for k, x in change.items()}}
    with pytest.raises(Problem) as e:
        simplify_mesh(**given, target_faces=target)
    assert e.value.code == "mesh.invalid"
