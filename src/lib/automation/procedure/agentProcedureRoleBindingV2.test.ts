import { beforeEach, describe, expect, it } from 'vitest';
import { createDocument } from '@/model/Document';
import { createGroupLayer, createRasterLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { parseAgentProcedureV2 } from './agentProcedureV2';
import { claimAgentProcedureRoleMutationV2, completeAgentProcedureRoleMutationClaimV2, confirmAgentProcedureRoleBindingV2, createAgentProcedureRoleCandidateSessionForTestV2, executeAgentProcedureRoleSetLayerPropertiesClaimV2, releaseAgentProcedureRoleMutationClaimV2, resolveAgentProcedureRoleV2, revokeAgentProcedureRoleAuthorityV2 } from './agentProcedureRoleBindingV2';

const digest = 'a'.repeat(64), hash = async () => 'b'.repeat(64);
function procedure() { return parseAgentProcedureV2({ version: 'agent-procedure-v2', title: 'Safe role procedure', roles: [{ key: 'base', label: 'Base', accepts: ['raster'] }, { key: 'folder', label: 'Folder', accepts: ['group'] }], steps: [{ id: 'base-edit', title: 'Base edit', tool: 'gimpshop.set_layer_properties', args: { opacityBps: 4200 }, target: { kind: 'layer-role', role: 'base' } }, { id: 'folder-edit', title: 'Folder edit', tool: 'gimpshop.set_layer_properties', args: { visible: true }, target: { kind: 'layer-role', role: 'folder' } }] })!; }
function fixture(revision = 4) { const base = createRasterLayer({ id: 'private-raster-id', name: 'Duplicate', width: 4, height: 4 }); const folder = createGroupLayer({ id: 'private-group-id', name: 'Duplicate', width: 4, height: 4 }); const document = createDocument({ id: 'private-document-id', name: 'Private', width: 4, height: 4, layers: [base, folder], activeLayerId: base.id }); document.revision = revision; return document; }

beforeEach(() => {
  useEditorStore.getState().setDocument(null);
});

describe('V2 symbolic role authority', () => {
  it.each(['bad\u202Elabel', 'bad\u2066label', 'bad\u200Blabel', 'bad\uD800label', 'bad\uE000label'])('rejects display-spoofing candidate copy %j', (name) => {
    const document = fixture(); document.layers[0]!.name = name;
    expect(createAgentProcedureRoleCandidateSessionForTestV2(document, procedure(), digest, 1, 'unicode-safe-nonce'.padEnd(16, 'x'))).toBeNull();
  });
  it('requires explicit one-to-one compatible unlocked candidate choices and never serializes identities', async () => {
    const document = fixture(), session = createAgentProcedureRoleCandidateSessionForTestV2(document, procedure(), digest, 8, 'test-nonce-value'.padEnd(16, 'x'))!;
    expect(session.candidates).toMatchObject([{ token: 'candidate-1', type: 'raster', locked: false, ordinal: 1 }, { token: 'candidate-2', type: 'group', locked: false, ordinal: 1 }]);
    let injectedHashCalls = 0;
    const result = await confirmAgentProcedureRoleBindingV2(session, { base: 'candidate-1', folder: 'candidate-2' }, {
      getSnapshot: () => ({ document, documentEpoch: 8 }),
      // A caller cannot supply a digest implementation (and therefore cannot
      // observe the digest input containing private IDs and nonce).
      sha256: () => { injectedHashCalls += 1; return Promise.resolve('c'.repeat(64)); },
    } as unknown as Readonly<{ getSnapshot: () => Readonly<{ document: typeof document; documentEpoch: number }> }>);
    expect(result.ok).toBe(true); if (!result.ok) return;
    expect(injectedHashCalls).toBe(0);
    const wire = JSON.stringify({ session, candidates: session.candidates, result, authority: result.authority });
    expect(wire).not.toMatch(/private-(?:document|raster|group)-id|test-nonce-value|binding secret|handle|layer-\d/i);
    expect(resolveAgentProcedureRoleV2(result.authority, document, 'base', 8, result.authority.generation)).toEqual({ ok: true, role: 'base', type: 'raster' });
  });

  it('fails closed on clone/epoch ABA, deletion and reorder drift, and only advances after an actual committed mutation', async () => {
    const document = fixture(), session = createAgentProcedureRoleCandidateSessionForTestV2(document, procedure(), digest, 10, 'test-nonce-value'.padEnd(16, 'x'))!;
    const admitted = await confirmAgentProcedureRoleBindingV2(session, { base: 'candidate-1', folder: 'candidate-2' }, { getSnapshot: () => ({ document, documentEpoch: 10 }) }); if (!admitted.ok) throw new Error('fixture admission failed ' + admitted.reason);
    expect(resolveAgentProcedureRoleV2(admitted.authority, { ...document }, 'base', 10, admitted.authority.generation).ok).toBe(false);
    expect(resolveAgentProcedureRoleV2(admitted.authority, document, 'base', 9, admitted.authority.generation)).toMatchObject({ reason: 'epoch-changed' });
    const reordered = { ...document, layers: [document.layers[1]!, document.layers[0]!] };
    expect(resolveAgentProcedureRoleV2(admitted.authority, reordered, 'base', 10, admitted.authority.generation)).toMatchObject({ reason: 'document-changed' });
    useEditorStore.getState().setDocument(document);
    const malformed = claimAgentProcedureRoleMutationV2(admitted.authority, document, 'base', 10, admitted.authority.generation)!;
    await expect(executeAgentProcedureRoleSetLayerPropertiesClaimV2(malformed, document, 10, admitted.authority.generation, null)).resolves.toBeNull();
    expect(completeAgentProcedureRoleMutationClaimV2(malformed, fixture(5), 11)).toMatchObject({ ok: false });
    expect(releaseAgentProcedureRoleMutationClaimV2(malformed)).toBe(true);

    const noOpDocument = fixture();
    const noOpSession = createAgentProcedureRoleCandidateSessionForTestV2(noOpDocument, procedure(), digest, 10, 'no-op-nonce'.padEnd(16, 'x'))!;
    const noOpAdmission = await confirmAgentProcedureRoleBindingV2(noOpSession, { base: 'candidate-1', folder: 'candidate-2' }, { getSnapshot: () => ({ document: noOpDocument, documentEpoch: 10 }) });
    if (!noOpAdmission.ok) throw new Error('no-op admission failed');
    useEditorStore.getState().setDocument(noOpDocument);
    const noOp = claimAgentProcedureRoleMutationV2(noOpAdmission.authority, noOpDocument, 'base', 10, noOpAdmission.authority.generation)!;
    await expect(executeAgentProcedureRoleSetLayerPropertiesClaimV2(noOp, noOpDocument, 10, noOpAdmission.authority.generation, { opacityBps: 10000 })).resolves.toEqual({ code: 'no-op' });
    expect(completeAgentProcedureRoleMutationClaimV2(noOp, fixture(5), 11)).toMatchObject({ ok: false });
    expect(releaseAgentProcedureRoleMutationClaimV2(noOp)).toBe(true);

    const actualDocument = fixture();
    const actualSession = createAgentProcedureRoleCandidateSessionForTestV2(actualDocument, procedure(), digest, 10, 'actual-commit-nonce'.padEnd(16, 'x'))!;
    const actualAdmission = await confirmAgentProcedureRoleBindingV2(actualSession, { base: 'candidate-1', folder: 'candidate-2' }, { getSnapshot: () => ({ document: actualDocument, documentEpoch: 10 }) });
    if (!actualAdmission.ok) throw new Error('actual admission failed');
    useEditorStore.getState().setDocument(actualDocument);
    const claim = claimAgentProcedureRoleMutationV2(actualAdmission.authority, actualDocument, 'base', 10, actualAdmission.authority.generation)!;
    await expect(executeAgentProcedureRoleSetLayerPropertiesClaimV2(claim, actualDocument, 10, actualAdmission.authority.generation, { opacityBps: 4200 })).resolves.toEqual({ code: 'committed', revisionBefore: 4, revisionAfter: 5 });
    const next = useEditorStore.getState().document!;
    const successor = completeAgentProcedureRoleMutationClaimV2(claim, next, 11); expect(successor.ok).toBe(true); if (!successor.ok) return;
    expect(resolveAgentProcedureRoleV2(actualAdmission.authority, actualDocument, 'base', 10, actualAdmission.authority.generation)).toMatchObject({ reason: 'authority-revoked' });
    expect(resolveAgentProcedureRoleV2(successor.authority, next, 'base', 11, successor.authority.generation).ok).toBe(true);
    const parallelSession = createAgentProcedureRoleCandidateSessionForTestV2(next, procedure(), digest, 11, 'post-successor-nonce'.padEnd(16, 'x'))!;
    const parallel = await confirmAgentProcedureRoleBindingV2(parallelSession, { base: 'candidate-1', folder: 'candidate-2' }, { getSnapshot: () => ({ document: next, documentEpoch: 11 }) });
    expect(parallel.ok).toBe(true); if (parallel.ok) { expect(parallel.authority.generation).toBeGreaterThan(successor.authority.generation); expect(resolveAgentProcedureRoleV2(parallel.authority, next, 'base', 11, parallel.authority.generation).ok).toBe(true); }
    const publicWire = JSON.stringify({ result: successor, authority: successor.authority, candidates: actualSession.candidates });
    expect(publicWire).not.toMatch(/private-(?:document|raster|group)-id|actual-commit-nonce|handle|layer-\d/i);
    expect(revokeAgentProcedureRoleAuthorityV2(successor.authority)).toBe(true);
    expect(resolveAgentProcedureRoleV2(successor.authority, next, 'base', 11, successor.authority.generation)).toMatchObject({ reason: 'authority-revoked' });
  });

  it('consumes a session on its first attempt and cannot leak the private V1 binding through its callback', async () => {
    const document = fixture(), session = createAgentProcedureRoleCandidateSessionForTestV2(document, procedure(), digest, 3, 'one-use-nonce'.padEnd(16, 'x'))!;
    const first = confirmAgentProcedureRoleBindingV2(session, { base: 'candidate-1', folder: 'candidate-2' }, { getSnapshot: () => ({ document, documentEpoch: 3 }) });
    const second = await confirmAgentProcedureRoleBindingV2(session, { base: 'candidate-1', folder: 'candidate-2' }, { getSnapshot: () => ({ document, documentEpoch: 3 }) });
    expect(second).toMatchObject({ ok: false });
    const result = await first; if (!result.ok) throw new Error(result.reason);
    const claim = claimAgentProcedureRoleMutationV2(result.authority, document, 'base', 3, result.authority.generation)!;
    expect(claimAgentProcedureRoleMutationV2(result.authority, document, 'base', 3, result.authority.generation)).toBeNull();
    expect(releaseAgentProcedureRoleMutationClaimV2(claim)).toBe(true);
    expect(resolveAgentProcedureRoleV2(result.authority, document, 'base', 3, result.authority.generation)).toMatchObject({ reason: 'authority-revoked' });
  });
});
