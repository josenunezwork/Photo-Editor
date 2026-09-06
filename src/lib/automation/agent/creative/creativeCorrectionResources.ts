import type { Layer } from '@/model/Layer';
import type { LayerResourceBridge } from '@/state/editorStore';
import type { CreativeAcceptedRegionSnapshotV1 } from './creativeSessionTypes';
import { buildCreativeRegionMaskResourceV1, creativeMaskReadbackMatchesRegionV1 } from '@/lib/automation/agent/creative/regions/regionalMaskResources';
import { creativeAcceptedRegionIsValidV1 } from '@/lib/automation/agent/creative/regions/reviewedRegion';
import { copyCreativeRegionBindingV1 } from '@/lib/automation/agent/creative/regions/regionReferenceBinding';

export type CreativeCorrectionResourcePhaseV1 = 'prepare' | 'rollback' | 'undo' | 'redo' | 'publication';
export interface CreativeCorrectionRecoveryV1 {
  readonly phase: CreativeCorrectionResourcePhaseV1;
  readonly reason: 'source-changed' | 'cleanup-unproven' | 'resource-unavailable' | 'publication-uncertain' | 'checkpoint-unavailable';
  readonly resourceState: 'absent' | 'installed' | 'unknown';
}

/** Trusted Canvas-only adapter. It never travels in a session record or proposal. */
export interface CreativeCorrectionResourcePortsV1 {
  readonly getBridge: () => Pick<LayerResourceBridge,
    'copyLayerChecked' | 'createMask' | 'uploadMask' | 'readMaskPixels' | 'disposeLayer'> | null;
  /** Exact immutable BASE resource proof, independent of the history cursor. */
  readonly sourceResourcesAreCurrent: () => boolean;
  readonly resourceAbsent: (layerId: string) => boolean;
  readonly captureCorrectionWitness: (layerId: string, width: number, height: number) => object | null;
  readonly correctionWitnessIsCurrent: (witness: object) => boolean;
  readonly onRecovery: (recovery: CreativeCorrectionRecoveryV1) => void;
}

export interface CreativeCorrectionResourceInputV1 {
  readonly sourceLayerId: string;
  readonly correctionLayer: Layer;
  readonly region: CreativeAcceptedRegionSnapshotV1;
}

export interface CreativeCorrectionResourceOwnerV1 {
  readonly retainedMemoryBytes: number;
  prepare(): boolean;
  verifyInstalled(): boolean;
  rollbackUnpublished(): boolean;
  undo(): void;
  redo(): void;
  disposeRetainedData(): void;
  isBlocked(): boolean;
}

/**
 * Owns only one fresh correction resource and a private accepted-mask copy.
 * All methods are synchronous: checked native copy, mask upload/readback, and
 * compensation finish before a store command can publish its model or cursor.
 * The base never receives an upload or disposal. Bridge replacement requires a
 * new admission; a matching layer ID in another renderer proves nothing.
 */
export function createCreativeCorrectionResourceOwnerV1(
  input: CreativeCorrectionResourceInputV1,
  ports: CreativeCorrectionResourcePortsV1,
): CreativeCorrectionResourceOwnerV1 | null {
  const { correctionLayer: suppliedLayer, sourceLayerId } = input;
  if (!creativeAcceptedRegionIsValidV1(input.region)) return null;
  const { width, height } = input.region.binding;
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width <= 0 || height <= 0
    || !Number.isSafeInteger(width * height) || !(input.region.approvedAlpha8 instanceof Uint8Array)
    || input.region.approvedAlpha8.length !== width * height || !sourceLayerId || !suppliedLayer.id
    || suppliedLayer.id === sourceLayerId || suppliedLayer.type !== 'raster'
    || !suppliedLayer.hasMask || !suppliedLayer.maskEnabled || !suppliedLayer.maskLinked
    || suppliedLayer.sourceSize.w !== width || suppliedLayer.sourceSize.h !== height) return null;
  const bridge = ports.getBridge();
  if (!bridge?.copyLayerChecked || !bridge.readMaskPixels) return null;
  const layer = { ...suppliedLayer, sourceSize: { ...suppliedLayer.sourceSize } };
  const layerId = layer.id;
  let bytes: Uint8Array | null = input.region.approvedAlpha8.slice();
  const binding = copyCreativeRegionBindingV1(input.region.binding);
  const resourceGeneration = input.region.resourceGeneration;
  const retainedMemoryBytes = bytes.byteLength;
  let state: 'absent' | 'installed' | 'blocked' = 'absent';
  let witness: object | null = null;
  let retired = false;
  let ownsAllocation = false;
  const safe = (predicate: () => boolean): boolean => { try { return predicate(); } catch { return false; } };
  const sourceCurrent = () => !retired && ports.getBridge() === bridge && ports.sourceResourcesAreCurrent();
  const absent = () => safe(() => ports.getBridge() === bridge && ports.resourceAbsent(layerId));
  const block = (phase: CreativeCorrectionResourcePhaseV1, reason: CreativeCorrectionRecoveryV1['reason']) => {
    state = 'blocked';
    const resourceState = absent() ? 'absent' : 'unknown';
    try { ports.onRecovery(Object.freeze({ phase, reason, resourceState })); } catch { /* Recovery reporting cannot revive a blocked owner. */ }
  };
  const verifyInstalled = () => state === 'installed' && witness !== null
    && safe(() => sourceCurrent() && ports.correctionWitnessIsCurrent(witness!));
  const clean = (): boolean => {
    if (!ownsAllocation) return absent();
    // Always clean on the bridge that received allocation, even if the host
    // rotated. Never dispose a same-ID resource on the replacement bridge.
    try { bridge.disposeLayer(layerId); } catch { /* Absence below is the proof, not a successful return. */ }
    const cleaned = absent();
    if (cleaned) { ownsAllocation = false; witness = null; }
    return cleaned;
  };
  const install = (): void => {
    if (!bytes || !safe(sourceCurrent) || !absent()) throw new Error('creative-resource-source-unavailable');
    ownsAllocation = true; // Allocation may happen before an injected failure throws.
    if (bridge.copyLayerChecked!(sourceLayerId, layerId) !== true || !safe(sourceCurrent)) throw new Error('creative-resource-copy-failed');
    bridge.createMask(layer, 0);
    if (!safe(sourceCurrent)) throw new Error('creative-resource-source-changed');
    const region = { binding, approvedAlpha8: bytes, resourceGeneration };
    const mask = buildCreativeRegionMaskResourceV1(region, layerId);
    if (!mask) throw new Error('creative-mask-unavailable');
    bridge.uploadMask(layerId, width, height, mask.data);
    if (!safe(sourceCurrent)) throw new Error('creative-resource-source-changed');
    const readback = bridge.readMaskPixels!(layer);
    if (!creativeMaskReadbackMatchesRegionV1(region, readback) || !safe(sourceCurrent)) throw new Error('creative-mask-readback-mismatch');
    witness = ports.captureCorrectionWitness(layerId, width, height);
    if (!witness || !safe(() => sourceCurrent() && ports.correctionWitnessIsCurrent(witness!))) throw new Error('creative-resource-witness-unavailable');
    state = 'installed';
  };
  const rollback = (phase: 'prepare' | 'redo' | 'rollback'): boolean => {
    const cleaned = clean();
    if (!cleaned || !safe(sourceCurrent)) {
      block(phase, cleaned ? 'source-changed' : 'cleanup-unproven');
      return false;
    }
    state = 'absent';
    return true;
  };
  return Object.freeze({
    retainedMemoryBytes,
    prepare: () => {
      if (retired || state !== 'absent' || ownsAllocation) return false;
      // A colliding resource belongs to somebody else and must never be freed.
      if (!absent() || !safe(sourceCurrent)) return false;
      try { install(); return true; } catch { rollback('prepare'); return false; }
    },
    verifyInstalled,
    rollbackUnpublished: () => state !== 'blocked' && !retired && rollback('rollback'),
    undo: () => {
      if (!verifyInstalled()) { block('undo', 'resource-unavailable'); throw new Error('creative-undo-unavailable'); }
      let disposalFailed = false;
      try { bridge.disposeLayer(layerId); } catch { disposalFailed = true; }
      if (!disposalFailed && absent() && safe(sourceCurrent)) {
        ownsAllocation = false; witness = null; state = 'absent'; return;
      }
      // A partial disposal cannot leave the live after-model referencing dead
      // resources. Reconstruct that SAME resource before throwing, so History
      // keeps its old cursor. Never return success after compensation.
      if (clean() && safe(sourceCurrent)) {
        try { install(); } catch { block('undo', 'cleanup-unproven'); }
      } else block('undo', 'cleanup-unproven');
      throw new Error('creative-undo-compensated-or-blocked');
    },
    redo: () => {
      if (retired || state !== 'absent' || !absent() || !safe(sourceCurrent)) {
        block('redo', 'resource-unavailable'); throw new Error('creative-redo-unavailable');
      }
      try { install(); } catch { rollback('redo'); throw new Error('creative-redo-compensated-or-blocked'); }
    },
    disposeRetainedData: () => { if (!retired) { retired = true; bytes = null; } },
    isBlocked: () => state === 'blocked',
  });
}
