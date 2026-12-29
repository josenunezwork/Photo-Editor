import type { ShowNotification } from '@/lib/platform/notifications';
import { countNoun } from '@/lib/shell/copyFormat';
import { savedSelectionIsEmpty, type SavedSelection } from '@/model/SavedSelection';
import type { Command } from '@/state/history';
import { useEditorStore } from '@/state/editorStore';

import { undoNotificationAction } from './documentEditNotifications';

/** Says which of the saved selections in `before` the step `command` left with nothing: outside the photo, or without room. */
export function tellEmptiedSavedSelections(notify: ShowNotification, before: readonly SavedSelection[], command: Command): void {
  const { document, documentReplacementEpoch, history, savedSelectionsForDocument } = useEditorStore.getState();
  if (!document || history.undoStack.at(-1) !== command) return;
  const covering = new Set(before.filter((record) => !savedSelectionIsEmpty(record)).map(({ id }) => id));
  const lost = savedSelectionsForDocument(document.id).filter((record) => covering.has(record.id) && savedSelectionIsEmpty(record));
  if (lost.length === 0) return;
  const one = lost.length === 1;
  notify(`${countNoun(lost.length, 'saved selection')} could not go along and ${one ? 'is' : 'are'} empty now. Undo brings ${one ? 'it' : 'them'} back.`,
    'info', undoNotificationAction(document, documentReplacementEpoch, command));
}
