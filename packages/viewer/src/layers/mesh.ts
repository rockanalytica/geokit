// Mesh / surface layer: vertex and face arrays straight from the source
// data, its vertices in World coordinates, drawn in Scene coordinates. How it is drawn — colour, opacity,
// smooth or flat shading, wireframe — is a Viewport's choice applied per
// frame; the three materials are built once and swapped, so a change never
// recompiles a shader mid-frame. For picking the whole mesh is one id.
//
// In Section view a mesh is only the line where it crosses the
// plane, in its own colour. The line is worked out when the plane changes
// and kept for as long as it does not.

import {
  BufferAttribute,
  BufferGeometry,
  Color,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  LineBasicMaterial,
  LineSegments,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  type Plane,
  type ShaderMaterial,
  Vector3,
} from "three";
import { NO_FRAME, pointToWorld, type SceneFrame, toScene } from "../frame";
import {
  applyClip,
  type Pickable,
  type PickIds,
  type PickRay,
  type PickTarget,
  pickMaterial,
} from "../picking";
import { planeCrossing } from "../section";
import type { SectionPlane, Vec3 } from "../types";

/** A see-through mesh's own share of its colour, lit by nothing. */
const OWN_SHARE = 0.55;
/** What of its colour the lights shade, on a see-through mesh. */
const SHADED_SHARE = 0.8;

export interface MeshSource {
  /** xyz interleaved, World coordinates. */
  vertices: Float64Array;
  /** index triples. */
  faces: Uint32Array;
  /** A unit normal at each vertex, where they were worked out already; else worked out here. */
  normals?: Float32Array;
}

export type MeshMode = "smooth" | "flat" | "wireframe";

export interface MeshView {
  /** CSS hex colour. */
  colour: string;
  opacity: number;
  mode: MeshMode;
  /**
   * A colour at each vertex, rgb from 0 to 1, blended across each triangle:
   * a mesh coloured by a value at its vertices. Absent or null, `colour` alone.
   */
  vertexColours?: Float32Array | null;
}

/** Where a mesh lies: its surface's centre of mass and its box, World coordinates. */
export interface MeshPlace {
  centre: [number, number, number];
  min: [number, number, number];
  max: [number, number, number];
}

export class MeshLayer implements Pickable {
  readonly object = new Group();
  private readonly surface: Mesh;
  /** Where the mesh crosses the plane faced, drawn instead of it in Section view. */
  private readonly crossing: LineSegments;
  private readonly lineMaterial = new LineBasicMaterial();
  private crossed: string | null = null;
  private readonly materials: Record<MeshMode, MeshLambertMaterial | MeshBasicMaterial>;
  private readonly pickMaterial: ShaderMaterial;
  private readonly pickId: number;
  private drawn: MeshLambertMaterial | MeshBasicMaterial;
  /** The vertex colours the geometry holds now, so they are given again only when others are asked. */
  private coloured: Float32Array | null = null;
  private readonly pickIds: PickIds;
  /** The Section clipping it now, to leave out of picks what is not drawn. */
  private clip: { planes: Plane[]; intersect: boolean } | null = null;
  private readonly origin: [number, number, number];
  /** The vertices in Scene coordinates, as the GPU has them. */
  private readonly vertices: Float32Array;

  constructor(
    private readonly source: MeshSource,
    view: MeshView,
    readonly frame: SceneFrame = NO_FRAME,
  ) {
    this.pickIds = frame.ids;
    this.origin = frame.origin;
    this.vertices = toScene(source.vertices, frame.origin);
    const geometry = new BufferGeometry();
    geometry.setAttribute("position", new Float32BufferAttribute(this.vertices, 3));
    // the indices as they are: a plain array of a large body's is a copy many times its size
    geometry.setIndex(new BufferAttribute(source.faces, 1));
    if (source.normals) geometry.setAttribute("normal", new BufferAttribute(source.normals, 3));
    else geometry.computeVertexNormals();
    this.materials = {
      smooth: new MeshLambertMaterial({ side: DoubleSide }),
      flat: new MeshLambertMaterial({ side: DoubleSide, flatShading: true }),
      wireframe: new MeshBasicMaterial({ wireframe: true }),
    };
    this.pickId = this.pickIds.take(1);
    const id = this.pickId;
    this.pickMaterial = pickMaterial({ side: DoubleSide });
    const slot = this.pickMaterial.uniforms.uId;
    if (slot) slot.value = id;
    this.drawn = this.materials.smooth;
    this.surface = new Mesh(geometry, this.drawn);
    this.crossing = new LineSegments(new BufferGeometry(), this.lineMaterial);
    this.crossing.visible = false;
    this.crossing.frustumCulled = false;
    this.object.add(this.surface, this.crossing);
    this.object.name = "Mesh";
    this.apply(view);
  }

  apply(view: MeshView) {
    const material = this.materials[view.mode];
    this.drawn = material;
    if (this.surface.material !== material) this.surface.material = material;
    const colours = view.vertexColours ?? null;
    if (colours !== this.coloured) {
      this.coloured = colours;
      if (colours)
        this.surface.geometry.setAttribute("color", new Float32BufferAttribute(colours, 3));
      else this.surface.geometry.deleteAttribute("color");
    }
    for (const m of Object.values(this.materials)) {
      if (m.vertexColors !== (colours !== null)) {
        m.vertexColors = colours !== null;
        m.needsUpdate = true;
      }
    }
    // a see-through mesh reads by its colour: most of it is its own, and the
    // light only shapes it. Shaded wholly, its colour would follow the angle
    // each face turns to the headlight — darker, redder, as the camera moves
    // — and nested shells, each shaded, compound it
    const seeThrough = view.opacity < 1 && material instanceof MeshLambertMaterial;
    // coloured by its vertices, the material's own colour is white: it multiplies them
    const own = colours ? "#ffffff" : view.colour;
    material.color = new Color(own).multiplyScalar(seeThrough ? SHADED_SHARE : 1);
    if (material instanceof MeshLambertMaterial)
      material.emissive =
        seeThrough && !colours
          ? new Color(view.colour).multiplyScalar(OWN_SHARE)
          : new Color(0x000000);
    material.opacity = view.opacity;
    material.transparent = view.opacity < 1;
    // a see-through surface hides nothing behind it, from any side
    material.depthWrite = view.opacity >= 1;
    this.lineMaterial.color = new Color(view.colour);
  }

  /** In Section view, the plane faced: the mesh is drawn as where it crosses it. Null draws it whole. */
  private placed: MeshPlace | null = null;

  /**
   * Where it lies, in the scene's units, for an exploded view: the centre of
   * mass of its surface — each triangle's middle weighed by its area, which
   * tells nested shells apart where the middle of their boxes does not — and
   * the box it fills. Worked out once, in Scene coordinates, then given in World.
   */
  place(): MeshPlace {
    if (this.placed) return this.placed;
    const g = this.surface.geometry;
    if (!g.boundingBox) g.computeBoundingBox();
    const b = g.boundingBox;
    const min: [number, number, number] = b ? [b.min.x, b.min.y, b.min.z] : [0, 0, 0];
    const max: [number, number, number] = b ? [b.max.x, b.max.y, b.max.z] : [0, 0, 0];
    const xyz: ArrayLike<number> = this.vertices;
    const index = g.getIndex()?.array;
    const corners = index ? index.length : xyz.length / 3;
    let [sx, sy, sz, area] = [0, 0, 0, 0];
    for (let t = 0; t + 2 < corners; t += 3) {
      const a = (index ? (index[t] ?? 0) : t) * 3;
      const c = (index ? (index[t + 1] ?? 0) : t + 1) * 3;
      const d = (index ? (index[t + 2] ?? 0) : t + 2) * 3;
      const [ax, ay, az] = [xyz[a] ?? 0, xyz[a + 1] ?? 0, xyz[a + 2] ?? 0];
      const [ux, uy, uz] = [(xyz[c] ?? 0) - ax, (xyz[c + 1] ?? 0) - ay, (xyz[c + 2] ?? 0) - az];
      const [vx, vy, vz] = [(xyz[d] ?? 0) - ax, (xyz[d + 1] ?? 0) - ay, (xyz[d + 2] ?? 0) - az];
      const w = Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
      area += w;
      sx += w * (ax + (ux + vx) / 3);
      sy += w * (ay + (uy + vy) / 3);
      sz += w * (az + (uz + vz) / 3);
    }
    const centre: [number, number, number] =
      area > 0
        ? [sx / area, sy / area, sz / area]
        : [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2];
    this.placed = {
      centre: pointToWorld(centre, this.origin),
      min: pointToWorld(min, this.origin),
      max: pointToWorld(max, this.origin),
    };
    return this.placed;
  }

  /** Drawn moved by this much (an exploded view); its geometry stays where it is. */
  setOffset([x, y, z]: readonly [number, number, number]) {
    this.object.position.set(x, y, z);
  }

  setCut(plane: SectionPlane | null) {
    this.surface.visible = plane === null;
    this.crossing.visible = plane !== null;
    if (!plane) return;
    const key = `${plane.normal.join(",")}|${plane.distance}`;
    if (key === this.crossed) return;
    this.crossed = key;
    const segments = planeCrossing(this.vertices, this.source.faces, plane);
    this.crossing.geometry.dispose();
    this.crossing.geometry = new BufferGeometry();
    this.crossing.geometry.setAttribute("position", new Float32BufferAttribute(segments, 3));
  }

  /**
   * Clip by these planes where the renderer's own cannot: with `intersect`, only
   * what is behind all of them goes. Null puts the mesh back under the renderer's.
   */
  setClip(planes: readonly Plane[] | null, intersect: boolean) {
    this.clip = planes ? { planes: [...planes], intersect } : null;
    applyClip(
      [...Object.values(this.materials), this.lineMaterial, this.pickMaterial],
      planes,
      intersect,
    );
  }

  enterPick() {
    this.surface.material = this.pickMaterial;
    this.crossing.material = this.pickMaterial;
  }

  exitPick() {
    this.surface.material = this.drawn;
    this.crossing.material = this.lineMaterial;
  }

  /**
   * The Mesh, and where the pick ray meets it as drawn (World coordinates,
   * double precision), or null where the ray misses what is drawn. O(faces)
   * per pick.
   */
  resolvePick(id: number, _detail?: number, ray?: PickRay): PickTarget | null {
    if (id !== this.pickId) return null;
    if (!ray) return { kind: "mesh", position: null };
    // the geometry stays put and the object moves: meet it in the geometry's place
    const [dx, dy, dz] = this.object.position.toArray();
    const moved = (q: Vec3): Vec3 => [q[0] + dx, q[1] + dy, q[2] + dz];
    const o = ray.origin;
    const h = hitMesh(
      { origin: [o[0] - dx, o[1] - dy, o[2] - dz], direction: ray.direction },
      this.source,
      (q) => this.unclipped(moved(q)),
    );
    return { kind: "mesh", position: h ? moved(h.position) : null };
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

  dispose() {
    this.pickIds.give(this.pickId, 1);
    this.surface.geometry.dispose();
    this.crossing.geometry.dispose();
    this.lineMaterial.dispose();
    for (const m of Object.values(this.materials)) m.dispose();
    this.pickMaterial.dispose();
  }
}

/** Whether a place, World coordinates, is drawn; true when nothing is said. */
export type Drawn = (position: Vec3) => boolean;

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
