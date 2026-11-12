import { reviewGeneralImageFiniteCandidate } from './generalImageFiniteReview';
import type { GeneralImageMethodDefinition } from '@/lib/automation/generalImage/methodTypes';
import type { GeneralImageMethodRegionPreparationRequest, GeneralImageMethodRegionPreparationResult } from '@/lib/automation/generalImage/methodRegionPreparationTypes';
import { GENERAL_IMAGE_METHOD_PREPARED_REFERENCE_SCHEMA, GENERAL_IMAGE_METHOD_PREPARED_REFERENCE_REVISION, GENERAL_IMAGE_METHOD_PREPARED_REFERENCE_RECEIPT_SCHEMA, GENERAL_IMAGE_METHOD_PREPARED_REFERENCE_PROOF_REVISION } from '@/lib/automation/generalImage/methodRegionPreparationTypes';
import { digestGeneralImagePreparedReferenceSupportKey } from '@/lib/automation/generalImage/methodRegionPreparationProtocol';
import { createGeneralImageMethodReferenceWitness, digestGeneralImageMethodReferenceWitness } from '@/lib/automation/generalImage/methodReferenceWitness';
import { prepareGeneralImageMethodRegion } from './generalImageMethodPreparation';
import type { GeneralImageModelRequest, GeneralImageModelTurnResult } from '@/lib/automation/generalImage/types';
import { describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { digestGeneralImagePixels } from '@/lib/automation/generalImage/pixelDigest';
import { digestGeneralImageMethodDefinition, digestGeneralImageMethodInvocation } from '@/lib/automation/generalImage/methodProtocol';
import { digestGeneralImageCollectionReviewReceipt, digestGeneralImageCollectionVisualRequirements, issueGeneralImageCollectionReceipt } from '@/lib/automation/generalImage/collection/collectionProtocol';
import { GENERAL_IMAGE_COLLECTION_REFERENCE_ASSET_ID, GENERAL_IMAGE_COLLECTION_REFERENCE_REGISTRATION_SCHEMA, GENERAL_IMAGE_COLLECTION_REFERENCE_REVISION, GENERAL_IMAGE_COLLECTION_REFERENCE_SCHEMA, type GeneralImageCollectionReferencePolicy, type GeneralImageCollectionReferenceRegistrationRequest } from '@/lib/automation/generalImage/collection/collectionReferenceTypes';
import { registerGeneralImageCollectionReference } from './generalImageCollectionReference';
import { runGeneralImageFiniteMethod, type GeneralImageFiniteMethodInput, type GeneralImageFiniteMethodWorker } from './generalImageFiniteMethod';

async function fixture(prepared = false, referenceValue = 200) {
  const referenceRgba = new Uint8Array([referenceValue, 100, 50, 1, 80, 70, 60, 255]);
  const png = new Uint8Array(encodeRgba8Png({ width: 1, height: 2, data: referenceRgba }));
  const policy: GeneralImageCollectionReferencePolicy = { version: GENERAL_IMAGE_COLLECTION_REFERENCE_SCHEMA, executionRevision: GENERAL_IMAGE_COLLECTION_REFERENCE_REVISION, assetId: GENERAL_IMAGE_COLLECTION_REFERENCE_ASSET_ID, source: { originalSha256: await sha256Bytes(png), sourcePixelDigest: await sha256Bytes(referenceRgba), width: 1, height: 2, encodedBytes: png.length, decodeRevision: 'general-image-raster-decode-v1' as const }, canonicalPngDigest: await sha256Bytes(png), canonicalPngBytes: png.length, bindings: [{ name: 'logo', assetId: GENERAL_IMAGE_COLLECTION_REFERENCE_ASSET_ID }] };
  const parent = issueGeneralImageCollectionReceipt({ collectionId: 'collection', manifestDigest: 'b'.repeat(64), ledgerId: 'ledger', admissionId: 'admission', executionEpoch: 1, ledgerRevision: 1, retained: { modelMicros: 0, imageMicros: 0, totalMicros: 0 }, authorizedMemberIds: ['member'], canaryMemberId: 'member', continued: false, stopped: false })!;
  const referenceWorker = { registerReference: vi.fn(async (request: GeneralImageCollectionReferenceRegistrationRequest, _signal: AbortSignal) => ({ version: request.version, collectionId: request.collectionId, manifestDigest: request.manifestDigest, ledgerId: request.ledgerId, admissionId: request.admissionId, executionEpoch: request.executionEpoch, schema: GENERAL_IMAGE_COLLECTION_REFERENCE_REGISTRATION_SCHEMA, referenceSetDigest: request.referenceSetDigest, registrationId: 'registration' })) };
  const control = new AbortController(); const signal = control.signal;
  const reference = (await registerGeneralImageCollectionReference(referenceWorker, parent, policy, png, { version: GENERAL_IMAGE_COLLECTION_REFERENCE_SCHEMA, executionRevision: GENERAL_IMAGE_COLLECTION_REFERENCE_REVISION, ready: true }, signal, () => true))!;
  const originalDefinition = { schema: 'general-image-method-v1' as const, name: 'Place logo', purpose: 'Use the reference', appliesWhen: 'Photo', excludes: '', guidance: '', parameters: [], referenceSlots: [{ name: 'logo', required: true }], artifact: { kind: 'python' as const, program: 'def edit(images, context): pass' } };
  const model = { modelId: 'sam', checkpointSha256: 'a'.repeat(64), executionRevision: 'sam-revision' };
  const definition: GeneralImageMethodDefinition = prepared ? { ...originalDefinition, schema: 'general-image-method-v4', referenceSlots: [{ name: 'logo', required: true }], regionPreparation: { kind: 'sam-text', model, queryParts: [{ kind: 'literal', text: 'chair' }], matches: 'exactly-one', target: 'inside' } } : originalDefinition;
  const capability = { version: GENERAL_IMAGE_METHOD_PREPARED_REFERENCE_SCHEMA, executionRevision: GENERAL_IMAGE_METHOD_PREPARED_REFERENCE_REVISION, ready: true, models: [model] };
  const invocation = { parameters: [], referenceBindings: policy.bindings };
  const source = { id: 'source', name: 'Source', role: 'source' as const, ...encodeGeneralImagePixels(2, 1, new Uint8Array([10, 20, 30, 255, 40, 50, 60, 255]))! };
  const candidate = encodeGeneralImagePixels(2, 1, new Uint8Array([30, 20, 30, 255, 40, 50, 60, 255]))!;
  const requirements = [{ id: 'req-1', text: 'Reference logo is visible' }];
  let input: GeneralImageFiniteMethodInput = { kind: 'collection', task: { method: { methodId: 'method', version: 1, contentDigest: await digestGeneralImageMethodDefinition(definition), parentDigest: null, definition, provenance: { model: 'planner', route: 'repair' } }, goal: 'Use the reference', visualRequirements: requirements, routingPolicy: GENERAL_IMAGE_TEST_POLICY, imageService: null, serviceContextDigest: null, budgets: { modelMicros: 1_000_000, imageMicros: 0, totalMicros: 1_000_000 } }, invocation, invocationDigest: await digestGeneralImageMethodInvocation(invocation), requirementsDigest: await digestGeneralImageCollectionVisualRequirements(requirements), taskId: 'task', source, reference, signal, budget: { reserve: vi.fn(async () => ({ dispatched: vi.fn(), releaseNotSent: vi.fn() })) }, isCanary: true,
    preview: async (pixels, assetId, role) => ({ assetId, role, width: pixels.width, height: pixels.height, dataUrl: 'data:image/png;base64,AA==' }), previewCrop: async (pixels, assetId, role, crop) => ({ assetId, role, width: crop.width, height: crop.height, crop: { ...crop, sourceWidth: pixels.width, sourceHeight: pixels.height }, dataUrl: 'data:image/png;base64,AA==' }) };
  const prepareWorker = { prepareMethodRegion: vi.fn(async (request: GeneralImageMethodRegionPreparationRequest, _signal: AbortSignal, _capability?: unknown): Promise<GeneralImageMethodRegionPreparationResult> => {
    const mask = new Uint8Array([0, 0, 0, 255, 0, 0, 0, 0]);
    const witness = (await createGeneralImageMethodReferenceWitness('logo', reference.asset))!;
    const sourceSha256 = await sha256Bytes(decodeGeneralImagePixels(request.source)!);
    const resolved = { ...request.invocation, targetRegionId: 'prepared-support' };
    return { invocation: resolved, effectiveMask: { id: 'mask', name: 'Support', role: 'mask', ...encodeGeneralImagePixels(2, 1, mask)! },
      receipt: { schema: GENERAL_IMAGE_METHOD_PREPARED_REFERENCE_RECEIPT_SCHEMA, proofRevision: GENERAL_IMAGE_METHOD_PREPARED_REFERENCE_PROOF_REVISION, logicalOperations: 1, supportOrigin: 'computed', originPreparationId: 'preparation', preparationId: 'preparation', registryId: 'registry', supportKey: await digestGeneralImagePreparedReferenceSupportKey(request, 'registry', witness, capability), taskId: request.taskId, intentEpoch: 0, methodContentDigest: request.method.contentDigest, originalInvocationDigest: request.invocationDigest, resolvedInvocationDigest: await digestGeneralImageMethodInvocation(resolved), sourceDigest: await digestGeneralImagePixels(request.source), sourceSha256, protectionDigest: null, effectiveMaskSha256: await sha256Bytes(mask), model, targetRegionId: 'prepared-support', completedOperations: 1, referenceWitness: witness, referenceWitnessDigest: await digestGeneralImageMethodReferenceWitness(witness) },
      region: { id: 'prepared-support', taskId: request.taskId, intentEpoch: 0, sourceAssetId: 'source', sourceSha256, maskSha256: await sha256Bytes(new Uint8Array([255, 0])), width: 2, height: 1, version: 1, bounds: { x: 0, y: 0, width: 1, height: 1 }, coverage: 0.5, parentIds: [], overlayPreviewId: null, provenance: 'model', modelId: model.modelId, checkpointSha256: model.checkpointSha256, score: 1, scoreKind: 'detector-confidence', alpha8Base64: btoa(String.fromCharCode(255, 0)) },
    };
  }) };
  if (prepared) {
    const request: GeneralImageMethodRegionPreparationRequest = { version: 'general-image-v14', taskId: input.taskId, intentEpoch: 0, source, protectionMask: null, method: input.task.method, invocation, invocationDigest: input.invocationDigest, collectionBinding: { collectionId: parent.collectionId, manifestDigest: parent.manifestDigest, admissionId: parent.admissionId, executionEpoch: parent.executionEpoch, memberId: 'member', attemptId: 'attempt', referenceSetDigest: reference.referenceSetDigest }, referencePreparation: { kind: 'collection-reference', referenceSetDigest: reference.referenceSetDigest } };
    input = { ...input, prepare: () => prepareGeneralImageMethodRegion(prepareWorker, request, capability, signal, () => !signal.aborted, reference.asset) };
  }
  return { input, candidate, reference, prepareWorker, capability, control };
}

describe('reference-bearing finite collection execution', () => {
  it('uses exactly source and the registered reference, reviews the reference and binds it into fresh proof', async () => {
    const f = await fixture(); let turn = 0;
    const worker: GeneralImageFiniteMethodWorker = { experiment: vi.fn(async () => ({ kind: 'candidate' as const, pixels: f.candidate, report: { summary: 'Changed', measurements: {} } })), imageEdit: vi.fn(), propose: vi.fn(async (request: GeneralImageModelRequest): Promise<GeneralImageModelTurnResult> => ({ receipt: { taskId: request.taskId, intentEpoch: 0, policyId: request.routingPolicyId, route: request.routing.route, model: GENERAL_IMAGE_TEST_POLICY[request.routing.route].model, reservedMicros: GENERAL_IMAGE_TEST_POLICY[request.routing.route].maxCostMicrosPerCall, usage: { inputTokens: 1, outputTokens: 1, cachedInputTokens: 0, cacheWriteTokens: 0, estimatedCostMicros: 1 } }, proposal: turn++ === 0 ? { kind: 'inspect', views: [{ assetId: 'collection-reference', rect: { x: 0, y: 1, width: 1, height: 1 } }] } : { kind: 'critique', verdict: 'accept', summary: 'Reference used.', issues: [], metRequirementIds: ['req-1'], unmetRequirementIds: [] } })) };
    const result = await runGeneralImageFiniteMethod(worker, f.input);
    expect(result.status).toBe('ready');
    expect(vi.mocked(worker.experiment).mock.calls[0]![0].assets).toEqual([f.input.source, f.reference.asset]);
    expect(worker.imageEdit).not.toHaveBeenCalled(); expect(worker.propose).toHaveBeenCalledTimes(2);
    for (const [request] of vi.mocked(worker.propose).mock.calls) {
      expect(request.assets.map(asset => asset.id)).toEqual(['source', 'collection-reference']);
      expect(request.previews.filter(preview => preview.assetId === 'collection-reference' && !preview.crop)).toHaveLength(1);
      expect(request.previousProgram).toBeNull(); expect(request.journal).toEqual([]);
    }
    expect(vi.mocked(worker.propose).mock.calls[1]![0].previews).toContainEqual(expect.objectContaining({ assetId: 'collection-reference', role: 'reference', crop: { x: 0, y: 1, width: 1, height: 1, sourceWidth: 1, sourceHeight: 2 } }));
    const finalTurn = await vi.mocked(worker.propose).mock.results[1]!.value;
    if (result.status !== 'ready') throw new Error('Expected accepted fixture');
    expect(result.reviewReceiptId).toBe(await digestGeneralImageCollectionReviewReceipt(finalTurn, { sourcePixelDigest: await digestGeneralImagePixels(f.input.source), candidatePixelDigest: result.candidateDigest, visualRequirementsDigest: f.input.requirementsDigest, referenceSetDigest: f.reference.referenceSetDigest }));
    f.reference.release();
  });
  it('prepares fresh V4 source support and independently reviews source, reference and support', async () => {
    const f = await fixture(true); let turn = 0;
    const worker: GeneralImageFiniteMethodWorker = { experiment: vi.fn(async () => ({ kind: 'candidate' as const, pixels: f.candidate, report: { summary: 'Changed', measurements: {} } })), imageEdit: vi.fn(), propose: vi.fn(async (request: GeneralImageModelRequest): Promise<GeneralImageModelTurnResult> => ({ receipt: { taskId: request.taskId, intentEpoch: 0, policyId: request.routingPolicyId, route: request.routing.route, model: GENERAL_IMAGE_TEST_POLICY[request.routing.route].model, reservedMicros: GENERAL_IMAGE_TEST_POLICY[request.routing.route].maxCostMicrosPerCall, usage: { inputTokens: 1, outputTokens: 1, cachedInputTokens: 0, cacheWriteTokens: 0, estimatedCostMicros: 1 } }, proposal: turn++ === 0 ? { kind: 'inspect', views: [{ assetId: 'collection-reference', rect: { x: 0, y: 1, width: 1, height: 1 } }, { assetId: 'prepared-support', rect: { x: 0, y: 0, width: 1, height: 1 } }] } : { kind: 'critique', verdict: 'accept', summary: 'Reference used within support.', issues: [], metRequirementIds: ['req-1'], unmetRequirementIds: [] } })) };
    const result = await runGeneralImageFiniteMethod(worker, f.input);
    expect(result.status).toBe('ready'); expect(f.prepareWorker.prepareMethodRegion).toHaveBeenCalledOnce();
    const preparationRequest = f.prepareWorker.prepareMethodRegion.mock.calls[0]![0];
    expect(preparationRequest.referencePreparation).toEqual({ kind: 'collection-reference', referenceSetDigest: f.reference.referenceSetDigest });
    expect(preparationRequest).not.toHaveProperty('reference'); expect(preparationRequest.referencePreparation).not.toHaveProperty('reference');
    const execution = vi.mocked(worker.experiment).mock.calls[0]![0];
    expect(execution.assets).toEqual([f.input.source, f.reference.asset]); expect(execution.targetRegionId).toBe('prepared-support');
    expect(execution.method?.preparation).toMatchObject({ proofRevision: GENERAL_IMAGE_METHOD_PREPARED_REFERENCE_PROOF_REVISION, supportOrigin: 'computed' });
    expect(execution.method?.invocation.referenceBindings).toEqual(f.input.invocation.referenceBindings);
    const followup = vi.mocked(worker.propose).mock.calls[1]![0];
    expect(followup.previews).toContainEqual(expect.objectContaining({ assetId: 'prepared-support', role: 'region' }));
    expect(followup.regions).toEqual([expect.objectContaining({ id: 'prepared-support', overlayPreviewId: 'prepared-support' })]);
    expect(followup.previews.filter(preview => preview.assetId === 'collection-reference' && !preview.crop)).toHaveLength(1);
    if (result.status !== 'ready') throw new Error('Expected prepared acceptance');
    const finalTurn = await vi.mocked(worker.propose).mock.results[1]!.value;
    expect(result.measurement.maxOutsideMaskDelta).toBe(0);
    expect(result.reviewReceiptId).toBe(await digestGeneralImageCollectionReviewReceipt(finalTurn, { sourcePixelDigest: await digestGeneralImagePixels(f.input.source), candidatePixelDigest: result.candidateDigest, visualRequirementsDigest: f.input.requirementsDigest, referenceSetDigest: f.reference.referenceSetDigest, preparation: result.preparation }));
    f.reference.release();
  });
  it('rejects V4 outside-support or alpha changes before an independent model call', async () => {
    for (const pixels of [encodeGeneralImagePixels(2, 1, new Uint8Array([30, 20, 30, 255, 41, 50, 60, 255]))!, encodeGeneralImagePixels(2, 1, new Uint8Array([30, 20, 30, 254, 40, 50, 60, 255]))!]) {
      const f = await fixture(true); const worker: GeneralImageFiniteMethodWorker = { experiment: vi.fn().mockResolvedValue({ kind: 'candidate', pixels, report: { summary: 'Changed', measurements: {} } }), imageEdit: vi.fn(), propose: vi.fn() };
      expect((await runGeneralImageFiniteMethod(worker, f.input)).status).toBe('needs-repair');
      expect(worker.propose).not.toHaveBeenCalled(); f.reference.release();
    }
  });
  it('rejects another registered reference, unavailable preparation, cohort mode and compact V4 execution', async () => {
    const worker: GeneralImageFiniteMethodWorker = { experiment: vi.fn(), imageEdit: vi.fn(), propose: vi.fn() };
    const f = await fixture(true), other = await fixture(true, 201);
    expect((await runGeneralImageFiniteMethod(worker, { ...f.input, reference: other.reference })).status).toBe('needs-repair');
    expect((await runGeneralImageFiniteMethod(worker, { ...f.input, prepare: async () => null })).status).toBe('needs-repair');
    const executeOriginalPython = vi.fn();
    expect((await runGeneralImageFiniteMethod(worker, { ...f.input, executeOriginalPython })).status).toBe('unresolved');
    expect((await runGeneralImageFiniteMethod(worker, { ...f.input, kind: 'cohort' })).status).toBe('unresolved');
    expect((await runGeneralImageFiniteMethod(worker, { ...f.input, collectNegative: true })).status).toBe('unresolved');
    expect(executeOriginalPython).not.toHaveBeenCalled(); expect(worker.experiment).not.toHaveBeenCalled(); expect(worker.propose).not.toHaveBeenCalled();
    f.reference.release(); other.reference.release();
  });
  it('does not retry or change transport after dispatched V4 Python execution becomes uncertain', async () => {
    const f = await fixture(true); const worker: GeneralImageFiniteMethodWorker = { experiment: vi.fn().mockRejectedValue(new Error('unknown completion')), imageEdit: vi.fn(), propose: vi.fn() };
    expect(await runGeneralImageFiniteMethod(worker, f.input)).toMatchObject({ status: 'unresolved', preparation: { proofRevision: GENERAL_IMAGE_METHOD_PREPARED_REFERENCE_PROOF_REVISION } });
    expect(f.prepareWorker.prepareMethodRegion).toHaveBeenCalledOnce(); expect(worker.experiment).toHaveBeenCalledOnce(); expect(worker.imageEdit).not.toHaveBeenCalled(); expect(worker.propose).not.toHaveBeenCalled(); f.reference.release();
  });

  it('does not review a V4 candidate without the independently checked support and registered reference', async () => {
    const f = await fixture(true); const worker: GeneralImageFiniteMethodWorker = { experiment: vi.fn(), imageEdit: vi.fn(), propose: vi.fn() };
    expect((await reviewGeneralImageFiniteCandidate(worker, f.input, f.candidate)).status).toBe('unresolved');
    const { reference: _reference, ...withoutReference } = f.input;
    expect((await reviewGeneralImageFiniteCandidate(worker, withoutReference, f.candidate)).status).toBe('unresolved');
    expect(worker.propose).not.toHaveBeenCalled(); expect(f.input.budget.reserve).not.toHaveBeenCalled(); f.reference.release();
  });

  it('does not execute V4 after Stop during checked preparation', async () => {
    const f = await fixture(true); const prepare = f.input.prepare!;
    const worker: GeneralImageFiniteMethodWorker = { experiment: vi.fn(), imageEdit: vi.fn(), propose: vi.fn() };
    expect((await runGeneralImageFiniteMethod(worker, { ...f.input, prepare: async () => { const result = await prepare(); f.control.abort(); return result; } })).status).toBe('unresolved');
    expect(worker.experiment).not.toHaveBeenCalled(); expect(worker.propose).not.toHaveBeenCalled(); f.reference.release();
  });

  it('refuses a revoked token and forbids references on the unchanged cohort path', async () => {
    const f = await fixture(); const worker: GeneralImageFiniteMethodWorker = { experiment: vi.fn(), imageEdit: vi.fn(), propose: vi.fn() };
    expect((await runGeneralImageFiniteMethod(worker, { ...f.input, kind: 'cohort' })).status).toBe('unresolved');
    f.reference.release();
    expect((await runGeneralImageFiniteMethod(worker, f.input)).status).toBe('unresolved');
    expect(worker.experiment).not.toHaveBeenCalled(); expect(worker.propose).not.toHaveBeenCalled();
  });
});
