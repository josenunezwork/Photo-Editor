import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runImageMethodTransaction, saveProject } from '@/lib/library/libraryDb';
import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { sha256Text } from '@/lib/automation/core/digest';
import { digestGeneralImageMethodDefinition, parseGeneralImageMethodVersion, parseStoredGeneralImageMethodVersion } from './methodProtocol';
import { digestGeneralImageMethodReferenceWitness } from './methodReferenceWitness';
import { isIssuedGeneralImageMethodQualification, issueGeneralImageMethodQualification } from './methodQualification';
import { isIssuedGeneralImageMethodRegionPreparationSummary } from './methodRegionPreparationProtocol';
import { listProjectMethods, saveProjectMethod, verifyProjectMethodEvidence } from './methodLibrary';
import type { GeneralImageMethodEvidence, GeneralImageMethodVersion } from './methodTypes';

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
  const qualification = { schema: 'general-image-method-qualification-v1' as const, methodContentDigest: version.contentDigest, serviceContextDigest: null, scopeDigest: hash('3'), sourceDigest: preparation.sourceDigest, candidateDigest: hash('4'), preparation, basis: 'human' as const, expertReceipt: null };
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
  it('rejects reference substitution even when the evidence hash is recomputed', async () => {
    const prepared = await storedPreparedReference();
    const referenceWitness = { ...prepared.evidence.preparation!.referenceWitness, slotName: 'different-slot' };
    const evidence = { ...prepared.evidence, preparation: { ...prepared.evidence.preparation!, referenceWitness, referenceWitnessDigest: await digestGeneralImageMethodReferenceWitness(referenceWitness) } };
    await put({ ...prepared, evidence, evidenceDigest: await evidenceHash(prepared.version, evidence) });
    expect(await listProjectMethods('project')).toEqual({ status: 'corrupt' });
  });
});
