import type { LibraryDocumentRef } from '@/lib/library/types';
import { countNoun } from '@/lib/shell/copyFormat';
import { PROJECT_DOCUMENT_SELECTION_COPY as COPY } from './projectDetailCopy';

export interface RejectRemovalFailure {
  message: string;
  title: string;
}

export interface RejectRemovalResult {
  attempted: number;
  failed: RejectRemovalFailure[];
  removed: number;
}

/**
 * Process each ref in order so the Library mutator can clean up every snapshot.
 * A failure is recorded rather than aborting the remaining rejects, making a
 * partial outcome visible and safely retryable.
 */
export async function removeRejectedDocumentsSequentially(
  documents: readonly LibraryDocumentRef[],
  removeDocument: (documentId: string) => Promise<void>,
): Promise<RejectRemovalResult> {
  const failed: RejectRemovalFailure[] = [];
  let removed = 0;

  for (const document of documents) {
    try {
      await removeDocument(document.id);
      removed += 1;
    } catch {
      failed.push({
        message: COPY.mutationFailed,
        title: document.title,
      });
    }
  }

  return { attempted: documents.length, failed, removed };
}

export function rejectRemovalSummary(result: RejectRemovalResult): string {
  if (result.failed.length === 0) {
    return `Removed ${result.removed} ${result.removed === 1 ? 'rejected document' : 'rejected documents'}.`;
  }
  return `Removed ${result.removed} of ${countNoun(result.attempted, 'rejected document')}. ${result.failed.length} ${result.failed.length === 1 ? 'document needs attention' : 'documents need attention'}.`;
}
