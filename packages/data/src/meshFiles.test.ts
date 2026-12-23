import { describe, expect, it } from "vitest";
import { parseDxf } from "./dxf";
import type { MeshData, NamedMesh } from "./mesh";
import { writeDxf, writeObj, writeStl } from "./meshFiles";
import { Problem } from "./problem";

/** Two triangles over a square at UTM coordinates, to a tenth of a millimetre. */
const sheet = (name: string, z = 820.1234): NamedMesh => ({
  name,
  vertices: Float64Array.of(
    ...[500300.0001, 7000400.0002, z],
    ...[500301.5, 7000400.25, z],
    ...[500301.5, 7000401.75, z + 1],
    ...[500300, 7000401.75, z + 1],
  ),
  faces: Uint32Array.of(0, 1, 2, 0, 2, 3),
});
/** The corners of every triangle, in order, whatever indexes them. */
const corners = (m: MeshData) =>
  Array.from(m.faces, (v) => [...m.vertices.subarray(v * 3, v * 3 + 3)]);

function readObj(text: string) {
  const v: number[][] = [];
  const out: { name: string; corners: number[][] }[] = [];
  for (const [what, ...rest] of text.split("\n").map((l) => l.split(" "))) {
    if (what === "o") out.push({ name: rest.join(" "), corners: [] });
    if (what === "v") v.push(rest.map(Number));
    if (what === "f") out.at(-1)?.corners.push(...rest.map((i) => v[Number(i) - 1] ?? []));
  }
  return out;
}

describe("writeObj", () => {
  it("reads back exactly, each Mesh its own object", () => {
    const [a, b] = [sheet("upper"), sheet("lower one\n", 700)];
    expect(readObj(writeObj([a, b]))).toEqual([
      { name: "upper", corners: corners(a) },
      { name: "lower one", corners: corners(b) },
    ]);
  });
});

describe("writeStl", () => {
  const read = (bytes: Uint8Array<ArrayBuffer>) => {
    const d = new DataView(bytes.buffer);
    const triangles = d.getUint32(80, true);
    expect(bytes.length).toBe(84 + 50 * triangles);
    return Array.from({ length: triangles }, (_, t) =>
      Array.from({ length: 12 }, (_, k) => d.getFloat32(84 + t * 50 + k * 4, true)),
    );
  };

  it("keeps the shape by taking an origin off, and gives it back", () => {
    const m = sheet("a");
    const { bytes, origin } = writeStl([m, sheet("b", 700)]);
    expect(origin).toEqual([500300, 7000400, 700]);
    const t = read(bytes);
    expect(t).toHaveLength(4);
    const back = t.slice(0, 2).flatMap((n) => [n.slice(3, 6), n.slice(6, 9), n.slice(9, 12)]);
    for (const [i, c] of corners(m).entries())
      for (const k of [0, 1, 2])
        expect((back[i]?.[k] as number) + (origin[k] as number)).toBeCloseTo(c[k] as number, 4);
    // it faces up, and is not taken for STL as text
    expect(t[0]?.[2]).toBeGreaterThan(0.5);
    expect(new TextDecoder().decode(bytes.slice(0, 5))).not.toBe("solid");
  });

  it("takes the origin it is given, and writes no Mesh as none", () => {
    expect(writeStl([sheet("a")], [500000, 7000000, 0]).origin).toEqual([500000, 7000000, 0]);
    expect(writeStl([])).toEqual({ bytes: expect.any(Uint8Array), origin: [0, 0, 0] });
  });
});

describe("writeDxf", () => {
  it("passes through the reader as the same Meshes", () => {
    const [a, b] = [sheet("upper"), sheet("lower", 700)];
    const back = parseDxf(writeDxf([a, b]));
    expect(back.map((m) => m.name)).toEqual(["upper", "lower"]);
    expect(back.map(corners)).toEqual([corners(a), corners(b)]);
  });

  it("gives every Mesh a layer of its own, with a name a layer may have", () => {
    const names = ["Falha São João", "a/b:c", "A/B:C", "", "x\n0\nEOF"];
    const back = parseDxf(writeDxf(names.map((n) => sheet(n))));
    expect(back.map((m) => m.name)).toEqual(["Falha São João", "a_b_c", "A_B_C_2", "0", "x_0_EOF"]);
    // plain ASCII, whatever code page it is opened in
    expect(writeDxf(names.map((n) => sheet(n)))).toMatch(/^[\n\u0020-\u007e]*$/);
  });
});

describe("every writer", () => {
  it.each([
    { vertices: Float64Array.of(0, 0, 0), faces: Uint32Array.of(0, 0, 1) },
    { vertices: Float64Array.of(0, 0, Number.NaN), faces: Uint32Array.of(0, 0, 0) },
    { vertices: Float64Array.of(0, 0), faces: new Uint32Array() },
    { vertices: Float64Array.of(0, 0, 0), faces: Uint32Array.of(0, 0) },
  ])("refuses a Mesh that is not one: %#", (m) => {
    for (const write of [writeObj, writeStl, writeDxf])
      expect(() => write([{ ...m, name: "x" }])).toThrow(Problem);
  });
});
