import { parseGeneralImageExperimentRequest } from './protocol';
import { createGeneralImageWorkerClient } from './client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { digestGeneralImageMethodDefinition, digestGeneralImageMethodInvocation, generalImageMethodMetadata, parseGeneralImageMethodDefinition, parseStoredGeneralImageMethodDefinition, parseGeneralImageMethodVersion, parseStoredGeneralImageMethodVersion, parseGeneralImageMethodExecution, parseGeneralImageMethodMetadata, validateGeneralImageMethodPreparationInvocation, validateGeneralImageMethodInvocation } from './methodProtocol';
import { parseGeneralImageMethodRegionPreparationRequest, parseGeneralImageMethodRegionPreparationReceipt, parseStoredGeneralImageMethodRegionPreparationSummary, issueGeneralImageMethodRegionPreparationSummary, isIssuedGeneralImageMethodRegionPreparationSummary, parseGeneralImageMethodPreparedReferenceCapability } from './methodRegionPreparationProtocol';
import { parseGeneralImageMethodQualification, parseStoredGeneralImageMethodQualification, matchesGeneralImageMethodQualification } from './methodQualification';
import { digestGeneralImageMethodReferenceWitness } from './methodReferenceWitness';
import type { GeneralImageMethodDefinition, GeneralImageMethodVersion } from './methodTypes';

afterEach(() => vi.unstubAllGlobals());
const hash = 'a'.repeat(64);
const model = { modelId: 'sam', checkpointSha256: hash, executionRevision: 'sam-text-region-preparation-v1' };
const capability = { version: 'general-image-method-prepared-reference-v1', executionRevision: 'sam-source-reference-preparation-v1', ready: true, models: [model] };
const definition: GeneralImageMethodDefinition = { schema: 'general-image-method-v4', name: 'Place reference', purpose: 'Use one reference inside source support', appliesWhen: 'A reference is selected', excludes: '', guidance: '', parameters: [], referenceSlots: [{ name: 'logo', required: true }], regionPreparation: { kind: 'sam-text', model, queryParts: [{ kind: 'literal', text: 'old logo' }], matches: 'exactly-one', target: 'inside' }, artifact: { kind: 'python', program: 'def edit(images, context): pass' } };
const reference = { id: 'ref', name: 'Reference', role: 'reference' as const, width: 1, height: 1, rgbaBase64: 'AAAA/w==' };
const invocation = { parameters: [], referenceBindings: [{ name: 'logo', assetId: 'ref' }] };
async function fixture() {
  const version: GeneralImageMethodVersion = { methodId: 'method', version: 1, contentDigest: await digestGeneralImageMethodDefinition(definition), parentDigest: null, definition, provenance: { model: 'test', route: 'repair' } };
  const witness = { slotName: 'logo', width: 1, height: 1, pixelDigest: hash, canonicalPngDigest: hash, canonicalPngBytes: 70, decodeRevision: 'general-image-raster-decode-v1' as const };
  const resolved = { ...invocation, targetRegionId: 'region' };
  const summary = { methodContentDigest: version.contentDigest, originalInvocationDigest: await digestGeneralImageMethodInvocation(invocation), resolvedInvocationDigest: await digestGeneralImageMethodInvocation(resolved), sourceDigest: hash, sourceSha256: hash, protectionDigest: null, effectiveMaskSha256: hash, model, completedOperations: 1, proofRevision: 'sam-source-reference-v1', logicalOperations: 1, supportOrigin: 'computed', originPreparationId: 'preparation', supportKey: hash, referenceWitness: witness, referenceWitnessDigest: await digestGeneralImageMethodReferenceWitness(witness) };
  return { version, summary, receipt: { ...summary, schema: 'general-image-method-region-preparation-v3', preparationId: 'preparation', taskId: 'task', intentEpoch: 0, targetRegionId: 'region', registryId: 'registry' }, resolved };
}

describe('prepared reference V4 contracts', () => {
  it('preserves legacy definition and projection shapes without a V4 discriminator', async () => {
    const v1 = { schema: 'general-image-method-v1' as const, name: definition.name, purpose: definition.purpose, appliesWhen: definition.appliesWhen, excludes: definition.excludes, guidance: definition.guidance, parameters: [], referenceSlots: [] as const, artifact: definition.artifact };
    const v3 = { ...v1, schema: 'general-image-method-v3' as const, regionPreparation: definition.regionPreparation };
    expect(parseGeneralImageMethodDefinition(v1)).toEqual(v1);
    expect(parseGeneralImageMethodDefinition(v3)).toEqual(v3);
    const { version } = await fixture();
    expect(Object.hasOwn(generalImageMethodMetadata({ ...version, definition: v1 }), 'schema')).toBe(false);
    expect(Object.hasOwn(generalImageMethodMetadata({ ...version, definition: v3 }), 'schema')).toBe(false);
  });
  it('keeps storage readable while default live parsers refuse V4', async () => {
    const { version } = await fixture();
    expect(parseStoredGeneralImageMethodDefinition(definition)).toEqual(definition);
    expect(parseStoredGeneralImageMethodVersion(version)).toEqual(version);
    expect(parseGeneralImageMethodDefinition(definition)).toBeNull();
    expect(parseGeneralImageMethodVersion(version)).toBeNull();
    expect(parseGeneralImageMethodDefinition(definition, capability)).toEqual(definition);
    expect(parseGeneralImageMethodDefinition(definition, { ...capability, ready: false })).toBeNull();
    expect(parseGeneralImageMethodDefinition(definition, { ...capability, models: [{ ...model, checkpointSha256: 'b'.repeat(64) }] })).toBeNull();
    expect(parseGeneralImageMethodPreparedReferenceCapability({ ...capability, executionRevision: 'future' })).toBeNull();
  });
  it('requires Python, one required slot, fresh resolved target and V4-only metadata', async () => {
    for (const referenceSlots of [[], [{ name: 'logo', required: false }], [{ name: 'logo', required: true }, { name: 'other', required: true }]]) expect(parseStoredGeneralImageMethodDefinition({ ...definition, referenceSlots })).toBeNull();
    expect(parseStoredGeneralImageMethodDefinition({ ...definition, artifact: { kind: 'image-service', target: 'region-required', promptParts: [{ kind: 'literal', text: 'edit' }] } })).toBeNull();
    expect(validateGeneralImageMethodPreparationInvocation(definition, invocation, [reference])).toBe(true);
    expect(validateGeneralImageMethodPreparationInvocation(definition, invocation)).toBe(false);
    expect(validateGeneralImageMethodInvocation(definition, invocation, [reference])).toBe(false);
    expect(validateGeneralImageMethodInvocation(definition, { ...invocation, targetRegionId: 'region' }, [reference])).toBe(true);
    const { version } = await fixture();
    const metadata = generalImageMethodMetadata(version);
    expect(metadata.schema).toBe('general-image-method-v4');
    expect(parseGeneralImageMethodMetadata(metadata)).toEqual(metadata);
    expect(parseGeneralImageMethodMetadata({ ...metadata, schema: undefined })).toBeNull();
  });
  it('separates ordinary reference pixels from collection registration and rejects cohort preparation', async () => {
    const { version } = await fixture();
    const request = { version: 'general-image-v13', taskId: 'task', intentEpoch: 0, source: { ...reference, id: 'source', role: 'source', name: 'Source' }, protectionMask: null, method: version, invocation, invocationDigest: await digestGeneralImageMethodInvocation(invocation), referencePreparation: { kind: 'task-reference', reference } };
    expect(parseGeneralImageMethodRegionPreparationRequest(request, capability)).not.toBeNull();
    expect(parseGeneralImageMethodRegionPreparationRequest(request)).toBeNull();
    expect(parseGeneralImageMethodRegionPreparationRequest({ ...request, referencePreparation: undefined }, capability)).toBeNull();
    expect(parseGeneralImageMethodRegionPreparationRequest({ ...request, cohortBinding: { cohortId: 'cohort', itemId: 'item', manifestDigest: hash, admissionId: 'admission' } }, capability)).toBeNull();
    expect(parseGeneralImageMethodRegionPreparationRequest({ ...request, referencePreparation: { kind: 'task-reference', reference: { ...reference, id: 'other' } } }, capability)).toBeNull();
  });
  it('never promotes stored preparation JSON or accepts source-only reuse as V4 proof', async () => {
    const { summary, receipt, resolved, version } = await fixture();
    expect(parseStoredGeneralImageMethodRegionPreparationSummary(summary)).toEqual(summary);
    expect(isIssuedGeneralImageMethodRegionPreparationSummary(summary)).toBe(false);
    expect(issueGeneralImageMethodRegionPreparationSummary(summary)).toBeNull();
    expect(parseGeneralImageMethodRegionPreparationReceipt(receipt)).toBeNull();
    expect(parseGeneralImageMethodRegionPreparationReceipt(receipt, capability)).toEqual(receipt);
    expect(parseGeneralImageMethodRegionPreparationReceipt({ ...receipt, completedOperations: 0, supportOrigin: 'same-task-reuse' }, capability)).toBeNull();
    expect(parseStoredGeneralImageMethodRegionPreparationSummary({ ...summary, referenceWitness: undefined })).toBeNull();
    const execution = { definition, contentDigest: version.contentDigest, invocation: resolved, invocationDigest: summary.resolvedInvocationDigest, preparation: receipt };
    expect(parseGeneralImageMethodExecution(execution)).toBeNull();
    expect(parseGeneralImageMethodExecution(execution, capability)).not.toBeNull();
    expect(parseGeneralImageMethodExecution({ ...execution, preparation: undefined }, capability)).toBeNull();
  });
  it('refuses unsupported V4 preparation before transport dispatch', async () => {
    vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
    const fetcher = vi.fn(); vi.stubGlobal('fetch', fetcher);
    const { version } = await fixture();
    const request = { version: 'general-image-v13' as const, taskId: 'task', intentEpoch: 0, source: { ...reference, id: 'source', role: 'source' as const, name: 'Source' }, protectionMask: null, method: version, invocation, invocationDigest: await digestGeneralImageMethodInvocation(invocation), referencePreparation: { kind: 'task-reference' as const, reference } };
    await expect(createGeneralImageWorkerClient(`http://127.0.0.1:48732#${hash}`).prepareMethodRegion!(request, new AbortController().signal)).rejects.toThrow();
    expect(fetcher).not.toHaveBeenCalled();
  });
  it('requires the same reference witness for prior qualification lookup', async () => {
    const { summary } = await fixture();
    const qualification = { schema: 'general-image-method-qualification-v1', methodContentDigest: summary.methodContentDigest, serviceContextDigest: null, scopeDigest: hash, sourceDigest: hash, candidateDigest: hash, basis: 'human', expertReceipt: null, preparation: summary };
    expect(parseStoredGeneralImageMethodQualification(qualification)).not.toBeNull();
    expect(parseGeneralImageMethodQualification(qualification)).toBeNull();
    const expected = { methodContentDigest: summary.methodContentDigest, serviceContextDigest: null, scopeDigest: hash };
    expect(matchesGeneralImageMethodQualification(qualification, expected, capability)).toBe(false);
    expect(matchesGeneralImageMethodQualification(qualification, { ...expected, referenceWitnessDigest: summary.referenceWitnessDigest }, capability)).toBe(true);
    expect(matchesGeneralImageMethodQualification(qualification, { ...expected, referenceWitnessDigest: 'b'.repeat(64) }, capability)).toBe(false);
  });
});


it('admits only the optional original protection mask on ordinary V4 execution', async () => {
  const { version, receipt, resolved, summary } = await fixture();
  const source = { ...reference, id: 'source', name: 'Source', role: 'source' as const };
  const mask = { ...reference, id: 'original-mask', name: 'Mask', role: 'mask' as const, rgbaBase64: '/////w==' };
  const method = { definition, contentDigest: version.contentDigest, invocation: resolved, invocationDigest: summary.resolvedInvocationDigest, preparation: receipt };
  const request = { version: 'general-image-v13', taskId: 'task', intentEpoch: 0, program: definition.artifact.program, targetRegionId: 'region', assets: [source, reference], method };
  expect(parseGeneralImageExperimentRequest(request, capability)).not.toBeNull();
  expect(parseGeneralImageExperimentRequest({ ...request, assets: [source, reference, mask] }, capability)?.assets).toEqual([source, reference, mask]);
  expect(parseGeneralImageExperimentRequest({ ...request, assets: [source, reference, mask] })).toBeNull();
  expect(parseGeneralImageExperimentRequest({ ...request, assets: [source, reference, { ...reference, id: 'extra-reference' }] }, capability)).toBeNull();
  expect(parseGeneralImageExperimentRequest({ ...request, assets: [source, reference, mask, { ...mask, id: 'extra-mask' }] }, capability)).toBeNull();
  expect(parseGeneralImageExperimentRequest({ ...request, assets: [source, reference, { ...mask, width: 2, rgbaBase64: 'AAAAAAAAAAA=' }] }, capability)).toBeNull();
  const boundInvocation = { ...resolved, referenceBindings: [{ name: 'logo', assetId: 'collection-reference' }] };
  const invocationDigest = await digestGeneralImageMethodInvocation(boundInvocation);
  const collectionMethod = { ...method, invocation: boundInvocation, invocationDigest, preparation: { ...receipt, originalInvocationDigest: await digestGeneralImageMethodInvocation({ ...invocation, referenceBindings: boundInvocation.referenceBindings }), resolvedInvocationDigest: invocationDigest } };
  const collection = { ...request, collectionBinding: { collectionId: 'collection', manifestDigest: hash, admissionId: 'admission', executionEpoch: 1, memberId: 'member', attemptId: 'attempt', referenceSetDigest: hash }, assets: [source, { ...reference, id: 'collection-reference' }], method: collectionMethod };
  expect(parseGeneralImageExperimentRequest(collection, capability)).not.toBeNull();
  expect(parseGeneralImageExperimentRequest({ ...collection, assets: [...collection.assets, mask] }, capability)).toBeNull();
});
