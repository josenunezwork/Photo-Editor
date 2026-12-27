import { useCallback, useEffect, useRef, useState } from 'react';

import { ConfirmDialog } from '@/ui/primitives/ConfirmDialog';

const FOCUSABLE_SELECTOR =
  'button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])';

export const LEAVE_QUESTION_COPY = {
  createTitle: 'Close without creating?',
  saveTitle: 'Close without saving?',
  cancelLabel: 'Keep Working',
  confirmLabel: 'Close',
  body: (parts: readonly string[], fallback = 'changes'): string => {
    if (parts.length === 0) return `Your ${fallback} will not be kept.`;
    if (parts.length === 1) return `Your ${parts[0]} will not be kept.`;
    if (parts.length === 2) return `Your ${parts[0]} and ${parts[1]} will not be kept.`;
    return `Your ${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]!} will not be kept.`;
  },
} as const;

export interface LeaveQuestionOptions {
  readonly open: boolean;
  readonly hasWork: boolean;
  readonly title?: string;
  readonly body: string;
  readonly onLeave: () => void;
}

/**
 * Guards Escape, outside clicks and the X button on creation windows that hold unsaved work.
 * Render `question` beside the host `<Dialog>`, never inside it.
 */
export function useLeaveQuestion({
  open,
  hasWork,
  title = LEAVE_QUESTION_COPY.createTitle,
  body,
  onLeave,
}: LeaveQuestionOptions) {
  const [asking, setAsking] = useState(false);
  if (!open && asking) setAsking(false);

  const latest = useRef({ hasWork, onLeave, open, leaving: false });
  latest.current.hasWork = hasWork;
  latest.current.onLeave = onLeave;
  latest.current.open = open;
  if (!open) latest.current.leaving = false;

  // Clicking the overlay blurs focus onto <body> before the question opens; remember the last
  // focused control inside the host dialog so "Keep Working" returns focus there.
  const lastDialogFocusRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (!open) {
      lastDialogFocusRef.current = null;
      return undefined;
    }
    const record = (node: EventTarget | null) => {
      if (!(node instanceof HTMLElement)) return;
      const dialog = node.closest('[role="dialog"]');
      if (dialog && node !== dialog) lastDialogFocusRef.current = node;
    };
    record(globalThis.document.activeElement);
    const onFocusIn = (event: FocusEvent) => record(event.target);
    globalThis.document.addEventListener('focusin', onFocusIn, true);
    return () => globalThis.document.removeEventListener('focusin', onFocusIn, true);
  }, [open]);

  const returnFocusFallback = useCallback((): HTMLElement | null => {
    if (!latest.current.open || latest.current.leaving) return null;
    const last = lastDialogFocusRef.current;
    if (last?.isConnected && last.closest('[role="dialog"]:not([data-state="closed"])') && !last.matches(':disabled')) {
      return last;
    }
    const hostDialog = globalThis.document.querySelector<HTMLElement>('[role="dialog"]:not([data-state="closed"])');
    if (!hostDialog) return null;
    return hostDialog.querySelector<HTMLElement>(FOCUSABLE_SELECTOR) ?? hostDialog;
  }, []);

  const ask = useCallback(() => {
    if (!latest.current.hasWork) {
      latest.current.onLeave();
      return;
    }
    latest.current.leaving = false;
    setAsking(true);
  }, []);

  const question = (
    <ConfirmDialog
      body={body}
      cancelLabel={LEAVE_QUESTION_COPY.cancelLabel}
      confirmLabel={LEAVE_QUESTION_COPY.confirmLabel}
      onConfirm={() => {
        latest.current.leaving = true;
        setAsking(false);
        latest.current.onLeave();
      }}
      onOpenChange={(next) => {
        if (!next) setAsking(false);
      }}
      open={asking && open}
      returnFocusFallback={returnFocusFallback}
      title={title}
    />
  );

  return { ask, question };
}
