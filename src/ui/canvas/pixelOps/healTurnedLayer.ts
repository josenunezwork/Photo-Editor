import type { ReadbackPixels } from '@/engine/Compositor';
import {
  documentToSourcePoint,
  prepareSourceToDocumentPoint,
  sourceToDocumentPoint,
  tryDocumentToSourcePoint,
} from '@/lib/layer/layerTransform';
import type { Layer } from '@/model/Layer';
import type { Selection } from '@/model/Selection';
import type { Point } from '@/model/types';
import { cloneSampleOffset } from '@/tools/paint/clone';
import { rectOnImage } from '@/tools/paint/healRect';
import {
  SPOT_HEAL_AUTOMATIC_MAX_RADIUS,
  SPOT_HEAL_MAX_REGION_PIXELS,
  spotHealAutomaticSearchPlan,
  spotHealBoundary,
  spotHealDabRect,
  spotHealSearchRect,
  spotHealSourceFits,
  type SpotHealSource,
} from '@/tools/paint/spotHeal';
import { selectionValue, type DrawableTarget } from './coverage';
import { partFitsWhenMoved } from './healPastEdge';
import type { PixelRegionRect } from './regionTileHistory';

/**
 * Healing on a layer that is turned, resized or distorted. The repair is solved
 * on the layer's own pixels, so nothing is resampled on the way back in; only
 * the round brush, the selection and an All layers source are mapped to them.
 * A layer whose pixels sit one to one on the document never comes here.
 */

/** The search reads at most this many layer pixels per side of a scored one; past it the brush must shrink. */
const MAX_SEARCH_REDUCTION = 4;
const RING_POINTS = 64;

export function healLayerIsPlain(layer: Layer): boolean {
  return !layer.quad
    && layer.rotation === 0
    && layer.size.w === layer.sourceSize.w
    && layer.size.h === layer.sourceSize.h;
}

/**
 * The layer as a readback of its stored pixels sees it. The regional reader
 * refuses a distorted layer because it cannot place the rectangle; here the
 * caller has already mapped it.
 */
export function healReadableLayer(layer: Layer): Layer {
  return layer.quad ? { ...layer, quad: undefined } : layer;
}

/** Where a sampled stroke copies from, relative to the brush: layer pixels for This layer, as Clone keeps it, else document pixels. */
export function healSampleOffset(
  layer: Layer,
  sampleMerged: boolean,
  source: Point,
  docPoint: Point,
  alignedOffset: Point | null,
  aligned: boolean,
) {
  const onLayer = !sampleMerged && !healLayerIsPlain(layer);
  const place = (point: Point) => (onLayer ? documentToSourcePoint(layer, point) : point);
  return cloneSampleOffset(place(source), place(docPoint), alignedOffset, aligned);
}

/** The document point under the middle of the source for a brush at `docPoint`. */
export function healSourcePoint(layer: Layer, sampleMerged: boolean, docPoint: Point, offset: Point): Point {
  if (sampleMerged || healLayerIsPlain(layer)) return { x: docPoint.x + offset.x, y: docPoint.y + offset.y };
  const brush = documentToSourcePoint(layer, docPoint);
  return sourceToDocumentPoint(layer, { x: brush.x + offset.x, y: brush.y + offset.y });
}

/** The layer pixels under a round document brush, with the unpainted border the solve needs. */
function brushFootprint(target: DrawableTarget, docPoint: Point, diameter: number) {
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (let index = 0; index < RING_POINTS; index += 1) {
    const angle = (index / RING_POINTS) * Math.PI * 2;
    const point = tryDocumentToSourcePoint(target.layer, {
      x: docPoint.x + Math.cos(angle) * diameter / 2,
      y: docPoint.y + Math.sin(angle) * diameter / 2,
    });
    if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return null;
    left = Math.min(left, point.x);
    top = Math.min(top, point.y);
    right = Math.max(right, point.x);
    bottom = Math.max(bottom, point.y);
  }
  const radius = Math.max(right - left, bottom - top) / 2;
  const pad = spotHealBoundary(radius);
  const x = Math.floor(left - pad);
  const y = Math.floor(top - pad);
  const rect: PixelRegionRect = { x, y, w: Math.ceil(right + pad) - x, h: Math.ceil(bottom + pad) - y };
  const onLayer = right > 0 && bottom > 0 && left < target.width && top < target.height ? rectOnImage(rect, target) : null;
  return onLayer && rect.w * rect.h <= SPOT_HEAL_MAX_REGION_PIXELS ? { rect, onLayer, radius } : null;
}

/** Whole pixels, with float noise dropped first so a half cannot round either way from dab to dab. */
function wholePixels(value: number): number {
  return Math.round(Math.round(value * 1024) / 1024);
}

function shifted(rect: PixelRegionRect, shift: Point): PixelRegionRect {
  return { x: rect.x + shift.x, y: rect.y + shift.y, w: rect.w, h: rect.h };
}

/** The document pixels under a rectangle of the layer moved by `shift`, one more on each side for the filter. */
export function healDocumentRect(
  layer: Layer,
  rect: PixelRegionRect,
  shift: Point,
  document: { width: number; height: number },
): PixelRegionRect | null {
  const corners = [
    { x: rect.x, y: rect.y }, { x: rect.x + rect.w, y: rect.y },
    { x: rect.x, y: rect.y + rect.h }, { x: rect.x + rect.w, y: rect.y + rect.h },
  ].map((corner) => sourceToDocumentPoint(layer, corner));
  const x = Math.max(0, Math.floor(Math.min(...corners.map((corner) => corner.x)) + shift.x) - 2);
  const y = Math.max(0, Math.floor(Math.min(...corners.map((corner) => corner.y)) + shift.y) - 2);
  const w = Math.min(document.width, Math.ceil(Math.max(...corners.map((corner) => corner.x)) + shift.x) + 2) - x;
  const h = Math.min(document.height, Math.ceil(Math.max(...corners.map((corner) => corner.y)) + shift.y) + 2) - y;
  return w > 0 && h > 0 ? { x, y, w, h } : null;
}

export interface HealSourcePlace {
  /** What to read: layer pixels for This layer, document pixels for All layers. */
  readonly rect: PixelRegionRect;
  /** How far the source lies from the brush, in document pixels. Set for All layers only. */
  readonly documentShift?: Point;
  /** How unlike the spot's surroundings a source found by itself is. */
  readonly score?: number;
}

/** {@link healDabGeometry} for a layer that is not plain. `sourcePoint` is a document point, like `docPoint`. */
export function turnedHealDabGeometry(
  target: DrawableTarget,
  document: { width: number; height: number },
  docPoint: Point,
  sourcePoint: Point | null,
  sampleMerged: boolean,
  diameter: number,
) {
  const footprint = brushFootprint(target, docPoint, diameter);
  if (!footprint) return null;
  const { layer } = target;
  const targetCenter = documentToSourcePoint(layer, docPoint);
  const searchRadius = sampleMerged ? diameter / 2 : footprint.radius;
  /** `brushRadius` is measured where a source is searched: document pixels for All layers, else layer pixels. */
  const base = { targetCenter, targetRect: footprint.rect, brushRadius: searchRadius };

  const sourceAt = (shift: Point): HealSourcePlace | null => {
    if (!sampleMerged) {
      const rect = shifted(footprint.rect, shift);
      return partFitsWhenMoved(footprint.onLayer, footprint.rect, rect, target) ? { rect } : null;
    }
    const center = { x: docPoint.x + shift.x, y: docPoint.y + shift.y };
    if (!spotHealDabRect({ center, width: document.width, height: document.height }, diameter)) return null;
    const rect = healDocumentRect(layer, footprint.rect, shift, document);
    return rect && { rect, documentShift: shift };
  };

  if (sourcePoint) {
    const from = sampleMerged ? docPoint : targetCenter;
    const to = sampleMerged ? sourcePoint : documentToSourcePoint(layer, sourcePoint);
    const shift = { x: to.x - from.x, y: to.y - from.y };
    const source = sourceAt(sampleMerged ? shift : { x: wholePixels(shift.x), y: wholePixels(shift.y) });
    return source ? { ...base, kind: 'sampled' as const, sourceRect: source.rect, documentShift: source.documentShift } : null;
  }

  // A photo shown smaller than it is puts more layer pixels under the brush than the search scores, so it scores a reduced copy.
  const reduction = Math.max(1, Math.ceil(Math.round(searchRadius) / SPOT_HEAL_AUTOMATIC_MAX_RADIUS));
  const plan = reduction <= MAX_SEARCH_REDUCTION ? spotHealAutomaticSearchPlan(searchRadius / reduction) : null;
  const size = sampleMerged ? document : target;
  const center = sampleMerged ? docPoint : targetCenter;
  const scored = plan && spotHealSearchRect({
    center: { x: center.x / reduction, y: center.y / reduction },
    width: Math.floor(size.width / reduction),
    height: Math.floor(size.height / reduction),
  }, plan, true);
  if (!plan || !scored) return null;
  const searchTarget = { x: center.x / reduction - scored.x, y: center.y / reduction - scored.y };
  return {
    ...base,
    kind: 'automatic' as const,
    searchRect: { x: scored.x * reduction, y: scored.y * reduction, w: scored.w * reduction, h: scored.h * reduction },
    plan,
    searchTarget,
    reduction,
    sourceFrom: (found: SpotHealSource) => (!spotHealSourceFits(found, searchRadius) ? null : sourceAt({
      x: (found.x - Math.round(searchTarget.x)) * reduction,
      y: (found.y - Math.round(searchTarget.y)) * reduction,
    })),
  };
}

/** Averages each `factor`-pixel square; a square with any see-through pixel is not solid, so the search passes it by. */
export function reduceHealSearch(pixels: ReadbackPixels, factor: number): ReadbackPixels {
  if (factor <= 1) return pixels;
  const width = Math.floor(pixels.width / factor);
  const height = Math.floor(pixels.height / factor);
  const data = new Uint8Array(width * height * 4);
  const area = factor * factor;
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    let r = 0;
    let g = 0;
    let b = 0;
    let alpha = 255;
    for (let row = 0; row < factor; row += 1) {
      let from = ((y * factor + row) * pixels.width + x * factor) * 4;
      for (let column = 0; column < factor; column += 1, from += 4) {
        r += pixels.data[from]!;
        g += pixels.data[from + 1]!;
        b += pixels.data[from + 2]!;
        alpha = Math.min(alpha, pixels.data[from + 3]!);
      }
    }
    const to = (y * width + x) * 4;
    data[to] = Math.round(r / area);
    data[to + 1] = Math.round(g / area);
    data[to + 2] = Math.round(b / area);
    data[to + 3] = alpha;
  }
  return { width, height, data };
}

/** Catmull-Rom weights: they keep the grain that a bilinear read would soften beside the untouched pixels. */
function cubicWeights(t: number, out: Float64Array): void {
  out[0] = ((-0.5 * t + 1) * t - 0.5) * t;
  out[1] = (1.5 * t - 2.5) * t * t + 1;
  out[2] = ((-1.5 * t + 2) * t + 0.5) * t;
  out[3] = (0.5 * t - 0.5) * t * t;
}

/** Document pixels (`pixels`, read at `from`) as the layer pixels of `rect` see them when moved by `shift`. */
export function documentPixelsOnLayer(
  layer: Layer,
  rect: PixelRegionRect,
  shift: Point,
  pixels: ReadbackPixels,
  from: PixelRegionRect,
): ReadbackPixels {
  const data = new Uint8Array(rect.w * rect.h * 4);
  const toDocument = prepareSourceToDocumentPoint(layer);
  const point = { x: 0, y: 0 };
  const across = new Float64Array(4);
  const down = new Float64Array(4);
  for (let y = 0; y < rect.h; y += 1) for (let x = 0; x < rect.w; x += 1) {
    if (!toDocument(rect.x + x + 0.5, rect.y + y + 0.5, point)) continue;
    const sampleX = point.x + shift.x - from.x - 0.5;
    const sampleY = point.y + shift.y - from.y - 0.5;
    const left = Math.floor(sampleX);
    const top = Math.floor(sampleY);
    cubicWeights(sampleX - left, across);
    cubicWeights(sampleY - top, down);
    let r = 0;
    let g = 0;
    let b = 0;
    let a = 0;
    for (let row = 0; row < 4; row += 1) {
      const line = Math.max(0, Math.min(pixels.height - 1, top - 1 + row)) * pixels.width;
      for (let column = 0; column < 4; column += 1) {
        const at = (line + Math.max(0, Math.min(pixels.width - 1, left - 1 + column))) * 4;
        const weight = across[column]! * down[row]! * pixels.data[at + 3]!;
        r += pixels.data[at]! * weight;
        g += pixels.data[at + 1]! * weight;
        b += pixels.data[at + 2]! * weight;
        a += weight;
      }
    }
    const alpha = Math.max(0, Math.min(255, Math.round(a)));
    if (alpha === 0) continue;
    const to = (y * rect.w + x) * 4;
    data[to] = Math.max(0, Math.min(255, Math.round(r / a)));
    data[to + 1] = Math.max(0, Math.min(255, Math.round(g / a)));
    data[to + 2] = Math.max(0, Math.min(255, Math.round(b / a)));
    data[to + 3] = alpha;
  }
  return { width: rect.w, height: rect.h, data };
}

/** How much of the repair each layer pixel takes: the brush is round, and the selection falls, where the person sees them. */
export function turnedHealCoverage(
  layer: Layer,
  rect: PixelRegionRect,
  docPoint: Point,
  brush: { readonly radius: number; readonly hard: number; readonly opacity: number },
  selection: Selection | null,
  spotAt?: (x: number, y: number) => number,
): Float32Array {
  const coverage = new Float32Array(rect.w * rect.h);
  const toDocument = prepareSourceToDocumentPoint(layer);
  const point = { x: 0, y: 0 };
  const edge = brush.radius * brush.hard;
  for (let y = 0; y < rect.h; y += 1) for (let x = 0; x < rect.w; x += 1) {
    if (!toDocument(rect.x + x + 0.5, rect.y + y + 0.5, point)) continue;
    const distance = Math.hypot(point.x - docPoint.x, point.y - docPoint.y);
    const round = distance >= brush.radius ? 0
      : distance <= edge || edge >= brush.radius ? 1 : (brush.radius - distance) / (brush.radius - edge);
    const falloff = round < 1 && spotAt ? Math.max(round, spotAt(x, y)) : round;
    if (falloff <= 0) continue;
    coverage[y * rect.w + x] = falloff * brush.opacity * selectionValue(selection, point.x, point.y);
  }
  return coverage;
}
