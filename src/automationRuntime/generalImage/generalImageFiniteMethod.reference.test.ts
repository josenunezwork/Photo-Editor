import type { GeneralImageModelRequest, GeneralImageModelTurnResult } from '@/lib/automation/generalImage/types';
import { describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { digestGeneralImagePixels } from '@/lib/automation/generalImage/pixelDigest';
import { digestGeneralImageMethodDefinition, digestGeneralImageMethodInvocation } from '@/lib/automation/generalImage/methodProtocol';
import { digestGeneralImageCollectionReviewReceipt, digestGeneralImageCollectionVisualRequirements, issueGeneralImageCollectionReceipt } from '@/lib/automation/generalImage/collection/collectionProtocol';
import { GENERAL_IMAGE_COLLECTION_REFERENCE_ASSET_ID, GENERAL_IMAGE_COLLECTION_REFERENCE_REGISTRATION_SCHEMA, GENERAL_IMAGE_COLLECTION_REFERENCE_REVISION, GENERAL_IMAGE_COLLECTION_REFERENCE_SCHEMA, type GeneralImageCollectionReferencePolicy, type GeneralImageCollectionReferenceRegistrationRequest } from '@/lib/automation/generalImage/collection/collectionReferenceTypes';
import { registerGeneralImageCollectionReference } from './generalImageCollectionReference';
import { runGeneralImageFiniteMethod, type GeneralImageFiniteMethodInput, type GeneralImageFiniteMethodWorker } from './generalImageFiniteMethod';

async function fixture() {
  const referenceRgba = new Uint8Array([200, 100, 50, 1, 80, 70, 60, 255]);
  const png = new Uint8Array(encodeRgba8Png({ width: 1, height: 2, data: referenceRgba }));
  const policy: GeneralImageCollectionReferencePolicy = { version: GENERAL_IMAGE_COLLECTION_REFERENCE_SCHEMA, executionRevision: GENERAL_IMAGE_COLLECTION_REFERENCE_REVISION, assetId: GENERAL_IMAGE_COLLECTION_REFERENCE_ASSET_ID, source: { originalSha256: await sha256Bytes(png), sourcePixelDigest: await sha256Bytes(referenceRgba), width: 1, height: 2, encodedBytes: png.length, decodeRevision: 'general-image-raster-decode-v1' as const }, canonicalPngDigest: await sha256Bytes(png), canonicalPngBytes: png.length, bindings: [{ name: 'logo', assetId: GENERAL_IMAGE_COLLECTION_REFERENCE_ASSET_ID }] };
  const parent = issueGeneralImageCollectionReceipt({ collectionId: 'collection', manifestDigest: 'b'.repeat(64), ledgerId: 'ledger', admissionId: 'admission', executionEpoch: 1, ledgerRevision: 1, retained: { modelMicros: 0, imageMicros: 0, totalMicros: 0 }, authorizedMemberIds: ['member'], canaryMemberId: 'member', continued: false, stopped: false })!;
  const referenceWorker = { registerReference: vi.fn(async (request: GeneralImageCollectionReferenceRegistrationRequest, _signal: AbortSignal) => ({ version: request.version, collectionId: request.collectionId, manifestDigest: request.manifestDigest, ledgerId: request.ledgerId, admissionId: request.admissionId, executionEpoch: request.executionEpoch, schema: GENERAL_IMAGE_COLLECTION_REFERENCE_REGISTRATION_SCHEMA, referenceSetDigest: request.referenceSetDigest, registrationId: 'registration' })) };
  const signal = new AbortController().signal;
  const reference = (await registerGeneralImageCollectionReference(referenceWorker, parent, policy, png, { version: GENERAL_IMAGE_COLLECTION_REFERENCE_SCHEMA, executionRevision: GENERAL_IMAGE_COLLECTION_REFERENCE_REVISION, ready: true }, signal, () => true))!;
  const definition = { schema: 'general-image-method-v1' as const, name: 'Place logo', purpose: 'Use the reference', appliesWhen: 'Photo', excludes: '', guidance: '', parameters: [], referenceSlots: [{ name: 'logo', required: true }], artifact: { kind: 'python' as const, program: 'def edit(images, context): pass' } };
  const invocation = { parameters: [], referenceBindings: policy.bindings };
  const source = { id: 'source', name: 'Source', role: 'source' as const, ...encodeGeneralImagePixels(2, 1, new Uint8Array([10, 20, 30, 255, 40, 50, 60, 255]))! };
  const candidate = encodeGeneralImagePixels(2, 1, new Uint8Array([30, 20, 30, 255, 40, 50, 60, 255]))!;
  const requirements = [{ id: 'req-1', text: 'Reference logo is visible' }];
  const input: GeneralImageFiniteMethodInput = { kind: 'collection', task: { method: { methodId: 'method', version: 1, contentDigest: await digestGeneralImageMethodDefinition(definition), parentDigest: null, definition, provenance: { model: 'planner', route: 'repair' } }, goal: 'Use the reference', visualRequirements: requirements, routingPolicy: GENERAL_IMAGE_TEST_POLICY, imageService: null, serviceContextDigest: null, budgets: { modelMicros: 1_000_000, imageMicros: 0, totalMicros: 1_000_000 } }, invocation, invocationDigest: await digestGeneralImageMethodInvocation(invocation), requirementsDigest: await digestGeneralImageCollectionVisualRequirements(requirements), taskId: 'task', source, reference, signal, budget: { reserve: vi.fn(async () => ({ dispatched: vi.fn(), releaseNotSent: vi.fn() })) }, isCanary: true,
    preview: async (pixels, assetId, role) => ({ assetId, role, width: pixels.width, height: pixels.height, dataUrl: 'data:image/png;base64,AA==' }), previewCrop: async (_pixels, assetId, role, crop) => ({ assetId, role, width: crop.width, height: crop.height, crop, dataUrl: 'data:image/png;base64,AA==' }) };
  return { input, candidate, reference };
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
    expect(vi.mocked(worker.propose).mock.calls[1]![0].previews).toContainEqual(expect.objectContaining({ assetId: 'collection-reference', role: 'reference', crop: { x: 0, y: 1, width: 1, height: 1 } }));
    const finalTurn = await vi.mocked(worker.propose).mock.results[1]!.value;
    if (result.status !== 'ready') throw new Error('Expected accepted fixture');
    expect(result.reviewReceiptId).toBe(await digestGeneralImageCollectionReviewReceipt(finalTurn, { sourcePixelDigest: await digestGeneralImagePixels(f.input.source), candidatePixelDigest: result.candidateDigest, visualRequirementsDigest: f.input.requirementsDigest, referenceSetDigest: f.reference.referenceSetDigest }));
    f.reference.release();
  });
  it('refuses a revoked token and forbids references on the unchanged cohort path', async () => {
    const f = await fixture(); const worker: GeneralImageFiniteMethodWorker = { experiment: vi.fn(), imageEdit: vi.fn(), propose: vi.fn() };
    expect((await runGeneralImageFiniteMethod(worker, { ...f.input, kind: 'cohort' })).status).toBe('unresolved');
    f.reference.release();
    expect((await runGeneralImageFiniteMethod(worker, f.input)).status).toBe('unresolved');
    expect(worker.experiment).not.toHaveBeenCalled(); expect(worker.propose).not.toHaveBeenCalled();
  });
});
