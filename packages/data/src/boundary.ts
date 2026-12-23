// Where a Mesh ends: the edges only one of its triangles has, joined into
// loops — the outline of a sheet, and each opening in it. A Mesh that closes on
// itself has none.

import { checkMesh, type MeshData } from "./mesh";

export interface BoundaryLoop {
  /** Its corners in order, xyz interleaved, as the Mesh has them; the first is not given again at the end. */
  points: Float64Array;
  /** Along it, the last corner to the first included when closed. */
  length: number;
  /** False where three or more triangles share an edge and leave a line with two ends. */
  closed: boolean;
}

/**
 * The loops, the longest first: on a sheet its outline, usually, then its
 * openings. Vertices alike to `precision` decimals are one, so triangles that
 * meet in space meet here, however the file indexed them. Two loops that
 * touch at a corner stay two. Throws the Problem `mesh.invalid`.
 */
export function boundaryLoops(mesh: MeshData, precision = 6): BoundaryLoop[] {
  checkMesh(mesh);
  const { vertices, faces } = mesh;
  const { ids, first } = weld(vertices, precision);
  const n = first.length;

  // each edge by its two ends, whichever way it is walked; those met once are open
  const open = new Map<number, [number, number] | null>();
  for (let i = 0; i < faces.length; i += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => ids[faces[i + k] as number] as number) as [
      number,
      number,
      number,
    ];
    if (a === b || b === c || c === a) continue; // no area once welded
    for (const edge of [
      [a, b],
      [b, c],
      [c, a],
    ] as [number, number][]) {
      const key = Math.min(...edge) * n + Math.max(...edge);
      open.set(key, open.has(key) ? null : edge);
    }
  }

  // from each corner, the open edges at it, those that leave it first: the
  // way the triangles turn is kept where they agree
  const leaving = new Map<number, [number, number][]>();
  const arriving = new Map<number, [number, number][]>();
  const edges = [...open.values()].filter((e) => e !== null);
  for (const e of edges) {
    push(leaving, e[0], e);
    push(arriving, e[1], e);
  }
  // an open line's ends have an odd number of edges: begun from anywhere else,
  // the line would come out in pieces. Those it leaves by come first.
  const spare = (c: number) => (leaving.get(c)?.length ?? 0) - (arriving.get(c)?.length ?? 0);
  const ends = [...new Set(edges.flat())]
    .filter((c) => spare(c) % 2 !== 0)
    .sort((a, b) => spare(b) - spare(a));

  const used = new Set<[number, number]>();
  const step = (from: number): number | null => {
    for (const at of [leaving.get(from), arriving.get(from)]) {
      while (at?.length) {
        const e = at.pop() as [number, number];
        if (used.has(e)) continue;
        used.add(e);
        return e[0] === from ? e[1] : e[0];
      }
    }
    return null;
  };

  const loops: BoundaryLoop[] = [];
  const keep = (corners: readonly number[], closed: boolean) => {
    const points = new Float64Array(corners.length * 3);
    for (const [i, c] of corners.entries()) {
      const v = (first[c] as number) * 3;
      points.set(vertices.subarray(v, v + 3), i * 3);
    }
    loops.push({ points, length: lengthOf(points, closed), closed });
  };
  for (const start of [...ends, ...edges.map((e) => e[0])]) {
    const path = [start];
    const where = new Map([[start, 0]]);
    for (;;) {
      const next = step(path.at(-1) as number);
      if (next === null) break;
      const seen = where.get(next);
      if (seen === undefined) {
        where.set(next, path.length);
        path.push(next);
        continue;
      }
      // back at a corner of the path: that much of it is a loop
      const loop = path.splice(seen + 1);
      for (const c of loop) where.delete(c);
      keep([next, ...loop], true);
    }
    if (path.length > 1) keep(path, false);
  }
  return loops.sort((a, b) => b.length - a.length);
}

/** Each vertex's number once those in one place are one, and the first vertex of each. */
function weld(vertices: Float64Array, precision: number): { ids: Uint32Array; first: number[] } {
  const scale = 10 ** precision;
  const known = new Map<string, number>();
  const first: number[] = [];
  const ids = new Uint32Array(vertices.length / 3);
  for (let i = 0; i < ids.length; i++) {
    const key = Array.from(vertices.subarray(i * 3, i * 3 + 3), (c) =>
      Math.round(c * scale),
    ).join();
    let id = known.get(key);
    if (id === undefined) {
      id = first.length;
      known.set(key, id);
      first.push(i);
    }
    ids[i] = id;
  }
  return { ids, first };
}

function lengthOf(p: Float64Array, closed: boolean): number {
  let sum = 0;
  const n = p.length / 3;
  for (let i = closed ? 0 : 1; i < n; i++) {
    const [a, b] = [((i + n - 1) % n) * 3, i * 3];
    sum += Math.hypot(
      (p[b] as number) - (p[a] as number),
      (p[b + 1] as number) - (p[a + 1] as number),
      (p[b + 2] as number) - (p[a + 2] as number),
    );
  }
  return sum;
}

function push<K, V>(map: Map<K, V[]>, key: K, value: V) {
  const at = map.get(key);
  if (at) at.push(value);
  else map.set(key, [value]);
}
