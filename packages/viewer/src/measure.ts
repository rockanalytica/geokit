// Measuring along a polyline of picked points: each leg's length and
// direction, in the conventions of `direction.ts` (Z up, Y north, azimuth
// clockwise from north, plunge below the horizontal, down positive), and the
// total length. Pure maths, plus a small three.js object that draws the line,
// and the steps of taking one with a pointer.

import {
  BufferGeometry,
  Float32BufferAttribute,
  Group,
  Line,
  LineBasicMaterial,
  Points,
  PointsMaterial,
} from "three";
import { directionAngles } from "./direction";
import { NO_FRAME, type SceneFrame, toScene } from "./frame";
import type { Vec3 } from "./types";
import { length, sub } from "./vec";

export interface Leg {
  from: Vec3;
  to: Vec3;
  length: number;
  /** Degrees clockwise from north, 0–360; 0 for a leg of no length or a vertical one. */
  azimuth: number;
  /** Degrees below the horizontal, −90 (straight up) to 90 (straight down); 0 for no length. */
  plunge: number;
  /** How far along the line this leg ends: the running total. */
  along: number;
}

export interface Measurement {
  legs: Leg[];
  /** The length of the whole line. */
  total: number;
}

/** Each leg of the line through `points` in order, and the total. Fewer than two points: no legs, 0. */
export function measure(points: readonly Vec3[]): Measurement {
  const legs: Leg[] = [];
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    const from = points[i - 1] as Vec3;
    const to = points[i] as Vec3;
    const d = sub(to, from);
    const len = length(d);
    total += len;
    const { azimuth, plunge } = len > 0 ? directionAngles(d) : { azimuth: 0, plunge: 0 };
    legs.push({ from, to, length: len, azimuth, plunge, along: total });
  }
  return { legs, total };
}

/**
 * The vertex nearest to `p` among xyz triples interleaved in `vertices`,
 * within `maxDistance` if one is given; null if none is. A straight scan:
 * for a mesh of millions, snap on a decimated copy or a pick's own node.
 *
 * `vertices` and `p` must be in the same space: normally World coordinates,
 * the app's own vertices and a pick's position. Not a layer's GPU buffers,
 * which are Scene coordinates.
 */
export function nearestVertex(
  vertices: ArrayLike<number>,
  p: Vec3,
  maxDistance = Number.POSITIVE_INFINITY,
): { index: number; position: Vec3; distance: number } | null {
  let best = -1;
  let bestSq = maxDistance * maxDistance;
  for (let i = 0; i + 2 < vertices.length; i += 3) {
    const dx = (vertices[i] ?? 0) - p[0];
    const dy = (vertices[i + 1] ?? 0) - p[1];
    const dz = (vertices[i + 2] ?? 0) - p[2];
    const sq = dx * dx + dy * dy + dz * dz;
    if (sq <= bestSq) {
      bestSq = sq;
      best = i / 3;
    }
  }
  if (best < 0) return null;
  const i = best * 3;
  return {
    index: best,
    position: [vertices[i] ?? 0, vertices[i + 1] ?? 0, vertices[i + 2] ?? 0],
    distance: Math.sqrt(bestSq),
  };
}

/** The line drawn: segments between the points and a dot at each, over everything else. */
export class MeasureLine {
  readonly object = new Group();
  private readonly line = new Line(
    new BufferGeometry(),
    new LineBasicMaterial({ depthTest: false }),
  );
  private readonly dots = new Points(
    new BufferGeometry(),
    new PointsMaterial({ size: 6, sizeAttenuation: false, depthTest: false }),
  );

  private readonly origin: Vec3;

  /** `frame` is the host's: the line is drawn in its Scene coordinates. */
  constructor(colour = "#ffd400", frame: SceneFrame = NO_FRAME) {
    this.origin = frame.origin;
    this.object.name = "Measurement";
    for (const o of [this.line, this.dots]) {
      o.frustumCulled = false;
      o.renderOrder = 999;
    }
    this.object.add(this.line, this.dots);
    this.setColour(colour);
  }

  setColour(colour: string) {
    (this.line.material as LineBasicMaterial).color.set(colour);
    (this.dots.material as PointsMaterial).color.set(colour);
  }

  /** Draw the line through these points, World coordinates; none draws nothing. */
  set(points: readonly Vec3[]) {
    const xyz = toScene(points.flat(), this.origin);
    for (const o of [this.line, this.dots]) {
      o.geometry.dispose();
      o.geometry = new BufferGeometry();
      o.geometry.setAttribute("position", new Float32BufferAttribute(xyz, 3));
    }
    this.object.visible = points.length > 0;
  }

  dispose() {
    for (const o of [this.line, this.dots]) {
      o.geometry.dispose();
      (o.material as LineBasicMaterial | PointsMaterial).dispose();
    }
  }
}

/**
 * Taking a Measurement with a pointer, whatever the app's mouse and keys: the
 * app says where the pointer is (`move`), and when a point is added, taken
 * back, or the whole given up. Points are World coordinates, as a pick or a
 * snap gives them.
 */
export class Measuring {
  private readonly placed: Vec3[] = [];
  private pointer: Vec3 | null = null;
  private finished = false;

  /**
   * `line` is what draws the points: a MeasureLine, or anything that can, such
   * as `EditLines` for the corners of a new Polygon. `onChange` is called after
   * every change, to redraw and to write the numbers.
   */
  constructor(
    private readonly line: { set(points: readonly Vec3[]): void },
    private readonly onChange: () => void = () => undefined,
  ) {}

  /** The points added so far. */
  get points(): readonly Vec3[] {
    return this.placed;
  }

  /** The line as drawn: through the points added, then to where the pointer is. */
  get measurement(): Measurement {
    return measure(this.shown());
  }

  /** The pointer is over `p`, or over nothing (null): a leg to it is shown, not added. A finished line has none. */
  move(p: Vec3 | null) {
    if (this.finished || same(p, this.pointer)) return;
    this.pointer = p;
    // before the first point there is no leg to show
    if (this.placed.length > 0) this.changed();
  }

  /** Add a point: to a new line, once the last is finished. One where the last is adds nothing, as a double click's second would. */
  add(p: Vec3) {
    if (this.finished) this.placed.length = 0;
    this.finished = false;
    this.pointer = null;
    if (!same(p, this.placed.at(-1) ?? null)) this.placed.push(p);
    this.changed();
  }

  /** Take the last point back; a finished line is then gone on with. */
  undo() {
    this.finished = false;
    if (this.placed.pop()) this.changed();
  }

  /** The Measurement through the points added, without the pointer; the line drawn stays until `cancel` or the next `add`. */
  finish(): Measurement {
    this.finished = true;
    this.pointer = null;
    this.changed();
    return measure(this.placed);
  }

  /** Give it up, or put away a finished one: no points, nothing drawn. */
  cancel() {
    this.finished = false;
    this.placed.length = 0;
    this.pointer = null;
    this.changed();
  }

  private shown(): Vec3[] {
    return this.pointer && this.placed.length > 0 ? [...this.placed, this.pointer] : this.placed;
  }

  private changed() {
    this.line.set(this.shown());
    this.onChange();
  }
}

const same = (a: Vec3 | null, b: Vec3 | null) =>
  a === b || (a !== null && b !== null && a.every((v, i) => v === b[i]));
