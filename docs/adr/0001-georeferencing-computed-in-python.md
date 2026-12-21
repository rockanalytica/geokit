# Georeferencing is computed in Python; TypeScript only applies it

Fitting a Registration and everything that needs a CRS (reprojection,
geodetic and local East-North-Up frames, vertical datums) live in a Python
package of the kit, `python/geokit-geo`, run in an app's own Environment.
The TypeScript packages only apply a Registration that was already fitted,
and show it. The code already existed and was tested in Python with pyproj,
which wraps the full PROJ library, geoid grids included. proj4js covers
far less, and a port would mean writing the same numerics a second time.

## Considered options

- **All in TypeScript** (proj4js and a port of the fits): no Python is
  needed to register data, but vertical datums are weak and the tested
  code would be rewritten.
- **Both**: the same algorithms in two languages, kept in step forever.

## Consequences

An app needs a Python Environment to fit a Registration or to reproject.
A Registration crosses between the two languages as one JSON shape,
validated on both sides against shared fixtures.

## Amended 2026-12-21: longitude and latitude on the page

The longitude and latitude under the cursor must answer as the pointer
moves, faster than a round trip to an Environment. So the page may apply a
reprojection that proj4js can do from a definition Python resolved, for
display only: `geokit_geo.crs_definition` gives a CRS and its own
geographic CRS as PROJJSON, once per project, and the viewer's `lonLat`
converts with proj4js. Nothing the page converts is stored, and Python
still decides what a CRS is. Streaming basemap tiles, the other case that
needed reprojection on the page, were dropped.
