// Flagging: which places lie inside a Polygon seen along a direction, as if
// its outline were pushed through them that way.

import { axesAcross, dot, nearness, type Place, type Polygon, spread, unit } from "./lines";
import { Problem } from "./problem";

export interface FlagLimits {
  /** How far the Polygon reaches against the direction from its centre, World units; absent: without end. */
  before?: number;
  /** How far it reaches along the direction. */
  after?: number;
}

/** The middle of the box round a Polygon's outline: where its limits are measured from. */
export function polygonCentre({ outline }: Polygon): Place {
  return [0, 1, 2].map((k) => {
    let [lo, hi] = [Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY];
    for (const p of outline) {
      lo = Math.min(lo, p[k] as number);
      hi = Math.max(hi, p[k] as number);
    }
    return lo + (hi - lo) / 2;
  }) as Place;
}

/**
 * Whether each place, xyz interleaved in World coordinates, is inside the
 * Polygon seen along `direction`, of any length: 1 or 0 each. Straight down
 * is [0, 0, -1]. A Block's place is its centre. A place that is not a number
 * is outside.
 *
 * Inside is by the even-odd rule, so what an outline goes round twice is
 * outside. Of two Polygons that share a border, corner for corner, a place on
 * it is inside exactly one, seen along the same direction; so with limits that
 * meet: a place at `before` is inside, one at `after` is not.
 *
 * Time grows with the places times the edges level with each: a few for an
 * ordinary outline, half of them all for one of long spikes.
 *
 * Throws the Problems `polygon.invalid` (fewer than three corners, no area, or
 * a corner that is not a number), `flag.direction` (no length, or not
 * numbers), `flag.limits`, and `flag.edge_on` where the Polygon is seen from
 * its edge, which nothing is inside of.
 */
export function flagInside(
  places: ArrayLike<number>,
  polygon: Polygon,
  direction: Place,
  limits: FlagLimits = {},
): Uint8Array {
  const rings = [polygon.outline, ...polygon.openings];
  const solid = polygon.outline.length < 3 ? null : spread(polygon.outline);
  if (
    !solid ||
    !rings.every((r) => r.every((p) => p.every(Number.isFinite))) ||
    solid.across <= nearness(polygon.outline)
  )
    throw new Problem("polygon.invalid", "the Polygon has no area, or a corner is not a place");
  const size = Math.hypot(...direction);
  if (!(size > 0 && Number.isFinite(size)))
    throw new Problem("flag.direction", "the direction must be three numbers, not all zero");
  const { before = Number.POSITIVE_INFINITY, after = Number.POSITIVE_INFINITY } = limits;
  if (!(-before < after))
    throw new Problem("flag.limits", "the limits leave nothing between them", { before, after });

  // no origin is taken off: a corner two Polygons share must fall in one place for both
  const d = unit(direction);
  const [u, v] = axesAcross(d);
  const seen = rings.map((r) => r.map((p): [number, number] => [dot(p, u), dot(p, v)]));
  const width = spread((seen[0] as [number, number][]).map(([a, b]): Place => [a, b, 0])).across;
  if (width < 1e-3 * solid.across)
    throw new Problem("flag.edge_on", "along this direction the Polygon is seen from its edge");

  // each edge from its lower end, whichever way its ring turns, so that two
  // Polygons work out a shared one alike; a level edge is never crossed
  const ends: number[] = [];
  let [u0, u1, v0, v1, rise] = [Infinity, -Infinity, Infinity, -Infinity, 0];
  for (const ring of seen)
    for (const [i, a] of ring.entries()) {
      const b = ring[(i + 1) % ring.length] as [number, number];
      u0 = Math.min(u0, a[0]);
      u1 = Math.max(u1, a[0]);
      v0 = Math.min(v0, a[1]);
      v1 = Math.max(v1, a[1]);
      if (a[1] === b[1]) continue;
      if (a[1] < b[1]) ends.push(...a, ...b);
      else ends.push(...b, ...a);
      rise += Math.abs(b[1] - a[1]);
    }
  const edges = Float64Array.from(ends);
  const n = edges.length / 4;

  // the edges listed by the bands of v they reach; so many bands that a band
  // holds little more than the edges level with it, and the lists stay short
  const tall = v1 - v0;
  const count = Math.min(65536, Math.max(1, Math.ceil((16 * n * tall) / rise)));
  const band = (y: number) => Math.min(count - 1, Math.floor(((y - v0) / tall) * count));
  const start = new Uint32Array(count + 1);
  const reach = (put: (b: number, e: number) => void) => {
    for (let e = 0; e < n; e++) {
      const last = band(edges[e * 4 + 3] as number);
      for (let b = band(edges[e * 4 + 1] as number); b <= last; b++) put(b, e);
    }
  };
  reach((b) => {
    start[b + 1] = (start[b + 1] as number) + 1;
  });
  for (let b = 0; b < count; b++) start[b + 1] = (start[b + 1] as number) + (start[b] as number);
  const next = start.slice();
  const listed = new Uint32Array(start[count] as number);
  reach((b, e) => {
    const at = next[b] as number;
    listed[at] = e;
    next[b] = at + 1;
  });

  const middle = dot(polygonCentre(polygon), d);
  const [near, far] = [middle - before, middle + after];
  const out = new Uint8Array(Math.floor(places.length / 3));
  for (let i = 0; i < out.length; i++) {
    const p: Place = [
      places[i * 3] as number,
      places[i * 3 + 1] as number,
      places[i * 3 + 2] as number,
    ];
    const x = dot(p, u);
    const y = dot(p, v);
    const along = dot(p, d);
    if (!(x >= u0 && x <= u1 && y >= v0 && y < v1 && along >= near && along < far)) continue;
    const b = band(y);
    let inside = 0;
    for (let k = start[b] as number; k < (start[b + 1] as number); k++) {
      const e = (listed[k] as number) * 4;
      const ay = edges[e + 1] as number;
      const by = edges[e + 3] as number;
      if (y < ay || y >= by) continue;
      const ax = edges[e] as number;
      const bx = edges[e + 2] as number;
      if ((bx - ax) * (y - ay) > (x - ax) * (by - ay)) inside ^= 1;
    }
    out[i] = inside;
  }
  return out;
}
