import {
  type Camera,
  type Color,
  type DataTexture,
  PerspectiveCamera,
  Plane,
  Scene,
  type Vector2,
  Vector3,
  type WebGLRenderTarget,
} from "three";
import { describe, expect, it } from "vitest";
import { type HostRenderer, LayerHost } from "../host";
import type { DecodedImage } from "../image";
import { encodePick, PickIdPool, type PickRay } from "../picking";
import type { Registration } from "../registration";
import type { Vec3 } from "../types";
import {
  affine2dOf,
  drapedPixels,
  hitSheet,
  ImageLayer,
  sheetTriangles,
  tilesOf,
  traceDistances,
} from "./image";
import { hitMesh } from "./mesh";

const reg = (linear: number[][], translation: number[], model = "affine2d"): Registration =>
  ({
    version: 1,
    model,
    crs: null,
    linear,
    translation,
    points: [],
    rms: { fit: null, check: null },
  }) as Registration;

/** A w × h Image, every pixel opaque grey, its Frame its file's. */
const image = (w: number, h: number, alpha = 255): DecodedImage => ({
  width: w,
  height: h,
  columns: w,
  rows: h,
  rgba: Uint8Array.from({ length: w * h * 4 }, (_, i) => (i % 4 === 3 ? alpha : 128)),
});

const normal = ([x, y, z]: Vec3): Vec3 => {
  const n = Math.hypot(x, y, z);
  return [x / n, y / n, z / n];
};

const down = (x: number, y: number): PickRay => ({ origin: [x, y, 1000], direction: [0, 0, -1] });

// 10 m pixels, top-left corner at (500 000, 7 000 030), north up: a UTM sheet
const utm = reg(
  [
    [10, 0],
    [0, 10],
  ],
  [500_000, 7_000_030],
);
// the sheet of a section: distance along = u, elevation = 100 + v
const section = reg(
  [
    [1, 0],
    [0, 1],
  ],
  [0, 100],
);

describe("affine2dOf", () => {
  it("undoes what it does", () => {
    const a = affine2dOf(
      reg(
        [
          [2, 1],
          [-0.5, 3],
        ],
        [7, -4],
      ),
    );
    const [p, q, r, s, t, u] = a.forward;
    const [P, Q, R, S, T, U] = a.inverse;
    const [x, y] = [p * 3 + q * -2 + r, s * 3 + t * -2 + u];
    expect(P * x + Q * y + R).toBeCloseTo(3, 12);
    expect(S * x + T * y + U).toBeCloseTo(-2, 12);
  });

  it("refuses a 3D Registration and one with no area", () => {
    const three = reg(
      [
        [1, 0, 0],
        [0, 1, 0],
        [0, 0, 1],
      ],
      [0, 0, 0],
      "similarity3d",
    );
    expect(() => affine2dOf(three)).toThrow(
      expect.objectContaining({ code: "image.bad_registration" }),
    );
    expect(() =>
      affine2dOf(
        reg(
          [
            [1, 2],
            [2, 4],
          ],
          [0, 0],
        ),
      ),
    ).toThrow(expect.objectContaining({ code: "image.bad_registration" }));
  });
});

describe("traceDistances", () => {
  it("measures along the Trace in plan", () => {
    expect(
      traceDistances([
        [0, 0],
        [3, 4],
        [3, 10],
      ]),
    ).toEqual([0, 5, 11]);
  });
  it.each([
    ["one point", [[0, 0]]],
    [
      "a repeated point",
      [
        [0, 0],
        [0, 0],
      ],
    ],
    [
      "a point not finite",
      [
        [0, 0],
        [Number.NaN, 1],
      ],
    ],
  ])("refuses %s", (_, trace) => {
    expect(() => traceDistances(trace as [number, number][])).toThrow(
      expect.objectContaining({ code: "image.bad_trace" }),
    );
  });
});

describe("sheetTriangles", () => {
  it("lays a flat Image where its Registration puts it, about the origin", () => {
    const origin: Vec3 = [500_000, 7_000_000, 0];
    const { position, pixel } = sheetTriangles(
      [0, -3, 4, 0],
      affine2dOf(utm),
      { kind: "flat", elevation: 12 },
      origin,
    );
    expect(position.length).toBe(18);
    for (let i = 0; i < 6; i++) {
      const [u, v] = [pixel[i * 2] ?? 0, pixel[i * 2 + 1] ?? 0];
      expect(position[i * 3]).toBeCloseTo(10 * u, 6);
      expect(position[i * 3 + 1]).toBeCloseTo(30 + 10 * v, 6);
      expect(position[i * 3 + 2]).toBe(12);
    }
  });

  it("stands a sheet along a bent Trace, and carries it straight on past the end", () => {
    // east 10 m, then north 10 m; the sheet is 30 wide, so its last 10 run on north
    const trace: [number, number][] = [
      [0, 0],
      [10, 0],
      [10, 10],
    ];
    const { position, pixel } = sheetTriangles(
      [0, -5, 30, 0],
      affine2dOf(section),
      { kind: "standing", trace },
      [0, 0, 0],
    );
    expect(position.length / 3).toBe(12); // two pieces, two triangles each
    for (let i = 0; i < position.length / 3; i++) {
      const d = pixel[i * 2] ?? 0;
      const v = pixel[i * 2 + 1] ?? 0;
      const want = d <= 10 ? [d, 0] : [10, d - 10];
      expect(position[i * 3]).toBeCloseTo(want[0] ?? 0, 5);
      expect(position[i * 3 + 1]).toBeCloseTo(want[1] ?? 0, 5);
      expect(position[i * 3 + 2]).toBeCloseTo(100 + v, 5);
    }
    // the bend is a vertex of both pieces
    const atBend = [...Array(position.length / 3).keys()].filter(
      (i) => Math.abs((pixel[i * 2] ?? 0) - 10) < 1e-9,
    );
    expect(atBend.length).toBeGreaterThanOrEqual(4);
  });

  it("starts a sheet before the Trace's first point on the line of its first segment", () => {
    const { position } = sheetTriangles(
      [-5, -1, 5, 0],
      affine2dOf(section),
      {
        kind: "standing",
        trace: [
          [0, 0],
          [0, 10],
        ],
      },
      [0, 0, 0],
    );
    const ys = [...Array(position.length / 3).keys()].map((i) => position[i * 3 + 1] ?? 0);
    expect(Math.min(...ys)).toBeCloseTo(-5, 6);
  });
});

describe("tilesOf", () => {
  it("cuts an Image into tiles of at most the tile size, covering its Frame", () => {
    const tiles = tilesOf({ width: 5000, height: 3000, columns: 5000, rows: 3000 }, 4096);
    expect(tiles.map((t) => t.rect)).toEqual([
      [0, -3000, 4096, 0],
      [4096, -3000, 5000, 0],
    ]);
  });
  it("measures a reduced Image's tiles in the file's pixels", () => {
    const tiles = tilesOf({ width: 8000, height: 6000, columns: 4000, rows: 3000 }, 2048);
    expect(tiles).toHaveLength(4);
    expect(tiles.at(-1)?.rect).toEqual([4096, -6000, 8000, -4096]);
  });
});

describe("hits", () => {
  it("finds the pixel under a ray on a flat Image", () => {
    const h = hitSheet(
      down(500_015, 7_000_005),
      affine2dOf(utm),
      { kind: "flat", elevation: 0 },
      {
        width: 4,
        height: 3,
      },
    );
    expect(h?.pixel[0]).toBeCloseTo(1.5, 9);
    expect(h?.pixel[1]).toBeCloseTo(-2.5, 9);
    expect(h?.position).toEqual([500_015, 7_000_005, 0]);
  });

  it("misses past the Image's edge", () => {
    const h = hitSheet(
      down(500_100, 7_000_005),
      affine2dOf(utm),
      { kind: "flat", elevation: 0 },
      {
        width: 4,
        height: 3,
      },
    );
    expect(h).toBeNull();
  });

  it("finds a standing sheet's nearer piece, on its bent part", () => {
    const placement = {
      kind: "standing" as const,
      trace: [
        [0, 0],
        [10, 0],
        [10, 10],
      ] as [number, number][],
    };
    // from the east, level, at y = 4, elevation 98: the northward piece at d = 14
    const ray: PickRay = { origin: [50, 4, 98], direction: [-1, 0, 0] };
    const h = hitSheet(ray, affine2dOf(section), placement, { width: 30, height: 5 });
    expect(h?.pixel[0]).toBeCloseTo(14, 9);
    expect(h?.pixel[1]).toBeCloseTo(-2, 9);
    expect(h?.distance).toBeCloseTo(40, 9);
  });

  it("finds the nearest triangle of a Mesh", () => {
    const mesh = {
      vertices: Float64Array.from([0, 0, 5, 10, 0, 5, 0, 10, 5, 0, 0, 1, 10, 0, 1, 0, 10, 1]),
      faces: Uint32Array.from([0, 1, 2, 3, 4, 5]),
    };
    expect(hitMesh(down(2, 3), mesh)?.position).toEqual([2, 3, 5]);
    expect(hitMesh(down(9, 9), mesh)).toBeNull();
  });

  it("gives each of a Mesh's vertices the pixel above it", () => {
    const mesh = { vertices: Float64Array.from([500_015, 7_000_005, 3]), faces: new Uint32Array() };
    expect(Array.from(drapedPixels(mesh, affine2dOf(utm)))).toEqual([1.5, -2.5]);
  });
});

describe("picks see only what is drawn", () => {
  // a 4 x 3 Image of 10 m pixels draped on a Mesh of two flat pieces: a
  // ridge at z = 50 just west of the Image, off it; the ground at z = 0 under it
  const ground = {
    vertices: Float64Array.from([
      499_850, 6_999_000, 50, 499_960, 6_999_000, 50, 499_960, 7_001_000, 50, 499_000, 6_999_000, 0,
      503_000, 6_999_000, 0, 499_000, 7_003_000, 0,
    ]),
    faces: Uint32Array.from([0, 1, 2, 3, 4, 5]),
  };

  it("passes over a draped Mesh's part off the Image", () => {
    const layer = new ImageLayer(
      image(4, 3),
      utm,
      { kind: "draped", mesh: ground },
      { opacity: 1 },
    );
    // slanting down from the west: through the ridge at x ≈ 499 907, then the
    // ground at (500 015, 7 000 005), which is pixel (1.5, −2.5)
    const ray: PickRay = {
      origin: [499_800, 7_000_005, 100],
      direction: normal([215, 0, -100]),
    };
    expect(hitMesh(ray, ground)?.position[2]).toBeCloseTo(50, 6);
    const h = layer.hit(ray);
    expect(h?.pixel[0]).toBeCloseTo(1.5, 6);
    expect(h?.pixel[1]).toBeCloseTo(-2.5, 6);
  });

  it("passes over what a Section clips away", () => {
    const placement = {
      kind: "standing" as const,
      trace: [
        [0, 0],
        [10, 0],
        [10, 10],
      ] as [number, number][],
    };
    const layer = new ImageLayer(image(30, 5), section, placement, { opacity: 1 });
    // looking west along y = 4 from x = 50: it crosses the northward arm at x = 10
    const ray: PickRay = { origin: [50, 4, 98], direction: [-1, 0, 0] };
    expect(layer.hit(ray)?.position[0]).toBeCloseTo(10, 9);
    // keep only x < 8: the arm at x = 10 is clipped, nothing else is there
    layer.setClip([new Plane(new Vector3(-1, 0, 0), 8)], false);
    expect(layer.hit(ray)).toBeNull();
    // a box cut out by "behind all of them": x > 8 and y > 8 is clipped,
    // so the arm at y = 4 is still drawn
    layer.setClip([new Plane(new Vector3(-1, 0, 0), 8), new Plane(new Vector3(0, -1, 0), 8)], true);
    expect(layer.hit(ray)?.position[0]).toBeCloseTo(10, 9);
    layer.setClip(null, false);
    expect(layer.hit(ray)?.position[0]).toBeCloseTo(10, 9);
  });
});

describe("ImageLayer memory and visibility", () => {
  const textures = (l: ImageLayer) => (l as unknown as { textures: DataTexture[] }).textures;

  it("draws a tile as wide as the Image from its pixels, not a copy", () => {
    const img = image(4, 3);
    const layer = new ImageLayer(img, utm, { kind: "flat", elevation: 0 }, { opacity: 1 });
    const data = textures(layer)[0]?.image.data as Uint8Array;
    expect(data.buffer).toBe(img.rgba.buffer);
  });

  it("lets go of each tile's pixels once they are on the GPU", () => {
    const layer = new ImageLayer(image(4, 3), utm, { kind: "flat", elevation: 0 }, { opacity: 1 });
    const t = textures(layer)[0] as DataTexture;
    t.onUpdate?.(t);
    expect(t.image.data).toBeNull();
  });

  it("leaves hiding the layer to the app", () => {
    const layer = new ImageLayer(image(4, 3), utm, { kind: "flat", elevation: 0 }, { opacity: 1 });
    layer.object.visible = false;
    layer.apply({ opacity: 0.5 });
    expect(layer.object.visible).toBe(false);
    layer.object.visible = true;
    layer.apply({ opacity: 0 });
    expect(layer.object.visible).toBe(true);
    expect(layer.object.children.every((c) => !c.visible)).toBe(true);
  });
});

function fakeRenderer(): HostRenderer {
  return {
    clippingPlanes: [],
    localClippingEnabled: false,
    getSize: (t: Vector2) => t.set(200, 200),
    getRenderTarget: () => null,
    setRenderTarget: () => {},
    render: (_s: Scene, _c: Camera) => {},
    getClearColor: (t: Color) => t.set(0),
    getClearAlpha: () => 1,
    setClearColor: () => {},
    readRenderTargetPixels: (_t: WebGLRenderTarget, _x, _y, _w, _h, b: Uint8Array) => b.fill(0),
  };
}

describe("ImageLayer", () => {
  it("draws a small Image as one tile and gives its pixel to a pick", () => {
    const ids = new PickIdPool();
    const layer = new ImageLayer(
      image(4, 3),
      utm,
      { kind: "flat", elevation: 0 },
      { opacity: 1 },
      {
        ids,
        origin: [500_000, 7_000_000, 0],
      },
    );
    expect(layer.tiles).toBe(1);
    const id = layer.resolvePick(1) ? 1 : null;
    expect(id).toBe(1);
    expect(layer.resolvePick(2)).toBeNull();
    expect(layer.resolvePick(1, undefined, down(500_015, 7_000_005))).toEqual({
      kind: "image",
      pixel: [1.5, -2.5],
      position: [500_015, 7_000_005, 0],
    });
    layer.dispose();
    expect(ids.take(1)).toBe(1); // its id given back
  });

  it("is picked through the host, which hands it the ray in World coordinates", () => {
    const origin: Vec3 = [500_000, 7_000_000, 0];
    const scene = new Scene();
    const host = new LayerHost(fakeRenderer(), scene, origin, {
      read: () => Uint8Array.of(...encodePick(1), 255),
    });
    const layer = new ImageLayer(
      image(4, 3),
      utm,
      { kind: "flat", elevation: 0 },
      { opacity: 1 },
      host.frame,
    );
    host.add(layer);
    // straight down onto the sheet's middle, (500 020, 7 000 015)
    const camera = new PerspectiveCamera(45, 1, 0.1, 1000);
    camera.position.set(20, 15, 100);
    camera.lookAt(20, 15, 0);
    const hit = host.pickAt(100, 100, camera);
    expect(hit?.target.kind).toBe("image");
    if (hit?.target.kind !== "image") return;
    expect(hit.target.pixel?.[0]).toBeCloseTo(2, 1);
    expect(hit.target.pixel?.[1]).toBeCloseTo(-1.5, 1);
    expect(hit.target.position?.[0]).toBeCloseTo(500_020, 0);
  });

  it("drapes over a Mesh, each vertex carrying its pixel, drawn in front of it", () => {
    const mesh = {
      vertices: Float64Array.from([
        500_000, 7_000_000, 5, 500_040, 7_000_000, 6, 500_000, 7_000_030, 7,
      ]),
      faces: Uint32Array.from([0, 1, 2]),
    };
    const layer = new ImageLayer(image(4, 3), utm, { kind: "draped", mesh }, { opacity: 1 });
    expect(Array.from(layer.tileGeometry(0).pixel)).toEqual([0, -3, 4, -3, 0, 0]);
    expect(layer.hit(down(500_010, 7_000_010))?.pixel).toEqual([1, -2]);
    const m = layer.object.children[0] as unknown as { material: { polygonOffset: boolean } };
    expect(m.material.polygonOffset).toBe(true);
  });

  it("blends only when it must", () => {
    const solid = new ImageLayer(image(2, 2), utm, { kind: "flat", elevation: 0 }, { opacity: 1 });
    const mat = () =>
      (solid.object.children[0] as unknown as { material: { transparent: boolean } }).material;
    expect(mat().transparent).toBe(false);
    solid.apply({ opacity: 0.5 });
    expect(mat().transparent).toBe(true);
    const part = new ImageLayer(
      image(2, 2, 128),
      utm,
      { kind: "flat", elevation: 0 },
      { opacity: 1 },
    );
    expect(
      (part.object.children[0] as unknown as { material: { transparent: boolean } }).material
        .transparent,
    ).toBe(true);
    expect(() => solid.apply({ opacity: 2 })).toThrow(
      expect.objectContaining({ code: "image.bad_opacity" }),
    );
  });

  it("refuses pixels that are not the size it says", () => {
    const wrong = { ...image(2, 2), rgba: new Uint8Array(3) };
    expect(
      () => new ImageLayer(wrong, utm, { kind: "flat", elevation: 0 }, { opacity: 1 }),
    ).toThrow(expect.objectContaining({ code: "image.bad_pixels" }));
  });

  it("refuses a flat Image with no elevation", () => {
    expect(
      () =>
        new ImageLayer(image(2, 2), utm, { kind: "flat", elevation: Number.NaN }, { opacity: 1 }),
    ).toThrow(expect.objectContaining({ code: "image.bad_placement" }));
  });
});
