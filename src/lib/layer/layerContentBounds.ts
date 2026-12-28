/**
 * Where a layer's artwork really is. Text, shape and painted layers are usually
 * as large as the document, so their own frame says nothing about where the
 * words, the shape or the paint sit; measuring, aligning, snapping and
 * outlining by that frame would do nothing. Everything here is derived on
 * demand: no document stores it.
 */
import { layerDocumentBounds, layerDocumentCorners, tryDocumentToSourcePoint, trySourceToDocumentPoint } from '@/lib/layer/layerTransform';
import { layerMaskInEffect, maskCompositeGeometry } from '@/lib/layer/maskProperties';
import { quadTransform } from '@/lib/layer/layerQuad';
import { measureTextInkBounds } from '@/lib/text/text';
import { activeTextBend } from '@/lib/text/textBend';
import { measureTextEditingLayout, textFrameBox, type TextFrameBox } from '@/lib/text/textFrame';
import { headedLines } from '@/lib/vector/lineHeads';
import { flattenVectorPath } from '@/lib/vector/vector';
import { vectorPaintHull, vectorStrokeReach } from '@/lib/vector/vectorPaintHull';
import { layerSourceSize, type Layer, type TextContent } from '@/model/Layer';
import { clippingBaseForLayer } from '@/model/LayerClipping';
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

let readMaskBounds: LayerPixelBoundsReader | null = null;

/** The canvas host also answers with the box of what a layer's mask leaves of it, in the same pixels; null when it cannot say. */
export function setLayerMaskBoundsReader(reader: LayerPixelBoundsReader | null): void {
  readMaskBounds = reader;
}

type LayerAlphaReader = (layer: Layer, point: Point, reach: number, maskOnly?: boolean) => number | null;
let readAlphaNear: LayerAlphaReader | null = null;

/** The canvas host answers with the strongest opacity, 0 to 1, that a layer's own pixels and mask have within `reach` source pixels of a point; a group has a mask only. */
export function setLayerAlphaReader(reader: LayerAlphaReader | null): void {
  readAlphaNear = reader;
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
  if (box && !activeTextBend(text) && (text.overflow === 'clip' || text.overflow === 'auto-fit') && text.boxWidth && text.boxHeight) {
    box = overlap(box, { x: text.x, y: text.y, w: text.boxWidth, h: text.boxHeight });
  }
  textInk.set(text, { epoch, box });
  return box;
}

/** The whole pixels the letters of a text touch, in the pixels its own place is given in; null when it shows none. */
export function textInkBox(text: TextContent): ContentBox | null {
  const box = textSourceBox(text);
  return box && wholePixels(box);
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
  const left = measured && !layer.vector && !layer.text && layerMaskInEffect(layer) ? readMaskBounds?.(layer) : null;
  const shown = measured && left ? overlap(measured, left) ?? measured : measured;
  const box = shown && overlap(wholePixels(shown), frame);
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

const textFrames = new WeakMap<TextContent, { epoch: string; box: TextFrameBox }>();

/** The corners of the box the Text tool draws round finished words: the same one that is round them while they are typed. */
export function textLayerFrameCorners(layer: Layer): [Point, Point, Point, Point] {
  const { text } = layer;
  if (!text?.content.trim()) return layerContentCorners(layer);
  const epoch = fontEpoch();
  let frame = textFrames.get(text);
  if (frame?.epoch !== epoch) {
    frame = { epoch, box: textFrameBox(text, measureTextEditingLayout(text)) };
    textFrames.set(text, frame);
  }
  const { x, y, w, h } = frame.box;
  const left = text.x + x, top = text.y + y;
  const corners = [{ x: left, y: top }, { x: left + w, y: top }, { x: left + w, y: top + h }, { x: left, y: top + h }]
    .map((point) => trySourceToDocumentPoint(layer, point));
  return corners.every((point) => point !== null) ? corners as [Point, Point, Point, Point] : layerContentCorners(layer);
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

function pointInTriangle(point: Point, [a, b, c]: readonly [Point, Point, Point]): boolean {
  const side = (from: Point, to: Point) => (to.x - from.x) * (point.y - from.y) - (to.y - from.y) * (point.x - from.x);
  const sides = [side(a, b), side(b, c), side(c, a)];
  return sides.every((value) => value >= 0) || sides.every((value) => value <= 0);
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
    const lines = flattenVectorPath(shape.path);
    const heads = shape.stroke.enabled ? headedLines(lines, shape.stroke)?.heads ?? [] : [];
    if (heads.some((head) => pointInTriangle(point, head) || head.some((a, index) => segmentDistance(point, a, head[(index + 1) % 3]!) <= grab))) return true;
    let inside = false;
    for (const { points, closed } of lines) {
      for (let index = 0; index < points.length; index += 1) {
        const a = points[index]!, b = points[(index + 1) % points.length]!;
        if ((closed || index < points.length - 1) && segmentDistance(point, a, b) <= near) return true;
        if ((a.y > point.y) !== (b.y > point.y) && point.x < a.x + ((point.y - a.y) * (b.x - a.x)) / (b.y - a.y)) inside = !inside;
      }
    }
    return inside && shape.fill.enabled;
  });
}

/** Below a quarter of full strength, soft shadows and fading gradients read as the photo under them. */
const CLEARLY_VISIBLE = 0.25;
/** Of the font size: bridges the gaps between letters, words and lines, and the holes in them, so a press on words lands on words. */
const TEXT_REACH = 0.3;
/** Source pixels; keeps the read small on huge type and far-out zooms. */
const MAX_REACH = 128;

/** The layer and the groups it sits in, innermost first. */
function layerLineage(layers: readonly Layer[], layer: Layer): Layer[] {
  const line: Layer[] = [];
  for (let part: Layer | undefined = layer; part && !line.includes(part); part = layers.find(({ id }) => id === part!.parentId)) line.push(part);
  return line;
}

/** `grab` document pixels round the pointer, in the source pixels of a layer that may be scaled down. */
function reachIn(part: Layer, grab: number): number {
  return Math.min(MAX_REACH, grab * Math.max(1, layerSourceSize(part).w / Math.max(1, part.size.w)));
}

/** The strongest opacity a layer's pixels and mask have within `reach` source pixels of the point; nothing beside its frame, null when the canvas cannot say. */
function coverageNear(part: Layer, documentPoint: Point, reach: number, maskOnly = part.type !== 'raster'): number | null {
  const point = tryDocumentToSourcePoint(part.type === 'raster' ? part : maskCompositeGeometry(part), documentPoint);
  const { w, h } = layerSourceSize(part);
  if (!point || point.x < -reach || point.y < -reach || point.x > w + reach || point.y > h + reach) return 0;
  return readAlphaNear?.(part, point, reach, maskOnly) ?? null;
}

/**
 * How strongly this layer shows under a point, or a few pixels from it, 0 to 1: its pixels, its mask, the masks and
 * opacity of its groups, its own opacity, and the layer it is clipped to. Null when the canvas cannot say.
 */
function measuredStrengthAt(layers: readonly Layer[], layer: Layer, documentPoint: Point, enough: number): number | null {
  if (!readAlphaNear) return null;
  const line = layerLineage(layers, layer);
  let strength = line.reduce((product, part) => product * part.opacity, 1);
  const base = clippingBaseForLayer(layers, layer.id);
  for (const part of [layer, ...(base?.type === 'raster' ? [base] : []), ...line.slice(1).filter(layerMaskInEffect)]) {
    if (strength < enough) return strength;
    const reach = Math.max(reachIn(part, SHAPE_GRAB_PX), Math.min(MAX_REACH, part.text ? part.text.fontSize * TEXT_REACH : 0));
    strength *= coverageNear(part, documentPoint, reach) ?? 0;
  }
  return strength;
}

/** Whether a person sees this layer under the pointer, or a few pixels from it. */
export function layerClearlyVisibleAt(layers: readonly Layer[], layer: Layer, documentPoint: Point): boolean {
  return (measuredStrengthAt(layers, layer, documentPoint, CLEARLY_VISIBLE) ?? 1) >= CLEARLY_VISIBLE;
}

/** Paint fainter than this is the tail of a shadow or a soft edge: a press there means what is under it. */
const PAINT_SHOWS = 0.1;
/** The Opacity slider alone hides a layer only near nothing: a faint watermark is still a thing to pick up. */
const OPACITY_SHOWS = 0.01;

/**
 * Whether a layer shows anything within `grab` document pixels of a point, so a press there can mean it: not its clear
 * pixels, nor what its mask, its groups' masks or the layer it is clipped to hide. Words and shapes are caught by
 * their own outline before this, so of them only what hides them is asked. A canvas that cannot say hides nothing.
 */
export function layerShowsAt(layers: readonly Layer[], layer: Layer, documentPoint: Point, grab: number): boolean {
  if (!readAlphaNear) return true;
  const line = layerLineage(layers, layer);
  if (line.reduce((product, part) => product * part.opacity, 1) < OPACITY_SHOWS) return false;
  const shows = (part: Layer, maskOnly?: boolean) => (coverageNear(part, documentPoint, reachIn(part, grab), maskOnly) ?? 1) >= PAINT_SHOWS;
  const ownOutline = Boolean(layer.text || layer.vector);
  if (ownOutline ? layerMaskInEffect(layer) && !shows(layer, true) : !shows(layer)) return false;
  const base = clippingBaseForLayer(layers, layer.id);
  return (base?.type !== 'raster' || shows(base)) && line.slice(1).every((group) => !layerMaskInEffect(group) || shows(group));
}

/** How strongly a layer shows at a point inside its own frame, 0 to 1. Without a canvas to ask, a layer is as strong as its frame. */
export function layerStrengthAt(layers: readonly Layer[], layer: Layer, documentPoint: Point): number {
  const point = tryDocumentToSourcePoint(layer, documentPoint);
  const { w, h } = layerSourceSize(layer);
  if (!point || point.x < 0 || point.y < 0 || point.x > w || point.y > h) return 0;
  return measuredStrengthAt(layers, layer, documentPoint, 0) ?? 1;
}

/** Whether a pixel layer has anything on it. Without a canvas to ask, it does. */
export function layerHasPaint(layer: Layer): boolean {
  return !readPixelBounds || readPixelBounds(layer) !== null;
}

/**
 * Whether a press lands on a pixel layer's painted box, the one its outline and handles draw. Paint on an
 * otherwise clear layer must not cover the photo around it; a layer with no measured box answers by its frame.
 */
export function paintContainsDocumentPoint(layer: Layer, documentPoint: Point, reach = SHAPE_GRAB_PX): boolean {
  const box = layerContentSourceBox(layer);
  if (!box) return true;
  const point = tryDocumentToSourcePoint(layer, documentPoint);
  if (!point) return false;
  const grab = reachIn(layer, reach);
  return point.x >= box.x - grab && point.y >= box.y - grab && point.x <= box.x + box.w + grab && point.y <= box.y + box.h + grab;
}
