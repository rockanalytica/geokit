// Facets: flat pieces fitted to a surface's points, each drawn as its filled
// outline with its edge. Python fits them (ADR 0001); the JSON shape is set out
// in docs/facets.md. All fills are one mesh and all edges one line set: two
// draw calls however many there are.
//
// Picking is by Facet: `resolvePick` gives `{kind: "element", index}`.

import { z } from "zod";
import { planeNormal } from "../direction";
import { NO_FRAME, type SceneFrame } from "../frame";
import { Problem } from "../problem";
import { planeCrossing } from "../section";
import type { SectionPlane, Vec3 } from "../types";
import { PatchLayer, type Rgb, ringEdges, trianglesAlong } from "./patches";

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

/** A Facet's fill as triangles, three corner indices each: its outline need not be convex. */
export const facetTriangles = (f: Facet): number[] =>
  // from its centre: float enough for coordinates in the millions
  trianglesAlong([f.outline], planeNormal(f.dipDirection, f.dip), f.centre);

export class FacetLayer extends PatchLayer<FacetView> {
  constructor(facets: readonly Facet[], view: FacetView, frame: SceneFrame = NO_FRAME) {
    super(
      facets.map((f) => ({
        corners: f.outline,
        faces: facetTriangles(f),
        edges: ringEdges(f.outline.length),
      })),
      frame,
    );
    this.object.name = "Facets";
    this.apply(view);
  }

  apply(view: FacetView) {
    const { colour } = view;
    if (typeof colour[0] !== "number" && colour.length !== this.count)
      throw new Problem("facet.colours", "there must be one colour, or one per Facet", {
        need: this.count,
        got: colour.length,
      });
    this.show(view, view.opacity);
  }

  /** Draw each Facet only where it crosses this plane, Scene coordinates, or whole again (null). */
  setCut(plane: SectionPlane | null) {
    this.fill.visible = this.edge.visible = plane === null;
    this.crossing.visible = plane !== null;
    if (plane) this.setCrossing((p) => planeCrossing(p.corners, p.faces, plane));
  }
}
