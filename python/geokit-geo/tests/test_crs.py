"""CRSs, reprojection and ENU frames against known places, offline."""

import json

import numpy as np
import pyproj
import pytest

from geokit_geo.crs import (
    ELLIPSOIDAL,
    EnuFrame,
    choose_origin,
    crs_definition,
    crs_name,
    prj_wkt,
    reproject,
    search_projected,
    suggest_utm,
    vertical_datum,
)
from geokit_geo.problem import Problem

UTM_23S = "EPSG:31983"  # SIRGAS 2000 / UTM zone 23S, central meridian 45° W


def test_an_unknown_crs_is_a_problem():
    with pytest.raises(Problem) as e:
        crs_name("EPSG:999999")
    assert e.value.code == "crs.unknown"
    assert e.value.params == {"crs": "EPSG:999999"}


def test_names_a_crs():
    assert crs_name(UTM_23S) == "SIRGAS 2000 / UTM zone 23S"


def test_tells_where_heights_are_measured_from():
    assert vertical_datum("EPSG:4979") == ELLIPSOIDAL
    assert vertical_datum(UTM_23S) is None
    assert vertical_datum(f"{UTM_23S}+5773") == "EGM96 geoid"


def test_suggests_the_national_datum_zone():
    # Rio de Janeiro: zone 23S, on SIRGAS 2000 rather than WGS 84
    assert suggest_utm(-43.2, -22.9) == UTM_23S
    # with no national datum preferred, WGS 84's: the middle of the Pacific
    assert suggest_utm(-150.0, -10.0) == "EPSG:32705"


def test_searches_projected_crs_by_words_or_code():
    assert ("EPSG:31983", "SIRGAS 2000 / UTM zone 23S") in search_projected("sirgas 23S")
    assert search_projected("31983")[0][0] == "EPSG:31983"
    assert len(search_projected("", limit=7)) == 7


def test_reprojects_the_central_meridian_on_the_equator_to_the_false_origin():
    out = reproject(np.array([[-45.0, 0.0, 812.5]]), "EPSG:4326", UTM_23S)
    np.testing.assert_allclose(out[0, :2], [500_000.0, 10_000_000.0], atol=1e-6)
    # both sides leave heights unspecified: the height passes through
    assert out[0, 2] == 812.5


def test_reprojects_there_and_back_to_the_millimetre():
    pts = np.array([[512_345.678, 7_465_432.109, 950.0], [498_000.0, 7_470_000.0, 900.0]])
    back = reproject(reproject(pts, UTM_23S, "EPSG:4326"), "EPSG:4326", UTM_23S)
    np.testing.assert_allclose(back, pts, atol=1e-3)


def test_converts_no_heights_between_datums_proj_cannot_link():
    # Baltic 1977 height has no transformation in PROJ's database but a
    # ballpark one, which keeps the height as it is: refused
    with pytest.raises(Problem) as e:
        reproject(np.zeros((1, 3)), "EPSG:4979", "EPSG:4326+5705")
    assert e.value.code == "height.datum_mismatch"
    assert e.value.params == {"source": ELLIPSOIDAL, "target": "Baltic 1977"}


def test_a_geoid_model_not_installed_is_named():
    # PROJ converts ellipsoidal to EGM96 heights with a grid that is not here
    with pytest.raises(Problem) as e:
        reproject(np.zeros((1, 3)), "EPSG:4979", f"{UTM_23S}+5773")
    assert e.value.code == "crs.grid_missing"
    assert e.value.params["grids"] == "us_nga_egm96_15.tif"
    assert e.value.params["fetchable"] == 1


def test_a_heightless_side_keeps_heights_as_they_are():
    out = reproject(np.array([[-45.0, 0.0, 33.0]]), "EPSG:4979", UTM_23S)
    assert out[0, 2] == 33.0


def test_takes_geocentric_coordinates_whole_to_a_heightless_crs():
    # a point on the equator at 45° W, 100 m above the ellipsoid
    ecef = reproject(np.array([[-45.0, 0.0, 100.0]]), "EPSG:4979", "EPSG:4978")
    out = reproject(ecef, "EPSG:4978", UTM_23S)
    assert np.allclose(out[0, :2], [500_000.0, 10_000_000.0], atol=1e-3)
    assert out[0, 2] == pytest.approx(100.0, abs=1e-6)


def test_gives_a_heightless_crs_geocentric_coordinates_from_ellipsoidal_heights():
    ecef = reproject(np.array([[500_000.0, 10_000_000.0, 100.0]]), UTM_23S, "EPSG:4978")
    back = reproject(ecef, "EPSG:4978", "EPSG:4979")
    assert np.allclose(back[0], [-45.0, 0.0, 100.0], atol=1e-6)


def test_refuses_coordinates_that_are_not_triples():
    with pytest.raises(Problem) as e:
        reproject(np.zeros((2, 2)), "EPSG:4326", UTM_23S)
    assert e.value.code == "crs.bad_points"


class TestCrsDefinition:
    def test_gives_the_crs_and_its_own_geographic_crs(self):
        d = crs_definition(UTM_23S)
        assert d["crs"]["type"] == "ProjectedCRS"
        assert d["geographic"]["type"] == "GeographicCRS"
        assert d["datum"] == "SIRGAS 2000"
        # the definitions are pyproj's own: they come back as the same CRS
        assert pyproj.CRS.from_json_dict(d["crs"]).equals(pyproj.CRS(UTM_23S))

    def test_takes_the_horizontal_part_of_a_compound_crs(self):
        d = crs_definition(UTM_23S + "+5773")
        assert pyproj.CRS.from_json_dict(d["crs"]).equals(pyproj.CRS(UTM_23S))

    def test_a_geographic_crs_is_its_own_geographic_crs(self):
        d = crs_definition("EPSG:4674")
        assert d["crs"] == d["geographic"]

    def test_is_json(self):
        d = crs_definition(UTM_23S)
        assert json.loads(json.dumps(d)) == d

    @pytest.mark.parametrize("crs", ["EPSG:4978", "EPSG:5773"])
    def test_refuses_what_has_no_longitude_and_latitude(self, crs):
        with pytest.raises(Problem) as e:
            crs_definition(crs)
        assert e.value.code == "crs.not_horizontal"

    def test_refuses_what_it_does_not_know(self):
        with pytest.raises(Problem) as e:
            crs_definition("EPSG:999999")
        assert e.value.code == "crs.unknown"

    def test_a_crs_with_a_datum_shift_gives_its_own_datum(self):
        # a .prj from GDAL often carries TOWGS84: the readout stays on SAD69
        bound = pyproj.CRS(
            "+proj=utm +zone=23 +south +ellps=aust_SA +towgs84=-57,1,-41,0,0,0,0 +units=m +no_defs"
        )
        assert bound.is_bound
        d = crs_definition(bound.to_wkt())
        assert d["crs"]["type"] == "ProjectedCRS"
        assert d["geographic"]["type"] == "GeographicCRS"
        geo = pyproj.CRS.from_json_dict(d["geographic"])
        assert not geo.is_bound
        lon, _ = pyproj.Transformer.from_crs(
            pyproj.CRS.from_json_dict(d["crs"]), geo, always_xy=True
        ).transform(650_000, 7_800_000)
        assert lon == pytest.approx(-43.567147, abs=1e-6)

    @pytest.mark.parametrize(
        "crs",
        [
            "EPSG:27572",  # NTF (Paris): grads from the Paris meridian
            "EPSG:22275",  # Cape / Lo15: westing and southing
        ],
    )
    def test_refuses_what_the_page_would_show_wrong(self, crs):
        with pytest.raises(Problem) as e:
            crs_definition(crs)
        assert e.value.code == "crs.not_on_page"


class TestEnuFrame:
    frame = EnuFrame(-43.2, -22.9, 10.0)

    def test_puts_its_origin_at_zero(self):
        enu = self.frame.from_geodetic(np.array([[-43.2, -22.9, 10.0]]))
        np.testing.assert_allclose(enu, [[0.0, 0.0, 0.0]], atol=1e-6)

    def test_measures_north_along_y_and_up_along_z(self):
        # one arcsecond of latitude is about 30.7 m there
        enu = self.frame.from_geodetic(np.array([[-43.2, -22.9 + 1 / 3600, 15.0]]))
        assert abs(enu[0, 0]) < 1e-3
        assert 30.0 < enu[0, 1] < 31.5
        assert enu[0, 2] == pytest.approx(5.0, abs=1e-3)

    def test_goes_to_geodetic_and_back(self):
        pts = np.array([[120.0, -340.5, 12.25], [0.0, 0.0, 0.0]])
        np.testing.assert_allclose(
            self.frame.from_geodetic(self.frame.to_geodetic(pts)), pts, atol=1e-6
        )

    def test_goes_to_a_projected_crs_as_through_geodetic(self):
        pts = np.array([[120.0, -340.5, 12.25]])
        direct = self.frame.to_crs(pts, UTM_23S)
        via = reproject(self.frame.to_geodetic(pts), "EPSG:4979", UTM_23S)
        np.testing.assert_allclose(direct, via, atol=1e-9)
        np.testing.assert_allclose(self.frame.from_crs(direct, UTM_23S), pts, atol=1e-3)


def test_writes_a_prj():
    assert prj_wkt(UTM_23S).startswith("PROJCS[")
    assert prj_wkt(f"{UTM_23S}+5773")


class TestChooseOrigin:
    def test_takes_the_median_down_to_the_kilometre_and_z_zero(self):
        pts = np.array(
            [[500_900, 7_000_100, 900], [501_400, 7_001_900, 950], [501_100, 7_000_800, 920]]
        )
        np.testing.assert_array_equal(choose_origin(pts), [501_000, 7_000_000, 0])

    def test_is_not_pulled_away_by_a_stray_far_point(self):
        pts = np.array([[500_100, 7_000_100, 0], [500_200, 7_000_200, 0], [9_999_999, 0, 0]])
        np.testing.assert_array_equal(choose_origin(pts), [500_000, 7_000_000, 0])

    def test_is_zero_with_no_finite_point(self):
        np.testing.assert_array_equal(choose_origin(np.full((1, 3), np.nan)), [0, 0, 0])
