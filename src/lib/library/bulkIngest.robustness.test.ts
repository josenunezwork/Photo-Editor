import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { PixelBuffer } from '@/lib/export/exportFormats';

import type { LibraryDocumentRef } from './types';

// Decode and persist collaborators are mocked: these tests are about what the batch loop does when a
// caller's callback throws, when a batch is very large, and when reads finish out of order.
vi.mock('@/lib/image/open', () => ({ openImageFile: vi.fn() }));
vi.mock('./projectDocuments', () => ({
  saveProjectDocumentSnapshotAtIdV1: vi.fn(),
  discardFreshProjectDocumentSnapshotV1: vi.fn(),
  loadProjectDocumentSnapshot: vi.fn(),
}));

import { openImageFile } from '@/lib/image/open';

import { discardFreshProjectDocumentSnapshotV1, saveProjectDocumentSnapshotAtIdV1 } from './projectDocuments';
import { INGEST_WRITE_BATCH, ingestFilesToProject, type IngestDeps, type IngestSource } from './bulkIngest';

const openImageFileMock = vi.mocked(openImageFile);
const saveSnapshotMock = vi.mocked(saveProjectDocumentSnapshotAtIdV1);
const discardSnapshotMock = vi.mocked(discardFreshProjectDocumentSnapshotV1);

function makeFile(name: string): File {
  return new File([new Uint8Array([1, 2, 3, 4])], name, { type: 'application/octet-stream' });
}

function pixels(width: number, height: number, seed = 0): PixelBuffer {
  return { width, height, data: new Uint8Array(width * height * 4).fill(seed) };
}

function snapshotSources(count: number): IngestSource[] {
  return Array.from({ length: count }, (_, index) => ({ file: makeFile(`s${index.toString().padStart(3, '0')}.jpg`) }));
}

function groupDeps(): { deps: IngestDeps; refs: LibraryDocumentRef[] } {
  const refs: LibraryDocumentRef[] = [];
  return {
    refs,
    deps: {
      addDocumentToProject: vi.fn(),
      addDocumentsToProject: vi.fn(async (_projectId: string, group: readonly LibraryDocumentRef[]) => { refs.push(...group); }),
    },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  openImageFileMock.mockImplementation((async (file: File) => (
    { width: 8, height: 6, originalWidth: 8, originalHeight: 6, pixels: pixels(8, 6, file.name.length) }
  )) as never);
  saveSnapshotMock.mockImplementation((async (input: { document: { name: string } }) => ({
    tileDocumentId: `tile-${input.document.name}`,
    estimatedBytes: 10,
    fidelity: 'editable',
  })) as never);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('a caller callback that throws', () => {
  it('does not write a landed group a second time when onWritten throws', async () => {
    const { deps, refs } = groupDeps();

    const summary = await ingestFilesToProject(snapshotSources(INGEST_WRITE_BATCH), 'p1', deps, {
      onWritten: () => { throw new Error('caller bug'); },
    });

    expect(refs).toHaveLength(INGEST_WRITE_BATCH);
    expect(new Set(refs.map((ref) => ref.id)).size).toBe(INGEST_WRITE_BATCH);
    expect(summary).toMatchObject({ added: INGEST_WRITE_BATCH, skipped: [], stopped: false });
    expect(discardSnapshotMock).not.toHaveBeenCalled();
  });

  it('keeps the snapshot of a photo whose ref landed when onWritten throws', async () => {
    const refs: LibraryDocumentRef[] = [];
    const deps: IngestDeps = {
      addDocumentToProject: vi.fn(async (_projectId: string, ref: LibraryDocumentRef) => { refs.push(ref); }),
    };

    const summary = await ingestFilesToProject(snapshotSources(1), 'p1', deps, {
      onWritten: () => { throw new Error('caller bug'); },
    });

    expect(refs).toHaveLength(1);
    expect(discardSnapshotMock).not.toHaveBeenCalled();
    expect(summary).toMatchObject({ added: 1, skipped: [], stopped: false });
  });

  it('still writes every photo it read when onProgress throws', async () => {
    const { deps, refs } = groupDeps();

    const summary = await ingestFilesToProject(snapshotSources(3), 'p1', deps, {
      onProgress: () => { throw new Error('caller bug'); },
    });

    expect(refs.map((ref) => ref.title)).toEqual(['s000', 's001', 's002']);
    expect(summary).toMatchObject({ added: 3, skipped: [], stopped: false });
    expect(discardSnapshotMock).not.toHaveBeenCalled();
  });
});

describe('very large batches', () => {
  it('finishes a 30,000-file batch without exhausting the call stack', async () => {
    const sources: IngestSource[] = Array.from({ length: 30_000 }, (_, index) => ({ file: makeFile(`note-${index.toString()}.txt`) }));
    const { deps } = groupDeps();
    let lastDone = 0;

    const summary = await ingestFilesToProject(sources, 'p1', { ...deps, readConcurrency: 2 }, {
      onProgress: (done) => { lastDone = done; },
    });

    expect(summary.total).toBe(30_000);
    expect(summary.skipped).toHaveLength(30_000);
    expect(summary.stopped).toBe(false);
    expect(lastDone).toBe(30_000);
  }, 60_000);
});

describe('date added under pooled reads', () => {
  it('never dates a later row before an earlier one when a later file finishes reading first', async () => {
    let clock = 1_000;
    vi.spyOn(Date, 'now').mockImplementation(() => { clock += 1; return clock; });
    openImageFileMock.mockImplementation((async (file: File) => {
      const index = Number(file.name.slice(1, 4));
      // Later files finish first within each window of the pool.
      await new Promise((resolve) => setTimeout(resolve, (12 - index) % 5));
      return { width: 8, height: 6, originalWidth: 8, originalHeight: 6, pixels: pixels(8, 6, index) };
    }) as never);
    const { deps, refs } = groupDeps();

    await ingestFilesToProject(snapshotSources(12), 'p1', { ...deps, readConcurrency: 4 });

    expect(refs.map((ref) => ref.title)).toEqual(snapshotSources(12).map((source) => source.file.name.replace('.jpg', '')));
    const dates = refs.map((ref) => ref.addedAt);
    expect(dates).toEqual([...dates].sort((left, right) => left - right));
  });

  it('keeps a date the source carries, such as one from a project archive', async () => {
    const { deps, refs } = groupDeps();
    const sources = snapshotSources(3).map((source, index) => ({ ...source, addedAt: 500 - index }));

    await ingestFilesToProject(sources, 'p1', { ...deps, readConcurrency: 2 });

    expect(refs.map((ref) => ref.addedAt)).toEqual([500, 499, 498]);
  });
});

describe('decoded bitmaps', () => {
  it('closes the full-size bitmap of a photo saved as a snapshot', async () => {
    const close = vi.fn();
    class FakeImageBitmap { close = close; }
    vi.stubGlobal('ImageBitmap', FakeImageBitmap);
    openImageFileMock.mockImplementation((async () => (
      { width: 8, height: 6, originalWidth: 8, originalHeight: 6, bitmap: new FakeImageBitmap(), pixels: pixels(8, 6, 3) }
    )) as never);
    const { deps, refs } = groupDeps();

    await ingestFilesToProject(snapshotSources(2), 'p1', deps);

    expect(refs).toHaveLength(2);
    expect(close).toHaveBeenCalledTimes(2);
  });
});
