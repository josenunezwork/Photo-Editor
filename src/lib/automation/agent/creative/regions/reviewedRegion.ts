import type { CreativeAcceptedRegionSnapshotV1, CreativeRegionProofHandleV1, CreativeRegionRegistryPortV1 } from '@/lib/automation/agent/creative/creativeSessionTypes';
import { reviewedSelectionAlpha8DigestV1 } from '@/lib/automation/agent/local/agentSelectionScopedAdjustmentPlan';
import { CREATIVE_MAX_SOURCE_PIXELS_V1 } from './regionalPreservationBudget';
import { copyCreativeRegionBindingV1, creativeRegionBindingEqualsV1, creativeSourceStampIsValidV1 } from './regionReferenceBinding';

/** First-production CPU evidence admission is narrower than the outer 24 MP ceiling. */
export const CREATIVE_REGION_MAX_PIXELS_V1 = CREATIVE_MAX_SOURCE_PIXELS_V1;

export function creativeAcceptedRegionIsValidV1(snapshot: CreativeAcceptedRegionSnapshotV1, maximumPixels = CREATIVE_REGION_MAX_PIXELS_V1): boolean {
  try {
    const { binding, approvedAlpha8, resourceGeneration } = snapshot;
    if (!binding || binding.sourceGridMapping !== 'identity-v1' || !creativeSourceStampIsValidV1(binding.source)) return false;
    if (![binding.width, binding.height].every(value => Number.isSafeInteger(value) && value > 0)) return false;
    if (binding.width * binding.height > maximumPixels) return false;
    if (!Number.isSafeInteger(resourceGeneration) || resourceGeneration < 0) return false;
    if (typeof binding.acceptanceId !== 'string' || !binding.acceptanceId || typeof binding.referenceCandidateId !== 'string' || !binding.referenceCandidateId) return false;
    if (!(approvedAlpha8 instanceof Uint8Array) || approvedAlpha8.length !== binding.width * binding.height) return false;
    if (reviewedSelectionAlpha8DigestV1(binding.width, binding.height, approvedAlpha8) !== binding.maskDigest) return false;
    // A keep-complement proof needs both affected support and protected support.
    let hasAffected = false, hasProtected = false;
    for (let i = 0; i < approvedAlpha8.length; i += 1) {
      if (approvedAlpha8[i]! > 0) hasAffected = true;
      else hasProtected = true;
      if (hasAffected && hasProtected) return true;
    }
    return snapshot.coversFrame === true && !hasProtected;
  } catch { return false; }
}

function copyRegion(snapshot: CreativeAcceptedRegionSnapshotV1): CreativeAcceptedRegionSnapshotV1 {
  return Object.freeze({ binding: copyCreativeRegionBindingV1(snapshot.binding), approvedAlpha8: snapshot.approvedAlpha8.slice(), resourceGeneration: snapshot.resourceGeneration });
}

/** Registration is called only by the host after explicit region acceptance. */
export function createCreativeRegionRegistryV1(): CreativeRegionRegistryPortV1 {
  let entries = new WeakMap<object, CreativeAcceptedRegionSnapshotV1>();
  const read = (handle: CreativeRegionProofHandleV1): CreativeAcceptedRegionSnapshotV1 | null => {
    if (!handle || handle.kind !== 'creative-region-proof-v1') return null;
    return entries.get(handle) ?? null;
  };
  return Object.freeze({
    registerRegion(snapshot: CreativeAcceptedRegionSnapshotV1): CreativeRegionProofHandleV1 | null {
      if (!creativeAcceptedRegionIsValidV1(snapshot)) return null;
      const retained = copyRegion(snapshot);
      const handle: CreativeRegionProofHandleV1 = Object.freeze({ kind: 'creative-region-proof-v1', token: Object.freeze({}) });
      entries.set(handle, retained);
      return handle;
    },
    resolveRegion(handle: CreativeRegionProofHandleV1): CreativeAcceptedRegionSnapshotV1 | null {
      const retained = read(handle);
      return retained ? copyRegion(retained) : null;
    },
    regionIsCurrent(handle: CreativeRegionProofHandleV1, binding: CreativeAcceptedRegionSnapshotV1['binding']): boolean {
      const retained = read(handle);
      try { return retained !== null && creativeRegionBindingEqualsV1(retained.binding, binding); } catch { return false; }
    },
    revokeRegion(handle: CreativeRegionProofHandleV1): void { entries.delete(handle); },
    clear(): void { entries = new WeakMap(); },
  });
}
