// Polygons and Polylines: outlines at their own corners, a Polygon's with a
// fill where the view asks for one. The fill spans the corners; it does not
// follow a surface between them. `@geokit/data` reads them from files and
// flags places with them; what it gives can be handed over as it is.
//
// One drawn on a Section lies in the very plane that clips the scene, so these
// are clipped a hair's breadth late, or rounding would eat them in patches.
// Nor are they drawn as a crossing under a Section, which would be nothing.
//
// Picking is by Polygon: `resolvePick` gives `{kind: "element", index}`. A line
// is a pixel wide, so its id is drawn wider, for a cursor to find.

import {
  BufferAttribute,
  type BufferGeometry,
  DoubleSide,
  Mesh,
  type Plane,
  ShaderChunk,
  type ShaderMaterial,
} from "three";
import { NO_FRAME, type SceneFrame, toScene } from "../frame";
import { applyClip, CLIP_FRAG, pickMaterial } from "../picking";
import { Problem } from "../problem";
import type { Vec3 } from "../types";
import { cross, length, sub, unit } from "../vec";
import {
  EDGE_BY,
  geometry,
  PatchLayer,
  type PatchLook,
  ringEdges,
  TOWARD_EYE,
  trianglesAlong,
} from "./patches";

export interface Polygon {
  kind: "polygon";
  /** Its corners in order, World coordinates, not always on one plane; the last is joined to the first. */
  outline: Vec3[];
  /** Outlines within it whose inside is not its own. */
  openings: Vec3[][];
}

/** An open line: two ends and no inside. */
export interface Polyline {
  kind: "polyline";
  corners: Vec3[];
}

export interface PolygonView extends PatchLook {
  /** How opaque the Polygons' fill is, 0–1; 0 draws and picks their outlines alone. */
  fill: number;
}

/** How far to each side of a line its id is drawn, CSS px. */
const REACH = 3;

/**
 * A Polygon's fill as triangles, three corner indices each, counting its
 * outline's corners and then each opening's. Filled as seen square to the
 * plane its corners lie nearest to.
 */
export function polygonTriangles({ outline, openings }: Polygon): number[] {
  const from = outline[0];
  if (!from) return [];
  const spokes = outline.map((p) => sub(p, from));
  const sum: Vec3 = [0, 0, 0];
  let widest: Vec3 = [0, 0, 0];
  const far = spokes.reduce((a, b) => (length(b) > length(a) ? b : a));
  for (const [i, a] of spokes.entries()) {
    const c = cross(a, spokes[(i + 1) % spokes.length] as Vec3);
    for (const k of [0, 1, 2] as const) sum[k] += c[k];
    const w = cross(far, a);
    if (length(w) > length(widest)) widest = w;
  }
  // the two turns of a figure 8 cancel out: its corners still give a plane
  const normal = length(sum) > 1e-6 * length(widest) ? sum : widest;
  return length(normal) > 0 ? trianglesAlong([outline, ...openings], unit(normal), from) : [];
}

/**
 * Clip only what is past a plane by more than a share of its distance from the
 * eye: a ten-thousandth, under a pixel in perspective. A parallel camera's
 * distance says nothing of its scale, so there only what rounding needs.
 */
function clipLate(m: ShaderMaterial) {
  m.fragmentShader = m.fragmentShader.replace(
    CLIP_FRAG,
    ShaderChunk.clipping_planes_fragment.replaceAll(
      "> plane.w",
      "> plane.w + ( isOrthographic ? 1.0e-6 : 1.0e-4 ) * length( vClipPosition )",
    ),
  );
}

export class PolygonLayer extends PatchLayer<PolygonView> {
  /** The edges' ids, each edge a strip as wide as a cursor can hit; shown in the id pass alone. */
  private readonly strips: Mesh<BufferGeometry, ShaderMaterial>;

  constructor(
    shapes: readonly (Polygon | Polyline)[],
    view: PolygonView,
    frame: SceneFrame = NO_FRAME,
  ) {
    const patches = shapes.map((s) => {
      if (s.kind === "polyline")
        return { corners: s.corners, faces: [], edges: ringEdges(s.corners.length).slice(0, -2) };
      let from = 0;
      const edges: number[] = [];
      for (const ring of [s.outline, ...s.openings]) {
        for (const e of ringEdges(ring.length, from)) edges.push(e);
        from += ring.length;
      }
      return { corners: [s.outline, ...s.openings].flat(), faces: polygonTriangles(s), edges };
    });
    super(patches, frame);
    this.object.name = "Polygons";

    // six vertices to an edge, each told both ends, which it is at, and its side
    const ends = patches.map(({ corners, edges }) => {
      const at = (i: number) => corners[edges[i] as number] as Vec3;
      const [a, b]: [number[], number[]] = [[], []];
      for (let i = 0; i < edges.length; i += 2)
        for (let v = 0; v < 6; v++) {
          a.push(...at(i));
          b.push(...at(i + 1));
        }
      return [toScene(a, frame.origin), toScene(b, frame.origin)] as const;
    });
    const g = geometry(ends.map(([a]) => a));
    g.deleteAttribute("colour");
    const other = geometry(ends.map(([, b]) => b)).getAttribute("position");
    g.setAttribute("aEnd", other);
    const corner = [0, -1, 1, -1, 1, 1, 0, -1, 1, 1, 0, 1];
    const which = Float32Array.from(
      { length: other.count * 2 },
      (_, i) => corner[i % 12] as number,
    );
    g.setAttribute("aWhich", new BufferAttribute(which, 2));
    const ids = pickMaterial({
      vertexHead: `
        attribute float aIndex; attribute vec3 aEnd; attribute vec2 aWhich;
        uniform float uBase; flat varying float vId; ${TOWARD_EYE}`,
      vertexMain: `
        vId = uBase + aIndex;
        vec4 a = modelViewMatrix * vec4(position, 1.0);
        vec4 b = modelViewMatrix * vec4(aEnd, 1.0);
        // what is behind a perspective camera has no place on the screen: cut it off
        if (projectionMatrix[3][3] == 0.0) {
          float near = -projectionMatrix[3][2] / (projectionMatrix[2][2] - 1.0);
          if (a.z > near && b.z < near) a = mix(a, b, (near - a.z) / (b.z - a.z));
          else if (b.z > near && a.z < near) b = mix(b, a, (near - b.z) / (a.z - b.z));
        }
        vec4 pa = towardEye(a, ${EDGE_BY});
        vec4 pb = towardEye(b, ${EDGE_BY});
        vec2 run = pb.xy / pb.w - pa.xy / pa.w;
        run = length(run) > 0.0 ? normalize(run) : vec2(1.0, 0.0);
        vec4 mvPosition = aWhich.x < 0.5 ? a : b;
        gl_Position = aWhich.x < 0.5 ? pa : pb;
        // the id pass draws one pixel over the whole target: a pixel is 2 across
        vec2 off = vec2(-run.y, run.x) * aWhich.y + run * (aWhich.x * 2.0 - 1.0);
        gl_Position.xy += off * ${(REACH * 2).toFixed(1)} * gl_Position.w;`,
      fragmentHead: "flat varying float vId;",
      idExpr: "vId",
      uniforms: { uBase: { value: this.base } },
      side: DoubleSide,
    });
    this.strips = new Mesh(g, ids);
    this.strips.frustumCulled = false;
    this.strips.visible = false;
    this.object.add(this.strips);
    for (const m of [...this.materials, ids]) clipLate(m);
    this.apply(view);
  }

  apply(view: PolygonView) {
    const { colour } = view;
    if (typeof colour[0] !== "number" && colour.length !== this.count)
      throw new Problem("polygon.colours", "there must be one colour, or one per Polygon", {
        need: this.count,
        got: colour.length,
      });
    this.fill.visible = view.fill > 0;
    this.show(view, view.fill);
  }

  override setClip(planes: readonly Plane[] | null, intersect: boolean) {
    super.setClip(planes, intersect);
    applyClip([this.strips.material], planes, intersect);
  }

  override enterPick() {
    super.enterPick();
    this.edge.visible = false;
    this.strips.visible = true;
  }

  override exitPick() {
    super.exitPick();
    this.edge.visible = true;
    this.strips.visible = false;
  }

  override dispose() {
    super.dispose();
    this.strips.geometry.dispose();
    this.strips.material.dispose();
  }
}
