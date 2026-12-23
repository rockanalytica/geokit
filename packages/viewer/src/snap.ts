// Snapping: the cursor landing on a place of the data instead of wherever its
// pixel falls. An app gathers the places near the cursor — a Block's centre, a
// Mesh's vertex (`nearestVertex`), a line's ends, middle and nearest place
// (`lineSnaps`) — and `snap` chooses among them by how near each is on the
// screen. World coordinates; `LayerHost.ray` and `LayerHost.screenOf` give the
// line under the cursor and where a place falls on the screen.

import type { Vec2 } from "./lasso";
import type { PickRay } from "./picking";
import type { Vec3 } from "./types";
import { dot, length, sub, unit } from "./vec";

/** What a snap can land on; `line` is the nearest place along one. */
export type SnapKind = "vertex" | "end" | "middle" | "centre" | "line";

/** A place the cursor may land on. An app may have kinds of its own, and carry what it is of. */
export interface SnapPlace<K extends string = SnapKind> {
  kind: K;
  point: Vec3;
}

/** How near the cursor a place must be on the screen, CSS px, unless told. */
export const SNAP_RADIUS = 8;

/**
 * The place nearest the cursor on the screen, within `radius` CSS px; the
 * earlier wins a tie, and null when none is near. A `line` gives way to any
 * other kind within reach: the nearest place along a line is always at least
 * as near as its end, which could otherwise never be chosen.
 */
export function snap<P extends SnapPlace<string>>(
  places: readonly P[],
  cursor: Vec2,
  screenOf: (p: Vec3) => Vec2 | null,
  radius = SNAP_RADIUS,
): P | null {
  let best: { place: P; line: boolean; px: number } | null = null;
  for (const place of places) {
    const at = screenOf(place.point);
    if (!at) continue;
    const px = Math.hypot(at[0] - cursor[0], at[1] - cursor[1]);
    const line = place.kind === "line";
    if (!(px <= radius)) continue;
    if (!best || (line === best.line ? px < best.px : best.line)) best = { place, line, px };
  }
  return best?.place ?? null;
}

/** Where a line through `points` may be snapped to: its ends, its middle, and where the ray passes nearest. */
export function lineSnaps(points: readonly Vec3[], ray: PickRay): SnapPlace[] {
  const [first, last] = [points[0], points.at(-1)];
  if (!first || !last) return [];
  if (points.length === 1) return [{ kind: "end", point: first }];
  const middle = middleOfLine(points);
  const nearest = nearestOnLine(points, ray);
  return [
    { kind: "end", point: first },
    { kind: "end", point: last },
    ...(middle ? [{ kind: "middle" as const, point: middle }] : []),
    ...(nearest ? [{ kind: "line" as const, point: nearest }] : []),
  ];
}

/**
 * The point of segment `a`–`b` nearest the ray's line, and where along the
 * segment it is (0 at `a`, 1 at `b`). The whole line is used, not only what
 * is ahead: a parallel camera's ray starts at its near plane, which may lie
 * behind the data.
 */
export function nearestOnSegment(a: Vec3, b: Vec3, ray: PickRay): { point: Vec3; t: number } {
  const u = sub(b, a);
  const w = sub(a, ray.origin);
  const d = unit(ray.direction);
  const uu = dot(u, u);
  const ud = dot(u, d);
  const den = uu - ud * ud;
  // a point, or a segment along the ray: any of it is as near as the rest
  const s = uu === 0 ? 0 : den < 1e-12 * uu ? 0.5 : (ud * dot(w, d) - dot(w, u)) / den;
  const t = Math.min(1, Math.max(0, s));
  return { point: [a[0] + u[0] * t, a[1] + u[1] * t, a[2] + u[2] * t], t };
}

/** The point of the line through `points` nearest the ray's line; null for fewer than two. */
export function nearestOnLine(points: readonly Vec3[], ray: PickRay): Vec3 | null {
  const d = unit(ray.direction);
  let best: Vec3 | null = null;
  let least = Number.POSITIVE_INFINITY;
  for (let i = 1; i < points.length; i++) {
    const { point } = nearestOnSegment(points[i - 1] as Vec3, points[i] as Vec3, ray);
    const off = sub(point, ray.origin);
    const miss = dot(off, off) - dot(off, d) ** 2;
    if (miss < least) {
      least = miss;
      best = point;
    }
  }
  return best;
}

/** The point halfway along the line through `points`, by length: on the line where it bends, not on its chord. */
export function middleOfLine(points: readonly Vec3[]): Vec3 | null {
  if (points.length < 2) return null;
  const legs = points.slice(1).map((b, i) => sub(b, points[i] as Vec3));
  let left = legs.reduce((sum, l) => sum + length(l), 0) / 2;
  for (const [i, l] of legs.entries()) {
    const n = length(l);
    if (left <= n || i === legs.length - 1) {
      const a = points[i] as Vec3;
      const f = n > 0 ? Math.min(1, left / n) : 0;
      return [a[0] + f * l[0], a[1] + f * l[1], a[2] + f * l[2]];
    }
    left -= n;
  }
  return null;
}

/** Where the ray's line meets the plane through `through` with that normal; null for a ray along it. */
export function rayPlane(ray: PickRay, through: Vec3, normal: Vec3): Vec3 | null {
  const denom = dot(ray.direction, normal);
  if (Math.abs(denom) < 1e-9) return null;
  const s = dot(sub(through, ray.origin), normal) / denom;
  const { origin: o, direction: d } = ray;
  return [o[0] + d[0] * s, o[1] + d[1] * s, o[2] + d[2] * s];
}
