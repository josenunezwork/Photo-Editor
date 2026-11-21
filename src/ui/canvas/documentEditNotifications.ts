import { undoableNotificationPolicy, type ShowNotification } from '@/lib/platform/notifications';
import { commandPublishedForDocument, commandPublishedForWitness, useEditorStore, type DocumentCommitWitness, type EditorState } from '@/state/editorStore';

type DocumentEditPredecessor = Pick<EditorState, 'document' | 'history' | 'documentReplacementEpoch'>;

/** Bind live feedback to the exact History entry without retaining its pixel resources. */
export function showDocumentEditSuccess(
  notify: ShowNotification | undefined,
  message: string,
  edit: DocumentCommitWitness | DocumentEditPredecessor | null,
): void {
  if (!notify || !edit) return;

  if ('documentId' in edit) {
    const command = commandPublishedForWitness(edit);
    if (command) notify(message, 'success', undefined, undefined, undoableNotificationPolicy(edit.documentId, command));
    return;
  }

  const { document, documentReplacementEpoch, history } = useEditorStore.getState();
  if (!document || document.id !== edit.document?.id || documentReplacementEpoch !== edit.documentReplacementEpoch) return;
  const command = commandPublishedForDocument(document);
  if (!command || history.undoStack.at(-1) !== command || edit.history.undoStack.includes(command) || edit.history.redoStack.includes(command)) return;
  notify(message, 'success', undefined, undefined, undoableNotificationPolicy(document.id, command));
}
