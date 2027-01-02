import type { LineSegments, Points } from "three";
import { describe, expect, it } from "vitest";
import { Editing, EditLines } from "./edit";
import type { Polygon, Polyline } from "./layers/polygons";
import { Measuring } from "./measure";
import { Problem } from "./problem";
import type { Vec3 } from "./types";

const square = (x: number, side: number): Vec3[] => [
  [x, x, 0],
  [x + side, x, 0],
  [x + side, x + side, 0],
  [x, x + side, 0],
];
const lease = (): Polygon & { name: string } => ({
  kind: "polygon",
  name: "lease",
  outline: square(0, 100),
  openings: [square(40, 20)],
});
const road = (corners = square(0, 100)): Polyline => ({ kind: "polyline", corners });
// seen from straight above, a pixel to a unit
const screenOf = (p: Vec3): [number, number] => [p[0], p[1]];
const over = (x: number, y: number) => ({
  origin: [x, y, 500] as Vec3,
  direction: [0, 0, -1] as Vec3,
});

describe("Editing", () => {
  it("finds the corner and the edge under the cursor, an opening's too", () => {
    const e = new Editing(lease());
    expect(e.cornerAt([98, 3], screenOf)).toEqual({ ring: 0, index: 1, point: [100, 0, 0] });
    expect(e.cornerAt([61, 61], screenOf)).toMatchObject({ ring: 1, index: 2 });
    expect(e.cornerAt([50, 20], screenOf)).toBeNull();
    // the edge that closes it: a corner there is its last
    expect(e.edgeAt(over(3, 50), [3, 50], screenOf)).toEqual({
      ring: 0,
      index: 4,
      point: [0, 50, 0],
    });
    expect(new Editing(road()).edgeAt(over(3, 50), [3, 50], screenOf)).toBeNull();
  });

  it("makes one change of a drag, undone at once, and never alters what it was given", () => {
    const given = lease();
    const as = structuredClone(given);
    let told = 0;
    const e = new Editing(given, () => told++);
    for (const x of [110, 120, 130]) e.move({ ring: 0, index: 1 }, [x, 0, 0]);
    e.move({ ring: 0, index: 1 }, [130, 0, 0]); // nowhere new
    expect(told).toBe(3);
    e.drop();
    e.move({ ring: 0, index: 1 }, [140, 0, 0]);
    expect(e.undo()).toBe(true);
    expect(e.shape).toMatchObject({ outline: [[0, 0, 0], [130, 0, 0], {}, {}] });
    expect(e.undo()).toBe(true);
    expect(e.shape).toBe(given);
    expect(given).toEqual(as);
    expect([e.canUndo, e.undo()]).toEqual([false, false]);
  });

  it("moves all of it, openings too, by how far it is from where it was picked up", () => {
    const e = new Editing(lease());
    e.moveAll([1, 0, 0]);
    e.moveAll([5, 0, 2]);
    e.drop();
    e.moveAll([0, 10, 0]);
    expect(e.shape).toMatchObject({
      outline: [[5, 10, 2], {}, {}, {}],
      openings: [[[45, 50, 2], {}, {}, {}]],
    });
    e.undo();
    e.undo();
    expect(e.shape).toEqual(lease());
  });

  it("makes one change of a corner added and dragged from there", () => {
    const e = new Editing(lease());
    e.insert({ ring: 0, index: 1 }, [50, 0, 0]);
    e.move({ ring: 0, index: 1 }, [50, -20, 0]);
    expect(e.shape).toMatchObject({ outline: [{}, [50, -20, 0], {}, {}, {}] });
    e.undo();
    expect(e.shape).toEqual(lease());
    expect(e.canUndo).toBe(false);
    // two added at one place, with no drop between, are two
    e.insert({ ring: 0, index: 1 }, [50, 0, 0]);
    e.insert({ ring: 0, index: 1 }, [25, 0, 0]);
    e.undo();
    expect(e.shape).toMatchObject({ outline: [{}, [50, 0, 0], {}, {}, {}] });
  });

  it("adds and takes corners, but leaves enough of them", () => {
    const e = new Editing(lease());
    e.insert({ ring: 1, index: 1 }, [50, 30, 0]);
    expect(e.shape).toMatchObject({ openings: [[{}, [50, 30, 0], {}, {}, {}]] });
    expect([0, 0, 0].map((index) => e.remove({ ring: 0, index }))).toEqual([true, false, false]);
    expect(e.remove({ ring: 7, index: 0 })).toBe(false);
    expect([e.removeOpening(2), e.removeOpening(1), e.removeOpening(1)]).toEqual([
      false,
      true,
      false,
    ]);
    const line = new Editing(road([[0, 0, 0], [1, 0, 0]])); // biome-ignore format: short
    expect(line.remove({ ring: 0, index: 0 })).toBe(false);
    line.insert({ ring: 0, index: 2 }, [2, 0, 0]);
    expect(line.shape).toMatchObject({ corners: [{}, {}, [2, 0, 0]] });
  });

  it("closes a Polyline into a Polygon with its name, and back by undo", () => {
    const e = new Editing({ ...road([...square(0, 9), [0, 0, 0]]), name: "pit" });
    expect(e.close()).toBe(true);
    expect(e.shape).toEqual({ kind: "polygon", name: "pit", outline: square(0, 9), openings: [] });
    expect(e.close()).toBe(false);
    e.undo();
    expect(e.shape.kind).toBe("polyline");
    expect(new Editing(road(square(0, 9).slice(2))).close()).toBe(false);
  });

  it("refuses a shape with too few corners", () => {
    expect(() => new Editing({ ...lease(), outline: [] })).toThrow(Problem);
    expect(() => new Editing(road([[0, 0, 0]]))).toThrow(Problem);
  });
});

describe("EditLines", () => {
  const parts = (l: EditLines) => l.object.children as [LineSegments, Points];

  it("draws every edge and corner, the active one apart, in Scene coordinates", () => {
    const origin: Vec3 = [10, 0, 0];
    const lines = new EditLines("#ff0000", "#0000ff", {
      ids: { take: () => 1, give: () => undefined },
      origin,
    });
    lines.set(lease(), { ring: 1, index: 0 });
    const [edges, dots] = parts(lines);
    expect(edges.geometry.getAttribute("position").count).toBe(16);
    expect(dots.geometry.getAttribute("position").getX(0)).toBe(-10);
    const c = dots.geometry.getAttribute("color");
    expect([c.getX(3), c.getZ(3), c.getX(4), c.getZ(4)]).toEqual([1, 0, 0, 1]);
    lines.set(road());
    expect(edges.geometry.getAttribute("position").count).toBe(6);
    lines.set(null);
    expect(lines.object.visible).toBe(false);
    lines.dispose();
  });

  it("draws a new Polygon as Measuring takes its corners", () => {
    const lines = new EditLines();
    const drawing = new Measuring({
      set: (p) => lines.set({ kind: "polygon", outline: [...p], openings: [] }),
    });
    for (const p of square(0, 10).slice(0, 2)) drawing.add(p);
    drawing.move([10, 10, 0]);
    // the pointer's corner, and the edge that will close it
    expect(parts(lines)[0].geometry.getAttribute("position").count).toBe(6);
    drawing.finish();
    expect(drawing.points).toHaveLength(2);
  });
});
