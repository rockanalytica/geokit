# Changelog

## 0.14.0 (2027-01-02)

Polygons and Polylines: read from files, drawn, edited by hand, and used to
flag points, Blocks or any other places. Nothing an app uses changed.

### @geokit/data

- `parseDxfLines`, `readShapefile`, and `readLines` for a CSV table: Polygons,
  with their openings, and Polylines. What could not be used comes back with
  why, and what crosses itself or sits in a DXF block with a warning.
  `proposeLineColumns` and `proposeLineKind` propose, for a person to confirm.
- `flagInside`: which places are inside a Polygon seen along a direction,
  between limits if given. `polygonCentre` is where those are measured from.
- `selfCrossings`: where a Polygon's edges cross.
- `atElevation`: a copy of a Polygon or Polyline with every corner at one
  elevation, and `suggestElevation`: one to propose, from the data in the box
  round it, else all the data, else the project's centre.

### @geokit/viewer

- `PolygonLayer` (`./polygons`): outlines with an optional fill, pickable by
  their lines, and not eaten by a Section in their own plane.
- `Editing` and `EditLines` (`./edit`): move, add and take away corners, move
  it all, close a Polyline, undo.
- `Measuring` takes anything with `set(points)` in place of a `MeasureLine`.

## 0.13.0 (2026-12-27)

A new Python package, `geokit-engine` (`geokit_engine`): the host of an
Engine, a process that answers an app's requests over its stdin and stdout
and opens no port; and, in `geokit-env`, what starts one. An app may now have
several Own Environments, one per Recipe.

### geokit-env

- `install::install` replaces only the Own Environment the same Recipe made on
  that machine, not every own one. `Environments` gains `add_of_recipe` and
  `of_recipe`, and `Kept::recipe()` says which Recipe made an entry, from its
  folder; a list written before is read as it is. Entries are written with a
  `recipe` field. `add_own` is as it was.
- `install::install_apart` and `Environments::add_apart` record an Environment
  without making it the default, and removing the default does not hand it to
  one recorded so. The list names those Recipes in `apart`.
- An app built on an earlier version reads the new list, but its next install
  takes the other Recipes' Own Environments off it (their folders stay).
- A `Recipe`'s `name` is now refused when it has a capital letter, ends with a
  dot, is over 64 characters, is a Windows device name or is `python`; `app`
  likewise for the dot, the length and the device names. A `name` ending in a
  dash and a dotted version (`x-1.2`) is refused too: installing `x` replaces
  the list entry of a folder named so.
- `engine`: starts an Engine as a tree of its own and talks to it over its
  pipes: a deadline for the start and for every call, progress, cancel, a
  note when it ends by itself, a polite shutdown and then the tree killed.

### geokit-engine

- `bootstrap.main`: keeps the protocol's pipes apart from what libraries
  print, and takes `--scratch` and `--root`.
- `server`: methods, `Deferred` work with progress and cancel, and the hooks
  an app's Engine overrides. A bug's message and traceback go to the log, not
  to the page.
- `arrays`: large arrays as raw files in the scratch folder.
- `harness` and `standin`: for the tests of an app's Engine and of whatever
  starts one.

## 0.12.0 (2026-12-23)

A new package, `@geokit/data`, for data on its way in and out. It depends on
nothing: no React, no three.js. Nothing an app uses changed.

### @geokit/data

- `writeObj`, `writeStl`, `writeDxf`: Meshes as files. OBJ and DXF read back
  exactly. STL holds float32, so an origin is taken off first and given back
  with the file. DXF is 3DFACE, a layer to each Mesh.
- `parseDxf`: the Meshes of a DXF file, by layer, from 3DFACE and polyface
  entities.
- `boundaryLoops`: a sheet's outline and its openings, each with its length.
- `parseCsv`, `proposeAttitudeColumns`, `readAttitudes`: Attitudes from a
  table with English, Portuguese or Spanish headers. The columns are
  proposed for a person to confirm; a bare "azimuth" is not guessed at. Rows
  that cannot be used come back with their line and why.
- `Autosave`: when to save, around the app's own way of saving: after a
  pause, one at a time, again after a failure, and stopped by a conflict
  until the person decides.

## 0.11.0 (2026-12-23)

Point clouds, Facets and lighter Meshes, in Python. Nothing an app uses
changed: what is new needs an extra, and without it the package installs
and imports as before.

### geokit-geo

New, with the extra `clouds` (SciPy, laspy, lazrs):

- `read_las`: a LAS or LAZ file as float64 World coordinates, with its
  colours, intensity, classification and CRS where it has them. With
  `max_points` it is thinned as it is read, keeping one measured point for
  each cell, the same ones whatever the chunk size. 20 million points
  thinned at a peak of 480 MB, against 1.6 GB for all of them.
- `estimate_normals`, `point_noise`, `point_spacing`.
- `fit_facet`: the plane most of the points lie on, with as many as half
  astray. `grow_facet`: the Facet around a place on the surface, and which
  points it took.

New, with the extra `meshes` (pyfqmr):

- `simplify_mesh`: fewer triangles for nearly the same shape. Colours and
  textures are not kept.

New, on nothing more: `Facet`, `facets_to_json`, `facets_from_json`, the
shape `FacetLayer` draws (docs/facets.md). A function whose extra is missing
fails with the Problem `extra.missing`.

### The gates

SciPy 1.18.1 is pinned in the licence gate: BSD-3-Clause, though its metadata
does not say so in a form the gate reads. The gate and the Python checks run
with every extra installed.

## 0.10.0 (2026-12-23)

Tools for an app's Viewer. The words are in GLOSSARY.md (Coordinate box,
Facet, Snap, Thumbnail). Nothing an app uses changed.

### @geokit/viewer

New:

- `./box`: `CoordinateBoxLayer`, the far sides of a box ruled at round World
  coordinates. It draws the lines and gives where each value goes (`values`),
  with the decimals its step needs; the app writes them. A Section does not
  cut it.
- `./facets`: `FacetLayer` draws and picks Facets, coloured each or alike,
  one highlighted, and only where a Section's plane crosses them under
  `setCut`. `parseFacets` reads them from Python (docs/facets.md).
- `./snap`: `snap` chooses the place nearest the cursor on the screen, a
  line giving way to its own ends and middle; `lineSnaps`, `nearestOnLine`,
  `nearestOnSegment`, `middleOfLine`, `rayPlane`.
- `Measuring`: the steps of taking a Measurement with a pointer, whatever
  the app's mouse and keys.
- `LayerHost.ray` and `LayerHost.screenOf`: the line under a pixel, and
  where a World place falls on the canvas.
- `LayerHost.thumbnail`, and `thumbnail` for a scene without a host: a small
  picture looking the way the app says, framed round what is drawn, on an
  empty ground.

## 0.9.0 (2026-12-23)

Orientation: the statistics of Attitudes, and the shapes that show them. The
words are in GLOSSARY.md (Attitude, Pole, Orientation set, Stereonet). Nothing
an app uses changed.

### geokit-geo

New, in `orientation`, on numpy alone:

- `plane_normals`, `plane_attitudes`: Attitudes to normals and back.
- `find_sets`: Orientation sets, their number found or given, with weights
  and an angle beyond which an Attitude belongs to none. Poles are axes, so a
  steep set across the net's edge is one set. Above 1,000 Attitudes the
  search starts from a sample (`sampled`), and every one is still assigned.
- `fisher_concentration`, and `sampling_weights` for what was measured along
  a straight line.
- `pole_density`: worked out on the sphere, so no projection changes it.
- `OrientationSets` and `PoleDensity` cross to the page as JSON
  (docs/orientation.md).

### @geokit/viewer

New:

- `./stereonet`: `stereonetPoint` and its inverse `stereonetDirection`,
  `polePoint`, `attitudeOfPole`, `greatCircle`, `stereonetNet`,
  `densityContours`, on an equal-area or equal-angle net, which the app must
  name; `parseOrientationSets`, `parsePoleDensity`.
- `./rose`: `roseSectors` and `rosePetals`, for directions or axes.

All give plain points on a disc of radius 1, for an app to draw.

## 0.8.0 (2026-12-21)

Heights through geoid models. The words are in GLOSSARY.md (Ellipsoidal
height, Orthometric height, Geoid model).

### geokit-geo

Changed:

- `reproject` converts heights between two vertical datums when PROJ's
  best transformation for them can run, through a geoid model. PROJ's
  ballpark, which keeps the height as it is, stays refused: between datums
  PROJ knows no other way to link, this still fails with
  `height.datum_mismatch` (whose English changed). Ellipsoidal to EGM96
  heights, refused before, now converts once EGM96's grid is installed.
- `crs.grid_missing` names the missing grids (`grids`, comma-separated) and
  says whether PROJ's grid server has them all (`fetchable`), so an app
  can offer the download.

New, in `grids`:

- `grids_needed(source, target)`: the grids a conversion lacks, with size,
  checksum, producer, licence and credit from PROJ's grid server.
- `fetch_grids(names, directory, progress)`: downloads them once, checked
  against the server's SHA-256, leaving nothing half-written; grids it
  already put there are reused without asking the server, so it works
  offline. Fails with `grid.unknown`, or `grid.download_failed` (also when
  a download stalls or breaks off). Goes through the system's proxy, as
  urllib finds it. Connects by IPv4 first, since
  where IPv6 is routed nowhere Python's own connection waits minutes
  before trying IPv4.
- `use_grids(directory)`: where PROJ looks. PROJ's own on-demand downloads
  stay off, as pyproj leaves them unless `PROJ_NETWORK` turns them on.
- `grids_installed(directory)`: what is there, with licences and credits,
  offline.

### Tests and CI

The grid tests use a local stand-in for PROJ's server, and fetch the real
EGM96 grid (2.7 MB) once into `python/geokit-geo/.grids`, cached in CI.
EGM2008 (81 MB) is tested only with `GEOKIT_TEST_EGM2008=1`. Tests run with
PROJ's per-user directory set aside, so they see no grid another program
installed.

## 0.7.0 (2026-12-21)

Longitude and latitude under the cursor. Streaming basemaps were considered
and dropped (docs/backlog.md): a satellite picture for a project is an
Image. ADR 0001 is amended: the page may reproject for display only.

### @geokit/viewer

New:

- `./lonlat`: `lonLat(definition)` builds, once per project, a converter
  whose `toLonLat(position)` gives a World position's longitude and
  latitude, decimal degrees, on the CRS's own datum (`datum` names it for a
  caption), or null where it names no place. Converts with proj4js from what
  `crs_definition` gave; fails with `crs.bad_definition` or
  `crs.not_on_page`. New dependency: proj4 2.23.0 (MIT).
- A pick on a Mesh now gives where the pick ray met it, as drawn:
  `{ kind: "mesh", position }`, World coordinates, or null. An app that
  compared mesh targets with `{ kind: "mesh" }` changes that comparison.
  `hitMesh` and `Drawn` move to `./layers/mesh` (still exported from the
  package).
- The playground shows the readout under the cursor.

### geokit-geo

New:

- `crs_definition(crs)`: the CRS's horizontal part and its own geographic
  CRS as PROJJSON, and that geographic CRS's name, for the page. A CRS with
  no longitude and latitude fails with `crs.not_horizontal`; one proj4js
  would show wrong (axes not east and north, a prime meridian other than
  Greenwich, longitudes not in degrees), with `crs.not_on_page`. A TOWGS84
  shift in the CRS's text is left out.

### Fixtures

`fixtures/crs/`, made by `make.py`: definitions and pyproj's longitudes and
latitudes for eight CRSs, one with a TOWGS84 shift,, which the viewer matches to half a millimetre.

### Docs

README: the readout, and a satellite picture under the scene as an Image.

## 0.6.0 (2026-12-21)

Georeferencing, phase 3: Images. The words are in GLOSSARY.md (Image,
Image layer and its placements, Trace); the Image's Frame in ADR 0003.

### @geokit/viewer

New:

- `./image`: `readImage(bytes, { worldFile, prj, ceiling, bandPixels })` reads a GeoTIFF
  (its transform, tie point and pixel size, PixelIsPoint, EPSG code and
  no-data value), or a PNG or JPEG with a world file and a `.prj`, as an
  RGBA Image and the `affine2d` Registration its file states, from the
  Image's Frame (column, −row). Only 8-bit grey, RGB, RGBA and palette
  Images, grey with its alpha band too: anything else fails with
  `image.not_colours`. Above `IMAGE_CEILING` (256 million pixels) it is read
  reduced, from the GeoTIFF's overviews where it has them (never its masks),
  else a band of rows at a time, so memory stays near the reduced size; a
  PNG or JPEG is drawn a strip at a time, within browsers' canvas limits
  (`BAND_PIXELS`, 16 million pixels, for both). Also `parseWorldFile`,
  `registrationOfAffine`, `decodedSize`. New dependency: geotiff (MIT).
- `./image.worker`, `startImageWorker` and `readImageInWorker`: the same in
  a Worker, the bytes and pixels handed over rather than copied; a worker
  that fails to load or dies rejects with `image.unreadable`.
- `./image-layer`: `ImageLayer`, an Image flat at an elevation, standing
  along a bent Trace (both sides, past its ends straight on), or draped from
  above on a Mesh; in tiles of at most 4096 pixels with mipmaps; no-data
  transparent, an opacity, clipped by Sections. A tile as wide as the Image
  is a view of its pixels, and each tile lets go of its pixels once they are
  on the GPU. `apply` leaves the layer's `object.visible` to the app. Picked
  as one id; the pick target `{ kind: "image", pixel, position }` is worked
  out from the pick ray in double precision, at the nearest place drawn:
  not where a Section clips, nor a draped Mesh's part off the Image.
- `PickRay`: `LayerHost.pickAt` now hands the layers the ray through the
  picked pixel, World coordinates, as `resolvePick`'s third argument.

### geokit-geo

New:

- `reproject_registration(registration, crs, width, height)`: an Image's
  Registration into another CRS, as the `affine2d` that best fits an 11 by
  11 grid of its points reprojected exactly; its control and check points
  come along. Fails with `registration.not_affine` when that is more than
  half a pixel off, and `registration.not_2d` or `registration.no_crs`.

### Fixtures

`fixtures/image/`, made by `make.py`: tiny GeoTIFFs and a PNG with a world
file, each with the result both languages expect.

The playground draws an Image of each placement, the flat one read in the
Worker from a PNG and its world file; its self-test fails if a sweep misses
any of them.

## 0.5.0 (2026-12-20)

Georeferencing, phase 2: Registrations, fitted in Python and applied and
drawn in the viewer. One JSON shape crosses between them
(docs/registration.md), checked by both against `fixtures/registration/`.

### geokit-geo

New:

- `fit(model, points, crs=, max_error=)`: `similarity3d`, `similarity2d`
  and `affine2d` by least squares, or robust (RANSAC) with `max_error`,
  which rejects the control points that disagree. Check points stay out of
  the fit; every point gets its residual, and the Registration its RMS over
  the fit and over the check points.
- `fit_frames(frames, world, check=, reference=, crs=)`: several Frames
  fitted together, through Link points where they share them, with a
  reference Frame when no point is known in World coordinates. A Frame it
  cannot fit comes back with the Problem that says why.
- `Registration` (`apply`, `scale`, `to_json`, `from_json`) and
  `RegistrationPoint`.
- Problems: `registration.too_few_points`, `registration.degenerate`,
  `registration.no_consensus`, `registration.unknown_frame`,
  `registration.invalid`.

### @geokit/viewer

New:

- `./registration`: `parseRegistration` (checks the JSON shape, with zod;
  `registration.invalid` otherwise), `applyRegistration`, `applyToPoint`,
  `dimensionsOf`, and the `Registration` types.
- `./control`: `ControlPointLayer`, drawing each point where it should be,
  by shape (control a disc, check a square, link a diamond, rejected a
  ring), with an arrow from where its Registration puts it, lengthened by
  `exaggeration`; picked by index. `placedPoints` makes a Registration's
  points ready for it. New dependency: zod (MIT).

The playground draws a ring of Control points.

## 0.4.0 (2026-12-20)

Georeferencing, phase 1: World and Scene coordinates in the viewer, and
coordinate reference systems in a new Python package. The words are in
GLOSSARY.md (Place); the decisions in ADRs 0001 and 0002.

### @geokit/viewer

New:

- `./frame`: `SceneFrame` (the pick ids and the Scene origin a layer is
  made with), `NO_FRAME`, `toScene`, `pointToScene`, `pointToWorld`,
  `boundsToScene`, `planeToScene`, and `chooseOrigin` (the median x and y
  down to the kilometre, z = 0).
- `LayerHost`: `frame`, and `toScene` / `toWorld` for the app's camera.

Breaking (ADR 0002): layers take and report World coordinates; only the
host's Scene origin turns them into what the GPU is given. An app:

- makes the host with its origin: `new LayerHost(renderer, scene, origin)`,
  fixed for the host's life;
- gives every layer `host.frame` where it gave `host.ids`, and a
  `MeasureLine` too. `host.add` refuses a layer made with another origin
  (`host.other_origin`), or with none where the host's is not World zero;
- gives World coordinates: `MeshSource.vertices` and
  `BlockSource.centres` are `Float64Array`, a Frustum's `position`, a
  Section's `centre`, a clip box and `CloudSource.cube` are World;
- stops subtracting the origin itself. A Point Cloud's loader is now
  `load(key, origin)` and subtracts it while decoding; `zOrigin` is gone;
- reads World coordinates back: a picked point's `position`,
  `BlockLayer.block`, `MeshLayer.place`. `FrustumLayer.viewFrom` and
  `poseOf` give the pose in Scene coordinates, for the camera;
- drops `originAlong`: `sectionPosition` is the World position itself.

### geokit-geo (new, Python)

`python/geokit-geo`: `crs_of`, `crs_name`, `vertical_datum`,
`suggest_utm`, `search_projected`, `prj_wkt`, `reproject` (heights kept to
their vertical datum: `height.datum_mismatch` between two that differ,
`crs.grid_missing` rather than a rough fallback; geocentric coordinates
go whole through the ellipsoid), `EnuFrame`, `choose_origin`, and
`Problem`, which pickles whole across processes. Taken from CloudLabeller by its copyright
holder (docs/provenance.md).

### The kit

- CI on pull requests and on `main`: `pnpm check`, and the crate on Linux
  and Windows.
- `pnpm check` runs ruff and pytest; the domain gate reads `python/`; the
  licence gate judges the Python package's dependencies (LICENSES.md).

## 0.3.0 (2026-11-26)

### @geokit/viewer

New:

- `FrustumLayer` (`./frusta`): camera Frusta as one merged wireframe and
  one dot set, a colour each, one highlighted, picked by index (`PickTarget`
  kind `element`). `viewFrom(i)` and `poseOf` give the scene-camera pose
  that sees as a Frustum did; `frustumLines` is its wireframe, pure.
- `./lasso`: `insideLasso` (the points whose projection is inside a screen
  loop, hidden or not), `insidePolygon`, `simplifyPath`, and `LassoPath`,
  which draws the loop over everything.
- `PointCloudLayer`:
  - `CloudView.blend` mixes a point's own colour towards its class colour
    when coloured by classification; `ownColourClass` keeps one class's own
    colour; `blendColour` is the same mix in TypeScript.
  - `CloudView.dim` draws classes at `DIMMED` brightness, in any colouring.
  - `mark(key, indices)`, `clearMarks()` and `markedIn(key)`: points drawn
    in `CloudView.markColour`, kept for nodes not loaded yet; `markFlags`
    is the per-point flags, pure.
  - `setClassification(key, values)` changes a loaded node's classes in
    place.
- The playground draws a ring of Frusta and a lasso (alt-drag), and its
  `?selftest` checks both and the new cloud look.

Breaking: none. A `CloudView` that sets none of the new fields draws as
before.

## 0.2.0 (2026-11-25)

### geokit-env

New:

- `install`: `install`, `repair`, `uninstall` and `verify` (`Health`:
  Healthy, Stale, Broken). One call plans, runs, tells each `Progress::Step`,
  cancels, and records the Own Environment on the list.
- `detect`: WSL's distributions, conda's environments, the Pythons on the
  PATH. `wsl_distros` tells a failed `wsl --list` from an empty one.
- `process::Spawner`, with the system's own (`OsSpawner`: a Windows Job
  Object or a Posix process group per program, and the WSL side ended too)
  and `process::scripted::Scripted` for tests.
- `Problem { code, english, params }`, the one error.
- Logging through the `log` facade.

Breaking, with the migration:

- `programs::install_steps` is gone: call `install::install(&Request { .. }, ..)`.
  The version recorded is the last line the Recipe's check prints.
- Every `Result<_, String>` is `Result<_, Problem>`: match on `.code`.
- `Environment::problem()` returns `Option<Problem>` (codes `env.quote`,
  `env.cmd`, …), not a `&'static str`.
- `Environments::set_default` and `remove` take `&Environment`, not an index.
- An unreadable `environments.json` is moved to `environments.json.bad`
  (then `.bad.1`, …) and reported by `load_problem()`; a failed write rolls
  the list back.
- `Processes::kill` returns `()`. `start` and `start_holding` return
  `Receiver<Exit>`; `Said::Exit` has `how` (Ended, Killed, Lost).
- `process::output(p)` takes a timeout and returns `Captured` with the exit
  and stderr; a non-zero exit is no longer ignored.
- `wsl_path(path)` is `wsl_path(path, distro)`: a path in another
  distribution, or a drive-relative one, is refused.
- `wsl_gpu_probe("")` means WSL's default distribution, as `wsl("")` does.
- `Own::here()` returns `Result<(), Problem>`; `supported_on(Os)` is the
  pure check.
- `Program` has a field `linux`: build with `program()` or add `linux: None`.
- A `Recipe`'s `name` and `app` may not start with `.`.

### @geokit/viewer

New:

- `LayerHost`: the pick pass, its readback (`PickRead`, a seam for tests)
  and the Section for every layer; one `Layer` interface.
- `PointCloudLayer` is pickable to one point (`PickTarget` kind `point`:
  node, index, position) and clipped like the others.
- `BlockLayer`: instanced boxes, value-coloured, pickable, clipped.
- `clipBox`, `boxPlanes`, `sectionSpec`, `keeps`.
- `chooseNodes`: the Point Cloud's choice of nodes, pure.
- Colormaps `VIRIDIS`, `BLUE_ORANGE` (diverging), `CYCLE` (cyclic, its LUT
  wraps); `sampleColormap`, `symmetricRange`.
- `legend.ts`: `legendModel`, ticks, `gradientCss`, `buildLegend`.
- `measure.ts`: `measure`, `nearestVertex`, `MeasureLine`.
- `pickMaterial`, `encodePick` and the clipping chunks shared by all layers.
- Value shader limits as constants (`MAX_BREAKS`, `NO_CLASS_ABOVE`,
  `CONTINUOUS_LUT_SIZE`) and a TypeScript mirror of its rules
  (`valueColour`, `valueHidden`, `isMissing`).
- A playground (`pnpm --filter @geokit/viewer playground`) and an opt-in
  WebGL2 test of the shaders (`GEOKIT_BROWSER`).

Breaking, with the migration:

- `sectionDirection` and `directionAngles` are no longer exported from
  `@geokit/viewer/section`: import them from the root or `/direction`.
- `Pickable.enterPick(pass?)` and `resolvePick(id, detail?)`; `PickTarget`
  has a `point` kind: a `switch` on `kind` needs its case.
- `new PointCloudLayer(source, pickIds?, now?)`. `resident` counts decoded
  points. A node that fails is asked for again after 1 s, doubling to 30 s,
  and told to `onError`; one whose arrays do not match its count fails.
  Eviction keeps each Viewport's latest choice: pass a Viewport key to
  `apply` and call `forget` when a Viewport closes.
- `applyValue` and `valueUniforms` use the typed `ValueUniforms`.
- `Luts` finds colour arrays by identity first: pass a new array to change
  colours rather than changing one in place.
- `MeshLayer.setClip`; keeping what is outside a clip box needs
  `renderer.localClippingEnabled`, which `LayerHost.setSection` sets.
- `Vec3` and `dot` live in `types.ts` and `vec.ts`; `section.ts` still
  re-exports them.
- `directionAngles` gives a plunge of `0`, not `-0`, for a level direction.

### Tools

- The licence gate reads SPDX expressions as SPDX does (AND before OR,
  parentheses, `WITH`).
- The domain gate also reads `.html`, `.glsl` and `.md` files.
- The `notices` script, whose generator stayed with the apps, is removed.
