import { openTextEditRefusesUndo } from '@/lib/shell/canvasDraftHistory';
import { undoableNotificationPolicy, type NotificationAction, type ShowNotification } from '@/lib/platform/notifications';
import type { Document } from '@/model/Document';
import type { Command } from '@/state/history';
import { commandPublishedForDocument, commandPublishedForWitness, documentMatchesHistoryCheckpoint, useEditorStore, type DocumentCommitWitness, type EditorState } from '@/state/editorStore';

type DocumentEditPredecessor = Pick<EditorState, 'document' | 'history' | 'documentReplacementEpoch'>;

export const DOCUMENT_EDIT_UNDO_LABEL = 'Undo';

/**
 * The photo each offered step left. The list of notices outlives a closed photo, so an action holds its step weakly and
 * finds the photo here: both stay as long as History keeps the step, and leave the memory with it.
 */
const photoAfterStep = new WeakMap<Command, Document>();

/** One press undoes `command` only while it is still the newest step of that document and epoch (showing, hiding or
 * folding a layer since is no step, and stays); a pending stroke or slider draft refuses the press, so it never saves and undoes a later edit instead. */
export function undoNotificationAction(document: Document, epoch: number, command: Command, label = DOCUMENT_EDIT_UNDO_LABEL): NotificationAction {
  photoAfterStep.set(command, document);
  const step = new WeakRef(command);
  return {
    label,
    run: () => {
      const live = useEditorStore.getState();
      const offered = step.deref();
      if (offered && documentMatchesHistoryCheckpoint(live.document, photoAfterStep.get(offered) ?? null) && live.documentReplacementEpoch === epoch && !live.hubOpen
        && live.history.undoStack.at(-1) === offered
        && !live.automationDocumentIsolationActive && !live.automationIsolationQuarantine
        && !live.studioPublicationTransitionQuarantine && !openTextEditRefusesUndo()) live.undoExpectedCommand(offered, { refusePendingEdits: true });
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
