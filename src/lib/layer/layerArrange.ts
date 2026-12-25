/**
 * One-press align, distribute and one size for the layers a person has selected.
 * Each selected layer or group goes as one piece, judged by what is visible of it.
 */
import { layerContentBounds, unionBox, type ContentBox } from '@/lib/layer/layerContentBounds';
import { layerMovedToOffset } from '@/lib/layer/layerQuad';
import { layerWithMappedAreas, translationMap, type LayerSetMap, type LayerSetTarget } from '@/lib/layer/layerSetTransform';
import { layerHasVisibleAncestry, layerMoveCarriesLock } from '@/lib/layer/layerTransform';
import type { LayerAlignKind } from '@/lib/layer/layerAlign';
import { adjustmentAreaCenter } from '@/model/AdjustmentArea';
import { getLayerAndDescendantIds, type Document } from '@/model/Document';
import type { Layer } from '@/model/Layer';
import { updateLayerSet } from '@/state/layerStateHelpers';

export type LayerArrangeKind = LayerAlignKind | 'distribute-horizontal' | 'distribute-vertical';
/** `layers` lines the selected layers up with each other. */
export type LayerArrangeReference = 'canvas' | 'selection' | 'layers';
export type LayerArrangeRefusal = 'no-layer' | 'locked' | 'needs-two' | 'needs-three' | 'no-selection';

export interface ArrangeUnit {
  readonly id: string;
  readonly layers: readonly Layer[];
  readonly box: ContentBox;
}

export const isDistributeKind = (kind: LayerArrangeKind): boolean => kind.startsWith('distribute');

/** The selected layers and groups that have a place on the canvas, a layer inside a selected group counting once. */
export function arrangeUnits(document: Document, selectedIds: readonly string[]): ArrangeUnit[] {
  const members = new Map(selectedIds.map((id) => [id, getLayerAndDescendantIds(document, id)]));
  return selectedIds.flatMap((id) => {
    if (selectedIds.some((other) => other !== id && members.get(other)!.has(id))) return [];
    const layers = document.layers.filter((layer) => members.get(id)!.has(layer.id));
    const pixels = layers.filter((layer) => layer.type === 'raster');
    const shown = pixels.filter((layer) => layerHasVisibleAncestry(document, layer));
    const box = unionBox((shown.length > 0 ? shown : pixels).map(layerContentBounds));
    return box ? [{ id, layers, box }] : [];
  });
}

export function arrangeRefusal(
  document: Document, selectedIds: readonly string[], units: readonly ArrangeUnit[],
  kind: LayerArrangeKind, reference: LayerArrangeReference,
): LayerArrangeRefusal | null {
  if (units.length === 0) return 'no-layer';
  if (document.layers.some((layer) => selectedIds.includes(layer.id) && layerMoveCarriesLock(document, layer))) return 'locked';
  if (reference === 'selection' && !document.selection?.bounds) return 'no-selection';
  if (isDistributeKind(kind)) {
    if (reference === 'layers') return units.length < 3 ? 'needs-three' : null;
    return units.length < 2 ? 'needs-two' : null;
  }
  return reference === 'layers' && units.length < 2 ? 'needs-two' : null;
}

const ALIGN_PLACE: Record<LayerAlignKind, { axis: 'x' | 'y'; at: 0 | 0.5 | 1 }> = {
  left: { axis: 'x', at: 0 }, 'horizontal-center': { axis: 'x', at: 0.5 }, right: { axis: 'x', at: 1 },
  top: { axis: 'y', at: 0 }, 'vertical-center': { axis: 'y', at: 0.5 }, bottom: { axis: 'y', at: 1 },
};

/** How far each unit moves, by unit id. Distributing puts the outer two on the reference's edges with equal gaps between all. */
function arrangeShifts(units: readonly ArrangeUnit[], bounds: ContentBox, kind: LayerArrangeKind): { axis: 'x' | 'y'; shifts: Map<string, number> } {
  if (kind !== 'distribute-horizontal' && kind !== 'distribute-vertical') {
    const { axis, at } = ALIGN_PLACE[kind];
    const side = axis === 'x' ? 'w' : 'h';
    return { axis, shifts: new Map(units.map(({ id, box }) => [id, bounds[axis] + (bounds[side] - box[side]) * at - box[axis]])) };
  }
  const axis = kind === 'distribute-horizontal' ? 'x' : 'y';
  const side = axis === 'x' ? 'w' : 'h';
  const ordered = [...units].sort((a, b) => (a.box[axis] + a.box[side] / 2) - (b.box[axis] + b.box[side] / 2));
  const gap = (bounds[side] - ordered.reduce((sum, { box }) => sum + box[side], 0)) / (ordered.length - 1);
  let cursor = bounds[axis];
  const shifts = new Map<string, number>();
  for (const { id, box } of ordered) {
    shifts.set(id, cursor - box[axis]);
    cursor += box[side] + gap;
  }
  return { axis, shifts };
}

/** A unit with an upright layer lands that layer on whole pixels, so arranging never resamples it soft; turned ones alone keep the exact edge. */
function unitShift(unit: ArrangeUnit, axis: 'x' | 'y', shift: number): number {
  const upright = unit.layers.find((layer) => layer.type === 'raster' && !layer.quad && Math.abs(layer.rotation) <= 1e-12);
  const exact = upright ? Math.round(upright.offset[axis] + shift) - upright.offset[axis] : shift;
  return Math.abs(exact) < 1e-6 ? 0 : exact;
}

/**
 * The picture one area goes along with. An adjustment layer selected beside its pictures has no place of its own, so
 * each of its areas follows the selected picture it lies on, the uppermost one below the layer. An area on none of them
 * follows the uppermost picture below.
 */
function unitUnderArea(document: Document, layer: Layer, node: Layer['effects'][number], units: readonly ArrangeUnit[]): ArrangeUnit | undefined {
  const top = (unit: ArrangeUnit) => document.layers.indexOf(unit.layers.at(-1)!);
  const place = document.layers.indexOf(layer);
  const below = units.filter((unit) => top(unit) < place).sort((a, b) => top(b) - top(a));
  const center = adjustmentAreaCenter(document, layer, node);
  return (center && below.find(({ box }) => center.x >= box.x && center.x <= box.x + box.w && center.y >= box.y && center.y <= box.y + box.h)) || below[0];
}

/** Adjustment layers selected beside the pictures, whose areas go along. */
function adjustmentsBeside(document: Document, selectedIds: readonly string[], units: readonly ArrangeUnit[]): Layer[] {
  const inUnit = new Set(units.flatMap(({ layers }) => layers.map(({ id }) => id)));
  return document.layers.filter((layer) => layer.type === 'adjustment' && selectedIds.includes(layer.id) && !inUnit.has(layer.id)
    && layer.effects.some((node) => node.area));
}

/** The document with the selected layers arranged, or the same document when refused or already in place. */
export function arrangeLayers(document: Document, selectedIds: readonly string[], kind: LayerArrangeKind, reference: LayerArrangeReference): Document {
  const units = arrangeUnits(document, selectedIds);
  if (arrangeRefusal(document, selectedIds, units, kind, reference)) return document;
  const bounds = reference === 'canvas' ? { x: 0, y: 0, w: document.width, h: document.height }
    : reference === 'selection' ? document.selection!.bounds! : arrangedBounds(units)!;
  const { axis, shifts } = arrangeShifts(units, bounds, kind);
  return movedUnits(document, selectedIds, units, axis, (unit) => unitShift(unit, axis, shifts.get(unit.id)!));
}

/** Where the selected layers and groups sit together, as the Move tool's X and Y show it; null when nothing there has a place. */
export function arrangedBounds(units: readonly ArrangeUnit[]): ContentBox | null {
  return unionBox(units.map(({ box }) => box));
}

/** The document with everything selected moved as one piece, so that its left or top edge sits at `value`. */
export function placeLayers(document: Document, selectedIds: readonly string[], axis: 'x' | 'y', value: number): Document {
  const units = arrangeUnits(document, selectedIds);
  const bounds = arrangedBounds(units);
  if (!bounds || !Number.isFinite(value) || arrangeRefusal(document, selectedIds, units, 'left', 'canvas')) return document;
  const shift = value - bounds[axis];
  return Math.abs(shift) < 1e-6 ? document : movedUnits(document, selectedIds, units, axis, () => shift);
}

function movedUnits(document: Document, selectedIds: readonly string[], units: readonly ArrangeUnit[], axis: 'x' | 'y', shiftOf: (unit: ArrangeUnit) => number): Document {
  const along = (layer: Layer, shift: number) => layerWithMappedAreas(layer, axis === 'x' ? translationMap(shift, 0) : translationMap(0, shift), document);
  const moves = new Map<string, number>();
  const unitMoves = new Map<string, number>();
  const carried = new Map<string, number>();
  for (const unit of units) {
    const shift = shiftOf(unit);
    if (shift === 0) continue;
    unitMoves.set(unit.id, shift);
    // A group without a mask has nothing of its own to carry; shifting it would isolate a Pass Through group.
    for (const layer of unit.layers) {
      if (layer.type !== 'group' || layer.hasMask) moves.set(layer.id, shift);
      carried.set(layer.id, shift);
    }
  }
  if (unitMoves.size === 0) return document;
  const beside = adjustmentsBeside(document, selectedIds, units).map(({ id }) => id);
  return updateLayerSet(document, [...carried.keys(), ...beside], (source) => {
    const shift = carried.get(source.id);
    if (shift === undefined) {
      return { ...source, effects: source.effects.map((node) => node.area
        ? along({ ...source, effects: [node] }, unitMoves.get(unitUnderArea(document, source, node, units)?.id ?? '') ?? 0).effects[0]! : node) };
    }
    const layer = along(source, shift);
    return moves.has(layer.id) ? layerMovedToOffset(layer, { ...layer.offset, [axis]: layer.offset[axis] + shift }) : layer;
  });
}

export function arrangeHistoryLabel(kind: LayerArrangeKind, count: number): string {
  return (isDistributeKind(kind) ? 'Distribute' : 'Align') + (count === 1 ? ' layer' : ' layers');
}

export type ArrangeSide = 'w' | 'h';

/** The width or height every one of them has, or null when they differ. Set text lands on whole pixels, so there one pixel is no difference. */
export function sharedSide(units: readonly ArrangeUnit[], side: ArrangeSide): number | null {
  const sizes = units.map(({ box }) => box[side]).sort((a, b) => a - b);
  const slack = units.some(({ layers }) => layers.some((layer) => layer.text)) ? 1 : 0.05;
  return sizes.length > 0 && sizes.at(-1)! - sizes[0]! <= slack ? sizes[sizes.length >> 1]! : null;
}

/**
 * One width or height for each selected layer and group. Every one keeps its own shape and its top left corner, so three
 * logos of one row stay a row. Gives the layers to change and the map of each; null when refused, below one pixel or already that size.
 */
export function eachSized(document: Document, selectedIds: readonly string[], side: ArrangeSide, value: number): {
  readonly target: LayerSetTarget; readonly mapOf: (layer: Layer, node?: Layer['effects'][number]) => LayerSetMap | null;
} | null {
  const units = arrangeUnits(document, selectedIds);
  if (!Number.isFinite(value) || value < 1 || arrangeRefusal(document, selectedIds, units, 'left', 'canvas')) return null;
  const maps = new Map<string, LayerSetMap>();
  const unitOf = new Map<string, ArrangeUnit>();
  for (const unit of units) {
    const { x, y } = unit.box, scale = value / unit.box[side];
    for (const { id } of unit.layers) unitOf.set(id, unit);
    if (Number.isFinite(scale) && Math.abs(scale - 1) > 1e-9) maps.set(unit.id, { a: scale, b: 0, c: 0, d: scale, e: x - scale * x, f: y - scale * y });
  }
  if (maps.size === 0) return null;
  const inside = units.flatMap(({ layers }) => layers);
  const around = inside.filter((layer) => layer.type !== 'raster');
  return {
    target: {
      group: false, locked: 0, hidden: 0, canvas: document,
      members: inside.filter((layer) => layer.type === 'raster'),
      masks: around.filter((layer) => layer.hasMask && layer.maskLinked !== false),
      areas: [...around.filter((layer) => layer.effects.some((node) => node.area)), ...adjustmentsBeside(document, selectedIds, units)],
    },
    mapOf: (layer, node) => maps.get((unitOf.get(layer.id) ?? (node && unitUnderArea(document, layer, node, units)))?.id ?? '') ?? null,
  };
}
