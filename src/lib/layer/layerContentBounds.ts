/**
 * Where a layer's artwork really is. Text, shape and painted layers are usually
 * as large as the document, so their own frame says nothing about where the
 * words, the shape or the paint sit; measuring, aligning, snapping and
 * outlining by that frame would do nothing. Everything here is derived on
 * demand: no document stores it.
 */
import { layerDocumentBounds, layerDocumentCorners, tryDocumentToSourcePoint, trySourceToDocumentPoint } from '@/lib/layer/layerTransform';
import { quadTransform } from '@/lib/layer/layerQuad';
import { measureTextInkBounds } from '@/lib/text/text';
import { flattenVectorPath } from '@/lib/vector/vector';
import { vectorPaintHull, vectorStrokeReach } from '@/lib/vector/vectorPaintHull';
import { layerSourceSize, type Layer, type TextContent } from '@/model/Layer';
import type { Point } from '@/model/types';

export interface ContentBox { x: number; y: number; w: number; h: number }

type LayerPixelBoundsReader = (layer: Layer) => ContentBox | null;
let readPixelBounds: LayerPixelBoundsReader | null = null;

/**
 * The canvas host answers for layers with no geometry of their own: the box of
 * the pixels with any opacity, in top-left source pixels, cached per pixel
 * revision there. Without a host a pixel layer is measured by its own frame.
 */
export function setLayerPixelBoundsReader(reader: LayerPixelBoundsReader | null): void {
  readPixelBounds = reader;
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

const textInk = new WeakMap<TextContent, { epoch: string; box: ContentBox | null }>();
let fontLoads = 0;
let watchedFonts: FontFaceSet | null = null;

/** Changes whenever a font arrives, because the same text then measures differently. */
function fontEpoch(): string {
  const fonts = typeof document === 'undefined' ? undefined : document.fonts as FontFaceSet | undefined;
  if (!fonts) return '';
  if (watchedFonts !== fonts) {
    watchedFonts = fonts;
    fonts.addEventListener?.('loadingdone', () => { fontLoads += 1; });
  }
  return fontLoads + ':' + fonts.size;
}

function textSourceBox(text: TextContent): ContentBox | null {
  const epoch = fontEpoch();
  const known = textInk.get(text);
  if (known?.epoch === epoch) return known.box;
  const ink = measureTextInkBounds(text, 0);
  let box = ink && ink.right > ink.left && ink.bottom > ink.top
    ? { x: ink.left, y: ink.top, w: ink.right - ink.left, h: ink.bottom - ink.top } : null;
  if (box && (text.overflow === 'clip' || text.overflow === 'auto-fit') && text.boxWidth && text.boxHeight) {
    box = overlap(box, { x: text.x, y: text.y, w: text.boxWidth, h: text.boxHeight });
  }
  textInk.set(text, { epoch, box });
  return box;
}

function overlap(a: ContentBox, b: ContentBox): ContentBox | null {
  const x = Math.max(a.x, b.x), y = Math.max(a.y, b.y);
  const w = Math.min(a.x + a.w, b.x + b.w) - x, h = Math.min(a.y + a.h, b.y + b.h) - y;
  return w > 0 && h > 0 ? { x, y, w, h } : null;
}

/** An edge this close to a pixel boundary paints nothing visible in the next pixel. */
const PIXEL_SLACK = 1 / 64;

/** The whole pixels a box touches, so a crisp shape measures in whole pixels and moves by them. */
function wholePixels({ x, y, w, h }: ContentBox): ContentBox {
  const x0 = Math.floor(x + PIXEL_SLACK), y0 = Math.floor(y + PIXEL_SLACK);
  return {
    x: x0, y: y0,
    w: Math.max(1, Math.ceil(x + w - PIXEL_SLACK) - x0),
    h: Math.max(1, Math.ceil(y + h - PIXEL_SLACK) - y0),
  };
}

/**
 * The artwork's box in source pixels, inside the layer's own frame (what lies
 * outside that is never drawn). Null when the artwork fills the frame or cannot
 * be measured, so such a layer keeps exactly the frame arithmetic it had.
 */
export function layerContentSourceBox(layer: Layer): ContentBox | null {
  if (layer.type !== 'raster') return null;
  const source = layerSourceSize(layer);
  if (!(source.w > 0) || !(source.h > 0) || !(layer.size.w > 0) || !(layer.size.h > 0)) return null;
  const frame = { x: 0, y: 0, w: source.w, h: source.h };
  const measured = layer.vector ? boxOf(vectorPaintHull(layer.vector))
    : layer.text ? textSourceBox(layer.text) : readPixelBounds?.(layer) ?? null;
  const box = measured && overlap(wholePixels(measured), frame);
  return box && (box.w < source.w || box.h < source.h) ? box : null;
}

/** The four corners of the artwork's own frame, turned and bent with the layer: top left, top right, bottom right, bottom left. */
export function layerContentCorners(layer: Layer): [Point, Point, Point, Point] {
  const box = layerContentSourceBox(layer);
  if (!box) return layerDocumentCorners(layer);
  const corners = [
    { x: box.x, y: box.y }, { x: box.x + box.w, y: box.y },
    { x: box.x + box.w, y: box.y + box.h }, { x: box.x, y: box.y + box.h },
  ].map((point) => trySourceToDocumentPoint(layer, point));
  return corners.every((point) => point !== null) ? corners as [Point, Point, Point, Point] : layerDocumentCorners(layer);
}

/** The upright document box around what a person sees of this layer. */
export function layerContentBounds(layer: Layer): ContentBox {
  const source = layerContentSourceBox(layer);
  if (!source) return layerDocumentBounds(layer);
  const frame = boxOf(layerContentCorners(layer))!;
  if (!layer.vector || (!quadTransform(layer) && Math.abs(layer.rotation) <= 1e-12)) return frame;
  // A turned shape is measured by its outline: the box around a turned box would leave a gap beside a circle.
  const outline = vectorPaintHull(layer.vector).map((point) => trySourceToDocumentPoint(layer, point));
  const tight = outline.every((point) => point !== null) ? boxOf(outline as Point[]) : null;
  return (tight && overlap(tight, frame)) ?? frame;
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
    const near = vectorStrokeReach(shape) + grab;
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

/**
 * Whether a press lands on a pixel layer's painted box, the one its outline and handles draw. Paint on an
 * otherwise clear layer must not cover the photo around it; a layer with no measured box answers by its frame.
 */
export function paintContainsDocumentPoint(layer: Layer, documentPoint: Point): boolean {
  const box = layerContentSourceBox(layer);
  if (!box) return true;
  const point = tryDocumentToSourcePoint(layer, documentPoint);
  if (!point) return false;
  const grab = SHAPE_GRAB_PX * Math.max(1, layerSourceSize(layer).w / Math.max(1, layer.size.w));
  return point.x >= box.x - grab && point.y >= box.y - grab && point.x <= box.x + box.w + grab && point.y <= box.y + box.h + grab;
}
