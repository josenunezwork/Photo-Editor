import { sha256Text } from '@/lib/automation/core/digest';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearCreativeExampleDataV1, deleteProject, runImageMethodTransaction, saveProject } from '@/lib/library/libraryDb';
import { forgetProjectContextV1 } from '@/lib/library/creativeContinuityDb';
import { digestGeneralImageMethodQualificationScope, issueGeneralImageMethodQualification } from './methodQualification';
import { digestGeneralImageMethodDefinition } from './methodProtocol';
import { deleteProjectMethod, listProjectMethods, saveProjectMethod, verifyProjectMethodEvidence } from './methodLibrary';
import type { GeneralImageMethodDefinition, GeneralImageMethodVersion } from './methodTypes';

const definition: GeneralImageMethodDefinition = { schema: 'general-image-method-v1', name: 'Warmth', purpose: 'Warm a photo', appliesWhen: 'Warmer tone requested', excludes: '', guidance: 'Preserve alpha.', parameters: [], referenceSlots: [], artifact: { kind: 'python', program: 'def edit(images, context): pass' } };
let method: GeneralImageMethodVersion;
async function saveManuallyAcceptedMethod(...args: Parameters<typeof saveProjectMethod>): ReturnType<typeof saveProjectMethod> {
  const [projectId, fence, version, stillAuthorized, evidence] = args;
  const qualification = issueGeneralImageMethodQualification({ schema: 'general-image-method-qualification-v1', methodContentDigest: version.contentDigest,
    serviceContextDigest: evidence.serviceContextDigest ?? null,
    scopeDigest: await digestGeneralImageMethodQualificationScope({ goal: 'Warm the photo', visualRequirements: [{ id: 'req-1', text: 'Warmer tones' }] }),
    sourceDigest: evidence.sourceDigest ?? 'a'.repeat(64), candidateDigest: 'd'.repeat(64), basis: 'human', expertReceipt: null });
  if (!qualification) throw new Error('Invalid manually accepted fixture.');
  return saveProjectMethod(projectId, fence, version, stillAuthorized, { ...evidence, basis: 'human', qualification });
}

beforeEach(async () => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  await saveProject({ id: 'project', name: 'Project', createdAt: 1, updatedAt: 1, documents: [] });
  await saveProject({ id: 'other', name: 'Other', createdAt: 1, updatedAt: 1, documents: [] });
  method = { methodId: 'method-1', version: 1, parentDigest: null, contentDigest: await digestGeneralImageMethodDefinition(definition), definition, provenance: { model: 'test-sol', route: 'repair' } };
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('project image methods', () => {
  it('checks project identity, isolates projects and removes explicit records', async () => {
    const initial = await listProjectMethods('project');
    expect(initial.status).toBe('ready'); if (initial.status !== 'ready') return;
    expect(await saveManuallyAcceptedMethod('project', initial.fence, method, () => true, { basis: 'human', requirementCount: 1, sourceDigest: 'a'.repeat(64) })).toEqual({ status: 'saved' });
    expect(await listProjectMethods('project')).toMatchObject({ status: 'ready', methods: [method] });
    expect(await listProjectMethods('other')).toMatchObject({ status: 'ready', methods: [] });
    expect(await deleteProjectMethod('project', initial.fence, method.methodId, method.contentDigest)).toEqual({ status: 'deleted' });
  });
  it('rejects delayed saves after Forget and after Delete with the same project id recreated', async () => {
    const initial = await listProjectMethods('project');
    expect(initial.status).toBe('ready'); if (initial.status !== 'ready') return;
    expect(await saveManuallyAcceptedMethod('project', initial.fence, method, () => true, { basis: 'human', requirementCount: 1, sourceDigest: 'a'.repeat(64) })).toEqual({ status: 'saved' });
    expect(await forgetProjectContextV1({ projectId: 'project', expectedProjectRevision: 1 })).toMatchObject({ code: 'forgotten' });
    expect(await saveManuallyAcceptedMethod('project', initial.fence, method, () => true, { basis: 'human', requirementCount: 1, sourceDigest: 'a'.repeat(64) })).toEqual({ status: 'stale' });
    const fresh = await listProjectMethods('project');
    expect(fresh).toMatchObject({ status: 'ready', methods: [] }); if (fresh.status !== 'ready') return;
    await deleteProject('project');
    await saveProject({ id: 'project', name: 'New project', createdAt: 2, updatedAt: 2, documents: [] });
    expect(await saveManuallyAcceptedMethod('project', fresh.fence, method, () => true, { basis: 'human', requirementCount: 1, sourceDigest: 'a'.repeat(64) })).toEqual({ status: 'stale' });
    expect(await listProjectMethods('project')).toMatchObject({ status: 'ready', methods: [] });
  });
  it('erases methods and fences outstanding writes when local creative data is cleared', async () => {
    const initial = await listProjectMethods('project'); if (initial.status !== 'ready') throw new Error('missing project');
    expect(await saveManuallyAcceptedMethod('project', initial.fence, method, () => true, { basis: 'human', requirementCount: 1, sourceDigest: 'a'.repeat(64) })).toEqual({ status: 'saved' });
    expect(await clearCreativeExampleDataV1()).toBe(true);
    expect(await listProjectMethods('project')).toMatchObject({ status: 'ready', methods: [] });
    expect(await saveManuallyAcceptedMethod('project', initial.fence, method, () => true, { basis: 'human', requirementCount: 1, sourceDigest: 'a'.repeat(64) })).toEqual({ status: 'stale' });
  });
  it('rechecks task authorization inside the final write transaction', async () => {
    const initial = await listProjectMethods('project'); if (initial.status !== 'ready') throw new Error('missing project');
    expect(await saveManuallyAcceptedMethod('project', initial.fence, method, () => false, { basis: 'human', requirementCount: 1, sourceDigest: 'a'.repeat(64) })).toEqual({ status: 'stale' });
    expect(await listProjectMethods('project')).toMatchObject({ status: 'ready', methods: [] });
  });
  it('does not issue prior-evidence tokens when Forget races digest verification', async () => {
    const initial = await listProjectMethods('project'); if (initial.status !== 'ready') throw new Error('missing project');
    expect(await saveManuallyAcceptedMethod('project', initial.fence, method, () => true, { basis: 'human', requirementCount: 1, sourceDigest: 'a'.repeat(64) })).toEqual({ status: 'saved' });
    let release!: () => void; let entered = false;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const subtle = globalThis.crypto.subtle; const original = subtle.digest.bind(subtle);
    const spy = vi.spyOn(subtle, 'digest').mockImplementation(async (...args) => { entered = true; await gate; return original(...args); });
    try {
      const loading = listProjectMethods('project');
      await vi.waitFor(() => expect(entered).toBe(true));
      expect(await forgetProjectContextV1({ projectId: 'project', expectedProjectRevision: 1 })).toMatchObject({ code: 'forgotten' });
      release();
      expect(await loading).toEqual({ status: 'corrupt' });
    } finally { spy.mockRestore(); }
  });

  it('retains the original evidence hash domain when context is absent', async () => {
    const initial = await listProjectMethods('project'); if (initial.status !== 'ready') throw new Error('missing project');
    const evidence = { basis: 'human' as const, requirementCount: 1, sourceDigest: 'a'.repeat(64) };
    const evidenceDigest = await sha256Text(JSON.stringify([method.methodId, method.contentDigest, evidence.basis, evidence.requirementCount, evidence.sourceDigest]), { domain: 'general-image-method-evidence-v1' });
    await runImageMethodTransaction('project', 'readwrite', (_identity, _values, store) => {
      store.put({ id: JSON.stringify(['image-method', 'project', method.methodId, method.contentDigest]), projectId: 'project', version: method, evidence, evidenceDigest });
    });
    expect(await listProjectMethods('project')).toMatchObject({ status: 'ready', methods: [method] });
    const rows = await runImageMethodTransaction('project', 'readonly', (_identity, values) => values);
    const row = rows.find(value => typeof value === 'object' && value !== null && 'version' in value) as unknown as { evidenceDigest: string };
    expect(row.evidenceDigest).toBe(evidenceDigest);
  });

  it('rejects corrupted service context and blocks unauthorized evidence refresh', async () => {
    const definitionV2: GeneralImageMethodDefinition = { ...definition, schema: 'general-image-method-v2', artifact: { kind: 'image-service', target: 'task-allowed-area', promptParts: [{ kind: 'literal', text: 'Use linen.' }] } };
    const version: GeneralImageMethodVersion = { ...method, definition: definitionV2, contentDigest: await digestGeneralImageMethodDefinition(definitionV2) };
    const initial = await listProjectMethods('project'); if (initial.status !== 'ready') throw new Error('missing project');
    const first = { basis: 'human' as const, requirementCount: 1, sourceDigest: 'a'.repeat(64), serviceContextDigest: 'b'.repeat(64) };
    expect(await saveManuallyAcceptedMethod('project', initial.fence, version, () => true, first)).toEqual({ status: 'saved' });
    expect(await saveManuallyAcceptedMethod('project', initial.fence, version, () => false, { ...first, serviceContextDigest: 'c'.repeat(64) })).toEqual({ status: 'stale' });
    const checked = await listProjectMethods('project'); if (checked.status !== 'ready') throw new Error('missing method');
    expect(checked.selectedEvidence[0]?.serviceContextDigest).toBe(first.serviceContextDigest);
    await runImageMethodTransaction('project', 'readwrite', (_identity, rows, store) => {
      const row = rows.find(value => typeof value === 'object' && value !== null && 'version' in value) as unknown as { id: string; evidence: typeof first; evidenceDigest: string };
      store.put({ ...row, evidence: { ...row.evidence, serviceContextDigest: 'c'.repeat(64) } });
    });
    expect(await listProjectMethods('project')).toEqual({ status: 'corrupt' });
  });

  it('refuses context evidence that has no bound source digest', async () => {
    const initial = await listProjectMethods('project'); if (initial.status !== 'ready') throw new Error('missing project');
    const definitionV2: GeneralImageMethodDefinition = { ...definition, schema: 'general-image-method-v2', artifact: { kind: 'image-service', target: 'task-allowed-area', promptParts: [{ kind: 'literal', text: 'Use linen.' }] } };
    const version: GeneralImageMethodVersion = { ...method, definition: definitionV2, contentDigest: await digestGeneralImageMethodDefinition(definitionV2) };
    await runImageMethodTransaction('project', 'readwrite', (_identity, _rows, store) => {
      store.put({ id: JSON.stringify(['image-method', 'project', version.methodId, version.contentDigest]), projectId: 'project', version, evidence: { basis: 'human', requirementCount: 1, serviceContextDigest: 'b'.repeat(64) } });
    });
    expect(await listProjectMethods('project')).toEqual({ status: 'corrupt' });
  });

  it('loads legacy evidence without claiming prior source reuse', async () => {
    const initial = await listProjectMethods('project'); if (initial.status !== 'ready') throw new Error('missing project');
    await runImageMethodTransaction('project', 'readwrite', (_identity, _rows, store) => {
      store.put({ id: JSON.stringify(['image-method', 'project', method.methodId, method.contentDigest]), projectId: 'project', version: method, evidence: { basis: 'human', requirementCount: 1 } });
    });
    const loaded = await listProjectMethods('project');
    expect(loaded).toMatchObject({ status: 'ready', methods: [method], selectedEvidence: [] });
  });

  it('rejects modified source evidence and refuses reconstructed evidence tokens', async () => {
    const initial = await listProjectMethods('project'); if (initial.status !== 'ready') throw new Error('missing project');
    expect(await saveManuallyAcceptedMethod('project', initial.fence, method, () => true, { basis: 'human', requirementCount: 1, sourceDigest: 'a'.repeat(64) })).toEqual({ status: 'saved' });
    const loaded = await listProjectMethods('project'); if (loaded.status !== 'ready') throw new Error('missing method');
    expect(verifyProjectMethodEvidence(loaded.selectedEvidence)).toBe(true);
    expect(verifyProjectMethodEvidence(loaded.selectedEvidence.map(item => ({ ...item })))).toBe(false);
    await runImageMethodTransaction('project', 'readwrite', (_identity, rows, store) => {
      const row = rows.find(value => typeof value === 'object' && value !== null && 'version' in value) as { id: string; projectId: string; version: GeneralImageMethodVersion; evidence: { basis: string; requirementCount: number; sourceDigest: string }; evidenceDigest: string };
      store.put({ ...row, evidence: { ...row.evidence, sourceDigest: 'b'.repeat(64) } });
    });
    expect(await listProjectMethods('project')).toEqual({ status: 'corrupt' });
  });

  it('refuses changed source code under a previously calculated digest', async () => {
    const initial = await listProjectMethods('project'); if (initial.status !== 'ready') throw new Error('missing project');
    expect(await saveManuallyAcceptedMethod('project', initial.fence, { ...method, definition: { ...definition, guidance: 'Tampered.' } }, () => true, { basis: 'human', requirementCount: 1, sourceDigest: 'a'.repeat(64) })).toEqual({ status: 'invalid' });
  });
});
