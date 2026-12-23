// The layer host: what the apps' own Viewers each glued by hand. An app's
// Viewer owns the camera, its controls and the render loop; it hands the host
// a renderer, a scene and the Scene origin, and the host owns what the layers
// have in common — which layers there are, the id pool, the Scene origin
// (ADR 0002), the pick pass and its readback, and the Section's clipping
// planes and cuts. What it takes and reports is in World coordinates; the
// scene it draws into, and the app's camera, are in Scene coordinates.

import {
  type Camera,
  Color,
  type Object3D,
  type OrthographicCamera,
  type PerspectiveCamera,
  Plane,
  Raycaster,
  type Scene,
  Vector2,
  Vector3,
  WebGLRenderTarget,
} from "three";
import { planeToScene, pointToScene, pointToWorld, type SceneFrame } from "./frame";
import type { Vec2 } from "./lasso";
import {
  decodePick,
  hideWhatHasNoIds,
  type Pickable,
  PickIdPool,
  type PickPass,
  type PickRay,
  type PickTarget,
  toClipPlane,
} from "./picking";
import { Problem } from "./problem";
import type { SectionSpec } from "./section";
import { type Thumbnail, type ThumbnailOptions, thumbnail } from "./thumbnail";
import type { SectionPlane, Vec3 } from "./types";

/** What a layer gives the host. Everything beyond the object, `apply` and `dispose` is optional. */
export interface Layer<V = never> extends Partial<Omit<Pickable, "object">> {
  readonly object: Object3D;
  /** Choose and set what a Viewport draws of the layer: its view, the camera, the Viewport's height in px. */
  apply(view: V, camera: Camera, heightPx: number): void;
  dispose(): void;
  /** The frame it was made with: a host takes no layer made with another Scene origin. */
  readonly frame?: SceneFrame;
  /** Draw only where the layer crosses this plane, Scene coordinates, or whole again (null). */
  setCut?(plane: SectionPlane | null): void;
  /** Clip by these planes, Scene coordinates, in the layer's own materials; see `applyClip`. */
  setClip?(planes: readonly Plane[], intersect: boolean): void;
}

/** The parts of `WebGLRenderer` the host uses: a renderer, or a stand-in in a test. */
export interface HostRenderer {
  clippingPlanes: Plane[];
  localClippingEnabled: boolean;
  getSize(target: Vector2): Vector2;
  getRenderTarget(): WebGLRenderTarget | null;
  setRenderTarget(target: WebGLRenderTarget | null): void;
  render(scene: Scene, camera: Camera): void;
  getClearColor(target: Color): Color;
  getClearAlpha(): number;
  setClearColor(colour: Color, alpha?: number): void;
  readRenderTargetPixels(
    target: WebGLRenderTarget,
    x: number,
    y: number,
    w: number,
    h: number,
    buffer: Uint8Array,
  ): void;
}

/**
 * Where a pick's pixel comes from, after the pass has been rendered: RGBA of
 * the pixel at (x, y) on screen, in CSS px from the top left. The default
 * reads the one-pixel target; a test gives it a table instead of a GPU.
 */
export type PickRead = (x: number, y: number, pass: PickPass) => Uint8Array;

export interface PickHit {
  layer: Layer;
  /** The id the id pass read. */
  id: number;
  target: PickTarget;
}

export interface LayerHostOptions {
  read?: PickRead;
  /** Ids shared with layers built elsewhere; default: a pool of its own. */
  ids?: PickIdPool;
}

const isPickable = (l: Layer): l is Layer & Pickable =>
  l.enterPick !== undefined && l.exitPick !== undefined && l.resolvePick !== undefined;

export class LayerHost {
  /**
   * Hand this to a layer's constructor: ids unique among the layers added to
   * this host, and its Scene origin.
   */
  readonly frame: SceneFrame;
  private readonly members: Layer[] = [];
  private target: WebGLRenderTarget | null = null;
  private readonly pixel = new Uint8Array(4);
  private readonly size = new Vector2();
  private readonly read: PickRead;
  private section: SectionSpec | null = null;
  private planes: Plane[] = [];

  /**
   * `origin` is the Scene origin, World coordinates (`chooseOrigin` offers
   * one). It is fixed for the host's life: another origin is another host.
   */
  constructor(
    private readonly renderer: HostRenderer,
    private readonly scene: Scene,
    origin: Vec3,
    options: LayerHostOptions = {},
  ) {
    this.frame = Object.freeze({
      ids: options.ids ?? new PickIdPool(),
      origin: Object.freeze([...origin]) as unknown as Vec3,
    });
    this.read =
      options.read ??
      (() => {
        if (!this.target) return new Uint8Array(4);
        this.renderer.readRenderTargetPixels(this.target, 0, 0, 1, 1, this.pixel);
        return this.pixel;
      });
  }

  get layers(): readonly Layer[] {
    return this.members;
  }

  /** A point, World to Scene coordinates: where to put the app's camera to look at it. */
  toScene(p: Vec3): Vec3 {
    return pointToScene(p, this.frame.origin);
  }

  /** A point, Scene to World coordinates: what the app's camera's position is in the World. */
  toWorld(p: Vec3): Vec3 {
    return pointToWorld(p, this.frame.origin);
  }

  /**
   * Put a layer in the scene, under the section set now. A layer made with
   * another Scene origin, or with none (`NO_FRAME`), would be drawn that far
   * away: it is refused.
   */
  add<L extends Layer>(layer: L): L {
    if (this.members.includes(layer)) return layer;
    const theirs = layer.frame?.origin;
    const ours = this.frame.origin;
    if (theirs && theirs.some((c, i) => c !== ours[i]))
      throw new Problem(
        "host.other_origin",
        `a layer made with Scene origin ${theirs.join(", ")} cannot join a host whose origin is ${ours.join(", ")}: make it with host.frame`,
        { layer: layer.object.name, origin: theirs.join(", "), host: ours.join(", ") },
      );
    this.members.push(layer);
    this.scene.add(layer.object);
    if (this.section) this.applySection(layer);
    return layer;
  }

  /** Take it out of the scene. It is not disposed: it may be added again. */
  remove(layer: Layer): void {
    const i = this.members.indexOf(layer);
    if (i < 0) return;
    this.members.splice(i, 1);
    this.scene.remove(layer.object);
  }

  /**
   * Clip every layer by a Section's planes and cut those that draw a cut. The
   * renderer's own planes serve what is kept where *all* planes agree; planes
   * that cut a box out are given to each layer's materials instead, since only
   * a material can clip by "behind all of them". Null shows everything. The
   * spec is in World coordinates.
   */
  setSection(spec: SectionSpec | null): void {
    const { origin } = this.frame;
    this.section = spec && {
      planes: spec.planes.map((p) => planeToScene(p, origin)),
      intersect: spec.intersect,
      cut: spec.cut && planeToScene(spec.cut, origin),
    };
    this.planes = this.section ? this.section.planes.map((p) => toClipPlane(p, new Plane())) : [];
    const intersect = spec?.intersect ?? false;
    this.renderer.clippingPlanes = intersect ? [] : this.planes;
    this.renderer.localClippingEnabled = intersect;
    for (const l of this.members) this.applySection(l);
  }

  private applySection(layer: Layer) {
    layer.setClip?.(this.planes, this.section?.intersect ?? false);
    layer.setCut?.(this.section?.cut ?? null);
  }

  /**
   * What is under the pixel (x, y), in CSS px from the top left of the
   * renderer's canvas, or null for the background. Renders the pickable layers'
   * ids into a one-pixel target — what the layers do not draw ids for is
   * hidden — and reads, decodes and resolves it. A layer with too many
   * elements for an id each (a Point Cloud) is then drawn alone, for the index
   * within what its id named.
   */
  pickAt(x: number, y: number, camera: PerspectiveCamera | OrthographicCamera): PickHit | null {
    const { renderer, scene } = this;
    renderer.getSize(this.size);
    const [w, h] = [this.size.x, this.size.y];
    const px = Math.floor(x);
    const py = Math.floor(y);
    if (!(px >= 0 && py >= 0 && px < w && py < h)) return null;
    const pickable = this.members.filter(isPickable);
    if (pickable.length === 0) return null;
    this.target ??= new WebGLRenderTarget(1, 1);
    const target = this.target;
    const ray = this.rayAt(px + 0.5, py + 0.5, w, h, camera);

    const before = {
      target: renderer.getRenderTarget(),
      colour: renderer.getClearColor(new Color()),
      alpha: renderer.getClearAlpha(),
      background: scene.background,
      view: camera.view ? { ...camera.view } : null,
    };
    // the camera sees only the one pixel, stretched over the target
    camera.setViewOffset(w, h, px, py, 1, 1);
    try {
      renderer.setRenderTarget(target);
      renderer.setClearColor(new Color(0, 0, 0), 0);
      scene.background = null;

      const pass = (layers: (Layer & Pickable)[], which: PickPass): number => {
        for (const l of layers) l.enterPick(which);
        const show = hideWhatHasNoIds(scene, layers);
        try {
          renderer.render(scene, camera);
          return decodePick(this.read(px, py, which));
        } finally {
          show();
          for (const l of layers) l.exitPick();
        }
      };

      const id = pass(pickable, "id");
      if (id === 0) return null;
      // ids are unique among the layers, so exactly one of them names it
      const owner = pickable.find((l) => l.resolvePick(id) !== null);
      if (!owner) return null;
      const detail = owner.needsDetail ? pass([owner], "detail") : undefined;
      const hit = owner.resolvePick(id, detail, ray);
      return hit ? { layer: owner, id, target: hit } : null;
    } finally {
      renderer.setRenderTarget(before.target);
      renderer.setClearColor(before.colour, before.alpha);
      scene.background = before.background;
      if (before.view) camera.view = before.view;
      else camera.clearViewOffset();
      camera.updateProjectionMatrix();
    }
  }

  /**
   * A small picture of the layers as they are drawn now, under the Section,
   * without `without` (a Coordinate box, say) or anything else in the scene
   * but its lights; null when nothing shows. A Point Cloud is drawn with the
   * nodes a Viewport last chose.
   */
  thumbnail(options: ThumbnailOptions & { without?: readonly Layer[] }): Thumbnail | null {
    const shown = this.members.filter((l) => !options.without?.includes(l));
    const show = hideWhatHasNoIds(this.scene, shown);
    try {
      return thumbnail(this.renderer, this.scene, this.frame.origin, options);
    } finally {
      show();
    }
  }

  /** The line under (x, y), CSS px from the top left of the canvas, World coordinates. */
  ray(x: number, y: number, camera: PerspectiveCamera | OrthographicCamera): PickRay {
    this.renderer.getSize(this.size);
    return this.rayAt(x, y, this.size.x, this.size.y, camera);
  }

  /** Where a place, World coordinates, falls on the canvas, CSS px from its top left; null behind the camera. */
  screenOf(p: Vec3, camera: PerspectiveCamera | OrthographicCamera): Vec2 | null {
    this.renderer.getSize(this.size);
    camera.updateMatrixWorld();
    const at = new Vector3(...this.toScene(p)).applyMatrix4(camera.matrixWorldInverse);
    // a parallel camera has nothing behind it: it may stand among the data
    if ((camera as PerspectiveCamera).isPerspectiveCamera && at.z >= 0) return null;
    at.applyMatrix4(camera.projectionMatrix);
    return [((at.x + 1) / 2) * this.size.x, ((1 - at.y) / 2) * this.size.y];
  }

  /** The line through (x, y), CSS px, World coordinates: from the camera as it is before a pick narrows it. */
  private rayAt(
    x: number,
    y: number,
    w: number,
    h: number,
    camera: PerspectiveCamera | OrthographicCamera,
  ): PickRay {
    camera.updateMatrixWorld();
    const caster = new Raycaster();
    caster.setFromCamera(new Vector2((x / w) * 2 - 1, 1 - (y / h) * 2), camera);
    const o = caster.ray.origin;
    const d = caster.ray.direction;
    return {
      origin: pointToWorld([o.x, o.y, o.z], this.frame.origin),
      direction: [d.x, d.y, d.z],
    };
  }

  dispose(): void {
    this.target?.dispose();
    this.target = null;
    for (const l of [...this.members]) this.remove(l);
  }
}
