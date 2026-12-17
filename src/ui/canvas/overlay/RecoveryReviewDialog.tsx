import { useId, useLayoutEffect, useRef } from 'react';
import { FileImage, History, Trash2 } from 'lucide-react';
import { Checkbox, Dialog } from '@/ui/primitives';
import { DialogDetails } from '@/ui/primitives/dialogParts';
import { DIALOG_ACTION_HEIGHT_CLASS, DIALOG_CANCEL_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';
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
  // One row needs no choosing: Restore and Delete… already name it as their whole scope.
  const choosing = rows.length > 1;
  // Controls that stop applying stay focusable (aria-disabled + guard): a native disable drops focus to <body>.
  const guardedClass = ' aria-disabled:cursor-not-allowed aria-disabled:opacity-50';
  const allSelected = !actionable || selectedCount === rows.length;
  const noneSelected = !actionable || selectedCount === 0;
  // An empty, settled list has nothing to act on: Restore and Delete… are natively disabled then.
  const nothingOffered = rows.length === 0 && !busy;
  const dismissalId = useId();
  const deleteTriggerRef = useRef<HTMLButtonElement>(null);
  const backRef = useRef<HTMLButtonElement>(null);
  const inventoryRef = useRef<HTMLDivElement>(null);
  const previousDeletionRef = useRef<object | undefined>(undefined);
  const deletionId = deletion?.identity;
  useLayoutEffect(() => {
    if (previousDeletionRef.current === deletionId) return;
    if (open) {
      const opener = deleteTriggerRef.current;
      if (deletionId) backRef.current?.focus();
      else if (opener?.isConnected && !opener.disabled) opener.focus();
      else inventoryRef.current?.focus();
    }
    previousDeletionRef.current = deletionId;
  }, [deletionId, open]);
  const attempted = deletion?.rows.some((row) => row.outcome !== 'ready' && row.outcome !== 'unsupported') ?? false;
  const canConfirm = deletion?.rows.some(canRetryRecoveryDeletion) ?? false;
  // A successful read is the expected case; its limit is an About recovery fact, not news.
  const status = phase === 'loading' ? copy.loading : phase === 'restoring' ? (restoreBatch?.summary ?? copy.restoring) + (restoreBatch?.stopRequested ? ' ' + batchCopy.stoppingHelp : '') : phase === 'deleting' ? deleteCopy.pending : notice === copy.inventoryRead ? null : notice;
  const footer = deletion ? <>
    <button aria-disabled={busy} className={DIALOG_CANCEL_BUTTON_CLASS + ' aria-disabled:cursor-not-allowed aria-disabled:opacity-50'} onClick={() => { if (!busy) onLeaveDeletion(); }} ref={backRef} type="button">{attempted ? deleteCopy.back : deleteCopy.cancel}</button>
    <button aria-disabled={busy || !canConfirm} className={`focus-ring ${DIALOG_ACTION_HEIGHT_CLASS} rounded border border-danger-action bg-danger-action px-3 text-[12px] font-medium text-white transition-colors duration-150 ease-pro hover:bg-danger-action-hover aria-disabled:cursor-not-allowed aria-disabled:opacity-50`} onClick={() => { if (!busy && canConfirm) onConfirmDeletion(); }} type="button">{attempted ? deleteCopy.retry : deleteCopy.confirm}</button>
  </> : <>
    {/* No checked row means every offered row, exactly as the former Delete All Offered… and Restore All. */}
    <button aria-describedby={dismissalId} className={DIALOG_CANCEL_BUTTON_CLASS} onClick={onClose} type="button">{copy.notNow}</button>
    <button aria-disabled={!actionable} className={DIALOG_CANCEL_BUTTON_CLASS + guardedClass} disabled={nothingOffered} onClick={() => { if (!actionable || nothingOffered) return; if (selectedCount > 0) onReviewDeletion(); else onReviewAllDeletion(); }} ref={deleteTriggerRef} type="button">{deleteCopy.openAll}</button>
    <button aria-disabled={!actionable} className={DIALOG_SUBMIT_BUTTON_CLASS + guardedClass} disabled={nothingOffered} onClick={() => { if (!actionable || nothingOffered) return; if (selectedCount > 0) onRestoreSelected(); else onRestore(); }} type="button">{copy.restoreLabel(selectedCount, rows.length)}</button>
  </>;
  const docTile = <span aria-hidden="true" className="flex h-9 w-9 shrink-0 items-center justify-center rounded bg-accent-surface text-accent"><FileImage className="h-4 w-4" strokeWidth={2} /></span>;
  return (
    <Dialog footer={footer} icon={deletion ? Trash2 : History} onOpenChange={(next) => { if (!next) onClose(); }} open={open} subtitle={deletion ? deleteCopy.subtitle : copy.subtitle} title={deletion ? deleteCopy.title : copy.label} tone={deletion ? 'danger' : 'tool'}>
      <div className="space-y-3">
        {deletion ? <div aria-busy={busy} className="max-h-[40vh] space-y-2 overflow-y-auto">
          <p className="rounded-floating bg-danger-surface px-3 py-2 text-[12px] leading-5 text-primary">{deleteCopy.boundary}</p>
          <p className="text-[12px] font-medium text-primary">{deleteCopy.scope(deletion.rows.length, deletion.rows.filter((row) => row.witness !== null).length)}</p>
          {deletion.rows.some((row) => row.witness === null) ? <p className="text-[12px] leading-5 text-secondary">{deleteCopy.unsupportedHelp}</p> : null}
          <ul aria-label={copy.identities} className="space-y-2">
            {deletion.rows.map((row) => <li className="flex items-start gap-3 rounded-floating bg-control-fill px-3 py-2" key={row.key}>
              {docTile}
              <div className="min-w-0">
                <span className="numeric block break-words text-[13px] text-primary">{row.summary}</span>
                <span className="mt-0.5 block text-[11px] text-muted">{copy.autosave(row.age)}</span>
                <p className="mt-1 text-[12px] leading-5 text-secondary">{phase === 'deleting' && canRetryRecoveryDeletion(row) ? deleteCopy.pending : deleteCopy[row.outcome]}</p>
              </div>
            </li>)}
          </ul>
          <p className="text-[11px] leading-4 text-muted">{recoveryDismissalNote}</p>
        </div> : <>
        <DialogDetails summary={copy.about}>
          <div className="space-y-2 text-[12px] leading-5">
            <p>{copy.intro}</p>
            <ul className="list-disc space-y-1 pl-4">
              {copy.aboutFacts.map((fact) => <li key={fact}>{fact}</li>)}
              <li id={dismissalId}>{recoveryDismissalNote}</li>
            </ul>
          </div>
        </DialogDetails>
        {restoreBatch ? <section aria-label={batchCopy.title} className="space-y-2 rounded-floating bg-control-fill p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-[13px] font-semibold text-primary">{batchCopy.title}</h3>
            <button
              aria-disabled={restoreBatch.settled || restoreBatch.stopRequested}
              className={DIALOG_CANCEL_BUTTON_CLASS + ' aria-disabled:cursor-not-allowed aria-disabled:opacity-50'}
              onClick={() => { if (!restoreBatch.settled && !restoreBatch.stopRequested) onStopRestore(); }}
              type="button"
            >{restoreBatch.settled ? batchCopy.finished : restoreBatch.stopRequested ? batchCopy.stopping : batchCopy.stop}</button>
          </div>
          <p className="text-[11px] leading-4 text-secondary">{restoreBatch.settled ? batchCopy.resultsHelp : restoreBatch.stopRequested ? batchCopy.stoppingHelp : batchCopy.stopHelp}</p>
          <ul aria-label={batchCopy.title} className="max-h-[24vh] space-y-1 overflow-y-auto">
            {restoreBatch.rows.map((row) => <li className={'flex items-start gap-3 rounded-floating border-l-2 bg-elevated px-3 py-2 ' + (row.status === 'restoring' ? 'border-accent' : row.status === 'restored' ? 'border-success' : row.status === 'unconfirmed' ? 'border-warn' : 'border-transparent')} key={row.key}>
              {docTile}
              <div className="min-w-0">
                <span className="numeric block break-words text-[13px] text-primary">{row.summary}</span>
                <span className="mt-0.5 block text-[11px] text-muted">{copy.autosave(row.age)}</span>
                <span className="mt-1 block text-[12px] text-secondary">{batchCopy[row.status]}</span>
              </div>
            </li>)}
          </ul>
          {restoreBatch.rows.some((row) => row.status === 'unconfirmed') ? <p className="text-[11px] leading-4 text-secondary">{batchCopy.unconfirmedHelp}</p> : null}
        </section> : null}
        {previousResults ? <p className="rounded-floating bg-warn-surface px-3 py-2 text-[12px] leading-5 text-primary">{copy.previousResults}</p> : null}
        <div className="flex items-center justify-between gap-2">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-muted">{rows.length > 0 ? copy.count(rows.length) : null}</p>
          <button aria-disabled={busy} className="focus-ring min-h-6 rounded px-2 text-[11px] text-secondary transition-colors duration-150 ease-pro hover:bg-control-fill-hover hover:text-primary aria-disabled:cursor-not-allowed aria-disabled:opacity-50 [@media(pointer:coarse)]:min-h-11" onClick={() => { if (!busy) onRefresh(); }} type="button">{inventory === 'unavailable' || inventory === 'unconfirmed' ? copy.retryReading : copy.refresh}</button>
        </div>
        <div aria-busy={busy} aria-label={copy.identities} className={'focus-ring overflow-y-auto rounded-floating ' + (restoreBatch ? 'max-h-[24vh]' : 'max-h-[40vh]')} ref={inventoryRef} role="region" tabIndex={-1}>
          {rows.length > 0 ? (
            <>
              {choosing ? <div className="mb-2 flex flex-wrap items-center gap-2">
                <button aria-disabled={allSelected} className={DIALOG_CANCEL_BUTTON_CLASS + guardedClass} onClick={() => { if (!allSelected) onSelectionChange(rows.map((row) => row.key)); }} type="button">{copy.selectAll}</button>
                <button aria-disabled={noneSelected} className={DIALOG_CANCEL_BUTTON_CLASS + guardedClass} onClick={() => { if (!noneSelected) onSelectionChange([]); }} type="button">{copy.clearSelection}</button>
                <span className="text-[11px] text-secondary">{copy.selectedCount(selectedCount)}</span>
              </div> : null}
              <ul aria-label={copy.identities} className="space-y-2">
                {rows.map((row) => {
                  const rowContent = (
                    <>
                      {docTile}
                      <span className="min-w-0">
                        <span className="numeric block break-words text-[13px] text-primary">{row.summary}</span>
                        <span className={'mt-0.5 block text-[11px] ' + (row.mayMissLatestEdits || row.newerThanSave ? 'text-warn' : 'text-muted')}>{copy.autosave(row.age, row.mayMissLatestEdits, row.newerThanSave)}</span>
                      </span>
                    </>
                  );
                  return (
                    <li className={'rounded-floating border bg-control-fill transition-colors duration-[var(--motion-fast)] ease-pro ' + (row.selected ? 'border-accent bg-accent-surface' : 'border-transparent hover:bg-control-fill-hover')} key={row.key}>
                      {choosing ? (
                        <Checkbox
                          aria-disabled={!actionable}
                          aria-label={copy.selectionLabel(row.summary, row.age, row.mayMissLatestEdits, row.newerThanSave)}
                          checked={row.selected}
                          className="w-full"
                          label={<span className="flex min-w-0 items-center gap-3">{rowContent}</span>}
                          onChange={(event) => {
                            if (actionable) onSelectionChange(rows.filter((candidate) => candidate.key === row.key ? event.currentTarget.checked : candidate.selected).map((candidate) => candidate.key));
                          }}
                          rowClassName={'flex min-h-12 w-full items-center gap-3 px-3 py-2 [@media(pointer:coarse)]:min-h-11' + (!actionable ? ' !cursor-not-allowed' : '')}
                        />
                      ) : (
                        <div className="flex min-h-12 items-center gap-3 px-3 py-2 [@media(pointer:coarse)]:min-h-11">
                          {rowContent}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            </>
          ) : phase === 'loading' ? <p className="text-[12px] text-secondary">{copy.loading}</p>
            : actionable ? <p className="text-[12px] text-secondary">{copy.empty}</p> : null}
        </div>
        </>}
        <p aria-live="polite" className={status ? 'rounded-floating bg-accent-surface px-3 py-2 text-[12px] leading-5 text-primary' : 'sr-only'} role="status">{status}</p>
      </div>
    </Dialog>
  );
}
