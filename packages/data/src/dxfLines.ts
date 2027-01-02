// The lines of a DXF file: LWPOLYLINE, POLYLINE and LINE entities, by layer.
// Surfaces are `parseDxf`'s. The arcs of a polyline become short straight
// pieces; circles, arcs, ellipses and splines on their own are left out and
// said so. An entity in a BLOCK is read where the block has it, as `parseDxf`
// does, with a warning: the INSERT that places it is not applied. What is on
// paper space (a sheet's frame) or draws a dimension is not data.

import { dxfText } from "./dxf";
import { cross, endsMeet, Gathering, type Place, type ReadLines, unit } from "./lines";
import { Problem } from "./problem";

interface Entity {
  type: string;
  /** Its line in the file, from 1. */
  at: number;
  codes: [number, string][];
}

function* entities(text: string): Generator<Entity> {
  const lines = text.split(/\r?\n/);
  let now: Entity | null = null;
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const code = Number(lines[i]);
    const value = (lines[i + 1] as string).trim();
    if (code === 0) {
      if (now) yield now;
      now = { type: value, at: i + 1, codes: [] };
    } else now?.codes.push([code, value]);
  }
  if (now) yield now;
}

const textOf = (e: Entity, code: number) => e.codes.find(([c]) => c === code)?.[1];
const number = (value: string | undefined, absent: number) =>
  value === undefined ? absent : value === "" ? Number.NaN : Number(value);
const numberOf = (e: Entity, code: number, absent = 0) => number(textOf(e, code), absent);

interface Vertex {
  at: Place;
  /** The tangent of a quarter of the arc's angle to the next vertex, positive to the left; 0 for a straight piece. */
  bulge: number;
}

/** Degrees of an arc to a straight piece: no farther from it than a thousandth of its radius. */
const STEP = 5;

/** The corners through the vertices, arcs in pieces; the piece that closes it too, though not its end. */
function unbent(vertices: readonly Vertex[], closed: boolean): Place[] {
  return vertices.flatMap(({ at: p, bulge }, i) => {
    const q = (vertices[i + 1] ?? (closed ? vertices[0] : undefined))?.at;
    if (!q || bulge === 0 || !Number.isFinite(bulge)) return [p];
    const angle = 4 * Math.atan(bulge);
    const pieces = Math.ceil(Math.abs(angle) / ((STEP * Math.PI) / 180));
    const k = (1 - bulge * bulge) / (4 * bulge);
    const cx = (p[0] + q[0]) / 2 - k * (q[1] - p[1]);
    const cy = (p[1] + q[1]) / 2 + k * (q[0] - p[0]);
    return Array.from({ length: pieces }, (_, s): Place => {
      if (s === 0) return p;
      const [cos, sin] = [Math.cos((angle * s) / pieces), Math.sin((angle * s) / pieces)];
      const [x, y] = [p[0] - cx, p[1] - cy];
      return [cx + x * cos - y * sin, cy + x * sin + y * cos, p[2] + ((q[2] - p[2]) * s) / pieces];
    });
  });
}

/** From a flat entity's own axes to the World's: DXF's "arbitrary axis" rule. */
function toWorld(e: Entity): (p: Place) => Place {
  const given: Place = [numberOf(e, 210), numberOf(e, 220), numberOf(e, 230, 1)];
  if (given[0] === 0 && given[1] === 0 && given[2] > 0) return (p) => p;
  const n = unit(given);
  const close = Math.abs(n[0]) < 1 / 64 && Math.abs(n[1]) < 1 / 64;
  const x = unit(cross(close ? [0, 1, 0] : [0, 0, 1], n));
  const y = cross(n, x);
  return (p) =>
    [0, 1, 2].map((k) => {
      const i = k as 0 | 1 | 2;
      return p[0] * x[i] + p[1] * y[i] + p[2] * n[i];
    }) as Place;
}

const CURVES = ["CIRCLE", "ARC", "ELLIPSE", "SPLINE"];

/**
 * The Polygons and Polylines of a DXF file, each named by its layer: a
 * Polygon where the file says it is closed, or where its ends meet. None for
 * a file with no lines. Throws the Problem `dxf.binary` for a binary DXF.
 */
export function parseDxfLines(text: string): ReadLines {
  if (text.startsWith("AutoCAD Binary DXF"))
    throw new Problem("dxf.binary", "this is a binary DXF file: save it as a text (ASCII) DXF");
  let block: string | null = null;
  const found = new Gathering(() => block !== null);
  const keep = (e: Entity, corners: Place[], closed: boolean) => {
    const named = { name: dxfText(textOf(e, 8) ?? "0"), attributes: {} };
    if (closed || endsMeet(corners)) found.polygon(named, e.at, corners);
    else found.polyline(named, e.at, corners);
  };
  const polyline = (head: Entity, parts: readonly Entity[]) => {
    const flags = numberOf(head, 70);
    if (flags & (16 | 64)) return; // a surface
    const closed = (flags & 1) !== 0;
    const inSpace = (flags & 8) !== 0;
    const level = numberOf(head, 30);
    const vertices = parts
      // 16: what steers a spline, not on the line
      .filter((v) => (numberOf(v, 70) & 16) === 0)
      .map((v): Vertex => {
        const z = numberOf(v, 30);
        return {
          // some programs give a flat line's level on its head alone
          at: [
            numberOf(v, 10, Number.NaN),
            numberOf(v, 20, Number.NaN),
            z === 0 && !inSpace ? level : z,
          ],
          bulge: inSpace ? 0 : numberOf(v, 42),
        };
      });
    const corners = unbent(vertices, closed);
    keep(head, inSpace ? corners : corners.map(toWorld(head)), closed);
  };

  let open: { head: Entity; parts: Entity[] } | null = null;
  for (const e of entities(text)) {
    if (open && e.type === "VERTEX") {
      open.parts.push(e);
      continue;
    }
    if (open) polyline(open.head, open.parts);
    open = null;
    if (e.type === "BLOCK") block = textOf(e, 2) ?? "";
    else if (e.type === "ENDBLK") block = null;
    // paper space, or a dimension's own drawing
    if (numberOf(e, 67) === 1 || block?.startsWith("*D") || block?.startsWith("*Paper")) continue;
    if (e.type === "POLYLINE") open = { head: e, parts: [] };
    else if (e.type === "LWPOLYLINE") {
      const level = numberOf(e, 38);
      const vertices: Vertex[] = [];
      for (const [code, value] of e.codes) {
        const last = vertices.at(-1);
        if (code === 10) vertices.push({ at: [number(value, 0), Number.NaN, level], bulge: 0 });
        else if (code === 20 && last) last.at[1] = number(value, 0);
        else if (code === 42 && last) last.bulge = number(value, 0);
      }
      const closed = (numberOf(e, 70) & 1) !== 0;
      keep(e, unbent(vertices, closed).map(toWorld(e)), closed);
    } else if (e.type === "LINE") {
      const end = (k: number): Place => [
        numberOf(e, 10 + k, Number.NaN),
        numberOf(e, 20 + k, Number.NaN),
        numberOf(e, 30 + k),
      ];
      found.polyline({ name: dxfText(textOf(e, 8) ?? "0"), attributes: {} }, e.at, [
        end(0),
        end(1),
      ]);
    } else if (CURVES.includes(e.type)) found.leave(dxfText(textOf(e, 8) ?? "0"), e.at, "curve");
  }
  if (open) polyline(open.head, open.parts);
  return found.result;
}
