# Changelog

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
