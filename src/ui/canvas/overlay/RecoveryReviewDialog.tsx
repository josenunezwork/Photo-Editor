import { Dialog } from '@/ui/primitives';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_FOOTER_CLASS, DIALOG_SUBMIT_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';
import type { RecoveryReviewRow } from '@/ui/canvas/hooks/useRecoveryReview';
import {
  RECOVERY_REVIEW_COPY as copy,
  recoveryDiscardPendingLabel,
  recoveryDismissalNote,
} from '@/ui/canvas/recoverySessionCopy';

interface RecoveryReviewDialogProps {
  open: boolean;
  phase: 'loading' | 'ready' | 'restoring' | 'discarding';
  rows: readonly RecoveryReviewRow[];
  notice: string | null;
  onClose: () => void;
  onRestore: () => void;
  onDiscard: () => void;
}

export function RecoveryReviewDialog({ open, phase, rows, notice, onClose, onRestore, onDiscard }: RecoveryReviewDialogProps) {
  const busy = phase !== 'ready';
  return (
    <Dialog onOpenChange={(next) => { if (!next) onClose(); }} open={open} title={copy.label}>
      <div className="space-y-3">
        <p className="text-[12px] leading-5 text-secondary">{copy.boundary}</p>
        <p className="text-[11px] leading-4 text-muted">{copy.exclusion}</p>
        <div aria-busy={busy} className="max-h-[40vh] overflow-y-auto rounded border border-border bg-input p-2">
          {rows.length > 0 ? (
            <>
              <p className="mb-2 text-[11px] text-secondary">{copy.count(rows.length)}</p>
              <ul aria-label="Recovered checkpoint identities" className="space-y-1">
                {rows.map((row) => <li className="rounded border border-border bg-panel px-2 py-1.5" key={row.key}>
                  <div className="numeric break-words text-[12px] text-primary">{row.summary}</div>
                  <div className="mt-1 text-[11px] text-muted">{copy.autosave(row.age)}</div>
                </li>)}
              </ul>
            </>
          ) : phase === 'loading' ? <p className="text-[12px] text-secondary">{copy.loading}</p>
            : !busy && notice === null ? <p className="text-[12px] text-secondary">{copy.empty}</p> : null}
        </div>
        <p aria-live="polite" className="text-[12px] leading-5 text-secondary" role="status">
          {phase === 'restoring' ? copy.restoring : phase === 'discarding' ? recoveryDiscardPendingLabel : notice}
        </p>
        <p className="text-[11px] leading-4 text-muted">{recoveryDismissalNote}</p>
        <div className={DIALOG_FOOTER_CLASS}>
          <button className={DIALOG_CANCEL_BUTTON_CLASS} disabled={busy || rows.length === 0} onClick={onDiscard} type="button">{copy.discard}</button>
          <button className={DIALOG_SUBMIT_BUTTON_CLASS} disabled={busy || rows.length === 0} onClick={onRestore} type="button">{copy.restore}</button>
        </div>
      </div>
    </Dialog>
  );
}
