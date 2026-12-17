import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { sha256Blob, sha256Bytes } from '@/lib/automation/core/digest';
import type { PixelBuffer } from '@/lib/export/encode';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';

// Review round 2 of the sideways-snapshot correction: a copy whose proof began before the row was
// set upright (by another copy in the same batch, or by another tab) still counts as already in the
// project. Storage is real (fake IndexedDB); the decoder is mocked.
const openImageFile = vi.hoisted(() => vi.fn());
vi.mock('@/lib/image/open', () => ({ openImageFile }));

import { ingestFilesToProject } from './bulkIngest';
import { loadProject, loadTileMaintenanceRecords, saveProject } from './libraryDb';
import { saveProjectDocumentSnapshotAtIdV1 } from './projectDocuments';
import type { LibraryDocumentRef, LibraryProject } from './types';

const latin1 = (t: string) => Array.from(t, c => c.charCodeAt(0));
const seg = (m: number, p: readonly number[]) => [0xff, m, (p.length + 2) >> 8, (p.length + 2) & 0xff, ...p];
const xmp = (v: number) => seg(0xe1, latin1(`http://ns.adobe.com/xap/1.0/\0<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:Description xmlns:tiff="http://ns.adobe.com/tiff/1.0/" tiff:Orientation="${v}"/></x:xmpmeta>`));
// The frame is 6 wide x 4 high; orientation 6 makes it 4 wide x 6 high.
const frame = [...seg(0xc0, [8, 0x00, 0x04, 0x00, 0x06, 1, 1, 0x11, 0]), ...seg(0xda, [1, 1, 0, 0, 63, 0]), 1, 2, 3, 0xff, 0xd9];
const jpegFile = () => new File([Uint8Array.from([0xff, 0xd8, ...xmp(6), ...frame])], 'big.jpg', { type: 'image/jpeg' });

function pixels(width: number, height: number, seed: number): PixelBuffer {
  return { width, height, data: Uint8Array.from({ length: width * height * 4 }, (_, index) => (index * 7 + seed) % 256) };
}
const SIDEWAYS = pixels(6, 4, 11);
const UPRIGHT = pixels(4, 6, 29);
const OLD_THUMB = 'data:image/png;base64,b2xk';
const NEW_THUMB = 'data:image/png;base64,bmV3';
const uprightDecode = () => ({ width: 4, height: 6, originalWidth: 4, originalHeight: 6, pixels: UPRIGHT });

async function saveImport(composite: PixelBuffer, tileDocumentId: string) {
  const layer = createRasterLayer({ name: 'big', width: composite.width, height: composite.height });
  const document = createDocument({ name: 'big', width: composite.width, height: composite.height, layers: [layer], activeLayerId: layer.id });
  const saved = await saveProjectDocumentSnapshotAtIdV1({
    document, composite, readLayerPixels: (candidate) => (candidate.id === layer.id ? composite : null), readMaskPixels: () => null,
  }, tileDocumentId);
  return { saved, revision: document.revision, compositeHash: await sha256Bytes(composite.data) };
}

async function storeImportRecord(file: File): Promise<LibraryDocumentRef> {
  const imported = await saveImport(SIDEWAYS, 'old-tile');
  const sourceByteHash = await sha256Blob(file);
  const doc: LibraryDocumentRef = {
    id: 'd1', title: 'big', width: 6, height: 4, layerCount: 1, thumbnail: OLD_THUMB,
    source: { kind: 'snapshot', tileDocumentId: 'old-tile', fidelity: imported.saved.fidelity },
    addedAt: 1, revisionAtAdd: imported.revision, storageBytes: imported.saved.estimatedBytes, sourceByteHash,
    importedSnapshot: {
      tileDocumentId: 'old-tile', revision: imported.revision, sourceByteHash, byteLength: file.size,
      compositeHash: imported.compositeHash, sourceFilename: 'big.jpg',
    },
  };
  const project: LibraryProject = { id: 'p1', name: 'Shop', createdAt: 1, updatedAt: 2, documents: [doc] };
  await saveProject(project);
  return doc;
}

function stubCanvas(): void {
  vi.stubGlobal('document', { createElement: () => ({ width: 0, height: 0, getContext: () => ({ putImageData: () => undefined, drawImage: () => undefined }), toDataURL: () => NEW_THUMB }) });
  vi.stubGlobal('ImageData', class { constructor(readonly data: Uint8ClampedArray, readonly width: number, readonly height: number) {} });
}

const depsFor = (added: LibraryDocumentRef[], readConcurrency: number) => ({
  addDocumentToProject: async (_id: string, ref: LibraryDocumentRef) => { added.push(ref); },
  readConcurrency,
  createDecodeSession: () => ({ decode: undefined as never, dispose: () => undefined }),
});

async function raceTwoCopies(): Promise<void> {
  const file = jpegFile();
  const doc = await storeImportRecord(file);
  stubCanvas();
  let calls = 0;
  openImageFile.mockImplementation(async () => {
    calls += 1;
    // The second copy's proof decode returns only once the first copy has set the row upright.
    if (calls === 2) {
      for (let i = 0; i < 400 && (await loadProject('p1'))!.documents[0]!.width !== 4; i += 1) {
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
    }
    return uprightDecode();
  });
  const added: LibraryDocumentRef[] = [];
  const summary = await ingestFilesToProject([{ file: jpegFile() }, { file: jpegFile() }], 'p1', depsFor(added, 2), { existingDocuments: [doc] });

  expect(added).toEqual([]);
  expect(summary).toMatchObject({ added: 0, alreadyInProject: 2 });
  const documents = (await loadProject('p1'))!.documents;
  expect(documents).toHaveLength(1);
  expect(documents[0]).toMatchObject({ id: 'd1', width: 4, height: 6 });
  // One correction: one decode per copy's proof and one for the single reconcile.
  expect(calls).toBe(3);
  const records = await loadTileMaintenanceRecords();
  expect(records.filter((record) => record.phase === 'provisioning')).toEqual([]);
  expect(records.filter((record) => record.tileDocumentId === 'old-tile')).toHaveLength(1);
}

beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('IDBKeyRange', IDBKeyRange);
  openImageFile.mockReset();
  openImageFile.mockImplementation(async () => uprightDecode());
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('sideways snapshot copies proven while the row turns upright', () => {
  it('two copies at readConcurrency 2: the second proof outlasts the first copy\'s correction, both are already in the project', async () => {
    await raceTwoCopies();
  });

  it('the same race again, with a remembered upright row from an earlier correction in this tab that no longer exists', async () => {
    // The first case left this tab remembering an upright row whose snapshot is not in this fresh storage.
    await raceTwoCopies();
  });

  it('a drop listing the row as it was before another tab set it upright is already in the project', async () => {
    const file = jpegFile();
    const doc = await storeImportRecord(file);
    stubCanvas();
    // Another tab corrected the row; this tab never remembered it.
    const upright = await saveImport(UPRIGHT, 'peer-upright-tile');
    const project = (await loadProject('p1'))!;
    await saveProject({
      ...project,
      updatedAt: 500,
      documents: [{
        ...doc,
        width: 4,
        height: 6,
        thumbnail: NEW_THUMB,
        source: { kind: 'snapshot', tileDocumentId: 'peer-upright-tile', fidelity: upright.saved.fidelity },
        revisionAtAdd: upright.revision,
        storageBytes: upright.saved.estimatedBytes,
        importedSnapshot: { ...doc.importedSnapshot!, tileDocumentId: 'peer-upright-tile', revision: upright.revision, compositeHash: upright.compositeHash },
      }],
    });
    const before = JSON.stringify(await loadProject('p1'));

    const added: LibraryDocumentRef[] = [];
    const summary = await ingestFilesToProject([{ file }], 'p1', depsFor(added, 1), { existingDocuments: [doc] });

    expect(added).toEqual([]);
    expect(summary).toMatchObject({ added: 0, alreadyInProject: 1 });
    expect(JSON.stringify(await loadProject('p1'))).toBe(before);
  });

  it('a row edited after the listing is not proven by the retry', async () => {
    const file = jpegFile();
    const doc = await storeImportRecord(file);
    stubCanvas();
    const project = (await loadProject('p1'))!;
    await saveProject({ ...project, documents: [{ ...doc, layerCount: 2 }] });

    const added: LibraryDocumentRef[] = [];
    const summary = await ingestFilesToProject([{ file }], 'p1', depsFor(added, 1), { existingDocuments: [doc] });

    expect(added).toHaveLength(1);
    expect(summary).toMatchObject({ added: 1 });
  });
});
