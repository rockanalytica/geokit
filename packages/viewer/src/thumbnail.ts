// A small picture of a scene, for a list of projects: drawn by a parallel
// camera the way the app says, framed tightly round what is drawn, on nothing,
// so that it sits on whatever colour the page has. The app encodes and keeps it.
//
// What is drawn is found by drawing it: only the shaders know where a layer's
// instances, its sized points and what a Section leaves of it fall. The first
// look takes in all the bounds, and each next one what the last found.

import {
  Color,
  OrthographicCamera,
  type Scene,
  SRGBColorSpace,
  Vector3,
  WebGLRenderTarget,
} from "three";
import { boundsToScene } from "./frame";
import type { HostRenderer } from "./host";
import { Problem } from "./problem";
import type { Bounds, Vec3 } from "./types";
import { length, unit } from "./vec";

export interface ThumbnailOptions {
  /** Pixels. */
  width: number;
  height: number;
  /** The way the picture looks, World: `sectionDirection(azimuth, plunge)` gives one. Up is up, or north looking down. */
  direction: Vec3;
  /** A box that holds everything drawn, World coordinates. It need not be tight, but what is smaller than a pixel of it may be missed. */
  bounds: Bounds;
  /** Left empty on each side, as a share of the picture; default 0.04. */
  margin?: number;
}

export interface Thumbnail {
  width: number;
  height: number;
  /** Rows from the top, four bytes a pixel, colours not multiplied by alpha: as `ImageData` takes them. */
  rgba: Uint8ClampedArray<ArrayBuffer>;
}

/** Left, right, bottom, top. */
type Frame = [number, number, number, number];

/** How many looks frame the picture before it is drawn: points and lines keep their size in pixels as it closes in. */
const LOOKS = 2;

/**
 * Draw the scene as it is now into a picture; null when nothing shows. The
 * renderer and the scene are left as they were. `LayerHost.thumbnail` hides
 * what is not a layer first.
 */
export function thumbnail(
  renderer: HostRenderer,
  scene: Scene,
  origin: Vec3,
  options: ThumbnailOptions,
): Thumbnail | null {
  const { width, height, direction, margin = 0.04 } = options;
  if (!(Number.isInteger(width) && Number.isInteger(height) && width > 0 && height > 0))
    throw new Problem("thumbnail.size", "a picture's size must be whole pixels, 1 or more", {
      width,
      height,
    });
  if (!(length(direction) > 0) || !(margin >= 0 && margin < 0.5))
    throw new Problem("thumbnail.view", "a picture needs a direction, and a margin under a half");
  const b = boundsToScene(options.bounds, origin);
  const middle = new Vector3(...b.min).add(new Vector3(...b.max)).multiplyScalar(0.5);
  const radius = new Vector3(...b.min).distanceTo(middle) || 1;
  if (!Number.isFinite(radius)) return null;

  const d = new Vector3(...unit(direction));
  const camera = new OrthographicCamera();
  camera.near = 0;
  camera.far = 4 * radius;
  camera.up.set(0, 0, 1);
  if (Math.abs(d.z) > 0.999) camera.up.set(0, 1, 0);
  camera.position.copy(middle).addScaledVector(d, -2 * radius);
  camera.lookAt(middle);

  const target = new WebGLRenderTarget(width, height, { samples: 4 });
  // On the screen, three.js's materials encode their colours for it and the
  // kit's own shaders write theirs encoded already; into an ordinary target
  // three.js's would not. A target marked as the screen's stand-in (three.js's
  // mark for a headset's) is drawn as the screen is, and plain bytes keep the
  // GPU from encoding them again.
  target.texture.colorSpace = SRGBColorSpace;
  target.texture.internalFormat = "RGBA8";
  (target as { isXRRenderTarget?: boolean }).isXRRenderTarget = true;

  const before = {
    target: renderer.getRenderTarget(),
    colour: renderer.getClearColor(new Color()),
    alpha: renderer.getClearAlpha(),
    background: scene.background,
  };
  const pixels = new Uint8Array(width * height * 4);
  const draw = (f: Frame) => {
    [camera.left, camera.right, camera.bottom, camera.top] = f;
    camera.updateProjectionMatrix();
    // before every draw: resolving the samples leaves the canvas bound
    renderer.setRenderTarget(target);
    renderer.render(scene, camera);
    renderer.readRenderTargetPixels(target, 0, 0, width, height, pixels);
  };
  try {
    renderer.setClearColor(new Color(0, 0, 0), 0);
    scene.background = null;
    let frame = fitted([-radius, radius, -radius, radius], width, height, 0);
    for (let look = 0; look < LOOKS; look++) {
      draw(frame);
      const found = drawnFrame(pixels, width, height, frame);
      if (!found) return null;
      // what covers no pixel's middle is not seen: up to a pixel more on each side
      const px = (frame[1] - frame[0]) / width;
      const [l, r, b, t] = found;
      frame = fitted([l - px, r + px, b - px, t + px], width, height, margin);
    }
    draw(frame);
  } finally {
    renderer.setRenderTarget(before.target);
    renderer.setClearColor(before.colour, before.alpha);
    scene.background = before.background;
    target.dispose();
  }
  return { width, height, rgba: upright(pixels, width, height) };
}

/** The frame widened to the picture's shape, with `margin` of the picture on each side. */
export function fitted([l, r, b, t]: Frame, width: number, height: number, margin: number): Frame {
  const keep = 1 - 2 * margin;
  let w = (r - l) / keep;
  let h = (t - b) / keep;
  if (w * height < h * width) w = (h * width) / height;
  else h = (w * height) / width;
  const [x, y] = [(l + r) / 2, (b + t) / 2];
  return [x - w / 2, x + w / 2, y - h / 2, y + h / 2];
}

/** The part of `frame` where anything was drawn, to the pixel; null for nothing. Rows are from the bottom, as GL reads them. */
export function drawnFrame(
  pixels: Uint8Array,
  width: number,
  height: number,
  [l, r, b, t]: Frame,
): Frame | null {
  let [x0, x1, y0, y1] = [width, -1, height, -1];
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      if (!pixels[(y * width + x) * 4 + 3]) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      y1 = y;
    }
  if (x1 < 0) return null;
  const [px, py] = [(r - l) / width, (t - b) / height];
  return [l + x0 * px, l + (x1 + 1) * px, b + y0 * py, b + (y1 + 1) * py];
}

/**
 * Rows from the top, and each colour as it is rather than as it covers its
 * pixel: at an edge, and where a layer is see-through, what was drawn is
 * mixed with the empty black behind it, and would show as a dark rim.
 */
export function upright(
  pixels: Uint8Array,
  width: number,
  height: number,
): Uint8ClampedArray<ArrayBuffer> {
  const out = new Uint8ClampedArray(pixels.length);
  const row = width * 4;
  for (let y = 0; y < height; y++)
    out.set(pixels.subarray((height - 1 - y) * row, (height - y) * row), y * row);
  for (let i = 0; i < out.length; i += 4) {
    const a = out[i + 3] ?? 0;
    if (a === 0 || a === 255) continue;
    for (let k = i; k < i + 3; k++) out[k] = ((out[k] ?? 0) * 255) / a;
  }
  return out;
}
