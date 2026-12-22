import type { VectorAnchorRef } from '@/lib/vector/vectorPathEdit';
import { trySourceToDocumentPoint } from '@/lib/layer/layerTransform';
import type { Layer } from '@/model/Layer';
import type { Point } from '@/model/types';
import { shapePathFromRect, type VectorContent, type VectorPath } from '@/model/VectorContent';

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
  const again = shapePathFromRect('rect', rect, undefined, { cornerRadius: radius }).subpaths[0]?.anchors ?? [];
  const matches = again.length === anchors.length && again.every((anchor, index) => {
    const own = anchors[index]!;
    return samePoint(anchor, own) && samePoint(anchor.hIn, own.hIn) && samePoint(anchor.hOut, own.hOut);
  });
  return matches ? { ...rect, radius } : null;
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

/** The four round grips inside each rectangle's corners, at the centre of the corner's arc. */
export function rectCornerGrips(layer: Layer, content: VectorContent, zoom: number): CornerGrip[] {
  return content.shapes.flatMap((shape, shapeIndex) => {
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
}

export function hitCornerGrip(grips: readonly CornerGrip[], point: Point, tolerance: number): CornerGrip | null {
  let best: { grip: CornerGrip; distance: number } | null = null;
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
