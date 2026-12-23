// Meshes written as files other programs open. Each writer gives the file's
// content; saving it is the app's. Coordinates are written so that they read
// back exactly, but for STL, which holds float32 alone.
//
// shortcut: OBJ and DXF are made as one string, which V8 holds up to about
// 500 MB (some five million triangles as DXF); stream them if a Mesh nears it.

import { checkMesh, type MeshData, type NamedMesh } from "./mesh";
import { Problem } from "./problem";

type Vec3 = [number, number, number];

/** Wavefront OBJ, an object to each Mesh. */
export function writeObj(meshes: readonly NamedMesh[]): string {
  const lines: string[] = [];
  let first = 1; // indices run on through the file, from 1
  for (const m of meshes) {
    checkMesh(m);
    const { vertices: v, faces: f } = m;
    lines.push(`o ${m.name.replace(/\s+/g, " ").trim() || "mesh"}`);
    for (let i = 0; i < v.length; i += 3) lines.push(`v ${v[i]} ${v[i + 1]} ${v[i + 2]}`);
    for (let i = 0; i < f.length; i += 3)
      lines.push(`f ${at(f, i) + first} ${at(f, i + 1) + first} ${at(f, i + 2) + first}`);
    first += v.length / 3;
  }
  return `${lines.join("\n")}\n`;
}

/**
 * Binary STL. It holds float32, so `origin` is taken off every coordinate
 * first: whole numbers just under the lowest corner unless given. It comes
 * back with the file, which has no place for it: tell whoever opens the file,
 * or the Mesh stands near zero. STL has no names either: all are one there.
 */
export function writeStl(
  meshes: readonly MeshData[],
  origin?: Vec3,
): { bytes: Uint8Array<ArrayBuffer>; origin: Vec3 } {
  meshes.forEach(checkMesh);
  const from = origin ?? lowest(meshes);
  if (!from.every(Number.isFinite))
    throw new Problem("mesh.invalid", "the origin is not finite", { reason: "origin" });
  const triangles = meshes.reduce((n, m) => n + m.faces.length / 3, 0);
  const bytes = new Uint8Array(84 + 50 * triangles);
  // not "solid", which begins the kind written as text
  bytes.set(new TextEncoder().encode("binary STL"));
  const out = new DataView(bytes.buffer);
  out.setUint32(80, triangles, true);
  let to = 84;
  const put = (p: Vec3) => {
    for (const c of p) {
      out.setFloat32(to, c, true);
      to += 4;
    }
  };
  for (const { vertices: v, faces: f } of meshes) {
    const corner = (i: number): Vec3 => {
      const k = at(f, i) * 3;
      return [at(v, k) - from[0], at(v, k + 1) - from[1], at(v, k + 2) - from[2]];
    };
    for (let i = 0; i < f.length; i += 3) {
      const [a, b, c] = [corner(i), corner(i + 1), corner(i + 2)];
      put(normal(a, b, c));
      put(a);
      put(b);
      put(c);
      to += 2; // no attributes
    }
  }
  return { bytes, origin: from };
}

/** DXF: a 3DFACE to each triangle, a layer to each Mesh, as mining and CAD programs read surfaces. */
export function writeDxf(meshes: readonly NamedMesh[]): string {
  const lines = ["0", "SECTION", "2", "ENTITIES"];
  const taken = new Set<string>();
  for (const m of meshes) {
    checkMesh(m);
    const layer = layerName(m.name, taken);
    const { vertices: v, faces: f } = m;
    for (let i = 0; i < f.length; i += 3) {
      lines.push("0", "3DFACE", "8", layer);
      // a triangle is a face whose fourth corner is its third
      for (const [k, corner] of [i, i + 1, i + 2, i + 2].entries()) {
        const p = at(f, corner) * 3;
        lines.push(`${10 + k}`, `${v[p]}`, `${20 + k}`, `${v[p + 1]}`, `${30 + k}`, `${v[p + 2]}`);
      }
    }
  }
  lines.push("0", "ENDSEC", "0", "EOF");
  return `${lines.join("\n")}\n`;
}

/** A name a DXF layer may have, and that no other here has: two alike would come back as one Mesh. */
function layerName(name: string, taken: Set<string>): string {
  const base =
    name
      // biome-ignore lint/suspicious/noControlCharactersInRegex: a line break would end the name and break the file
      .replace(/[\u0000-\u001f<>/\\":;?*|=,'`]/g, "_")
      .trim()
      // DXF's own way to write what is not ASCII, whatever code page it is opened in
      .replace(/[^\u0020-\u007e]/g, (c) => `\\U+${hex(c)}`) || "0";
  let out = base;
  // names there do not tell capitals apart
  for (let n = 2; taken.has(out.toUpperCase()); n++) out = `${base}_${n}`;
  taken.add(out.toUpperCase());
  return out;
}

const hex = (c: string) => c.charCodeAt(0).toString(16).toUpperCase().padStart(4, "0");

const at = (a: Float64Array | Uint32Array, i: number) => a[i] as number;

function lowest(meshes: readonly MeshData[]): Vec3 {
  const low: Vec3 = [Infinity, Infinity, Infinity];
  for (const { vertices: v } of meshes)
    for (let i = 0; i < v.length; i++) low[i % 3] = Math.min(low[i % 3] as number, at(v, i));
  return low.map((c) => (Number.isFinite(c) ? Math.floor(c) : 0)) as Vec3;
}

function normal(a: Vec3, b: Vec3, c: Vec3): Vec3 {
  const [ux, uy, uz] = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const [vx, vy, vz] = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
  const n: Vec3 = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
  const size = Math.hypot(...n) || 1; // a triangle of no area has none: zeros, as STL allows
  return [n[0] / size, n[1] / size, n[2] / size];
}
