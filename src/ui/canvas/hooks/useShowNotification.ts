import { useCallback, useRef, type Dispatch, type SetStateAction } from 'react';

import { recordDiagnostic } from '@/lib/platform/errorLog';
import {
  appendActiveNotification, appendNotificationHistory, conditionNotificationPolicy, notificationWasUndone, operationNotificationPolicy,
  snapshotNotificationDetails, type EditorNotification, type ShowNotification,
} from '@/lib/platform/notifications';
import { useEditorStore } from '@/state/editorStore';

type SetNotices = Dispatch<SetStateAction<EditorNotification[]>>;

/** The editor's one way to show a notice. Without a policy, or with only its name, a notice belongs to `documentId`. */
export function useShowNotification(documentId: string | null, setToasts: SetNotices, setHistory: SetNotices): ShowNotification {
  const lastId = useRef(0);
  return useCallback((message, tone = 'info', action, details, policy) => {
    lastId.current += 1;
    const resolvedPolicy = typeof policy === 'string' ? conditionNotificationPolicy(documentId, policy)
      : policy ?? operationNotificationPolicy(documentId, tone);
    const notification: EditorNotification = {
      ...(action ? { action } : {}), createdAt: Date.now(), id: lastId.current, message, tone, ...resolvedPolicy,
      ...(details?.length ? { details: snapshotNotificationDetails(details) } : {}),
    };
    // An exported bug report counts surfaced failures as well as uncaught throws. Display text can name private files,
    // so only a fixed code enters diagnostics.
    if (tone === 'error') {
      recordDiagnostic({ kind: 'notification', code: 'editor-notification', message: 'editor-notification-error' });
    }
    if (!notification.quiet && !notificationWasUndone(notification, useEditorStore.getState().history.redoStack)) {
      setToasts((current) => appendActiveNotification(current, notification));
    }
    setHistory((current) => appendNotificationHistory(current, notification));
    // Timed notices expire inside NotificationCenter, which pauses them under the pointer or focus.
  }, [documentId, setHistory, setToasts]);
}
