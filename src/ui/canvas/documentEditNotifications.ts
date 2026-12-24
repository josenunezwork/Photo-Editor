import { openTextEditRefusesUndo } from '@/lib/shell/canvasDraftHistory';
import { undoableNotificationPolicy, type NotificationAction, type ShowNotification } from '@/lib/platform/notifications';
import type { Document } from '@/model/Document';
import type { Command } from '@/state/history';
import { commandPublishedForDocument, commandPublishedForWitness, documentMatchesHistoryCheckpoint, useEditorStore, type DocumentCommitWitness, type EditorState } from '@/state/editorStore';

type DocumentEditPredecessor = Pick<EditorState, 'document' | 'history' | 'documentReplacementEpoch'>;

export const DOCUMENT_EDIT_UNDO_LABEL = 'Undo';

/** One press undoes `command` only while it is still the newest step of that document and epoch (showing, hiding or
 * folding a layer since is no step, and stays); a pending stroke or slider draft refuses the press, so it never saves and undoes a later edit instead. */
export function undoNotificationAction(document: Document, epoch: number, command: Command, label = DOCUMENT_EDIT_UNDO_LABEL): NotificationAction {
  return {
    label,
    run: () => {
      const live = useEditorStore.getState();
      if (documentMatchesHistoryCheckpoint(live.document, document) && live.documentReplacementEpoch === epoch && !live.hubOpen
        && live.history.undoStack.at(-1) === command
        && !live.automationDocumentIsolationActive && !live.automationIsolationQuarantine
        && !live.studioPublicationTransitionQuarantine && !openTextEditRefusesUndo()) live.undoExpectedCommand(command, { refusePendingEdits: true });
    },
  };
}

/** Bind live feedback to the exact History entry without retaining its pixel resources. A null message is an edit that shows itself. */
export function showDocumentEditSuccess(
  notify: ShowNotification | undefined,
  message: string | null,
  edit: DocumentCommitWitness | DocumentEditPredecessor | null,
): void {
  if (!notify || !edit || message === null) return;

  if ('documentId' in edit) {
    const command = commandPublishedForWitness(edit);
    if (!command) return;
    const { document, documentReplacementEpoch, history } = useEditorStore.getState();
    const action = document && document.id === edit.documentId && commandPublishedForDocument(document) === command
      && history.undoStack.at(-1) === command
      ? undoNotificationAction(document, documentReplacementEpoch, command)
      : undefined;
    notify(message, 'success', action, undefined, undoableNotificationPolicy(edit.documentId, command));
    return;
  }

  const { document, documentReplacementEpoch, history } = useEditorStore.getState();
  if (!document || document.id !== edit.document?.id || documentReplacementEpoch !== edit.documentReplacementEpoch) return;
  const command = commandPublishedForDocument(document);
  if (!command || history.undoStack.at(-1) !== command || edit.history.undoStack.includes(command) || edit.history.redoStack.includes(command)) return;
  notify(message, 'success', undoNotificationAction(document, documentReplacementEpoch, command), undefined,
    undoableNotificationPolicy(document.id, command));
}
