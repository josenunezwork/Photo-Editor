import { admitDocumentByteGrowth } from '@/lib/document/documentByteAdmission';
import { layerToDocumentPoint, tryDocumentToSourcePoint } from '@/lib/layer/layerTransform';
import { layerUnitMap, rebaseAdjustmentAreas } from '@/model/AdjustmentArea';
import { updateLayer, type Document } from '@/model/Document';
import { layerSourceSize, type Layer } from '@/model/Layer';
import type { RectShape } from '@/model/Selection';

// A placed picture has only its own pixels, so a selection dragged out of it needs a wider layer to land in.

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

/** The canvas's box in the layer's own pixels, or null when it cannot be told. */
function canvasInLayerPixels(layer: Layer, document: Document): RectShape | null {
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

export type LayerRoom =
  /** The layer already reaches every edge of the canvas. */
  | 'covers'
  /** There is no room to give: a softened mask that was moved on its own, or a layer that would grow past what the photo or the graphics card holds. */
  | 'refused'
  | { readonly rect: RectShape; readonly layer: Layer; readonly document: Document };

/** The layer widened to the whole canvas while its pixels are dragged. `rect` is in its present pixels and holds all of them. */
export function layerRoomForMove(document: Document, layer: Layer, maxTextureSize: number): LayerRoom {
  const source = layerSourceSize(layer);
  const own: RectShape = { x: 0, y: 0, w: source.w, h: source.h };
  const canvas = canvasInLayerPixels(layer, document);
  if (!canvas) return 'refused';
  const rect = unionRect(own, canvas);
  if (rect.w === own.w && rect.h === own.h) return 'covers';
  const widened = widenedLayer(document, layer, layer, rect, maxTextureSize);
  return widened ? { rect, layer: widened, document: updateLayer(document, layer.id, () => widened) } : 'refused';
}

/** `held` on `rect`, or null when the photo or the graphics card has no room for it. `document` holds the layer as `layer`. */
export function widenedLayer(document: Document, layer: Layer, held: Layer, rect: RectShape, maxTextureSize: number): Layer | null {
  const own = layerSourceSize(layer);
  const { offset, feather } = layer.maskProperties ?? {};
  // Its soft edge stops at the end of the mask itself, and a longer mask would move that end.
  const softMovedMask = layer.hasMask && Boolean(feather) && Boolean(offset?.x || offset?.y);
  if (softMovedMask || rect.w > maxTextureSize || rect.h > maxTextureSize
    || rect.w * rect.h > 4 * Math.max(document.width * document.height, own.w * own.h)) return null;
  const widened = layerOnPixelRect(held, rect);
  return admitDocumentByteGrowth({
    beforeDocument: document, afterDocument: updateLayer(document, layer.id, () => widened), historyBytes: 0,
  }).admitted ? widened : null;
}
