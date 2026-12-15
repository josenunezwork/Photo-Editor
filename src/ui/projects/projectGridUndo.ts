import type { ProjectChange, ProjectChangeField, ProjectChangeUndo } from '@/lib/library/projectChangeUndo';
import { useLibraryStore } from '@/state/libraryStore';
import { newestProjectChange, retireProjectChange } from '@/state/projectChangeOrder';
import { PROJECT_DOCUMENT_SELECTION_COPY as COPY } from './projectDetailCopy';

const MARKS = { done: COPY.marksUndone, again: COPY.marksNothingToUndo };
const MESSAGES: Readonly<Record<ProjectChangeField, { readonly done: string; readonly again: string }>> = {
  rating: MARKS,
  flag: MARKS,
  title: { done: COPY.namesUndone, again: COPY.namesNothingToUndo },
  product: { done: COPY.productDetailsUndone, again: COPY.productDetailsNothingToUndo },
  productFamily: { done: COPY.groupingUndone, again: COPY.groupingNothingToUndo },
};

export function projectUndoMessage(field: ProjectChangeField, { status, restored, changedSince, missing }: ProjectChangeUndo): string {
  if (status === 'deleted') return COPY.undoProjectDeleted;
  if (status === 'gone') return COPY.undoProjectGone;
  const { done, again } = MESSAGES[field];
  if (restored > 0) return changedSince + missing === 0 ? done : COPY.undoPartly(done, COPY.undoSkipped(changedSince, missing));
  if (missing === 0) return again;
  return changedSince === 0 ? COPY.undoPhotosGone : COPY.undoNothing(COPY.undoSkipped(changedSince, missing));
}

/**
 * Takes the newest change back and returns what to tell the person; the caller holds the project's turn. The change
 * stays in the order, to be undone later, when the write fails (this throws), when the project is in Recently deleted,
 * or when it met the values of a write too slow for its turn, which is the newest change by now.
 */
export async function undoProjectGridChange(change: ProjectChange): Promise<string> {
  const outcome = await useLibraryStore.getState().undoProjectChange(change);
  if (outcome.status === 'done' && outcome.restored === 0 && newestProjectChange(change.projectId, change.createdAt) !== change) return COPY.undoNewerFirst;
  if (outcome.status !== 'deleted') retireProjectChange(change);
  return projectUndoMessage(change.field, outcome);
}
