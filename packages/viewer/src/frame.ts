// World coordinates and Scene coordinates (ADR 0002). Layers take and report
// World coordinates, in double precision; the GPU is given single-precision
// Scene coordinates: World less the Scene origin. A float32 is exact to about
// 2⁻²³ of its distance from the origin — 1 mm at 10 km, 1 cm at 100 km — so
// the origin is chosen near the data, once, and never moved.
//
// A layer gets the origin, with the pick ids, from its host's `frame` when it
// is made, and does the subtraction itself; the app never does.

import { NO_PICK_IDS, type PickIds } from "./picking";
import type { Bounds, SectionPlane, Vec3 } from "./types";
import { dot } from "./vec";

/** What a layer is made with: ids unique among its host's layers, and the host's Scene origin. */
export interface SceneFrame {
  readonly ids: PickIds;
  /** World coordinates of the Scene origin. */
  readonly origin: Vec3;
}

/** A layer made without a host: the origin at World zero, ids that name nothing. */
export const NO_FRAME: SceneFrame = { ids: NO_PICK_IDS, origin: [0, 0, 0] };

/**
 * xyz triples, World coordinates, as Scene coordinates for the GPU: the
 * subtraction in double precision, then rounded once to single.
 */
export function toScene(world: ArrayLike<number>, origin: Vec3): Float32Array {
  const out = new Float32Array(world.length - (world.length % 3));
  const [x0, y0, z0] = origin;
  for (let i = 0; i < out.length; i += 3) {
    out[i] = (world[i] ?? 0) - x0;
    out[i + 1] = (world[i + 1] ?? 0) - y0;
    out[i + 2] = (world[i + 2] ?? 0) - z0;
  }
  return out;
}

/** One point, World to Scene coordinates. */
export const pointToScene = (p: Vec3, origin: Vec3): Vec3 => [
  p[0] - origin[0],
  p[1] - origin[1],
  p[2] - origin[2],
];

/** One point, Scene to World coordinates. */
export const pointToWorld = (p: Vec3, origin: Vec3): Vec3 => [
  p[0] + origin[0],
  p[1] + origin[1],
  p[2] + origin[2],
];

/** A box, World to Scene coordinates. */
export const boundsToScene = (b: Bounds, origin: Vec3): Bounds => ({
  min: pointToScene(b.min, origin),
  max: pointToScene(b.max, origin),
});

/**
 * A plane, World to Scene coordinates. Its normal is the same; n·p + d = 0
 * for p in World is n·(s + o) + d = 0 for s = p − o, so d gains n·o.
 */
export const planeToScene = (plane: SectionPlane, origin: Vec3): SectionPlane => ({
  normal: plane.normal,
  distance: plane.distance + dot(plane.normal, origin),
});

/** The median of a list of numbers, or null when it is empty. */
function median(values: number[]): number | null {
  const v = [...values].sort((a, b) => a - b);
  if (v.length === 0) return null;
  const m = v.length >> 1;
  return v.length % 2 ? (v[m] as number) : ((v[m - 1] as number) + (v[m] as number)) / 2;
}

/**
 * A Scene origin for data at these xyz triples, World coordinates: the
 * median x and y rounded down to the kilometre, and z = 0, so elevations
 * read as they are in Scene coordinates. The median ignores a few stray far
 * points; a kilometre grid keeps the origin a round number. Assumes metres.
 * No finite point: World zero.
 */
export function chooseOrigin(world: ArrayLike<number>): Vec3 {
  const xs: number[] = [];
  const ys: number[] = [];
  for (let i = 0; i + 2 < world.length; i += 3) {
    const [x, y] = [world[i] ?? Number.NaN, world[i + 1] ?? Number.NaN];
    // a point counts only where both are known
    if (Number.isFinite(x) && Number.isFinite(y)) {
      xs.push(x);
      ys.push(y);
    }
  }
  const x = median(xs);
  const y = median(ys);
  if (x === null || y === null) return [0, 0, 0];
  return [Math.floor(x / 1000) * 1000, Math.floor(y / 1000) * 1000, 0];
}
