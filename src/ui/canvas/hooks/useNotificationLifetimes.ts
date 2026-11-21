import { useEffect, type Dispatch, type SetStateAction } from 'react';

import { notificationWasUndone, retireNotificationCondition, type EditorNotification } from '@/lib/platform/notifications';
import { useEditorStore } from '@/state/editorStore';

export function useNotificationLifetimes(
  { documentId, inlineTextDraft, inlineTextDraftLocked, annotationPlacement, pixelProvenancePlacement }: {
    documentId: string | null;
    inlineTextDraft: boolean;
    inlineTextDraftLocked: boolean;
    annotationPlacement: boolean;
    pixelProvenancePlacement: boolean;
  },
  setToasts: Dispatch<SetStateAction<EditorNotification[]>>,
  notices?: readonly EditorNotification[],
) {
  // Observe the committed History cursor so a batched Undo and Redo still retires the original notice.
  useEffect(() => useEditorStore.subscribe((state, previous) => {
    const { redoStack } = state.history;
    if (redoStack.length === 0 || redoStack === previous.history.redoStack) return;
    setToasts(current => {
      const next = current.filter(notice => !notificationWasUndone(notice, redoStack));
      return next.length === current.length ? current : next;
    });
  }), [setToasts]);

  useEffect(() => {
    setToasts((current) => {
      if (documentId === null) return current;
      const subject = { kind: 'document' as const, documentId };
      let next = current;
      if (!inlineTextDraft) next = retireNotificationCondition(next, 'inline-text-draft', subject);
      if (!inlineTextDraft || !inlineTextDraftLocked) next = retireNotificationCondition(next, 'inline-text-locked-draft', subject);
      if (!annotationPlacement) next = retireNotificationCondition(next, 'annotation-placement', subject);
      if (!pixelProvenancePlacement) next = retireNotificationCondition(next, 'pixel-provenance-placement', subject);
      return next.length === current.length ? current : next;
    });
  }, [notices, documentId, inlineTextDraft, inlineTextDraftLocked, annotationPlacement, pixelProvenancePlacement, setToasts]);
}
