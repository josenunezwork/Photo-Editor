import { canvasInLayerPixels, placedOnPixelRect, unionRect } from '@/lib/layer/layerOnPixelRect';
import { trySourceToDocumentPoint, tryDocumentToSourcePoint } from '@/lib/layer/layerTransform';
import type { Document } from '@/model/Document';
import { layerSourceSize, type Layer } from '@/model/Layer';
import type { RectShape } from '@/model/Selection';
import type { Point } from '@/model/types';
import type { VectorContent, VectorPath, VectorStroke } from '@/model/VectorContent';

import { vectorPaintHull } from './vectorPaintHull';

// A shape's layer is as large as the shape, not as the photo. It grows when an edit paints past it and never shrinks.

/**
 * The side of an Undo tile. A box lies on the photo's own tile grid: growing it by whole tiles keeps the tiles Undo holds,
 * and the canvas gives a gradient the same fine noise there, and a soft edge the same shades, as on the whole photo.
 */
const STEP = 128;

/** The path with every point and handle where `at` puts it. */
export function vectorPathMapped(path: VectorPath, at: (point: Point) => Point): VectorPath {
  return { ...path, subpaths: path.subpaths.map((subpath) => ({
    ...subpath, anchors: subpath.anchors.map((anchor) => ({
      ...anchor, ...at(anchor), ...(anchor.hIn ? { hIn: at(anchor.hIn) } : {}), ...(anchor.hOut ? { hOut: at(anchor.hOut) } : {}),
    })),
  })) };
}

/** The same shapes counted from another corner; the very same object when that is the corner they have. */
export function vectorContentShifted(content: VectorContent, by: Point): VectorContent {
  if (by.x === 0 && by.y === 0) return content;
  // Never -0, which would turn a 0 into another number for whoever compares the points.
  const left = by.x || 0, top = by.y || 0;
  const at = ({ x, y }: Point): Point => ({ x: x + left, y: y + top });
  return {
    ...content,
    shapes: content.shapes.map((shape) => ({
      ...shape,
      path: vectorPathMapped(shape.path, at),
      ...(shape.ready ? { ready: { ...shape.ready, box: { ...shape.ready.box, x: shape.ready.box.x + left, y: shape.ready.box.y + top } } } : {}),
    })),
  };
}

/** A line `by` times as thick, its dashes along with it. */
export const strokeGrown = (stroke: VectorStroke, by: number): VectorStroke => ({
  ...stroke, width: stroke.width * by,
  ...(stroke.dash ? { dash: { pattern: stroke.dash.pattern.map((step) => step * by), offset: stroke.dash.offset * by } } : {}),
});

/** How far a pixel of `from` lies from the same spot's pixel in `to`, for one layer before and after it grew. */
export function layerFrameShift(from: Layer, to: Layer): Point {
  const origin = trySourceToDocumentPoint(from, { x: 0, y: 0 });
  const there = origin && tryDocumentToSourcePoint(to, origin);
  // A layer only ever grows by whole pixels.
  return { x: Math.round(there?.x ?? 0) || 0, y: Math.round(there?.y ?? 0) || 0 };
}

type DrawVector = (content: VectorContent, width: number, height: number, origin?: Point) => Uint8ClampedArray;

/**
 * Draws with the numbers the points have on the photo, not in their box: the canvas rounds each number to what it can
 * hold, and a soft edge would come out a shade different in another box.
 */
export function drawnOnPhoto(draw: DrawVector, { offset }: Pick<Layer, 'offset'>): DrawVector {
  const at = { x: Math.round(offset.x) || 0, y: Math.round(offset.y) || 0 };
  return (content, width, height, origin) => draw(vectorContentShifted(content, at), width, height, { x: (origin?.x ?? 0) + at.x, y: (origin?.y ?? 0) + at.y });
}

/** The box the shapes paint, with room for the soft edge and the flattening of curves, and for effects that reach past it. */
function paintBox(content: VectorContent, reach: number): RectShape | null {
  const hull = vectorPaintHull(content);
  if (hull.length === 0) return null;
  const xs = hull.map(({ x }) => x), ys = hull.map(({ y }) => y);
  const room = 3 + reach;
  const x = Math.min(...xs) - room, y = Math.min(...ys) - room;
  return { x, y, w: Math.max(...xs) + room - x, h: Math.max(...ys) + room - y };
}

const area = (rect: RectShape) => rect.w * rect.h;

function overlap(a: RectShape, b: RectShape): RectShape | null {
  const x = Math.max(a.x, b.x), y = Math.max(a.y, b.y);
  const w = Math.min(a.x + a.w, b.x + b.w) - x, h = Math.min(a.y + a.h, b.y + b.h) - y;
  return w > 0 && h > 0 ? { x, y, w, h } : null;
}

/**
 * `layer`, new and as large as the photo, on the box its shapes paint and its effects `reach` past them, so that a mask
 * can cover all that shows. It stays as large as the photo when they need as much.
 */
export function planNewShapeLayer(layer: Layer, content: VectorContent, maxTextureSize: number, reach = 0): Layer {
  const paint = paintBox(content, reach);
  if (!paint) return { ...layer, vector: content };
  const x = Math.floor(paint.x / STEP) * STEP || 0, y = Math.floor(paint.y / STEP) * STEP || 0;
  const w = Math.ceil((paint.x + paint.w - x) / STEP) * STEP, h = Math.ceil((paint.y + paint.h - y) / STEP) * STEP;
  if (!(w * h < area({ x: 0, y: 0, ...layer.size })) || w > maxTextureSize || h > maxTextureSize) return { ...layer, vector: content };
  return {
    ...layer, size: { w, h }, sourceSize: { w, h }, offset: { x: layer.offset.x + x, y: layer.offset.y + y },
    vector: vectorContentShifted(content, { x: -x, y: -y }),
  };
}

export interface ShapeLayerGrowth {
  /** Holds `next`, counted from its new corner. */
  readonly layer: Layer;
  /** The new box in the pixels of the layer as it was. */
  readonly rect: RectShape;
}

/**
 * Room for `next` where it, or its effects `reach` past it, paint past its layer; null when they do not, or when there is no room to give.
 * A layer of 1024 pixels or more gets an eighth of its length extra on every side where that fits: widening it is the
 * slowest step of a drag, and a drag that goes on would soon need it again.
 */
export function growShapeLayer(layer: Layer, next: VectorContent, document: Pick<Document, 'width' | 'height'>, maxTextureSize: number, reach = 0): ShapeLayerGrowth | null {
  const { w, h } = layerSourceSize(layer);
  const own: RectShape = { x: 0, y: 0, w, h };
  const paint = paintBox(next, reach);
  if (!paint || (paint.x >= 0 && paint.y >= 0 && paint.x + paint.w <= w && paint.y + paint.h <= h)) return null;
  const photo = document.width * document.height;
  const canvas = canvasInLayerPixels(layer, document);
  const onPhoto = canvas && overlap(paint, canvas);
  // As large as the photo round the layer: what a shape had when every one was as large as the photo.
  const around = overlap(paint, { x: (w - document.width) / 2, y: (h - document.height) / 2, w: document.width, h: document.height });
  const spare = Math.floor(Math.max(w, h) / 8 / STEP) * STEP;
  const roomy = spare > 0 ? { x: paint.x - spare, y: paint.y - spare, w: paint.w + 2 * spare, h: paint.h + 2 * spare } : null;
  for (const [reach, most] of [[roomy, photo], [paint, photo], [onPhoto, 2 * photo], [around, 4 * photo]] as const) {
    if (!reach) continue;
    const need = unionRect(own, reach);
    const x = Math.floor(need.x / STEP) * STEP || 0, y = Math.floor(need.y / STEP) * STEP || 0;
    // A side that need not move stays: an older layer's is not a whole number of tiles.
    const right = need.x + need.w > w ? x + Math.ceil((need.x + need.w - x) / STEP) * STEP : w;
    const foot = need.y + need.h > h ? y + Math.ceil((need.y + need.h - y) / STEP) * STEP : h;
    const rect = { x, y, w: right - x, h: foot - y };
    if (area(rect) > Math.max(most, area(own)) || rect.w > maxTextureSize || rect.h > maxTextureSize) continue;
    if (area(rect) === area(own)) return null;
    const grown = placedOnPixelRect(layer, rect);
    if (grown) return { layer: { ...grown, vector: vectorContentShifted(next, { x: -x, y: -y }) }, rect };
  }
  return null;
}

export interface RasterizedShape {
  readonly layer: Layer;
  /** What the layer is widened to, in the shape's own pixels; null when it keeps its box. */
  readonly rect: RectShape | null;
  /** There is no memory for that, and without it its effects would look cut off. */
  readonly refused?: true;
}

/** `layer` widened to the photo's area as well; null when it has that, or cannot be given it. */
export function widenedToPhoto(document: Pick<Document, 'width' | 'height'>, layer: Layer, maxTextureSize: number): ShapeLayerGrowth | null {
  const source = layerSourceSize(layer);
  const canvas = canvasInLayerPixels(layer, document);
  if (!canvas || (source.w >= document.width && source.h >= document.height)) return null;
  const rect = unionRect({ x: 0, y: 0, ...source }, canvas);
  const wide = rect.w <= maxTextureSize && rect.h <= maxTextureSize && area(rect) <= 4 * document.width * document.height
    ? placedOnPixelRect(layer, rect) : null;
  return wide && { layer: wide, rect };
}

/**
 * A shape or words as plain pixels. They get the photo's area on the way: a plain layer is painted on, and its effects
 * end where it ends. Without memory for that it keeps its box, unless it has effects. `maxTextureSize` is 0 for a canvas
 * that cannot widen a layer.
 */
export function planRasterizedShape(document: Pick<Document, 'width' | 'height'>, layer: Layer, maxTextureSize: number, admitted: (wide: Layer) => boolean): RasterizedShape {
  const plain: Layer = { ...layer, text: undefined, vector: undefined };
  const wide = widenedToPhoto(document, plain, maxTextureSize);
  if (!wide) return { layer: plain, rect: null };
  if (admitted(wide.layer)) return wide;
  return layer.effects.some((effect) => effect.enabled) ? { ...wide, refused: true } : { layer: plain, rect: null };
}
