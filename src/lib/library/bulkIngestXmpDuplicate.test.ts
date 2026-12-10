import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { sha256Blob } from '@/lib/automation/core/digest';
import { ingestFilesToProject } from './bulkIngest';
import { proveDuplicateStoredCopy, reconcileSidewaysRecord, type SidewaysRecordFix } from './bulkIngestDuplicates';
import { loadProject, replaceProjectDocumentThumbnail, saveProject, withLibraryThumbnailDataUrls } from './libraryDb';
import type { LibraryDocumentRef, LibraryProject } from './types';

// Records main wrote for a large XMP-only-oriented JPEG hold the stored (sideways) size, because the
// browser decoder ignored the XMP orientation. Re-adding the same file must still be proven a duplicate.

const latin1 = (t: string) => Array.from(t, c => c.charCodeAt(0));
const seg = (m: number, p: readonly number[]) => [0xff, m, (p.length + 2) >> 8, (p.length + 2) & 0xff, ...p];
const xmp = (v: number) => seg(0xe1, latin1(`http://ns.adobe.com/xap/1.0/\0<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:Description xmlns:tiff="http://ns.adobe.com/tiff/1.0/" tiff:Orientation="${v}"/></x:xmpmeta>`));
// stored 2400 wide x 1600 high
const frame = [...seg(0xc0, [8, 0x06, 0x40, 0x09, 0x60, 1, 1, 0x11, 0]), ...seg(0xda, [1, 1, 0, 0, 63, 0]), 1, 2, 3, 0xff, 0xd9];
const jpeg = (...s: number[][]) => Uint8Array.from([0xff, 0xd8, ...s.flat(), ...frame]);

async function streamBytes(stream: ReadableStream<Uint8Array>): Promise<Uint8Array> {
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** A decoder that behaves as Chromium does: applies Exif orientation, ignores XMP. */
function stubBrowser(): void {
  vi.stubGlobal('ImageDecoder', class {
    private readonly data: ReadableStream<Uint8Array>;
    constructor(init: { data: ReadableStream<Uint8Array> }) { this.data = init.data; }
    async decode() {
      const bytes = await streamBytes(this.data);
      const exif = bytes[2] === 0xff && bytes[3] === 0xe1 && bytes[6] === 0x45 && bytes[7] === 0x78;
      return { image: exif
        ? { displayWidth: 400, displayHeight: 600, rotation: 90, flip: false, close: () => undefined }
        : { displayWidth: 600, displayHeight: 400, rotation: 0, flip: false, close: () => undefined } };
    }
    close() { return undefined; }
  });
  vi.stubGlobal('createImageBitmap', async (_s: unknown, o: { resizeWidth: number; resizeHeight: number }) => ({ width: o.resizeWidth, height: o.resizeHeight, close: () => undefined }));
  vi.stubGlobal('document', { createElement: () => { const c = { width: 0, height: 0, getContext: () => ({ drawImage: () => undefined, getImageData: () => ({ data: new Uint8ClampedArray(c.width * c.height * 4) }) }) }; return c; } });
}

async function storedRecord(file: File, width: number, height: number) {
  const hash = await sha256Blob(file);
  const handle = { name: file.name, kind: 'file', getFile: async () => file, isSameEntry: async (o: unknown) => o === handle } as unknown as FileSystemFileHandle;
  const candidate = { kind: 'handle' as const, docId: 'd1', width, height, revisionAtAdd: null, hintHash: hash, handle, addedAt: 1, order: 0 };
  const doc = { id: 'd1', title: 'big', width, height, sourceByteHash: hash, source: { kind: 'handle', handle } } as unknown as LibraryDocumentRef;
  return { hash, candidate, doc };
}

afterEach(() => { vi.unstubAllGlobals(); });

describe('a record main wrote for an XMP-only-oriented JPEG', () => {
  it('a handle record main wrote (2400x1600) is still proven a duplicate of the same file', async () => {
    stubBrowser();
    const file = new File([jpeg(xmp(6))], 'big.jpg', { type: 'image/jpeg' });
    const { hash, candidate, doc } = await storedRecord(file, 2400, 1600);
    const result = await proveDuplicateStoredCopy({ file }, 'raster', hash, [candidate], async () => [doc], undefined as never);
    expect(result.duplicate).toBe(true);
    expect(result.sidewaysRecord).toMatchObject({ docId: 'd1', sourceByteHash: hash, storedWidth: 2400, storedHeight: 1600 });
    expect({ w: result.sidewaysRecord?.meta.width, h: result.sidewaysRecord?.meta.height }).toEqual({ w: 1600, h: 2400 });
  });

  it('a record already upright is a duplicate with nothing to correct', async () => {
    stubBrowser();
    const file = new File([jpeg(xmp(6))], 'big.jpg', { type: 'image/jpeg' });
    const { hash, candidate, doc } = await storedRecord(file, 1600, 2400);
    const result = await proveDuplicateStoredCopy({ file }, 'raster', hash, [candidate], async () => [doc], undefined as never);
    expect(result).toEqual({ duplicate: true });
  });

  it('re-adding the file counts it as already in the project and hands the record to be set upright', async () => {
    stubBrowser();
    const file = new File([jpeg(xmp(6))], 'big.jpg', { type: 'image/jpeg' });
    const { doc } = await storedRecord(file, 2400, 1600);
    const handle = (doc.source as { handle: FileSystemFileHandle }).handle;
    const fixes: SidewaysRecordFix[] = [];
    const written: LibraryDocumentRef[] = [];
    const summary = await ingestFilesToProject([{ file, handle }], 'p1', {
      addDocumentToProject: async (_id, ref) => { written.push(ref); },
      readProjectDocuments: async () => [doc],
      readConcurrency: 1,
      createDecodeSession: () => ({ decode: undefined as never, dispose: () => undefined }),
      reconcileSidewaysRecord: async (projectId, fix) => { expect(projectId).toBe('p1'); fixes.push(fix); },
    }, { existingDocuments: [doc] });
    expect(summary.added).toBe(0);
    expect(summary.alreadyInProject).toBe(1);
    expect(written).toHaveLength(0);
    expect(fixes.map((fix) => [fix.docId, fix.meta.width, fix.meta.height])).toEqual([['d1', 1600, 2400]]);
  });

  it('a swapped size is not accepted for a file with no XMP-only quarter turn', async () => {
    stubBrowser();
    // Orientation 3 (half turn) keeps the size; a record of 1600x2400 is not this file's.
    const file = new File([jpeg(xmp(3))], 'big.jpg', { type: 'image/jpeg' });
    const { hash, candidate, doc } = await storedRecord(file, 1600, 2400);
    const result = await proveDuplicateStoredCopy({ file }, 'raster', hash, [candidate], async () => [doc], undefined as never);
    expect(result.duplicate).toBe(false);
  });
});

describe('setting a sideways record upright', () => {
  const OLD_THUMB = 'data:image/png;base64,b2xk';
  const NEW_THUMB = 'data:image/png;base64,bmV3';
  const file = new File([jpeg(xmp(6))], 'big.jpg', { type: 'image/jpeg' });
  let hash = '';
  let fix: SidewaysRecordFix;
  beforeEach(async () => {
    hash = await sha256Blob(file);
    fix = {
      docId: 'd1', sourceByteHash: hash, storedWidth: 2400, storedHeight: 1600, file,
      meta: { title: 'big', width: 1600, height: 2400, layerCount: 1, thumbnailSource: null },
    };
  });

  function project(width: number, height: number, sourceByteHash = hash): LibraryProject {
    const handle = { kind: 'file', name: 'big.jpg' } as unknown as FileSystemFileHandle;
    const other: LibraryDocumentRef = { id: 'd2', title: 'other', width: 10, height: 20, layerCount: 1, thumbnail: null, source: { kind: 'handle', handle }, addedAt: 2 };
    const doc: LibraryDocumentRef = { id: 'd1', title: 'big', width, height, layerCount: 1, thumbnail: OLD_THUMB, source: { kind: 'handle', handle }, addedAt: 1, sourceByteHash };
    return { id: 'p1', name: 'Shop', createdAt: 1, updatedAt: 2, documents: [doc, other] };
  }
  async function stored(): Promise<LibraryProject> {
    const loaded = await loadProject('p1');
    if (!loaded) throw new Error('project missing');
    return withLibraryThumbnailDataUrls(loaded);
  }

  function stubDb(): void {
    vi.stubGlobal('indexedDB', new IDBFactory());
    vi.stubGlobal('IDBKeyRange', IDBKeyRange);
  }

  it('writes the upright size and thumbnail and leaves the other photos alone', async () => {
    stubDb();
    await saveProject(project(2400, 1600));
    await reconcileSidewaysRecord('p1', fix, NEW_THUMB);
    const after = await stored();
    const doc = after.documents.find((d) => d.id === 'd1')!;
    expect({ w: doc.width, h: doc.height, t: doc.thumbnail }).toEqual({ w: 1600, h: 2400, t: NEW_THUMB });
    expect(after.documents.find((d) => d.id === 'd2')).toMatchObject({ width: 10, height: 20, thumbnail: null });
  });

  it('advances project.updatedAt like every other project write, so sync fences see the change', async () => {
    stubDb();
    await saveProject(project(2400, 1600));
    await reconcileSidewaysRecord('p1', fix, NEW_THUMB);
    expect((await loadProject('p1'))!.updatedAt).toBeGreaterThan(2);
  });

  it('a stop after the thumbnail write is finished by the next run', async () => {
    stubDb();
    await saveProject(project(2400, 1600));
    // The thumbnail landed; the size write did not. The size is still sideways, so the next add re-proves it.
    await replaceProjectDocumentThumbnail('p1', 'd1', () => true, NEW_THUMB);
    expect((await stored()).documents.find((d) => d.id === 'd1')).toMatchObject({ width: 2400, height: 1600, thumbnail: NEW_THUMB });
    await reconcileSidewaysRecord('p1', fix, NEW_THUMB);
    const doc = (await stored()).documents.find((d) => d.id === 'd1')!;
    expect({ w: doc.width, h: doc.height, t: doc.thumbnail }).toEqual({ w: 1600, h: 2400, t: NEW_THUMB });
  });

  it('changes nothing when the stored record is no longer the sideways copy of this file', async () => {
    stubDb();
    await saveProject(project(2400, 1600, 'b'.repeat(64)));
    await reconcileSidewaysRecord('p1', fix, NEW_THUMB);
    const doc = (await stored()).documents.find((d) => d.id === 'd1')!;
    expect({ w: doc.width, h: doc.height, t: doc.thumbnail }).toEqual({ w: 2400, h: 1600, t: OLD_THUMB });
  });

  it('writes nothing when no new thumbnail could be made, so the next add finishes it', async () => {
    stubDb();
    await saveProject(project(2400, 1600));
    await reconcileSidewaysRecord('p1', fix, null);
    const doc = (await stored()).documents.find((d) => d.id === 'd1')!;
    expect({ w: doc.width, h: doc.height, t: doc.thumbnail }).toEqual({ w: 2400, h: 1600, t: OLD_THUMB });
  });
});
