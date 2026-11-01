import { generalImageCollectionSelectionBase64, isVerifiedGeneralImageCollectionSelection, verifyGeneralImageCollectionSelection } from './generalImageCollectionSelection';
import { isIssuedGeneralImageCollectionSelectionResult } from '@/lib/automation/generalImage/collection/collectionSelectionProtocol';
import { GENERAL_IMAGE_COHORT_SELECTION_SHEET_SCHEMA } from '@/lib/automation/generalImage/cohortSelectionTypes';
import { digestGeneralImageCohortSelectionSheet } from '@/lib/automation/generalImage/cohortSelectionProtocol';
import { GENERAL_IMAGE_COLLECTION_SELECTION_SCHEMA, GENERAL_IMAGE_COLLECTION_SELECTION_RECIPE } from '@/lib/automation/generalImage/collection/collectionSelectionTypes';
import { digestGeneralImageCollectionSelectionInput, digestGeneralImageCollectionSelectionPolicy } from '@/lib/automation/generalImage/collection/collectionSelectionProtocol';
import type { CollectionDeliveryActions } from '@/lib/automation/generalImage/collection/collectionDeliveryActions';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { decodeRgba8Png } from '@/lib/image/pngDecoder';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { digestGeneralImageMethodDefinition, digestGeneralImageMethodInvocation } from '@/lib/automation/generalImage/methodProtocol';
import { digestGeneralImageCollectionManifest, digestGeneralImageCollectionVisualRequirements, issueGeneralImageCollectionItemReceipt, issueGeneralImageCollectionItemResultReceipt } from '@/lib/automation/generalImage/collection/collectionProtocol';
import type { GeneralImageCollectionImageMember, GeneralImageCollectionManifest, GeneralImageCollectionReceipt, GeneralImageCollectionWorkerPort } from '@/lib/automation/generalImage/collection/collectionTypes';
import type { GeneralImageCollectionItemSnapshot, GeneralImageCollectionSnapshot, GeneralImageCollectionStorePort } from '@/lib/automation/generalImage/collection/collectionStoreTypes';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { GENERAL_IMAGE_PROTOCOL } from '@/lib/automation/generalImage/types';
import { generalImageFiniteItemBudget } from './generalImageFiniteMethod';
import { createGeneralImageCollectionController } from './generalImageCollectionController';
import { runGeneralImageCollectionItem } from './generalImageCollectionItemRunner';
vi.mock('@/lib/image/pngDecoder', async importOriginal => { const actual = await importOriginal<typeof import('@/lib/image/pngDecoder')>(); return { ...actual, decodeRgba8Png: vi.fn(actual.decodeRgba8Png) }; });
vi.mock('./generalImageCollectionItemRunner', () => ({ runGeneralImageCollectionItem: vi.fn() }));

async function fixture(count = 500, sample = false) {
  const bytes = new Uint8Array([10, 20, 30, 255]);
  const png = new Blob([new Uint8Array(encodeRgba8Png({ width: 1, height: 1, data: bytes }))], { type: 'image/png' });
  const definition = { schema: 'general-image-method-v1' as const, name: 'Tint', purpose: 'Tint', appliesWhen: 'Photo', excludes: '', guidance: '', parameters: [], referenceSlots: [], artifact: { kind: 'python' as const, program: 'def edit(images, context): pass' } };
  const invocation = { parameters: [], referenceBindings: [] };
  const members: GeneralImageCollectionImageMember[] = await Promise.all(Array.from({ length: count }, async (_value, index) => ({ kind: 'image', memberId: `member-${index}`, index, source: { originalSha256: index.toString(16).padStart(64, '0'), sourcePixelDigest: await sha256Bytes(sample ? new Uint8Array([10 + index, 20, 30, 255]) : bytes), width: 1, height: 1, encodedBytes: 4, decodeRevision: 'general-image-raster-decode-v1' }, invocation, invocationDigest: await digestGeneralImageMethodInvocation(invocation), ...(index && !sample ? { duplicateOfMemberId: 'member-0' } : {}) })));
  const manifest: GeneralImageCollectionManifest = { schema: 'general-image-collection-v1', collectionId: 'collection', members, method: { methodId: 'method', version: 1, contentDigest: await digestGeneralImageMethodDefinition(definition), parentDigest: null, definition, provenance: { model: 'planner', route: 'repair' } }, goal: 'Tint', visualRequirements: [{ id: 'req-1', text: 'Tint visible' }], sharePreviews: true, shareImageService: false, imageService: null, serviceContextDigest: null, routingPolicy: GENERAL_IMAGE_TEST_POLICY, budgets: { modelMicros: 100_000_000, imageMicros: 0, totalMicros: 100_000_000 }, canaryPolicy: { kind: 'first-eligible' } };
  const sheetPng = sample ? new Uint8Array(encodeRgba8Png({ width: 1152, height: 320, data: new Uint8Array(1152 * 320 * 4) })) : null;
  if (sheetPng) {
    const sheet = { version: GENERAL_IMAGE_COHORT_SELECTION_SHEET_SCHEMA, width: 1152, height: 320, pngSha256: await sha256Bytes(sheetPng), cells: members.map((member, index) => ({ index, sourcePixelDigest: member.source.sourcePixelDigest, sourceWidth: 1, sourceHeight: 1, x: index * 384, y: 0, width: 384, height: 320 })) };
    Object.assign(manifest, { canaryPolicy: { kind: 'sample-trial', version: GENERAL_IMAGE_COLLECTION_SELECTION_SCHEMA, recipeVersion: GENERAL_IMAGE_COLLECTION_SELECTION_RECIPE, memberIds: members.map(member => member.memberId), sheet, sheetDigest: await digestGeneralImageCohortSelectionSheet(sheet), routingPolicyId: manifest.routingPolicy.policyId, model: manifest.routingPolicy.routine.model, modelCeilingMicros: manifest.routingPolicy.routine.maxCostMicrosPerCall } });
  }
  const manifestDigest = await digestGeneralImageCollectionManifest(manifest);
  const parent: GeneralImageCollectionReceipt = { collectionId: 'collection', manifestDigest, ledgerId: 'ledger', admissionId: 'admission', executionEpoch: 1, ledgerRevision: 1, retained: { modelMicros: 0, imageMicros: 0, totalMicros: 0 }, authorizedMemberIds: sample ? [] : members.map(member => member.memberId), canaryMemberId: sample ? null : 'member-0', ...(sample ? { selection: { state: 'pending' as const } } : {}), continued: false, stopped: false };
  const fence = { projectId: 'project', projectIncarnation: 'incarnation', collectionId: 'collection', forgetEpoch: null, eraseEpoch: null, collectionEpoch: 'epoch', generation: 1 };
  let snapshot: GeneralImageCollectionSnapshot = { fence, revision: 1, manifest, manifestDigest, createdAt: 1, stopped: false, counts: { total: count, images: count, unsupported: 0, duplicates: count - 1, unattempted: count, active: 0, ready: 0, needsRepair: 0, unresolved: 0, awaitingDelivery: 0, written: 0, deliveryUncertain: 0, handoffRequested: 0, sourceRequired: count }, parentReceipt: null, ledgerRevision: 1, retainedBudget: parent.retained, heldBudget: parent.retained, remainingBudget: manifest.budgets, committedBytes: 0, reservedBytes: 0, metadataBytes: 100, ...(sample ? { selection: { status: 'pending' as const } } : {}) };
  const rows: GeneralImageCollectionItemSnapshot[] = members.map(member => ({ member, memberId: member.memberId, name: 'Photo', revision: 1, executionState: 'unattempted', deliveryState: 'not-ready', sourceRequired: true, attemptId: null, taskId: null, deadlineAt: null, result: null, reason: null, deliveryIntent: null }));
  const order: string[] = [];
  const change = (memberId: string, patch: Partial<GeneralImageCollectionItemSnapshot> = {}) => { const index = rows.findIndex(row => row.memberId === memberId); rows[index] = { ...rows[index]!, ...patch, revision: rows[index]!.revision + 1 }; return rows[index]!; };
  const store: GeneralImageCollectionStorePort = {
    captureProjectTicket: vi.fn(), withLease: async (_id, work) => work({} as never), create: vi.fn(async () => snapshot), read: vi.fn(async () => snapshot), list: vi.fn(), readPage: vi.fn(async ({ offset, limit }) => rows.slice(offset, offset + limit)),
    recordParentReceipt: vi.fn(async ({ receipt }) => { snapshot = { ...snapshot, revision: snapshot.revision + 1, parentReceipt: receipt, retainedBudget: receipt.retained }; return snapshot; }),
    reserveSampleSelection: vi.fn(async () => { order.push('selection-reserved'); snapshot = { ...snapshot, revision: snapshot.revision + 1, selection: { status: 'reserved', reservation: {} as never } }; return snapshot; }),
    recordSampleSelection: vi.fn(async ({ result }) => { order.push('selection-recorded'); snapshot = { ...snapshot, revision: snapshot.revision + 1, parentReceipt: result, retainedBudget: result.retained, selection: result.selection?.state === 'selected' ? { status: 'selected', selectionId: result.selection.settlement.selectionId } : { status: 'blocked', reason: 'worker-blocked', reservation: null } }; return snapshot; }),
    reserveStage: vi.fn(async ({ memberId }) => { order.push('reserve-stage'); return change(memberId); }), stageItem: vi.fn(async ({ memberId }) => change(memberId)), reserveAttempt: vi.fn(async ({ memberId, attemptId, taskId, deadlineAt }) => change(memberId, { executionState: 'admitted', attemptId, taskId, deadlineAt })), recordRepairTrace: vi.fn(), recordItemReceipt: vi.fn(async ({ memberId }) => change(memberId)), markDispatched: vi.fn(async ({ memberId }) => change(memberId)), commitAttempt: vi.fn(), releaseStagedSource: vi.fn(), noteSourceIssue: vi.fn(async ({ memberId, reason }) => change(memberId, { reason, sourceRequired: true })),
    stop: vi.fn(async () => { snapshot = { ...snapshot, stopped: true }; return snapshot; }), quarantineInflight: vi.fn(async () => snapshot), readSource: vi.fn(), isSourceCurrent: vi.fn(), readResult: vi.fn(), isResultCurrent: vi.fn(), readCanary: vi.fn(), isCanaryCurrent: vi.fn(), saveSourceHandle: vi.fn(), readSourceHandle: vi.fn(), saveDestination: vi.fn(), readDestination: vi.fn(), issueDeliveryPermit: vi.fn(), beginWriteIntent: vi.fn(), isWriteIntentCurrent: vi.fn(), readWriteIntent: vi.fn(), verifyWritten: vi.fn(), markDeliveryUncertain: vi.fn(), recordHandoff: vi.fn(), delete: vi.fn(),
  };
  const worker: GeneralImageCollectionWorkerPort = { status: vi.fn().mockResolvedValue({ version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready', provider: 'openai', model: GENERAL_IMAGE_TEST_POLICY.routine.model, providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: null, collection: { version: 'general-image-collection-v1', ready: true }, collectionSelection: { version: GENERAL_IMAGE_COLLECTION_SELECTION_SCHEMA, ready: true } }), admitCollection: vi.fn().mockResolvedValue(parent), selectTrial: vi.fn(), resumeCollection: vi.fn(), admitItem: vi.fn(), continueCollection: vi.fn(), stopCollection: vi.fn().mockResolvedValue({ ...parent, stopped: true }), settleItem: vi.fn(), retireItem: vi.fn(), propose: vi.fn(), experiment: vi.fn(), imageEdit: vi.fn(), cancel: vi.fn().mockResolvedValue(undefined) };
  const registry = { has: vi.fn((_memberId: string) => true), remove: vi.fn(), stage: vi.fn(async (_memberId: string, descriptor: { memberId: string; ordinal: number; sourceIdentity: GeneralImageCollectionImageMember['source'] }) => { order.push('stage'); return { descriptor, pngBlob: png, release: vi.fn() }; }) };
  let sequence = 0; const controller = createGeneralImageCollectionController(worker, store, registry, undefined, { createId: () => `id-${++sequence}` });
  const input = { projectId: 'project', projectTicket: {} as never, manifest, manifestDigest, names: members.map(member => ({ memberId: member.memberId, name: 'Photo' })), ...(sheetPng ? { selectionSheetPng: sheetPng } : {}) };
  return { controller, worker, store, registry, input, sheetPng, order, rows, png, parent, advanceHeaderRevision: () => { snapshot = { ...snapshot, revision: snapshot.revision + 1 }; }, updateCounts: (patch: Partial<GeneralImageCollectionSnapshot['counts']>) => { snapshot = { ...snapshot, counts: { ...snapshot.counts, ...patch } }; } };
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

describe('bounded collection runtime', () => {
  beforeEach(() => { vi.mocked(runGeneralImageCollectionItem).mockReset(); vi.mocked(decodeRgba8Png).mockClear(); });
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
    const delivery: CollectionDeliveryActions = { chooseDestination: vi.fn(), renewDestination: vi.fn(), inspectDestination: vi.fn(), canDeliver: vi.fn().mockResolvedValueOnce(true).mockResolvedValue(false), deliverRetained: vi.fn(), reconcile: vi.fn(), requestDownload: vi.fn(), revoke: vi.fn() };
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
