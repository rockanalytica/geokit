// The mesh layer's own behaviour, without a GPU: how a view is applied, the
// line drawn where a plane cuts it, its place for an exploded view, and the
// one pick id it takes and gives back.

import { Plane, Vector3 } from "three";
import { describe, expect, it } from "vitest";
import { PickIdPool } from "../picking";
import type { Vec3 } from "../types";
import { MeshLayer, type MeshSource, type MeshView } from "./mesh";

// a unit tetrahedron, from the origin along each axis
const tetra = (): MeshSource => ({
  vertices: Float64Array.of(0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1),
  faces: Uint32Array.of(0, 1, 2, 0, 1, 3, 0, 2, 3, 1, 2, 3),
});
const view = (over: Partial<MeshView> = {}): MeshView => ({
  colour: "#ff0000",
  opacity: 1,
  mode: "smooth",
  ...over,
});

describe("MeshLayer", () => {
  it("draws the surface whole until a plane cuts it, then only the crossing", () => {
    const layer = new MeshLayer(tetra(), view());
    const [surface, crossing] = layer.object.children;
    expect(surface?.visible).toBe(true);
    expect(crossing?.visible).toBe(false);
    // z = 0.5, kept above
    layer.setCut({ normal: [0, 0, 1], distance: -0.5 });
    expect(surface?.visible).toBe(false);
    expect(crossing?.visible).toBe(true);
    const crossed = (
      crossing as unknown as { geometry: { getAttribute(n: string): { count: number } } }
    ).geometry.getAttribute("position").count;
    // three faces reach z = 0.5, one segment (two points) each
    expect(crossed).toBe(6);
    layer.setCut(null);
    expect(surface?.visible).toBe(true);
    layer.dispose();
  });

  it("applies a see-through view without writing depth", () => {
    const layer = new MeshLayer(tetra(), view({ opacity: 0.4, mode: "flat" }));
    const surface = layer.object.children[0] as unknown as {
      material: { transparent: boolean; depthWrite: boolean; opacity: number };
    };
    expect(surface.material.transparent).toBe(true);
    expect(surface.material.depthWrite).toBe(false);
    expect(surface.material.opacity).toBeCloseTo(0.4);
    layer.apply(view());
    expect(surface.material.transparent).toBe(false);
    expect(surface.material.depthWrite).toBe(true);
    layer.dispose();
  });

  it("places itself by its surface's centre of mass, inside its box", () => {
    const layer = new MeshLayer(tetra(), view());
    const p = layer.place();
    expect(p.min).toEqual([0, 0, 0]);
    expect(p.max).toEqual([1, 1, 1]);
    for (const c of p.centre) {
      expect(c).toBeGreaterThan(0);
      expect(c).toBeLessThan(1);
    }
    // the same answer, worked out once
    expect(layer.place()).toBe(p);
    layer.dispose();
  });

  it("takes one pick id, resolves it as the mesh, and gives it back", () => {
    const pool = new PickIdPool();
    const layer = new MeshLayer(tetra(), view(), { ids: pool, origin: [0, 0, 0] });
    expect(pool.outstanding).toBe(1);
    expect(layer.resolvePick(1)).toEqual({ kind: "mesh", position: null });
    expect(layer.resolvePick(2)).toBeNull();
    layer.dispose();
    expect(pool.outstanding).toBe(0);
  });

  it("gives where the pick ray meets the surface, World coordinates", () => {
    const at = 500_000;
    // a level square at z = 7, far from World zero
    const square: MeshSource = {
      vertices: new Float64Array([at, at, 7, at + 10, at, 7, at + 10, at + 10, 7, at, at + 10, 7]),
      faces: new Uint32Array([0, 1, 2, 0, 2, 3]),
    };
    const layer = new MeshLayer(square, view(), { ids: new PickIdPool(), origin: [at, at, 0] });
    const down = (x: number, y: number) => ({
      origin: [x, y, 100] as Vec3,
      direction: [0, 0, -1] as Vec3,
    });
    expect(layer.resolvePick(1, 0, down(at + 2, at + 3))).toEqual({
      kind: "mesh",
      position: [at + 2, at + 3, 7],
    });
    // the id pass saw it, but the ray misses: no place rather than a wrong one
    expect(layer.resolvePick(1, 0, down(at + 20, at + 3))).toEqual({
      kind: "mesh",
      position: null,
    });
    // moved for an exploded view: the place is where it is drawn
    layer.setOffset([0, 0, 5]);
    expect(layer.resolvePick(1, 0, down(at + 2, at + 3))).toEqual({
      kind: "mesh",
      position: [at + 2, at + 3, 12],
    });
    layer.setOffset([0, 0, 0]);
    // a Section clipping away everything below z = 10 (Scene coordinates): nothing drawn there
    layer.setClip([new Plane(new Vector3(0, 0, 1), -10)], false);
    expect(layer.resolvePick(1, 0, down(at + 2, at + 3))).toEqual({ kind: "mesh", position: null });
    layer.dispose();
  });
});

describe("a mesh far from World zero", () => {
  const origin: [number, number, number] = [500_000, 7_000_000, 0];
  const far = (): MeshSource => ({
    vertices: Float64Array.from(tetra().vertices, (v, i) => v + (origin[i % 3] ?? 0)),
    faces: tetra().faces,
  });

  it("gives the GPU Scene coordinates and tells its place in World coordinates", () => {
    const layer = new MeshLayer(far(), view(), { ids: new PickIdPool(), origin });
    const surface = layer.object.children[0] as unknown as {
      geometry: { getAttribute(n: string): { array: Float32Array } };
    };
    expect([...surface.geometry.getAttribute("position").array.slice(3, 6)]).toEqual([1, 0, 0]);
    const p = layer.place();
    expect(p.min).toEqual([500_000, 7_000_000, 0]);
    expect(p.max).toEqual([500_001, 7_000_001, 1]);
    layer.dispose();
  });
});
