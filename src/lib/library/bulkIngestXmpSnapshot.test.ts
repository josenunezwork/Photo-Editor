import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { sha256Blob, sha256Bytes } from '@/lib/automation/core/digest';
import type { PixelBuffer } from '@/lib/export/exportFormats';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';

// The decoder is mocked: it returns the upright pixels the open path produces now that XMP-only
// orientation is applied. Storage is real (fake IndexedDB), so the stored snapshot bytes are real.
const openImageFile = vi.hoisted(() => vi.fn());
vi.mock('@/lib/image/open', () => ({ openImageFile }));

import { buildExistingPhotoCandidateIndex, normalizeExactFileName, proveDuplicateStoredCopy, reconcileSidewaysRecord } from './bulkIngestDuplicates';
import { ingestFilesToProject } from './bulkIngest';
import { loadProject, loadTileMaintenanceRecords, saveProject, withLibraryThumbnailDataUrls } from './libraryDb';
import { loadProjectDocumentSnapshot, saveProjectDocumentSnapshotAtIdV1 } from './projectDocuments';
import type { LibraryDocumentRef, LibraryProject } from './types';

const latin1 = (t: string) => Array.from(t, c => c.charCodeAt(0));
const seg = (m: number, p: readonly number[]) => [0xff, m, (p.length + 2) >> 8, (p.length + 2) & 0xff, ...p];
const xmp = (v: number) => seg(0xe1, latin1(`http://ns.adobe.com/xap/1.0/\0<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:Description xmlns:tiff="http://ns.adobe.com/tiff/1.0/" tiff:Orientation="${v}"/></x:xmpmeta>`));
// Stored 6 wide x 4 high; orientation 6 makes it 4 wide x 6 high.
const frame = [...seg(0xc0, [8, 0x00, 0x04, 0x00, 0x06, 1, 1, 0x11, 0]), ...seg(0xda, [1, 1, 0, 0, 63, 0]), 1, 2, 3, 0xff, 0xd9];
const jpegFile = (orientation: number) => new File([Uint8Array.from([0xff, 0xd8, ...xmp(orientation), ...frame])], 'big.jpg', { type: 'image/jpeg' });

function pixels(width: number, height: number, seed: number): PixelBuffer {
  return { width, height, data: Uint8Array.from({ length: width * height * 4 }, (_, index) => (index * 7 + seed) % 256) };
}
const SIDEWAYS = pixels(6, 4, 11);
const UPRIGHT = pixels(4, 6, 29);
const OLD_THUMB = 'data:image/png;base64,b2xk';
const NEW_THUMB = 'data:image/png;base64,bmV3';

/** Saves a single-layer snapshot of `composite`, as the import path does, under `tileDocumentId`. */
async function saveImport(composite: PixelBuffer, tileDocumentId: string) {
  const layer = createRasterLayer({ name: 'big', width: composite.width, height: composite.height });
  const document = createDocument({ name: 'big', width: composite.width, height: composite.height, layers: [layer], activeLayerId: layer.id });
  const saved = await saveProjectDocumentSnapshotAtIdV1({
    document, composite, readLayerPixels: (candidate) => (candidate.id === layer.id ? composite : null), readMaskPixels: () => null,
  }, tileDocumentId);
  return { saved, revision: document.revision, compositeHash: await sha256Bytes(composite.data) };
}

/** A project holding the record main wrote for `file`: an untouched import snapshot of `composite`. */
async function storeImportRecord(file: File, composite: PixelBuffer, headTile = 'old-tile'): Promise<LibraryDocumentRef> {
  const imported = await saveImport(composite, 'old-tile');
  const head = headTile === 'old-tile' ? imported : await saveImport(pixels(composite.width, composite.height, 3), headTile);
  const sourceByteHash = await sha256Blob(file);
  const doc: LibraryDocumentRef = {
    id: 'd1', title: 'big', width: composite.width, height: composite.height, layerCount: 1, thumbnail: OLD_THUMB,
    source: { kind: 'snapshot', tileDocumentId: headTile, fidelity: head.saved.fidelity },
    addedAt: 1, revisionAtAdd: imported.revision, storageBytes: imported.saved.estimatedBytes, sourceByteHash,
    importedSnapshot: {
      tileDocumentId: 'old-tile', revision: imported.revision, sourceByteHash, byteLength: file.size,
      compositeHash: imported.compositeHash, sourceFilename: 'big.jpg',
    },
  };
  const other: LibraryDocumentRef = {
    id: 'd2', title: 'other', width: 10, height: 20, layerCount: 1, thumbnail: null,
    source: { kind: 'placeholder', reason: 'remote-pending' } as LibraryDocumentRef['source'], addedAt: 2,
  };
  const project: LibraryProject = { id: 'p1', name: 'Shop', createdAt: 1, updatedAt: 2, documents: [doc, other] };
  await saveProject(project);
  return doc;
}

async function storedDoc(): Promise<LibraryDocumentRef> {
  const loaded = await loadProject('p1');
  if (!loaded) throw new Error('project missing');
  return (await withLibraryThumbnailDataUrls(loaded)).documents.find((doc) => doc.id === 'd1')!;
}

async function currentDocuments(): Promise<readonly LibraryDocumentRef[]> {
  return (await loadProject('p1'))!.documents;
}

/** Proves the file against the stored record, exactly as a re-add does. */
async function prove(file: File) {
  const docs = await currentDocuments();
  const candidates = buildExistingPhotoCandidateIndex(docs)?.get(normalizeExactFileName(file.name)) ?? [];
  return proveDuplicateStoredCopy({ file }, 'raster', await sha256Blob(file), candidates, currentDocuments, undefined as never);
}

/** Re-adds the file: proof, then the correction, as `ingestOne` runs them. */
async function reAdd(file: File) {
  const verdict = await prove(file);
  if (verdict.sidewaysRecord) await reconcileSidewaysRecord('p1', verdict.sidewaysRecord, NEW_THUMB);
  return verdict;
}

async function expectUpright(file: File): Promise<void> {
  const doc = await storedDoc();
  expect({ w: doc.width, h: doc.height, t: doc.thumbnail }).toEqual({ w: 4, h: 6, t: NEW_THUMB });
  expect(doc.source.kind).toBe('snapshot');
  const tile = (doc.source as { tileDocumentId: string }).tileDocumentId;
  expect(tile).not.toBe('old-tile');
  const loaded = await loadProjectDocumentSnapshot(tile);
  expect({ w: loaded?.composite.width, h: loaded?.composite.height }).toEqual({ w: 4, h: 6 });
  expect(Array.from(loaded!.composite.data)).toEqual(Array.from(UPRIGHT.data));
  expect(doc.importedSnapshot).toEqual({
    tileDocumentId: tile, revision: doc.revisionAtAdd, sourceByteHash: await sha256Blob(file), byteLength: file.size,
    compositeHash: await sha256Bytes(UPRIGHT.data), sourceFilename: 'big.jpg',
  });
  expect((await loadProject('p1'))!.documents.find((d) => d.id === 'd2')).toMatchObject({ width: 10, height: 20 });
  // Corrected, the record is an ordinary upright import: the next add is a plain duplicate.
  expect(await prove(file)).toEqual({ duplicate: true });
}

beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('IDBKeyRange', IDBKeyRange);
  openImageFile.mockReset();
  openImageFile.mockImplementation(async () => ({ width: 4, height: 6, originalWidth: 4, originalHeight: 6, pixels: UPRIGHT }));
});

afterEach(() => { vi.unstubAllGlobals(); });

describe('a snapshot record main stored sideways for an XMP-only-oriented JPEG', () => {
  it('is reconciled: the stored pixels, size, thumbnail and provenance become upright', async () => {
    const file = jpegFile(6);
    await storeImportRecord(file, SIDEWAYS);
    const verdict = await reAdd(file);
    expect(verdict.duplicate).toBe(true);
    expect(verdict.sidewaysRecord).toMatchObject({ docId: 'd1', storedWidth: 6, storedHeight: 4, snapshot: { tileDocumentId: 'old-tile' } });
    await expectUpright(file);
    // The old sideways head is journaled for reclaim like any replaced head; nothing else is.
    const maintenance = await loadTileMaintenanceRecords();
    expect(maintenance.map((record) => [record.tileDocumentId, record.phase])).toEqual([['old-tile', 'candidate']]);
  });

  it('is reconciled through a whole re-add, counted as already in the project', async () => {
    const file = jpegFile(6);
    const doc = await storeImportRecord(file, SIDEWAYS);
    vi.stubGlobal('document', { createElement: () => ({ width: 0, height: 0, getContext: () => ({ putImageData: () => undefined, drawImage: () => undefined }), toDataURL: () => NEW_THUMB }) });
    vi.stubGlobal('ImageData', class { constructor(readonly data: Uint8ClampedArray, readonly width: number, readonly height: number) {} });
    const summary = await ingestFilesToProject([{ file }], 'p1', {
      addDocumentToProject: async () => { throw new Error('must not add'); },
      readConcurrency: 1,
      createDecodeSession: () => ({ decode: undefined as never, dispose: () => undefined }),
    }, { existingDocuments: [doc] });
    expect(summary).toMatchObject({ added: 0, alreadyInProject: 1 });
    await expectUpright(file);
  });

  it('an already-upright untouched record is a plain duplicate and nothing is written', async () => {
    const file = jpegFile(6);
    await storeImportRecord(file, UPRIGHT);
    const before = await loadProject('p1');
    expect(await reAdd(file)).toEqual({ duplicate: true });
    expect(await loadProject('p1')).toEqual(before);
    expect((await storedDoc()).thumbnail).toBe(OLD_THUMB);
  });

  it('an edited document is refused: its head is no longer the import, so the file imports instead', async () => {
    const file = jpegFile(6);
    // The head moved to an edited snapshot while the import provenance still names the old one.
    await storeImportRecord(file, SIDEWAYS, 'edited-tile');
    const before = await loadProject('p1');
    const verdict = await reAdd(file);
    expect(verdict.duplicate).toBe(false);
    expect(verdict.sidewaysRecord).toBeUndefined();
    expect(await loadProject('p1')).toEqual(before);
  });

  it('an edited document is refused at the row write too, and the fresh snapshot is not kept', async () => {
    const file = jpegFile(6);
    await storeImportRecord(file, SIDEWAYS);
    const verdict = await prove(file);
    expect(verdict.sidewaysRecord?.snapshot).toBeDefined();
    // Between the proof and the correction, the photo's head is replaced by an edit.
    const edited = await saveImport(pixels(6, 4, 5), 'edited-tile');
    const project = (await loadProject('p1'))!;
    await saveProject({ ...project, documents: project.documents.map((doc) => (doc.id === 'd1'
      ? { ...doc, source: { kind: 'snapshot', tileDocumentId: 'edited-tile', fidelity: edited.saved.fidelity } }
      : doc)) });
    const before = await loadProject('p1');
    await reconcileSidewaysRecord('p1', verdict.sidewaysRecord!, NEW_THUMB);
    expect(await loadProject('p1')).toEqual(before);
    const provisioning = (await loadTileMaintenanceRecords()).filter((record) => record.phase === 'provisioning');
    expect(provisioning).toEqual([]);
  });

  it('a file whose bytes differ from the import is never matched', async () => {
    await storeImportRecord(jpegFile(6), SIDEWAYS);
    const before = await loadProject('p1');
    const verdict = await reAdd(jpegFile(8));
    expect(verdict.duplicate).toBe(false);
    expect(await loadProject('p1')).toEqual(before);
  });

  it('a stop after the upright snapshot was saved but before the row write is finished by the next add', async () => {
    const file = jpegFile(6);
    await storeImportRecord(file, SIDEWAYS);
    // The first attempt's snapshot write landed; its row write did not.
    await saveImport(UPRIGHT, 'orphan-tile');
    const mid = await storedDoc();
    expect({ w: mid.width, h: mid.height, t: mid.thumbnail, tile: (mid.source as { tileDocumentId: string }).tileDocumentId })
      .toEqual({ w: 6, h: 4, t: OLD_THUMB, tile: 'old-tile' });
    expect((await prove(file)).sidewaysRecord?.snapshot?.tileDocumentId).toBe('old-tile');
    await reAdd(file);
    await expectUpright(file);
    expect((mid.source as { tileDocumentId: string }).tileDocumentId).toBe('old-tile');
    // The unreferenced snapshot stays reserved, so tile maintenance reclaims it.
    const orphan = (await loadTileMaintenanceRecords()).find((record) => record.tileDocumentId === 'orphan-tile');
    expect(orphan?.phase).toBe('provisioning');
    expect((await storedDoc()).source).not.toMatchObject({ tileDocumentId: 'orphan-tile' });
  });
});
