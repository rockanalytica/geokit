# geokit

The UI system, three.js viewer layers and desktop Environment manager that
RockAnalytica's apps share. Apache-2.0, © RockAnalytica. Its words are in
[GLOSSARY.md](GLOSSARY.md); what changed between versions, in
[CHANGELOG.md](CHANGELOG.md).

The kit names no domain from any app that uses it: no app's words, no app's
brand. Anything two apps need is written here, or brought here from an
app's own code by RockAnalytica, its copyright holder, under the kit's
licence; each file brought in is listed in
[docs/provenance.md](docs/provenance.md).

| Part                                 | What it is                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `packages/ui` (`@geokit/ui`)         | `tokens.css`: the design tokens, light and dark, as Tailwind 4 theme variables, with brand slots (`--gk-brand-*`) each app fills; `cn()` for class names.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `packages/viewer` (`@geokit/viewer`) | three.js layers, framework-free: a COPC-style Point Cloud under a point budget (pickable to one point), a Mesh with its crossing under a Section, instanced Blocks, the shared value shader (colormap LUTs, filters, class masks, missing values), and the layer host, which owns the pick pass and the Section (planes, bands, clip boxes) for an app's own Viewer. Control points with their residual arrows, and the Registrations Python fits, read and applied. Facets, and a Coordinate box with its round values. Polygons and Polylines, and editing them. Also colormaps, legends, snapping, measurement, thumbnails, and the shapes of a Stereonet and a rose diagram. The Viewer that draws them stays in each app. |
| `python/geokit-geo` (`geokit_geo`)   | Georeferencing's numerical side (ADR 0001): coordinate reference systems named by text, reprojection that keeps every height to its vertical datum, local East-North-Up frames, a suggested UTM zone, CRS search and `.prj` WKT, on pyproj; and Registrations: 3D and 2D similarity and 2D affine fits, robust or not, and several Frames fitted together through Link points. Also the statistics of Attitudes: Orientation sets, concentration, sampling-bias weights and Pole density. With the extra `clouds`: LAS and LAZ files, thinned as they are read, normals, and Facets fitted or grown from a seed; with `meshes`: lighter Meshes. An app's engine imports it in its Own Environment.                             |
| `python/geokit-engine`               | The host of an app's Engine: a Python process that answers requests over its stdin and stdout, with no port, its long work reporting progress and cancellable, and large arrays as files. Its protocol is in [its README](python/geokit-engine/README.md).                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `packages/data` (`@geokit/data`)     | Data on its way in and out, on nothing but the language: Meshes written as OBJ, STL and DXF and read from DXF, the boundary loops of a Mesh, Attitudes from a CSV table with the rows left out and why, Polygons and Polylines from DXF, Shapefile and CSV, flagging places by a Polygon, and when to save (`Autosave`).                                                                                                                                                                                                                                                                                                                                                                                                       |
| `crates/geokit-env`                  | The desktop core's Environment manager, with no Tauri dependency: the Environment list with a default, finding what the computer offers, the programs it may start (a Python in an Environment, questions to WSL), installing, verifying, repairing and uninstalling an app's own Environment from its `Recipe` with uv (natively, or in WSL with no root), the processes it starts (each ended with its whole tree), the **GPU Lease**, and the host of an app's Engine. Errors are a `Problem` with a code.                                                                                                                                                                                                                  |

## Using it

Pin a tag. The TypeScript packages export their sources (no build step); an
app's bundler compiles them.

```jsonc
// package.json
"@geokit/ui": "github:rockanalytica/geokit#v0.13.0&path:packages/ui",
"@geokit/viewer": "github:rockanalytica/geokit#v0.13.0&path:packages/viewer",
"@geokit/data": "github:rockanalytica/geokit#v0.13.0&path:packages/data"
```

```toml
# Cargo.toml
geokit-env = { git = "https://github.com/rockanalytica/geokit", tag = "v0.13.0" }
```

### Brand slots

```css
@import "@geokit/ui/tokens.css";
:root {
  --gk-brand-ink: #14142b;
  --gk-brand-primary: #5d69ff;
  --gk-brand-primary-hover: #7580ff;
  --gk-brand-primary-deep: #4550e6;
  --gk-brand-secondary: #80c6ff;
  --gk-brand-tertiary: #ba8eff;
  --gk-brand-pale: #e4d4ff;
}
```

Colours that mean something only in one app stay in that app's own tokens.

### An Environment of the app's own

```rust
use geokit_env::install::{install, verify, Health, Request};
use geokit_env::programs::{Own, Recipe};

let recipe = Recipe {
    name: "engine".into(),           // its folder
    app: "my-app".into(),            // ~/.local/share/my-app in WSL
    python: "3.12".into(),
    lockfile: Some(lock_path),       // synced first: exactly these versions
    packages: vec![],                // installed after it
    wheels: vec![app_wheel],         // the app's own, last, without dependencies
    check: "import my_app; print(my_app.__version__)".into(),
};
let own = Own::Wsl { distro: "Ubuntu".into() };
let req = Request { own: &own, shipped: &shipped, recipe: &recipe, fresh: false };
// every step in order, each told with its lines; stops at the first that
// fails, or kills the running one when cancelled; then on the list as default
let kept = install(&req, &processes, &environments, tell_page, &|| cancelled.load(Relaxed))?;
if let Health::Broken { problem } = verify(&kept, &recipe, &processes, timeout) {
    // repair(&req, ...) makes it again from nothing
}
```

An app may have several Recipes, each with its own `name` and Environment:
installing, repairing or uninstalling one leaves the others.
`environments.of_recipe(name)` finds one and `Kept::recipe()` says which
Recipe made an entry of the list. The last installed is the default, except
one installed with `install_apart`. Stop what runs from an Environment before
repairing or uninstalling it.

With `Shipped::uv_linux` set, the WSL install needs no root and no apt;
without it, the distribution's own Python makes a venv. `uninstall` removes
the folder and then the entry; `detect::detect` lists WSL's distributions,
conda's environments and the Pythons on the PATH for the page to offer.
Tests start no real process: `Processes::new(Arc::new(Scripted::...))`
plays back lines and exits (`process::scripted`).

### The Engine's host

```rust
use geokit_env::engine::{Engine, Note};

// what is started is the app's to say: a Python in its Own Environment
let program = programs::python(&env, &["-m", "my_engine", "--scratch", &scratch])?;
let engine = Engine::start(&program, Some(&folder), &log, Arc::new(|note| match note {
    Note::Said { method, params } => tell_page(method, params),
    Note::Exited(exit) => offer_restart(exit), // not after a shutdown from here
}), Duration::from_secs(30))?;                  // the start's deadline

let answer = engine.call("points.centre", params, Duration::from_secs(10))?;
// long work: progress as it comes, and `engine.cancel(call.id(), ..)`
let call = engine.send("points.fit", params, Some(on_progress))?;
let fitted = call.wait(Duration::from_secs(120))?;
engine.shutdown(Duration::from_secs(5)); // then its whole tree is killed
```

Every call has a deadline; past it the Engine is asked to cancel and left
running, and whether to restart it is the app's to decide. A request longer
than the Engine reads is refused before it is sent. An Engine seen to close a
pipe and stay, or to write a line over 64 MiB, is killed. Its error output
goes to the `log` file, begun anew at each start. It is tested against the
stand-in of `python/geokit-engine`: set `GEOKIT_ENGINE_PYTHON` to a Python, or those
tests only say they were skipped.

### The GPU Lease

At most one GPU Job holds the GPU. A Job that must have it waits, first come
first served, told its place in the queue; one that would rather run on the
CPU than wait asks with `try_hold`. Started with `start_holding`, a Job keeps
the Lease until its program, with every process it started, has ended.

```rust
let held = lease.hold("stereo", || cancelled.load(Relaxed), |place| tell_page(place));
if let Some(held) = held {
    processes.start_holding(&program, sink, held)?;
}
// a single prediction: the GPU if it is free now, else the CPU
let gpu = lease.try_hold("predict one");
```

### The layer host

```ts
import { chooseOrigin, clipBox, LayerHost, PointCloudLayer, sectionSpec } from "@geokit/viewer";

// the Scene origin, fixed for the host's life: layers take World coordinates
const host = new LayerHost(renderer, scene, chooseOrigin(source.cube)); // the app's Viewer keeps camera and loop
const cloud = host.add(new PointCloudLayer(source, host.frame)); // its loader subtracts the origin
camera.position.set(...host.toScene(eye)); // the camera lives in Scene coordinates
host.setSection(sectionSpec(geometry, "behind")); // or clipBox(bounds, "inside"), or null
// each frame, for each Viewport: cloud.apply(view, camera, heightPx, viewportKey)
const hit = host.pickAt(x, y, camera); // { layer, id, target } or null, World coordinates
```

`pnpm --filter @geokit/viewer playground` serves a page with a synthetic
Point Cloud, Mesh, Blocks, Images, a Section and a legend, far from World
zero as projected coordinates are: the first place the shaders run.

### Images

```ts
import { ImageLayer, readImageInWorker, startImageWorker } from "@geokit/viewer";

const worker = startImageWorker(); // Vite: exclude @geokit/viewer from optimizeDeps if pre-bundled
// a GeoTIFF states its own place; a PNG or JPEG takes a world file and a .prj
const { image, registration, crs } = await readImageInWorker(worker, bytes, { worldFile, prj });
// flat at an elevation; standing along a Trace; or draped from above on a Mesh
const layer = host.add(
  new ImageLayer(image, registration, { kind: "flat", elevation: 0 }, { opacity: 1 }, host.frame),
);
const hit = host.pickAt(x, y, camera); // target { kind: "image", pixel: [column, -row], position }
```

An Image's Frame is (column, −row) from its top-left corner (ADR 0003), so
a scan is fitted to Control points with the same `fit` as any Frame, and a
standing Image's Registration gives (distance along the Trace, elevation).
Only 8-bit colours are Images: a file of 16-bit, float or many bands fails
with `image.not_colours`. Above 256 million pixels an Image is read
reduced, its Frame still the file's. An Image in another CRS than the
scene's is placed from Python with `reproject_registration`, below.

A satellite picture under the scene is an Image too: export a GeoTIFF of
the area in the project's CRS, for example a Sentinel-2 composite from the
Copernicus Data Space, and draw it flat or draped on the terrain. The kit
streams no basemap tiles. Check the terms of the service an Image comes
from: some, Earth Engine among them, set their own for commercial use.

### Longitude and latitude

```ts
import { lonLat } from "@geokit/viewer";

const readout = lonLat(definition); // from geokit_geo.crs_definition(crs), once per project
// a pick on a point, an Image or a Mesh carries a World position (or null)
const position = hit && "position" in hit.target ? hit.target.position : null;
const ll = position && readout.toLonLat(position); // [longitude, latitude] or null
// on the CRS's own datum: show readout.datum beside it ("SIRGAS 2000")
```

For display only (ADR 0001, as amended): proj4js converts on the page from
the definition Python resolved. A CRS proj4js would show wrong (axes that
are not east and north, a prime meridian other than Greenwich) fails with
`crs.not_on_page`, in `crs_definition` or in `lonLat`: hide the readout
rather than show a wrong number. A shift to WGS 84 in the CRS's text
(TOWGS84) is left out: the answers stay on the CRS's own datum.

### Georeferencing in Python

Each release on GitHub has the `geokit_geo` wheel attached
(`geokit_geo-0.13.0-py3-none-any.whl`): an Own Environment's Recipe installs
that file. For development, a git dependency on the tag works too:

```toml
# an app engine's pyproject.toml
geokit-geo = { git = "https://github.com/rockanalytica/geokit", tag = "v0.13.0", subdirectory = "python/geokit-geo" }
```

```python
from geokit_geo import EnuFrame, crs_definition, reproject, suggest_utm

zone = suggest_utm(-43.2, -22.9)                  # "EPSG:31983", SIRGAS 2000 / UTM 23S
utm = reproject(lon_lat_h, "EPSG:4979", zone)     # (N, 3) float64; heights pass through
enu = EnuFrame(-43.2, -22.9, 10.0)                # metres east, north, up from a place
xyz = enu.to_crs(local, zone)
for_the_page = crs_definition(zone)               # for the viewer's lonLat readout
```

A CRS is text: an authority code, compound when heights have a datum of
their own (`EPSG:31983+5773`), or WKT2. Heights are converted between
vertical datums by PROJ, through a geoid model, once its grid is installed.
A transformation whose grid is missing fails with `crs.grid_missing`
rather than falling back to a rough one, and between datums PROJ knows no
way to link it fails with `height.datum_mismatch`.

```python
from geokit_geo import Problem, fetch_grids, grids_installed, grids_needed, reproject, use_grids

use_grids(app_data / "grids")                      # once, at start: where PROJ looks
try:
    h = reproject(xyz, "EPSG:4979", f"{zone}+5773")  # ellipsoidal to EGM96 heights
except Problem as p:
    if p.code == "crs.grid_missing" and p.params["fetchable"]:
        offer = grids_needed("EPSG:4979", f"{zone}+5773")  # names, sizes, licences
        # ask "Download the EGM96 geoid model (2.7 MB)?", then, in a Job:
        fetch_grids([g.name for g in offer], app_data / "grids", progress)
credits = [g.credit for g in grids_installed(app_data / "grids") if g.credit]
```

Nothing is fetched unless asked: PROJ's own on-demand downloads stay off
(as pyproj leaves them, unless `PROJ_NETWORK` turns them on), so a
conversion never waits on a download. Grids come from PROJ's grid server
(cdn.proj.org), through the system's proxy if there is one, into a
directory the app names; asking again for grids already there needs no
server. Show the credit of any grid
that asks for one (the CC-BY ones). Brazil's own vertical datum (through
IBGE's hgeoHNOR2020) is not on PROJ's server and is not supported yet.

```python
from geokit_geo import RegistrationPoint, fit, fit_frames, reproject_registration

points = [RegistrationPoint("p1", own_xyz, world_xyz), ...]   # use="check" keeps one out
r = fit("similarity3d", points, crs=zone, max_error=0.5)    # robust: rejects what disagrees
r.apply(cloud_xyz)                                          # Frame to World coordinates
json_for_the_page = r.to_json()                             # read by parseRegistration

# an Image in degrees, in a UTM scene: the best affine, refused past half a pixel off
utm_sheet = reproject_registration(sheet, zone, width_px, height_px)

several = fit_frames({"A": a_points, "B": b_points}, world_points, check={"p9"})
```

A Registration crosses to the page as JSON (docs/registration.md):
`parseRegistration` in `@geokit/viewer/registration` checks and applies it,
and a `ControlPointLayer` draws its points, by shape, with their residuals
as arrows.

```python
from geokit_geo import find_sets, pole_density, sampling_weights

attitudes = ...                                     # (N, 2): dip direction, dip, degrees
w = sampling_weights(attitudes, azimuth=70, plunge=0)  # measured along one straight line
found = find_sets(attitudes, weights=w, max_angle=30)  # their number found; or count=3
for_the_page = found.to_json(), pole_density(attitudes, weights=w).to_json()
```

They cross to the page as JSON too (docs/orientation.md), and the page draws
them, on whichever net it says:

```ts
import {
  densityContours,
  greatCircle,
  parsePoleDensity,
  polePoint,
} from "@geokit/viewer/stereonet";

const [x, y] = polePoint(dipDirection, dip, "equal-area"); // on a disc of radius 1, y up
const lines = densityContours(parsePoleDensity(json), 4, "equal-area"); // 4 times an even spread
```

Facets, with the extra `clouds` (`geokit-geo[clouds]`: SciPy, laspy, lazrs):

```python
from geokit_geo import estimate_normals, facets_to_json, grow_facet, point_noise, read_las

cloud = read_las("survey.laz", max_points=2_000_000)  # float64; one measured point kept per cell
normals, planarity = estimate_normals(cloud.points)
facet, used = grow_facet(
    cloud.points, seed_xyz, radius=1.0, max_distance=3 * point_noise(cloud.points), normals=normals
)
for_the_page = facets_to_json([facet])  # mark `used` in `skip` to keep them from the next
```

They cross to the page as JSON (docs/facets.md): `parseFacets` and
`FacetLayer` in `@geokit/viewer/facets`. `simplify_mesh`, with the extra
`meshes` (pyfqmr), makes a Mesh lighter: its shape alone, without colours or
textures. A function whose extra is not installed fails with the Problem
`extra.missing`, which names it.

Taking a Measurement, with the mouse and the keys left to the app:

```ts
const line = new MeasureLine(undefined, host.frame);
const measuring = new Measuring(line, () => write(measuring.measurement));

const ray = host.ray(x, y, camera); // CSS px on the canvas
const near = snap([...centres, ...lineSnaps(points, ray)], [x, y], (p) => host.screenOf(p, camera));
measuring.move(near?.point ?? null); // then add, undo, finish or cancel
```

`host.thumbnail({ width, height, direction, bounds })` gives a small picture of
the layers as straight RGBA, for `ImageData`.

### Data in and out

```ts
import {
  boundaryLoops,
  parseCsv,
  proposeAttitudeColumns,
  readAttitudes,
  writeStl,
} from "@geokit/data";

const table = parseCsv(text); // either decimal mark, any usual delimiter
const proposed = proposeAttitudeColumns(table.header); // shown, for the person to confirm
const { attitudes, rejected } = readAttitudes(table, confirmed); // each rejected row says why

const [outline, ...openings] = boundaryLoops(mesh); // the longest first
const { bytes, origin } = writeStl([mesh]); // float32: show the origin with the file
```

### Polygons, and flagging by them

```ts
import {
  atElevation,
  flagInside,
  parseCsv,
  parseDxfLines,
  proposeLineColumns,
  proposeLineKind,
  readLines,
  readShapefile,
  suggestElevation,
} from "@geokit/data";

const { polygons, polylines, left, warnings } = parseDxfLines(text); // named by layer
const leases = readShapefile({ shp, dbf, prj, cpg }); // attributes, and crs as the .prj's text
const table = parseCsv(csv);
const columns = proposeLineColumns(table.header); // x, y, z, name: shown, to confirm
const drawn = readLines(table, columns, proposeLineKind(table, columns)); // the kind too

// 1 or 0 for each place, xyz interleaved: points, or Blocks by their centres
const below = flagInside(centres, polygon, [0, 0, -1]); // straight down
const near = flagInside(centres, polygon, sectionDirection(0, 0), { before: 12.5, after: 12.5 });

// a drawing's elevation is often a placeholder: propose another, and apply the one confirmed
const proposed = suggestElevation(polygon, [centres, points], projectCentre); // or null
if (proposed) polygon = atElevation(polygon, proposed.elevation);
```

Limits are measured from the Polygon's own elevation, so one left at 0 or
10,000 may reach no data at all. `suggestElevation` takes the median of the
data in the box round the Polygon seen from above, else of all the data, else the
elevation of the centre given, and says which. That centre is the middle of
the project's data, not the Scene origin, whose elevation is always 0.

Everything must be in one CRS: nothing here reprojects, and a file without
elevations is at elevation 0. Show `left` and `warnings`. A Polygon seen from
its edge has nothing inside it, and fails with `flag.edge_on`. For the
direction a camera points, give its `getWorldDirection`: the cut is parallel,
so under a perspective camera it is not quite what the screen shows. What an
overlap means, and keeping the Flags, is the app's. A million
places take about 0.1 s, but seconds for an outline of thousands of long
spikes: run those in a Worker.

```ts
import { Editing, EditLines, Measuring, PolygonLayer, rayPlane } from "@geokit/viewer";

const layer = host.add(
  new PolygonLayer(polygons, { colour: [240, 228, 66], fill: 0.3, highlight: null }, host.frame),
);
// editing one: take it out of the layer, and put editing.shape back after
const lines = new EditLines(undefined, undefined, host.frame);
scene.add(lines.object);
const editing = new Editing(polygon, () => lines.set(editing.shape, corner));
lines.set(polygon);
const corner = editing.cornerAt([x, y], (p) => host.screenOf(p, camera)); // or edgeAt, to insert
const to = corner && rayPlane(host.ray(x, y, camera), corner.point, viewDirection); // or a snap
if (to) editing.move(corner, to); // as the pointer moves; then drop(), and undo()
// a new one: its corners are measuring.points
const measuring = new Measuring({
  set: (p) => lines.set({ kind: "polygon", outline: [...p], openings: [] }),
});
```

Nothing in `@geokit/data` draws or asks: each part gives data, and the app does the rest.
`Autosave` takes the app's own `send` and timings; throw `SaveStopped` from
`send` when someone else saved first, and it waits for `resumeSaving`.

## Checks

```
pnpm install
pnpm check                 # lint, typecheck, tests, ruff, pytest, domain gate, licence gate (needs uv)
cargo test                 # the Rust crate; GEOKIT_ENGINE_PYTHON for the Engine's host
cargo test -- --ignored    # real installs and WSL: see the ignored tests for their variables
```

`GEOKIT_BROWSER` set to a Chrome or Edge executable also compiles the
shaders in a real WebGL2 (`packages/viewer/src/shaders.gl.test.ts`).

`pnpm domain-gate` fails on any app's name or domain word in the sources.
`pnpm licence-gate` fails on any dependency that is not permissive
([LICENSES.md](LICENSES.md)).

Where each file came from is in [docs/provenance.md](docs/provenance.md).
