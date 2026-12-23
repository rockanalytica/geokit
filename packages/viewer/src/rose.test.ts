import { describe, expect, it } from "vitest";
import { Problem } from "./problem";
import { rosePetals, roseSectors } from "./rose";

const totals = (...a: Parameters<typeof roseSectors>) => roseSectors(...a).map((s) => s.total);

describe("roseSectors", () => {
  it("counts each direction once, whichever turn it is given in", () => {
    expect(totals([0, 45, 89.9, 90, 360, -1, 725], { width: 90 })).toEqual([5, 1, 0, 1]);
  });

  it("counts an axis at both ends", () => {
    expect(totals([10, 190, 100], { width: 90, axes: true })).toEqual([2, 1, 2, 1]);
  });

  it("adds weights", () => {
    expect(totals([10, 20, 100], { width: 180, weights: [2, 0.5, 3] })).toEqual([5.5, 0]);
  });

  it("refuses a width that does not go round", () => {
    expect(() => roseSectors([], { width: 7 })).toThrow(Problem);
    expect(() => roseSectors([], { width: 0 })).toThrow(Problem);
    expect(() => roseSectors([], { width: 120, axes: true })).toThrow(Problem);
    expect(() => roseSectors([Number.NaN])).toThrow(Problem);
    expect(() => roseSectors([1, 2], { weights: [1] })).toThrow(Problem);
  });
});

describe("rosePetals", () => {
  const sectors = roseSectors([10, 20, 30, 40, 100], { width: 90 });
  const reach = (p: number[][]) => Math.max(...p.map(([x, y]) => Math.hypot(x ?? 0, y ?? 0)));

  it("reaches the edge with the fullest, and follows the totals", () => {
    const area = rosePetals(sectors);
    expect(area.map((p) => p.length > 0)).toEqual([true, true, false, false]);
    expect(reach(area[0] ?? [])).toBeCloseTo(1);
    expect(reach(area[1] ?? [])).toBeCloseTo(0.5);
    expect(reach(rosePetals(sectors, "radius")[1] ?? [])).toBeCloseTo(0.25);
  });

  it("draws nothing for no directions", () => {
    expect(rosePetals(roseSectors([])).every((p) => p.length === 0)).toBe(true);
  });
});
