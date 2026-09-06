import { describe, expect, it } from 'vitest';
import type { CreativeAcceptedRegionSnapshotV1 } from '@/lib/automation/agent/creative/creativeSessionTypes';
import { reviewedSelectionAlpha8DigestV1 } from '@/lib/automation/agent/local/agentSelectionScopedAdjustmentPlan';
import { createCreativeRegionRegistryV1, creativeAcceptedRegionIsValidV1 } from './reviewedRegion';
import { buildCreativeRegionMaskResourceV1, creativeMaskReadbackMatchesRegionV1 } from './regionalMaskResources';

function fixture(bytes = Uint8Array.from([255, 0, 64, 128, 0, 255])): CreativeAcceptedRegionSnapshotV1 {
  return {
    binding: { acceptanceId: 'region-1', referenceCandidateId: 'reference-1', source: { documentId: 'doc-1', revision: 1, generation: 1, resourceGeneration: 1, snapshotId: 'source-1' }, width: 2, height: 3, maskDigest: reviewedSelectionAlpha8DigestV1(2, 3, bytes)!, sourceGridMapping: 'identity-v1' },
    approvedAlpha8: bytes,
    resourceGeneration: 1,
  };
}

describe('accepted creative region identity and detached bytes', () => {
  it('never admits a shape clone or exposes retained byte ownership', () => {
    const registry = createCreativeRegionRegistryV1();
    const original = fixture();
    const handle = registry.registerRegion(original)!;
    expect(handle).not.toBeNull();
    original.approvedAlpha8[0] = 0;
    const first = registry.resolveRegion(handle)!;
    expect(first.approvedAlpha8[0]).toBe(255);
    first.approvedAlpha8[0] = 0;
    expect(registry.resolveRegion(handle)!.approvedAlpha8[0]).toBe(255);
    expect(registry.resolveRegion({ ...handle })).toBeNull();
    expect(registry.resolveRegion({ kind: 'creative-region-proof-v1', token: {} })).toBeNull();
  });

  it('revokes explicit handles and all retained identities on teardown', () => {
    const registry = createCreativeRegionRegistryV1();
    const one = registry.registerRegion(fixture())!;
    const two = registry.registerRegion(fixture())!;
    registry.revokeRegion(one);
    expect(registry.resolveRegion(one)).toBeNull();
    expect(registry.resolveRegion(two)).not.toBeNull();
    registry.clear();
    expect(registry.resolveRegion(two)).toBeNull();
  });

  it('refuses changed bytes, a stale binding and missing protected/affected support', () => {
    const registry = createCreativeRegionRegistryV1();
    const region = fixture();
    const handle = registry.registerRegion(region)!;
    expect(registry.regionIsCurrent(handle, { ...region.binding, acceptanceId: 'replacement' })).toBe(false);
    expect(registry.regionIsCurrent(handle, { ...region.binding, source: { ...region.binding.source, resourceGeneration: 2 } })).toBe(false);
    region.approvedAlpha8[2] = 2;
    expect(registry.registerRegion(region)).toBeNull();
    expect(creativeAcceptedRegionIsValidV1(fixture(new Uint8Array(6)))).toBe(false);
    expect(creativeAcceptedRegionIsValidV1(fixture(new Uint8Array(6).fill(255)))).toBe(false);
    expect(creativeAcceptedRegionIsValidV1({ ...fixture(), binding: { ...fixture().binding, width: 24_000_001 } })).toBe(false);
  });
});

describe('canonical document rows and native mask resources', () => {
  it('flips exactly once before upload and verifies actual readback in canonical space', () => {
    const region = fixture();
    const mask = buildCreativeRegionMaskResourceV1(region, 'new-layer')!;
    expect(Array.from(mask.data)).toEqual(Array.from(Float32Array.from([0, 1, 64 / 255, 128 / 255, 1, 0])));
    const data = new Uint8Array(24);
    region.approvedAlpha8.forEach((value, index) => data.set([value, value, value, 255], index * 4));
    expect(creativeMaskReadbackMatchesRegionV1(region, { width: 2, height: 3, data })).toBe(true);
    data[0] = 0;
    expect(creativeMaskReadbackMatchesRegionV1(region, { width: 2, height: 3, data })).toBe(false);
    expect(creativeMaskReadbackMatchesRegionV1(region, null)).toBe(false);
    expect(creativeMaskReadbackMatchesRegionV1(region, { width: 3, height: 2, data })).toBe(false);
    expect(buildCreativeRegionMaskResourceV1(region, '')).toBeNull();
  });
});
