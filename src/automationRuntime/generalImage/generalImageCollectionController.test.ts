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

async function fixture(count = 500) {
  const bytes = new Uint8Array([10, 20, 30, 255]);
  const png = new Blob([new Uint8Array(encodeRgba8Png({ width: 1, height: 1, data: bytes }))], { type: 'image/png' });
  const definition = { schema: 'general-image-method-v1' as const, name: 'Tint', purpose: 'Tint', appliesWhen: 'Photo', excludes: '', guidance: '', parameters: [], referenceSlots: [], artifact: { kind: 'python' as const, program: 'def edit(images, context): pass' } };
  const invocation = { parameters: [], referenceBindings: [] };
  const members: GeneralImageCollectionImageMember[] = await Promise.all(Array.from({ length: count }, async (_value, index) => ({ kind: 'image', memberId: `member-${index}`, index, source: { originalSha256: index.toString(16).padStart(64, '0'), sourcePixelDigest: await sha256Bytes(bytes), width: 1, height: 1, encodedBytes: 4, decodeRevision: 'general-image-raster-decode-v1' }, invocation, invocationDigest: await digestGeneralImageMethodInvocation(invocation), ...(index ? { duplicateOfMemberId: 'member-0' } : {}) })));
  const manifest: GeneralImageCollectionManifest = { schema: 'general-image-collection-v1', collectionId: 'collection', members, method: { methodId: 'method', version: 1, contentDigest: await digestGeneralImageMethodDefinition(definition), parentDigest: null, definition, provenance: { model: 'planner', route: 'repair' } }, goal: 'Tint', visualRequirements: [{ id: 'req-1', text: 'Tint visible' }], sharePreviews: true, shareImageService: false, imageService: null, serviceContextDigest: null, routingPolicy: GENERAL_IMAGE_TEST_POLICY, budgets: { modelMicros: 100_000_000, imageMicros: 0, totalMicros: 100_000_000 }, canaryPolicy: { kind: 'first-eligible' } };
  const manifestDigest = await digestGeneralImageCollectionManifest(manifest);
  const parent: GeneralImageCollectionReceipt = { collectionId: 'collection', manifestDigest, ledgerId: 'ledger', admissionId: 'admission', executionEpoch: 1, ledgerRevision: 1, retained: { modelMicros: 0, imageMicros: 0, totalMicros: 0 }, authorizedMemberIds: members.map(member => member.memberId), canaryMemberId: 'member-0', continued: false, stopped: false };
  const fence = { projectId: 'project', projectIncarnation: 'incarnation', collectionId: 'collection', forgetEpoch: null, eraseEpoch: null, collectionEpoch: 'epoch', generation: 1 };
  let snapshot: GeneralImageCollectionSnapshot = { fence, revision: 1, manifest, manifestDigest, createdAt: 1, stopped: false, counts: { total: count, images: count, unsupported: 0, duplicates: count - 1, unattempted: count, active: 0, ready: 0, needsRepair: 0, unresolved: 0, awaitingDelivery: 0, written: 0, deliveryUncertain: 0, handoffRequested: 0, sourceRequired: count }, parentReceipt: null, ledgerRevision: 1, retainedBudget: parent.retained, heldBudget: parent.retained, remainingBudget: manifest.budgets, committedBytes: 0, reservedBytes: 0, metadataBytes: 100 };
  const rows: GeneralImageCollectionItemSnapshot[] = members.map(member => ({ member, memberId: member.memberId, name: 'Photo', revision: 1, executionState: 'unattempted', deliveryState: 'not-ready', sourceRequired: true, attemptId: null, taskId: null, deadlineAt: null, result: null, reason: null, deliveryIntent: null }));
  const order: string[] = [];
  const change = (memberId: string, patch: Partial<GeneralImageCollectionItemSnapshot> = {}) => { const index = rows.findIndex(row => row.memberId === memberId); rows[index] = { ...rows[index]!, ...patch, revision: rows[index]!.revision + 1 }; return rows[index]!; };
  const store: GeneralImageCollectionStorePort = {
    captureProjectTicket: vi.fn(), withLease: async (_id, work) => work({} as never), create: vi.fn(async () => snapshot), read: vi.fn(async () => snapshot), list: vi.fn(), readPage: vi.fn(async ({ offset, limit }) => rows.slice(offset, offset + limit)),
    recordParentReceipt: vi.fn(async ({ receipt }) => { snapshot = { ...snapshot, revision: snapshot.revision + 1, parentReceipt: receipt, retainedBudget: receipt.retained }; return snapshot; }),
    reserveStage: vi.fn(async ({ memberId }) => { order.push('reserve-stage'); return change(memberId); }), stageItem: vi.fn(async ({ memberId }) => change(memberId)), reserveAttempt: vi.fn(async ({ memberId, attemptId, taskId, deadlineAt }) => change(memberId, { executionState: 'admitted', attemptId, taskId, deadlineAt })), recordRepairTrace: vi.fn(), recordItemReceipt: vi.fn(async ({ memberId }) => change(memberId)), markDispatched: vi.fn(async ({ memberId }) => change(memberId)), commitAttempt: vi.fn(), releaseStagedSource: vi.fn(), noteSourceIssue: vi.fn(async ({ memberId, reason }) => change(memberId, { reason, sourceRequired: true })),
    stop: vi.fn(async () => { snapshot = { ...snapshot, stopped: true }; return snapshot; }), quarantineInflight: vi.fn(async () => snapshot), readSource: vi.fn(), isSourceCurrent: vi.fn(), readResult: vi.fn(), isResultCurrent: vi.fn(), readCanary: vi.fn(), isCanaryCurrent: vi.fn(), saveSourceHandle: vi.fn(), readSourceHandle: vi.fn(), saveDestination: vi.fn(), readDestination: vi.fn(), issueDeliveryPermit: vi.fn(), beginWriteIntent: vi.fn(), isWriteIntentCurrent: vi.fn(), readWriteIntent: vi.fn(), verifyWritten: vi.fn(), markDeliveryUncertain: vi.fn(), recordHandoff: vi.fn(), delete: vi.fn(),
  };
  const worker: GeneralImageCollectionWorkerPort = { status: vi.fn().mockResolvedValue({ version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready', provider: 'openai', model: GENERAL_IMAGE_TEST_POLICY.routine.model, providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: null, collection: { version: 'general-image-collection-v1', ready: true } }), admitCollection: vi.fn().mockResolvedValue(parent), resumeCollection: vi.fn(), admitItem: vi.fn(), continueCollection: vi.fn(), stopCollection: vi.fn().mockResolvedValue({ ...parent, stopped: true }), settleItem: vi.fn(), retireItem: vi.fn(), propose: vi.fn(), experiment: vi.fn(), imageEdit: vi.fn(), cancel: vi.fn().mockResolvedValue(undefined) };
  const registry = { has: vi.fn((_memberId: string) => true), remove: vi.fn(), stage: vi.fn(async (_memberId: string, descriptor: { memberId: string; ordinal: number; sourceIdentity: GeneralImageCollectionImageMember['source'] }) => { order.push('stage'); return { descriptor, pngBlob: png, release: vi.fn() }; }) };
  let sequence = 0; const controller = createGeneralImageCollectionController(worker, store, registry, undefined, { createId: () => `id-${++sequence}` });
  const input = { projectId: 'project', projectTicket: {} as never, manifest, manifestDigest, names: members.map(member => ({ memberId: member.memberId, name: 'Photo' })) };
  return { controller, worker, store, registry, input, order, rows, png, parent, updateCounts: (patch: Partial<GeneralImageCollectionSnapshot['counts']>) => { snapshot = { ...snapshot, counts: { ...snapshot.counts, ...patch } }; } };
}

describe('bounded collection runtime', () => {
  beforeEach(() => { vi.mocked(runGeneralImageCollectionItem).mockReset(); vi.mocked(decodeRgba8Png).mockClear(); });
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
