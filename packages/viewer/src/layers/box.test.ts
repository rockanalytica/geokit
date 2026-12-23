import { OrthographicCamera, PerspectiveCamera } from "three";
import { describe, expect, it, vi } from "vitest";
import { NO_PICK_IDS } from "../picking";
import type { Bounds, Vec3 } from "../types";
import { unit } from "../vec";
import { CoordinateBoxLayer, coordinateBox } from "./box";

const box: Bounds = { min: [1000, 2000, 300], max: [1100, 2200, 350] };
const right: Vec3 = [Math.SQRT1_2, -Math.SQRT1_2, 0];

/** Every point of a list of line ends, as triples. */
const points = (xs: number[]) =>
  Array.from({ length: xs.length / 3 }, (_, i) => xs.slice(i * 3, i * 3 + 3));

describe("coordinateBox", () => {
  it("lines the faces away from the eye, and values the edges toward it", () => {
    const d = coordinateBox(box, unit([1, 1, 1]), right);
    // the far faces are the three at the low sides: every line lies on one of them
    for (const p of points(d.lines))
      expect(p[0] === 1000 || p[1] === 2000 || p[2] === 300).toBe(true);
    const east = d.values.filter((v) => v.axis === 0);
    expect(east.map((v) => v.value)).toEqual([1000, 1020, 1040, 1060, 1080, 1100]);
    // along the foot, on the side toward the eye
    for (const v of east) {
      expect(v.at[2]).toBe(300);
      expect(v.at[1]).toBeGreaterThan(2200);
    }
    const up = d.values.filter((v) => v.axis === 2);
    expect(up.map((v) => v.value)).toEqual([300, 310, 320, 330, 340, 350]);
  });

  it("draws no edge between two faces turned toward the eye, from above or below", () => {
    for (const z of [1, -1]) {
      const eye = unit([1, 1, z]);
      const d = coordinateBox(box, eye, right);
      const front = (k: number, v: number | undefined) =>
        v === ((eye[k] ?? 0) > 0 ? box.max[k] : box.min[k]);
      for (let s = 0; s < d.edges.length; s += 6) {
        const a = d.edges.slice(s, s + 3);
        const b = d.edges.slice(s + 3, s + 6);
        expect([0, 1, 2].filter((k) => front(k, a[k]) && front(k, b[k])).length).toBeLessThan(2);
      }
      // nine of the twelve edges: the three meeting at the nearest corner go
      expect(d.edges.length / 6 - d.values.length).toBe(9);
    }
  });

  it("looking down, lines the floor and values no elevation", () => {
    const d = coordinateBox(box, [0, 0, 1], [1, 0, 0]);
    for (const p of points(d.lines)) expect(p[2]).toBe(300);
    expect(new Set(d.values.map((v) => v.axis))).toEqual(new Set([0, 1]));
  });

  it("says how many decimals tell its values apart, and has no minus zero", () => {
    const d = coordinateBox({ min: [-0.1, 0, 0], max: [0.1, 1, 1] }, [0, 0, 1], [1, 0, 0]);
    const x = d.values.filter((v) => v.axis === 0);
    expect(x.map((v) => v.value.toFixed(v.decimals))).toEqual([
      "-0.10",
      "-0.05",
      "0.00",
      "0.05",
      "0.10",
    ]);
    expect(x.some((v) => Object.is(v.value, -0))).toBe(false);
  });

  it("values nothing along an axis with no length", () => {
    const flat = { min: [0, 0, 5], max: [10, 10, 5] } as Bounds;
    expect(coordinateBox(flat, unit([1, 1, 1]), right).values.some((v) => v.axis === 2)).toBe(
      false,
    );
  });
});

describe("CoordinateBoxLayer", () => {
  const frame = { ids: NO_PICK_IDS, origin: [1000, 2000, 0] as Vec3 };
  const camera = new PerspectiveCamera(45, 1, 1, 5000);
  camera.up.set(0, 0, 1);
  camera.position.set(500, 500, 800); // Scene coordinates
  camera.lookAt(50, 100, 325);

  it("draws in Scene coordinates and gives its values in World ones", () => {
    const layer = new CoordinateBoxLayer(frame);
    expect(layer.object.visible).toBe(false);
    layer.apply({ bounds: box }, camera);
    expect(layer.object.visible).toBe(true);
    const drawn = (
      layer.object.children[1] as unknown as {
        geometry: { getAttribute(n: string): { array: Float32Array } };
      }
    ).geometry.getAttribute("position").array;
    expect(Math.max(...drawn)).toBeLessThan(400);
    expect(layer.values.find((v) => v.axis === 1)?.at[1]).toBeGreaterThanOrEqual(2000);
    layer.apply({ bounds: null }, camera);
    expect(layer.object.visible).toBe(false);
    expect(layer.values).toEqual([]);
    layer.dispose();
  });

  it("sees by where a parallel camera looks, not where it stands", () => {
    const flat = new OrthographicCamera(-1, 1, 1, -1);
    flat.up.set(0, 1, 0);
    flat.position.set(-9000, 0, 10_000); // far to one side, looking straight down
    flat.lookAt(-9000, 0, 0);
    const layer = new CoordinateBoxLayer(frame);
    layer.apply({ bounds: box }, flat);
    expect(layer.values.some((v) => v.axis === 2)).toBe(false);
    layer.dispose();
  });

  it("builds nothing anew while the camera stands still, and lets go of what it replaces", () => {
    const layer = new CoordinateBoxLayer(frame);
    layer.apply({ bounds: box }, camera);
    const part = layer.object.children[1] as unknown as { geometry: { dispose(): void } };
    const first = part.geometry;
    layer.apply({ bounds: box }, camera);
    expect(part.geometry).toBe(first);
    const gone = vi.spyOn(first, "dispose");
    layer.apply({ bounds: { ...box, max: [1200, 2200, 350] } }, camera);
    expect(gone).toHaveBeenCalled();
    layer.dispose();
  });
});
