import { describe, expect, it, vi } from 'vitest';

import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';

import {
  removeRejectedDocumentsInBatches,
  removeRejectedDocumentsSequentially,
  rejectRemovalSummary,
} from './rejectRemovalResultModel';
import { PROJECT_DOCUMENT_SELECTION_COPY } from './projectDetailCopy';

const documents = [
  { id: 'first', title: 'First reject' },
  { id: 'second', title: 'Second reject' },
  { id: 'third', title: 'Third reject' },
] as unknown as LibraryDocumentRef[];

const emptyProject = { id: 'p', name: 'P', createdAt: 1, updatedAt: 1, documents: [] } as LibraryProject;

describe('removeRejectedDocumentsSequentially', () => {
  it('continues after a failure and returns a recoverable aggregate result', async () => {
    const attempted: string[] = [];
    const result = await removeRejectedDocumentsSequentially(documents, async (id) => {
      attempted.push(id);
      if (id === 'second') throw new Error('IndexedDB write failed.');
    });

    expect(attempted).toEqual(['first', 'second', 'third']);
    expect(result).toEqual({
      attempted: 3,
      failed: [{ message: PROJECT_DOCUMENT_SELECTION_COPY.mutationFailed, title: 'Second reject' }],
      removed: 2,
    });
    expect(rejectRemovalSummary(result)).toBe('Removed 2 of 3 rejected documents. 1 document needs attention.');
  });
});

describe('removeRejectedDocumentsInBatches', () => {
  it('removes 60 rejects in 3 chunked calls (25 + 25 + 10) with per-chunk progress and supports Stop', async () => {
    const sixty = Array.from({ length: 60 }, (_, index) => ({
      id: `rej-${index}`,
      title: `Reject ${index}`,
    })) as unknown as LibraryDocumentRef[];
    const progress: Array<[number, number]> = [];
    const removeChunk = vi.fn(async (ids: readonly string[]) => ({
      status: 'changed' as const,
      project: emptyProject,
      removedIds: ids,
    }));
    const removeSingle = vi.fn(async () => ({ status: 'changed' as const, project: emptyProject }));

    const result = await removeRejectedDocumentsInBatches(sixty, {
      removeChunk,
      removeSingle,
      onProgress: (done, total) => progress.push([done, total]),
    });
    expect(removeChunk).toHaveBeenCalledTimes(3);
    expect(removeChunk.mock.calls.map(([ids]) => ids.length)).toEqual([25, 25, 10]);
    expect(removeSingle).not.toHaveBeenCalled();
    expect(progress).toEqual([[25, 60], [50, 60], [60, 60]]);
    expect(result).toEqual({ attempted: 60, failed: [], removed: 60 });

    // Stopping after the first chunk leaves remaining photos untouched and reports stopped summary.
    let stop = false;
    const stopChunk = vi.fn(async (ids: readonly string[]) => {
      stop = true;
      return { status: 'changed' as const, project: emptyProject, removedIds: ids };
    });
    const stopped = await removeRejectedDocumentsInBatches(sixty, {
      removeChunk: stopChunk,
      removeSingle,
      shouldStop: () => stop,
    });
    expect(stopChunk).toHaveBeenCalledTimes(1);
    expect(stopped).toEqual({ attempted: 60, failed: [], removed: 25, stopped: true });
    expect(rejectRemovalSummary(stopped)).toBe('Stopped after removing 25 of 60 rejected documents.');
  });

  it('falls back to single-item removal only for a failing chunk so unaffected items still succeed', async () => {
    const removeChunk = vi.fn(async () => { throw new Error('guard blocked one item'); });
    const removeSingle = vi.fn(async (id: string) => {
      if (id === 'second') throw new Error('blocked');
      return { status: 'changed' as const, project: emptyProject };
    });

    const result = await removeRejectedDocumentsInBatches(documents, { removeChunk, removeSingle });
    expect(removeChunk).toHaveBeenCalledTimes(1);
    expect(removeSingle).toHaveBeenCalledTimes(3);
    expect(result).toEqual({
      attempted: 3,
      failed: [{ message: PROJECT_DOCUMENT_SELECTION_COPY.mutationFailed, title: 'Second reject' }],
      removed: 2,
    });
  });
});
