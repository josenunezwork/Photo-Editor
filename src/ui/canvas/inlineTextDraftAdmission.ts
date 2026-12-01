import { conditionNotificationPolicy } from '@/lib/platform/notifications';
import { useEditorStore } from '@/state/editorStore';
import type { CanvasActions } from './CanvasActionsContext';
import { textPlacementCopy } from './textEditCopy';

export function inlineTextDraftAdmission(actions: Pick<CanvasActions, 'hasInlineTextDraft' | 'showToast'> | null) {
  // A document edit replaces the exact document that the canvas draft must commit against.
  const canvasDraftDocumentId = () => {
    const documentId = useEditorStore.getState().document?.id;
    return documentId && actions?.hasInlineTextDraft?.(documentId) === true ? documentId : null;
  };
  const admitEdit = () => {
    const documentId = canvasDraftDocumentId();
    if (!documentId) return true;
    actions?.showToast(textPlacementCopy.finishCanvasDraft, 'info', undefined, undefined, {
      ...conditionNotificationPolicy(documentId, 'inline-text-draft'),
      replaceKey: 'finish-canvas-text-draft',
    });
    return false;
  };
  const runEdit = (edit: () => void) => {
    if (admitEdit()) edit();
  };
  return { canvasDraftIsOpen: () => canvasDraftDocumentId() !== null, admitEdit, runEdit };
}
