/**
 * Pure canvas gesture geometry — the magnetic-lasso joins, the hit tests behind
 * a press, the Move tool's targets and offsets, the crop aspect presets and the
 * guide lookups. Extracted from `useCanvasInteraction.ts` under ADR 0068 §4.4
 * (module scope only; SHAPE2 lane B, 2026-09-16).
 *
 * Every function here is a total function of a document, a point and the tool
 * options — no React, no store, no gesture closure — which is what lets a tool
 * lane change a hit test or a snap radius and prove it with a direct test. This
 * module must never import `useCanvasInteraction.ts`: a leaf that imports its
 * coordinator is a boot-time cycle.
 */
import { layerClearlyVisibleAt, layerContentBounds, layerContentCorners, layerHasPaint, layerShowsAt, paintContainsDocumentPoint, shapeContainsDocumentPoint, unionBox, type ContentBox } from '@/lib/layer/layerContentBounds';
import { translateLayerQuad } from '@/lib/layer/layerQuad';
import { layerWithMappedAreas, translationMap } from '@/lib/layer/layerSetTransform';
import { photoFrameHolding, withPhotoFrames } from '@/lib/layer/photoFrame';
import { layerSnapLines, type SnapLine } from '@/lib/layer/layerSnapLines';
import {
  documentToSourcePoint,
  layerContainsDocumentPoint,
  layerHasLockedAncestry,
  layerHasVisibleAncestry,
  layerMoveCarriesLock,
  nearestLayerGroup,
} from '@/lib/layer/layerTransform';
import { guideSnapTargets, type GuideSnapTarget } from '@/lib/shell/guideSnap';
import { DEFAULT_GUIDE_SNAP_THRESHOLD_PX, type GuideRect } from '@/lib/shell/guides';
import { getLayerAndDescendantIds, replaceLayers, type Document as EditorDocument } from '@/model/Document';
import type { MarqueeAspectRatioPreset } from '@/model/EditorValueTypes';
import type { Guide, GuideOrientation } from '@/model/Guide';
import { activeLayerOf, layerSourceSize, type Layer } from '@/model/Layer';
import { shapeWithWords } from '@/model/shapeWithWords';
import { createSelectionFromNormalizedMask, type PointShape, type RectShape, type Selection } from '@/model/Selection';
import type { LocalPoint } from '@/ui/canvas/geometry/rectTransform';
import { textSourceInkBounds } from '@/ui/canvas/inlineTextDraftBounds';
import { selectionValue } from '@/ui/canvas/pixelOps/coverage';

/** Click radius (document px) that closes a magnetic-lasso boundary on its first anchor. */
const MAGNETIC_CLOSE_RADIUS = 4;
export function magneticSegmentEndsClose(a: PointShape | undefined, b: PointShape | undefined): boolean {
  return Boolean(a && b && Math.hypot(a.x - b.x, a.y - b.y) <= MAGNETIC_CLOSE_RADIUS);
}
/**
 * Close target on a Polygon or Magnetic Lasso's first vertex: 8 screen px at
 * any zoom, never under 4 document px. The overlay highlight uses the same rule.
 */
export function lassoStartVertexClose(first: PointShape | undefined, point: PointShape | undefined, zoom: number): boolean {
  return Boolean(first && point
    && Math.hypot(point.x - first.x, point.y - first.y) <= Math.max(MAGNETIC_CLOSE_RADIUS, 8 / Math.max(0.01, zoom)));
}
/**
 * The Gradient's Shift snap: the end turned to the nearest 45° step about the
 * start, at the same length. A zero-length drag stays as it is.
 */
export function snapAngleEndpoint(start: LocalPoint, end: LocalPoint, snap: boolean): LocalPoint {
  const length = Math.hypot(end.x - start.x, end.y - start.y);
  if (!snap || length === 0) return end;
  const step = Math.PI / 4;
  const angle = Math.round(Math.atan2(end.y - start.y, end.x - start.x) / step) * step;
  // Axis steps land exactly on the axis, without cos/sin rounding residue.
  const round = (value: number) => Math.abs(value) < 1e-9 ? 0 : value;
  return { x: start.x + round(Math.cos(angle)) * length, y: start.y + round(Math.sin(angle)) * length };
}
/** Where a Shift-held stroke locked, and the axis it runs along once it has travelled far enough to tell. */
export interface StrokeAxisLock {
  readonly origin: LocalPoint;
  axis: 'x' | 'y' | null;
}
/** Screen px a Shift-held stroke travels before it picks its axis. */
const STROKE_AXIS_TRAVEL_PX = 3;
/**
 * Shift during a stroke keeps it horizontal or vertical, whichever way it first
 * travels from `from()`, the point where Shift took hold. Until it has travelled
 * far enough to tell, it stays on that point. Letting go of Shift frees it.
 */
export function strokeAxisPoint(
  session: { axisLock?: StrokeAxisLock | null },
  point: LocalPoint,
  held: boolean,
  zoom: number,
  from: () => LocalPoint,
): LocalPoint {
  if (!held) {
    session.axisLock = null;
    return point;
  }
  const lock = session.axisLock ??= { origin: from(), axis: null };
  const dx = Math.abs(point.x - lock.origin.x);
  const dy = Math.abs(point.y - lock.origin.y);
  if (!lock.axis && Math.hypot(dx, dy) * zoom >= STROKE_AXIS_TRAVEL_PX) lock.axis = dx >= dy ? 'x' : 'y';
  if (!lock.axis) return lock.origin;
  return lock.axis === 'x' ? { x: point.x, y: lock.origin.y } : { x: lock.origin.x, y: point.y };
}
/** Drops the duplicate joint vertices where consecutive traced segments meet. */
export function joinMagneticSegments(segments: readonly PointShape[][]): PointShape[] {
  const joined: PointShape[] = [];

  for (const segment of segments) {
    for (const point of segment) {
      const previous = joined[joined.length - 1];

      if (previous && previous.x === point.x && previous.y === point.y) {
        continue;
      }

      joined.push(point);
    }
  }

  return joined;
}
function textLayerContainsDocumentPoint(layer: Layer, point: LocalPoint): boolean {
  if (!layer.text || !layerContainsDocumentPoint(layer, point)) return false;
  const localPoint = documentToSourcePoint(layer, point);
  // Bounded text is an editable box, not merely its currently painted glyph
  // alpha. A user must be able to enter an empty line or whitespace inside the
  // declared box without hunting for an ink pixel. Legacy point text retains
  // the narrower painted-bounds hit target below.
  if (layer.text.boxWidth && layer.text.boxHeight
    && localPoint.x >= layer.text.x
    && localPoint.y >= layer.text.y
    && localPoint.x <= layer.text.x + layer.text.boxWidth
    && localPoint.y <= layer.text.y + layer.text.boxHeight) return true;
  // Measured, not rendered: a hover asks this on every move, and rendering the
  // words into a document-sized mask would stall a large photo.
  const bounds = textSourceInkBounds(layer.text, layerSourceSize(layer));
  const padding = Math.max(4, layer.text.fontSize * 0.15);
  return Boolean(
    bounds
    && localPoint.x >= bounds.x - padding
    && localPoint.y >= bounds.y - padding
    && localPoint.x <= bounds.x + bounds.w + padding
    && localPoint.y <= bounds.y + bounds.h + padding,
  );
}
/** Screen px a press may miss a thin line of paint by. */
const PAINT_GRAB_PX = 4;
/**
 * The layers that show something under the point, topmost first. Each is found only when asked for: telling clear
 * pixels from paint reads them, and a hover needs no more than the first few.
 */
function* layersUnderPoint(document: EditorDocument, point: LocalPoint, zoom: number, wanted?: (layer: Layer) => boolean): Generator<Layer> {
  const grab = PAINT_GRAB_PX / Math.max(0.01, zoom);
  for (let index = document.layers.length - 1; index >= 0; index -= 1) {
    const layer = document.layers[index];
    if (
      !layer
      || layer.type !== 'raster'
      || (wanted && !wanted(layer))
      || !layerHasVisibleAncestry(document, layer)
      || !layerContainsDocumentPoint(layer, point)
      || (layer.text && !textLayerContainsDocumentPoint(layer, point))
      || (layer.vector && !shapeContainsDocumentPoint(layer, point))
      || (!layer.text && !layer.vector && !paintContainsDocumentPoint(layer, point, grab))
      || !layerShowsAt(document.layers, layer, point, grab)
    ) continue;
    yield layer;
  }
}
export function layersAtDocumentPoint(document: EditorDocument, point: LocalPoint, zoom = 1): Layer[] {
  return [...layersUnderPoint(document, point, zoom)];
}
function firstLayerAt(document: EditorDocument, point: LocalPoint, wanted: (layer: Layer) => boolean): Layer | null {
  for (const layer of layersUnderPoint(document, point, 1, wanted)) return layer;
  return null;
}
export function textLayerAtDocumentPoint(document: EditorDocument, point: LocalPoint): Layer | null {
  return firstLayerAt(document, point, (layer) => Boolean(layer.text) && !layerHasLockedAncestry(document, layer));
}
/**
 * The mirror of `textLayerAtDocumentPoint`: the text layer a press landed on
 * that no edit can open, for its own lock or a parent group's. It is consulted only when the editable lookup found
 * nothing, so a locked headline over an editable caption still opens the
 * caption exactly as before.
 */
export function lockedTextLayerAtDocumentPoint(document: EditorDocument, point: LocalPoint): Layer | null {
  return firstLayerAt(document, point, (layer) => Boolean(layer.text) && layerHasLockedAncestry(document, layer));
}
/** The words of the shape under `point`, which a double-click anywhere on that shape opens. */
export function wordsOfShapeAt(document: EditorDocument, point: LocalPoint): Layer | null {
  const top = firstLayerAt(document, point, () => true);
  const words = top && shapeWithWords(document, top)?.text;
  return words && !layerHasLockedAncestry(document, words) ? words : null;
}
/** An editable QR or barcode vector layer under `point` (matches anywhere inside its code box, including quiet gaps and logos). */
export function codeLayerAtDocumentPoint(document: EditorDocument, point: LocalPoint): Layer | null {
  for (let index = document.layers.length - 1; index >= 0; index -= 1) {
    const layer = document.layers[index];
    if (!layer || !layer.vector?.code || !layerHasVisibleAncestry(document, layer) || layerHasLockedAncestry(document, layer)) continue;
    const b = layerContentBounds(layer);
    if (point.x >= b.x && point.x <= b.x + b.w && point.y >= b.y && point.y <= b.y + b.h) return layer;
  }
  return null;
}
export function lockedCodeLayerAtDocumentPoint(document: EditorDocument, point: LocalPoint): Layer | null {
  for (let index = document.layers.length - 1; index >= 0; index -= 1) {
    const layer = document.layers[index];
    if (!layer || !layer.vector?.code || !layerHasVisibleAncestry(document, layer) || !layerHasLockedAncestry(document, layer)) continue;
    const b = layerContentBounds(layer);
    if (point.x >= b.x && point.x <= b.x + b.w && point.y >= b.y && point.y <= b.y + b.h) return layer;
  }
  return null;
}
/** Over nothing at all the picked layer stays picked, and a drag there moves it, as long as there is something to see move. */
function pickedLayerOverNothing(document: EditorDocument, point: LocalPoint): Layer | null {
  const picked = activeLayerOf(document);
  const onCanvas = point.x >= 0 && point.y >= 0 && point.x < document.width && point.y < document.height;
  return onCanvas && picked && picked.type !== 'adjustment' && layerHasVisibleAncestry(document, picked) && !layerMoveCarriesLock(document, picked)
    && (picked.type === 'group' || picked.text || picked.vector || layerHasPaint(picked)) ? picked : null;
}
/** What Auto-select picks up for the unlocked layer it reached. */
function autoSelectTarget(document: EditorDocument, reached: Layer | null, mode: 'layer' | 'group', isPicked: (layer: Layer) => boolean): Layer | null {
  if (!reached) return null;
  if (mode === 'group') return nearestLayerGroup(document, reached) ?? reached;
  // A shape with its words moves as one thing; either half still moves alone once it is picked in the Layers panel.
  const whole = isPicked(reached) ? null : shapeWithWords(document, reached);
  return whole ? whole.group : reached;
}
/**
 * What a Move press lands on. A locked layer on top stops the press where it is clearly visible, so a drag on locked
 * text never carries off the photo under it, and a drag through the clear middle of a locked frame moves that photo.
 * The one layer still reached through a visible one is one already picked in the Layers panel.
 */
export function movePressAt(
  document: EditorDocument,
  point: LocalPoint,
  mode: 'off' | 'layer' | 'group',
  selectedLayerIds: readonly string[],
  zoom = 1,
): { readonly target: Layer | null; readonly lockedOnTop: Layer | null } {
  if (mode === 'off') return { target: activeLayerOf(document), lockedOnTop: null };
  // A hover asks this on every move, so nothing under the first unlocked layer is looked at.
  const locked: Layer[] = [];
  let reached: Layer | null = null;
  for (const layer of layersUnderPoint(document, point, zoom)) {
    // One inside a locked group is as locked as the group.
    if (!layerHasLockedAncestry(document, layer)) { reached = layer; break; }
    locked.push(layer);
  }
  const picked = (layer: Layer | null | undefined) => Boolean(layer)
    && (layer!.id === document.activeLayerId || selectedLayerIds.includes(layer!.id));
  const target = autoSelectTarget(document, reached, mode, picked);
  if (locked.length === 0) return { target: target ?? pickedLayerOverNothing(document, point), lockedOnTop: null };
  if (picked(target) || picked(reached)) return { target, lockedOnTop: null };
  const lockedOnTop = locked.find((layer) => layerClearlyVisibleAt(document.layers, layer, point)) ?? null;
  return { target: lockedOnTop ? null : target, lockedOnTop };
}
/**
 * The layers a Move press or nudge carries along with `target`: the whole
 * layer selection when it holds two or more layers and `target` is one of
 * them, otherwise none (the target moves alone). Mask editing never passes a
 * selection, so an unlinked mask still moves by itself.
 */
export function moveSelectionIds(target: Layer, selectedLayerIds: readonly string[] | undefined): readonly string[] | undefined {
  return selectedLayerIds && selectedLayerIds.length > 1 && selectedLayerIds.includes(target.id) ? selectedLayerIds : undefined;
}
/**
 * The photo under everything, when it fills the canvas and something that can be moved lies on it. A drag that finds it
 * unpicked leaves it in place: such a drag has mostly missed a mark, and what hides a part of the photo would stay behind.
 */
export function photoUnderTheRest(document: EditorDocument, layer: Layer): boolean {
  if (layer.type !== 'raster' || layer.text || layer.vector) return false;
  const shown = document.layers.filter((other) => layerHasVisibleAncestry(document, other) && (other.type === 'raster' || other.hasMask));
  const box = layerContentBounds(layer);
  return shown.find(({ type }) => type === 'raster')?.id === layer.id
    && shown.some((other) => other.id !== layer.id && !layerHasLockedAncestry(document, other))
    && box.x <= 1 && box.y <= 1 && box.x + box.w >= document.width - 1 && box.y + box.h >= document.height - 1;
}
/** The one a click means when several layers are picked, found as if none were. A drag from there still moves them all. */
export function clickedOneOfSeveral(
  document: EditorDocument,
  point: LocalPoint,
  mode: 'off' | 'layer' | 'group',
  selectedLayerIds: readonly string[],
  zoom: number,
): Layer | null {
  return selectedLayerIds.length > 1 ? movePressAt({ ...document, activeLayerId: null }, point, mode, [], zoom).target : null;
}
/** Whether a move carries only this layer's mask: the mask is being edited, and is not linked to its layer. */
function movesMaskAlone(target: Layer, maskTargetId: string | undefined): boolean {
  return target.id === maskTargetId && target.hasMask && !target.maskLinked;
}
export function moveTargetOffsets(
  document: EditorDocument,
  target: Layer,
  maskTargetId?: string,
  selectedLayerIds?: readonly string[],
): Record<string, LocalPoint> {
  if (movesMaskAlone(target, maskTargetId)) {
    return layerHasLockedAncestry(document, target) ? {} : { [target.id]: { ...target.offset } };
  }
  const roots = withPhotoFrames(document.layers, moveSelectionIds(target, selectedLayerIds) ?? [target.id]);
  // A move that would carry a locked layer carries nothing, so it is refused
  // whole: never a partial move, and never a locked layer dragged along.
  if (roots.some((rootId) => {
    const root = rootId === target.id ? target : document.layers.find((layer) => layer.id === rootId);
    return root ? layerMoveCarriesLock(document, root) : false;
  })) return {};
  // One set, so a layer inside a selected group is shifted once, not twice.
  const ids = new Set<string>();
  for (const rootId of roots) {
    const root = rootId === target.id ? target : document.layers.find((layer) => layer.id === rootId);
    if (!root) continue;
    for (const id of root.type === 'group' ? getLayerAndDescendantIds(document, root.id) : [root.id]) ids.add(id);
  }
  const offsets: Record<string, LocalPoint> = {};
  for (const layer of document.layers) {
    if (ids.has(layer.id)) offsets[layer.id] = { ...layer.offset };
  }
  return offsets;
}
/** The History label for a Move drag or nudge: a mask by itself, several layers, a group or one layer. */
export function moveHistoryLabel(
  document: EditorDocument,
  target: Layer | null | undefined,
  offsets: Record<string, LocalPoint>,
  verb: 'Move' | 'Nudge',
  maskTargetId?: string,
): string {
  if (!target) return verb + ' layer';
  if (movesMaskAlone(target, maskTargetId)) return verb + ' mask';
  const own = target.type === 'group' ? getLayerAndDescendantIds(document, target.id) : new Set(withPhotoFrames(document.layers, [target.id]));
  if (Object.keys(offsets).some((id) => !own.has(id))) return verb + ' layers';
  if (photoFrameHolding(document.layers, target)) return verb + ' frame';
  return target.type === 'group' ? verb + ' group' : verb + ' layer';
}
/** False for what is seen through a photo frame only: the frame's own box stands for it. */
const hasOwnBox = (document: EditorDocument, layer: Layer): boolean => (photoFrameHolding(document.layers, layer) ?? layer) === layer;
/**
 * The box a Move drag snaps by: the union of the visible pixel layers it
 * carries, each by the box the person sees (a quad's corners, a rotated
 * layer's turned box, the words or the shape itself). Groups add their layers, not their own frame. Null when
 * the drag carries no pixel layer.
 */
export function moveTargetVisibleBounds(document: EditorDocument, offsets: Record<string, LocalPoint>): GuideRect | null {
  const moved = document.layers.filter((layer) => layer.type === 'raster' && offsets[layer.id] && hasOwnBox(document, layer));
  const shown = moved.filter((layer) => layer.visible);
  return unionBox((shown.length > 0 ? shown : moved).map(layerContentBounds));
}
/** The artwork boxes of every visible pixel layer a drag leaves behind. */
export function stillLayerBoxes(document: EditorDocument, moves: (layerId: string) => boolean): ContentBox[] {
  return stillLayers(document, moves).map(layerContentBounds);
}
function stillLayers(document: EditorDocument, moves: (layerId: string) => boolean): Layer[] {
  return document.layers.filter((layer) => layer.type === 'raster' && !moves(layer.id) && hasOwnBox(document, layer) && layerHasVisibleAncestry(document, layer));
}
/** What a drag can line up with. Words dragged alone find the middle of a shape with their own middle. */
export function snapLinesPast(document: EditorDocument, moves: (layerId: string) => boolean): { readonly boxes: ContentBox[]; readonly lines: SnapLine[] } {
  const still = stillLayers(document, moves), boxes = still.map(layerContentBounds);
  const moving = document.layers.filter((layer) => moves(layer.id));
  const wordsAlone = moving.length > 0 && moving.every((layer) => layer.text);
  return { boxes, lines: layerSnapLines(document, boxes, wordsAlone ? new Set(boxes.filter((_, index) => still[index]!.vector)) : undefined) };
}
/** The lines a Move drag can land on: the canvas and every visible pixel layer the drag leaves behind. */
export function moveSnapLines(document: EditorDocument, offsets: Record<string, LocalPoint>): SnapLine[] {
  return snapLinesPast(document, (id) => Boolean(offsets[id])).lines;
}
/**
 * The outlines the Move tool draws, one per layer or group named. A pixel layer
 * that fills the canvas gets none: its outline would only frame the photo.
 */
export function moveOutlines(document: EditorDocument, layerIds: readonly string[]): LocalPoint[][] {
  return layerIds.flatMap((id) => {
    const named = document.layers.find((layer) => layer.id === id);
    const target = photoFrameHolding(document.layers, named) ?? named;
    if (!target || target.type === 'adjustment') return [];
    const ids = target.type === 'group' ? getLayerAndDescendantIds(document, id) : new Set([target.id]);
    const shown = document.layers.filter((layer) => ids.has(layer.id) && layer.type === 'raster' && layerHasVisibleAncestry(document, layer));
    const box = unionBox(shown.map(layerContentBounds));
    if (!box || (box.x <= 0 && box.y <= 0 && box.x + box.w >= document.width && box.y + box.h >= document.height)) return [];
    if (target.type === 'raster') return [layerContentCorners(target)];
    return [[{ x: box.x, y: box.y }, { x: box.x + box.w, y: box.y }, { x: box.x + box.w, y: box.y + box.h }, { x: box.x, y: box.y + box.h }]];
  });
}
/** Screen px a Move press must travel before the layer follows, so a click that selects never nudges or snaps it. */
const MOVE_DRAG_SLOP = 3;
export function moveDragStarted(start: LocalPoint, current: LocalPoint, zoom: number): boolean {
  return Math.hypot(current.x - start.x, current.y - start.y) * zoom >= MOVE_DRAG_SLOP;
}
export function updateMovedLayerOffsets(
  document: EditorDocument,
  offsets: Record<string, LocalPoint>,
  dx: number,
  dy: number,
  maskTargetId?: string,
): EditorDocument {
  if (Math.abs(dx) <= 1e-9 && Math.abs(dy) <= 1e-9) return document;
  let changed = false;
  // Areas of the canvas go along only with a picture: an adjustment layer moved by itself leaves its area on the picture below.
  const carriesPicture = document.layers.some((layer) => layer.type === 'raster' && offsets[layer.id]);
  const layers = document.layers.map((source) => {
    const offset = offsets[source.id];
    const layer = offset && carriesPicture ? layerWithMappedAreas(source, translationMap(dx, dy), document) : source;
    // A group without a mask has nothing of its own to carry: its layers move.
    // Shifting its offset would make a Pass-Through group composite isolated.
    if (!offset || (layer.type === 'group' && !layer.hasMask)) {
      changed ||= layer !== source;
      return layer;
    }
    changed = true;
    return movedLayer(layer, offset, dx, dy, maskTargetId);
  });
  // An empty, unmasked group moves nothing: no new document, so no empty History step.
  return changed ? replaceLayers(document, layers, document.activeLayerId) : document;
}
function movedLayer(layer: Layer, offset: LocalPoint, dx: number, dy: number, maskTargetId: string | undefined): Layer {
  // `offset` was captured from this same document, so `layer.quad` here is the
  // drag-start quad and translating it by the same delta keeps a warped layer
  // under the pointer (ADR 0012: translation commutes with the homography).
  if (layer.hasMask && !layer.maskLinked) {
    const prior = layer.maskProperties?.offset ?? { x: 0, y: 0 };
    const maskOnly = maskTargetId === layer.id;
    const properties = { ...layer.maskProperties, offset: { x: prior.x + (maskOnly ? dx : -dx), y: prior.y + (maskOnly ? dy : -dy) } };
    if (maskOnly) return { ...layer, maskProperties: properties };
    const moved = { ...layer, maskProperties: properties, offset: { x: offset.x + dx, y: offset.y + dy } };
    return layer.quad ? { ...moved, quad: translateLayerQuad(layer.quad, dx, dy) } : moved;
  }
  const moved = { ...layer, offset: { x: offset.x + dx, y: offset.y + dy } };
  return layer.quad ? { ...moved, quad: translateLayerQuad(layer.quad, dx, dy) } : moved;
}
export function aspectRatioPresetValue(aspectRatio: MarqueeAspectRatioPreset): number | null {
  if (aspectRatio === 'free') return null;
  const [width, height] = aspectRatio.split(':').map(Number);
  return width! / height!;
}
/** Everything a dragged guide can land on: the canvas and each visible layer, by edges and centre. */
export function documentGuideSnapTargets(document: EditorDocument, orientation: GuideOrientation): GuideSnapTarget[] {
  const layers = document.layers.filter((layer) => layer.type === 'raster' && layer.visible);
  return guideSnapTargets(orientation, document, layers.map(layerContentBounds));
}
export function guideCoordinate(point: LocalPoint, orientation: GuideOrientation): number {
  return orientation === 'vertical' ? point.x : point.y;
}
export function nearestGuideAtPoint(guides: readonly Guide[], point: LocalPoint, zoom: number): Guide | null {
  let nearest: Guide | null = null;
  let nearestDistance = Number.POSITIVE_INFINITY;
  for (const guide of guides) {
    const distance = Math.abs(guide.position - guideCoordinate(point, guide.orientation)) * zoom;
    if (distance <= DEFAULT_GUIDE_SNAP_THRESHOLD_PX && distance < nearestDistance) {
      nearest = guide;
      nearestDistance = distance;
    }
  }
  return nearest;
}

/**
 * The crop box an Escape-cancelled drag goes back to: the box the drag started
 * from, or none when the drag was drawing the first box (nothing to keep).
 */
export function cancelledCropDragRect(drag: { baseRect: RectShape; priorRect?: RectShape }): RectShape | null {
  const rect = drag.priorRect ?? drag.baseRect;
  return rect.w >= 1 && rect.h >= 1 ? { ...rect } : null;
}

/** CSS px one wheel "line" moves: a 3-line notch then moves about what a pixel-mode notch does (~100 px). */
const WHEEL_LINE_PX = 32;
/** Page size used for a page-mode wheel when the workspace has no measured size. */
const WHEEL_FALLBACK_PAGE_PX = 800;

/**
 * Wheel deltas in CSS px whatever unit the browser reported them in, so one
 * notch zooms and pans by the same amount in line mode (Firefox) and page mode
 * as in pixel mode. Pixel-mode deltas (trackpads, Chromium, Safari) come back
 * exactly as sent.
 */
export function normalizeWheelDeltaPx(
  event: { deltaX: number; deltaY: number; deltaMode?: number },
  pageSize?: { width: number; height: number },
): { deltaX: number; deltaY: number } {
  if (event.deltaMode === 1) return { deltaX: event.deltaX * WHEEL_LINE_PX, deltaY: event.deltaY * WHEEL_LINE_PX };
  if (event.deltaMode === 2) {
    const width = pageSize?.width || WHEEL_FALLBACK_PAGE_PX;
    const height = pageSize?.height || WHEEL_FALLBACK_PAGE_PX;
    return { deltaX: event.deltaX * width, deltaY: event.deltaY * height };
  }
  return { deltaX: event.deltaX, deltaY: event.deltaY };
}

/** Smallest pixel-mode delta read as a mouse wheel notch; a trackpad pinch step stays far below it. */
const MOUSE_NOTCH_MIN_PX = 50;

/**
 * Whether a Ctrl+wheel event came from a mouse wheel notch rather than a
 * trackpad pinch (which Chromium sends as Ctrl+wheel with small fractional
 * pixel deltas). A notch zooms by the plain wheel step, not the pinch scale.
 */
export function wheelLooksLikeMouseNotch(event: { deltaY: number; deltaMode?: number }): boolean {
  return (event.deltaMode ?? 0) !== 0 || Math.abs(event.deltaY) >= MOUSE_NOTCH_MIN_PX;
}

/**
 * Horizontal pan (screen px, positive = content moves left) a wheel event asks
 * for, or null when the event zooms instead. Shift turns the wheel sideways; a
 * mostly sideways delta (tilt wheel, trackpad swipe) pans as it is. Ctrl or Cmd
 * always means zoom, so a pinch can never be read as a pan.
 */
export function wheelSidewaysPan(event: { deltaX: number; deltaY: number; shiftKey: boolean; ctrlKey: boolean; metaKey: boolean }): number | null {
  if (event.ctrlKey || event.metaKey) return null;
  // Some platforms already swap the axes under Shift, so take whichever moved.
  if (event.shiftKey) return event.deltaX !== 0 ? event.deltaX : event.deltaY;
  return Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : null;
}

/** Screen px a Zoom tool press may travel and still count as a click, not a framing drag. */
const ZOOM_CLICK_SLOP = 4;
export function isZoomClick(press: LocalPoint, release: LocalPoint): boolean {
  return Math.hypot(release.x - press.x, release.y - press.y) < ZOOM_CLICK_SLOP;
}

/**
 * True when a press with a selection tool should move the existing selection
 * outline instead of drawing a new shape: a plain press (no add, subtract or
 * intersect, by modifier or by the tool's mode) that lands inside the selection.
 * One that reaches every edge (Select All, most inverted ones) has no room to move, so the press draws.
 */
export function pressMovesSelection(input: {
  selection: Selection | null;
  point: LocalPoint;
  shiftKey: boolean;
  altKey: boolean;
  mode: string;
}): boolean {
  const { selection } = input;
  if (!selection?.bounds || (selection.bounds.w >= selection.width && selection.bounds.h >= selection.height)) return false;
  return !input.shiftKey && !input.altKey && input.mode === 'replace'
    && selectionValue(selection, input.point.x, input.point.y) >= 0.5;
}

/** Whole-pixel selection move that keeps the selection's bounds inside the document. */
export function selectionMoveDelta(selection: Selection, start: LocalPoint, current: LocalPoint): LocalPoint {
  const bounds = selection.bounds;
  if (!bounds) return { x: 0, y: 0 };
  const clampAxis = (delta: number, low: number, size: number, limit: number) =>
    Math.min(Math.max(Math.round(delta), -low), limit - low - size);
  return {
    x: clampAxis(current.x - start.x, bounds.x, bounds.w, selection.width),
    y: clampAxis(current.y - start.y, bounds.y, bounds.h, selection.height),
  };
}

/**
 * The same selection mask shifted by a whole-pixel delta from
 * `selectionMoveDelta` (so nothing is clipped). Only the bounds rows are copied.
 */
export function translateSelectionMask(selection: Selection, delta: LocalPoint): Selection {
  const bounds = selection.bounds;
  if (!bounds || (delta.x === 0 && delta.y === 0)) return selection;
  const data = new Float32Array(selection.width * selection.height);
  for (let row = 0; row < bounds.h; row += 1) {
    const from = (bounds.y + row) * selection.width + bounds.x;
    data.set(selection.data.subarray(from, from + bounds.w), (bounds.y + row + delta.y) * selection.width + bounds.x + delta.x);
  }
  return createSelectionFromNormalizedMask(selection.width, selection.height, data, selection.feather,
    { x: bounds.x + delta.x, y: bounds.y + delta.y, w: bounds.w, h: bounds.h });
}

/** A freehand lasso press that never really travelled (screen px) is a click, not a shape. */
export function lassoPressIsClick(points: readonly PointShape[], zoom: number): boolean {
  if (points.length < 3) return true;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const point of points) {
    minX = Math.min(minX, point.x); maxX = Math.max(maxX, point.x);
    minY = Math.min(minY, point.y); maxY = Math.max(maxY, point.y);
  }
  return Math.max(maxX - minX, maxY - minY) * zoom < 3;
}
