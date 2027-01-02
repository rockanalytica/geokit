import type { BufferGeometry, Mesh, ShaderMaterial } from "three";
import { Plane, Vector3 } from "three";
import { describe, expect, it } from "vitest";
import { PickIdPool } from "../picking";
import { Problem } from "../problem";
import type { Vec3 } from "../types";
import {
  type Polygon,
  PolygonLayer,
  type PolygonView,
  type Polyline,
  polygonTriangles,
} from "./polygons";

const X = 500_300;
const Y = 7_000_400;
const square = (x: number, side: number): Vec3[] => [
  [X + x, Y + x, 5],
  [X + x + side, Y + x, 5],
  [X + x + side, Y + x + side, 5],
  [X + x, Y + x + side, 5],
];
const lease: Polygon = { kind: "polygon", outline: square(0, 10), openings: [square(2, 4)] };
const road: Polyline = { kind: "polyline", corners: square(20, 10) };
const view = (over: Partial<PolygonView> = {}): PolygonView => ({
  colour: [
    [255, 0, 0],
    [0, 0, 255],
  ],
  fill: 0.3,
  highlight: null,
  ...over,
});
const make = (over: Partial<PolygonView> = {}) => {
  const ids = new PickIdPool();
  const origin: Vec3 = [500_000, 7_000_000, 0];
  const layer = new PolygonLayer([lease, road], view(over), { ids, origin });
  const [fill, edge, , strips] = layer.object.children as Mesh<BufferGeometry, ShaderMaterial>[];
  if (!fill || !edge || !strips) throw new Error("a part is missing");
  return { layer, ids, fill, edge, strips };
};
const area = (p: Polygon) => {
  const corners = [p.outline, ...p.openings].flat();
  const t = polygonTriangles(p).map((i) => new Vector3(...(corners[i] as Vec3)));
  let sum = 0;
  for (let i = 0; i < t.length; i += 3) {
    const [a, b, c] = t.slice(i, i + 3) as [Vector3, Vector3, Vector3];
    sum += b.clone().sub(a).cross(c.clone().sub(a)).length() / 2;
  }
  return sum;
};

describe("polygonTriangles", () => {
  it("fills the outline less its openings, lying or upright", () => {
    expect(area(lease)).toBeCloseTo(100 - 16, 6);
    const stand = (r: Vec3[]) => r.map(([x, y]): Vec3 => [X, x, y - Y]);
    const upright: Polygon = { ...lease, outline: stand(lease.outline), openings: [] };
    expect(area(upright)).toBeCloseTo(100, 6);
  });

  it("gives a figure 8 a fill, and a line none", () => {
    const [a, b, c, d] = square(0, 10) as [Vec3, Vec3, Vec3, Vec3];
    expect(polygonTriangles({ ...lease, outline: [a, c, b, d], openings: [] })).not.toEqual([]);
    expect(polygonTriangles({ ...lease, outline: [a, b, a], openings: [] })).toEqual([]);
  });
});

describe("PolygonLayer", () => {
  it("closes a Polygon's lines and not a Polyline's", () => {
    const { edge, strips } = make();
    // 4 edges round, 4 round the opening, 3 along the line
    expect(edge.geometry.getAttribute("position").count).toBe(11 * 2);
    expect(strips.geometry.getAttribute("position").count).toBe(11 * 6);
    const index = edge.geometry.getAttribute("aIndex");
    expect([index.getX(15), index.getX(16)]).toEqual([0, 1]);
  });

  it("draws the fill only where asked", () => {
    const { layer, fill } = make({ fill: 0 });
    expect(fill.visible).toBe(false);
    layer.apply(view());
    expect(fill.visible).toBe(true);
    expect(() => layer.apply(view({ colour: [[1, 2, 3]] }))).toThrow(Problem);
  });

  it("draws wide strips for its lines in the id pass alone, and names what is picked", () => {
    const { layer, ids, edge, strips } = make();
    expect([edge.visible, strips.visible]).toEqual([true, false]);
    layer.enterPick();
    expect([edge.visible, strips.visible]).toEqual([false, true]);
    layer.exitPick();
    expect([edge.visible, strips.visible]).toEqual([true, false]);
    expect(layer.resolvePick(2)).toEqual({ kind: "element", index: 1 });
    expect(layer.resolvePick(3)).toBeNull();
    layer.dispose();
    expect(ids.outstanding).toBe(0);
  });

  it("is clipped late, colour and id alike, and by a box cut out", () => {
    const { layer, fill, strips } = make();
    for (const m of [fill.material, strips.material])
      expect(m.fragmentShader).toContain("> plane.w + ( isOrthographic ? 1.0e-6 : 1.0e-4 )");
    layer.setClip([new Plane()], true);
    expect([fill, strips].map((m) => m.material.clippingPlanes?.length)).toEqual([1, 1]);
  });

  it("can hold none", () => {
    const layer = new PolygonLayer([], view({ colour: [1, 2, 3] }));
    expect(layer.resolvePick(1)).toBeNull();
    layer.dispose();
  });
});
