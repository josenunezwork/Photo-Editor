import { Archive, TriangleAlert } from 'lucide-react';
import { useRef } from 'react';

import { Dialog } from '@/ui/primitives';
import { DIALOG_ACTION_HEIGHT_CLASS, DIALOG_CANCEL_BUTTON_CLASS, DIALOG_FOOTER_CLASS } from '@/ui/primitives/dialogLayout';
import { DialogChecklist, DialogStatRow, type DialogFact } from '@/ui/primitives/dialogParts';

import { archiveCountLabel, archiveResultSummary, type ArchiveResultItem } from './projectArchiveResultModel';
import { PROJECT_DETAIL_COPY } from './projectDetailCopy';
import type { ProjectArchiveReceipt } from './projectArchiveReceiptModel';
import { PROJECT_ARCHIVE_RECEIPT_COPY as COPY, projectArchiveByteCount, projectArchiveReceiptSummary, projectArchiveRequestCopy, projectArchiveSourceCounts, projectArchiveExcludedReason, projectArchiveCountSummary } from './projectArchiveReceiptCopy';

interface ProjectArchiveResultDialogProps {
  actionLabel: string;
  excluded?: ArchiveResultItem[];
  included?: ArchiveResultItem[];
  includedCount?: number;
  receipt?: ProjectArchiveReceipt;
  onAction: () => void;
  onOpenChange: (open: boolean) => void;
  open: boolean;
  requestStatus?: 'ready' | 'requested' | 'failed';
  title: string;
}

function receiptFacts(receipt: ProjectArchiveReceipt): DialogFact[] {
  const facts: DialogFact[] = receipt.detailsAvailable ? [] : [{ label: COPY.unavailableDetails, tone: 'warn' }];
  facts.push(
    { label: receipt.projectName ?? COPY.unavailableName, tone: 'muted' },
    { label: receipt.filename, tone: 'muted' },
    { label: projectArchiveSourceCounts(receipt), tone: 'muted' },
    { label: COPY.scope, tone: 'muted' },
    { label: COPY.prepared, tone: 'success' },
  );
  return facts;
}

/** Accessible, bounded detail surface for an incomplete backup. */
export function ProjectArchiveResultDialog({
  actionLabel,
  excluded = [],
  included = [],
  includedCount = 0,
  receipt,
  onAction,
  onOpenChange,
  open,
  requestStatus = 'ready',
  title,
}: ProjectArchiveResultDialogProps) {
  const cancelRef = useRef<HTMLButtonElement>(null);
  const summary = archiveResultSummary(includedCount, excluded);
  const isEmpty = receipt ? receipt.includedCount === 0 : summary.kind === 'empty';
  const shownExcluded = receipt ? receipt.rows.flatMap(row => row.kind === 'excluded' ? [{ title: row.title, reason: row.reason }] : []) : excluded;
  const status = receipt?.requestStatus ?? requestStatus;

  return (
    <Dialog
      description={
        receipt ? isEmpty ? COPY.empty : projectArchiveReceiptSummary(receipt) : isEmpty
          ? COPY.emptyDescription
          : projectArchiveCountSummary(archiveCountLabel(includedCount, 'photo'), archiveCountLabel(excluded.length, 'photo'), excluded.length)
      }
      descriptionClassName="text-[12px] leading-5 text-secondary"
      icon={isEmpty || shownExcluded.length > 0 ? TriangleAlert : Archive}
      initialFocusRef={cancelRef}
      onOpenChange={onOpenChange}
      open={open}
      role="alertdialog"
      showCloseButton={false}
      surfaceWidthClass="w-[min(32rem,calc(100vw-2rem))]"
      title={title}
      tone={isEmpty || shownExcluded.length > 0 ? 'warn' : 'success'}
    >
      {receipt ? <div className="mt-3 space-y-3 break-words">
        <DialogStatRow
          label="Backup totals"
          stats={[
            { label: 'Backed up', value: receipt.includedCount.toString() },
            { label: 'Skipped', value: receipt.excludedCount.toString() },
            { label: 'Size', value: projectArchiveByteCount(receipt.byteCount) },
          ]}
        />
        <DialogChecklist label="Backup details" facts={receiptFacts(receipt)} />
      </div> : null}
      {included.length > 0 ? (
        <section className="mt-3" aria-label={COPY.addedPhotos}>
          <p className="mb-1 text-[11px] font-medium uppercase tracking-wide text-muted">Added</p>
          <ul className="max-h-32 space-y-1.5 overflow-y-auto rounded border border-border bg-panel p-2">
            {included.map((item, index) => (
              <li className="rounded bg-input px-2.5 py-2 text-[12px] leading-4" key={`${item.title}-${item.reason}-${index.toString()}`}>
                <p className="truncate font-medium text-primary">{item.title}</p>
                <p className="mt-0.5 text-secondary">{item.reason}</p>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {shownExcluded.length > 0 ? (
        <section className="mt-3" aria-label={COPY.skippedPhotos}>
          <p className="mb-1 text-[11px] font-medium uppercase tracking-wide text-muted">Skipped</p>
          <ul className="max-h-40 space-y-1.5 overflow-y-auto rounded border border-border bg-panel p-2">
          {shownExcluded.map((item, index) => (
            <li className="rounded bg-input px-2.5 py-2 text-[12px] leading-4" key={`${item.title}-${item.reason}-${index.toString()}`}>
              <p className="truncate font-medium text-primary">{item.title}</p>
              <p className="mt-0.5 text-secondary">{projectArchiveExcludedReason(item.reason)}</p>
            </li>
          ))}
          </ul>
        </section>
      ) : null}
      {receipt || status !== 'ready' ? (
        <p
          className={`mt-3 rounded border px-3 py-2 text-[11px] leading-4 text-primary ${status === 'failed' || status === 'uncertain' ? 'border-danger bg-danger-surface' : 'border-accent bg-accent-surface'}`}
          role={status === 'failed' || status === 'uncertain' ? 'alert' : 'status'}
        >
          {receipt ? projectArchiveRequestCopy(receipt.requestStatus) : requestStatus === 'failed'
            ? PROJECT_DETAIL_COPY.archivePartialFailed
            : PROJECT_DETAIL_COPY.archivePartialRequested}
        </p>
      ) : null}
      <div className={DIALOG_FOOTER_CLASS + ' mt-4'}>
        <button
          className={DIALOG_CANCEL_BUTTON_CLASS}
          onClick={() => onOpenChange(false)}
          ref={cancelRef}
          type="button"
        >
          {isEmpty || status !== 'ready' ? COPY.close : COPY.cancel}
        </button>
        {!isEmpty ? (
          <button
            className={`focus-ring ${DIALOG_ACTION_HEIGHT_CLASS} rounded border border-action-border bg-action ring-1 ring-inset ring-action-border px-3 text-[12px] font-medium text-white transition-colors duration-150 ease-pro hover:bg-action-hover`}
            onClick={onAction}
            type="button"
          >
            {actionLabel}
          </button>
        ) : null}
      </div>
    </Dialog>
  );
}
