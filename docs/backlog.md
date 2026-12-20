# Backlog

What is known to be left open, written down when it was found (2026-12-20,
after georeferencing phase 1) so it is not forgotten. Each entry says what
is wrong or missing, why it matters and where. Take an entry off when it is
done; the decisions behind the georeferencing entries are in GLOSSARY.md
(Place) and `docs/adr/`.

## Bugs and weak checks

### The playground self-test passes with nothing drawn

`?selftest` reports `ok: true` whenever no error was logged
(`packages/viewer/playground/main.ts:456`). In a hidden browser tab the
render loop is paused: nothing loads, every pick finds nothing, and it still
says `ok`. It should fail when a sweep finds no point, block, mesh or camera,
or when no node is resident.

### `insideLasso` and `nearestVertex` do not say what space they work in

Both are pure and work in whatever space they are given, but since 0.4.0
the kit has two. `insideLasso` must get positions and the view-projection
matrix in the same space: a Point Cloud node's positions are Scene
coordinates, as the camera is (`packages/viewer/src/lasso.ts`).
`nearestVertex` gets the app's own vertices and point, normally World
coordinates (`packages/viewer/src/measure.ts:54`). Their doc comments should
say so.

## The kit's own housekeeping

### The README still says code never flows back from an app

`README.md:9` says code never comes back from an app's own code. The rule
in CLAUDE.md now allows it when RockAnalytica, the copyright holder, brings
it in and it is listed in `docs/provenance.md`. Reword the README to match.

### `main` is not protected

The repo is public, so GitHub can require CI to pass before a merge into
`main`. It changes the repository's settings, so it waits for the
maintainer's yes. Require the `check` and `rust` jobs; no approvals (one
person works on it).

### Python is tested in CI on Linux only

The `check` job runs ruff and pytest on Ubuntu. The apps run `geokit_geo`
on Windows too, and pyproj's wheels differ by platform (PROJ's database
and its data folder). Running pytest on Windows as well would cost one job.

### How an app gets `geokit_geo` as a wheel

The README shows a git dependency on a tag. An Own Environment's Recipe
installs the app's wheels, so a release should build the wheel
(`uv build python/geokit-geo`) and attach it to the GitHub release, or the
apps build it themselves. Decide which before the first app adopts it.

### The licence pins expire with each upgrade

certifi and colorama are pinned by exact version in
`tools/licence-gate/exceptions.json`. Any upgrade of either fails the gate,
by design, and needs the maintainer's yes again. Note that certifi is
updated every few months.

## Adopting 0.4.0 in the apps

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

## Georeferencing, still to come

### Phase 2: Registration (0.5.0)

On `feat/georef-registration`: the 3D similarity fit, plain and robust
(RANSAC); the 2D similarity and 2D affine fits; fitting several Frames
together from Control points and Link points, with a reference Frame when
none is known in World coordinates; residuals per point, check points left
out of the fit; one Registration JSON shape validated in both languages
against shared fixtures; and a Control point layer in the viewer, drawing
each residual as an arrow, check points by their shape. The fitting code
comes from the second app by its copyright holder, file by file, with each
file's authorship checked first.

### Image georeferencing

Tie an image or scanned map to the ground with Control points (the 2D fits
of phase 2), and draw it in the viewer: a new kind of Layer, an image draped
on a plane or a surface. Needs its own design session first.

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
