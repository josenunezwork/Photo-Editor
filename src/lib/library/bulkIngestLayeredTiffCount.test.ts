import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { initializeCanvas } from 'ag-psd';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { loadProjectStrict, saveProject, loadProject, mutateProject, readCurrentProjectDocuments } from './libraryDb';
import { readSnapshot } from './bulkIngestRead';
import { replaceProjectImportUpgrades, undoProjectImportUpgrades } from './organization-lazy/projectImportUpgradeActions';
import { findImportUpgradeMatches } from './organization-lazy/projectImportUpgradeMatch';
import type { SavedIngestFileSnapshot } from './bulkIngest';
import type { LibraryDocumentRef } from './types';
import { sha256Blob } from '@/lib/automation/core/digest';
import { PROCESS_RESOURCE_NAMES, scopedResourceName } from '@/lib/platform/resourceScope';
import { ingestFilesToProject } from './bulkIngest';
import { buildExistingPhotoCandidateIndex, normalizeExactFileName, onPhotoRecordReconciled, proveDuplicateStoredCopy, reconcileHandleLayerCount, type HandleLayerCountFix } from './bulkIngestDuplicates';
import { projectPhotoLockKey, syncOpenProjectPhotoLocks } from './projectPhotoOpenLock';
import type { LibraryProject } from './types';

// The compatibility corpus is procedural (scripts/bench/compat/makeCorpus.ts), not photo data.
const fixture = (name: string) => new Uint8Array(readFileSync(join(import.meta.dirname, '../../../tests/fixtures/compat', name)));
const layeredBytes = fixture('tiff-photoshop-layers.tif');

const THUMB = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==';

beforeAll(() => {
  globalThis.ImageData ??= class {
    readonly colorSpace = 'srgb';
    constructor(readonly data: Uint8ClampedArray, readonly width: number, readonly height: number) {}
  } as unknown as typeof ImageData;
  initializeCanvas(
    () => { throw new Error('Unexpected canvas request.'); },
    (width, height) => ({ colorSpace: 'srgb', data: new Uint8ClampedArray(width * height * 4), height, width } as ImageData),
  );
});

const handle = (name: string) => ({ kind: 'file', name }) as unknown as FileSystemFileHandle;

/** A linked row exactly as main wrote it for a layered TIFF before its layers were read: one layer. */
function oldLinkedRow(id: string, name: string, extras: Partial<LibraryDocumentRef> = {}): LibraryDocumentRef {
  return {
    id,
    title: 'poster',
    width: 240,
    height: 160,
    layerCount: 1,
    thumbnail: THUMB,
    source: { kind: 'handle', handle: handle(name) },
    addedAt: 10,
    rating: 4,
    ...extras,
  };
}

function incomingRow(): LibraryDocumentRef {
  return {
    id: 'in',
    title: 'poster',
    width: 480,
    height: 320,
    layerCount: 1,
    thumbnail: THUMB,
    source: { kind: 'snapshot', tileDocumentId: 'tile-in', fidelity: 'editable' },
    addedAt: 20,
    revisionAtAdd: 1,
    storageBytes: 480 * 320 * 4,
  };
}

/** Saves the linked file as the import does, but counts its layers with the real reader. */
async function savePort(file: File): Promise<SavedIngestFileSnapshot> {
  const snap = await readSnapshot(file, 'raster');
  return {
    receipt: { tileDocumentId: `tile-prior-${file.name}`, estimatedBytes: 100, fidelity: 'editable' } as SavedIngestFileSnapshot['receipt'],
    width: snap.document.width,
    height: snap.document.height,
    layerCount: snap.document.layers.length,
    revision: 1,
    thumbnail: THUMB,
  };
}

async function upgrade(existing: LibraryDocumentRef, bytes: Uint8Array<ArrayBuffer>, saved: (file: File) => Promise<SavedIngestFileSnapshot> = savePort) {
  await saveProject({ id: 'p', name: 'Linked', createdAt: 5, updatedAt: 20, documents: [existing, incomingRow()] });
  const pairs = await findImportUpgradeMatches({
    documents: (await loadProjectStrict('p'))!.documents,
    priorDocumentIds: new Set([existing.id]),
  });
  expect(pairs).toHaveLength(1);
  const result = await replaceProjectImportUpgrades({ projectId: 'p', projectCreatedAt: 5, pairs }, {
    ensureHandleReadable: async () => true,
    readHandleFile: async (h) => new File([bytes], h.name, { type: 'image/tiff' }),
    saveFileSnapshot: saved,
    verifySnapshotExists: async () => true,
    isPhotoOpenInCurrentTab: () => false,
    isCloudBacked: () => false,
    now: () => 100,
  });
  return { pairs, result, after: (await loadProjectStrict('p'))! };
}

describe('a linked layered TIFF row written before its layers were read', () => {
  beforeEach(() => { vi.stubGlobal('indexedDB', new IDBFactory()); });
  afterEach(() => { vi.unstubAllGlobals(); });

  it('is offered for upgrade exactly as before (the stored count is not rewritten first)', async () => {
    const { pairs } = await upgrade(oldLinkedRow('ex', 'poster.tif'), layeredBytes);
    expect(pairs[0]).toMatchObject({ existingId: 'ex', hasEdits: false });
  });

  it('archives the re-read file in Versions with its real layer count, and Undo restores the old row unchanged', async () => {
    let reads = 0;
    const counting = async (file: File) => { reads += 1; return savePort(file); };
    const old = oldLinkedRow('ex', 'poster.tif');
    const { result, after } = await upgrade(old, layeredBytes, counting);
    // The prior head was read by the real layered-TIFF reader (2 layers); the incoming one is a snapshot.
    expect(reads).toBe(1);
    expect(result.replacedCount).toBe(1);
    const upgraded = after.documents.find((doc) => doc.id === 'ex')!;
    expect(upgraded.versions).toHaveLength(1);
    expect(upgraded.versions![0]).toMatchObject({ tileDocumentId: 'tile-prior-poster.tif', layerCount: 2 });
    expect(after.updatedAt).toBeGreaterThan(20);

    const undone = await undoProjectImportUpgrades(result.undoReceipt!, {
      isPhotoOpenInCurrentTab: () => false,
      isCloudBacked: () => false,
      now: () => 200,
    });
    expect(undone.status).toBe('undone');
    const restored = (await loadProjectStrict('p'))!.documents.find((doc) => doc.id === 'ex')!;
    expect(restored).toMatchObject({ layerCount: 1, width: 240, height: 160, rating: 4, source: { kind: 'handle' } });
    expect(restored.versions).toBeUndefined();
  });

  it('a row that already records its layers (as new ingests write it) still upgrades; Has edits is a note only', async () => {
    const { pairs, result, after } = await upgrade(oldLinkedRow('ex', 'poster.tif', { layerCount: 2 }), layeredBytes);
    expect(pairs[0]).toMatchObject({ hasEdits: true });
    expect(result.skipped).toEqual([]);
    expect(result.replacedCount).toBe(1);
    expect(after.documents.find((doc) => doc.id === 'ex')!.versions![0]!.layerCount).toBe(2);
  });

  it('a flat linked row archives with the same version record as before', async () => {
    const flatSave = async (): Promise<SavedIngestFileSnapshot> => ({
      receipt: { tileDocumentId: 'tile-prior-flat', estimatedBytes: 100, fidelity: 'editable' } as SavedIngestFileSnapshot['receipt'],
      width: 240, height: 160, layerCount: 1, revision: 1, thumbnail: THUMB,
    });
    const { after } = await upgrade(oldLinkedRow('ex', 'scan.tif'), new Uint8Array([1]), flatSave);
    const version = after.documents.find((doc) => doc.id === 'ex')!.versions![0]!;
    expect({ ...version, id: 'v' }).toEqual({
      id: 'v', tileDocumentId: 'tile-prior-flat', savedAt: 100, estimatedBytes: 100, revisionAtSave: 1,
      fidelity: 'editable', title: 'poster', width: 240, height: 160, layerCount: 1,
      // SHA-256 of the one byte read from the linked file, stamped as main stamps it.
      sourceByteHash: '4bf5122f344554c53bde2ebb8cd2b7e3d1600ad631c385a5d7cce23c7785459a',
    });
  });

  it('a saved snapshot reporting no usable count keeps the row count', async () => {
    const bogus = async (file: File) => ({ ...await savePort(file), layerCount: 0 });
    const { after } = await upgrade(oldLinkedRow('ex', 'poster.tif'), layeredBytes, bogus);
    expect(after.documents.find((doc) => doc.id === 'ex')!.versions![0]!.layerCount).toBe(1);
  });
});

describe('bulkIngestLayeredTiffCountReAdd', () => {
  // A linked layered TIFF row main wrote with one layer, re-added as the identical file: proven a
  // duplicate, its row takes the real count. Storage is real (fake IndexedDB); rows store a plain
  // { kind, name } handle and the test's handle store swaps in a readable stub on every read.
  // The compatibility corpus is procedural (scripts/bench/compat/makeCorpus.ts), not photo data.
  const fixture = (name: string) => new Uint8Array(readFileSync(join(import.meta.dirname, '../../../tests/fixtures/compat', name)));
  const layeredBytes = fixture('tiff-photoshop-layers.tif');
  const layeredFile = () => new File([layeredBytes], 'poster.tif', { type: 'image/tiff' });
  /** The same file with its layer block damaged: the shared gate reads it flat. */
  function damagedFile(): File {
    const bytes = layeredBytes.slice();
    bytes.set([0x4d, 0x49, 0x42, 0x38], Buffer.from(bytes).indexOf('8BIMLayr', 0, 'latin1'));
    return new File([bytes], 'poster.tif', { type: 'image/tiff' });
  }

  const THUMB = 'data:image/png;base64,b2xk';

  beforeAll(() => {
    globalThis.ImageData ??= class {
      readonly colorSpace = 'srgb';
      constructor(readonly data: Uint8ClampedArray, readonly width: number, readonly height: number) {}
    } as unknown as typeof ImageData;
    initializeCanvas(
      () => { throw new Error('Unexpected canvas request.'); },
      (width, height) => ({ colorSpace: 'srgb', data: new Uint8ClampedArray(width * height * 4), height, width } as ImageData),
    );
  });

  const handles = new Map<string, FileSystemFileHandle>();
  function stubHandle(file: File): FileSystemFileHandle {
    const handle = { kind: 'file', name: file.name, getFile: async () => file, isSameEntry: async (other: unknown) => other === handle } as unknown as FileSystemFileHandle;
    handles.set(file.name, handle);
    return handle;
  }
  function rehydrate(doc: LibraryDocumentRef): LibraryDocumentRef {
    if (doc.source.kind !== 'handle') return doc;
    const handle = handles.get(doc.source.handle.name);
    return handle ? { ...doc, source: { ...doc.source, handle } } : doc;
  }
  const readRows = async (): Promise<readonly LibraryDocumentRef[] | null> => (await readCurrentProjectDocuments('p1'))?.map(rehydrate) ?? null;

  /** The linked row exactly as main writes it for this TIFF before its layers were read: one layer. */
  async function storeOldRow(file: File, extras: Partial<LibraryDocumentRef> = {}): Promise<LibraryDocumentRef> {
    stubHandle(file);
    const doc: LibraryDocumentRef = {
      id: 'd1', title: 'poster', width: 240, height: 160, layerCount: 1, thumbnail: THUMB,
      source: { kind: 'handle', handle: { kind: 'file', name: file.name } as unknown as FileSystemFileHandle },
      addedAt: 1, rating: 3, sourceByteHash: await sha256Blob(file),
      ...extras,
    };
    const project: LibraryProject = { id: 'p1', name: 'Shop', createdAt: 1, updatedAt: 2, documents: [doc] };
    await saveProject(project);
    return doc;
  }

  async function prove(file: File) {
    const rows = (await readRows())!;
    const candidates = buildExistingPhotoCandidateIndex(rows)!.get(normalizeExactFileName(file.name))!;
    const verdict = await proveDuplicateStoredCopy({ file }, 'raster', await sha256Blob(file), candidates, readRows, undefined as never);
    expect(verdict.duplicate).toBe(true);
    return verdict;
  }
  async function provenFix(file: File): Promise<HandleLayerCountFix> {
    const fix = (await prove(file)).layerCountFix;
    expect(fix).toBeDefined();
    return fix!;
  }
  const storedRow = async () => (await loadProject('p1'))!.documents.find((doc) => doc.id === 'd1')!;

  let reconciled: string[] = [];
  let stopListening = () => undefined as void;

  beforeEach(() => {
    vi.stubGlobal('indexedDB', new IDBFactory());
    vi.stubGlobal('IDBKeyRange', IDBKeyRange);
    handles.clear();
    reconciled = [];
    stopListening = onPhotoRecordReconciled((projectId, documentId) => { reconciled.push(`${projectId}/${documentId}`); });
  });

  afterEach(() => {
    stopListening();
    syncOpenProjectPhotoLocks(new Set());
    vi.unstubAllGlobals();
  });

  describe('a linked layered TIFF row with one layer, re-added as the identical file', () => {
    it('is already in the project, and its row (read as main wrote it) takes the real count in one write', async () => {
      const file = layeredFile();
      await storeOldRow(file);
      const old = await storedRow();
      let reached = 0;
      const summary = await ingestFilesToProject([{ file, handle: stubHandle(file) }], 'p1', {
        addDocumentToProject: async () => { throw new Error('must not import'); },
        readProjectDocuments: readRows,
        readConcurrency: 1,
        createDecodeSession: () => ({ decode: undefined as never, dispose: () => undefined }),
        reconcileHandleLayerCount: async (projectId, fix) => { reached += 1; await reconcileHandleLayerCount(projectId, fix); },
      }, { existingDocuments: (await readRows())! });
      expect({ added: summary.added, alreadyInProject: summary.alreadyInProject, reached }).toEqual({ added: 0, alreadyInProject: 1, reached: 1 });
      const project = (await loadProject('p1'))!;
      expect(project.updatedAt).toBeGreaterThan(2);
      // Only the count moves; every other field (thumbnail reference included) reads as main stored it.
      expect(project.documents.find((doc) => doc.id === 'd1')).toEqual({ ...old, layerCount: 2 });
      expect(reconciled).toEqual(['p1/d1']);
      // Proven again: already counted, nothing left to update.
      expect(await prove(file)).toEqual({ duplicate: true });
    });

    it('a file the shared gate reads flat leaves the row alone (no fix, and a forged one writes nothing)', async () => {
      const file = damagedFile();
      await storeOldRow(file);
      expect(await prove(file)).toEqual({ duplicate: true });
      const before = await loadProject('p1');
      await reconcileHandleLayerCount('p1', { docId: 'd1', sourceByteHash: await sha256Blob(file), width: 240, height: 160, revisionAtAdd: null, file });
      expect(await loadProject('p1')).toEqual(before);
      expect(reconciled).toEqual([]);
    });

    it('a failed update never changes the outcome: the file is still already in the project', async () => {
      const file = layeredFile();
      await storeOldRow(file);
      const summary = await ingestFilesToProject([{ file, handle: stubHandle(file) }], 'p1', {
        addDocumentToProject: async () => { throw new Error('must not import'); },
        readProjectDocuments: readRows,
        readConcurrency: 1,
        createDecodeSession: () => ({ decode: undefined as never, dispose: () => undefined }),
        reconcileHandleLayerCount: async () => { throw new Error('boom'); },
      }, { existingDocuments: (await readRows())! });
      expect({ added: summary.added, alreadyInProject: summary.alreadyInProject, skipped: summary.skipped.length }).toEqual({ added: 0, alreadyInProject: 1, skipped: 0 });
      expect((await storedRow()).layerCount).toBe(1);
    });
  });

  describe('the count update refuses rows and inputs it did not prove', () => {
    const lineageChanges: ReadonlyArray<readonly [string, Partial<LibraryDocumentRef>]> = [
      ['an archived version', { versions: [{ id: 'v1', tileDocumentId: 'tile-old', savedAt: 5, estimatedBytes: 100, revisionAtSave: 1 }] }],
      ['a replaced source', { replacedSource: { tileDocumentId: 'tile-new', archivedVersionId: 'v1', priorVersionIds: ['v1'] } }],
      ['an original handle', { originalHandle: { kind: 'file', name: 'original.tif' } as unknown as FileSystemFileHandle }],
      ['a new revisionAtAdd', { revisionAtAdd: 5 }],
      ['a count already recorded', { layerCount: 2 }],
    ];
    it.each(lineageChanges)('a row given %s after the proof is not rewritten', async (_label, change) => {
      const file = layeredFile();
      await storeOldRow(file);
      const fix = await provenFix(file);
      const proven = (await loadProject('p1'))!;
      await saveProject({ ...proven, updatedAt: proven.updatedAt + 1, documents: proven.documents.map((doc) => ({ ...doc, ...change })) });
      const before = await loadProject('p1');
      await reconcileHandleLayerCount('p1', fix);
      expect(await loadProject('p1')).toEqual(before);
      expect(reconciled).toEqual([]);
    });

    it('a project moved to Recently deleted during the proof is not written', async () => {
      const file = layeredFile();
      await storeOldRow(file);
      const fix = await provenFix(file);
      await mutateProject('p1', (project) => ({ ...project, deletedAt: 500, updatedAt: 500 }), 'not-the-person');
      const before = await loadProject('p1');
      await reconcileHandleLayerCount('p1', fix);
      expect(await loadProject('p1')).toEqual(before);
      expect(reconciled).toEqual([]);
    });

    it('a photo open in an editor in this tab is not rewritten under it', async () => {
      const file = layeredFile();
      await storeOldRow(file);
      const fix = await provenFix(file);
      syncOpenProjectPhotoLocks(new Set([projectPhotoLockKey('p1', 'd1')]));
      const before = await loadProject('p1');
      await reconcileHandleLayerCount('p1', fix);
      expect(await loadProject('p1')).toEqual(before);
      expect(reconciled).toEqual([]);
    });

    it('a photo open in an editor in another tab is not rewritten under it', async () => {
      const file = layeredFile();
      await storeOldRow(file);
      const fix = await provenFix(file);
      const openName = `${scopedResourceName(PROCESS_RESOURCE_NAMES.projectPhotoOpen)}:${projectPhotoLockKey('p1', 'd1')}`;
      let writeGates = 0;
      vi.stubGlobal('navigator', {
        locks: {
          request: async (name: string, optionsOrCallback: unknown, maybeCallback?: (lock: { name: string } | null) => unknown) => {
            const callback = (typeof optionsOrCallback === 'function' ? optionsOrCallback : maybeCallback)!;
            writeGates += 1;
            return await callback({ name });
          },
          query: async () => ({ held: [{ name: openName, clientId: 'peer' }] }),
        },
      });
      const before = await loadProject('p1');
      await reconcileHandleLayerCount('p1', fix);
      expect(writeGates).toBeGreaterThan(0);
      expect(await loadProject('p1')).toEqual(before);
      expect(reconciled).toEqual([]);
    });

    it('a photo opened in this tab while the write waits for its gate is not rewritten (the in-transaction open check)', async () => {
      const file = layeredFile();
      await storeOldRow(file);
      const fix = await provenFix(file);
      vi.stubGlobal('navigator', {
        locks: {
          request: async (name: string, optionsOrCallback: unknown, maybeCallback?: (lock: { name: string } | null) => unknown) => {
            const callback = (typeof optionsOrCallback === 'function' ? optionsOrCallback : maybeCallback)!;
            syncOpenProjectPhotoLocks(new Set([projectPhotoLockKey('p1', 'd1')]));
            return await callback({ name });
          },
          query: async () => ({ held: [] }),
        },
      });
      const before = await loadProject('p1');
      await reconcileHandleLayerCount('p1', fix);
      expect(await loadProject('p1')).toEqual(before);
      expect(reconciled).toEqual([]);
    });

    it('a dropped file that is not the stored bytes writes nothing (the dropped-file hash check)', async () => {
      const file = layeredFile();
      await storeOldRow(file);
      const fix = await provenFix(file);
      const before = await loadProject('p1');
      await reconcileHandleLayerCount('p1', { ...fix, file: new File([file, new Uint8Array([0])], file.name) });
      expect(await loadProject('p1')).toEqual(before);
      expect(reconciled).toEqual([]);
    });

    it('a dropped file whose bytes change between reads is hashed and counted from the same bytes (fix round 1, finding 1)', async () => {
      const flat = damagedFile();
      await storeOldRow(flat);
      // Reads after the first one return the layered bytes (same size): a hash of one read and a count
      // of another would record two layers on the flat file's row.
      let reads = 0;
      const shifty = new File([layeredBytes], 'poster.tif', { type: 'image/tiff' });
      shifty.arrayBuffer = async () => { reads += 1; return (reads === 1 ? flat : new File([layeredBytes], 'poster.tif')).arrayBuffer(); };
      const before = await loadProject('p1');
      await reconcileHandleLayerCount('p1', { docId: 'd1', sourceByteHash: await sha256Blob(flat), width: 240, height: 160, revisionAtAdd: null, file: shifty });
      expect(await loadProject('p1')).toEqual(before);
      expect(reconciled).toEqual([]);
    });

    it('an unhashed row is never rewritten when the dropped file cannot be hashed (fix round 1, finding 2)', async () => {
      const file = layeredFile();
      await storeOldRow(file, { sourceByteHash: undefined });
      const before = await loadProject('p1');
      // WebCrypto without subtle: the dropped file's hash is undefined, like the unhashed row's.
      const realCrypto = globalThis.crypto;
      vi.stubGlobal('crypto', { randomUUID: () => realCrypto.randomUUID(), getRandomValues: <T extends ArrayBufferView>(array: T) => realCrypto.getRandomValues(array as never) as T });
      await reconcileHandleLayerCount('p1', { docId: 'd1', sourceByteHash: undefined as unknown as string, width: 240, height: 160, revisionAtAdd: null, file });
      expect(await loadProject('p1')).toEqual(before);
      expect(reconciled).toEqual([]);
    });

    it('a row stored at another size than the layers composite to writes nothing (the composite size check)', async () => {
      const file = layeredFile();
      await storeOldRow(file, { width: 480, height: 320 });
      const before = await loadProject('p1');
      await reconcileHandleLayerCount('p1', { docId: 'd1', sourceByteHash: await sha256Blob(file), width: 480, height: 320, revisionAtAdd: null, file });
      expect(await loadProject('p1')).toEqual(before);
      expect(reconciled).toEqual([]);
    });
  });
});
