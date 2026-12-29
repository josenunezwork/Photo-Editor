import { WaitRows } from '@/ui/primitives/Waiting';
import { useId, useLayoutEffect, useRef } from 'react';
import { FileImage, History, TriangleAlert } from 'lucide-react';
import { Trash2 } from '@/ui/icons/startupIcons';
import { Checkbox, Dialog } from '@/ui/primitives';
import { useHeldAfterSwap } from '@/ui/primitives/startHeldAfterStop';
import { DialogDetails, DialogEmptyState } from '@/ui/primitives/dialogParts';
import { DIALOG_ACTION_HEIGHT_CLASS, DIALOG_CANCEL_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';
import type { RecoveryReviewInventory, RecoveryReviewRow } from '@/ui/canvas/hooks/useRecoveryReview';
import type { RecoveryRestoreBatchReview } from '@/ui/canvas/recoveryRestoreBatch';
import {
  RECOVERY_REVIEW_COPY as copy,
  recoveryReviewNotes,
  recoverySummaryParts,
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

/** One copy's facts, the same in the list, the restore progress and the Delete step: name, then age and size, then notes. */
function CopyFacts({ summary, age, savedAt, mayMissLatestEdits, newerThanSave, limit }: Pick<RecoveryReviewRow, 'summary' | 'age'> & Partial<Pick<RecoveryReviewRow, 'savedAt' | 'mayMissLatestEdits' | 'newerThanSave' | 'limit'>>) {
  const { name, size } = recoverySummaryParts(summary);
  return <>
    <span className="block break-words text-[13px] font-medium leading-5 text-primary">{name}</span>
    <span className="mt-0.5 block text-[11px] leading-4 tabular-nums text-muted" title={savedAt}>{copy.autosave(age)}{size ? ' · ' + size : ''}</span>
    {[...recoveryReviewNotes(mayMissLatestEdits, newerThanSave), ...(limit ? [{ text: limit, warn: true }] : [])].map((note) => (
      <span className={'mt-0.5 flex items-start gap-1 text-[11px] leading-4 ' + (note.warn ? 'text-primary' : 'text-secondary')} key={note.text}>
        {note.warn ? <TriangleAlert aria-hidden="true" className="mt-0.5 h-3 w-3 shrink-0 text-warn" /> : null}
        <span className="min-w-0">{note.text}</span>
      </span>
    ))}
  </>;
}

/** The unsaved work itself; an older copy, or one with no room for a picture, shows a document. Neutral on purpose: the accent marks the checked rows and Restore. */
function CopyPicture({ picture }: { picture?: string }) {
  return (
    <span aria-hidden="true" className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded bg-panel text-secondary">
      {picture ? <img alt="" className="h-full w-full object-cover" src={picture} /> : <FileImage className="h-4 w-4" strokeWidth={2} />}
    </span>
  );
}

export function RecoveryReviewDialog({ open, phase, inventory, rows, notice, onClose, onRefresh, onRestore, onRestoreSelected, restoreBatch, onStopRestore, onSelectionChange, onReviewAllDeletion, deletion, onReviewDeletion, onLeaveDeletion, onConfirmDeletion }: RecoveryReviewDialogProps) {
  const busy = phase !== 'ready';
  const actionable = !busy && inventory === 'read';
  const previousResults = rows.length > 0 && (phase === 'loading' || inventory !== 'read');
  const selectedCount = rows.filter((row) => row.selected).length;
  const restorable = rows.filter((row) => !row.cannotRestore);
  const selectedRestorable = restorable.filter((row) => row.selected).length;
  // Restore acts on the checked rows it can bring back, else on every such row; Delete… acts on all of them.
  const canRestoreNow = actionable && (selectedCount > 0 ? selectedRestorable : restorable.length) > 0;
  // One row needs no choosing: Restore and Delete… already name it as their whole scope.
  const choosing = rows.length > 1;
  // Controls that stop applying stay focusable (aria-disabled + guard): a native disable drops focus to <body>.
  const guardedClass = '';
  const everyChecked = rows.length > 0 && selectedCount === rows.length;
  // While the progress already lists every copy, the list to choose from would only show them a second time.
  const listedInProgress = phase === 'restoring' && restoreBatch !== undefined && rows.every((row) => restoreBatch.rows.some((entry) => entry.key === row.key));
  // The list line carries Refresh only while the list needs attention; otherwise it sits under How it works.
  const refreshOnListLine = inventory !== 'read' || previousResults;
  const refreshButton = (
    <button aria-disabled={busy} className="btn btn-ghost focus-ring mo-press min-h-6 rounded px-2 text-[11px] font-medium text-secondary transition-colors duration-150 ease-pro hover:bg-button-fill hover:text-primary [@media(pointer:coarse)]:min-h-11" onClick={() => { if (!busy) onRefresh(); }} type="button">{inventory === 'unavailable' || inventory === 'unconfirmed' ? copy.retryReading : copy.refresh}</button>
  );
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
  // Delete and Restore share the footer's last seat: the late second click of one must not do the other.
  const seatHeld = useHeldAfterSwap(!open ? null : deletion ? 'delete' : restoreBatch?.settled && nothingOffered ? 'done' : 'restore');
  const footer = deletion ? <>
    <button aria-disabled={busy} className={DIALOG_CANCEL_BUTTON_CLASS} onClick={() => { if (!busy) onLeaveDeletion(); }} ref={backRef} type="button">{attempted ? deleteCopy.back : deleteCopy.cancel}</button>
    <button aria-disabled={busy || !canConfirm || Boolean(seatHeld)} data-swap-held={seatHeld && !busy && canConfirm ? 'true' : undefined} className={`btn btn-solid btn-danger focus-ring-danger mo-press ${DIALOG_ACTION_HEIGHT_CLASS} rounded border border-transparent bg-danger-action px-3 text-[12px] font-medium text-white transition-colors duration-150 ease-pro hover:bg-danger-action-hover`} onClick={() => { if (!busy && canConfirm && !seatHeld) onConfirmDeletion(); }} type="button">{attempted ? deleteCopy.retry : deleteCopy.confirm(deletion.rows.filter(canRetryRecoveryDeletion).length)}</button>
  </> : restoreBatch?.settled && nothingOffered ? (
    // Every copy is back: nothing is left to restore, delete or put off.
    <button className={DIALOG_SUBMIT_BUTTON_CLASS} onClick={onClose} type="button">{copy.done}</button>
  ) : <>
    {/* No checked row means every offered row, exactly as the former Delete All Offered… and Restore All. */}
    <button aria-disabled={!actionable} className={DIALOG_CANCEL_BUTTON_CLASS + guardedClass + ' mr-auto'} disabled={nothingOffered} onClick={() => { if (!actionable || nothingOffered) return; if (selectedCount > 0) onReviewDeletion(); else onReviewAllDeletion(); }} ref={deleteTriggerRef} type="button">{deleteCopy.openAll}</button>
    <button aria-describedby={dismissalId} className={DIALOG_CANCEL_BUTTON_CLASS} onClick={onClose} type="button">{copy.notNow}</button>
    <button aria-disabled={!canRestoreNow || Boolean(seatHeld)} data-swap-held={seatHeld && canRestoreNow ? 'true' : undefined} className={DIALOG_SUBMIT_BUTTON_CLASS + guardedClass} disabled={restorable.length === 0 && !busy} onClick={() => { if (!canRestoreNow || seatHeld) return; if (selectedCount > 0) onRestoreSelected(); else onRestore(); }} type="button">{copy.restoreLabel(selectedRestorable, selectedCount > 0 ? 0 : restorable.length)}</button>
  </>;
  return (
    <Dialog footer={footer} icon={deletion ? Trash2 : History} onOpenChange={(next) => { if (!next) onClose(); }} open={open} subtitle={deletion ? deleteCopy.subtitle : copy.subtitle} title={deletion ? deleteCopy.title : copy.label} tone={deletion ? 'danger' : 'tool'}>
      <div className="space-y-3">
        {deletion ? <div aria-busy={busy} className="space-y-2 pb-2">
          <p className="rounded-floating bg-danger-surface px-3 py-2 text-[12px] leading-5 text-primary">{deleteCopy.boundary}</p>
          <p className="text-[12px] font-medium text-primary">{deleteCopy.scope(deletion.rows.length, deletion.rows.filter((row) => row.witness !== null).length)}</p>
          {deletion.rows.some((row) => row.witness === null) ? <p className="text-[12px] leading-5 text-secondary">{deleteCopy.unsupportedHelp}</p> : null}
          <ul aria-label={copy.identities} className="space-y-2">
            {deletion.rows.map((row) => <li className="flex items-start gap-3 rounded-floating bg-control-fill px-3 py-2" key={row.key}>
              <CopyPicture picture={row.picture} />
              <div className="min-w-0">
                <CopyFacts age={row.age} limit={rows.find((listed) => listed.key === row.key)?.limit} summary={row.summary} />
                <p className="mt-1 text-[12px] leading-5 text-secondary">{phase === 'deleting' && canRetryRecoveryDeletion(row) ? deleteCopy.pending : deleteCopy[row.outcome]}</p>
              </div>
            </li>)}
          </ul>
          <p className="text-[11px] leading-4 text-muted">{recoveryDismissalNote}</p>
        </div> : <>
        {restoreBatch ? <section aria-label={batchCopy.title} className="space-y-2 rounded-floating bg-control-fill p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-[13px] font-semibold text-primary">{batchCopy.title}</h3>
            <button
              aria-disabled={restoreBatch.settled || restoreBatch.stopRequested}
              className={DIALOG_CANCEL_BUTTON_CLASS}
              onClick={() => { if (!restoreBatch.settled && !restoreBatch.stopRequested) onStopRestore(); }}
              type="button"
            >{restoreBatch.settled ? batchCopy.finished : restoreBatch.stopRequested ? batchCopy.stopping : batchCopy.stop}</button>
          </div>
          {/* While stopping, the status line below says so; this line would repeat it. */}
          {restoreBatch.stopRequested && !restoreBatch.settled ? null : <p className="text-[11px] leading-4 text-secondary">{restoreBatch.settled ? batchCopy.resultsHelp : batchCopy.stopHelp}</p>}
          <ul aria-label={batchCopy.title} className="space-y-1 pb-1">
            {restoreBatch.rows.map((row) => <li className={'flex items-start gap-3 rounded-floating border-l-2 bg-elevated px-3 py-2 ' + (row.status === 'restoring' ? 'border-accent' : row.status === 'restored' ? 'border-success' : row.status === 'unconfirmed' ? 'border-warn' : 'border-transparent')} key={row.key}>
              <CopyPicture picture={row.picture} />
              <div className="min-w-0">
                <CopyFacts age={row.age} summary={row.summary} />
                <span className="mt-1 block text-[12px] text-secondary">{batchCopy[row.status]}</span>
              </div>
            </li>)}
          </ul>
          {restoreBatch.rows.some((row) => row.status === 'unconfirmed') ? <p className="text-[11px] leading-4 text-secondary">{batchCopy.unconfirmedHelp}</p> : null}
        </section> : null}
        {previousResults ? <p className="rounded-floating bg-warn-surface px-3 py-2 text-[12px] leading-5 text-primary">{copy.previousResults}</p> : null}
        {listedInProgress ? null : <>
        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
          <p className="text-[11px] font-semibold uppercase tracking-wide tabular-nums text-muted">{rows.length > 0 ? copy.count(rows.length) + (choosing && selectedCount > 0 ? ' · ' + copy.selectedCount(selectedCount) : '') : null}</p>
          <span className="flex shrink-0 items-center gap-1">
            {choosing ? <button aria-disabled={!actionable} className="btn btn-ghost focus-ring mo-press min-h-6 rounded px-2 text-[11px] font-medium text-secondary transition-colors duration-150 ease-pro hover:bg-button-fill hover:text-primary [@media(pointer:coarse)]:min-h-11" onClick={() => { if (!actionable) return; onSelectionChange(everyChecked ? [] : rows.map((row) => row.key)); }} type="button">{everyChecked ? copy.clearSelection : copy.selectAll}</button> : null}
            {refreshOnListLine ? refreshButton : null}
          </span>
        </div>
        <div aria-busy={busy} aria-label={copy.identities} className="focus-ring rounded-floating pb-2" ref={inventoryRef} role="region" tabIndex={-1}>
          {rows.length > 0 ? (
            <>
              <ul aria-label={copy.identities} className="space-y-2">
                {rows.map((row) => {
                  const rowContent = (
                    <>
                      <CopyPicture picture={row.picture} />
                      <span className="min-w-0">
                        <CopyFacts age={row.age} savedAt={row.savedAt} mayMissLatestEdits={row.mayMissLatestEdits} newerThanSave={row.newerThanSave} limit={row.limit} summary={row.summary} />
                      </span>
                    </>
                  );
                  return (
                    <li className={'rounded-floating transition-colors duration-150 ease-pro ' + (row.selected ? 'bg-accent-surface' : 'bg-control-fill hover:bg-control-fill-hover')} key={row.key}>
                      {choosing ? (
                        <Checkbox
                          aria-disabled={!actionable}
                          aria-label={copy.selectionLabel(row.summary, row.age, row.mayMissLatestEdits, row.newerThanSave) + (row.limit ? '. ' + row.limit : '')}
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
          ) : phase === 'loading' ? <WaitRows local className="p-1" name="your recovery copies" rows={4} status={copy.loading} />
            : actionable ? <DialogEmptyState spot="setDone" message={copy.empty} /> : null}
        </div>
        </>}
        <DialogDetails summary={copy.about}>
          <div className="space-y-2 text-[12px] leading-5">
            <p>{copy.intro}</p>
            <ul className="list-disc space-y-1 pl-4">
              {copy.aboutFacts.map((fact) => <li key={fact}>{fact}</li>)}
              <li id={dismissalId}>{recoveryDismissalNote}</li>
            </ul>
            {refreshOnListLine ? null : <p>{refreshButton}</p>}
          </div>
        </DialogDetails>
        </>}
        <p aria-live="polite" className={status ? 'rounded-floating bg-accent-surface px-3 py-2 text-[12px] leading-5 text-primary' : 'sr-only'} role="status">{status}</p>
      </div>
    </Dialog>
  );
}
