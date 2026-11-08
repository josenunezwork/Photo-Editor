import { describe, expect, it, vi } from 'vitest';
import { digestGeneralImageCollectionResultIdentity } from './collectionReceiptProtocol';
import { sha256Blob } from '@/lib/automation/core/digest';
import { createCollectionDelivery, type CollectionDeliveryIntent, type CollectionDeliveryStore, type CollectionVerifiedDeliveryResult } from './collectionDelivery';
import { type CollectionDestinationRecord, type CollectionFilesystem, planCollectionOutputEntry } from './collectionFilesystem';

const id = '11111111-1111-4111-8111-111111111111';
const binding = { projectId: 'project', projectIncarnation: 'incarnation', collectionId: 'collection', generation: 1 };
const destination: CollectionDestinationRecord = {
  binding, destinationId: id, folderName: `gimpshop-collection-${id}`,
  directory: { kind: 'directory', name: `gimpshop-collection-${id}` } as FileSystemDirectoryHandle,
};
const entry = planCollectionOutputEntry(id, 1, () => id);

async function fixture() {
  const events: string[] = [];
  const permit = {};
  const png = new Blob([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1])], { type: 'image/png' });
  const digest = await sha256Blob(png);
  const result: CollectionVerifiedDeliveryResult = { binding, identity: {
    collectionId: binding.collectionId, memberId: 'member', attemptId: 'attempt', executionEpoch: 1,
    manifestDigest: digest, sourceOriginalSha256: digest, sourcePixelDigest: digest, methodContentDigest: digest,
    invocationDigest: digest, candidatePixelDigest: digest, candidatePngDigest: digest,
    visualRequirementsDigest: digest, reviewReceiptId: digest,
  }, png };
  const intent: CollectionDeliveryIntent = { collectionId: binding.collectionId, memberId: 'member', attemptId: 'attempt', resultDigest: await digestGeneralImageCollectionResultIdentity(result.identity), intentId: 'intent', destinationId: id, directoryName: destination.folderName, entryName: entry.fileName, candidatePngDigest: digest, pngBytes: png.size };
  let stopped = false;
  let existing = false;
  let disk: Blob | undefined;
  let staged: Blob | undefined;
  const stream = Object.assign(new WritableStream<FileSystemWriteChunkType>(), {
    write: vi.fn(async (data: FileSystemWriteChunkType) => {
      if (!(data instanceof Blob)) throw new Error('fixture-expects-png-blob');
      events.push('write'); staged = data;
    }),
    close: vi.fn(async () => { events.push('close'); disk = staged; }),
    abort: vi.fn(async () => { events.push('abort'); }),
    seek: vi.fn(async (_position: number) => undefined),
    truncate: vi.fn(async (_size: number) => undefined),
  }) satisfies FileSystemWritableFileStream;
  const filesystem: CollectionFilesystem = {
    supported: true,
    pickDirectory: vi.fn(async () => destination.directory),
    permission: vi.fn(async () => 'granted' as const),
    requestPermission: vi.fn(async () => 'granted' as const),
    hasEntry: vi.fn(async () => existing),
    createDirectory: vi.fn(async () => destination.directory),
    createFile: vi.fn(async () => { events.push('create'); existing = true; return {} as FileSystemFileHandle; }),
    readFile: vi.fn(async () => {
      events.push('read');
      if (!disk) throw new DOMException('missing', 'NotFoundError');
      return new File([disk], entry.fileName);
    }),
    openWritable: vi.fn(async () => { events.push('open'); return stream; }),
  };
  const store: CollectionDeliveryStore<object> = {
    readVerifiedResult: vi.fn(async () => result),
    assertCurrent: vi.fn(async () => { if (stopped) throw new Error('stopped'); }),
    beginIntent: vi.fn(async () => { events.push('intent'); return intent; }),
    readIntent: vi.fn(async () => intent),
    commitObservedWrite: vi.fn(async () => { events.push('commit-and-release'); }),
    markUncertain: vi.fn(async () => { events.push('uncertain'); }),
    recordHandoffRequested: vi.fn(async () => { events.push('handoff'); }),
  };
  return { events, permit, result, intent, filesystem, store, stream, stop: () => { stopped = true; }, setExisting: () => { existing = true; }, setDisk: (blob: Blob) => { disk = blob; } };
}

describe('checked collection delivery', () => {
  it('persists intent before opening and rereads exact bytes before atomic release', async () => {
    const f = await fixture();
    const outcome = await createCollectionDelivery(f.filesystem, f.store).write(f.permit, destination, entry);
    expect(outcome.status).toBe('written');
    expect(f.events).toEqual(['intent', 'create', 'open', 'write', 'close', 'read', 'commit-and-release']);
    expect(f.store.commitObservedWrite).toHaveBeenCalledWith(f.permit, f.intent, f.result.identity.candidatePngDigest);
  });

  it('refuses an existing entry without opening a stream or issuing intent', async () => {
    const f = await fixture(); f.setExisting();
    await expect(createCollectionDelivery(f.filesystem, f.store).write(f.permit, destination, entry)).rejects.toThrow('collection-output-exists');
    expect(f.store.beginIntent).not.toHaveBeenCalled();
    expect(f.filesystem.openWritable).not.toHaveBeenCalled();
  });

  it('aborts when Stop arrives after bytes are staged and before close', async () => {
    const f = await fixture();
    f.stream.write.mockImplementation(async () => { f.stop(); });
    const outcome = await createCollectionDelivery(f.filesystem, f.store).write(f.permit, destination, entry);
    expect(outcome.status).toBe('delivery-uncertain');
    expect(f.stream.abort).toHaveBeenCalled();
    expect(f.stream.close).not.toHaveBeenCalled();
    expect(f.store.commitObservedWrite).not.toHaveBeenCalled();
  });

  it('keeps a closed mismatched file uncertain without release or deletion', async () => {
    const f = await fixture();
    f.filesystem.readFile = vi.fn(async () => new File(['partial'], entry.fileName));
    const outcome = await createCollectionDelivery(f.filesystem, f.store).write(f.permit, destination, entry);
    expect(outcome).toMatchObject({ status: 'delivery-uncertain', reason: 'mismatched' });
    expect(f.store.commitObservedWrite).not.toHaveBeenCalled();
  });

  it('reconciles a crash after close against the same durable entry without rewriting', async () => {
    const f = await fixture(); f.setDisk(f.result.png);
    const outcome = await createCollectionDelivery(f.filesystem, f.store).reconcile(f.permit, destination, f.intent.intentId);
    expect(outcome.status).toBe('written');
    expect(f.filesystem.readFile).toHaveBeenCalledWith(destination.directory, f.intent.entryName);
    expect(f.filesystem.createFile).not.toHaveBeenCalled();
    expect(f.filesystem.openWritable).not.toHaveBeenCalled();
    expect(f.store.beginIntent).not.toHaveBeenCalled();
  });

  it('allows a fresh reconciliation permit to observe an older destination generation', async () => {
    const f = await fixture(); f.setDisk(f.result.png);
    f.store.readVerifiedResult = vi.fn(async () => ({ ...f.result, binding: { ...binding, generation: 2 } }));
    const outcome = await createCollectionDelivery(f.filesystem, f.store).reconcile(f.permit, destination, f.intent.intentId);
    expect(outcome.status).toBe('written');
    expect(f.filesystem.createFile).not.toHaveBeenCalled();
  });

  it('does not recreate a missing interrupted entry', async () => {
    const f = await fixture();
    const outcome = await createCollectionDelivery(f.filesystem, f.store).reconcile(f.permit, destination, f.intent.intentId);
    expect(outcome).toMatchObject({ status: 'delivery-uncertain', reason: 'missing' });
    expect(f.filesystem.createFile).not.toHaveBeenCalled();
    expect(f.store.commitObservedWrite).not.toHaveBeenCalled();
  });

  it('rejects a substituted result digest before any destination mutation', async () => {
    const f = await fixture();
    f.store.readVerifiedResult = vi.fn(async () => ({ ...f.result, identity: { ...f.result.identity, candidatePngDigest: '0'.repeat(64) } }));
    await expect(createCollectionDelivery(f.filesystem, f.store).write(f.permit, destination, entry)).rejects.toThrow('collection-delivery-digest-mismatch');
    expect(f.store.beginIntent).not.toHaveBeenCalled();
    expect(f.filesystem.createFile).not.toHaveBeenCalled();
  });

  it.each(['sourceOriginalSha256', 'methodContentDigest', 'reviewReceiptId'] as const)('rejects reconciliation when %s changes despite identical PNG bytes', async field => {
    const f = await fixture(); f.setDisk(f.result.png);
    f.store.readVerifiedResult = vi.fn(async () => ({ ...f.result, identity: { ...f.result.identity, [field]: 'f'.repeat(64) } }));
    await expect(createCollectionDelivery(f.filesystem, f.store).reconcile(f.permit, destination, f.intent.intentId)).rejects.toThrow('collection-delivery-intent-mismatch');
    expect(f.store.commitObservedWrite).not.toHaveBeenCalled();
    expect(f.filesystem.createFile).not.toHaveBeenCalled();
  });

  it('refuses cross-generation destinations', async () => {
    const f = await fixture();
    await expect(createCollectionDelivery(f.filesystem, f.store).write(f.permit, { ...destination, binding: { ...binding, generation: 2 } }, entry)).rejects.toThrow('collection-destination-binding-mismatch');
    expect(f.filesystem.createFile).not.toHaveBeenCalled();
  });

  it('keeps a closed file recorded as uncertain when the commit fence is revoked', async () => {
    const f = await fixture();
    f.stream.close.mockImplementation(async () => { f.setDisk(f.result.png); f.stop(); });
    const outcome = await createCollectionDelivery(f.filesystem, f.store).write(f.permit, destination, entry);
    expect(outcome).toMatchObject({ status: 'delivery-uncertain', reason: 'stale-or-stopped' });
    expect(f.stream.close).toHaveBeenCalledOnce();
    expect(f.store.commitObservedWrite).not.toHaveBeenCalled();
    expect(f.filesystem.createFile).toHaveBeenCalledOnce();
  });

  it('persists uncertainty after close failure and never retries automatically', async () => {
    const f = await fixture();
    f.stream.close.mockRejectedValue(new Error('interrupted'));
    const outcome = await createCollectionDelivery(f.filesystem, f.store).write(f.permit, destination, entry);
    expect(outcome.status).toBe('delivery-uncertain');
    expect(f.filesystem.openWritable).toHaveBeenCalledOnce();
    expect(f.store.markUncertain).toHaveBeenCalledWith(f.permit, f.intent, 'interrupted');
    expect(f.store.commitObservedWrite).not.toHaveBeenCalled();
  });

  it('checks Stop again after the permission query yields', async () => {
    const f = await fixture();
    f.filesystem.permission = vi.fn(async () => { f.stop(); return 'granted' as const; });
    await expect(createCollectionDelivery(f.filesystem, f.store).write(f.permit, destination, entry)).rejects.toThrow('stopped');
    expect(f.store.beginIntent).not.toHaveBeenCalled();
    expect(f.filesystem.createFile).not.toHaveBeenCalled();
  });

  it('rejects an intent substituted from another member', async () => {
    const f = await fixture();
    f.store.beginIntent = vi.fn(async () => ({ ...f.intent, memberId: 'another-member' }));
    await expect(createCollectionDelivery(f.filesystem, f.store).write(f.permit, destination, entry)).rejects.toThrow('collection-delivery-intent-mismatch');
    expect(f.filesystem.createFile).not.toHaveBeenCalled();
  });

  it('refuses racing appearance between intent and create without truncating that entry', async () => {
    const f = await fixture();
    f.filesystem.hasEntry = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    const outcome = await createCollectionDelivery(f.filesystem, f.store).write(f.permit, destination, entry);
    expect(outcome.status).toBe('delivery-uncertain');
    expect(f.filesystem.createFile).not.toHaveBeenCalled();
    expect(f.filesystem.openWritable).not.toHaveBeenCalled();
  });

  it('records explicit bounded download as handoff without delivery proof or pixel release', async () => {
    const f = await fixture(); const handoff = vi.fn();
    expect(await createCollectionDelivery(f.filesystem, f.store).requestDownload(f.permit, handoff)).toEqual({ status: 'handoff-requested' });
    expect(handoff).toHaveBeenCalledWith(f.result.png);
    expect(f.store.recordHandoffRequested).toHaveBeenCalled();
    expect(f.store.commitObservedWrite).not.toHaveBeenCalled();
    expect(f.filesystem.pickDirectory).not.toHaveBeenCalled();
  });
});
