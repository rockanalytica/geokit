import { describe, expect, it } from "vitest";
import type { Place } from "./lines";
import { Problem } from "./problem";
import { readShapefile } from "./shapefile";

type Ring = [number, number, number?][];

/** A .shp of these records, each its parts; null for one with no shape. */
function shp(kind: number, records: (Ring[] | null)[]): Uint8Array {
  const bodies = records.map((parts) => {
    if (!parts) return new Uint8Array(4);
    const points = parts.flat();
    const hasZ = kind > 10 && kind < 20;
    const size = 44 + parts.length * 4 + points.length * 16;
    const body = new Uint8Array(size + (hasZ ? 16 + points.length * 8 : 0));
    const v = new DataView(body.buffer);
    v.setInt32(0, kind, true);
    v.setInt32(36, parts.length, true);
    v.setInt32(40, points.length, true);
    let from = 0;
    for (const [k, p] of parts.entries()) {
      v.setInt32(44 + k * 4, from, true);
      from += p.length;
    }
    const xy = 44 + parts.length * 4;
    for (const [k, [x, y, z]] of points.entries()) {
      v.setFloat64(xy + k * 16, x, true);
      v.setFloat64(xy + k * 16 + 8, y, true);
      if (hasZ) v.setFloat64(size + 16 + k * 8, z ?? 0, true);
    }
    return body;
  });
  const out = new Uint8Array(100 + bodies.reduce((n, b) => n + 8 + b.length, 0));
  const v = new DataView(out.buffer);
  v.setInt32(0, 9994);
  v.setInt32(32, kind, true);
  let at = 100;
  for (const [i, b] of bodies.entries()) {
    v.setInt32(at, i + 1);
    v.setInt32(at + 4, b.length / 2);
    out.set(b, at + 8);
    at += 8 + b.length;
  }
  return out;
}

const latin = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0));

/** A .dbf of these fields, [name, type, width], and rows of cells as they are written. */
function dbf(fields: [string, string, number][], rows: string[][], bytes = latin): Uint8Array {
  const head = 32 + fields.length * 32 + 1;
  const size = 1 + fields.reduce((n, f) => n + f[2], 0);
  const out = new Uint8Array(head + rows.length * size).fill(32, head);
  const v = new DataView(out.buffer);
  v.setUint32(4, rows.length, true);
  v.setUint16(8, head, true);
  v.setUint16(10, size, true);
  for (const [i, [name, type, width]] of fields.entries()) {
    out.set(latin(name), 32 + i * 32);
    out[32 + i * 32 + 11] = type.charCodeAt(0);
    out[32 + i * 32 + 16] = width;
  }
  out[head - 1] = 0x0d;
  for (const [r, row] of rows.entries()) {
    let at = head + r * size + 1;
    for (const [i, cell] of row.entries()) {
      out.set(bytes(cell), at);
      at += fields[i]?.[2] ?? 0;
    }
  }
  return out;
}

/** A square as a Shapefile has it: clockwise, its first corner given again. */
const square = (x: number, side: number): Ring => [
  [x, x],
  [x, x + side],
  [x + side, x + side],
  [x + side, x],
  [x, x],
];
const turned = (r: Ring): Ring => [...r].reverse();
const code = (f: () => unknown) => {
  try {
    f();
  } catch (e) {
    return e instanceof Problem ? e.code : e;
  }
  return null;
};

describe("readShapefile", () => {
  // the example the design was agreed on: three leases, one in two pieces
  it("gives a record's pieces apart, all with its name and attributes", () => {
    const r = readShapefile({
      shp: shp(5, [[square(0, 10)], [square(20, 10), square(40, 10)], [square(60, 10)]]),
      dbf: dbf(
        [
          ["ID", "N", 4],
          ["NOME", "C", 8],
          ["AREA", "F", 8],
          ["ACTIVE", "L", 1],
        ],
        [
          ["   1", "S\xe3o Jo", "  100.50", "T"],
          ["   2", "B", "********", "?"],
          ["   3", "", "", "N"],
        ],
      ),
      prj: 'PROJCS["SIRGAS 2000"]\n',
    });
    expect(r.polygons.map((p) => p.name)).toEqual(["São Jo", "B", "B", "3"]);
    expect(r.polygons[0]?.attributes).toEqual({ ID: 1, NOME: "São Jo", AREA: 100.5, ACTIVE: true });
    expect(r.polygons[2]?.attributes).toEqual({ ID: 2, NOME: "B", AREA: null, ACTIVE: null });
    expect(r.polygons[0]?.outline).toHaveLength(4);
    expect(r.crs).toBe('PROJCS["SIRGAS 2000"]');
    expect([r.left, r.warnings]).toEqual([[], []]);
  });

  it("gives each opening to the outline round it, whichever way the program turns them", () => {
    const rings = [
      turned(square(2, 2)),
      square(0, 30),
      square(40, 9),
      turned(square(42, 2)),
      turned(square(10, 15)),
      square(12, 5), // a piece within an opening
    ];
    for (const given of [rings, rings.map(turned)]) {
      const { polygons } = readShapefile({ shp: shp(5, [given]) });
      expect(polygons.map((p) => [p.outline.length, p.openings.length])).toEqual([
        [4, 2],
        [4, 1],
        [4, 0],
      ]);
    }
  });

  it("takes a ring within an outline for an opening, though it turns the same way", () => {
    const rings = [square(0, 100), square(40, 10), square(42, 2)];
    for (const given of [rings, rings.map(turned)]) {
      const { polygons } = readShapefile({ shp: shp(5, [given]) });
      expect(polygons.map((p) => p.openings.length)).toEqual([1, 0]);
    }
  });

  it("keeps pieces apart that share an edge, and an opening whose corners are all on its outline", () => {
    const beside: Ring = [
      [10, 2],
      [10, 8],
      [14, 8],
      [14, 2],
      [10, 2],
    ];
    const inscribed: Ring = [
      [0, 5],
      [5, 10],
      [10, 5],
      [5, 0],
      [0, 5],
    ];
    const openings = (...given: Ring[]) =>
      readShapefile({ shp: shp(5, [given]) }).polygons.map((p) => p.openings.length);
    expect(openings(square(0, 10), beside)).toEqual([0, 0]);
    expect(openings(square(0, 10), inscribed)).toEqual([1]);
  });

  it("passes over a record marked as deleted, the others keeping their own attributes", () => {
    const rows = dbf([["NAME", "C", 1]], [["A"], ["B"], ["C"]]);
    const shapes = shp(5, [[square(0, 1)], [square(10, 1)], [square(20, 1)]]);
    const size = 2;
    const head = rows.length - 3 * size;
    for (const [gone, names] of [
      [0, ["B", "C"]],
      [1, ["A", "C"]],
    ] as const) {
      const marked = rows.slice();
      marked[head + gone * size] = 0x2a;
      const r = readShapefile({ shp: shapes, dbf: marked });
      expect(r.polygons.map((p) => p.name)).toEqual(names);
      expect(r.polygons[1]?.outline[0]?.[0]).toBe(20);
      expect(r.left).toEqual([]);
    }
  });

  it("reads lines, with elevations", () => {
    const { polylines, crs } = readShapefile({
      shp: shp(13, [
        [
          [
            [1, 2, 3],
            [4, 5, 6],
          ],
          [
            [0, 0, 0],
            [1, 1, 1],
            [0, 0, 0],
          ],
        ],
      ]),
    });
    const corners: Place[][] = polylines.map((p) => p.corners);
    expect(corners[0]).toEqual([
      [1, 2, 3],
      [4, 5, 6],
    ]);
    // the file says it is a line, though its ends meet
    expect(corners[1]).toHaveLength(3);
    expect(crs).toBeNull();
  });

  it("reads names as the .cpg says, or as UTF-8 where they are", () => {
    const utf8 = (s: string) => new TextEncoder().encode(s);
    const one = (bytes: (s: string) => Uint8Array<ArrayBuffer>, cpg?: string) =>
      readShapefile({
        shp: shp(5, [[square(0, 1)]]),
        dbf: dbf([["NAME", "C", 9]], [["Açaí"]], bytes),
        ...(cpg === undefined ? {} : { cpg }),
      }).polygons[0]?.name;
    expect(one(utf8)).toBe("Açaí");
    expect(one(utf8, "65001")).toBe("Açaí");
    expect(one(latin, "ANSI 1252")).toBe("Açaí");
    expect(one(latin, "ISO-8859-1")).toBe("Açaí");
    expect(one(latin, "what is this")).toBe("Açaí");
  });

  it("says which records have no shape, or one that cannot be used", () => {
    const r = readShapefile({
      shp: shp(5, [null, [[[0, 0], [1, 1], [0, 0]]], [square(0, 1)]]), // biome-ignore format: short
    });
    expect(r.left).toEqual([
      { name: "1", at: 1, reason: "no geometry" },
      { name: "2", at: 2, reason: "too few corners" },
    ]);
    expect(r.polygons.map((p) => p.name)).toEqual(["3"]);
    // a shape of no parts is none either
    for (const kind of [3, 5])
      expect(readShapefile({ shp: shp(kind, [[]]) }).left).toEqual([
        { name: "1", at: 1, reason: "no geometry" },
      ]);
  });

  it("refuses points, a file cut short anywhere, and attributes of another file", () => {
    const whole = shp(15, [[square(0, 10)], [square(20, 10)]]);
    expect(code(() => readShapefile({ shp: whole }))).toBeNull();
    for (let n = 0; n < whole.length; n++) {
      // cut between two records, it is a whole file of fewer
      const short = n === 100 || n === 100 + (whole.length - 100) / 2;
      expect(
        code(() => readShapefile({ shp: whole.slice(0, n) })),
        `${n}`,
      ).toBe(short ? null : "shapefile.invalid");
    }
    expect(code(() => readShapefile({ shp: shp(1, []) }))).toBe("shapefile.kind");
    const rows = dbf([["A", "C", 1]], [["x"]]);
    expect(code(() => readShapefile({ shp: whole, dbf: rows }))).toBe("shapefile.invalid");
    for (let n = 0; n < rows.length; n++)
      expect(
        code(() => readShapefile({ shp: shp(5, [[square(0, 1)]]), dbf: rows.slice(0, n) })),
      ).toBe("shapefile.invalid");
  });
});
