// Polygons and Polylines as plain data, and what every reader of them shares:
// what is usable, what is left out and why, and what to warn of. An opening
// in a Polygon is an outline within it whose inside is not its own.

export type Place = [number, number, number];

export interface Polygon {
  kind: "polygon";
  /** Its corners in order, World coordinates, not always on one plane; the first is not given again at the end. */
  outline: Place[];
  /** Outlines within it whose inside is not its own, as `outline` is given. */
  openings: Place[][];
}

export interface Polyline {
  kind: "polyline";
  corners: Place[];
}

export interface Named {
  /** What the file calls it: its layer, its name column. Several may share one. */
  name: string;
  attributes: Record<string, string | number | boolean | null>;
}

export interface LeftOut {
  name: string;
  /** Where it is in the file: its line, or its record in a Shapefile, from 1. */
  at: number;
  reason: "too few corners" | "no area" | "not a number" | "no name" | "no geometry" | "curve";
}

export interface LineWarning {
  of: (Polygon | Polyline) & Named;
  /** `in a block`: where the DXF file places the block is not applied, so it may be elsewhere. */
  reason: "crosses itself" | "in a block";
  /** The first place it crosses itself. */
  at?: Place;
}

/** What a reader gives: all it could use, and what it could not. */
export interface ReadLines {
  polygons: (Polygon & Named)[];
  polylines: (Polyline & Named)[];
  left: LeftOut[];
  warnings: LineWarning[];
}

export const sub = (a: Place, b: Place): Place => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const dot = (a: Place, b: Place) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: Place, b: Place): Place => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
export const unit = (a: Place): Place => {
  const n = Math.hypot(...a);
  return [a[0] / n, a[1] / n, a[2] / n];
};
const same = (a: Place, b: Place) => a.every((v, i) => v === b[i]);

/** The distance below which places this far from World zero cannot be told apart. */
export const nearness = (points: readonly Place[]) =>
  1e-9 * points.reduce((m, p) => Math.max(m, ...p.map(Math.abs)), 0);

/** Two far corners, and the one farthest from the line through them: how long the corners spread, and how wide. */
export function spread(points: readonly Place[]) {
  const from = points[0] as Place;
  let to = from;
  let along = 0;
  for (const p of points) {
    const d = Math.hypot(...sub(p, from));
    if (d > along) [to, along] = [p, d];
  }
  let side = from;
  let across = 0;
  if (along > 0)
    for (const p of points) {
      const d = Math.hypot(...cross(sub(p, from), sub(to, from))) / along;
      if (d > across) [side, across] = [p, d];
    }
  return { from, to, side, along, across };
}

/**
 * Two axes square to a direction of length 1, for seeing places along it.
 * Straight down they are x and y themselves, to the last digit.
 */
export function axesAcross(d: Place): [Place, Place] {
  const u = unit(cross(d, Math.abs(d[1]) < 0.9 ? [0, 1, 0] : [0, 0, 1]));
  return [u, cross(u, d)];
}

/** The normal of the plane the outline lies nearest to; the outline must have area. */
function normalOf(outline: readonly Place[]): Place {
  const { from, to, side, along, across } = spread(outline);
  const sum: Place = [0, 0, 0];
  for (const [i, p] of outline.entries()) {
    const c = cross(sub(p, from), sub(outline[(i + 1) % outline.length] as Place, from));
    for (const k of [0, 1, 2] as const) sum[k] += c[k];
  }
  // the two turns of a figure 8 cancel out: its corners still give a plane
  const flat = Math.hypot(...sum) < 1e-6 * along * across;
  return unit(flat ? cross(sub(to, from), sub(side, from)) : sum);
}

/**
 * Where a Polygon's edges cross one another, seen square to the plane it lies
 * nearest to; at most `most` places. Edges that only touch do not cross.
 * Time grows with the number of edges that overlap along one axis: for
 * ordinary outlines little more than their corners, at worst its square.
 */
export function selfCrossings(polygon: Polygon, most = 100): Place[] {
  const rings = [polygon.outline, ...polygon.openings];
  const { from, across } = spread(polygon.outline);
  const near = nearness(polygon.outline);
  if (!(across > near)) return [];
  const [u, v] = axesAcross(normalOf(polygon.outline));
  const edges = rings.flatMap((ring) => {
    const flat = ring.map((p) => [dot(sub(p, from), u), dot(sub(p, from), v)] as const);
    return ring.map((p, i) => {
      const j = (i + 1) % ring.length;
      const [a, b] = [flat[i], flat[j]] as [(typeof flat)[0], (typeof flat)[0]];
      return { p, q: ring[j] as Place, a, b, lo: Math.min(a[0], b[0]), hi: Math.max(a[0], b[0]) };
    });
  });
  edges.sort((e, f) => e.lo - f.lo);
  type Edge = (typeof edges)[number];
  /** How far `p` is to the left of the edge. */
  const left = ({ a, b }: Edge, p: readonly [number, number]) =>
    ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])) /
    Math.hypot(b[0] - a[0], b[1] - a[1]);
  const apart = (s: number, t: number) => (s > near && t < -near) || (s < -near && t > near);
  const out: Place[] = [];
  for (const [i, e] of edges.entries())
    for (let j = i + 1; j < edges.length; j++) {
      const f = edges[j] as Edge;
      if (f.lo > e.hi) break;
      const [s, t] = [left(f, e.a), left(f, e.b)];
      if (!apart(s, t) || !apart(left(e, f.a), left(e, f.b))) continue;
      const k = s / (s - t);
      const d = sub(e.q, e.p);
      out.push([e.p[0] + k * d[0], e.p[1] + k * d[1], e.p[2] + k * d[2]]);
      if (out.length >= most) return out;
    }
  return out;
}

/** The corners without any given twice in a row; of a closed line, nor the first again at the end. */
export function tidy(corners: readonly Place[], closed: boolean): Place[] {
  const out = corners.filter((p, i) => i === 0 || !same(p, corners[i - 1] as Place));
  while (closed && out.length > 1 && same(out[0] as Place, out.at(-1) as Place)) out.pop();
  return out;
}

export const endsMeet = (corners: readonly Place[]) =>
  corners.length > 1 && same(corners[0] as Place, corners.at(-1) as Place);

/** Gathers what a reader finds, leaving out what cannot be used. */
export class Gathering implements ReadLines {
  readonly polygons: (Polygon & Named)[] = [];
  readonly polylines: (Polyline & Named)[] = [];
  readonly left: LeftOut[] = [];
  readonly warnings: LineWarning[] = [];

  constructor(private readonly inBlock: () => boolean = () => false) {}

  leave(name: string, at: number, reason: LeftOut["reason"]) {
    this.left.push({ name, at, reason });
  }

  polyline(named: Named, at: number, given: readonly Place[]) {
    const corners = tidy(given, false);
    const reason = !corners.flat().every(Number.isFinite)
      ? "not a number"
      : corners.length < 2
        ? "too few corners"
        : null;
    if (reason) return this.leave(named.name, at, reason);
    const line = { kind: "polyline" as const, ...named, corners };
    this.polylines.push(line);
    this.warn(line);
  }

  polygon(named: Named, at: number, given: readonly Place[], within: readonly Place[][] = []) {
    const usable = (ring: readonly Place[]) => {
      const corners = tidy(ring, true);
      const reason = !corners.flat().every(Number.isFinite)
        ? "not a number"
        : corners.length < 3
          ? "too few corners"
          : spread(corners).across <= nearness(corners)
            ? "no area"
            : null;
      if (!reason) return [corners];
      this.leave(named.name, at, reason);
      return [];
    };
    const [outline] = usable(given);
    if (!outline) return;
    const openings = within.flatMap(usable);
    const polygon = { kind: "polygon" as const, ...named, outline, openings };
    this.polygons.push(polygon);
    this.warn(polygon);
    const [first] = selfCrossings(polygon, 1);
    if (first) this.warnings.push({ of: polygon, reason: "crosses itself", at: first });
  }

  private warn(of: LineWarning["of"]) {
    if (this.inBlock()) this.warnings.push({ of, reason: "in a block" });
  }

  get result(): ReadLines {
    const { polygons, polylines, left, warnings } = this;
    return { polygons, polylines, left, warnings };
  }
}
