# Plan: orientation, point cloud, mesh and viewer features

Agreed with the maintainer on 2026-12-23. General geoscience features come
into the kit from RightSlope, RightSlope3D and GeoScape, or are written
here, in four releases. Each only adds: no app changes its code to upgrade.

## Decisions

### Rights and users

1. RockAnalytica owns the code of both RightSlope repos and relicenses here
   what is taken. `docs/provenance.md` records each file and its commit
   (RightSlope `109c047`, RightSlope3D `c310248`, GeoScape `a2fe87d`, or the
   later commit actually read).
2. What came to RightSlope3D from SafeTunnel or `3dviewer` is **not
   copied**: plane fitting and growing (`mapping/seedgrow.py`) and
   `MeasureTool` are written new, from published methods and the kit's own
   `measure.ts`. RightSlope3D serves only to compare results.
3. All four apps count as users. Moving the RightSlope apps onto the kit is
   separate work.

### Structure

4. Python stays one package, `geokit-geo`. Orientation needs only numpy.
   Extras: `clouds` (scipy, laspy, lazrs) and `meshes` (pyfqmr).
5. SciPy is pinned in `exceptions.json` by exact version (BSD-3-Clause; its
   metadata holds the licence text, not an identifier). Maintainer's yes,
   2026-12-23. Every upgrade asks again.
6. Python computes the statistics; TypeScript projects and draws (ADR 0001).
   Orientation sets, densities and Facets cross as versioned JSON, checked
   on both sides against shared fixtures, as Registrations do.
7. A new package, `@geokit/data`, holds mesh files, mesh boundaries,
   orientation tables and autosave. No React, no three.js.
8. Words: Attitude, Pole, Orientation set, Facet, Stereonet (GLOSSARY.md).

### Left out

Automatic mapping of a whole surface, set spacing and persistence, closing a
surface into a solid, photo GPS, address search, Excel files, and all rock
mechanics and web-service code.

## 0.9.0 Orientation

Branch `feat/orientation`.

| Part                                                                 | Where                                          | Source                                                    |
| -------------------------------------------------------------------- | ---------------------------------------------- | --------------------------------------------------------- |
| Attitude to and from normal and Pole                                 | `geokit_geo/orientation.py`                    | RightSlope3D `geometry/orientation.py`                    |
| Orientation sets: number found or given, cone for outliers, weights  | same                                           | RightSlope3D `mapping/families.py`                        |
| Fisher concentration, weighted                                       | same                                           | RightSlope `analysis/stereonet.py`                        |
| Sampling-bias (Terzaghi) weights from the direction of a survey line | same                                           | RightSlope `terzaghi_weights`                             |
| Density on the sphere                                                | same                                           | New                                                       |
| Stereonet: projection and its inverse, great circles, net, contours  | `viewer/src/stereonet.ts`                      | RightSlope `lib/projection.ts`, `buildGrid`; contours new |
| Rose diagram: bins and their shapes                                  | `viewer/src/rose.ts`                           | New                                                       |
| JSON shape and fixtures                                              | `docs/orientation.md`, `fixtures/orientation/` | New                                                       |

- Poles are axes throughout: a steep set across the rim is one set.
- The search starts from at most 1,000 Attitudes, drawn with a fixed seed,
  then assigns all of them. The result says when it sampled. (RightSlope3D's
  starts from all: 1.7 s for 2,000 and 6.4 s for 4,000, growing with n².)
- Density comes on a grid of azimuth and plunge, in multiples of a uniform
  spread. Contours are found on that grid, then projected, so changing the
  projection needs no Python.
- The projection has no default: the app says `equal-area` or `equal-angle`.
- Shapes are plain data, on a net of radius 1: no SVG, no React.
- The domain gate gains `rightslope\w*`, `joints?`, `scanlines?` and
  `berms?`. `slope` stays allowed: terrain has one.

**Done when** two synthetic sets, one across the rim, are recovered within
1°; Fisher concentration is close to that of a generated sample; density
averages 1 over the hemisphere; projection and inverse agree to 1e-9; every
fixture reads the same in both languages; and 100,000 Attitudes are grouped
in under 5 s.

## 0.10.0 Viewer

Branch `feat/viewer-tools`.

| Part                                    | Where                         | Source                                         |
| --------------------------------------- | ----------------------------- | ---------------------------------------------- |
| Coordinate box                          | `viewer/src/layers/box.ts`    | GeoScape `coordinateBox.ts`                    |
| Facet layer: fill and outline, pickable | `viewer/src/layers/facets.ts` | New                                            |
| Snapping                                | `viewer/src/snap.ts`          | GeoScape `snap.ts`                             |
| Measuring: add, preview, snap, cancel   | `viewer/src/measure.ts`       | New, on what is there                          |
| Thumbnail                               | `viewer/src/thumbnail.ts`     | RightSlope3D `captureThumbnail`, `thumbCamera` |

- The box takes World bounds and the Scene frame, as every layer does. It
  returns label positions; the app writes the text and gives the number
  format, in place of `@geoscape/schemas`.
- The Facet layer reads the Facet JSON, whose shape is settled in this
  release so that 0.11.0 only has to write it. It honours the Section.
- Snap targets: vertex, end, middle, centre, nearest on a line. GeoScape's
  gauge target stays there.
- The app owns mouse and keyboard and feeds picks to the measuring logic.
- The app gives the thumbnail's direction. The kit frames what is visible,
  draws on a transparent background and restores the renderer's state.
- The playground shows all of them, far from World zero.

**Done when** the headless GL self-test draws the box and draws and picks a
Facet; a thumbnail leaves the renderer as it was, including after an error;
and every new object frees its GPU resources.

## 0.11.0 Point clouds

Branch `feat/point-clouds`.

| Part                                     | Where                  | Source                                                          |
| ---------------------------------------- | ---------------------- | --------------------------------------------------------------- |
| LAS/LAZ reader, thinning optional        | `geokit_geo/clouds.py` | RightSlope3D `_read_las_decimated`                              |
| Normals, planarity, noise, point spacing | same                   | RightSlope3D `estimate_normals`, `noise_floor`, `point_spacing` |
| Fit a Facet; grow one from a seed        | `geokit_geo/facets.py` | New (decision 2)                                                |
| Mesh simplification                      | `geokit_geo/meshes.py` | New, on pyfqmr                                                  |

- The reader gives float64 World coordinates, colour, intensity,
  classification and the file's CRS as text, or none.
- Thinning reads in chunks and keeps one real point per cell, never an
  average. Cells double in size from one origin, so the result does not
  depend on the chunk size.
- Fits run in float64 on coordinates less a local origin.
- Growing is one function: a seed, a radius, tolerances and a mask of points
  to skip; it returns the Facet and its point indices, or a Problem.
  Accepting, rejecting and history are the app's.
- Simplification keeps shape only. Colours and textures are lost, and the
  docs say so.
- Importing `geokit_geo` without the extras still works; a function that
  needs one fails with a Problem naming it.
- The Python checks and the licence gate run with all extras installed:
  `py:lint`, `py:test` and `check_python.mjs` change.

**Done when** a file at UTM coordinates reads back within its own scale;
thinning gives the same points at two chunk sizes; Facets on noisy synthetic
planes are within 1° and agree with RightSlope3D's on the same cloud; peak
memory while thinning is measured on a file several times larger than the
target; and the package passes its tests with and without extras.

## 0.12.0 Data

Branch `feat/data-package`.

| Part                        | Where                       | Source                                                    |
| --------------------------- | --------------------------- | --------------------------------------------------------- |
| Write OBJ, STL, DXF         | `data/src/meshFiles.ts`     | New                                                       |
| Read DXF meshes             | `data/src/dxf.ts`           | GeoScape `dxf.ts`                                         |
| Boundary loops              | `data/src/boundary.ts`      | GeoScape `mesh.ts` (welding, open edges); loops new       |
| Orientation tables from CSV | `data/src/attitudeTable.ts` | GeoScape `csv.ts`; column names from both RightSlope apps |
| Autosave scheduler          | `data/src/autosave.ts`      | RightSlope3D `autosave.js` and its 11 tests               |

- DXF is written as 3DFACE, a layer per mesh. RightSlope3D writes edge
  lines, which GeoScape's reader ignores.
- STL holds float32: the writer takes an origin to subtract and returns it.
- Boundary loops come after welding, each with its length, so an app can
  leave out small holes.
- A table's columns are proposed, and the app confirms them. Rows are
  rejected with a reason, never dropped silently. Dip direction or
  right-hand-rule strike; decimal point or comma.
- Autosave keeps its pauses, growing retry waits and stop on conflict; the
  app supplies the save function and the timings.
- `Problem` is repeated in this package rather than imported from the
  viewer, which would bring three.js. Apps compare its `code`, never its
  class.

**Done when** each format reads back as the same mesh at UTM coordinates
(STL with its origin); DXF passes through writer and reader; a sheet with a
hole gives two loops; and the ported autosave tests pass.

## Every release

One branch and one pull request into `main`, with a commit per part. In it:
the code and tests, README and GLOSSARY, `provenance.md`, the public surface
test, and the version and CHANGELOG together. `pnpm check` and the Rust
checks pass, a `/code-review` is offered, then the tag makes the release.

## Risks

- **Source rights.** Decision 1 rests on the maintainer's word. If a part
  taken from RightSlope turns out to come from elsewhere, it is rewritten.
- **SciPy's size.** It is only in the `clouds` extra.
- **A small set missed by sampling.** The result says it sampled, and the
  app can ask for a given number of sets.

## Noticed on the way

CloudLabeller's `_load_las` turns LAS coordinates into float32 at once,
which rounds UTM northings to about half a metre. That is a fix in
CloudLabeller; the 0.11.0 reader could replace it. Read, not tested.
