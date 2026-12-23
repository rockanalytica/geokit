import { describe, expect, it } from "vitest";
import { boundaryLoops } from "./boundary";
import type { MeshData } from "./mesh";

/** A level sheet of n × n unit squares at UTM coordinates, without the squares in `gaps`. */
function sheet(n: number, gaps: [number, number][] = [], shared = true): MeshData {
  const vertices: number[] = [];
  const faces: number[] = [];
  const at = new Map<string, number>();
  const corner = (x: number, y: number) => {
    const key = shared ? `${x},${y}` : `${vertices.length}`;
    const known = at.get(key);
    if (known !== undefined) return known;
    at.set(key, vertices.length / 3);
    vertices.push(500_300 + x, 7_000_400 + y, 820);
    return vertices.length / 3 - 1;
  };
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      if (gaps.some(([gx, gy]) => gx === x && gy === y)) continue;
      for (const t of [
        [0, 0, 1, 0, 1, 1],
        [0, 0, 1, 1, 0, 1],
      ])
        for (let k = 0; k < 6; k += 2)
          faces.push(corner(x + (t[k] as number), y + (t[k + 1] as number)));
    }
  return { vertices: Float64Array.from(vertices), faces: Uint32Array.from(faces) };
}
const lengths = (m: MeshData) => boundaryLoops(m).map((l) => l.length);

describe("boundaryLoops", () => {
  it("gives a sheet's outline, then its opening", () => {
    const loops = boundaryLoops(sheet(5, [[2, 2]]));
    expect(loops.map((l) => [l.length, l.closed, l.points.length / 3])).toEqual([
      [20, true, 20],
      [4, true, 4],
    ]);
    // the opening's own corners, as the Mesh has them
    const opening = loops[1]?.points ?? new Float64Array();
    expect(Math.min(...opening.filter((_, i) => i % 3 === 0))).toBe(500_302);
    expect(Math.max(...opening.filter((_, i) => i % 3 === 1))).toBe(7_000_403);
  });

  it("joins triangles that meet in space, however they are indexed", () => {
    expect(lengths(sheet(5, [[2, 2]], false))).toEqual([20, 4]);
  });

  it("walks the outline one step at a time, the way its triangles turn", () => {
    const [{ points: p } = { points: new Float64Array() }] = boundaryLoops(sheet(3));
    let area = 0;
    for (let i = 0; i < p.length; i += 3) {
      const j = (i + 3) % p.length;
      const [ax, ay, bx, by] = [p[i], p[i + 1], p[j], p[j + 1]] as [number, number, number, number];
      expect(Math.hypot(bx - ax, by - ay)).toBe(1);
      area += ((ax - 500_300) * (by - 7_000_400) - (bx - 500_300) * (ay - 7_000_400)) / 2;
    }
    expect(area).toBe(9);
  });

  it("keeps two openings that touch at a corner apart", () => {
    const gaps: [number, number][] = [
      [1, 1],
      [2, 2],
    ];
    expect(lengths(sheet(4, gaps))).toEqual([16, 4, 4]);
  });

  it("finds them where the triangles do not agree which way they turn", () => {
    const m = sheet(4, [[1, 1]]);
    for (let t = 0; t < m.faces.length; t += 9) m.faces.subarray(t, t + 3).reverse();
    expect(lengths(m)).toEqual([16, 4]);
  });

  it("gives none for a Mesh that closes, or that is empty", () => {
    const tetrahedron = {
      vertices: Float64Array.of(0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1),
      faces: Uint32Array.of(0, 2, 1, 0, 1, 3, 1, 2, 3, 0, 3, 2),
    };
    expect(boundaryLoops(tetrahedron)).toEqual([]);
    expect(boundaryLoops({ vertices: new Float64Array(), faces: new Uint32Array() })).toEqual([]);
  });

  it("gives an open line where three triangles share an edge", () => {
    // three leaves of a book, bound along 0–1
    const book = {
      vertices: Float64Array.of(0, 0, 0, 0, 0, 1, 1, 0, 0, 0, 1, 0, -1, 0, 0),
      faces: Uint32Array.of(0, 1, 2, 0, 1, 3, 0, 1, 4),
    };
    const loops = boundaryLoops(book);
    expect(loops.map((l) => l.closed).sort()).toEqual([false, true]);
    expect(loops.reduce((n, l) => n + l.length, 0)).toBeCloseTo(3 + 3 * Math.SQRT2);
  });

  it("gives such a line whole, wherever its edges come in the file", () => {
    // three strips bound along (0, 0)–(3, 0), three squares each
    const vertices: number[] = [];
    const faces: number[] = [];
    const row = (y: number, z: number) =>
      [0, 1, 2, 3].map((x) => vertices.push(x, y, z) / 3 - 1) as [number, number, number, number];
    const spine = row(0, 0);
    for (const edge of [row(1, 0), row(-1, 0), row(0, 1)])
      for (const i of [0, 1, 2] as const) {
        const [a, b, c, d] = [spine[i], spine[i + 1], edge[i + 1], edge[i]] as number[];
        faces.push(...([a, b, c, a, c, d] as number[]));
      }
    const turned = Array.from({ length: faces.length / 3 }, (_, t) =>
      faces.slice(t * 3, t * 3 + 3),
    );
    for (const f of [faces, turned.reverse().flat()]) {
      const mesh = { vertices: Float64Array.from(vertices), faces: Uint32Array.from(f) };
      expect(boundaryLoops(mesh).map((l) => [l.length, l.closed])).toEqual([
        [10, true],
        [5, false],
      ]);
    }
  });

  it("walks a long outline in a moment", () => {
    const from = performance.now();
    expect(lengths(sheet(300))).toEqual([1200]);
    expect(performance.now() - from).toBeLessThan(5000);
  });
});
