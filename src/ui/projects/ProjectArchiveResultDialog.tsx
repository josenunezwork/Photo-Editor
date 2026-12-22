import { Archive, CircleCheck, TriangleAlert } from 'lucide-react';
import { useRef } from 'react';

import { Dialog } from '@/ui/primitives';
import { DIALOG_ACTION_HEIGHT_CLASS, DIALOG_CANCEL_BUTTON_CLASS, DIALOG_FOOTER_CLASS } from '@/ui/primitives/dialogLayout';
import { DIALOG_SECTION_LABEL_CLASS, DialogDetails, DialogStatRow } from '@/ui/primitives/dialogParts';

import { BackupList } from './ProjectBackupParts';
import { PROJECT_BACKUP_COPY } from './projectBackupCopy';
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
  // Success only for a ready, complete backup: no skipped photos, no rows left out, no failed or uncertain download.
  const needsAttention = status === 'failed' || status === 'uncertain' || shownExcluded.length > 0
    || (receipt ? receipt.excludedCount > 0 || receipt.leftOut.length > 0 || !receipt.detailsAvailable : false);

  return (
    <Dialog
      description={
        receipt ? isEmpty ? COPY.empty : projectArchiveReceiptSummary(receipt) : isEmpty
          ? COPY.emptyDescription
          : projectArchiveCountSummary(archiveCountLabel(includedCount, 'photo'), archiveCountLabel(excluded.length, 'photo'), excluded.length)
      }
      descriptionClassName="text-[12px] leading-5 text-secondary"
      icon={isEmpty ? Archive : needsAttention ? TriangleAlert : CircleCheck}
      initialFocusRef={cancelRef}
      onOpenChange={onOpenChange}
      open={open}
      role="alertdialog"
      showCloseButton={false}
      surfaceWidthClass="w-[min(32rem,calc(100vw-2rem))]"
      title={title}
      tone={isEmpty ? 'tool' : needsAttention ? 'warn' : 'success'}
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
        <ul aria-label="Backup details" className="space-y-1 px-1 text-[12px] text-secondary">
          <li className="text-primary">{receipt.projectName ?? COPY.unavailableName}</li>
          <li>{receipt.filename}</li>
          <li>{projectArchiveSourceCounts(receipt)}</li>
          {!receipt.detailsAvailable ? <li className="flex items-start gap-1.5 text-primary"><TriangleAlert aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warn" />{COPY.unavailableDetails}</li> : null}
        </ul>
        <BackupList lines={receipt.contents} title={PROJECT_BACKUP_COPY.contents} tone="in" />
        <BackupList lines={receipt.leftOut} title={PROJECT_BACKUP_COPY.leftOut} tone="out" />
        <DialogDetails summary="How it works">
          <p className="mb-2 leading-5">{COPY.scope}</p>
          <p className="leading-5">{COPY.prepared}</p>
        </DialogDetails>
      </div> : null}
      {included.length > 0 ? (
        <section className="mt-3" aria-label={COPY.addedPhotos}>
          <p className={`${DIALOG_SECTION_LABEL_CLASS} mb-1`}>Added</p>
          <ul className="max-h-32 divide-y divide-hairline overflow-y-auto rounded-floating bg-control-fill">
            {included.map((item, index) => (
              <li className="px-3 py-2 text-[12px] leading-4" key={`${item.title}-${item.reason}-${index.toString()}`}>
                <p className="truncate font-medium text-primary">{item.title}</p>
                <p className="mt-0.5 text-secondary">{item.reason}</p>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {shownExcluded.length > 0 ? (
        <section className="mt-3" aria-label={COPY.skippedPhotos}>
          <p className={`${DIALOG_SECTION_LABEL_CLASS} mb-1 flex items-center gap-1.5`}><TriangleAlert aria-hidden="true" className="h-3.5 w-3.5 text-warn" />Skipped</p>
          <ul className="max-h-32 divide-y divide-hairline overflow-y-auto rounded-floating bg-control-fill">
          {shownExcluded.map((item, index) => (
            <li className="px-3 py-2 text-[12px] leading-4" key={`${item.title}-${item.reason}-${index.toString()}`}>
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
            className={`focus-ring ${DIALOG_ACTION_HEIGHT_CLASS} rounded border border-action-border bg-action ring-1 ring-inset ring-action-border px-3 text-[12px] font-medium text-on-action transition-colors duration-150 ease-pro hover:bg-action-hover`}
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
