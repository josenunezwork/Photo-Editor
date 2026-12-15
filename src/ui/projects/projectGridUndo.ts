import type { ProjectChange, ProjectChangeField, ProjectChangeUndo } from '@/lib/library/projectChangeUndo';
import { useLibraryStore } from '@/state/libraryStore';
import { retireProjectChange } from '@/state/projectChangeOrder';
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
 * Takes one change back and returns what to tell the person. The change stays in the order when the write fails
 * (this throws) or the project is in Recently deleted, so it can be undone later.
 */
export async function undoProjectGridChange(change: ProjectChange): Promise<string> {
  const outcome = await useLibraryStore.getState().undoProjectChange(change);
  if (outcome.status !== 'deleted') retireProjectChange(change);
  return projectUndoMessage(change.field, outcome);
}
