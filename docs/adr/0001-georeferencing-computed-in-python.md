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
