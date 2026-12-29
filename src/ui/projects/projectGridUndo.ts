import { projectChangeName } from '@/lib/library/projectChangeNames';
import { invertedChange, type ProjectChange, type ProjectChangeField, type ProjectChangeUndo } from '@/lib/library/projectChangeUndo';
import { operationNotificationPolicy, shownEverywhere, type NotificationPolicy } from '@/lib/platform/notifications';
import { useLibraryStore } from '@/state/libraryStore';
import { newestProjectChange, passStepWithoutUndo, retireProjectChange, settleProjectRedo, takeBackProjectChange } from '@/state/projectUndoStack';
import { PROJECT_DOCUMENT_SELECTION_COPY as COPY } from './projectDetailCopy';

/** Undo and Redo answer on one card, on the project's page and on the list, also while a photo is open in a tab: the newest answer takes the place of the one before. */
export const UNDO_CARD: NotificationPolicy = { ...shownEverywhere(operationNotificationPolicy(null, 'info'), 'project-undo'), replaceKey: 'project-undo' };
/** The answer for one change. A color was set with a notice that offers Undo: the answer takes its place, or it would still say the color is set. */
export function undoCard(change: ProjectChange): NotificationPolicy {
  const key = `project-color:${change.projectId}`;
  return change.field === 'colorTag' ? { ...UNDO_CARD, subject: { kind: 'application', key }, replaceKey: key } : UNDO_CARD;
}

const LIFECYCLE = { done: COPY.lifecycleUndone, again: COPY.lifecycleNothingToUndo };
const MARKS = { done: COPY.marksUndone, again: COPY.marksNothingToUndo };
const MESSAGES: Readonly<Record<ProjectChangeField, { readonly done: string; readonly again: string }>> = {
  rating: MARKS,
  flag: MARKS,
  title: { done: COPY.namesUndone, again: COPY.namesNothingToUndo },
  product: { done: COPY.productDetailsUndone, again: COPY.productDetailsNothingToUndo },
  products: { done: COPY.productDetailsUndone, again: COPY.productDetailsNothingToUndo },
  productFamily: { done: COPY.groupingUndone, again: COPY.groupingNothingToUndo },
  name: { done: COPY.projectNameUndone, again: COPY.projectNameNothingToUndo },
  picture: { done: COPY.picturesUndone, again: COPY.picturesNothingToUndo },
  photos: { done: COPY.photosUndone, again: COPY.photosNothingToUndo },
  delivery: { done: COPY.deliveryUndone, again: COPY.deliveryNothingToUndo },
  notes: { done: COPY.notesUndone, again: COPY.notesNothingToUndo },
  colorTag: { done: COPY.colorUndone, again: COPY.colorNothingToUndo },
  archivedAt: LIFECYCLE,
  deletedAt: LIFECYCLE,
  added: { done: COPY.addedUndone, again: COPY.addedNothingToUndo },
  cannot: { done: COPY.nothingToUndo, again: COPY.nothingToUndo },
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
 * or when it met the values of a write too slow for its turn, which is the newest change by now. Only a change taken
 * back whole goes to Redo, or the part an outcome names as its `step`: otherwise, after a partial one, Redo could not
 * tell the photos it restored from those it left alone.
 * A step nothing takes back says why, changes nothing, and leaves the step before it to the next Undo.
 */
export async function undoProjectGridChange(change: ProjectChange, inLibrary = false, only?: ReadonlySet<string>): Promise<string> {
  if (change.cannot) {
    const why = COPY.cannotUndo[change.cannot];
    const before = passStepWithoutUndo(change, inLibrary);
    return before && !before.cannot ? COPY.cannotUndoThen(why, projectChangeName(before)) : why;
  }
  const outcome = change.kept ? await change.kept.undo(only) : await useLibraryStore.getState().undoProjectChange(change);
  if (outcome.staysNewest) return outcome.said ?? projectUndoMessage(change.field, outcome);
  if (outcome.status === 'done' && outcome.restored === 0 && newestProjectChange(change.projectId, change.createdAt) !== change) return COPY.undoNewerFirst;
  if (outcome.restored > 0 && (outcome.step || outcome.changedSince + outcome.missing === 0)) takeBackProjectChange(change, outcome.step);
  else if (outcome.status !== 'deleted') retireProjectChange(change);
  return outcome.said ?? projectUndoMessage(change.field, outcome);
}

/** Makes a taken-back change again, whole or not at all, and returns what to tell the person. The caller holds the project's turn. */
export async function redoProjectGridChange(change: ProjectChange): Promise<string> {
  if (change.kept) {
    const again = await change.kept.redo();
    settleProjectRedo(change, again ?? undefined);
    return again ? COPY.redone(projectChangeName(change)) : change.kept.noRedo ?? COPY.redoChanged;
  }
  const outcome = await useLibraryStore.getState().undoProjectChange(invertedChange(change), true);
  if (outcome.status === 'deleted') return COPY.undoProjectDeleted;
  settleProjectRedo(change, outcome.restored > 0 ? outcome.step ?? change : undefined);
  return outcome.status === 'gone' ? COPY.undoProjectGone : outcome.restored > 0 ? COPY.redone(projectChangeName(change)) : outcome.said ?? COPY.redoChanged;
}
