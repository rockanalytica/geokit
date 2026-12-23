"""Georeferencing for RockAnalytica's apps: coordinate reference systems,
reprojection, heights through geoid models, local East-North-Up frames,
Registrations, and Images in another CRS; the statistics of Attitudes; and
Point Clouds, Facets and lighter Meshes, which need the extras ``clouds`` and
``meshes``.
The numerical side of the kit (ADR 0001); the TypeScript packages only apply
and draw its results."""

from geokit_geo.clouds import CloudData, estimate_normals, point_noise, point_spacing, read_las
from geokit_geo.crs import (
    ELLIPSOIDAL,
    WGS84_3D,
    EnuFrame,
    choose_origin,
    crs_definition,
    crs_name,
    crs_of,
    prj_wkt,
    reproject,
    search_projected,
    suggest_utm,
    vertical_datum,
)
from geokit_geo.facets import Facet, facets_from_json, facets_to_json, fit_facet, grow_facet
from geokit_geo.frames import FrameFit, fit_frames
from geokit_geo.grids import Grid, fetch_grids, grids_installed, grids_needed, use_grids
from geokit_geo.images import reproject_registration
from geokit_geo.meshes import simplify_mesh
from geokit_geo.orientation import (
    OrientationSet,
    OrientationSets,
    PoleDensity,
    find_sets,
    fisher_concentration,
    plane_attitudes,
    plane_normals,
    pole_density,
    sampling_weights,
)
from geokit_geo.problem import Problem
from geokit_geo.registration import Registration, RegistrationPoint, fit

__all__ = [
    "ELLIPSOIDAL",
    "WGS84_3D",
    "CloudData",
    "EnuFrame",
    "Facet",
    "FrameFit",
    "Grid",
    "OrientationSet",
    "OrientationSets",
    "PoleDensity",
    "Problem",
    "Registration",
    "RegistrationPoint",
    "choose_origin",
    "crs_definition",
    "crs_name",
    "crs_of",
    "estimate_normals",
    "facets_from_json",
    "facets_to_json",
    "fetch_grids",
    "find_sets",
    "fisher_concentration",
    "fit",
    "fit_facet",
    "fit_frames",
    "grids_installed",
    "grids_needed",
    "grow_facet",
    "plane_attitudes",
    "plane_normals",
    "point_noise",
    "point_spacing",
    "pole_density",
    "prj_wkt",
    "read_las",
    "reproject",
    "reproject_registration",
    "sampling_weights",
    "search_projected",
    "simplify_mesh",
    "suggest_utm",
    "use_grids",
    "vertical_datum",
]
