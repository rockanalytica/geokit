import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { Vec2 } from "./lasso";
import { Problem } from "./problem";
import {
  attitudeOfPole,
  densityContours,
  greatCircle,
  type PoleDensity,
  parseOrientationSets,
  parsePoleDensity,
  polePoint,
  type StereonetProjection,
  stereonetDirection,
  stereonetNet,
  stereonetPoint,
} from "./stereonet";

// The fixtures Python reads too (docs/orientation.md)
const root = new URL("../../../fixtures/orientation/", import.meta.url);
const read = (dir: string) =>
  readdirSync(new URL(dir, root)).map(
    (f) => [f, JSON.parse(readFileSync(new URL(`${dir}${f}`, root), "utf8"))] as const,
  );
const parsers = { sets: parseOrientationSets, density: parsePoleDensity };
const parserOf = (c: { shape: keyof typeof parsers }) => parsers[c.shape];

const PROJECTIONS: StereonetProjection[] = ["equal-area", "equal-angle"];
const near = (a: Vec2 | undefined, b: Vec2, digits = 9) => {
  expect(a?.[0]).toBeCloseTo(b[0], digits);
  expect(a?.[1]).toBeCloseTo(b[1], digits);
};

describe("orientation fixtures", () => {
  it.each(read("valid/"))("reads %s", (_, c) => {
    expect(parserOf(c)(c.data)).toEqual(c.data);
  });

  it.each(read("invalid/"))("refuses %s", (_, c) => {
    let caught: unknown;
    try {
      parserOf(c)(c.data);
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(Problem);
    expect((caught as Problem).code).toBe("orientation.invalid");
  });
});

describe.each(PROJECTIONS)("%s", (projection) => {
  it("puts the vertical in the middle and the horizontal on the edge", () => {
    near(stereonetPoint(123, 90, projection), [0, 0]);
    near(stereonetPoint(90, 0, projection), [1, 0]);
    near(stereonetPoint(0, 0, projection), [0, 1]);
  });

  it("puts a line where its lower end falls", () => {
    near(stereonetPoint(30, -20, projection), stereonetPoint(210, 20, projection));
  });

  it("has an inverse", () => {
    for (let azimuth = 0; azimuth < 360; azimuth += 17)
      for (let plunge = 0; plunge < 90; plunge += 7) {
        const back = stereonetDirection(stereonetPoint(azimuth, plunge, projection), projection);
        // the edge itself may round to just off the disc
        if (plunge === 0 && !back) continue;
        expect(back?.azimuth).toBeCloseTo(azimuth, 9);
        expect(back?.plunge).toBeCloseTo(plunge, 9);
      }
    expect(stereonetDirection([0.8, 0.8], projection)).toBeNull();
    expect(stereonetDirection([Number.NaN, 0], projection)).toBeNull();
  });

  it("puts a Pole opposite to where its plane dips", () => {
    const p = polePoint(90, 30, projection);
    expect(p[0]).toBeLessThan(0);
    const line = stereonetDirection(p, projection);
    if (!line) throw new Error("off the disc");
    const back = attitudeOfPole(line);
    expect(back.dipDirection).toBeCloseTo(90, 9);
    expect(back.dip).toBeCloseTo(30, 9);
  });

  it("draws a great circle through its strike and its steepest line", () => {
    const line = greatCircle(120, 35, projection);
    near(line[0], stereonetPoint(30, 0, projection));
    near(line[45], stereonetPoint(120, 35, projection));
    near(line.at(-1), stereonetPoint(210, 0, projection));
    // a vertical plane is a straight line through the middle, a level one the edge
    for (const [x] of greatCircle(90, 90, projection)) expect(x).toBeCloseTo(0, 9);
    for (const [x, y] of greatCircle(0, 0, projection)) expect(Math.hypot(x, y)).toBeCloseTo(1, 9);
  });

  it("draws a net inside the disc", () => {
    const net = stereonetNet(projection, 30);
    expect(net).toHaveLength(2 * 4 + 2);
    for (const line of net)
      for (const [x, y] of line) expect(Math.hypot(x, y)).toBeLessThanOrEqual(1 + 1e-9);
  });
});

/** A density that only depends on the angle from one line, falling away from it. */
function about(azimuth: number, plunge: number, step = 5): PoleDensity {
  const at = (a: number, p: number) => {
    const [x, y] = [a, p].map((v) => (v * Math.PI) / 180) as Vec2;
    return [Math.sin(x) * Math.cos(y), Math.cos(x) * Math.cos(y), Math.sin(y)] as const;
  };
  const m = at(azimuth, plunge);
  const rows = 90 / step;
  return {
    version: 1,
    step,
    values: Array.from({ length: rows + 1 }, (_, r) =>
      Array.from({ length: 4 * rows }, (_, c) => {
        const d = at(c * step, r * step);
        return Math.abs(d[0] * m[0] + d[1] * m[1] + d[2] * m[2]);
      }),
    ),
  };
}

const closed = (line: Vec2[]) => {
  const [a, b] = [line[0] as Vec2, line.at(-1) as Vec2];
  return Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-9;
};

describe("densityContours", () => {
  const level = Math.cos((20 * Math.PI) / 180);

  it.each([
    ["in the net", 40, 50],
    ["across north, where azimuths begin again", 0, 45],
    ["round the middle", 77, 88],
  ])("closes round a peak %s", (_, azimuth, plunge) => {
    const lines = densityContours(about(azimuth, plunge), level, "equal-angle");
    expect(lines).toHaveLength(1);
    const line = lines[0] as Vec2[];
    expect(closed(line)).toBe(true);
    // each place on it is 20 degrees from the peak, to the grid's accuracy
    for (const p of line) {
      const d = stereonetDirection(p, "equal-angle");
      if (!d) throw new Error("off the disc");
      const r = Math.PI / 180;
      const cos =
        Math.sin(d.plunge * r) * Math.sin(plunge * r) +
        Math.cos(d.plunge * r) * Math.cos(plunge * r) * Math.cos((d.azimuth - azimuth) * r);
      expect(Math.acos(cos) / r).toBeCloseTo(20, 0);
    }
  });

  it("leaves by the edge and comes back on the other side", () => {
    const lines = densityContours(about(90, 5), level, "equal-area");
    expect(lines).toHaveLength(2);
    for (const line of lines) {
      expect(closed(line)).toBe(false);
      for (const end of [line[0], line.at(-1)] as Vec2[])
        expect(Math.hypot(...end)).toBeCloseTo(1, 9);
    }
  });

  it("has none above the highest value or below the lowest", () => {
    expect(densityContours(about(40, 50), 1.1, "equal-area")).toEqual([]);
    expect(densityContours(about(40, 50), -1, "equal-area")).toEqual([]);
  });
});
