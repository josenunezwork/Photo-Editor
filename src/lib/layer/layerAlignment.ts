import type { Document } from '@/model/Document';
import type { Layer, LayerQuad } from '@/model/Layer';
import type { Point } from '@/model/types';
import { updateLayerSet } from '@/state/layerStateHelpers';
import { alignedLayerOffset, layerAlignTargetBounds, type LayerAlignBounds, type LayerAlignKind, type LayerAlignTarget } from './layerAlign';
import { contentPlacedOffset } from './layerContentPlacement';
import { layerMovedToOffset, quadTransform } from './layerQuad';
import type { MaskProperties } from './maskProperties';
import { sameOwnFields } from './sameOwnFields';

export const LAYER_ALIGNMENT_COMMAND_LABEL = 'Align layers';
export const LAYER_ALIGNMENT_KINDS: readonly LayerAlignKind[] = ['left', 'horizontal-center', 'right', 'top', 'vertical-center', 'bottom'];

export interface LayerAlignmentRequest {
  readonly expectedDocument: Document;
  readonly memberIds: readonly string[];
  readonly kind: LayerAlignKind;
  readonly target: LayerAlignTarget;
}
export type LayerAlignmentBlock = 'group' | 'adjustment' | 'locked' | 'ancestor-locked' | 'geometry' | 'ancestry';

export function layerAlignmentBounds(document: Document, target: LayerAlignTarget): LayerAlignBounds | null {
  if (target !== 'canvas' && target !== 'selection') return null;
  const bounds = layerAlignTargetBounds(document, target);
  return bounds && [bounds.x, bounds.y, bounds.w, bounds.h, bounds.x + bounds.w, bounds.y + bounds.h].every(Number.isFinite)
    && bounds.w > 0 && bounds.h > 0 ? bounds : null;
}

/** Alignment follows visible document bounds and translates quads through layerMovedToOffset. */
export function layerAlignmentBlock(layer: Layer, byId: ReadonlyMap<string, Layer>): LayerAlignmentBlock | null {
  if (layer.type === 'group') return 'group';
  if (layer.type !== 'raster') return 'adjustment';
  if (layer.locked) return 'locked';
  if (![layer.offset.x, layer.offset.y, layer.size.w, layer.size.h, layer.offset.x + layer.size.w,
    layer.offset.y + layer.size.h, layer.sourceSize?.w, layer.sourceSize?.h, layer.rotation].every(Number.isFinite)
    || layer.size.w <= 0 || layer.size.h <= 0 || layer.sourceSize.w <= 0 || layer.sourceSize.h <= 0
    || (layer.quad !== undefined && (!layer.quad || !quadTransform(layer)))) return 'geometry';
  const seen = new Set([layer.id]);
  let parentId = layer.parentId;
  while (parentId !== null) {
    const parent = byId.get(parentId);
    if (!parent || parent.type !== 'group' || seen.has(parentId)) return 'ancestry';
    if (parent.locked) return 'ancestor-locked';
    seen.add(parentId);
    parentId = parent.parentId;
  }
  return null;
}

function alignmentOffsets(document: Document, memberIds: readonly string[], kind: LayerAlignKind, target: LayerAlignTarget): ReadonlyMap<string, Point> | null {
  if (!LAYER_ALIGNMENT_KINDS.includes(kind) || memberIds.length === 0) return null;
  const byId = new Map(document.layers.map((layer) => [layer.id, layer]));
  const bounds = layerAlignmentBounds(document, target);
  if (!bounds || byId.size !== document.layers.length) return null;
  const offsets = new Map<string, Point>();
  for (const id of memberIds) {
    const layer = byId.get(id);
    if (!id.trim() || offsets.has(id) || !layer || layerAlignmentBlock(layer, byId)) return null;
    const offset = layerAlignmentMemberOffset(layer, bounds, kind);
    if (!offset) return null;
    offsets.set(id, offset);
  }
  return offsets;
}

export function layerAlignmentMemberOffset(layer: Layer, bounds: LayerAlignBounds, kind: LayerAlignKind): Point | null {
  const offset = contentPlacedOffset(layer, alignedLayerOffset, bounds, kind);
  return [offset.x, offset.y].every(Number.isFinite)
    && (!layer.quad || quadTransform(layerMovedToOffset(layer, offset))) ? offset : null;
}

function sameQuad(a: LayerQuad | undefined, b: LayerQuad | undefined): boolean {
  if (a === b) return true;
  return a !== undefined && b !== undefined && sameOwnFields(a, b, ['corners'])
    && sameOwnFields(a.corners, b.corners, ['0', '1', '2', '3'])
    && a.corners.every((corner, index) => b.corners[index] !== undefined && sameOwnFields(corner, b.corners[index]!));
}
function sameMaskProperties(a: MaskProperties | undefined, b: MaskProperties | undefined): boolean {
  if (a === b) return true;
  if (a === undefined || b === undefined || !sameOwnFields(a, b, ['offset'])) return false;
  return a.offset === b.offset || (a.offset !== undefined && b.offset !== undefined && sameOwnFields(a.offset, b.offset));
}
function successorMatches(before: Document, after: Document, offsets: ReadonlyMap<string, Point>): boolean {
  return before.layers.some((layer) => {
    const offset = offsets.get(layer.id);
    return offset && (offset.x !== layer.offset.x || offset.y !== layer.offset.y);
  }) && after !== before && after.revision === before.revision + 1
    && sameOwnFields(before, after, ['layers', 'revision']) && after.layers.length === before.layers.length
    && before.layers.every((layer, index) => {
      const next = after.layers[index], offset = offsets.get(layer.id);
      if (!next) return false;
      if (!offset || (offset.x === layer.offset.x && offset.y === layer.offset.y)) return sameOwnFields(layer, next);
      const expected = layerMovedToOffset(layer, offset);
      return sameOwnFields(expected, next, ['offset', 'quad', 'maskProperties']) && sameOwnFields(expected.offset, next.offset)
        && sameQuad(expected.quad, next.quad) && sameMaskProperties(expected.maskProperties, next.maskProperties);
    });
}

/** Reject replaceLayers normalization outside the exact reviewed position changes. */
export function projectLayerAlignment(document: Document, memberIds: readonly string[], kind: LayerAlignKind, target: LayerAlignTarget): Document {
  const offsets = alignmentOffsets(document, memberIds, kind, target);
  if (!offsets) return document;
  const after = updateLayerSet(document, memberIds, (layer) => {
    const offset = offsets.get(layer.id)!;
    return offset.x === layer.offset.x && offset.y === layer.offset.y ? layer : layerMovedToOffset(layer, offset);
  });
  return after === document || successorMatches(document, after, offsets) ? after : document;
}

export function layerAlignmentSuccessorMatches(before: Document, after: Document, memberIds: readonly string[], kind: LayerAlignKind, target: LayerAlignTarget): boolean {
  const offsets = alignmentOffsets(before, memberIds, kind, target);
  return offsets !== null && successorMatches(before, after, offsets);
}
