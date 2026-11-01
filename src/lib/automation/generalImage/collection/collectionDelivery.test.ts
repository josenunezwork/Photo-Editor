import { describe, expect, it, vi } from 'vitest';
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
  const result: CollectionVerifiedDeliveryResult = { binding, memberId: 'member', candidateId: 'candidate', reviewId: 'review', pngDigest: await sha256Blob(png), png };
  const intent: CollectionDeliveryIntent = { intentId: 'intent', destinationId: id, folderName: destination.folderName, fileName: entry.fileName, pngDigest: result.pngDigest, byteLength: png.size };
  let stopped = false;
  let existing = false;
  let disk: Blob | undefined;
  let staged: Blob | undefined;
  const stream = {
    write: vi.fn(async (data: Blob) => { events.push('write'); staged = data; }),
    close: vi.fn(async () => { events.push('close'); disk = staged; }),
    abort: vi.fn(async () => { events.push('abort'); }),
  };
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
    openWritable: vi.fn(async () => { events.push('open'); return stream as FileSystemWritableFileStream; }),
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
    expect(f.store.commitObservedWrite).toHaveBeenCalledWith(f.permit, f.intent, f.result.pngDigest);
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
    expect(f.filesystem.readFile).toHaveBeenCalledWith(destination.directory, f.intent.fileName);
    expect(f.filesystem.createFile).not.toHaveBeenCalled();
    expect(f.filesystem.openWritable).not.toHaveBeenCalled();
    expect(f.store.beginIntent).not.toHaveBeenCalled();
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
    f.store.readVerifiedResult = vi.fn(async () => ({ ...f.result, pngDigest: '0'.repeat(64) }));
    await expect(createCollectionDelivery(f.filesystem, f.store).write(f.permit, destination, entry)).rejects.toThrow('collection-delivery-digest-mismatch');
    expect(f.store.beginIntent).not.toHaveBeenCalled();
    expect(f.filesystem.createFile).not.toHaveBeenCalled();
  });

  it('refuses cross-generation destinations', async () => {
    const f = await fixture();
    await expect(createCollectionDelivery(f.filesystem, f.store).write(f.permit, { ...destination, binding: { ...binding, generation: 2 } }, entry)).rejects.toThrow('collection-destination-binding-mismatch');
    expect(f.filesystem.createFile).not.toHaveBeenCalled();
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
