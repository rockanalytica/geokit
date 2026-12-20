// Registrations, as Python fits them (ADR 0001): read, checked and applied
// here, never fitted. The JSON shape is set out in docs/registration.md, and
// both languages read the fixtures in fixtures/registration/.
//
// A Registration takes a Frame's own coordinates to World coordinates:
// World = linear · Frame + translation. A 2D model moves x and y and passes
// z through unchanged.

import { z } from "zod";
import { Problem } from "./problem";
import type { Vec3 } from "./types";

export type RegistrationModel = "similarity3d" | "similarity2d" | "affine2d";
/** control: in the fit; check: kept out, to measure it; link: placed by other Frames. */
export type RegistrationUse = "control" | "check" | "link";

export interface RegistrationPoint {
  id: string;
  use: RegistrationUse;
  /** The point in the Frame's own coordinates: 2 or 3 numbers, as the model. */
  frame: number[];
  /** Where it should be, World coordinates. */
  world: number[];
  /** Where the Registration puts it less `world`; null before a fit. */
  residual: number[] | null;
  /** A control point a robust fit left out. */
  rejected: boolean;
}

export interface Registration {
  version: 1;
  model: RegistrationModel;
  /** The World CRS as text; null when World coordinates are a reference Frame's own. */
  crs: string | null;
  /** n rows of n numbers, row-major. */
  linear: number[][];
  translation: number[];
  points: RegistrationPoint[];
  /** Root-mean-square residual length over the fit's points, and over the check points. */
  rms: { fit: number | null; check: number | null };
}

const DIMENSIONS: Record<RegistrationModel, number> = {
  similarity3d: 3,
  similarity2d: 2,
  affine2d: 2,
};

/** How many coordinates a model moves: 2 or 3. */
export const dimensionsOf = (model: RegistrationModel): number => DIMENSIONS[model];

const numbers = z.array(z.number());

const schema = z
  .object({
    version: z.literal(1),
    model: z.enum(["similarity3d", "similarity2d", "affine2d"]),
    crs: z.string().min(1).nullable(),
    linear: z.array(numbers).min(1),
    translation: numbers,
    points: z.array(
      z.object({
        id: z.string().min(1),
        use: z.enum(["control", "check", "link"]),
        frame: numbers,
        world: numbers,
        residual: numbers.nullish().transform((v) => v ?? null),
        rejected: z.boolean().optional().default(false),
      }),
    ),
    rms: z.object({
      fit: z
        .number()
        .min(0)
        .nullish()
        .transform((v) => v ?? null),
      check: z
        .number()
        .min(0)
        .nullish()
        .transform((v) => v ?? null),
    }),
  })
  .superRefine((r, ctx) => {
    const n = DIMENSIONS[r.model];
    const fail = (message: string) => ctx.addIssue({ code: "custom", message });
    if (r.linear.length !== n || r.linear.some((row) => row.length !== n))
      fail(`${r.model} needs a ${n} by ${n} linear part`);
    if (r.translation.length !== n) fail(`${r.model} needs ${n} translations`);
    const seen = new Set<string>();
    for (const p of r.points) {
      if (seen.has(p.id)) fail(`point ids must be unique: ${p.id}`);
      seen.add(p.id);
      if ([p.frame, p.world, p.residual ?? p.frame].some((v) => v.length !== n))
        fail(`point ${p.id} does not have ${n} coordinates`);
    }
  });

/**
 * A Registration from parsed JSON, checked against the shape; anything else
 * throws the Problem `registration.invalid` with `reason`.
 */
export function parseRegistration(json: unknown): Registration {
  const out = schema.safeParse(json);
  if (out.success) return out.data;
  const issue = out.error.issues[0];
  const where = issue?.path.length ? `${issue.path.join(".")}: ` : "";
  const reason = `${where}${issue?.message ?? "not the Registration shape"}`;
  throw new Problem("registration.invalid", `not a valid Registration: ${reason}`, { reason });
}

/** One point, Frame to World coordinates. */
export function applyToPoint(r: Registration, p: Vec3): Vec3 {
  const out = applyRegistration(r, p);
  return [out[0] as number, out[1] as number, out[2] as number];
}

/**
 * xyz triples, Frame to World coordinates, in double precision. A 2D model
 * passes z through unchanged.
 */
export function applyRegistration(r: Registration, xyz: ArrayLike<number>): Float64Array {
  const n = DIMENSIONS[r.model];
  const out = new Float64Array(xyz.length - (xyz.length % 3));
  const a = r.linear;
  const t = r.translation;
  for (let i = 0; i < out.length; i += 3) {
    const v = [xyz[i] ?? 0, xyz[i + 1] ?? 0, xyz[i + 2] ?? 0];
    out[i + 2] = v[2] as number;
    for (let row = 0; row < n; row++) {
      let s = t[row] ?? 0;
      const line = a[row] ?? [];
      for (let col = 0; col < n; col++) s += (line[col] ?? 0) * (v[col] as number);
      out[i + row] = s;
    }
  }
  return out;
}
