import { applyHomography } from '@/lib/homography';
import { layerQuadFromCorners, quadTransform } from '@/lib/layer/layerQuad';
import { layerToDocumentPoint, tryDocumentToSourcePoint } from '@/lib/layer/layerTransform';
import { layerUnitMap, rebaseAdjustmentAreas } from '@/model/AdjustmentArea';
import type { Document } from '@/model/Document';
import { layerSourceSize, type Layer } from '@/model/Layer';
import type { RectShape } from '@/model/Selection';

/** `layer` with its pixels cut or widened to `rect` (its own whole pixels), so that every pixel stays where it is on the canvas. */
export function layerOnPixelRect(layer: Layer, rect: RectShape): Layer {
  const source = layerSourceSize(layer);
  const scale = { x: layer.size.w / source.w, y: layer.size.h / source.h };
  const size = { w: rect.w * scale.x, h: rect.h * scale.y };
  const center = layerToDocumentPoint(layer, { x: (rect.x + rect.w / 2) * scale.x, y: (rect.y + rect.h / 2) * scale.y });
  const placed: Layer = { ...layer, size, sourceSize: { w: rect.w, h: rect.h }, offset: { x: center.x - size.w / 2, y: center.y - size.h / 2 } };
  placed.effects = rebaseAdjustmentAreas(layer.effects, layerUnitMap(layer, 0, 0), layerUnitMap(placed, 0, 0));
  return placed;
}

/** The same for a layer that may hang on four corners of its own; null when the new corners cannot be drawn. */
export function placedOnPixelRect(layer: Layer, rect: RectShape): Layer | null {
  if (!layer.quad) return layerOnPixelRect(layer, rect);
  const source = layerSourceSize(layer);
  const forward = quadTransform(layer)?.forward;
  if (!forward) return null;
  const scale = { x: layer.size.w / source.w, y: layer.size.h / source.h };
  const { x, y, w, h } = rect;
  const corners = [[x, y], [x + w, y], [x + w, y + h], [x, y + h]]
    .flatMap(([left, top]) => applyHomography(forward, { x: left! * scale.x, y: top! * scale.y }) ?? []);
  const quad = corners.length === 4 ? layerQuadFromCorners(corners) : null;
  if (!quad) return null;
  // The place under the corners goes along: it is what the layer falls back to when they are taken off.
  const placed: Layer = { ...layerOnPixelRect({ ...layer, quad: undefined }, rect), quad };
  placed.effects = rebaseAdjustmentAreas(layer.effects, layerUnitMap(layer, 0, 0), layerUnitMap(placed, 0, 0));
  return placed;
}

/** The canvas's box in the layer's own pixels, or null when it cannot be told. */
export function canvasInLayerPixels(layer: Layer, document: Pick<Document, 'width' | 'height'>): RectShape | null {
  const corners = [[0, 0], [document.width, 0], [0, document.height], [document.width, document.height]]
    .map(([x, y]) => tryDocumentToSourcePoint(layer, { x: x!, y: y! }));
  if (corners.some((corner) => corner === null)) return null;
  const xs = corners.map((corner) => corner!.x);
  const ys = corners.map((corner) => corner!.y);
  // Half a pixel of slack: a layer that fills the canvas is not widened for rounding.
  const x = Math.ceil(Math.min(...xs) - 0.5);
  const y = Math.ceil(Math.min(...ys) - 0.5);
  return { x, y, w: Math.floor(Math.max(...xs) + 0.5) - x, h: Math.floor(Math.max(...ys) + 0.5) - y };
}

export function unionRect(a: RectShape, b: RectShape): RectShape {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
}
