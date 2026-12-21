"""Images placed from another CRS, against pyproj and the shared fixtures."""

import json
from pathlib import Path

import numpy as np
import pytest

from geokit_geo import Problem, Registration, RegistrationPoint, reproject, reproject_registration

FIXTURES = Path(__file__).parents[3] / "fixtures" / "image"
UTM = "EPSG:31983"


def _expected(name: str) -> dict:
    return json.loads((FIXTURES / f"{name}.expected.json").read_text(encoding="utf8"))


def _lonlat(size_degrees: float, pixels: int, points=()) -> Registration:
    step = size_degrees / pixels
    return Registration(
        model="affine2d",
        linear=[[step, 0.0], [0.0, step]],
        translation=[-45.0, -23.0],
        points=tuple(points),
        crs="EPSG:4326",
    )


def test_every_expected_registration_of_the_image_fixtures_reads():
    names = sorted(p.name.removesuffix(".expected.json") for p in FIXTURES.glob("*.expected.json"))
    assert len(names) >= 7
    for name in names:
        body = _expected(name)
        if body["registration"] is not None:
            r = Registration.from_json(body["registration"])
            assert r.model == "affine2d" and r.crs == body["crs"]
            # the Frame counts rows up, so a north-up Image does not reflect (ADR 0003)
            assert np.linalg.det(r.linear) > 0


def test_a_small_image_in_degrees_lands_where_pyproj_puts_its_corners():
    r = Registration.from_json(_expected("lonlat")["registration"])
    out = reproject_registration(r, UTM, 2, 2)
    assert out.model == "affine2d" and out.crs == UTM and out.points == ()
    corners = np.array([[0, 0], [2, 0], [0, -2], [2, -2]], np.float64)
    want = reproject(np.column_stack([r.apply(corners), np.zeros(4)]), "EPSG:4326", UTM)[:, :2]
    assert np.abs(out.apply(corners) - want).max() < 1e-3


def test_a_sheet_of_a_few_kilometres_is_well_under_half_a_pixel_off():
    # 0.05 degrees, about 5 km, in pixels of about 11 m
    out = reproject_registration(_lonlat(0.05, 500), UTM, 500, 500)
    pixel = np.sqrt(abs(np.linalg.det(out.linear)))
    assert 9 < pixel < 12


def test_an_image_too_large_for_an_affine_is_refused_with_how_far_off_it_is():
    with pytest.raises(Problem) as e:
        reproject_registration(_lonlat(10.0, 100), UTM, 100, 100)
    assert e.value.code == "registration.not_affine"
    assert e.value.params["rms"] > e.value.params["limit"] == 0.5


def test_its_control_and_check_points_come_across_with_it():
    step = 0.001
    points = [
        RegistrationPoint("c1", (0.0, 0.0), (-45.0, -23.0)),
        RegistrationPoint("c2", (2.0, -2.0), (-45.0 + 2 * step, -23.002), use="check"),
        RegistrationPoint("l1", (1.0, -1.0), (-45.001, -23.001), use="link"),
    ]
    out = reproject_registration(_lonlat(0.002, 2, points), UTM, 2, 2)
    assert [p.id for p in out.points] == ["c1", "c2"]  # link points belong to Frames, not Images
    want = reproject(np.array([[-45.0, -23.0, 0.0]]), "EPSG:4326", UTM)[0, :2]
    assert np.allclose(out.points[0].world, want)
    assert out.rms_fit is not None and out.rms_fit < 1e-3
    assert out.rms_check is not None and out.rms_check < 1e-3
    # and it reads back
    assert Registration.from_json(out.to_json()).crs == UTM


@pytest.mark.parametrize(
    ("registration", "code"),
    [
        (
            Registration(model="similarity3d", linear=np.eye(3), translation=[0, 0, 0], crs=UTM),
            "registration.not_2d",
        ),
        (
            Registration(model="affine2d", linear=np.eye(2), translation=[0, 0]),
            "registration.no_crs",
        ),
    ],
)
def test_refuses_what_is_not_an_images_registration(registration, code):
    with pytest.raises(Problem) as e:
        reproject_registration(registration, UTM, 10, 10)
    assert e.value.code == code


def test_refuses_an_image_with_no_size():
    with pytest.raises(Problem) as e:
        reproject_registration(_lonlat(0.01, 10), UTM, 0, 10)
    assert e.value.code == "registration.invalid"
