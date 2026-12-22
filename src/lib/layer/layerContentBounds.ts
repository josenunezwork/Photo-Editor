/**
 * Where a layer's artwork really is. Text and shape layers are usually as large
 * as the document, so their own frame says nothing about where the words or the
 * shape sit; aligning, snapping and outlining by that frame would do nothing.
 */
import { layerDocumentBounds, layerDocumentCorners, tryDocumentToSourcePoint, trySourceToDocumentPoint } from '@/lib/layer/layerTransform';
import { measureTextInkBounds } from '@/lib/text/text';
import { flattenVectorPath } from '@/lib/vector/vector';
import { layerSourceSize, type Layer } from '@/model/Layer';
import type { Point } from '@/model/types';
import type { VectorContent, VectorStroke } from '@/model/VectorContent';

export interface ContentBox { x: number; y: number; w: number; h: number }

/** How far a stroke paints outside its path. */
function strokeReach(stroke: VectorStroke): number {
  if (!stroke.enabled || stroke.align === 'inside') return 0;
  return stroke.align === 'outside' ? stroke.width : stroke.width / 2;
}

function boxOf(points: readonly Point[]): ContentBox | null {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const { x, y } of points) {
    x0 = Math.min(x0, x); x1 = Math.max(x1, x);
    y0 = Math.min(y0, y); y1 = Math.max(y1, y);
  }
  return [x0, y0, x1, y1].every(Number.isFinite) ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null;
}

export function unionBox(boxes: readonly ContentBox[]): ContentBox | null {
  return boxOf(boxes.flatMap(({ x, y, w, h }) => [{ x, y }, { x: x + w, y: y + h }]));
}

const vectorBoxes = new WeakMap<VectorContent, ContentBox | null>();

function vectorSourceBox(vector: VectorContent): ContentBox | null {
  const known = vectorBoxes.get(vector);
  if (known !== undefined) return known;
  const box = unionBox(vector.shapes.flatMap((shape) => {
    const path = boxOf(flattenVectorPath(shape.path).flatMap(({ points }) => points));
    const reach = strokeReach(shape.stroke);
    return path ? [{ x: path.x - reach, y: path.y - reach, w: path.w + reach * 2, h: path.h + reach * 2 }] : [];
  }));
  vectorBoxes.set(vector, box);
  return box;
}

/** The words' or the shape's box in source pixels; null for a pixel layer, or when nothing can be measured. */
function contentSourceBox(layer: Layer): ContentBox | null {
  if (layer.vector) return vectorSourceBox(layer.vector);
  // Never cached: the same text measures differently once its font has loaded.
  const ink = layer.text ? measureTextInkBounds(layer.text, 0) : null;
  return ink && ink.right > ink.left && ink.bottom > ink.top
    ? { x: ink.left, y: ink.top, w: ink.right - ink.left, h: ink.bottom - ink.top } : null;
}

/** The four corners to outline, turned with the layer. */
export function layerContentCorners(layer: Layer): Point[] {
  const box = contentSourceBox(layer);
  const corners = box ? [
    { x: box.x, y: box.y }, { x: box.x + box.w, y: box.y },
    { x: box.x + box.w, y: box.y + box.h }, { x: box.x, y: box.y + box.h },
  ].map((point) => trySourceToDocumentPoint(layer, point)) : [];
  const shown = corners.filter((point): point is Point => point !== null);
  return shown.length === 4 ? shown : layerDocumentCorners(layer);
}

/** The upright document box around what a person sees of this layer. */
export function layerContentBounds(layer: Layer): ContentBox {
  return (layer.vector || layer.text ? boxOf(layerContentCorners(layer)) : null) ?? layerDocumentBounds(layer);
}

function segmentDistance(point: Point, a: Point, b: Point): number {
  const dx = b.x - a.x, dy = b.y - a.y;
  const length = dx * dx + dy * dy;
  const t = length === 0 ? 0 : Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / length));
  return Math.hypot(point.x - a.x - t * dx, point.y - a.y - t * dy);
}

const SHAPE_GRAB_PX = 4;

/**
 * Whether a press lands on the shape itself. An outline with no fill is caught
 * by its line only, so a frame drawn around a photo does not cover the photo.
 */
export function shapeContainsDocumentPoint(layer: Layer, documentPoint: Point): boolean {
  const point = layer.vector ? tryDocumentToSourcePoint(layer, documentPoint) : null;
  if (!layer.vector || !point) return false;
  const grab = SHAPE_GRAB_PX * Math.max(1, layerSourceSize(layer).w / Math.max(1, layer.size.w));
  return layer.vector.shapes.some((shape) => {
    const near = strokeReach(shape.stroke) + grab;
    let inside = false;
    for (const { points, closed } of flattenVectorPath(shape.path)) {
      for (let index = 0; index < points.length; index += 1) {
        const a = points[index]!, b = points[(index + 1) % points.length]!;
        if ((closed || index < points.length - 1) && segmentDistance(point, a, b) <= near) return true;
        if ((a.y > point.y) !== (b.y > point.y) && point.x < a.x + ((point.y - a.y) * (b.x - a.x)) / (b.y - a.y)) inside = !inside;
      }
    }
    return inside && shape.fill.enabled;
  });
}
