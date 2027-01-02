// The playground: the one place the shaders actually run. A synthetic Point
// Cloud, a Mesh, a field of Blocks, a ring of camera Frusta, a ring of
// Control points with their residual arrows, and three Images (flat, read
// from a PNG and its world file in a Worker; standing along a bent Trace;
// draped on a terrain), drawn through
// a LayerHost, under a Section or a clip box, picked with the mouse, with a
// legend, a measuring line and a lasso (alt-drag) that marks points. `?selftest` runs the checks a headless browser can read
// back (see `selftest`), and writes them into #result. Everything stands far
// from World zero, as projected coordinates do, so the Scene origin is in play.

import {
  AmbientLight,
  DirectionalLight,
  IcosahedronGeometry,
  type Object3D,
  OrthographicCamera,
  PerspectiveCamera,
  Scene,
  Vector3,
  WebGLRenderer,
} from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import "../../ui/src/tokens.css";
// what geokit_geo.crs_definition gives for the scene's CRS, SIRGAS 2000 / UTM zone 23S
import utm23s from "../../../fixtures/crs/utm-23s-sirgas.json";
import { flagInside } from "../../data/src/index";
import {
  atPosition,
  BLUE_ORANGE,
  BlockLayer,
  buildLegend,
  type CloudNodePoints,
  type CloudSource,
  type Colormap,
  ControlPointLayer,
  CoordinateBoxLayer,
  CYCLE,
  chooseOrigin,
  clipBox,
  type DecodedImage,
  Editing,
  EditLines,
  EMBER,
  type Facet,
  FacetLayer,
  type Frustum,
  FrustumLayer,
  ImageLayer,
  insideLasso,
  LassoPath,
  LayerHost,
  legendModel,
  lineSnaps,
  lonLat,
  MeasureLine,
  Measuring,
  MeshLayer,
  type PickHit,
  type PlacedPoint,
  PointCloudLayer,
  type Polygon,
  PolygonLayer,
  type Polyline,
  type Registration,
  rayPlane,
  readImageInWorker,
  type SectionSpec,
  sectionDirection,
  sectionPosition,
  sectionSpec,
  simplifyPath,
  snap,
  startImageWorker,
  type ValueView,
  type Vec2,
  type Vec3,
  VIRIDIS,
} from "../src/index";

const errors: string[] = [];
for (const level of ["error", "warn"] as const) {
  const original = console[level].bind(console);
  console[level] = (...args: unknown[]) => {
    errors.push(`${level}: ${args.map(String).join(" ")}`);
    original(...args);
  };
}
window.addEventListener("error", (e) => errors.push(`uncaught: ${e.message}`));

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

// ---- Synthetic data --------------------------------------------------------

/** A repeatable pseudo-random sequence, so every run draws the same scene. */
function random(seed: number) {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };
}

/** Where the synthetic scene stands, World coordinates: an easting and a northing, as a UTM zone gives them. */
const PLACE: Vec3 = [500_300, 7_000_400, 0];
/** A synthetic local point, in World coordinates. */
const at = (x: number, y: number, z: number): Vec3 => [x + PLACE[0], y + PLACE[1], z + PLACE[2]];

const terrain = (x: number, y: number) => 6 * Math.sin(x / 11) * Math.cos(y / 13);

/** An octree over a 100 m cube: a coarse root and eight children of finer points. */
function cloudSource(): CloudSource {
  const nodes: CloudSource["nodes"] = [
    { key: "0-0-0-0", depth: 0, x: 0, y: 0, z: 0, pointCount: 3000 },
  ];
  for (let i = 0; i < 8; i++) {
    const [x, y, z] = [i & 1, (i >> 1) & 1, (i >> 2) & 1];
    nodes.push({ key: `1-${x}-${y}-${z}`, depth: 1, x, y, z, pointCount: 6000 });
  }
  const load = async (key: string, origin: Vec3): Promise<CloudNodePoints> => {
    const pts = await make(key, origin);
    if (key === "0-0-0-0") rootPositions = pts.positions;
    return pts;
  };
  // a real loader subtracts the origin from each decoded World coordinate in
  // double precision; here the local point plus PLACE less the origin is the same
  const make = async (key: string, origin: Vec3): Promise<CloudNodePoints> => {
    const shift = [PLACE[0] - origin[0], PLACE[1] - origin[1], PLACE[2] - origin[2]] as const;
    await new Promise((r) => setTimeout(r, 30));
    const [depth, ix, iy, iz] = key.split("-").map(Number) as [number, number, number, number];
    const n = depth === 0 ? 3000 : 6000;
    const rand = random(1 + ix + 2 * iy + 4 * iz + 8 * depth);
    const positions = new Float32Array(n * 3);
    const intensity = new Float32Array(n);
    const classification = new Float32Array(n);
    const colour = new Uint8Array(n * 3);
    for (let i = 0; i < n; i++) {
      const w = depth === 0 ? 100 : 50;
      const x = (depth === 0 ? -50 : -50 + ix * 50) + rand() * w;
      const y = (depth === 0 ? -50 : -50 + iy * 50) + rand() * w;
      const z = terrain(x, y) + (rand() - 0.5) * 0.4;
      positions.set([x + shift[0], y + shift[1], z + shift[2]], i * 3);
      intensity[i] = 40 + 160 * rand();
      classification[i] = z > 3 ? 5 : z > -3 ? 2 : 1;
      colour.set([120 + z * 10, 160, 120 - z * 8], i * 3);
    }
    return { count: n, positions, intensity, classification, colour };
  };
  return { cube: [...at(-50, -50, -50), ...at(50, 50, 50)], spacing: 3, nodes, load };
}

function blocks(): { centres: Float64Array; values: Float32Array; count: number } {
  const [nx, ny, nz] = [16, 16, 6];
  const centres = new Float64Array(nx * ny * nz * 3);
  const values = new Float32Array(nx * ny * nz);
  let k = 0;
  for (let i = 0; i < nx; i++)
    for (let j = 0; j < ny; j++)
      for (let l = 0; l < nz; l++) {
        centres.set(at(-45 + i * 5, -45 + j * 5 - 60, -15 + l * 5), k * 3);
        // a smooth field, with a gap of missing values
        values[k] =
          i === 3 && j === 3 ? Number.NaN : 50 + 40 * Math.sin(i / 3) * Math.cos(j / 4) + l * 5;
        k++;
      }
  return { centres, values, count: k };
}

// ---- The scene --------------------------------------------------------------

const view = $("view");
const renderer = new WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
renderer.setClearColor(0x1f1f23);
view.append(renderer.domElement);
const scene = new Scene();
scene.add(new AmbientLight(0xffffff, 1.2), new DirectionalLight(0xffffff, 1.5));
const camera = new PerspectiveCamera(45, 1, 0.5, 2000);
camera.up.set(0, 0, 1);
const source = cloudSource();
// the Scene origin from the data: here the octree's corners
const host = new LayerHost(renderer, scene, chooseOrigin(source.cube));
// the camera lives in Scene coordinates
camera.position.set(...host.toScene(at(90, -140, 80)));
const controls = new OrbitControls(camera, renderer.domElement);
controls.target.set(...host.toScene(at(0, -20, 0)));

const cloud = host.add(new PointCloudLayer(source, host.frame));
cloud.onChange = () => (needsDraw = true);

const ico = new IcosahedronGeometry(12, 2);
const mesh = host.add(
  new MeshLayer(
    {
      vertices: Float64Array.from(
        ico.getAttribute("position").array,
        (v, i) => v + (PLACE[i % 3] ?? 0),
      ),
      faces: Uint32Array.from({ length: ico.getAttribute("position").count }, (_, i) => i),
    },
    { colour: "#4aa3df", opacity: 0.9, mode: "smooth" },
    host.frame,
  ),
);
mesh.setOffset([20, 20, 25]);

const field = blocks();
const maps: Record<string, Colormap> = {
  Ember: EMBER,
  Viridis: VIRIDIS,
  "Blue-Orange": BLUE_ORANGE,
  Cycle: CYCLE,
};
const blockView = (colours: Colormap): ValueView => ({
  column: "value",
  colourRange: [10, 130],
  filterRange: [Number.NEGATIVE_INFINITY, Number.POSITIVE_INFINITY],
  classMask: [],
  mip: false,
  colours: colours.colors,
});
const blockLayer = host.add(
  new BlockLayer(
    { centres: field.centres, sizes: [4.5, 4.5, 4.5], values: field.values, kind: "continuous" },
    blockView(EMBER),
    host.frame,
  ),
);

const line = new MeasureLine(undefined, host.frame);
scene.add(line.object);

/** Twelve cameras on a ring 60 m up, each looking at the middle. */
function ring(): Frustum[] {
  const out: Frustum[] = [];
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * 2 * Math.PI;
    const local: Vec3 = [80 * Math.cos(a), 80 * Math.sin(a), 60];
    // z forward towards the middle, x right along the ring, y down = z × x
    const len = Math.hypot(local[0], local[1], local[2]);
    const z: Vec3 = [-local[0] / len, -local[1] / len, -local[2] / len];
    const x: Vec3 = [-Math.sin(a), Math.cos(a), 0];
    const y: Vec3 = [
      z[1] * x[2] - z[2] * x[1],
      z[2] * x[0] - z[0] * x[2],
      z[0] * x[1] - z[1] * x[0],
    ];
    out.push({
      position: at(...local),
      rotation: [x[0], y[0], z[0], x[1], y[1], z[1], x[2], y[2], z[2]],
      fovY: 0.8,
      aspect: 1.5,
    });
  }
  return out;
}
const frustumView = (highlight: number | null) => ({
  size: 8,
  colours: [255, 204, 0] as [number, number, number],
  highlight,
});
const frusta = host.add(new FrustumLayer(ring(), frustumView(null), host.frame));

/** Eight Control points on a ring 40 m across, with residuals of a few cm. */
function controlRing(): PlacedPoint[] {
  const uses = ["control", "control", "check", "link"] as const;
  return Array.from({ length: 8 }, (_, i) => {
    const a = (i / 8) * 2 * Math.PI;
    return {
      id: `cp${i}`,
      use: uses[i % 4] ?? "control",
      rejected: i === 4,
      world: at(40 * Math.cos(a), 40 * Math.sin(a), 30),
      residual: [0.04 * Math.cos(3 * a), 0.03 * Math.sin(2 * a), 0.02 * Math.cos(a)],
    };
  });
}
const ARROWS = 200;
const controlView = (highlight: number | null) => ({ exaggeration: ARROWS, highlight });
const controlPoints = host.add(new ControlPointLayer(controlRing(), controlView(null), host.frame));

/** Four Facets, 16 m across, dipping four ways above the front of the scene. */
function dippingFacets(): Facet[] {
  return [0, 90, 180, 270].map((dipDirection, i) => {
    const centre = at(-30 + i * 24, -95, 25);
    const down = sectionDirection(dipDirection, 35);
    const along = sectionDirection(dipDirection + 90, 0);
    const corner = (a: number, b: number): Vec3 => [
      centre[0] + a * along[0] + b * down[0],
      centre[1] + a * along[1] + b * down[1],
      centre[2] + a * along[2] + b * down[2],
    ];
    // an arrowhead pointing down the dip: an outline that is not convex
    const outline = [corner(-8, -8), corner(0, -3), corner(8, -8), corner(0, 8)];
    return { dipDirection, dip: 35, centre, outline, count: 100, rms: 0.01 };
  });
}
const facetView = (highlight: number | null) => ({
  colour: [
    [0, 114, 178],
    [230, 159, 0],
    [0, 158, 115],
    [204, 121, 167],
  ] as [number, number, number][],
  opacity: 0.6,
  highlight,
});
const facets = dippingFacets();
const facetLayer = host.add(new FacetLayer(facets, facetView(null), host.frame));

/** A Polygon with an opening, its corners at different heights; one upright, in the plane of the first Section; a Polyline. */
let lease: Polygon = {
  kind: "polygon",
  outline: [at(-45, 15, 30), at(-8, 12, 34), at(-5, 42, 38), at(-28, 47, 33), at(-46, 40, 28)],
  openings: [[at(-32, 24, 32), at(-20, 23, 33), at(-22, 33, 34)]],
};
const upright: Polygon = {
  kind: "polygon",
  outline: [at(52, 0, 5), at(76, 0, 8), at(72, 0, 40), at(55, 0, 36)],
  openings: [],
};
const path: Polyline = {
  kind: "polyline",
  corners: [at(-50, 5, 20), at(-20, 8, 22), at(10, 30, 24), at(45, 32, 20)],
};
const polygonView = (highlight: number | null, fill = 0.3) => ({
  colour: [
    [240, 228, 66],
    [86, 180, 233],
    [213, 94, 0],
  ] as [number, number, number][],
  fill,
  highlight,
});
const polygonsOf = () =>
  host.add(new PolygonLayer([lease, upright, path], polygonView(null), host.frame));
let polygons = polygonsOf();

const EVERYTHING = { min: at(-115, -140, -50), max: at(80, 90, 62) };
const box = host.add(new CoordinateBoxLayer(host.frame));

/** The box's values, written over the picture where they fall. */
function writeBox() {
  const shown = box.values.flatMap((v) => {
    const p = host.screenOf(v.at, camera);
    if (!p) return [];
    const e = document.createElement("span");
    e.textContent = v.value.toFixed(v.decimals);
    e.style.left = `${p[0]}px`;
    e.style.top = `${p[1]}px`;
    return [e];
  });
  $("box").replaceChildren(...shown);
}

// ---- Images ------------------------------------------------------------------

/** Whether the next frame draws: set by whatever changes the scene. */
let needsDraw = true;

/**
 * A w × h test pattern, RGBA: hue across, a 10-pixel checker, a red square
 * at the top-left corner (so a mirrored or upside-down Image shows), and,
 * with `gaps`, its bottom-right corner cut away as no data.
 */
function pattern(w: number, h: number, hue: number, gaps = false): DecodedImage {
  const rgba = new Uint8Array(w * h * 4);
  for (let row = 0; row < h; row++)
    for (let col = 0; col < w; col++) {
      const i = (row * w + col) * 4;
      const t = col / w;
      const dark = (Math.floor(col / 10) + Math.floor(row / 10)) % 2 === 0 ? 0.75 : 1;
      const corner = col < 10 && row < 10;
      rgba[i] = corner ? 220 : 255 * dark * (0.5 + 0.5 * Math.cos(2 * Math.PI * (t + hue)));
      rgba[i + 1] = corner
        ? 30
        : 255 * dark * (0.5 + 0.5 * Math.cos(2 * Math.PI * (t + hue + 1 / 3)));
      rgba[i + 2] = corner
        ? 30
        : 255 * dark * (0.5 + 0.5 * Math.cos(2 * Math.PI * (t + hue + 2 / 3)));
      rgba[i + 3] = gaps && col + row > w + h - 40 ? 0 : 255;
    }
  return { width: w, height: h, columns: w, rows: h, rgba };
}

const registration = (linear: number[][], translation: number[]): Registration => ({
  version: 1,
  model: "affine2d",
  crs: null,
  linear,
  translation,
  points: [],
  rms: { fit: null, check: null },
});

// standing: 160 m along a Trace bent twice behind the scene, from 10 m below to 40 m above
const standing = host.add(
  new ImageLayer(
    pattern(160, 50, 0.1),
    registration(
      [
        [1, 0],
        [0, 1],
      ],
      [0, 40],
    ),
    {
      kind: "standing",
      trace: [
        [at(-80, 60, 0)[0], at(-80, 60, 0)[1]],
        [at(0, 85, 0)[0], at(0, 85, 0)[1]],
        [at(80, 60, 0)[0], at(80, 60, 0)[1]],
      ],
    },
    { opacity: 1 },
    host.frame,
  ),
);
standing.object.name = "Image, standing";

// draped: a 50 m terrain in front, left; the Image's pixels are metres
const terrainGrid = (() => {
  const n = 26;
  const vertices = new Float64Array(n * n * 3);
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      const [x, y] = [-110 + 2 * i, -100 + 2 * j];
      vertices.set(at(x, y, terrain(x, y) - 20), (j * n + i) * 3);
    }
  const faces: number[] = [];
  for (let j = 0; j + 1 < n; j++)
    for (let i = 0; i + 1 < n; i++) {
      const k = j * n + i;
      faces.push(k, k + 1, k + n, k + 1, k + n + 1, k + n);
    }
  return { vertices, faces: Uint32Array.from(faces) };
})();
const draped = host.add(
  new ImageLayer(
    pattern(50, 50, 0.6),
    registration(
      [
        [1, 0],
        [0, 1],
      ],
      [at(-110, -50, 0)[0], at(-110, -50, 0)[1]],
    ),
    { kind: "draped", mesh: terrainGrid },
    { opacity: 1 },
    host.frame,
  ),
);
draped.object.name = "Image, draped";

// flat: written as a PNG with a world file, read back in a Worker, laid 45 m down
let flat: ImageLayer | null = null;
const imagesReady = (async () => {
  const sheet = pattern(220, 160, 0.35, true);
  const canvas = new OffscreenCanvas(sheet.width, sheet.height);
  canvas
    .getContext("2d")
    ?.putImageData(new ImageData(new Uint8ClampedArray(sheet.rgba), sheet.width), 0, 0);
  const png = await (await canvas.convertToBlob({ type: "image/png" })).arrayBuffer();
  // its top-left pixel's centre, as a world file gives it
  const [x0, y1] = at(-110, 50, 0);
  const worldFile = ["1", "0", "0", "-1", `${x0 + 0.5}`, `${y1 - 0.5}`].join("\n");
  const worker = startImageWorker();
  try {
    const read = await readImageInWorker(worker, png, { worldFile });
    if (!read.registration) throw new Error("the world file was not read");
    flat = host.add(
      new ImageLayer(
        read.image,
        read.registration,
        { kind: "flat", elevation: PLACE[2] - 45 },
        {
          opacity: 1,
        },
        host.frame,
      ),
    );
    flat.object.name = "Image, flat";
    needsDraw = true;
  } finally {
    worker.terminate();
  }
})();

const lasso = new LassoPath();
scene.add(lasso.object);
/** The root node's positions, kept to lasso them. */
let rootPositions: Float32Array | null = null;

// ---- Controls ---------------------------------------------------------------

let colormap: Colormap = EMBER;
const measuring = new Measuring(line, () => {
  const { legs, total } = measuring.measurement;
  $("status").textContent = `line ${total.toFixed(1)} m in ${legs.length} legs`;
  needsDraw = true;
});

// ---- Editing and flagging the Polygon ---------------------------------------

const editLines = new EditLines(undefined, undefined, host.frame);
editLines.set(null);
scene.add(editLines.object);
let editing: Editing | null = null;
let active: { ring: number; index: number } | null = null;
let dragging = false;
const redrawEdit = () => {
  editLines.set(editing?.shape ?? null, active);
  needsDraw = true;
};
$("edit").addEventListener("click", () => {
  if (editing) {
    if (editing.shape.kind === "polygon") lease = editing.shape;
    editing = null;
    polygons = polygonsOf();
  } else {
    host.remove(polygons);
    polygons.dispose();
    editing = new Editing(lease, redrawEdit);
    $("status").textContent =
      "drag a corner, or an edge for a new one; Delete takes it away, Backspace undoes";
  }
  active = null;
  $("edit").textContent = editing ? "Done editing" : "Edit the polygon";
  $("edit").setAttribute("aria-pressed", String(editing !== null));
  redrawEdit();
});
/** The direction the camera points: what a parallel cut is made along. */
const lookingAlong = (): Vec3 => {
  const d = camera.getWorldDirection(new Vector3());
  return [d.x, d.y, d.z];
};
renderer.domElement.addEventListener("pointerdown", (e) => {
  if (!editing || e.button !== 0) return;
  const cursor: Vec2 = [e.offsetX, e.offsetY];
  const screenOf = (p: Vec3) => host.screenOf(p, camera);
  active = editing.cornerAt(cursor, screenOf);
  if (!active) {
    const edge = editing.edgeAt(host.ray(...cursor, camera), cursor, screenOf);
    if (edge) editing.insert(edge, edge.point);
    active = edge;
  }
  dragging = active !== null;
  controls.enabled = !dragging;
  redrawEdit();
});
renderer.domElement.addEventListener("pointermove", (e) => {
  if (!editing || !active || !dragging) return;
  const shape = editing.shape as Polygon;
  const from = [shape.outline, ...shape.openings][active.ring]?.[active.index];
  const to = from && rayPlane(host.ray(e.offsetX, e.offsetY, camera), from, lookingAlong());
  if (to) editing.move(active, to);
});
window.addEventListener("pointerup", () => {
  if (!dragging) return;
  dragging = false;
  editing?.drop();
  controls.enabled = true;
});

/** Mark the root node's points that are inside the Polygon seen along a direction. */
function flagPoints(direction: Vec3): number {
  if (!rootPositions) return 0;
  const places = Float64Array.from(
    rootPositions,
    (c, i) => c + (host.frame.origin[i % 3] as number),
  );
  const flags = flagInside(places, lease, direction);
  const inside = Uint32Array.from([...flags.keys()].filter((i) => flags[i] === 1));
  cloud.mark("0-0-0-0", inside);
  needsDraw = true;
  $("status").textContent = `${inside.length} points are inside`;
  return inside.length;
}
$("flagDown").addEventListener("click", () => flagPoints([0, 0, -1]));
$("flagCamera").addEventListener("click", () => flagPoints(lookingAlong()));

/** Where the cursor is on the data: a corner, side or middle of a Facet if near one, else the pick itself. */
function placeAt(x: number, y: number): Vec3 | null {
  const ray = host.ray(x, y, camera);
  const near = snap(
    facets.flatMap((f) => [
      { kind: "centre" as const, point: f.centre },
      ...f.outline.flatMap((p, i) =>
        lineSnaps([p, f.outline[(i + 1) % f.outline.length] as Vec3], ray),
      ),
    ]),
    [x, y],
    (p) => host.screenOf(p, camera),
  );
  return near?.point ?? where(host.pickAt(x, y, camera));
}

/** The selftest's second look: by class, blended half way, class 5 dimmed. */
let byClass = false;
const cloudView = () => ({
  ...(byClass
    ? {
        colourBy: "classification" as const,
        blend: 0.5,
        ownColourClass: 1,
        dim: [false, false, false, false, false, true],
      }
    : { colourBy: "elevation" as const }),
  colourRange: [-8, 8] as [number, number],
  filterRange: [Number.NEGATIVE_INFINITY, Number.POSITIVE_INFINITY] as [number, number],
  classMask: [],
  colours: colormap.colors,
  size: 3,
  budget: 60_000,
});

function section(): SectionSpec | null {
  const keep = $<HTMLSelectElement>("keep").value;
  if (keep === "none") return null;
  if (keep === "box-in" || keep === "box-out") {
    const v = Number($<HTMLInputElement>("position").value);
    const box = { min: at(v - 40, -110, -50), max: at(v + 40, 50, 50) };
    return clipBox(box, keep === "box-in" ? "inside" : "outside");
  }
  const g = {
    centre: PLACE,
    azimuth: Number($<HTMLInputElement>("azimuth").value),
    plunge: Number($<HTMLInputElement>("plunge").value),
    step: 10,
  };
  // the slider moves the Section from the middle of the scene
  const moved = atPosition(g, sectionPosition(g) + Number($<HTMLInputElement>("position").value));
  return sectionSpec(moved, keep as "behind" | "front" | "band");
}

function refresh() {
  host.setSection(section());
  blockLayer.apply(blockView(colormap));
  const legend = $("legend");
  legend.replaceChildren(
    buildLegend(document, legendModel({ kind: "continuous", view: blockView(colormap) }), {
      caption: "Value (blocks)",
    }),
  );
  needsDraw = true;
}
$("showBox").addEventListener("input", refresh);
for (const id of ["keep", "azimuth", "plunge", "position"])
  $(id).addEventListener("input", refresh);
$("map").addEventListener("input", () => {
  colormap = maps[$<HTMLSelectElement>("map").value] ?? EMBER;
  refresh();
});
controls.addEventListener("change", () => (needsDraw = true));

function describe(hit: PickHit | null): string {
  if (!hit) return "nothing";
  const t = hit.target;
  if (t.kind === "point")
    return `point ${t.index} of node ${t.node} at ${t.position.map((c) => c.toFixed(1)).join(", ")}`;
  if (t.kind === "element" && hit.layer === frusta) return `camera ${t.index}`;
  if (t.kind === "element" && hit.layer === controlPoints)
    return `control point ${t.index} (arrows ×${ARROWS})`;
  if (t.kind === "element" && hit.layer === facetLayer) {
    const f = facets[t.index];
    return `facet ${t.index}, dip direction ${f?.dipDirection}, dip ${f?.dip}`;
  }
  if (t.kind === "element" && hit.layer === polygons)
    return ["the polygon", "the upright polygon", "the polyline"][t.index] ?? "?";
  if (t.kind === "element")
    return `block ${t.index} at ${(blockLayer.block(t.index)?.centre ?? []).join(", ")}`;
  if (t.kind === "image")
    return `${hit.layer.object.name.toLowerCase()} at pixel ${
      t.pixel ? t.pixel.map((c) => c.toFixed(1)).join(", ") : "?"
    }`;
  return t.kind;
}

function where(hit: PickHit | null): Vec3 | null {
  if (!hit) return null;
  if (hit.target.kind === "point") return hit.target.position;
  if (hit.target.kind === "image") return hit.target.position;
  if (hit.target.kind === "mesh") return hit.target.position;
  if (hit.target.kind === "element" && hit.layer === blockLayer)
    return blockLayer.block(hit.target.index)?.centre ?? null;
  return null;
}

renderer.domElement.addEventListener("click", (e) => {
  if (e.altKey || editing) return;
  const rect = renderer.domElement.getBoundingClientRect();
  const hit = host.pickAt(e.clientX - rect.left, e.clientY - rect.top, camera);
  $("status").textContent = `picked ${describe(hit)}`;
  frusta.apply(
    frustumView(hit?.layer === frusta && hit.target.kind === "element" ? hit.target.index : null),
  );
  controlPoints.apply(
    controlView(
      hit?.layer === controlPoints && hit.target.kind === "element" ? hit.target.index : null,
    ),
  );
  facetLayer.apply(
    facetView(hit?.layer === facetLayer && hit.target.kind === "element" ? hit.target.index : null),
  );
  polygons.apply(
    polygonView(hit?.layer === polygons && hit.target.kind === "element" ? hit.target.index : null),
  );
  needsDraw = true;
  const p = e.shiftKey ? placeAt(e.clientX - rect.left, e.clientY - rect.top) : null;
  if (p) measuring.add(p);
});

window.addEventListener("keydown", (e) => {
  if (editing) {
    if (e.key === "Backspace") editing.undo();
    if (e.key === "Delete" && active) editing.remove(active);
    if (e.key === "Delete" || e.key === "Backspace") active = null;
    redrawEdit();
    return;
  }
  if (e.key === "Escape") measuring.cancel();
  if (e.key === "Backspace") measuring.undo();
});

/** Mark the root node's points inside a loop of screen points. */
function lassoMark(loop: Vec2[]) {
  if (!rootPositions) return 0;
  camera.updateMatrixWorld();
  const vp = camera.projectionMatrix.clone().multiply(camera.matrixWorldInverse).elements;
  const inside = insideLasso(
    rootPositions,
    vp,
    simplifyPath(loop),
    view.clientWidth,
    view.clientHeight,
  );
  cloud.mark("0-0-0-0", inside);
  needsDraw = true;
  return inside.length;
}

let drawing: Vec2[] | null = null;
renderer.domElement.addEventListener("pointerdown", (e) => {
  if (!e.altKey || e.button !== 0) return;
  controls.enabled = false;
  drawing = [[e.offsetX, e.offsetY]];
});
// longitude and latitude under the cursor, a pick at most every 80 ms
const readout = lonLat(utm23s.definition);
let readoutDue = 0;
renderer.domElement.addEventListener("pointermove", (e) => {
  if (drawing || e.buttons !== 0 || e.timeStamp < readoutDue) return;
  readoutDue = e.timeStamp + 80;
  const p = where(host.pickAt(e.offsetX, e.offsetY, camera));
  if (e.shiftKey) measuring.move(placeAt(e.offsetX, e.offsetY));
  const ll = p && readout.toLonLat(p);
  $("lonlat").textContent = ll
    ? `lat ${ll[1].toFixed(6)}°  lon ${ll[0].toFixed(6)}°  ${readout.datum}`
    : "—";
});
renderer.domElement.addEventListener("pointermove", (e) => {
  if (!drawing) return;
  drawing.push([e.offsetX, e.offsetY]);
  lasso.set(drawing, view.clientWidth, view.clientHeight);
  needsDraw = true;
});
renderer.domElement.addEventListener("pointerup", () => {
  if (!drawing) return;
  $("status").textContent = `lasso marked ${lassoMark(drawing)} points`;
  drawing = null;
  controls.enabled = true;
  lasso.set([], 1, 1);
});

function resize() {
  const w = view.clientWidth;
  const h = view.clientHeight;
  renderer.setSize(w, h);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  needsDraw = true;
}
window.addEventListener("resize", resize);

function frame() {
  controls.update();
  if (needsDraw) {
    needsDraw = false;
    cloud.apply(cloudView(), camera, renderer.domElement.clientHeight);
    box.apply({ bounds: $<HTMLInputElement>("showBox").checked ? EVERYTHING : null }, camera);
    writeBox();
    renderer.render(scene, camera);
  }
  requestAnimationFrame(frame);
}

resize();
refresh();
requestAnimationFrame(frame);
$("status").textContent = "ready";

/** The layers as they are, looking north-west and down, as a small picture. */
const picture = () =>
  host.thumbnail({
    width: 240,
    height: 150,
    direction: sectionDirection(330, 25),
    bounds: EVERYTHING,
    without: [box],
  });
$("take").addEventListener("click", () => {
  const p = picture();
  const canvas = $<HTMLCanvasElement>("thumbnail");
  if (p) canvas.getContext("2d")?.putImageData(new ImageData(p.rgba, p.width), 0, 0);
});

// ---- The self-test ------------------------------------------------------------

/** The canvas's pixels as they are after `render`. */
function canvasPixels(render: () => void): Uint8Array {
  const gl = renderer.getContext();
  render();
  const px = new Uint8Array(gl.drawingBufferWidth * gl.drawingBufferHeight * 4);
  gl.readPixels(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight, gl.RGBA, gl.UNSIGNED_BYTE, px);
  return px;
}

/** Whether a part of a layer changes any pixel, with all else in the scene hidden. */
function drawsAlone(layer: Object3D, part: Object3D): boolean {
  const others = [...scene.children.filter((o) => o !== layer), ...layer.children].filter(
    (o) => o !== part && o.visible,
  );
  for (const o of others) o.visible = false;
  const px = canvasPixels(() => renderer.render(scene, camera));
  for (const o of others) o.visible = true;
  for (let i = 4; i < px.length; i += 4)
    if (px[i] !== px[0] || px[i + 1] !== px[1] || px[i + 2] !== px[2]) return true;
  return false;
}

/** What is wrong with a thumbnail: its framing, its empty ground, or its colours against the screen's. */
function thumbnailFailures(): string[] {
  const out: string[] = [];
  const p = picture();
  if (!p) return ["the thumbnail is empty"];
  const alpha = (x: number, y: number) => p.rgba[(y * p.width + x) * 4 + 3] ?? 0;
  const any = (n: number, a: (i: number) => number) =>
    Array.from({ length: n }, (_, i) => a(i)).some((v) => v > 0);
  const columns = Array.from({ length: p.width }, (_, x) => any(p.height, (y) => alpha(x, y)));
  const rows = Array.from({ length: p.height }, (_, y) => any(p.width, (x) => alpha(x, y)));
  // 4% on each side of the way that fills it, to a pixel or two
  const side = Math.min(columns.indexOf(true) / p.width, rows.indexOf(true) / p.height);
  if (Math.abs(side - 0.04) > 0.015) out.push(`the thumbnail's margin is ${side.toFixed(3)}`);
  if (alpha(0, 0) !== 0) out.push("the thumbnail's corner is not empty");

  // a lit Mesh (three.js's material) and a Facet (the kit's shader), each
  // alone, are the same colours as on the screen
  const flat = new OrthographicCamera(-15, 15, 15, -15, 0, 400);
  for (const [layer, middle] of [
    [mesh, at(20, 20, 25)],
    [facetLayer, facets[0]?.centre ?? at(0, 0, 0)],
  ] as const) {
    flat.position.set(...host.toScene([middle[0], middle[1], middle[2] + 200]));
    flat.lookAt(...host.toScene(middle));
    if (layer === facetLayer) facetLayer.apply({ ...facetView(null), opacity: 1 });
    if (layer === mesh) mesh.apply({ colour: "#4aa3df", opacity: 1, mode: "smooth" });
    const others = scene.children.filter(
      (o) => o !== layer.object && o.visible && !(o as { isLight?: boolean }).isLight,
    );
    for (const o of others) o.visible = false;
    const screen = canvasPixels(() => renderer.render(scene, flat));
    for (const o of others) o.visible = true;
    const small = host.thumbnail({
      width: 101,
      height: 101,
      direction: [0, 0, -1],
      bounds: { min: at(-60, -140, -50), max: at(80, 90, 62) },
      without: host.layers.filter((l) => l !== layer),
    });
    const gl = renderer.getContext();
    const mid =
      (Math.floor(gl.drawingBufferHeight / 2) * gl.drawingBufferWidth +
        Math.floor(gl.drawingBufferWidth / 2)) *
      4;
    if (layer === mesh) {
      const c = (50 * 101 + 50) * 4;
      const [a, b] = [screen.slice(mid, mid + 3), small?.rgba.slice(c, c + 3)];
      if (!b || a.some((v, i) => Math.abs(v - (b[i] ?? 0)) > 6))
        out.push(`the thumbnail's Mesh is ${b?.join(",")}, the screen's ${a.join(",")}`);
    } else {
      // Facet 0 as given: [0, 114, 178]
      const px = small?.rgba ?? new Uint8ClampedArray();
      let same = 0;
      for (let i = 0; i < px.length; i += 4)
        if (px[i + 3] === 255 && px[i] === 0 && px[i + 1] === 114 && px[i + 2] === 178) same++;
      if (same === 0) out.push("the thumbnail's Facet is not in the colour it was given");
    }
  }
  if (renderer.getRenderTarget() !== null) out.push("the thumbnail left its target bound");
  return out;
}

/** What is wrong with the Polygons: drawn on a Section's own plane, and their lines picked. */
function polygonFailures(): string[] {
  const out: string[] = [];
  const others = scene.children.filter((o) => o !== polygons.object && o.visible);
  for (const o of others) o.visible = false;
  const drawn = (by: PerspectiveCamera | OrthographicCamera = camera) => {
    const px = canvasPixels(() => renderer.render(scene, by));
    let n = 0;
    for (let i = 4; i < px.length; i += 4)
      if (px[i] !== px[0] || px[i + 1] !== px[1] || px[i + 2] !== px[2]) n++;
    return n;
  };
  const only = new PolygonLayer(
    [upright],
    { colour: [86, 180, 233], fill: 1, highlight: null },
    host.frame,
  );
  host.remove(polygons);
  host.add(only);
  const whole = drawn();
  if (whole === 0) out.push("the upright Polygon draws nothing");
  const g = { centre: PLACE, azimuth: 0, plunge: 0, step: 10 };
  for (const keep of ["behind", "front"] as const) {
    host.setSection(sectionSpec(g, keep));
    const left = drawn();
    if (left < whole * 0.999)
      out.push(`${keep} its own Section, ${left} of ${whole} pixels are left`);
  }
  // but a Section a metre past it takes it away
  host.setSection(sectionSpec({ ...g, centre: at(0, 1, 0) }, "behind"));
  if (drawn() !== 0) out.push("a Section does not clip the upright Polygon");
  host.setSection(null);

  // and by a parallel camera 10 km away that sees 50 m, half a metre is enough
  const middle = upright.outline
    .reduce<Vec3>((s, p) => [s[0] + p[0], s[1] + p[1], s[2] + p[2]], [0, 0, 0])
    .map((v) => v / upright.outline.length) as Vec3;
  const far = new OrthographicCamera(-25, 25, 25, -25, 1, 20_000);
  far.up.set(0, 0, 1);
  far.position.set(...host.toScene([middle[0], middle[1] - 10_000, middle[2]]));
  far.lookAt(...host.toScene(middle));
  const seen = drawn(far);
  if (seen === 0) out.push("a parallel camera sees no upright Polygon");
  for (const keep of ["behind", "front"] as const) {
    host.setSection(sectionSpec(g, keep));
    const left = drawn(far);
    if (left < seen * 0.999)
      out.push(`${keep} its own Section, a parallel camera sees ${left} of ${seen} pixels`);
  }
  host.setSection(sectionSpec({ ...g, centre: at(0, 0.5, 0) }, "behind"));
  const past = drawn(far);
  if (past !== 0) out.push(`a parallel camera sees ${past} pixels past the Section`);
  host.setSection(null);

  // the lines that edit it are whole under any Section, its own above all
  only.object.visible = false;
  const editing = new EditLines(undefined, undefined, host.frame);
  editing.set(upright);
  scene.add(editing.object);
  const lines = drawn();
  if (lines === 0) out.push("the lines that edit a Polygon draw nothing");
  for (const centre of [PLACE, at(0, 1, 0)])
    for (const keep of ["behind", "front"] as const) {
      host.setSection(sectionSpec({ ...g, centre }, keep));
      const left = drawn();
      if (left !== lines)
        out.push(`${keep} a Section, ${left} of ${lines} editing pixels are left`);
    }
  host.setSection(null);
  scene.remove(editing.object);
  editing.dispose();
  only.object.visible = true;

  // outline alone: its line is hit from 2 px away, not from 12, and not inside
  only.apply({ colour: [86, 180, 233], fill: 0, highlight: null });
  const [a, b] = upright.outline.map((p) => host.screenOf(p, camera)) as [Vec2, Vec2];
  const run = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const off = (px: number) =>
    host.pickAt(
      (a[0] + b[0]) / 2 - ((b[1] - a[1]) / run) * px,
      (a[1] + b[1]) / 2 + ((b[0] - a[0]) / run) * px,
      camera,
    );
  const hits = [-12, -2, 0, 2, 12].map((px) => (off(px) ? 1 : 0)).join("");
  if (hits !== "01110") out.push(`picks across a Polygon's line gave ${hits}`);
  host.remove(only);
  only.dispose();
  host.add(polygons);
  for (const o of others) o.visible = true;
  return out;
}

/**
 * What a headless browser can check of the shaders: the programs linked with
 * no error logged, and a grid of picks found a block, a point and the mesh,
 * each as the layer that drew it, and nothing under a section that clips it.
 * `ok` is false when anything was logged, or when the page drew nothing it
 * should have (`failures` says what): a paused render loop, in a hidden tab
 * say, leaves every sweep empty, and that must not pass.
 */
async function selftest() {
  await imagesReady;
  await new Promise((r) => setTimeout(r, 1500));
  needsDraw = true;
  await new Promise((r) => setTimeout(r, 300));
  const kinds = new Map<string, number>();
  /** The layers the last sweep hit, by name. */
  const layers = new Set<string>();
  /** Mesh hits, and how many of them gave a World position and a longitude and latitude. */
  const meshHits = { all: 0, placed: 0 };
  const sweep = () => {
    kinds.clear();
    layers.clear();
    meshHits.all = 0;
    meshHits.placed = 0;
    const w = renderer.domElement.clientWidth;
    const h = renderer.domElement.clientHeight;
    for (let y = 4; y < h; y += Math.max(4, Math.floor(h / 28))) {
      for (let x = 4; x < w; x += Math.max(4, Math.floor(w / 42))) {
        const hit = host.pickAt(x, y, camera);
        const k = hit ? hit.target.kind : "none";
        kinds.set(k, (kinds.get(k) ?? 0) + 1);
        if (hit) layers.add(hit.layer.object.name);
        if (hit?.target.kind === "mesh") {
          meshHits.all += 1;
          const p = hit.target.position;
          if (p && readout.toLonLat(p)) meshHits.placed += 1;
        }
      }
    }
    return Object.fromEntries(kinds);
  };
  const open = sweep();
  const openLayers = [...layers];
  const openMesh = { ...meshHits };
  // keep only what lies behind a plane through the middle, and sweep again
  $<HTMLSelectElement>("keep").value = "box-in";
  refresh();
  const boxed = sweep();
  // and with the box cut out instead: only what lies outside it stays
  $<HTMLSelectElement>("keep").value = "box-out";
  refresh();
  const cutOut = sweep();
  $<HTMLSelectElement>("keep").value = "none";
  refresh();
  // the second look, a lasso round the middle and a highlighted camera, drawn once
  byClass = true;
  const w = view.clientWidth;
  const h = view.clientHeight;
  const loop: Vec2[] = [
    [w * 0.3, h * 0.3],
    [w * 0.7, h * 0.3],
    [w * 0.7, h * 0.7],
    [w * 0.3, h * 0.7],
  ];
  lasso.set(loop, w, h);
  const marked = lassoMark(loop);
  frusta.apply(frustumView(3));
  needsDraw = true;
  await new Promise((r) => setTimeout(r, 300));
  const cameras = sweep().element ?? 0;
  // the box: drawn over the clear colour, and valued on its three axes
  const failures: string[] = [];
  if (new Set(box.values.map((v) => v.axis)).size !== 3)
    failures.push("the Coordinate box has no value on some axis");
  if (box.object.children.some((o) => !drawsAlone(box.object, o)))
    failures.push("a part of the Coordinate box draws nothing");
  failures.push(...thumbnailFailures());
  failures.push(...polygonFailures());
  if (flagPoints([0, 0, -1]) === 0) failures.push("the Polygon has no point below it");
  editLines.set(lease, { ring: 0, index: 0 });
  if (editLines.object.children.some((o) => !drawsAlone(editLines.object, o)))
    failures.push("a part of the editing lines draws nothing");
  editLines.set(null);
  const gl = renderer.getContext();
  const programs = renderer.info.programs?.length ?? 0;
  const glError = gl.getError();
  const named = [cloud, mesh, blockLayer, frusta, facetLayer, polygons, standing, draped, flat];
  if (!flat) failures.push("the flat Image was not read");
  for (const name of named.flatMap((l) => (l ? [l.object.name] : [])))
    if (!openLayers.includes(name)) failures.push(`the open sweep hit no ${name}`);
  if (cloud.resident === 0) failures.push("no Point Cloud node is resident");
  // the ray may graze an edge the id pass saw, but most Mesh hits must have a place
  if (openMesh.placed < openMesh.all * 0.9)
    failures.push(
      `only ${openMesh.placed} of ${openMesh.all} Mesh hits gave a longitude and latitude`,
    );
  if (marked === 0) failures.push("the lasso marked no point");
  if (cameras === 0) failures.push("the second look hit nothing");
  if (programs === 0) failures.push("no program linked");
  if (glError !== 0) failures.push(`GL error ${glError}`);
  $("result").textContent = JSON.stringify({
    ok: errors.length === 0 && failures.length === 0,
    failures,
    errors,
    programs,
    open,
    boxed,
    cutOut,
    resident: cloud.resident,
    marked,
    cameras,
    glError,
  });
  document.body.dataset.done = "1";
}
if (new URLSearchParams(location.search).has("selftest"))
  selftest().catch((e: unknown) => {
    // said at once, rather than waited for until the test gives up
    $("result").textContent = JSON.stringify({ ok: false, failures: [String(e)], errors });
    document.body.dataset.done = "1";
  });
