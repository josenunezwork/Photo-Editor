import { prepareGeneralImageCollectionReference } from '@/lib/automation/generalImage/collection/collectionReferencePrepare';
import { GENERAL_IMAGE_METHOD_PREPARED_REFERENCE_SCHEMA, GENERAL_IMAGE_METHOD_PREPARED_REFERENCE_REVISION } from '@/lib/automation/generalImage/methodRegionPreparationTypes';
import { isGeneralImageCollectionCanaryReviewResumeCandidate } from './generalImageCollectionCanaryReview';
import { GENERAL_IMAGE_COLLECTION_REFERENCE_STORAGE_TAG } from '@/lib/automation/generalImage/collection/collectionReferenceStorage';
import { digestGeneralImageCollectionReferenceSet } from '@/lib/automation/generalImage/collection/collectionReferenceProtocol';
import { GENERAL_IMAGE_COLLECTION_REFERENCE_ASSET_ID, GENERAL_IMAGE_COLLECTION_REFERENCE_REGISTRATION_SCHEMA, GENERAL_IMAGE_COLLECTION_REFERENCE_REVISION, GENERAL_IMAGE_COLLECTION_REFERENCE_SCHEMA, type GeneralImageCollectionReferenceIdentity, type GeneralImageCollectionReferencePolicy } from '@/lib/automation/generalImage/collection/collectionReferenceTypes';
import { generalImageCollectionSelectionBase64, isVerifiedGeneralImageCollectionSelection, verifyGeneralImageCollectionSelection } from './generalImageCollectionSelection';
import { isIssuedGeneralImageCollectionSelectionResult } from '@/lib/automation/generalImage/collection/collectionSelectionProtocol';
import { GENERAL_IMAGE_COLLECTION_SAMPLE_SHEET_SCHEMA } from '@/lib/automation/generalImage/collection/collectionSampleSelectionTypes';
import { digestGeneralImageCollectionSampleSheet } from '@/lib/automation/generalImage/collection/collectionSampleSelectionProtocol';
import { GENERAL_IMAGE_COLLECTION_SELECTION_SCHEMA, GENERAL_IMAGE_COLLECTION_SELECTION_RECIPE } from '@/lib/automation/generalImage/collection/collectionSelectionTypes';
import { digestGeneralImageCollectionSelectionInput, digestGeneralImageCollectionSelectionPolicy } from '@/lib/automation/generalImage/collection/collectionSelectionProtocol';
import type { CollectionDeliveryActions } from '@/lib/automation/generalImage/collection/collectionDeliveryActions';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { decodeRgba8Png } from '@/lib/image/pngDecoder';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { digestGeneralImageMethodDefinition, digestGeneralImageMethodInvocation } from '@/lib/automation/generalImage/methodProtocol';
import { digestGeneralImageCollectionManifest, digestGeneralImageCollectionVisualRequirements, issueGeneralImageCollectionItemReceipt, issueGeneralImageCollectionItemResultReceipt } from '@/lib/automation/generalImage/collection/collectionProtocol';
import type { GeneralImageCollectionImageMember, GeneralImageCollectionManifest, GeneralImageCollectionReceipt, GeneralImageCollectionResultIdentity, GeneralImageCollectionWorkerPort } from '@/lib/automation/generalImage/collection/collectionTypes';
import type { GeneralImageCollectionItemSnapshot, GeneralImageCollectionSnapshot, GeneralImageCollectionStorePort } from '@/lib/automation/generalImage/collection/collectionStoreTypes';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { GENERAL_IMAGE_PROTOCOL } from '@/lib/automation/generalImage/types';
import { generalImageFiniteItemBudget } from './generalImageFiniteMethod';
import { createGeneralImageCollectionController } from './generalImageCollectionController';
import { runGeneralImageCollectionItem, type GeneralImageCollectionItemRun } from './generalImageCollectionItemRunner';
vi.mock('@/lib/image/pngDecoder', async importOriginal => { const actual = await importOriginal<typeof import('@/lib/image/pngDecoder')>(); return { ...actual, decodeRgba8Png: vi.fn(actual.decodeRgba8Png) }; });
vi.mock('./generalImageCollectionItemRunner', () => ({ runGeneralImageCollectionItem: vi.fn() }));

async function fixture(count = 500, sample = false, referenceForm = false, preparedReference = false) {
  const bytes = new Uint8Array([10, 20, 30, 255]);
  const png = new Blob([new Uint8Array(encodeRgba8Png({ width: 1, height: 1, data: bytes }))], { type: 'image/png' });
  const definition = { schema: 'general-image-method-v1' as const, name: 'Tint', purpose: 'Tint', appliesWhen: 'Photo', excludes: '', guidance: '', parameters: [], referenceSlots: referenceForm ? [{ name: 'logo', required: true }] : [], artifact: { kind: 'python' as const, program: 'def edit(images, context): pass' } };
  if (preparedReference) Object.assign(definition, { schema: 'general-image-method-v4', regionPreparation: { kind: 'sam-text', model: { modelId: 'sam', checkpointSha256: 'a'.repeat(64), executionRevision: 'sam-revision' }, queryParts: [{ kind: 'literal', text: 'chair' }], matches: 'exactly-one', target: 'inside' } });
  const invocation = { parameters: [], referenceBindings: referenceForm ? [{ name: 'logo', assetId: GENERAL_IMAGE_COLLECTION_REFERENCE_ASSET_ID }] : [] };
  const members: GeneralImageCollectionImageMember[] = await Promise.all(Array.from({ length: count }, async (_value, index) => ({ kind: 'image', memberId: `member-${index}`, index, source: { originalSha256: index.toString(16).padStart(64, '0'), sourcePixelDigest: await sha256Bytes(sample ? new Uint8Array([10 + index, 20, 30, 255]) : bytes), width: 1, height: 1, encodedBytes: 4, decodeRevision: 'general-image-raster-decode-v1' }, invocation: { parameters: [], referenceBindings: invocation.referenceBindings.map(binding => ({ ...binding })) }, invocationDigest: await digestGeneralImageMethodInvocation(invocation), ...(index && !sample ? { duplicateOfMemberId: 'member-0' } : {}) })));
  const manifest: GeneralImageCollectionManifest = { schema: 'general-image-collection-v1', collectionId: 'collection', members, method: { methodId: 'method', version: 1, contentDigest: await digestGeneralImageMethodDefinition(definition), parentDigest: null, definition, provenance: { model: 'planner', route: 'repair' } }, goal: 'Tint', visualRequirements: [{ id: 'req-1', text: 'Tint visible' }], sharePreviews: true, shareImageService: false, imageService: null, serviceContextDigest: null, routingPolicy: GENERAL_IMAGE_TEST_POLICY, budgets: { modelMicros: 100_000_000, imageMicros: 0, totalMicros: 100_000_000 }, canaryPolicy: { kind: 'first-eligible' } };
  const referencePng = new Uint8Array(await png.arrayBuffer());
  const referenceIdentity: GeneralImageCollectionReferenceIdentity = { assetId: GENERAL_IMAGE_COLLECTION_REFERENCE_ASSET_ID, source: { originalSha256: await sha256Bytes(referencePng), sourcePixelDigest: await sha256Bytes(bytes), width: 1, height: 1, encodedBytes: referencePng.length, decodeRevision: 'general-image-raster-decode-v1' as const }, canonicalPngDigest: await sha256Bytes(referencePng), canonicalPngBytes: referencePng.length };
  const referencePolicy: GeneralImageCollectionReferencePolicy | undefined = referenceForm ? { ...referenceIdentity, version: GENERAL_IMAGE_COLLECTION_REFERENCE_SCHEMA, executionRevision: GENERAL_IMAGE_COLLECTION_REFERENCE_REVISION, bindings: [{ name: 'logo', assetId: GENERAL_IMAGE_COLLECTION_REFERENCE_ASSET_ID }] } : undefined;
  if (referencePolicy) Object.assign(manifest, { sharedReference: referencePolicy });
  const referenceSetDigest = referencePolicy ? await digestGeneralImageCollectionReferenceSet(referencePolicy) : undefined;
  const sheetPng = sample ? new Uint8Array(encodeRgba8Png({ width: 1152, height: 320, data: new Uint8Array(1152 * 320 * 4) })) : null;
  if (sheetPng) {
    const sheet = { version: GENERAL_IMAGE_COLLECTION_SAMPLE_SHEET_SCHEMA, width: 1152, height: 320, pngSha256: await sha256Bytes(sheetPng), cells: members.map((member, index) => ({ index, sourcePixelDigest: member.source.sourcePixelDigest, sourceWidth: 1, sourceHeight: 1, x: index * 384, y: 0, width: 384, height: 320 })) };
    Object.assign(manifest, { canaryPolicy: { kind: 'sample-trial', version: GENERAL_IMAGE_COLLECTION_SELECTION_SCHEMA, recipeVersion: GENERAL_IMAGE_COLLECTION_SELECTION_RECIPE, memberIds: members.map(member => member.memberId), sheet, sheetDigest: await digestGeneralImageCollectionSampleSheet(sheet), routingPolicyId: manifest.routingPolicy.policyId, model: manifest.routingPolicy.routine.model, modelCeilingMicros: manifest.routingPolicy.routine.maxCostMicrosPerCall } });
  }
  const manifestDigest = await digestGeneralImageCollectionManifest(manifest);
  const parent: GeneralImageCollectionReceipt = { collectionId: 'collection', manifestDigest, ledgerId: 'ledger', admissionId: 'admission', executionEpoch: 1, ledgerRevision: 1, retained: { modelMicros: 0, imageMicros: 0, totalMicros: 0 }, authorizedMemberIds: sample ? [] : members.map(member => member.memberId), canaryMemberId: sample ? null : 'member-0', ...(sample ? { selection: { state: 'pending' as const } } : {}), continued: false, stopped: false };
  const fence = { projectId: 'project', projectIncarnation: 'incarnation', collectionId: 'collection', forgetEpoch: null, eraseEpoch: null, collectionEpoch: 'epoch', generation: 1 };
  let snapshot: GeneralImageCollectionSnapshot = { fence, revision: 1, manifest, manifestDigest, createdAt: 1, stopped: false, counts: { total: count, images: count, unsupported: 0, duplicates: count - 1, unattempted: count, active: 0, ready: 0, needsRepair: 0, unresolved: 0, awaitingDelivery: 0, written: 0, deliveryUncertain: 0, handoffRequested: 0, sourceRequired: count }, parentReceipt: null, ledgerRevision: 1, retainedBudget: parent.retained, heldBudget: parent.retained, remainingBudget: manifest.budgets, committedBytes: 0, reservedBytes: 0, metadataBytes: 100, ...(sample ? { selection: { status: 'pending' as const } } : {}), ...(referenceSetDigest ? { reference: { storageTag: GENERAL_IMAGE_COLLECTION_REFERENCE_STORAGE_TAG, revision: 1, state: 'ready' as const, referenceSetDigest, reservedBytes: 0, thumbnailPngDigest: referenceIdentity.canonicalPngDigest, lastRegistration: null } } : {}) };
  const rows: GeneralImageCollectionItemSnapshot[] = members.map(member => ({ member, memberId: member.memberId, name: 'Photo', revision: 1, executionState: 'unattempted', deliveryState: 'not-ready', sourceRequired: true, attemptId: null, taskId: null, deadlineAt: null, result: null, reason: null, deliveryIntent: null }));
  const order: string[] = [];
  const change = (memberId: string, patch: Partial<GeneralImageCollectionItemSnapshot> = {}) => { const index = rows.findIndex(row => row.memberId === memberId); rows[index] = { ...rows[index]!, ...patch, revision: rows[index]!.revision + 1 }; return rows[index]!; };
  const store: GeneralImageCollectionStorePort = {
    captureProjectTicket: vi.fn(), withLease: async (_id, work) => work({} as never), create: vi.fn(async () => snapshot), read: vi.fn(async () => snapshot), list: vi.fn(), readPage: vi.fn(async ({ offset, limit }) => rows.slice(offset, offset + limit)),
    recordParentReceipt: vi.fn(async ({ receipt }) => { snapshot = { ...snapshot, revision: snapshot.revision + 1, parentReceipt: receipt, retainedBudget: receipt.retained, stopped: receipt.stopped, ledgerRevision: Math.max(snapshot.ledgerRevision, receipt.ledgerRevision) }; return snapshot; }),
    readReference: vi.fn(async () => referenceSetDigest ? { fence: snapshot.fence, revision: snapshot.reference!.revision, referenceSetDigest, identity: referenceIdentity, png, thumbnail: png } : null), isReferenceCurrent: vi.fn(async () => true), reattachReference: vi.fn(), recordReferenceRegistration: vi.fn(async ({ receipt }) => { order.push('reference-recorded'); snapshot = { ...snapshot, revision: snapshot.revision + 1, reference: { ...snapshot.reference!, lastRegistration: receipt } }; return snapshot; }),
    reserveSampleSelection: vi.fn(async () => { order.push('selection-reserved'); snapshot = { ...snapshot, revision: snapshot.revision + 1, selection: { status: 'reserved', reservation: {} as never } }; return snapshot; }),
    recordSampleSelection: vi.fn(async ({ result }) => { order.push('selection-recorded'); snapshot = { ...snapshot, revision: snapshot.revision + 1, parentReceipt: result, retainedBudget: result.retained, selection: result.selection?.state === 'selected' ? { status: 'selected', selectionId: result.selection.settlement.selectionId } : { status: 'blocked', reason: 'worker-blocked', reservation: null } }; return snapshot; }),
    reserveStage: vi.fn(async ({ memberId }) => { order.push('reserve-stage'); return change(memberId); }), stageItem: vi.fn(async ({ memberId }) => change(memberId)), reserveAttempt: vi.fn(async ({ memberId, attemptId, taskId, deadlineAt }) => change(memberId, { executionState: 'admitted', attemptId, taskId, deadlineAt })), recordRepairTrace: vi.fn(), recordItemReceipt: vi.fn(async ({ memberId }) => change(memberId)), markDispatched: vi.fn(async ({ memberId }) => change(memberId)), commitAttempt: vi.fn(), releaseStagedSource: vi.fn(), noteSourceIssue: vi.fn(async ({ memberId, reason }) => change(memberId, { reason, sourceRequired: true })),
    stop: vi.fn(async () => { snapshot = { ...snapshot, stopped: true }; return snapshot; }), quarantineInflight: vi.fn(async () => snapshot), readSource: vi.fn(), isSourceCurrent: vi.fn(), readReviewPage: vi.fn(async () => []), isReviewPreviewCurrent: vi.fn(async () => false), readResult: vi.fn(), isResultCurrent: vi.fn(), readCanary: vi.fn(), isCanaryCurrent: vi.fn(), saveSourceHandle: vi.fn(), readSourceHandle: vi.fn(), saveDestination: vi.fn(), readDestination: vi.fn(), issueDeliveryPermit: vi.fn(), issueReviewedDeliveryRetryPermit: vi.fn(async () => null), beginWriteIntent: vi.fn(), isWriteIntentCurrent: vi.fn(), readWriteIntent: vi.fn(), verifyWritten: vi.fn(), markDeliveryUncertain: vi.fn(), recordHandoff: vi.fn(), delete: vi.fn(),
  };
  const worker: GeneralImageCollectionWorkerPort = { status: vi.fn().mockResolvedValue({ version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready', provider: 'openai', model: GENERAL_IMAGE_TEST_POLICY.routine.model, providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: null, collection: { version: 'general-image-collection-v1', ready: true }, collectionSelection: { version: GENERAL_IMAGE_COLLECTION_SELECTION_SCHEMA, ready: true }, collectionReference: { version: GENERAL_IMAGE_COLLECTION_REFERENCE_SCHEMA, executionRevision: GENERAL_IMAGE_COLLECTION_REFERENCE_REVISION, ready: true } }), admitCollection: vi.fn().mockResolvedValue(parent), selectTrial: vi.fn(), registerReference: vi.fn(async request => { order.push('reference-registered'); return { version: request.version, collectionId: request.collectionId, manifestDigest: request.manifestDigest, ledgerId: request.ledgerId, admissionId: request.admissionId, executionEpoch: request.executionEpoch, schema: GENERAL_IMAGE_COLLECTION_REFERENCE_REGISTRATION_SCHEMA, referenceSetDigest: request.referenceSetDigest, registrationId: 'registration' }; }), resumeCollection: vi.fn(), admitItem: vi.fn(), continueCollection: vi.fn(), stopCollection: vi.fn().mockResolvedValue({ ...parent, stopped: true }), settleItem: vi.fn(), retireItem: vi.fn(), propose: vi.fn(), experiment: vi.fn(), imageEdit: vi.fn(), cancel: vi.fn().mockResolvedValue(undefined) };
  const registry = { has: vi.fn((_memberId: string) => true), remove: vi.fn(), stage: vi.fn(async (_memberId: string, descriptor: { memberId: string; ordinal: number; sourceIdentity: GeneralImageCollectionImageMember['source'] }) => { order.push('stage'); return { descriptor, pngBlob: png, release: vi.fn() }; }) };
  let sequence = 0; const controller = createGeneralImageCollectionController(worker, store, registry, undefined, { createId: () => `id-${++sequence}` });
  const input = { projectId: 'project', projectTicket: {} as never, manifest, manifestDigest, names: members.map(member => ({ memberId: member.memberId, name: 'Photo' })), ...(sheetPng ? { selectionSheetPng: sheetPng } : {}) };
  return { controller, worker, store, registry, input, sheetPng, referencePolicy, referenceIdentity, referenceSetDigest, order, rows, png, parent, noteReservedAttempt: (budget: GeneralImageCollectionSnapshot['heldBudget']) => { const heldBudget = { modelMicros: snapshot.heldBudget.modelMicros + budget.modelMicros, imageMicros: snapshot.heldBudget.imageMicros + budget.imageMicros, totalMicros: snapshot.heldBudget.totalMicros + budget.totalMicros }; snapshot = { ...snapshot, revision: snapshot.revision + 1, counts: { ...snapshot.counts, active: snapshot.counts.active + 1, unattempted: snapshot.counts.unattempted - 1 }, heldBudget, remainingBudget: { modelMicros: snapshot.manifest.budgets.modelMicros - heldBudget.modelMicros, imageMicros: snapshot.manifest.budgets.imageMicros - heldBudget.imageMicros, totalMicros: snapshot.manifest.budgets.totalMicros - heldBudget.totalMicros } }; }, updateSnapshot: (patch: Partial<GeneralImageCollectionSnapshot>) => { snapshot = { ...snapshot, ...patch }; }, advanceHeaderRevision: () => { snapshot = { ...snapshot, revision: snapshot.revision + 1 }; }, updateCounts: (patch: Partial<GeneralImageCollectionSnapshot['counts']>) => { snapshot = { ...snapshot, counts: { ...snapshot.counts, ...patch } }; } };
}

async function sampleSelection(f: Awaited<ReturnType<typeof fixture>>, chosenIndex = 1): Promise<GeneralImageCollectionReceipt> {
  const policy = f.input.manifest.canaryPolicy;
  if (policy.kind !== 'sample-trial') throw new Error('Sample fixture required');
  const retainedMicros = policy.modelCeilingMicros;
  return { ...f.parent, ledgerRevision: 2, authorizedMemberIds: f.input.manifest.members.filter(member => member.kind === 'image').map(member => member.memberId), canaryMemberId: policy.memberIds[chosenIndex]!, retained: { modelMicros: retainedMicros, imageMicros: 0, totalMicros: retainedMicros }, selection: { state: 'selected', settlement: {
    schema: GENERAL_IMAGE_COLLECTION_SELECTION_SCHEMA, collectionId: f.parent.collectionId, manifestDigest: f.parent.manifestDigest, ledgerId: f.parent.ledgerId, admissionId: f.parent.admissionId, executionEpoch: f.parent.executionEpoch,
    selectionId: 'selection', selectionPolicyDigest: await digestGeneralImageCollectionSelectionPolicy(policy), sheetDigest: policy.sheetDigest, inputDigest: await digestGeneralImageCollectionSelectionInput(f.input.manifest), routingPolicyId: policy.routingPolicyId, model: policy.model, reservedMicros: retainedMicros, retainedMicros,
    chosenIndex, chosenMemberId: policy.memberIds[chosenIndex]!, selectionKind: 'model-choice', fallbackReason: null, decisionDigest: 'c'.repeat(64), reason: 'A different sampled angle.',
    modelReceipt: { taskId: 'selection', intentEpoch: 0, policyId: policy.routingPolicyId, route: 'routine', model: policy.model, reservedMicros: retainedMicros, usage: { inputTokens: 10, outputTokens: 2, cachedInputTokens: 0, cacheWriteTokens: 0, estimatedCostMicros: 1 } },
  } } };
}

async function retainedCanaryHistory(f: Awaited<ReturnType<typeof fixture>>) {
  const member = f.input.manifest.members[0]; if (member?.kind !== 'image') throw new Error('Image fixture required');
  const identity: GeneralImageCollectionResultIdentity = { collectionId: 'collection', memberId: member.memberId, attemptId: 'accepted-attempt', executionEpoch: 1, manifestDigest: f.input.manifestDigest, sourceOriginalSha256: member.source.originalSha256, sourcePixelDigest: member.source.sourcePixelDigest, methodContentDigest: f.input.manifest.method.contentDigest, invocationDigest: member.invocationDigest, candidatePixelDigest: 'c'.repeat(64), candidatePngDigest: 'd'.repeat(64), visualRequirementsDigest: await digestGeneralImageCollectionVisualRequirements(f.input.manifest.visualRequirements), reviewReceiptId: 'e'.repeat(64) };
  const retained = { modelMicros: 420_000, imageMicros: 0, totalMicros: 420_000 };
  const previous = { ...f.parent, stopped: true, ledgerRevision: 2, retained };
  f.updateCounts({ unattempted: 0, active: 0, ready: 1, written: 1, awaitingDelivery: 0, sourceRequired: 0 });
  f.updateSnapshot({ parentReceipt: previous, stopped: true, ledgerRevision: 2, retainedBudget: retained, heldBudget: retained });
  f.rows[0] = { ...f.rows[0]!, revision: 2, executionState: 'ready', deliveryState: 'written', sourceRequired: false, result: identity, attemptId: identity.attemptId, taskId: 'accepted-task', deadlineAt: 1 };
  vi.mocked(f.registry.has).mockReturnValue(false);
  vi.mocked(f.store.readCanary).mockImplementation(async ({ fence, expectedRevision }) => ({ fence, memberId: member.memberId, revision: expectedRevision, identity, png: f.png, source: f.png, result: f.png, overlay: null }));
  vi.mocked(f.store.isCanaryCurrent).mockResolvedValue(true);
  const renewed = { ...previous, stopped: false, admissionId: 'renewed-admission', executionEpoch: 2, ledgerRevision: 3, authorizedMemberIds: [] };
  vi.mocked(f.worker.resumeCollection).mockResolvedValue(renewed);
  vi.mocked(f.worker.continueCollection).mockResolvedValue({ ...renewed, continued: true, ledgerRevision: 4 });
  return { previous, renewed, identity };
}

describe('bounded collection runtime', () => {
  beforeEach(() => { vi.mocked(runGeneralImageCollectionItem).mockReset(); vi.mocked(decodeRgba8Png).mockClear(); });
  it('reads the actual V4 capability before create and forwards it without exposing it as caller authority', async () => {
    const f = await fixture(1, false, true, true);
    const preparedReference = await prepareGeneralImageCollectionReference(new File([await f.png.arrayBuffer()], 'reference.png', { type: 'image/png' }), { isCurrent: () => true });
    const baseStatus = await f.worker.status(new AbortController().signal); vi.mocked(f.worker.status).mockClear();
    const capability = { version: GENERAL_IMAGE_METHOD_PREPARED_REFERENCE_SCHEMA, executionRevision: GENERAL_IMAGE_METHOD_PREPARED_REFERENCE_REVISION, ready: true, models: [{ modelId: 'sam', checkpointSha256: 'a'.repeat(64), executionRevision: 'sam-revision' }] };
    const order: string[] = [];
    vi.mocked(f.worker.status).mockImplementation(async () => { order.push('status'); return { ...baseStatus, methodPreparedReference: capability }; });
    vi.mocked(f.store.create).mockImplementation(async input => {
      order.push('create'); expect(input.preparedReferenceCapability).toBe(capability); expect(input.preparedReference).toBe(preparedReference); expect(input.stillAuthorized?.()).toBe(true);
      throw new Error('Fixture ends at checked creation');
    });
    expect(await f.controller.start({ ...f.input, preparedReference })).toBe(false);
    expect(order).toEqual(['status', 'create']); expect(f.worker.status).toHaveBeenCalledOnce(); expect(f.worker.admitCollection).not.toHaveBeenCalled(); preparedReference.release();
  });
  it('refuses missing or mismatched V4 capability before creating or copying the reference', async () => {
    for (const available of [false, true]) {
      const f = await fixture(1, false, true, true);
      const preparedReference = await prepareGeneralImageCollectionReference(new File([await f.png.arrayBuffer()], 'reference.png', { type: 'image/png' }), { isCurrent: () => true });
      const status = await f.worker.status(new AbortController().signal); vi.mocked(f.worker.status).mockClear();
      vi.mocked(f.worker.status).mockResolvedValue({ ...status, ...(available ? { methodPreparedReference: { version: GENERAL_IMAGE_METHOD_PREPARED_REFERENCE_SCHEMA, executionRevision: GENERAL_IMAGE_METHOD_PREPARED_REFERENCE_REVISION, ready: true, models: [] } } : {}) });
      expect(await f.controller.start({ ...f.input, preparedReference })).toBe(false);
      expect(f.store.create).not.toHaveBeenCalled(); expect(f.worker.admitCollection).not.toHaveBeenCalled(); preparedReference.release();
    }
  });
  it('does not create V4 after Stop while waiting for the capability', async () => {
    const f = await fixture(1, false, true, true);
    const preparedReference = await prepareGeneralImageCollectionReference(new File([await f.png.arrayBuffer()], 'reference.png', { type: 'image/png' }), { isCurrent: () => true });
    const status = await f.worker.status(new AbortController().signal); vi.mocked(f.worker.status).mockClear();
    let finish!: () => void;
    vi.mocked(f.worker.status).mockImplementation(async () => { await new Promise<void>(resolve => { finish = resolve; }); return { ...status, methodPreparedReference: { version: GENERAL_IMAGE_METHOD_PREPARED_REFERENCE_SCHEMA, executionRevision: GENERAL_IMAGE_METHOD_PREPARED_REFERENCE_REVISION, ready: true, models: [{ modelId: 'sam', checkpointSha256: 'a'.repeat(64), executionRevision: 'sam-revision' }] } }; });
    const starting = f.controller.start({ ...f.input, preparedReference });
    await vi.waitFor(() => expect(f.worker.status).toHaveBeenCalledOnce()); await f.controller.stop(); finish();
    expect(await starting).toBe(false); expect(f.store.create).not.toHaveBeenCalled(); expect(f.worker.admitCollection).not.toHaveBeenCalled(); preparedReference.release();
  });
  it('keeps the existing non-V4 create ordering and omits the prepared-reference capability', async () => {
    const f = await fixture(1); vi.mocked(f.store.create).mockRejectedValue(new Error('Fixture ends at creation'));
    expect(await f.controller.start(f.input)).toBe(false); expect(f.worker.status).not.toHaveBeenCalled();
    expect(vi.mocked(f.store.create).mock.calls[0]![0]).not.toHaveProperty('preparedReferenceCapability');
  });

  it('publishes durable active count and conservative hold before running the paid item path', async () => {
    const f = await fixture(1); const reserve = vi.mocked(f.store.reserveAttempt).getMockImplementation()!;
    vi.mocked(f.store.reserveAttempt).mockImplementation(async (input, lease) => {
      const row = await reserve(input, lease); const before = (await f.store.read('project', 'collection'))!;
      f.updateSnapshot({ revision: before.revision + 1, counts: { ...before.counts, unattempted: 0, active: 1 }, heldBudget: input.budget, remainingBudget: { modelMicros: before.manifest.budgets.modelMicros - input.budget.modelMicros, imageMicros: 0, totalMicros: before.manifest.budgets.totalMicros - input.budget.totalMicros } });
      return row;
    });
    vi.mocked(runGeneralImageCollectionItem).mockImplementation(async () => {
      const shown = f.controller.getSnapshot().snapshot!;
      expect(shown.counts.active).toBe(1); expect(shown.heldBudget).toEqual(generalImageFiniteItemBudget(f.input.manifest, true));
      return { outcome: 'unresolved', reason: 'Fixture stops after observation', itemReceipt: null, settlement: null, result: null, png: null, finite: null };
    });
    expect(await f.controller.start(f.input)).toBe(true);
    await vi.waitFor(() => expect(runGeneralImageCollectionItem).toHaveBeenCalledOnce());
    expect(f.worker.status).toHaveBeenCalledOnce(); await f.controller.stop();
  });
  it('observes a coherent newer header when a sibling reserves during asynchronous read validation', async () => {
    const f = await fixture(3); const previous = { ...f.parent, continued: true, stopped: true };
    f.updateSnapshot({ parentReceipt: previous, stopped: true }); f.updateCounts({ ready: 1, written: 1, unattempted: 2, active: 0 });
    f.rows[0] = { ...f.rows[0]!, executionState: 'ready', deliveryState: 'written' };
    vi.mocked(f.worker.resumeCollection).mockResolvedValue({ ...previous, stopped: false, executionEpoch: 2, ledgerRevision: 2, authorizedMemberIds: ['member-1', 'member-2'] });
    const reserve = vi.mocked(f.store.reserveAttempt).getMockImplementation()!;
    vi.mocked(f.store.reserveAttempt).mockImplementation(async (input, lease) => { const row = await reserve(input, lease); f.noteReservedAttempt(input.budget); return row; });
    const read = vi.mocked(f.store.read).getMockImplementation()!;
    let releaseValidation!: () => void; let validationStarted = false; let changedWhileValidating = false;
    vi.mocked(f.store.read).mockImplementation(async (projectId, collectionId) => {
      const captured = await read(projectId, collectionId);
      if (!validationStarted && f.rows.some(row => row.executionState === 'admitted')) {
        validationStarted = true;
        await new Promise<void>(resolve => { releaseValidation = resolve; });
        const fresh = await read(projectId, collectionId);
        changedWhileValidating = !!captured && !!fresh && fresh.revision > captured.revision;
        return fresh;
      }
      return captured;
    });
    const finish: (() => void)[] = [];
    vi.mocked(runGeneralImageCollectionItem).mockImplementation(async () => new Promise<GeneralImageCollectionItemRun>(resolve => { finish.push(() => resolve({ outcome: 'unresolved', reason: 'Fixture stopped', itemReceipt: null, settlement: null, result: null, png: null, finite: null })); }));
    const seen: number[] = []; const unsubscribe = f.controller.subscribe(() => { const snapshot = f.controller.getSnapshot().snapshot; if (snapshot) seen.push(snapshot.counts.active); });
    expect(await f.controller.resume({ projectId: 'project', collectionId: 'collection' })).toBe(true);
    await vi.waitFor(() => expect(f.controller.getSnapshot().pauseReason).toBe('destination'));
    expect(await f.controller.resumePending({ retainForDownload: true })).toBe(true);
    await vi.waitFor(() => expect(runGeneralImageCollectionItem).toHaveBeenCalledTimes(1));
    expect(validationStarted).toBe(true); expect(f.worker.stopCollection).not.toHaveBeenCalled();
    releaseValidation();
    await vi.waitFor(() => expect(runGeneralImageCollectionItem).toHaveBeenCalledTimes(2));
    expect(changedWhileValidating).toBe(true); expect(f.worker.stopCollection).not.toHaveBeenCalled();
    const one = generalImageFiniteItemBudget(f.input.manifest, false);
    expect(f.controller.getSnapshot().snapshot?.heldBudget).toEqual({ modelMicros: 2 * one.modelMicros, imageMicros: 0, totalMicros: 2 * one.totalMicros });
    expect(seen).toContain(2); expect(seen.every(active => active <= 2)).toBe(true);
    await f.controller.stop(); finish.forEach(release => release()); unsubscribe();
  });

  it.each([2, 4])('refills a free slot without waiting for slower photos with %i available holds', async capacity => {
    const f = await fixture(6);
    const previous = { ...f.parent, continued: true, stopped: true };
    const hold = generalImageFiniteItemBudget(f.input.manifest, false);
    const allowance = { modelMicros: capacity * hold.modelMicros, imageMicros: 0, totalMicros: capacity * hold.totalMicros };
    const afterHolding = (reserved: typeof hold) => ({
      modelMicros: allowance.modelMicros - reserved.modelMicros,
      imageMicros: 0,
      totalMicros: allowance.totalMicros - reserved.totalMicros,
    });
    f.updateSnapshot({ parentReceipt: previous, stopped: true, remainingBudget: allowance });
    let releaseStaging!: () => void;
    const stagingGate = new Promise<void>(resolve => { releaseStaging = resolve; });
    const stage = f.registry.stage.getMockImplementation()!;
    f.registry.stage.mockImplementation(async (...args) => { await stagingGate; return stage(...args); });
    f.updateCounts({ ready: 1, written: 1, unattempted: 5, active: 0 });
    f.rows[0] = { ...f.rows[0]!, executionState: 'ready', deliveryState: 'written' };
    vi.mocked(f.worker.resumeCollection).mockResolvedValue({ ...previous, stopped: false, executionEpoch: 2, ledgerRevision: 2, authorizedMemberIds: f.input.manifest.members.slice(1).map(member => member.memberId) });
    const reserve = vi.mocked(f.store.reserveAttempt).getMockImplementation()!;
    vi.mocked(f.store.reserveAttempt).mockImplementation(async (input, lease) => {
      const row = await reserve(input, lease);
      f.noteReservedAttempt(input.budget);
      const snapshot = (await f.store.read('project', 'collection'))!;
      f.updateSnapshot({ remainingBudget: afterHolding(snapshot.heldBudget) });
      return row;
    });
    vi.mocked(f.store.commitAttempt).mockImplementation(async request => {
      const row = f.rows.find(item => item.memberId === request.memberId)!;
      const before = (await f.store.read('project', 'collection'))!;
      const heldBudget = { modelMicros: before.heldBudget.modelMicros - hold.modelMicros, imageMicros: 0, totalMicros: before.heldBudget.totalMicros - hold.totalMicros };
      f.updateSnapshot({ revision: before.revision + 1, heldBudget, remainingBudget: afterHolding(heldBudget), counts: { ...before.counts, active: before.counts.active - 1 } });
      Object.assign(row, { executionState: 'needs-repair', revision: row.revision + 1 });
      return row;
    });
    vi.mocked(f.worker.retireItem).mockImplementation(async request => ({ collectionBinding: request.collectionBinding, taskId: request.taskId, retired: true, ledgerRevision: 4 }));
    const finish = new Map<string, () => void>();
    vi.mocked(runGeneralImageCollectionItem).mockImplementation(async (_worker, input) => {
      await new Promise<void>(resolve => { finish.set(input.member.memberId, resolve); });
      const binding = { collectionId: input.parent.collectionId, manifestDigest: input.manifestDigest, admissionId: input.parent.admissionId, executionEpoch: input.parent.executionEpoch, memberId: input.member.memberId, attemptId: input.attemptId };
      const settlement = issueGeneralImageCollectionItemResultReceipt({ collectionBinding: binding, ledgerId: input.parent.ledgerId, ledgerRevision: 3, taskId: input.taskId, outcome: 'needs-repair', dispatch: 'dispatched', retained: { modelMicros: 0, imageMicros: 0, totalMicros: 0 }, conclusive: true, result: null })!;
      return { outcome: 'needs-repair', reason: 'Fixture', itemReceipt: null, settlement, result: null, png: null, finite: { status: 'needs-repair', taskId: input.taskId, reason: 'Fixture' } };
    });
    expect(await f.controller.resume({ projectId: 'project', collectionId: 'collection' })).toBe(true);
    await vi.waitFor(() => expect(f.controller.getSnapshot().pauseReason).toBe('destination'));
    expect(await f.controller.resumePending({ retainForDownload: true })).toBe(true);
    try {
      await vi.waitFor(() => expect(f.registry.stage).toHaveBeenCalledTimes(2));
      expect(f.store.reserveStage).toHaveBeenCalledTimes(capacity);
      expect(f.store.reserveAttempt).not.toHaveBeenCalled();
      releaseStaging();
      await vi.waitFor(() => expect(finish.size).toBe(capacity));
      finish.get('member-1')!();
      await vi.waitFor(() => expect(finish.size).toBe(capacity + 1));
      expect(finish.has('member-2')).toBe(true);
    } finally {
      releaseStaging();
      await f.controller.stop();
      finish.forEach(release => release());
    }
  });

  it('does not hide corruption reported by a reservation progress observation', async () => {
    const f = await fixture(1); const read = vi.mocked(f.store.read).getMockImplementation()!;
    vi.mocked(f.store.read).mockImplementation(async (projectId, collectionId) => {
      if (f.rows[0]?.executionState === 'admitted') throw new Error('Corrupt collection manifest digest.');
      return read(projectId, collectionId);
    });
    expect(await f.controller.start(f.input)).toBe(true);
    await vi.waitFor(() => expect(f.controller.getSnapshot().phase).toBe('stopped'));
    expect(f.store.reserveAttempt).toHaveBeenCalledOnce(); expect(f.store.stop).toHaveBeenCalledOnce();
    expect(runGeneralImageCollectionItem).not.toHaveBeenCalled(); expect(f.worker.admitItem).not.toHaveBeenCalled();
  });

  it('does not publish a stale reservation snapshot or dispatch after Stop during its refresh', async () => {
    const f = await fixture(1); const read = vi.mocked(f.store.read).getMockImplementation()!; let finish!: () => void; let blocked = false;
    vi.mocked(f.store.read).mockImplementation(async (projectId, collectionId) => {
      const captured = await read(projectId, collectionId);
      if (!blocked && f.rows[0]?.executionState === 'admitted') { blocked = true; await new Promise<void>(resolve => { finish = resolve; }); }
      return captured;
    });
    expect(await f.controller.start(f.input)).toBe(true);
    await vi.waitFor(() => expect(blocked).toBe(true));
    await f.controller.stop(); finish(); await Promise.resolve(); await Promise.resolve();
    expect(f.controller.getSnapshot()).toMatchObject({ phase: 'stopped', snapshot: { stopped: true } });
    expect(runGeneralImageCollectionItem).not.toHaveBeenCalled(); expect(f.worker.admitItem).not.toHaveBeenCalled();
  });
  it('renews only the accepted sole canary review without reattaching sources or admitting work', async () => {
    const f = await fixture(1); const history = await retainedCanaryHistory(f);
    expect(isGeneralImageCollectionCanaryReviewResumeCandidate((await f.store.read('project', 'collection'))!)).toBe(true);
    expect(await f.controller.resume({ projectId: 'project', collectionId: 'collection' })).toBe(true);
    await vi.waitFor(() => expect(f.controller.getSnapshot().phase).toBe('held'));
    const request = vi.mocked(f.worker.resumeCollection).mock.calls[0]![0];
    expect(request).toMatchObject({ ledgerId: history.previous.ledgerId, expectedExecutionEpoch: 1, expectedLedgerRevision: 2, memberIds: [] });
    expect(f.store.readCanary).toHaveBeenCalledTimes(2); expect(f.worker.continueCollection).not.toHaveBeenCalled();
    expect(f.registry.stage).not.toHaveBeenCalled(); expect(f.store.reserveAttempt).not.toHaveBeenCalled(); expect(runGeneralImageCollectionItem).not.toHaveBeenCalled();
    expect(f.controller.getSnapshot().snapshot?.retainedBudget).toEqual(history.previous.retained);
    const token = (await f.store.readCanary({ fence: f.controller.getSnapshot().snapshot!.fence, memberId: 'member-0', expectedRevision: f.rows[0]!.revision }))!;
    expect(await f.controller.continue(token)).toBe(true);
    await vi.waitFor(() => expect(f.controller.getSnapshot().phase).toBe('complete'));
    expect(f.worker.continueCollection).toHaveBeenCalledOnce(); expect(f.store.recordParentReceipt).toHaveBeenCalledTimes(2);
    expect(f.registry.stage).not.toHaveBeenCalled(); expect(f.store.reserveAttempt).not.toHaveBeenCalled();
  });
  it('refuses review renewal when retained canary proof is missing or no longer current', async () => {
    for (const missing of [true, false]) {
      const f = await fixture(1); await retainedCanaryHistory(f);
      if (missing) vi.mocked(f.store.readCanary).mockResolvedValue(null); else vi.mocked(f.store.isCanaryCurrent).mockResolvedValue(false);
      expect(await f.controller.resume({ projectId: 'project', collectionId: 'collection' })).toBe(false);
      expect(f.controller.getSnapshot().phase).not.toBe('complete'); expect(f.worker.resumeCollection).not.toHaveBeenCalled();
      expect(f.store.reserveAttempt).not.toHaveBeenCalled(); expect(runGeneralImageCollectionItem).not.toHaveBeenCalled();
    }
  });
  it('keeps the metadata review candidate narrow and leaves completed continued history read-only', async () => {
    const f = await fixture(1); await retainedCanaryHistory(f); const snapshot = (await f.store.read('project', 'collection'))!;
    expect(isGeneralImageCollectionCanaryReviewResumeCandidate({ ...snapshot, counts: { ...snapshot.counts, active: 1 } })).toBe(false);
    expect(isGeneralImageCollectionCanaryReviewResumeCandidate({ ...snapshot, counts: { ...snapshot.counts, ready: 0 } })).toBe(false);
    expect(isGeneralImageCollectionCanaryReviewResumeCandidate({ ...snapshot, parentReceipt: { ...snapshot.parentReceipt!, continued: true } })).toBe(false);
    expect(isGeneralImageCollectionCanaryReviewResumeCandidate({ ...snapshot, parentReceipt: { ...snapshot.parentReceipt!, canaryMemberId: 'other' } })).toBe(false);
    const larger = await fixture(2); expect(isGeneralImageCollectionCanaryReviewResumeCandidate({ ...(await larger.store.read('project', 'collection'))!, counts: { ...snapshot.counts }, parentReceipt: larger.parent })).toBe(false);
    f.updateSnapshot({ parentReceipt: { ...snapshot.parentReceipt!, continued: true } });
    expect(await f.controller.resume({ projectId: 'project', collectionId: 'collection' })).toBe(true);
    expect(f.controller.getSnapshot().phase).toBe('complete'); expect(f.worker.resumeCollection).not.toHaveBeenCalled();
  });

  it('re-registers the exact stored reference for the resumed epoch and records it before a child', async () => {
    const f = await fixture(2, false, true);
    const history = { ...(await f.store.read('project', 'collection'))!, parentReceipt: f.parent };
    vi.mocked(f.store.quarantineInflight).mockResolvedValue(history);
    vi.mocked(f.worker.resumeCollection).mockResolvedValue({ ...f.parent, executionEpoch: 2, ledgerRevision: 2 });
    vi.mocked(runGeneralImageCollectionItem).mockResolvedValue({ outcome: 'unresolved', reason: 'Fixture stops after admission', itemReceipt: null, settlement: null, result: null, png: null, finite: null });
    expect(await f.controller.resume({ projectId: 'project', collectionId: 'collection' })).toBe(true);
    await vi.waitFor(() => expect(runGeneralImageCollectionItem).toHaveBeenCalledOnce());
    expect(f.worker.registerReference).toHaveBeenCalledOnce();
    expect(vi.mocked(f.worker.registerReference!).mock.calls[0]![0]).toMatchObject({ executionEpoch: 2, referencePolicy: f.referencePolicy, referenceSetDigest: f.referenceSetDigest });
    expect(f.order.indexOf('reference-recorded')).toBeLessThan(f.order.indexOf('reserve-stage'));
    expect(vi.mocked(runGeneralImageCollectionItem).mock.calls[0]![1].reference?.referenceSetDigest).toBe(f.referenceSetDigest);
    expect(f.worker.selectTrial).not.toHaveBeenCalled(); await f.controller.stop();
  });
  it('pauses missing reference recovery without admitting a child or automatically retrying registration', async () => {
    const f = await fixture(2, false, true);
    vi.mocked(f.store.quarantineInflight).mockResolvedValue({ ...(await f.store.read('project', 'collection'))!, parentReceipt: f.parent });
    vi.mocked(f.worker.resumeCollection).mockResolvedValue({ ...f.parent, executionEpoch: 2, ledgerRevision: 2 });
    vi.mocked(f.store.readReference).mockResolvedValueOnce(null);
    vi.mocked(runGeneralImageCollectionItem).mockResolvedValue({ outcome: 'unresolved', reason: 'Fixture stops after admission', itemReceipt: null, settlement: null, result: null, png: null, finite: null });
    expect(await f.controller.resume({ projectId: 'project', collectionId: 'collection' })).toBe(true);
    expect(f.controller.getSnapshot()).toMatchObject({ phase: 'paused', pauseReason: 'reference', requiresResume: false });
    expect(f.worker.registerReference).not.toHaveBeenCalled(); expect(f.registry.stage).not.toHaveBeenCalled();
    expect(await f.controller.reattachReference({} as never)).toBe(false); expect(f.store.reattachReference).not.toHaveBeenCalled();
    expect(await f.controller.resumePending()).toBe(true);
    await vi.waitFor(() => expect(f.worker.registerReference).toHaveBeenCalledOnce());
    expect(f.worker.resumeCollection).toHaveBeenCalledOnce(); await f.controller.stop();
  });
  it('revokes immediately and drains a late reference Blob read before any decode or registration', async () => {
    const f = await fixture(2, false, true); const pngBytes = await f.png.arrayBuffer();
    vi.mocked(f.store.quarantineInflight).mockResolvedValue({ ...(await f.store.read('project', 'collection'))!, parentReceipt: f.parent });
    vi.mocked(f.worker.resumeCollection).mockResolvedValue({ ...f.parent, executionEpoch: 2, ledgerRevision: 2 });
    let finish!: (bytes: ArrayBuffer) => void;
    const read = vi.spyOn(f.png, 'arrayBuffer').mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    const starting = f.controller.resume({ projectId: 'project', collectionId: 'collection' });
    await vi.waitFor(() => expect(read).toHaveBeenCalledOnce());
    let drained = false; const stopped = f.controller.stop().then(() => { drained = true; });
    await vi.waitFor(() => expect(f.store.stop).toHaveBeenCalledOnce()); expect(drained).toBe(false);
    finish(pngBytes); await stopped; expect(await starting).toBe(false);
    expect(decodeRgba8Png).not.toHaveBeenCalled(); expect(f.worker.registerReference).not.toHaveBeenCalled(); expect(f.registry.stage).not.toHaveBeenCalled();
  });
  it('drains late reference registration without recording it or executing a child after Stop', async () => {
    const f = await fixture(2, false, true);
    vi.mocked(f.store.quarantineInflight).mockResolvedValue({ ...(await f.store.read('project', 'collection'))!, parentReceipt: f.parent });
    vi.mocked(f.worker.resumeCollection).mockResolvedValue({ ...f.parent, executionEpoch: 2, ledgerRevision: 2 });
    let finish!: () => void; const register = vi.mocked(f.worker.registerReference!).getMockImplementation()!;
    vi.mocked(f.worker.registerReference!).mockImplementation(async (request, signal) => { await new Promise<void>(resolve => { finish = resolve; }); return register(request, signal); });
    const starting = f.controller.resume({ projectId: 'project', collectionId: 'collection' });
    await vi.waitFor(() => expect(f.worker.registerReference).toHaveBeenCalledOnce());
    let drained = false; const stopped = f.controller.stop().then(() => { drained = true; });
    await vi.waitFor(() => expect(f.store.stop).toHaveBeenCalledOnce()); expect(drained).toBe(false);
    finish(); await stopped; expect(await starting).toBe(false);
    expect(f.store.recordReferenceRegistration).not.toHaveBeenCalled(); expect(f.store.reserveAttempt).not.toHaveBeenCalled(); expect(runGeneralImageCollectionItem).not.toHaveBeenCalled();
  });
  it('refuses a reference form without its private prepared token and stops on registration persistence failure', async () => {
    const f = await fixture(2, false, true);
    expect(await f.controller.start(f.input)).toBe(false); expect(f.store.create).not.toHaveBeenCalled();
    vi.mocked(f.store.quarantineInflight).mockResolvedValue({ ...(await f.store.read('project', 'collection'))!, parentReceipt: f.parent });
    vi.mocked(f.worker.resumeCollection).mockResolvedValue({ ...f.parent, executionEpoch: 2, ledgerRevision: 2 });
    vi.mocked(f.store.recordReferenceRegistration).mockRejectedValue(new Error('stale reference'));
    expect(await f.controller.resume({ projectId: 'project', collectionId: 'collection' })).toBe(false);
    expect(f.worker.registerReference).toHaveBeenCalledOnce(); expect(f.registry.stage).not.toHaveBeenCalled(); expect(f.store.stop).toHaveBeenCalledOnce();
  });

  it('durably holds and records one selected parent before staging the chosen expert canary', async () => {
    const f = await fixture(2, true); const selected = await sampleSelection(f);
    let finish!: (receipt: GeneralImageCollectionReceipt) => void;
    vi.mocked(f.worker.selectTrial!).mockImplementation(async () => { f.order.push('selection-called'); return new Promise(resolve => { finish = resolve; }); });
    vi.mocked(runGeneralImageCollectionItem).mockResolvedValue({ outcome: 'unresolved', reason: 'Fixture stops after admission', itemReceipt: null, settlement: null, result: null, png: null, finite: null });
    const starting = f.controller.start(f.input); f.sheetPng!.fill(0);
    await vi.waitFor(() => expect(f.worker.selectTrial).toHaveBeenCalledOnce());
    expect(f.controller.getSnapshot().phase).toBe('selecting');
    expect(f.store.reserveStage).not.toHaveBeenCalled(); expect(f.store.reserveAttempt).not.toHaveBeenCalled();
    expect(f.order).toEqual(['selection-reserved', 'selection-called']);
    f.advanceHeaderRevision(); const headerRevision = (await f.store.read('project', 'collection'))!.revision;
    finish(selected); expect(await starting).toBe(true);
    expect(vi.mocked(f.store.recordSampleSelection).mock.calls[0]![0].expectedRevision).toBe(headerRevision);
    await vi.waitFor(() => expect(runGeneralImageCollectionItem).toHaveBeenCalledOnce());
    expect(f.order.indexOf('selection-recorded')).toBeLessThan(f.order.indexOf('reserve-stage'));
    const input = vi.mocked(runGeneralImageCollectionItem).mock.calls[0]![1];
    expect(input.member.memberId).toBe('member-1'); expect(input.parent.canaryMemberId).toBe('member-1');
    expect(vi.mocked(f.store.reserveAttempt).mock.calls[0]![0].budget).toEqual(generalImageFiniteItemBudget(f.input.manifest, true));
    expect(vi.mocked(f.store.create).mock.calls[0]![0]).not.toHaveProperty('selectionSheetPng');
    await f.controller.stop();
  });
  it('persists Stop immediately and drains an in-flight selection without admitting its late choice', async () => {
    const f = await fixture(2, true); const selected = await sampleSelection(f);
    let finish!: (receipt: GeneralImageCollectionReceipt) => void;
    vi.mocked(f.worker.selectTrial!).mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    const starting = f.controller.start(f.input);
    await vi.waitFor(() => expect(f.worker.selectTrial).toHaveBeenCalledOnce());
    let drained = false; const stopped = f.controller.stop().then(() => { drained = true; });
    await vi.waitFor(() => expect(f.store.stop).toHaveBeenCalledOnce());
    expect(drained).toBe(false); expect(f.controller.getSnapshot().phase).toBe('stopped');
    finish(selected); await stopped; expect(await starting).toBe(false);
    expect(f.store.recordSampleSelection).not.toHaveBeenCalled(); expect(f.registry.stage).not.toHaveBeenCalled();
    expect(f.worker.selectTrial).toHaveBeenCalledOnce(); expect(runGeneralImageCollectionItem).not.toHaveBeenCalled();
  });
  it('cannot Resume an interrupted pending sample or retry it through resumePending', async () => {
    const f = await fixture(2, true);
    const history = { ...(await f.store.read('project', 'collection'))!, parentReceipt: f.parent, selection: { status: 'blocked' as const, reason: 'interrupted' as const, reservation: null } };
    vi.mocked(f.store.quarantineInflight).mockResolvedValue(history);
    expect(await f.controller.resume({ projectId: 'project', collectionId: 'collection' })).toBe(false);
    expect(f.controller.getSnapshot()).toMatchObject({ phase: 'paused', pauseReason: 'selection', requiresNewCollection: true });
    expect(await f.controller.resumePending({ retainForDownload: true })).toBe(false);
    expect(f.worker.resumeCollection).not.toHaveBeenCalled(); expect(f.worker.selectTrial).not.toHaveBeenCalled(); expect(f.worker.status).not.toHaveBeenCalled();
  });
  it('refuses changed sheet bytes before selecting and refuses unused sheet bytes for the default policy', async () => {
    const f = await fixture(2, true); const last = f.sheetPng!.length - 1; f.sheetPng![last] = (f.sheetPng![last] ?? 0) ^ 1;
    expect(await f.controller.start(f.input)).toBe(false);
    expect(f.worker.selectTrial).not.toHaveBeenCalled(); expect(f.store.reserveSampleSelection).not.toHaveBeenCalled(); expect(f.registry.stage).not.toHaveBeenCalled();
    const legacy = await fixture(2);
    expect(await legacy.controller.start({ ...legacy.input, selectionSheetPng: new Uint8Array(33) })).toBe(false);
    expect(legacy.worker.admitCollection).not.toHaveBeenCalled();
  });

  it('does not treat protocol V13 as sample-selection readiness', async () => {
    const f = await fixture(2, true); const status = await f.worker.status(new AbortController().signal);
    const { collectionSelection: _optionalCapability, ...withoutCapability } = status;
    vi.mocked(f.worker.status).mockResolvedValue(withoutCapability);
    expect(await f.controller.start(f.input)).toBe(false);
    expect(f.worker.admitCollection).not.toHaveBeenCalled(); expect(f.worker.selectTrial).not.toHaveBeenCalled(); expect(f.registry.stage).not.toHaveBeenCalled();
  });
  it('does not start a child when Stop wins while recording a conclusive choice', async () => {
    const f = await fixture(2, true); const selected = await sampleSelection(f);
    vi.mocked(f.worker.selectTrial!).mockResolvedValue(selected);
    const snapshot = (await f.store.read('project', 'collection'))!;
    let finish!: () => void;
    vi.mocked(f.store.recordSampleSelection).mockImplementation(async () => { await new Promise<void>(resolve => { finish = resolve; }); return { ...snapshot, parentReceipt: selected, selection: { status: 'selected', selectionId: 'selection' } }; });
    const starting = f.controller.start(f.input);
    await vi.waitFor(() => expect(f.store.recordSampleSelection).toHaveBeenCalledOnce());
    await f.controller.stop(); finish(); expect(await starting).toBe(false);
    expect(f.controller.getSnapshot().phase).toBe('stopped'); expect(f.registry.stage).not.toHaveBeenCalled(); expect(f.store.reserveAttempt).not.toHaveBeenCalled();
  });

  it('authenticates a current chosen-member token and rejects changed binding or usage evidence', async () => {
    const f = await fixture(2, true); const selected = await sampleSelection(f);
    const policy = f.input.manifest.canaryPolicy; if (policy.kind !== 'sample-trial') throw new Error('Sample fixture required');
    const request = { version: GENERAL_IMAGE_PROTOCOL, collectionId: f.parent.collectionId, manifestDigest: f.parent.manifestDigest, ledgerId: f.parent.ledgerId, admissionId: f.parent.admissionId, executionEpoch: 1, selectionPolicyDigest: await digestGeneralImageCollectionSelectionPolicy(policy), sheetDigest: policy.sheetDigest, sheetPngBase64: generalImageCollectionSelectionBase64(f.sheetPng!) };
    const token = (await verifyGeneralImageCollectionSelection(request, f.input.manifest, f.parent, selected, () => true))!;
    expect(token.chosenMemberId).toBe('member-1'); expect(isVerifiedGeneralImageCollectionSelection(token)).toBe(true);
    expect(isIssuedGeneralImageCollectionSelectionResult(token.receipt)).toBe(true);
    expect(isVerifiedGeneralImageCollectionSelection(JSON.parse(JSON.stringify(token)))).toBe(false);
    expect(await verifyGeneralImageCollectionSelection(request, f.input.manifest, f.parent, selected, () => false)).toBeNull();
    expect(await verifyGeneralImageCollectionSelection({ ...request, admissionId: 'other-admission' }, f.input.manifest, f.parent, selected, () => true)).toBeNull();
    if (selected.selection?.state !== 'selected') throw new Error('Selected fixture required');
    const settlement = selected.selection.settlement;
    const changed = { ...selected, selection: { state: 'selected' as const, settlement: { ...settlement, chosenMemberId: 'member-0' } } };
    expect(await verifyGeneralImageCollectionSelection(request, f.input.manifest, f.parent, changed, () => true)).toBeNull();
    const excessive = { ...selected, selection: { state: 'selected' as const, settlement: { ...settlement, modelReceipt: { ...settlement.modelReceipt, usage: { ...settlement.modelReceipt.usage!, inputTokens: f.input.manifest.routingPolicy.maxInputTokens + 1 } } } } };
    expect(await verifyGeneralImageCollectionSelection(request, f.input.manifest, f.parent, excessive, () => true)).toBeNull();
    const fallback = { ...selected, canaryMemberId: 'member-0', selection: { state: 'selected' as const, settlement: { ...settlement, chosenIndex: 0, chosenMemberId: 'member-0', selectionKind: 'first-eligible-fallback' as const, fallbackReason: 'schema-invalid' as const, decisionDigest: null } } };
    expect((await verifyGeneralImageCollectionSelection(request, f.input.manifest, f.parent, fallback, () => true))?.chosenMemberId).toBe('member-0');
    const uncertainFallback = { ...fallback, selection: { state: 'selected', settlement: { ...fallback.selection.settlement, fallbackReason: 'uncertain' } } };
    expect(await verifyGeneralImageCollectionSelection(request, f.input.manifest, f.parent, uncertainFallback, () => true)).toBeNull();
  });
  it('stores an uncertain selection and its full observed accounting without starting or rescuing a canary', async () => {
    const f = await fixture(2, true); const selected = await sampleSelection(f);
    if (selected.selection?.state !== 'selected') throw new Error('Selected fixture required');
    const proof = selected.selection.settlement; const retainedMicros = proof.reservedMicros + 10;
    const blocked: GeneralImageCollectionReceipt = { ...selected, canaryMemberId: null, authorizedMemberIds: [], stopped: true, retained: { modelMicros: retainedMicros, imageMicros: 0, totalMicros: retainedMicros }, selection: { state: 'blocked', reason: 'accounting-uncertain', reservation: { selectionId: proof.selectionId, selectionPolicyDigest: proof.selectionPolicyDigest, sheetDigest: proof.sheetDigest, inputDigest: proof.inputDigest, reservedMicros: proof.reservedMicros, retainedMicros, dispatch: 'dispatched', modelReceipt: null, decisionDigest: null } } };
    vi.mocked(f.worker.selectTrial!).mockResolvedValue(blocked);
    expect(await f.controller.start(f.input)).toBe(false);
    expect(f.store.recordSampleSelection).toHaveBeenCalledWith(expect.objectContaining({ result: expect.objectContaining({ retained: blocked.retained }) }), expect.anything());
    expect(f.controller.getSnapshot()).toMatchObject({ phase: 'paused', pauseReason: 'selection', requiresNewCollection: true });
    expect(f.registry.stage).not.toHaveBeenCalled(); expect(f.worker.admitItem).not.toHaveBeenCalled();
    expect(await f.controller.resumePending({ retainForDownload: true })).toBe(false); expect(f.worker.selectTrial).toHaveBeenCalledOnce();
  });
  it('keeps a completed choice immutable across explicit execution epochs', async () => {
    const f = await fixture(2, true); const selected = await sampleSelection(f);
    const history = { ...(await f.store.read('project', 'collection'))!, parentReceipt: selected, selection: { status: 'selected' as const, selectionId: 'selection' } };
    vi.mocked(f.store.quarantineInflight).mockResolvedValue(history);
    const changed = await sampleSelection(f, 0);
    vi.mocked(f.worker.resumeCollection).mockResolvedValue({ ...changed, executionEpoch: 2, ledgerRevision: 3 });
    expect(await f.controller.resume({ projectId: 'project', collectionId: 'collection' })).toBe(false);
    expect(f.worker.selectTrial).not.toHaveBeenCalled(); expect(f.registry.stage).not.toHaveBeenCalled();
    expect(runGeneralImageCollectionItem).not.toHaveBeenCalled();
  });

  it('keeps a 500-member census inert and reserves source capacity before staging only the canary', async () => {
    const f = await fixture();
    vi.mocked(runGeneralImageCollectionItem).mockResolvedValue({ outcome: 'unresolved', reason: 'Unknown attempt.', itemReceipt: null, settlement: null, result: null, png: null, finite: null });
    expect(f.registry.stage).not.toHaveBeenCalled();
    expect(await f.controller.start(f.input)).toBe(true);
    await vi.waitFor(() => expect(f.controller.getSnapshot().phase).toBe('stopped'));
    expect(f.order.slice(0, 2)).toEqual(['reserve-stage', 'stage']);
    expect(f.registry.stage).toHaveBeenCalledOnce();
    expect(f.controller.getSnapshot().snapshot?.manifest.members).toHaveLength(500);
    expect(f.worker.admitCollection).toHaveBeenCalledOnce();
    expect(f.worker.resumeCollection).not.toHaveBeenCalled();
    expect(f.store.reserveAttempt).toHaveBeenCalledOnce();
  });

  it('pauses before another admission when the directory grant disappears', async () => {
    const f = await fixture(2);
    const previous = { ...f.parent, continued: true };
    const history = { ...(await f.store.read('project', 'collection'))!, parentReceipt: previous };
    f.rows[0] = { ...f.rows[0]!, executionState: 'ready', deliveryState: 'written' };
    vi.mocked(f.store.quarantineInflight).mockResolvedValue(history);
    vi.mocked(f.worker.resumeCollection).mockResolvedValue({ ...previous, executionEpoch: 2, ledgerRevision: 2, authorizedMemberIds: ['member-1'] });
    const delivery: CollectionDeliveryActions = { chooseDestination: vi.fn(), renewDestination: vi.fn(), inspectDestination: vi.fn(), canDeliver: vi.fn().mockResolvedValueOnce(true).mockResolvedValue(false), deliverRetained: vi.fn(), deliverAvailable: vi.fn(async () => { throw new Error('Unexpected bulk delivery in destination-loss fixture'); }), prepareRetry: vi.fn(() => { throw new Error('Unexpected retry review in destination-loss fixture'); }), retryUncertain: vi.fn(async () => { throw new Error('Unexpected retry delivery in destination-loss fixture'); }), reconcile: vi.fn(), requestDownload: vi.fn(), revoke: vi.fn() };
    const controller = createGeneralImageCollectionController(f.worker, f.store, f.registry, delivery);
    expect(await controller.resume({ projectId: 'project', collectionId: 'collection' })).toBe(true);
    await vi.waitFor(() => expect(controller.getSnapshot()).toMatchObject({ phase: 'paused', pauseReason: 'destination' }));
    expect(f.store.reserveAttempt).not.toHaveBeenCalled(); expect(f.registry.stage).not.toHaveBeenCalled();
    await controller.stop();
  });

  it('classifies a requested but worker-excluded member as ledger uncertainty rather than missing source', async () => {
    const f = await fixture(2);
    const previous = { ...f.parent, continued: true };
    const history = { ...(await f.store.read('project', 'collection'))!, parentReceipt: previous };
    f.rows[0] = { ...f.rows[0]!, executionState: 'ready', deliveryState: 'written' };
    vi.mocked(f.store.quarantineInflight).mockResolvedValue(history);
    vi.mocked(f.worker.resumeCollection).mockResolvedValue({ ...previous, executionEpoch: 2, ledgerRevision: 2, authorizedMemberIds: [] });
    const controller = createGeneralImageCollectionController(f.worker, f.store, f.registry);
    expect(await controller.resume({ projectId: 'project', collectionId: 'collection' })).toBe(true);
    await vi.waitFor(() => expect(controller.getSnapshot().pauseReason).toBe('destination'));
    expect(await controller.resumePending({ retainForDownload: true })).toBe(true);
    await vi.waitFor(() => expect(controller.getSnapshot()).toMatchObject({ phase: 'paused', pauseReason: 'exception', requiresResume: false }));
    expect(f.rows[1]?.reason).toBe('worker-ledger-not-authorized');
    expect(controller.getSnapshot().snapshot?.counts.unattempted).toBeGreaterThan(0);
    expect(await controller.resumePending()).toBe(false); expect(runGeneralImageCollectionItem).not.toHaveBeenCalled();
    await controller.stop();
  });
  it('keeps untouched members pending after processing an explicitly reattached subset', async () => {
    const f = await fixture(3);
    const previous = { ...f.parent, continued: true };
    const history = { ...(await f.store.read('project', 'collection'))!, parentReceipt: previous };
    f.rows[0] = { ...f.rows[0]!, executionState: 'ready', deliveryState: 'written' };
    vi.mocked(f.registry.has).mockImplementation(memberId => memberId !== 'member-2');
    vi.mocked(f.store.quarantineInflight).mockResolvedValue(history);
    vi.mocked(f.worker.resumeCollection).mockResolvedValue({ ...previous, executionEpoch: 2, ledgerRevision: 2, authorizedMemberIds: ['member-1'] });
    vi.mocked(f.worker.retireItem).mockImplementation(async request => ({ collectionBinding: request.collectionBinding, taskId: request.taskId, retired: true, ledgerRevision: 4 }));
    vi.mocked(f.store.commitAttempt).mockImplementation(async request => { const index = f.rows.findIndex(row => row.memberId === request.memberId); f.rows[index] = { ...f.rows[index]!, revision: request.expectedRevision + 1, executionState: 'needs-repair' }; f.updateCounts({ unattempted: 1, needsRepair: 1 }); return f.rows[index]!; });
    vi.mocked(runGeneralImageCollectionItem).mockImplementation(async (_worker, input) => {
      const binding = { collectionId: input.parent.collectionId, manifestDigest: input.manifestDigest, admissionId: input.parent.admissionId, executionEpoch: input.parent.executionEpoch, memberId: input.member.memberId, attemptId: input.attemptId };
      const receipt = issueGeneralImageCollectionItemReceipt({ ...binding, ledgerId: input.parent.ledgerId, ledgerRevision: 2, taskId: input.taskId, sourceIdentity: input.member.source, methodContentDigest: input.manifest.method.contentDigest, invocationDigest: input.member.invocationDigest, visualRequirementsDigest: await digestGeneralImageCollectionVisualRequirements(input.manifest.visualRequirements), budgets: generalImageFiniteItemBudget(input.manifest, false), deadlineAt: input.deadlineAt, isCanary: false })!;
      await input.onAdmitted(receipt);
      const settlement = issueGeneralImageCollectionItemResultReceipt({ collectionBinding: binding, ledgerId: input.parent.ledgerId, ledgerRevision: 3, taskId: input.taskId, outcome: 'needs-repair', dispatch: 'dispatched', retained: { modelMicros: 210_000, imageMicros: 0, totalMicros: 210_000 }, conclusive: true, result: null })!;
      return { outcome: 'needs-repair', reason: 'Fixture rejection', itemReceipt: receipt, settlement, result: null, png: null, finite: { status: 'needs-repair', taskId: input.taskId, reason: 'Fixture rejection' } };
    });
    const controller = createGeneralImageCollectionController(f.worker, f.store, f.registry);
    expect(await controller.resume({ projectId: 'project', collectionId: 'collection' })).toBe(true);
    await vi.waitFor(() => expect(controller.getSnapshot().pauseReason).toBe('destination'));
    expect(await controller.resumePending({ retainForDownload: true })).toBe(true);
    await vi.waitFor(() => expect(controller.getSnapshot()).toMatchObject({ phase: 'paused', pauseReason: 'source', requiresResume: true }));
    expect(f.rows[2]?.executionState).toBe('unattempted');
    expect(runGeneralImageCollectionItem).toHaveBeenCalledOnce();
    await controller.stop();
  });

  it('does not begin PNG decoding after Stop during the staged Blob read', async () => {
    const f = await fixture(2);
    const bytes = await f.png.arrayBuffer(); let finish!: (bytes: ArrayBuffer) => void;
    const read = vi.spyOn(f.png, 'arrayBuffer').mockImplementation(() => new Promise<ArrayBuffer>(resolve => { finish = resolve; }));
    await f.controller.start(f.input);
    await vi.waitFor(() => expect(read).toHaveBeenCalledOnce());
    await f.controller.stop(); finish(bytes);
    await Promise.resolve(); await Promise.resolve();
    expect(decodeRgba8Png).not.toHaveBeenCalled();
    expect(f.store.reserveAttempt).not.toHaveBeenCalled();
  });

  it('invalidates a failed unattempted source binding before requesting checked reattachment', async () => {
    const f = await fixture(2);
    vi.mocked(f.registry.stage).mockRejectedValue(new Error('source changed'));
    await f.controller.start(f.input);
    await vi.waitFor(() => expect(f.controller.getSnapshot()).toMatchObject({ phase: 'paused', pauseReason: 'source', requiresResume: true }));
    expect(f.registry.remove).toHaveBeenCalledWith('member-0');
    expect(f.store.noteSourceIssue).toHaveBeenCalledWith(expect.objectContaining({ memberId: 'member-0' }), expect.anything());
    expect(f.store.reserveAttempt).not.toHaveBeenCalled();
    await f.controller.stop();
  });
  it('persists local Stop revocation before waiting for the worker network response', async () => {
    const f = await fixture(2);
    let finish!: () => void;
    vi.mocked(f.worker.stopCollection).mockImplementation(async () => { await new Promise<void>(resolve => { finish = resolve; }); return { ...f.parent, stopped: true }; });
    await f.controller.start(f.input);
    const stopped = f.controller.stop();
    await vi.waitFor(() => expect(f.worker.stopCollection).toHaveBeenCalledOnce());
    expect(f.store.stop).toHaveBeenCalledOnce();
    expect(vi.mocked(f.store.stop).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(f.worker.stopCollection).mock.invocationCallOrder[0]!);
    expect(f.controller.getSnapshot().snapshot?.stopped).toBe(true);
    finish(); await stopped;
  });

  it('does not admit an attempt when Stop arrives during private source staging', async () => {
    const f = await fixture(2);
    let release!: () => void;
    vi.mocked(f.registry.stage).mockImplementation(async (_id, descriptor) => { await new Promise<void>(resolve => { release = resolve; }); return { descriptor, pngBlob: f.png, release: vi.fn() }; });
    await f.controller.start(f.input);
    await vi.waitFor(() => expect(f.registry.stage).toHaveBeenCalledOnce());
    await f.controller.stop(); release();
    await vi.waitFor(() => expect(f.controller.getSnapshot().phase).toBe('stopped'));
    expect(f.store.reserveAttempt).not.toHaveBeenCalled();
    expect(runGeneralImageCollectionItem).not.toHaveBeenCalled();
  });
});
