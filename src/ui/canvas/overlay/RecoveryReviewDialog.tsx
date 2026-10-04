import { useLayoutEffect, useRef } from 'react';
import { Dialog } from '@/ui/primitives';
import { DIALOG_ACTION_HEIGHT_CLASS, DIALOG_CANCEL_BUTTON_CLASS, DIALOG_FOOTER_CLASS, DIALOG_SUBMIT_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';
import type { RecoveryReviewInventory, RecoveryReviewRow } from '@/ui/canvas/hooks/useRecoveryReview';
import type { RecoveryRestoreBatchReview } from '@/ui/canvas/recoveryRestoreBatch';
import {
  RECOVERY_REVIEW_COPY as copy,
  recoveryDismissalNote,
  RECOVERY_SELECTED_DELETE_COPY as deleteCopy,
  RECOVERY_RESTORE_BATCH_COPY as batchCopy,
} from '@/ui/canvas/recoverySessionCopy';
import { canRetryRecoveryDeletion, type SelectedRecoveryDeletionReview } from '@/ui/canvas/selectedRecoveryDeletion';

interface RecoveryReviewDialogProps {
  open: boolean;
  phase: 'loading' | 'ready' | 'restoring' | 'deleting';
  inventory: RecoveryReviewInventory;
  rows: readonly RecoveryReviewRow[];
  notice: string | null;
  onClose: () => void;
  onRefresh: () => void;
  onRestore: () => void;
  onRestoreSelected: () => void;
  restoreBatch?: RecoveryRestoreBatchReview;
  onStopRestore: () => void;
  onSelectionChange: (keys: readonly string[]) => void;
  onReviewAllDeletion: () => void;
  deletion?: SelectedRecoveryDeletionReview;
  onReviewDeletion: () => void;
  onLeaveDeletion: () => void;
  onConfirmDeletion: () => void;
}

export function RecoveryReviewDialog({ open, phase, inventory, rows, notice, onClose, onRefresh, onRestore, onRestoreSelected, restoreBatch, onStopRestore, onSelectionChange, onReviewAllDeletion, deletion, onReviewDeletion, onLeaveDeletion, onConfirmDeletion }: RecoveryReviewDialogProps) {
  const busy = phase !== 'ready';
  const actionable = !busy && inventory === 'read';
  const previousResults = rows.length > 0 && (phase === 'loading' || inventory !== 'read');
  const selectedCount = rows.filter((row) => row.selected).length;
  const deleteTriggerRef = useRef<HTMLButtonElement>(null);
  const deleteAllTriggerRef = useRef<HTMLButtonElement>(null);
  const deletionOpenerRef = useRef<'selected' | 'all-offered'>('selected');
  const backRef = useRef<HTMLButtonElement>(null);
  const inventoryRef = useRef<HTMLDivElement>(null);
  const previousDeletionRef = useRef<object | undefined>(undefined);
  const deletionId = deletion?.identity;
  useLayoutEffect(() => {
    if (previousDeletionRef.current === deletionId) return;
    if (open) {
      const opener = deletionOpenerRef.current === 'all-offered' ? deleteAllTriggerRef.current : deleteTriggerRef.current;
      if (deletionId) backRef.current?.focus();
      else if (opener?.isConnected && !opener.disabled) opener.focus();
      else inventoryRef.current?.focus();
    }
    previousDeletionRef.current = deletionId;
  }, [deletionId, open]);
  const attempted = deletion?.rows.some((row) => row.outcome !== 'ready' && row.outcome !== 'unsupported') ?? false;
  const canConfirm = deletion?.rows.some(canRetryRecoveryDeletion) ?? false;
  return (
    <Dialog description={deletion ? deleteCopy.boundary : undefined} onOpenChange={(next) => { if (!next) onClose(); }} open={open} title={deletion ? deleteCopy.title : copy.label}>
      <div className="space-y-3">
        {deletion ? <div aria-busy={busy} className="max-h-[40vh] overflow-y-auto rounded border border-border bg-input p-2">
          <p className="mb-2 text-[12px] text-secondary">{deleteCopy.scope(deletion.rows.length, deletion.rows.filter((row) => row.witness !== null).length)}</p>
          {deletion.rows.some((row) => row.witness === null) ? <p className="mb-2 text-[12px] leading-5 text-secondary">{deleteCopy.unsupportedHelp}</p> : null}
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
        {restoreBatch ? <section aria-label={batchCopy.title} className="space-y-2 rounded border border-border bg-panel p-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-[12px] font-medium text-primary">{batchCopy.title}</h3>
            <button
              aria-disabled={restoreBatch.settled || restoreBatch.stopRequested}
              className={DIALOG_CANCEL_BUTTON_CLASS + ' aria-disabled:cursor-not-allowed aria-disabled:opacity-50'}
              onClick={() => { if (!restoreBatch.settled && !restoreBatch.stopRequested) onStopRestore(); }}
              type="button"
            >{restoreBatch.settled ? batchCopy.finished : restoreBatch.stopRequested ? batchCopy.stopping : batchCopy.stop}</button>
          </div>
          <p className="text-[11px] leading-4 text-secondary">{restoreBatch.settled ? batchCopy.resultsHelp : restoreBatch.stopRequested ? batchCopy.stoppingHelp : batchCopy.stopHelp}</p>
          <ul aria-label={batchCopy.title} className="max-h-[24vh] space-y-1 overflow-y-auto">
            {restoreBatch.rows.map((row) => <li className={'rounded border bg-input px-2 py-1.5 ' + (row.status === 'restoring' ? 'border-accent' : row.status === 'restored' ? 'border-success' : row.status === 'unconfirmed' ? 'border-warn' : 'border-border')} key={row.key}>
              <span className="numeric block break-words text-[12px] text-primary">{row.summary}</span>
              <span className="mt-1 block text-[11px] text-muted">{copy.autosave(row.age)}</span>
              <span className="mt-1 block text-[12px] text-secondary">{batchCopy[row.status]}</span>
            </li>)}
          </ul>
          {restoreBatch.rows.some((row) => row.status === 'unconfirmed') ? <p className="text-[11px] leading-4 text-secondary">{batchCopy.unconfirmedHelp}</p> : null}
        </section> : null}
        {previousResults ? <p className="text-[12px] leading-5 text-secondary">{copy.previousResults}</p> : null}
        <div aria-busy={busy} aria-label={copy.identities} className={'focus-ring overflow-y-auto rounded border border-border bg-input p-2 ' + (restoreBatch ? 'max-h-[24vh]' : 'max-h-[40vh]')} ref={inventoryRef} role="region" tabIndex={-1}>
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
          {phase === 'loading' ? copy.loading : phase === 'restoring' ? (restoreBatch?.summary ?? copy.restoring) + (restoreBatch?.stopRequested ? ' ' + batchCopy.stoppingHelp : '') : phase === 'deleting' ? deleteCopy.pending : notice}
        </p>
        <p className="text-[11px] leading-4 text-muted">{recoveryDismissalNote}</p>
        <div className={DIALOG_FOOTER_CLASS + ' flex-wrap'}>
          <button aria-disabled={busy || Boolean(deletion)} className={DIALOG_CANCEL_BUTTON_CLASS + ' aria-disabled:cursor-not-allowed aria-disabled:opacity-50'} onClick={() => { if (!busy && !deletion) onRefresh(); }} type="button">{inventory === 'unavailable' || inventory === 'unconfirmed' ? copy.retryReading : copy.refresh}</button>
          {deletion ? <>
            <button aria-disabled={busy} className={DIALOG_CANCEL_BUTTON_CLASS + ' aria-disabled:cursor-not-allowed aria-disabled:opacity-50'} onClick={() => { if (!busy) onLeaveDeletion(); }} ref={backRef} type="button">{attempted ? deleteCopy.back : deleteCopy.cancel}</button>
            <button aria-disabled={busy || !canConfirm} className={`focus-ring ${DIALOG_ACTION_HEIGHT_CLASS} rounded border border-danger-action bg-danger-action px-3 text-[12px] font-medium text-white transition-colors duration-150 ease-pro hover:bg-danger-action-hover aria-disabled:cursor-not-allowed aria-disabled:opacity-50`} onClick={() => { if (!busy && canConfirm) onConfirmDeletion(); }} type="button">{attempted ? deleteCopy.retry : deleteCopy.confirm}</button>
          </> : <>
          <button className={DIALOG_CANCEL_BUTTON_CLASS} disabled={!actionable || rows.length === 0} onClick={() => { deletionOpenerRef.current = 'all-offered'; onReviewAllDeletion(); }} ref={deleteAllTriggerRef} type="button">{deleteCopy.openAll}</button>
          <button className={DIALOG_CANCEL_BUTTON_CLASS} disabled={!actionable || selectedCount === 0} onClick={() => { deletionOpenerRef.current = 'selected'; onReviewDeletion(); }} ref={deleteTriggerRef} type="button">{deleteCopy.open}</button>
          <button className={DIALOG_CANCEL_BUTTON_CLASS} disabled={!actionable || rows.length === 0} onClick={onRestore} type="button">{copy.restore}</button>
          <button className={DIALOG_SUBMIT_BUTTON_CLASS} disabled={!actionable || selectedCount === 0} onClick={onRestoreSelected} type="button">{copy.restoreSelected}</button>
          </>}
        </div>
      </div>
    </Dialog>
  );
}
