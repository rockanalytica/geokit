// Patches: outlines drawn filled and with their edges, as Facets and Polygons
// are. All fills are one mesh and all edges one line set: two draw calls
// however many there are. Internal: each kind of patch is a layer of its own.
//
// A patch often lies in a surface, so it is drawn a little toward the eye, or
// the two would show through each other in patches.

import {
  BufferGeometry,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  LineSegments,
  Mesh,
  type Plane,
  ShaderMaterial,
  ShapeUtils,
  Vector2,
} from "three";
import { type SceneFrame, toScene } from "../frame";
import type { Layer } from "../host";
import {
  applyClip,
  CLIP_FRAG,
  CLIP_FRAG_PARS,
  CLIP_VERT,
  CLIP_VERT_PARS,
  type PickTarget,
  pickMaterial,
} from "../picking";
import type { Vec3 } from "../types";
import { cross, dot, sub, unit } from "../vec";

export type Rgb = [number, number, number];

export interface Patch {
  /** World coordinates. */
  corners: readonly Vec3[];
  /** Three corner indices to a triangle. */
  faces: readonly number[];
  /** Two corner indices to an edge. */
  edges: readonly number[];
}

export interface PatchLook {
  colour: Rgb | readonly Rgb[];
  highlight: number | null;
  highlightColour?: Rgb;
}

const HIGHLIGHT: Rgb = [0, 229, 255];

/** Triangles, three corner indices each, that fill an outline less its openings, seen along a normal. */
export function trianglesAlong(
  rings: readonly (readonly Vec3[])[],
  normal: Vec3,
  from: Vec3,
): number[] {
  const u = unit(cross(Math.abs(normal[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0], normal));
  const v = cross(normal, u);
  const [outline = [], ...openings] = rings.map((ring) =>
    ring.map((p) => {
      const d = sub(p, from);
      return new Vector2(dot(d, u), dot(d, v));
    }),
  );
  return ShapeUtils.triangulateShape(outline, openings).flat();
}

/** The edges of a closed ring of `n` corners, two corner indices each. */
export const ringEdges = (n: number, from = 0): number[] =>
  Array.from({ length: n * 2 }, (_, i) => from + (((i + 1) >> 1) % n));

// Toward the eye by a share of the distance, so that it stays where it is on
// the picture; a parallel camera, which has no distance, moves it in depth
// alone. three.js's own polygon offset does not move lines.
export const TOWARD_EYE = /* glsl */ `
  vec4 towardEye(vec4 p, float by) {
    if (projectionMatrix[3][3] == 0.0) return projectionMatrix * vec4(p.xyz * (1.0 - by), 1.0);
    return projectionMatrix * p - vec4(0.0, 0.0, by, 0.0);
  }
`;
const FILL_BY = 0.001;
/** Over its own fill. */
export const EDGE_BY = 0.002;

const VERT = /* glsl */ `
  attribute vec3 colour;
  uniform float uBy;
  varying vec3 vColour;
  ${CLIP_VERT_PARS}
  ${TOWARD_EYE}
  void main() {
    vColour = colour;
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    gl_Position = towardEye(mvPosition, uBy);
    ${CLIP_VERT}
  }
`;
const FRAG = /* glsl */ `
  uniform float uOpacity;
  varying vec3 vColour;
  ${CLIP_FRAG_PARS}
  void main() {
    ${CLIP_FRAG}
    gl_FragColor = vec4(vColour, uOpacity);
  }
`;

/** Filled outlines with their edges: what Facets and Polygons are both drawn by. */
export abstract class PatchLayer<V> implements Layer<V> {
  readonly object = new Group();
  readonly count: number;
  /** Each one's corners, Scene coordinates, and its triangles, for the crossing. */
  private readonly parts: { corners: Float32Array; faces: Uint32Array }[];
  private readonly fillMaterial: ShaderMaterial;
  private readonly edgeMaterial: ShaderMaterial;
  private readonly idMaterial: ShaderMaterial;
  protected readonly fill: Mesh<BufferGeometry, ShaderMaterial>;
  protected readonly edge: LineSegments<BufferGeometry, ShaderMaterial>;
  protected readonly crossing: LineSegments<BufferGeometry, ShaderMaterial>;
  protected readonly base: number;
  private view: PatchLook = { colour: [0, 0, 0], highlight: null };

  constructor(
    patches: readonly Patch[],
    readonly frame: SceneFrame,
  ) {
    this.count = patches.length;
    this.parts = patches.map((p) => ({
      corners: toScene(p.corners.flat(), frame.origin),
      faces: Uint32Array.from(p.faces),
    }));
    const material = (by: number) =>
      new ShaderMaterial({
        vertexShader: VERT,
        fragmentShader: FRAG,
        uniforms: { uOpacity: { value: 1 }, uBy: { value: by } },
        side: DoubleSide,
        clipping: true,
      });
    this.fillMaterial = material(FILL_BY);
    this.edgeMaterial = material(EDGE_BY);
    this.base = frame.ids.take(this.count);
    this.idMaterial = pickMaterial({
      vertexHead: `attribute float aIndex; uniform float uBase; flat varying float vId; ${TOWARD_EYE}`,
      vertexMain: `
        vId = uBase + aIndex;
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        gl_Position = towardEye(mvPosition, ${FILL_BY});`,
      fragmentHead: "flat varying float vId;",
      idExpr: "vId",
      uniforms: { uBase: { value: this.base } },
      side: DoubleSide,
    });

    const points = ({ corners }: { corners: Float32Array }, which: ArrayLike<number>) => {
      const out = new Float32Array(which.length * 3);
      for (let i = 0; i < which.length; i++)
        out.set(corners.subarray((which[i] ?? 0) * 3, (which[i] ?? 0) * 3 + 3), i * 3);
      return out;
    };
    this.fill = new Mesh(geometry(this.parts.map((p) => points(p, p.faces))), this.fillMaterial);
    this.edge = new LineSegments(
      geometry(this.parts.map((p, i) => points(p, patches[i]?.edges ?? []))),
      this.edgeMaterial,
    );
    this.crossing = new LineSegments(new BufferGeometry(), this.edgeMaterial);
    this.crossing.visible = false;
    for (const o of this.drawn) o.frustumCulled = false;
    this.object.add(this.fill, this.edge, this.crossing);
  }

  protected get materials(): ShaderMaterial[] {
    return [this.fillMaterial, this.edgeMaterial, this.idMaterial];
  }

  private get drawn() {
    return [this.fill, this.edge, this.crossing] as const;
  }

  abstract apply(view: V): void;

  /** Draw them in these colours, the fill this opaque, 0–1. */
  protected show(look: PatchLook, opacity: number) {
    this.view = look;
    const m = this.fillMaterial;
    if (m.uniforms.uOpacity) m.uniforms.uOpacity.value = opacity;
    m.transparent = opacity < 1;
    // a see-through fill hides nothing behind it
    m.depthWrite = opacity >= 1;
    for (const o of this.drawn) this.paint(o.geometry);
  }

  /** Every vertex in the colour of what it is of. */
  private paint(g: BufferGeometry) {
    const index = g.getAttribute("aIndex");
    if (!index) return;
    const { colour, highlight, highlightColour } = this.view;
    const into = g.getAttribute("colour");
    for (let v = 0; v < index.count; v++) {
      const i = index.getX(v);
      const own = (typeof colour[0] === "number" ? colour : colour[i]) as Rgb;
      const c = i === highlight ? (highlightColour ?? HIGHLIGHT) : own;
      into.setXYZ(v, c[0] / 255, c[1] / 255, c[2] / 255);
    }
    into.needsUpdate = true;
  }

  /** What `crossing` draws of each, as segments. */
  protected setCrossing(of: (p: { corners: Float32Array; faces: Uint32Array }) => Float32Array) {
    this.crossing.geometry.dispose();
    this.crossing.geometry = geometry(this.parts.map(of));
    this.paint(this.crossing.geometry);
  }

  setClip(planes: readonly Plane[] | null, intersect: boolean) {
    applyClip(this.materials, planes, intersect);
  }

  enterPick() {
    for (const o of this.drawn) o.material = this.idMaterial;
  }

  exitPick() {
    this.fill.material = this.fillMaterial;
    this.edge.material = this.crossing.material = this.edgeMaterial;
  }

  resolvePick(id: number): PickTarget | null {
    const i = id - this.base;
    return i >= 0 && i < this.count ? { kind: "element", index: i } : null;
  }

  dispose() {
    this.frame.ids.give(this.base, this.count);
    for (const o of this.drawn) o.geometry.dispose();
    for (const m of this.materials) m.dispose();
  }
}

/** One geometry of each one's vertices in turn, each vertex knowing whose it is. */
export function geometry(each: readonly Float32Array[]): BufferGeometry {
  const total = each.reduce((n, p) => n + p.length, 0);
  const position = new Float32Array(total);
  const index = new Float32Array(total / 3);
  let at = 0;
  for (const [i, p] of each.entries()) {
    position.set(p, at);
    index.fill(i, at / 3, (at + p.length) / 3);
    at += p.length;
  }
  const g = new BufferGeometry();
  g.setAttribute("position", new Float32BufferAttribute(position, 3));
  g.setAttribute("aIndex", new Float32BufferAttribute(index, 1));
  g.setAttribute("colour", new Float32BufferAttribute(new Float32Array(total), 3));
  return g;
}
