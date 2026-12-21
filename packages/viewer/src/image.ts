// Reading an Image and where its file says it is (GLOSSARY: Image). Pure
// functions of a file's bytes: the app reads the file, and may hand the
// bytes to a Worker (`image.worker.ts`) so decoding stays off the UI thread.
//
// What a file states of its place becomes a Registration of model
// `affine2d`, with no Control points, from the Image's Frame (column, −row)
// to the file's CRS (ADR 0003). A GeoTIFF states it in its own tags; a PNG or
// JPEG in a world file beside it (`.pgw`, `.jgw`, `.tfw`, `.wld`), with its
// CRS in a `.prj`. A GeoTIFF's own tags win over a world file.
//
// Only colours are Images: 8-bit grey, grey and alpha, RGB, RGBA, or a
// palette. A file of 16-bit, float or many bands holds values, a grid of
// them, and fails with `image.not_colours`.
//
// GeoTIFF reading follows the app code listed in docs/provenance.md
// (geotiff.js, MIT).

import { fromArrayBuffer, type GeoTIFF, type GeoTIFFImage } from "geotiff";
import { Problem } from "./problem";
import type { Registration } from "./registration";

/** Above this many pixels an Image is read at a reduced resolution. */
export const IMAGE_CEILING = 256_000_000;

/** An Image decoded: always RGBA, 8 bits a channel, rows from the top. */
export interface DecodedImage {
  /** The file's own size, pixels: what its Registration's Frame is measured in. */
  width: number;
  height: number;
  /** The size read, which is smaller than the file's when it was reduced. */
  columns: number;
  rows: number;
  /** columns × rows × 4 bytes. Alpha 0 where the file has no data. */
  rgba: Uint8Array;
}

/** What a file read gives: the Image, and where it says it is, if it says. */
export interface ReadImage {
  image: DecodedImage;
  /** From the Image's Frame to `crs`, or null when the file says nothing of its place. */
  registration: Registration | null;
  /** The CRS as the file declares it: an EPSG code ("EPSG:31983") or a `.prj`'s text; null if none. */
  crs: string | null;
}

export interface ReadImageOptions {
  /** The text of a world file beside the image. */
  worldFile?: string | null;
  /** The text of a `.prj` beside the image. */
  prj?: string | null;
  /** Pixels above which the Image is read reduced. Default `IMAGE_CEILING`. */
  ceiling?: number;
  /**
   * The most pixels read or drawn at once. A GeoTIFF read reduced with no
   * overview small enough is read a band of rows at a time, so memory stays
   * near the reduced size; a PNG or JPEG is drawn a strip at a time, as
   * browsers refuse canvases much larger than this. Default `BAND_PIXELS`.
   */
  bandPixels?: number;
}

/** A band read or drawn at once: 16 million pixels, 64 MB of RGBA, under WebKit's canvas limit. */
export const BAND_PIXELS = 16_000_000;

/**
 * Where a file's columns and rows lie, from the top-left corner of the
 * top-left pixel: X = a·col + b·row + c, Y = d·col + e·row + f.
 */
export type Affine = readonly [number, number, number, number, number, number];

/** The size an Image is read at: its own, or less, so it holds at most `ceiling` pixels. */
export function decodedSize(width: number, height: number, ceiling = IMAGE_CEILING) {
  if (width * height <= ceiling) return { columns: width, rows: height };
  const f = Math.sqrt(ceiling / (width * height));
  return {
    columns: Math.max(1, Math.floor(width * f)),
    rows: Math.max(1, Math.floor(height * f)),
  };
}

/** A file's transform as the Registration of its Image, Frame (column, −row) to `crs`. */
export function registrationOfAffine(affine: Affine, crs: string | null): Registration {
  const [a, b, c, d, e, f] = affine;
  // y is −row, so the row terms change sign; 0 − x keeps −0 out of the JSON
  return {
    version: 1,
    model: "affine2d",
    crs,
    linear: [
      [a, 0 - b],
      [d, 0 - e],
    ],
    translation: [c, f],
    points: [],
    rms: { fit: null, check: null },
  };
}

/** Half a pixel up and left: a transform given at the top-left pixel's centre, moved to its corner. */
const toCorner = ([a, b, c, d, e, f]: Affine): Affine => [
  a,
  b,
  c - 0.5 * a - 0.5 * b,
  d,
  e,
  f - 0.5 * d - 0.5 * e,
];

/**
 * A world file's six numbers — A, D, B, E, C, F, one a line — as the
 * transform from the top-left corner. C and F are the top-left pixel's
 * centre, so the corner is half a pixel from them.
 */
export function parseWorldFile(text: string): Affine {
  const fields = text.split(/\r?\n/).map((l) => l.trim());
  const values = fields.filter((l) => l !== "");
  const fail = (reason: string) =>
    new Problem("image.bad_world_file", `not a world file: ${reason}`, { reason });
  if (values.length !== 6) throw fail(`it has ${values.length} numbers, not 6`);
  const n = values.map(Number);
  if (!n.every(Number.isFinite)) throw fail("a line is not a number");
  const [A, D, B, E, C, F] = n as [number, number, number, number, number, number];
  if (A * E - B * D === 0) throw fail("its pixels have no area");
  return toCorner([A, B, C, D, E, F]);
}

const isTiff = (b: Uint8Array) =>
  (b[0] === 0x49 && b[1] === 0x49 && (b[2] === 42 || b[2] === 43) && b[3] === 0) ||
  (b[0] === 0x4d && b[1] === 0x4d && b[2] === 0 && (b[3] === 42 || b[3] === 43));

/** An Image from a file's bytes, at most `ceiling` pixels, with where it says it is. */
export async function readImage(
  bytes: ArrayBuffer,
  options: ReadImageOptions = {},
): Promise<ReadImage> {
  const ceiling = options.ceiling ?? IMAGE_CEILING;
  const bandPixels = Math.max(1, options.bandPixels ?? BAND_PIXELS);
  const prj = options.prj?.trim() || null;
  const world = options.worldFile ? parseWorldFile(options.worldFile) : null;
  if (isTiff(new Uint8Array(bytes, 0, Math.min(4, bytes.byteLength)))) {
    const read = await readTiff(bytes, ceiling, bandPixels);
    const crs = read.crs ?? prj;
    const affine = read.affine ?? world;
    return {
      image: read.image,
      crs,
      registration: affine ? registrationOfAffine(affine, crs) : null,
    };
  }
  const image = await decodePicture(bytes, ceiling, bandPixels);
  return { image, crs: prj, registration: world ? registrationOfAffine(world, prj) : null };
}

const PHOTOMETRIC_COLOURS = new Set([0, 1, 2, 3, 6]); // white/black is zero, RGB, palette, YCbCr

/** Why a TIFF holds values rather than colours, or null if it is an Image. */
function notColours(dir: Record<string, unknown>, samples: number): string | null {
  const bits = Array.from((dir.BitsPerSample as ArrayLike<number>) ?? [8]);
  const formats = Array.from((dir.SampleFormat as ArrayLike<number> | undefined) ?? [1]);
  const photometric = Number(dir.PhotometricInterpretation ?? 1);
  if (formats.some((f) => f !== 1)) return "its samples are not unsigned integers";
  if (!PHOTOMETRIC_COLOURS.has(photometric)) return `its colour model (${photometric}) is not one`;
  if (photometric === 3 ? bits.some((b) => b > 8) : bits.some((b) => b !== 8))
    return `it has ${bits[0]}-bit samples, not 8`;
  const colours = photometric === 2 || photometric === 6 ? 3 : 1;
  if (samples !== colours && samples !== colours + 1)
    return `it has ${samples} bands, not ${colours} (and an alpha)`;
  return null;
}

async function readTiff(bytes: ArrayBuffer, ceiling: number, bandPixels: number) {
  let tiff: GeoTIFF;
  let image: GeoTIFFImage;
  try {
    tiff = await fromArrayBuffer(bytes);
    image = await tiff.getImage();
  } catch (e) {
    throw unreadable(e);
  }
  const dir = image.fileDirectory as Record<string, unknown>;
  const samples = image.getSamplesPerPixel();
  const why = notColours(dir, samples);
  if (why) throw new Problem("image.not_colours", `not an Image: ${why}`, { reason: why });

  const width = image.getWidth();
  const height = image.getHeight();
  const keys = (image.getGeoKeys?.() ?? {}) as Record<string, number | undefined>;
  const epsg = keys.ProjectedCSTypeGeoKey ?? keys.GeographicTypeGeoKey;
  const crs = epsg && epsg !== 32767 ? `EPSG:${epsg}` : null;
  const affine = affineOf(image, dir, keys.GTRasterTypeGeoKey === 2);

  const { columns, rows } = decodedSize(width, height, ceiling);
  // the smallest overview still at least as large as what is read: a page
  // of reduced resolution (NewSubfileType bit 1), not a mask (bit 4), with
  // the Image's own samples
  let source = image;
  const like = (o: GeoTIFFImage) => {
    const d = o.fileDirectory as Record<string, unknown>;
    const kind = Number(d.NewSubfileType ?? 0);
    return (
      (kind & 1) === 1 &&
      (kind & 4) === 0 &&
      o.getSamplesPerPixel() === samples &&
      d.PhotometricInterpretation === dir.PhotometricInterpretation &&
      notColours(d, samples) === null
    );
  };
  for (let i = 1; i < (await tiff.getImageCount()); i++) {
    const o = await tiff.getImage(i);
    if (
      like(o) &&
      o.getWidth() >= columns &&
      o.getHeight() >= rows &&
      o.getWidth() < source.getWidth()
    )
      source = o;
  }

  const rgba = new Uint8Array(columns * rows * 4);
  const photometric = Number(dir.PhotometricInterpretation ?? 1);
  const extra = Array.from((dir.ExtraSamples as ArrayLike<number> | undefined) ?? []);
  // an extra sample is alpha when the file says so (1 associated, 2 not)
  const alphaBand =
    samples === (photometric === 2 || photometric === 6 ? 4 : 2) &&
    (extra[0] === 1 || extra[0] === 2)
      ? samples - 1
      : null;
  const noData = image.getGDALNoData();
  const sw = source.getWidth();
  const sh = source.getHeight();
  // a band of rows at a time, each read at the reduced size: geotiff.js reads
  // a whole window before it resamples it
  const bandRows = Math.max(1, Math.floor(bandPixels / (sw * (sh / rows))));
  try {
    for (let r0 = 0; r0 < rows; r0 += bandRows) {
      const r1 = Math.min(rows, r0 + bandRows);
      const y0 = Math.round((r0 * sh) / rows);
      const y1 = Math.max(y0 + 1, Math.round((r1 * sh) / rows));
      const part = {
        window: [0, y0, sw, y1],
        width: columns,
        height: r1 - r0,
        interleave: true,
      };
      const n = columns * (r1 - r0);
      const at = r0 * columns * 4;
      const rgb = (await source.readRGB({
        ...part,
        resampleMethod: "bilinear",
        enableAlpha: photometric === 2 && alphaBand !== null,
      })) as unknown as ArrayLike<number>;
      const channels = rgb.length / n;
      for (let i = 0; i < n; i++) {
        rgba[at + i * 4] = rgb[i * channels] ?? 0;
        rgba[at + i * 4 + 1] = rgb[i * channels + 1] ?? 0;
        rgba[at + i * 4 + 2] = rgb[i * channels + 2] ?? 0;
        rgba[at + i * 4 + 3] = channels === 4 ? (rgb[i * channels + 3] ?? 255) : 255;
      }
      if (alphaBand !== null && channels !== 4) {
        // readRGB keeps alpha only for RGB: read it as it is stored
        const alpha = (await source.readRasters({
          ...part,
          samples: [alphaBand],
          resampleMethod: "bilinear",
        })) as unknown as ArrayLike<number>;
        for (let i = 0; i < n; i++) rgba[at + i * 4 + 3] = alpha[i] ?? 255;
      }
      if (noData !== null && noData !== undefined) {
        // no data is a pixel whose every colour band, as stored, is the value
        const raw = (await source.readRasters({
          ...part,
          resampleMethod: "nearest",
        })) as unknown as ArrayLike<number>;
        const bands = raw.length / n;
        const colours = alphaBand === null ? bands : bands - 1;
        for (let i = 0; i < n; i++) {
          let all = true;
          for (let k = 0; k < colours && all; k++) all = raw[i * bands + k] === Number(noData);
          if (all) rgba[at + i * 4 + 3] = 0;
        }
      }
    }
  } catch (e) {
    throw unreadable(e);
  }
  return { image: { width, height, columns, rows, rgba }, crs, affine };
}

/** The tags' transform, from the top-left corner; null when the file states none. */
function affineOf(image: GeoTIFFImage, dir: Record<string, unknown>, atCentre: boolean) {
  const t = dir.ModelTransformation as number[] | undefined;
  let affine: Affine;
  if (t && t.length >= 8) {
    affine = [t[0] ?? 1, t[1] ?? 0, t[3] ?? 0, t[4] ?? 0, t[5] ?? -1, t[7] ?? 0];
  } else if (dir.ModelTiepoint && dir.ModelPixelScale) {
    const [ox, oy] = image.getOrigin();
    const [rx, ry] = image.getResolution();
    affine = [rx ?? 1, 0, ox ?? 0, 0, ry ?? -1, oy ?? 0];
  } else {
    return null;
  }
  return atCentre ? toCorner(affine) : affine;
}

const unreadable = (e: unknown) => {
  const reason = e instanceof Error ? e.message : String(e);
  return new Problem("image.unreadable", `the image cannot be read: ${reason}`, { reason });
};

/** A PNG, JPEG or anything else the browser decodes, as RGBA, at most `ceiling` pixels. */
async function decodePicture(
  bytes: ArrayBuffer,
  ceiling: number,
  bandPixels: number,
): Promise<DecodedImage> {
  if (typeof createImageBitmap !== "function" || typeof OffscreenCanvas !== "function")
    throw new Problem(
      "image.no_decoder",
      "this runtime cannot decode a PNG or JPEG: read it in a browser or a Worker",
    );
  const blob = new Blob([bytes]);
  const raw = { premultiplyAlpha: "none", colorSpaceConversion: "none" } as const;
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(blob, raw);
  } catch (e) {
    throw unreadable(e);
  }
  const { width, height } = bitmap;
  const { columns, rows } = decodedSize(width, height, ceiling);
  if (columns !== width || rows !== height) {
    bitmap.close();
    bitmap = await createImageBitmap(blob, {
      ...raw,
      resizeWidth: columns,
      resizeHeight: rows,
      resizeQuality: "high",
    });
  }
  // a strip of rows at a time: browsers refuse canvases much larger than one
  const rgba = new Uint8Array(columns * rows * 4);
  const strip = Math.max(1, Math.floor(bandPixels / columns));
  try {
    for (let r0 = 0; r0 < rows; r0 += strip) {
      const h = Math.min(strip, rows - r0);
      const canvas = new OffscreenCanvas(columns, h);
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error(`no 2D canvas of ${columns} × ${h}`);
      ctx.drawImage(bitmap, 0, -r0);
      rgba.set(ctx.getImageData(0, 0, columns, h).data, r0 * columns * 4);
    }
  } catch (e) {
    throw unreadable(e);
  } finally {
    bitmap.close();
  }
  return { width, height, columns, rows, rgba };
}

/** What `image.worker.ts` answers. */
export type ImageWorkerReply =
  | { id: number; ok: true; read: ReadImage }
  | {
      id: number;
      ok: false;
      code: string;
      english: string;
      params: Record<string, string | number>;
    };

let nextRequest = 1;

/**
 * `readImage` in a Worker running `image.worker.ts`, so decoding a large
 * Image keeps the UI thread free. The bytes are handed over (transferred),
 * not copied: `bytes` is empty afterwards. A failure rejects with the same
 * Problem as `readImage`; a worker that fails to load or dies rejects with
 * `image.unreadable`.
 */
export function readImageInWorker(
  worker: Worker,
  bytes: ArrayBuffer,
  options: ReadImageOptions = {},
): Promise<ReadImage> {
  const id = nextRequest++;
  return new Promise((resolve, reject) => {
    const done = () => {
      worker.removeEventListener("message", answer);
      worker.removeEventListener("error", failed);
      worker.removeEventListener("messageerror", failed);
    };
    const answer = (e: MessageEvent<ImageWorkerReply>) => {
      if (e.data?.id !== id) return;
      done();
      if (e.data.ok) resolve(e.data.read);
      else reject(new Problem(e.data.code, e.data.english, e.data.params));
    };
    // the worker did not load, died, or sent what cannot be read
    const failed = (e: Event) => {
      done();
      reject(unreadable((e as ErrorEvent).message || `the image worker failed (${e.type})`));
    };
    worker.addEventListener("message", answer);
    worker.addEventListener("error", failed);
    worker.addEventListener("messageerror", failed);
    worker.postMessage({ id, bytes, options }, [bytes]);
  });
}
