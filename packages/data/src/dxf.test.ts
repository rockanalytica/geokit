import { describe, expect, it } from "vitest";
import { parseDxf } from "./dxf";
import { Problem } from "./problem";

const file = (...pairs: (string | number)[]) =>
  ["0", "SECTION", "2", "ENTITIES", ...pairs, "0", "ENDSEC", "0", "EOF"].join("\r\n");
const corner = (k: number, x: number, y: number, z: number) => [10 + k, x, 20 + k, y, 30 + k, z];
const face = (layer: string, ...p: [number, number, number][]) => [
  ...["0", "3DFACE", "8", layer],
  ...p.flatMap((c, k) => corner(k, ...c)),
];
const vertex = (flag: number, ...rest: (string | number)[]) => ["0", "VERTEX", "70", flag, ...rest];

describe("parseDxf", () => {
  it("makes two triangles of a quad, one of a face with a corner given twice", () => {
    const [a, b, c, d] = [
      [0, 0, 0],
      [1, 0, 0],
      [1, 1, 0],
      [0, 1, 0],
    ] as [number, number, number][];
    if (!a || !b || !c || !d) throw new Error();
    const [quad, last, first] = parseDxf(
      file(...face("quad", a, b, c, d), ...face("last", a, b, c, c), ...face("first", a, b, c, a)),
    );
    expect([...(quad?.faces ?? [])]).toEqual([0, 1, 2, 0, 2, 3]);
    expect(quad?.vertices).toHaveLength(4 * 3);
    expect([...(last?.faces ?? [])]).toEqual([0, 1, 2]);
    expect([...(first?.faces ?? [])]).toEqual([0, 1, 2]);
  });

  it("reads a polyface mesh, its hidden edges written as negative numbers", () => {
    const [m] = parseDxf(
      file(
        ...["0", "POLYLINE", "8", "top", "70", "64"],
        ...vertex(192, ...corner(0, 0, 0, 5)),
        ...vertex(192, ...corner(0, 2, 0, 5)),
        ...vertex(192, ...corner(0, 0, 2, 5)),
        ...vertex(128, "71", 1, "72", -2, "73", 3),
        ...["0", "SEQEND"],
      ),
    );
    expect(m).toEqual({
      name: "top",
      vertices: Float64Array.of(0, 0, 5, 2, 0, 5, 0, 2, 5),
      faces: Uint32Array.of(0, 1, 2),
    });
  });

  it("gives none for lines, or for what is not DXF", () => {
    expect(parseDxf(file("0", "LINE", "8", "a", ...corner(0, 0, 0, 0)))).toEqual([]);
    expect(parseDxf("not a DXF file")).toEqual([]);
    expect(parseDxf("")).toEqual([]);
  });

  it("refuses a face whose corner is not a place, but not one of three corners", () => {
    const three = face("a", [0, 0, 0], [1, 0, 0], [1, 1, 0]);
    expect(parseDxf(file(...three))[0]?.faces).toHaveLength(3);
    const comma = three.map((v, i) => (i === 5 ? "0,5" : v));
    expect(() => parseDxf(file(...comma))).toThrow(Problem);
    expect(() => parseDxf(file(...three, "13", "x", "23", 0, "33", 0))).toThrow(Problem);
    expect(() => parseDxf(file(...face("a", [0, 0, 0], [1, 0, 0])))).toThrow(Problem);
  });

  it("refuses a vertex that is not a place, which would move every face after it", () => {
    const text = file("0", "POLYLINE", "8", "a", "70", "64", ...vertex(192, "10", "x"));
    expect(() => parseDxf(text)).toThrow(Problem);
  });
});
