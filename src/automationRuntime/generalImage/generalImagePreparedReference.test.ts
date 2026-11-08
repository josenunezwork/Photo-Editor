import { describe, expect, it, vi } from 'vitest';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { encodeGeneralImagePixels, decodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { digestGeneralImagePixels } from '@/lib/automation/generalImage/pixelDigest';
import { digestGeneralImageMethodDefinition, digestGeneralImageMethodInvocation } from '@/lib/automation/generalImage/methodProtocol';
import { createGeneralImageMethodReferenceWitness, digestGeneralImageMethodReferenceWitness } from '@/lib/automation/generalImage/methodReferenceWitness';
import { digestGeneralImagePreparedReferenceSupportKey } from '@/lib/automation/generalImage/methodRegionPreparationProtocol';
import type { GeneralImageMethodDefinition } from '@/lib/automation/generalImage/methodTypes';
import type { GeneralImageMethodRegionPreparationRequest, GeneralImageMethodRegionPreparationResult } from '@/lib/automation/generalImage/methodRegionPreparationTypes';
import type { GeneralImageWorkerPort, GeneralImageCanvasPort, GeneralImageWorkerStatus, GeneralImageProposal } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_TEST_POLICY, generalImageTestTurn } from '@/test/generalImageModelFixture';
import { verifyGeneralImageMethodPreparation, prepareGeneralImageMethodRegion } from './generalImageMethodPreparation';
import { GeneralImageMethods } from './generalImageMethods';
import { ordinaryGeneralImageMethodPreparation, generalImagePreparedReferenceReviewIsComplete } from './generalImagePreparedReference';
import { createGeneralImageTaskController } from './generalImageTaskController';

const model = { modelId: 'sam', checkpointSha256: 'a'.repeat(64), executionRevision: 'sam-revision' };
const capability = { version: 'general-image-method-prepared-reference-v1' as const, executionRevision: 'sam-source-reference-preparation-v1' as const, ready: true, models: [model] };
const candidateBytes = new Uint8Array([11, 20, 30, 255, 40, 50, 60, 128]);
async function fixture(tint = 1, referenceRed = 200, taskId = 'task-1') {
  const source = { id: 'source', name: 'Source', role: 'source' as const, ...encodeGeneralImagePixels(2, 1, new Uint8Array([10, 20, 30, 255, 40, 50, 60, 128]))! };
  const reference = { id: 'badge-image', name: 'Original badge.jpg', role: 'reference' as const, ...encodeGeneralImagePixels(1, 1, new Uint8Array([referenceRed, 10, 20, 255]))! };
  const definition: GeneralImageMethodDefinition = { schema: 'general-image-method-v4', name: 'Badge tint', purpose: 'Tint with badge reference', appliesWhen: 'A badge reference is admitted', excludes: '', guidance: '', parameters: [{ name: 'tint', type: 'number', min: 0, max: 10, default: 1 }], referenceSlots: [{ name: 'badge', required: true }], artifact: { kind: 'python', program: 'def edit(images, context): pass' }, regionPreparation: { kind: 'sam-text', model, queryParts: [{ kind: 'literal', text: 'object' }], matches: 'exactly-one', target: 'inside' } };
  const method = { methodId: 'method-1', version: 1, parentDigest: null, contentDigest: await digestGeneralImageMethodDefinition(definition), definition, provenance: { model: 'planner', route: 'repair' as const } };
  const invocation = { parameters: [{ name: 'tint', value: tint }], referenceBindings: [{ name: 'badge', assetId: reference.id }] };
  const request: GeneralImageMethodRegionPreparationRequest = { version: 'general-image-v13', taskId, intentEpoch: 0, source, protectionMask: null, method, invocation, invocationDigest: await digestGeneralImageMethodInvocation(invocation), referencePreparation: { kind: 'task-reference', reference } };
  return { source, reference, method, invocation, request };
}
async function resultFor(request: GeneralImageMethodRegionPreparationRequest, preparationId = 'prep-1'): Promise<GeneralImageMethodRegionPreparationResult> {
  if (request.referencePreparation?.kind !== 'task-reference') throw new Error('Expected admitted reference.');
  const referenceWitness = (await createGeneralImageMethodReferenceWitness('badge', request.referencePreparation.reference))!;
  const regionId = `region-${preparationId}`;
  const invocation = { ...request.invocation, targetRegionId: regionId };
  const sourceSha256 = await digestGeneralImagePixels(request.source);
  const mask = new Uint8Array([0, 0, 0, 255, 0, 0, 0, 0]);
  return { invocation, receipt: { schema: 'general-image-method-region-preparation-v3', proofRevision: 'sam-source-reference-v1', completedOperations: 1, logicalOperations: 1, supportOrigin: 'computed', originPreparationId: preparationId, preparationId, taskId: request.taskId, intentEpoch: request.intentEpoch, methodContentDigest: request.method.contentDigest, originalInvocationDigest: request.invocationDigest, resolvedInvocationDigest: await digestGeneralImageMethodInvocation(invocation), sourceDigest: sourceSha256, sourceSha256, protectionDigest: request.protectionMask ? await digestGeneralImagePixels(request.protectionMask) : null, effectiveMaskSha256: await sha256Bytes(mask), targetRegionId: regionId, model, registryId: 'registry-1', supportKey: await digestGeneralImagePreparedReferenceSupportKey(request, 'registry-1', referenceWitness, capability), referenceWitness, referenceWitnessDigest: await digestGeneralImageMethodReferenceWitness(referenceWitness) }, region: { id: regionId, taskId: request.taskId, intentEpoch: request.intentEpoch, sourceAssetId: request.source.id, sourceSha256, maskSha256: await sha256Bytes(new Uint8Array([255, 0])), width: 2, height: 1, version: 1, bounds: { x: 0, y: 0, width: 1, height: 1 }, coverage: 0.5, parentIds: [], overlayPreviewId: null, provenance: 'model', modelId: model.modelId, checkpointSha256: model.checkpointSha256, score: 1, scoreKind: 'detector-confidence', alpha8Base64: btoa(String.fromCharCode(255, 0)) }, effectiveMask: { id: 'mask', name: 'Support', role: 'mask', ...encodeGeneralImagePixels(2, 1, mask)! } };
}
const status: GeneralImageWorkerStatus = { version: 'general-image-v13', workerId: 'worker', runtime: 'ready', provider: 'openai', model: GENERAL_IMAGE_TEST_POLICY.routine.model, providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: null, methodPreparedReference: capability };

describe('ordinary prepared-reference methods', () => {
  it('requires the exact new capability and independently checks the reference pixels, invocation and fresh computed proof', async () => {
    const first = await fixture(); const result = await resultFor(first.request);
    expect(await verifyGeneralImageMethodPreparation(first.request, result, capability, () => true)).not.toBeNull();
    expect(await verifyGeneralImageMethodPreparation(first.request, result, { ...capability, ready: false }, () => true)).toBeNull();
    expect(await verifyGeneralImageMethodPreparation(first.request, result, { version: 'general-image-method-region-preparation-v2', ready: true, executionRevision: 'sam-text-region-preparation-v2', models: [model] }, () => true)).toBeNull();
    const changed = await fixture(1, 100);
    expect(await verifyGeneralImageMethodPreparation(changed.request, result, capability, () => true)).toBeNull();
    expect(await verifyGeneralImageMethodPreparation(first.request, result, capability, () => true, changed.reference)).toBeNull();
    expect(await verifyGeneralImageMethodPreparation(first.request, { ...result, receipt: { ...result.receipt, supportOrigin: 'same-task-reuse', completedOperations: 0 } }, capability, () => true)).toBeNull();
    expect(await verifyGeneralImageMethodPreparation(first.request, { ...result, invocation: { ...result.invocation, referenceBindings: [{ name: 'badge', assetId: 'another-image' }] } }, capability, () => true)).toBeNull();
  });
  it('runs fresh preparation for changed appearance inputs and passes the actual V4 capability to transport', async () => {
    const first = await fixture(); const next = await fixture(2); const abort = new AbortController();
    const worker = { prepareMethodRegion: vi.fn().mockResolvedValueOnce(await resultFor(first.request, 'prep-1')).mockResolvedValueOnce(await resultFor(next.request, 'prep-2')) };
    expect(await prepareGeneralImageMethodRegion(worker, first.request, capability, abort.signal, () => true, first.reference)).not.toBeNull();
    expect(await prepareGeneralImageMethodRegion(worker, next.request, capability, abort.signal, () => true, next.reference)).not.toBeNull();
    expect(worker.prepareMethodRegion).toHaveBeenCalledTimes(2);
    expect(worker.prepareMethodRegion.mock.calls[0]?.[2]).toEqual(capability);
    expect(await prepareGeneralImageMethodRegion(worker, first.request, capability, abort.signal, () => true, first.reference)).toBeNull();
  });
  it('does not inherit another reference qualification and independently checks the supplied execution reference', async () => {
    const first = await fixture(); const firstResult = await resultFor(first.request);
    const methods = new GeneralImageMethods(() => 'trial', capability);
    expect(await methods.addSelected([first.method])).toBe(true);
    const firstProof = (await verifyGeneralImageMethodPreparation(first.request, firstResult, capability, () => true))!;
    const firstTrial = (await methods.begin(first.method, firstResult.invocation, [first.source, first.reference], 'task-1', 0, firstResult.receipt.effectiveMaskSha256, undefined, firstProof))!;
    await methods.attach(firstTrial.invocationId, 'candidate-1', encodeGeneralImagePixels(2, 1, candidateBytes)!, ['req-1']);
    const scope = 'b'.repeat(64);
    expect(methods.qualificationRoute('task-1', 'candidate-1', 0, scope)).toBe('required');
    methods.review('task-1', 'candidate-1', 0, 'human', true, ['req-1'], scope);
    expect(methods.evidence(first.method.methodId, first.method.contentDigest, 'task-1', 0, new Set(['candidate-1']))).not.toBeNull();
    const same = await fixture(1, 200, 'task-same'); const sameResult = await resultFor(same.request, 'prep-same');
    const sameProof = (await verifyGeneralImageMethodPreparation(same.request, sameResult, capability, () => true))!;
    const sameTrial = (await methods.begin(same.method, sameResult.invocation, [same.source, same.reference], 'task-same', 0, sameResult.receipt.effectiveMaskSha256, undefined, sameProof))!;
    await methods.attach(sameTrial.invocationId, 'candidate-same', encodeGeneralImagePixels(2, 1, candidateBytes)!, ['req-1']);
    expect(methods.lookupQualification(same.method.contentDigest, null, scope, sameTrial.invocationId)).toBe(true);
    expect(methods.qualificationRoute('task-same', 'candidate-same', 0, scope)).toBe('qualified');
    const changed = await fixture(1, 100, 'task-2'); const changedResult = await resultFor(changed.request, 'prep-2');
    const changedProof = (await verifyGeneralImageMethodPreparation(changed.request, changedResult, capability, () => true))!;
    expect(await methods.begin(changed.method, changedResult.invocation, [changed.source, first.reference], 'task-2', 0, changedResult.receipt.effectiveMaskSha256, undefined, changedProof)).toBeNull();
    const nextTrial = (await methods.begin(changed.method, changedResult.invocation, [changed.source, changed.reference], 'task-2', 0, changedResult.receipt.effectiveMaskSha256, undefined, changedProof))!;
    await methods.attach(nextTrial.invocationId, 'candidate-2', encodeGeneralImagePixels(2, 1, candidateBytes)!, ['req-1']);
    expect(methods.lookupQualification(changed.method.contentDigest, null, scope, nextTrial.invocationId)).toBe(false);
    expect(methods.qualificationRoute('task-2', 'candidate-2', 0, scope)).toBe('required');
    methods.review('task-2', 'candidate-2', 0, 'model', true, ['req-1'], scope);
    expect(methods.export(changed.method.methodId, changed.method.contentDigest, 'task-2', 0, new Set(['candidate-2']))).toBeNull();
  });
  it('withholds V4 metadata and creation when the exact capability is unavailable', async () => {
    const f = await fixture(); const methods = new GeneralImageMethods(() => 'trial');
    expect(await methods.create(f.method.definition, null, 'planner', 'repair')).toBeNull();
    methods.setPreparedReferenceCapability(capability);
    const admitted = await methods.create(f.method.definition, null, 'planner', 'repair');
    expect(admitted).not.toBeNull(); expect(methods.metadata()).toHaveLength(1);
    methods.setPreparedReferenceCapability({ ...capability, ready: false });
    expect(methods.metadata()).toHaveLength(0);
    expect(methods.reusable(admitted!.methodId, admitted!.contentDigest)).toBeNull();
  });
  it('binds ordinary preparation to one exact admitted slot and requires source, candidate, support and reference review previews', async () => {
    const f = await fixture();
    const input = await ordinaryGeneralImageMethodPreparation(f.method, f.invocation, [f.source, f.reference], 'task-1', 0, status);
    expect(input?.request.referencePreparation).toEqual({ kind: 'task-reference', reference: f.reference });
    expect(await ordinaryGeneralImageMethodPreparation(f.method, f.invocation, [f.source], 'task-1', 0, status)).toBeNull();
    const result = await resultFor(f.request);
    const previews = [{ assetId: f.source.id, role: 'source' as const, width: 2, height: 1, dataUrl: 'data:image/png;base64,AA==' }, { assetId: 'candidate', role: 'candidate' as const, width: 2, height: 1, dataUrl: 'data:image/png;base64,AA==' }, { assetId: result.invocation.targetRegionId!, role: 'region' as const, width: 2, height: 1, dataUrl: 'data:image/png;base64,AA==' }, { assetId: f.reference.id, role: 'reference' as const, width: 1, height: 1, dataUrl: 'data:image/png;base64,AA==' }];
    expect(generalImagePreparedReferenceReviewIsComplete(f.method.definition, result.invocation, previews, f.source.id, 'candidate')).toBe(true);
    for (const omitted of previews) expect(generalImagePreparedReferenceReviewIsComplete(f.method.definition, result.invocation, previews.filter(preview => preview !== omitted), f.source.id, 'candidate')).toBe(false);
  });
  it('preserves the original protection mask through prepare and execution before issuing reference-aware save evidence', async () => {
    const f = await fixture();
    const protection = { id: 'original-protection', name: 'Original allowed area', role: 'mask' as const, ...encodeGeneralImagePixels(2, 1, new Uint8Array([255, 255, 255, 255, 255, 255, 255, 0]))! };
    const proposals: GeneralImageProposal[] = [
      { kind: 'plan', requirements: ['Tint the object'], methodRequirements: [{ kind: 'method-tested', visualRequirementIndexes: [0] }], summary: 'Prepare, apply and test.' },
      { kind: 'method-create', definition: f.method.definition, invocation: f.invocation, parentDigest: null, requirementIds: ['req-1'] },
      { kind: 'critique', verdict: 'accept', summary: 'Reference and support checked.', issues: [], metRequirementIds: ['req-1'], unmetRequirementIds: [] },
    ];
    let prepared = 0;
    const worker: GeneralImageWorkerPort = { status: vi.fn().mockResolvedValue(status), propose: vi.fn(async request => generalImageTestTurn(request, proposals.shift()!)), prepareMethodRegion: vi.fn(async request => resultFor(request, `prep-${++prepared}`)), experiment: vi.fn().mockResolvedValue({ kind: 'candidate', pixels: encodeGeneralImagePixels(2, 1, candidateBytes)!, report: { summary: 'Tinted.', measurements: {} } }), imageEdit: vi.fn(), cancel: vi.fn().mockResolvedValue(undefined) };
    const canvas: GeneralImageCanvasPort = { capture: vi.fn(), publish: vi.fn() };
    let id = 0;
    const controller = createGeneralImageTaskController(worker, canvas, { createTaskId: () => `id-${++id}`, createPreview: async (pixels, assetId, role) => ({ assetId, role, width: pixels.width, height: pixels.height, dataUrl: 'data:image/png;base64,AA==' }) });
    await controller.start({ goal: 'Tint the object', assets: [f.source, f.reference, protection], binding: { documentId: 'document', revision: 1, generation: 1 }, sourceKey: null, sharePreviews: true, maxImageCostMicros: 0, maxModelCostMicros: 1_000_000 });
    expect(worker.prepareMethodRegion).toHaveBeenCalledOnce(); expect(worker.experiment).toHaveBeenCalledOnce();
    const execution = vi.mocked(worker.experiment).mock.calls[0]![0];
    expect(execution.method?.definition.schema).toBe('general-image-method-v4');
    expect(execution.assets.filter(asset => asset.role === 'reference')).toEqual([f.reference]);
    expect(execution.assets.filter(asset => asset.role === 'mask')).toEqual([protection]);
    expect(vi.mocked(worker.prepareMethodRegion!).mock.calls[0]?.[0].protectionMask).toEqual(protection);
    expect(execution.method?.preparation?.protectionDigest).toBe(await digestGeneralImagePixels(protection));
    const critic = vi.mocked(worker.propose).mock.calls.find(([request]) => request.role === 'critic')![0];
    expect(critic.routing.route).toBe('expert-critic');
    expect(critic.previews).toEqual(expect.arrayContaining([expect.objectContaining({ role: 'source' }), expect.objectContaining({ role: 'candidate' }), expect.objectContaining({ role: 'region', assetId: execution.method!.invocation.targetRegionId }), expect.objectContaining({ role: 'reference', assetId: f.reference.id })]));
    const method = controller.getSnapshot().methods![0]!;
    const evidence = controller.methodEvidence!(method.methodId, method.contentDigest);
    expect(evidence?.preparation?.proofRevision).toBe('sam-source-reference-v1');
    expect(evidence?.qualification?.preparation).toEqual(evidence?.preparation);
    expect(await controller.exportMethod!(method.methodId, method.contentDigest)).not.toBeNull();
  });
  it.each(['alpha', 'outside-support'] as const)('rejects a prepared-reference candidate that changes %s before visual qualification', async boundary => {
    const f = await fixture();
    const proposals: GeneralImageProposal[] = [{ kind: 'plan', requirements: ['Tint the object'], methodRequirements: [{ kind: 'method-tested', visualRequirementIndexes: [0] }], summary: 'Test a prepared reference method.' }, { kind: 'method-create', definition: f.method.definition, invocation: f.invocation, parentDigest: null, requirementIds: ['req-1'] }, { kind: 'finish', outcome: 'partial', summary: 'Preservation failed.', unmet: [] }];
    const invalid = new Uint8Array(candidateBytes); invalid[boundary === 'alpha' ? 3 : 4] = 99;
    const worker: GeneralImageWorkerPort = { status: vi.fn().mockResolvedValue(status), propose: vi.fn(async request => generalImageTestTurn(request, proposals.shift()!)), prepareMethodRegion: vi.fn(async request => resultFor(request)), experiment: vi.fn().mockResolvedValue({ kind: 'candidate', pixels: encodeGeneralImagePixels(2, 1, invalid)!, report: { summary: '', measurements: {} } }), imageEdit: vi.fn(), cancel: vi.fn().mockResolvedValue(undefined) };
    let id = 0;
    const controller = createGeneralImageTaskController(worker, { capture: vi.fn(), publish: vi.fn() }, { createTaskId: () => `id-${++id}`, createPreview: async (pixels, assetId, role) => ({ assetId, role, width: pixels.width, height: pixels.height, dataUrl: 'data:image/png;base64,AA==' }) });
    await controller.start({ goal: 'Tint the object', assets: [f.source, f.reference], binding: { documentId: 'document', revision: 1, generation: 1 }, sourceKey: null, sharePreviews: true, maxImageCostMicros: 0, maxModelCostMicros: 1_000_000 });
    expect(worker.prepareMethodRegion).toHaveBeenCalledOnce();
    expect(worker.experiment).toHaveBeenCalledOnce();
    expect(vi.mocked(worker.propose).mock.calls.some(([request]) => request.role === 'critic')).toBe(false);
    const method = controller.getSnapshot().methods![0]!;
    expect(controller.methodEvidence!(method.methodId, method.contentDigest)).toBeNull();
  });
  it('refuses a selected V4 method before planning when the current peer lacks prepared-reference capability', async () => {
    const f = await fixture();
    const worker: GeneralImageWorkerPort = { status: vi.fn().mockResolvedValue({ ...status, methodPreparedReference: undefined }), propose: vi.fn(), experiment: vi.fn(), imageEdit: vi.fn(), cancel: vi.fn().mockResolvedValue(undefined) };
    const controller = createGeneralImageTaskController(worker, { capture: vi.fn(), publish: vi.fn() });
    await controller.start({ goal: 'Tint the object', assets: [f.source, f.reference], selectedMethods: [f.method], binding: { documentId: 'document', revision: 1, generation: 1 }, sourceKey: null, sharePreviews: true, maxImageCostMicros: 0, maxModelCostMicros: 1_000_000 });
    expect(controller.getSnapshot().phase).toBe('failed');
    expect(worker.status).toHaveBeenCalledOnce(); expect(worker.propose).not.toHaveBeenCalled(); expect(worker.experiment).not.toHaveBeenCalled();
  });
  it('refuses current proof after Stop and binds references before yielding to worker preparation', async () => {
    const f = await fixture(); const abort = new AbortController();
    const worker = { prepareMethodRegion: vi.fn(async () => { abort.abort(); return resultFor(f.request); }) };
    expect(await prepareGeneralImageMethodRegion(worker, f.request, capability, abort.signal, () => true, f.reference)).toBeNull();
    const changed = { ...f.reference, ...encodeGeneralImagePixels(1, 1, new Uint8Array([100, 10, 20, 255]))! };
    expect(await ordinaryGeneralImageMethodPreparation(f.method, { ...f.invocation, referenceBindings: [{ name: 'badge', assetId: 'missing-reference' }] }, [f.source, changed], 'task-1', 0, status)).toBeNull();
    expect(decodeGeneralImagePixels(f.source)?.[7]).toBe(128);
  });
});
