import { describe, expect, it, vi } from 'vitest';
import { creativeAssignmentGraphFixtureV1, seriesDraftManifestFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import { createCreativeAssignmentDraftV1, digestSeriesDraftManifestV1 } from '@/lib/automation/agent/creativePartner/assignmentCanonical';
import { createSeriesArtifactRegistryV1 } from './seriesArtifactRegistry';

async function fixture() {
  const draft = (await createCreativeAssignmentDraftV1({ assignmentId: 'assignment-1', branchId: 'draft-0', parentBranchId: null, intentRevision: 1, graph: creativeAssignmentGraphFixtureV1() }))!;
  const seed = seriesDraftManifestFixtureV1();
  const evidence = { draftId: draft.branchId, graphDigest: draft.graphDigest, sourceDigest: draft.sourceDigest, outputDigest: 'd'.repeat(64), proofDigest: 'e'.repeat(64) };
  const manifest = { ...seed, targets: seed.targets.map((target, index) => index === 0 ? { ...target, disposition: 'ready' as const, sourceHead: { documentRefId: 'target-1', headTileDocumentId: 'library/target-1', headRevisionAtAdd: null, versionCount: 0 }, evidence } : target) };
  return { draft, evidence, manifest: { ...manifest, manifestDigest: (await digestSeriesDraftManifestV1(manifest))! } };
}

describe('series artifact membership', () => {
  it('requires native membership plus exact graph/proof correlation and rejects copied handles', async () => {
    const data = await fixture(); const ticket = Object.freeze({});
    const proof = { ...data.evidence, previewUrl: 'blob:local-preview', previewBytes: 1024 };
    const read = vi.fn((candidate: object) => candidate === ticket ? proof : null);
    const release = vi.fn(); const registry = createSeriesArtifactRegistryV1({ read, release });
    expect(await registry.retain(data.manifest, 'target-1', data.draft, {})).toBeNull();
    const token = (await registry.retain(data.manifest, 'target-1', data.draft, ticket))!;
    expect(registry.read({ ...token })).toBeNull();
    expect(registry.read(token)?.draft).toEqual(data.draft);
    expect(await registry.retain(data.manifest, 'target-1', data.draft, ticket)).toBeNull();
    proof.outputDigest = 'f'.repeat(64);
    expect(registry.read(token)).toBeNull();
    registry.release(token); registry.release(token); registry.dispose();
    expect(release).toHaveBeenCalledExactlyOnceWith(ticket);
    expect(registry.read(token)).toBeNull();
  });

  it('rejects forged manifests, graph substitutions and oversized or remote previews', async () => {
    const data = await fixture();
    const proof = { ...data.evidence, previewUrl: 'blob:local', previewBytes: 1024 };
    const registry = createSeriesArtifactRegistryV1({ read: () => proof, release: () => {} });
    expect(await registry.retain({ ...data.manifest, projectUpdatedAt: 101 }, 'target-1', data.draft, {})).toBeNull();
    expect(await registry.retain(data.manifest, 'target-1', { ...data.draft, sourceDigest: 'f'.repeat(64) }, {})).toBeNull();
    proof.previewUrl = 'https://remote.invalid/photo';
    expect(await registry.retain(data.manifest, 'target-1', data.draft, {})).toBeNull();
    proof.previewUrl = 'blob:local'; proof.previewBytes = 256 * 1024 + 1;
    expect(await registry.retain(data.manifest, 'target-1', data.draft, {})).toBeNull();
  });

  it('enforces the aggregate preview ceiling without evicting existing reviewed artifacts', async () => {
    const seed = seriesDraftManifestFixtureV1();
    const refs = Array.from({ length: 17 }, (_, index) => `target-${index}`);
    const drafts = await Promise.all(refs.map((ref, index) => createCreativeAssignmentDraftV1({ assignmentId: 'assignment-1', branchId: `draft-${index}`, parentBranchId: null, intentRevision: 1, graph: creativeAssignmentGraphFixtureV1() })));
    const targets = refs.map((documentRefId, index) => ({ documentRefId, groupId: 'group-1', disposition: 'ready' as const,
      sourceHead: { documentRefId, headTileDocumentId: `library/${documentRefId}`, headRevisionAtAdd: null, versionCount: 0 },
      evidence: { draftId: drafts[index]!.branchId, graphDigest: drafts[index]!.graphDigest, sourceDigest: drafts[index]!.sourceDigest, outputDigest: 'd'.repeat(64), proofDigest: 'e'.repeat(64) } }));
    const candidate = { ...seed, scope: { ...seed.scope, targetRefIds: [...refs] }, targets,
      groups: [{ groupId: 'group-1', anchorRefId: refs[0]!, targetRefIds: [...refs] }] };
    const manifest = { ...candidate, manifestDigest: (await digestSeriesDraftManifestV1(candidate))! };
    const tickets = refs.map(() => ({}));
    const registry = createSeriesArtifactRegistryV1({ read: ticket => {
      const index = tickets.indexOf(ticket);
      return index < 0 ? null : { ...targets[index]!.evidence, previewUrl: `blob:local-${index}`, previewBytes: 256 * 1024 };
    }, release: () => {} });
    const handles: object[] = [];
    for (let index = 0; index < 16; index++) handles.push((await registry.retain(manifest, refs[index]!, drafts[index]!, tickets[index]!))!);
    expect(handles.every(Boolean)).toBe(true);
    expect(await registry.retain(manifest, refs[16]!, drafts[16]!, tickets[16]!)).toBeNull();
    expect(registry.read(handles[0]!)).not.toBeNull();
    registry.release(handles[0]!);
    expect(await registry.retain(manifest, refs[16]!, drafts[16]!, tickets[16]!)).not.toBeNull();
    registry.dispose();
  });

  it('does not admit work that resolves after navigation disposal', async () => {
    const data = await fixture(); const release = vi.fn();
    const registry = createSeriesArtifactRegistryV1({ read: () => ({ ...data.evidence, previewUrl: 'blob:local', previewBytes: 1 }), release });
    const pending = registry.retain(data.manifest, 'target-1', data.draft, {});
    registry.dispose();
    expect(await pending).toBeNull();
    // Rejected admission leaves the native ticket with its original host owner.
    expect(release).not.toHaveBeenCalled();
  });
});
