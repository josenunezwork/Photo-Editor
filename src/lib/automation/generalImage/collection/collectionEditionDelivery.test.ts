import { describe, expect, it, vi } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { sha256Blob } from '@/lib/automation/core/digest';
import { digestGeneralImagePixelBytes } from '@/lib/automation/generalImage/pixelDigest';
import { createCollectionEditionDelivery } from './collectionEditionDelivery';
import type { CollectionEdition, CollectionEditionDestination, CollectionEditionStore, CollectionEditionWrite } from './collectionEditionTypes';
import type { CollectionFilesystem } from './collectionFilesystem';

async function fixture(abortMode: 'missing' | 'rejecting' | 'working' = 'working') {
  const bytes = new Uint8Array([91, 23, 177, 0, 111, 37, 219, 1]);
  const encoded = encodeRgba8Png({ width: 2, height: 1, data: bytes });
  const png = new Blob([encoded], { type: 'image/png' });
  const artifact = { identity: { artifactId: 'artifact', width: 2, height: 1, pngBytes: png.size, pngDigest: await sha256Blob(png), pixelDigest: await digestGeneralImagePixelBytes(bytes) }, origin: { kind: 'collection-result' as const, resultDigest: 'a'.repeat(64), deliveryIntentId: null } };
  const edition: CollectionEdition = { schema: 'collection-edition-v1', editionId: 'edition', fence: { projectId: 'project', projectIncarnation: 'incarnation', collectionId: 'collection', collectionEpoch: 'epoch', forgetEpoch: null, eraseEpoch: null, generation: 1 }, manifestDigest: 'a'.repeat(64), revision: 1, parentEditionDigest: null, state: 'frozen', contentDigest: 'b'.repeat(64), slots: [{ memberId: 'member', groupId: null, label: 'Image', sourceDigest: null, artifact, reviews: [], selectionReason: 'Selected' }] };
  let sourceCurrent = true, disk: Blob | null = null, readCorrupt = false;
  const events: string[] = [];
  const stream = Object.assign(new WritableStream(), {
    write: vi.fn(async (value: FileSystemWriteChunkType) => {
      if (!(value instanceof Blob)) throw new Error('expected-blob');
      disk = value; events.push('write');
    }),
    close: vi.fn(async () => { events.push('close'); }),
    seek: vi.fn(async () => undefined), truncate: vi.fn(async () => undefined),
    abort: vi.fn(async function (this: FileSystemWritableFileStream) {
      expect(this).toBe(stream); events.push('abort');
      if (abortMode === 'rejecting') throw new Error('abort-refused');
    }),
  });
  if (abortMode === 'missing') Object.defineProperty(stream, 'abort', { value: undefined });
  const file: FileSystemFileHandle = { kind: 'file', name: 'output.png', isSameEntry: async other => other === file, getFile: async () => new File([disk ?? png], 'output.png'), createWritable: async () => stream };
  const directory: FileSystemDirectoryHandle = {
    kind: 'directory', name: 'delivery', isSameEntry: async other => other === directory,
    getDirectoryHandle: async () => directory, getFileHandle: async () => file,
    removeEntry: vi.fn(), resolve: async () => [],
    // Cast through `never`: TS 5 and TS 7 lib.dom declare these iterator members with different return types.
    values: (async function* () { yield file; }) as never, entries: (async function* () { yield ['output.png', file] as [string, FileSystemFileHandle]; }) as never,
    keys: (async function* () { yield 'output.png'; }) as never, [Symbol.asyncIterator]: (async function* () { yield ['output.png', file] as [string, FileSystemFileHandle]; }) as never,
  };
  const destination: CollectionEditionDestination = { destinationId: 'destination', directoryName: directory.name, handle: directory };
  const writes: CollectionEditionWrite[] = [];
  const commit = vi.fn<CollectionEditionStore['commitWrite']>(async input => {
    expect(input.stillAuthorized()).toBe(true); writes.push(input.write); events.push(input.write.state); return input.write;
  });
  const store: CollectionEditionStore = {
    list: vi.fn(), read: vi.fn(), isCurrent: vi.fn(async () => true), commit: vi.fn(), saveDestination: vi.fn(),
    readDestination: vi.fn(async () => destination), readSubsetLinks: vi.fn(), commitSubsetLink: vi.fn(), readTaskLinks: vi.fn(), commitTaskLink: vi.fn(),
    saveArtifactDestination: vi.fn(), readArtifactDestination: vi.fn(), readArtifactWrites: vi.fn(), commitArtifactWrite: vi.fn(), readWrites: vi.fn(), commitWrite: commit,
  };
  const filesystem: CollectionFilesystem = {
    supported: true, pickDirectory: vi.fn(), permission: vi.fn(async () => 'granted' as const), requestPermission: vi.fn(), hasEntry: vi.fn(async () => false), createDirectory: vi.fn(),
    createFile: vi.fn(async () => { expect(writes[0]?.state).toBe('write-intent'); events.push('create'); return file; }),
    readFile: vi.fn(async () => new File([readCorrupt ? new Blob(['corrupt']) : disk ?? png], 'output.png')),
    openWritable: vi.fn(async () => stream),
  };
  const release = vi.fn();
  const delivery = createCollectionEditionDelivery({ filesystem, store, resolveArtifact: async () => ({ png, isCurrent: () => sourceCurrent, release }), randomUUID: () => 'intent' });
  return { delivery, edition, destination, png, encoded, stream, filesystem, writes, events, release, stale: () => { sourceCurrent = false; }, corrupt: () => { readCorrupt = true; } };
}
const control = { isCurrent: () => true };

describe('edition uncertain write preservation', () => {
  it('writes exact encoded bytes only after intent and independently observes pixel identity', async () => {
    const f = await fixture();
    const write = await f.delivery.writeArtifact(f.edition, f.destination, 0, control, () => true);
    expect(write.state).toBe('written');
    expect(f.events).toEqual(['write-intent', 'create', 'write', 'close', 'written']);
    expect(new Uint8Array(await f.png.arrayBuffer())).toEqual(f.encoded);
    expect(f.stream.write).toHaveBeenCalledWith(f.png);
    expect(f.release).toHaveBeenCalledOnce();
  });

  it.each(['missing', 'rejecting', 'working'] as const)('retains uncertain intent after source changes during write with %s abort', async abortMode => {
    const f = await fixture(abortMode);
    f.stream.write.mockImplementation(async value => {
      expect(value).toBe(f.png); f.stale(); throw new Error('write-interrupted');
    });
    const write = await f.delivery.writeArtifact(f.edition, f.destination, 0, control, () => true);
    expect(write).toMatchObject({ state: 'uncertain', observedDigest: null, observedBytes: null, intentId: 'intent' });
    expect(f.writes.map(value => value.state)).toEqual(['write-intent', 'uncertain']);
    if (abortMode !== 'missing') { expect(f.stream.abort).toHaveBeenCalledOnce(); expect(f.events).toContain('abort'); }
    expect(f.stream.close).not.toHaveBeenCalled(); expect(f.release).toHaveBeenCalledOnce();
    f.corrupt();
    expect((await f.delivery.reconcile(f.edition, f.destination, write, () => true)).state).toBe('uncertain');
    expect(f.filesystem.createFile).toHaveBeenCalledOnce(); expect(f.filesystem.openWritable).toHaveBeenCalledOnce();
  });

  it('detects source staleness after a successful write and reconciles observed bytes without another create', async () => {
    const f = await fixture(), writeBytes = f.stream.write.getMockImplementation()!;
    f.stream.write.mockImplementation(async value => { await writeBytes(value); f.stale(); });
    const write = await f.delivery.writeArtifact(f.edition, f.destination, 0, control, () => true);
    expect(write.state).toBe('uncertain'); expect(f.stream.abort).toHaveBeenCalledOnce(); expect(f.stream.close).not.toHaveBeenCalled();
    expect((await f.delivery.reconcile(f.edition, f.destination, write, () => true)).state).toBe('written');
    expect(f.filesystem.createFile).toHaveBeenCalledOnce(); expect(f.filesystem.openWritable).toHaveBeenCalledOnce();
  });
});
