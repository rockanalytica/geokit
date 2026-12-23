import { describe, expect, it } from "vitest";
import type { Vec2 } from "./lasso";
import {
  lineSnaps,
  middleOfLine,
  nearestOnLine,
  nearestOnSegment,
  rayPlane,
  type SnapPlace,
  snap,
} from "./snap";
import type { Vec3 } from "./types";

const down = (x: number, y: number) => ({
  origin: [x, y, 5] as Vec3,
  direction: [0, 0, -1] as Vec3,
});

describe("nearestOnSegment", () => {
  it("finds where the ray passes nearest, and stops at the ends", () => {
    expect(nearestOnSegment([0, 0, 0], [2, 0, 0], down(1, 0))).toEqual({
      point: [1, 0, 0],
      t: 0.5,
    });
    expect(nearestOnSegment([0, 0, 0], [2, 0, 0], down(7, 0))).toEqual({ point: [2, 0, 0], t: 1 });
  });

  it("gives a place on it where it has no length, or runs along the ray", () => {
    expect(nearestOnSegment([3, 4, 5], [3, 4, 5], down(0, 0)).point).toEqual([3, 4, 5]);
    const { point } = nearestOnSegment([0, 0, 1], [0, 0, 3], down(0, 0));
    expect(point[2]).toBeGreaterThanOrEqual(1);
    expect(point[2]).toBeLessThanOrEqual(3);
  });
});

describe("along a line", () => {
  // an L: along x, then along y at x = 4
  const bent: Vec3[] = [
    [0, 0, 0],
    [4, 0, 0],
    [4, 3, 0],
  ];
  it("takes the nearer leg of a bend", () => {
    expect(nearestOnLine(bent, down(4, 2))).toEqual([4, 2, 0]);
    expect(nearestOnLine(bent, down(1, 0.5))).toEqual([1, 0, 0]);
    expect(nearestOnLine([[0, 0, 0]], down(0, 0))).toBeNull();
  });

  it("is halfway along it, not on its chord", () => {
    expect(middleOfLine(bent)).toEqual([3.5, 0, 0]);
    expect(middleOfLine([])).toBeNull();
    expect(
      middleOfLine([
        [1, 1, 1],
        [1, 1, 1],
      ]),
    ).toEqual([1, 1, 1]);
  });

  it("offers its ends, its middle and the nearest place", () => {
    expect(lineSnaps(bent, down(1, 0.5)).map((s) => s.kind)).toEqual([
      "end",
      "end",
      "middle",
      "line",
    ]);
    expect(lineSnaps([], down(0, 0))).toEqual([]);
    expect(lineSnaps([[1, 2, 3]], down(0, 0))).toEqual([{ kind: "end", point: [1, 2, 3] }]);
  });
});

describe("snap", () => {
  // the screen is the map, 10 px to a unit; below z = 0 is behind the camera
  const screen = (p: Vec3): Vec2 | null => (p[2] < 0 ? null : [p[0] * 10, p[1] * 10]);
  const place = (kind: string, x: number, z = 0): SnapPlace<string> => ({ kind, point: [x, 0, z] });

  it("takes the nearest within reach, the earlier of a tie", () => {
    const [a, b, c] = [place("vertex", 0.5), place("centre", 0.2), place("end", 0.2)];
    expect(snap([a, b, c], [0, 0], screen)).toBe(b);
    expect(snap([a], [0, 0], screen, 4)).toBeNull();
    expect(snap([], [0, 0], screen)).toBeNull();
  });

  it("prefers a line's end to the line, when both are within reach", () => {
    const [end, line] = [place("end", 0.7), place("line", 0.1)];
    expect(snap([line, end], [0, 0], screen)).toBe(end);
    expect(snap([end, line], [0, 0], screen)).toBe(end);
    expect(snap([line, end], [0, 0], screen, 5)).toBe(line);
  });

  it("leaves out what is behind the camera", () => {
    expect(snap([place("vertex", 0, -1)], [0, 0], screen)).toBeNull();
  });
});

describe("rayPlane", () => {
  it("meets the plane, or gives nothing for a ray along it", () => {
    expect(rayPlane(down(1, 2), [0, 0, 3], [0, 0, 1])).toEqual([1, 2, 3]);
    expect(rayPlane({ origin: [0, 0, 1], direction: [1, 0, 0] }, [0, 0, 3], [0, 0, 1])).toBeNull();
  });
});
