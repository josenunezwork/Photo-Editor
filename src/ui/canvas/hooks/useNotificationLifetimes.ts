import { useEffect, type Dispatch, type SetStateAction } from 'react';

import {
  notificationWasSuperseded,
  notificationWasUndone,
  retireNotificationCondition,
  type EditorNotification,
} from '@/lib/platform/notifications';
import {
  SERVICE_WORKER_RELOAD_SAVING_CONDITION_KEY,
  useServiceWorkerUpdateStore,
} from '@/lib/platform/swUpdate';
import { useEditorStore } from '@/state/editorStore';
import { HIDDEN_DRAWABLE_EDIT_NOTICE } from '@/ui/canvas/pixelOps/drawableEditCopy';

/** Sooner than a person can answer a refusal: a History step this close belongs to the same press, so the card stays. */
const SAME_PRESS_MS = 400;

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
  // Observe both History stacks so Undo/Redo and any later edit on the same document retire stale edit toasts
  // and the reason an earlier try was refused.
  useEffect(() => useEditorStore.subscribe((state, previous) => {
    const { undoStack, redoStack } = state.history;
    if (undoStack === previous.history.undoStack && redoStack === previous.history.redoStack) return;
    const activeDocumentId = state.document?.id ?? null;
    setToasts((current) => {
      const next = current.filter((notice) => {
        if (notificationWasUndone(notice, redoStack)) return false;
        if (notice.subject.kind === 'document' && notice.subject.documentId === activeDocumentId
          && (notice.untilNextEdit || notificationWasSuperseded(notice, undoStack)
            // "Unlock the layer first" is answered, or no longer the matter, once the photo takes another step.
            || (notice.tone === 'refused' && notice.ending.kind === 'timed' && Date.now() - notice.createdAt > SAME_PRESS_MS))) {
          return false;
        }
        return true;
      });
      return next.length === current.length ? current : next;
    });
  }), [setToasts]);

  // An eye in Layers writes no History step, so "the layer is hidden", with its Show Layer button, ends here.
  useEffect(() => useEditorStore.subscribe((state, previous) => {
    const layers = state.document?.layers, before = previous.document?.layers;
    if (!layers || !before || layers === before || state.document?.id !== previous.document?.id) return;
    const wasHidden = new Set(before.filter((layer) => !layer.visible).map((layer) => layer.id));
    if (wasHidden.size === 0 || !layers.some((layer) => layer.visible && wasHidden.has(layer.id))) return;
    setToasts((current) => {
      const next = current.filter((notice) => notice.message !== HIDDEN_DRAWABLE_EDIT_NOTICE);
      return next.length === current.length ? current : next;
    });
  }), [setToasts]);

  // Advice about a tool is over once the tool is put down.
  useEffect(() => useEditorStore.subscribe((state, previous) => {
    if (state.activeTool === previous.activeTool) return;
    setToasts((current) => {
      const next = current.filter((notice) => notice.tool === undefined || notice.tool === state.activeTool);
      return next.length === current.length ? current : next;
    });
  }), [setToasts]);

  // Retire the update-reload recovery-save status toast as soon as the save settles.
  useEffect(() => useServiceWorkerUpdateStore.subscribe((state, previous) => {
    if (!previous.reloading || state.reloading) return;
    setToasts((current) => {
      const next = retireNotificationCondition(
        current,
        SERVICE_WORKER_RELOAD_SAVING_CONDITION_KEY,
        { kind: 'application', key: SERVICE_WORKER_RELOAD_SAVING_CONDITION_KEY },
      );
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
