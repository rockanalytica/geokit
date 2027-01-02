import { readdirSync, readFileSync } from "node:fs";
import { expect, it } from "vitest";
import * as data from "./index";

it("exports what apps use, and nothing by accident", () => {
  expect(Object.keys(data).sort()).toEqual(
    [
      ...["Autosave", "Problem", "SaveStopped", "boundaryLoops", "cellNumber", "checkMesh"],
      ...["parseCsv", "parseDxf", "proposeAttitudeColumns", "readAttitudes"],
      ...["atElevation", "suggestElevation"],
      ...["parseDxfLines", "flagInside", "polygonCentre", "selfCrossings", "proposeLineColumns"],
      ...["proposeLineKind", "readLines", "readShapefile"],
      ...["writeDxf", "writeObj", "writeStl"],
    ].sort(),
  );
});

it("imports nothing but its own files", () => {
  const src = new URL(".", import.meta.url);
  for (const f of readdirSync(src).filter((f) => !f.endsWith(".test.ts")))
    for (const [, from] of readFileSync(new URL(f, src), "utf8").matchAll(/ from "([^"]+)"/g))
      expect(from, f).toMatch(/^\.\//);
});
