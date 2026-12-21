import { readdirSync, readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  decodedSize,
  parseWorldFile,
  readImage,
  readImageInWorker,
  registrationOfAffine,
} from "./image";
import { Problem } from "./problem";
import { applyToPoint, parseRegistration } from "./registration";

// Made by fixtures/image/make.py, which works out each expected answer from
// the file's own georeferencing; Python reads the expected Registrations too
const root = new URL("../../../fixtures/image/", import.meta.url);
const bytesOf = (f: string) => {
  const b = readFileSync(new URL(f, root));
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
};
const tiffs = readdirSync(root).filter((f) => f.endsWith(".tif"));

describe("GeoTIFF fixtures", () => {
  it("finds them", () => expect(tiffs.length).toBeGreaterThanOrEqual(5));

  for (const file of tiffs) {
    const name = file.replace(/\.tif$/, "");
    it(`reads ${file} as expected`, async () => {
      const want = JSON.parse(readFileSync(new URL(`${name}.expected.json`, root), "utf8"));
      if (want.problem) {
        await expect(readImage(bytesOf(file))).rejects.toMatchObject({ code: want.problem });
        return;
      }
      const read = await readImage(bytesOf(file));
      expect(read.image.width).toBe(want.width);
      expect(read.image.height).toBe(want.height);
      expect([read.image.columns, read.image.rows]).toEqual([want.width, want.height]);
      expect(read.crs).toBe(want.crs);
      expect(Array.from(read.image.rgba)).toEqual(want.rgba);
      if (want.registration === null) expect(read.registration).toBeNull();
      else {
        const r = read.registration;
        const w = parseRegistration(want.registration);
        expect(r).not.toBeNull();
        expect(r?.crs).toBe(w.crs);
        for (let i = 0; i < 2; i++) {
          for (let j = 0; j < 2; j++)
            expect(r?.linear[i]?.[j]).toBeCloseTo(w.linear[i]?.[j] ?? 0, 9);
          expect(r?.translation[i]).toBeCloseTo(w.translation[i] ?? 0, 9);
        }
        // and it reads back as a Registration
        expect(() => parseRegistration(r)).not.toThrow();
      }
    });
  }

  it("reads reduced from an overview, never from a mask", async () => {
    const want = JSON.parse(readFileSync(new URL("overviews.expected.json", root), "utf8"));
    const read = await readImage(bytesOf("overviews.tif"), { ceiling: want.reduced.ceiling });
    expect([read.image.columns, read.image.rows]).toEqual([2, 2]);
    expect(Array.from(read.image.rgba)).toEqual(want.reduced.rgba);
  });

  it("reads a reduced Image a band of rows at a time, the same as all at once", async () => {
    for (const file of ["utm-rgb.tif", "point-grey.tif", "grey-alpha.tif"]) {
      const whole = await readImage(bytesOf(file), { ceiling: 4 });
      const banded = await readImage(bytesOf(file), { ceiling: 4, bandPixels: 1 });
      expect([banded.image.columns, banded.image.rows]).toEqual([
        whole.image.columns,
        whole.image.rows,
      ]);
      // bilinear within each band: values may differ a little where bands meet
      const near = Array.from(banded.image.rgba).every(
        (v, i) => Math.abs(v - (whole.image.rgba[i] ?? 0)) <= 32,
      );
      expect(near).toBe(true);
      // alpha and no data, read by band, are as read whole
      for (let i = 3; i < whole.image.rgba.length; i += 4)
        expect(banded.image.rgba[i] === 0).toBe(whole.image.rgba[i] === 0);
    }
  });

  it("reads the Image reduced to the ceiling, its Frame still the file's", async () => {
    const read = await readImage(bytesOf("utm-rgb.tif"), { ceiling: 4 });
    expect([read.image.width, read.image.height]).toEqual([4, 3]);
    expect([read.image.columns, read.image.rows]).toEqual([2, 1]);
    expect(read.image.rgba.length).toBe(2 * 1 * 4);
  });

  it("puts the top-left corner and a north-up Image the right way up", async () => {
    const r = (await readImage(bytesOf("utm-rgb.tif"))).registration;
    if (!r) throw new Error("no registration");
    // the top-left corner, and the bottom-right one (column 4, row 3)
    expect(applyToPoint(r, [0, 0, 0])).toEqual([500_000, 7_000_030, 0]);
    expect(applyToPoint(r, [4, -3, 0])).toEqual([500_040, 7_000_000, 0]);
    // no reflection: the fits' similarity can reproduce it (ADR 0003)
    const [[a, b], [c, d]] = r.linear as [[number, number], [number, number]];
    expect(a * d - b * c).toBeGreaterThan(0);
  });

  it("takes a world file and a .prj when the TIFF states nothing of its place", async () => {
    const read = await readImage(bytesOf("palette.tif"), {
      worldFile: readFileSync(new URL("scan.pgw", root), "utf8"),
      prj: "  PROJCS[...]\n",
    });
    expect(read.crs).toBe("PROJCS[...]");
    expect(read.registration?.translation).toEqual([300_000, 7_000_001]);
  });
});

describe("world files", () => {
  it("reads the scan's world file and .prj as expected", async () => {
    const want = JSON.parse(readFileSync(new URL("scan.expected.json", root), "utf8"));
    const affine = parseWorldFile(readFileSync(new URL("scan.pgw", root), "utf8"));
    const prj = readFileSync(new URL("scan.prj", root), "utf8").trim();
    expect(registrationOfAffine(affine, prj)).toEqual(parseRegistration(want.registration));
  });

  it("accepts CRLF and blank lines", () => {
    expect(parseWorldFile("1\r\n0\r\n0\r\n-1\r\n\r\n10.5\r\n20.5\r\n")).toEqual([
      1, 0, 10, 0, -1, 21,
    ]);
  });

  it.each([
    ["five numbers", "1\n0\n0\n-1\n10\n"],
    ["a word", "1\n0\n0\n-1\nten\n20\n"],
    ["pixels with no area", "1\n1\n1\n1\n0\n0\n"],
  ])("refuses %s", (_, text) => {
    expect(() => parseWorldFile(text)).toThrow(
      expect.objectContaining({ code: "image.bad_world_file" }),
    );
  });

  it("says where a PNG cannot be decoded", async () => {
    // Node has no image decoder; a browser or Worker does
    await expect(readImage(bytesOf("scan.png"))).rejects.toMatchObject({
      code: "image.no_decoder",
    });
  });
});

describe("decoding a PNG or JPEG", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("draws it a strip at a time, no canvas larger than a band", async () => {
    // a 5 x 7 picture whose pixel (c, r) is (c, r, 9, 255)
    const width = 5;
    const height = 7;
    const canvases: [number, number][] = [];
    vi.stubGlobal("createImageBitmap", async () => ({ width, height, close: () => {} }));
    vi.stubGlobal(
      "OffscreenCanvas",
      class {
        dy = 0;
        constructor(
          readonly width: number,
          readonly height: number,
        ) {
          canvases.push([width, height]);
        }
        getContext() {
          return {
            drawImage: (_: unknown, _x: number, y: number) => {
              this.dy = y;
            },
            getImageData: (_x: number, _y: number, w: number, h: number) => {
              const data = new Uint8ClampedArray(w * h * 4);
              for (let r = 0; r < h; r++)
                for (let c = 0; c < w; c++) data.set([c, r - this.dy, 9, 255], (r * w + c) * 4);
              return { data };
            },
          };
        }
      },
    );
    const read = await readImage(new Uint8Array([0x89, 0x50, 0x4e, 0x47]).buffer, {
      bandPixels: 15,
    });
    expect(canvases.every(([w, h]) => w * h <= 15)).toBe(true);
    expect(canvases.length).toBe(3);
    for (let r = 0; r < height; r++)
      for (let c = 0; c < width; c++)
        expect(
          Array.from(read.image.rgba.subarray((r * width + c) * 4, (r * width + c) * 4 + 4)),
        ).toEqual([c, r, 9, 255]);
  });
});

describe("decodedSize", () => {
  it("keeps an Image within the ceiling as it is", () => {
    expect(decodedSize(100, 50, 5000)).toEqual({ columns: 100, rows: 50 });
  });
  it("reduces a larger one in proportion, under the ceiling", () => {
    const s = decodedSize(40_000, 20_000, 256_000_000);
    expect(s.columns * s.rows).toBeLessThanOrEqual(256_000_000);
    expect(s.columns / s.rows).toBeCloseTo(2, 3);
  });
});

describe("readImageInWorker", () => {
  it("hands the bytes over and rejects with the worker's Problem", async () => {
    const listeners: ((e: MessageEvent) => void)[] = [];
    const sent: { message: unknown; transfer: unknown }[] = [];
    const worker = {
      addEventListener: (kind: string, f: (e: MessageEvent) => void) => {
        if (kind === "message") listeners.push(f);
      },
      removeEventListener: () => {},
      postMessage: (message: { id: number }, transfer: unknown) => {
        sent.push({ message, transfer });
        const reply = {
          id: message.id,
          ok: false,
          code: "image.not_colours",
          english: "not an Image",
          params: { reason: "16-bit" },
        };
        for (const f of listeners) f({ data: { id: -1 } } as MessageEvent);
        for (const f of listeners) f({ data: reply } as MessageEvent);
      },
    } as unknown as Worker;
    const bytes = new ArrayBuffer(8);
    const out = readImageInWorker(worker, bytes);
    await expect(out).rejects.toBeInstanceOf(Problem);
    await expect(out).rejects.toMatchObject({
      code: "image.not_colours",
      params: { reason: "16-bit" },
    });
    expect(sent[0]?.transfer).toEqual([bytes]);
  });

  it.each(["error", "messageerror"])("rejects when the worker fails (%s)", async (kind) => {
    const listeners = new Map<string, (e: Event) => void>();
    const worker = {
      addEventListener: (k: string, f: (e: Event) => void) => listeners.set(k, f),
      removeEventListener: (k: string) => listeners.delete(k),
      postMessage: () => {
        listeners.get(kind)?.({ message: "no such module" } as unknown as Event);
      },
    } as unknown as Worker;
    await expect(readImageInWorker(worker, new ArrayBuffer(8))).rejects.toMatchObject({
      code: "image.unreadable",
    });
    expect(listeners.size).toBe(0);
  });
});
