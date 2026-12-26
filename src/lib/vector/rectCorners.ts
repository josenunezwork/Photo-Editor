import type { VectorAnchorRef } from '@/lib/vector/vectorPathEdit';
import { trySourceToDocumentPoint } from '@/lib/layer/layerTransform';
import type { Layer } from '@/model/Layer';
import type { RectShape } from '@/model/Selection';
import type { Point } from '@/model/types';
import { shapePathFromRect, VECTOR_POLYGON_MAX_SIDES, VECTOR_POLYGON_MIN_SIDES, type VectorContent, type VectorPath } from '@/model/VectorContent';

import { readyShapeDrawings } from './readyShapeDrawings';
import { vectorPathMapped } from './shapeSourcePlan';
import { vectorPathBounds } from './vector';

export interface RoundedRect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly radius: number;
}

const EPSILON = 1e-3;
const near = (a: number, b: number) => Math.abs(a - b) <= EPSILON;
const samePoint = (a: Point | null | undefined, b: Point | null | undefined) => (a && b ? near(a.x, b.x) && near(a.y, b.y) : !a === !b);

function sameAnchors(path: VectorPath, again: VectorPath): boolean {
  const own = path.subpaths[0]?.anchors ?? [], drawn = again.subpaths[0]?.anchors ?? [];
  return drawn.length === own.length && drawn.every((anchor, index) => {
    const other = own[index]!;
    return samePoint(anchor, other) && samePoint(anchor.hIn, other.hIn) && samePoint(anchor.hOut, other.hOut);
  });
}

/**
 * The box and corner radius of a path the Rectangle tool drew, read back from its anchors. Null once an anchor has
 * been moved on its own: the path is then no longer a rectangle, and rewriting it as one would discard that edit.
 */
export function roundedRectOf(path: VectorPath): RoundedRect | null {
  const [subpath] = path.subpaths;
  if (!subpath?.closed || path.subpaths.length !== 1) return null;
  const { anchors } = subpath;
  const rounded = anchors.length === 8;
  if (!rounded && anchors.length !== 4) return null;
  const x = anchors[rounded ? 7 : 0]!.x;
  const { y } = anchors[0]!;
  const rect = { x, y, w: anchors[rounded ? 2 : 1]!.x - x, h: anchors[rounded ? 4 : 2]!.y - y };
  if (!(rect.w > 0 && rect.h > 0)) return null;
  const radius = rounded ? anchors[0]!.x - x : 0;
  return sameAnchors(path, shapePathFromRect('rect', rect, undefined, { cornerRadius: radius })) ? { ...rect, radius } : null;
}

/** The box of a path the Ellipse tool drew; null once an anchor has been moved on its own. */
function ellipseBoxOf(path: VectorPath): RectShape | null {
  const [subpath] = path.subpaths;
  if (!subpath?.closed || path.subpaths.length !== 1 || subpath.anchors.length !== 4) return null;
  const xs = subpath.anchors.map(({ x }) => x), ys = subpath.anchors.map(({ y }) => y);
  const x = Math.min(...xs), y = Math.min(...ys), box = { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
  return box.w > 0 && box.h > 0 && sameAnchors(path, shapePathFromRect('ellipse', box)) ? box : null;
}

/** A path in a box, and the same path stretched into another one. */
export interface FrameShape {
  readonly box: RectShape;
  readonly inBox: (box: RectShape) => VectorPath;
}

/** Any path in the box round it. A side it does not have, as an upright or a level line, stays in the middle of the new one. */
export function stretchedPath(path: VectorPath): FrameShape | null {
  const box = vectorPathBounds(path);
  const along = (at: number, from: number, length: number, to: number, next: number) => (length > EPSILON ? to + (at - from) * next / length : to + next / 2);
  return box && { box, inBox: (next) => vectorPathMapped(path, ({ x, y }) => ({
    x: along(x, box.x, box.w, next.x, next.w), y: along(y, box.y, box.h, next.y, next.h),
  })) };
}

const middle = (values: readonly number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;

/** Whether the Shape tool drew this star or polygon, however wide or high; no more once a point has been moved on its own. */
function isDrawnStarOrPolygon(path: VectorPath): boolean {
  const [subpath] = path.subpaths;
  if (!subpath?.closed || path.subpaths.length !== 1) return false;
  const { anchors } = subpath;
  return ([['polygon', anchors.length], ['star', anchors.length / 2]] as const).some(([kind, sides]) => {
    if (!Number.isInteger(sides) || sides < VECTOR_POLYGON_MIN_SIDES || sides > VECTOR_POLYGON_MAX_SIDES) return false;
    const round = shapePathFromRect(kind, { x: -1, y: -1, w: 2, h: 2 }, sides).subpaths[0]!.anchors;
    // The box it was drawn in, told from the point that lies furthest to a side.
    const reach = (axis: 'x' | 'y') => {
      const furthest = round.reduce((best, point, index) => (Math.abs(point[axis]) > Math.abs(round[best]![axis]) ? index : best), 0);
      return (anchors[furthest]![axis] - middle(anchors.map((anchor) => anchor[axis]))) / round[furthest]![axis];
    };
    const w = reach('x'), h = reach('y');
    const x = middle(anchors.map((anchor) => anchor.x)) - w, y = middle(anchors.map((anchor) => anchor.y)) - h;
    return w > 0 && h > 0 && sameAnchors(path, shapePathFromRect(kind, { x, y, w: 2 * w, h: 2 * h }, sides));
  });
}

/** Every shape of `content` as the Shape tool drew it, in its order; null when one of them is something else. A new box gives it a new size and nothing else. */
export function frameShapesOf(content: VectorContent): readonly FrameShape[] | null {
  const frames = content.shapes.map(({ path }): FrameShape | null => {
    const rect = roundedRectOf(path);
    if (rect) {
      // Ends that are half circles stay so: a pill is a pill at any size.
      const pill = rect.radius > 0 && near(rect.radius, maxCornerRadius(rect));
      return { box: rect, inBox: (box) => { const next = { ...box, radius: 0 }; return rectPathWithRadius(next, pill ? maxCornerRadius(next) : rect.radius); } };
    }
    const box = ellipseBoxOf(path);
    if (box) return { box, inBox: (next) => shapePathFromRect('ellipse', next) };
    return isDrawnStarOrPolygon(path) ? stretchedPath(path) : null;
  });
  return frames.length > 0 && frames.every((frame) => frame !== null) ? frames : null;
}

export const maxCornerRadius = ({ w, h }: RoundedRect): number => Math.min(w, h) / 2;

export function rectPathWithRadius(rect: RoundedRect, radius: number): VectorPath {
  return shapePathFromRect('rect', rect, undefined, { cornerRadius: Math.max(0, Math.min(radius, maxCornerRadius(rect))) });
}

export function withCornerRadius(content: VectorContent, shapeIndex: number, radius: number): VectorContent {
  const shape = content.shapes[shapeIndex];
  const rect = shape ? roundedRectOf(shape.path) : null;
  if (!shape || !rect) return content;
  return { ...content, shapes: content.shapes.map((entry) => (entry === shape ? { ...shape, path: rectPathWithRadius(rect, radius) } : entry)) };
}

export interface CornerGrip {
  /** `anchorIndex` is the corner, clockwise from the top left. */
  readonly ref: VectorAnchorRef;
  readonly documentPoint: Point;
}

/** How far inside a square corner its grip sits, clear of the anchor's own reach. */
const GRIP_INSET_SCREEN_PX = 18;
/** A side shorter than this on screen has no room for two grips and its anchors. */
const MIN_SIDE_SCREEN_PX = 56;

/** The four round grips inside each rectangle's corners, and the editable handles of any ready shape. */
export function rectCornerGrips(layer: Layer, content: VectorContent, zoom: number): CornerGrip[] {
  const readyGrips: CornerGrip[] = content.shapes.some((shape) => shape.ready) ? readyShapeDrawings()?.readyShapeGrips(layer, content, zoom) ?? [] : [];
  const cornerGrips = content.shapes.flatMap((shape, shapeIndex) => {
    const rect = roundedRectOf(shape.path);
    if (!rect) return [];
    const corners: readonly Point[] = [
      { x: rect.x, y: rect.y }, { x: rect.x + rect.w, y: rect.y },
      { x: rect.x + rect.w, y: rect.y + rect.h }, { x: rect.x, y: rect.y + rect.h },
    ];
    const shown = corners.map((corner) => trySourceToDocumentPoint(layer, corner));
    const [a, b, , d] = shown;
    if (!a || !b || !d) return [];
    const across = Math.hypot(b.x - a.x, b.y - a.y) * zoom;
    const down = Math.hypot(d.x - a.x, d.y - a.y) * zoom;
    if (Math.min(across, down) < MIN_SIDE_SCREEN_PX) return [];
    const inset = Math.min(maxCornerRadius(rect), Math.max(rect.radius, GRIP_INSET_SCREEN_PX * Math.max(rect.w / across, rect.h / down)));
    return corners.flatMap((corner, anchorIndex) => {
      const documentPoint = trySourceToDocumentPoint(layer, {
        x: corner.x + (anchorIndex === 0 || anchorIndex === 3 ? inset : -inset), y: corner.y + (anchorIndex < 2 ? inset : -inset),
      });
      return documentPoint ? [{ ref: { shapeIndex, subpathIndex: 0, anchorIndex }, documentPoint }] : [];
    });
  });
  return [...readyGrips, ...cornerGrips];
}

export function hitCornerGrip<T extends CornerGrip>(grips: readonly T[], point: Point, tolerance: number): T | null {
  let best: { grip: T; distance: number } | null = null;
  for (const grip of grips) {
    const distance = Math.hypot(grip.documentPoint.x - point.x, grip.documentPoint.y - point.y);
    if (distance <= tolerance && (!best || distance < best.distance)) best = { grip, distance };
  }
  return best?.grip ?? null;
}

/** The radius after dragging a grip from `start` to `current` (source pixels): inward along the diagonal rounds more. */
export function draggedCornerRadius(rect: RoundedRect, corner: number, start: Point, current: Point): number {
  const inward = ((current.x - start.x) * (corner === 0 || corner === 3 ? 1 : -1) + (current.y - start.y) * (corner < 2 ? 1 : -1)) / 2;
  return Math.max(0, Math.min(maxCornerRadius(rect), Math.round(rect.radius + inward)));
}

/** Updates `content` for either a ready-shape handle (`subpathIndex === -1`) or a rectangle corner grip. */
export function draggedCornerOrReadyGrip(content: VectorContent, ref: VectorAnchorRef, sourcePoint: Point, delta: Point): VectorContent {
  if (ref.subpathIndex === -1) {
    return readyShapeDrawings()?.dragReadyShapeGrip(content, ref.shapeIndex, ref.anchorIndex, sourcePoint)?.content ?? content;
  }
  const rect = roundedRectOf(content.shapes[ref.shapeIndex]!.path);
  return rect ? withCornerRadius(content, ref.shapeIndex, draggedCornerRadius(rect, ref.anchorIndex, { x: 0, y: 0 }, delta)) : content;
}
