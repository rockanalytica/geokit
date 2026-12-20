import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { Problem } from "./problem";
import { applyRegistration, applyToPoint, parseRegistration } from "./registration";

// The fixtures Python reads too (docs/registration.md)
const root = new URL("../../../fixtures/registration/", import.meta.url);
const read = (dir: string) =>
  readdirSync(new URL(dir, root))
    .filter((f) => f.endsWith(".json"))
    .map((f) => [f, JSON.parse(readFileSync(new URL(`${dir}${f}`, root), "utf8"))] as const);

const valid = read("valid/");
const invalid = read("invalid/");

describe("Registration fixtures", () => {
  it("are there", () => {
    expect(valid).toHaveLength(3);
    expect(invalid.length).toBeGreaterThanOrEqual(10);
  });

  it.each(valid)("reads and applies %s", (_, c) => {
    const r = parseRegistration(c.registration);
    const out = applyRegistration(r, (c.apply.frame as number[][]).flat());
    const want = (c.apply.world as number[][]).flat();
    expect(out).toHaveLength(want.length);
    for (const [i, w] of want.entries())
      expect(Math.abs((out[i] as number) - w)).toBeLessThan(1e-9);
  });

  it.each(invalid)("refuses %s", (_, c) => {
    let caught: unknown;
    try {
      parseRegistration(c.registration);
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(Problem);
    expect((caught as Problem).code).toBe("registration.invalid");
    expect(String((caught as Problem).params.reason)).not.toBe("");
  });
});

describe("parseRegistration", () => {
  it("fills what may be left out", () => {
    const c = valid.find(([f]) => f === "affine2d.json")?.[1];
    const json = structuredClone(c.registration);
    delete json.points[0].residual;
    delete json.rms.check;
    const r = parseRegistration(json);
    expect(r.points[0]?.residual).toBeNull();
    expect(r.points[0]?.rejected).toBe(false);
    expect(r.rms.check).toBeNull();
  });

  it("marks the rejected point", () => {
    const c = valid.find(([f]) => f === "similarity3d.json")?.[1];
    const r = parseRegistration(c.registration);
    expect(r.points.filter((p) => p.rejected).map((p) => p.id)).toEqual(["c4"]);
  });
});

describe("applyToPoint", () => {
  it("passes heights through a 2D model", () => {
    const r = parseRegistration({
      version: 1,
      model: "similarity2d",
      crs: null,
      linear: [
        [0, -2],
        [2, 0],
      ],
      translation: [10, 20],
      points: [],
      rms: { fit: null, check: null },
    });
    expect(applyToPoint(r, [1, 3, 99])).toEqual([4, 22, 99]);
  });
});
