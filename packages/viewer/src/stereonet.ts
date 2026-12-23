// The Stereonet: where Attitudes fall on it, its net, and the contours of a
// density of Poles; and the Orientation sets and densities Python works out
// (ADR 0001), read and checked here. The JSON shapes are set out in
// docs/orientation.md.
//
// Everything is a shape on a disc of radius 1, x to the right (east) and y
// up (north), in the lower hemisphere: points and lines for an app to draw as
// it likes, on a screen or on paper. Angles are in degrees, azimuth clockwise
// from north, plunge and dip down from the horizontal.

import { z } from "zod";
import { directionAngles, sectionDirection } from "./direction";
import type { Vec2 } from "./lasso";
import { Problem } from "./problem";
import type { Vec3 } from "./types";
import { rad } from "./vec";

/**
 * equal-area (Schmidt): densities read true. equal-angle (Wulff): angles and
 * circles keep their shape. There is no default: an app says which.
 */
export type StereonetProjection = "equal-area" | "equal-angle";

export interface OrientationSet {
  dipDirection: number;
  dip: number;
  /** How many Attitudes are in it. */
  count: number;
  /** Fisher's concentration: the larger, the tighter. Null where it has none. */
  concentration: number | null;
}

export interface OrientationSets {
  version: 1;
  sets: OrientationSet[];
  /** For each Attitude, in the order given, the index of its set, or -1. */
  assigned: number[];
  /** The search climbed from a sample: a very small set may be missing. */
  sampled: boolean;
}

export interface PoleDensity {
  version: 1;
  /** Degrees between rows and between columns; it divides 90. */
  step: number;
  /** A row per plunge, 0 to 90; in it a value per azimuth, 0 to under 360. 1 is an even spread. */
  values: number[][];
}

const setsSchema = z
  .object({
    version: z.literal(1),
    sets: z.array(
      z.object({
        dipDirection: z.number().min(0).lt(360),
        dip: z.number().min(0).max(90),
        count: z.int().min(0),
        concentration: z
          .number()
          .min(0)
          .nullish()
          .transform((v) => v ?? null),
      }),
    ),
    assigned: z.array(z.int().min(-1)),
    sampled: z.boolean(),
  })
  .refine((r) => r.assigned.every((i) => i < r.sets.length), {
    message: "assigned names a set that is not there",
  });

const densitySchema = z
  .object({
    version: z.literal(1),
    step: z.number().positive(),
    values: z.array(z.array(z.number().min(0))),
  })
  .superRefine((d, ctx) => {
    const fail = (message: string) => ctx.addIssue({ code: "custom", message });
    const rows = Math.round(90 / d.step);
    if (rows < 1 || Math.abs(rows * d.step - 90) > 1e-9) fail("step must divide 90");
    else if (d.values.length !== rows + 1 || d.values.some((r) => r.length !== 4 * rows))
      fail(`a step of ${d.step} needs ${rows + 1} rows of ${4 * rows} values`);
  });

function parse<T>(schema: z.ZodType<T>, json: unknown): T {
  const out = schema.safeParse(json);
  if (out.success) return out.data;
  const issue = out.error.issues[0];
  const where = issue?.path.length ? `${issue.path.join(".")}: ` : "";
  const reason = `${where}${issue?.message ?? "not the shape"}`;
  throw new Problem("orientation.invalid", `not valid orientation data: ${reason}`, { reason });
}

/** Orientation sets from parsed JSON; anything else throws `orientation.invalid` with `reason`. */
export const parseOrientationSets = (json: unknown): OrientationSets => parse(setsSchema, json);

/** A density from parsed JSON; anything else throws `orientation.invalid` with `reason`. */
export const parsePoleDensity = (json: unknown): PoleDensity => parse(densitySchema, json);

/**
 * Where a line of that azimuth and plunge falls. A line has two ends: one
 * given by its upper end (a negative plunge) falls where its lower one does.
 */
export function stereonetPoint(
  azimuth: number,
  plunge: number,
  projection: StereonetProjection,
): Vec2 {
  const up = plunge < 0;
  const half = rad(90 - Math.abs(plunge)) / 2;
  const r = projection === "equal-angle" ? Math.tan(half) : Math.SQRT2 * Math.sin(half);
  const a = rad(up ? azimuth + 180 : azimuth);
  return [r * Math.sin(a), r * Math.cos(a)];
}

/** The line that falls at a point, as under a cursor; null off the disc. */
export function stereonetDirection(
  [x, y]: Vec2,
  projection: StereonetProjection,
): { azimuth: number; plunge: number } | null {
  const r = Math.hypot(x, y);
  if (!(r <= 1)) return null;
  const half = projection === "equal-angle" ? Math.atan(r) : Math.asin(r / Math.SQRT2);
  // + 360 then %: atan2 gives -180 to 180
  const azimuth = r < 1e-12 ? 0 : ((Math.atan2(x, y) * 180) / Math.PI + 360) % 360;
  return { azimuth, plunge: Math.max(0, 90 - (half * 360) / Math.PI) };
}

/** Where the Pole of a plane of that Attitude falls. */
export const polePoint = (
  dipDirection: number,
  dip: number,
  projection: StereonetProjection,
): Vec2 => stereonetPoint(dipDirection + 180, 90 - dip, projection);

/** The Attitude of the plane whose Pole is that line: the inverse of `polePoint`'s. */
export const attitudeOfPole = (pole: {
  azimuth: number;
  plunge: number;
}): { dipDirection: number; dip: number } => ({
  dipDirection: (pole.azimuth + 180) % 360,
  dip: 90 - pole.plunge,
});

/** Half a turn from `from` through `down`, as `pieces` straight pieces. */
function arc(at: (turn: number) => Vec3, projection: StereonetProjection, pieces: number): Vec2[] {
  const out: Vec2[] = [];
  for (let i = 0; i <= pieces; i++) {
    const { azimuth, plunge } = directionAngles(at((Math.PI * i) / pieces));
    // the ends lie on the edge: a hair above the horizontal is not the other side
    out.push(stereonetPoint(azimuth, Math.max(0, plunge), projection));
  }
  return out;
}

/**
 * The great circle of a plane: from its strike on the edge, through its
 * steepest line, to the strike's other end.
 */
export function greatCircle(
  dipDirection: number,
  dip: number,
  projection: StereonetProjection,
  pieces = 90,
): Vec2[] {
  const strike = sectionDirection(dipDirection - 90, 0);
  const steepest = sectionDirection(dipDirection, dip);
  return arc(
    (t) => {
      const [c, s] = [Math.cos(t), Math.sin(t)];
      return [
        c * strike[0] + s * steepest[0],
        c * strike[1] + s * steepest[1],
        c * strike[2] + s * steepest[2],
      ];
    },
    projection,
    pieces,
  );
}

/**
 * The net's lines every `step` degrees, without its edge: the great circles
 * of planes striking north, and the small circles about north and south.
 */
export function stereonetNet(projection: StereonetProjection, step = 10, pieces = 60): Vec2[][] {
  const out: Vec2[][] = [];
  for (let a = step; a < 90 - 1e-9; a += step) {
    out.push(greatCircle(90, a, projection, pieces), greatCircle(270, a, projection, pieces));
    const [c, s] = [Math.cos(rad(a)), Math.sin(rad(a))];
    for (const side of [1, -1])
      out.push(arc((t) => [s * Math.cos(t), side * c, -s * Math.sin(t)], projection, pieces));
  }
  out.push([
    [0, 1],
    [0, -1],
  ]);
  out.push([
    [-1, 0],
    [1, 0],
  ]);
  return out;
}

/**
 * The lines where a density is `level`, found on its own grid and then
 * projected. A line that closes ends where it began; one that leaves the
 * net starts and ends on the edge.
 */
export function densityContours(
  density: PoleDensity,
  level: number,
  projection: StereonetProjection,
): Vec2[][] {
  const { step, values } = density;
  const rows = values.length;
  const cols = values[0]?.length ?? 0;
  const value = (r: number, c: number) => values[r]?.[c % cols] ?? 0;
  // A crossing is named by the grid's edge it is on: along a row, then between rows
  const along = (r: number, c: number) => r * cols + (c % cols);
  const between = (r: number, c: number) => (rows + r) * cols + (c % cols);
  const part = (a: number, b: number) => (level - a) / (b - a);
  const place = (edge: number): Vec2 => {
    const c = edge % cols;
    const r = Math.floor(edge / cols);
    if (r < rows)
      return stereonetPoint((c + part(value(r, c), value(r, c + 1))) * step, r * step, projection);
    const q = r - rows;
    return stereonetPoint(c * step, (q + part(value(q, c), value(q + 1, c))) * step, projection);
  };

  // every crossing joins at most two pieces, one from each cell beside its edge
  const next = new Map<number, number[]>();
  const join = (a: number, b: number) => {
    next.set(a, [...(next.get(a) ?? []), b]);
    next.set(b, [...(next.get(b) ?? []), a]);
  };
  for (let r = 0; r < rows - 1; r++)
    for (let c = 0; c < cols; c++) {
      const v = [value(r, c), value(r, c + 1), value(r + 1, c + 1), value(r + 1, c)] as const;
      const on = v.map((x) => x >= level);
      const edges = [along(r, c), between(r, c + 1), along(r + 1, c), between(r, c)] as const;
      const crossed = edges.filter((_, i) => on[i] !== on[(i + 1) % 4]);
      if (crossed.length === 2) join(crossed[0] as number, crossed[1] as number);
      else if (crossed.length === 4) {
        // a saddle: the middle says which two corners are joined
        const middle = (v[0] + v[1] + v[2] + v[3]) / 4 >= level;
        if (middle === on[0]) {
          join(edges[0], edges[1]);
          join(edges[2], edges[3]);
        } else {
          join(edges[3], edges[0]);
          join(edges[1], edges[2]);
        }
      }
    }

  const out: Vec2[][] = [];
  const seen = new Set<number>();
  const follow = (start: number) => {
    const line: number[] = [];
    for (let at: number | undefined = start; at !== undefined; ) {
      seen.add(at);
      line.push(at);
      at = next.get(at)?.find((e) => !seen.has(e));
    }
    const closed = line.length > 2 && next.get(start)?.includes(line.at(-1) as number);
    out.push((closed ? [...line, start] : line).map(place));
  };
  // the open lines first, each from an end, so none is begun in its middle
  for (const [edge, to] of next) if (to.length === 1 && !seen.has(edge)) follow(edge);
  for (const edge of next.keys()) if (!seen.has(edge)) follow(edge);
  return out;
}
