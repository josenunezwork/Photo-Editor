import type { Document } from '@/model/Document';
import { normalizeLayerClipping, normalizeLayerParentage } from '@/model/LayerClipping';

/**
 * The pure structural invariant every agent-derived `Document` must satisfy:
 * unchanged identity, revision, dimensions and DPI; binary selection/profile
 * storage of the right kind and size; unique, supported, uniquely-identified
 * layers; a valid active layer; and already-normalized parentage/clipping.
 *
 * This is a shape predicate, not an execution gate. Exact publication calls it
 * before committing; review-time canvas derivation calls it before showing a
 * speculative frame, so a shape execution would refuse is never displayed as
 * "the exact proposal". It reads no store, mints no history, and imports no
 * executor.
 */

/** Only built-in, non-shared numeric view prototypes are admitted into document fingerprints. */
export function binaryViewKind(value: object): string | null | undefined {
  try {
    const prototype = Object.getPrototypeOf(value);
    const kinds: readonly [object, string][] = [
      [Uint8Array.prototype, 'u8'], [Uint8ClampedArray.prototype, 'u8c'], [Int8Array.prototype, 'i8'],
      [Uint16Array.prototype, 'u16'], [Int16Array.prototype, 'i16'], [Uint32Array.prototype, 'u32'],
      [Int32Array.prototype, 'i32'], [Float32Array.prototype, 'f32'], [Float64Array.prototype, 'f64'],
      [BigInt64Array.prototype, 'bi64'], [BigUint64Array.prototype, 'bu64'], [DataView.prototype, 'dv'],
    ];
    const kind = kinds.find(([candidate]) => candidate === prototype)?.[1];
    if (!kind) return undefined;
    const view = value as ArrayBufferView;
    const buffer = view.buffer;
    return Object.getPrototypeOf(buffer) === ArrayBuffer.prototype && Number.isSafeInteger(view.byteOffset) && Number.isSafeInteger(view.byteLength) ? kind : null;
  } catch { return null; }
}

export function isCanonicalAgentDocumentAfter(before: Document, after: Document): boolean {
  try {
    if (after.id !== before.id || after.revision !== before.revision || after.width !== before.width || after.height !== before.height || after.dpi !== before.dpi) return false;
    if (!Number.isSafeInteger(after.width) || !Number.isSafeInteger(after.height) || after.width <= 0 || after.height <= 0 || !Number.isFinite(after.dpi) || after.dpi <= 0) return false;
    if (!Array.isArray(after.layers) || !Array.isArray(after.guides) || (after.embeddedColorProfile !== null && binaryViewKind(after.embeddedColorProfile) !== 'u8')) return false;
    if (after.selection !== null) {
      const selection = after.selection;
      if (!selection || selection.width !== after.width || selection.height !== after.height || selection.data.length !== after.width * after.height || binaryViewKind(selection.data) !== 'f32') return false;
    }
    const ids = new Set<string>();
    for (const layer of after.layers) {
      if (!layer || typeof layer.id !== 'string' || layer.id.length === 0 || ids.has(layer.id) || !['raster', 'group', 'adjustment'].includes(layer.type)) return false;
      ids.add(layer.id);
    }
    if (after.activeLayerId !== null && (!ids.has(after.activeLayerId) || typeof after.activeLayerId !== 'string')) return false;
    const parentNormalized = normalizeLayerParentage(after.layers);
    const clippingNormalized = normalizeLayerClipping(parentNormalized);
    return clippingNormalized.length === after.layers.length && clippingNormalized.every((layer, index) => layer === after.layers[index]);
  } catch { return false; }
}
