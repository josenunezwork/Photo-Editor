import { describe, expect, it } from 'vitest';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { digestGeneralImageMethodDefinition, digestGeneralImageMethodInvocation } from '@/lib/automation/generalImage/methodProtocol';
import { digestGeneralImageMethodSupportSetKey } from '@/lib/automation/generalImage/methodSupportSetPreparationProtocol';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import type { GeneralImageMethodDefinition, GeneralImageMethodVersion } from '@/lib/automation/generalImage/methodTypes';
import type { GeneralImageMethodRegionPreparationRequest, GeneralImageMethodRegionPreparationResult, GeneralImageMethodSupportSetCapability, GeneralImageMethodSupportSetReceipt } from '@/lib/automation/generalImage/methodRegionPreparationTypes';
import type { GeneralImageAsset } from '@/lib/automation/generalImage/types';
import { verifyGeneralImageMethodPreparation } from './generalImageMethodPreparation';
import { GeneralImageMethods } from './generalImageMethods';

const model = { modelId: 'sam', checkpointSha256: 'a'.repeat(64), executionRevision: 'native-v1' };
const capability: GeneralImageMethodSupportSetCapability = { version: 'general-image-method-support-set-v1', executionRevision: 'sam-support-set-preparation-v1', ready: true, models: [model] };
const scope = 'b'.repeat(64);
const expert = (taskId: string) => ({ taskId, intentEpoch: 0, policyId: 'c'.repeat(64), route: 'expert-critic' as const, model: 'expert', reservedMicros: 100, usage: null });
async function fixture(taskId = 'task-1', value = 10, imageService = false) {
  const data = Uint8Array.from([value, 20, 30, 255, 40, 50, 60, 255]);
  const source: GeneralImageAsset = { id: 'source', name: 'Source', role: 'source', ...encodeGeneralImagePixels(2, 1, data)! };
  const definition: Extract<GeneralImageMethodDefinition, { schema: 'general-image-method-v5' }> = {
    schema: 'general-image-method-v5', name: 'Tint group', purpose: 'Tint selected equipment', appliesWhen: 'The named equipment is visible', excludes: '', guidance: '',
    parameters: [{ name: 'tint', type: 'number', min: 0, max: 1, default: 0.5 }], referenceSlots: [],
    artifact: imageService ? { kind: 'image-service', target: 'region-required', promptParts: [{ kind: 'literal', text: 'Tint the selected equipment.' }] } : { kind: 'python', program: 'def edit(images, context): pass' },
    regionPreparation: { kind: 'sam-support-set', model, groups: [{ name: 'equipment', queryParts: [{ kind: 'literal', text: 'equipment' }], matches: 'exactly-one' }], target: 'inside' },
  };
  const method: GeneralImageMethodVersion = { methodId: 'method-shared', version: 1, contentDigest: await digestGeneralImageMethodDefinition(definition), parentDigest: null, definition, provenance: { model: 'planner', route: 'repair' } };
  const invocation = { parameters: [{ name: 'tint', value: 0.5 }], referenceBindings: [] }, handle = `region-${taskId}`, resolved = { ...invocation, targetRegionId: handle };
  const originalInvocationDigest = await digestGeneralImageMethodInvocation(invocation), sourceSha256 = await sha256Bytes(data), alpha = Uint8Array.from([255, 0]);
  const maskSha256 = await sha256Bytes(alpha), lineage = { id: handle, version: 1, maskSha256 };
  const effectiveBytes = Uint8Array.from([0, 0, 0, 255, 0, 0, 0, 0]);
  const request: GeneralImageMethodRegionPreparationRequest = { version: 'general-image-v13', taskId, intentEpoch: 0, source, protectionMask: null, method, invocation, invocationDigest: originalInvocationDigest };
  const preparationId = `preparation-${taskId}`, registryId = `registry-${taskId}`;
  const receipt: GeneralImageMethodSupportSetReceipt = {
    schema: 'general-image-method-region-preparation-v4', proofRevision: 'sam-support-set-v1', preparationId, originPreparationId: preparationId, taskId, intentEpoch: 0, registryId,
    methodContentDigest: method.contentDigest, originalInvocationDigest, resolvedInvocationDigest: await digestGeneralImageMethodInvocation(resolved), sourceDigest: sourceSha256, sourceSha256, protectionDigest: null, effectiveMaskSha256: await sha256Bytes(effectiveBytes), model, targetRegionId: handle,
    target: 'inside', groups: [{ name: 'equipment', query: 'equipment', matches: 'exactly-one', matchedCount: 1, returnedCount: 1, hasMore: false, nativeRegions: [lineage], region: lineage, preAdmitInstances: 0, cumulativeInstances: 1, operationsBefore: 0, cumulativeOperations: 1, preAdmitRegions: 0, cumulativeRegions: 1 }],
    combinedRegion: lineage, supportRegion: lineage, logicalOperations: 1, logicalRegions: 1, registeredRegions: 1, chargedRegionOperations: 1, completedOperations: 1, supportOrigin: 'computed', supportKey: await digestGeneralImageMethodSupportSetKey(request, registryId, capability),
  };
  const result: GeneralImageMethodRegionPreparationResult = { receipt, invocation: resolved,
    region: { ...lineage, taskId, intentEpoch: 0, sourceAssetId: source.id, sourceSha256, width: 2, height: 1, bounds: { x: 0, y: 0, width: 1, height: 1 }, coverage: 0.5, parentIds: [], overlayPreviewId: null, provenance: 'model', modelId: model.modelId, checkpointSha256: model.checkpointSha256, score: 0.9, scoreKind: 'detector-confidence', alpha8Base64: btoa(String.fromCharCode(...alpha)) },
    effectiveMask: { id: 'mask', name: 'Support', role: 'mask', ...encodeGeneralImagePixels(2, 1, effectiveBytes)! },
  };
  return { source, definition, method, request, result, receipt, invocation };
}
async function prepared(f: Awaited<ReturnType<typeof fixture>>) {
  const value = await verifyGeneralImageMethodPreparation(f.request, f.result, capability, () => true);
  if (!value) throw new Error('Expected independently verified support-set preparation.');
  return value;
}

describe('ordinary methods with V5 support sets', () => {
  it('requires the distinct actual capability for creation, selection and live use', async () => {
    const f = await fixture(); const unavailable = new GeneralImageMethods(() => 'missing');
    expect(await unavailable.create(f.definition, null, 'planner', 'repair')).toBeNull(); expect(await unavailable.addSelected([f.method])).toBe(false);
    const methods = new GeneralImageMethods(() => 'shared', undefined, capability);
    const method = (await methods.create(f.definition, null, 'planner', 'repair'))!; expect(method).toEqual(f.method);
    methods.setSupportSetCapability({ ...capability, ready: false });
    expect(methods.find(method.methodId, method.contentDigest)).toBeNull(); expect(methods.metadata()).toEqual([]);
    methods.setSupportSetCapability(capability); expect(methods.find(method.methodId, method.contentDigest)).toEqual(method);
    expect(await methods.begin(method, f.result.invocation, [f.source], 'task-1', 0, f.receipt.effectiveMaskSha256)).toBeNull();
  });
  it('requires one privately verified source-only preparation and consumes it once', async () => {
    const f = await fixture(); const methods = new GeneralImageMethods(() => 'shared', undefined, capability);
    const method = (await methods.create(f.definition, null, 'planner', 'repair'))!, support = await prepared(f);
    const reference: GeneralImageAsset = { ...f.source, id: 'reference', role: 'reference' };
    expect(await methods.begin(method, f.result.invocation, [f.source, reference], 'task-1', 0, f.receipt.effectiveMaskSha256, undefined, support)).toBeNull();
    expect(await methods.begin(method, f.result.invocation, [f.source], 'task-1', 0, f.receipt.effectiveMaskSha256, undefined, JSON.parse(JSON.stringify(support)))).toBeNull();
    const trial = await methods.begin(method, f.result.invocation, [f.source], 'task-1', 0, f.receipt.effectiveMaskSha256, undefined, support);
    expect(trial?.execution.preparation).toEqual(f.receipt);
    expect(await methods.begin(method, f.result.invocation, [f.source], 'task-1', 0, f.receipt.effectiveMaskSha256, undefined, support)).toBeNull();
  });
  it('threads support-set preparation into actual qualification and preserves same-method/scope exemplar reuse', async () => {
    const first = await fixture(); const methods = new GeneralImageMethods(() => 'shared', undefined, capability);
    const method = (await methods.create(first.definition, null, 'planner', 'repair'))!, firstSupport = await prepared(first);
    const trial = (await methods.begin(method, first.result.invocation, [first.source], 'task-1', 0, first.receipt.effectiveMaskSha256, undefined, firstSupport))!;
    await methods.attach(trial.invocationId, 'candidate-1', first.source, ['req-1']);
    expect(methods.qualificationRoute('task-1', 'candidate-1', 0, scope)).toBe('required');
    methods.review('task-1', 'candidate-1', 0, 'model', true, ['req-1'], scope, expert('task-1'));
    const evidence = methods.evidence(method.methodId, method.contentDigest, 'task-1', 0, new Set(['candidate-1']))!;
    expect(evidence.preparation).toEqual(firstSupport.summary); expect(evidence.qualification?.preparation?.proofRevision).toBe('sam-support-set-v1');
    if (firstSupport.summary.proofRevision !== 'sam-support-set-v1') throw new Error('Expected support-set summary.');
    const mismatched = new GeneralImageMethods(() => 'mismatched', undefined, capability);
    expect(await mismatched.addSelected([method], [{ methodId: method.methodId, contentDigest: method.contentDigest, ...evidence, preparation: { ...firstSupport.summary, groups: firstSupport.summary.groups.map(group => ({ ...group, name: 'other' })) } }])).toBe(false);
    const selected = new GeneralImageMethods(() => 'selected', undefined, capability);
    expect(await selected.addSelected([method], [{ methodId: method.methodId, contentDigest: method.contentDigest, ...evidence }])).toBe(true);
    const next = await fixture('task-2', 11), nextSupport = await prepared(next);
    const reuse = (await selected.begin(method, next.result.invocation, [next.source], 'task-2', 0, next.receipt.effectiveMaskSha256, undefined, nextSupport))!;
    await selected.attach(reuse.invocationId, 'candidate-2', next.source, ['req-1']);
    expect(selected.qualificationRoute('task-2', 'candidate-2', 0, scope)).toBe('qualified');
    selected.review('task-2', 'candidate-2', 0, 'model', true, ['req-1'], scope);
    expect(selected.proves('candidate-2', 'task-2', 0, ['req-1'], 'method-reused')).toBe(true);
    expect(selected.evidence(method.methodId, method.contentDigest, 'task-2', 0, new Set(['candidate-2']))?.qualification).toBe(evidence.qualification);
  });
  it('refuses capability revocation during trial hashing without consuming the verified preparation', async () => {
    const f = await fixture(); const methods = new GeneralImageMethods(() => 'shared', undefined, capability);
    const method = (await methods.create(f.definition, null, 'planner', 'repair'))!, support = await prepared(f);
    const pending = methods.begin(method, f.result.invocation, [f.source], 'task-1', 0, f.receipt.effectiveMaskSha256, undefined, support);
    methods.setSupportSetCapability(undefined); expect(await pending).toBeNull(); methods.setSupportSetCapability(capability);
    expect(await methods.begin(method, f.result.invocation, [f.source], 'task-1', 0, f.receipt.effectiveMaskSha256, undefined, support)).not.toBeNull();
  });
  it('retains the service-context binding for a region-required V5 image-service method', async () => {
    const f = await fixture('task-service', 10, true); const methods = new GeneralImageMethods(() => 'shared', undefined, capability);
    const method = (await methods.create(f.definition, null, 'planner', 'repair'))!, support = await prepared(f), service = 'd'.repeat(64);
    expect(await methods.begin(method, f.result.invocation, [f.source], 'task-service', 0, f.receipt.effectiveMaskSha256, undefined, support)).toBeNull();
    expect(await methods.begin(method, f.result.invocation, [f.source], 'task-service', 0, f.receipt.effectiveMaskSha256, service, support)).toMatchObject({ execution: { serviceContextDigest: service, preparation: f.receipt } });
  });
});
