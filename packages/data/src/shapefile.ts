// Shapefiles of lines and polygons, by ESRI's published description: the
// shapes (.shp), their attributes (.dbf), and the texts beside them that say
// the CRS (.prj) and the encoding of the attributes (.cpg).

import { findNameColumn } from "./attitudeTable";
import { Gathering, type Named, type Place, type ReadLines } from "./lines";
import { Problem } from "./problem";

export interface ShapefileParts {
  shp: Uint8Array;
  /** Absent: no attributes, and each named by its record number. */
  dbf?: Uint8Array;
  prj?: string;
  cpg?: string;
}

const invalid = (reason: string) =>
  new Problem("shapefile.invalid", `not a valid Shapefile: ${reason}`, { reason });
const viewOf = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);

/**
 * The Polygons or Polylines of a Shapefile, with their attributes, and its CRS
 * as its .prj says it, or null: nothing is reprojected. Each is named by the
 * first attribute that seems to be a name, else by its record number. A record
 * of several pieces gives one of each, all with its name and attributes. A
 * shape without elevations is at elevation 0, and a record marked as deleted is
 * passed over. Throws the Problems
 * `shapefile.invalid`, and `shapefile.kind` for one of points or surfaces.
 */
export function readShapefile(parts: ShapefileParts): ReadLines & { crs: string | null } {
  const { shp, dbf, prj, cpg } = parts;
  const view = viewOf(shp);
  if (shp.length < 100 || view.getInt32(0) !== 9994) throw invalid("its .shp has no header");
  const kind = view.getInt32(32, true);
  if (![0, 3, 5, 13, 15, 23, 25].includes(kind))
    throw new Problem("shapefile.kind", "this Shapefile holds no lines or polygons", { kind });

  const records: number[] = [];
  for (let at = 100; at < shp.length; ) {
    if (at + 12 > shp.length) throw invalid("its .shp is cut short");
    records.push(at);
    at += 8 + view.getInt32(at + 4) * 2;
    if (at > shp.length || at < (records.at(-1) as number) + 12)
      throw invalid("its .shp is cut short");
  }
  const rows = dbf ? readDbf(dbf, cpg) : null;
  if (rows && rows.length !== records.length)
    throw invalid(`${records.length} shapes, but ${rows.length} rows of attributes`);
  const nameAt = findNameColumn(Object.keys(rows?.find((r) => r) ?? {}));

  const found = new Gathering();
  for (const [i, at] of records.entries()) {
    if (rows?.[i] === null) continue; // deleted, though the file still holds it
    const attributes = rows?.[i] ?? {};
    const own = nameAt === undefined ? null : Object.values(attributes)[nameAt];
    const named: Named = { name: String(own ?? i + 1), attributes };
    const end = at + 8 + view.getInt32(at + 4) * 2;
    const rings = ringsAt(view, at + 8, end);
    if (!rings?.length) found.leave(named.name, i + 1, "no geometry");
    else if (kind % 10 === 3) for (const r of rings) found.polyline(named, i + 1, r);
    else for (const [outline, ...in_] of pieces(rings)) found.polygon(named, i + 1, outline, in_);
  }
  return { ...found.result, crs: prj?.trim() || null };
}

/** The lines of one record, or null where it has no shape. */
function ringsAt(view: DataView, at: number, end: number): Place[][] | null {
  const kind = view.getInt32(at, true);
  if (kind === 0) return null;
  if (at + 44 > end) throw invalid("a shape is cut short");
  const parts = view.getInt32(at + 36, true);
  const points = view.getInt32(at + 40, true);
  const xy = at + 44 + parts * 4;
  const z = xy + points * 16 + 16;
  const hasZ = kind === 13 || kind === 15;
  if (parts < 0 || points < 0 || xy + points * 16 > end || (hasZ && z + points * 8 > end))
    throw invalid("a shape is cut short");
  const starts = Array.from({ length: parts }, (_, k) => view.getInt32(at + 44 + k * 4, true));
  if (starts.some((s, k) => s < (starts[k - 1] ?? 0) || s > points))
    throw invalid("the parts of a shape are out of order");
  return starts.map((s, k) =>
    Array.from({ length: (starts[k + 1] ?? points) - s }, (_, j): Place => {
      const p = s + j;
      return [
        view.getFloat64(xy + p * 16, true),
        view.getFloat64(xy + p * 16 + 8, true),
        hasZ ? view.getFloat64(z + p * 8, true) : 0,
      ];
    }),
  );
}

/** Twice the area in plan, positive anticlockwise; from the first corner, or coordinates in the millions swamp it. */
function turn(ring: readonly Place[]): number {
  const [x0, y0] = ring[0] ?? [0, 0];
  let sum = 0;
  for (const [i, p] of ring.entries()) {
    const q = ring[(i + 1) % ring.length] as Place;
    sum += (p[0] - x0) * (q[1] - y0) - (q[0] - x0) * (p[1] - y0);
  }
  return sum;
}

function holds(ring: readonly Place[], [x, y]: readonly [number, number]): boolean {
  let inside = false;
  for (const [i, a] of ring.entries()) {
    const b = ring[(i + 1) % ring.length] as Place;
    if (a[1] > y !== b[1] > y && x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0])
      inside = !inside;
  }
  return inside;
}

/** A place inside a ring: the middle of its widest stretch, halfway up the tallest step between its corners. */
function within(ring: readonly Place[]): [number, number] {
  const ys = ring.map((p) => p[1]).sort((a, b) => a - b);
  let [y, tallest] = [ys[0] ?? 0, 0];
  for (const [i, top] of ys.entries()) {
    const low = ys[i - 1] ?? top;
    if (top - low > tallest) [y, tallest] = [(low + top) / 2, top - low];
  }
  const xs: number[] = [];
  for (const [i, a] of ring.entries()) {
    const b = ring[(i + 1) % ring.length] as Place;
    if (a[1] > y !== b[1] > y) xs.push(((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0]);
  }
  xs.sort((a, b) => a - b);
  let [x, widest] = [xs[0] ?? ring[0]?.[0] ?? 0, 0];
  for (let i = 0; i + 1 < xs.length; i += 2) {
    const [l, r] = [xs[i] as number, xs[i + 1] as number];
    if (r - l > widest) [x, widest] = [(l + r) / 2, r - l];
  }
  return [x, y];
}

/**
 * A record's rings as its separate pieces, each an outline and then its
 * openings. Outlines should turn clockwise and openings the other way, but
 * programs get it wrong, so what a ring lies within says which it is: an
 * opening is within an odd number of others, and is the smallest outline's of
 * those. Its inside is asked, not its corners, which may lie on another ring.
 */
function pieces(rings: readonly Place[][]): [Place[], ...Place[][]][] {
  const all = rings.map((ring, k) => {
    let [w, s, e, n] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const [x, y] of ring) {
      w = Math.min(w, x);
      s = Math.min(s, y);
      e = Math.max(e, x);
      n = Math.max(n, y);
    }
    return { k, ring, area: Math.abs(turn(ring)), at: within(ring), box: [w, s, e, n] as const };
  });
  const bySize = [...all].sort((a, b) => a.area - b.area);
  const round = all.map(({ area, at }) =>
    bySize.filter(
      ({ ring, area: larger, box: [w, s, e, n] }) =>
        larger > area && at[0] > w && at[0] < e && at[1] > s && at[1] < n && holds(ring, at),
    ),
  );
  const isOutline = (k: number) => (round[k]?.length ?? 0) % 2 === 0;
  const out = new Map<number, [Place[], ...Place[][]]>();
  for (const { k, ring } of all) if (isOutline(k)) out.set(k, [ring]);
  for (const { k, ring } of all) {
    if (isOutline(k)) continue;
    const of = round[k]?.find((o) => isOutline(o.k));
    // rings that cross may leave it none: kept as its own, never lost
    if (of) out.get(of.k)?.push(ring);
    else out.set(k, [ring]);
  }
  return [...out.values()];
}

/** How to read the texts of a .dbf: as its .cpg says, else as UTF-8 where that fits and Windows-1252 where not. */
function decoder(cpg = ""): (b: Uint8Array) => string {
  const said = cpg.trim().toLowerCase();
  const page = /^(?:ansi |cp|windows-)?(\d{3,5})$/.exec(said)?.[1];
  const known: Record<string, string> = { 65001: "utf-8", 88591: "windows-1252" };
  const encoding = page ? (known[page] ?? `windows-${page}`) : said;
  if (encoding)
    try {
      const d = new TextDecoder(encoding);
      return (b) => d.decode(b);
    } catch {
      // one the platform does not know: judged by the texts themselves
    }
  const strict = new TextDecoder("utf-8", { fatal: true });
  const western = new TextDecoder("windows-1252");
  return (b) => {
    try {
      return strict.decode(b);
    } catch {
      return western.decode(b);
    }
  };
}

/** The attributes of each row; null for one marked as deleted. */
function readDbf(dbf: Uint8Array, cpg?: string): (Named["attributes"] | null)[] {
  const view = viewOf(dbf);
  if (dbf.length < 33) throw invalid("its .dbf has no header");
  const count = view.getUint32(4, true);
  const head = view.getUint16(8, true);
  const size = view.getUint16(10, true);
  if (head > dbf.length || head + count * size > dbf.length) throw invalid("its .dbf is cut short");
  const text = decoder(cpg);
  const fields: { name: string; type: string; from: number; to: number }[] = [];
  let from = 1; // after the mark of a deleted row
  for (let at = 32; at + 32 <= head && dbf[at] !== 0x0d; at += 32) {
    const raw = dbf.subarray(at, at + 11);
    const ended = raw.indexOf(0);
    const to = from + (dbf[at + 16] as number);
    fields.push({
      name: text(ended < 0 ? raw : raw.subarray(0, ended)).trim(),
      type: String.fromCharCode(dbf[at + 11] as number),
      from,
      to,
    });
    from = to;
  }
  if (from > size && count > 0) throw invalid("the fields of its .dbf do not fit its rows");
  return Array.from({ length: count }, (_, i) => {
    const row = head + i * size;
    if (dbf[row] === 0x2a) return null;
    return Object.fromEntries(
      fields.map(({ name, type, from, to }) => {
        const cell = text(dbf.subarray(row + from, row + to))
          .replaceAll("\0", "")
          .trim();
        return [name, cellValue(type, cell)];
      }),
    );
  });
}

/** A cell by its field's type; one left blank, or filled with asterisks where a number did not fit, is null. */
function cellValue(type: string, cell: string): string | number | boolean | null {
  if (cell === "") return null;
  if (type === "N" || type === "F") return Number.isFinite(Number(cell)) ? Number(cell) : null;
  if (type === "L") return /^[ty]$/i.test(cell) ? true : /^[fn]$/i.test(cell) ? false : null;
  return cell;
}
