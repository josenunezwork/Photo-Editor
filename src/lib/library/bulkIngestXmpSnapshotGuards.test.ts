import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { sha256Blob, sha256Bytes } from '@/lib/automation/core/digest';
import type { PixelBuffer } from '@/lib/export/exportFormats';
import { PROCESS_RESOURCE_NAMES, scopedResourceName } from '@/lib/platform/resourceScope';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';

// Review round 1 of the sideways-snapshot correction: each case below is a way the correction wrote
// a row it must not write (or missed one it must). Storage is real (fake IndexedDB); the decoder is mocked.
const openImageFile = vi.hoisted(() => vi.fn());
vi.mock('@/lib/image/open', () => ({ openImageFile }));

import { ingestFilesToProject } from './bulkIngest';
import { buildExistingPhotoCandidateIndex, normalizeExactFileName, proveDuplicateStoredCopy, reconcileSidewaysRecord, type SidewaysRecordFix } from './bulkIngestDuplicates';
import {
  adoptRemoteProjectIfCurrentV1,
  beginProjectSyncConsentV1,
  loadProject,
  loadTileMaintenanceRecords,
  mutateProject,
  readProjectSyncAuthorityV1,
  saveProject,
  withLibraryThumbnailDataUrls,
} from './libraryDb';
import { saveProjectDocumentSnapshotAtIdV1 } from './projectDocuments';
import { projectPhotoLockKey, syncOpenProjectPhotoLocks } from './projectPhotoOpenLock';
import type { LibraryDocumentRef, LibraryProject } from './types';

const ACCOUNT = '11111111-1111-4111-8111-111111111111';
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

async function storeImportRecord(file: File, composite: PixelBuffer): Promise<LibraryDocumentRef> {
  const layer = createRasterLayer({ name: 'big', width: composite.width, height: composite.height });
  const document = createDocument({ name: 'big', width: composite.width, height: composite.height, layers: [layer], activeLayerId: layer.id });
  const saved = await saveProjectDocumentSnapshotAtIdV1({
    document, composite, readLayerPixels: (candidate) => (candidate.id === layer.id ? composite : null), readMaskPixels: () => null,
  }, 'old-tile');
  const sourceByteHash = await sha256Blob(file);
  const doc: LibraryDocumentRef = {
    id: 'd1', title: 'big', width: composite.width, height: composite.height, layerCount: 1, thumbnail: OLD_THUMB,
    source: { kind: 'snapshot', tileDocumentId: 'old-tile', fidelity: saved.fidelity },
    addedAt: 1, revisionAtAdd: document.revision, storageBytes: saved.estimatedBytes, sourceByteHash,
    importedSnapshot: {
      tileDocumentId: 'old-tile', revision: document.revision, sourceByteHash, byteLength: file.size,
      compositeHash: await sha256Bytes(composite.data), sourceFilename: 'big.jpg',
    },
  };
  const project: LibraryProject = { id: 'p1', name: 'Shop', createdAt: 1, updatedAt: 2, documents: [doc] };
  await saveProject(project);
  return doc;
}

async function storedDoc(): Promise<LibraryDocumentRef> {
  return (await withLibraryThumbnailDataUrls((await loadProject('p1'))!)).documents.find((doc) => doc.id === 'd1')!;
}

async function prove(file: File) {
  const docs = (await loadProject('p1'))!.documents;
  const candidates = buildExistingPhotoCandidateIndex(docs)?.get(normalizeExactFileName(file.name)) ?? [];
  return proveDuplicateStoredCopy({ file }, 'raster', await sha256Blob(file), candidates, async () => (await loadProject('p1'))?.documents ?? null, undefined as never);
}

/** Proves the sideways record, failing the test if the proof does not hand it over. */
async function provenFix(file: File): Promise<SidewaysRecordFix> {
  const verdict = await prove(file);
  expect(verdict.sidewaysRecord?.snapshot).toBeDefined();
  return verdict.sidewaysRecord!;
}

/** No fresh snapshot outlives a refused correction, and the old head is not journaled. */
async function expectNothingJournaled(): Promise<void> {
  expect(await loadTileMaintenanceRecords()).toEqual([]);
}

function stubCanvas(): void {
  vi.stubGlobal('document', { createElement: () => ({ width: 0, height: 0, getContext: () => ({ putImageData: () => undefined, drawImage: () => undefined }), toDataURL: () => NEW_THUMB }) });
  vi.stubGlobal('ImageData', class { constructor(readonly data: Uint8ClampedArray, readonly width: number, readonly height: number) {} });
}

beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('IDBKeyRange', IDBKeyRange);
  openImageFile.mockReset();
  openImageFile.mockImplementation(async () => ({ width: 4, height: 6, originalWidth: 4, originalHeight: 6, pixels: UPRIGHT }));
});

afterEach(() => {
  syncOpenProjectPhotoLocks(new Set());
  vi.unstubAllGlobals();
});

describe('the sideways snapshot correction, review round 1', () => {
  it('F1: advances project.updatedAt, so a sync fence read before the correction conflicts', async () => {
    const file = jpegFile();
    await storeImportRecord(file, SIDEWAYS);
    await beginProjectSyncConsentV1(ACCOUNT, 'p1');
    const authority = await readProjectSyncAuthorityV1(ACCOUNT, 'p1');
    expect(authority.status).toBe('enabled');
    if (authority.status !== 'enabled') return;

    await reconcileSidewaysRecord('p1', await provenFix(file), NEW_THUMB);
    expect((await storedDoc()).width).toBe(4);
    expect((await loadProject('p1'))!.updatedAt).toBeGreaterThan(2);

    // A remote pull fenced before the correction must not replace the corrected project.
    const adoption = await adoptRemoteProjectIfCurrentV1(authority.fence, (fresh) => ({ ...fresh, documents: [], updatedAt: 500 }));
    expect(adoption).toMatchObject({ status: 'conflict', reason: 'project-changed' });
    expect((await loadProject('p1'))!.documents).toHaveLength(1);
  });

  it('F2: a project moved to Recently deleted while the file decodes is left alone', async () => {
    const file = jpegFile();
    await storeImportRecord(file, SIDEWAYS);
    const fix = await provenFix(file);
    let trashed = null as LibraryProject | null;
    openImageFile.mockImplementationOnce(async () => {
      await mutateProject('p1', (project) => ({ ...project, deletedAt: 500, updatedAt: 500 }), 'not-the-person');
      trashed = await loadProject('p1');
      return { width: 4, height: 6, originalWidth: 4, originalHeight: 6, pixels: UPRIGHT };
    });
    await reconcileSidewaysRecord('p1', fix, NEW_THUMB);
    expect(trashed).not.toBeNull();
    expect(await loadProject('p1')).toEqual(trashed);
    await expectNothingJournaled();
  });

  it('F3a: a photo open in an editor in another tab is not rewritten under it', async () => {
    const file = jpegFile();
    await storeImportRecord(file, SIDEWAYS);
    const fix = await provenFix(file);
    // Another tab holds the shared open lock on (p1, d1): every head writer refuses while it does.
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
    await expectNothingJournaled();
    // Left sideways: once the editor closes, the next add proves it again and finishes.
    vi.stubGlobal('navigator', {});
    expect((await prove(file)).sidewaysRecord?.snapshot?.tileDocumentId).toBe('old-tile');
  });

  it('F3b: a photo open in an editor in this tab is not rewritten under it', async () => {
    const file = jpegFile();
    await storeImportRecord(file, SIDEWAYS);
    const fix = await provenFix(file);
    syncOpenProjectPhotoLocks(new Set([projectPhotoLockKey('p1', 'd1')]));
    const before = await loadProject('p1');
    await reconcileSidewaysRecord('p1', fix, NEW_THUMB);
    expect(await loadProject('p1')).toEqual(before);
    await expectNothingJournaled();
  });

  it('F4: an upright record is never replaced by a decode that returns the raw sideways frame', async () => {
    const file = jpegFile();
    await storeImportRecord(file, UPRIGHT); // stored 4x6: already upright
    openImageFile.mockImplementation(async () => ({ width: 6, height: 4, originalWidth: 6, originalHeight: 4, pixels: SIDEWAYS }));
    const before = await loadProject('p1');
    const verdict = await prove(file);
    expect(verdict.sidewaysRecord).toBeUndefined();
    if (verdict.sidewaysRecord) await reconcileSidewaysRecord('p1', verdict.sidewaysRecord, NEW_THUMB);
    expect(await loadProject('p1')).toEqual(before);
  });

  it('F4: the correction itself re-checks the frame, so a fix whose stored size is not the frame writes nothing', async () => {
    const file = jpegFile();
    await storeImportRecord(file, UPRIGHT);
    // A fix claiming the upright 4x6 record is the sideways one (as a raw-frame decode would prove).
    const loaded = (await loadProject('p1'))!.documents[0]!;
    const imported = loaded.importedSnapshot!;
    const fix: SidewaysRecordFix = {
      docId: 'd1', sourceByteHash: imported.sourceByteHash, storedWidth: 4, storedHeight: 6,
      meta: { title: 'big', width: 6, height: 4, layerCount: 1, thumbnailSource: null },
      snapshot: { tileDocumentId: 'old-tile', revision: imported.revision, byteLength: imported.byteLength, compositeHash: imported.compositeHash, file, kind: 'raster' },
    };
    openImageFile.mockImplementation(async () => ({ width: 6, height: 4, originalWidth: 6, originalHeight: 4, pixels: SIDEWAYS }));
    const before = await loadProject('p1');
    await reconcileSidewaysRecord('p1', fix, NEW_THUMB);
    expect(await loadProject('p1')).toEqual(before);
    await expectNothingJournaled();
  });

  it('F5: with no thumbnail the whole correction is refused, so the next add still finds it sideways', async () => {
    const file = jpegFile();
    await storeImportRecord(file, SIDEWAYS);
    const fix = await provenFix(file);
    const before = await loadProject('p1');
    await reconcileSidewaysRecord('p1', fix, null);
    expect(await loadProject('p1')).toEqual(before);
    await expectNothingJournaled();
    expect((await prove(file)).sidewaysRecord?.snapshot?.tileDocumentId).toBe('old-tile');
  });

  it('F8: a second copy of the file in the same batch is still proven already in the project', async () => {
    const file = jpegFile();
    const doc = await storeImportRecord(file, SIDEWAYS);
    stubCanvas();
    const added: LibraryDocumentRef[] = [];
    const summary = await ingestFilesToProject([{ file }, { file }], 'p1', {
      addDocumentToProject: async (_id, ref) => { added.push(ref); },
      readConcurrency: 1,
      createDecodeSession: () => ({ decode: undefined as never, dispose: () => undefined }),
    }, { existingDocuments: [doc] });
    expect(added).toEqual([]);
    expect(summary).toMatchObject({ added: 0, alreadyInProject: 2 });
    expect((await storedDoc()).width).toBe(4);
  });

  it('F8: a later drop that still lists the pre-correction row is proven already in the project', async () => {
    const file = jpegFile();
    const doc = await storeImportRecord(file, SIDEWAYS);
    stubCanvas();
    const added: LibraryDocumentRef[] = [];
    const deps = {
      addDocumentToProject: async (_id: string, ref: LibraryDocumentRef) => { added.push(ref); },
      readConcurrency: 1,
      createDecodeSession: () => ({ decode: undefined as never, dispose: () => undefined }),
    };
    expect(await ingestFilesToProject([{ file }], 'p1', deps, { existingDocuments: [doc] })).toMatchObject({ added: 0, alreadyInProject: 1 });
    // The library store still holds the row as it was before the correction.
    expect(await ingestFilesToProject([{ file }], 'p1', deps, { existingDocuments: [doc] })).toMatchObject({ added: 0, alreadyInProject: 1 });
    expect(added).toEqual([]);
  });
});
