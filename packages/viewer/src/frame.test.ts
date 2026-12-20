// World and Scene coordinates, far from World zero: where float32 alone fails.

import { describe, expect, it } from "vitest";
import {
  boundsToScene,
  chooseOrigin,
  planeToScene,
  pointToScene,
  pointToWorld,
  toScene,
} from "./frame";
import { keeps } from "./section";
import type { Vec3 } from "./types";

// a projected easting and northing, as a UTM zone gives them
const ORIGIN: Vec3 = [500_000, 7_000_000, 0];

describe("toScene", () => {
  it("keeps millimetres 7000 km from World zero, which float32 alone loses", () => {
    const world = Float64Array.of(500_123.456, 7_000_456.789, 812.345);
    const scene = toScene(world, ORIGIN);
    expect(scene[0]).toBeCloseTo(123.456, 3);
    expect(scene[1]).toBeCloseTo(456.789, 3);
    expect(scene[2]).toBeCloseTo(812.345, 3);
    // rounded to single first, the northing is off by tens of centimetres
    expect(Math.abs(Math.fround(7_000_456.789) - 7_000_456.789)).toBeGreaterThan(0.1);
  });

  it("drops a trailing coordinate that is not a whole triple", () => {
    expect(toScene([1, 2, 3, 4], [0, 0, 0])).toHaveLength(3);
  });
});

describe("points and boxes", () => {
  it("go to Scene coordinates and back unchanged", () => {
    const p: Vec3 = [500_010.25, 7_000_020.5, 30.125];
    expect(pointToWorld(pointToScene(p, ORIGIN), ORIGIN)).toEqual(p);
  });

  it("move a box by the origin", () => {
    const b = boundsToScene(
      { min: [500_000, 7_000_000, -5], max: [500_100, 7_000_200, 5] },
      ORIGIN,
    );
    expect(b).toEqual({ min: [0, 0, -5], max: [100, 200, 5] });
  });
});

describe("planeToScene", () => {
  it("keeps on the same side what the World plane keeps", () => {
    // keep what is east of easting 500 050
    const plane = { normal: [1, 0, 0] as Vec3, distance: -500_050 };
    const scene = planeToScene(plane, ORIGIN);
    expect(scene.distance).toBe(-50);
    for (const x of [500_049, 500_051]) {
      const w: Vec3 = [x, 7_000_010, 0];
      const spec = (p: typeof plane) => ({ planes: [p], intersect: false });
      expect(keeps(spec(scene), pointToScene(w, ORIGIN))).toBe(keeps(spec(plane), w));
    }
  });
});

describe("chooseOrigin", () => {
  it("takes the median easting and northing down to the kilometre, and z = 0", () => {
    const pts = [500_900, 7_000_100, 900, 501_400, 7_001_900, 950, 501_100, 7_000_800, 920];
    expect(chooseOrigin(pts)).toEqual([501_000, 7_000_000, 0]);
  });

  it("is not pulled away by a stray far point", () => {
    const pts = [500_100, 7_000_100, 0, 500_200, 7_000_200, 0, 9_999_999, 0, 0];
    expect(chooseOrigin(pts)).toEqual([500_000, 7_000_000, 0]);
  });

  it("is World zero with no finite point", () => {
    expect(chooseOrigin([])).toEqual([0, 0, 0]);
    expect(chooseOrigin([Number.NaN, Number.NaN, 0])).toEqual([0, 0, 0]);
  });
});
