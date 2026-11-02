import { estimateDocumentRetainedBytes } from '@/lib/document/documentTabs';
import type { Document } from '@/model/Document';
import type { NativeStageAddedLayer, NativeStageLayerDelta, NativeStagePlan, NativeStageRasterReplacement } from './generalImageNativeStageTypes';

const issuedPlans = new WeakSet<object>();
export function isNativeStagePlan(value: NativeStagePlan): boolean { return issuedPlans.has(value); }

function sameFields(left: object, right: object, omitted: readonly string[] = []): boolean {
  const keys = new Set([...Object.keys(left), ...Object.keys(right)]);
  return [...keys].every(key => omitted.includes(key)
    || Object.prototype.hasOwnProperty.call(left, key) === Object.prototype.hasOwnProperty.call(right, key)
    && Reflect.get(left, key) === Reflect.get(right, key));
}
export function nativeStageReplacementIsSameGrid(delta: NativeStageRasterReplacement): boolean {
  const { beforeLayer: before, afterLayer: after, previewLayer: preview } = delta;
  return before.type === 'raster' && !before.smartObject && after.id === before.id
    && preview.id !== before.id && sameFields(before, after)
    && sameFields(after, preview, ['id'])
    && Number.isSafeInteger(before.sourceSize.w) && before.sourceSize.w > 0
    && Number.isSafeInteger(before.sourceSize.h) && before.sourceSize.h > 0;
}
/** Existing model fields stay identical, except the native CURRENT planner may hide document roots. */
export function validateNativeStageDelta(before: Document, after: Document, deltas: readonly NativeStageLayerDelta[], hideOriginalRoots = false): boolean {
  if (!sameFields(before, after, ['layers', 'activeLayerId']) || !deltas.length) return false;
  const beforeIds = new Set(before.layers.map(layer => layer.id));
  const afterIds = new Set(after.layers.map(layer => layer.id));
  const added = deltas.filter((delta): delta is NativeStageAddedLayer => delta.kind === 'added');
  const replacements = deltas.filter((delta): delta is NativeStageRasterReplacement => delta.kind === 'replace-raster');
  const ids = deltas.map(delta => delta.kind === 'added' ? delta.layer.id : delta.beforeLayer.id);
  const previewIds = replacements.map(delta => delta.previewLayer.id);
  if (beforeIds.size !== before.layers.length || afterIds.size !== after.layers.length || new Set(ids).size !== ids.length
    || new Set(previewIds).size !== previewIds.length || previewIds.some(id => beforeIds.has(id) || afterIds.has(id))
    || after.layers.length !== before.layers.length + added.length) return false;
  if (added.some(delta => beforeIds.has(delta.layer.id) || !after.layers.includes(delta.layer))) return false;
  if (replacements.some(delta => !nativeStageReplacementIsSameGrid(delta)
    || !before.layers.includes(delta.beforeLayer) || !after.layers.includes(delta.afterLayer)
    || before.layers.some(layer => layer.parentId === delta.beforeLayer.id))) return false;
  const existingAfter = after.layers.filter(layer => beforeIds.has(layer.id));
  if (existingAfter.length !== before.layers.length) return false;
  for (let index = 0; index < before.layers.length; index++) {
    const original = before.layers[index]!, next = existingAfter[index]!;
    if (next.id !== original.id || !(sameFields(original, next)
      || hideOriginalRoots && original.parentId === null && next.visible === false && sameFields(original, next, ['visible']))) return false;
  }
  return after.activeLayerId === null || afterIds.has(after.activeLayerId);
}
export function buildNativeStageRenderDocument(after: Document, replacements: readonly NativeStageRasterReplacement[]): Document {
  const shadows = new Map(replacements.map(delta => [delta.afterLayer.id, delta.previewLayer]));
  return { ...after, layers: after.layers.map(layer => shadows.get(layer.id) ?? layer),
    activeLayerId: after.activeLayerId === null ? null : shadows.get(after.activeLayerId)?.id ?? after.activeLayerId };
}
export function createNativeStagePlan(before: Document, after: Document, deltas: readonly NativeStageLayerDelta[], hideOriginalRoots = false): NativeStagePlan | null {
  if (!validateNativeStageDelta(before, after, deltas, hideOriginalRoots)) return null;
  const detached = Object.freeze([...deltas]);
  const plan = Object.freeze({ before, after, deltas: detached, renderDocument: buildNativeStageRenderDocument(after,
    detached.filter((delta): delta is NativeStageRasterReplacement => delta.kind === 'replace-raster')) });
  issuedPlans.add(plan); return plan;
}
export function countNativeStageRetainedBytes(deltas: readonly NativeStageLayerDelta[]): number {
  const buffers = new Set<ArrayBufferLike>(), resources = new Set<object>();
  let bytes = 0;
  const countBuffer = (value: ArrayBufferView | null) => { if (value && !buffers.has(value.buffer)) { buffers.add(value.buffer); bytes += value.buffer.byteLength; } };
  for (const delta of deltas) {
    if (delta.kind === 'added') {
      countBuffer(delta.pixels); countBuffer(delta.mask);
      for (const retained of delta.maskResource?.retained ?? []) if (!resources.has(retained.key)) { resources.add(retained.key); bytes += retained.bytes; }
    } else for (const tile of delta.afterRaw) countBuffer(tile.data);
  }
  return bytes;
}
/** Replacement previews own another source and mask; original committed resources are already in the document estimate. */
export function planNativeStageAllocation(plan: NativeStagePlan): Readonly<{ retainedBytes: number; gpuBytes: number; replacementSnapshotBytes: number; temporaryBytes: number }> {
  const replacements = plan.deltas.filter((delta): delta is NativeStageRasterReplacement => delta.kind === 'replace-raster');
  const addedCopyBytes = countNativeStageRetainedBytes(nativeStageAddedLayers(plan).map(delta => ({ kind: 'added', layer: delta.layer, pixels: delta.pixels, mask: delta.mask })));
  const shadowBytes = replacements.reduce((total, delta) => total + delta.beforeLayer.sourceSize.w * delta.beforeLayer.sourceSize.h * (delta.beforeLayer.hasMask ? 16 : 8), 0);
  const replacementSnapshotBytes = replacements.reduce((total, delta) => total + delta.beforeLayer.sourceSize.w * delta.beforeLayer.sourceSize.h * (delta.beforeLayer.hasMask ? 32 : 16) + delta.afterRaw.reduce((sum, tile) => sum + tile.data.byteLength, 0), 0);
  return Object.freeze({ retainedBytes: countNativeStageRetainedBytes(plan.deltas),
    gpuBytes: Math.max(0, estimateDocumentRetainedBytes(plan.after) - estimateDocumentRetainedBytes(plan.before)) + shadowBytes,
    replacementSnapshotBytes, temporaryBytes: addedCopyBytes + replacements.reduce((total, delta) => total + delta.beforeLayer.sourceSize.w * delta.beforeLayer.sourceSize.h * 64, 0) });
}
export function nativeStageAddedLayers(plan: NativeStagePlan): readonly NativeStageAddedLayer[] {
  return plan.deltas.filter((delta): delta is NativeStageAddedLayer => delta.kind === 'added');
}
