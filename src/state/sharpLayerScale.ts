import { layerContentBounds, type layerContentCorners } from '@/lib/layer/layerContentBounds';
import { layerContentPosition, layerContentSizedTo } from '@/lib/layer/layerContentGeometry';
import { mappedAreaEffects, type LayerSetMap } from '@/lib/layer/layerSetTransform';
import { layerDocumentCorners, layerHasLockedAncestry, tryDocumentToSourcePoint, trySourceToDocumentPoint } from '@/lib/layer/layerTransform';
import { frameShapesOf, type FrameShape } from '@/lib/vector/rectCorners';
import { growShapeLayer, type ShapeLayerGrowth } from '@/lib/vector/shapeSourcePlan';
import { vectorPaintHull, vectorStrokeReach } from '@/lib/vector/vectorPaintHull';
import type { Document } from '@/model/Document';
import { findLayerById, layerSourceSize, type Layer } from '@/model/Layer';
import type { RectShape } from '@/model/Selection';
import type { Point, Size } from '@/model/types';
import type { VectorContent, VectorPath, VectorShape } from '@/model/VectorContent';

import { useEditorStore } from './editorStore';
import type { LayerResourceBridge } from './layerResourceBridge';
import { isPlainPhotoFrame } from './slices/photoFrameSlice';
import { detectUniformTextCornerScale } from './textStateHelpers';
import { planUniformTextScale } from './textUniformScale';
import { canGrowVectorLayer } from './vectorTileChange';

/** How far outside its own layer a redrawn shape may measure before a side would be cut off. */
const FRAME_SLACK = 0.5;

/**
 * The shape as `after` shows it, written as a larger or smaller path in the layer's frame as it was before. Drawing that
 * path gives clean edges where stretching the drawn pixels would not. A rectangle or an ellipse fills the new box and
 * keeps its line and its corners; any other shape takes its outline along. Null when such an outline is stretched one way
 * (it has one width), or when the new shape would not fit the layer it is drawn in. `room` tells what that layer can be
 * widened to for a shape, in its present pixels. With `wholeSides` a frame that lay on whole pixels does so again, so
 * that its line stays as sharp.
 */
export function shapeAtScale(before: Layer, after: Layer, room?: (content: VectorContent) => RectShape | null, wholeSides = false): VectorContent | null {
  if (!before.vector || before.quad || after.quad || before.hasMask || before.rotation !== after.rotation) return null;
  const scale = after.size.w / before.size.w;
  const down = after.size.h / before.size.h;
  if (!Number.isFinite(scale) || !(scale > 0) || !Number.isFinite(down) || !(down > 0) || (scale === 1 && down === 1)) return null;
  const even = Math.abs(down - scale) <= 1e-3 * scale;
  const frames = frameShapesOf(before.vector);
  if (!even && !frames && before.vector.shapes.some(({ stroke }) => stroke.enabled && stroke.width > 0)) return null;
  const carried = (point: Point): Point | null => {
    const landed = trySourceToDocumentPoint(after, point);
    return landed && tryDocumentToSourcePoint(before, landed);
  };
  const path = ({ subpaths }: VectorPath): VectorPath | null => {
    const next = subpaths.map((subpath) => ({ ...subpath, anchors: subpath.anchors.map((anchor) => {
      const at = carried(anchor);
      return at && {
        ...anchor, ...at,
        ...(anchor.hIn ? { hIn: carried(anchor.hIn) } : {}),
        ...(anchor.hOut ? { hOut: carried(anchor.hOut) } : {}),
      };
    }) }));
    return next.every(({ anchors }) => anchors.every(Boolean)) ? { subpaths: next as VectorPath['subpaths'] } : null;
  };
  const own = layerSourceSize(before);
  const pixelForPixel = wholeSides && before.rotation === 0 && own.w === before.size.w && own.h === before.size.h
    && Number.isInteger(before.offset.x) && Number.isInteger(before.offset.y);
  const settled = (now: Point, was: Point): Point => {
    const side = (to: number, from: number) => (pixelForPixel && Math.abs(from - Math.round(from)) < 1e-6 ? Math.round(to) : to);
    return { x: side(now.x, was.x), y: side(now.y, was.y) };
  };
  /** The new box is the one its line reaches to, so the line lies as far inside it as before. */
  const reframed = (shape: VectorShape, { box: { h, w, x, y }, inBox }: FrameShape): VectorShape | null => {
    const line = vectorStrokeReach(shape);
    const outer = [{ x: x - line, y: y - line }, { x: x + w + line, y: y + h + line }].map((corner) => {
      const at = carried(corner);
      return at && settled(at, corner);
    });
    const [from, to] = outer;
    if (!from || !to) return null;
    const box = { x: from.x + line, y: from.y + line, w: to.x - from.x - 2 * line, h: to.y - from.y - 2 * line };
    return box.w > 0 && box.h > 0 ? { ...shape, path: inBox(box) } : null;
  };
  const shapes = before.vector.shapes.map((shape, index) => {
    if (frames) return reframed(shape, frames[index]!);
    const next = path(shape.path);
    const { stroke } = shape;
    return next && { ...shape, path: next, stroke: !even ? stroke : {
      ...stroke, width: stroke.width * scale,
      ...(stroke.dash ? { dash: { pattern: stroke.dash.pattern.map((step) => step * scale), offset: stroke.dash.offset * scale } } : {}),
    } };
  });
  if (!shapes.every((shape) => shape !== null)) return null;
  const content = { ...before.vector, shapes };
  const box = room?.(content) ?? { x: 0, y: 0, ...layerSourceSize(before) };
  const fits = vectorPaintHull(content).every(({ x, y }) => x >= box.x - FRAME_SLACK && y >= box.y - FRAME_SLACK
    && x <= box.x + box.w + FRAME_SLACK && y <= box.y + box.h + FRAME_SLACK);
  return fits ? content : null;
}

/** The wider layer a shape needs in place of its own; null while it has room, or where the canvas cannot widen one. */
const widerLayer = (layer: Layer, content: VectorContent, document: Document, bridge: LayerResourceBridge | null): ShapeLayerGrowth | null => (
  !bridge || canGrowVectorLayer(bridge) ? growShapeLayer(layer, content, document, bridge?.maxTextureSize ?? Infinity) : null);

/** A shape sized by `map` to what `after` shows, its layer staying where it is; null when it can only be stretched. Its pixels are still to be drawn. */
export function shapeLayerAtScale(before: Layer, after: Layer, map: LayerSetMap, document: Document, bridge: LayerResourceBridge | null): { layer: Layer; growth: ShapeLayerGrowth | null } | null {
  const vector = shapeAtScale(before, after, (content) => widerLayer(before, content, document, bridge)?.rect ?? null, true);
  // The areas of its adjustments belong to the picture, so they go with the shape.
  const own = vector && { ...before, effects: mappedAreaEffects(before, map, document) };
  const growth = own && widerLayer(own, vector, document, bridge);
  return own && { layer: growth?.layer ?? { ...own, vector }, growth };
}

/** Draws a scaled shape again in one Undo step. False when it can only be stretched, and nothing was changed. */
export function redrawScaledShape(before: Layer | null, after: Layer | null, label: string): boolean {
  const { document, resourceBridge: bridge } = useEditorStore.getState();
  const content = document && before && after && shapeAtScale(before, after, (next) => widerLayer(before, next, document, bridge)?.rect ?? null);
  if (!content || !document) return false;
  useEditorStore.getState().updateVectorContent(before.id, content, label);
  return useEditorStore.getState().document !== document;
}

/** The W, H and Scale fields: words and shapes sized evenly are drawn again and stay sharp, as they do when a corner is dragged. */
export function sizeLayer(layerId: string, size: Size): void {
  const store = useEditorStore.getState();
  const layer = findLayerById(store.document?.layers, layerId);
  if (store.document && layer && !layerHasLockedAncestry(store.document, layer) && (layer.text || layer.vector) && size.w >= 1 && size.h >= 1) {
    const next = layerContentSizedTo(layer, size);
    if (isPlainPhotoFrame(layer) && store.resizePhotoFrame(layerId, layerContentBounds(next), 'Resize layer')) return;
    const text = next === layer ? null : detectUniformTextCornerScale(layer, layerDocumentCorners(layer) as Corners, layerDocumentCorners(next) as Corners);
    if (text && Math.abs(text.scale - 1) > 1e-6 && store.scaleTextLayerUniformly(layerId, text.scale,
      keepingTextPlace(layer, store.document.layers, text, Boolean(store.resourceBridge)))) return;
    if (redrawScaledShape(layer, next, 'Resize layer')) return;
  }
  store.setLayerSize(layerId, size);
}

/** Words set again are measured in whole pixels, which can move their edge by one: X and Y stay as the fields show them. */
function keepingTextPlace(layer: Layer, layers: readonly Layer[], { nextOffset, scale }: { nextOffset: Point; scale: number }, rendered: boolean): Point {
  const plan = planUniformTextScale(layer, layers, scale, nextOffset, rendered);
  if (!plan) return nextOffset;
  const from = layerContentPosition(layer), to = layerContentPosition({ ...layer, ...plan });
  return { x: nextOffset.x + from.x - to.x, y: nextOffset.y + from.y - to.y };
}

type Corners = ReturnType<typeof layerContentCorners>;
