# Backlog

What is known to be left open, written down when it was found (2026-12-20,
after georeferencing phase 1) so it is not forgotten. Each entry says what
is wrong or missing, why it matters and where. Take an entry off when it is
done; the decisions behind the georeferencing entries are in GLOSSARY.md
(Place) and `docs/adr/`.

## The kit's own housekeeping

### The licence pins expire with each upgrade

certifi and colorama are pinned by exact version in
`tools/licence-gate/exceptions.json`. Any upgrade of either fails the gate,
by design, and needs the maintainer's yes again. Note that certifi is
updated every few months.

## Adopting 0.4.0 and 0.5.0 in the apps

### Both apps must move to World coordinates

0.4.0 breaks the viewer's layer API (CHANGELOG, ADR 0002). Each app makes
its host with its origin, gives layers `host.frame`, gives World
coordinates and stops subtracting the origin itself, has its Point Cloud
loaders take the origin, and reads picks back as World coordinates. One app
subtracts its project origin in about ten places, all of which go.

### The second app moves to `geokit_geo`

Its own CRS module can be replaced by `geokit_geo`, which differs in three
ways: a CRS is text (`"EPSG:31983"`), not a number; geodetic coordinates
are (longitude, latitude, height), not (latitude, longitude, height); and
heights are never converted between vertical datums. It keeps its own
geoid conversion until the kit ships grids (below).

Its similarity fits and its fit of several sets together can move to
`geokit_geo.fit` and `fit_frames` too. Two differences: the reference Frame
is fitted as the identity, so an app that wants a reference to keep an
earlier transform applies it to that Frame's points first; and a Frame the
fit cannot place comes back with its Problem instead of keeping its old
transform, which the app then keeps itself.

## Georeferencing, still to come

### Image georeferencing (v0.6.0)

Designed on 2026-12-21; terms are in GLOSSARY.md (Image, Image layer,
placements, Trace) and the pixel Frame in ADR 0003. To build, on
`feat/georef-images`:

- **`@geokit/viewer/image`**: GeoScape's GeoTIFF reader (`geotiff`, MIT),
  world files (`.tfw`, `.jgw`, `.pgw`, `.wld`) and `.prj`, as pure functions
  of the bytes. A file's transform becomes an `affine2d` Registration with
  no Control points. Only 8-bit grey, RGB, RGBA and palette Images; 16-bit,
  float or many bands fail with a Problem (a grid of values, not an Image).
  Decoded off the UI thread.
- **Image layer**: flat (level, at an elevation the app gives), standing
  (along a Trace, a polyline in World coordinates; drawn on both sides,
  mirrored from behind) and draped (from above onto a Mesh's source, pixel
  from the inverse Registration per vertex). Tiles of at most 4096 pixels
  with mipmaps; above 256 million pixels, read at reduced resolution and
  say so. Alpha and nodata transparent, an opacity, Section clipping, picks
  giving the Image index and the pixel (and the World position if draped).
- **Python**: `reproject_registration(registration, crs)` fits an
  `affine2d` through an 11 by 11 grid of reprojected points, failing above
  half a pixel of RMS. A standing Image's Registration has no CRS.
- **Checks**: tiny generated fixtures in `fixtures/image/` read by both
  languages; the playground shows each placement; the GL self-test fails if
  the sweep misses the Image layer.

The editing screen (pairing pixels with World positions) stays in the apps.
Photos projected from a camera pose are out of scope.

### A map under the scene

Basemap tiles and a longitude-latitude readout under the cursor. Tiles come
in Web Mercator and must be reprojected on the page, probably with proj4js
(MIT). Which tile sources may be used, and on what terms, is part of the
decision. Needs its own design session first.

### Converting heights with geoid grids

Today the kit labels heights and refuses to convert between vertical
datums. Converting through a geoid grid that the kit ships (EGM2008, or a
national model such as Brazil's hgeoHNOR) is planned. Each grid's licence
needs checking first: EGM2008 is free to use, a national model may have
its own terms. Needs its own design session first.
