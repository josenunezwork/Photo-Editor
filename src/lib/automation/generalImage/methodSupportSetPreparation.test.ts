import { describe, expect, it } from 'vitest';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { digestGeneralImagePixels } from './pixelDigest';
import { digestGeneralImageMethodDefinition, digestGeneralImageMethodInvocation, generalImageMethodMetadata, parseGeneralImageMethodDefinition, parseStoredGeneralImageMethodDefinition, parseGeneralImageMethodExecution, parseGeneralImageMethodMetadata, validateGeneralImageMethodPreparationInvocation, verifyGeneralImageMethodExecution } from './methodProtocol';
import { parseGeneralImageMethodRegionPreparationRequest, parseGeneralImageMethodRegionPreparationReceipt, parseGeneralImageMethodRegionPreparationSummary, parseStoredGeneralImageMethodRegionPreparationSummary, issueGeneralImageMethodRegionPreparationSummary, isIssuedGeneralImageMethodRegionPreparationSummary, summarizeGeneralImageMethodRegionPreparation, verifyGeneralImageMethodRegionPreparationResult } from './methodRegionPreparationProtocol';
import { generalImageMethodSupportSetBounds, renderGeneralImageMethodSupportSetGroups, parseGeneralImageMethodSupportSetPreparation, parseGeneralImageMethodSupportSetCapability, parseStoredGeneralImageMethodSupportSetSummary, matchesGeneralImageMethodSupportSetSummary, digestGeneralImageMethodSupportSetKey } from './methodSupportSetPreparationProtocol';
import { GENERAL_IMAGE_METHOD_SUPPORT_SET_PROOF_REVISION, GENERAL_IMAGE_METHOD_SUPPORT_SET_RECEIPT_SCHEMA, GENERAL_IMAGE_METHOD_SUPPORT_SET_REVISION, GENERAL_IMAGE_METHOD_SUPPORT_SET_SCHEMA } from './methodSupportSetPreparationTypes';
import type { GeneralImageMethodSupportSetGroupProof, GeneralImageMethodSupportSetRegionLineage } from './methodSupportSetPreparationTypes';
import type { GeneralImageMethodDefinition, GeneralImageMethodInvocation } from './methodTypes';
import type { GeneralImageMethodRegionPreparationResult, GeneralImageMethodSupportSetSummary } from './methodRegionPreparationTypes';

const hash = (n: number) => n.toString(16).padStart(64, '0');
const model = { modelId: 'sam3.1', checkpointSha256: hash(1), executionRevision: 'native-sam-text-v1' };
const capability = { version: GENERAL_IMAGE_METHOD_SUPPORT_SET_SCHEMA, executionRevision: GENERAL_IMAGE_METHOD_SUPPORT_SET_REVISION, ready: true, models: [model] };
const source = { id: 'source', name: 'Source', role: 'source' as const, width: 2, height: 1, rgbaBase64: 'ChQe/yg8UP8=' };

export async function supportSetFixture(counts: readonly number[] = [2, 1], target: 'inside' | 'outside' = 'outside') {
  const definition: GeneralImageMethodDefinition = { schema: 'general-image-method-v5', name: 'Recolor objects', purpose: 'Recolor named objects', appliesWhen: 'Objects are present', excludes: '', guidance: '', referenceSlots: [],
    parameters: [{ name: 'object', type: 'text', maxLength: 120, default: 'object0' }, { name: 'strength', type: 'number', min: 0, max: 1, default: 0.5 }], artifact: { kind: 'python', program: 'def edit(images, context): return images[0]' },
    regionPreparation: { kind: 'sam-support-set', model: { ...model }, target, groups: counts.map((_, index) => ({ name: `group${index}`, queryParts: index === 0 ? [{ kind: 'parameter', name: 'object' }] : [{ kind: 'literal', text: `object${index}` }], matches: 'all-complete' })) } };
  const invocation: GeneralImageMethodInvocation = { parameters: [{ name: 'object', value: 'object0' }, { name: 'strength', value: 0.2 }], referenceBindings: [] };
  const method = { methodId: 'method', version: 1, parentDigest: null, definition, contentDigest: await digestGeneralImageMethodDefinition(definition), provenance: { model: 'test', route: 'repair' as const } };
  const request = { version: 'general-image-v14' as const, taskId: 'task', intentEpoch: 0, source: { ...source }, protectionMask: null, method, invocation, invocationDigest: await digestGeneralImageMethodInvocation(invocation) };
  const alphaHash = await sha256Bytes(new Uint8Array([255, 0])), supportHash = target === 'outside' ? await sha256Bytes(new Uint8Array([0, 255])) : alphaHash;
  const region = (id: string, maskSha256 = alphaHash): GeneralImageMethodSupportSetRegionLineage => ({ id, version: 1, maskSha256 });
  let instances = 0, operations = 0, regions = 0;
  const groups: GeneralImageMethodSupportSetGroupProof[] = counts.map((count, index) => {
    const natives = Array.from({ length: count }, (_, native) => region(`g${index}-native${native}`));
    const groupRegion = count === 1 ? { ...natives[0]! } : region(`g${index}-union`);
    const before = { preAdmitInstances: instances, operationsBefore: operations, preAdmitRegions: regions };
    instances += count; operations += 1 + (count > 1 ? 1 : 0); regions += count + (count > 1 ? 1 : 0);
    return { name: `group${index}`, query: `object${index}`, matches: 'all-complete', matchedCount: count, returnedCount: count, hasMore: false,
      nativeRegions: natives, region: groupRegion, ...before, cumulativeInstances: instances, cumulativeOperations: operations, cumulativeRegions: regions };
  });
  const combinedRegion = groups.length === 1 ? { ...groups[0]!.region } : region('combined');
  if (groups.length > 1) { operations++; regions++; }
  const supportRegion = target === 'outside' ? region('support', supportHash) : { ...combinedRegion };
  if (target === 'outside') { operations++; regions++; }
  const effectiveMask = { id: 'mask', name: 'Support', role: 'mask' as const, width: 2, height: 1, rgbaBase64: target === 'outside' ? 'AAAAAP////8=' : '/////wAAAAA=' };
  const resolved = { ...invocation, targetRegionId: supportRegion.id };
  const summary: GeneralImageMethodSupportSetSummary = { proofRevision: GENERAL_IMAGE_METHOD_SUPPORT_SET_PROOF_REVISION, methodContentDigest: method.contentDigest, originalInvocationDigest: request.invocationDigest,
    resolvedInvocationDigest: await digestGeneralImageMethodInvocation(resolved), sourceDigest: await digestGeneralImagePixels(source), sourceSha256: await digestGeneralImagePixels(source), protectionDigest: null,
    effectiveMaskSha256: await digestGeneralImagePixels(effectiveMask), model: { ...model }, completedOperations: operations, target, groups, combinedRegion, supportRegion,
    logicalOperations: operations, logicalRegions: regions, registeredRegions: regions, chargedRegionOperations: operations, supportOrigin: 'computed', originPreparationId: 'prepared',
    supportKey: await digestGeneralImageMethodSupportSetKey(request, 'registry', capability) };
  const receipt = { ...summary, schema: GENERAL_IMAGE_METHOD_SUPPORT_SET_RECEIPT_SCHEMA, preparationId: 'prepared', taskId: 'task', intentEpoch: 0, targetRegionId: supportRegion.id, registryId: 'registry' };
  const result: GeneralImageMethodRegionPreparationResult = { receipt, invocation: resolved, effectiveMask,
    region: { id: supportRegion.id, taskId: 'task', intentEpoch: 0, sourceAssetId: 'source', sourceSha256: summary.sourceSha256, maskSha256: supportRegion.maskSha256,
      width: 2, height: 1, version: 1, bounds: { x: target === 'outside' ? 1 : 0, y: 0, width: 1, height: 1 }, coverage: 0.5, parentIds: target === 'outside' ? [combinedRegion.id] : groups.length > 1 ? groups.map(group => group.region.id) : groups[0]!.nativeRegions.length > 1 ? groups[0]!.nativeRegions.map(native => native.id) : [],
      overlayPreviewId: null, ...(target === 'inside' && groups.length === 1 && counts[0] === 1 ? { provenance: 'model' as const, modelId: model.modelId, checkpointSha256: model.checkpointSha256, score: 1, scoreKind: 'detector-confidence' as const } : { provenance: 'derived' as const, modelId: 'derived' as const, checkpointSha256: null, score: null, scoreKind: null }), alpha8Base64: target === 'outside' ? 'AP8=' : '/wA=' } };
  return { definition, invocation, request, summary, receipt, result, capability };
}

describe('V5 complete source support-set contracts', () => {
  it('keeps V5 storage inert and requires the distinct ready exact-model capability for live parsing', async () => {
    const f = await supportSetFixture(); const before = JSON.stringify(f.definition);
    expect(parseStoredGeneralImageMethodDefinition(f.definition)).toEqual(f.definition);
    expect(parseGeneralImageMethodDefinition(f.definition)).toBeNull(); expect(parseGeneralImageMethodDefinition(f.definition, capability)).toBeNull();
    expect(parseGeneralImageMethodDefinition(f.definition, undefined, capability)).toEqual(f.definition);
    expect(parseGeneralImageMethodDefinition(f.definition, undefined, { ...capability, ready: false })).toBeNull();
    expect(parseGeneralImageMethodDefinition(f.definition, undefined, { ...capability, models: [{ ...model, checkpointSha256: hash(2) }] })).toBeNull();
    expect(parseGeneralImageMethodSupportSetCapability({ ...capability, executionRevision: 'other' })).toBeNull();
    expect(JSON.stringify(f.definition)).toBe(before);
    expect(parseGeneralImageMethodMetadata(generalImageMethodMetadata(f.request.method))).toEqual(generalImageMethodMetadata(f.request.method));
  });

  it('admits source-only Python and region-required image methods and rejects references/native composition', async () => {
    const f = await supportSetFixture();
    const image = { ...f.definition, artifact: { kind: 'image-service', target: 'region-required', promptParts: [{ kind: 'literal', text: 'Recolor the support' }] } };
    expect(parseStoredGeneralImageMethodDefinition(image)).not.toBeNull();
    expect(parseStoredGeneralImageMethodDefinition({ ...image, artifact: { ...image.artifact, target: 'task-allowed-area' } })).toBeNull();
    expect(parseStoredGeneralImageMethodDefinition({ ...f.definition, referenceSlots: [{ name: 'ref', required: true }] })).toBeNull();
    expect(parseGeneralImageMethodRegionPreparationRequest(f.request)).toBeNull();
    expect(parseGeneralImageMethodRegionPreparationRequest(f.request, undefined, capability)).not.toBeNull();
    for (const extra of [{ collectionBinding: { collectionId: 'set' } }, { cohortBinding: { cohortId: 'set' } }, { referencePreparation: { kind: 'task-reference', reference: source } }]) expect(parseGeneralImageMethodRegionPreparationRequest({ ...f.request, ...extra }, undefined, capability)).toBeNull();
  });

  it('bounds legal 2+2+2 and 4+1+1 censuses without imposing two per group or raising task caps', async () => {
    const worst = await supportSetFixture([2, 2, 2]); const spread = await supportSetFixture([4, 1, 1]);
    if (worst.definition.schema !== 'general-image-method-v5' || spread.definition.schema !== 'general-image-method-v5') throw new Error('V5 fixtures required.');
    expect(generalImageMethodSupportSetBounds(worst.definition.regionPreparation)).toEqual({ operations: 8, regions: 11, instances: 6 });
    expect(parseStoredGeneralImageMethodSupportSetSummary(worst.summary)).toMatchObject({ logicalOperations: 8, logicalRegions: 11, chargedRegionOperations: 8, registeredRegions: 11 });
    expect(parseStoredGeneralImageMethodSupportSetSummary(spread.summary)).toMatchObject({ logicalOperations: 6, logicalRegions: 9 });
    expect(11 * 4_194_304).toBe(46_137_344);
    expect(parseStoredGeneralImageMethodSupportSetSummary((await supportSetFixture([2, 4, 1])).summary)).toBeNull();
  });

  it('refuses missing, duplicate, unrenderable or overlong groups before request admission', async () => {
    const f = await supportSetFixture(); if (f.definition.schema !== 'general-image-method-v5') throw new Error('V5 fixture required.');
    const recipe = f.definition.regionPreparation;
    for (const groups of [[], [...recipe.groups, recipe.groups[0]!], [{ ...recipe.groups[0]!, name: 'x'.repeat(41) }], [{ ...recipe.groups[0]!, queryParts: [{ kind: 'parameter', name: 'undeclared' }] }]]) expect(parseGeneralImageMethodSupportSetPreparation({ ...recipe, groups }, f.definition.parameters)).toBeNull();
    expect(renderGeneralImageMethodSupportSetGroups(f.definition, { ...f.invocation, parameters: [{ name: 'object', value: 'x'.repeat(121) }, f.invocation.parameters[1]!] })).toBeNull();
    expect(validateGeneralImageMethodPreparationInvocation(f.definition, { ...f.invocation, targetRegionId: 'old' })).toBe(false);
  });

  it('refuses partial, ambiguous, substituted and inconsistent cumulative origin proofs', async () => {
    const f = await supportSetFixture(); const group = f.summary.groups[0]!;
    for (const patch of [{ returnedCount: 0 }, { hasMore: true }, { matchedCount: 3 }, { cumulativeInstances: 1 }, { preAdmitInstances: 1 }, { cumulativeOperations: 1 }, { preAdmitRegions: 1 }, { matches: 'exactly-one' }]) {
      expect(parseStoredGeneralImageMethodSupportSetSummary({ ...f.summary, groups: [{ ...group, ...patch }, f.summary.groups[1]!] })).toBeNull();
    }
    expect(parseStoredGeneralImageMethodSupportSetSummary({ ...f.summary, groups: [...f.summary.groups].reverse() })).toBeNull();
    expect(parseStoredGeneralImageMethodSupportSetSummary({ ...f.summary, groups: [{ ...group, nativeRegions: [], matchedCount: 0, returnedCount: 0 }, f.summary.groups[1]!] })).toBeNull();
    expect(parseStoredGeneralImageMethodSupportSetSummary({ ...f.summary, chargedRegionOperations: 0 })).toBeNull();
    expect(parseStoredGeneralImageMethodSupportSetSummary({ ...f.summary, referenceWitness: {} })).toBeNull();
    expect(matchesGeneralImageMethodSupportSetSummary(f.definition, f.summary, f.invocation)).toBe(true);
    expect(matchesGeneralImageMethodSupportSetSummary(f.definition, { ...f.summary, model: { ...model, checkpointSha256: hash(2) } })).toBe(false);
  });

  it('retains origin lineage with zero new memo charges and keeps parsed history outside issued authority', async () => {
    const f = await supportSetFixture(); const memo = { ...f.summary, completedOperations: 0, chargedRegionOperations: 0, registeredRegions: 0, supportOrigin: 'same-task-reuse' as const };
    expect(parseStoredGeneralImageMethodRegionPreparationSummary(memo)).toEqual(memo);
    expect(parseGeneralImageMethodRegionPreparationSummary(memo)).toBeNull();
    const issued = issueGeneralImageMethodRegionPreparationSummary(memo, undefined, capability)!;
    expect(isIssuedGeneralImageMethodRegionPreparationSummary(issued)).toBe(true); expect(isIssuedGeneralImageMethodRegionPreparationSummary(structuredClone(issued))).toBe(false);
    const receipt = { ...f.receipt, ...memo, preparationId: 'memo-fresh' };
    expect(summarizeGeneralImageMethodRegionPreparation(receipt, undefined, capability)).toEqual(memo);
    expect(parseGeneralImageMethodRegionPreparationReceipt({ ...receipt, chargedRegionOperations: memo.logicalOperations }, undefined, capability)).toBeNull();
    expect(parseGeneralImageMethodRegionPreparationReceipt({ ...receipt, preparationId: memo.originPreparationId }, undefined, capability)).toBeNull();
  });

  it('binds task/source/protection/model/ordered rendered groups but allows unused appearance values in the memo key', async () => {
    const f = await supportSetFixture(); const changedAppearance = { ...f.invocation, parameters: [f.invocation.parameters[0]!, { name: 'strength', value: 0.8 }] };
    const appearance = { ...f.request, invocation: changedAppearance, invocationDigest: await digestGeneralImageMethodInvocation(changedAppearance) };
    expect(await digestGeneralImageMethodSupportSetKey(appearance, 'registry', capability)).toBe(f.summary.supportKey);
    const changedQuery = { ...f.invocation, parameters: [{ name: 'object', value: 'other' }, f.invocation.parameters[1]!] };
    expect(await digestGeneralImageMethodSupportSetKey({ ...f.request, invocation: changedQuery, invocationDigest: await digestGeneralImageMethodInvocation(changedQuery) }, 'registry', capability)).not.toBe(f.summary.supportKey);
    expect(await digestGeneralImageMethodSupportSetKey({ ...f.request, taskId: 'other' }, 'registry', capability)).not.toBe(f.summary.supportKey);
    expect(await digestGeneralImageMethodSupportSetKey(f.request, 'other-registry', capability)).not.toBe(f.summary.supportKey);
  });

  it('verifies V5 method execution and result digests with original invocation and final support identities', async () => {
    const f = await supportSetFixture();
    const single = await supportSetFixture([1], 'inside');
    expect(await verifyGeneralImageMethodRegionPreparationResult(single.request, single.result, { supportSetCapability: capability })).toBe(true);
    expect(await verifyGeneralImageMethodRegionPreparationResult(f.request, f.result, { supportSetCapability: capability })).toBe(true);
    const execution = { definition: f.definition, contentDigest: f.request.method.contentDigest, invocation: f.result.invocation,
      invocationDigest: f.summary.resolvedInvocationDigest, preparation: f.receipt };
    expect(parseGeneralImageMethodExecution(execution)).toBeNull();
    expect(await verifyGeneralImageMethodExecution(execution, undefined, capability)).toBe(true);
    expect(await verifyGeneralImageMethodRegionPreparationResult(f.request, { ...f.result, region: { ...f.result.region, maskSha256: hash(99) } }, { supportSetCapability: capability })).toBe(false);
    expect(await verifyGeneralImageMethodRegionPreparationResult(f.request, { ...f.result, region: { ...f.result.region, parentIds: ['substituted-parent'] } }, { supportSetCapability: capability })).toBe(false);
    expect(await verifyGeneralImageMethodRegionPreparationResult(f.request, { ...f.result, receipt: { ...f.receipt, effectiveMaskSha256: hash(99) } }, { supportSetCapability: capability })).toBe(false);
    expect(canonicalStableJson(f.summary, { maxDepth: 10, maxNodes: 700, maxStringCodeUnits: 12000, maxUtf8Bytes: 24000 })).not.toContain('alpha8Base64');
  });
});
