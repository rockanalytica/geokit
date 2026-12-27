import os
import subprocess

import numpy as np
import pytest

from geokit_engine import arrays
from geokit_engine.paths import inside
from geokit_engine.protocol import InvalidParams


@pytest.mark.parametrize("dtype", arrays.DTYPES)
@pytest.mark.parametrize("shape", [(5,), (2, 3, 4), (0,), (0, 3), ()])
def test_round_trip(tmp_path, dtype, shape):
    a = np.arange(np.prod(shape, dtype=int)).astype(dtype).reshape(shape)
    ref = arrays.write(tmp_path, "a", a)
    assert ref == {"path": "a.bin", "dtype": dtype, "shape": list(shape)}
    b = arrays.read(tmp_path, ref, dtype=dtype, ndim=len(shape))
    assert b.dtype == a.dtype and b.shape == a.shape and np.array_equal(a, b)
    assert not (tmp_path / "a.bin").exists()


@pytest.mark.parametrize("dtype", ["float32", "float64"])
def test_non_finite_values_cross_bit_for_bit(tmp_path, dtype):
    a = np.array([np.nan, np.inf, -np.inf, -0.0], dtype)
    b = arrays.read(tmp_path, arrays.write(tmp_path, "a", a))
    assert b.tobytes() == a.tobytes()


def test_the_file_is_little_endian_in_c_order(tmp_path):
    a = np.asfortranarray(np.array([[1, 2], [3, 4]], ">u2"))
    arrays.write(tmp_path, "sub/a", a)
    assert (tmp_path / "sub" / "a.bin").read_bytes() == bytes([1, 0, 2, 0, 3, 0, 4, 0])


def test_a_dtype_no_array_file_has(tmp_path):
    with pytest.raises(TypeError):
        arrays.write(tmp_path, "a", np.array([True]))


@pytest.mark.parametrize(
    "change",
    [
        {"shape": [6]},
        {"shape": [-1]},
        {"shape": [True]},
        {"shape": "5"},
        {"shape": [0, 10**30]},
        {"shape": [10**30]},
        {"shape": [10**4000, 10**4000]},
        {"shape": [5] + [1] * 32},
        {"dtype": "object"},
        {"dtype": ["int32"]},
        {"path": 3},
        {"path": "gone.bin"},
    ],
)
def test_a_descriptor_that_is_wrong(tmp_path, change):
    ref = arrays.write(tmp_path, "a", np.arange(5, dtype=np.int32))
    with pytest.raises(InvalidParams):
        arrays.read(tmp_path, {**ref, **change})


def test_dtype_ndim_and_size_asked_for(tmp_path):
    ref = arrays.write(tmp_path, "a", np.arange(5, dtype=np.int32))
    for wanted in ({"dtype": "float64"}, {"ndim": 2}, {"max_bytes": 19}):
        with pytest.raises(InvalidParams):
            arrays.read(tmp_path, ref, **wanted)
    assert arrays.read(tmp_path, ref, max_bytes=20, consume=False).size == 5
    assert (tmp_path / "a.bin").exists()
    with pytest.raises(InvalidParams):
        arrays.read(tmp_path, {"path": "a.bin"})


@pytest.mark.parametrize(
    "path",
    ["../secret.bin", "a/../../secret.bin", "/secret.bin", "\\\\host\\share\\x", "C:x", "a\0", ""],
)
def test_a_path_outside_the_folder(tmp_path, path):
    folder = tmp_path / "scratch"
    folder.mkdir()
    (tmp_path / "secret.bin").write_bytes(b"\0" * 4)
    with pytest.raises(InvalidParams):
        arrays.read(folder, {"path": path, "dtype": "int32", "shape": [1]})
    with pytest.raises(InvalidParams):
        arrays.read(folder, {"path": str(tmp_path / "secret.bin"), "dtype": "int32", "shape": [1]})
    assert (tmp_path / "secret.bin").exists()


@pytest.mark.parametrize("path", ["NUL", "nul.txt", "sub/CON", "COM1", "lpt9 .bin", "aux/a.bin"])
def test_a_device_name_is_not_a_file(tmp_path, path):
    with pytest.raises(InvalidParams):
        inside(tmp_path, path)


def test_a_path_through_a_link_to_outside(tmp_path):
    folder, outside = tmp_path / "scratch", tmp_path / "outside"
    folder.mkdir()
    outside.mkdir()
    (outside / "secret.bin").write_bytes(b"\0" * 4)
    if os.name == "nt":  # a junction needs no rights, a symlink does
        subprocess.run(
            ["cmd", "/c", "mklink", "/J", str(folder / "link"), str(outside)],
            check=True,
            capture_output=True,
        )
    else:
        (folder / "link").symlink_to(outside)
    ref = {"path": "link/secret.bin", "dtype": "int32", "shape": [1]}
    with pytest.raises(InvalidParams):
        arrays.read(folder, ref)
    with pytest.raises(InvalidParams):
        arrays.write(folder, "link/new", np.zeros(1))
    assert os.listdir(outside) == ["secret.bin"]
