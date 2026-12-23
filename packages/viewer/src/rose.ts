// A rose diagram: how many directions fall in each sector of the compass,
// and the petals that show it, on a disc of radius 1 with x to the right
// (east) and y up (north). The app draws them. Azimuths are in degrees,
// clockwise from north.

import type { Vec2 } from "./lasso";
import { Problem } from "./problem";
import { rad } from "./vec";

export interface RoseSector {
  /** Degrees: it holds azimuths from `from` to under `to`. */
  from: number;
  to: number;
  /** The directions in it: their number, or the sum of their weights. */
  total: number;
}

/**
 * The compass in sectors of `width` degrees, the first from north. With
 * `axes` the azimuths are of lines with no sense, as strikes are: each counts
 * at both its ends, so the rose is the same turned half round.
 */
export function roseSectors(
  azimuths: ArrayLike<number>,
  options: { width?: number; axes?: boolean; weights?: ArrayLike<number> } = {},
): RoseSector[] {
  const { width = 10, axes = false, weights } = options;
  const count = Math.round((axes ? 180 : 360) / width) * (axes ? 2 : 1);
  if (!(width > 0) || count < 1 || Math.abs(count * width - 360) > 1e-9)
    throw new Problem(
      "rose.width",
      `a sector's width must divide ${axes ? 180 : 360} degrees, got ${width}`,
      { width, turn: axes ? 180 : 360 },
    );
  if (weights && weights.length !== azimuths.length)
    throw new Problem("rose.weights", "there must be one weight per direction");
  const out = Array.from({ length: count }, (_, i) => ({
    from: i * width,
    to: (i + 1) * width,
    total: 0,
  }));
  for (let i = 0; i < azimuths.length; i++) {
    const a = azimuths[i] as number;
    if (!Number.isFinite(a)) throw new Problem("rose.azimuth", "an azimuth is not finite");
    const at = Math.floor((((a % 360) + 360) % 360) / width) % count;
    const w = weights ? (weights[i] as number) : 1;
    (out[at] as RoseSector).total += w;
    if (axes) (out[(at + count / 2) % count] as RoseSector).total += w;
  }
  return out;
}

/**
 * Each sector's petal, a closed outline from the middle and back, empty for
 * an empty sector; the fullest reaches the edge. `area` makes a petal's area
 * follow its total, so that a full sector does not look fuller than it is;
 * `radius` makes its length do so.
 */
export function rosePetals(
  sectors: readonly RoseSector[],
  scale: "area" | "radius" = "area",
): Vec2[][] {
  const most = Math.max(0, ...sectors.map((s) => s.total));
  return sectors.map((s) => {
    if (!(s.total > 0)) return [];
    const r = scale === "area" ? Math.sqrt(s.total / most) : s.total / most;
    const pieces = Math.max(1, Math.ceil((s.to - s.from) / 2));
    const out: Vec2[] = [[0, 0]];
    for (let i = 0; i <= pieces; i++) {
      const a = rad(s.from + ((s.to - s.from) * i) / pieces);
      out.push([r * Math.sin(a), r * Math.cos(a)]);
    }
    out.push([0, 0]);
    return out;
  });
}
