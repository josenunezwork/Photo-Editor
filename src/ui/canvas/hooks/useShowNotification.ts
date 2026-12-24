import { useCallback, useRef, type Dispatch, type SetStateAction } from 'react';

import { recordDiagnostic } from '@/lib/platform/errorLog';
import {
  appendActiveNotification, appendNotificationHistory, conditionNotificationPolicy, NOTICE_KINDS, notificationWasUndone, operationNotificationPolicy,
  resolveActiveNotificationFailures, snapshotNotificationDetails, type EditorNotification, type ShowNotification,
} from '@/lib/platform/notifications';
import { useEditorStore } from '@/state/editorStore';
import { paintStrokeCopy } from '@/ui/layout/paintStrokeCopy';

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
    if (NOTICE_KINDS[tone].isFailure) {
      recordDiagnostic({ kind: 'notification', code: 'editor-notification', message: 'editor-notification-error' });
    }
    if (!notification.quiet && !notificationWasUndone(notification, useEditorStore.getState().history.redoStack)) {
      setToasts((current) => appendActiveNotification(current, notification));
    } else if (notification.quiet) {
      // Quiet outcomes (such as an open or dialog export) still clear matching failure cards once read.
      setToasts((current) => resolveActiveNotificationFailures(current, notification, notification.createdAt));
    }
    setHistory((current) => appendNotificationHistory(current, notification));
    // Timed notices expire inside NotificationCenter, which pauses them under the pointer or focus.
  }, [documentId, setHistory, setToasts]);
}

const CLONE_SOURCE_REFUSALS: readonly string[] = [paintStrokeCopy.cloneSourceRefusal, paintStrokeCopy.healSourceRequired];

/** The refusal plate beside the pointer, when it is up and already says `message`. */
function pointerPlateSaying(message: string): HTMLElement | null {
  const plate = document.querySelector<HTMLElement>('[data-press-block]');
  if (!plate || plate.hidden) return null;
  const same = plate.textContent === message
    || (plate.dataset.pressBlock === 'clone-source' && CLONE_SOURCE_REFUSALS.includes(message));
  return same ? plate : null;
}

/**
 * `showToast` for what a tool says on the canvas. Its advice belongs to the tool in hand and leaves with it; advice the
 * pointer's plate already gives lights that plate instead of raising a card. Failures and finished edits pass unchanged.
 */
export function useToolNotification(showToast: ShowNotification): ShowNotification {
  return useCallback((message, tone = 'info', action, details, policy) => {
    if (!NOTICE_KINDS[tone].leavesWithTool || typeof policy === 'string') {
      showToast(message, tone, action, details, policy);
      return;
    }
    const { activeTool, document: photo } = useEditorStore.getState();
    const plate = action ? null : pointerPlateSaying(message);
    if (plate) {
      plate.classList.remove('mo-glow');
      // Reading the layout between the two makes a second press light it again.
      void plate.offsetWidth;
      plate.classList.add('mo-glow');
    }
    showToast(message, tone, action, details, {
      ...(policy ?? operationNotificationPolicy(photo?.id ?? null, tone)), tool: activeTool, ...(plate ? { quiet: true as const } : {}),
    });
  }, [showToast]);
}
