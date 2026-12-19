import type { ProjectBatchRemovalResult, ProjectMutationResult } from '@/lib/library/libraryDb';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { countNoun } from '@/lib/shell/copyFormat';
import { REMOVE_DOCUMENTS_CHUNK_SIZE } from '@/state/libraryStore';
import { PROJECT_DOCUMENT_SELECTION_COPY as COPY } from './projectDetailCopy';

export interface RejectRemovalFailure {
  message: string;
  title: string;
}

export interface RejectRemovalResult {
  attempted: number;
  failed: RejectRemovalFailure[];
  removed: number;
  stopped?: boolean;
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

/**
 * Removes rejected documents in bounded IndexedDB transactions (default 25 per
 * chunk), reporting progress after each chunk and stopping cleanly between
 * chunks when requested. A chunk failure falls back to per-photo removal for
 * only that chunk so one failing photo never blocks the other 24.
 */
export async function removeRejectedDocumentsInBatches(
  documents: readonly LibraryDocumentRef[],
  ports: {
    chunkSize?: number;
    removeChunk: (documentIds: readonly string[]) => Promise<ProjectBatchRemovalResult>;
    removeSingle: (documentId: string) => Promise<ProjectMutationResult>;
    onProgress?: (done: number, total: number) => void;
    shouldStop?: () => boolean;
  },
): Promise<RejectRemovalResult> {
  const chunkSize = Math.max(1, Math.floor(ports.chunkSize ?? REMOVE_DOCUMENTS_CHUNK_SIZE));
  const failed: RejectRemovalFailure[] = [];
  let removed = 0;
  let processed = 0;
  let stopped = false;

  for (let offset = 0; offset < documents.length; offset += chunkSize) {
    if (ports.shouldStop?.()) {
      stopped = true;
      break;
    }
    const chunk = documents.slice(offset, offset + chunkSize);
    try {
      const outcome = await ports.removeChunk(chunk.map((document) => document.id));
      if (outcome.status === 'missing') {
        for (const document of chunk) {
          failed.push({ message: COPY.mutationFailed, title: document.title });
        }
        processed += chunk.length;
        ports.onProgress?.(processed, documents.length);
        break;
      }
      const removedSet = new Set(outcome.removedIds);
      for (const document of chunk) {
        if (removedSet.has(document.id)) {
          removed += 1;
        } else {
          failed.push({ message: COPY.mutationFailed, title: document.title });
        }
      }
      processed += chunk.length;
      ports.onProgress?.(processed, documents.length);
    } catch {
      for (const document of chunk) {
        if (ports.shouldStop?.()) {
          stopped = true;
          break;
        }
        try {
          const single = await ports.removeSingle(document.id);
          if (single.status === 'changed') {
            removed += 1;
          } else {
            failed.push({ message: COPY.mutationFailed, title: document.title });
          }
        } catch {
          failed.push({ message: COPY.mutationFailed, title: document.title });
        }
        processed += 1;
        ports.onProgress?.(processed, documents.length);
      }
      if (stopped) break;
    }
  }

  return {
    attempted: documents.length,
    failed,
    removed,
    ...(stopped ? { stopped: true } : {}),
  };
}

export function rejectRemovalSummary(result: RejectRemovalResult): string {
  if (result.stopped) {
    const base = `Stopped after removing ${result.removed} of ${countNoun(result.attempted, 'rejected document')}.`;
    if (result.failed.length === 0) return base;
    return `${base} ${result.failed.length} ${result.failed.length === 1 ? 'document needs attention' : 'documents need attention'}.`;
  }
  if (result.failed.length === 0) {
    return `Removed ${result.removed} ${result.removed === 1 ? 'rejected document' : 'rejected documents'}.`;
  }
  return `Removed ${result.removed} of ${countNoun(result.attempted, 'rejected document')}. ${result.failed.length} ${result.failed.length === 1 ? 'document needs attention' : 'documents need attention'}.`;
}
