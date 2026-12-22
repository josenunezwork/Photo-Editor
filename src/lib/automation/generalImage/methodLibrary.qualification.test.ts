import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { sha256Text } from '@/lib/automation/core/digest';
import { forgetProjectContextV1 } from '@/lib/library/creativeContinuityDb';
import { clearCreativeExampleDataV1, deleteProject, runImageMethodTransaction, saveProject } from '@/lib/library/libraryDb';
import { listProjectMethods, saveProjectMethod, verifyProjectMethodEvidence } from './methodLibrary';
import { digestGeneralImageMethodDefinition } from './methodProtocol';
import * as qualificationModule from './methodQualification';
import { digestGeneralImageMethodQualificationScope, isIssuedGeneralImageMethodQualification, issueGeneralImageMethodQualification, type GeneralImageMethodQualification } from './methodQualification';
import type { GeneralImageMethodDefinition, GeneralImageMethodEvidence, GeneralImageMethodVersion } from './methodTypes';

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
