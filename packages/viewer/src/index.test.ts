// The public surface, written out. A name added or removed here is a decision
// about the package's API (and its version), not a side effect of a refactor.

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const SURFACE = [
  "attitudeOfPole",
  "densityContours",
  "greatCircle",
  "parseOrientationSets",
  "parsePoleDensity",
  "polePoint",
  "stereonetDirection",
  "stereonetNet",
  "stereonetPoint",
  "rosePetals",
  "roseSectors",
  "BAND_PIXELS",
  "IMAGE_CEILING",
  "startImageWorker",
  "lonLat",
  "decodedSize",
  "parseWorldFile",
  "readImage",
  "readImageInWorker",
  "registrationOfAffine",
  "TILE",
  "affine2dOf",
  "drapedPixels",
  "hitMesh",
  "hitSheet",
  "ImageLayer",
  "sheetTriangles",
  "tilesOf",
  "traceDistances",
  "ARROW_VERTICES",
  "BLUE_ORANGE",
  "BlockLayer",
  "CLIP_FRAG",
  "CLIP_FRAG_PARS",
  "CLIP_VERT",
  "CLIP_VERT_PARS",
  "CONTINUOUS_LUT_SIZE",
  "ControlPointLayer",
  "CYCLE",
  "DIMMED",
  "EMBER",
  "FRUSTUM_LINE_VERTICES",
  "FrustumLayer",
  "KEEP_TEST",
  "LassoPath",
  "LayerHost",
  "Luts",
  "MAX_BREAKS",
  "MISSING_BELOW",
  "MISSING_GLSL",
  "MISSING_ON_GPU",
  "MISSING_RGB",
  "MeasureLine",
  "MeshLayer",
  "NO_FRAME",
  "NO_CLASS_ABOVE",
  "NO_PICK_IDS",
  "OKABE_ITO",
  "PACKAGE",
  "PICK_ENCODE",
  "PickIdPool",
  "PointCloudLayer",
  "Problem",
  "SHAPE",
  "VALUE_HEAD",
  "VALUE_HIDDEN_VERT",
  "VALUE_PICK_HEAD",
  "VIRIDIS",
  "applyClip",
  "applyRegistration",
  "applyToPoint",
  "arrowLines",
  "applyValue",
  "atPosition",
  "blendColour",
  "boundsToScene",
  "chooseOrigin",
  "boxPlanes",
  "buildLegend",
  "buildLut",
  "chooseNodes",
  "clipBox",
  "decodePick",
  "dimensionsOf",
  "directionAngles",
  "dot",
  "encodePick",
  "formatTick",
  "frustumLines",
  "gpuValue",
  "gpuValues",
  "gradientCss",
  "hideWhatHasNoIds",
  "insideLasso",
  "insidePolygon",
  "isMissing",
  "keeps",
  "legendModel",
  "linearTicks",
  "logTicks",
  "markFlags",
  "luminance",
  "lutTexture",
  "measure",
  "nearestVertex",
  "niceStep",
  "parseRegistration",
  "pickMaterial",
  "placedPoints",
  "planeAttitude",
  "planeCrossing",
  "planeToScene",
  "pointToScene",
  "pointToWorld",
  "planeNormal",
  "poseOf",
  "positionRange",
  "readingSign",
  "sampleColormap",
  "sectionDirection",
  "sectionPlane",
  "sectionPlanes",
  "sectionPosition",
  "sectionRight",
  "sectionSpec",
  "sectionUp",
  "setUniform",
  "shapeOf",
  "simplifyPath",
  "symmetricRange",
  "toClipPlane",
  "toScene",
  "unpackHex",
  "valueColour",
  "valueHidden",
  "valueUniforms",
];

describe("the public surface", () => {
  it("is exactly this", async () => {
    expect(Object.keys(await import("./index")).sort()).toEqual([...SURFACE].sort());
  });

  it("holds every name a subpath export holds, so a subpath is only a shorter way in", async () => {
    const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as {
      exports: Record<string, string>;
    };
    const index = new Set(Object.keys(await import("./index")));
    // a Worker's entry holds no names, and runs as it is imported
    const subpaths = Object.entries(pkg.exports).filter(
      ([k]) => k !== "." && k !== "./image.worker",
    );
    expect(subpaths.length).toBeGreaterThanOrEqual(8);
    for (const [path, file] of subpaths) {
      const mod = (await import(
        /* @vite-ignore */ new URL(`../${file}`, import.meta.url).href
      )) as Record<string, unknown>;
      for (const name of Object.keys(mod)) expect(index.has(name), `${path}: ${name}`).toBe(true);
    }
  });

  it("is reachable by every subpath the package says", () => {
    const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as {
      exports: Record<string, string>;
    };
    expect(Object.keys(pkg.exports).sort()).toEqual(
      [
        ".",
        "./colormap",
        "./control",
        "./direction",
        "./frame",
        "./frusta",
        "./host",
        "./image",
        "./image-layer",
        "./image.start",
        "./image.worker",
        "./lasso",
        "./legend",
        "./lonlat",
        "./measure",
        "./picking",
        "./registration",
        "./rose",
        "./section",
        "./stereonet",
        "./value",
      ].sort(),
    );
  });
});
