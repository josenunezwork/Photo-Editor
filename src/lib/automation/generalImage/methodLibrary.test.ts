import { sha256Text } from '@/lib/automation/core/digest';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runImageMethodTransaction } from '@/lib/library/imageMethodRows';
import { clearCreativeExampleDataV1, deleteProject, saveProject } from '@/lib/library/libraryDb';
import { forgetProjectContextV1 } from '@/lib/library/creativeContinuityDb';
import { digestGeneralImageMethodQualificationScope, issueGeneralImageMethodQualification, isIssuedGeneralImageMethodQualification, type GeneralImageMethodQualification } from './methodQualification';
import { digestGeneralImageMethodDefinition, parseGeneralImageMethodVersion, parseStoredGeneralImageMethodVersion } from './methodProtocol';
import { appendProjectMethodLearning, removeProjectMethodLearning, deleteProjectMethod, listProjectMethods, saveProjectMethod, verifyProjectMethodEvidence, createProjectMethodReader, readProjectMethods, saveProjectRecipeMethod } from './methodLibrary';
import type { GeneralImageMethodDefinition, GeneralImageMethodVersion } from './methodTypes';
import type { GeneralImageMethodLearningObservation } from './methodLearning';
import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { isIssuedGeneralImageMethodRegionPreparationSummary, parseGeneralImageMethodRegionPreparationReceipt, issueGeneralImageMethodRegionPreparationSummary } from './methodRegionPreparationProtocol';
import type { GeneralImageMethodRegionPreparationSummary } from './methodRegionPreparationTypes';
import { digestGeneralImageMethodReferenceWitness } from './methodReferenceWitness';
import { GENERAL_IMAGE_METHOD_PREPARED_REFERENCE_SCHEMA, GENERAL_IMAGE_METHOD_PREPARED_REFERENCE_REVISION } from './methodRegionPreparationTypes';
import type { GeneralImageMethodEvidence } from './methodTypes';
import * as qualificationModule from './methodQualification';
import { sampleTestProof, sampleTestVersion } from './methodSampleTestFixtures';
import { editMethodVersion, methodVersionView } from './methodVersionModel';
import { runMethodSampleTrial, type MethodSampleProof } from './methodSampleProof';
import { GENERAL_IMAGE_METHOD_LIMITS } from './methodTypes';
import { METHOD_MODEL_COPY } from './methodModelCopy';
import { buildMethodCapabilityBindingFromSaved } from './methodRecipeProtocol';
import { buildSavedCapability, CAPABILITY_PROOF_SCHEMA, CAPABILITY_RUNTIME_DIGEST, computeCapabilityOutputDigest, computeCapabilityPhotoDigest, computeCapabilityTaskDigest, finalizeCapabilityProof } from './capability/capabilityProof';
import { CAPABILITY_RUNTIME_ID, CAPABILITY_STD_REVISION, CAPABILITY_VERDICT_REASONS, computeCapabilitySourceDigest } from './capability/capabilityProtocol';
import { openNodeCapabilitySandbox } from '@/../scripts/catalogue/capabilityNodeSandbox';
import { createGeneralImageSupportSetFixture } from '@/test/generalImageSupportSetFixture';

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

describe('methodLibrary.preparedReferenceStorage', () => {
  const hash = (character: string) => character.repeat(64);
  const budget = { maxDepth: 12, maxNodes: 400, maxStringCodeUnits: 14000, maxUtf8Bytes: 50000 };
  const oldDefinition = { schema: 'general-image-method-v1' as const, name: 'Warmth', purpose: 'Warm the photo', appliesWhen: 'A warmer photo is requested', excludes: '', guidance: 'Preserve alpha.', parameters: [], referenceSlots: [], artifact: { kind: 'python' as const, program: 'def edit(images, context): pass' } };
  async function evidenceHash(version: GeneralImageMethodVersion, evidence: GeneralImageMethodEvidence) {
    return sha256Text(canonicalStableJson([version.methodId, version.contentDigest, evidence.basis, evidence.requirementCount, evidence.sourceDigest ?? null, evidence.serviceContextDigest ?? null, evidence.qualification ?? null, evidence.preparation], budget), { domain: 'general-image-method-evidence-v4' });
  }
  async function storedPreparedReference() {
    const definition = { ...oldDefinition, schema: 'general-image-method-v4' as const, referenceSlots: [{ name: 'logo', required: true as const }] as const, regionPreparation: { kind: 'sam-text' as const, model: { modelId: 'sam-3.1', checkpointSha256: hash('a'), executionRevision: 'sam31-text-v1' }, queryParts: [{ kind: 'literal' as const, text: 'truck logo' }], matches: 'exactly-one' as const, target: 'inside' as const } };
    const version = parseStoredGeneralImageMethodVersion({ methodId: 'reference-method', version: 1, parentDigest: null, contentDigest: await digestGeneralImageMethodDefinition(definition), definition, provenance: { model: 'test', route: 'repair' } });
    if (!version) throw new Error('Invalid stored V4 fixture.');
    const referenceWitness = { slotName: 'logo', width: 1, height: 1, pixelDigest: hash('b'), canonicalPngDigest: hash('c'), canonicalPngBytes: 100, decodeRevision: 'general-image-raster-decode-v1' as const };
    const preparation = { methodContentDigest: version.contentDigest, originalInvocationDigest: hash('d'), resolvedInvocationDigest: hash('e'), sourceDigest: hash('f'), sourceSha256: hash('f'), protectionDigest: null, effectiveMaskSha256: hash('1'), model: definition.regionPreparation.model, completedOperations: 1, proofRevision: 'sam-source-reference-v1' as const, logicalOperations: 1, supportOrigin: 'computed' as const, originPreparationId: 'prepared-reference', supportKey: hash('2'), referenceWitness, referenceWitnessDigest: await digestGeneralImageMethodReferenceWitness(referenceWitness) };
    const qualification = { schema: 'general-image-method-qualification-v1' as const, methodContentDigest: version.contentDigest, serviceContextDigest: null, scopeDigest: hash('3'), sourceDigest: preparation.sourceDigest, candidateDigest: hash('4'), preparation: { ...preparation, model: { ...preparation.model }, referenceWitness: { ...preparation.referenceWitness } }, basis: 'human' as const, expertReceipt: null };
    const evidence = { basis: 'human' as const, requirementCount: 1, sourceDigest: preparation.sourceDigest, preparation, qualification } satisfies GeneralImageMethodEvidence;
    return { id: JSON.stringify(['image-method', 'project', version.methodId, version.contentDigest]), projectId: 'project', version, evidence, evidenceDigest: await evidenceHash(version, evidence) };
  }
  async function ready() { const result = await listProjectMethods('project'); if (result.status !== 'ready') throw new Error('Expected readable project methods.'); return result; }
  async function put(row: unknown) { await runImageMethodTransaction('project', 'readwrite', (_identity, _rows, store) => store.put(row)); }
  async function raw() { return runImageMethodTransaction('project', 'readonly', (_identity, rows) => JSON.stringify(rows.filter(value => typeof value === 'object' && value !== null && 'version' in value))); }
  beforeEach(async () => { vi.stubGlobal('indexedDB', new IDBFactory()); await saveProject({ id: 'project', name: 'Project', createdAt: 1, updatedAt: 1, documents: [] }); });
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

  describe('prepared-reference storage-only rollback reader', () => {
    it('reads V4 metadata and evidence inertly without poisoning old methods or rewriting rows', async () => {
      const version = { methodId: 'old-method', version: 1, parentDigest: null, contentDigest: await digestGeneralImageMethodDefinition(oldDefinition), definition: oldDefinition, provenance: { model: 'test', route: 'repair' } };
      await put({ id: JSON.stringify(['image-method', 'project', version.methodId, version.contentDigest]), projectId: 'project', version, evidence: { basis: 'model', requirementCount: 1 } });
      const prepared = await storedPreparedReference(); await put(prepared); const before = await raw();
      const loaded = await ready();
      expect(loaded.methods.map(item => item.methodId)).toEqual(['old-method']);
      expect(loaded.readOnlyHistory).toEqual([{ version: prepared.version, evidence: prepared.evidence, reason: 'requires-prepared-reference-support' }]);
      expect(loaded.selectedEvidence).toEqual([]);
      expect(loaded.learning.map(item => item.methodId)).toEqual(['old-method']);
      expect(loaded.selectedLearning).toEqual([]);
      expect(isIssuedGeneralImageMethodQualification(loaded.readOnlyHistory![0]!.evidence.qualification)).toBe(false);
      expect(isIssuedGeneralImageMethodRegionPreparationSummary(loaded.readOnlyHistory![0]!.evidence.preparation)).toBe(false);
      expect(verifyProjectMethodEvidence([{ methodId: prepared.version.methodId, contentDigest: prepared.version.contentDigest, sourceDigest: prepared.evidence.sourceDigest, preparation: prepared.evidence.preparation, qualification: prepared.evidence.qualification }])).toBe(false);
      expect(parseGeneralImageMethodVersion(prepared.version)).toBeNull();
      expect(await raw()).toBe(before);
    });
    it('refuses V4 saves while allowing old saves alongside unchanged inert V4 rows', async () => {
      const prepared = await storedPreparedReference(); await put(prepared); const before = await raw(); const loaded = await ready();
      const authorization = vi.fn(() => true);
      expect(await saveProjectMethod('project', loaded.fence, prepared.version, authorization, prepared.evidence)).toEqual({ status: 'invalid' });
      expect(authorization).not.toHaveBeenCalled(); expect(await raw()).toBe(before);
      const version: GeneralImageMethodVersion = { methodId: 'old-method', version: 1, parentDigest: null, contentDigest: await digestGeneralImageMethodDefinition(oldDefinition), definition: oldDefinition, provenance: { model: 'test', route: 'repair' } };
      const qualification = issueGeneralImageMethodQualification({ schema: 'general-image-method-qualification-v1', methodContentDigest: version.contentDigest, serviceContextDigest: null, scopeDigest: hash('5'), sourceDigest: hash('6'), candidateDigest: hash('7'), basis: 'human', expertReceipt: null });
      if (!qualification) throw new Error('Invalid old qualification fixture.');
      expect(await saveProjectMethod('project', loaded.fence, version, () => true, { basis: 'human', requirementCount: 1, sourceDigest: hash('6'), qualification })).toEqual({ status: 'saved' });
      const reloaded = await ready(); expect(reloaded.methods).toHaveLength(1); expect(reloaded.readOnlyHistory).toHaveLength(1);
      const stored = await runImageMethodTransaction('project', 'readonly', (_identity, rows) => rows.find(value => typeof value === 'object' && value !== null && 'id' in value && value.id === prepared.id));
      expect(JSON.stringify(stored)).toBe(JSON.stringify(prepared));
    });
    it('exposes V4 selection evidence only for an explicit exact ready capability', async () => {
      const prepared = await storedPreparedReference(); await put(prepared);
      const capability = { version: GENERAL_IMAGE_METHOD_PREPARED_REFERENCE_SCHEMA, executionRevision: GENERAL_IMAGE_METHOD_PREPARED_REFERENCE_REVISION, ready: true, models: [prepared.evidence.preparation.model] };
      for (const unsupported of [undefined, { ...capability, ready: false }, { ...capability, models: [{ ...capability.models[0], executionRevision: 'different' }] }]) {
        const loaded = await listProjectMethods('project', unsupported);
        if (loaded.status !== 'ready') throw new Error('Stored V4 should remain readable.');
        expect(loaded.methods).toEqual([]); expect(loaded.selectedEvidence).toEqual([]); expect(loaded.readOnlyHistory).toHaveLength(1);
      }
      const loaded = await listProjectMethods('project', capability);
      if (loaded.status !== 'ready') throw new Error('Matching capability should expose V4.');
      expect(loaded.methods).toEqual([prepared.version]); expect(loaded.readOnlyHistory).toEqual([]);
      expect(loaded.selectedEvidence).toHaveLength(1); expect(verifyProjectMethodEvidence(loaded.selectedEvidence)).toBe(true);
      expect(isIssuedGeneralImageMethodQualification(loaded.selectedEvidence[0]!.qualification)).toBe(true);
      expect(isIssuedGeneralImageMethodRegionPreparationSummary(loaded.selectedEvidence[0]!.preparation)).toBe(false);
    });

    it('requires original issued reference preparation and qualification in addition to the capability', async () => {
      const prepared = await storedPreparedReference(); const initial = await ready();
      const capability = { version: GENERAL_IMAGE_METHOD_PREPARED_REFERENCE_SCHEMA, executionRevision: GENERAL_IMAGE_METHOD_PREPARED_REFERENCE_REVISION, ready: true, models: [prepared.evidence.preparation.model] };
      expect(await saveProjectMethod('project', initial.fence, prepared.version, () => true, prepared.evidence, capability)).toEqual({ status: 'invalid' });
      const preparation = issueGeneralImageMethodRegionPreparationSummary(prepared.evidence.preparation, capability);
      const qualification = issueGeneralImageMethodQualification(prepared.evidence.qualification, capability);
      if (!preparation || !qualification) throw new Error('Expected issued prepared-reference proof fixtures.');
      const evidence = { ...prepared.evidence, preparation, qualification };
      expect(await saveProjectMethod('project', initial.fence, prepared.version, () => true, evidence)).toEqual({ status: 'invalid' });
      expect(await saveProjectMethod('project', initial.fence, prepared.version, () => true, { ...evidence, preparation: { ...preparation } }, capability)).toEqual({ status: 'invalid' });
      expect(await saveProjectMethod('project', initial.fence, prepared.version, () => true, { ...evidence, qualification: { ...qualification } }, capability)).toEqual({ status: 'invalid' });
      expect(await saveProjectMethod('project', initial.fence, prepared.version, () => false, evidence, capability)).toEqual({ status: 'stale' });
      expect(await saveProjectMethod('project', initial.fence, prepared.version, () => true, evidence, capability)).toEqual({ status: 'saved' });
      const rollbackView = await ready(); expect(rollbackView.methods).toEqual([]); expect(rollbackView.readOnlyHistory).toHaveLength(1);
    });

    it('refuses fresh preparation for a changed reference paired with the old qualification', async () => {
      const prepared = await storedPreparedReference(); const initial = await ready();
      const capability = { version: GENERAL_IMAGE_METHOD_PREPARED_REFERENCE_SCHEMA, executionRevision: GENERAL_IMAGE_METHOD_PREPARED_REFERENCE_REVISION, ready: true, models: [prepared.evidence.preparation.model] };
      const referenceWitness = { ...prepared.evidence.preparation.referenceWitness, pixelDigest: hash('8') };
      const changed = { ...prepared.evidence.preparation, referenceWitness, referenceWitnessDigest: await digestGeneralImageMethodReferenceWitness(referenceWitness) };
      const preparation = issueGeneralImageMethodRegionPreparationSummary(changed, capability);
      const qualification = issueGeneralImageMethodQualification(prepared.evidence.qualification, capability);
      if (!preparation || !qualification) throw new Error('Expected structurally valid issued fixtures.');
      expect(await saveProjectMethod('project', initial.fence, prepared.version, () => true, { ...prepared.evidence, preparation, qualification }, capability)).toEqual({ status: 'invalid' });
      expect((await ready()).methods).toEqual([]);
    });

    it('rejects reference substitution even when the evidence hash is recomputed', async () => {
      const prepared = await storedPreparedReference();
      const referenceWitness = { ...prepared.evidence.preparation!.referenceWitness, slotName: 'different-slot' };
      const evidence = { ...prepared.evidence, preparation: { ...prepared.evidence.preparation!, referenceWitness, referenceWitnessDigest: await digestGeneralImageMethodReferenceWitness(referenceWitness) } };
      await put({ ...prepared, evidence, evidenceDigest: await evidenceHash(prepared.version, evidence) });
      expect(await listProjectMethods('project')).toMatchObject({ status: 'ready', unreadableMethodIds: ['reference-method'], methods: [], evidence: [], selectedEvidence: [], readOnlyHistory: [] });
    });
  });
});

describe('methodLibrary.qualification', () => {
  const hash = (letter: string): string => letter.repeat(64);
  const definition: GeneralImageMethodDefinition = { schema: 'general-image-method-v1', name: 'Warmth', purpose: 'Warm a photo', appliesWhen: 'Warmth requested', excludes: '', guidance: '', parameters: [], referenceSlots: [], artifact: { kind: 'python', program: 'def edit(images, context): pass' } };
  const imageDefinition: GeneralImageMethodDefinition = { ...definition, schema: 'general-image-method-v2', artifact: { kind: 'image-service', target: 'task-allowed-area', promptParts: [{ kind: 'literal', text: 'Warm the fabric.' }] } };
  const scope = { goal: 'Warm the photo', visualRequirements: [{ id: 'req-1', text: 'Warmer tones' }] };
  const expertReceipt = { taskId: 'task-1', intentEpoch: 0, policyId: hash('a'), route: 'expert-critic' as const, model: 'qualified-expert', reservedMicros: 1000,
    usage: { inputTokens: 20, outputTokens: 10, cachedInputTokens: 0, cacheWriteTokens: 0, estimatedCostMicros: 50 } };
  const project = (createdAt = 1) => ({ id: 'project', name: 'Project', createdAt, updatedAt: createdAt, documents: [] });
  let method: GeneralImageMethodVersion;
  beforeEach(async () => {
    vi.stubGlobal('indexedDB', new IDBFactory());
    await saveProject(project());
    method = { methodId: 'method-1', version: 1, parentDigest: null, contentDigest: await digestGeneralImageMethodDefinition(definition), definition, provenance: { model: 'creator', route: 'repair' } };
  });
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });
  async function ready() { const result = await listProjectMethods('project'); if (result.status !== 'ready') throw new Error('Missing project.'); return result; }
  async function strongEvidence(version = method, basis: 'expert' | 'human' = 'expert', sourceDigest = hash('a'), candidateDigest = hash('b')): Promise<GeneralImageMethodEvidence> {
    const qualification = issueGeneralImageMethodQualification({ schema: 'general-image-method-qualification-v1', methodContentDigest: version.contentDigest,
      serviceContextDigest: version.definition.artifact.kind === 'image-service' ? hash('c') : null,
      scopeDigest: await digestGeneralImageMethodQualificationScope(scope), sourceDigest, candidateDigest, basis, expertReceipt: basis === 'expert' ? expertReceipt : null });
    if (!qualification) throw new Error('Invalid accepted fixture.');
    return { basis: basis === 'expert' ? 'model' : 'human', requirementCount: 1, sourceDigest,
      ...(qualification.serviceContextDigest ? { serviceContextDigest: qualification.serviceContextDigest } : {}), qualification };
  }
  async function rows() { return runImageMethodTransaction('project', 'readonly', (_identity, values) => values); }
  interface StoredRow { id: string; projectId: string; version: GeneralImageMethodVersion; evidence: GeneralImageMethodEvidence; evidenceDigest: string }
  async function stored(): Promise<StoredRow> {
    const row = (await rows()).find(value => typeof value === 'object' && value !== null && 'version' in value);
    if (!row) throw new Error('Missing saved method.'); return row as StoredRow;
  }
  async function seedLegacy(version: GeneralImageMethodVersion, evidence: GeneralImageMethodEvidence): Promise<string> {
    const parts = [version.methodId, version.contentDigest, evidence.basis, evidence.requirementCount, evidence.sourceDigest ?? null,
      ...(evidence.serviceContextDigest === undefined ? [] : [evidence.serviceContextDigest])];
    const evidenceDigest = await sha256Text(JSON.stringify(parts), { domain: evidence.serviceContextDigest === undefined ? 'general-image-method-evidence-v1' : 'general-image-method-evidence-v2' });
    await runImageMethodTransaction('project', 'readwrite', (_identity, _values, store) => {
      store.put({ id: JSON.stringify(['image-method', 'project', version.methodId, version.contentDigest]), projectId: 'project', version, evidence, evidenceDigest });
    });
    return evidenceDigest;
  }
  function deferred() { let resolve!: () => void; const promise = new Promise<void>(done => { resolve = done; }); return { promise, resolve }; }

  describe('saved method qualification', () => {
    it.each(['python', 'image-service'] as const)('preserves legacy %s definition and evidence digest bytes without promoting qualification', async kind => {
      const version = kind === 'python' ? method : { ...method, definition: imageDefinition, contentDigest: await digestGeneralImageMethodDefinition(imageDefinition) };
      const evidence: GeneralImageMethodEvidence = { basis: 'model', requirementCount: 1, sourceDigest: hash('a'), ...(kind === 'image-service' ? { serviceContextDigest: hash('c') } : {}) };
      await ready(); const expected = await seedLegacy(version, evidence); const before = JSON.stringify(await stored());
      const issuer = vi.spyOn(qualificationModule, 'issueGeneralImageMethodQualification');
      const loaded = await ready();
      expect(loaded.methods[0]).toEqual(version); expect(loaded.evidence[0]?.summary).toEqual(evidence);
      expect(loaded.selectedEvidence[0]?.qualification).toBeUndefined(); expect(issuer).not.toHaveBeenCalled();
      expect((await stored()).evidenceDigest).toBe(expected); expect(JSON.stringify(await stored())).toBe(before);
      expect(await saveProjectMethod('project', loaded.fence, version, () => true, evidence)).toEqual({ status: 'invalid' });
    });

    it.each(['model', 'human'] as const)('requires original host-issued qualification for every new %s save', async basis => {
      const initial = await ready();
      const evidence = await strongEvidence(method, basis === 'model' ? 'expert' : 'human');
      const { qualification: _qualification, ...unqualified } = evidence;
      expect(await saveProjectMethod('project', initial.fence, method, () => true, unqualified)).toEqual({ status: 'invalid' });
      expect(await saveProjectMethod('project', initial.fence, method, () => true, { ...evidence, qualification: { ...evidence.qualification! } })).toEqual({ status: 'invalid' });
      expect(await saveProjectMethod('project', initial.fence, method, () => true, evidence)).toEqual({ status: 'saved' });
      const loaded = await ready(); expect(loaded.evidence[0]?.summary.qualification?.basis).toBe(basis === 'model' ? 'expert' : 'human');
    });

    it('does not upgrade an anonymous Luna acceptance or a structurally plausible unissued expert record', async () => {
      const initial = await ready(); const evidence = await strongEvidence();
      const routine = { ...evidence.qualification!, basis: 'expert', expertReceipt: { ...expertReceipt, route: 'critic' } };
      expect(issueGeneralImageMethodQualification(routine)).toBeNull();
      expect(await saveProjectMethod('project', initial.fence, method, () => true, { ...evidence, qualification: routine as GeneralImageMethodQualification })).toEqual({ status: 'invalid' });
      const plain = JSON.parse(JSON.stringify(evidence)) as GeneralImageMethodEvidence;
      expect(await saveProjectMethod('project', initial.fence, method, () => true, plain)).toEqual({ status: 'invalid' });
      expect((await ready()).methods).toEqual([]);
    });

    it('refreshes strong evidence on the same immutable legacy Python version and uses the qualification digest domain', async () => {
      const initial = await ready(); await seedLegacy(method, { basis: 'model', requirementCount: 1, sourceDigest: hash('a') });
      const evidence = await strongEvidence(method, 'expert', hash('d'), hash('e'));
      expect(await saveProjectMethod('project', initial.fence, method, () => true, evidence)).toEqual({ status: 'existing' });
      const row = await stored(); expect(row.version).toEqual(method); expect(row.evidence).toEqual(evidence);
      expect(row.evidenceDigest).toBe(await sha256Text(canonicalStableJson([method.methodId, method.contentDigest, evidence.basis,
        evidence.requirementCount, evidence.sourceDigest, null, evidence.qualification], { maxDepth: 12, maxNodes: 400, maxStringCodeUnits: 14000, maxUtf8Bytes: 50000 }), { domain: 'general-image-method-evidence-v3' }));
      const changedMetadata = { ...method, version: 2, provenance: { model: 'different-creator', route: 'routine' as const } };
      expect(await saveProjectMethod('project', initial.fence, changedMetadata, () => true, evidence)).toEqual({ status: 'existing' });
      expect((await stored()).version).toEqual(method);
    });

    it('retains the original expert example when fresh routine evidence uses a different source', async () => {
      const initial = await ready(); const evidence = await strongEvidence();
      expect(await saveProjectMethod('project', initial.fence, method, () => true, evidence)).toEqual({ status: 'saved' });
      const loaded = await ready(); const qualification = loaded.selectedEvidence[0]!.qualification!;
      expect(isIssuedGeneralImageMethodQualification(qualification)).toBe(true);
      expect(await saveProjectMethod('project', loaded.fence, method, () => true, { ...evidence, sourceDigest: hash('d'), qualification })).toEqual({ status: 'existing' });
      const refreshed = await ready();
      expect(refreshed.selectedEvidence[0]).toMatchObject({ sourceDigest: hash('d'), qualification: { sourceDigest: hash('a'), candidateDigest: hash('b') } });
    });

    it('retains an accepted native structural example whose flattened source and candidate digests match', async () => {
      const nativeDefinition: GeneralImageMethodDefinition = { ...definition, artifact: { kind: 'composition', plan: { kind: 'source-cutout', regionId: 'method-region', name: 'Subject' }, bindings: [] } };
      const version = { ...method, definition: nativeDefinition, contentDigest: await digestGeneralImageMethodDefinition(nativeDefinition) };
      const initial = await ready(); const evidence = await strongEvidence(version, 'expert', hash('a'), hash('a'));
      expect(await saveProjectMethod('project', initial.fence, version, () => true, evidence)).toEqual({ status: 'saved' });
      expect((await ready()).selectedEvidence[0]?.qualification).toMatchObject({ sourceDigest: hash('a'), candidateDigest: hash('a') });
    });

    it('binds qualification method and context while preserving explicit human acceptance as distinct', async () => {
      const initial = await ready(); const evidence = await strongEvidence(method, 'human');
      const wrongMethod = issueGeneralImageMethodQualification({ ...evidence.qualification!, methodContentDigest: hash('e') })!;
      const wrongContext = issueGeneralImageMethodQualification({ ...evidence.qualification!, serviceContextDigest: hash('c') })!;
      expect(await saveProjectMethod('project', initial.fence, method, () => true, { ...evidence, qualification: wrongMethod })).toEqual({ status: 'invalid' });
      expect(await saveProjectMethod('project', initial.fence, method, () => true, { ...evidence, qualification: wrongContext })).toEqual({ status: 'invalid' });
      const expert = await strongEvidence();
      expect(await saveProjectMethod('project', initial.fence, method, () => true, { ...expert, basis: 'human' })).toEqual({ status: 'invalid' });
      expect(await saveProjectMethod('project', initial.fence, method, () => true, evidence)).toEqual({ status: 'saved' });
      expect((await stored()).evidence.qualification).toMatchObject({ basis: 'human', expertReceipt: null });
    });

    it.each(['sourceDigest', 'candidateDigest', 'scopeDigest', 'methodContentDigest', 'serviceContextDigest', 'expertReceipt'] as const)('refuses tampered persisted qualification %s before issuing proof', async field => {
      const initial = await ready(); const evidence = await strongEvidence();
      expect(await saveProjectMethod('project', initial.fence, method, () => true, evidence)).toEqual({ status: 'saved' });
      const row = await stored(); const q = row.evidence.qualification!;
      const replacement = field === 'expertReceipt' ? { ...expertReceipt, model: 'unvalidated-model' } : hash('f');
      await runImageMethodTransaction('project', 'readwrite', (_identity, _values, store) => {
        store.put({ ...row, evidence: { ...row.evidence, qualification: { ...q, [field]: replacement } } });
      });
      const issuer = vi.spyOn(qualificationModule, 'issueGeneralImageMethodQualification');
      expect(await listProjectMethods('project')).toMatchObject({ status: 'ready', unreadableMethodIds: ['method-1'], methods: [], evidence: [], selectedEvidence: [], readOnlyHistory: [] }); expect(issuer).not.toHaveBeenCalled();
    });

    it('issues only frozen current same-object proofs including nested receipt identity', async () => {
      const initial = await ready(); expect(await saveProjectMethod('project', initial.fence, method, () => true, await strongEvidence())).toEqual({ status: 'saved' });
      const loaded = await ready(); const selected = loaded.selectedEvidence[0]!; const qualification = selected.qualification!;
      expect(loaded.evidence[0]?.summary.qualification).toBe(qualification);
      expect(verifyProjectMethodEvidence(loaded.selectedEvidence)).toBe(true);
      expect(verifyProjectMethodEvidence(loaded.selectedEvidence.map(item => ({ ...item })))).toBe(false);
      expect(Object.isFrozen(selected)).toBe(true); expect(Object.isFrozen(qualification)).toBe(true);
      if (qualification.basis !== 'expert') throw new Error('Missing expert receipt.');
      expect(Object.isFrozen(qualification.expertReceipt)).toBe(true); expect(Object.isFrozen(qualification.expertReceipt.usage)).toBe(true);
      expect(Reflect.set(qualification, 'scopeDigest', hash('f'))).toBe(false);
      expect(Reflect.set(qualification.expertReceipt, 'model', 'changed')).toBe(false);
      expect(Reflect.set(qualification.expertReceipt.usage!, 'estimatedCostMicros', 0)).toBe(false);
      expect(verifyProjectMethodEvidence(loaded.selectedEvidence)).toBe(true);
    });

    it('does not reissue qualification when Forget races hydration digest checks', async () => {
      const initial = await ready(); expect(await saveProjectMethod('project', initial.fence, method, () => true, await strongEvidence())).toEqual({ status: 'saved' });
      const entered = deferred(); const gate = deferred(); const subtle = crypto.subtle; const original = subtle.digest.bind(subtle);
      const issuer = vi.spyOn(qualificationModule, 'issueGeneralImageMethodQualification');
      vi.spyOn(subtle, 'digest').mockImplementation(async (...args) => { entered.resolve(); await gate.promise; return original(...args); });
      const loading = listProjectMethods('project'); await entered.promise;
      expect(await forgetProjectContextV1({ projectId: 'project', expectedProjectRevision: 1 })).toMatchObject({ code: 'forgotten' });
      gate.resolve(); expect(await loading).toEqual({ status: 'corrupt' }); expect(issuer).not.toHaveBeenCalled();
    });

    it.each(['stop', 'forget', 'erase', 'delete'] as const)('refuses pending strong evidence after %s and preserves lifecycle fences', async action => {
      const initial = await ready(); const evidence = await strongEvidence();
      const entered = deferred(); const gate = deferred(); const subtle = crypto.subtle; const original = subtle.digest.bind(subtle); let authorized = true;
      vi.spyOn(subtle, 'digest').mockImplementation(async (...args) => { entered.resolve(); await gate.promise; return original(...args); });
      const saving = saveProjectMethod('project', initial.fence, method, () => authorized, evidence); await entered.promise;
      if (action === 'stop') authorized = false;
      if (action === 'forget') expect(await forgetProjectContextV1({ projectId: 'project', expectedProjectRevision: 1 })).toMatchObject({ code: 'forgotten' });
      if (action === 'erase') expect(await clearCreativeExampleDataV1()).toBe(true);
      if (action === 'delete') { await deleteProject('project'); await saveProject(project(2)); }
      gate.resolve(); expect(await saving).toEqual({ status: 'stale' }); expect((await ready()).methods).toEqual([]);
    });
  });
});

describe('methodLibrary.sampleProof', () => {
  beforeEach(async () => {
    vi.stubGlobal('indexedDB', new IDBFactory());
    await saveProject({ id: 'project', name: 'Project', createdAt: 1, updatedAt: 1, documents: [] });
  });
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });
  async function ready() { const result = await listProjectMethods('project'); if (result.status !== 'ready') throw new Error(JSON.stringify(result)); return result; }
  const rows = () => runImageMethodTransaction('project', 'readonly', (_incarnation, values) => values);

  it('saves the exact proven version, reads it back and reruns without issuing fresh save authority', async () => {
    const { context, proof, sources } = await sampleTestProof(await sampleTestVersion());
    const initial = await ready();
    expect(await saveProjectRecipeMethod('project', initial.fence, context, proof, () => true)).toEqual({ status: 'saved' });
    const loaded = await ready();
    expect(loaded.methods).toEqual([context.version]);
    expect(loaded.evidence[0]!.summary.sampleProof).toEqual(proof);
    expect(loaded.selectedEvidence).toEqual([]);
    const storedProof = loaded.evidence[0]!.summary.sampleProof!;
    expect(await saveProjectRecipeMethod('project', loaded.fence, context, storedProof, () => true)).toEqual({ status: 'invalid' });
    expect((await runMethodSampleTrial(loaded.methods[0]!, context.samples[0]!, sources[0]!))?.result.status).toBe('checks-passed');
  });

  it('reuses the verified Look only while the current method rows and project fence match', async () => {
    const { context, proof } = await sampleTestProof(await sampleTestVersion());
    const initial = await ready();
    expect(await saveProjectRecipeMethod('project', initial.fence, context, proof, () => true)).toEqual({ status: 'saved' });
    const read = createProjectMethodReader();
    const verified = await read('project');
    expect(verified.status).toBe('ready');
    expect(await read('project')).toBe(verified);
    await runImageMethodTransaction('project', 'readwrite', (_incarnation, values, store) => {
      const row = values.find((value): value is { version: GeneralImageMethodVersion } =>
        !!value && typeof value === 'object' && 'version' in value);
      if (!row) throw new Error('Missing saved Look');
      store.put({ ...row, evidenceDigest: '0'.repeat(64) });
    });
    expect(await read('project')).toMatchObject({ status: 'ready', methods: [], evidence: [], unreadableMethodIds: ['studio'] });
  });

  it('storage-proof guard refuses a copied proof without writing a row', async () => {
    const { context, proof } = await sampleTestProof(await sampleTestVersion());
    const initial = await ready(), before = await rows();
    const copied: MethodSampleProof = JSON.parse(JSON.stringify(proof));
    expect(await saveProjectRecipeMethod('project', initial.fence, context, copied, () => true)).toEqual({ status: 'invalid' });
    expect(await rows()).toEqual(before);
  });

  it.each(['parameter', 'sample', 'version'] as const)('Save refuses stale %s proof and does not write', async change => {
    const { context, proof } = await sampleTestProof(await sampleTestVersion());
    const changed = change === 'parameter' ? { ...context, parameters: { margin: 0.15 } }
      : change === 'sample' ? { ...context, samples: [{ ...context.samples[0]!, revision: '2' }, ...context.samples.slice(1)] }
        : { ...context, version: { ...context.version, version: 2, parentDigest: context.version.contentDigest } };
    const initial = await ready(), before = await rows();
    expect(await saveProjectRecipeMethod('project', initial.fence, changed, proof, () => true)).toEqual({ status: 'invalid' });
    expect(await rows()).toEqual(before);
  });

  it('requires a local proof even if an old single-sample evidence envelope is supplied', async () => {
    const version = await sampleTestVersion(), initial = await ready();
    expect(await saveProjectMethod('project', initial.fence, version, () => true, { basis: 'human', requirementCount: 1 })).toEqual({ status: 'invalid' });
  });

  it('creates separately proven successor versions, prunes only the oldest unreferenced version, and respects protected versions', async () => {
    const first = await sampleTestVersion(), history: GeneralImageMethodVersion[] = [];
    let version = first;
    const limit = GENERAL_IMAGE_METHOD_LIMITS.projectVersions;
    const numbers = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, index) => from + index);
    for (let index = 0; index < limit; index++) {
      const { context, proof } = await sampleTestProof(version);
      const list = await ready(), before = await rows();
      expect(await saveProjectRecipeMethod('project', list.fence, context, proof, () => true)).toEqual({ status: 'saved' });
      history.push(version);
      const after = await rows();
      expect(after.filter(row => before.some(b => JSON.stringify(b) === JSON.stringify(row)))).toHaveLength(before.length);
      expect((await methodVersionView(context, proof, history)).canSave).toBe(false);
      expect((await methodVersionView(context, proof, history)).saved).toBe(true);
      const next = await editMethodVersion(version, history, { parameters: { margin: 0.101 + index * 0.003 } });
      if (!next) throw new Error('Missing successor');
      expect(next.parentDigest).toBe(version.contentDigest);
      version = next;
    }
    expect((await ready()).methods.map(v => v.version).sort((a, b) => a - b)).toEqual(numbers(1, limit));

    // Saving the next version when the caller says none is in use prunes v1 and retains the rest.
    const v4Proof = await sampleTestProof(version);
    expect((await methodVersionView(v4Proof.context, v4Proof.proof, history)).canSave).toBe(true);
    expect(await saveProjectRecipeMethod('project', (await ready()).fence, v4Proof.context, v4Proof.proof, () => true, {
      protectedContentDigests: [],
    })).toEqual({ status: 'saved' });
    const afterV4 = (await ready()).methods.slice().sort((a, b) => a.version - b.version);
    expect(afterV4.map(v => v.version)).toEqual(numbers(2, limit + 1));
    const v2 = afterV4[0]!;
    const v4 = afterV4.at(-1)!;

    // Saving the next while v2 is protected (e.g. referenced by a staged job or kept photo Undo) skips v2 and prunes v3.
    const v5 = await editMethodVersion(v4, afterV4, { parameters: { margin: 0.15 } });
    if (!v5) throw new Error('Missing v5');
    const v5Proof = await sampleTestProof(v5);
    expect((await methodVersionView(v5Proof.context, v5Proof.proof, afterV4, { protectedContentDigests: [v2.contentDigest] })).canSave).toBe(true);
    expect(await saveProjectRecipeMethod('project', (await ready()).fence, v5Proof.context, v5Proof.proof, () => true, {
      protectedContentDigests: [v2.contentDigest],
    })).toEqual({ status: 'saved' });
    const afterV5 = (await ready()).methods.slice().sort((a, b) => a.version - b.version);
    expect(afterV5.map(v => v.version)).toEqual([2, ...numbers(4, limit + 2)]);
    const v5Saved = afterV5.at(-1)!;

    // Saving the next when every other stored version is protected (and the newest is parentDigest) fails closed with quota and deletes nothing.
    const v6 = await editMethodVersion(v5Saved, afterV5, { parameters: { margin: 0.16 } });
    if (!v6) throw new Error('Missing v6');
    const v6Proof = await sampleTestProof(v6);
    const allProtected = afterV5.slice(0, -1).map(v => v.contentDigest);
    const v6View = await methodVersionView(v6Proof.context, v6Proof.proof, afterV5, { protectedContentDigests: allProtected });
    expect(v6View.canSave).toBe(false);
    expect(v6View.message).toBe(METHOD_MODEL_COPY.versionLimit);
    expect(await saveProjectRecipeMethod('project', (await ready()).fence, v6Proof.context, v6Proof.proof, () => true, {
      protectedContentDigests: allProtected,
    })).toEqual({ status: 'quota' });
    expect((await ready()).methods.map(v => v.version).sort((a, b) => a - b)).toEqual(afterV5.map(v => v.version));

    const { context } = await sampleTestProof(first);
    expect((await methodVersionView(context, null, history)).message).toBe(METHOD_MODEL_COPY.needsProof);
  });

  it('detects tampered stored trial identity and refuses a later write', async () => {
    const { context, proof } = await sampleTestProof(await sampleTestVersion());
    const initial = await ready();
    await saveProjectRecipeMethod('project', initial.fence, context, proof, () => true);
    await runImageMethodTransaction('project', 'readwrite', (_id, values, store) => {
      const row = structuredClone(values.find(v => (v as { version?: unknown }).version)) as { evidence: { sampleProof: MethodSampleProof } };
      Object.assign(row.evidence.sampleProof.trials[0]!.sample, { revision: 'changed' });
      store.put(row);
    });
    expect(await listProjectMethods('project')).toMatchObject({ status: 'ready', methods: [], evidence: [], unreadableMethodIds: ['studio'] });
    expect(await saveProjectRecipeMethod('project', initial.fence, context, proof, () => true)).toEqual({ status: 'corrupt' });
  });

  it('rechecks authorization in the storage transaction', async () => {
    const { context, proof } = await sampleTestProof(await sampleTestVersion());
    const initial = await ready(), before = await rows();
    expect(await saveProjectRecipeMethod('project', initial.fence, context, proof, () => false)).toEqual({ status: 'stale' });
    expect(await rows()).toEqual(before);
  });

  it('refuses selection changes made while Save is awaiting digests', async () => {
    const { context, proof } = await sampleTestProof(await sampleTestVersion());
    const initial = await ready(), before = await rows();
    const pending = saveProjectRecipeMethod('project', initial.fence, context, proof, () => true);
    Object.assign(context.samples[0]!, { revision: '2' });
    expect(await pending).toEqual({ status: 'stale' });
    expect(await rows()).toEqual(before);
  });

  it('refuses a selection changed by the final authorization callback', async () => {
    const { context, proof } = await sampleTestProof(await sampleTestVersion());
    const initial = await ready(), before = await rows();
    expect(await saveProjectRecipeMethod('project', initial.fence, context, proof, () => {
      Object.assign(context.samples[0]!, { revision: '2' }); return true;
    })).toEqual({ status: 'stale' });
    expect(await rows()).toEqual(before);
  });

  it('stores additive source-project and bounded sample-preview metadata, refuses unsafe URLs, and deletes cleanly', async () => {
    const { context, proof } = await sampleTestProof(await sampleTestVersion());
    const initial = await ready(), before = await rows();
    const samplePreviewDataUrl = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    expect(await saveProjectRecipeMethod('project', initial.fence, context, proof, () => true, {
      sourceProjectName: '   ',
    })).toEqual({ status: 'invalid' });
    expect(await saveProjectRecipeMethod('project', initial.fence, context, proof, () => true, {
      samplePreviewDataUrl: 'https://example.invalid/sample.png',
    })).toEqual({ status: 'invalid' });
    expect(await rows()).toEqual(before);

    expect(await saveProjectRecipeMethod('project', initial.fence, context, proof, () => true, {
      sourceProjectName: 'Mailboxes Catalogue',
      samplePreviewDataUrl,
    })).toEqual({ status: 'saved' });
    const loaded = await readProjectMethods('project');
    if (loaded.status !== 'ready') throw new Error(JSON.stringify(loaded));
    expect(loaded.recipeMeta).toEqual([{
      methodId: context.version.methodId,
      contentDigest: context.version.contentDigest,
      sourceProjectName: 'Mailboxes Catalogue',
      samplePreviewDataUrl,
    }]);
    expect(await deleteProjectMethod('project', loaded.fence, context.version.methodId, context.version.contentDigest)).toEqual({ status: 'deleted' });
  });

  it('requires proven capabilityProofs when saving a look with capabilities, stores verification bundles, and detects tampering', async () => {
    const verdictSource = 'function run(photo, std, summary) { const o = std.u8(2); o[0] = 1; o[1] = 0; return o; }';
    const limits = { maxCodeBytes: 4096, maxMemoryBytes: 8 * 1024 * 1024, maxFuel: 2_000_000, maxMilliseconds: 250 };
    const makePhoto = (fill: number) => {
      const rgba = new Uint8Array(16 * 16 * 4);
      for (let i = 0; i < 16 * 16; i++) { rgba[i * 4] = fill; rgba[i * 4 + 1] = fill; rgba[i * 4 + 2] = fill; rgba[i * 4 + 3] = 255; }
      return { width: 16, height: 16, rgba };
    };
    const samplePhotos = [makePhoto(240), makePhoto(20)];
    const heldOutPhotos = [makePhoto(230), makePhoto(180), makePhoto(120), makePhoto(15)];
    const sampleDigests = samplePhotos.map(computeCapabilityPhotoDigest);
    const heldOutDigests = heldOutPhotos.map(computeCapabilityPhotoDigest);
    const passOutputDigest = computeCapabilityOutputDigest({ kind: 'verdict', pass: true, reasonCode: 0, reasonText: CAPABILITY_VERDICT_REASONS[0] });
    const failOutputDigest = computeCapabilityOutputDigest({ kind: 'verdict', pass: false, reasonCode: 4, reasonText: CAPABILITY_VERDICT_REASONS[4] });
    const taskDigest = computeCapabilityTaskDigest({
      taskKind: 'verdict',
      outputKind: 'verdict',
      stage: 'pre-check',
      thresholdPolicyName: null,
      samples: [
        { photoDigest: sampleDigests[0]!, width: 16, height: 16, expected: { kind: 'verdict', pass: true } },
        { photoDigest: sampleDigests[1]!, width: 16, height: 16, expected: { kind: 'verdict', pass: false, allowedReasonCodes: [4] } },
      ],
      heldOut: [
        { photoDigest: heldOutDigests[0]!, width: 16, height: 16, expected: { kind: 'verdict', pass: true } },
        { photoDigest: heldOutDigests[1]!, width: 16, height: 16, expected: { kind: 'verdict', pass: true } },
        { photoDigest: heldOutDigests[2]!, width: 16, height: 16, expected: { kind: 'verdict', pass: true } },
        { photoDigest: heldOutDigests[3]!, width: 16, height: 16, expected: { kind: 'verdict', pass: false, allowedReasonCodes: [4] } },
      ],
    });
    const sourceDigest = computeCapabilitySourceDigest({
      runtime: CAPABILITY_RUNTIME_ID,
      stdRevision: CAPABILITY_STD_REVISION,
      source: verdictSource,
    });
    const capProof = finalizeCapabilityProof({
      schema: CAPABILITY_PROOF_SCHEMA,
      languageVersion: CAPABILITY_RUNTIME_ID,
      stdRevision: CAPABILITY_STD_REVISION,
      runtimeDigest: CAPABILITY_RUNTIME_DIGEST,
      taskDigest,
      taskKind: 'verdict',
      outputKind: 'verdict',
      inputKind: 'photo-rgba8',
      stage: 'pre-check',
      thresholdPolicyName: null,
      limits,
      sourceDigest,
      setSummaryDigest: null,
      status: 'proven',
      attemptsUsed: 1,
      distinctHeldOut: 4,
      samplePhotoDigests: sampleDigests,
      heldOutPhotoDigests: heldOutDigests,
      samples: [
        { photoId: 'doc-s0', photoDigest: sampleDigests[0]!, width: 16, height: 16, passed: true, score: { kind: 'verdict', passed: true, actualPass: true, expectedPass: true, reasonCode: 0, failureReason: null }, fuelUsed: 100, usedBytes: 2, outputDigest: passOutputDigest },
        { photoId: 'doc-s1', photoDigest: sampleDigests[1]!, width: 16, height: 16, passed: true, score: { kind: 'verdict', passed: true, actualPass: false, expectedPass: false, reasonCode: 4, failureReason: null }, fuelUsed: 100, usedBytes: 2, outputDigest: failOutputDigest },
      ],
      heldOut: [
        { photoId: 'doc-h0', photoDigest: heldOutDigests[0]!, width: 16, height: 16, passed: true, lookAlike: false, score: { kind: 'verdict', passed: true, actualPass: true, expectedPass: true, reasonCode: 0, failureReason: null }, fuelUsed: 100, usedBytes: 2, outputDigest: passOutputDigest },
        { photoId: 'doc-h1', photoDigest: heldOutDigests[1]!, width: 16, height: 16, passed: true, lookAlike: false, score: { kind: 'verdict', passed: true, actualPass: true, expectedPass: true, reasonCode: 0, failureReason: null }, fuelUsed: 100, usedBytes: 2, outputDigest: passOutputDigest },
        { photoId: 'doc-h2', photoDigest: heldOutDigests[2]!, width: 16, height: 16, passed: true, lookAlike: false, score: { kind: 'verdict', passed: true, actualPass: true, expectedPass: true, reasonCode: 0, failureReason: null }, fuelUsed: 100, usedBytes: 2, outputDigest: passOutputDigest },
        { photoId: 'doc-h3', photoDigest: heldOutDigests[3]!, width: 16, height: 16, passed: true, lookAlike: false, score: { kind: 'verdict', passed: true, actualPass: false, expectedPass: false, reasonCode: 4, failureReason: null }, fuelUsed: 100, usedBytes: 2, outputDigest: failOutputDigest },
      ],
    });
    const savedCap = buildSavedCapability({ source: verdictSource, proof: capProof });
    const binding = await buildMethodCapabilityBindingFromSaved(savedCap, {
      capabilityId: 'cap-room-triage',
      name: 'Hold room scenes',
      sentence: 'Hold full-room installation photographs for review.',
    });

    const baseVersion = await sampleTestVersion();
    if (baseVersion.definition.schema !== 'general-image-method-v6') throw new Error('Expected v6');
    const defWithCap = {
      ...baseVersion.definition,
      artifact: { ...baseVersion.definition.artifact, capabilities: [binding] },
    };
    const versionWithCap = {
      ...baseVersion,
      definition: defWithCap,
      contentDigest: await digestGeneralImageMethodDefinition(defWithCap),
    };
    const { context, proof } = await sampleTestProof(versionWithCap, 3, {
      openCapabilitySandbox: def => openNodeCapabilitySandbox(def),
    });
    const initial = await ready();

    // Saving a look with capabilities MUST fail closed when capabilityProofs are missing.
    expect(await saveProjectRecipeMethod('project', initial.fence, context, proof, () => true)).toEqual({ status: 'invalid' });

    const bundle = {
      task: { kind: 'verdict' as const, capabilityId: 'cap-room-triage', name: 'Hold room scenes' },
      sampleBindings: [
        { documentRefId: 'doc-s0', expected: { kind: 'verdict' as const, pass: true } },
        { documentRefId: 'doc-s1', expected: { kind: 'verdict' as const, pass: false, allowedReasonCodes: [4] } },
      ],
      heldOutBindings: [
        { documentRefId: 'doc-h0', expected: { kind: 'verdict' as const, pass: true } },
        { documentRefId: 'doc-h1', expected: { kind: 'verdict' as const, pass: true } },
        { documentRefId: 'doc-h2', expected: { kind: 'verdict' as const, pass: true } },
        { documentRefId: 'doc-h3', expected: { kind: 'verdict' as const, pass: false, allowedReasonCodes: [4] } },
      ],
    };

    expect(await saveProjectRecipeMethod('project', initial.fence, context, proof, () => true, {
      capabilityProofs: { 'cap-room-triage': savedCap },
      capabilityVerificationBundles: { 'cap-room-triage': bundle },
      savedAt: 1_700_000_000_000,
      capabilityUpdatedAt: { 'cap-room-triage': 1_700_000_000_123 },
    })).toEqual({ status: 'saved' });

    const loaded = await ready();
    expect(loaded.methods[0]?.contentDigest).toBe(versionWithCap.contentDigest);
    expect(loaded.evidence[0]?.summary.capabilityProofs?.['cap-room-triage']?.proof.proofDigest).toBe(savedCap.proof.proofDigest);
    expect(loaded.recipeMeta?.[0]?.capabilityVerificationBundles?.['cap-room-triage']).toEqual(bundle);
    expect(loaded.recipeMeta?.[0]?.savedAt).toBe(1_700_000_000_000);
    expect(loaded.recipeMeta?.[0]?.capabilityUpdatedAt).toEqual({ 'cap-room-triage': 1_700_000_000_123 });

    // Orphan capabilityUpdatedAt keys or negative savedAt are rejected fail-closed.
    const storedRaw = (await rows()).find(v => (v as { version?: unknown }).version) as { evidenceDigest?: string };
    expect(typeof storedRaw.evidenceDigest).toBe('string');
    const nextVer = await editMethodVersion(versionWithCap, [versionWithCap], { parameters: { margin: 0.12 } });
    if (!nextVer) throw new Error('Expected successor');
    const nextSample = await sampleTestProof(nextVer, 3, { openCapabilitySandbox: def => openNodeCapabilitySandbox(def) });
    expect(await saveProjectRecipeMethod('project', loaded.fence, nextSample.context, nextSample.proof, () => true, {
      capabilityProofs: { 'cap-room-triage': savedCap },
      savedAt: -1,
    })).toEqual({ status: 'invalid' });
    expect(await saveProjectRecipeMethod('project', loaded.fence, nextSample.context, nextSample.proof, () => true, {
      capabilityProofs: { 'cap-room-triage': savedCap },
      capabilityUpdatedAt: { 'cap-nonexistent': 1_700_000_000_000 },
    })).toEqual({ status: 'invalid' });

    // Tampering with stored capability proof leaves the look out, named as unreadable.
    await runImageMethodTransaction('project', 'readwrite', (_id, values, store) => {
      const row = structuredClone(values.find(v => (v as { version?: unknown }).version)) as {
        evidence: { capabilityProofs: Record<string, { source: string }> };
      };
      row.evidence.capabilityProofs['cap-room-triage']!.source = 'function run(p,s,u){return s.u8(2);}';
      store.put(row);
    });
    expect(await listProjectMethods('project')).toMatchObject({ status: 'ready', methods: [], evidence: [], unreadableMethodIds: ['studio'] });
  });
});

describe('methodLibrary.supportSet', () => {
  const budget = { maxDepth: 12, maxNodes: 400, maxStringCodeUnits: 14000, maxUtf8Bytes: 50000 };
  async function row(version: GeneralImageMethodVersion, evidence: GeneralImageMethodEvidence) {
    return { id: JSON.stringify(['image-method', 'project', version.methodId, version.contentDigest]), projectId: 'project', version, evidence,
      evidenceDigest: await sha256Text(canonicalStableJson([version.methodId, version.contentDigest, evidence.basis, evidence.requirementCount, evidence.sourceDigest ?? null, evidence.serviceContextDigest ?? null, evidence.qualification ?? null, evidence.preparation], budget), { domain: 'general-image-method-evidence-v4' }) };
  }
  async function put(value: unknown) { await runImageMethodTransaction('project', 'readwrite', (_incarnation, _rows, store) => store.put(value)); }
  async function raw() { return runImageMethodTransaction('project', 'readonly', (_incarnation, rows) => JSON.stringify(rows.filter(value => typeof value === 'object' && value !== null && 'version' in value))); }
  beforeEach(async () => { vi.stubGlobal('indexedDB', new IDBFactory()); await saveProject({ id: 'project', name: 'Project', createdAt: 1, updatedAt: 1, documents: [] }); });
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

  describe('V5 inert method history', () => {
    it('reads the worst legal complete support set without rewriting bytes or issuing execution proof', async () => {
      const fixture = await createGeneralImageSupportSetFixture([2, 2, 2]);
      expect(fixture.summary.logicalOperations).toBe(8); expect(fixture.summary.logicalRegions).toBe(11);
      await put(await row(fixture.version, fixture.evidence)); const before = await raw();
      const listed = await listProjectMethods('project');
      if (listed.status !== 'ready') throw new Error('Valid V5 history should be readable.');
      expect(listed.methods).toEqual([]); expect(listed.selectedEvidence).toEqual([]); expect(listed.selectedLearning).toEqual([]);
      expect(listed.readOnlyHistory).toEqual([{ version: fixture.version, evidence: fixture.evidence, reason: 'requires-support-set-support' }]);
      expect(isIssuedGeneralImageMethodQualification(listed.readOnlyHistory![0]!.evidence.qualification)).toBe(false);
      expect(isIssuedGeneralImageMethodRegionPreparationSummary(listed.readOnlyHistory![0]!.evidence.preparation)).toBe(false);
      expect(await saveProjectMethod('project', listed.fence, fixture.version, () => true, fixture.evidence)).toEqual({ status: 'invalid' });
      expect(await raw()).toBe(before);
    });
    it('requires the actual support-set capability and original issued proof before saving', async () => {
      const fixture = await createGeneralImageSupportSetFixture();
      const initial = await listProjectMethods('project'); if (initial.status !== 'ready') throw new Error('Missing project.');
      expect(await saveProjectMethod('project', initial.fence, fixture.version, () => true, fixture.evidence, undefined, fixture.capability)).toEqual({ status: 'invalid' });
      const preparation = issueGeneralImageMethodRegionPreparationSummary(fixture.summary, undefined, fixture.capability);
      const qualification = issueGeneralImageMethodQualification(fixture.qualification, undefined, fixture.capability);
      if (!preparation || !qualification) throw new Error('Missing issued proof fixtures.');
      const evidence = { ...fixture.evidence, preparation, qualification };
      expect(await saveProjectMethod('project', initial.fence, fixture.version, () => true, evidence)).toEqual({ status: 'invalid' });
      expect(await saveProjectMethod('project', initial.fence, fixture.version, () => true, { ...evidence, preparation: { ...preparation } }, undefined, fixture.capability)).toEqual({ status: 'invalid' });
      expect(await saveProjectMethod('project', initial.fence, fixture.version, () => false, evidence, undefined, fixture.capability)).toEqual({ status: 'stale' });
      expect(await saveProjectMethod('project', initial.fence, fixture.version, () => true, evidence, undefined, fixture.capability)).toEqual({ status: 'saved' });
      for (const capability of [undefined, { ...fixture.capability, ready: false }, { ...fixture.capability, models: [{ ...fixture.capability.models[0]!, checkpointSha256: '9'.repeat(64) }] }]) {
        const loaded = await listProjectMethods('project', undefined, capability); if (loaded.status !== 'ready') throw new Error('Saved V5 must stay readable.');
        expect(loaded.methods).toEqual([]); expect(loaded.readOnlyHistory).toHaveLength(1);
      }
      const loaded = await listProjectMethods('project', undefined, fixture.capability); if (loaded.status !== 'ready') throw new Error('Matching capability should expose V5.');
      expect(loaded.methods).toEqual([fixture.version]); expect(loaded.readOnlyHistory).toEqual([]);
      expect(verifyProjectMethodEvidence(loaded.selectedEvidence)).toBe(true);
      expect(isIssuedGeneralImageMethodRegionPreparationSummary(loaded.selectedEvidence[0]!.preparation)).toBe(false);
    });

    it('retains the qualified example separately from fresh source preparation without equating their masks', async () => {
      const fixture = await createGeneralImageSupportSetFixture();
      const initial = await listProjectMethods('project'); if (initial.status !== 'ready') throw new Error('Missing project.');
      const priorPreparation = { ...structuredClone(fixture.summary), sourceDigest: '8'.repeat(64), sourceSha256: '8'.repeat(64), effectiveMaskSha256: '9'.repeat(64) };
      const qualification = issueGeneralImageMethodQualification({ ...fixture.qualification, sourceDigest: priorPreparation.sourceDigest, preparation: priorPreparation }, undefined, fixture.capability);
      const preparation = issueGeneralImageMethodRegionPreparationSummary(fixture.summary, undefined, fixture.capability);
      if (!qualification || !preparation) throw new Error('Missing independent issued proof fixtures.');
      expect(await saveProjectMethod('project', initial.fence, fixture.version, () => true, { ...fixture.evidence, basis: 'model', preparation, qualification }, undefined, fixture.capability)).toEqual({ status: 'saved' });
    });

    it('refuses a substituted group query even with a fresh enclosing evidence hash', async () => {
      const fixture = await createGeneralImageSupportSetFixture();
      const preparation = { ...fixture.summary, groups: fixture.summary.groups.map((group, index) => index === 0 ? { ...group, query: 'another object' } : group) };
      await put(await row(fixture.version, { ...fixture.evidence, preparation }));
      expect(await listProjectMethods('project')).toMatchObject({ status: 'ready', unreadableMethodIds: ['support-set-method'], methods: [], evidence: [], selectedEvidence: [], readOnlyHistory: [] });
    });
    it('refuses over-bound census, extra fields and oversized queries rather than increasing limits', async () => {
      for (const change of [
        { groups: [] },
        { extraProof: 'unrecognized' },
        { groups: (await createGeneralImageSupportSetFixture()).summary.groups.map(group => ({ ...group, query: 'x'.repeat(121) })) },
      ]) {
        const fixture = await createGeneralImageSupportSetFixture();
        const preparation = { ...fixture.summary, ...change };
        await put(await row(fixture.version, { ...fixture.evidence, preparation }));
        expect(await listProjectMethods('project')).toMatchObject({ status: 'ready', unreadableMethodIds: ['support-set-method'], methods: [], evidence: [], selectedEvidence: [], readOnlyHistory: [] });
      }
    });
  });
});

describe('methodLibrary.versions', () => {
  // How many saved versions one look keeps, and when saving drops one by itself.

  beforeEach(async () => {
    vi.stubGlobal('indexedDB', new IDBFactory());
    await saveProject({ id: 'project', name: 'Project', createdAt: 1, updatedAt: 1, documents: [] });
  });
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

  async function ready() { const result = await listProjectMethods('project'); if (result.status !== 'ready') throw new Error(JSON.stringify(result)); return result; }
  const rows = () => runImageMethodTransaction('project', 'readonly', (_incarnation, values) => values);
  const rowBytes = async () => (await rows()).map(row => JSON.stringify(row)).sort();
  const savedNumbers = async () => (await ready()).methods.map(v => v.version).sort((a, b) => a - b);
  // A stored sample preview at the size the thumbnail pipeline usually lands near (about 15 KB).
  const PREVIEW = `data:image/webp;base64,${'A'.repeat(20_000)}`;

  /** Saves `count` successive versions of one look, then returns them and the unsaved next version. */
  async function saveChain(count: number, preview?: string) {
    const saved: GeneralImageMethodVersion[] = [];
    let version = await sampleTestVersion();
    for (let index = 0; index < count; index++) {
      const { context, proof } = await sampleTestProof(version);
      expect(await saveProjectRecipeMethod('project', (await ready()).fence, context, proof, () => true,
        preview ? { samplePreviewDataUrl: preview } : undefined)).toEqual({ status: 'saved' });
      saved.push(version);
      const next = await editMethodVersion(version, saved, { parameters: { margin: 0.105 + index * 0.005 } });
      if (!next) throw new Error('Missing successor');
      version = next;
    }
    return { saved, next: version };
  }

  async function saveNext(version: GeneralImageMethodVersion, protectedContentDigests?: readonly string[]) {
    const { context, proof } = await sampleTestProof(version);
    return saveProjectRecipeMethod('project', (await ready()).fence, context, proof, () => true,
      protectedContentDigests ? { protectedContentDigests } : undefined);
  }

  it('keeps twelve saved versions of one look', async () => {
    expect(GENERAL_IMAGE_METHOD_LIMITS.projectVersions).toBe(12);
    const { saved } = await saveChain(12, PREVIEW);
    expect(saved.map(v => v.version)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    expect(await savedNumbers()).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    // Measured, not a budget: what a twelve-version look with sample previews costs to read.
    const sizes = (await rows()).filter(row => (row as { version?: unknown }).version).map(row => new TextEncoder().encode(JSON.stringify(row)).byteLength);
    expect(sizes).toHaveLength(12);
    console.info(`[look-versions] row bytes min ${Math.min(...sizes)} max ${Math.max(...sizes)} total ${sizes.reduce((a, b) => a + b, 0)}`);
  });

  it('reads a project holding twenty looks of twelve versions, and treats one row more as damaged', async () => {
    const { saved } = await saveChain(12);
    const looks = GENERAL_IMAGE_METHOD_LIMITS.projectMethods;
    const copyRows = async (methodIds: readonly string[], perLook = 12) => {
      type StoredRow = { version: GeneralImageMethodVersion; evidence: { basis: string; requirementCount: number; sampleProof: { methodId: string } }; evidenceDigest: string };
      const originals = (await rows()).filter((row): row is StoredRow =>
        !!row && typeof row === 'object' && 'version' in row && (row as StoredRow).version.methodId === 'studio');
      const copies: unknown[] = [];
      for (const methodId of methodIds) for (const original of originals.slice(0, perLook)) {
        const row = structuredClone(original);
        row.version = { ...row.version, methodId };
        row.evidence.sampleProof.methodId = methodId;
        // The library's sample-proof evidence digest (evidence-v5) binds the look id, so a copy needs its own.
        row.evidenceDigest = await sha256Text(canonicalStableJson([methodId, row.version.contentDigest, row.evidence.basis, row.evidence.requirementCount,
          row.evidence.sampleProof], { maxDepth: 12, maxNodes: 5000, maxStringCodeUnits: 60000, maxUtf8Bytes: 150000 }), { domain: 'general-image-method-evidence-v5' });
        copies.push({ ...row, id: JSON.stringify(['image-method', 'project', methodId, row.version.contentDigest]) });
      }
      await runImageMethodTransaction('project', 'readwrite', (_incarnation, _values, store) => { for (const copy of copies) store.put(copy); });
    };
    await copyRows(Array.from({ length: looks - 1 }, (_, index) => `look-${index + 1}`));
    const full = await ready();
    expect(full.methods).toHaveLength(looks * 12);
    expect(new Set(full.methods.map(v => v.methodId)).size).toBe(looks);
    expect(saved).toHaveLength(12);
    // One version more than 20 x 12 is past what any saving path can write.
    await copyRows(['look-extra'], 1);
    expect((await rows()).filter(row => !!row && typeof row === 'object' && 'version' in row)).toHaveLength(looks * 12 + 1);
    expect(await listProjectMethods('project')).toEqual({ status: 'corrupt' });
  });

  it('drops the oldest version on the thirteenth save when the caller says versions 2 to 12 are in use', async () => {
    const { saved, next } = await saveChain(12);
    expect(await saveNext(next, saved.slice(1).map(v => v.contentDigest))).toEqual({ status: 'saved' });
    expect(await savedNumbers()).toEqual([2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]);
  });

  it('refuses the thirteenth save and drops nothing when every version is in use', async () => {
    const { saved, next } = await saveChain(12);
    const before = await rowBytes();
    expect(await saveNext(next, saved.map(v => v.contentDigest))).toEqual({ status: 'quota' });
    expect(await rowBytes()).toEqual(before);
    expect(await savedNumbers()).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  });

  it('refuses the thirteenth save and drops nothing when the caller did not say which versions are in use', async () => {
    const { next } = await saveChain(12);
    const before = await rowBytes();
    expect(await saveNext(next)).toEqual({ status: 'quota' });
    expect(await rowBytes()).toEqual(before);
    expect(await savedNumbers()).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  });

  it('never drops the version a new one was made from, even when the caller does not list it', async () => {
    const { saved } = await saveChain(12);
    // Version 13 is made from version 1, the oldest; an empty list says nothing else is in use.
    const fromFirst = await editMethodVersion(saved[0]!, saved, { parameters: { margin: 0.19 } });
    if (!fromFirst) throw new Error('Missing successor');
    expect(fromFirst).toMatchObject({ version: 13, parentDigest: saved[0]!.contentDigest });
    expect(await saveNext(fromFirst, [])).toEqual({ status: 'saved' });
    expect(await savedNumbers()).toEqual([1, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]);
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
