// Facets: flat pieces fitted to a surface's points, each drawn as its filled
// outline with its edge. Python fits them (ADR 0001); the JSON shape is set out
// in docs/facets.md. All fills are one mesh and all edges one line set: two
// draw calls however many there are.
//
// A Facet lies in the surface it was fitted to, so it is drawn a little
// toward the eye, or the two would show through each other in patches.
// Picking is by Facet: `resolvePick` gives `{kind: "element", index}`.

import {
  BufferGeometry,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  LineSegments,
  type Material,
  Mesh,
  type Plane,
  ShaderMaterial,
  ShapeUtils,
  Vector2,
} from "three";
import { z } from "zod";
import { planeNormal } from "../direction";
import { NO_FRAME, type SceneFrame, toScene } from "../frame";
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
import { Problem } from "../problem";
import { planeCrossing } from "../section";
import type { SectionPlane, Vec3 } from "../types";
import { cross, dot, unit } from "../vec";

type Rgb = [number, number, number];

export interface Facet {
  dipDirection: number;
  dip: number;
  /** World coordinates, as the outline's. */
  centre: Vec3;
  /** Its corners in order, on its plane; the last is joined to the first. */
  outline: Vec3[];
  /** How many points it was fitted to. */
  count: number;
  /** The root-mean-square distance of those points from its plane. */
  rms: number;
}

const vec3 = z.tuple([z.number(), z.number(), z.number()]);
const schema = z.object({
  version: z.literal(1),
  facets: z.array(
    z.object({
      dipDirection: z.number().min(0).lt(360),
      dip: z.number().min(0).max(90),
      centre: vec3,
      outline: z.array(vec3).min(3),
      count: z.int().min(0),
      rms: z.number().min(0),
    }),
  ),
});

/** Facets from parsed JSON; anything else throws the Problem `facet.invalid` with `reason`. */
export function parseFacets(json: unknown): Facet[] {
  const out = schema.safeParse(json);
  if (out.success) return out.data.facets;
  const issue = out.error.issues[0];
  const where = issue?.path.length ? `${issue.path.join(".")}: ` : "";
  const reason = `${where}${issue?.message ?? "not the Facet shape"}`;
  throw new Problem("facet.invalid", `not valid Facets: ${reason}`, { reason });
}

export interface FacetView {
  /** [r, g, b] 0–255: one for all, or one each, as by Orientation set. */
  colour: Rgb | readonly Rgb[];
  /** Of the fill, 0–1; the edge is always opaque. */
  opacity: number;
  /** The Facet drawn highlighted, or null. */
  highlight: number | null;
  /** [r, g, b] 0–255; absent: cyan. */
  highlightColour?: Rgb;
}

const HIGHLIGHT: Rgb = [0, 229, 255];

/** A Facet's fill as triangles, three corner indices each: its outline need not be convex. */
export function facetTriangles(f: Facet): number[] {
  // seen along its normal, on two axes in its plane, from its centre: float
  // enough for coordinates in the millions
  const n = planeNormal(f.dipDirection, f.dip);
  const u = unit(cross(Math.abs(n[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0], n));
  const v = cross(n, u);
  const flat = f.outline.map((p) => {
    const d: Vec3 = [p[0] - f.centre[0], p[1] - f.centre[1], p[2] - f.centre[2]];
    return new Vector2(dot(d, u), dot(d, v));
  });
  return ShapeUtils.triangulateShape(flat, []).flat();
}

// Toward the eye by a share of the distance, so that it stays where it is on
// the picture; a parallel camera, which has no distance, moves it in depth
// alone. three.js's own polygon offset does not move lines.
const TOWARD_EYE = /* glsl */ `
  vec4 towardEye(vec4 p, float by) {
    if (projectionMatrix[3][3] == 0.0) return projectionMatrix * vec4(p.xyz * (1.0 - by), 1.0);
    return projectionMatrix * p - vec4(0.0, 0.0, by, 0.0);
  }
`;
const FILL_BY = 0.001;
/** Over its own fill. */
const EDGE_BY = 0.002;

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

export class FacetLayer implements Layer<FacetView> {
  readonly object = new Group();
  readonly count: number;
  /** Each Facet's corners, Scene coordinates, and its triangles, for the crossing. */
  private readonly parts: { corners: Float32Array; faces: Uint32Array }[];
  private readonly fillMaterial: ShaderMaterial;
  private readonly edgeMaterial: ShaderMaterial;
  private readonly idMaterial: ShaderMaterial;
  private readonly fill: Mesh<BufferGeometry, ShaderMaterial>;
  private readonly edge: LineSegments<BufferGeometry, ShaderMaterial>;
  private readonly crossing: LineSegments<BufferGeometry, ShaderMaterial>;
  private readonly base: number;
  private view: FacetView;

  constructor(
    facets: readonly Facet[],
    view: FacetView,
    readonly frame: SceneFrame = NO_FRAME,
  ) {
    this.count = facets.length;
    this.view = view;
    this.object.name = "Facets";
    this.parts = facets.map((f) => ({
      corners: toScene(f.outline.flat(), frame.origin),
      faces: Uint32Array.from(facetTriangles(f)),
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
      geometry(
        this.parts.map((p) => {
          const n = p.corners.length / 3;
          return points(
            p,
            Array.from({ length: n * 2 }, (_, i) => ((i + 1) >> 1) % n),
          );
        }),
      ),
      this.edgeMaterial,
    );
    this.crossing = new LineSegments(new BufferGeometry(), this.edgeMaterial);
    this.crossing.visible = false;
    for (const o of this.drawn) o.frustumCulled = false;
    this.object.add(this.fill, this.edge, this.crossing);
    this.apply(view);
  }

  private get drawn() {
    return [this.fill, this.edge, this.crossing] as const;
  }

  apply(view: FacetView) {
    const { colour } = view;
    if (typeof colour[0] !== "number" && colour.length !== this.count)
      throw new Problem("facet.colours", "there must be one colour, or one per Facet", {
        need: this.count,
        got: colour.length,
      });
    this.view = view;
    const m = this.fillMaterial;
    if (m.uniforms.uOpacity) m.uniforms.uOpacity.value = view.opacity;
    m.transparent = view.opacity < 1;
    // a see-through Facet hides nothing behind it
    m.depthWrite = view.opacity >= 1;
    for (const o of this.drawn) this.paint(o.geometry);
  }

  /** Every vertex in its Facet's colour. */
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

  /** Draw each Facet only where it crosses this plane, Scene coordinates, or whole again (null). */
  setCut(plane: SectionPlane | null) {
    this.fill.visible = this.edge.visible = plane === null;
    this.crossing.visible = plane !== null;
    if (!plane) return;
    this.crossing.geometry.dispose();
    this.crossing.geometry = geometry(
      this.parts.map((p) => planeCrossing(p.corners, p.faces, plane)),
    );
    this.paint(this.crossing.geometry);
  }

  setClip(planes: readonly Plane[] | null, intersect: boolean) {
    const all: Material[] = [this.fillMaterial, this.edgeMaterial, this.idMaterial];
    applyClip(all, planes, intersect);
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
    this.fillMaterial.dispose();
    this.edgeMaterial.dispose();
    this.idMaterial.dispose();
  }
}

/** One geometry of each Facet's vertices in turn, each vertex knowing whose it is. */
function geometry(each: readonly Float32Array[]): BufferGeometry {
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
