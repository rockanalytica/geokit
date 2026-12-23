import { readdirSync, readFileSync } from "node:fs";
import type { BufferGeometry, Mesh } from "three";
import { describe, expect, it } from "vitest";
import { PickIdPool } from "../picking";
import { Problem } from "../problem";
import type { Vec3 } from "../types";
import { type Facet, FacetLayer, type FacetView, facetTriangles, parseFacets } from "./facets";

// The fixtures Python reads too (docs/facets.md)
const root = new URL("../../../../fixtures/facets/", import.meta.url);
const read = (dir: string) =>
  readdirSync(new URL(dir, root)).map(
    (f) => [f, JSON.parse(readFileSync(new URL(`${dir}${f}`, root), "utf8"))] as const,
  );
const code = (f: () => unknown) => {
  try {
    f();
  } catch (e) {
    return e instanceof Problem ? e.code : e;
  }
  return null;
};

describe("Facet fixtures", () => {
  it.each(read("valid/"))("reads %s", (_, c) => {
    expect(parseFacets(c)).toEqual(c.facets);
  });

  it.each(read("invalid/"))("refuses %s", (_, c) => {
    expect(code(() => parseFacets(c))).toBe("facet.invalid");
  });
});

const X = 500_300;
const Y = 7_000_400;
/** A level square of side 2 about (x, 0) from the place above, at height z. */
const square = (x: number, z: number): Facet => ({
  dipDirection: 0,
  dip: 0,
  centre: [X + x, Y, z],
  outline: [
    [X + x - 1, Y - 1, z],
    [X + x + 1, Y - 1, z],
    [X + x + 1, Y + 1, z],
    [X + x - 1, Y + 1, z],
  ],
  count: 9,
  rms: 0,
});
const view = (over: Partial<FacetView> = {}): FacetView => ({
  colour: [255, 0, 0],
  opacity: 0.5,
  highlight: null,
  ...over,
});
const make = (over: Partial<FacetView> = {}) => {
  const ids = new PickIdPool();
  const origin: Vec3 = [500_000, 7_000_000, 0];
  const layer = new FacetLayer([square(0, 10), square(5, 20)], view(over), { ids, origin });
  const [fill, edge, crossing] = layer.object.children as Mesh<BufferGeometry>[];
  if (!fill || !edge || !crossing) throw new Error("a part is missing");
  return { layer, ids, fill, edge, crossing };
};
const colours = (m: Mesh<BufferGeometry>) => [...m.geometry.getAttribute("colour").array];

describe("facetTriangles", () => {
  it("fills an outline that is not convex, on a steep plane, far from zero", () => {
    // an L in the plane x = constant, 3 units of area
    const l: [number, number][] = [
      [0, 0],
      [2, 0],
      [2, 1],
      [1, 1],
      [1, 2],
      [0, 2],
    ];
    const f: Facet = {
      ...square(0, 0),
      dipDirection: 90,
      dip: 90,
      centre: [X, Y + 1, 801],
      outline: l.map(([y, z]) => [X, Y + y, 800 + z]),
    };
    const t = facetTriangles(f);
    expect(t).toHaveLength(4 * 3);
    let area = 0;
    for (let i = 0; i < t.length; i += 3) {
      const [a, b, c] = [t[i], t[i + 1], t[i + 2]].map((k) => l[k as number]) as [number, number][];
      if (!a || !b || !c) throw new Error("no corner");
      area += Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])) / 2;
    }
    expect(area).toBeCloseTo(3);
  });
});

describe("FacetLayer", () => {
  it("draws two triangles and four edges each, in Scene coordinates", () => {
    const { fill, edge, crossing } = make();
    expect(fill.geometry.getAttribute("position").count).toBe(2 * 6);
    expect(edge.geometry.getAttribute("position").count).toBe(2 * 8);
    expect(Math.max(...fill.geometry.getAttribute("position").array)).toBe(401);
    // the edge closes: its last point is its first
    const p = edge.geometry.getAttribute("position");
    expect([p.getX(7), p.getY(7)]).toEqual([p.getX(0), p.getY(0)]);
    expect(crossing.visible).toBe(false);
  });

  it("colours each, and the highlighted one apart", () => {
    const { layer, fill } = make();
    layer.apply(
      view({
        colour: [
          [255, 0, 0],
          [0, 0, 255],
        ],
        highlight: 0,
        highlightColour: [0, 255, 0],
      }),
    );
    expect(colours(fill).slice(0, 3)).toEqual([0, 1, 0]);
    expect(colours(fill).slice(-3)).toEqual([0, 0, 1]);
    expect(code(() => layer.apply(view({ colour: [[1, 2, 3]] })))).toBe("facet.colours");
  });

  it("is drawn only where a Section's plane crosses it, in its own colour", () => {
    const { layer, fill, edge, crossing } = make({
      colour: [
        [255, 0, 0],
        [0, 0, 255],
      ],
    });
    // through the second alone: x = 305 in the Scene
    layer.setCut({ normal: [1, 0, 0], distance: -305.5 });
    expect([fill.visible, edge.visible, crossing.visible]).toEqual([false, false, true]);
    const p = crossing.geometry.getAttribute("position");
    expect(p.count).toBe(4); // one piece per triangle
    for (let i = 0; i < p.count; i++) expect(p.getX(i)).toBeCloseTo(305.5);
    expect(colours(crossing).slice(0, 3)).toEqual([0, 0, 1]);
    layer.setCut(null);
    expect([fill.visible, edge.visible, crossing.visible]).toEqual([true, true, false]);
  });

  it("names a picked Facet by its index, and gives its ids back", () => {
    const { layer, ids } = make();
    expect(layer.resolvePick(2)).toEqual({ kind: "element", index: 1 });
    expect(layer.resolvePick(3)).toBeNull();
    layer.dispose();
    expect(ids.take(2)).toBe(1);
  });

  it("can hold none", () => {
    const layer = new FacetLayer([], view());
    layer.setCut({ normal: [1, 0, 0], distance: 0 });
    expect(layer.resolvePick(1)).toBeNull();
    layer.dispose();
  });
});
