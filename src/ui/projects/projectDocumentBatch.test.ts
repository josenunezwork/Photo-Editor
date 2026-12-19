import { describe, expect, it } from 'vitest';

import { BATCH_EXPORT_FAILURE_COPY } from '@/lib/library/batchExportCopy';
import { STORAGE_FULL_OPERATION, storageFullMessage } from '@/lib/platform/storageFullCopy';
import { PROJECT_BATCH_EXPORT_COPY } from './projectBatchExportCopy';
import { projectDocumentFailureMessage, projectExportFailureMessage } from './projectDocumentBatch';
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
