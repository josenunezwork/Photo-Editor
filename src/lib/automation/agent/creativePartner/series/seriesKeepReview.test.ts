import { describe, expect, it } from 'vitest';
import { seriesDraftManifestFixtureV1, creativeAssignmentGraphFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import { createCreativeAssignmentDraftV1, digestSeriesDraftManifestV1 } from '@/lib/automation/agent/creativePartner/assignmentCanonical';
import { createSeriesArtifactRegistryV1 } from './seriesArtifactRegistry';
import { createSeriesKeepReviewOwnerV1 } from './seriesKeepReview';

async function fixture() {
  const draft = (await createCreativeAssignmentDraftV1({ assignmentId: 'assignment-1', branchId: 'draft-0', parentBranchId: null, intentRevision: 1, graph: creativeAssignmentGraphFixtureV1() }))!;
  const seed = seriesDraftManifestFixtureV1();
  const evidence = { draftId: draft.branchId, graphDigest: draft.graphDigest, sourceDigest: draft.sourceDigest, outputDigest: 'd'.repeat(64), proofDigest: 'e'.repeat(64) };
  const candidate = { ...seed, targets: seed.targets.map((target, index) => index === 0 ? { documentRefId: target.documentRefId, groupId: target.groupId, disposition: 'ready' as const, sourceHead: { documentRefId: 'target-1', headTileDocumentId: 'library/target-1', headRevisionAtAdd: null, versionCount: 0 }, evidence } : target) };
  const manifest = { ...candidate, manifestDigest: (await digestSeriesDraftManifestV1(candidate))! };
  const nativeTicket = {}; let current = true;
  const registry = createSeriesArtifactRegistryV1({ read: ticket => current && ticket === nativeTicket ? { ...evidence, previewUrl: 'blob:local', previewBytes: 1024 } : null, release: () => { current = false; } });
  const token = (await registry.retain(manifest, 'target-1', draft, nativeTicket))!;
  return { manifest, token, registry, invalidate: () => { current = false; } };
}

describe('exact series Keep review owner', () => {
  it('claims only the displayed exact subset once and rejects cloned private tokens', async () => {
    const data = await fixture();
    const owner = createSeriesKeepReviewOwnerV1({ registry: data.registry, isCurrent: async () => true });
    const reviewed = (await owner.prepare(data.manifest, 'review-1', ['target-1'], [data.token]))!;
    expect(reviewed.review.selectedRefIds).toEqual(['target-1']);
    expect(await owner.claim({ ...reviewed.token })).toBeNull();
    const claim = (await owner.claim(reviewed.token))!;
    expect(claim.artifacts.map(artifact => artifact.documentRefId)).toEqual(['target-1']);
    expect(await owner.claim(reviewed.token)).toBeNull();
    expect(await owner.prepare(data.manifest, 'review-2', ['target-2'], [data.token])).toBeNull();
  });

  it('revokes previous review when selection changes, native evidence expires or Cancel is used', async () => {
    const data = await fixture(); const owner = createSeriesKeepReviewOwnerV1({ registry: data.registry, isCurrent: async () => true });
    const first = (await owner.prepare(data.manifest, 'review-1', ['target-1'], [data.token]))!;
    expect(await owner.prepare(data.manifest, 'review-2', [], [])).toBeNull();
    expect(await owner.claim(first.token)).toBeNull();
    const second = (await owner.prepare(data.manifest, 'review-3', ['target-1'], [data.token]))!;
    data.invalidate();
    expect(await owner.claim(second.token)).toBeNull();
    owner.cancel();
    expect(await owner.claim(second.token)).toBeNull();
  });

  it('does not revive a consumed review after async failure or navigation changes', async () => {
    const data = await fixture(); let shouldThrow = false;
    const owner = createSeriesKeepReviewOwnerV1({ registry: data.registry, isCurrent: async () => { if (shouldThrow) throw new Error('Unavailable'); return true; } });
    const reviewed = (await owner.prepare(data.manifest, 'review-1', ['target-1'], [data.token]))!;
    shouldThrow = true;
    await expect(owner.claim(reviewed.token)).rejects.toThrow('Unavailable');
    shouldThrow = false;
    expect(await owner.claim(reviewed.token)).toBeNull();
    const pending = owner.prepare(data.manifest, 'review-2', ['target-1'], [data.token]);
    owner.dispose();
    expect(await pending).toBeNull();
  });
});
