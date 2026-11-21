import { describe, expect, it } from 'vitest';

import type { LibraryDocumentRef } from '@/lib/library/types';

import { removeRejectedDocumentsSequentially, rejectRemovalSummary } from './rejectRemovalResultModel';
import { PROJECT_DOCUMENT_SELECTION_COPY } from './projectDetailCopy';

const documents = [
  { id: 'first', title: 'First reject' },
  { id: 'second', title: 'Second reject' },
  { id: 'third', title: 'Third reject' },
] as unknown as LibraryDocumentRef[];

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
