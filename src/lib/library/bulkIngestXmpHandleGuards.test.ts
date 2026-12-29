import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { sha256Blob } from '@/lib/automation/core/digest';
import { PROCESS_RESOURCE_NAMES, scopedResourceName } from '@/lib/platform/resourceScope';

import { ingestFilesToProject } from './bulkIngest';
import {
  buildExistingPhotoCandidateIndex,
  normalizeExactFileName,
  onPhotoRecordReconciled,
  proveDuplicateStoredCopy,
  reconcileSidewaysRecord,
  type SidewaysRecordFix,
} from './bulkIngestDuplicates';
import { loadProject, mutateProject, readCurrentProjectDocuments, saveProject, withLibraryThumbnailDataUrls } from './libraryDb';
import { projectPhotoLockKey, syncOpenProjectPhotoLocks } from './projectPhotoOpenLock';
import type { LibraryDocumentRef, LibraryProject } from './types';

// Handle records main wrote sideways for an XMP-only-oriented JPEG, set upright on re-add with the
// same guarantees as the snapshot path. Storage is real (fake IndexedDB). A FileSystemFileHandle
// cannot be structured-cloned into fake IndexedDB, so rows store a plain { kind, name } handle and the
// test's handle store swaps in a readable stub handle on every read (the `readProjectDocuments` seam).

const latin1 = (t: string) => Array.from(t, c => c.charCodeAt(0));
const seg = (m: number, p: readonly number[]) => [0xff, m, (p.length + 2) >> 8, (p.length + 2) & 0xff, ...p];
const xmp = (v: number) => seg(0xe1, latin1(`http://ns.adobe.com/xap/1.0/\0<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:Description xmlns:tiff="http://ns.adobe.com/tiff/1.0/" tiff:Orientation="${v}"/></x:xmpmeta>`));
// The frame is 2400 wide x 1600 high; orientation 6 makes it 1600 wide x 2400 high.
const frame = [...seg(0xc0, [8, 0x06, 0x40, 0x09, 0x60, 1, 1, 0x11, 0]), ...seg(0xda, [1, 1, 0, 0, 63, 0]), 1, 2, 3, 0xff, 0xd9];
const jpegFile = (orientation = 6) => new File([Uint8Array.from([0xff, 0xd8, ...xmp(orientation), ...frame])], 'big.jpg', { type: 'image/jpeg' });

const OLD_THUMB = 'data:image/png;base64,b2xk';
const NEW_THUMB = 'data:image/png;base64,bmV3';

async function streamBytes(stream: ReadableStream<Uint8Array>): Promise<Uint8Array> {
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** A decoder that behaves as Chromium does: ignores XMP, so the raw 2400x1600 frame comes back. */
function stubBrowser(): void {
  vi.stubGlobal('ImageDecoder', class {
    private readonly data: ReadableStream<Uint8Array>;
    constructor(init: { data: ReadableStream<Uint8Array> }) { this.data = init.data; }
    async decode() {
      await streamBytes(this.data);
      return { image: { displayWidth: 600, displayHeight: 400, rotation: 0, flip: false, close: () => undefined } };
    }
    close() { return undefined; }
  });
  vi.stubGlobal('createImageBitmap', async (_s: unknown, o: { resizeWidth: number; resizeHeight: number }) => ({ width: o.resizeWidth, height: o.resizeHeight, close: () => undefined }));
  vi.stubGlobal('document', { createElement: () => { const c = { width: 0, height: 0, getContext: () => ({ drawImage: () => undefined, getImageData: () => ({ data: new Uint8ClampedArray(c.width * c.height * 4) }) }) }; return c; } });
}

/** The test's handle store: the readable stub for each stored file name. */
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

/** Stores the handle record exactly as main writes it for this JPEG: the raw sideways frame size. */
async function storeHandleRecord(file: File, width = 2400, height = 1600): Promise<LibraryDocumentRef> {
  stubHandle(file);
  const doc: LibraryDocumentRef = {
    id: 'd1', title: 'big', width, height, layerCount: 1, thumbnail: OLD_THUMB,
    source: { kind: 'handle', handle: { kind: 'file', name: file.name } as unknown as FileSystemFileHandle },
    addedAt: 1, sourceByteHash: await sha256Blob(file),
  };
  const project: LibraryProject = { id: 'p1', name: 'Shop', createdAt: 1, updatedAt: 2, documents: [doc] };
  await saveProject(project);
  return doc;
}

async function provenFix(file: File): Promise<SidewaysRecordFix> {
  const rows = (await readRows())!;
  const candidates = buildExistingPhotoCandidateIndex(rows)!.get(normalizeExactFileName(file.name))!;
  const verdict = await proveDuplicateStoredCopy({ file }, 'raster', await sha256Blob(file), candidates, readRows, undefined as never);
  expect(verdict.duplicate).toBe(true);
  return verdict.sidewaysRecord!;
}

async function storedRow(): Promise<LibraryDocumentRef> {
  return (await loadProject('p1'))!.documents.find((doc) => doc.id === 'd1')!;
}

let reconciled: string[] = [];
let stopListening = () => undefined as void;

beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('IDBKeyRange', IDBKeyRange);
  stubBrowser();
  handles.clear();
  reconciled = [];
  stopListening = onPhotoRecordReconciled((projectId, documentId) => { reconciled.push(`${projectId}/${documentId}`); });
});

afterEach(() => {
  stopListening();
  syncOpenProjectPhotoLocks(new Set());
  vi.unstubAllGlobals();
});

describe('a sideways handle record set upright on re-add', () => {
  it.each([1, 2])('two copies of the file in one batch (readConcurrency %i) are both already in the project', async (readConcurrency) => {
    const file = jpegFile();
    await storeHandleRecord(file);
    const copy = new File([file], file.name, { type: file.type });
    const written: LibraryDocumentRef[] = [];
    const summary = await ingestFilesToProject([{ file, handle: stubHandle(file) }, { file: copy, handle: stubHandle(file) }], 'p1', {
      addDocumentToProject: async (_id, ref) => { written.push(ref); },
      readProjectDocuments: readRows,
      readConcurrency,
      createDecodeSession: () => ({ decode: undefined as never, dispose: () => undefined }),
      reconcileSidewaysRecord: (projectId, fix) => reconcileSidewaysRecord(projectId, fix, NEW_THUMB),
    }, { existingDocuments: (await readRows())! });
    expect({ added: summary.added, alreadyInProject: summary.alreadyInProject, written: written.length }).toEqual({ added: 0, alreadyInProject: 2, written: 0 });
    expect(await storedRow()).toMatchObject({ width: 1600, height: 2400 });
    expect(reconciled).toEqual(['p1/d1']);
  });

  it('a later drop that still lists the sideways row is already in the project', async () => {
    const file = jpegFile();
    await storeHandleRecord(file);
    const listed = (await readRows())!;
    await reconcileSidewaysRecord('p1', await provenFix(file), NEW_THUMB);
    const written: LibraryDocumentRef[] = [];
    const summary = await ingestFilesToProject([{ file, handle: stubHandle(file) }], 'p1', {
      addDocumentToProject: async (_id, ref) => { written.push(ref); },
      readProjectDocuments: readRows,
      readConcurrency: 1,
      createDecodeSession: () => ({ decode: undefined as never, dispose: () => undefined }),
    }, { existingDocuments: listed });
    expect({ added: summary.added, alreadyInProject: summary.alreadyInProject }).toEqual({ added: 0, alreadyInProject: 1 });
  });

  it('sets size and thumbnail in one write, advances updatedAt, and notifies once', async () => {
    const file = jpegFile();
    await storeHandleRecord(file);
    await reconcileSidewaysRecord('p1', await provenFix(file), NEW_THUMB);
    const project = (await loadProject('p1'))!;
    expect(project.updatedAt).toBeGreaterThan(2);
    const row = (await withLibraryThumbnailDataUrls(project)).documents.find((doc) => doc.id === 'd1')!;
    expect({ w: row.width, h: row.height, t: row.thumbnail }).toEqual({ w: 1600, h: 2400, t: NEW_THUMB });
    expect(reconciled).toEqual(['p1/d1']);
    // Proven again: already upright, nothing left to correct.
    const rows = (await readRows())!;
    const verdict = await proveDuplicateStoredCopy({ file }, 'raster', await sha256Blob(file),
      buildExistingPhotoCandidateIndex(rows)!.get(normalizeExactFileName(file.name))!, readRows, undefined as never);
    expect(verdict).toEqual({ duplicate: true });
  });

  it('refuses the whole correction when no thumbnail could be made, so the next add finishes it', async () => {
    const file = jpegFile();
    await storeHandleRecord(file);
    const fix = await provenFix(file);
    const before = await loadProject('p1');
    await reconcileSidewaysRecord('p1', fix, null);
    expect(await loadProject('p1')).toEqual(before);
    expect(reconciled).toEqual([]);
    const next = await provenFix(file);
    expect(next).toMatchObject({ docId: 'd1', storedWidth: 2400, storedHeight: 1600 });
    await reconcileSidewaysRecord('p1', next, NEW_THUMB);
    expect(await storedRow()).toMatchObject({ width: 1600, height: 2400 });
  });

  it('a project moved to Recently deleted during the proof is not written', async () => {
    const file = jpegFile();
    await storeHandleRecord(file);
    const fix = await provenFix(file);
    await mutateProject('p1', (project) => ({ ...project, deletedAt: 500, updatedAt: 500 }), 'not-the-person');
    const before = await loadProject('p1');
    await reconcileSidewaysRecord('p1', fix, NEW_THUMB);
    expect(await loadProject('p1')).toEqual(before);
    expect(reconciled).toEqual([]);
  });

  it('a photo open in an editor in another tab is not rewritten under it', async () => {
    const file = jpegFile();
    await storeHandleRecord(file);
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
    await reconcileSidewaysRecord('p1', fix, NEW_THUMB);
    expect(writeGates).toBeGreaterThan(0);
    expect(await loadProject('p1')).toEqual(before);
    vi.stubGlobal('navigator', {});
    expect((await provenFix(file)).storedWidth).toBe(2400);
  });

  it('a photo open in an editor in this tab is not rewritten under it', async () => {
    const file = jpegFile();
    await storeHandleRecord(file);
    const fix = await provenFix(file);
    syncOpenProjectPhotoLocks(new Set([projectPhotoLockKey('p1', 'd1')]));
    const before = await loadProject('p1');
    await reconcileSidewaysRecord('p1', fix, NEW_THUMB);
    expect(await loadProject('p1')).toEqual(before);
    expect(reconciled).toEqual([]);
  });

  it('a fix claiming an upright record is sideways writes nothing (sideways is read from the file frame)', async () => {
    const file = jpegFile();
    await storeHandleRecord(file, 1600, 2400);
    const hash = await sha256Blob(file);
    const before = await loadProject('p1');
    const forged: SidewaysRecordFix = {
      docId: 'd1', sourceByteHash: hash, storedWidth: 1600, storedHeight: 2400, file,
      meta: { title: 'big', width: 2400, height: 1600, layerCount: 1, thumbnailSource: null },
    };
    await reconcileSidewaysRecord('p1', forged, NEW_THUMB);
    // Without the dropped file there is no frame to read it from, so nothing is written either.
    const { file: _dropped, ...withoutFile } = forged;
    await reconcileSidewaysRecord('p1', withoutFile, NEW_THUMB);
    expect(await loadProject('p1')).toEqual(before);
  });

  it('a record main wrote upright reads unchanged and nothing is written on re-add', async () => {
    const file = jpegFile();
    await storeHandleRecord(file, 1600, 2400);
    const before = await loadProject('p1');
    const summary = await ingestFilesToProject([{ file, handle: stubHandle(file) }], 'p1', {
      addDocumentToProject: async () => { throw new Error('must not import'); },
      readProjectDocuments: readRows,
      readConcurrency: 1,
      createDecodeSession: () => ({ decode: undefined as never, dispose: () => undefined }),
      reconcileSidewaysRecord: (projectId, fix) => reconcileSidewaysRecord(projectId, fix, NEW_THUMB),
    }, { existingDocuments: (await readRows())! });
    expect(summary.alreadyInProject).toBe(1);
    expect(await loadProject('p1')).toEqual(before);
    expect(reconciled).toEqual([]);
  });
});

// A square frame: a quarter turn of it is the same size, so it is never stored sideways.
const squareFrame = [...seg(0xc0, [8, 0x06, 0x40, 0x06, 0x40, 1, 1, 0x11, 0]), ...seg(0xda, [1, 1, 0, 0, 63, 0]), 1, 2, 3, 0xff, 0xd9];
const squareFile = () => new File([Uint8Array.from([0xff, 0xd8, ...xmp(6), ...squareFrame])], 'big.jpg', { type: 'image/jpeg' });

describe('a sideways handle correction refuses rows and inputs it did not prove', () => {
  const lineageChanges: ReadonlyArray<readonly [string, Partial<LibraryDocumentRef>]> = [
    ['an archived version', { versions: [{ id: 'v1', tileDocumentId: 'tile-old', savedAt: 5, estimatedBytes: 100, revisionAtSave: 1 }] }],
    ['a replaced source', { replacedSource: { tileDocumentId: 'tile-new', archivedVersionId: 'v1', priorVersionIds: ['v1'] } }],
    ['an original handle', { originalHandle: { kind: 'file', name: 'original.jpg' } as unknown as FileSystemFileHandle }],
    ['a new revisionAtAdd', { revisionAtAdd: 5 }],
  ];
  it.each(lineageChanges)('a row given %s after the proof is not rewritten', async (_label, change) => {
    const file = jpegFile();
    await storeHandleRecord(file);
    const fix = await provenFix(file);
    const proven = (await loadProject('p1'))!;
    await saveProject({ ...proven, updatedAt: proven.updatedAt + 1, documents: proven.documents.map((doc) => ({ ...doc, ...change })) });
    const before = await loadProject('p1');
    expect(before!.documents[0]).toMatchObject(change);
    await reconcileSidewaysRecord('p1', fix, NEW_THUMB);
    expect(await loadProject('p1')).toEqual(before);
    expect(reconciled).toEqual([]);
  });

  it.each(['data:,', 'gimpshop-library-thumbnail:d1', 'https://example.com/t.png', ''])('a thumbnail that is not a bounded local image (%j) refuses the whole correction', async (thumbnail) => {
    const file = jpegFile();
    await storeHandleRecord(file);
    const fix = await provenFix(file);
    const before = await withLibraryThumbnailDataUrls((await loadProject('p1'))!);
    await reconcileSidewaysRecord('p1', fix, thumbnail);
    expect(await withLibraryThumbnailDataUrls((await loadProject('p1'))!)).toEqual(before);
    expect(reconciled).toEqual([]);
  });

  it('a square quarter-turn file never claims an upright square row is sideways', async () => {
    const file = squareFile();
    await storeHandleRecord(file, 1600, 1600);
    const before = await loadProject('p1');
    await reconcileSidewaysRecord('p1', {
      docId: 'd1', sourceByteHash: await sha256Blob(file), storedWidth: 1600, storedHeight: 1600, file,
      meta: { title: 'big', width: 1600, height: 1600, layerCount: 1, thumbnailSource: null },
    }, NEW_THUMB);
    expect(await loadProject('p1')).toEqual(before);
    expect(reconciled).toEqual([]);
  });

  it('an async listener that rejects is ignored after the write commits', async () => {
    const file = jpegFile();
    await storeHandleRecord(file);
    const fix = await provenFix(file);
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => { unhandled.push(reason); };
    process.on('unhandledRejection', onUnhandled);
    const off = onPhotoRecordReconciled(async () => { throw new Error('async boom'); });
    try {
      await reconcileSidewaysRecord('p1', fix, NEW_THUMB);
      await new Promise((resolve) => setTimeout(resolve, 20));
    } finally {
      off();
      process.off('unhandledRejection', onUnhandled);
    }
    expect(unhandled).toEqual([]);
    expect(await storedRow()).toMatchObject({ width: 1600, height: 2400 });
    expect(reconciled).toEqual(['p1/d1']);
  });

  // Each guard below is the only one that refuses its case: deleting it turns the test red.
  it('a stale fix replayed after the row is upright writes nothing (the stored-size check)', async () => {
    const file = jpegFile();
    await storeHandleRecord(file);
    const fix = await provenFix(file);
    await reconcileSidewaysRecord('p1', fix, NEW_THUMB);
    const before = await loadProject('p1');
    await reconcileSidewaysRecord('p1', fix, OLD_THUMB);
    expect(await loadProject('p1')).toEqual(before);
    expect(reconciled).toEqual(['p1/d1']);
  });

  it('a dropped file that is not the stored bytes writes nothing (the dropped-file hash check)', async () => {
    const file = jpegFile();
    await storeHandleRecord(file);
    const fix = await provenFix(file);
    const other = new File([file, new Uint8Array([0])], file.name, { type: file.type });
    const before = await loadProject('p1');
    await reconcileSidewaysRecord('p1', { ...fix, file: other }, NEW_THUMB);
    expect(await loadProject('p1')).toEqual(before);
    expect(reconciled).toEqual([]);
  });

  it('a photo opened in this tab while the write waits for its gate is not rewritten (the in-transaction open check)', async () => {
    const file = jpegFile();
    await storeHandleRecord(file);
    const fix = await provenFix(file);
    vi.stubGlobal('navigator', {
      locks: {
        request: async (name: string, optionsOrCallback: unknown, maybeCallback?: (lock: { name: string } | null) => unknown) => {
          const callback = (typeof optionsOrCallback === 'function' ? optionsOrCallback : maybeCallback)!;
          // The editor opens here: after the pre-check, before the row write runs.
          syncOpenProjectPhotoLocks(new Set([projectPhotoLockKey('p1', 'd1')]));
          return await callback({ name });
        },
        query: async () => ({ held: [] }),
      },
    });
    const before = await loadProject('p1');
    await reconcileSidewaysRecord('p1', fix, NEW_THUMB);
    expect(await loadProject('p1')).toEqual(before);
    expect(reconciled).toEqual([]);
  });
});
