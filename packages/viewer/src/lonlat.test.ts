import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { lonLat } from "./lonlat";
import { Problem } from "./problem";

// The fixtures Python writes: definitions and pyproj's answers (fixtures/crs/make.py)
const root = new URL("../../../fixtures/crs/", import.meta.url);
const cases = readdirSync(root)
  .filter((f) => f.endsWith(".json"))
  .map((f) => ({
    file: f,
    ...(JSON.parse(readFileSync(new URL(f, root), "utf8")) as {
      crs: string;
      definition: { datum: string };
      points: [number, number][];
      lonLat: [number, number][];
    }),
  }));

describe("lonLat", () => {
  it("has fixtures to check", () => {
    expect(cases.length).toBeGreaterThanOrEqual(7);
  });

  it.each(cases)("gives pyproj's longitude and latitude for $file", (c) => {
    const ll = lonLat(c.definition);
    expect(ll.datum).toBe(c.definition.datum);
    for (const [i, [x, y]] of c.points.entries()) {
      const got = ll.toLonLat([x, y, 123]);
      const want = c.lonLat[i] as [number, number];
      // 5e-9 of a degree: about half a millimetre
      expect(got?.[0]).toBeCloseTo(want[0], 8);
      expect(got?.[1]).toBeCloseTo(want[1], 8);
    }
  });

  it("gives null where there is no place to name", () => {
    const ll = lonLat(cases[0]?.definition);
    expect(ll.toLonLat([Number.NaN, 7_000_000, 0])).toBeNull();
  });

  it.each([
    ["nothing", null],
    ["no geographic CRS", { crs: { type: "ProjectedCRS" }, datum: "X" }],
    ["no datum name", { crs: { type: "ProjectedCRS" }, geographic: { type: "GeographicCRS" } }],
  ])("refuses a definition with %s", (_, definition) => {
    expect(() => lonLat(definition)).toThrow(
      expect.objectContaining({ code: "crs.bad_definition" }),
    );
  });

  it("says when the page cannot use a definition", () => {
    const definition = {
      crs: { type: "ProjectedCRS", name: "no such thing" },
      geographic: { type: "GeographicCRS", name: "nor this" },
      datum: "X",
    };
    let thrown: unknown;
    try {
      lonLat(definition).toLonLat([0, 0, 0]);
    } catch (e) {
      thrown = e;
    }
    expect(thrown).toBeInstanceOf(Problem);
    expect(thrown).toMatchObject({ code: "crs.not_on_page" });
  });
});
