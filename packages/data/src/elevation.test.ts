import { describe, expect, it } from "vitest";
import { atElevation, suggestElevation } from "./elevation";
import { flagInside } from "./flag";
import type { Place, Polygon, Polyline } from "./lines";

const ring = (x: number, side: number, z: number): Place[] => [
  [x, x, z],
  [x + side, x, z],
  [x + side, x + side, z],
  [x, x + side, z],
];
const high: Polygon & { name: string } = {
  kind: "polygon",
  name: "limit",
  outline: ring(0, 100, 10_000),
  openings: [ring(40, 10, 10_000)],
};
const line: Polyline = {
  kind: "polyline",
  corners: [
    [0, 0, 5],
    [0, 0, 9],
    [10, 0, 7],
  ],
};
const column = (x: number, ...zs: number[]) => zs.flatMap((z) => [x, x, z]);

describe("atElevation", () => {
  it("levels every corner of a copy, so that limits reach the data", () => {
    const low = atElevation(high, 500);
    expect(low).toEqual({ ...high, outline: ring(0, 100, 500), openings: [ring(40, 10, 500)] });
    expect(high.outline[0]).toEqual([0, 0, 10_000]);
    const limits = { before: 50, after: 50 };
    expect([...flagInside([20, 20, 520], high, [0, 0, -1], limits)]).toEqual([0]);
    expect([...flagInside([20, 20, 520], low, [0, 0, -1], limits)]).toEqual([1]);
  });

  it("drops a corner that falls on the one before", () => {
    expect(atElevation(line, 1).corners).toEqual([
      [0, 0, 1],
      [10, 0, 1],
    ]);
  });

  it("refuses what would leave nothing, and what is not an elevation", () => {
    const wall: Polygon = {
      kind: "polygon",
      outline: [
        [0, 0, 0],
        [50, 0, 0],
        [50, 0, 50],
        [0, 0, 50],
      ],
      openings: [],
    };
    const pole: Polyline = { kind: "polyline", corners: line.corners.slice(0, 2) };
    for (const shape of [wall, pole])
      expect(() => atElevation(shape, 1)).toThrow(
        expect.objectContaining({ code: "elevation.upright" }),
      );
    expect(() => atElevation(high, Number.NaN)).toThrow(
      expect.objectContaining({ code: "elevation.invalid" }),
    );
  });
});

describe("suggestElevation", () => {
  const centre: Place = [0, 0, 300];

  it("takes the median of the data within, across several sets, whatever lies elsewhere", () => {
    const sets = [
      column(50, 200, 210, -99_999),
      column(20, 220, 230),
      column(900, 1, 2, 3, 4, 5, 6),
    ];
    expect(suggestElevation(high, sets, centre)).toEqual({ elevation: 210, from: "data within" });
    expect(suggestElevation(line, [[5, 0, 42]])).toEqual({ elevation: 42, from: "data within" });
  });

  it("falls back to all the data, then the centre, then nothing", () => {
    expect(suggestElevation(high, [column(900, 1, 2, 3)], centre)).toEqual({
      elevation: 2,
      from: "all data",
    });
    const unknown = [[50, 50, Number.NaN], [Number.NaN, 50, 7], []];
    expect(suggestElevation(high, unknown, centre)).toEqual({ elevation: 300, from: "centre" });
    expect(suggestElevation(high, unknown)).toBeNull();
    expect(suggestElevation(high, [], [0, 0, Number.NaN])).toBeNull();
  });
});
