// A drawing's outlines often sit at an elevation that means nothing: 0, or a
// placeholder far above the data. Here is another for them, and a level to propose.

import { type Place, type Polygon, type Polyline, spread, tidy } from "./lines";
import { Problem } from "./problem";

/**
 * A copy with every corner at one elevation, World units; its name and
 * attributes are kept. Corners that then fall on the one before go.
 *
 * Throws the Problems `elevation.invalid` (not a number) and
 * `elevation.upright`: seen from above it is a line, or for a Polyline a
 * point, so nothing would be left of it.
 */
export function atElevation<T extends Polygon | Polyline>(shape: T, elevation: number): T {
  if (!Number.isFinite(elevation))
    throw new Problem("elevation.invalid", "the elevation must be a number");
  const level = (corners: readonly Place[], closed: boolean) =>
    tidy(
      corners.map(([x, y]): Place => [x, y, elevation]),
      closed,
    );
  const upright = () =>
    new Problem("elevation.upright", "the shape stands upright: at one elevation it has no extent");
  if (shape.kind === "polyline") {
    const corners = level(shape.corners, false);
    if (corners.length < 2) throw upright();
    return { ...shape, corners };
  }
  const outline = level(shape.outline, true);
  // as flagInside tells a Polygon seen from its edge
  if (outline.length < 3 || spread(outline).across < 1e-3 * spread(shape.outline).across)
    throw upright();
  return { ...shape, outline, openings: shape.openings.map((o) => level(o, true)) };
}

export interface SuggestedElevation {
  elevation: number;
  /** What it was taken from: the data in the box round the shape seen from above, all the data, or the centre. */
  from: "data within" | "all data" | "centre";
}

/**
 * An elevation to propose for a shape, for a person to confirm: the median of
 * the data in the box round it seen from above, so that a few stray heights do
 * not count; with none there, of all the data; with no data, the elevation of
 * `centre`, the middle of the project. Null when there is nothing to go by.
 *
 * `data` is a list of xyz interleaved, World coordinates: points, or Blocks by
 * their centres. A place with a coordinate that is not a number is passed
 * over. The Scene origin is no `centre`: its elevation is always 0.
 *
 * Time grows as sorting the places does.
 */
export function suggestElevation(
  shape: Polygon | Polyline,
  data: readonly ArrayLike<number>[],
  centre?: Place,
): SuggestedElevation | null {
  let [x0, x1, y0, y1] = [Infinity, -Infinity, Infinity, -Infinity];
  for (const [x, y] of shape.kind === "polygon" ? shape.outline : shape.corners) {
    x0 = Math.min(x0, x);
    x1 = Math.max(x1, x);
    y0 = Math.min(y0, y);
    y1 = Math.max(y1, y);
  }
  const within = median(data, (x, y) => x >= x0 && x <= x1 && y >= y0 && y <= y1);
  if (within !== null) return { elevation: within, from: "data within" };
  const all = median(data, () => true);
  if (all !== null) return { elevation: all, from: "all data" };
  const middle = centre?.[2];
  return middle !== undefined && Number.isFinite(middle)
    ? { elevation: middle, from: "centre" }
    : null;
}

/** The median elevation of the places `counts` takes; one of theirs, never between two. */
function median(data: readonly ArrayLike<number>[], counts: (x: number, y: number) => boolean) {
  const heights = new Float64Array(data.reduce((n, d) => n + Math.floor(d.length / 3), 0));
  let n = 0;
  for (const d of data)
    for (let i = 0; i + 2 < d.length; i += 3) {
      const [x, y, z] = [d[i] as number, d[i + 1] as number, d[i + 2] as number];
      if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z) && counts(x, y))
        heights[n++] = z;
    }
  return n ? (heights.subarray(0, n).sort()[n >> 1] as number) : null;
}
