import { useEffect, useMemo, useRef, useState } from 'react';

import type { ReviewMarkReceipt } from '@/lib/library/projectReviewMarks';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { UNDOABLE_NOTIFICATION_DELAY_MS, type ShowNotification } from '@/lib/platform/notifications';
import { countNoun, countText } from '@/lib/shell/copyFormat';
import { useLibraryStore, type CullRequest } from '@/state/libraryStore';
import { inProjectTurn, projectChangeUndone, subscribeProjectChangeRetired } from '@/state/projectUndoStack';
import { useOptionalCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { DIALOG_CANCEL_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';

import { documentFlag } from './browserModel';
import { PROJECT_DOCUMENT_SELECTION_COPY } from './projectDetailCopy';
import { undoProjectGridChange } from './projectGridUndo';

/** Button label: "Reject the Other 320", or "Reject the Other Photo" when one photo was passed by. */
export function cullRejectOthersLabel(count: number): string {
  return count === 1 ? 'Reject the Other Photo' : `Reject the Other ${countText(count)}`;
}

/**
 * Unflagged photos to reject once the person has picked at least one photo. Returns an empty list when
 * nothing is picked or nothing is left unflagged, so the control never offers to reject an untouched set.
 */
export function unflaggedToReject(documents: readonly LibraryDocumentRef[]): readonly string[] {
  let hasPick = false;
  const unflagged: string[] = [];
  for (const photo of documents) {
    const flag = documentFlag(photo);
    if (flag === 'pick') hasPick = true;
    else if (flag === null) unflagged.push(photo.id);
  }
  return hasPick ? unflagged : [];
}

function rejectedOthersStatus(count: number): string {
  return count === 1 ? 'Rejected the other photo.' : `Rejected the other ${countNoun(count, 'photo')}.`;
}

function undoneOthersStatus(count: number): string {
  return count === 1 ? 'Undid rejecting the other photo.' : `Undid rejecting the other ${countNoun(count, 'photo')}.`;
}

const REJECT_OTHERS_FAILED = 'Could not mark the other photos as rejected. Try again.';
const UNDO_OTHERS_FAILED = 'Could not undo rejecting the other photos.';

/** The newest batch reject made in the active Cull session, so Cmd+Z in Cull takes all of it back in one step. */
let lastBatchReject: {
  readonly request: CullRequest;
  readonly receipt: ReviewMarkReceipt;
  /** Cull's newest write when the button was pressed: marks with a higher number came after it. */
  readonly afterWrite: number;
  readonly showToast?: ShowNotification;
} | null = null;
let retirementUnsubscribed = true;

function toastPolicy(projectId: string) {
  const key = `cull-reject-others:${projectId}`;
  return {
    subject: { kind: 'application' as const, key },
    replaceKey: key,
    ending: { kind: 'timed' as const, delayMs: UNDOABLE_NOTIFICATION_DELAY_MS },
  };
}

function watchRetirement(): void {
  if (!retirementUnsubscribed) return;
  retirementUnsubscribed = false;
  subscribeProjectChangeRetired((change) => {
    if (lastBatchReject?.receipt !== change) return;
    const { receipt, showToast } = lastBatchReject;
    lastBatchReject = null;
    // Replace the lingering "Rejected… [Undo]" card once the change is undone anywhere (Cull, grid, or toast).
    showToast?.(undoneOthersStatus(receipt.changes.length), 'info', undefined, undefined, toastPolicy(receipt.projectId));
  });
}

async function undoBatchReceipt(
  receipt: ReviewMarkReceipt,
  showToast?: ShowNotification,
  announce?: (status: string) => void,
): Promise<void> {
  if (projectChangeUndone(receipt)) return;
  try {
    const message = await inProjectTurn(receipt.projectId, () => undoProjectGridChange(receipt));
    if (message === PROJECT_DOCUMENT_SELECTION_COPY.marksUndone) {
      announce?.(undoneOthersStatus(receipt.changes.length));
    } else {
      showToast?.(message, 'error');
    }
  } catch {
    showToast?.(UNDO_OTHERS_FAILED, 'error');
  }
}

/**
 * Undoes the active Cull session's "Reject the Other N" press once every mark made after it is taken back.
 * Returns true if it took over Cmd+Z, false when Cull's single-mark Undo should run instead. While Cull is still
 * `saving`, the press is held back: an older mark must never go before this one.
 */
export function undoCullBatchReject(
  request: CullRequest,
  newestMark: number,
  saving: boolean,
  showToast?: ShowNotification,
  announce?: (status: string) => void,
): boolean {
  const entry = lastBatchReject;
  if (!entry || entry.request !== request) return false;
  const { receipt } = entry;
  if (projectChangeUndone(receipt)) { lastBatchReject = null; return false; }
  if (newestMark > entry.afterWrite) return false;
  if (saving) return true;
  lastBatchReject = null;
  void undoBatchReceipt(receipt, showToast, announce);
  return true;
}

/**
 * End-of-Cull action that marks every unflagged photo in the current cull set as rejected in one atomic write
 * and one Undo step. Shown only when the person has both picks and unflagged photos.
 */
export function CullRejectOthersButton({
  projectId,
  request,
  documents,
  disabled,
  newestWrite,
  onDone,
}: {
  readonly projectId: string;
  readonly request: CullRequest;
  readonly documents: readonly LibraryDocumentRef[];
  readonly disabled: boolean;
  readonly newestWrite: () => number;
  readonly onDone?: (status: string) => void;
}) {
  const actions = useOptionalCanvasActions();
  const [busy, setBusy] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  const unflaggedIds = useMemo(() => unflaggedToReject(documents), [documents]);
  if (unflaggedIds.length === 0) return null;

  const blocked = disabled || busy;
  const run = async () => {
    if (blocked) return;
    const hadFocus = document.activeElement === buttonRef.current;
    const root = buttonRef.current?.closest<HTMLElement>('[data-cull-mode="true"]') ?? null;
    const afterWrite = newestWrite();
    setBusy(true);
    try {
      const { receipt } = await useLibraryStore.getState().setDocumentsMark(projectId, unflaggedIds, { field: 'flag', value: 'reject' });
      if (!receipt) return;
      watchRetirement();
      lastBatchReject = { request, receipt, afterWrite, showToast: actions?.showToast };
      const status = rejectedOthersStatus(receipt.changes.length);
      onDone?.(status);
      actions?.showToast(status, 'success', {
        label: 'Undo',
        run: () => { void undoBatchReceipt(receipt, actions.showToast, onDone); },
      }, undefined, toastPolicy(projectId));
      if (hadFocus && root?.isConnected) {
        (root.querySelector<HTMLElement>('[data-cull-done="true"]') ?? root).focus();
      }
    } catch {
      actions?.showToast(REJECT_OTHERS_FAILED, 'error');
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  };

  return (
    <button
      aria-disabled={blocked || undefined}
      className={DIALOG_CANCEL_BUTTON_CLASS}
      data-cull-reject-others="true"
      onClick={() => { void run(); }}
      ref={buttonRef}
      type="button"
    >
      {cullRejectOthersLabel(unflaggedIds.length)}
    </button>
  );
}
