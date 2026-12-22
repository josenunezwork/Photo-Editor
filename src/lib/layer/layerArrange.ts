/**
 * One-press align and distribute for the layers a person has selected. Each
 * selected layer or group moves as one piece, judged by what is visible of it.
 */
import { layerContentBounds, unionBox, type ContentBox } from '@/lib/layer/layerContentBounds';
import { layerMovedToOffset } from '@/lib/layer/layerQuad';
import { layerHasVisibleAncestry, layerMoveCarriesLock } from '@/lib/layer/layerTransform';
import type { LayerAlignKind } from '@/lib/layer/layerAlign';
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

/** Upright layers land on whole pixels, so arranging never resamples them soft; turned ones keep the exact edge. */
function unitShift(unit: ArrangeUnit, axis: 'x' | 'y', shift: number): number {
  const pixels = unit.layers.filter((layer) => layer.type === 'raster');
  const upright = pixels.every((layer) => !layer.quad && Math.abs(layer.rotation) <= 1e-12);
  const start = pixels[0]!.offset[axis];
  const exact = upright ? Math.round(start + shift) - start : shift;
  return Math.abs(exact) < 1e-6 ? 0 : exact;
}

/** The document with the selected layers arranged, or the same document when refused or already in place. */
export function arrangeLayers(document: Document, selectedIds: readonly string[], kind: LayerArrangeKind, reference: LayerArrangeReference): Document {
  const units = arrangeUnits(document, selectedIds);
  if (arrangeRefusal(document, selectedIds, units, kind, reference)) return document;
  const bounds = reference === 'canvas' ? { x: 0, y: 0, w: document.width, h: document.height }
    : reference === 'selection' ? document.selection!.bounds! : unionBox(units.map(({ box }) => box))!;
  const { axis, shifts } = arrangeShifts(units, bounds, kind);
  const moves = new Map<string, number>();
  for (const unit of units) {
    const shift = unitShift(unit, axis, shifts.get(unit.id)!);
    if (shift === 0) continue;
    // A group without a mask has nothing of its own to carry; shifting it would isolate a Pass Through group.
    for (const layer of unit.layers) if (layer.type !== 'group' || layer.hasMask) moves.set(layer.id, shift);
  }
  return updateLayerSet(document, [...moves.keys()], (layer) => layerMovedToOffset(layer, {
    ...layer.offset, [axis]: layer.offset[axis] + moves.get(layer.id)!,
  }));
}

export function arrangeHistoryLabel(kind: LayerArrangeKind, count: number): string {
  return (isDistributeKind(kind) ? 'Distribute' : 'Align') + (count === 1 ? ' layer' : ' layers');
}
