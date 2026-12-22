import { sha256Text } from '@/lib/automation/core/digest';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearCreativeExampleDataV1, deleteProject, runImageMethodTransaction, saveProject } from '@/lib/library/libraryDb';
import { forgetProjectContextV1 } from '@/lib/library/creativeContinuityDb';
import { digestGeneralImageMethodQualificationScope, issueGeneralImageMethodQualification } from './methodQualification';
import { digestGeneralImageMethodDefinition } from './methodProtocol';
import { appendProjectMethodLearning, removeProjectMethodLearning, deleteProjectMethod, listProjectMethods, saveProjectMethod, verifyProjectMethodEvidence } from './methodLibrary';
import type { GeneralImageMethodDefinition, GeneralImageMethodVersion } from './methodTypes';
import type { GeneralImageMethodLearningObservation } from './methodLearning';
import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { isIssuedGeneralImageMethodRegionPreparationSummary, parseGeneralImageMethodRegionPreparationReceipt, issueGeneralImageMethodRegionPreparationSummary } from './methodRegionPreparationProtocol';
import type { GeneralImageMethodRegionPreparationSummary } from './methodRegionPreparationTypes';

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
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

async function currentMethods() {
  const loaded = await listProjectMethods('project');
  if (loaded.status !== 'ready') throw new Error('Missing saved method fixture.');
  return loaded;
}
async function savedLearning() {
  const initial = await currentMethods();
  expect(await saveManuallyAcceptedMethod('project', initial.fence, method, () => true,
    { basis: 'human', requirementCount: 1, sourceDigest: 'a'.repeat(64) })).toEqual({ status: 'saved' });
  return currentMethods();
}
function observation(summary = 'The effect needs a smaller strength.'): GeneralImageMethodLearningObservation {
  return { methodId: method.methodId, contentDigest: method.contentDigest, outcome: 'failed-here', reason: 'critic-rejected',
    conditions: { artifactKind: 'python', referenceCount: 0, targetMode: 'whole-image', protectedArea: false }, reviewBasis: 'routine', summary };
}
async function rawMethod() {
  return runImageMethodTransaction('project', 'readonly', (_identity, rows) => rows.find(value => typeof value === 'object' && value !== null && 'version' in value) as Record<string, unknown>);
}
async function replaceSidecar(learningObservations: unknown) {
  await runImageMethodTransaction('project', 'readwrite', (_identity, rows, store) => {
    const row = rows.find(value => typeof value === 'object' && value !== null && 'version' in value) as Record<string, unknown>;
    store.put({ ...row, learningObservations });
  });
}
function qualificationBytes(row: Record<string, unknown>): string {
  const { learningObservations: _learning, ...base } = row;
  return JSON.stringify(base);
}

const preparationModel = { modelId: 'sam-3.1', checkpointSha256: '1'.repeat(64), executionRevision: 'sam31-text-v1' };
async function regionalVersion(): Promise<GeneralImageMethodVersion> {
  const regional: GeneralImageMethodDefinition = { ...definition, schema: 'general-image-method-v3', referenceSlots: [],
    artifact: { kind: 'python', program: 'def edit(images, context): pass' },
    regionPreparation: { kind: 'sam-text', model: preparationModel, queryParts: [{ kind: 'literal', text: 'the fabric' }], matches: 'exactly-one', target: 'inside' } };
  return { ...method, definition: regional, contentDigest: await digestGeneralImageMethodDefinition(regional) };
}
function issuedPreparation(version: GeneralImageMethodVersion, sourceDigest = 'a'.repeat(64)): GeneralImageMethodRegionPreparationSummary {
  const preparation = issueGeneralImageMethodRegionPreparationSummary({ methodContentDigest: version.contentDigest,
    originalInvocationDigest: 'b'.repeat(64), resolvedInvocationDigest: 'c'.repeat(64), sourceDigest, sourceSha256: sourceDigest,
    protectionDigest: null, effectiveMaskSha256: 'd'.repeat(64), model: preparationModel, completedOperations: 1, proofRevision: 'sam-support-reuse-v1', logicalOperations: 1, supportOrigin: 'computed', originPreparationId: `computed-${sourceDigest.slice(0, 12)}`, supportKey: sourceDigest });
  if (!preparation) throw new Error('Invalid preparation fixture.');
  return preparation;
}
async function preparationQualification(version: GeneralImageMethodVersion, preparation: GeneralImageMethodRegionPreparationSummary) {
  const qualification = issueGeneralImageMethodQualification({ schema: 'general-image-method-qualification-v1', methodContentDigest: version.contentDigest,
    serviceContextDigest: null, scopeDigest: await digestGeneralImageMethodQualificationScope({ goal: 'Warm the fabric', visualRequirements: [{ id: 'req-1', text: 'Warm fabric' }] }),
    sourceDigest: preparation.sourceDigest, candidateDigest: 'e'.repeat(64), preparation, basis: 'human', expertReceipt: null });
  if (!qualification) throw new Error('Invalid prepared qualification fixture.');
  return qualification;
}

describe('prepared method evidence persistence', () => {
  it('reads qualified historical V3 rows without rewriting proof bytes or issuing live preparation', async () => {
    const initial = await currentMethods();
    expect(await saveManuallyAcceptedMethod('project', initial.fence, method, () => true,
      { basis: 'human', requirementCount: 1, sourceDigest: 'a'.repeat(64) })).toEqual({ status: 'saved' });
    const version = { ...await regionalVersion(), methodId: 'regional-method' };
    const historical = { methodContentDigest: version.contentDigest, originalInvocationDigest: 'b'.repeat(64), resolvedInvocationDigest: 'c'.repeat(64), sourceDigest: 'a'.repeat(64), sourceSha256: 'a'.repeat(64), protectionDigest: null, effectiveMaskSha256: 'd'.repeat(64), model: preparationModel, completedOperations: 1 };
    const qualification = await preparationQualification(version, historical);
    const evidence = { basis: 'human' as const, requirementCount: 1, sourceDigest: historical.sourceDigest, qualification, preparation: historical };
    const evidenceDigest = await sha256Text(canonicalStableJson([version.methodId, version.contentDigest, evidence.basis, evidence.requirementCount, evidence.sourceDigest, null, qualification, historical],
      { maxDepth: 12, maxNodes: 400, maxStringCodeUnits: 14000, maxUtf8Bytes: 50000 }), { domain: 'general-image-method-evidence-v4' });
    const row = { id: JSON.stringify(['image-method', 'project', version.methodId, version.contentDigest]), projectId: 'project', version, evidence, evidenceDigest };
    await runImageMethodTransaction('project', 'readwrite', (_identity, _rows, store) => store.put(row));
    const loaded = await currentMethods();
    expect(loaded.methods).toHaveLength(2);
    const selected = loaded.selectedEvidence.find(item => item.methodId === version.methodId)!;
    expect(selected.preparation).toEqual(historical);
    expect(verifyProjectMethodEvidence(loaded.selectedEvidence)).toBe(true);
    expect(isIssuedGeneralImageMethodRegionPreparationSummary(selected.preparation)).toBe(false);
    expect(issueGeneralImageMethodRegionPreparationSummary(selected.preparation)).toBeNull();
    expect(parseGeneralImageMethodRegionPreparationReceipt({ ...selected.preparation, schema: 'general-image-method-region-preparation-v1', preparationId: 'old', taskId: 'new-task', intentEpoch: 0, targetRegionId: 'region' })).toBeNull();
    expect(await saveProjectMethod('project', loaded.fence, version, () => true, { ...evidence, qualification: selected.qualification, preparation: selected.preparation })).toEqual({ status: 'invalid' });
    const unchanged = await runImageMethodTransaction('project', 'readonly', (_identity, rows) => rows.find(value => typeof value === 'object' && value !== null && 'id' in value && value.id === row.id));
    expect(JSON.stringify(unchanged)).toBe(JSON.stringify(row));
  });

  it('saves current same-task reuse with logical charges and reloads only historical evidence identity', async () => {
    const version = await regionalVersion(); const initial = await currentMethods();
    const computed = issuedPreparation(version); const qualification = await preparationQualification(version, computed);
    const reused = issueGeneralImageMethodRegionPreparationSummary({ ...computed, completedOperations: 0, logicalOperations: 1, supportOrigin: 'same-task-reuse' })!;
    expect(reused).not.toBeNull();
    const wrongLogicalCharge = issueGeneralImageMethodRegionPreparationSummary({ ...reused, logicalOperations: 2 })!;
    expect(await saveProjectMethod('project', initial.fence, version, () => true, { basis: 'human', requirementCount: 1, sourceDigest: reused.sourceDigest, qualification, preparation: wrongLogicalCharge })).toEqual({ status: 'invalid' });
    expect(await saveProjectMethod('project', initial.fence, version, () => true, { basis: 'human', requirementCount: 1, sourceDigest: reused.sourceDigest, qualification, preparation: reused })).toEqual({ status: 'saved' });
    const row = await rawMethod();
    const loaded = await currentMethods();
    const evidence = loaded.evidence[0]!.summary;
    expect(evidence.preparation?.completedOperations).toBe(0);
    expect(evidence.preparation?.logicalOperations).toBe(1);
    expect(verifyProjectMethodEvidence(loaded.selectedEvidence)).toBe(true);
    expect(isIssuedGeneralImageMethodRegionPreparationSummary(evidence.preparation)).toBe(false);
    expect(await saveProjectMethod('project', loaded.fence, version, () => true, evidence)).toEqual({ status: 'invalid' });
    expect(JSON.stringify(await rawMethod())).toBe(JSON.stringify(row));
    expect(await saveProjectMethod('project', loaded.fence, version, () => true, { ...evidence, preparation: reused })).toEqual({ status: 'existing' });
  });

  it('retains original qualification preparation while current accepted reuse gets its own source-bound V4 evidence', async () => {
    const version = await regionalVersion(); const initial = await currentMethods();
    const first = issuedPreparation(version); const qualification = await preparationQualification(version, first);
    expect(await saveProjectMethod('project', initial.fence, version, () => true,
      { basis: 'human', requirementCount: 1, sourceDigest: first.sourceDigest, qualification, preparation: first })).toEqual({ status: 'saved' });
    const originalQualification = JSON.stringify((await rawMethod()).evidence);
    const second = issuedPreparation(version, 'f'.repeat(64));
    expect(await saveProjectMethod('project', initial.fence, version, () => true,
      { basis: 'human', requirementCount: 1, sourceDigest: second.sourceDigest, qualification, preparation: second })).toEqual({ status: 'existing' });
    const loaded = await currentMethods(); const evidence = loaded.evidence[0]!.summary;
    expect(evidence.qualification?.preparation?.sourceDigest).toBe(first.sourceDigest);
    expect(evidence.preparation?.sourceDigest).toBe(second.sourceDigest);
    expect(JSON.stringify(evidence.qualification)).toBe(JSON.stringify(JSON.parse(originalQualification).qualification));
    expect(loaded.selectedEvidence[0]?.preparation).toEqual(second);
    expect(verifyProjectMethodEvidence(loaded.selectedEvidence)).toBe(true);
    expect(verifyProjectMethodEvidence(loaded.selectedEvidence.map(item => ({ ...item, preparation: { ...second } })))).toBe(false);
    const expected = await sha256Text(canonicalStableJson([version.methodId, version.contentDigest, 'human', 1, second.sourceDigest, null,
      evidence.qualification, evidence.preparation], { maxDepth: 12, maxNodes: 400, maxStringCodeUnits: 14000, maxUtf8Bytes: 50000 }), { domain: 'general-image-method-evidence-v4' });
    expect((await rawMethod()).evidenceDigest).toBe(expected);
  });

  it('refuses missing, reconstructed, wrong-source and wrong-model preparation without manufacturing proof for legacy methods', async () => {
    const version = await regionalVersion(); const initial = await currentMethods();
    const preparation = issuedPreparation(version); const qualification = await preparationQualification(version, preparation);
    const base = { basis: 'human' as const, requirementCount: 1, sourceDigest: preparation.sourceDigest, qualification, preparation };
    expect(await saveProjectMethod('project', initial.fence, version, () => true, { ...base, preparation: undefined })).toEqual({ status: 'invalid' });
    expect(await saveProjectMethod('project', initial.fence, version, () => true, { ...base, preparation: { ...preparation } })).toEqual({ status: 'invalid' });
    expect(await saveProjectMethod('project', initial.fence, version, () => true, { ...base, sourceDigest: 'f'.repeat(64) })).toEqual({ status: 'invalid' });
    const wrongModel = issueGeneralImageMethodRegionPreparationSummary({ ...preparation, model: { ...preparationModel, checkpointSha256: '2'.repeat(64) } })!;
    expect(await saveProjectMethod('project', initial.fence, version, () => true, { ...base, preparation: wrongModel })).toEqual({ status: 'invalid' });
    expect(await saveManuallyAcceptedMethod('project', initial.fence, version, () => true,
      { basis: 'human', requirementCount: 1, sourceDigest: preparation.sourceDigest })).toEqual({ status: 'invalid' });
    expect(await saveProjectMethod('project', initial.fence, method, () => true, base)).toEqual({ status: 'invalid' });
    expect((await currentMethods()).methods).toEqual([]);
  });

  it('preserves the original non-preparation V3 evidence hash formula and rejects tampered preparation rows', async () => {
    const loaded = await savedLearning(); const oldRow = await rawMethod();
    const oldEvidence = loaded.evidence[0]!.summary;
    const expected = await sha256Text(canonicalStableJson([method.methodId, method.contentDigest, oldEvidence.basis, oldEvidence.requirementCount,
      oldEvidence.sourceDigest ?? null, oldEvidence.serviceContextDigest ?? null, oldEvidence.qualification],
    { maxDepth: 12, maxNodes: 400, maxStringCodeUnits: 14000, maxUtf8Bytes: 50000 }), { domain: 'general-image-method-evidence-v3' });
    expect(oldRow.evidenceDigest).toBe(expected);
    await deleteProjectMethod('project', loaded.fence, method.methodId, method.contentDigest);
    const refreshed = await currentMethods();
    const version = await regionalVersion(); const preparation = issuedPreparation(version); const qualification = await preparationQualification(version, preparation);
    expect(await saveProjectMethod('project', refreshed.fence, version, () => true,
      { basis: 'human', requirementCount: 1, sourceDigest: preparation.sourceDigest, qualification, preparation })).toEqual({ status: 'saved' });
    await runImageMethodTransaction('project', 'readwrite', (_identity, rows, store) => {
      const row = rows.find(value => typeof value === 'object' && value !== null && 'version' in value) as Record<string, unknown>;
      store.put({ ...row, evidence: { ...(row.evidence as object), preparation: { ...preparation, resolvedInvocationDigest: '9'.repeat(64) } } });
    });
    expect(await listProjectMethods('project')).toMatchObject(refusedAsUnreadable);
  });
});

describe('explicit saved-method advisory observations', () => {
  it('appends and removes only the sidecar while qualification, evidence, provenance and definition bytes stay unchanged', async () => {
    const loaded = await savedLearning();
    const originalBytes = qualificationBytes(await rawMethod());
    expect(loaded.learning[0]).toMatchObject({ qualified: true, observations: [], warning: null });
    expect(await appendProjectMethodLearning('project', loaded.fence, loaded.learning[0]!, observation(), () => true)).toEqual({ status: 'appended' });
    const retained = await currentMethods();
    expect(retained.learning[0]?.observations).toEqual([observation()]);
    expect(retained.selectedLearning).toEqual([{ methodId: method.methodId, contentDigest: method.contentDigest, observations: [observation()] }]);
    expect(verifyProjectMethodEvidence(retained.selectedEvidence)).toBe(true);
    expect(qualificationBytes(await rawMethod())).toBe(originalBytes);
    expect(await removeProjectMethodLearning('project', retained.fence, retained.learning[0]!, 0, () => true)).toEqual({ status: 'removed' });
    expect((await currentMethods()).selectedLearning).toEqual([]);
    expect(await rawMethod()).not.toHaveProperty('learningObservations');
    expect(qualificationBytes(await rawMethod())).toBe(originalBytes);
  });

  it('refuses at four retained observations until explicit removal rather than evicting earlier history', async () => {
    let loaded = await savedLearning();
    for (let index = 0; index < 4; index += 1) {
      expect(await appendProjectMethodLearning('project', loaded.fence, loaded.learning[0]!, observation(`Observation ${index}`), () => true)).toEqual({ status: 'appended' });
      loaded = await currentMethods();
    }
    expect(await appendProjectMethodLearning('project', loaded.fence, loaded.learning[0]!, observation('Fifth'), () => true)).toEqual({ status: 'full' });
    expect((await currentMethods()).learning[0]?.observations.map(item => item.summary)).toEqual(['Observation 0', 'Observation 1', 'Observation 2', 'Observation 3']);
    expect(await removeProjectMethodLearning('project', loaded.fence, loaded.learning[0]!, 1, () => true)).toEqual({ status: 'removed' });
    loaded = await currentMethods();
    expect(await appendProjectMethodLearning('project', loaded.fence, loaded.learning[0]!, observation('Fifth'), () => true)).toEqual({ status: 'appended' });
    expect((await currentMethods()).learning[0]?.observations.map(item => item.summary)).toEqual(['Observation 0', 'Observation 2', 'Observation 3', 'Fifth']);
  });

  it('keeps malformed and cyclic sidecars readable with warnings and only clears them by an explicit action', async () => {
    await savedLearning();
    const originalBytes = qualificationBytes(await rawMethod());
    const cyclic: Record<string, unknown> = {}; cyclic.self = cyclic;
    for (const malformed of [[{ ...observation(), contentDigest: 'f'.repeat(64) }], [{ ...observation(), summary: 'x'.repeat(401) }], cyclic]) {
      await replaceSidecar(malformed);
      const loaded = await currentMethods();
      expect(loaded.methods).toEqual([method]);
      expect(loaded.learning[0]).toMatchObject({ observations: [], warning: 'invalid-observations', qualified: true });
      expect(loaded.selectedLearning).toEqual([]);
      expect(await appendProjectMethodLearning('project', loaded.fence, loaded.learning[0]!, observation(), () => true)).toEqual({ status: 'corrupt' });
      expect(await removeProjectMethodLearning('project', loaded.fence, loaded.learning[0]!, 0, () => true)).toEqual({ status: 'invalid' });
      expect(await removeProjectMethodLearning('project', loaded.fence, loaded.learning[0]!, null, () => true)).toEqual({ status: 'removed' });
      expect(qualificationBytes(await rawMethod())).toBe(originalBytes);
    }
  });

  it('does not save an unsaved definition or promote legacy unqualified evidence through observations', async () => {
    const empty = await currentMethods();
    const forged = { methodId: method.methodId, contentDigest: method.contentDigest, observations: [], warning: null, qualified: true };
    expect(await appendProjectMethodLearning('project', empty.fence, forged as never, observation(), () => true)).toEqual({ status: 'invalid' });
    expect((await currentMethods()).methods).toEqual([]);
    await runImageMethodTransaction('project', 'readwrite', (_identity, _rows, store) => {
      store.put({ id: JSON.stringify(['image-method', 'project', method.methodId, method.contentDigest]), projectId: 'project', version: method,
        evidence: { basis: 'human', requirementCount: 1 }, learningObservations: [observation()] });
    });
    const legacy = await currentMethods();
    expect(legacy.learning[0]?.qualified).toBe(false); expect(legacy.selectedLearning).toEqual([]);
    expect(await appendProjectMethodLearning('project', legacy.fence, legacy.learning[0]!, observation(), () => true)).toEqual({ status: 'unqualified' });
    expect(await removeProjectMethodLearning('project', legacy.fence, legacy.learning[0]!, null, () => true)).toEqual({ status: 'unqualified' });
  });

  it('rejects copied tokens, cross-project tokens, mismatched versions and oversized summaries', async () => {
    const loaded = await savedLearning(); const record = loaded.learning[0]!;
    expect(await appendProjectMethodLearning('project', loaded.fence, { ...record }, observation(), () => true)).toEqual({ status: 'invalid' });
    expect(await appendProjectMethodLearning('other', loaded.fence, record, observation(), () => true)).toEqual({ status: 'stale' });
    expect(await appendProjectMethodLearning('project', loaded.fence, record, { ...observation(), contentDigest: 'f'.repeat(64) }, () => true)).toEqual({ status: 'invalid' });
    expect(await appendProjectMethodLearning('project', loaded.fence, record, observation('x'.repeat(401)), () => true)).toEqual({ status: 'invalid' });
    expect((await currentMethods()).learning[0]?.observations).toEqual([]);
  });

  it('compares the exact sidecar before index removal and serializes concurrent appends without losing history', async () => {
    const loaded = await savedLearning(); const record = loaded.learning[0]!;
    const outcomes = await Promise.all([
      appendProjectMethodLearning('project', loaded.fence, record, observation('First'), () => true),
      appendProjectMethodLearning('project', loaded.fence, record, observation('Second'), () => true),
    ]);
    expect(outcomes.map(item => item.status).sort()).toEqual(['appended', 'stale']);
    expect(await removeProjectMethodLearning('project', loaded.fence, record, null, () => true)).toEqual({ status: 'stale' });
    const current = await currentMethods();
    await replaceSidecar([observation('Concurrent replacement')]);
    expect(await removeProjectMethodLearning('project', current.fence, current.learning[0]!, 0, () => true)).toEqual({ status: 'stale' });
    expect((await currentMethods()).learning[0]?.observations[0]?.summary).toBe('Concurrent replacement');
  });

  it('checks Stop inside the final transaction and rejects changes to saved qualification bytes', async () => {
    const loaded = await savedLearning(); const record = loaded.learning[0]!;
    let authorized = true;
    const pending = appendProjectMethodLearning('project', loaded.fence, record, observation(), () => authorized);
    authorized = false;
    expect(await pending).toEqual({ status: 'stale' });
    await runImageMethodTransaction('project', 'readwrite', (_identity, rows, store) => {
      const row = rows.find(value => typeof value === 'object' && value !== null && 'version' in value) as Record<string, unknown>;
      store.put({ ...row, version: { ...method, definition: { ...method.definition, guidance: 'Changed under the old digest.' } } });
    });
    expect(await appendProjectMethodLearning('project', loaded.fence, record, observation(), () => true)).toEqual({ status: 'stale' });
  });

  it.each(['forget', 'erase', 'delete'] as const)('rejects an issued learning write after %s and never recreates removed methods', async action => {
    const loaded = await savedLearning();
    if (action === 'forget') await forgetProjectContextV1({ projectId: 'project', expectedProjectRevision: 1 });
    if (action === 'erase') await clearCreativeExampleDataV1();
    if (action === 'delete') {
      await deleteProject('project');
      await saveProject({ id: 'project', name: 'Replacement', createdAt: 2, updatedAt: 2, documents: [] });
      const replacement = await currentMethods();
      expect(replacement.fence.incarnation).not.toBe(loaded.fence.incarnation);
    }
    expect(await appendProjectMethodLearning('project', loaded.fence, loaded.learning[0]!, observation(), () => true)).toEqual({ status: 'stale' });
    expect((await currentMethods()).methods).toEqual([]);
  });

  it('preserves retained observations through an explicit accepted-evidence refresh and permits normal deletion', async () => {
    const loaded = await savedLearning();
    expect(await appendProjectMethodLearning('project', loaded.fence, loaded.learning[0]!, observation(), () => true)).toEqual({ status: 'appended' });
    expect(await saveManuallyAcceptedMethod('project', loaded.fence, method, () => true,
      { basis: 'human', requirementCount: 1, sourceDigest: 'b'.repeat(64) })).toEqual({ status: 'existing' });
    const refreshed = await currentMethods();
    expect(refreshed.learning[0]?.observations).toEqual([observation()]);
    expect(await deleteProjectMethod('project', refreshed.fence, method.methodId, method.contentDigest)).toEqual({ status: 'deleted' });
    expect(await appendProjectMethodLearning('project', refreshed.fence, refreshed.learning[0]!, observation(), () => true)).toEqual({ status: 'stale' });
  });
});

/** The changed look is never loaded, nor its evidence; it is only named as one this build cannot read. */
const refusedAsUnreadable = { status: 'ready', methods: [], evidence: [], selectedEvidence: [], learning: [], unreadableMethodIds: ['method-1'] };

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
    expect(await listProjectMethods('project')).toMatchObject(refusedAsUnreadable);
  });

  it('refuses context evidence that has no bound source digest', async () => {
    const initial = await listProjectMethods('project'); if (initial.status !== 'ready') throw new Error('missing project');
    const definitionV2: GeneralImageMethodDefinition = { ...definition, schema: 'general-image-method-v2', artifact: { kind: 'image-service', target: 'task-allowed-area', promptParts: [{ kind: 'literal', text: 'Use linen.' }] } };
    const version: GeneralImageMethodVersion = { ...method, definition: definitionV2, contentDigest: await digestGeneralImageMethodDefinition(definitionV2) };
    await runImageMethodTransaction('project', 'readwrite', (_identity, _rows, store) => {
      store.put({ id: JSON.stringify(['image-method', 'project', version.methodId, version.contentDigest]), projectId: 'project', version, evidence: { basis: 'human', requirementCount: 1, serviceContextDigest: 'b'.repeat(64) } });
    });
    expect(await listProjectMethods('project')).toMatchObject(refusedAsUnreadable);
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
    expect(await listProjectMethods('project')).toMatchObject(refusedAsUnreadable);
  });

  it('refuses changed source code under a previously calculated digest', async () => {
    const initial = await listProjectMethods('project'); if (initial.status !== 'ready') throw new Error('missing project');
    expect(await saveManuallyAcceptedMethod('project', initial.fence, { ...method, definition: { ...definition, guidance: 'Tampered.' } }, () => true, { basis: 'human', requirementCount: 1, sourceDigest: 'a'.repeat(64) })).toEqual({ status: 'invalid' });
  });
});

describe('one row that cannot be read', () => {
  async function saveSecond(version: GeneralImageMethodVersion) {
    const { fence } = await currentMethods();
    expect(await saveManuallyAcceptedMethod('project', fence, version, () => true,
      { basis: 'human', requirementCount: 1, sourceDigest: 'a'.repeat(64) })).toEqual({ status: 'saved' });
  }
  const allRows = () => runImageMethodTransaction('project', 'readonly', (_identity, rows) => JSON.stringify(rows));
  async function poison(methodId: string, change: (row: Record<string, unknown>) => Record<string, unknown>) {
    await runImageMethodTransaction('project', 'readwrite', (_identity, rows, store) => {
      const row = rows.find(value => (value as { version?: { methodId?: string } }).version?.methodId === methodId) as Record<string, unknown>;
      store.put(change(row));
    });
  }

  it.each([
    ['a time that is not a number', (row: Record<string, unknown>) => ({ ...row, savedAt: Number.NaN })],
    ['an endless time', (row: Record<string, unknown>) => ({ ...row, savedAt: Number.POSITIVE_INFINITY })],
    ['a time before 1970', (row: Record<string, unknown>) => ({ ...row, savedAt: -1 })],
    ['a member this build does not know', (row: Record<string, unknown>) => ({ ...row, addedLater: true })],
    ['a changed program', (row: Record<string, unknown>) => ({ ...row, version: { ...(row.version as object), definition: { ...definition, guidance: 'Something else.' } } })],
    ['changed evidence', (row: Record<string, unknown>) => ({ ...row, evidenceDigest: '0'.repeat(64) })],
    ['no version at all', (row: Record<string, unknown>) => ({ ...row, version: null })],
    ['a loop', (row: Record<string, unknown>) => { const loop: Record<string, unknown> = { ...row }; loop.version = { ...(row.version as object), provenance: loop }; return loop; }],
  ])('with %s is left out, named and kept, and the other look still loads', async (_name, change) => {
    await savedLearning();
    await saveSecond({ ...method, methodId: 'method-2' });
    await poison('method-2', change);
    const loaded = await currentMethods();
    expect(loaded.methods.map(item => item.methodId)).toEqual(['method-1']);
    expect(loaded.evidence.map(item => item.methodId)).toEqual(['method-1']);
    expect(loaded.selectedEvidence.map(item => item.methodId)).toEqual(['method-1']);
    expect(loaded.unreadableMethodIds).toEqual(['method-2']);
    const kept = await runImageMethodTransaction('project', 'readonly', (_identity, rows) => rows.length);
    expect(kept).toBe(3);
  });

  it('is carried through byte for byte when another look is saved, and still blocks a save of the same look', async () => {
    await savedLearning();
    await saveSecond({ ...method, methodId: 'method-2' });
    await poison('method-2', row => ({ ...row, addedLater: true }));
    const poisoned = () => runImageMethodTransaction('project', 'readonly', (_identity, rows) =>
      JSON.stringify(rows.filter(row => (row as { addedLater?: boolean }).addedLater)));
    const before = await poisoned();
    await saveSecond({ ...method, methodId: 'method-3' });
    expect((await currentMethods()).methods.map(item => item.methodId).sort()).toEqual(['method-1', 'method-3']);
    expect(await poisoned()).toBe(before);
    const all = await allRows();
    const { fence } = await currentMethods();
    expect(await saveManuallyAcceptedMethod('project', fence, { ...method, methodId: 'method-2' }, () => true,
      { basis: 'human', requirementCount: 1, sourceDigest: 'a'.repeat(64) })).toEqual({ status: 'corrupt' });
    expect(await allRows()).toBe(all);
  });

  it('counts a look from a newer version that carries a save time as newer, not as damage', async () => {
    await savedLearning();
    const newer = { ...definition, schema: 'general-image-method-v7' };
    const contentDigest = await sha256Text(canonicalStableJson(newer, { maxDepth: 16, maxNodes: 5000, maxStringCodeUnits: 80000, maxUtf8Bytes: 200000 }), { domain: 'general-image-method-v7' });
    await runImageMethodTransaction('project', 'readwrite', (_identity, _rows, store) => store.put({
      id: JSON.stringify(['image-method', 'project', 'newer', contentDigest]), projectId: 'project', savedAt: Date.UTC(2099, 0, 1), capabilityUpdatedAt: {},
      version: { methodId: 'newer', version: 1, contentDigest, parentDigest: null, definition: newer, provenance: { model: 'on-device', route: 'routine' } },
      evidence: { basis: 'human', requirementCount: 1 },
    }));
    const loaded = await currentMethods();
    expect(loaded.methods.map(item => item.methodId)).toEqual(['method-1']);
    expect(loaded.unavailableMethods).toHaveLength(1);
    expect(loaded.unreadableMethodIds).toBeUndefined();
  });
});
