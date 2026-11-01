import { digestGeneralImagePixels } from './pixelDigest';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { describe, expect, it } from 'vitest';
import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { sha256Text } from '@/lib/automation/core/digest';
import { digestGeneralImageMethodDefinition, digestGeneralImageMethodInvocation, generalImageMethodMetadata, parseGeneralImageMethodDefinition, parseGeneralImageMethodExecution, parseGeneralImageMethodMetadata, renderGeneralImageMethodRegionQuery, validateGeneralImageMethodInvocation, validateGeneralImageMethodPreparationInvocation, verifyGeneralImageMethodExecution } from './methodProtocol';
import { matchesGeneralImageMethodRegionPreparationCapability, parseGeneralImageMethodRegionPreparationCapability, parseGeneralImageMethodRegionPreparationReceipt, parseGeneralImageMethodRegionPreparationRequest, parseGeneralImageMethodRegionPreparationSummary, isIssuedGeneralImageMethodRegionPreparationSummary, issueGeneralImageMethodRegionPreparationSummary, verifyGeneralImageMethodRegionPreparationRequest, verifyGeneralImageMethodRegionPreparationResult } from './methodRegionPreparationProtocol';
import type { GeneralImageMethodDefinition, GeneralImageMethodInvocation } from './methodTypes';
import { GENERAL_IMAGE_METHOD_REGION_PREPARATION_REVISION, GENERAL_IMAGE_METHOD_REGION_PREPARATION_SCHEMA } from './methodRegionPreparationTypes';
import { GENERAL_IMAGE_PROTOCOL } from './types';

const model = { modelId: 'sam3.1-multiplex', checkpointSha256: 'a'.repeat(64), executionRevision: 'native-sam-text-v1' };
const definition: GeneralImageMethodDefinition = {
  schema: 'general-image-method-v3', name: 'Recolor', purpose: 'Recolor the truck', appliesWhen: 'A truck is present', excludes: '', guidance: '', referenceSlots: [],
  parameters: [{ name: 'object', type: 'text', maxLength: 120, default: 'truck' }], artifact: { kind: 'python', program: 'def edit(images, context): return images[0]' },
  regionPreparation: { kind: 'sam-text', model, queryParts: [{ kind: 'parameter', name: 'object' }], matches: 'all-complete', target: 'inside' },
};
const base: GeneralImageMethodInvocation = { parameters: [{ name: 'object', value: 'truck' }], referenceBindings: [] };
const source = { id: 'source', name: 'Source', role: 'source' as const, width: 1, height: 1, rgbaBase64: 'ChQe/w==' };
const summary = { methodContentDigest: 'b'.repeat(64), originalInvocationDigest: 'c'.repeat(64), resolvedInvocationDigest: 'd'.repeat(64), sourceDigest: 'e'.repeat(64), sourceSha256: 'f'.repeat(64), protectionDigest: null, effectiveMaskSha256: '1'.repeat(64), model, completedOperations: 2 };
const receipt = { ...summary, schema: GENERAL_IMAGE_METHOD_REGION_PREPARATION_SCHEMA, preparationId: 'prepared-1', taskId: 'task', intentEpoch: 0, targetRegionId: 'region' };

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
    expect(parseGeneralImageMethodRegionPreparationCapability({ ...capability, models: [] })).toBeNull();
  });

  it('keeps receipt parsing separate from issued browser proof', () => {
    expect(parseGeneralImageMethodRegionPreparationReceipt(receipt)).toEqual(receipt);
    expect(parseGeneralImageMethodRegionPreparationSummary(summary)).toEqual(summary);
    expect(isIssuedGeneralImageMethodRegionPreparationSummary(summary)).toBe(false);
    const issued = issueGeneralImageMethodRegionPreparationSummary(summary)!;
    expect(isIssuedGeneralImageMethodRegionPreparationSummary(issued)).toBe(true);
    expect(isIssuedGeneralImageMethodRegionPreparationSummary(JSON.parse(JSON.stringify(issued)))).toBe(false);
    expect(Object.isFrozen(issued.model)).toBe(true);
    expect(parseGeneralImageMethodRegionPreparationReceipt({ ...receipt, completedOperations: 4 })).toBeNull();
    expect(parseGeneralImageMethodRegionPreparationSummary({ ...summary, targetRegionId: 'handle' })).toBeNull();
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
    const resultReceipt = { ...execution.preparation, sourceDigest, sourceSha256: sourceDigest, effectiveMaskSha256: await digestGeneralImagePixels(effectiveMask) };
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
