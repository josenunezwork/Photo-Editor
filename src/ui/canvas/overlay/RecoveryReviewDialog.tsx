import { useLayoutEffect, useRef } from 'react';
import { Dialog } from '@/ui/primitives';
import { DIALOG_ACTION_HEIGHT_CLASS, DIALOG_CANCEL_BUTTON_CLASS, DIALOG_FOOTER_CLASS, DIALOG_SUBMIT_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';
import type { RecoveryReviewInventory, RecoveryReviewRow } from '@/ui/canvas/hooks/useRecoveryReview';
import {
  RECOVERY_REVIEW_COPY as copy,
  recoveryDiscardPendingLabel,
  recoveryDismissalNote,
  RECOVERY_SELECTED_DELETE_COPY as deleteCopy,
} from '@/ui/canvas/recoverySessionCopy';
import { canRetryRecoveryDeletion, type SelectedRecoveryDeletionReview } from '@/ui/canvas/selectedRecoveryDeletion';

interface RecoveryReviewDialogProps {
  open: boolean;
  phase: 'loading' | 'ready' | 'restoring' | 'discarding' | 'deleting';
  inventory: RecoveryReviewInventory;
  rows: readonly RecoveryReviewRow[];
  notice: string | null;
  onClose: () => void;
  onRefresh: () => void;
  onRestore: () => void;
  onRestoreSelected: () => void;
  onSelectionChange: (keys: readonly string[]) => void;
  onDiscard: () => void;
  deletion?: SelectedRecoveryDeletionReview;
  onReviewDeletion: () => void;
  onLeaveDeletion: () => void;
  onConfirmDeletion: () => void;
}

export function RecoveryReviewDialog({ open, phase, inventory, rows, notice, onClose, onRefresh, onRestore, onRestoreSelected, onSelectionChange, onDiscard, deletion, onReviewDeletion, onLeaveDeletion, onConfirmDeletion }: RecoveryReviewDialogProps) {
  const busy = phase !== 'ready';
  const actionable = !busy && inventory === 'read';
  const previousResults = rows.length > 0 && (phase === 'loading' || inventory !== 'read');
  const selectedCount = rows.filter((row) => row.selected).length;
  const deleteTriggerRef = useRef<HTMLButtonElement>(null);
  const backRef = useRef<HTMLButtonElement>(null);
  const inventoryRef = useRef<HTMLDivElement>(null);
  const previousDeletionRef = useRef<object | undefined>(undefined);
  const deletionId = deletion?.identity;
  useLayoutEffect(() => {
    if (previousDeletionRef.current === deletionId) return;
    if (deletionId) backRef.current?.focus();
    else if (deleteTriggerRef.current && !deleteTriggerRef.current.disabled) deleteTriggerRef.current.focus();
    else inventoryRef.current?.focus();
    previousDeletionRef.current = deletionId;
  }, [deletionId]);
  const attempted = deletion?.rows.some((row) => row.outcome !== 'ready' && row.outcome !== 'unsupported') ?? false;
  const canConfirm = deletion?.rows.some(canRetryRecoveryDeletion) ?? false;
  return (
    <Dialog description={deletion ? deleteCopy.boundary : undefined} onOpenChange={(next) => { if (!next) onClose(); }} open={open} title={deletion ? deleteCopy.title : copy.label}>
      <div className="space-y-3">
        {deletion ? <div aria-busy={busy} className="max-h-[40vh] overflow-y-auto rounded border border-border bg-input p-2">
          <p className="mb-2 text-[12px] text-secondary">{deleteCopy.scope(deletion.rows.length, deletion.rows.filter((row) => row.witness !== null).length)}</p>
          <ul aria-label={copy.identities} className="space-y-2">
            {deletion.rows.map((row) => <li className="rounded border border-border bg-panel px-2 py-1.5" key={row.key}>
              <span className="numeric block break-words text-[12px] text-primary">{row.summary}</span>
              <span className="mt-1 block text-[11px] text-muted">{copy.autosave(row.age)}</span>
              <p className="mt-1 text-[12px] leading-5 text-secondary">{phase === 'deleting' && canRetryRecoveryDeletion(row) ? deleteCopy.pending : deleteCopy[row.outcome]}</p>
            </li>)}
          </ul>
        </div> : <>
        <p className="text-[12px] leading-5 text-secondary">{copy.boundary}</p>
        <p className="text-[11px] leading-4 text-muted">{copy.exclusion}</p>
        {previousResults ? <p className="text-[12px] leading-5 text-secondary">{copy.previousResults}</p> : null}
        <div aria-busy={busy} aria-label={copy.identities} className="focus-ring max-h-[40vh] overflow-y-auto rounded border border-border bg-input p-2" ref={inventoryRef} role="region" tabIndex={-1}>
          {rows.length > 0 ? (
            <>
              <p className="mb-2 text-[11px] text-secondary">{copy.count(rows.length)}</p>
              <div className="mb-2 flex flex-wrap items-center gap-2">
                <button className={DIALOG_CANCEL_BUTTON_CLASS} disabled={!actionable || selectedCount === rows.length} onClick={() => onSelectionChange(rows.map((row) => row.key))} type="button">{copy.selectAll}</button>
                <button className={DIALOG_CANCEL_BUTTON_CLASS} disabled={!actionable || selectedCount === 0} onClick={() => onSelectionChange([])} type="button">{copy.clearSelection}</button>
                <span className="text-[11px] text-secondary">{copy.selectedCount(selectedCount)}</span>
              </div>
              <ul aria-label={copy.identities} className="space-y-1">
                {rows.map((row) => <li className="rounded border border-border bg-panel px-2 py-1.5" key={row.key}>
                  <label className="flex min-h-7 items-start gap-2 [@media(pointer:coarse)]:min-h-11">
                    <input
                      aria-label={copy.selectionLabel(row.summary, row.age)}
                      checked={row.selected}
                      className="focus-ring mt-0.5 h-4 w-4 shrink-0 accent-accent"
                      disabled={!actionable}
                      onChange={(event) => onSelectionChange(rows.filter((candidate) => candidate.key === row.key ? event.currentTarget.checked : candidate.selected).map((candidate) => candidate.key))}
                      type="checkbox"
                    />
                    <span className="min-w-0">
                      <span className="numeric block break-words text-[12px] text-primary">{row.summary}</span>
                      <span className="mt-1 block text-[11px] text-muted">{copy.autosave(row.age)}</span>
                    </span>
                  </label>
                </li>)}
              </ul>
            </>
          ) : phase === 'loading' ? <p className="text-[12px] text-secondary">{copy.loading}</p>
            : actionable ? <p className="text-[12px] text-secondary">{copy.empty}</p> : null}
        </div>
        </>}
        <p aria-live="polite" className="text-[12px] leading-5 text-secondary" role="status">
          {phase === 'loading' ? copy.loading : phase === 'restoring' ? copy.restoring : phase === 'discarding' ? recoveryDiscardPendingLabel : phase === 'deleting' ? deleteCopy.pending : notice}
        </p>
        <p className="text-[11px] leading-4 text-muted">{recoveryDismissalNote}</p>
        <div className={DIALOG_FOOTER_CLASS + ' flex-wrap'}>
          <button aria-disabled={busy || Boolean(deletion)} className={DIALOG_CANCEL_BUTTON_CLASS + ' aria-disabled:cursor-not-allowed aria-disabled:opacity-50'} onClick={() => { if (!busy && !deletion) onRefresh(); }} type="button">{inventory === 'unavailable' || inventory === 'unconfirmed' ? copy.retryReading : copy.refresh}</button>
          {deletion ? <>
            <button aria-disabled={busy} className={DIALOG_CANCEL_BUTTON_CLASS + ' aria-disabled:cursor-not-allowed aria-disabled:opacity-50'} onClick={() => { if (!busy) onLeaveDeletion(); }} ref={backRef} type="button">{attempted ? deleteCopy.back : deleteCopy.cancel}</button>
            <button aria-disabled={busy || !canConfirm} className={`focus-ring ${DIALOG_ACTION_HEIGHT_CLASS} rounded border border-danger-action bg-danger-action px-3 text-[12px] font-medium text-white transition-colors duration-150 ease-pro hover:bg-danger-action-hover aria-disabled:cursor-not-allowed aria-disabled:opacity-50`} onClick={() => { if (!busy && canConfirm) onConfirmDeletion(); }} type="button">{attempted ? deleteCopy.retry : deleteCopy.confirm}</button>
          </> : <>
          <button className={DIALOG_CANCEL_BUTTON_CLASS} disabled={!actionable || rows.length === 0} onClick={onDiscard} type="button">{copy.discard}</button>
          <button className={DIALOG_CANCEL_BUTTON_CLASS} disabled={!actionable || selectedCount === 0} onClick={onReviewDeletion} ref={deleteTriggerRef} type="button">{deleteCopy.open}</button>
          <button className={DIALOG_CANCEL_BUTTON_CLASS} disabled={!actionable || rows.length === 0} onClick={onRestore} type="button">{copy.restore}</button>
          <button className={DIALOG_SUBMIT_BUTTON_CLASS} disabled={!actionable || selectedCount === 0} onClick={onRestoreSelected} type="button">{copy.restoreSelected}</button>
          </>}
        </div>
      </div>
    </Dialog>
  );
}
