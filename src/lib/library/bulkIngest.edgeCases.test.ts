import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { encodeRgba8PngFastBytes } from '@/lib/export/pngWriter';
import { installPlatformHost, webPlatformHost, type PlatformFoldersSection } from '@/lib/platform/host/platformHost';
import { PROJECT_IMPORT_RESULT_LIMITS, projectImportResult, type ProjectImportResultTicket } from '@/ui/projects/projectImportResultModel';

import {
  FOLDER_IMPORT_MAX_TRANSFER_BYTES,
  INGEST_SKIP_REASONS,
  INGEST_WRITE_BATCH,
  ingestFilesToProject,
  ingestSummaryToast,
  type IngestDeps,
  type IngestSource,
} from './bulkIngest';
import {
  appendProjectDocument,
  appendProjectDocuments,
  LIBRARY_PROJECT_BYTES_MESSAGE,
  LIBRARY_PROJECT_DOCUMENT_LIMIT_MESSAGE,
  loadProject,
  saveProject,
} from './libraryDb';
import { loadProjectDocumentSnapshot } from './projectDocuments';
import type { LibraryDocumentRef, LibraryProject } from './types';

function makePngBytes(seed: number, width = 4, height = 4): Uint8Array<ArrayBuffer> {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = (seed * 37 + i) & 255;
    data[i + 1] = (seed * 73 + i) & 255;
    data[i + 2] = (seed * 19 + i) & 255;
    data[i + 3] = 255;
  }
  return encodeRgba8PngFastBytes({ width, height, data });
}

function makePngFile(name: string, seed: number, width = 4, height = 4): File {
  return new File([makePngBytes(seed, width, height)], name, { type: 'image/png' });
}

function makeHandle(file: File): FileSystemFileHandle {
  const handle = {
    kind: 'file' as const,
    name: file.name,
    getFile: async () => file,
    queryPermission: async () => 'granted' as const,
    isSameEntry: async (other: unknown) => other === handle,
  };
  return handle as unknown as FileSystemFileHandle;
}

function makeStoredProject(id = 'proj-1', documents: LibraryDocumentRef[] = []): LibraryProject {
  return { id, name: 'Catalogue', createdAt: 1_000, updatedAt: 1_000, documents };
}

function realProjectDeps(): IngestDeps {
  return {
    addDocumentToProject: async (projectId, ref) => {
      const result = await appendProjectDocument(projectId, ref, Date.now());
      if (result.status !== 'changed') throw new Error('missing project');
    },
    addDocumentsToProject: async (projectId, refs) => {
      const result = await appendProjectDocuments(projectId, refs, Date.now());
      if (result.status !== 'changed') throw new Error('missing project');
    },
  };
}

beforeEach(async () => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('IDBKeyRange', IDBKeyRange);
  vi.stubGlobal('ImageData', class {
    readonly colorSpace = 'srgb';
    constructor(readonly data: Uint8ClampedArray, readonly width: number, readonly height: number) {}
  });
  await saveProject(makeStoredProject('proj-1'));
});

afterEach(() => {
  installPlatformHost(webPlatformHost);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('bulkIngest — real defects exposed by edge cases', () => {
  // DEFECT (bulkIngestDuplicates.ts:62-64, 164, 276):
  // First snapshot import stores `doc.title = baseName('sku.01.png') = 'sku.01'` and
  // `doc.importedSnapshot.sourceFilename = 'sku.01.png'`. On re-import,
  // `buildExistingPhotoCandidateIndex` calls `record(doc.title, ...)` (ignoring `sourceFilename`),
  // and `normalizeExactFileName('sku.01')` calls `baseName('sku.01')` which strips `.01` a second
  // time to `'sku'`. Meanwhile incoming `'sku.01.png'` normalizes to `'sku.01'`. Lookup misses and
  // `isProvingCandidateStillCurrent` also double-strips `currentDoc.title`, so every re-drop of a
  // snapshot file with a dot in its stem (e.g. `2026.12.19.png`, `sku.01.png`) creates a duplicate.
  it.fails('recognises a re-imported untouched snapshot photo whose filename contains a dot in its stem (e.g. sku.01.png)', async () => {
    const file = makePngFile('sku.01.png', 11);
    const deps = realProjectDeps();

    const first = await ingestFilesToProject([{ file }], 'proj-1', deps);
    expect(first).toMatchObject({ added: 1, skipped: [], stopped: false });

    const storedAfterFirst = (await loadProject('proj-1'))!;
    expect(storedAfterFirst.documents).toHaveLength(1);
    expect(storedAfterFirst.documents[0]!.title).toBe('sku.01');

    const second = await ingestFilesToProject([{ file }], 'proj-1', deps, {
      existingDocuments: storedAfterFirst.documents,
    });

    expect(second.alreadyInProject).toBe(1);
    expect(second.added).toBe(0);
    expect((await loadProject('proj-1'))!.documents).toHaveLength(1);
  });

  // DEFECT (bulkIngestDuplicates.ts:62-64, 132, 164, 253, 276):
  // The mirror image of the double-strip bug: when `sku.01.png` is already in the project
  // (`doc.title = 'sku.01'`), `normalizeExactFileName(doc.title)` strips `.01` to `'sku'`, so a
  // differently named file `sku.png` with identical bytes falsely matches and is skipped as
  // "already in this project".
  it.fails('does not falsely skip a differently named file sku.png as a duplicate of existing sku.01.png', async () => {
    const bytes = makePngBytes(22);
    const existingFile = new File([bytes], 'sku.01.png', { type: 'image/png' });
    const existingHandle = makeHandle(existingFile);
    const incomingFile = new File([bytes], 'sku.png', { type: 'image/png' });
    const incomingHandle = makeHandle(incomingFile);
    const refs: LibraryDocumentRef[] = [];
    const deps: IngestDeps = {
      addDocumentToProject: async (_id, ref) => { refs.push(ref); },
      addDocumentsToProject: async (_id, batch) => { refs.push(...batch); },
      readProjectDocuments: async () => refs,
    };

    const first = await ingestFilesToProject([{ file: existingFile, handle: existingHandle }], 'proj-1', deps);
    expect(first.added).toBe(1);

    const second = await ingestFilesToProject([{ file: incomingFile, handle: incomingHandle }], 'proj-1', deps, {
      existingDocuments: refs,
    });

    expect(second.alreadyInProject).toBeUndefined();
    expect(second.added).toBe(1);
    expect(refs).toHaveLength(2);
  });

  // DEFECT (bulkIngest.ts:289-294 & bulkIngestSummary.ts:97-99):
  // When photo N fails during snapshot save with QuotaExceededError (computed with file.size) and
  // the post-loop `flush()` of earlier pending photos also fails with a storage-limit error whose
  // formatted sentence differs (e.g. ref byteLength vs file.size, or LIBRARY_PROJECT_BYTES_MESSAGE),
  // `flush()` keeps the first `storageFull` (`storageFull ??= full`) but pushes `full` into
  // `skipped`. `ingestSummaryToast` only filters `entry.reason !== summary.storageFull`, so it
  // prints a second `"Stopped. ..."` sentence inside `Skipped (...)`.
  it.fails('does not repeat a second "Stopped." storage-full sentence inside Skipped when pending flush also hits storage limits', async () => {
    const a = makePngFile('a.png', 1);
    const b = makePngFile('b.png', 2);
    // File c triggers a QuotaExceededError during snapshot persistence via an oversized read failure,
    // simulated cleanly by making the project-row flush reject with LIBRARY_PROJECT_BYTES_MESSAGE
    // while file c's snapshot read rejects with QuotaExceededError.
    const quotaError = new DOMException('Quota exceeded', 'QuotaExceededError');
    const cBytes = makePngBytes(3);
    const c = new File([cBytes], 'c.png', { type: 'image/png' });
    // Make file c fail on its bytes read with QuotaExceededError so storageFull is set from c.size.
    vi.spyOn(c, 'arrayBuffer').mockRejectedValue(quotaError);
    vi.spyOn(c, 'slice').mockReturnValue({
      arrayBuffer: () => Promise.reject(quotaError),
    } as unknown as Blob);

    const deps: IngestDeps = {
      addDocumentToProject: async () => { throw new Error(LIBRARY_PROJECT_BYTES_MESSAGE); },
      addDocumentsToProject: async () => { throw new Error(LIBRARY_PROJECT_BYTES_MESSAGE); },
      estimateStorage: async () => ({ quota: 1_000_000, usage: 999_999 }),
      readConcurrency: 1,
    };

    const summary = await ingestFilesToProject([{ file: a }, { file: b }, { file: c }], 'proj-1', deps);
    const toast = ingestSummaryToast(summary);

    expect(summary.stopped).toBe(true);
    expect(summary.storageFull).toBeTruthy();
    // The toast must lead with one storage-full sentence and must not echo a second "Stopped." inside Skipped (...).
    expect(toast).not.toMatch(/Skipped \d+ \(Stopped\./u);
  });

  // DEFECT (bulkIngest.ts:342-344):
  // When `pending.length` reaches `INGEST_WRITE_BATCH` (25) and `flush()` rejects partway through
  // (e.g. room for only 20 photos before LIBRARY_PROJECT_DOCUMENT_LIMIT_MESSAGE), `flush()` marks
  // photos 20..24 as skipped and discards their snapshots, yet line 344 still calls
  // `onProgress(25, total, true)` with `added = true` for the rejected 25th photo.
  it.fails('reports added=false in onProgress when the batch flush at INGEST_WRITE_BATCH rejects the 25th photo', async () => {
    const sources: IngestSource[] = Array.from({ length: INGEST_WRITE_BATCH + 2 }, (_, index) => {
      const file = makePngFile(`p${index.toString().padStart(2, '0')}.png`, index + 1);
      return { file, handle: makeHandle(file) };
    });
    const stored: LibraryDocumentRef[] = [];
    const progressCalls: Array<{ done: number; total: number; added: boolean }> = [];
    const deps: IngestDeps = {
      addDocumentToProject: async (_id, ref) => {
        if (stored.length >= 20) throw new Error(LIBRARY_PROJECT_DOCUMENT_LIMIT_MESSAGE);
        stored.push(ref);
      },
      addDocumentsToProject: async (_id, refs) => {
        if (stored.length + refs.length > 20) throw new Error(LIBRARY_PROJECT_DOCUMENT_LIMIT_MESSAGE);
        stored.push(...refs);
      },
      readConcurrency: 1,
    };

    const summary = await ingestFilesToProject(sources, 'proj-1', deps, {
      onProgress: (done, total, added) => { progressCalls.push({ done, total, added }); },
    });

    expect(summary.added).toBe(20);
    expect(summary.stopped).toBe(true);
    const callAt25 = progressCalls.find((call) => call.done === INGEST_WRITE_BATCH);
    expect(callAt25).toBeDefined();
    expect(callAt25!.added).toBe(false);
  });
});

describe('bulkIngest — uncovered edge cases (empty, zero-size, stop/re-run, odd names, folder links)', () => {
  it('handles an empty source list cleanly without touching storage or progress', async () => {
    const onProgress = vi.fn();
    const addDocumentToProject = vi.fn();
    const summary = await ingestFilesToProject([], 'proj-1', { addDocumentToProject }, { onProgress });

    expect(summary).toEqual({ added: 0, skipped: [], total: 0, stopped: false });
    expect(addDocumentToProject).not.toHaveBeenCalled();
    expect(onProgress).not.toHaveBeenCalled();
  });

  it('skips a zero-byte PNG cleanly and still imports subsequent valid photos in the same batch', async () => {
    const emptyPng = new File([], 'zero.png', { type: 'image/png' });
    const goodPng = makePngFile('valid.png', 5);
    const summary = await ingestFilesToProject([{ file: emptyPng }, { file: goodPng }], 'proj-1', realProjectDeps());

    expect(summary.added).toBe(1);
    expect(summary.skipped).toEqual([{ name: 'zero.png', reason: INGEST_SKIP_REASONS.damagedOrUnreadable }]);
    expect(summary.stopped).toBe(false);
    const project = (await loadProject('proj-1'))!;
    expect(project.documents.map((doc) => doc.title)).toEqual(['valid']);
  });

  it('does not decode or write anything when AbortSignal is already aborted before start', async () => {
    const controller = new AbortController();
    controller.abort();
    const file = makePngFile('never.png', 7);
    const arrayBufferSpy = vi.spyOn(file, 'arrayBuffer');
    const summary = await ingestFilesToProject([{ file }], 'proj-1', realProjectDeps(), { signal: controller.signal });

    expect(summary).toEqual({ added: 0, skipped: [], total: 1, stopped: true });
    expect(arrayBufferSpy).not.toHaveBeenCalled();
    expect((await loadProject('proj-1'))!.documents).toHaveLength(0);
  });

  it('reclaims unread pooled snapshots on midway stop and a second run adds only the remaining photos', async () => {
    const files = Array.from({ length: 6 }, (_, i) => makePngFile(`item-${i.toString()}.png`, i + 10));
    const controller = new AbortController();
    const deps = { ...realProjectDeps(), readConcurrency: 3 };

    const first = await ingestFilesToProject(files.map((file) => ({ file })), 'proj-1', deps, {
      signal: controller.signal,
      onProgress: (done) => {
        if (done === 2) controller.abort();
      },
    });

    expect(first.stopped).toBe(true);
    expect(first.added).toBe(2);
    const afterFirst = (await loadProject('proj-1'))!;
    expect(afterFirst.documents.map((d) => d.title)).toEqual(['item-0', 'item-1']);

    // Second run with the full list skips the 2 already-added untouched snapshots and imports the 4 remaining ones.
    const second = await ingestFilesToProject(files.map((file) => ({ file })), 'proj-1', deps, {
      existingDocuments: afterFirst.documents,
    });

    expect(second).toMatchObject({ added: 4, alreadyInProject: 2, skipped: [], total: 6, stopped: false });
    const afterSecond = (await loadProject('proj-1'))!;
    expect(afterSecond.documents.map((d) => d.title)).toEqual([
      'item-0', 'item-1', 'item-2', 'item-3', 'item-4', 'item-5',
    ]);
    // Every committed snapshot is readable in IndexedDB.
    for (const doc of afterSecond.documents) {
      expect(doc.source.kind).toBe('snapshot');
      if (doc.source.kind === 'snapshot') {
        expect(await loadProjectDocumentSnapshot(doc.source.tileDocumentId)).not.toBeNull();
      }
    }
  });

  it('imports files with odd characters and deduplicates NFKC-equivalent Unicode names on re-import', async () => {
    const decomposed = makePngFile('cafe\u0301 #1 (final) & [ok] %.PNG', 42);
    const composed = new File([await decomposed.arrayBuffer()], 'caf\u00e9 #1 (final) & [ok] %.png', { type: 'image/png' });
    const longName = `${'a'.repeat(300)}.png`;
    const longFile = makePngFile(longName, 43);
    const deps = realProjectDeps();

    const first = await ingestFilesToProject([{ file: decomposed }, { file: longFile }], 'proj-1', deps);
    expect(first.added).toBe(2);

    const project = (await loadProject('proj-1'))!;
    const second = await ingestFilesToProject([{ file: composed }], 'proj-1', deps, {
      existingDocuments: project.documents,
    });
    expect(second).toMatchObject({ added: 0, alreadyInProject: 1, skipped: [] });

    // Very long filenames are bounded safely when projected into Import Results rows.
    const ticket: ProjectImportResultTicket = {
      visit: {},
      projectId: 'proj-1',
      projectCreatedAt: 1_000,
      projectName: { text: 'Catalogue', truncated: false },
      route: 'files',
      consumed: false,
    };
    const result = projectImportResult(1, ticket, {
      kind: 'returned',
      summary: { added: 0, skipped: [{ name: longName, reason: INGEST_SKIP_REASONS.damagedOrUnreadable }], total: 1, stopped: false },
      sources: [{ file: longFile }],
      scanLimitReached: false,
    });
    expect(result.rows[0]!.name.truncated).toBe(true);
    expect(result.rows[0]!.name.text.length).toBeLessThanOrEqual(PROJECT_IMPORT_RESULT_LIMITS.name);
  });

  it('enforces the exact 512 MiB boundary on linked folder imports and handles missing/revoked files cleanly', async () => {
    const GRANT = '0123456789abcdef0123456789abcdef';
    const png = makePngBytes(99);
    const readMock = vi.fn(async ({ path }: { grantId: string; path: string }) => {
      if (path === 'at-limit.png') return { ok: true as const, value: png };
      if (path === 'missing.png') return { ok: false as const, code: 'not-found' as const };
      if (path === 'revoked.png') return { ok: false as const, code: 'denied' as const };
      return { ok: false as const, code: 'failed' as const };
    });
    const fail = async () => ({ ok: false as const, code: 'failed' as const });
    installPlatformHost({
      ...webPlatformHost,
      folders: {
        pick: fail,
        entries: fail,
        read: readMock,
        grants: async () => ({ ok: true as const, value: [{ id: GRANT, name: 'Studio' }] }),
        write: fail,
        reveal: fail,
        watch: fail,
        unwatch: fail,
        forget: fail,
        onChanged: () => () => undefined,
      } as unknown as PlatformFoldersSection,
    });

    const sources: IngestSource[] = [
      // Exactly at the 512 MiB cap is allowed through to readLinkedFile.
      { file: new File([], 'at-limit.png'), folder: { grantId: GRANT, path: 'at-limit.png', size: FOLDER_IMPORT_MAX_TRANSFER_BYTES } },
      // One byte over the 512 MiB cap is rejected before calling readLinkedFile.
      { file: new File([], 'over-limit.png'), folder: { grantId: GRANT, path: 'over-limit.png', size: FOLDER_IMPORT_MAX_TRANSFER_BYTES + 1 } },
      { file: new File([], 'missing.png'), folder: { grantId: GRANT, path: 'missing.png', size: 128 } },
      { file: new File([], 'revoked.png'), folder: { grantId: GRANT, path: 'revoked.png', size: 128 } },
    ];

    const summary = await ingestFilesToProject(sources, 'proj-1', realProjectDeps());

    expect(summary.added).toBe(1);
    expect(summary.skipped).toEqual([
      { name: 'over-limit.png', reason: INGEST_SKIP_REASONS.exceedsImportLimit },
      { name: 'missing.png', reason: 'no longer in the folder' },
      { name: 'revoked.png', reason: INGEST_SKIP_REASONS.permissionDenied },
    ]);
    // Never attempted to transfer the over-limit file across the bridge.
    expect(readMock.mock.calls.map(([arg]) => arg.path)).toEqual(['at-limit.png', 'missing.png', 'revoked.png']);
  });
});
