import numpy as np
import pytest

from geokit_geo import Problem, estimate_normals, point_noise, point_spacing, read_las
from geokit_geo.clouds import cell_keys

laspy = pytest.importorskip("laspy")
pytest.importorskip("scipy")

UTM = np.array([500_300.0, 7_000_400.0, 820.0])
SCALE = 0.001


def write(path, points, *, colours=None, crs=None, point_format=7, classes=None):
    header = laspy.LasHeader(point_format=point_format, version="1.4")
    header.offsets, header.scales = np.floor(points.min(axis=0)), [SCALE] * 3
    if crs:
        from pyproj import CRS

        header.add_crs(CRS.from_user_input(crs))
    las = laspy.LasData(header)
    las.x, las.y, las.z = points.T
    las.intensity = np.arange(len(points)) % 65536
    las.classification = np.arange(len(points)) % 20 if classes is None else classes
    if colours is not None:
        las.red, las.green, las.blue = colours.T
    las.write(path)
    return path


def surface(n, seed=0):
    rng = np.random.default_rng(seed)
    xy = rng.uniform(0, 100, (n, 2))
    z = 5 * np.sin(xy[:, 0] / 10) + rng.normal(0, 0.02, n)
    return UTM + np.column_stack([xy, z])


def code(call):
    with pytest.raises(Problem) as e:
        call()
    return e.value.code


@pytest.mark.parametrize("suffix", ["las", "laz"])
def test_reads_every_point_to_the_file_s_own_scale(tmp_path, suffix):
    points = surface(5000)
    colours = np.random.default_rng(1).integers(0, 256, (5000, 3)) * 257
    path = write(tmp_path / f"a.{suffix}", points, colours=colours, crs="EPSG:31982")
    seen = []
    cloud = read_las(path, on_progress=lambda *a: seen.append(a), chunk=2000)
    assert cloud.points.dtype == np.float64
    assert np.abs(cloud.points - points).max() <= SCALE / 2 + 1e-9
    assert (cloud.colours == colours // 257).all()
    assert (cloud.intensity == np.arange(5000)).all()
    assert (cloud.classification == np.arange(5000) % 20).all()
    assert (cloud.crs, cloud.total, cloud.cell) == ("EPSG:31982", 5000, None)
    assert seen == [(2000, 5000), (4000, 5000), (5000, 5000)]


def test_what_the_file_does_not_carry_is_none(tmp_path):
    cloud = read_las(write(tmp_path / "a.las", surface(10), point_format=6))
    assert cloud.colours is None
    assert cloud.crs is None


def test_eight_bit_colours_are_kept_and_a_dark_chunk_is_not_taken_for_them(tmp_path):
    points = surface(4)
    eight = np.array([[0, 100, 255]] * 4)
    assert (read_las(write(tmp_path / "a.las", points, colours=eight)).colours == eight).all()
    # 16-bit, and its first chunk nearly black
    dark = np.array([[200] * 3, [200] * 3, [65535] * 3, [257] * 3])
    cloud = read_las(write(tmp_path / "b.las", points, colours=dark), chunk=2)
    assert cloud.colours[:, 0].tolist() == [0, 0, 255, 1]


def test_thinning_keeps_real_points_whatever_the_chunks(tmp_path):
    path = write(tmp_path / "a.laz", surface(60_000))
    whole = read_las(path)
    clouds = [read_las(path, max_points=3000, chunk=c) for c in (1_000_000, 7_001, 999)]
    first = clouds[0]
    assert 3000 / 5 < len(first.points) <= 3000
    assert first.total == 60_000
    for other in clouds[1:]:
        assert other.cell == first.cell
        assert (other.points == first.points).all()
        assert (other.classification == first.classification).all()
    # each is a point of the file, with its own class and intensity, one to a cell
    at = first.intensity.astype(int)
    assert (first.points == whole.points[at]).all()
    assert (first.classification == whole.classification[at]).all()
    cells = np.floor((first.points - whole.points.min(axis=0)) / first.cell)
    assert len(np.unique(cells, axis=0)) == len(cells)


def test_thinning_holds_for_a_wall_and_for_points_in_one_place(tmp_path):
    rng = np.random.default_rng(0)
    wall = UTM + np.column_stack([np.zeros(5000), rng.uniform(0, 50, (5000, 2))])
    assert 100 < len(read_las(write(tmp_path / "w.las", wall), max_points=500).points) <= 500
    same = np.tile(UTM, (50, 1))
    assert len(read_las(write(tmp_path / "s.las", same), max_points=10).points) == 1


def test_cell_keys_tell_every_cell_apart():
    cells = np.array([[0, 0, 0], [0, 0, 1], [1, 0, 0], [0, 0, 0], [-5, 3, 2]])
    assert len(np.unique(cell_keys(cells))) == 4
    far = np.vstack([cells, [[2**40, 2**40, 2**40]]])
    assert len(np.unique(cell_keys(far))) == 5


def test_says_when_a_file_cannot_be_read(tmp_path):
    bad = tmp_path / "bad.las"
    bad.write_bytes(b"not a cloud at all" * 40)
    assert code(lambda: read_las(bad)) == "cloud.unreadable"
    for suffix in ("las", "laz"):
        whole = write(tmp_path / f"a.{suffix}", surface(5000)).read_bytes()
        bad.write_bytes(whole[: len(whole) // 2])
        assert code(lambda: read_las(bad)) == "cloud.unreadable"
    with pytest.raises(FileNotFoundError):
        read_las(tmp_path / "none.las")
    assert code(lambda: read_las(bad, max_points=0)) == "cloud.invalid"


def test_normals_on_a_plane_far_from_zero():
    rng = np.random.default_rng(0)
    xy = rng.uniform(0, 10, (3000, 2))
    points = UTM + np.column_stack([xy, xy[:, 0]])  # rises eastward at 45 degrees
    normals, planarity = estimate_normals(points)
    assert np.abs(normals - [-np.sqrt(0.5), 0, np.sqrt(0.5)]).max() < 1e-4
    assert planarity.min() > 0.999


def test_planarity_is_low_where_points_scatter_or_lie_on_a_line():
    scattered = np.random.default_rng(0).normal(size=(3000, 3))
    assert np.median(estimate_normals(scattered)[1]) < 0.7
    line = UTM + np.arange(20)[:, None] * [1.0, 2.0, 3.0]
    assert estimate_normals(line)[1].max() == 0


def test_noise_and_spacing():
    x, y = np.meshgrid(np.arange(60) * 0.5, np.arange(60) * 0.5)
    grid = UTM + np.column_stack([x.ravel(), y.ravel(), np.zeros(x.size)])
    assert point_spacing(np.vstack([grid, grid])) == pytest.approx(0.5)
    assert point_noise(grid) == pytest.approx(0, abs=1e-6)
    rough = grid + np.random.default_rng(0).normal(0, [0, 0, 0.01], grid.shape)
    # a plane through 16 points takes up a little of the noise
    assert 0.007 < point_noise(rough) < 0.011


def test_refuses_too_few_points_and_bad_ones():
    assert code(lambda: estimate_normals(np.zeros((2, 3)))) == "cloud.too_few"
    assert code(lambda: point_spacing(np.zeros((9, 3)))) == "cloud.too_few"
    assert code(lambda: estimate_normals(np.zeros((9, 2)))) == "cloud.invalid"
    assert code(lambda: estimate_normals(np.full((9, 3), np.nan))) == "cloud.invalid"
    assert code(lambda: estimate_normals(np.zeros((9, 3)), neighbours=2)) == "cloud.invalid"
