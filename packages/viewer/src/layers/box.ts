// A Coordinate box: a box round what a Viewport shows, only the edges of its
// far faces drawn, so none crosses in front of the data, ticked in World
// coordinates along the three edges nearest the eye, with lines at those
// values across its far faces. Which faces are far, and which edges near,
// follows from where the camera looks, frame by frame. The values are for the
// app to write over the picture, in its own font and its reader's number
// format, at the places given here.

import {
  BufferGeometry,
  type Camera,
  Float32BufferAttribute,
  Group,
  LineSegments,
  type OrthographicCamera,
  ShaderMaterial,
  Vector3,
} from "three";
import { NO_FRAME, pointToWorld, type SceneFrame, toScene } from "../frame";
import type { Layer } from "../host";
import type { Bounds, Vec3 } from "../types";
import { sub, unit } from "../vec";

/** One value to write beside the box. */
export interface BoxValue {
  /** Where, World coordinates: just outside the box, beyond its tick. */
  at: Vec3;
  /** The axis it is read along: x, y or z. */
  axis: 0 | 1 | 2;
  value: number;
  /** How many decimals tell it from the next. */
  decimals: number;
}

/** The box as lines, World coordinates: xyz, two points to a line. */
export interface CoordinateBoxDrawing {
  /** The far faces' edges, and the ticks. */
  edges: number[];
  /** The lines across the far faces. */
  lines: number[];
  values: BoxValue[];
}

export interface CoordinateBoxView {
  /** What to draw the box round, World coordinates: normally what the Section keeps. Null draws none. */
  bounds: Bounds | null;
  /** [r, g, b] 0–255; absent: a grey that shows on light and dark. */
  colour?: [number, number, number];
}

/** Round values from `lo` to `hi`, three to six of them. */
function roundValues(lo: number, hi: number): { value: number; decimals: number }[] {
  const x = (hi - lo) / 3;
  if (!(x > 0) || !Number.isFinite(x)) return [];
  const p = 10 ** Math.floor(Math.log10(x));
  const f = x / p;
  const step = (f >= 5 ? 5 : f >= 2 ? 2 : 1) * p;
  const decimals = step >= 1 ? 0 : Math.ceil(-Math.log10(step));
  const out: { value: number; decimals: number }[] = [];
  // counted in steps, not added up: thousands of metres from zero, a sum of steps drifts
  for (let i = Math.ceil(lo / step - 1e-9); i * step <= hi + step * 1e-9; i++)
    out.push({ value: i * step + 0, decimals });
  return out;
}

/** A direction this close to an axis looks along it: nothing is written along that axis. */
const ALONG = 0.999;
/** A face this close to edge-on is neither near nor far. */
const EDGE_ON = 1e-3;

/**
 * The box round `bounds` as seen from `toEye` (unit, from the box toward the
 * eye), the picture's right being `right`.
 */
export function coordinateBox(
  { min, max }: Bounds,
  toEye: Vec3,
  right: Vec3,
): CoordinateBoxDrawing {
  const edges: number[] = [];
  const lines: number[] = [];
  const values: BoxValue[] = [];
  const bound = (k: number, high: boolean) => (high ? max[k] : min[k]) as number;
  const point = (k: 0 | 1 | 2, v: number, j: number, vj: number, i: number, vi: number): Vec3 => {
    const p: Vec3 = [0, 0, 0];
    p[k] = v;
    p[j] = vj;
    p[i] = vi;
    return p;
  };
  const segment = (to: number[], a: Vec3, b: Vec3) => to.push(...a, ...b);
  // whether the face at one side of an axis is away from the eye, or seen edge-on
  const behind = (k: number, high: boolean) => {
    const e = toEye[k] ?? 0;
    return Math.abs(e) <= EDGE_ON || (high ? e < 0 : e > 0);
  };
  // the edges of the far faces: one between two faces turned toward the eye
  // lies in front of what the box holds, and is left out
  for (const k of [0, 1, 2] as const) {
    const [j, i] = [0, 1, 2].filter((x) => x !== k) as [number, number];
    for (const hj of [false, true])
      for (const hi of [false, true])
        if (behind(j, hj) || behind(i, hi))
          segment(
            edges,
            point(k, min[k], j, bound(j, hj), i, bound(i, hi)),
            point(k, max[k], j, bound(j, hj), i, bound(i, hi)),
          );
  }
  const ticks = ([0, 1, 2] as const).map((k) => roundValues(min[k], max[k]));
  // the far faces: for each axis the eye is off to one side of, the face on the other
  for (const k of [0, 1, 2] as const) {
    const e = toEye[k];
    if (Math.abs(e) < EDGE_ON) continue;
    const c = e > 0 ? min[k] : max[k];
    const [j, i] = [0, 1, 2].filter((x) => x !== k) as [0 | 1 | 2, 0 | 1 | 2];
    for (const { value } of ticks[j] ?? [])
      segment(lines, point(k, c, j, value, i, min[i]), point(k, c, j, value, i, max[i]));
    for (const { value } of ticks[i] ?? [])
      segment(lines, point(k, c, i, value, j, min[j]), point(k, c, i, value, j, max[j]));
  }
  const tick = Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]) * 0.015;
  // a horizontal axis along the far one of floor and roof (the floor, seen
  // from above), on the side toward the eye: an edge of a far face, so drawn
  const level = toEye[2] >= 0 ? min[2] : max[2];
  for (const k of [0, 1] as const) {
    if (Math.abs(toEye[k]) > ALONG) continue;
    const j = k === 0 ? 1 : 0;
    const toward = toEye[j] >= 0;
    const cj = bound(j, toward);
    const out = toward ? 1 : -1;
    for (const { value, decimals } of ticks[k] ?? []) {
      segment(
        edges,
        point(k, value, j, cj, 2, level),
        point(k, value, j, cj + out * tick, 2, level),
      );
      const at = point(k, value, j, cj + out * tick * 3, 2, level);
      values.push({ at, axis: k, value, decimals });
    }
  }
  // the vertical axis on a silhouette edge, the leftmost on the picture
  if (Math.abs(toEye[2]) <= ALONG) {
    let best: { x: number; y: number; left: number } | null = null;
    for (const hx of [false, true])
      for (const hy of [false, true]) {
        const frontX = hx ? toEye[0] > EDGE_ON : toEye[0] < -EDGE_ON;
        const frontY = hy ? toEye[1] > EDGE_ON : toEye[1] < -EDGE_ON;
        const x = bound(0, hx);
        const y = bound(1, hy);
        const left = x * right[0] + y * right[1];
        if (frontX !== frontY && (!best || left < best.left)) best = { x, y, left };
      }
    if (best) {
      // outward: away from the picture's middle, to the left
      const n = Math.hypot(right[0], right[1]) || 1;
      const [ox, oy] = [-right[0] / n, -right[1] / n];
      for (const { value, decimals } of ticks[2] ?? []) {
        segment(edges, [best.x, best.y, value], [best.x + ox * tick, best.y + oy * tick, value]);
        const at: Vec3 = [best.x + ox * tick * 3, best.y + oy * tick * 3, value];
        values.push({ at, axis: 2, value, decimals });
      }
    }
  }
  return { edges, lines, values };
}

// Its own shader, with no clipping in it: the box is drawn round what a
// Section keeps, so the Section's planes run along its faces and would cut
// its edges and ticks away.
const material = (opacity: number, colour: Vector3) =>
  new ShaderMaterial({
    vertexShader:
      "void main() { gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
    fragmentShader:
      "uniform vec3 uColour; uniform float uOpacity; void main() { gl_FragColor = vec4(uColour, uOpacity); }",
    uniforms: { uColour: { value: colour }, uOpacity: { value: opacity } },
    transparent: opacity < 1,
    depthWrite: opacity >= 1,
  });

export class CoordinateBoxLayer implements Layer<CoordinateBoxView> {
  readonly object = new Group();
  private readonly colour = new Vector3();
  private readonly edges = new LineSegments(new BufferGeometry(), material(1, this.colour));
  private readonly lines = new LineSegments(new BufferGeometry(), material(0.35, this.colour));
  private drawn = "";
  private written: readonly BoxValue[] = [];

  constructor(readonly frame: SceneFrame = NO_FRAME) {
    this.object.name = "Coordinate box";
    this.object.add(this.lines, this.edges);
    this.object.visible = false;
    for (const o of [this.lines, this.edges]) o.frustumCulled = false;
  }

  /** The values to write beside the box as last applied; none when it is not drawn. */
  get values(): readonly BoxValue[] {
    return this.written;
  }

  /** Draw the box as this camera sees it: again whenever the camera moves. */
  apply(view: CoordinateBoxView, camera: Camera) {
    const b = view.bounds;
    this.object.visible = b !== null;
    if (!b) {
      this.written = [];
      return;
    }
    const [r, g, bl] = view.colour ?? [138, 138, 148];
    this.colour.set(r / 255, g / 255, bl / 255);

    camera.updateMatrixWorld();
    const right = new Vector3().setFromMatrixColumn(camera.matrixWorld, 0).toArray() as Vec3;
    const back = new Vector3().setFromMatrixColumn(camera.matrixWorld, 2).toArray() as Vec3;
    const eye = new Vector3().setFromMatrixPosition(camera.matrixWorld).toArray() as Vec3;
    const middle: Vec3 = [
      (b.min[0] + b.max[0]) / 2,
      (b.min[1] + b.max[1]) / 2,
      (b.min[2] + b.max[2]) / 2,
    ];
    // a parallel camera sees every place from one direction, wherever it stands
    const toEye = (camera as OrthographicCamera).isOrthographicCamera
      ? back
      : sub(pointToWorld(eye, this.frame.origin), middle);
    const d = coordinateBox(b, unit(toEye), unit(right));
    this.written = d.values;
    const key = `${d.edges.join(",")}|${d.lines.join(",")}`;
    if (key === this.drawn) return;
    this.drawn = key;
    for (const [part, points] of [
      [this.edges, d.edges],
      [this.lines, d.lines],
    ] as const) {
      // a new geometry, the old one's buffers let go: how many lines there are changes
      part.geometry.dispose();
      part.geometry = new BufferGeometry();
      part.geometry.setAttribute(
        "position",
        new Float32BufferAttribute(toScene(points, this.frame.origin), 3),
      );
    }
  }

  dispose() {
    for (const o of [this.lines, this.edges]) {
      o.geometry.dispose();
      o.material.dispose();
    }
  }
}
