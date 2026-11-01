import { afterEach, describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { isRecord } from '@/lib/guards';
import { collectionSourceKey, collectionSpoolKey, type ImageCollectionRows } from '@/lib/library/imageCollectionSchema';
import { createCollectionDeliveryPersistence } from './collectionDeliveryPersistence';
import { digestGeneralImageCollectionResultIdentity, issueGeneralImageCollectionDeliveryObservation } from './collectionProtocol';
import { sameCollectionFence, ZERO_COLLECTION_BUDGET, type StoredCollectionHeader, type StoredCollectionItem } from './collectionStoredRecords';
import type { CollectionStoreInternals, CollectionStoreMutation, CollectionStoreState } from './collectionStoreInternals';
import type { GeneralImageCollectionCheckedResult, GeneralImageCollectionFence } from './collectionStoreTypes';
import type { GeneralImageCollectionDeliveryIntent, GeneralImageCollectionResultIdentity } from './collectionTypes';

const hash = (value: number): string => value.toString(16).padStart(64, '0');
const initialFence: GeneralImageCollectionFence = { projectId: 'project', projectIncarnation: 'incarnation', collectionId: 'collection',
  forgetEpoch: null, eraseEpoch: null, collectionEpoch: 'epoch', generation: 1 };
const identity: GeneralImageCollectionResultIdentity = { collectionId: 'collection', memberId: 'member', attemptId: 'attempt', executionEpoch: 1,
  manifestDigest: hash(1), sourceOriginalSha256: hash(2), sourcePixelDigest: hash(3), methodContentDigest: hash(4), invocationDigest: hash(5),
  candidatePixelDigest: hash(6), candidatePngDigest: hash(7), visualRequirementsDigest: hash(8), reviewReceiptId: hash(9) };

// Native-handle branding is the only substituted browser boundary; no filesystem method is implemented or called.
class TestHandle { constructor(readonly kind: 'directory' | 'file') {} }
const directory = (): FileSystemDirectoryHandle => new TestHandle('directory') as unknown as FileSystemDirectoryHandle;
const fileHandle = (): FileSystemFileHandle => new TestHandle('file') as unknown as FileSystemFileHandle;

function fixture(stopped = false) {
  vi.stubGlobal('FileSystemHandle', TestHandle);
  const png = new Blob([new Uint8Array([1, 2, 3, 4])], { type: 'image/png' });
  const header: StoredCollectionHeader = {
    fence: initialFence, revision: 1, manifestDigest: identity.manifestDigest, createdAt: 1, stopped, parentReceipt: null,
    retainedBudget: ZERO_COLLECTION_BUDGET, ledgerRevision: 1, ownerLeaseEpoch: 'lease', metadataReservedBytes: 0, balanceRevision: 1,
    manifest: { schema: 'general-image-collection-v1', collectionId: 'collection', members: [{ memberId: 'member', index: 0, kind: 'image',
      source: { originalSha256: identity.sourceOriginalSha256, sourcePixelDigest: identity.sourcePixelDigest, width: 1, height: 1, encodedBytes: 4,
        decodeRevision: 'general-image-raster-decode-v1' }, invocation: { parameters: [], referenceBindings: [] }, invocationDigest: identity.invocationDigest }],
    method: { methodId: 'method', version: 1, contentDigest: identity.methodContentDigest, parentDigest: null,
      definition: { schema: 'general-image-method-v1', name: 'Tint', purpose: 'Tint', appliesWhen: 'A photo', excludes: '', guidance: '', parameters: [],
        referenceSlots: [], artifact: { kind: 'python', program: 'def edit(images, context): pass' } }, provenance: { model: 'test', route: 'repair' } },
    goal: 'Tint', visualRequirements: [{ id: 'visible', text: 'Visible tint' }], sharePreviews: true, shareImageService: false, imageService: null,
    serviceContextDigest: null, routingPolicy: GENERAL_IMAGE_TEST_POLICY, budgets: { modelMicros: 1000, imageMicros: 0, totalMicros: 1000 }, canaryPolicy: { kind: 'first-eligible' } },
  };
  const item: StoredCollectionItem = { memberId: 'member', name: 'original.png', revision: 1, index: 0, executionState: 'ready',
    deliveryState: 'awaiting-destination', sourceRequired: false, attemptId: 'attempt', taskId: 'task', deadlineAt: 1000, reason: null,
    deliveryIntent: null, active: false, reservedBytes: 500, metadataHoldBytes: 0, budget: ZERO_COLLECTION_BUDGET, admission: null,
    terminal: { collectionBinding: { collectionId: 'collection', manifestDigest: identity.manifestDigest, admissionId: 'admission', executionEpoch: 1,
      memberId: 'member', attemptId: 'attempt' }, ledgerId: 'ledger', ledgerRevision: 1, taskId: 'task', outcome: 'ready', dispatch: 'dispatched',
    retained: ZERO_COLLECTION_BUDGET, conclusive: true, result: identity }, attempts: [], deliveryHistory: [], leaseEpoch: null,
    sourcePngDigest: hash(10), previewPngDigest: hash(11), overlayPngDigest: hash(12) };
  let state: CollectionStoreState = { header, items: [item], rows: { headers: [], items: [], sources: [], spool: [{
    id: collectionSpoolKey('project', 'collection', 'member'), storageVersion: 1, sourcePng: png, resultPng: png, previewPng: png, overlayPng: png }] } };
  let beforeMutation: (() => void) | null = null;
  let beforeCurrent: (() => void) | null = null;
  const issuedResults = new WeakSet<GeneralImageCollectionCheckedResult>();
  const assertFence = (fence: GeneralImageCollectionFence) => {
    if (!sameCollectionFence(fence, state.header.fence)) throw new Error('collection-stale');
  };
  const upsert = (rows: readonly unknown[], values: readonly unknown[]): readonly unknown[] => [
    ...rows.filter(row => !values.some(value => isRecord(row) && isRecord(value) && row.id === value.id)), ...values,
  ];
  const ports: CollectionStoreInternals = {
    async load(fence) { assertFence(fence); return state; },
    async isCurrent(fence, memberId, revision) {
      beforeCurrent?.(); beforeCurrent = null;
      return sameCollectionFence(fence, state.header.fence) && state.items.some(value => value.memberId === memberId && value.revision === revision);
    },
    async mutate<T>(fence: GeneralImageCollectionFence, work: (value: CollectionStoreState) => CollectionStoreMutation<T>): Promise<T> {
      beforeMutation?.(); beforeMutation = null;
      assertFence(fence);
      const plan = work(state);
      const rows: ImageCollectionRows = { ...state.rows, sources: upsert(state.rows.sources, plan.sources ?? []).filter(value => !isRecord(value) || !plan.deleteSources?.includes(String(value.id))),
        spool: upsert(state.rows.spool, plan.spool ?? []).filter(value => !isRecord(value) || !plan.deleteSpool?.includes(String(value.id))) };
      state = { header: { ...(plan.header ?? state.header), revision: state.header.revision + 1 }, items: plan.items ?? state.items, rows };
      return plan.result(state);
    },
  };
  const store = createCollectionDeliveryPersistence(ports, { isIssuedResult: result => issuedResults.has(result) });
  const currentResult = (): GeneralImageCollectionCheckedResult => {
    const result = Object.freeze({ fence: state.header.fence, memberId: 'member', revision: state.items[0]!.revision, identity, png });
    issuedResults.add(result);
    return result;
  };
  return { store, currentResult, state: () => state,
    beforeMutation(work: () => void) { beforeMutation = work; },
    beforeCurrent(work: () => void) { beforeCurrent = work; },
    change(work: (value: CollectionStoreState) => CollectionStoreState) { state = work(state); },
    async destination() { await store.saveDestination(state.header.fence, { destinationId: 'destination', directoryName: 'job-folder', handle: directory() }); },
    async intent(intentId = 'intent', entryName = 'member.png'): Promise<GeneralImageCollectionDeliveryIntent> {
      return { collectionId: 'collection', memberId: 'member', attemptId: 'attempt', resultDigest: await digestGeneralImageCollectionResultIdentity(identity),
        destinationId: 'destination', directoryName: 'job-folder', entryName, candidatePngDigest: identity.candidatePngDigest, pngBytes: png.size, intentId };
    },
  };
}

afterEach(() => { vi.unstubAllGlobals(); });

describe('collection delivery persistence', () => {
  it('requires issued current results and consumes the permit before concurrent begin calls', async () => {
    const f = fixture(); await f.destination();
    const result = f.currentResult();
    expect(await f.store.issueDeliveryPermit({ ...result })).toBeNull();
    const permit = (await f.store.issueDeliveryPermit(result))!;
    const intent = await f.intent();
    const first = f.store.beginWriteIntent(permit, intent, () => true);
    await expect(f.store.beginWriteIntent(permit, intent, () => true)).rejects.toThrow('collection-delivery-permit-refused');
    const token = await first;
    expect(await f.store.isWriteIntentCurrent(token)).toBe(true);
    expect(await f.store.isWriteIntentCurrent({ ...token })).toBe(false);
    expect(f.state().items[0]?.metadataHoldBytes).toBe(4096);
    expect(f.state().rows.spool).toHaveLength(1);
  });

  it('checks authorization again inside intent mutation and consumes refused permits', async () => {
    const f = fixture(); await f.destination();
    const permit = (await f.store.issueDeliveryPermit(f.currentResult()))!;
    let live = true;
    f.beforeMutation(() => { live = false; });
    await expect(f.store.beginWriteIntent(permit, await f.intent(), () => live)).rejects.toThrow('collection-delivery-stopped');
    expect(f.state().items[0]?.deliveryState).toBe('awaiting-destination');
    await expect(f.store.beginWriteIntent(permit, await f.intent(), () => true)).rejects.toThrow('collection-delivery-permit-refused');
  });

  it('rejects result, destination, PNG size and original-result digest substitution', async () => {
    const f = fixture(); await f.destination();
    const intent = await f.intent();
    for (const patch of [{ memberId: 'other' }, { attemptId: 'other' }, { resultDigest: hash(99) }, { candidatePngDigest: hash(99) },
      { pngBytes: 3 }, { destinationId: 'other' }, { directoryName: 'other-folder' }, { entryName: '../original.png' }]) {
      const permit = (await f.store.issueDeliveryPermit(f.currentResult()))!;
      await expect(f.store.beginWriteIntent(permit, { ...intent, ...patch }, () => true)).rejects.toThrow();
    }
    expect(f.state().items[0]?.deliveryState).toBe('awaiting-destination');
  });

  it('retains all pixels for uncertainty and requires a new reviewed name and intent for retry', async () => {
    const f = fixture(); await f.destination();
    const permit = (await f.store.issueDeliveryPermit(f.currentResult()))!;
    const first = await f.store.beginWriteIntent(permit, await f.intent(), () => true);
    await f.store.markDeliveryUncertain(first, 'uncertain');
    expect(f.state().rows.spool).toHaveLength(1);
    expect(f.state().items[0]?.metadataHoldBytes).toBe(0);
    expect(await f.store.issueDeliveryPermit(f.currentResult())).toBeNull();
    expect(await f.store.issueReviewedDeliveryRetryPermit(f.currentResult(), 'wrong-intent')).toBeNull();
    const sameName = (await f.store.issueReviewedDeliveryRetryPermit(f.currentResult(), 'intent'))!;
    await expect(f.store.beginWriteIntent(sameName, await f.intent('retry'), () => true)).rejects.toThrow('collection-delivery-invalid-intent');
    const sameId = (await f.store.issueReviewedDeliveryRetryPermit(f.currentResult(), 'intent'))!;
    await expect(f.store.beginWriteIntent(sameId, await f.intent('intent', 'retry.png'), () => true)).rejects.toThrow('collection-delivery-invalid-intent');
    const retry = (await f.store.issueReviewedDeliveryRetryPermit(f.currentResult(), 'intent'))!;
    await f.store.beginWriteIntent(retry, await f.intent('retry', 'retry.png'), () => true);
    expect(f.state().items[0]?.deliveryHistory.map(value => value.intentId)).toEqual(['intent']);
    expect(f.state().rows.spool).toHaveLength(1);
  });

  it('releases the complete spool only after original issued exact write observation', async () => {
    const f = fixture(); await f.destination();
    const token = await f.store.beginWriteIntent((await f.store.issueDeliveryPermit(f.currentResult()))!, await f.intent(), () => true);
    const raw = { intent: token.intent, observedPngDigest: token.intent.candidatePngDigest, observedBytes: token.intent.pngBytes };
    await expect(f.store.verifyWritten(token, raw, () => true)).rejects.toThrow('collection-delivery-observation-invalid');
    const proof = issueGeneralImageCollectionDeliveryObservation(raw)!;
    await expect(f.store.verifyWritten(token, JSON.parse(JSON.stringify(proof)) as typeof proof, () => true)).rejects.toThrow('collection-delivery-observation-invalid');
    let live = true;
    f.beforeMutation(() => { live = false; });
    await expect(f.store.verifyWritten(token, proof, () => live)).rejects.toThrow('collection-delivery-stopped');
    expect(f.state().rows.spool).toHaveLength(1);
    await f.store.verifyWritten(token, proof, () => true);
    expect(f.state().rows.spool).toHaveLength(0);
    expect(f.state().items[0]).toMatchObject({ deliveryState: 'written', reservedBytes: 0, metadataHoldBytes: 0, sourcePngDigest: null,
      previewPngDigest: null, overlayPngDigest: null });
    expect(f.state().items[0]?.terminal?.result).toEqual(identity);
    expect(await f.store.isWriteIntentCurrent(token)).toBe(false);
  });

  it('revokes old generation writes and issues read-only reconciliation under fresh stopped fence', async () => {
    const f = fixture(); await f.destination();
    const old = await f.store.beginWriteIntent((await f.store.issueDeliveryPermit(f.currentResult()))!, await f.intent(), () => true);
    f.change(state => ({ ...state, header: { ...state.header, stopped: true, fence: { ...state.header.fence, generation: 2 } } }));
    expect(await f.store.isWriteIntentCurrent(old)).toBe(false);
    const current = (await f.store.readWriteIntent(f.state().header.fence, 'member'))!;
    expect(current.fence.generation).toBe(2);
    expect(current.intent).toEqual(old.intent);
    expect(await f.store.isWriteIntentCurrent(current)).toBe(true);
    const proof = issueGeneralImageCollectionDeliveryObservation({ intent: current.intent, observedPngDigest: current.intent.candidatePngDigest,
      observedBytes: current.intent.pngBytes })!;
    await expect(f.store.verifyWritten(old, proof, () => true)).rejects.toThrow();
    await f.store.verifyWritten(current, proof, () => true);
    expect(f.state().header.stopped).toBe(true);
    expect(f.state().rows.spool).toHaveLength(0);
  });

  it('allows explicit delivery-only actions while compute remains stopped and retains download bytes', async () => {
    const f = fixture(true); await f.destination();
    const permit = (await f.store.issueDeliveryPermit(f.currentResult()))!;
    await f.store.recordHandoff(permit, () => true);
    expect(f.state().items[0]?.deliveryState).toBe('handoff-requested');
    expect(f.state().rows.spool).toHaveLength(1);
    expect(f.state().header.stopped).toBe(true);
    expect(await f.store.issueDeliveryPermit(f.currentResult())).not.toBeNull();
    await expect(f.store.recordHandoff(permit, () => true)).rejects.toThrow('collection-delivery-permit-refused');
  });

  it('checks current revisions and lifecycle inside mutation before releasing pixels', async () => {
    const f = fixture(); await f.destination();
    const token = await f.store.beginWriteIntent((await f.store.issueDeliveryPermit(f.currentResult()))!, await f.intent(), () => true);
    const proof = issueGeneralImageCollectionDeliveryObservation({ intent: token.intent, observedPngDigest: token.intent.candidatePngDigest,
      observedBytes: token.intent.pngBytes })!;
    f.beforeMutation(() => { f.change(state => ({ ...state, header: { ...state.header, fence: { ...state.header.fence, forgetEpoch: 'forgotten' } } })); });
    await expect(f.store.verifyWritten(token, proof, () => true)).rejects.toThrow('collection-stale');
    expect(f.state().rows.spool).toHaveLength(1);
  });

  it('stores only opaque local source/destination handles and preserves unsettled destination recovery', async () => {
    const f = fixture(); await f.destination();
    await expect(f.store.saveDestination(initialFence, { destinationId: 'fake', directoryName: 'fake', handle: { kind: 'directory' } as FileSystemDirectoryHandle })).rejects.toThrow('collection-delivery-destination-invalid');
    const handle = fileHandle();
    await f.store.saveSourceHandle({ fence: initialFence, memberId: 'member', expectedRevision: 1, handle, stillAuthorized: () => true });
    expect(await f.store.readSourceHandle(initialFence, 'member')).toBe(handle);
    expect(f.state().items[0]?.revision).toBe(2);
    expect(f.state().rows.sources.some(value => isRecord(value) && value.id === collectionSourceKey('project', 'collection', 'member'))).toBe(true);
    const token = await f.store.beginWriteIntent((await f.store.issueDeliveryPermit(f.currentResult()))!, await f.intent(), () => true);
    await f.store.markDeliveryUncertain(token, 'uncertain');
    await expect(f.store.saveDestination(initialFence, { destinationId: 'new', directoryName: 'new-folder', handle: directory() })).rejects.toThrow('collection-delivery-destination-in-use');
    expect((await f.store.readDestination(initialFence))?.destinationId).toBe('destination');
  });

  it('captures source-handle identity, revision, predicate and fence before delayed mutation', async () => {
    const f = fixture();
    const handle = fileHandle();
    const input = { fence: { ...initialFence }, memberId: 'member', expectedRevision: 1, handle, stillAuthorized: () => true };
    f.beforeMutation(() => {
      input.fence.projectId = 'substituted-project'; input.fence.collectionId = 'substituted-collection'; input.fence.generation = 99;
      input.memberId = 'substituted-member'; input.expectedRevision = 99; input.handle = fileHandle(); input.stillAuthorized = () => false;
    });
    await f.store.saveSourceHandle(input);
    expect(await f.store.readSourceHandle(initialFence, 'member')).toBe(handle);
    expect(f.state().rows.sources).toHaveLength(1);
    expect(f.state().rows.sources[0]).toMatchObject({ id: collectionSourceKey('project', 'collection', 'member'),
      data: { kind: 'source', generation: 1, memberId: 'member' } });
    expect(f.state().items[0]?.revision).toBe(2);
  });

  it('captures destination fields and derives its stored key and generation from the transaction', async () => {
    const f = fixture();
    const fence = { ...initialFence };
    const handle = directory();
    const destination = { destinationId: 'destination', directoryName: 'job-folder', handle };
    f.beforeMutation(() => {
      fence.projectId = 'substituted-project'; fence.collectionId = 'substituted-collection'; fence.generation = 99;
      destination.destinationId = 'substituted-destination'; destination.directoryName = 'substituted-folder'; destination.handle = directory();
    });
    await f.store.saveDestination(fence, destination);
    expect(await f.store.readDestination(initialFence)).toEqual({ destinationId: 'destination', directoryName: 'job-folder', handle });
    expect(f.state().rows.sources).toHaveLength(1);
    expect(f.state().rows.sources[0]).toMatchObject({ id: collectionSourceKey('project', 'collection', '$destination'),
      data: { kind: 'destination', generation: 1, destinationId: 'destination', directoryName: 'job-folder' } });
  });

  it('refuses an empty uncertainty reason before opening a transaction or consuming the intent', async () => {
    const f = fixture(); await f.destination();
    const token = await f.store.beginWriteIntent((await f.store.issueDeliveryPermit(f.currentResult()))!, await f.intent(), () => true);
    let mutated = false;
    f.beforeMutation(() => { mutated = true; });
    for (const reason of ['', '   ', `${' '.repeat(240)}unrecordable`]) {
      await expect(f.store.markDeliveryUncertain(token, reason)).rejects.toThrow('collection-delivery-reason-invalid');
    }
    expect(mutated).toBe(false);
    expect(f.state().items[0]?.deliveryState).toBe('write-intent');
    expect(await f.store.isWriteIntentCurrent(token)).toBe(true);
    await f.store.markDeliveryUncertain(token, 'interrupted');
    expect(mutated).toBe(true);
    expect(f.state().items[0]).toMatchObject({ deliveryState: 'delivery-uncertain', reason: 'interrupted' });
  });

  it('snapshots handle-read fences and rechecks source revision after the asynchronous read', async () => {
    const f = fixture(); await f.destination();
    const handle = fileHandle();
    await f.store.saveSourceHandle({ fence: initialFence, memberId: 'member', expectedRevision: 1, handle, stillAuthorized: () => true });
    const sourceFence = { ...initialFence };
    const source = f.store.readSourceHandle(sourceFence, 'member');
    sourceFence.projectId = 'substituted-project'; sourceFence.generation = 99;
    expect(await source).toBe(handle);
    const destinationFence = { ...initialFence };
    const destination = f.store.readDestination(destinationFence);
    destinationFence.projectId = 'substituted-project'; destinationFence.generation = 99;
    expect((await destination)?.destinationId).toBe('destination');
    f.beforeCurrent(() => { f.change(state => ({ ...state, items: state.items.map(item => ({ ...item, revision: item.revision + 1 })) })); });
    await expect(f.store.readSourceHandle(initialFence, 'member')).rejects.toThrow('collection-source-handle-stale');
  });

  it('uses the captured reconciliation fence through hashing and refuses a changed item revision', async () => {
    const f = fixture(); await f.destination();
    const original = await f.store.beginWriteIntent((await f.store.issueDeliveryPermit(f.currentResult()))!, await f.intent(), () => true);
    const requestedFence = { ...initialFence };
    const recovery = f.store.readWriteIntent(requestedFence, 'member');
    requestedFence.projectId = 'substituted-project'; requestedFence.generation = 99;
    const token = (await recovery)!;
    expect(token.fence).toEqual(initialFence);
    expect(token.intent).toEqual(original.intent);
    expect(await f.store.isWriteIntentCurrent(token)).toBe(true);
    f.beforeCurrent(() => { f.change(state => ({ ...state, items: state.items.map(item => ({ ...item, revision: item.revision + 1 })) })); });
    expect(await f.store.readWriteIntent(initialFence, 'member')).toBeNull();
  });
});
