import { describe, expect, it } from "vitest";
import { flagInside, polygonCentre } from "./flag";
import type { Place, Polygon } from "./lines";
import { Problem } from "./problem";

const DOWN: Place = [0, 0, -1];
const NORTH: Place = [0, 1, 0];
const polygon = (outline: Place[], openings: Place[][] = []): Polygon => ({
  kind: "polygon",
  outline,
  openings,
});
const flags = (p: Polygon, direction: Place, places: Place[], limits = {}) =>
  [...flagInside(Float64Array.from(places.flat()), p, direction, limits)].join("");
const code = (f: () => unknown) => {
  try {
    f();
  } catch (e) {
    return e instanceof Problem ? e.code : e;
  }
  return null;
};
const X = 500_000;
const Y = 7_000_000;
/** A square of this side, its lower left corner at (x, y) from there, its corners at different heights. */
const square = (x: number, y: number, side: number): Place[] => [
  [X + x, Y + y, 10],
  [X + x + side, Y + y, 50],
  [X + x + side, Y + y + side, 20],
  [X + x, Y + y + side, 90],
];

/** Repeatable numbers, 0 to 1. */
function random(seed: number) {
  let s = seed;
  return () => {
    s = (s * 16807) % 2147483647;
    return s / 2147483647;
  };
}

describe("flagInside", () => {
  it("looks straight down on an outline whose corners are at any height", () => {
    const p = polygon(square(0, 0, 100));
    expect(
      flags(p, DOWN, [
        [X + 50, Y + 50, -900],
        [X + 50, Y + 50, 900],
        [X + 101, Y + 50, 50],
        [Number.NaN, Y + 50, 0],
      ]),
    ).toBe("1100");
  });

  // the example the design was agreed on
  it("looks square to a section, and refuses to look along it", () => {
    const upright = polygon([
      [0, 1000, 200],
      [100, 1000, 200],
      [100, 1000, 300],
      [0, 1000, 300],
    ]);
    const block: Place = [50, 1010, 250];
    expect(flags(upright, NORTH, [block])).toBe("1");
    expect(flags(upright, [0, -3, 0], [block])).toBe("1");
    expect(code(() => flags(upright, DOWN, [block]))).toBe("flag.edge_on");
    expect(flags(upright, NORTH, [block], { before: 12.5, after: 12.5 })).toBe("1");
    expect(flags(upright, NORTH, [block], { before: 12.5, after: 5 })).toBe("0");
    // a place at the first limit is in, one at the last is not: slabs that meet share none
    const ends: Place[] = [
      [50, 990, 250],
      [50, 1010, 250],
    ];
    expect(flags(upright, NORTH, ends, { before: 10, after: 10 })).toBe("10");
  });

  it("takes a long narrow strip for what it is, not for one seen from its edge", () => {
    const strip = polygon([
      [0, 0, 0],
      [50_000, 0, 0],
      [50_000, 10, 0],
      [0, 10, 0],
    ]);
    expect(flags(strip, DOWN, [[10, 5, 0]])).toBe("1");
  });

  it("leaves openings out", () => {
    const p = polygon(square(0, 0, 100), [square(40, 40, 20)]);
    const at: Place[] = [
      [X + 50, Y + 50, 0],
      [X + 30, Y + 50, 0],
    ];
    expect(flags(p, DOWN, at)).toBe("01");
  });

  it("puts a place on a shared border inside exactly one of its Polygons", () => {
    // four squares round one corner, each turning its own way, seen down and aslant
    const four = [
      square(0, 0, 10),
      square(10, 0, 10).reverse(),
      square(0, 10, 10),
      square(10, 10, 10).reverse(),
    ].map((o) => polygon(o.map(([x, y]) => [x, y, 0])));
    const border: Place[] = Array.from({ length: 19 }, (_, i) => i + 1).flatMap((i): Place[] => [
      [X + i, Y + 10, 0],
      [X + 10, Y + i, 0],
    ]);
    for (const d of [DOWN, [0.3, -0.2, -1] as Place]) {
      const each = four.map((p) => flagInside(border.flat(), p, d));
      expect(border.map((_, i) => each.reduce((n, f) => n + (f[i] ?? 0), 0))).toEqual(
        border.map(() => 1),
      );
    }
  });

  it("counts both turns of a figure 8 as inside", () => {
    const eight = polygon([
      [0, 0, 0],
      [10, 10, 0],
      [10, 0, 0],
      [0, 10, 0],
    ]);
    const at: Place[] = [
      [1, 5, 0],
      [9, 5, 0],
      [5, 1, 0],
    ];
    expect(flags(eight, DOWN, at)).toBe("110");
  });

  it("agrees with the plain test of every edge, for a smooth and a spiky outline", () => {
    const r = random(7);
    for (const n of [5, 400])
      for (const spike of [0.9, 0.1]) {
        const ring = Array.from({ length: n }, (_, i): Place => {
          const a = (2 * Math.PI * i) / n;
          const q = (i % 2 ? 1 : spike) * (90 + 10 * r());
          return [X + q * Math.cos(a), Y + q * Math.sin(a), 0];
        });
        const places = Array.from(
          { length: 3000 },
          (): Place => [X + 220 * r() - 110, Y + 220 * r() - 110, 0],
        );
        const plain = places.map(([x, y]) => {
          let inside = false;
          for (const [i, a] of ring.entries()) {
            const b = ring[(i + 1) % n] as Place;
            if (a[1] > y !== b[1] > y && x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0])
              inside = !inside;
          }
          return inside ? "1" : "0";
        });
        expect(plain).toContain("1");
        expect(flags(polygon(ring), DOWN, places)).toBe(plain.join(""));
      }
  });

  it("refuses what it could only answer wrong", () => {
    const p = polygon(square(0, 0, 10));
    const ask = (q: Polygon, d: Place = DOWN, limits = {}) => code(() => flags(q, d, [], limits));
    expect(ask(p)).toBeNull();
    expect(ask(p, [0, 0, 0])).toBe("flag.direction");
    expect(ask(p, [0, Number.NaN, 1])).toBe("flag.direction");
    expect(ask(p, DOWN, { before: -5, after: 5 })).toBe("flag.limits");
    expect(ask(p, DOWN, { after: Number.NaN })).toBe("flag.limits");
    expect(ask(polygon(p.outline.slice(0, 2)))).toBe("polygon.invalid");
    expect(ask(polygon([]))).toBe("polygon.invalid");
    const line = [0, 1, 2].map((k): Place => [X + k / 3, Y + k / 3, 0]);
    expect(ask(polygon(line))).toBe("polygon.invalid");
    expect(ask(polygon([...p.outline, [Number.NaN, 0, 0]]))).toBe("polygon.invalid");
  });
});

it("polygonCentre is the middle of its box, however its corners crowd", () => {
  const p = polygon([...square(0, 0, 10), [X, Y + 1, 10], [X, Y + 0.5, 10]]);
  expect(polygonCentre(p)).toEqual([X + 5, Y + 5, 50]);
});
