import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { uint8ArrayToArrayBuffer, type PixelBuffer } from '@/lib/export/exportFormats';
import { float32BitsToHalfBits } from '@/engine/gl/rawTextureSnapshot';
import { PROJECT_IMPORT_RESULT_COPY } from '@/ui/projects/projectImportResultCopy';
import { IMPORT_RESULTS_REVIEW_LABEL } from './bulkIngestSummary';

import type { LibraryDocumentRef } from './types';
import { PROJECT_SNAPSHOT_RECORD_BYTES_MESSAGE } from './libraryRecordGuards';
import { LIBRARY_PROJECT_DOCUMENT_LIMIT_MESSAGE, MAX_LIBRARY_THUMBNAIL_BYTES } from './libraryDb';

// The decode/parse/persist collaborators are mocked so the ingest logic — dispatch,
// handle-vs-snapshot strategy, sequencing, and summary counts — is exercised in a
// DOM-less node env with no real canvas or IndexedDB.
vi.mock('@/lib/image/open', () => ({ openImageFile: vi.fn() }));
vi.mock('@/lib/project/photoshop', () => ({ parsePhotoshopFile: vi.fn(), readPhotoshopHandleSummary: vi.fn() }));
vi.mock('@/lib/project/gimpshop', async (original) => ({ ...await original<typeof import('@/lib/project/gimpshop')>(), parseGimpshopProject: vi.fn() }));
vi.mock('@/lib/project/openRaster', () => ({ parseOpenRasterFile: vi.fn() }));
vi.mock('./syncArchive', () => ({ decodePngToPixels: vi.fn(), decodeInterchangePngToPixels: vi.fn() }));
vi.mock('./projectDocuments', () => ({
  saveProjectDocumentSnapshotAtIdV1: vi.fn(),
  discardFreshProjectDocumentSnapshotV1: vi.fn(),
  loadProjectDocumentSnapshot: vi.fn(),
}));

import { openImageFile } from '@/lib/image/open';
import { parsePhotoshopFile, readPhotoshopHandleSummary } from '@/lib/project/photoshop';
import { parseGimpshopProject } from '@/lib/project/gimpshop';
import { parseOpenRasterFile } from '@/lib/project/openRaster';

import { decodePngToPixels } from './syncArchive';
import {
  discardFreshProjectDocumentSnapshotV1,
  loadProjectDocumentSnapshot,
  saveProjectDocumentSnapshotAtIdV1,
} from './projectDocuments';
import {
  discardIngestedSnapshots,
  INGEST_SKIP_REASONS,
  INGEST_WRITE_BATCH,
  ingestFilesToProject,
  ingestStoppedSummary,
  ingestSummaryToast,
  isIngestableFileName,
  saveIngestFileSnapshot,
  type IngestDeps,
  type IngestSource,
  type IngestSummary,
} from './bulkIngest';

import { photosArriving } from './photosArriving';
import { appendProjectDocuments, mutateProject, saveProject } from './libraryDb';
import { IDBFactory } from 'fake-indexeddb';

const openImageFileMock = vi.mocked(openImageFile);
const parsePhotoshopFileMock = vi.mocked(parsePhotoshopFile);
const readPhotoshopHandleSummaryMock = vi.mocked(readPhotoshopHandleSummary);
const parseGimpshopProjectMock = vi.mocked(parseGimpshopProject);
const parseOpenRasterFileMock = vi.mocked(parseOpenRasterFile);
const decodePngToPixelsMock = vi.mocked(decodePngToPixels);
const saveSnapshotMock = vi.mocked(saveProjectDocumentSnapshotAtIdV1);
const discardSnapshotMock = vi.mocked(discardFreshProjectDocumentSnapshotV1);
const loadSnapshotMock = vi.mocked(loadProjectDocumentSnapshot);

function makeFile(name: string): File {
  return new File([new Uint8Array([1, 2, 3, 4])], name, { type: 'application/octet-stream' });
}

function pixels(width: number, height: number, seed = 0): PixelBuffer {
  return { width, height, data: new Uint8Array(width * height * 4).fill(seed) };
}

function captureRefs(
  currentDocuments?: readonly LibraryDocumentRef[] | (() => readonly LibraryDocumentRef[] | null),
): { deps: IngestDeps; refs: LibraryDocumentRef[] } {
  const refs: LibraryDocumentRef[] = [];
  return {
    refs,
    deps: {
      addDocumentToProject: vi.fn(async (_projectId: string, ref: LibraryDocumentRef) => {
        refs.push(ref);
      }),
      ...(currentDocuments !== undefined
        ? {
            readProjectDocuments: vi.fn(async () => (
              typeof currentDocuments === 'function' ? currentDocuments() : currentDocuments
            )),
          }
        : {}),
    },
  };
}

const fakeHandle = {} as FileSystemFileHandle;

beforeEach(() => {
  vi.clearAllMocks();
});

describe('ingestFilesToProject dispatch', () => {
  it('skips an unsupported file type without decoding it', async () => {
    const { deps } = captureRefs();

    const summary = await ingestFilesToProject([{ file: makeFile('notes.txt') }], 'p1', deps);

    expect(summary).toEqual({
      added: 0,
      skipped: [{ name: 'notes.txt', reason: INGEST_SKIP_REASONS.unsupportedFileType }],
      total: 1,
      stopped: false,
    });
    expect(openImageFileMock).not.toHaveBeenCalled();
    expect(deps.addDocumentToProject).not.toHaveBeenCalled();
  });

  it('gives a camera RAW kind it does not open a plain conversion step and keeps raw parser errors out of skip reasons', async () => {
    openImageFileMock.mockImplementation((file) => {
      if ((file as File).name === 'denied.png') return Promise.reject(new DOMException('denied', 'NotAllowedError'));
      return Promise.reject(new Error('TypeError: bad offset 0x42'));
    });
    readPhotoshopHandleSummaryMock.mockRejectedValue(
      Object.assign(new Error('chunk failed'), { name: 'PhotoshopSupportUnavailableError' }),
    );

    const { deps } = captureRefs();
    const summary = await ingestFilesToProject([
      { file: makeFile('IMG_0001.CR2') },
      { file: makeFile('shot.dng') },
      { file: makeFile('offline.psd'), handle: fakeHandle },
      { file: makeFile('denied.png'), handle: fakeHandle },
      { file: new File([Uint8Array.of(0x89, 0x50, 0x4e, 0x47)], 'corrupt.png'), handle: fakeHandle },
    ], 'p1', { ...deps, readConcurrency: 1 });

    expect(summary.skipped).toEqual([
      { name: 'IMG_0001.CR2', reason: INGEST_SKIP_REASONS.rawConvert },
      { name: 'shot.dng', reason: INGEST_SKIP_REASONS.notAnImage },
      { name: 'offline.psd', reason: INGEST_SKIP_REASONS.photoshopOffline },
      { name: 'denied.png', reason: INGEST_SKIP_REASONS.permissionDenied },
      { name: 'corrupt.png', reason: INGEST_SKIP_REASONS.damagedOrUnreadable },
    ]);
    expect(JSON.stringify(summary.skipped)).not.toContain('0x42');
    expect(JSON.stringify(summary.skipped)).not.toContain('chunk failed');
  });

  it('ingests a folder that holds a .heic through the same raster path', async () => {
    openImageFileMock.mockResolvedValue({ width: 64, height: 48, originalWidth: 64, originalHeight: 48 } as never);
    const named = (name: string): FileSystemFileHandle => ({
      kind: 'file', name, getFile: () => Promise.resolve(makeFile(name)),
    }) as unknown as FileSystemFileHandle;
    const folder = {
      kind: 'directory', name: 'shoot',
      async *values() { for (const name of ['IMG_0001.HEIC', 'IMG_0002.heif', 'a.png', 'notes.txt']) yield named(name); },
    } as unknown as FileSystemDirectoryHandle;

    const { scanOpenableFilesInDirectory } = await import('@/lib/platform/fsAccess');
    const { entries } = await scanOpenableFilesInDirectory(folder, isIngestableFileName);
    expect(entries.map(entry => entry.file.name)).toEqual(['a.png', 'IMG_0001.HEIC', 'IMG_0002.heif']);

    const { deps, refs } = captureRefs();
    const summary = await ingestFilesToProject(entries.map(entry => ({ file: entry.file, handle: entry.handle })), 'p1', deps);

    expect(summary.added).toBe(3);
    expect(summary.skipped).toEqual([]);
    expect(refs.map(ref => ref.title)).toEqual(['a', 'IMG_0001', 'IMG_0002']);
  });

  it('routes each extension to its matching parser', async () => {
    openImageFileMock.mockResolvedValue({ width: 100, height: 80, originalWidth: 100, originalHeight: 80 } as never);
    readPhotoshopHandleSummaryMock.mockResolvedValue({
      width: 10,
      height: 10,
      layerCount: 0,
      composite: null,
    });
    parseGimpshopProjectMock.mockResolvedValue({ document: { width: 10, height: 10, layers: [] }, files: {}, compositeAsset: null } as never);
    parseOpenRasterFileMock.mockResolvedValue({ document: { width: 10, height: 10, layers: [] }, files: {} } as never);

    const { deps } = captureRefs();
    const sources: IngestSource[] = [
      { file: makeFile('a.png'), handle: fakeHandle },
      { file: makeFile('b.psd'), handle: fakeHandle },
      { file: makeFile('c.gimpshop'), handle: fakeHandle },
      { file: makeFile('d.ora'), handle: fakeHandle },
    ];

    const summary = await ingestFilesToProject(sources, 'p1', deps);

    expect(summary.added).toBe(4);
    expect(openImageFileMock).toHaveBeenCalledTimes(1);
    expect(readPhotoshopHandleSummaryMock).toHaveBeenCalledTimes(1);
    expect(parseGimpshopProjectMock).toHaveBeenCalledTimes(1);
    expect(parseOpenRasterFileMock).toHaveBeenCalledTimes(1);
  });

  it('rejects oversized PSD, PSB, and ORA files before allocating RAM and reports the 512 MB limit', async () => {
    const oversized = (name: string) => {
      const arrayBuffer = vi.fn(() => { throw new Error('arrayBuffer must not run on oversized files'); });
      const file = { arrayBuffer, name, size: 600 * 1024 * 1024, type: '' } as unknown as File;
      return { arrayBuffer, file };
    };
    const psd = oversized('giant.psd');
    const psb = oversized('giant.psb');
    const ora = oversized('giant.ora');

    const { deps } = captureRefs();
    const summary = await ingestFilesToProject([
      { file: psd.file, handle: fakeHandle },
      { file: psb.file },
      { file: ora.file, handle: fakeHandle },
    ], 'p1', { ...deps, readConcurrency: 1 });

    expect(summary.added).toBe(0);
    expect(summary.skipped).toEqual([
      { name: 'giant.psd', reason: INGEST_SKIP_REASONS.exceedsImportLimit },
      { name: 'giant.psb', reason: INGEST_SKIP_REASONS.exceedsImportLimit },
      { name: 'giant.ora', reason: INGEST_SKIP_REASONS.exceedsImportLimit },
    ]);
    expect(psd.arrayBuffer).not.toHaveBeenCalled();
    expect(psb.arrayBuffer).not.toHaveBeenCalled();
    expect(ora.arrayBuffer).not.toHaveBeenCalled();
    expect(readPhotoshopHandleSummaryMock).not.toHaveBeenCalled();
    expect(parsePhotoshopFileMock).not.toHaveBeenCalled();
    expect(parseOpenRasterFileMock).not.toHaveBeenCalled();
  });
});

describe('handle vs snapshot strategy', () => {
  it('persists exact opened raster bytes without a Canvas2D readback', async () => {
    const source = { width: 2, height: 1, data: Uint8Array.from([200, 100, 37, 0, 200, 100, 37, 1]) };
    openImageFileMock.mockResolvedValue({ ...source, pixels: source } as never);
    saveSnapshotMock.mockResolvedValue({ tileDocumentId: 'exact-png', estimatedBytes: 8, fidelity: 'flattened' });
    const { deps } = captureRefs();
    const summary = await ingestFilesToProject([{ file: makeFile('soft.png') }], 'p1', deps);
    expect(summary.added).toBe(1);
    const input = saveSnapshotMock.mock.calls[0]![0];
    expect(input.composite).toEqual(source);
    expect(input.readLayerPixels(input.document.layers[0]!)).toEqual(source);
  });

  it('builds a handle ref with no tile-store write when a handle is present', async () => {
    openImageFileMock.mockResolvedValue({ width: 192, height: 128, originalWidth: 1920, originalHeight: 1280 } as never);

    const { deps, refs } = captureRefs();

    const summary = await ingestFilesToProject([{ file: makeFile('shoot.jpg'), handle: fakeHandle }], 'p1', deps);

    expect(summary.added).toBe(1);
    expect(saveSnapshotMock).not.toHaveBeenCalled();
    const ref = refs[0];
    expect(ref.source).toEqual({ kind: 'handle', handle: fakeHandle });
    expect(ref.title).toBe('shoot');
    expect(ref.width).toBe(1920);
    expect(ref.height).toBe(1280);
    expect(ref.layerCount).toBe(1);
    expect(ref.thumbnail).toBeNull();
    expect(ref.storageBytes).toBeUndefined();
    expect(ref.revisionAtAdd).toBeUndefined();
    // Decoded at the thumbnail edge, not full-res.
    expect(openImageFileMock).toHaveBeenCalledWith(expect.any(File), {
      maxTextureSize: 256,
      decodeWorker: expect.any(Function),
      // The ingest's own hash of the file, so the open does not hash it again.
      sourceSha256: expect.stringMatching(/^[a-f0-9]{64}$/),
    });
  });

  it('retains a smaller bounded thumbnail when the initial project preview is detailed', async () => {
    readPhotoshopHandleSummaryMock.mockResolvedValue({
      width: 192,
      height: 128,
      layerCount: 0,
      composite: pixels(192, 128, 22),
    });
    const createdWidths: number[] = [];
    vi.stubGlobal('ImageData', class {
      data: Uint8ClampedArray;
      constructor(data: Uint8ClampedArray) {
        this.data = data;
      }
    });
    vi.stubGlobal('document', {
      createElement: () => {
        const canvas = {
          width: 0,
          height: 0,
          getContext: () => ({ drawImage: vi.fn(), putImageData: vi.fn() }),
          toDataURL: () => {
            createdWidths.push(canvas.width);
            return canvas.width === 192
              ? 'x'.repeat(MAX_LIBRARY_THUMBNAIL_BYTES + 1)
              : 'data:image/png;base64,smaller-bounded-preview';
          },
        };
        return canvas;
      },
    });

    try {
      const { deps, refs } = captureRefs();
      const summary = await ingestFilesToProject([{ file: makeFile('detailed.psd'), handle: fakeHandle }], 'p1', deps);

      expect(summary.added).toBe(1);
      expect(refs[0].thumbnail).toBe('data:image/png;base64,smaller-bounded-preview');
      // Each size tries WebP first, then the opaque-image JPEG fallback; a 192px source is not re-encoded for the 256px edge.
      expect(createdWidths).toEqual([192, 192, 160, 160]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('persists a snapshot with real per-layer pixels when no handle exists', async () => {
    const composite = pixels(8, 6, 9);
    const layerAsset = { width: 8, height: 6, data: new Uint8Array(8 * 6 * 4).fill(3) };
    parsePhotoshopFileMock.mockResolvedValue({
      header: { width: 8, height: 6 },
      document: { width: 8, height: 6, name: 'shot', revision: 7, layers: [{ id: 'layer-1' }] },
      compositeAsset: composite,
      layerAssets: { 'layer-1': layerAsset },
      maskAssets: {},
    } as never);
    saveSnapshotMock.mockResolvedValue({ tileDocumentId: 'tile-42', estimatedBytes: 4096, fidelity: 'editable' });

    const { deps, refs } = captureRefs();

    const summary = await ingestFilesToProject([{ file: makeFile('shot.psd') }], 'p1', deps);

    expect(summary.added).toBe(1);
    expect(saveSnapshotMock).toHaveBeenCalledOnce();
    const input = saveSnapshotMock.mock.calls[0][0];
    expect(input.composite).toEqual({ width: 8, height: 6, data: composite.data });
    // The reader is wired to the parsed per-layer assets (fidelity above composite-only).
    expect(input.readLayerPixels({ id: 'layer-1' } as never)).toEqual({ width: 8, height: 6, data: layerAsset.data });
    expect(input.readLayerPixels({ id: 'missing' } as never)).toBeNull();

    const ref = refs[0];
    expect(ref.source).toEqual({ kind: 'snapshot', tileDocumentId: 'tile-42', fidelity: 'editable' });
    expect(ref.storageBytes).toBe(4096);
    expect(ref.revisionAtAdd).toBe(7);
    expect(ref.width).toBe(8);
    expect(ref.height).toBe(6);
    expect(ref.layerCount).toBe(1);
  });

  it('hands each written photo\'s snapshot receipt to the caller, who can discard it if the photos are never kept', async () => {
    parsePhotoshopFileMock.mockResolvedValue({
      header: { width: 8, height: 6 },
      document: { width: 8, height: 6, name: 'shot', revision: 1, layers: [] },
      compositeAsset: pixels(8, 6, 1),
      layerAssets: {},
      maskAssets: {},
    } as never);
    const receipt = { tileDocumentId: 'tile-7', estimatedBytes: 64, fidelity: 'editable' as const };
    saveSnapshotMock.mockResolvedValue(receipt as never);
    const { deps } = captureRefs();
    const written: { ref: LibraryDocumentRef; receipt?: unknown }[] = [];

    await ingestFilesToProject([{ file: makeFile('a.psd') }], 'p1', deps, {
      onWritten: (entries) => { written.push(...entries); },
    });

    expect(written).toHaveLength(1);
    expect(written[0]!.receipt).toBe(receipt);
    await discardIngestedSnapshots(written.flatMap((entry) => (entry.receipt ? [entry.receipt] : [])) as never);
    expect(discardSnapshotMock).toHaveBeenCalledWith(receipt);
  });

  it('decodes .gimpshop layer and composite PNGs for the snapshot fallback', async () => {
    parseGimpshopProjectMock.mockResolvedValue({
      document: { width: 4, height: 4, name: 'proj', revision: 2, layers: [{ id: 'l1', effects: [] }] },
      manifest: { version: 1, document: { selection: null }, layers: [{ id: 'l1', rasterAsset: 'layers/l1.png', maskAsset: 'masks/l1.png' }] },
      files: { 'layers/l1.png': new Uint8Array([1]), 'masks/l1.png': new Uint8Array([2]), 'composite.png': new Uint8Array([3]) },
      compositeAsset: 'composite.png',
    } as never);
    decodePngToPixelsMock.mockImplementation((bytes) => Promise.resolve(pixels(4, 4, bytes[0] ?? 0)));
    saveSnapshotMock.mockResolvedValue({ tileDocumentId: 'tile-g', estimatedBytes: 256, fidelity: 'editable' });

    const { deps, refs } = captureRefs();

    const summary = await ingestFilesToProject([{ file: makeFile('proj.gimpshop') }], 'p1', deps);

    expect(summary.added).toBe(1);
    // One decode per layer raster, mask, and the composite.
    expect(decodePngToPixelsMock).toHaveBeenCalledTimes(3);
    const input = saveSnapshotMock.mock.calls[0][0];
    expect(input.readLayerPixels({ id: 'l1' } as never)).toEqual(pixels(4, 4, 1));
    expect(input.readMaskPixels?.({ id: 'l1' } as never)).toEqual(pixels(4, 4, 2));
    expect(refs[0].source).toEqual({ kind: 'snapshot', tileDocumentId: 'tile-g', fidelity: 'editable' });
  });

  it('skips a snapshot-mode file that yields no composite preview', async () => {
    parseGimpshopProjectMock.mockResolvedValue({
      document: { width: 4, height: 4, name: 'proj', revision: 1, layers: [] },
      manifest: { version: 1, document: { selection: null }, layers: [] },
      files: {},
      compositeAsset: null,
    } as never);

    const { deps } = captureRefs();

    const summary = await ingestFilesToProject([{ file: makeFile('flat.gimpshop') }], 'p1', deps);

    expect(summary).toEqual({ added: 0, skipped: [{ name: 'flat.gimpshop', reason: 'no composite preview' }], total: 1, stopped: false });
    expect(saveSnapshotMock).not.toHaveBeenCalled();
  });
});

describe('sequencing and summary', () => {
  it('isolates a per-file failure and continues the batch', async () => {
    openImageFileMock.mockImplementation((file) => {
      if ((file as File).name === 'bad.png') {
        return Promise.reject(new Error('boom'));
      }
      return Promise.resolve({ width: 10, height: 10, originalWidth: 10, originalHeight: 10 } as never);
    });

    const { deps } = captureRefs();
    const progress = vi.fn();
    const sources: IngestSource[] = [
      { file: makeFile('one.png'), handle: fakeHandle },
      { file: makeFile('bad.png'), handle: fakeHandle },
      { file: makeFile('three.png'), handle: fakeHandle },
    ];

    const summary = await ingestFilesToProject(sources, 'p1', deps, { onProgress: progress });

    expect(summary.added).toBe(2);
    expect(summary.skipped).toEqual([{ name: 'bad.png', reason: INGEST_SKIP_REASONS.notAnImage }]);
    expect(summary.added + summary.skipped.length).toBe(sources.length);
    expect(progress.mock.calls).toEqual([[1, 3, true], [2, 3, false], [3, 3, true]]);
  });

  it('stops the import at a snapshot capacity error, with the writer\'s own space sentence', async () => {
    parsePhotoshopFileMock.mockResolvedValue({
      header: { width: 8, height: 6 },
      document: { width: 8, height: 6, name: 'shot', revision: 1, layers: [] },
      compositeAsset: pixels(8, 6),
      layerAssets: {},
      maskAssets: {},
    } as never);
    const diagnostic = 'Not enough browser storage: needs 48.0 MB (36.0 MB more than the 12.0 MB available); up to 240.0 MB can be freed by removing saved snapshots or versions in Projects.';
    saveSnapshotMock.mockRejectedValue(Object.assign(new Error(diagnostic), { name: 'ProjectSnapshotCapacityError' }));

    const { deps } = captureRefs();

    const summary = await ingestFilesToProject([{ file: makeFile('huge.psd') }, { file: makeFile('next.psd') }], 'p1', { ...deps, readConcurrency: 1 });

    expect(summary).toEqual({ added: 0, skipped: [{ name: 'huge.psd', reason: 'Stopped. ' + diagnostic }], total: 2, stopped: true,
      storageFull: 'Stopped. ' + diagnostic });
    expect(saveSnapshotMock).toHaveBeenCalledTimes(1);
  });

  it('still skips, and continues past, a snapshot that is too large on its own', async () => {
    parsePhotoshopFileMock.mockResolvedValue({
      header: { width: 8, height: 6 },
      document: { width: 8, height: 6, name: 'shot', revision: 1, layers: [] },
      compositeAsset: pixels(8, 6),
      layerAssets: {},
      maskAssets: {},
    } as never);
    saveSnapshotMock.mockRejectedValueOnce(new Error(PROJECT_SNAPSHOT_RECORD_BYTES_MESSAGE))
      .mockResolvedValueOnce({ tileDocumentId: 'tile-ok', estimatedBytes: 10, fidelity: 'editable' });

    const { deps } = captureRefs();
    const summary = await ingestFilesToProject([{ file: makeFile('huge.psd') }, { file: makeFile('ok.psd') }], 'p1', { ...deps, readConcurrency: 1 });

    expect(summary).toEqual({
      added: 1,
      skipped: [{ name: 'huge.psd', reason: INGEST_SKIP_REASONS.tooLargeToStore }],
      total: 2,
      stopped: false,
    });
  });

  it('adds nothing when the signal is already aborted', async () => {
    openImageFileMock.mockResolvedValue({ width: 10, height: 10, originalWidth: 10, originalHeight: 10 } as never);
    const controller = new AbortController();
    controller.abort();
    const { deps } = captureRefs();
    const progress = vi.fn();
    const sources: IngestSource[] = [
      { file: makeFile('one.png'), handle: fakeHandle },
      { file: makeFile('two.png'), handle: fakeHandle },
      { file: makeFile('three.png'), handle: fakeHandle },
    ];

    const summary = await ingestFilesToProject(sources, 'p1', deps, {
      onProgress: progress,
      signal: controller.signal,
    });

    expect(summary).toEqual({ added: 0, skipped: [], total: 3, stopped: true });
    expect(progress).not.toHaveBeenCalled();
    expect(deps.addDocumentToProject).not.toHaveBeenCalled();
  });

  it('stops at the next file boundary, leaving nothing half-written', async () => {
    openImageFileMock.mockResolvedValue({ width: 10, height: 10, originalWidth: 10, originalHeight: 10 } as never);
    const controller = new AbortController();
    const { deps } = captureRefs();
    const sources: IngestSource[] = [
      { file: makeFile('one.png'), handle: fakeHandle },
      { file: makeFile('two.png'), handle: fakeHandle },
      { file: makeFile('three.png'), handle: fakeHandle },
    ];

    const summary = await ingestFilesToProject(sources, 'p1', deps, {
      onProgress: () => controller.abort(),
      signal: controller.signal,
    });

    expect(summary.added).toBe(1);
    expect(summary.stopped).toBe(true);
    expect(summary.total).toBe(3);
    expect(deps.addDocumentToProject).toHaveBeenCalledTimes(1);
  });

  it('changes nothing when the signal never aborts', async () => {
    openImageFileMock.mockImplementation((file) => {
      if ((file as File).name === 'bad.png') {
        return Promise.reject(new Error('boom'));
      }
      return Promise.resolve({ width: 10, height: 10, originalWidth: 10, originalHeight: 10 } as never);
    });
    const sources: IngestSource[] = [
      { file: makeFile('one.png'), handle: fakeHandle },
      { file: makeFile('bad.png'), handle: fakeHandle },
      { file: makeFile('three.png'), handle: fakeHandle },
    ];

    const plain = await ingestFilesToProject(sources, 'p1', captureRefs().deps);
    const signalled = await ingestFilesToProject(sources, 'p1', captureRefs().deps, {
      signal: new AbortController().signal,
    });

    expect(signalled).toEqual(plain);
    expect(signalled.stopped).toBe(false);
  });
});

describe('isIngestableFileName', () => {
  it('accepts every raster and project extension the classifier decodes', () => {
    for (const name of [
      'shot.png',
      'shot.JPG',
      'shot.jpeg',
      'shot.webp',
      'edit.psd',
      'edit.PSB',
      'work.gimpshop',
      'paint.ora',
    ]) {
      expect(isIngestableFileName(name)).toBe(true);
    }
  });

  it('rejects unsupported extensions', () => {
    for (const name of ['notes.txt', 'clip.mp4', 'archive.zip', 'noext']) {
      expect(isIngestableFileName(name)).toBe(false);
    }
  });
});

describe('ingestSummaryToast', () => {
  const skip = (name: string, reason: string) => ({ name, reason });
  const summary = (added: number, skipped: IngestSummary['skipped']): IngestSummary => ({
    added,
    skipped,
    total: added + skipped.length,
    stopped: false,
  });

  it('collapses to a bare count when nothing was skipped', () => {
    expect(ingestSummaryToast(summary(3, []))).toBe('Added 3 photos.');
  });

  it('says skipped files are unchanged and points to Import Results without naming the reason', () => {
    expect(ingestSummaryToast(summary(2, [skip('notes.txt', 'unsupported file type')]), undefined, true)).toBe(
      'Added 2 of 3 photos. 1 file was skipped and is unchanged. Choose View Import Results… to see why.',
    );
  });

  it('never lists skip reasons, however many distinct reasons there are', () => {
    const result = ingestSummaryToast(
      summary(0, [
        skip('notes.txt', 'unsupported file type'),
        skip('flat.psd', 'no composite preview'),
        skip('huge.ora', 'storage budget'),
      ]),
      undefined,
      true,
    );
    expect(result).toBe('Added 0 of 3 photos. 3 files were skipped and are unchanged. Choose View Import Results… to see why.');
    expect(result).not.toMatch(/unsupported|composite|budget|\(|·/u);
  });

  it('names the project and stays within three sentences after a partial import', () => {
    const result = ingestSummaryToast({
      added: 3, total: 40, stopped: false, alreadyInProject: 2,
      skipped: [skip('a.cr2', 'camera RAW'), skip('b.svg', 'file type not supported'), skip('c', 'x'), skip('d', 'y')],
    }, 'Shop', true);
    expect(result).toBe('Added 3 of 40 photos to “Shop”. 4 files were skipped and are unchanged. Choose View Import Results… to see why.');
    expect(result).not.toContain('already in this project');
  });

  it('points to View Import Results… only when a report was published, else says one shared reason', () => {
    const raw = [skip('a.cr2', 'camera RAW'), skip('b.nef', 'camera RAW')];
    expect(ingestSummaryToast(summary(0, raw))).toBe('Added 0 of 2 photos. 2 files were skipped and are unchanged. Reason: camera RAW.');
    const mixed = ingestSummaryToast(summary(1, [skip('a.cr2', 'camera RAW'), skip('b.svg', 'file type not supported')]));
    expect(mixed).toBe('Added 1 of 3 photos. 2 files were skipped and are unchanged.');
  });

  it('keeps the toast and the Import Results button naming the same control', () => {
    expect(IMPORT_RESULTS_REVIEW_LABEL).toBe(PROJECT_IMPORT_RESULT_COPY.review);
  });

  it('leads a stopped batch with the count it actually added, then the skipped files', () => {
    const result = ingestSummaryToast({
      added: 4,
      total: 30,
      stopped: true,
      skipped: [skip('a.txt', 'unsupported file type')],
    }, undefined, true);
    expect(result).toBe(ingestStoppedSummary(4, 30) + ' 1 file was skipped and is unchanged. Choose View Import Results… to see why.');
  });

  it('collapses a stopped batch with nothing skipped to the stopped sentence alone', () => {
    expect(ingestSummaryToast({ added: 4, total: 30, stopped: true, skipped: [] })).toBe(
      'Stopped after adding 4 of 30 photos.',
    );
  });

  it('includes the saved project name when a drop stops', () => {
    expect(ingestSummaryToast({
      added: 4,
      total: 30,
      stopped: true,
      skipped: [skip('a.txt', 'unsupported file type')],
    }, 'Shoot (2)', true)).toBe('Stopped after adding 4 of 30 photos to “Shoot (2)”. 1 file was skipped and is unchanged. Choose View Import Results… to see why.');
  });
});

describe('EXIF capture metadata', () => {
  /**
   * The smallest possible JPEG carrying a readable EXIF block: a big-endian
   * (`MM`) TIFF stream whose IFD0 holds one inline ASCII `Make` entry. Hand-rolled
   * here rather than imported so this test exercises the real parser through the
   * real ingest path — `captureMetadata.test.ts` owns the exhaustive fixtures.
   */
  function jpegWithMake(): Uint8Array {
    const tiff = [
      0x4d, 0x4d, 0x00, 0x2a, 0x00, 0x00, 0x00, 0x08, // MM, magic 42, IFD0 @ 8
      0x00, 0x01, //                                     one entry
      0x01, 0x0f, 0x00, 0x02, 0x00, 0x00, 0x00, 0x02, // tag Make, ASCII, count 2
      0x58, 0x00, 0x00, 0x00, //                         inline value "X\0"
      0x00, 0x00, 0x00, 0x00, //                         no IFD1
    ];
    const length = 2 + 6 + tiff.length;
    return Uint8Array.from([
      0xff, 0xd8,
      0xff, 0xe1, (length >> 8) & 0xff, length & 0xff,
      0x45, 0x78, 0x69, 0x66, 0x00, 0x00,
      ...tiff,
      0xff, 0xd9,
    ]);
  }

  it('attaches capture metadata read from an ingested photo', async () => {
    openImageFileMock.mockResolvedValue({ width: 192, height: 128, originalWidth: 1920, originalHeight: 1280 } as never);
    const { deps, refs } = captureRefs();
    const file = new File([uint8ArrayToArrayBuffer(jpegWithMake())], 'shoot-001.jpg', { type: 'image/jpeg' });

    await ingestFilesToProject([{ file, handle: fakeHandle }], 'p1', deps);

    expect(refs).toHaveLength(1);
    expect(refs[0]?.capture).toEqual({ make: 'X' });
  });

  it('omits the field entirely when the photo carries no readable EXIF', async () => {
    openImageFileMock.mockResolvedValue({ width: 192, height: 128, originalWidth: 1920, originalHeight: 1280 } as never);
    const { deps, refs } = captureRefs();

    await ingestFilesToProject([{ file: makeFile('plain.png'), handle: fakeHandle }], 'p1', deps);

    expect(refs).toHaveLength(1);
    expect(refs[0]).not.toHaveProperty('capture');
  });
});

describe('batched writes and full storage', () => {
  function rasters(count: number): IngestSource[] {
    return Array.from({ length: count }, (_, index) => ({ file: makeFile(`photo-${index.toString()}.jpg`), handle: fakeHandle }));
  }

  beforeEach(() => {
    openImageFileMock.mockResolvedValue({ width: 192, height: 128, originalWidth: 4000, originalHeight: 3000 } as never);
  });

  it('writes photos in groups instead of once per photo', async () => {
    const groups: number[] = [];
    const deps: IngestDeps = {
      addDocumentToProject: vi.fn(),
      addDocumentsToProject: vi.fn(async (_projectId: string, refs: readonly LibraryDocumentRef[]) => { groups.push(refs.length); }),
    };

    const summary = await ingestFilesToProject(rasters(60), 'p1', deps);

    expect(summary).toMatchObject({ added: 60, skipped: [], total: 60, stopped: false });
    expect(groups).toEqual([INGEST_WRITE_BATCH, INGEST_WRITE_BATCH, 60 - 2 * INGEST_WRITE_BATCH]);
    expect(deps.addDocumentToProject).not.toHaveBeenCalled();
  });

  it('stops at the first quota error, says how much room is left, and reads no further files', async () => {
    let stored = 0;
    const deps: IngestDeps = {
      addDocumentToProject: vi.fn(),
      addDocumentsToProject: vi.fn(async (_projectId: string, refs: readonly LibraryDocumentRef[]) => {
        // The browser has room for 30 more photos and then refuses.
        if (stored + refs.length > 30) throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
        stored += refs.length;
      }),
      estimateStorage: async () => ({ quota: 1_024, usage: 1_023 }),
    };

    const summary = await ingestFilesToProject(rasters(200), 'p1', { ...deps, readConcurrency: 1 });

    const full = summary.storageFull!;
    expect(summary.added).toBe(30);
    expect(summary.stopped).toBe(true);
    expect(full).toMatch(/Storage is full, so this photo was not added\..*Projects.*about [\d.]+ [KMG]?B needed, 1 B free/u);
    // The second group failed at its sixth photo, so only the files already read are accounted for.
    expect(openImageFileMock).toHaveBeenCalledTimes(2 * INGEST_WRITE_BATCH);
    expect(summary.skipped).toHaveLength(2 * INGEST_WRITE_BATCH - 30);
    expect(summary.skipped.every((entry) => entry.reason === full)).toBe(true);
    expect(ingestSummaryToast(summary)).toBe('Storage is full, so the import stopped after 30 of 200 photos. The other files are unchanged. '
      + 'Remove saved photos or versions you no longer need, then add them again.');
  });

  it('discards a free-space estimate that conflicts with a refused photo write', async () => {
    const deps: IngestDeps = {
      addDocumentToProject: async () => { throw new DOMException('Write refused', 'QuotaExceededError'); },
      estimateStorage: async () => ({ quota: 10 * 1024 ** 3, usage: 0 }),
    };

    const summary = await ingestFilesToProject(rasters(1), 'p1', deps);

    expect(summary).toMatchObject({
      added: 0,
      stopped: true,
      storageFull: expect.stringMatching(/^Stopped\. Storage is full, so this photo was not added\. .*about /u),
    });
    expect(summary.storageFull).toContain('Remove saved photos or versions you no longer need in Projects, then try again');
    expect(summary.storageFull).not.toMatch(/GB free/u);
  });

  it('adds exactly up to the photo limit and then refuses plainly', async () => {
    let stored = 4_990;
    const deps: IngestDeps = {
      addDocumentToProject: vi.fn(),
      addDocumentsToProject: vi.fn(async (_projectId: string, refs: readonly LibraryDocumentRef[]) => {
        if (stored + refs.length > 5_000) throw new Error(LIBRARY_PROJECT_DOCUMENT_LIMIT_MESSAGE);
        stored += refs.length;
      }),
    };

    const summary = await ingestFilesToProject(rasters(40), 'p1', deps);

    expect(summary.added).toBe(10);
    expect(summary.storageFull).toBe('Stopped. ' + LIBRARY_PROJECT_DOCUMENT_LIMIT_MESSAGE);
    expect(ingestSummaryToast(summary)).toBe('Stopped. ' + LIBRARY_PROJECT_DOCUMENT_LIMIT_MESSAGE + ' Added 10 of 40 photos.');
  });

  it('keeps photos already read when the person stops the import', async () => {
    const controller = new AbortController();
    const groups: number[] = [];
    const deps: IngestDeps = {
      addDocumentToProject: vi.fn(),
      addDocumentsToProject: vi.fn(async (_projectId: string, refs: readonly LibraryDocumentRef[]) => { groups.push(refs.length); }),
    };

    const summary = await ingestFilesToProject(rasters(40), 'p1', deps, {
      onProgress: (done) => { if (done === 7) controller.abort(); },
      signal: controller.signal,
    });

    expect(summary).toMatchObject({ added: 7, stopped: true, total: 40 });
    expect(groups).toEqual([7]);
  });
});

describe('photos already read when storage runs out', () => {
  function psd(): void {
    parsePhotoshopFileMock.mockResolvedValue({
      header: { width: 8, height: 6 },
      document: { width: 8, height: 6, name: 'shot', revision: 1, layers: [] },
      compositeAsset: pixels(8, 6),
      layerAssets: {},
      maskAssets: {},
    } as never);
  }

  it('writes the photos whose snapshots were saved before a later file ran out of room', async () => {
    psd();
    const capacity = Object.assign(new Error('Not enough browser storage: needs 8 MB.'), { name: 'ProjectSnapshotCapacityError' });
    saveSnapshotMock
      .mockResolvedValueOnce({ tileDocumentId: 'tile-a', estimatedBytes: 10, fidelity: 'editable' })
      .mockResolvedValueOnce({ tileDocumentId: 'tile-b', estimatedBytes: 10, fidelity: 'editable' })
      .mockRejectedValueOnce(capacity);
    const written: string[] = [];
    const deps: IngestDeps = {
      addDocumentToProject: vi.fn(),
      addDocumentsToProject: vi.fn(async (_projectId: string, refs: readonly LibraryDocumentRef[]) => {
        written.push(...refs.map((ref) => (ref.source.kind === 'snapshot' ? ref.source.tileDocumentId : '')));
      }),
    };

    const summary = await ingestFilesToProject(['a', 'b', 'c', 'd'].map((name) => ({ file: makeFile(`${name}.psd`) })), 'p1', { ...deps, readConcurrency: 1 });

    expect(written).toEqual(['tile-a', 'tile-b']);
    expect(summary).toMatchObject({ added: 2, stopped: true, storageFull: 'Stopped. ' + capacity.message });
    expect(discardSnapshotMock).not.toHaveBeenCalled();
  });

  it('reclaims the saved snapshot of every photo whose ref could not be written', async () => {
    psd();
    const receiptA = { tileDocumentId: 'tile-a', estimatedBytes: 10, fidelity: 'editable' as const };
    const receiptB = { tileDocumentId: 'tile-b', estimatedBytes: 10, fidelity: 'editable' as const };
    saveSnapshotMock.mockResolvedValueOnce(receiptA).mockResolvedValueOnce(receiptB);
    const deps: IngestDeps = {
      addDocumentToProject: vi.fn(),
      addDocumentsToProject: vi.fn(async () => { throw new DOMException('The quota has been exceeded.', 'QuotaExceededError'); }),
      estimateStorage: async () => undefined,
    };

    // One read at a time, so the saves (and the receipts they return) follow the file order.
    const summary = await ingestFilesToProject([{ file: makeFile('a.psd') }, { file: makeFile('b.psd') }], 'p1', { ...deps, readConcurrency: 1 });

    expect(summary).toMatchObject({ added: 0, stopped: true, storageFull: expect.stringMatching(/this photo was not added\..*Projects.*about [\d.]+ [KMG]?B needed/u) });
    expect(discardSnapshotMock.mock.calls.map(([receipt]) => receipt)).toEqual([receiptA, receiptB]);
  });

  it('counts nothing as added when the project was removed before the write', async () => {
    openImageFileMock.mockResolvedValue({ width: 192, height: 128, originalWidth: 4000, originalHeight: 3000 } as never);
    const removed = Object.assign(new Error('This project no longer exists, so the photos were not added.'), { name: 'LibraryProjectMissingError' });
    const deps: IngestDeps = {
      addDocumentToProject: vi.fn(async () => { throw removed; }),
      addDocumentsToProject: vi.fn(async () => { throw removed; }),
    };

    const summary = await ingestFilesToProject(Array.from({ length: 30 }, (_, index) => ({ file: makeFile(`p${index.toString()}.jpg`), handle: fakeHandle })), 'p1', { ...deps, readConcurrency: 1 });

    expect(summary.added).toBe(0);
    expect(summary.stopped).toBe(true);
    expect(summary.storageFull).toBe('Stopped. This project was removed, so nothing more was added to it.');
    expect(openImageFileMock).toHaveBeenCalledTimes(INGEST_WRITE_BATCH);
  });

  it('makes the thumbnail before saving a snapshot, so a thumbnail failure leaves no snapshot behind', async () => {
    psd();
    vi.stubGlobal('ImageData', class {});
    vi.stubGlobal('document', { createElement: () => { throw new Error('Canvas is unavailable.'); } });
    try {
      const { deps } = captureRefs();
      const summary = await ingestFilesToProject([{ file: makeFile('a.psd') }], 'p1', deps);

      expect(summary).toMatchObject({ added: 0, skipped: [{ name: 'a.psd', reason: INGEST_SKIP_REASONS.damagedOrUnreadable }] });
      expect(saveSnapshotMock).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('uses a thumbnail the source already carries instead of rendering one', async () => {
    psd();
    openImageFileMock.mockResolvedValue({ width: 2, height: 2, originalWidth: 1920, originalHeight: 1280, pixels: pixels(2, 2) } as never);
    saveSnapshotMock.mockResolvedValue({ tileDocumentId: 'carried', estimatedBytes: 8, fidelity: 'editable' });
    // Rendering would throw here, so a carried thumbnail is the only way either photo is added.
    vi.stubGlobal('ImageData', class {});
    vi.stubGlobal('document', { createElement: () => { throw new Error('Canvas is unavailable.'); } });
    try {
      const { deps, refs } = captureRefs();
      const summary = await ingestFilesToProject([
        { file: makeFile('a.psd'), thumbnail: 'data:image/webp;base64,AAAA' },
        { file: makeFile('b.jpg'), handle: fakeHandle, thumbnail: 'data:image/webp;base64,BBBB' },
      ], 'p1', deps);

      expect(summary).toMatchObject({ added: 2, skipped: [] });
      expect(refs.map((ref) => ref.thumbnail)).toEqual(['data:image/webp;base64,AAAA', 'data:image/webp;base64,BBBB']);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('skips dropped files only when a stored unedited linked original file matches by length and SHA-256 now, never skipping for editable or archived snapshots', async () => {
    const bytesA = new Uint8Array([10, 20, 30, 40]);
    const bytesB = new Uint8Array([50, 60, 70, 80]);
    const bytesDiff = new Uint8Array([99, 98, 97, 96]);
    const fileA = new File([bytesA], '01-61362GY-A_f1.jpg', { type: 'image/jpeg' });
    const fileB = new File([bytesB], '02-62362TN-A_f.jpg', { type: 'image/jpeg' });
    const fileDiff = new File([bytesDiff], '03-63362BL-A_f1.jpg', { type: 'image/jpeg' });
    const pixelsA = pixels(10, 10, 11);
    const pixelsB = pixels(4, 4, 22);
    const pixelsDiff = pixels(4, 4, 33);

    openImageFileMock.mockImplementation(async (file: File) => {
      if (file.name.startsWith('01-')) {
        return { width: 10, height: 10, originalWidth: 10, originalHeight: 10, pixels: pixelsA } as never;
      }
      if (file.name.startsWith('02-')) {
        return { width: 4, height: 4, originalWidth: 4, originalHeight: 4, pixels: pixelsB } as never;
      }
      return { width: 4, height: 4, originalWidth: 4, originalHeight: 4, pixels: pixelsDiff } as never;
    });
    saveSnapshotMock.mockImplementation(async () => ({
      tileDocumentId: 'snap-next',
      estimatedBytes: 1024,
      fidelity: 'editable',
    }));

    const handleA = {
      kind: 'file',
      name: '01-61362GY-A_f1.jpg',
      queryPermission: vi.fn(async () => 'granted' as PermissionState),
      getFile: vi.fn(async () => new File([bytesA], '01-61362GY-A_f1.jpg', { type: 'image/jpeg' })),
    } as unknown as FileSystemFileHandle;

    // First import establishes sourceByteHash on both a linked original file and a snapshot ref.
    const initial = captureRefs();
    const first = await ingestFilesToProject([{ file: fileA, handle: handleA }, { file: fileB }], 'p1', initial.deps);
    expect(first.added).toBe(2);
    expect(initial.refs[0]!.source.kind).toBe('handle');
    expect(initial.refs[0]!.sourceByteHash).toMatch(/^[0-9a-f]{64}$/u);
    expect(initial.refs[1]!.source.kind).toBe('snapshot');
    expect(initial.refs[1]!.sourceByteHash).toMatch(/^[0-9a-f]{64}$/u);

    // fileA is an unedited linked original file; fileB exists only as editable/archived snapshots.
    const archivedTileId = initial.refs[1]!.source.kind === 'snapshot' ? initial.refs[1]!.source.tileDocumentId : '';
    const existingDocuments: LibraryDocumentRef[] = [
      initial.refs[0]!,
      {
        ...initial.refs[1]!,
        width: 10,
        height: 10,
        source: { kind: 'snapshot', tileDocumentId: 'snap-head-replaced', fidelity: 'editable' },
        sourceByteHash: 'a'.repeat(64),
        versions: [
          {
            id: 'ver-orig',
            tileDocumentId: archivedTileId,
            savedAt: 1,
            estimatedBytes: 512,
            revisionAtSave: 1,
            title: initial.refs[1]!.title,
            width: 4,
            height: 4,
            sourceByteHash: initial.refs[1]!.sourceByteHash,
          },
        ],
      },
      {
        ...initial.refs[1]!,
        id: 'doc-c',
        title: '03-63362BL-A_f1',
        width: 4,
        height: 4,
        sourceByteHash: 'b'.repeat(64),
      },
    ];

    saveSnapshotMock.mockClear();
    loadSnapshotMock.mockClear();
    const second = captureRefs(existingDocuments);
    const summary = await ingestFilesToProject(
      [
        { file: new File([bytesA], '01-61362GY-A_f1.jpg', { type: 'image/jpeg' }) },
        { file: new File([bytesB], '02-62362TN-A_f.jpg', { type: 'image/jpeg' }) },
        { file: fileDiff },
      ],
      'p1',
      second.deps,
      { existingDocuments },
    );

    expect(summary.added).toBe(2);
    expect(summary.alreadyInProject).toBe(1);
    expect(summary.skipped).toEqual([]);
    expect(second.refs.map((ref) => ref.title)).toEqual(['02-62362TN-A_f', '03-63362BL-A_f1']);
    expect(saveSnapshotMock).toHaveBeenCalledTimes(2);
    expect(loadSnapshotMock).not.toHaveBeenCalled();
    expect(ingestSummaryToast({ added: 0, alreadyInProject: 27, skipped: [], total: 27, stopped: false }))
      .toBe('27 photos are already in this project.');
    expect(ingestSummaryToast({ added: 0, alreadyInProject: 1, skipped: [], total: 1, stopped: false }))
      .toBe('1 photo is already in this project.');
  });

  it('leaves out the file an edited photo was made from, and still imports that file once it has changed on disk', async () => {
    openImageFileMock.mockResolvedValue({ title: 'IMG_2042', pixels: pixels(4, 3) } as never);
    const addedAt = 2_000;
    const drop = async (lastModified: number, takenBack = false) => {
      const file = new File([new Uint8Array([1, 2, 3, 4])], 'IMG_2042.jpg', { type: 'image/jpeg', lastModified });
      const handle = { kind: 'file', name: file.name, getFile: async () => file, isSameEntry: async (other: unknown) => other === handle } as unknown as FileSystemFileHandle;
      const edited = {
        id: 'edited', title: 'IMG_2042', width: 4, height: 3, thumbnail: '', addedAt,
        ...(takenBack ? { source: { kind: 'handle', handle }, versions: [{ id: 'edit', savedAt: 1, tileDocumentId: 'edited-tiles', estimatedBytes: 1 }] }
          : { source: { kind: 'snapshot', tileDocumentId: 'edited-tiles' }, originalHandle: handle }),
      } as LibraryDocumentRef;
      const { deps, refs } = captureRefs([edited]);
      const summary = await ingestFilesToProject([{ file, handle }], 'p1', deps, { existingDocuments: [edited], onProgress: () => undefined });
      return { added: summary.added, refs: refs.length };
    };

    expect(await drop(addedAt - 1_000)).toEqual({ added: 0, refs: 0 });
    expect(await drop(addedAt - 1_000, true)).toEqual({ added: 0, refs: 0 });
    expect(await drop(addedAt + 1_000)).toEqual({ added: 1, refs: 1 });
  });

  it('imports a dropped file when the matching linked handle is moved, unreadable, or has changed bytes on disk', async () => {
    const originalBytes = new Uint8Array([1, 2, 3, 4, 5, 6]);
    const modifiedSameLength = new Uint8Array([9, 2, 3, 4, 5, 6]);
    const file = new File([originalBytes], 'moved.png', { type: 'image/png' });
    openImageFileMock.mockResolvedValue({
      width: 8,
      height: 8,
      originalWidth: 8,
      originalHeight: 8,
      pixels: pixels(8, 8, 7),
    } as never);
    saveSnapshotMock.mockResolvedValue({ tileDocumentId: 'snap-rescued', estimatedBytes: 256, fidelity: 'editable' });

    const readableHandle = {
      kind: 'file',
      name: 'moved.png',
      queryPermission: vi.fn(async () => 'granted' as PermissionState),
      getFile: vi.fn(async () => new File([originalBytes], 'moved.png', { type: 'image/png' })),
    } as unknown as FileSystemFileHandle;

    const first = captureRefs();
    await ingestFilesToProject([{ file, handle: readableHandle }], 'p1', first.deps);
    const linkedRef = first.refs[0]!;
    expect(linkedRef.sourceByteHash).toMatch(/^[0-9a-f]{64}$/u);

    // Readable matching handle IS proven and skipped.
    const repeatWhileReadable = captureRefs([linkedRef]);
    const skippedRes = await ingestFilesToProject(
      [{ file: new File([originalBytes], 'moved.png', { type: 'image/png' }) }],
      'p1',
      repeatWhileReadable.deps,
      { existingDocuments: [linkedRef] },
    );
    expect(skippedRes.added).toBe(0);
    expect(skippedRes.alreadyInProject).toBe(1);

    // Moved handle (getFile throws NotFoundError): must IMPORT, never discard the only readable copy.
    const movedRef: LibraryDocumentRef = {
      ...linkedRef,
      source: {
        kind: 'handle',
        handle: {
          kind: 'file',
          name: 'moved.png',
          queryPermission: vi.fn(async () => 'granted' as PermissionState),
          getFile: vi.fn(async () => { throw new DOMException('File not found', 'NotFoundError'); }),
        } as unknown as FileSystemFileHandle,
      },
    };
    const afterMoved = captureRefs();
    const movedRes = await ingestFilesToProject(
      [{ file: new File([originalBytes], 'moved.png', { type: 'image/png' }) }],
      'p1',
      afterMoved.deps,
      { existingDocuments: [movedRef] },
    );
    expect(movedRes.added).toBe(1);
    expect(movedRes.alreadyInProject).toBeUndefined();

    // Unpermitted handle (queryPermission !== 'granted'): must IMPORT without trusting cached hash.
    const unpermittedRef: LibraryDocumentRef = {
      ...linkedRef,
      source: {
        kind: 'handle',
        handle: {
          kind: 'file',
          name: 'moved.png',
          queryPermission: vi.fn(async () => 'prompt' as PermissionState),
          getFile: vi.fn(async () => new File([originalBytes], 'moved.png', { type: 'image/png' })),
        } as unknown as FileSystemFileHandle,
      },
    };
    const afterUnpermitted = captureRefs();
    const unpermittedRes = await ingestFilesToProject(
      [{ file: new File([originalBytes], 'moved.png', { type: 'image/png' }) }],
      'p1',
      afterUnpermitted.deps,
      { existingDocuments: [unpermittedRef] },
    );
    expect(unpermittedRes.added).toBe(1);
    expect(unpermittedRes.alreadyInProject).toBeUndefined();

    // Mutated linked file on disk (same size, different bytes, stale cached sourceByteHash): must IMPORT.
    const mutatedRef: LibraryDocumentRef = {
      ...linkedRef,
      source: {
        kind: 'handle',
        handle: {
          kind: 'file',
          name: 'moved.png',
          queryPermission: vi.fn(async () => 'granted' as PermissionState),
          getFile: vi.fn(async () => new File([modifiedSameLength], 'moved.png', { type: 'image/png' })),
        } as unknown as FileSystemFileHandle,
      },
    };
    const afterMutated = captureRefs();
    const mutatedRes = await ingestFilesToProject(
      [{ file: new File([originalBytes], 'moved.png', { type: 'image/png' }) }],
      'p1',
      afterMutated.deps,
      { existingDocuments: [mutatedRef] },
    );
    expect(mutatedRes.added).toBe(1);
    expect(mutatedRes.alreadyInProject).toBeUndefined();
  });

  it('imports a dropped file when the matching head snapshot or archived version snapshot is missing or has different stored bytes', async () => {
    const bytes = new Uint8Array([42, 43, 44, 45]);
    const file = new File([bytes], 'snap-check.png', { type: 'image/png' });
    openImageFileMock.mockResolvedValue({
      width: 4,
      height: 4,
      originalWidth: 4,
      originalHeight: 4,
      pixels: pixels(4, 4, 55),
    } as never);
    saveSnapshotMock.mockResolvedValue({ tileDocumentId: 'snap-fresh', estimatedBytes: 64, fidelity: 'editable' });

    const first = captureRefs();
    await ingestFilesToProject([{ file }], 'p1', first.deps);
    const savedRef = first.refs[0]!;

    // Case 1: head snapshot is missing from IndexedDB.
    loadSnapshotMock.mockResolvedValue(null);
    const missingHead = captureRefs();
    const res1 = await ingestFilesToProject(
      [{ file: new File([bytes], 'snap-check.png', { type: 'image/png' }) }],
      'p1',
      missingHead.deps,
      { existingDocuments: [savedRef] },
    );
    expect(res1.added).toBe(1);
    expect(res1.alreadyInProject).toBeUndefined();

    // Case 2: archived version snapshot is missing from IndexedDB.
    const withMissingVersion: LibraryDocumentRef = {
      ...savedRef,
      source: { kind: 'snapshot', tileDocumentId: 'head-other', fidelity: 'editable' },
      sourceByteHash: 'c'.repeat(64),
      versions: [
        {
          id: 'v-missing',
          tileDocumentId: 'tile-missing-version',
          savedAt: 1,
          estimatedBytes: 64,
          revisionAtSave: 1,
          title: savedRef.title,
          width: 4,
          height: 4,
          sourceByteHash: savedRef.sourceByteHash,
        },
      ],
    };
    const missingVersion = captureRefs();
    const res2 = await ingestFilesToProject(
      [{ file: new File([bytes], 'snap-check.png', { type: 'image/png' }) }],
      'p1',
      missingVersion.deps,
      { existingDocuments: [withMissingVersion] },
    );
    expect(res2.added).toBe(1);
    expect(res2.alreadyInProject).toBeUndefined();

    // Case 3: head snapshot exists but its stored pixels do not match (stale sourceByteHash).
    loadSnapshotMock.mockResolvedValue({
      fidelity: 'editable',
      document: { width: 4, height: 4, layers: [{ id: 'l1', type: 'raster', hasMask: false }] } as never,
      composite: pixels(4, 4, 99),
      layerPixels: new Map([['l1', pixels(4, 4, 99)]]),
      maskPixels: new Map(),
    });
    const stalePixels = captureRefs();
    const res3 = await ingestFilesToProject(
      [{ file: new File([bytes], 'snap-check.png', { type: 'image/png' }) }],
      'p1',
      stalePixels.deps,
      { existingDocuments: [savedRef] },
    );
    expect(res3.added).toBe(1);
    expect(res3.alreadyInProject).toBeUndefined();
  });

  it('never skips a dropped file because of an edited snapshot (even when composite and revision match with different layer bytes and a mask)', async () => {
    const bytes = new Uint8Array([71, 72, 73, 74, 75, 76]);
    const file = new File([bytes], 'masked-photo.png', { type: 'image/png' });
    const compositePixels = pixels(4, 4, 88);
    openImageFileMock.mockResolvedValue({
      width: 4,
      height: 4,
      originalWidth: 4,
      originalHeight: 4,
      pixels: compositePixels,
    } as never);
    saveSnapshotMock.mockResolvedValue({ tileDocumentId: 'snap-masked-1', estimatedBytes: 128, fidelity: 'editable' });

    const first = captureRefs();
    await ingestFilesToProject([{ file }], 'p1', first.deps);
    const snapshotRef = first.refs[0]!;
    expect(snapshotRef.source.kind).toBe('snapshot');

    // Stored composite and revision match the dropped picture, but the sole
    // editable layer carries different pixels and a mask: must still import.
    loadSnapshotMock.mockClear();
    loadSnapshotMock.mockResolvedValue({
      fidelity: 'editable',
      document: {
        width: 4,
        height: 4,
        revision: 1,
        selection: null,
        annotations: [],
        layoutFrames: [],
        layers: [{ id: 'l1', type: 'raster', hasMask: true, effects: [], styles: [] }],
      } as never,
      composite: compositePixels,
      layerPixels: new Map([['l1', pixels(4, 4, 12)]]),
      maskPixels: new Map([['l1', pixels(4, 4, 200)]]),
    });

    const second = captureRefs();
    const summary = await ingestFilesToProject(
      [{ file: new File([bytes], 'masked-photo.png', { type: 'image/png' }) }],
      'p1',
      second.deps,
      { existingDocuments: [snapshotRef] },
    );

    expect(summary.added).toBe(1);
    expect(summary.alreadyInProject).toBeUndefined();
    expect(second.refs).toHaveLength(1);
    expect(loadSnapshotMock).toHaveBeenCalledWith('snap-masked-1');
  });

  it('bounds duplicate-check stored handle reads to at most 8 most-recent candidates per dropped file', async () => {
    const originalBytes = new Uint8Array([31, 32, 33, 34, 35, 36, 37, 38]);
    const file = new File([originalBytes], 'burst.png', { type: 'image/png' });
    openImageFileMock.mockResolvedValue({
      width: 8,
      height: 8,
      originalWidth: 8,
      originalHeight: 8,
      pixels: pixels(8, 8, 19),
    } as never);
    saveSnapshotMock.mockResolvedValue({ tileDocumentId: 'snap-burst', estimatedBytes: 128, fidelity: 'editable' });

    const seed = captureRefs();
    const seedHandle = {
      kind: 'file',
      name: 'burst.png',
      queryPermission: vi.fn(async () => 'granted' as PermissionState),
      getFile: vi.fn(async () => new File([originalBytes], 'burst.png', { type: 'image/png' })),
    } as unknown as FileSystemFileHandle;
    await ingestFilesToProject([{ file, handle: seedHandle }], 'p1', seed.deps);
    const matchingHash = seed.refs[0]!.sourceByteHash!;

    // 500 matching-hint moved handles: must read at most 8 (the 8 most recent) and import.
    const readOrder: number[] = [];
    const fiveHundredMoved: LibraryDocumentRef[] = Array.from({ length: 500 }, (_, index) => ({
      id: `doc-${index}`,
      title: 'burst',
      width: 8,
      height: 8,
      layerCount: 1,
      thumbnail: null,
      addedAt: 1000 + index,
      sourceByteHash: matchingHash,
      source: {
        kind: 'handle',
        handle: {
          kind: 'file',
          name: 'burst.png',
          queryPermission: vi.fn(async () => 'granted' as PermissionState),
          getFile: vi.fn(async () => {
            readOrder.push(index);
            throw new DOMException('File not found', 'NotFoundError');
          }),
        } as unknown as FileSystemFileHandle,
      },
    }));

    const resMoved = await ingestFilesToProject(
      [{ file: new File([originalBytes], 'burst.png', { type: 'image/png' }) }],
      'p1',
      captureRefs().deps,
      { existingDocuments: fiveHundredMoved },
    );
    expect(resMoved.added).toBe(1);
    expect(resMoved.alreadyInProject).toBeUndefined();
    expect(readOrder).toEqual([499, 498, 497, 496, 495, 494, 493, 492]);

    // 9th most recent is readable and matches, but the 8 most recent are moved: beyond 8, import.
    const beyondCapReads: number[] = [];
    const beyondCapDocs: LibraryDocumentRef[] = Array.from({ length: 10 }, (_, index) => ({
      id: `cap-${index}`,
      title: 'burst',
      width: 8,
      height: 8,
      layerCount: 1,
      thumbnail: null,
      addedAt: 2000 + index,
      sourceByteHash: matchingHash,
      source: {
        kind: 'handle',
        handle: {
          kind: 'file',
          name: 'burst.png',
          queryPermission: vi.fn(async () => 'granted' as PermissionState),
          getFile: vi.fn(async () => {
            beyondCapReads.push(index);
            if (index === 1) return new File([originalBytes], 'burst.png', { type: 'image/png' });
            throw new DOMException('File not found', 'NotFoundError');
          }),
        } as unknown as FileSystemFileHandle,
      },
    }));
    const resBeyondCap = await ingestFilesToProject(
      [{ file: new File([originalBytes], 'burst.png', { type: 'image/png' }) }],
      'p1',
      captureRefs().deps,
      { existingDocuments: beyondCapDocs },
    );
    expect(resBeyondCap.added).toBe(1);
    expect(resBeyondCap.alreadyInProject).toBeUndefined();
    expect(beyondCapReads).toEqual([9, 8, 7, 6, 5, 4, 3, 2]);

    // 8th most recent (index 2 of 0..9) is readable and matches: skipped as already in project.
    const withinCapReads: number[] = [];
    const withinCapDocs: LibraryDocumentRef[] = Array.from({ length: 10 }, (_, index) => ({
      id: `in-cap-${index}`,
      title: 'burst',
      width: 8,
      height: 8,
      layerCount: 1,
      thumbnail: null,
      addedAt: 3000 + index,
      sourceByteHash: matchingHash,
      source: {
        kind: 'handle',
        handle: {
          kind: 'file',
          name: 'burst.png',
          queryPermission: vi.fn(async () => 'granted' as PermissionState),
          getFile: vi.fn(async () => {
            withinCapReads.push(index);
            if (index === 2) return new File([originalBytes], 'burst.png', { type: 'image/png' });
            throw new DOMException('File not found', 'NotFoundError');
          }),
        } as unknown as FileSystemFileHandle,
      },
    }));
    const resWithinCap = await ingestFilesToProject(
      [{ file: new File([originalBytes], 'burst.png', { type: 'image/png' }) }],
      'p1',
      captureRefs(withinCapDocs).deps,
      { existingDocuments: withinCapDocs },
    );
    expect(resWithinCap.added).toBe(0);
    expect(resWithinCap.alreadyInProject).toBe(1);
    expect(withinCapReads).toEqual([9, 8, 7, 6, 5, 4, 3, 2]);
  });

  it('skips a twice-dropped unedited snapshot file with the plain sentence when its stored snapshot loads untouched now', async () => {
    const bytes = new Uint8Array([15, 25, 35, 45, 55, 65]);
    const rawPixels = pixels(6, 6, 44);
    openImageFileMock.mockResolvedValue({
      width: 6,
      height: 6,
      originalWidth: 6,
      originalHeight: 6,
      pixels: rawPixels,
    } as never);
    saveSnapshotMock.mockResolvedValue({
      tileDocumentId: 'snap-untouched-1',
      estimatedBytes: 256,
      fidelity: 'editable',
    });

    const first = captureRefs();
    const firstSummary = await ingestFilesToProject(
      [{ file: new File([bytes], 'locker-01.jpg', { type: 'image/jpeg' }) }],
      'p1',
      first.deps,
    );
    expect(firstSummary.added).toBe(1);
    const savedRef = first.refs[0]!;
    expect(savedRef.source.kind).toBe('snapshot');

    loadSnapshotMock.mockResolvedValue({
      fidelity: 'editable',
      document: {
        id: 'doc-1',
        name: 'locker-01',
        width: 6,
        height: 6,
        revision: 1,
        selection: null,
        annotations: [],
        layoutFrames: [],
        layers: [
          {
            id: 'layer-1',
            name: 'locker-01',
            type: 'raster',
            visible: true,
            locked: false,
            opacity: 1,
            blendMode: 'normal',
            offset: { x: 0, y: 0 },
            rotation: 0,
            sourceSize: { w: 6, h: 6 },
            size: { w: 6, h: 6 },
            hasMask: false,
            maskEnabled: true,
            maskLinked: true,
            effects: [],
            styles: [],
            parentId: null,
            clipToBelow: false,
            adjustmentScope: 'backdrop',
            collapsed: false,
            colorLabel: 'none',
          },
        ],
      } as never,
      composite: pixels(6, 6, 44),
      layerPixels: new Map([['layer-1', pixels(6, 6, 44)]]),
      maskPixels: new Map(),
    });

    saveSnapshotMock.mockClear();
    const second = captureRefs([savedRef]);
    const secondSummary = await ingestFilesToProject(
      [{ file: new File([bytes], 'locker-01.jpg', { type: 'image/jpeg' }) }],
      'p1',
      second.deps,
      { existingDocuments: [savedRef] },
    );

    expect(secondSummary.added).toBe(0);
    expect(secondSummary.alreadyInProject).toBe(1);
    expect(secondSummary.skipped).toEqual([]);
    expect(second.refs).toHaveLength(0);
    expect(saveSnapshotMock).not.toHaveBeenCalled();
    expect(loadSnapshotMock).toHaveBeenCalledWith('snap-untouched-1');
    expect(ingestSummaryToast(secondSummary)).toBe('1 photo is already in this project.');
  });

  it('imports a dropped file when the stored snapshot was edited after import, has adjustments, is missing, has replacement lineage, or was imported before provenance fields existed', async () => {
    const bytes = new Uint8Array([81, 82, 83, 84, 85]);
    const rawPixels = pixels(4, 4, 66);
    openImageFileMock.mockResolvedValue({
      width: 4,
      height: 4,
      originalWidth: 4,
      originalHeight: 4,
      pixels: rawPixels,
    } as never);
    saveSnapshotMock.mockResolvedValue({
      tileDocumentId: 'snap-orig-1',
      estimatedBytes: 128,
      fidelity: 'editable',
    });

    const first = captureRefs();
    await ingestFilesToProject([{ file: new File([bytes], 'edited-check.jpg', { type: 'image/jpeg' }) }], 'p1', first.deps);
    const untouchedRef = first.refs[0]!;

    const makeLoadedSnapshot = (overrides?: {
      revision?: number;
      hasMask?: boolean;
      layerSeed?: number;
      maskSeed?: number;
      effects?: unknown[];
      extraLayer?: boolean;
    }) => ({
      fidelity: 'editable' as const,
      document: {
        id: 'doc-1',
        name: 'edited-check',
        width: 4,
        height: 4,
        revision: overrides?.revision ?? 1,
        selection: null,
        annotations: [],
        layoutFrames: [],
        layers: [
          {
            id: 'l1',
            name: 'edited-check',
            type: 'raster',
            visible: true,
            locked: false,
            opacity: 1,
            blendMode: 'normal',
            offset: { x: 0, y: 0 },
            rotation: 0,
            sourceSize: { w: 4, h: 4 },
            size: { w: 4, h: 4 },
            hasMask: overrides?.hasMask ?? false,
            maskEnabled: true,
            maskLinked: true,
            effects: overrides?.effects ?? [],
            styles: [],
            parentId: null,
            clipToBelow: false,
            adjustmentScope: 'backdrop',
            collapsed: false,
            colorLabel: 'none',
          },
          ...(overrides?.extraLayer ? [{ id: 'l2', name: 'Curves', type: 'adjustment', visible: true, hasMask: false, effects: [], styles: [] }] : []),
        ],
      } as never,
      composite: pixels(4, 4, 66),
      layerPixels: new Map([['l1', pixels(4, 4, overrides?.layerSeed ?? 66)]]),
      maskPixels: overrides?.maskSeed !== undefined ? new Map([['l1', pixels(4, 4, overrides.maskSeed)]]) : new Map(),
    });

    // 1. Edited after import via new head + archived version: must IMPORT without skipping.
    loadSnapshotMock.mockResolvedValue(makeLoadedSnapshot());
    const editedVersionedRef: LibraryDocumentRef = {
      ...untouchedRef,
      source: { kind: 'snapshot', tileDocumentId: 'snap-edited-head', fidelity: 'editable' },
      revisionAtAdd: 2,
      versions: [{
        id: 'ver-1',
        tileDocumentId: 'snap-orig-1',
        savedAt: 10,
        estimatedBytes: 128,
        revisionAtSave: 1,
        title: untouchedRef.title,
        width: 4,
        height: 4,
        sourceByteHash: untouchedRef.sourceByteHash,
      }],
    };
    const resEditedVersion = await ingestFilesToProject(
      [{ file: new File([bytes], 'edited-check.jpg', { type: 'image/jpeg' }) }],
      'p1',
      captureRefs().deps,
      { existingDocuments: [editedVersionedRef] },
    );
    expect(resEditedVersion.added).toBe(1);
    expect(resEditedVersion.alreadyInProject).toBeUndefined();

    // 2. Edited in-place with an adjustment effect on the layer: must IMPORT.
    loadSnapshotMock.mockResolvedValue(makeLoadedSnapshot({ effects: [{ id: 'adj-1', type: 'exposure', enabled: true, params: {} }] }));
    const resAdjusted = await ingestFilesToProject(
      [{ file: new File([bytes], 'edited-check.jpg', { type: 'image/jpeg' }) }],
      'p1',
      captureRefs().deps,
      { existingDocuments: [untouchedRef] },
    );
    expect(resAdjusted.added).toBe(1);
    expect(resAdjusted.alreadyInProject).toBeUndefined();

    // 3. Edited in-place with an adjustment layer: must IMPORT.
    loadSnapshotMock.mockResolvedValue(makeLoadedSnapshot({ extraLayer: true }));
    const resAdjustmentLayer = await ingestFilesToProject(
      [{ file: new File([bytes], 'edited-check.jpg', { type: 'image/jpeg' }) }],
      'p1',
      captureRefs().deps,
      { existingDocuments: [untouchedRef] },
    );
    expect(resAdjustmentLayer.added).toBe(1);
    expect(resAdjustmentLayer.alreadyInProject).toBeUndefined();

    // 4. Snapshot missing from IndexedDB: must IMPORT.
    loadSnapshotMock.mockResolvedValue(null);
    const resMissing = await ingestFilesToProject(
      [{ file: new File([bytes], 'edited-check.jpg', { type: 'image/jpeg' }) }],
      'p1',
      captureRefs().deps,
      { existingDocuments: [untouchedRef] },
    );
    expect(resMissing.added).toBe(1);
    expect(resMissing.alreadyInProject).toBeUndefined();

    // 5. Snapshot load rejects (corrupt/unreadable): must IMPORT.
    loadSnapshotMock.mockRejectedValue(new Error('corrupt snapshot'));
    const resCorrupt = await ingestFilesToProject(
      [{ file: new File([bytes], 'edited-check.jpg', { type: 'image/jpeg' }) }],
      'p1',
      captureRefs().deps,
      { existingDocuments: [untouchedRef] },
    );
    expect(resCorrupt.added).toBe(1);
    expect(resCorrupt.alreadyInProject).toBeUndefined();

    // 6. Replacement lineage present: must IMPORT even if snapshot loads cleanly.
    loadSnapshotMock.mockResolvedValue(makeLoadedSnapshot());
    const replacedRef: LibraryDocumentRef = {
      ...untouchedRef,
      replacedSource: {
        tileDocumentId: 'snap-orig-1',
        archivedVersionId: 'ver-prior',
        priorVersionIds: ['ver-prior'],
      },
    };
    const resReplaced = await ingestFilesToProject(
      [{ file: new File([bytes], 'edited-check.jpg', { type: 'image/jpeg' }) }],
      'p1',
      captureRefs().deps,
      { existingDocuments: [replacedRef] },
    );
    expect(resReplaced.added).toBe(1);
    expect(resReplaced.alreadyInProject).toBeUndefined();

    // 7. Legacy photo imported before this change (has sourceByteHash but no recorded provenance field): must IMPORT.
    loadSnapshotMock.mockClear();
    loadSnapshotMock.mockResolvedValue(makeLoadedSnapshot());
    const legacyRef: LibraryDocumentRef = {
      id: 'legacy-doc',
      title: 'edited-check',
      width: 4,
      height: 4,
      layerCount: 1,
      thumbnail: null,
      addedAt: 100,
      revisionAtAdd: 1,
      storageBytes: 128,
      source: { kind: 'snapshot', tileDocumentId: 'snap-orig-1', fidelity: 'editable' },
      sourceByteHash: untouchedRef.sourceByteHash,
    };
    const resLegacy = await ingestFilesToProject(
      [{ file: new File([bytes], 'edited-check.jpg', { type: 'image/jpeg' }) }],
      'p1',
      captureRefs().deps,
      { existingDocuments: [legacyRef] },
    );
    expect(resLegacy.added).toBe(1);
    expect(resLegacy.alreadyInProject).toBeUndefined();
    expect(loadSnapshotMock).not.toHaveBeenCalled();

    // 8. Recorded byteLength differs from dropped file length: must IMPORT without loading snapshot.
    loadSnapshotMock.mockClear();
    loadSnapshotMock.mockResolvedValue(makeLoadedSnapshot());
    const mismatchedLengthRef: LibraryDocumentRef = {
      ...untouchedRef,
      importedSnapshot: {
        ...untouchedRef.importedSnapshot!,
        byteLength: bytes.byteLength + 1,
      },
    };
    const resLengthMismatch = await ingestFilesToProject(
      [{ file: new File([bytes], 'edited-check.jpg', { type: 'image/jpeg' }) }],
      'p1',
      captureRefs().deps,
      { existingDocuments: [mismatchedLengthRef] },
    );
    expect(resLengthMismatch.added).toBe(1);
    expect(resLengthMismatch.alreadyInProject).toBeUndefined();
    expect(loadSnapshotMock).not.toHaveBeenCalled();
  });

  it('enforces the shared cap of 8 candidate reads across both linked handles and untouched snapshots', async () => {
    const bytes = new Uint8Array([11, 22, 33, 44, 55, 66, 77]);
    const rawPixels = pixels(4, 4, 21);
    openImageFileMock.mockResolvedValue({
      width: 4,
      height: 4,
      originalWidth: 4,
      originalHeight: 4,
      pixels: rawPixels,
    } as never);
    saveSnapshotMock.mockResolvedValue({ tileDocumentId: 'snap-cap-seed', estimatedBytes: 128, fidelity: 'editable' });

    const seed = captureRefs();
    await ingestFilesToProject([{ file: new File([bytes], 'shared-cap.jpg', { type: 'image/jpeg' }) }], 'p1', seed.deps);
    const seedRef = seed.refs[0]!;

    const readEvents: string[] = [];
    loadSnapshotMock.mockImplementation(async (tileId: string) => {
      readEvents.push(`snap:${tileId}`);
      if (tileId === 'snap-match-9th') {
        return {
          fidelity: 'editable',
          document: {
            id: 'd', name: 'shared-cap', width: 4, height: 4, revision: 1, selection: null, annotations: [], layoutFrames: [],
            layers: [{ id: 'l1', name: 'shared-cap', type: 'raster', visible: true, locked: false, opacity: 1, blendMode: 'normal',
              offset: { x: 0, y: 0 }, rotation: 0, sourceSize: { w: 4, h: 4 }, size: { w: 4, h: 4 }, hasMask: false, maskEnabled: true,
              maskLinked: true, effects: [], styles: [], parentId: null, clipToBelow: false, adjustmentScope: 'backdrop', collapsed: false, colorLabel: 'none' }],
          } as never,
          composite: pixels(4, 4, 21),
          layerPixels: new Map([['l1', pixels(4, 4, 21)]]),
          maskPixels: new Map(),
        };
      }
      return null;
    });

    // 4 missing snapshots + 4 missing handles (most recent 8), followed by a 9th matching snapshot.
    const mixedDocs: LibraryDocumentRef[] = [
      {
        ...seedRef,
        id: 'oldest-match',
        addedAt: 100,
        source: { kind: 'snapshot', tileDocumentId: 'snap-match-9th', fidelity: 'editable' },
        ...(seedRef.importedSnapshot ? { importedSnapshot: { ...seedRef.importedSnapshot, tileDocumentId: 'snap-match-9th' } } : {}),
      },
      ...Array.from({ length: 4 }, (_, i): LibraryDocumentRef => ({
        ...seedRef,
        id: `snap-miss-${i}`,
        addedAt: 200 + i * 2,
        source: { kind: 'snapshot', tileDocumentId: `snap-miss-${i}`, fidelity: 'editable' },
        ...(seedRef.importedSnapshot ? { importedSnapshot: { ...seedRef.importedSnapshot, tileDocumentId: `snap-miss-${i}` } } : {}),
      })),
      ...Array.from({ length: 4 }, (_, i): LibraryDocumentRef => ({
        id: `handle-miss-${i}`,
        title: 'shared-cap',
        width: 4,
        height: 4,
        layerCount: 1,
        thumbnail: null,
        addedAt: 201 + i * 2,
        sourceByteHash: seedRef.sourceByteHash,
        source: {
          kind: 'handle',
          handle: {
            kind: 'file',
            name: 'shared-cap.jpg',
            queryPermission: vi.fn(async () => 'granted' as PermissionState),
            getFile: vi.fn(async () => {
              readEvents.push(`handle:${i}`);
              throw new DOMException('Not found', 'NotFoundError');
            }),
          } as unknown as FileSystemFileHandle,
        },
      })),
    ];

    const res = await ingestFilesToProject(
      [{ file: new File([bytes], 'shared-cap.jpg', { type: 'image/jpeg' }) }],
      'p1',
      captureRefs().deps,
      { existingDocuments: mixedDocs },
    );

    expect(res.added).toBe(1);
    expect(res.alreadyInProject).toBeUndefined();
    expect(readEvents).toEqual([
      'handle:3',
      'snap:snap-miss-3',
      'handle:2',
      'snap:snap-miss-2',
      'handle:1',
      'snap:snap-miss-1',
      'handle:0',
      'snap:snap-miss-0',
    ]);
  });

  it('confirms the proving photo is still in the project with the same head after the byte proof before skipping', async () => {
    const bytes = new Uint8Array([91, 92, 93, 94, 95, 96]);
    const rawPixels = pixels(4, 4, 33);
    openImageFileMock.mockResolvedValue({
      width: 4,
      height: 4,
      originalWidth: 4,
      originalHeight: 4,
      pixels: rawPixels,
    } as never);
    saveSnapshotMock.mockResolvedValue({
      tileDocumentId: 'snap-confirm-1',
      estimatedBytes: 128,
      fidelity: 'editable',
    });

    const seed = captureRefs();
    await ingestFilesToProject(
      [{ file: new File([bytes], 'confirm-photo.png', { type: 'image/png' }) }],
      'p1',
      seed.deps,
    );
    const snapshotRef = seed.refs[0]!;

    const makeUntouchedLoaded = () => ({
      fidelity: 'editable' as const,
      document: {
        id: 'd-confirm',
        name: 'confirm-photo',
        width: 4,
        height: 4,
        revision: 1,
        selection: null,
        annotations: [],
        layoutFrames: [],
        layers: [{
          id: 'l1',
          name: 'confirm-photo',
          type: 'raster',
          visible: true,
          locked: false,
          opacity: 1,
          blendMode: 'normal',
          offset: { x: 0, y: 0 },
          rotation: 0,
          sourceSize: { w: 4, h: 4 },
          size: { w: 4, h: 4 },
          hasMask: false,
          maskEnabled: true,
          maskLinked: true,
          effects: [],
          styles: [],
          parentId: null,
          clipToBelow: false,
          adjustmentScope: 'backdrop',
          collapsed: false,
          colorLabel: 'none',
        }],
      } as never,
      composite: pixels(4, 4, 33),
      layerPixels: new Map([['l1', pixels(4, 4, 33)]]),
      maskPixels: new Map(),
    });
    loadSnapshotMock.mockResolvedValue(makeUntouchedLoaded());

    // 1. Proving snapshot removed while reading: must import.
    const removedRun = captureRefs();
    const removedSummary = await ingestFilesToProject(
      [{ file: new File([bytes], 'confirm-photo.png', { type: 'image/png' }) }],
      'p1',
      { ...removedRun.deps, readProjectDocuments: vi.fn(async () => []) },
      { existingDocuments: [snapshotRef] },
    );
    expect(removedSummary.added).toBe(1);
    expect(removedSummary.alreadyInProject).toBeUndefined();

    // 2. Proving snapshot head changed (new tile/revision) while reading: must import.
    const changedHeadRef: LibraryDocumentRef = {
      ...snapshotRef,
      source: { kind: 'snapshot', tileDocumentId: 'snap-confirm-edited', fidelity: 'editable' },
      revisionAtAdd: 2,
    };
    const changedRun = captureRefs();
    const changedSummary = await ingestFilesToProject(
      [{ file: new File([bytes], 'confirm-photo.png', { type: 'image/png' }) }],
      'p1',
      { ...changedRun.deps, readProjectDocuments: vi.fn(async () => [changedHeadRef]) },
      { existingDocuments: [snapshotRef] },
    );
    expect(changedSummary.added).toBe(1);
    expect(changedSummary.alreadyInProject).toBeUndefined();

    // 3. Project missing/trashed during read (`null`): must not report already in project.
    const missingProjectRun = captureRefs();
    const missingProjectSummary = await ingestFilesToProject(
      [{ file: new File([bytes], 'confirm-photo.png', { type: 'image/png' }) }],
      'p1',
      { ...missingProjectRun.deps, readProjectDocuments: vi.fn(async () => null) },
      { existingDocuments: [snapshotRef] },
    );
    expect(missingProjectSummary.added).toBe(1);
    expect(missingProjectSummary.alreadyInProject).toBeUndefined();

    // 4. Linked handle removed while reading: must import even when handle bytes still match on disk.
    const readableHandle = {
      kind: 'file',
      name: 'confirm-handle.png',
      queryPermission: vi.fn(async () => 'granted' as PermissionState),
      getFile: vi.fn(async () => new File([bytes], 'confirm-handle.png', { type: 'image/png' })),
    } as unknown as FileSystemFileHandle;
    const seedHandle = captureRefs();
    await ingestFilesToProject(
      [{ file: new File([bytes], 'confirm-handle.png', { type: 'image/png' }), handle: readableHandle }],
      'p1',
      seedHandle.deps,
    );
    const handleRef = seedHandle.refs[0]!;
    const handleRemovedRun = captureRefs();
    const handleRemovedSummary = await ingestFilesToProject(
      [{ file: new File([bytes], 'confirm-handle.png', { type: 'image/png' }) }],
      'p1',
      { ...handleRemovedRun.deps, readProjectDocuments: vi.fn(async () => []) },
      { existingDocuments: [handleRef] },
    );
    expect(handleRemovedSummary.added).toBe(1);
    expect(handleRemovedSummary.alreadyInProject).toBeUndefined();

    // 5. Same proving snapshot still present with only rating/flag changed: still skips.
    const ratedRef: LibraryDocumentRef = { ...snapshotRef, rating: 5, flag: 'pick' };
    const ratedRun = captureRefs();
    const ratedSummary = await ingestFilesToProject(
      [{ file: new File([bytes], 'confirm-photo.png', { type: 'image/png' }) }],
      'p1',
      { ...ratedRun.deps, readProjectDocuments: vi.fn(async () => [ratedRef]) },
      { existingDocuments: [snapshotRef] },
    );
    expect(ratedSummary.added).toBe(0);
    expect(ratedSummary.alreadyInProject).toBe(1);
  });

  it('binds the source SHA-256 inside importedSnapshot so a stale top-level sourceByteHash never makes a different file look like a duplicate', async () => {
    const bytesA = new Uint8Array([10, 20, 30, 40, 50, 60]);
    const bytesB = new Uint8Array([99, 88, 77, 66, 55, 44]); // same length as A, different bytes
    const pixelsA = pixels(4, 4, 15);
    const pixelsB = pixels(4, 4, 215);

    openImageFileMock.mockImplementation(async (file) => {
      const content = new Uint8Array(await file.arrayBuffer());
      const matchedA = content[0] === bytesA[0];
      return {
        width: 4,
        height: 4,
        originalWidth: 4,
        originalHeight: 4,
        pixels: matchedA ? pixelsA : pixelsB,
      } as never;
    });
    saveSnapshotMock.mockResolvedValue({
      tileDocumentId: 'snap-bound-a',
      estimatedBytes: 128,
      fidelity: 'editable',
    });

    // Import file A as a snapshot.
    const seedA = captureRefs();
    await ingestFilesToProject([{ file: new File([bytesA], 'same-name.png', { type: 'image/png' }) }], 'p1', seedA.deps);
    const refA = seedA.refs[0]!;
    expect(refA.title).toBe('same-name');
    expect(refA.importedSnapshot?.sourceFilename).toBe('same-name.png');

    // Compute file B's SHA-256 by seeding B into an isolated project.
    const seedB = captureRefs();
    await ingestFilesToProject([{ file: new File([bytesB], 'same-name.png', { type: 'image/png' }) }], 'p-other', seedB.deps);
    const hashB = seedB.refs[0]!.sourceByteHash!;
    expect(hashB).not.toBe(refA.sourceByteHash);

    // Stored snapshot for A loads untouched with A's pixels.
    loadSnapshotMock.mockResolvedValue({
      fidelity: 'editable',
      document: {
        id: 'doc-a',
        name: 'same-name',
        width: 4,
        height: 4,
        revision: 1,
        selection: null,
        annotations: [],
        layoutFrames: [],
        layers: [{
          id: 'l1',
          name: 'same-name',
          type: 'raster',
          visible: true,
          locked: false,
          opacity: 1,
          blendMode: 'normal',
          offset: { x: 0, y: 0 },
          rotation: 0,
          sourceSize: { w: 4, h: 4 },
          size: { w: 4, h: 4 },
          hasMask: false,
          maskEnabled: true,
          maskLinked: true,
          effects: [],
          styles: [],
          parentId: null,
          clipToBelow: false,
          adjustmentScope: 'backdrop',
          collapsed: false,
          colorLabel: 'none',
        }],
      } as never,
      composite: pixels(4, 4, 15),
      layerPixels: new Map([['l1', pixels(4, 4, 15)]]),
      maskPixels: new Map(),
    });

    // 1. Stale top-level sourceByteHash mutated to file B's hash: dropping B MUST IMPORT.
    const staleSourceHashRef: LibraryDocumentRef = {
      ...refA,
      sourceByteHash: hashB,
    };
    const dropB = captureRefs([staleSourceHashRef]);
    const summaryB = await ingestFilesToProject(
      [{ file: new File([bytesB], 'same-name.png', { type: 'image/png' }) }],
      'p1',
      dropB.deps,
      { existingDocuments: [staleSourceHashRef] },
    );
    expect(summaryB.added).toBe(1);
    expect(summaryB.alreadyInProject).toBeUndefined();

    // 2. Dropping A still skips using ONLY importedSnapshot's bound sourceByteHash,
    // even when the separate top-level sourceByteHash is absent or stale.
    const { sourceByteHash: _omitted, ...refAWithoutTopLevelHash } = refA;
    const dropAWithoutTopLevel = captureRefs([refAWithoutTopLevelHash]);
    const summaryA = await ingestFilesToProject(
      [{ file: new File([bytesA], 'same-name.png', { type: 'image/png' }) }],
      'p1',
      dropAWithoutTopLevel.deps,
      { existingDocuments: [refAWithoutTopLevelHash] },
    );
    expect(summaryA.added).toBe(0);
    expect(summaryA.alreadyInProject).toBe(1);

    // 3. Earlier-branch provenance record lacking bound sourceByteHash is not provable: MUST IMPORT without reading snapshot.
    loadSnapshotMock.mockClear();
    const earlierBranchRef: LibraryDocumentRef = {
      ...refA,
      importedSnapshot: {
        tileDocumentId: refA.importedSnapshot!.tileDocumentId,
        revision: refA.importedSnapshot!.revision,
        byteLength: refA.importedSnapshot!.byteLength,
        compositeHash: refA.importedSnapshot!.compositeHash,
      } as never,
    };
    const dropEarlier = captureRefs([earlierBranchRef]);
    const summaryEarlier = await ingestFilesToProject(
      [{ file: new File([bytesA], 'same-name.png', { type: 'image/png' }) }],
      'p1',
      dropEarlier.deps,
      { existingDocuments: [earlierBranchRef] },
    );
    expect(summaryEarlier.added).toBe(1);
    expect(summaryEarlier.alreadyInProject).toBeUndefined();
    expect(loadSnapshotMock).not.toHaveBeenCalled();

    // 4. Head tileDocumentId or revision mismatching importedSnapshot: MUST IMPORT without reading snapshot.
    loadSnapshotMock.mockClear();
    const headMismatchRef: LibraryDocumentRef = {
      ...refA,
      revisionAtAdd: 2,
    };
    const dropMismatch = captureRefs([headMismatchRef]);
    const summaryMismatch = await ingestFilesToProject(
      [{ file: new File([bytesA], 'same-name.png', { type: 'image/png' }) }],
      'p1',
      dropMismatch.deps,
      { existingDocuments: [headMismatchRef] },
    );
    expect(summaryMismatch.added).toBe(1);
    expect(summaryMismatch.alreadyInProject).toBeUndefined();
    expect(loadSnapshotMock).not.toHaveBeenCalled();
  });
});

describe('pooled snapshot reads', () => {
  function sessionSpy() {
    const sessions: { decode: ReturnType<typeof vi.fn>; dispose: ReturnType<typeof vi.fn> }[] = [];
    const createDecodeSession = vi.fn(() => {
      const session = { decode: vi.fn(async () => null), dispose: vi.fn() };
      sessions.push(session);
      return session;
    });
    return { sessions, createDecodeSession };
  }

  function rasterSources(count: number): IngestSource[] {
    return Array.from({ length: count }, (_, index) => ({ file: makeFile(`s${index.toString().padStart(3, '0')}.jpg`) }));
  }

  /** Decodes after a delay that makes later files finish first. */
  function useReversedDelays(count: number): void {
    openImageFileMock.mockImplementation((async (file: File) => {
      const index = Number(file.name.slice(1, 4));
      await new Promise((resolve) => setTimeout(resolve, (count - index) % 7));
      if (file.name === 's004.jpg') throw new Error('bad pixels');
      return { width: 8, height: 6, originalWidth: 8, originalHeight: 6, pixels: pixels(8, 6, index) };
    }) as never);
    saveSnapshotMock.mockImplementation((async (input: { document: { name: string } }) => ({
      tileDocumentId: `tile-${input.document.name}`,
      estimatedBytes: 10,
      fidelity: 'editable',
    })) as never);
  }

  function normalised(refs: readonly LibraryDocumentRef[]) {
    return refs.map(({ id: _id, addedAt: _addedAt, ...rest }) => rest);
  }

  it('reuses a bounded set of decode sessions for 30 snapshot photos and disposes them', async () => {
    useReversedDelays(30);
    const spy = sessionSpy();
    const { deps } = captureRefs();

    await ingestFilesToProject(rasterSources(30), 'p1', { ...deps, createDecodeSession: spy.createDecodeSession, readConcurrency: 3 });

    expect(spy.createDecodeSession.mock.calls.length).toBeGreaterThan(0);
    expect(spy.createDecodeSession.mock.calls.length).toBeLessThanOrEqual(3);
    const decoders = new Set(spy.sessions.map((session) => session.decode));
    expect(openImageFileMock).toHaveBeenCalledTimes(30);
    for (const [, options] of openImageFileMock.mock.calls as unknown as [File, { decodeWorker?: unknown }][]) {
      expect(decoders.has(options.decodeWorker as never)).toBe(true);
    }
    for (const session of spy.sessions) expect(session.dispose).toHaveBeenCalledTimes(1);
  });

  it('stores rows in input order under shuffled completion, equal to the serial path, and reports the bad file', async () => {
    useReversedDelays(30);
    const serial = captureRefs();
    const serialSummary = await ingestFilesToProject(rasterSources(30), 'p1', { ...serial.deps, readConcurrency: 1 });
    const pooled = captureRefs();
    const pooledSummary = await ingestFilesToProject(rasterSources(30), 'p1', { ...pooled.deps, readConcurrency: 4 });

    expect(pooledSummary).toEqual(serialSummary);
    expect(pooledSummary.added).toBe(29);
    expect(pooledSummary.skipped).toHaveLength(1);
    expect(pooledSummary.skipped[0]!.name).toBe('s004.jpg');
    expect(normalised(pooled.refs)).toEqual(normalised(serial.refs));
    const titles = pooled.refs.map((ref) => ref.title);
    expect(titles).toEqual(rasterSources(30).map((source) => source.file.name.replace('.jpg', '')).filter((name) => name !== 's004'));
    // One import, one date: a stable "newest first" then keeps the order the photos came in.
    expect(new Set(pooled.refs.map((ref) => ref.addedAt)).size).toBe(1);
  });

  it('reports progress in order and writes the original batches', async () => {
    useReversedDelays(30);
    const groups: number[] = [];
    const deps: IngestDeps = {
      addDocumentToProject: vi.fn(),
      addDocumentsToProject: vi.fn(async (_id: string, refs: readonly LibraryDocumentRef[]) => { groups.push(refs.length); }),
    };
    const progress: number[] = [];
    await ingestFilesToProject(rasterSources(30), 'p1', { ...deps, readConcurrency: 4 }, { onProgress: (done) => progress.push(done) });

    expect(progress).toEqual(Array.from({ length: 30 }, (_, index) => index + 1));
    expect(groups).toEqual([INGEST_WRITE_BATCH, 30 - 1 - INGEST_WRITE_BATCH]);
  });

  it('on abort disposes every session and reclaims snapshots read ahead without writing them', async () => {
    useReversedDelays(30);
    const spy = sessionSpy();
    const controller = new AbortController();
    const written: LibraryDocumentRef[] = [];
    const deps: IngestDeps = {
      addDocumentToProject: vi.fn(),
      addDocumentsToProject: vi.fn(async (_id: string, refs: readonly LibraryDocumentRef[]) => { written.push(...refs); }),
      createDecodeSession: spy.createDecodeSession,
      readConcurrency: 4,
    };

    const summary = await ingestFilesToProject(rasterSources(30), 'p1', deps, {
      signal: controller.signal,
      onProgress: (done) => { if (done === 6) controller.abort(); },
    });
    const writesAtReturn = written.length;
    await new Promise((resolve) => setTimeout(resolve, 30));

    expect(summary.stopped).toBe(true);
    expect(summary.added).toBe(5);
    expect(written).toHaveLength(writesAtReturn);
    expect(written.map((ref) => ref.title)).toEqual(['s000', 's001', 's002', 's003', 's005']);
    expect(openImageFileMock.mock.calls.length).toBeLessThanOrEqual(6 + 3);
    for (const session of spy.sessions) expect(session.dispose).toHaveBeenCalledTimes(1);
    // Every snapshot saved beyond the six consumed was reclaimed.
    expect(saveSnapshotMock.mock.calls.length - discardSnapshotMock.mock.calls.length).toBe(5);
  });

  it('keeps 16-bit depth and exact binary16 rounding when saving a linked file snapshot (Back to Original)', async () => {
    // Include boundary sRGB/alpha codes (48188, 32767, 8191) where mantissa rounding carries into the exponent.
    const raw = [48_188, 32_767, 65_535, 8_191, 25_464, 48_189, 0, 65_535];
    const deepData = new Uint16Array(raw);
    const backing = deepData.buffer;
    // Real 16-bit PNG/TIFF decodes (`deepSource: true`) return an `ImageData` in `bitmap` without `pixels`.
    const imageDataBitmap = typeof ImageData !== 'undefined'
      ? new ImageData(new Uint8ClampedArray([128, 128, 128, 255, 128, 128, 128, 255]), 2, 1)
      : ({ width: 2, height: 1, close: vi.fn() } as unknown as ImageBitmap);
    openImageFileMock.mockResolvedValueOnce({
      bitmap: imageDataBitmap,
      ...(typeof ImageData !== 'undefined' ? {} : { pixels: pixels(2, 1, 128) }),
      deepPixels: { format: 'rgba16-srgb', width: 2, height: 1, data: deepData },
      width: 2,
      height: 1,
      originalWidth: 2,
      originalHeight: 1,
      name: 'deep.png',
      resized: false,
      colorProfile: { status: 'srgb' } as never,
      embeddedColorProfile: null,
      dpi: null,
      sourceProvenance: {} as never,
    });
    saveSnapshotMock.mockResolvedValueOnce({
      tileDocumentId: 'doc-16bit',
      fidelity: 'editable',
      estimatedBytes: 128,
      storedDepth: 16,
    } as never);

    await saveIngestFileSnapshot(makeFile('deep.png'));

    expect(openImageFileMock).toHaveBeenCalledWith(expect.any(File), expect.objectContaining({ deepSource: true }));
    const savedInput = saveSnapshotMock.mock.calls[0]![0];
    expect(savedInput.document.bitDepth).toBe(16);
    const layer = savedInput.document.layers[0]!;
    const packed = savedInput.readLayerDeepPixels?.(layer);
    expect(packed).toMatchObject({ width: 4, height: 1 });
    expect(packed?.data.byteLength).toBe(16);
    // In-place conversion reuses the decoded ArrayBuffer without doubling memory.
    expect(packed?.data.buffer).toBe(backing);
    const f32 = new Float32Array(1);
    const u32 = new Uint32Array(f32.buffer);
    const expected = raw.map((code, index) => {
      const unit = code / 65_535;
      f32[0] = (index & 3) === 3 ? unit : unit <= 0.04045 ? unit / 12.92 : Math.pow((unit + 0.055) / 1.055, 2.4);
      return float32BitsToHalfBits(u32[0]!);
    });
    expect(Array.from(new Uint16Array(packed!.data.buffer, packed!.data.byteOffset, 8))).toEqual(expected);
  });
});

describe('an import a person watches', () => {
  const sources = ['a.png', 'b.png', 'c.png'].map((name) => ({ file: makeFile(name), handle: fakeHandle }));
  const deps: IngestDeps = { readConcurrency: 1, addDocumentToProject: async (id, ref) => { await appendProjectDocuments(id, [ref], Date.now(), 'not-the-person'); } };
  const leave = (keep: number) => mutateProject('p1', (project) => ({ ...project, documents: project.documents.slice(0, keep) }), 'not-the-person');
  beforeEach(async () => {
    vi.stubGlobal('indexedDB', new IDBFactory());
    openImageFileMock.mockResolvedValue({ width: 10, height: 10, originalWidth: 10, originalHeight: 10 } as never);
    await saveProject({ id: 'p1', name: 'Shelf', createdAt: 1, updatedAt: 1, documents: [] });
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  it('stands as running until it ends, and counts only the photos the project still holds', async () => {
    const seen: (string | undefined)[] = [];
    let removed: Promise<unknown> | undefined;
    const summary = await ingestFilesToProject(sources, 'p1', { ...deps, addDocumentToProject: async (id, ref) => {
      await deps.addDocumentToProject(id, ref);
      removed ??= leave(0);
      await removed;
    } }, { onProgress: () => { seen.push(photosArriving('p1')?.projectId); } });
    expect(seen).toEqual(['p1', 'p1', 'p1']);
    expect(photosArriving()).toBeUndefined();
    expect(summary).toMatchObject({ added: 2, removedSince: 1, total: 3 });
  });

  it('stopped with Take Out hands over what arrived before it counts', async () => {
    const takeOut = vi.fn(async () => { await leave(0); });
    const summary = await ingestFilesToProject(sources, 'p1', deps, {
      onProgress: (done) => { if (done === 2) photosArriving('p1')!.stop(takeOut); },
    });
    expect(takeOut).toHaveBeenCalledWith([expect.anything(), expect.anything()]);
    expect(summary).toMatchObject({ added: 0, total: 3, stopped: true });
  });
});
