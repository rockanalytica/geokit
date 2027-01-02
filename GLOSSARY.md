# geokit glossary

The kit's own words. Many come from the apps that use it, worded here with
no app's domain: an app's glossary may say more about how it uses them.
Code, comments and docs use these words and avoid the ones listed under
_Avoid_.

## Running work

**Engine**:
A Python process an app starts and talks to over its stdin and stdout, to
answer its requests while it runs. It opens no port. Long work in it reports
progress and can be cancelled.
_Avoid_: server, backend, sidecar, worker

**Array file**:
A large array crossing between an app and its Engine outside the messages:
raw bytes in the Engine's scratch folder, described by path, dtype and shape.
_Avoid_: buffer, blob

**Environment**:
Where a Python runs on this computer: the machine (Windows itself, a WSL
distribution, or a Linux or macOS machine) and the Python on it, by path,
conda environment or the machine's default `python`. It belongs to the
computer, not to any document the app opens.
_Avoid_: runtime, interpreter, venv, backend

**Environment list**:
The Environments the user may choose from, with at most one **default**,
kept in the app's data folder. One that cannot be read is kept aside and
reported, never written over. Entries are named by the Environment itself,
never by their place in the list.
_Avoid_: registry, settings

**Own Environment**:
An Environment the app installs itself from its Recipe, in its data folder
or, in WSL, under `~/.local/share/<app>`. On the list it is marked as the
app's own, with the version its check printed when it was installed and the
name of its Recipe. An app may have several side by side, one per Recipe and
machine.
_Avoid_: managed environment, bundled Python

**Recipe**:
What an Own Environment holds, under a name that is its folder and tells it
from the app's other Recipes: the Python version, a lockfile synced first,
packages installed after it, the app's own wheels last, and a **check**, a
line of Python whose last printed line is the version recorded.
_Avoid_: spec, manifest, requirements

**Shipped**:
What the app brings for an install: its data folder, uv, and optionally uv
for Linux, with which a WSL install needs no root.

**Install**:
Making an Own Environment from its Recipe, step by step, telling each
**Step** (i of n) and every line, stopping at the first that fails or when
cancelled. Nothing is put on the Environment list until the check passes.
**Repair** is an Install from nothing; **Uninstall** removes the Own
Environment's folder, then its entry, and never touches a Python the app
did not make.
_Avoid_: setup, provisioning, bootstrap

**Health**:
What **Verify** finds by running the Recipe's check: **Healthy** (the version
recorded), **Stale** (another version: something changed it) or **Broken**
(it does not start, or its check fails, with the Problem).

**Detect**:
Finding what the computer offers as Environments: WSL's distributions,
conda's environments, the Pythons on the PATH. It proposes; the user adds.

**Program**:
One command the kit may start: the program, its arguments, its environment
variables and, in WSL, the script run in the distribution. A Program is a
whole tree of processes, started together and ended together.
_Avoid_: command line, process (one OS process of the tree)

**Spawner**:
What starts a Program. The system's own starts real processes, each tree in
a Windows Job Object or a Posix process group; the **scripted** one plays
back lines and exits, for tests.

**Exit**:
How a Program ended: **Ended** by itself (with its code), **Killed** by the
app, or **Lost** (it could not be watched to its end).

**Job**:
One long-running piece of work the user starts and can cancel.
_Avoid_: task, process, run

**GPU Job**:
A Job that wants the GPU.

**GPU Lease**:
The single right to use the GPU, held by at most one GPU Job at a time and
given back only once that Job's Program, tree and all, has ended. Others
wait first come, first served, told their place; one that would rather run
on the CPU than wait asks without waiting. **Held** is the Lease while a Job
has it.
_Avoid_: GPU lock, mutex, semaphore

**Problem**:
What went wrong, as a stable code the page words in its own language, the
English, and named parameters. The same shape in Rust and TypeScript.
_Avoid_: error message, error string

## Place

**Georeferencing**:
Everything that ties data to a place on the Earth: a CRS on each dataset,
Registration, georeferencing an image, and a map under the scene.
_Avoid_: geolocation, geotagging

**CRS**:
The coordinate reference system World coordinates are given in, with the
vertical datum its heights are measured from. A height is labelled with
its vertical datum, never silently taken from another.
_Avoid_: projection (one part of a CRS), SRS, datum (alone)

**Ellipsoidal height**:
A height measured from the ellipsoid of a CRS's datum, along its normal.
_Avoid_: GPS height, height above WGS 84 (when the datum is another)

**Orthometric height**:
A height measured from a vertical datum whose zero surface is a geoid, so
that it follows gravity, as surveyed heights and map elevations do.
_Avoid_: sea level, MSL, altitude (alone)

**Geoid model**:
A grid of the geoid's height above the ellipsoid, place by place, which
turns an ellipsoidal height into an orthometric one and back.
_Avoid_: geoid (alone, for the grid), undulation file

**Registration**:
A fitted transform that takes data from its own frame into World
coordinates, with the Control points it was fitted to and their residuals.
_Avoid_: georeference (as a noun), alignment, calibration

**Control point**:
One place known both in a frame's own coordinates and in World
coordinates. A **check point** is one kept out of the fit, to measure it.
_Avoid_: GCP, marker, tie point (a point matched between images)

**Frame**:
A dataset's own coordinate system, before its Registration. When no point
is known in World coordinates, one **reference Frame** keeps its own
coordinates and the others are fitted to it.
_Avoid_: survey, local system, local coordinates

**Link point**:
A point placed in two or more Frames and not known in World coordinates,
which ties those Frames together.
_Avoid_: tie point, shared point

**Image**:
A picture shown as colours. Its own Frame is in pixels: x along the
columns and y up the rows, (column, −row), from the top-left corner of the
top-left pixel, so a pixel's centre is half a pixel in from its corner.
_Avoid_: raster (also a grid of values), picture, bitmap, overlay

**World coordinates**:
Where something is in its coordinate reference system, as the data gives
it, in full double precision.
_Avoid_: global coordinates, real coordinates, absolute coordinates

**Scene origin**:
The one point of World coordinates that a scene's coordinates are measured
from, chosen near the data so the GPU's single precision stays exact.
_Avoid_: offset, shift, project origin, centre

**Scene coordinates**:
World coordinates less the Scene origin: what the GPU is given.
_Avoid_: local coordinates (that is a Frame's), view coordinates

## Orientation

**Attitude**:
How a plane lies: its dip direction (the azimuth of its steepest descent)
and its dip below the horizontal, in degrees.
_Avoid_: orientation (alone, for one plane), strike and dip (a way to write one)

**Pole**:
The line perpendicular to a plane, standing for its Attitude. It is an
axis: a Pole and its opposite are the same.
_Avoid_: normal (a vector, which has a sense)

**Orientation set**:
A group of similar Attitudes, named by its mean one. An Attitude far from
every set belongs to none.
_Avoid_: family, joint set, cluster

**Facet**:
A flat piece fitted to points of a surface: its Attitude, its centre, its
outline in its own plane, and how far the points lie from it.
_Avoid_: patch, plane (which has no edge), face (one triangle of a Mesh)

**Boundary loop**:
A closed line along the edges only one triangle of a Mesh has: the outline
of a sheet, or an opening in it.
_Avoid_: border, contour, rim

**Stereonet**:
A map of Attitudes on a disc, each a Pole or a great circle, in the lower
hemisphere, by a projection that keeps either areas or angles.
_Avoid_: stereogram, stereoplot

## Viewing

**Viewer**:
An app's own drawing of its 3D scene: camera, controls and render loop. The
kit has none; it gives the Viewer layers and a layer host.

**Viewport**:
One camera onto the scene. Several may be open at once, each choosing what
it draws.
_Avoid_: view, panel, canvas

**Layer**:
One kind of thing drawn — a Point Cloud, a Mesh, Blocks — with what a
Viewport draws of it, and optionally picking, cutting and clipping.
_Avoid_: renderer, actor, drawable

**Layer host**:
What owns what the layers have in common, for a Viewer: which layers there
are, the pick ids, the pick pass and its readback, and the Section.
_Avoid_: scene manager, engine

**Pick**:
Choosing what is under the cursor: a layer, an id and what it names — a
Mesh, a Block, a single point of a Point Cloud. A pick is drawn in an id
pass, never by casting rays.
_Avoid_: select (a Selection is what an app keeps of picks), hit test, raycast

**Lasso**:
A freehand loop drawn on the screen, and the points whose projection falls
inside it, hidden or not, never those behind the camera. It reaches through
what is in front, as a pick does not.
_Avoid_: select (as for Pick), brush

**Mark**:
Drawing chosen points of a Point Cloud in one colour over their own: what
a Lasso took, or what an edit would take. Marks are the app's to set and
clear; the layer only draws them.
_Avoid_: highlight (that is one Frustum shown apart), selection

**Frustum**:
Where a camera stood and what it saw, drawn as a wireframe pyramid from the
camera to a base `size` ahead, with a dot at the camera. Camera axes are x
right, y down, z forward. One Frustum may be **highlighted**; a pick names
a Frustum by its index.
_Avoid_: camera gizmo, pose (that is where a scene camera goes to see as a Frustum did)

**Point Cloud**:
A large set of points read node by node from a COPC-style octree, under a
**point budget**: only the nodes a Viewport needs are **resident**. A node
that fails to load is **failed** and asked for again only after a wait.
_Avoid_: scan, LAS, cloud (alone)

**Mesh**:
A triangulated surface, drawn whole or, under a Section, as its
**crossing**: the line where the Section's plane cuts it.
_Avoid_: wireframe, TIN

**Polygon**:
A closed outline in World coordinates, its corners where the data puts them,
not always on one plane. It may have **openings**, outlines within it whose
inside is not its own. Separate pieces are separate Polygons.
_Avoid_: hole (for an opening), shape, region, zone, boundary (a Boundary loop is a Mesh's), Lasso
(a loop on the screen, not kept)

**Polyline**:
An open line through corners in World coordinates. It has two ends and no
inside, so it gives no Flags.
_Avoid_: open polygon, string, Trace (a line on the map that distance is
measured along)

**Flag**:
Whether a place is inside a Polygon seen along a **direction**, one answer to
each place and Polygon. The direction is chosen when flagging, not kept by
the Polygon; **limits** may say how far along it the Polygon reaches. A
Block's place is its centre. A place may be inside several Polygons: what
that means, and keeping the Flags, is the app's.
_Avoid_: label, class, tag

**Image layer**:
Draws an Image where its Registration puts it, in one of three
**placements**: **flat**, on a level plane at a given elevation;
**standing**, upright along a Trace, its Registration giving distance along
the Trace and elevation; or **draped**, laid from above onto a Mesh.
_Avoid_: overlay, texture (how it is drawn)

**Trace**:
A line on the map, through points in World coordinates, with distance
measured along it in plan from its first point. A standing Image stands
along one.
_Avoid_: section line, profile (a Section is a clipping), polyline

**Block**:
A box at a centre, of a size, coloured by its value; a **Block layer** draws
many at once.
_Avoid_: voxel, cell

**Value view**:
How a layer's values are coloured: the Colormap, its range, log placement,
steps, classes shown, and the colour of a **missing value** (no value, drawn
in its own colour or left out). Values at or below zero under log placement
take the lowest colour.
_Avoid_: style, colour settings

**Colormap**:
A mapping from values or classes to colours: **sequential**, **diverging**
(about a centre), **cyclic** (its ends meet) or **categorical**.
_Avoid_: palette, ramp, colour scale, LUT (the texture made from it)

**Legend**:
The key to a Value view: a colour bar with ticks at round values, or a
swatch per class.
_Avoid_: key, scale bar (that measures length)

**Section**:
A clipping geometry a Viewport may adopt: a plane in any direction, or a
**clip box**. A plane faces a direction, the way it is looked at, so it has
a **Front**, the side the viewer stands on, and a **Behind**: a Viewport
keeps one, the other, or a **band** about the plane. Its **step** is the
spacing to the next Section of a series. A clip box keeps what is inside
it, or what is outside.
_Avoid_: slice, cut, profile

**Measurement**:
A line of points through the scene whose legs' lengths and directions
(azimuth and plunge, Z up, Y north) are read out. Not kept.
_Avoid_: ruler, tape

**Snap**:
The cursor landing on a place of the data near it — a vertex, a line's end,
middle or nearest place, a centre — instead of where its pixel falls.
_Avoid_: magnet, lock

**Coordinate box**:
The box round a scene, its far sides ruled at round World coordinates, with
the values along its outer edges.
_Avoid_: axes, grid, bounding box (which is only the extent)

**Thumbnail**:
A small picture of a scene on an empty ground, framed round what is drawn.
_Avoid_: preview, screenshot

## The kit itself

**Brand slot**:
A `--gk-brand-*` token each app fills with its own colours. Colours that
mean something in one app only stay in that app.

**Domain gate**:
The check that no source in the kit names an app or its domain.

**Licence gate**:
The check that every dependency is permissive.
