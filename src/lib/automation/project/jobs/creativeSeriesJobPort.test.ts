import { describe, expect, it, vi } from 'vitest';
import { createCreativeSeriesArtifactRegistryV1, type CreativeSeriesVerifiedArtifactV1 } from './creativeSeriesJobPort';
import type { CreativeSeriesTargetDecisionV1 } from '@/lib/automation/agent/creative/creativeSessionTypes';

function artifact(ref = 'target'): CreativeSeriesVerifiedArtifactV1 {
  return { request: { projectId: 'project', head: { documentRefId: ref, headTileId: 'head', snapshotRevision: 3, groupId: 'group', anchorRefId: 'anchor' }, exposureMilliEv: 100, temperatureOffsetPermille: 10, purpose: 'candidate' }, width: 100, height: 100,
    sourcePixelDigest: 'a'.repeat(64), outputPixelDigest: 'b'.repeat(64), candidateDigest: 'c'.repeat(64), proofDigest: 'd'.repeat(64), previewDigest: 'e'.repeat(64), previewUrl: 'blob:local-preview' };
}
function decision(a: CreativeSeriesVerifiedArtifactV1): Extract<CreativeSeriesTargetDecisionV1, { disposition: 'candidate' }> {
  return { ...a.request.head, disposition: 'candidate', exposureMilliEv: a.request.exposureMilliEv, temperatureOffsetPermille: a.request.temperatureOffsetPermille, candidateDigest: a.candidateDigest, proofDigest: a.proofDigest, previewDigest: a.previewDigest };
}

describe('private full-size series artifact registry', () => {
  it('requires live private membership and exact head/value/proof/preview correlation', () => {
    const registry = createCreativeSeriesArtifactRegistryV1(), a = artifact();
    expect(registry.lookup('project', decision(a))).toBeNull();
    const token = registry.retain(a, () => undefined);
    expect(token).not.toBeNull();
    expect(registry.read({})).toBeNull();
    expect(registry.lookup('project', decision(a))?.outputPixelDigest).toBe(a.outputPixelDigest);
    for (const altered of [{ headTileId: 'later' }, { snapshotRevision: 4 }, { exposureMilliEv: 150 }, { temperatureOffsetPermille: 20 }, { proofDigest: 'f'.repeat(64) }, { previewDigest: 'f'.repeat(64) }, { groupId: 'other' }, { anchorRefId: 'other' }]) {
      expect(registry.lookup('project', { ...decision(a), ...altered })).toBeNull();
    }
    expect(registry.lookup('different-project', decision(a))).toBeNull();
    registry.release(token!);
    expect(registry.lookup('project', decision(a))).toBeNull();
  });

  it('owns the request snapshot and disposes every preview exactly once', () => {
    const registry = createCreativeSeriesArtifactRegistryV1(), a = artifact(), release = vi.fn();
    const token = registry.retain(a, release)!;
    Object.assign(a.request.head, { headTileId: 'mutated-after-render' });
    expect(registry.read(token)?.request.head.headTileId).toBe('head');
    registry.release(token); registry.clear(); registry.release(token);
    expect(release).toHaveBeenCalledTimes(1);
  });

  it('never admits a probe/reference token as a final candidate', () => {
    const registry = createCreativeSeriesArtifactRegistryV1(), a = artifact();
    expect(registry.retain({ ...a, request: { ...a.request, purpose: 'probe' } }, () => undefined)).not.toBeNull();
    expect(registry.lookup('project', decision(a))).toBeNull();
    expect(registry.retain({ ...a, request: { ...a.request, purpose: 'reference' } }, () => undefined)).toBeNull();
    const reference = { ...a, request: { ...a.request, purpose: 'reference' as const, exposureMilliEv: 0, temperatureOffsetPermille: 0 } };
    expect(registry.retain(reference, () => undefined)).not.toBeNull();
    expect(registry.lookup('project', decision(reference))).toBeNull();
  });

  it('bounds source pixels, parameter grammar, candidate count and simultaneous probes', () => {
    const registry = createCreativeSeriesArtifactRegistryV1(), a = artifact();
    expect(registry.retain({ ...a, width: 3_000_001, height: 1 }, () => undefined)).toBeNull();
    expect(registry.retain({ ...a, request: { ...a.request, exposureMilliEv: 800 } }, () => undefined)).toBeNull();
    expect(registry.retain({ ...a, request: { ...a.request, temperatureOffsetPermille: 15 } }, () => undefined)).toBeNull();
    for (let index = 0; index < 23; index++) expect(registry.retain(artifact(`target-${index}`), () => undefined)).not.toBeNull();
    expect(registry.retain(artifact('overflow'), () => undefined)).toBeNull();
    const probe = { ...a, request: { ...a.request, purpose: 'probe' as const } };
    expect(registry.retain(probe, () => undefined)).not.toBeNull();
    expect(registry.retain(probe, () => undefined)).toBeNull();
    registry.clear();
    expect(registry.retain(artifact(), () => undefined)).not.toBeNull();
  });
});
