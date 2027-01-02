import { describe, expect, it } from "vitest";
import { parseCsv } from "./csv";
import { parseDxfLines } from "./dxfLines";
import { type Place, type Polygon, selfCrossings } from "./lines";
import { proposeLineColumns, proposeLineKind, readLines } from "./lineTable";
import { Problem } from "./problem";

describe("selfCrossings", () => {
  const of = (outline: Place[], openings: Place[][] = []): Polygon => ({
    kind: "polygon",
    outline,
    openings,
  });

  it("finds the middle of a figure 8, upright and far from zero", () => {
    const eight = (
      [
        [0, 0],
        [10, 10],
        [10, 0],
        [0, 10],
      ] as const
    ).map(([a, z]): Place => [500_000 + a, 7_000_000, z]);
    const [at, ...more] = selfCrossings(of(eight));
    expect(more).toEqual([]);
    for (const [k, c] of [500_005, 7_000_000, 5].entries()) expect(at?.[k]).toBeCloseTo(c, 6);
  });

  it("finds an opening that leaves its outline, and none where lines only touch", () => {
    const square = (x: number, side: number): Place[] => [
      [x, x, 0],
      [x + side, x, 0],
      [x + side, x + side, 0],
      [x, x + side, 0],
    ];
    expect(selfCrossings(of(square(0, 10)))).toEqual([]);
    expect(selfCrossings(of(square(0, 10), [square(0, 5)]))).toEqual([]);
    expect(selfCrossings(of(square(0, 10), [square(5, 10)]))).toHaveLength(2);
    expect(selfCrossings(of(square(0, 10), [square(5, 10)]), 1)).toHaveLength(1);
  });
});

const dxf = (...pairs: (string | number)[]) =>
  ["0", "SECTION", "2", "ENTITIES", ...pairs, "0", "ENDSEC", "0", "EOF"].join("\r\n");
const light = (layer: string, flags: number, ...rest: (string | number)[]) => [
  ...["0", "LWPOLYLINE", "8", layer, "70", flags],
  ...rest,
];
const at = (...p: [number, number][]) => p.flatMap(([x, y]) => [10, x, 20, y]);
const vertex = (...p: Place) => ["0", "VERTEX", 10, p[0], 20, p[1], 30, p[2]];

describe("parseDxfLines", () => {
  it("tells closed from open, and takes ends that meet as closed", () => {
    const r = parseDxfLines(
      dxf(
        ...light("lease", 1, 38, 7, ...at([0, 0], [4, 0], [4, 4])),
        ...light("road", 0, ...at([0, 0], [4, 0], [4, 4])),
        ...light("ring", 0, ...at([0, 0], [4, 0], [4, 4], [0, 0])),
      ),
    );
    expect(r.polygons.map((p) => [p.name, p.outline.length])).toEqual([
      ["lease", 3],
      ["ring", 3],
    ]);
    expect(r.polygons[0]?.outline[1]).toEqual([4, 0, 7]);
    expect(r.polylines.map((p) => [p.name, p.corners.length])).toEqual([["road", 3]]);
    expect([r.left, r.warnings]).toEqual([[], []]);
  });

  it("reads a POLYLINE in space, a flat one by its own level, and a LINE", () => {
    const r = parseDxfLines(
      dxf(
        ...["0", "POLYLINE", "8", "pit", "70", 9, 30, 99],
        ...vertex(0, 0, 1),
        ...vertex(5, 0, 0),
        ...vertex(5, 5, 3),
        ...["0", "SEQEND", "0", "POLYLINE", "8", "flat", "70", 0, 30, 99],
        ...vertex(0, 0, 0),
        ...vertex(5, 0, 0),
        ...["0", "LINE", "8", "\\U+00E1rea", 10, 1, 20, 2, 30, 3, 11, 4, 21, 5, 31, 6],
      ),
    );
    expect(r.polygons[0]?.outline).toEqual([
      [0, 0, 1],
      [5, 0, 0],
      [5, 5, 3],
    ]);
    expect(r.polylines.map((p) => [p.name, p.corners])).toEqual([
      [
        "flat",
        [
          [0, 0, 99],
          [5, 0, 99],
        ],
      ],
      [
        "área",
        [
          [1, 2, 3],
          [4, 5, 6],
        ],
      ],
    ]);
  });

  it("follows arcs: two half circles make a circle, turning the way the bulge says", () => {
    const [circle] = parseDxfLines(
      dxf(...light("c", 1, 10, 9, 20, 5, 42, 1, 10, 1, 20, 5, 42, 1)),
    ).polygons;
    expect(circle?.outline).toHaveLength(72);
    for (const [x, y] of circle?.outline ?? []) expect(Math.hypot(x - 5, y - 5)).toBeCloseTo(4, 9);
    // to the left, leaving (9, 5): up
    expect(circle?.outline[1]?.[1]).toBeGreaterThan(5);
    const quarter = Math.tan(Math.PI / 8);
    const [arc] = parseDxfLines(
      dxf(...light("a", 0, 10, 1, 20, 0, 42, -quarter, 10, 0, 20, -1)),
    ).polylines;
    for (const [x, y] of arc?.corners ?? []) expect(Math.hypot(x, y)).toBeCloseTo(1, 9);
    expect(arc?.corners.at(-1)).toEqual([0, -1, 0]);
  });

  it("stands a line drawn on an upright plane up", () => {
    // facing south, -y: its x is the World's x and its y the World's z
    const r = parseDxfLines(
      dxf(...light("s", 1, 38, 8, ...at([1, 2], [3, 2], [3, 6])), ...[210, 0, 220, -1, 230, 0]),
    );
    expect(r.polygons[0]?.outline.map((p) => p.map((c) => c + 0))).toEqual([
      [1, -8, 2],
      [3, -8, 2],
      [3, -8, 6],
    ]);
  });

  it("says what it leaves out, and warns of blocks and crossings", () => {
    const r = parseDxfLines(
      dxf(
        ...light("two", 1, ...at([0, 0], [4, 0])),
        ...light("thin", 1, ...at([0, 0], [4, 0], [8, 0])),
        ...light("bad", 1, ...at([0, 0], [4, 0]), 10, "4,5", 20, 1),
        ...light("dot", 0, ...at([0, 0], [0, 0])),
        ...["0", "CIRCLE", "8", "well", 10, 0, 20, 0, 40, 3],
        ...light("eight", 1, ...at([0, 0], [4, 4], [4, 0], [0, 4])),
        ...["0", "BLOCK", "2", "B1"],
        ...light("in", 0, ...at([0, 0], [4, 4])),
        ...["0", "ENDBLK", "0", "BLOCK", "2", "*D1"],
        ...light("dimension", 0, ...at([0, 0], [4, 4])),
        ...["0", "ENDBLK"],
        ...light("frame", 1, 67, 1, ...at([0, 0], [4, 0], [4, 4])),
        // a surface is parseDxf's
        ...["0", "POLYLINE", "8", "mesh", "70", 64],
        ...vertex(0, 0, 0),
      ),
    );
    expect(r.left.map((l) => [l.name, l.reason])).toEqual([
      ["two", "too few corners"],
      ["thin", "no area"],
      ["bad", "not a number"],
      ["dot", "too few corners"],
      ["well", "curve"],
    ]);
    expect(r.left[0]?.at).toBe(5);
    expect(r.polygons.map((p) => p.name)).toEqual(["eight"]);
    expect(r.polylines.map((p) => p.name)).toEqual(["in"]);
    expect(r.warnings.map((w) => [w.of.name, w.reason, w.at])).toEqual([
      ["eight", "crosses itself", [2, 2, 0]],
      ["in", "in a block", undefined],
    ]);
  });

  it("gives none for what is not DXF, and refuses a binary one", () => {
    for (const text of ["", "not a DXF"])
      expect(parseDxfLines(text)).toEqual({ polygons: [], polylines: [], left: [], warnings: [] });
    expect(() => parseDxfLines("AutoCAD Binary DXF\r\n\x1a\0")).toThrow(Problem);
  });
});

describe("readLines", () => {
  const table = parseCsv(
    [
      "ID;Nome;Leste;Norte;Cota",
      "1;A;0;0;1,5",
      "1;A;4;0;1,5",
      "2;B;9;9;0",
      "1;A;4;4;1,5",
      "1;A;0;0;1,5",
      "2;B;9;;0",
      ";;1;1;1",
    ].join("\n"),
  );
  const columns = proposeLineColumns(table.header);

  it("proposes the columns, a name before a number, and the kind", () => {
    expect(columns).toEqual({ x: 2, y: 3, z: 4, name: 1 });
    expect(proposeLineKind(table, { x: 2, y: 3, name: 1 })).toBe("polygon");
    const open = parseCsv("x,y\n0,0\n4,0\n4,4");
    expect(proposeLineKind(open, { x: 0, y: 1 })).toBe("polyline");
  });

  it("gathers each name's rows in order, and leaves out a line with a bad corner", () => {
    const r = readLines(table, { x: 2, y: 3, z: 4, name: 1 }, "polygon");
    expect(r.polygons).toEqual([
      {
        kind: "polygon",
        name: "A",
        attributes: {},
        outline: [
          [0, 0, 1.5],
          [4, 0, 1.5],
          [4, 4, 1.5],
        ],
        openings: [],
      },
    ]);
    expect(r.left).toEqual([
      { name: "B", at: 7, reason: "not a number" },
      { name: "", at: 8, reason: "no name" },
    ]);
  });

  it("keeps the kind it is told, and closes what ends open", () => {
    const open = parseCsv("x,y\n0,0\n4,0\n4,4");
    expect(readLines(open, { x: 0, y: 1 }, "polygon").polygons[0]?.outline).toHaveLength(3);
    const asLine = readLines(table, { x: 2, y: 3, name: 1 }, "polyline");
    expect(asLine.polylines[0]?.corners).toHaveLength(4);
    expect(() => readLines(open, { x: 0, y: 5 }, "polygon")).toThrow(Problem);
  });
});
