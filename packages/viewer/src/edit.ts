// Editing one Polygon or Polyline by hand, whatever the app's mouse and keys:
// the app finds the corner or the edge under the cursor here, says where it is
// dragged to, and redraws on each change. Points are World coordinates, as a
// pick or a snap gives them. A new one is drawn with `Measuring`, whose points
// are its corners. The app takes the shape out of its PolygonLayer meanwhile,
// and puts what `shape` then is back.

import {
  BufferGeometry,
  Color,
  Float32BufferAttribute,
  Group,
  LineBasicMaterial,
  LineSegments,
  Points,
  PointsMaterial,
} from "three";
import { NO_FRAME, type SceneFrame, toScene } from "./frame";
import type { Vec2 } from "./lasso";
import { ringEdges } from "./layers/patches";
import type { Polygon, Polyline } from "./layers/polygons";
import { CLIP_FRAG, type PickRay } from "./picking";
import { Problem } from "./problem";
import { nearestOnSegment, SNAP_RADIUS } from "./snap";
import type { Vec3 } from "./types";

type Shape = Polygon | Polyline;

/** A corner by its line — 0 the outline, or the Polyline itself, then each opening — and its place along it. */
export interface CornerRef {
  ring: number;
  index: number;
}

const ringsOf = (s: Shape): readonly Vec3[][] =>
  s.kind === "polygon" ? [s.outline, ...s.openings] : [s.corners];
const least = (s: Shape) => (s.kind === "polygon" ? 3 : 2);
const alike = (a: Vec3, b: Vec3) => a.every((v, i) => v === b[i]);

/** The shape being edited, drawn: its edges and a dot at each corner, over everything else, and whole under a Section. */
export class EditLines {
  readonly object = new Group();
  private readonly lines = new LineSegments(
    new BufferGeometry(),
    new LineBasicMaterial({ depthTest: false }),
  );
  private readonly dots = new Points(
    new BufferGeometry(),
    new PointsMaterial({
      size: 8,
      sizeAttenuation: false,
      depthTest: false,
      vertexColors: true,
    }),
  );
  private readonly origin: Vec3;

  /** `frame` is the host's. The dot of the `active` corner is drawn in the second colour. */
  constructor(
    private readonly colour = "#ffd400",
    private readonly activeColour = "#ff5c00",
    frame: SceneFrame = NO_FRAME,
  ) {
    this.origin = frame.origin;
    this.object.name = "Editing";
    this.lines.material.color.set(colour);
    for (const o of [this.lines, this.dots]) {
      o.frustumCulled = false;
      o.renderOrder = 999;
      // no Section takes away what can still be grabbed, least of all one in its own plane
      o.material.onBeforeCompile = (shader) => {
        shader.fragmentShader = shader.fragmentShader.replace(CLIP_FRAG, "");
      };
    }
    this.object.add(this.lines, this.dots);
  }

  /** Draw this shape, or nothing. */
  set(shape: Shape | null, active: CornerRef | null = null) {
    const rings = shape ? ringsOf(shape) : [];
    const corners = rings.flat();
    const edges = rings.flatMap((r) => {
      const all = ringEdges(r.length).map((i) => r[i] as Vec3);
      return shape?.kind === "polygon" ? all : all.slice(0, -2);
    });
    const at = active
      ? rings.slice(0, active.ring).reduce((n, r) => n + r.length, 0) + active.index
      : -1;
    const [own, other] = [new Color(this.colour), new Color(this.activeColour)];
    const replace = (o: LineSegments | Points, points: Vec3[]) => {
      o.geometry.dispose();
      o.geometry = new BufferGeometry();
      o.geometry.setAttribute(
        "position",
        new Float32BufferAttribute(toScene(points.flat(), this.origin), 3),
      );
    };
    replace(this.lines, edges);
    replace(this.dots, corners);
    this.dots.geometry.setAttribute(
      "color",
      new Float32BufferAttribute(
        corners.flatMap((_, i) => (i === at ? other : own).toArray()),
        3,
      ),
    );
    this.object.visible = corners.length > 0;
  }

  dispose() {
    for (const o of [this.lines, this.dots]) {
      o.geometry.dispose();
      o.material.dispose();
    }
  }
}

/**
 * The steps of editing. Each change is one to undo; what is moved by many
 * small steps, as by a pointer, is one change until it is dropped (`drop`).
 * The shape given is never altered, and what else it carries, its name say, is
 * kept: `Extra`.
 */
export class Editing<Extra extends object = object> {
  private now: Shape & Extra;
  private readonly before: (Shape & Extra)[] = [];
  /** What is being moved, so that its next step joins the last. */
  private held: string | null = null;

  /**
   * `onChange` is called after every change, to redraw. Throws the Problem
   * `edit.too_few_corners` for a line of a Polygon with fewer than three
   * corners, or a Polyline with fewer than two.
   */
  constructor(
    shape: Shape & Extra,
    private readonly onChange: () => void = () => undefined,
  ) {
    if (ringsOf(shape).some((r) => r.length < least(shape)))
      throw new Problem(
        "edit.too_few_corners",
        `a ${shape.kind} needs at least ${least(shape)} corners`,
        { need: least(shape) },
      );
    this.now = shape;
  }

  /** As it is now. */
  get shape(): Shape & Extra {
    return this.now;
  }

  get canUndo(): boolean {
    return this.before.length > 0;
  }

  /** The corner nearest the cursor on the screen, within `radius` CSS px, and where it is. */
  cornerAt(
    cursor: Vec2,
    screenOf: (p: Vec3) => Vec2 | null,
    radius = SNAP_RADIUS,
  ): (CornerRef & { point: Vec3 }) | null {
    return this.nearest(cursor, screenOf, radius, (ring) => ring);
  }

  /** The edge nearest the cursor: where on it, and which corner one put there would be, for `insert`. */
  edgeAt(
    ray: PickRay,
    cursor: Vec2,
    screenOf: (p: Vec3) => Vec2 | null,
    radius = SNAP_RADIUS,
  ): (CornerRef & { point: Vec3 }) | null {
    const open = this.now.kind === "polyline";
    const points = (ring: readonly Vec3[]) =>
      ring.slice(0, open ? -1 : undefined).map((a, i) => {
        const b = ring[(i + 1) % ring.length] as Vec3;
        return nearestOnSegment(a, b, ray).point;
      });
    const found = this.nearest(cursor, screenOf, radius, points);
    return found && { ...found, index: found.index + 1 };
  }

  /** Put a corner somewhere else. */
  move({ ring, index }: CornerRef, to: Vec3) {
    const from = ringsOf(this.now)[ring]?.[index];
    if (!from || alike(from, to)) return;
    this.change(
      this.withRing(ring, (r) => r.map((p, i) => (i === index ? to : p))),
      `${ring}/${index}`,
    );
  }

  /** Move all of it by this much from where it was when last dropped. */
  moveAll(by: Vec3) {
    const from = (this.held === "all" && this.before.at(-1)) || this.now;
    const moved = (r: readonly Vec3[]) =>
      r.map((p): Vec3 => [p[0] + by[0], p[1] + by[1], p[2] + by[2]]);
    this.change(
      from.kind === "polygon"
        ? { ...from, outline: moved(from.outline), openings: from.openings.map(moved) }
        : { ...from, corners: moved(from.corners) },
      "all",
    );
  }

  /** What was being moved is let go: what moves next is another change. */
  drop() {
    this.held = null;
  }

  /**
   * A new corner, before the one now at `index`; at a Polyline's ends it makes
   * the line longer. Dragged on before it is dropped, that is the same change.
   */
  insert({ ring, index }: CornerRef, at: Vec3) {
    const length = ringsOf(this.now)[ring]?.length;
    if (length === undefined || index < 0 || index > length) return;
    this.drop();
    this.change(
      this.withRing(ring, (r) => [...r.slice(0, index), at, ...r.slice(index)]),
      `${ring}/${index}`,
    );
  }

  /** Take a corner away; false where the line would have too few left, and nothing is done. */
  remove({ ring, index }: CornerRef): boolean {
    const line = ringsOf(this.now)[ring];
    if (!line?.[index] || line.length <= least(this.now)) return false;
    this.change(this.withRing(ring, (r) => r.filter((_, i) => i !== index)));
    return true;
  }

  /** Take an opening away, by its `ring`, from 1; false where there is none. */
  removeOpening(ring: number): boolean {
    const s = this.now;
    if (s.kind !== "polygon" || !s.openings[ring - 1]) return false;
    this.change({ ...s, openings: s.openings.filter((_, i) => i !== ring - 1) });
    return true;
  }

  /** Make a Polyline a Polygon, its last corner joined to its first; false where it has fewer than three. */
  close(): boolean {
    if (this.now.kind !== "polyline") return false;
    const { corners, kind: _, ...rest } = this.now;
    const [first, last] = [corners[0] as Vec3, corners.at(-1) as Vec3];
    const outline = alike(first, last) ? corners.slice(0, -1) : corners;
    if (outline.length < 3) return false;
    this.change({ ...(rest as unknown as Extra), kind: "polygon", outline, openings: [] });
    return true;
  }

  /** Back to before the last change; false where there is none. */
  undo(): boolean {
    const last = this.before.pop();
    if (!last) return false;
    this.held = null;
    this.now = last;
    this.onChange();
    return true;
  }

  private nearest(
    cursor: Vec2,
    screenOf: (p: Vec3) => Vec2 | null,
    radius: number,
    points: (ring: readonly Vec3[]) => readonly Vec3[],
  ): (CornerRef & { point: Vec3 }) | null {
    let best: (CornerRef & { point: Vec3 }) | null = null;
    let reach = radius;
    for (const [ring, line] of ringsOf(this.now).entries())
      for (const [index, point] of points(line).entries()) {
        const at = screenOf(point);
        const px = at ? Math.hypot(at[0] - cursor[0], at[1] - cursor[1]) : Number.POSITIVE_INFINITY;
        if (px > reach || (best && px === reach)) continue;
        reach = px;
        best = { ring, index, point };
      }
    return best;
  }

  private withRing(ring: number, edit: (r: Vec3[]) => Vec3[]): Shape & Extra {
    const s = this.now;
    if (s.kind === "polyline") return { ...s, corners: edit(s.corners) };
    if (ring === 0) return { ...s, outline: edit(s.outline) };
    return { ...s, openings: s.openings.map((o, i) => (i === ring - 1 ? edit(o) : o)) };
  }

  private change(next: Shape & Extra, held: string | null = null) {
    if (held === null || held !== this.held) this.before.push(this.now);
    this.held = held;
    this.now = next;
    this.onChange();
  }
}
