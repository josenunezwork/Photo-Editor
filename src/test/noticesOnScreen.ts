import { useState } from 'react';

import { notificationsForDocument } from '@/lib/platform/notificationTiming';
import type { EditorNotification } from '@/lib/platform/notifications';
import { useEditorStore } from '@/state/editorStore';
import { useNotificationLifetimes } from '@/ui/canvas/hooks/useNotificationLifetimes';
import { useShowNotification } from '@/ui/canvas/hooks/useShowNotification';

/** The editor's own notices, wired as the canvas wires them, and the cards a person can see for the document that is open. */
export function useNoticesOnScreen() {
  const documentId = useEditorStore((state) => state.document?.id ?? null);
  const [toasts, setToasts] = useState<EditorNotification[]>([]);
  const [, setHistory] = useState<EditorNotification[]>([]);
  const showToast = useShowNotification(documentId, setToasts, setHistory);
  useNotificationLifetimes({ documentId, inlineTextDraft: false, inlineTextDraftLocked: false, annotationPlacement: false, pixelProvenancePlacement: false }, setToasts, toasts);
  return { showToast, cards: notificationsForDocument(toasts, documentId) };
}
