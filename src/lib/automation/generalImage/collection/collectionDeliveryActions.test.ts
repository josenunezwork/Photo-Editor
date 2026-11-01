import { describe, expect, it, vi } from 'vitest';
import { sha256Blob } from '@/lib/automation/core/digest';
import { createCollectionDeliveryActions } from './collectionDeliveryActions';
import { isIssuedGeneralImageCollectionDeliveryObservation } from './collectionProtocol';
import type { GeneralImageCollectionDeliveryIntent, GeneralImageCollectionDeliveryObservation } from './collectionTypes';
import type { GeneralImageCollectionCheckedResult, GeneralImageCollectionDestinationRecord, GeneralImageCollectionSnapshot, GeneralImageCollectionStorePort, GeneralImageCollectionWriteIntent } from './collectionStoreTypes';
import type { CollectionFilesystem } from './collectionFilesystem';

const id = '11111111-1111-4111-8111-111111111111';
const selection = { memberId: 'member', expectedRevision: 1 };
const control = { isCurrent: () => true };

async function fixture() {
  const snapshot = {
    fence: { projectId: 'project', projectIncarnation: 'incarnation', collectionId: 'collection', collectionEpoch: 'epoch', forgetEpoch: null, eraseEpoch: null, generation: 1 },
    stopped: false, manifest: { members: [{ kind: 'image', memberId: 'member', index: 0 }] },
  } as unknown as GeneralImageCollectionSnapshot;
  const png = new Blob([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1])], { type: 'image/png' });
  const digest = await sha256Blob(png);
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
    openWritable: vi.fn(async () => ({ write: async (bytes: Blob) => { disk = bytes; }, close: async () => undefined, abort: async () => undefined } as FileSystemWritableFileStream)),
  };
  const methods = {
    read: vi.fn(async () => snapshot), readDestination: vi.fn(async () => saved),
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
  return { snapshot, result, filesystem, methods, handoff, actions };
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
