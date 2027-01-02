// DXF, the subset programs export surfaces in: 3DFACE entities (a
// triangle, or a quad when the fourth corner differs) and POLYLINE polyface
// meshes (flag 64: position VERTEXes, then face records whose 71–74 codes
// index them, 1-based, a negative index marking a hidden edge), grouped by
// layer. Entities are read wherever they sit — ENTITIES or a BLOCK placed by
// an INSERT — and an INSERT's own transform is not applied: the exporters we
// have seen place their block at the origin, unscaled.

import type { NamedMesh } from "./mesh";
import { Problem } from "./problem";

interface Bucket {
  verts: number[];
  faces: number[];
  index: Map<string, number>;
}

type Pair = [number, string];

function bucketFor(byLayer: Map<string, Bucket>, layer: string): Bucket {
  let bucket = byLayer.get(layer);
  if (!bucket) {
    bucket = { verts: [], faces: [], index: new Map() };
    byLayer.set(layer, bucket);
  }
  return bucket;
}

function cornerId(bucket: Bucket, x: number, y: number, z: number): number {
  const key = `${x},${y},${z}`;
  let id = bucket.index.get(key);
  if (id === undefined) {
    id = bucket.verts.length / 3;
    bucket.index.set(key, id);
    bucket.verts.push(x, y, z);
  }
  return id;
}

/** A face's corners as one triangle, or two; a corner given twice makes no face of its own. */
function addFace(bucket: Bucket, corners: readonly number[]) {
  const ids = corners.filter((id, k) => corners.indexOf(id) === k);
  const [a, b, c, d] = ids;
  if (a === undefined || b === undefined || c === undefined) return;
  bucket.faces.push(a, b, c);
  if (d !== undefined) bucket.faces.push(a, c, d);
}

/** What a DXF file's text says: what is not ASCII may be written `\U+00E9`. */
export const dxfText = (text: string) =>
  text.replace(/\\U\+([0-9a-f]{4})/gi, (_, h) => String.fromCharCode(Number.parseInt(h, 16)));
/** The layer an entity is on. */
const named = (codes: Map<number, string>) => dxfText(codes.get(8) ?? "0");

/**
 * The Meshes of a DXF file, one to a layer that has any, its name the
 * layer's; corners in one place are one vertex. None for a file with no
 * faces. Throws the Problem `dxf.invalid` for a corner that is not a place.
 */
export function parseDxf(text: string): NamedMesh[] {
  const lines = text.split(/\r?\n/);
  const byLayer = new Map<string, Bucket>();
  let i = 0;
  const next = (): Pair | null => {
    if (i + 1 >= lines.length) return null;
    const code = Number((lines[i] ?? "").trim());
    const value = (lines[i + 1] ?? "").trim();
    i += 2;
    return [code, value];
  };
  /** Read one entity's codes after its `0` line; returns the pair that ended it. */
  const entity = (): { codes: Map<number, string>; end: Pair | null } => {
    const codes = new Map<number, string>();
    let pair = next();
    while (pair && pair[0] !== 0) {
      codes.set(pair[0], pair[1]);
      pair = next();
    }
    return { codes, end: pair };
  };
  const num = (codes: Map<number, string>, code: number) => Number(codes.get(code) ?? "NaN");
  /** An entity's corner `k`, from 0. */
  const place = (codes: Map<number, string>, k: number) => {
    const p = [num(codes, 10 + k), num(codes, 20 + k), num(codes, 30 + k)] as const;
    if (!p.every(Number.isFinite))
      throw new Problem("dxf.invalid", "a vertex of the DXF file is not three numbers");
    return p;
  };

  let pair = next();
  while (pair) {
    if (pair[0] !== 0) {
      pair = next();
      continue;
    }
    if (pair[1] === "3DFACE") {
      const { codes, end } = entity();
      const bucket = bucketFor(byLayer, named(codes));
      const ids: number[] = [];
      for (let k = 0; k < 4; k++) {
        // some programs leave the fourth out of a triangle
        if (k === 3 && ![13, 23, 33].some((code) => codes.has(code))) break;
        ids.push(cornerId(bucket, ...place(codes, k)));
      }
      addFace(bucket, ids);
      pair = end;
      continue;
    }
    if (pair[1] === "POLYLINE") {
      const { codes, end } = entity();
      pair = end;
      if ((num(codes, 70) & 64) === 0) continue; // not a polyface mesh
      const bucket = bucketFor(byLayer, named(codes));
      const own: number[] = []; // this mesh's vertex ids, in file order
      while (pair && pair[0] === 0 && pair[1] === "VERTEX") {
        const v = entity();
        pair = v.end;
        const flag = num(v.codes, 70);
        if (flag & 64) {
          own.push(cornerId(bucket, ...place(v.codes, 0)));
        } else if (flag & 128) {
          const ids: number[] = [];
          for (const code of [71, 72, 73, 74]) {
            const raw = num(v.codes, code);
            if (!Number.isFinite(raw) || raw === 0) continue;
            const id = own[Math.abs(raw) - 1];
            if (id !== undefined) ids.push(id);
          }
          addFace(bucket, ids);
        }
      }
      continue; // `pair` is SEQEND or whatever followed
    }
    pair = next();
  }
  return [...byLayer.entries()]
    .filter(([, b]) => b.faces.length > 0)
    .map(([name, b]) => ({
      name,
      vertices: Float64Array.from(b.verts),
      faces: Uint32Array.from(b.faces),
    }));
}
