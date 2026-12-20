// Control points and their residuals: each point drawn where it should be
// (its World coordinates), and an arrow from where its Registration puts it
// to there. Residuals are often millimetres in a scene of hundreds of
// metres, so the arrows are lengthened by `exaggeration`; the app shows that
// factor beside the layer, since an arrow alone cannot say it.
//
// What a point is used for is shown by its shape, never colour alone: a
// control point is a disc, a check point a square, a Link point a diamond,
// and a control point a robust fit rejected a ring. All points are one point
// set and all arrows one line set: two draw calls however many there are.
//
// Picking is by point: the id pass draws each point large, and its arrow, in
// that point's id, and `resolvePick` gives `{kind: "element", index}`.

import {
  BufferGeometry,
  Float32BufferAttribute,
  Group,
  LineSegments,
  type Material,
  type Plane,
  Points,
  ShaderMaterial,
} from "three";
import { NO_FRAME, pointToScene, type SceneFrame } from "../frame";
import {
  applyClip,
  CLIP_FRAG,
  CLIP_FRAG_PARS,
  CLIP_VERT,
  CLIP_VERT_PARS,
  type Pickable,
  type PickIds,
  type PickPass,
  type PickTarget,
  pickMaterial,
} from "../picking";
import { Problem } from "../problem";
import type { Registration, RegistrationUse } from "../registration";
import type { Vec3 } from "../types";

type Rgb = [number, number, number];

/** One point as the layer draws it. */
export interface PlacedPoint {
  id: string;
  use: RegistrationUse;
  /** A control point a robust fit left out: drawn as a ring. */
  rejected?: boolean;
  /** Where it should be, World coordinates. */
  world: Vec3;
  /** Where its Registration puts it less `world`. */
  residual: Vec3;
}

/** How the points are drawn. */
export interface ControlPointView {
  /** How many times longer than the residual each arrow is drawn. */
  exaggeration: number;
  /** The point drawn highlighted, or null. */
  highlight: number | null;
  /** Colour of each use, [r, g, b] 0–255; absent: blue, orange, green (Okabe–Ito). */
  colours?: Partial<Record<RegistrationUse, Rgb>>;
  /** [r, g, b] 0–255; absent: cyan. */
  highlightColour?: Rgb;
  /** Point size, px; the highlighted one is twice this. Absent: 10. */
  dotSize?: number;
}

/** The shape each point is drawn in, by `shapeOf`. */
export const SHAPE = { disc: 0, square: 1, diamond: 2, ring: 3 } as const;
/** Line vertices per point: the shaft and the two strokes of the head. */
export const ARROW_VERTICES = 6;

const COLOURS: Record<RegistrationUse, Rgb> = {
  control: [0, 114, 178],
  check: [230, 159, 0],
  link: [0, 158, 115],
};
const HIGHLIGHT: Rgb = [0, 229, 255];
const PICK_DOT_PX = 18;
/** The head's length, as a share of the arrow's. */
const HEAD = 0.25;

/** The shape a point is drawn in. */
export function shapeOf(p: Pick<PlacedPoint, "use" | "rejected">): number {
  if (p.use === "check") return SHAPE.square;
  if (p.use === "link") return SHAPE.diamond;
  return p.rejected ? SHAPE.ring : SHAPE.disc;
}

/**
 * A Registration's points, ready to draw. A 2D model's points are given
 * height `z`, and their residuals none.
 */
export function placedPoints(r: Registration, z = 0): PlacedPoint[] {
  const three = (v: number[]): Vec3 => [v[0] ?? 0, v[1] ?? 0, v.length > 2 ? (v[2] ?? 0) : z];
  return r.points.map((p) => ({
    id: p.id,
    use: p.use,
    rejected: p.rejected,
    world: three(p.world),
    residual: p.residual ? [p.residual[0] ?? 0, p.residual[1] ?? 0, p.residual[2] ?? 0] : [0, 0, 0],
  }));
}

/**
 * The arrow of one point: 3 segments, 6 xyz vertices, from `world` +
 * exaggeration × residual to `world`, Scene coordinates about `origin`. The
 * head lies in the vertical plane of the arrow, or for a vertical arrow the
 * plane holding x, so it shows from above and from the side.
 */
export function arrowLines(p: PlacedPoint, exaggeration: number, origin: Vec3 = [0, 0, 0]) {
  const head = pointToScene(p.world, origin);
  const d: Vec3 = [
    -p.residual[0] * exaggeration,
    -p.residual[1] * exaggeration,
    -p.residual[2] * exaggeration,
  ];
  const tail: Vec3 = [head[0] - d[0], head[1] - d[1], head[2] - d[2]];
  const length = Math.hypot(...d);
  const out = new Float32Array(ARROW_VERTICES * 3);
  out.set(tail, 0);
  out.set(head, 3);
  if (length === 0) {
    for (let v = 2; v < ARROW_VERTICES; v++) out.set(head, v * 3);
    return out;
  }
  const u: Vec3 = [d[0] / length, d[1] / length, d[2] / length];
  // across the arrow: u × z, or u × x when the arrow is upright
  let across: Vec3 = [u[1], -u[0], 0];
  if (Math.hypot(...across) < 1e-6) across = [0, u[2], -u[1]];
  const a = Math.hypot(...across);
  const h = HEAD * length;
  for (const [k, side] of [
    [2, 1],
    [4, -1],
  ] as const) {
    out.set(head, k * 3);
    const barb = (i: 0 | 1 | 2) => head[i] - h * u[i] + side * 0.5 * h * (across[i] / a);
    out.set([barb(0), barb(1), barb(2)], (k + 1) * 3);
  }
  return out;
}

const VERT = /* glsl */ `
  attribute vec3 colour;
  attribute float aBig;
  attribute float aShape;
  uniform float uDot;
  varying vec3 vColour;
  varying float vShape;
  ${CLIP_VERT_PARS}
  void main() {
    vColour = colour;
    vShape = aShape;
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = uDot * (1.0 + aBig);
    gl_Position = projectionMatrix * mvPosition;
    ${CLIP_VERT}
  }
`;

// Shapes: 0 disc, 1 square, 2 diamond, 3 ring (SHAPE)
const FRAG = /* glsl */ `
  precision highp float;
  uniform int uPoints;
  varying vec3 vColour;
  varying float vShape;
  ${CLIP_FRAG_PARS}
  void main() {
    ${CLIP_FRAG}
    if (uPoints == 1) {
      vec2 c = gl_PointCoord - 0.5;
      float r = length(c);
      int s = int(vShape + 0.5);
      if (s == 0 && r > 0.5) discard;
      if (s == 2 && abs(c.x) + abs(c.y) > 0.5) discard;
      if (s == 3 && (r > 0.5 || r < 0.3)) discard;
    }
    gl_FragColor = vec4(vColour, 1.0);
  }
`;

const PICK_HEAD = /* glsl */ `
  attribute float aIndex;
  uniform float uBase;
  uniform float uPickDot;
  flat varying float vId;
`;
const PICK_MAIN = /* glsl */ `
  vId = uBase + aIndex;
  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  gl_PointSize = uPickDot;
  gl_Position = projectionMatrix * mvPosition;
`;

export class ControlPointLayer implements Pickable {
  readonly object = new Group();
  readonly count: number;
  private readonly lines: LineSegments;
  private readonly dots: Points;
  private readonly lineMaterial: ShaderMaterial;
  private readonly dotMaterial: ShaderMaterial;
  private readonly idMaterial: ShaderMaterial;
  private readonly base: number;
  private exaggeration = Number.NaN;
  private readonly pickIds: PickIds;

  constructor(
    private readonly points: readonly PlacedPoint[],
    view: ControlPointView,
    readonly frame: SceneFrame = NO_FRAME,
  ) {
    this.pickIds = frame.ids;
    for (const [i, p] of points.entries())
      if (![...p.world, ...p.residual].every(Number.isFinite))
        throw new Problem("control.bad_point", `control point ${i} is not finite`, { index: i });
    this.count = points.length;
    this.object.name = "Control points";
    const n = this.count;

    const lg = new BufferGeometry();
    lg.setAttribute("position", new Float32BufferAttribute(new Float32Array(n * 18), 3));
    lg.setAttribute("colour", new Float32BufferAttribute(new Float32Array(n * 18), 3));
    lg.setAttribute("aBig", new Float32BufferAttribute(new Float32Array(n * 6), 1));
    lg.setAttribute("aShape", new Float32BufferAttribute(new Float32Array(n * 6), 1));
    const li = new Float32Array(n * ARROW_VERTICES);
    for (let i = 0; i < n; i++) li.fill(i, i * ARROW_VERTICES, (i + 1) * ARROW_VERTICES);
    lg.setAttribute("aIndex", new Float32BufferAttribute(li, 1));

    const dg = new BufferGeometry();
    const at = new Float32Array(n * 3);
    for (const [i, p] of points.entries()) at.set(pointToScene(p.world, frame.origin), i * 3);
    dg.setAttribute("position", new Float32BufferAttribute(at, 3));
    dg.setAttribute("colour", new Float32BufferAttribute(new Float32Array(n * 3), 3));
    dg.setAttribute("aBig", new Float32BufferAttribute(new Float32Array(n), 1));
    dg.setAttribute(
      "aShape",
      new Float32BufferAttribute(
        Float32Array.from(points, (p) => shapeOf(p)),
        1,
      ),
    );
    dg.setAttribute(
      "aIndex",
      new Float32BufferAttribute(
        Float32Array.from({ length: n }, (_, i) => i),
        1,
      ),
    );

    const material = (points: boolean) =>
      new ShaderMaterial({
        vertexShader: VERT,
        fragmentShader: FRAG,
        uniforms: { uDot: { value: 10 }, uPoints: { value: points ? 1 : 0 } },
        clipping: true,
      });
    this.lineMaterial = material(false);
    this.dotMaterial = material(true);
    this.base = this.pickIds.take(n);
    this.idMaterial = pickMaterial({
      vertexHead: PICK_HEAD,
      vertexMain: PICK_MAIN,
      fragmentHead: "flat varying float vId;",
      idExpr: "vId",
      uniforms: { uBase: { value: this.base }, uPickDot: { value: PICK_DOT_PX } },
    });
    this.lines = new LineSegments(lg, this.lineMaterial);
    this.dots = new Points(dg, this.dotMaterial);
    for (const o of [this.lines, this.dots]) o.frustumCulled = false;
    this.object.add(this.lines, this.dots);
    this.apply(view);
  }

  /** Draw the points as this view says. */
  apply(view: ControlPointView) {
    if (!(view.exaggeration >= 0 && Number.isFinite(view.exaggeration)))
      throw new Problem("control.bad_exaggeration", "exaggeration must be zero or more", {
        exaggeration: view.exaggeration,
      });
    if (view.exaggeration !== this.exaggeration) {
      this.exaggeration = view.exaggeration;
      const pos = this.lines.geometry.getAttribute("position") as Float32BufferAttribute;
      const arr = pos.array as Float32Array;
      for (const [i, p] of this.points.entries())
        arr.set(arrowLines(p, view.exaggeration, this.frame.origin), i * 18);
      pos.needsUpdate = true;
    }
    const hl = view.highlightColour ?? HIGHLIGHT;
    const lc = this.lines.geometry.getAttribute("colour") as Float32BufferAttribute;
    const lb = this.lines.geometry.getAttribute("aBig") as Float32BufferAttribute;
    const dc = this.dots.geometry.getAttribute("colour") as Float32BufferAttribute;
    const db = this.dots.geometry.getAttribute("aBig") as Float32BufferAttribute;
    for (const [i, p] of this.points.entries()) {
      const big = view.highlight === i;
      const c = big ? hl : (view.colours?.[p.use] ?? COLOURS[p.use]);
      const rgb = [c[0] / 255, c[1] / 255, c[2] / 255];
      for (let v = 0; v < ARROW_VERTICES; v++)
        (lc.array as Float32Array).set(rgb, (i * ARROW_VERTICES + v) * 3);
      (lb.array as Float32Array).fill(big ? 1 : 0, i * ARROW_VERTICES, (i + 1) * ARROW_VERTICES);
      (dc.array as Float32Array).set(rgb, i * 3);
      (db.array as Float32Array)[i] = big ? 1 : 0;
    }
    for (const a of [lc, lb, dc, db]) a.needsUpdate = true;
    const dot = view.dotSize ?? 10;
    for (const m of [this.lineMaterial, this.dotMaterial]) {
      const slot = m.uniforms.uDot;
      if (slot) slot.value = dot;
    }
  }

  /** The arrows drawn now, xyz interleaved, 6 vertices per point, Scene coordinates. */
  get lineVertices(): Float32Array {
    return this.lines.geometry.getAttribute("position").array as Float32Array;
  }

  /** The colours of the points drawn now, rgb 0–1. */
  get pointColours(): Float32Array {
    return this.dots.geometry.getAttribute("colour").array as Float32Array;
  }

  /** The shape of each point, as `SHAPE`. */
  get shapes(): Float32Array {
    return this.dots.geometry.getAttribute("aShape").array as Float32Array;
  }

  setClip(planes: readonly Plane[] | null, intersect: boolean) {
    applyClip(
      [this.lineMaterial, this.dotMaterial, this.idMaterial] as Material[],
      planes,
      intersect,
    );
  }

  enterPick(_pass: PickPass = "id") {
    this.lines.material = this.idMaterial;
    this.dots.material = this.idMaterial;
  }

  exitPick() {
    this.lines.material = this.lineMaterial;
    this.dots.material = this.dotMaterial;
  }

  resolvePick(id: number): PickTarget | null {
    const i = id - this.base;
    return i >= 0 && i < this.count ? { kind: "element", index: i } : null;
  }

  dispose() {
    this.pickIds.give(this.base, this.count);
    this.lines.geometry.dispose();
    this.dots.geometry.dispose();
    this.lineMaterial.dispose();
    this.dotMaterial.dispose();
    this.idMaterial.dispose();
  }
}
