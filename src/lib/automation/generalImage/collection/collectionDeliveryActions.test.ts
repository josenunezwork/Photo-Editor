import { describe, expect, it, vi } from 'vitest';
import { sha256Blob } from '@/lib/automation/core/digest';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { createCollectionDeliveryActions } from './collectionDeliveryActions';
import { isIssuedGeneralImageCollectionDeliveryObservation } from './collectionProtocol';
import type { GeneralImageCollectionDeliveryIntent, GeneralImageCollectionDeliveryObservation, GeneralImageCollectionImageMember } from './collectionTypes';
import type { GeneralImageCollectionCheckedResult, GeneralImageCollectionDestinationRecord, GeneralImageCollectionSnapshot, GeneralImageCollectionStorePort, GeneralImageCollectionWriteIntent, GeneralImageCollectionItemSnapshot } from './collectionStoreTypes';
import type { CollectionFilesystem } from './collectionFilesystem';

const id = '11111111-1111-4111-8111-111111111111';
const selection = { memberId: 'member', expectedRevision: 1 };
const control = { isCurrent: () => true };

async function fixture() {
  const png = new Blob([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1])], { type: 'image/png' });
  const digest = await sha256Blob(png);
  const member: GeneralImageCollectionImageMember = {
    kind: 'image', memberId: 'member', index: 0,
    source: { originalSha256: digest, sourcePixelDigest: digest, width: 1, height: 1, encodedBytes: png.size, decodeRevision: 'general-image-raster-decode-v1' },
    invocation: { parameters: [], referenceBindings: [] }, invocationDigest: digest,
  };
  const budget = { modelMicros: 1_000_000, imageMicros: 0, totalMicros: 1_000_000 };
  const zero = { modelMicros: 0, imageMicros: 0, totalMicros: 0 };
  const snapshot: GeneralImageCollectionSnapshot = {
    fence: { projectId: 'project', projectIncarnation: 'incarnation', collectionId: 'collection', collectionEpoch: 'epoch', forgetEpoch: null, eraseEpoch: null, generation: 1 },
    revision: 1, createdAt: 1, stopped: false, manifestDigest: digest,
    manifest: {
      schema: 'general-image-collection-v1', collectionId: 'collection', members: [member],
      method: { methodId: 'method', version: 1, contentDigest: digest, parentDigest: null,
        definition: { schema: 'general-image-method-v1', name: 'Tint', purpose: 'Tint the image', appliesWhen: 'An image is available', excludes: '', guidance: '', parameters: [], referenceSlots: [], artifact: { kind: 'python', program: 'def edit(images, context): pass' } },
        provenance: { model: 'test', route: 'repair' } },
      goal: 'Tint the image', visualRequirements: [{ id: 'tint', text: 'Visible tint' }], sharePreviews: true,
      shareImageService: false, imageService: null, serviceContextDigest: null, routingPolicy: GENERAL_IMAGE_TEST_POLICY,
      budgets: budget, canaryPolicy: { kind: 'first-eligible' },
    },
    counts: { total: 1, images: 1, unsupported: 0, duplicates: 0, unattempted: 0, active: 0, ready: 1, needsRepair: 0, unresolved: 0, awaitingDelivery: 1, written: 0, deliveryUncertain: 0, handoffRequested: 0, sourceRequired: 0 },
    parentReceipt: null, retainedBudget: zero, ledgerRevision: 1, heldBudget: zero, remainingBudget: budget,
    committedBytes: png.size, reservedBytes: 0, metadataBytes: 0,
  };
  const result: GeneralImageCollectionCheckedResult = { fence: snapshot.fence, memberId: 'member', revision: 1, png, identity: {
    collectionId: 'collection', memberId: 'member', attemptId: 'attempt', executionEpoch: 1,
    manifestDigest: digest, sourceOriginalSha256: digest, sourcePixelDigest: digest, methodContentDigest: digest,
    invocationDigest: digest, candidatePixelDigest: digest, candidatePngDigest: digest, visualRequirementsDigest: digest, reviewReceiptId: digest,
  } };
  const directory = { kind: 'directory', name: `gimpshop-collection-${id}`, isSameEntry: vi.fn(async () => true) } as unknown as FileSystemDirectoryHandle;
  let saved: GeneralImageCollectionDestinationRecord | null = { destinationId: id, directoryName: directory.name, handle: directory };
  let disk: Blob | null = null;
  const filesystem: CollectionFilesystem = {
    supported: true, pickDirectory: vi.fn(async () => directory), permission: vi.fn(async () => 'granted' as const),
    requestPermission: vi.fn(async () => 'granted' as const), hasEntry: vi.fn(async () => false), createDirectory: vi.fn(async () => directory),
    createFile: vi.fn(async () => ({} as FileSystemFileHandle)),
    readFile: vi.fn(async () => new File([disk ?? png], 'output.png')),
    openWritable: vi.fn(async () => Object.assign(new WritableStream<FileSystemWriteChunkType>(), {
      write: async (bytes: FileSystemWriteChunkType) => {
        if (!(bytes instanceof Blob)) throw new Error('fixture-expects-png-blob');
        disk = bytes;
      },
      close: async () => undefined, abort: async () => undefined,
      seek: async (_position: number) => undefined, truncate: async (_size: number) => undefined,
    }) satisfies FileSystemWritableFileStream),
  };
  const methods = {
    read: vi.fn(async () => snapshot), readPage: vi.fn(async (_input: Readonly<{ offset: number; limit: number }>): Promise<readonly GeneralImageCollectionItemSnapshot[]> => []), readDestination: vi.fn(async () => saved),
    saveDestination: vi.fn(async (_fence: unknown, record: GeneralImageCollectionDestinationRecord) => { saved = record; }),
    readResult: vi.fn(async () => result), isResultCurrent: vi.fn(async () => true),
    issueDeliveryPermit: vi.fn(async () => ({})), issueReviewedDeliveryRetryPermit: vi.fn(async () => ({})),
    beginWriteIntent: vi.fn(async (_permit: unknown, intent: GeneralImageCollectionDeliveryIntent) => ({ fence: snapshot.fence, memberId: 'member', revision: 2, intent })),
    isWriteIntentCurrent: vi.fn(async () => true), verifyWritten: vi.fn(async (_intent: GeneralImageCollectionWriteIntent, _observation: GeneralImageCollectionDeliveryObservation, _stillAuthorized: () => boolean) => undefined),
    markDeliveryUncertain: vi.fn(async () => undefined), recordHandoff: vi.fn(async () => undefined),
  };
  const store = methods as unknown as GeneralImageCollectionStorePort;
  const handoff = vi.fn();
  const actions = createCollectionDeliveryActions({ filesystem, store, handoff, randomUUID: () => id });
  const ready: GeneralImageCollectionItemSnapshot = {
    member, memberId: member.memberId, name: 'Image', revision: result.revision, executionState: 'ready', deliveryState: 'awaiting-destination',
    sourceRequired: false, attemptId: result.identity.attemptId, taskId: 'task', deadlineAt: null, result: result.identity, reason: null, deliveryIntent: null,
  };
  return { snapshot, result, ready, filesystem, methods, handoff, actions };
}

describe('collection delivery actions', () => {
  it('inspects retained directory permission without activating writes or opening pickers', async () => {
    const f = await fixture();
    expect(await f.actions.inspectDestination(f.snapshot)).toBe('granted');
    expect(await f.actions.canDeliver(f.snapshot)).toBe(false);
    expect(f.filesystem.pickDirectory).not.toHaveBeenCalled();
    expect(f.filesystem.requestPermission).not.toHaveBeenCalled();
    await expect(f.actions.deliverRetained(f.snapshot, selection, control)).rejects.toThrow('collection-delivery-destination-required');
    expect(f.methods.issueDeliveryPermit).not.toHaveBeenCalled();
  });

  it('requests renewed permission synchronously in the explicit gesture', async () => {
    const f = await fixture(); await f.actions.inspectDestination(f.snapshot);
    const pending = f.actions.renewDestination(f.snapshot);
    expect(f.filesystem.requestPermission).toHaveBeenCalledOnce();
    await pending;
    expect(await f.actions.canDeliver(f.snapshot)).toBe(true);
  });

  it('grants a fresh child through the picker synchronously and keeps handles inside data', async () => {
    const f = await fixture();
    const pending = f.actions.chooseDestination(f.snapshot);
    expect(f.filesystem.pickDirectory).toHaveBeenCalledOnce();
    const summary = await pending;
    expect(summary).toEqual({ destinationId: id, folderName: `gimpshop-collection-${id}` });
    expect(f.methods.saveDestination).toHaveBeenCalledOnce();
    expect(f.filesystem.createFile).not.toHaveBeenCalled();
    expect(await f.actions.canDeliver(f.snapshot)).toBe(true);
  });

  it('uses data-issued current intent and issued exact-byte observation for atomic release', async () => {
    const f = await fixture();
    await f.actions.inspectDestination(f.snapshot); await f.actions.renewDestination(f.snapshot);
    expect((await f.actions.deliverRetained(f.snapshot, selection, control)).status).toBe('written');
    expect(f.methods.issueDeliveryPermit).toHaveBeenCalledWith(f.result);
    expect(f.methods.isWriteIntentCurrent).toHaveBeenCalled();
    const observation = f.methods.verifyWritten.mock.calls[0]?.[1];
    expect(isIssuedGeneralImageCollectionDeliveryObservation(observation)).toBe(true);
    expect(observation).toMatchObject({ observedPngDigest: f.result.identity.candidatePngDigest, observedBytes: f.result.png.size });
  });

  it('revokes future writes while preserving completed external files', async () => {
    const f = await fixture();
    await f.actions.inspectDestination(f.snapshot); await f.actions.renewDestination(f.snapshot);
    f.actions.revoke();
    expect(await f.actions.canDeliver(f.snapshot)).toBe(false);
    await expect(f.actions.deliverRetained(f.snapshot, selection, control)).rejects.toThrow('collection-delivery-destination-required');
    expect(f.filesystem.createFile).not.toHaveBeenCalled();
  });

  it('delivers retained results after computation Stop only following a fresh destination gesture', async () => {
    const f = await fixture();
    const stopped = { ...f.snapshot, stopped: true };
    f.methods.read.mockResolvedValue(stopped);
    await f.actions.inspectDestination(stopped);
    expect(await f.actions.canDeliver(stopped)).toBe(false);
    await f.actions.renewDestination(stopped);
    expect(await f.actions.canDeliver(stopped)).toBe(true);
    expect((await f.actions.deliverRetained(stopped, selection, control)).status).toBe('written');
    expect(stopped.stopped).toBe(true);
    expect(f.methods.issueDeliveryPermit).toHaveBeenCalledWith(f.result);
  });

  it('bulk delivery skips uncertain and unfinished entries and signals each observed outcome', async () => {
    const f = await fixture();
    const ready = f.ready;
    const baseItems: GeneralImageCollectionItemSnapshot[] = [
      ready, { ...ready, deliveryState: 'write-intent' }, { ...ready, deliveryState: 'delivery-uncertain' },
      { ...ready, deliveryState: 'written' }, { ...ready, executionState: 'needs-repair' },
    ];
    const items = baseItems.map((item, index) => ({ ...item, memberId: index === 0 ? 'member' : `member-${index}`, member: { ...item.member, memberId: index === 0 ? 'member' : `member-${index}`, index } }));
    const snapshot = { ...f.snapshot, manifest: { ...f.snapshot.manifest, members: items.map(item => item.member) }, counts: { ...f.snapshot.counts, total: 5, images: 5, ready: 4, needsRepair: 1, awaitingDelivery: 1, written: 1, deliveryUncertain: 1 } };
    f.methods.readPage.mockResolvedValue(items);
    await f.actions.inspectDestination(f.snapshot); await f.actions.renewDestination(f.snapshot);
    const onProgress = vi.fn();
    expect(await f.actions.deliverAvailable(snapshot, { ...control, onProgress })).toEqual({ status: 'partial', requested: 5, eligible: 1, written: 1, uncertain: 0, skipped: 4, unvisited: 0, remaining: 0 });
    expect(f.methods.readPage).toHaveBeenCalledWith({ fence: f.snapshot.fence, offset: 0, limit: 25 });
    expect(f.methods.issueDeliveryPermit).toHaveBeenCalledOnce();
    expect(onProgress).toHaveBeenCalledOnce();
  });

  it('Stop during bulk delivery prevents remaining entries from acquiring permits', async () => {
    const f = await fixture();
    const ready = f.ready;
    const second = { ...ready, memberId: 'member-2', member: { ...ready.member, memberId: 'member-2', index: 1 } };
    const snapshot = { ...f.snapshot, manifest: { ...f.snapshot.manifest, members: [ready.member, second.member] }, counts: { ...f.snapshot.counts, total: 2, images: 2, ready: 2, awaitingDelivery: 2 } };
    f.methods.readPage.mockResolvedValue([ready, second]);
    await f.actions.inspectDestination(f.snapshot); await f.actions.renewDestination(f.snapshot);
    const onProgress = vi.fn(() => { f.actions.revoke(); });
    expect(await f.actions.deliverAvailable(snapshot, { ...control, onProgress })).toEqual({ status: 'cancelled', requested: 2, eligible: 2, written: 1, uncertain: 0, skipped: 0, unvisited: 0, remaining: 1 });
    expect(f.methods.issueDeliveryPermit).toHaveBeenCalledOnce();
    expect(await f.actions.canDeliver(f.snapshot)).toBe(false);
  });

  it('interrupts a malformed page before issuing any delivery permit', async () => {
    const f = await fixture();
    f.methods.readPage.mockResolvedValue([{ ...f.ready, memberId: 'wrong-member' }]);
    await f.actions.inspectDestination(f.snapshot); await f.actions.renewDestination(f.snapshot);
    expect(await f.actions.deliverAvailable(f.snapshot, control)).toEqual({ status: 'interrupted', requested: 1, eligible: 0, written: 0, uncertain: 0, skipped: 0, unvisited: 1, remaining: 1 });
    expect(f.methods.issueDeliveryPermit).not.toHaveBeenCalled();
    expect(f.filesystem.createFile).not.toHaveBeenCalled();
  });

  it('binds an explicitly reviewed retry to the exact displayed new filename', async () => {
    const f = await fixture();
    await f.actions.inspectDestination(f.snapshot); await f.actions.renewDestination(f.snapshot);
    const review = f.actions.prepareRetry(f.snapshot, selection, 'prior-intent');
    expect(f.methods.issueReviewedDeliveryRetryPermit).not.toHaveBeenCalled();
    expect((await f.actions.retryUncertain(f.snapshot, selection, review, control)).status).toBe('written');
    expect(f.methods.issueReviewedDeliveryRetryPermit).toHaveBeenCalledWith(f.result, 'prior-intent');
    expect(f.methods.issueDeliveryPermit).not.toHaveBeenCalled();
    expect(f.methods.beginWriteIntent.mock.calls[0]?.[1]).toMatchObject({ entryName: review.fileName });
    await expect(f.actions.retryUncertain(f.snapshot, selection, review, control)).rejects.toThrow('collection-delivery-retry-review-required');
  });

  it('refuses a cloned filename review without requesting a data retry permit', async () => {
    const f = await fixture();
    await f.actions.inspectDestination(f.snapshot); await f.actions.renewDestination(f.snapshot);
    const review = f.actions.prepareRetry(f.snapshot, selection, 'prior-intent');
    await expect(f.actions.retryUncertain(f.snapshot, selection, { ...review }, control)).rejects.toThrow('collection-delivery-retry-review-required');
    expect(f.methods.issueReviewedDeliveryRetryPermit).not.toHaveBeenCalled();
    expect(f.filesystem.createFile).not.toHaveBeenCalled();
  });

  it('uses explicit download as a handoff without claiming observed delivery', async () => {
    const f = await fixture();
    expect(await f.actions.requestDownload(f.snapshot, selection, control)).toEqual({ status: 'handoff-requested' });
    expect(f.methods.recordHandoff).toHaveBeenCalledOnce();
    expect(f.handoff).toHaveBeenCalledWith(f.result.png, `image-0001-${id}.png`);
    expect(f.methods.verifyWritten).not.toHaveBeenCalled();
    expect(f.filesystem.pickDirectory).not.toHaveBeenCalled();
  });
});
