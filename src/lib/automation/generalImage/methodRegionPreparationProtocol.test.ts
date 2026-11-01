import { digestGeneralImagePixels } from './pixelDigest';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { describe, expect, it } from 'vitest';
import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { sha256Text } from '@/lib/automation/core/digest';
import { digestGeneralImageMethodDefinition, digestGeneralImageMethodInvocation, generalImageMethodMetadata, parseGeneralImageMethodDefinition, parseGeneralImageMethodExecution, parseGeneralImageMethodMetadata, renderGeneralImageMethodRegionQuery, validateGeneralImageMethodInvocation, validateGeneralImageMethodPreparationInvocation, verifyGeneralImageMethodExecution } from './methodProtocol';
import { digestGeneralImageMethodRegionPreparationSupportKey, summarizeGeneralImageMethodRegionPreparation, matchesGeneralImageMethodRegionPreparationCapability, parseGeneralImageMethodRegionPreparationCapability, parseGeneralImageMethodRegionPreparationReceipt, parseGeneralImageMethodRegionPreparationRequest, parseGeneralImageMethodRegionPreparationSummary, isIssuedGeneralImageMethodRegionPreparationSummary, issueGeneralImageMethodRegionPreparationSummary, verifyGeneralImageMethodRegionPreparationRequest, verifyGeneralImageMethodRegionPreparationResult } from './methodRegionPreparationProtocol';
import type { GeneralImageMethodDefinition, GeneralImageMethodInvocation } from './methodTypes';
import { GENERAL_IMAGE_METHOD_REGION_PREPARATION_PROOF_REVISION, GENERAL_IMAGE_METHOD_REGION_PREPARATION_HISTORICAL_SCHEMA, GENERAL_IMAGE_METHOD_REGION_PREPARATION_REVISION, GENERAL_IMAGE_METHOD_REGION_PREPARATION_SCHEMA } from './methodRegionPreparationTypes';
import { GENERAL_IMAGE_PROTOCOL } from './types';

const model = { modelId: 'sam3.1-multiplex', checkpointSha256: 'a'.repeat(64), executionRevision: 'native-sam-text-v1' };
const definition: GeneralImageMethodDefinition = {
  schema: 'general-image-method-v3', name: 'Recolor', purpose: 'Recolor the truck', appliesWhen: 'A truck is present', excludes: '', guidance: '', referenceSlots: [],
  parameters: [{ name: 'object', type: 'text', maxLength: 120, default: 'truck' }], artifact: { kind: 'python', program: 'def edit(images, context): return images[0]' },
  regionPreparation: { kind: 'sam-text', model, queryParts: [{ kind: 'parameter', name: 'object' }], matches: 'all-complete', target: 'inside' },
};
const base: GeneralImageMethodInvocation = { parameters: [{ name: 'object', value: 'truck' }], referenceBindings: [] };
const source = { id: 'source', name: 'Source', role: 'source' as const, width: 1, height: 1, rgbaBase64: 'ChQe/w==' };
const historicalSummary = { methodContentDigest: 'b'.repeat(64), originalInvocationDigest: 'c'.repeat(64), resolvedInvocationDigest: 'd'.repeat(64), sourceDigest: 'e'.repeat(64), sourceSha256: 'f'.repeat(64), protectionDigest: null, effectiveMaskSha256: '1'.repeat(64), model, completedOperations: 2 };
const summary = { ...historicalSummary, proofRevision: GENERAL_IMAGE_METHOD_REGION_PREPARATION_PROOF_REVISION, logicalOperations: 2, supportOrigin: 'computed' as const, originPreparationId: 'prepared-1', supportKey: '2'.repeat(64) };
const receipt = { ...summary, registryId: 'registry-1', schema: GENERAL_IMAGE_METHOD_REGION_PREPARATION_SCHEMA, preparationId: 'prepared-1', taskId: 'task', intentEpoch: 0, targetRegionId: 'region' };

describe('closed reusable method localization contracts', () => {
  it('admits only source-only prepared Python or regional image-service V3 definitions', () => {
    expect(parseGeneralImageMethodDefinition(definition)).toEqual(definition);
    expect(parseGeneralImageMethodDefinition({ ...definition, artifact: { kind: 'image-service', target: 'region-required', promptParts: [{ kind: 'literal', text: 'Recolor' }] } })).not.toBeNull();
    expect(parseGeneralImageMethodDefinition({ ...definition, artifact: { kind: 'image-service', target: 'task-allowed-area', promptParts: [{ kind: 'literal', text: 'Recolor' }] } })).toBeNull();
    expect(parseGeneralImageMethodDefinition({ ...definition, referenceSlots: [{ name: 'reference', required: true }] })).toBeNull();
    expect(parseGeneralImageMethodDefinition({ ...definition, schema: 'general-image-method-v1' })).toBeNull();
    expect(parseGeneralImageMethodDefinition({ ...definition, regionPreparation: { ...definition.regionPreparation, actions: [] } })).toBeNull();
    const metadata = generalImageMethodMetadata({ methodId: 'method', version: 1, contentDigest: 'b'.repeat(64), parentDigest: null, provenance: { model: 'test', route: 'repair' }, definition });
    expect(parseGeneralImageMethodMetadata(metadata)?.regionPreparation).toEqual(definition.regionPreparation);
  });

  it('separates no-handle preparation admission from strict resolved execution', () => {
    expect(validateGeneralImageMethodPreparationInvocation(definition, base)).toBe(true);
    expect(validateGeneralImageMethodInvocation(definition, base, [])).toBe(false);
    expect(validateGeneralImageMethodPreparationInvocation(definition, { ...base, targetRegionId: 'old-handle' })).toBe(false);
    expect(validateGeneralImageMethodInvocation(definition, { ...base, targetRegionId: 'fresh-handle' }, [])).toBe(true);
    expect(renderGeneralImageMethodRegionQuery(definition, base)).toBe('truck');
    expect(renderGeneralImageMethodRegionQuery(definition, { ...base, parameters: [{ name: 'object', value: 'x'.repeat(121) }] })).toBeNull();
    expect(parseGeneralImageMethodDefinition({ ...definition, regionPreparation: { ...definition.regionPreparation, queryParts: Array.from({ length: 33 }, () => ({ kind: 'literal', text: 'a' })) } })).toBeNull();
    expect(parseGeneralImageMethodDefinition({ ...definition, regionPreparation: { ...definition.regionPreparation, queryParts: [{ kind: 'parameter', name: 'undeclared' }] } })).toBeNull();
  });

  it('binds exact advertised model/checkpoint/execution identity and fixed preparation revision', () => {
    const capability = { version: GENERAL_IMAGE_METHOD_REGION_PREPARATION_SCHEMA, ready: true, executionRevision: GENERAL_IMAGE_METHOD_REGION_PREPARATION_REVISION, models: [model] };
    expect(matchesGeneralImageMethodRegionPreparationCapability(definition, capability)).toBe(true);
    expect(matchesGeneralImageMethodRegionPreparationCapability(definition, { ...capability, ready: false })).toBe(false);
    expect(matchesGeneralImageMethodRegionPreparationCapability(definition, { ...capability, models: [{ ...model, checkpointSha256: 'b'.repeat(64) }] })).toBe(false);
    expect(parseGeneralImageMethodRegionPreparationCapability({ ...capability, executionRevision: 'unknown' })).toBeNull();
    expect(parseGeneralImageMethodRegionPreparationCapability({ ...capability, version: GENERAL_IMAGE_METHOD_REGION_PREPARATION_HISTORICAL_SCHEMA, executionRevision: 'sam-text-region-preparation-v1' })).toBeNull();
    expect(parseGeneralImageMethodRegionPreparationCapability({ ...capability, models: [] })).toBeNull();
  });

  it('keeps receipt parsing separate from issued browser proof', () => {
    expect(parseGeneralImageMethodRegionPreparationReceipt(receipt)).toEqual(receipt);
    expect(parseGeneralImageMethodRegionPreparationSummary(summary)).toEqual(summary);
    expect(parseGeneralImageMethodRegionPreparationSummary(historicalSummary)).toEqual(historicalSummary);
    expect(issueGeneralImageMethodRegionPreparationSummary(historicalSummary)).toBeNull();
    expect(parseGeneralImageMethodRegionPreparationReceipt({ ...historicalSummary, schema: GENERAL_IMAGE_METHOD_REGION_PREPARATION_HISTORICAL_SCHEMA, preparationId: 'old', taskId: 'task', intentEpoch: 0, targetRegionId: 'region' })).toBeNull();
    expect(isIssuedGeneralImageMethodRegionPreparationSummary(summary)).toBe(false);
    const issued = issueGeneralImageMethodRegionPreparationSummary(summary)!;
    expect(isIssuedGeneralImageMethodRegionPreparationSummary(issued)).toBe(true);
    expect(isIssuedGeneralImageMethodRegionPreparationSummary(JSON.parse(JSON.stringify(issued)))).toBe(false);
    expect(Object.isFrozen(issued.model)).toBe(true);
    expect(parseGeneralImageMethodRegionPreparationReceipt({ ...receipt, completedOperations: 4 })).toBeNull();
    expect(parseGeneralImageMethodRegionPreparationSummary({ ...summary, targetRegionId: 'handle' })).toBeNull();
  });

  it('reports zero new operations and the retained logical charge for fresh reused proof', () => {
    const reused = { ...receipt, preparationId: 'prepared-2', completedOperations: 0, supportOrigin: 'same-task-reuse' as const };
    expect(parseGeneralImageMethodRegionPreparationReceipt(reused)).toEqual(reused);
    const saved = summarizeGeneralImageMethodRegionPreparation(reused);
    expect(saved.completedOperations).toBe(0);
    expect(saved.logicalOperations).toBe(2);
    expect(saved.originPreparationId).toBe(receipt.preparationId);
    expect(saved).not.toHaveProperty('registryId');
    expect(parseGeneralImageMethodRegionPreparationReceipt({ ...reused, originPreparationId: reused.preparationId })).toBeNull();
    expect(parseGeneralImageMethodRegionPreparationReceipt({ ...reused, completedOperations: 2 })).toBeNull();
    expect(parseGeneralImageMethodRegionPreparationReceipt({ ...reused, logicalOperations: 0 })).toBeNull();
    expect(parseGeneralImageMethodRegionPreparationReceipt({ ...receipt, completedOperations: 0 })).toBeNull();
    expect(parseGeneralImageMethodRegionPreparationReceipt({ ...receipt, logicalOperations: 3 })).toBeNull();
    expect(parseGeneralImageMethodRegionPreparationSummary({ ...historicalSummary, logicalOperations: 2 })).toBeNull();
  });

  it('keeps exact support identity across appearance changes and misses every changed support boundary', async () => {
    const appearanceDefinition: GeneralImageMethodDefinition = { ...definition, parameters: [...definition.parameters, { name: 'strength', type: 'number', min: 0, max: 1, default: 0.5 }] };
    const invocation = { ...base, parameters: [...base.parameters, { name: 'strength', value: 0.2 }] };
    const method = { methodId: 'method', version: 1, parentDigest: null, definition: appearanceDefinition, contentDigest: await digestGeneralImageMethodDefinition(appearanceDefinition), provenance: { model: 'test', route: 'repair' as const } };
    const request = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task', intentEpoch: 0, source, protectionMask: null, method, invocation, invocationDigest: await digestGeneralImageMethodInvocation(invocation) };
    const key = await digestGeneralImageMethodRegionPreparationSupportKey(request, 'registry-1');
    const changedAppearance = { ...invocation, parameters: [invocation.parameters[0]!, { name: 'strength', value: 0.8 }] };
    expect(await digestGeneralImageMethodRegionPreparationSupportKey({ ...request, invocation: changedAppearance, invocationDigest: await digestGeneralImageMethodInvocation(changedAppearance) }, 'registry-1')).toBe(key);
    const changedQuery = { ...invocation, parameters: [{ name: 'object', value: 'car' }, invocation.parameters[1]!] };
    expect(await digestGeneralImageMethodRegionPreparationSupportKey({ ...request, invocation: changedQuery, invocationDigest: await digestGeneralImageMethodInvocation(changedQuery) }, 'registry-1')).not.toBe(key);
    expect(await digestGeneralImageMethodRegionPreparationSupportKey(request, 'registry-2')).not.toBe(key);
    expect(await digestGeneralImageMethodRegionPreparationSupportKey({ ...request, taskId: 'other-task' }, 'registry-1')).not.toBe(key);
    expect(await digestGeneralImageMethodRegionPreparationSupportKey({ ...request, intentEpoch: 1 }, 'registry-1')).not.toBe(key);
    expect(await digestGeneralImageMethodRegionPreparationSupportKey({ ...request, source: { ...source, rgbaBase64: 'CxQe/w==' } }, 'registry-1')).not.toBe(key);
    const protectionMask = { ...source, id: 'mask', name: 'Mask', role: 'mask' as const, rgbaBase64: '/////w==' };
    expect(await digestGeneralImageMethodRegionPreparationSupportKey({ ...request, protectionMask }, 'registry-1')).not.toBe(key);
    const changedDefinition: GeneralImageMethodDefinition = { ...appearanceDefinition, guidance: 'Different immutable method.' };
    expect(await digestGeneralImageMethodRegionPreparationSupportKey({ ...request, method: { ...method, definition: changedDefinition, contentDigest: await digestGeneralImageMethodDefinition(changedDefinition) } }, 'registry-1')).not.toBe(key);
    await expect(digestGeneralImageMethodRegionPreparationSupportKey({ ...request, invocationDigest: '0'.repeat(64) }, 'registry-1')).rejects.toThrow();
  });

  it('verifies original invocation and method digests without changing the invocation digest domain', async () => {
    const contentDigest = await digestGeneralImageMethodDefinition(definition);
    const invocationDigest = await digestGeneralImageMethodInvocation(base);
    expect(invocationDigest).toBe(await sha256Text(canonicalStableJson(base, { maxDepth: 12, maxNodes: 1000, maxStringCodeUnits: 60000, maxUtf8Bytes: 150000 }), { domain: 'general-image-method-invocation-v1' }));
    const method = { methodId: 'method', version: 1, contentDigest, parentDigest: null, definition, provenance: { model: 'test', route: 'repair' as const } };
    const request = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task', intentEpoch: 0, source, protectionMask: null, method, invocation: base, invocationDigest };
    expect(parseGeneralImageMethodRegionPreparationRequest(request)).not.toBeNull();
    expect(await verifyGeneralImageMethodRegionPreparationRequest(request)).toBe(true);
    expect(await verifyGeneralImageMethodRegionPreparationRequest({ ...request, invocationDigest: 'c'.repeat(64) })).toBe(false);
    expect(parseGeneralImageMethodRegionPreparationRequest({ ...request, invocation: { ...base, targetRegionId: 'old' } })).toBeNull();
    expect(parseGeneralImageMethodRegionPreparationRequest({ ...request, version: 'general-image-v12' })).toBeNull();
    const invocation = { ...base, targetRegionId: 'region' };
    const resolvedInvocationDigest = await digestGeneralImageMethodInvocation(invocation);
    const execution = { definition, contentDigest, invocation, invocationDigest: resolvedInvocationDigest, preparation: { ...receipt, methodContentDigest: contentDigest, originalInvocationDigest: invocationDigest, resolvedInvocationDigest } };
    expect(await verifyGeneralImageMethodExecution(execution)).toBe(true);
    const sourceDigest = await digestGeneralImagePixels(source);
    const effectiveMask = { ...source, id: 'mask', name: 'Mask', role: 'mask' as const, rgbaBase64: '/////w==' };
    const resultReceipt = { ...execution.preparation, supportKey: await digestGeneralImageMethodRegionPreparationSupportKey(request, receipt.registryId), sourceDigest, sourceSha256: sourceDigest, effectiveMaskSha256: await digestGeneralImagePixels(effectiveMask) };
    const region = { id: 'region', taskId: 'task', intentEpoch: 0, sourceAssetId: 'source', sourceSha256: sourceDigest, maskSha256: await sha256Bytes(new Uint8Array([255])), width: 1, height: 1, version: 1,
      bounds: { x: 0, y: 0, width: 1, height: 1 }, coverage: 1, parentIds: [], overlayPreviewId: null, provenance: 'model' as const, modelId: model.modelId, checkpointSha256: model.checkpointSha256, score: 0.9, scoreKind: 'detector-confidence' as const, alpha8Base64: '/w==' };
    const result = { receipt: resultReceipt, invocation, region, effectiveMask };
    expect(await verifyGeneralImageMethodRegionPreparationResult(request, result)).toBe(true);
    expect(await verifyGeneralImageMethodRegionPreparationResult(request, { ...result, receipt: { ...resultReceipt, effectiveMaskSha256: region.maskSha256 } })).toBe(false);
    expect(await verifyGeneralImageMethodRegionPreparationResult({ ...request, source: { ...source, rgbaBase64: 'CxQe/w==' } }, result)).toBe(false);
    expect(await verifyGeneralImageMethodRegionPreparationResult(request, { ...result, receipt: { ...resultReceipt, taskId: 'other-task' } })).toBe(false);

    expect(parseGeneralImageMethodExecution({ ...execution, preparation: undefined })).toBeNull();
    expect(await verifyGeneralImageMethodExecution({ ...execution, preparation: { ...execution.preparation, originalInvocationDigest: '0'.repeat(64) } })).toBe(false);
  });
});
