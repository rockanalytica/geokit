// Longitude and latitude under the cursor: a World position turned into its
// CRS's own longitude and latitude, on the page, for display only (ADR 0001
// as amended). The CRS is not known here: Python's `crs_definition` resolves
// it once per project and the app hands its answer over unchanged.

import proj4 from "proj4";
import { z } from "zod";
import { Problem } from "./problem";
import type { Vec3 } from "./types";

/** A CRS as proj4js takes it: here always PROJJSON. */
type Projection = Parameters<typeof proj4>[0];

/** What `geokit_geo.crs_definition` gives: two PROJJSON objects and a name to show. */
export interface CrsDefinition {
  /** The CRS's horizontal part, PROJJSON. */
  crs: Record<string, unknown>;
  /** The CRS's own geographic CRS, PROJJSON: no datum shift on the way. */
  geographic: Record<string, unknown>;
  /** That geographic CRS's short name, to show beside the numbers: `SIRGAS 2000`. */
  datum: string;
}

const projjson = z.looseObject({ type: z.string() });
const definitionSchema = z.object({
  crs: projjson,
  geographic: projjson,
  datum: z.string().min(1),
});

/** Turns World positions into longitude and latitude on one CRS's datum. */
export interface LonLat {
  /** The datum the answers are on, to show beside the readout. */
  readonly datum: string;
  /**
   * `[longitude, latitude]`, decimal degrees, east and north positive, of a
   * World position (its height is not used); null where the position names
   * no place on Earth.
   */
  toLonLat(position: Vec3): [number, number] | null;
}

/**
 * A converter for one CRS, from what `crs_definition` gave: build it once
 * per project, then call `toLonLat` as often as the cursor moves. A
 * definition of the wrong shape fails with `crs.bad_definition`; one proj4js
 * cannot use, with `crs.not_on_page`, so the app hides the readout rather
 * than show a wrong number.
 */
export function lonLat(definition: unknown): LonLat {
  const parsed = definitionSchema.safeParse(definition);
  if (!parsed.success)
    throw new Problem("crs.bad_definition", "this is not what crs_definition gives", {
      reason: parsed.error.issues[0]?.message ?? "invalid",
    });
  const { crs, geographic, datum } = parsed.data;
  let convert: (x: number, y: number) => [number, number];
  try {
    const c = proj4(crs as unknown as Projection, geographic as unknown as Projection);
    convert = (x, y) => c.forward([x, y]) as [number, number];
  } catch (e) {
    throw new Problem(
      "crs.not_on_page",
      `the page cannot convert from ${String((crs as { name?: unknown }).name ?? "this CRS")}`,
      { reason: e instanceof Error && e.message ? e.message : String(e) },
    );
  }
  return {
    datum,
    toLonLat([x, y]) {
      if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
      let lon: number;
      let lat: number;
      try {
        [lon, lat] = convert(x, y);
      } catch {
        return null;
      }
      return Number.isFinite(lon) && Number.isFinite(lat) && Math.abs(lat) <= 90
        ? [lon, lat]
        : null;
    },
  };
}
