import { describe, expect, it, vi } from 'vitest';

import { BATCH_EXPORT_FAILURE_COPY } from '@/lib/library/batchExportCopy';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { STORAGE_FULL_OPERATION, storageFullMessage } from '@/lib/platform/storageFullCopy';
import { PROJECT_BATCH_EXPORT_COPY } from './projectBatchExportCopy';
import {
  captureProjectDocumentTargets,
  projectDocumentFailureMessage,
  projectExportFailureMessage,
  runProjectDocumentBatch,
} from './projectDocumentBatch';
import { PROJECT_DOCUMENT_SELECTION_COPY } from './projectDetailCopy';

describe('project document failure copy', () => {
  it('does not show exceptions or string errors in batch outcomes', () => {
    for (const error of [new Error('IndexedDB worker 409 /private/photo.png'), 'raw failure', null]) {
      expect(projectDocumentFailureMessage(error)).toBe(PROJECT_DOCUMENT_SELECTION_COPY.mutationFailed);
    }
  });

  it('preserves authored export refusals and storage-full reasons without falling back to mutationFailed or Downloads', () => {
    const clash = 'A folder named “shoe.jpg” is already there, so the photo was not saved.';
    const storageFull = storageFullMessage(STORAGE_FULL_OPERATION.exportFile, 4096, undefined, 'drive');

    expect(projectExportFailureMessage({ reason: clash, authored: true }, 'folder')).toBe(clash);
    expect(projectExportFailureMessage({ reason: storageFull, storageFull: true }, 'folder')).toBe(storageFull);
    expect(projectExportFailureMessage({ reason: BATCH_EXPORT_FAILURE_COPY.folderPermissionDenied }, 'folder'))
      .toBe(BATCH_EXPORT_FAILURE_COPY.folderPermissionDenied);
    expect(projectExportFailureMessage({ reason: PROJECT_BATCH_EXPORT_COPY.sourceChanged }, 'zip'))
      .toBe(PROJECT_BATCH_EXPORT_COPY.sourceChanged);

    // Arbitrary internal errors still fall back to destination-honest export copy (never raw text or mutationFailed).
    const folderFallback = projectExportFailureMessage({ reason: 'Error: internal stack /Users/dev/x' }, 'folder');
    expect(folderFallback).toBe(BATCH_EXPORT_FAILURE_COPY.unconfirmedFolder);
    expect(folderFallback).not.toContain('Downloads');
    expect(folderFallback).not.toBe(PROJECT_DOCUMENT_SELECTION_COPY.mutationFailed);

    const zipFallback = projectExportFailureMessage({ reason: 'Error: internal stack' }, 'zip');
    expect(zipFallback).toBe(BATCH_EXPORT_FAILURE_COPY.unconfirmedZip);
    expect(zipFallback).not.toContain('Downloads');
  });
});

describe('runProjectDocumentBatch batched removal', () => {
  function makeDocs(count: number): LibraryDocumentRef[] {
    return Array.from({ length: count }, (_, index) => ({
      id: `doc-${index}`,
      title: `Photo ${index}`,
      width: 10,
      height: 10,
      layerCount: 1,
      thumbnail: null,
      source: { kind: 'placeholder', reason: 'remote-pending' },
      addedAt: 1,
    }));
  }

  it('removes 60 targets in 3 chunked calls, supports stopping cleanly, and isolates guard failures', async () => {
    let docs = makeDocs(60);
    const project = (): LibraryProject => ({ id: 'proj', name: 'Proj', createdAt: 1, updatedAt: 1, documents: docs });
    const targets = captureProjectDocumentTargets(docs);
    const progress: number[] = [];
    const mutateBatch = vi.fn(async (ids: readonly string[]) => {
      const drop = new Set(ids);
      docs = docs.filter((doc) => !drop.has(doc.id));
      return { status: 'changed' as const, project: project(), removedIds: ids };
    });
    const mutate = vi.fn(async () => ({ status: 'changed' as const, project: project() }));

    const result = await runProjectDocumentBatch('proj', targets, { kind: 'remove' }, {
      current: () => true,
      project,
      mutate,
      mutateBatch,
      progress: (done) => progress.push(done),
    });

    expect(mutateBatch).toHaveBeenCalledTimes(3);
    expect(mutate).not.toHaveBeenCalled();
    expect(progress).toEqual([25, 50, 60]);
    expect(result.outcomes.every((outcome) => outcome.status === 'changed')).toBe(true);

    // Stopping after chunk 1 leaves remaining 35 targets not-attempted.
    docs = makeDocs(60);
    let stopped = false;
    const stopBatch = vi.fn(async (ids: readonly string[]) => {
      const drop = new Set(ids);
      docs = docs.filter((doc) => !drop.has(doc.id));
      stopped = true;
      return { status: 'changed' as const, project: project(), removedIds: ids };
    });
    const stoppedResult = await runProjectDocumentBatch('proj', targets, { kind: 'remove' }, {
      current: () => true,
      project,
      mutate,
      mutateBatch: stopBatch,
      stopped: () => stopped,
      progress: () => undefined,
    });
    expect(stopBatch).toHaveBeenCalledTimes(1);
    expect(stoppedResult.outcomes.filter((o) => o.status === 'changed')).toHaveLength(25);
    expect(stoppedResult.outcomes.filter((o) => o.status === 'not-attempted')).toHaveLength(35);

    // A guard throwing inside mutateBatch falls back per-item only for that chunk.
    docs = makeDocs(3);
    const guardedTargets = captureProjectDocumentTargets(docs);
    const failingBatch = vi.fn(async () => { throw new Error('guard refused doc-1'); });
    const singleFallback = vi.fn(async (id: string) => {
      if (id === 'doc-1') throw new Error('guard refused');
      docs = docs.filter((doc) => doc.id !== id);
      return { status: 'changed' as const, project: project() };
    });
    const fallbackResult = await runProjectDocumentBatch('proj', guardedTargets, { kind: 'remove' }, {
      current: () => true,
      project,
      mutate: singleFallback,
      mutateBatch: failingBatch,
      progress: () => undefined,
    });
    expect(failingBatch).toHaveBeenCalledTimes(1);
    expect(singleFallback).toHaveBeenCalledTimes(3);
    expect(fallbackResult.outcomes.map((o) => o.status)).toEqual(['changed', 'unconfirmed', 'changed']);
  });
});
