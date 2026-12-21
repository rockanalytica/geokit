// Image layer (GLOSSARY: Image layer): one Image drawn where its
// Registration puts it, in one of three placements.
//
// - flat: on a level plane at an elevation the app gives. The Registration
//   takes the Image's Frame (column, −row) to World x, y.
// - standing: upright along a Trace. The Registration takes the Frame to
//   (distance along the Trace, elevation); the sheet bends at each of the
//   Trace's points, and past its ends it carries straight on. Both sides are
//   drawn as they are, so from behind it is seen mirrored, as a real sheet.
// - draped: laid from above onto a Mesh. Each vertex's pixel is where the
//   inverse Registration takes its World x, y; an affine is linear, so that
//   is exact across each triangle. Drawn just in front of the Mesh, so the
//   Mesh layer may be shown under it.
//
// Every vertex carries its pixel, and each tile of at most `TILE` pixels a
// side is one texture with mipmaps, drawing only the pixels inside its own
// rectangle: WebGL2 promises textures of 4096 and no more. A pixel with
// alpha 0 (the file's no data) is not drawn, nor picked.
//
// Picking is the whole Image as one id; where on it the pick fell is worked
// out from the pick ray, in double precision: against the plane, the Trace's
// planes, or the Mesh's triangles (O(triangles) a pick).

import {
  BufferGeometry,
  DataTexture,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  LinearFilter,
  LinearMipmapLinearFilter,
  type Material,
  Mesh,
  type Plane,
  RGBAFormat,
  ShaderMaterial,
  Uint32BufferAttribute,
  UnsignedByteType,
  Vector3,
} from "three";
import { NO_FRAME, type SceneFrame, toScene } from "../frame";
import type { DecodedImage } from "../image";
import {
  applyClip,
  CLIP_FRAG,
  CLIP_FRAG_PARS,
  CLIP_VERT,
  CLIP_VERT_PARS,
  type Pickable,
  type PickIds,
  type PickPass,
  type PickRay,
  type PickTarget,
  pickMaterial,
} from "../picking";
import { Problem } from "../problem";
import type { Registration } from "../registration";
import type { Vec3 } from "../types";
import type { MeshSource } from "./mesh";

/** The largest side of one tile's texture, pixels: what WebGL2 promises everywhere. */
export const TILE = 4096;

/** Points on the map, World x, y; distance along it is measured in plan from the first. */
export type Trace = readonly (readonly [number, number])[];

export type ImagePlacement =
  | { kind: "flat"; elevation: number }
  | { kind: "standing"; trace: Trace }
  | { kind: "draped"; mesh: MeshSource };

export interface ImageView {
  /** 0 to 1. */
  opacity: number;
}

/** A 2D Registration and its inverse: Frame to placed and back. */
export interface Affine2d {
  /** x = a·u + b·v + c, y = d·u + e·v + f. */
  forward: [number, number, number, number, number, number];
  inverse: [number, number, number, number, number, number];
}

const bad = (code: string, english: string, params: Record<string, string | number> = {}) =>
  new Problem(code, english, params);

/** A 2D Registration as forward and inverse affines; anything else is `image.bad_registration`. */
export function affine2dOf(r: Registration): Affine2d {
  if (r.model !== "similarity2d" && r.model !== "affine2d")
    throw bad("image.bad_registration", `an Image needs a 2D Registration, not ${r.model}`, {
      model: r.model,
    });
  const [[a = 0, b = 0] = [], [d = 0, e = 0] = []] = r.linear;
  const [c = 0, f = 0] = r.translation;
  const det = a * e - b * d;
  if (!(Number.isFinite(det) && det !== 0) || ![c, f].every(Number.isFinite))
    throw bad(
      "image.bad_registration",
      "the Registration cannot be undone: its pixels have no area",
    );
  return {
    forward: [a, b, c, d, e, f],
    inverse: [e / det, -b / det, (b * f - e * c) / det, -d / det, a / det, (d * c - a * f) / det],
  };
}

const apply = ([a, b, c, d, e, f]: readonly number[], u: number, v: number): [number, number] => [
  (a ?? 0) * u + (b ?? 0) * v + (c ?? 0),
  (d ?? 0) * u + (e ?? 0) * v + (f ?? 0),
];

/** A Trace's points' distances along it, in plan, from the first; refuses one that cannot carry a sheet. */
export function traceDistances(trace: Trace): number[] {
  if (trace.length < 2)
    throw bad("image.bad_trace", "a Trace needs two points at least", { points: trace.length });
  const out = [0];
  for (let i = 1; i < trace.length; i++) {
    const [x0, y0] = trace[i - 1] ?? [0, 0];
    const [x1, y1] = trace[i] ?? [0, 0];
    const l = Math.hypot(x1 - x0, y1 - y0);
    if (![x0, y0, x1, y1].every(Number.isFinite) || l === 0)
      throw bad(
        "image.bad_trace",
        `the Trace's point ${i} is not finite or repeats the one before`,
        {
          index: i,
        },
      );
    out.push((out[i - 1] ?? 0) + l);
  }
  return out;
}

/** Segment k of a Trace: where it starts, its unit direction in plan, and its span of distance. */
function segments(trace: Trace, along: number[]) {
  const m = trace.length - 1;
  return Array.from({ length: m }, (_, k) => {
    const [x0, y0] = trace[k] as readonly [number, number];
    const [x1, y1] = trace[k + 1] as readonly [number, number];
    const l = (along[k + 1] ?? 0) - (along[k] ?? 0);
    return {
      start: [x0, y0] as const,
      dir: [(x1 - x0) / l, (y1 - y0) / l] as const,
      d0: along[k] ?? 0,
      // past the ends the sheet carries straight on
      lo: k === 0 ? Number.NEGATIVE_INFINITY : (along[k] ?? 0),
      hi: k === m - 1 ? Number.POSITIVE_INFINITY : (along[k + 1] ?? 0),
    };
  });
}

type Pt = [number, number];

/** A convex polygon cut to the side of d (its x) where keep(d) holds. */
function clip(poly: Pt[], edge: number, keepAbove: boolean): Pt[] {
  const inside = (p: Pt) => (keepAbove ? p[0] >= edge : p[0] <= edge);
  const out: Pt[] = [];
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i] as Pt;
    const q = poly[(i + 1) % poly.length] as Pt;
    if (inside(p)) out.push(p);
    if (inside(p) !== inside(q)) {
      const t = (edge - p[0]) / (q[0] - p[0]);
      out.push([edge, p[1] + t * (q[1] - p[1])]);
    }
  }
  return out;
}

/** A rectangle of the Image's Frame: u from u0 to u1, v from v0 to v1 (v0 < v1 ≤ 0). */
export type PixelRect = readonly [number, number, number, number];

/**
 * The triangles of one rectangle of a flat or standing Image: positions in
 * Scene coordinates about `origin`, and each vertex's pixel.
 */
export function sheetTriangles(
  rect: PixelRect,
  affine: Affine2d,
  placement: Exclude<ImagePlacement, { kind: "draped" }>,
  origin: Vec3,
): { position: Float32Array; pixel: Float32Array } {
  const [u0, v0, u1, v1] = rect;
  const corners: Pt[] = [
    [u0, v0],
    [u1, v0],
    [u1, v1],
    [u0, v1],
  ];
  const world: number[] = [];
  const pixel: number[] = [];
  const push = (x: number, y: number, z: number, u: number, v: number) => {
    world.push(x, y, z);
    pixel.push(u, v);
  };
  if (placement.kind === "flat") {
    const z = placement.elevation;
    if (!Number.isFinite(z))
      throw bad("image.bad_placement", "a flat Image needs a finite elevation");
    for (const i of [0, 1, 2, 0, 2, 3]) {
      const [u, v] = corners[i] as Pt;
      const [x, y] = apply(affine.forward, u, v);
      push(x, y, z, u, v);
    }
  } else {
    // in (distance, elevation), cut at each of the Trace's points
    const sheet = corners.map(([u, v]) => apply(affine.forward, u, v));
    for (const s of segments(placement.trace, traceDistances(placement.trace))) {
      let poly = sheet;
      if (Number.isFinite(s.lo)) poly = clip(poly, s.lo, true);
      if (Number.isFinite(s.hi)) poly = clip(poly, s.hi, false);
      for (let i = 1; i + 1 < poly.length; i++)
        for (const [dist, z] of [poly[0], poly[i], poly[i + 1]] as Pt[]) {
          const [u, v] = apply(affine.inverse, dist, z);
          const t = dist - s.d0;
          push(s.start[0] + t * s.dir[0], s.start[1] + t * s.dir[1], z, u, v);
        }
    }
  }
  return { position: toScene(world, origin), pixel: Float32Array.from(pixel) };
}

/** Each vertex's pixel on a draped Image: where the inverse Registration takes its World x, y. */
export function drapedPixels(mesh: MeshSource, affine: Affine2d): Float32Array {
  const n = Math.floor(mesh.vertices.length / 3);
  const out = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    const [u, v] = apply(affine.inverse, mesh.vertices[i * 3] ?? 0, mesh.vertices[i * 3 + 1] ?? 0);
    out[i * 2] = u;
    out[i * 2 + 1] = v;
  }
  return out;
}

/** The tiles of an Image: what each reads of the decoded pixels, and the rectangle of its Frame it covers. */
export function tilesOf(
  image: Pick<DecodedImage, "width" | "height" | "columns" | "rows">,
  tile = TILE,
) {
  const sx = image.width / image.columns;
  const sy = image.height / image.rows;
  const out: { c0: number; r0: number; c1: number; r1: number; rect: PixelRect }[] = [];
  for (let r0 = 0; r0 < image.rows; r0 += tile)
    for (let c0 = 0; c0 < image.columns; c0 += tile) {
      const c1 = Math.min(c0 + tile, image.columns);
      const r1 = Math.min(r0 + tile, image.rows);
      out.push({ c0, r0, c1, r1, rect: [c0 * sx, 0 - r1 * sy, c1 * sx, 0 - r0 * sy] });
    }
  return out;
}

/** Where on the Image a ray falls, if it does: its pixel and World position. */
export interface ImageHit {
  pixel: [number, number];
  position: Vec3;
  /** Along the ray, from its origin. */
  distance: number;
}

/** Whether a place, World coordinates, is drawn; true when nothing is said. */
export type Drawn = (position: Vec3) => boolean;

/** The ray's nearest crossing of a flat or standing Image, inside it and `drawn`, or null. */
export function hitSheet(
  ray: PickRay,
  affine: Affine2d,
  placement: Exclude<ImagePlacement, { kind: "draped" }>,
  size: { width: number; height: number },
  drawn: Drawn = () => true,
): ImageHit | null {
  const { origin: o, direction: dir } = ray;
  // a pixel of slack: the id pass saw it, the ray may graze its edge
  const inside = ([u, v]: [number, number]) =>
    u >= -1 && u <= size.width + 1 && v >= -size.height - 1 && v <= 1;
  if (placement.kind === "flat") {
    if (dir[2] === 0) return null;
    const t = (placement.elevation - o[2]) / dir[2];
    if (!(t > 0)) return null;
    const p: Vec3 = [o[0] + t * dir[0], o[1] + t * dir[1], placement.elevation];
    const pixel = apply(affine.inverse, p[0], p[1]);
    return inside(pixel) && drawn(p) ? { pixel, position: p, distance: t } : null;
  }
  let best: ImageHit | null = null;
  for (const s of segments(placement.trace, traceDistances(placement.trace))) {
    // the segment's upright plane: its normal is level, across the Trace
    const n = [-s.dir[1], s.dir[0]] as const;
    const denom = n[0] * dir[0] + n[1] * dir[1];
    if (denom === 0) continue;
    const t = (n[0] * (s.start[0] - o[0]) + n[1] * (s.start[1] - o[1])) / denom;
    if (!(t > 0) || (best && t >= best.distance)) continue;
    const p: Vec3 = [o[0] + t * dir[0], o[1] + t * dir[1], o[2] + t * dir[2]];
    const dist = s.d0 + s.dir[0] * (p[0] - s.start[0]) + s.dir[1] * (p[1] - s.start[1]);
    if (dist < s.lo || dist > s.hi) continue;
    const pixel = apply(affine.inverse, dist, p[2]);
    if (inside(pixel) && drawn(p)) best = { pixel, position: p, distance: t };
  }
  return best;
}

/** The ray's nearest crossing of a Mesh's triangles that is `drawn` (Möller–Trumbore, double precision), or null. */
export function hitMesh(
  ray: PickRay,
  mesh: MeshSource,
  drawn: Drawn = () => true,
): { position: Vec3; distance: number } | null {
  const { origin: o, direction: d } = ray;
  const v = mesh.vertices;
  const f = mesh.faces;
  let best = Number.POSITIVE_INFINITY;
  for (let i = 0; i + 2 < f.length; i += 3) {
    const a = (f[i] ?? 0) * 3;
    const b = (f[i + 1] ?? 0) * 3;
    const c = (f[i + 2] ?? 0) * 3;
    const ax = v[a] ?? 0;
    const ay = v[a + 1] ?? 0;
    const az = v[a + 2] ?? 0;
    const e1x = (v[b] ?? 0) - ax;
    const e1y = (v[b + 1] ?? 0) - ay;
    const e1z = (v[b + 2] ?? 0) - az;
    const e2x = (v[c] ?? 0) - ax;
    const e2y = (v[c + 1] ?? 0) - ay;
    const e2z = (v[c + 2] ?? 0) - az;
    const px = d[1] * e2z - d[2] * e2y;
    const py = d[2] * e2x - d[0] * e2z;
    const pz = d[0] * e2y - d[1] * e2x;
    const det = e1x * px + e1y * py + e1z * pz;
    if (det === 0) continue;
    const inv = 1 / det;
    const tx = o[0] - ax;
    const ty = o[1] - ay;
    const tz = o[2] - az;
    const s = (tx * px + ty * py + tz * pz) * inv;
    if (s < 0 || s > 1) continue;
    const qx = ty * e1z - tz * e1y;
    const qy = tz * e1x - tx * e1z;
    const qz = tx * e1y - ty * e1x;
    const w = (d[0] * qx + d[1] * qy + d[2] * qz) * inv;
    if (w < 0 || s + w > 1) continue;
    const t = (e2x * qx + e2y * qy + e2z * qz) * inv;
    if (t > 0 && t < best && drawn([o[0] + t * d[0], o[1] + t * d[1], o[2] + t * d[2]])) best = t;
  }
  return Number.isFinite(best)
    ? { position: [o[0] + best * d[0], o[1] + best * d[1], o[2] + best * d[2]], distance: best }
    : null;
}

const VERT = /* glsl */ `
  attribute vec2 aPixel;
  varying vec2 vPixel;
  ${CLIP_VERT_PARS}
  void main() {
    vPixel = aPixel;
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mvPosition;
    ${CLIP_VERT}
  }
`;

// The tile's own pixels, a hair beyond its edges so tiles meet without a
// seam, and nothing where the Image has no data
const SAMPLE = /* glsl */ `
  vec2 uv = vec2((vPixel.x - uRect.x) / (uRect.z - uRect.x), (uRect.w - vPixel.y) / (uRect.w - uRect.y));
  if (uv.x < -1e-4 || uv.x > 1.0001 || uv.y < -1e-4 || uv.y > 1.0001) discard;
  vec4 texel = texture2D(uMap, clamp(uv, 0.0, 1.0));
  if (texel.a < 0.5 / 255.0) discard;
`;
const SAMPLE_HEAD = /* glsl */ `
  uniform sampler2D uMap;
  uniform vec4 uRect;
  varying vec2 vPixel;
`;

const FRAG = /* glsl */ `
  precision highp float;
  uniform float uOpacity;
  ${SAMPLE_HEAD}
  ${CLIP_FRAG_PARS}
  void main() {
    ${CLIP_FRAG}
    ${SAMPLE}
    gl_FragColor = vec4(texel.rgb, texel.a * uOpacity);
  }
`;

export class ImageLayer implements Pickable {
  readonly object = new Group();
  readonly affine: Affine2d;
  private readonly textures: DataTexture[] = [];
  private readonly geometries: BufferGeometry[] = [];
  private readonly materials: ShaderMaterial[] = [];
  private readonly idMaterials: ShaderMaterial[] = [];
  private readonly meshes: Mesh[] = [];
  private readonly base: number;
  private readonly pickIds: PickIds;
  /** Some pixels part see-through: drawn blended even at full opacity. */
  private readonly partAlpha: boolean;
  /** The Section's planes, Scene coordinates, as `setClip` last gave them. */
  private clip: { planes: readonly Plane[]; intersect: boolean } | null = null;
  readonly width: number;
  readonly height: number;

  constructor(
    image: DecodedImage,
    registration: Registration,
    readonly placement: ImagePlacement,
    view: ImageView,
    readonly frame: SceneFrame = NO_FRAME,
  ) {
    this.pickIds = frame.ids;
    this.affine = affine2dOf(registration);
    const { columns, rows, rgba } = image;
    if (!(columns > 0 && rows > 0) || rgba.length !== columns * rows * 4)
      throw bad("image.bad_pixels", `the pixels are not ${columns} × ${rows} RGBA`, {
        columns,
        rows,
      });
    this.width = image.width;
    this.height = image.height;
    this.object.name = "Image";
    let part = false;
    for (let i = 3; i < rgba.length && !part; i += 4) part = rgba[i] !== 0 && rgba[i] !== 255;
    this.partAlpha = part;

    let draped: BufferGeometry | null = null;
    if (placement.kind === "draped") {
      const { vertices, faces } = placement.mesh;
      if (vertices.length % 3 !== 0 || faces.length % 3 !== 0)
        throw bad("image.bad_placement", "the Mesh's vertices and faces are not in threes");
      draped = new BufferGeometry();
      draped.setAttribute(
        "position",
        new Float32BufferAttribute(toScene(vertices, frame.origin), 3),
      );
      draped.setAttribute(
        "aPixel",
        new Float32BufferAttribute(drapedPixels(placement.mesh, this.affine), 2),
      );
      draped.setIndex(new Uint32BufferAttribute(faces, 1));
      this.geometries.push(draped);
    }

    this.base = this.pickIds.take(1);
    const offset = draped
      ? { polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -4 }
      : {};
    for (const t of tilesOf(image)) {
      const w = t.c1 - t.c0;
      const h = t.r1 - t.r0;
      // a tile as wide as the Image is a run of its rows: a view, not a copy
      let data: Uint8Array;
      if (w === columns) data = rgba.subarray(t.r0 * columns * 4, t.r1 * columns * 4);
      else {
        data = new Uint8Array(w * h * 4);
        for (let r = 0; r < h; r++)
          data.set(
            rgba.subarray(((t.r0 + r) * columns + t.c0) * 4, ((t.r0 + r) * columns + t.c1) * 4),
            r * w * 4,
          );
      }
      const texture = new DataTexture(data, w, h, RGBAFormat, UnsignedByteType);
      // once on the GPU the pixels are not needed again: let them go, so the
      // layer never keeps a second copy of the Image in memory
      texture.onUpdate = () => {
        (texture.image as { data: Uint8Array | null }).data = null;
      };
      texture.generateMipmaps = true;
      texture.minFilter = LinearMipmapLinearFilter;
      texture.magFilter = LinearFilter;
      texture.needsUpdate = true;
      this.textures.push(texture);

      let geometry = draped;
      if (!geometry) {
        const sheet = sheetTriangles(
          t.rect,
          this.affine,
          placement as Exclude<ImagePlacement, { kind: "draped" }>,
          frame.origin,
        );
        geometry = new BufferGeometry();
        geometry.setAttribute("position", new Float32BufferAttribute(sheet.position, 3));
        geometry.setAttribute("aPixel", new Float32BufferAttribute(sheet.pixel, 2));
        this.geometries.push(geometry);
      }
      const uniforms = { uMap: { value: texture }, uRect: { value: t.rect } };
      const material = new ShaderMaterial({
        vertexShader: VERT,
        fragmentShader: FRAG,
        uniforms: { ...uniforms, uOpacity: { value: 1 } },
        side: DoubleSide,
        clipping: true,
        ...offset,
      });
      const idMaterial = pickMaterial({
        vertexHead: "attribute vec2 aPixel;\nvarying vec2 vPixel;",
        vertexMain:
          "vPixel = aPixel; vec4 mvPosition = modelViewMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * mvPosition;",
        fragmentHead: SAMPLE_HEAD,
        fragmentMain: SAMPLE,
        uniforms: { ...uniforms, uId: { value: this.base } },
        side: DoubleSide,
      });
      Object.assign(idMaterial, offset);
      const mesh = new Mesh(geometry, material);
      mesh.frustumCulled = false;
      this.materials.push(material);
      this.idMaterials.push(idMaterial);
      this.meshes.push(mesh);
      this.object.add(mesh);
    }
    this.apply(view);
  }

  /** Draw the Image as this view says. */
  apply(view: ImageView) {
    if (!(view.opacity >= 0 && view.opacity <= 1))
      throw bad("image.bad_opacity", "opacity must be from 0 to 1", { opacity: view.opacity });
    const blended = view.opacity < 1 || this.partAlpha;
    for (const m of this.materials) {
      const slot = m.uniforms.uOpacity;
      if (slot) slot.value = view.opacity;
      if (m.transparent !== blended) {
        m.transparent = blended;
        m.depthWrite = !blended;
        m.needsUpdate = true;
      }
    }
    // the tiles, not the layer's object: hiding the layer is the app's
    for (const m of this.meshes) m.visible = view.opacity > 0;
  }

  /** How many tiles the Image is drawn in. */
  get tiles(): number {
    return this.meshes.length;
  }

  /** Tile i's triangles, Scene coordinates, and their pixels. */
  tileGeometry(i: number): { position: Float32Array; pixel: Float32Array } {
    const g = this.meshes[i]?.geometry;
    if (!g) throw new RangeError(`no tile ${i}`);
    return {
      position: g.getAttribute("position").array as Float32Array,
      pixel: g.getAttribute("aPixel").array as Float32Array,
    };
  }

  /**
   * Where on the Image a ray falls, World coordinates, or null: the nearest
   * place that is drawn, so not a part a Section clips away, nor a draped
   * Mesh's part off the Image.
   */
  hit(ray: PickRay): ImageHit | null {
    const p = this.placement;
    const drawn = (q: Vec3) => this.unclipped(q);
    if (p.kind !== "draped") return hitSheet(ray, this.affine, p, this, drawn);
    // a pixel of slack, as on a sheet: the id pass saw it, the ray may graze its edge
    const onImage = (q: Vec3) => {
      const [u, v] = apply(this.affine.inverse, q[0], q[1]);
      return u >= -1 && u <= this.width + 1 && v >= -this.height - 1 && v <= 1 && drawn(q);
    };
    const h = hitMesh(ray, p.mesh, onImage);
    if (!h) return null;
    return { ...h, pixel: apply(this.affine.inverse, h.position[0], h.position[1]) };
  }

  /** Whether a Section leaves this place, World coordinates, drawn: as three.js clips. */
  private unclipped(q: Vec3): boolean {
    const c = this.clip;
    if (!c || c.planes.length === 0) return true;
    const o = this.frame.origin;
    const at = new Vector3(q[0] - o[0], q[1] - o[1], q[2] - o[2]);
    // a negative distance is clipped: by any plane, or with intersect by all
    const kept = c.planes.map((pl) => pl.distanceToPoint(at) >= 0);
    return c.intersect ? kept.some(Boolean) : kept.every(Boolean);
  }

  setClip(planes: readonly Plane[] | null, intersect: boolean) {
    this.clip = planes ? { planes: [...planes], intersect } : null;
    applyClip([...this.materials, ...this.idMaterials] as Material[], planes, intersect);
  }

  enterPick(_pass: PickPass = "id") {
    for (const [i, m] of this.meshes.entries()) m.material = this.idMaterials[i] as ShaderMaterial;
  }

  exitPick() {
    for (const [i, m] of this.meshes.entries()) m.material = this.materials[i] as ShaderMaterial;
  }

  resolvePick(id: number, _detail?: number, ray?: PickRay): PickTarget | null {
    if (id !== this.base) return null;
    const h = ray ? this.hit(ray) : null;
    return { kind: "image", pixel: h?.pixel ?? null, position: h?.position ?? null };
  }

  dispose() {
    this.pickIds.give(this.base, 1);
    for (const g of this.geometries) g.dispose();
    for (const t of this.textures) t.dispose();
    for (const m of [...this.materials, ...this.idMaterials]) m.dispose();
  }
}
