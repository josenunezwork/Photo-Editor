import type { LibraryProject } from '@/lib/library/types';
import { operationNotificationPolicy, shownEverywhere } from '@/lib/platform/notifications';
import { inProjectTurn, projectChangeUndone, recordedWrite } from '@/state/projectUndoStack';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { undoProjectGridChange } from '@/ui/projects/projectGridUndo';
import { giveEditChange, type GiveEditResult } from './giveEdit';
import { GIVE_EDIT_COPY as COPY } from './giveEditCopy';

const UNDO_MS = 30_000;
const NOTICE_KEY = 'give-edit';

/** What a run says of itself. */
export interface PhotosEditWords {
  /** The step's name in the project's Undo. */
  readonly step: string;
  readonly done: (photos: number) => string;
  readonly none: string;
}

/** One notice for the whole run, and one step in the project's Undo. `onUndone` hears of it when photos went back. */
export function tellPhotosEdited(project: Pick<LibraryProject, 'id' | 'createdAt'>, { given, notes, refused, steps }: GiveEditResult,
  { done, none, step }: PhotosEditWords, actions: CanvasActions, onUndone?: () => void): void {
  const { showToast } = actions;
  const details = [...refused.map(({ reason, title }) => (title ? `${title}: ${reason}` : reason)), ...notes].map((message) => ({ message }));
  const policy = { ...shownEverywhere(operationNotificationPolicy(null, 'success'), NOTICE_KEY), ending: { kind: 'timed', delayMs: UNDO_MS }, replaceKey: NOTICE_KEY } as const;
  if (given.length === 0) {
    if (refused.length > 0) showToast(COPY.told(none, 0, refused), 'refused', undefined, details, policy);
    return;
  }
  const made = giveEditChange(project, given, steps, actions, step);
  const change = { ...made, kept: { ...made.kept!, undo: async () => {
    const outcome = await made.kept!.undo();
    if (outcome.restored > 0) onUndone?.();
    return outcome;
  } } };
  // Recorded after the run: a project's turn is too short to hold it.
  void recordedWrite(project.id, () => Promise.resolve(), () => change);
  showToast(COPY.told(done(given.length), given.length, refused), 'success', { label: COPY.undo, run: () => {
    void inProjectTurn(project.id, async () => {
      showToast(projectChangeUndone(change) ? COPY.alreadyUndone : await undoProjectGridChange(change), 'info');
    }).catch(() => showToast(COPY.undoFailed, 'error'));
  } }, details, policy);
}
