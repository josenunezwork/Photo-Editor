import { layerContentBounds, layerContentCorners } from '@/lib/layer/layerContentBounds';
import { layerContentMovedTo, layerContentPosition, layerContentSize, layerContentSizedTo } from '@/lib/layer/layerContentGeometry';
import { frameCenter, mappedAreaEffects, type LayerSetMap } from '@/lib/layer/layerSetTransform';
import { layerDocumentCorners, layerHasLockedAncestry, tryDocumentToSourcePoint, trySourceToDocumentPoint } from '@/lib/layer/layerTransform';
import { frameShapesOf, stretchedPath, type FrameShape } from '@/lib/vector/rectCorners';
import { growShapeLayer, strokeGrown, type ShapeLayerGrowth } from '@/lib/vector/shapeSourcePlan';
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
import { isSameUniformTextPlan, planUniformTextScale } from './textUniformScale';
import { canGrowVectorLayer } from './vectorTileChange';

/** How far outside its own layer a redrawn shape may measure before a side would be cut off. */
const FRAME_SLACK = 0.5;

/** How often a shape is put right in its new box: what a pointed corner paints hangs on how wide the shape is. */
const FIT_ROUNDS = 5;

function paintedBox(shape: VectorShape): RectShape {
  const hull = vectorPaintHull({ shapes: [shape] });
  const xs = hull.map(({ x }) => x), ys = hull.map(({ y }) => y);
  const x = Math.min(...xs), y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}

/**
 * The shape as `after` shows it, written as a larger or smaller path in the layer's frame as it was before. Drawing that
 * path gives clean edges where stretching the drawn pixels would not. What the Shape tool drew fills the new box and
 * keeps its line and its corners; any other drawing takes its line along, which stays as wide all round when it is pulled
 * one way. Null when the new shape would not fit the layer it is drawn in, or its line the new box. `room` tells what
 * that layer can be widened to for a shape, in its present pixels. With `wholeSides` a frame that lay on whole pixels
 * does so again, so that its line stays as sharp.
 */
export function shapeAtScale(before: Layer, after: Layer, room?: (content: VectorContent) => RectShape | null, wholeSides = false): VectorContent | null {
  if (!before.vector || before.quad || after.quad || before.hasMask || before.rotation !== after.rotation) return null;
  const scale = after.size.w / before.size.w;
  const down = after.size.h / before.size.h;
  if (!Number.isFinite(scale) || !(scale > 0) || !Number.isFinite(down) || !(down > 0) || (scale === 1 && down === 1)) return null;
  const even = Math.abs(down - scale) <= 1e-3 * scale;
  const frames = frameShapesOf(before.vector);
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
  const reframed = (shape: VectorShape, { box: { h, w }, inBox }: FrameShape, grown = 1): VectorShape | null => {
    const was = paintedBox(shape);
    const [from, to] = [{ x: was.x, y: was.y }, { x: was.x + was.w, y: was.y + was.h }].map((corner) => {
      const at = carried(corner);
      return at && settled(at, corner);
    });
    if (!from || !to) return null;
    const line = vectorStrokeReach(shape) * grown;
    let next = grown === 1 ? shape : { ...shape, stroke: strokeGrown(shape.stroke, grown) };
    let box = { x: from.x + line, y: from.y + line, w: to.x - from.x - 2 * line, h: to.y - from.y - 2 * line };
    for (let round = 0; round < FIT_ROUNDS; round += 1) {
      // A level line has no height for the new box to take away.
      if (!(box.w > 0 || w === 0) || !(box.h > 0 || h === 0)) return null;
      next = { ...next, path: inBox(box) };
      const now = paintedBox(next);
      const left = from.x - now.x, top = from.y - now.y, right = to.x - now.x - now.w, foot = to.y - now.y - now.h;
      if (Math.max(Math.abs(left), Math.abs(top), Math.abs(right), Math.abs(foot)) < 0.01) break;
      box = { x: box.x + left, y: box.y + top, w: box.w + right - left, h: box.h + foot - top };
    }
    return next;
  };
  const drawing = before.vector.shapes;
  const lined = (shape: VectorShape) => shape.stroke.enabled && shape.stroke.width > 0;
  const lone = !even && !frames && drawing.length === 1 && lined(drawing[0]!) ? stretchedPath(drawing[0]!.path) : null;
  // A line is as wide everywhere: pulled one way it grows by the middle of the two, and one that lies flat by the way
  // across it, so that a longer arrow is no thicker.
  const thicker = even ? scale : lone && lone.box.h < drawing[0]!.stroke.width ? down : lone && lone.box.w < drawing[0]!.stroke.width ? scale
    : Math.sqrt(scale * down);
  const shapes = drawing.map((shape, index) => {
    if (frames) return reframed(shape, frames[index]!);
    if (lone) return reframed(shape, lone, thicker);
    const next = path(shape.path);
    return next && { ...shape, path: next, stroke: even || lined(shape) ? strokeGrown(shape.stroke, thicker) : shape.stroke };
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

/**
 * A shape sized to what `after` shows, its layer staying where it is; null when it can only be stretched. Its pixels are
 * still to be drawn. `map` is what sized it as one of several, null for a shape on its own (as `redrawScaledShape` does it).
 */
export function shapeLayerAtScale(before: Layer, after: Layer, map: LayerSetMap | null, document: Document, bridge: LayerResourceBridge | null): { layer: Layer; growth: ShapeLayerGrowth | null } | null {
  const vector = shapeAtScale(before, after, (content) => widerLayer(before, content, document, bridge)?.rect ?? null, map !== null);
  // The areas of its adjustments belong to the picture, so they go with the shape.
  const own = vector && (map ? { ...before, effects: mappedAreaEffects(before, map, document) } : before);
  const growth = own && widerLayer(own, vector, document, bridge);
  return own && { layer: growth?.layer ?? { ...own, vector }, growth };
}

/** Draws a scaled shape again in one Undo step, optionally shifting its offset to `position` without expanding its texture. */
export function redrawScaledShape(before: Layer | null, after: Layer | null, label: string, position?: Point | null): boolean {
  const { document, resourceBridge: bridge } = useEditorStore.getState();
  const content = document && before && after && shapeAtScale(before, after, (next) => widerLayer(before, next, document, bridge)?.rect ?? null);
  if (!content || !document) return false;
  let offsetDelta: Point | undefined;
  if (position) {
    const withContent: Layer = { ...before, vector: content };
    const placed = layerContentMovedTo(layerContentMovedTo(withContent, 'x', position.x), 'y', position.y);
    const dx = placed.offset.x - before.offset.x;
    const dy = placed.offset.y - before.offset.y;
    if (Math.abs(dx) >= 1e-9 || Math.abs(dy) >= 1e-9) offsetDelta = { x: dx, y: dy };
  }
  useEditorStore.getState().updateVectorContent(before.id, content, label, offsetDelta ? { offsetDelta } : undefined);
  return useEditorStore.getState().document !== document;
}

type SharpScaleResult = 'applied' | 'unchanged' | 'fallback';

/** Shared sharp-scale path for Transform sizing and placement: keeps text, vector shapes, and photo frames crisp in one Undo step. */
function applySharpScale(layerId: string, size: Size, position: Point | null, label: string): SharpScaleResult {
  const store = useEditorStore.getState();
  const layer = findLayerById(store.document?.layers, layerId);
  if (!store.document || !layer || layerHasLockedAncestry(store.document, layer) || !(layer.text || layer.vector) || size.w < 1 || size.h < 1) {
    return 'fallback';
  }
  const current = layerContentSize(layer);
  if (Math.abs(current.w - size.w) < 1e-6 && Math.abs(current.h - size.h) < 1e-6) return 'fallback';
  const sized = layerContentSizedTo(layer, size);
  const next = position ? layerContentMovedTo(layerContentMovedTo(sized, 'x', position.x), 'y', position.y) : sized;
  if (next === layer) return 'fallback';
  if (isPlainPhotoFrame(layer) && store.resizePhotoFrame(layerId, layerContentBounds(next), label)) return 'applied';
  const text = detectUniformTextCornerScale(layer, layerDocumentCorners(layer) as Corners, layerDocumentCorners(next) as Corners);
  if (text && Math.abs(text.scale - 1) > 1e-6) {
    const rendered = Boolean(store.resourceBridge);
    const targetPosition = layerContentPosition(next);
    let chosenScale = text.scale;
    let chosenOffset = keepingTextPlace(layer, text, rendered, targetPosition);
    let chosenPlan = planUniformTextScale(layer, chosenScale, chosenOffset, rendered);
    if (chosenPlan) {
      let chosenWidth = layerContentSize({ ...layer, ...chosenPlan }).w;
      // Font sizes round to 0.1 px and ink bounds to whole pixels; one refinement pass lands closer to the asked width.
      if (Math.abs(chosenWidth - size.w) > 0.5 && chosenWidth > 0) {
        const refinedScale = chosenScale * (size.w / chosenWidth);
        const refinedOffset = keepingTextPlace(layer, { nextOffset: text.nextOffset, scale: refinedScale }, rendered, targetPosition);
        const refinedPlan = planUniformTextScale(layer, refinedScale, refinedOffset, rendered);
        if (refinedPlan) {
          const refinedWidth = layerContentSize({ ...layer, ...refinedPlan }).w;
          if (Math.abs(refinedWidth - size.w) < Math.abs(chosenWidth - size.w)) {
            chosenScale = refinedScale;
            chosenOffset = refinedOffset;
            chosenPlan = refinedPlan;
            chosenWidth = refinedWidth;
          }
        }
      }
      const beforePosition = layerContentPosition(layer);
      const samePlace = Math.abs(beforePosition.x - targetPosition.x) < 1e-6 && Math.abs(beforePosition.y - targetPosition.y) < 1e-6;
      if (isSameUniformTextPlan(layer, chosenPlan) || (samePlace && Math.abs(chosenWidth - size.w) >= Math.abs(current.w - size.w) - 1e-6)) {
        return 'unchanged';
      }
      if (store.scaleTextLayerUniformly(layerId, chosenScale, chosenOffset, undefined, label)) return 'applied';
    }
  }
  // Keep vector translation in layer.offset instead of baking the move into path coordinates, so moving across a large photo never expands sourceSize.
  return redrawScaledShape(layer, sized, label, position) ? 'applied' : 'fallback';
}

/** W, H and Scale in the Adjust panel, X and Y stay: words and shapes sized evenly are drawn again and stay sharp, as they do when a corner is dragged. */
export function sizeLayer(layerId: string, size: Size): void {
  if (applySharpScale(layerId, size, null, 'Resize layer') !== 'fallback') return;
  useEditorStore.getState().setLayerSize(layerId, size);
}

/** W, H and Scale in the Free Transform row: the middle of the layer stays where it is, turned or bent too. */
export function sizeLayerAroundMiddle(layerId: string, size: Size): void {
  const layer = findLayerById(useEditorStore.getState().document?.layers, layerId);
  if (!layer || !(size.w >= 1 && size.h >= 1)) return;
  const current = layerContentSize(layer);
  if (Math.abs(current.w - size.w) < 1e-6 && Math.abs(current.h - size.h) < 1e-6) return;
  const sized = layerContentSizedTo(layer, size);
  const position = layerContentPosition(sized), from = frameCenter(layerContentCorners(layer)), to = frameCenter(layerContentCorners(sized));
  placeLayer(layerId, { x: position.x + from.x - to.x, y: position.y + from.y - to.y }, size, 'Resize layer');
}

/** Places a layer at `(x, y)` and optionally scales it to `size` in one History step, using the same sharp-scale path as `sizeLayer`. */
export function placeLayer(layerId: string, position: Point, size?: Size, label = 'Place layer'): void {
  if (size && applySharpScale(layerId, size, position, label) !== 'fallback') return;
  useEditorStore.getState().setLayerPlacement(layerId, position, size, label);
}

/** Words set again are measured in whole pixels, which can move their edge by one: X and Y stay as the fields show them. */
function keepingTextPlace(layer: Layer, { nextOffset, scale }: { nextOffset: Point; scale: number }, rendered: boolean, target = layerContentPosition(layer)): Point {
  const plan = planUniformTextScale(layer, scale, nextOffset, rendered);
  if (!plan) return nextOffset;
  const to = layerContentPosition({ ...layer, ...plan });
  return { x: nextOffset.x + target.x - to.x, y: nextOffset.y + target.y - to.y };
}

type Corners = ReturnType<typeof layerContentCorners>;
