/**
 * A photo collage in another size: the same layout on the new canvas, with proportional spacing and each photo refitted
 * to its frame without stretching. Pure model geometry; returns null when the document is not a plain collage.
 */
import { layerHasVisibleAncestry } from '@/lib/layer/layerTransform';
import type { LayerSetMap } from '@/lib/layer/layerSetTransform';
import {
  isLayoutPart, isPlainPhotoFrame, layersInPhotoFrame, photoFrameBox, photoFrameRadius, photoFramesInOrder, photoInFrame, refitMap,
} from '@/lib/layer/photoFrame';
import {
  mostSpacing, photoLayoutCells, photoLayoutIn, photoLayoutLine, type PhotoLayoutId, type PhotoLayoutSpacing,
} from '@/lib/layer/photoLayouts';
import type { Document } from '@/model/Document';
import type { Layer } from '@/model/Layer';
import type { RectShape } from '@/model/Selection';
import type { Size } from '@/model/types';

import type { FrameSize } from './canvasFrame';
import type { AnotherSizePlan } from './sameInAnotherSize';

const sameBox = (a: RectShape, b: RectShape): boolean =>
  Math.abs(a.x - b.x) <= 1 && Math.abs(a.y - b.y) <= 1 && Math.abs(a.w - b.w) <= 1 && Math.abs(a.h - b.h) <= 1;

function boxMap(from: RectShape, to: RectShape): LayerSetMap | null {
  if (!(from.w > 0 && from.h > 0 && to.w > 0 && to.h > 0)) return null;
  const a = to.w / from.w, d = to.h / from.h;
  return { a, b: 0, c: 0, d, e: to.x - from.x * a, f: to.y - from.y * d };
}

/** At least this share of each cell's unspaced size must stay visible after spacing, so dense rows never collapse to slivers. */
const LEAST_CELL_SHARE = 0.25;

function cellsFit(id: PhotoLayoutId, canvas: Size, spacing: PhotoLayoutSpacing, base: readonly RectShape[]): RectShape[] | null {
  const cells = photoLayoutCells(id, canvas, spacing);
  const { gap, margin } = spacing;
  if (cells.length !== base.length) return null;
  for (let i = 0; i < cells.length; i += 1) {
    const cell = cells[i]!, full = base[i]!;
    if (cell.x < margin || cell.y < margin || cell.x + cell.w > canvas.w - margin || cell.y + cell.h > canvas.h - margin) return null;
    const minW = Math.max(1, Math.min(full.w, Math.floor(full.w * LEAST_CELL_SHARE)));
    const minH = Math.max(1, Math.min(full.h, Math.floor(full.h * LEAST_CELL_SHARE)));
    if (cell.w < minW || cell.h < minH) return null;
    for (let j = i + 1; j < cells.length; j += 1) {
      const other = cells[j]!;
      if (cell.x < other.x + other.w && other.x < cell.x + cell.w && cell.y < other.y + other.h && other.y < cell.y + cell.h) return null;
      if (gap > 0) {
        const beside = Math.max(cell.x, other.x) - Math.min(cell.x + cell.w, other.x + other.w);
        const below = Math.max(cell.y, other.y) - Math.min(cell.y + cell.h, other.y + other.h);
        if ((beside >= 0 && below < 0 && beside < gap) || (below >= 0 && beside < 0 && below < gap)) return null;
      }
    }
  }
  return cells;
}

/** Scales spacing down proportionally when a dense layout's splits would run out of room on a shorter target shape. */
function fittedCells(id: PhotoLayoutId, canvas: Size, want: PhotoLayoutSpacing, minGap: number): RectShape[] | null {
  const base = photoLayoutCells(id, canvas, { gap: 0, margin: 0 });
  const direct = cellsFit(id, canvas, want, base);
  if (direct) return direct;
  let best = cellsFit(id, canvas, { gap: minGap, margin: 0 }, base);
  if (!best) return null;
  const steps = Math.max(want.gap, want.margin);
  for (let lo = 0, hi = steps - 1; lo < hi;) {
    const mid = Math.ceil((lo + hi) / 2);
    const candidate = { gap: Math.max(minGap, Math.round(want.gap * mid / steps)), margin: Math.round(want.margin * mid / steps) };
    const cells = cellsFit(id, canvas, candidate, base);
    if (cells) { best = cells; lo = mid; }
    else hi = mid - 1;
  }
  return best;
}

/** Maps every layer of a plain photo collage onto `target` using the same layout, or null if it is not one. */
export function planCollage(document: Document, target: FrameSize): AnotherSizePlan | null {
  const oldShort = Math.min(document.width, document.height), newShort = Math.min(target.width, target.height);
  if (!(oldShort > 0 && newShort > 0)) return null;
  const found = photoLayoutIn(document);
  if (!found?.id) return null;

  const frames = photoFramesInOrder(document);
  // Require plain rectangular frames: circles and edited shapes would turn oval under uneven scaling.
  if (!frames.every((frame) => isPlainPhotoFrame(frame) && photoFrameRadius(frame) !== null)) return null;
  const frameSet = new Set(frames);
  const inside = new Map<Layer, Layer[]>();
  const insideSet = new Set<Layer>();
  for (const frame of frames) {
    const own = layersInPhotoFrame(document.layers, frame);
    inside.set(frame, own);
    for (const layer of own) insideSet.add(layer);
  }
  const isPart = (layer: Layer) => isLayoutPart(layer, 'background') || isLayoutPart(layer, 'line');
  if (document.layers.some((layer) => layer.type === 'raster' && layerHasVisibleAncestry(document, layer)
    && !frameSet.has(layer) && !insideSet.has(layer) && !isPart(layer))) return null;

  const ratio = newShort / oldShort;
  const oldCanvas = { w: document.width, h: document.height }, newCanvas = { w: target.width, h: target.height };
  const lineLayers = document.layers.filter((layer) => isLayoutPart(layer, 'line'));
  const minGap = lineLayers.length > 0 && found.gap > 0 ? 1 : 0;
  // Keep a visible divider at least 1 px wide in tiny previews, and within `mostSpacing` so `photoLayoutIn` still reads the layout back.
  const want = {
    gap: Math.min(mostSpacing(newCanvas), Math.max(minGap, Math.round(found.gap * ratio))),
    margin: Math.round(found.margin * ratio),
  };
  const before = photoLayoutCells(found.id, oldCanvas, found);
  const after = fittedCells(found.id, newCanvas, want, minGap);
  if (!after) return null;

  const maps = new Map<string, LayerSetMap>();
  const taken = new Set<number>();
  for (const frame of frames) {
    const from = photoFrameBox(frame);
    const index = before.findIndex((cell, at) => !taken.has(at) && sameBox(from, cell));
    const to = index >= 0 ? after[index] : undefined;
    const frameMap = to ? boxMap(from, to) : null;
    if (!to || !frameMap) return null;
    taken.add(index);
    maps.set(frame.id, frameMap);
    const photo = photoInFrame(document.layers, frame);
    const contentMap = photo ? refitMap(photo, from, to) : frameMap;
    for (const layer of inside.get(frame)!) maps.set(layer.id, contentMap);
  }

  if (lineLayers.length > 0) {
    const beforeLine = photoLayoutLine(found.id, before), afterLine = photoLayoutLine(found.id, after);
    const lineMap = beforeLine && afterLine ? boxMap(beforeLine, afterLine) : null;
    if (!lineMap) return null;
    for (const layer of lineLayers) maps.set(layer.id, lineMap);
  }

  const stretched: LayerSetMap = { a: target.width / document.width, b: 0, c: 0, d: target.height / document.height, e: 0, f: 0 };
  for (const layer of document.layers) {
    if (!maps.has(layer.id)) maps.set(layer.id, stretched);
  }
  const background = document.layers.find((layer) => isLayoutPart(layer, 'background') && layerHasVisibleAncestry(document, layer));
  return { maps, ground: new Set(background ? [background.id] : []), front: new Set(), bare: false, needsFill: false };
}
