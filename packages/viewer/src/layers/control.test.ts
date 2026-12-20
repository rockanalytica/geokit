// Control points without a GPU: the arrows, the shapes, the colours, the
// ids, and a Registration's points made ready to draw.

import { describe, expect, it } from "vitest";
import { PickIdPool } from "../picking";
import { Problem } from "../problem";
import type { Registration } from "../registration";
import {
  ARROW_VERTICES,
  arrowLines,
  ControlPointLayer,
  type ControlPointView,
  type PlacedPoint,
  placedPoints,
  SHAPE,
} from "./control";

const view = (over: Partial<ControlPointView> = {}): ControlPointView => ({
  exaggeration: 1,
  highlight: null,
  ...over,
});

const at = (a: Float32Array, v: number) => [a[v * 3], a[v * 3 + 1], a[v * 3 + 2]];

const east: PlacedPoint = {
  id: "a",
  use: "control",
  world: [500_100, 7_000_200, 30],
  residual: [-0.004, 0, 0],
};
const up: PlacedPoint = { id: "b", use: "check", world: [0, 0, 0], residual: [0, 0, -2] };

describe("arrowLines", () => {
  it("runs from where the Registration puts the point to where it should be", () => {
    const l = arrowLines(east, 1000, [500_000, 7_000_000, 0]);
    expect(l).toHaveLength(ARROW_VERTICES * 3);
    // placed 4 mm west, drawn 4 m west; the head points east, at the point
    expect(at(l, 0)).toEqual([96, 200, 30]);
    expect(at(l, 1)).toEqual([100, 200, 30]);
    // the head: from the point, back a quarter of the arrow and out to each side
    expect(at(l, 2)).toEqual([100, 200, 30]);
    expect(at(l, 3)).toEqual([99, 199.5, 30]);
    expect(at(l, 5)).toEqual([99, 200.5, 30]);
  });

  it("gives an upright arrow a head that shows from the side", () => {
    const l = arrowLines(up, 1);
    expect(at(l, 0)).toEqual([0, 0, -2]);
    const barb = at(l, 3);
    expect(barb[2]).toBeCloseTo(-0.5);
    expect(Math.abs(barb[1] ?? 0)).toBeCloseTo(0.25);
  });

  it("collapses to the point when there is no residual", () => {
    const l = arrowLines({ ...east, residual: [0, 0, 0] }, 1);
    for (let v = 0; v < ARROW_VERTICES; v++) expect(at(l, v)).toEqual(east.world);
  });
});

describe("ControlPointLayer", () => {
  const all: PlacedPoint[] = [
    east,
    up,
    { id: "c", use: "link", world: [1, 1, 1], residual: [0, 0, 0] },
    { id: "d", use: "control", rejected: true, world: [2, 2, 2], residual: [1, 0, 0] },
  ];

  it("draws each use in its own shape", () => {
    const layer = new ControlPointLayer(all, view());
    expect([...layer.shapes]).toEqual([SHAPE.disc, SHAPE.square, SHAPE.diamond, SHAPE.ring]);
    layer.dispose();
  });

  it("colours by use, the highlighted point in its own colour", () => {
    const layer = new ControlPointLayer(all, view({ highlight: 1 }));
    const rgb = (i: number) => at(layer.pointColours, i).map((x) => Math.round((x ?? 0) * 255));
    expect(rgb(0)).toEqual([0, 114, 178]);
    expect(rgb(1)).toEqual([0, 229, 255]);
    expect(rgb(2)).toEqual([0, 158, 115]);
    layer.apply(view({ colours: { link: [1, 2, 3] } }));
    expect(rgb(1)).toEqual([230, 159, 0]);
    expect(rgb(2)).toEqual([1, 2, 3]);
    layer.dispose();
  });

  it("redraws its arrows when the exaggeration changes", () => {
    const layer = new ControlPointLayer([up], view());
    expect(at(layer.lineVertices, 0)).toEqual([0, 0, -2]);
    layer.apply(view({ exaggeration: 10 }));
    expect(at(layer.lineVertices, 0)).toEqual([0, 0, -20]);
    layer.dispose();
  });

  it("refuses a negative exaggeration and a point that is not finite", () => {
    const layer = new ControlPointLayer([up], view());
    expect(() => layer.apply(view({ exaggeration: -1 }))).toThrow(Problem);
    layer.dispose();
    expect(() => new ControlPointLayer([{ ...up, residual: [Number.NaN, 0, 0] }], view())).toThrow(
      Problem,
    );
  });

  it("takes one id per point, resolves them, and gives them back", () => {
    const pool = new PickIdPool();
    pool.take(2);
    const layer = new ControlPointLayer(all, view(), { ids: pool, origin: [0, 0, 0] });
    expect(pool.outstanding).toBe(6);
    expect(layer.resolvePick(2)).toBeNull();
    expect(layer.resolvePick(3)).toEqual({ kind: "element", index: 0 });
    expect(layer.resolvePick(6)).toEqual({ kind: "element", index: 3 });
    expect(layer.resolvePick(7)).toBeNull();
    layer.dispose();
    expect(pool.outstanding).toBe(2);
  });
});

describe("placedPoints", () => {
  it("gives a 2D Registration's points a height and keeps what each is for", () => {
    const r: Registration = {
      version: 1,
      model: "affine2d",
      crs: null,
      linear: [
        [1, 0],
        [0, 1],
      ],
      translation: [0, 0],
      points: [
        {
          id: "p",
          use: "check",
          frame: [0, 0],
          world: [5, 6],
          residual: [0.1, -0.2],
          rejected: false,
        },
        { id: "q", use: "control", frame: [1, 0], world: [7, 8], residual: null, rejected: true },
      ],
      rms: { fit: null, check: null },
    };
    expect(placedPoints(r, 40)).toEqual([
      { id: "p", use: "check", rejected: false, world: [5, 6, 40], residual: [0.1, -0.2, 0] },
      { id: "q", use: "control", rejected: true, world: [7, 8, 40], residual: [0, 0, 0] },
    ]);
  });
});
