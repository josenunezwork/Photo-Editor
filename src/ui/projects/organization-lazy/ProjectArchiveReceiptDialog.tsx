import { useEffect, useRef } from 'react';

import { Archive, Check, TriangleAlert } from 'lucide-react';

import {
  DIALOG_CANCEL_BUTTON_CLASS,
  DIALOG_SPLIT_FOOTER_CLASS,
  DIALOG_SUBMIT_BUTTON_CLASS,
} from '@/ui/primitives/dialogLayout';
import {
  DIALOG_CHECKLIST_VISIBLE_ROWS,
  DIALOG_SECTION_LABEL_CLASS,
  DialogDetails,
  DialogIconTile,
  DialogStatRow,
  type DialogTone,
} from '@/ui/primitives/dialogParts';
import {
  PROJECT_ARCHIVE_RECEIPT_COPY as COPY,
  projectArchiveByteCount,
  projectArchiveExcludedReason,
  projectArchiveRowSize,
  projectArchiveSourceCounts,
} from '@/ui/projects/projectArchiveReceiptCopy';
import { BackupList } from '@/ui/projects/ProjectBackupParts';
import { PROJECT_BACKUP_COPY } from '@/ui/projects/projectBackupCopy';
import type { ProjectArchiveReceipt, ProjectArchiveReceiptRow } from '@/ui/projects/projectArchiveReceiptModel';

export interface ProjectArchiveReceiptDialogProps {
  receipt: ProjectArchiveReceipt;
  recoveryAvailable: boolean;
  exportAvailable: boolean;
  onClose: () => void;
  onRecover: (opener: HTMLButtonElement) => void;
  onExport: (opener: HTMLButtonElement) => void;
}

type IncludedRow = Extract<ProjectArchiveReceiptRow, { kind: 'included' }>;
type ExcludedRow = Extract<ProjectArchiveReceiptRow, { kind: 'excluded' }>;

const ROW_CARD_CLASS = 'flex flex-col divide-y divide-hairline rounded-floating bg-control-fill py-0.5';

function IncludedPhotoRow({ row }: { row: IncludedRow }) {
  return (
    <li className="flex min-h-9 items-start gap-2.5 px-3 py-2 text-[13px] text-primary">
      {row.depthUnreadable
        ? <TriangleAlert aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warn" strokeWidth={2} />
        : <Check aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" strokeWidth={2} />}
      <div className="min-w-0 flex-1">
        <p className="truncate font-medium leading-5 text-primary" title={row.title}>
          {row.title}
        </p>
        {row.depthUnreadable ? (
          <p className="mt-0.5 text-[12px] leading-4 text-secondary">
            {PROJECT_BACKUP_COPY.photoDepthUnreadableShort}
          </p>
        ) : null}
      </div>
      <span className="mt-0.5 shrink-0 text-[11px] tabular-nums text-muted">
        {projectArchiveRowSize(row.width, row.height)}
      </span>
      <span className={`mt-0.5 shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium ${row.depthUnreadable ? 'bg-warn-surface text-warn' : 'bg-success-surface text-success'}`}>
        {row.sourceKind === 'snapshot' ? COPY.snapshot : COPY.original}
      </span>
    </li>
  );
}

function ExcludedPhotoRow({ row }: { row: ExcludedRow }) {
  return (
    <li className="flex items-start gap-2.5 px-3 py-2.5 text-[13px] text-primary">
      <TriangleAlert aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warn" strokeWidth={2} />
      <div className="min-w-0 flex-1">
        <p className="truncate font-medium leading-5 text-primary" title={row.title}>
          {row.title}
        </p>
        <p className="mt-0.5 text-[12px] leading-4 text-secondary">
          {projectArchiveExcludedReason(row.reason)}
        </p>
      </div>
      <span className="shrink-0 rounded-full bg-warn-surface px-2 py-0.5 text-[11px] font-medium text-warn">
        Skipped
      </span>
    </li>
  );
}

/** Optional body in Project Detail's stable Dialog host; loading never replaces the focus host. */
export function ProjectArchiveReceiptDialog({
  receipt,
  recoveryAvailable,
  exportAvailable,
  onClose,
  onRecover,
  onExport,
}: ProjectArchiveReceiptDialogProps) {
  const primaryActionRef = useRef<HTMLButtonElement>(null);

  // Project Detail's Dialog host opens before this lazy body loads and supplies no initialFocusRef,
  // so Radix initially places focus on the header Close (×) button. Hand initial focus to the
  // primary footer action once on mount without stealing focus after the user starts navigating.
  useEffect(() => {
    const primary = primaryActionRef.current;
    if (!primary) return;
    const active = primary.ownerDocument.activeElement;
    const dialog = primary.closest('[role="dialog"], [role="alertdialog"]');
    const focusedInsideDialog = Boolean(active && dialog && dialog.contains(active));
    const focusedCloseButton = Boolean(
      active instanceof HTMLButtonElement && active.getAttribute('aria-label')?.startsWith('Close'),
    );
    if (!focusedInsideDialog || active === dialog || focusedCloseButton) {
      primary.focus();
    }
  }, []);

  const includedRows: IncludedRow[] = [];
  const excludedRows: ExcludedRow[] = [];
  for (const row of receipt.rows) {
    if (row.kind === 'included') includedRows.push(row);
    else excludedRows.push(row);
  }

  const isEmpty = receipt.includedCount === 0 && receipt.excludedCount === 0;
  const needsAttention =
    receipt.requestStatus === 'uncertain' ||
    receipt.excludedCount > 0 ||
    receipt.leftOut.length > 0 ||
    !receipt.detailsAvailable ||
    receipt.includedCount === 0;
  const headerTone: DialogTone = isEmpty ? 'tool' : needsAttention ? 'warn' : 'success';
  const HeaderIcon = isEmpty ? Archive : needsAttention ? TriangleAlert : Archive;

  const visibleExcluded = excludedRows.slice(0, DIALOG_CHECKLIST_VISIBLE_ROWS);
  const restExcluded = excludedRows.slice(DIALOG_CHECKLIST_VISIBLE_ROWS);
  const visibleIncluded = includedRows.slice(0, DIALOG_CHECKLIST_VISIBLE_ROWS);
  const restIncluded = includedRows.slice(DIALOG_CHECKLIST_VISIBLE_ROWS);

  return (
    <>
      <div className="mt-3 space-y-4">
        <div className="flex items-center gap-3 rounded-floating bg-control-fill px-3 py-2.5">
          <DialogIconTile icon={HeaderIcon} tone={headerTone} />
          <div className="min-w-0 flex-1">
            <p className="truncate text-[13px] font-semibold leading-5 text-primary">
              {receipt.projectName ?? COPY.unavailableName}
            </p>
            <p className="truncate text-[12px] leading-4 text-secondary">
              {receipt.filename}
            </p>
          </div>
        </div>

        <DialogStatRow
          label="Backup totals"
          stats={[
            { label: 'Included', value: receipt.includedCount.toString() },
            { label: 'Skipped', value: receipt.excludedCount.toString() },
            { label: COPY.bytes, value: projectArchiveByteCount(receipt.byteCount) },
          ]}
        />

        {!receipt.detailsAvailable ? (
          <div
            className="flex items-start gap-2 rounded-floating bg-warn-surface px-3 py-2.5 text-[12px] leading-5 text-primary"
            role="status"
          >
            <TriangleAlert aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warn" strokeWidth={2} />
            <span>{COPY.unavailableDetails}</span>
          </div>
        ) : null}

        <BackupList lines={receipt.contents} title={PROJECT_BACKUP_COPY.contents} tone="in" />
        <BackupList lines={receipt.leftOut} title={PROJECT_BACKUP_COPY.leftOut} tone="out" />

        {excludedRows.length > 0 ? (
          <section aria-label={COPY.excluded}>
            <h3 className={`${DIALOG_SECTION_LABEL_CLASS} mb-1.5`}>{COPY.excluded}</h3>
            <ul className={ROW_CARD_CLASS}>
              {visibleExcluded.map((row, index) => (
                <ExcludedPhotoRow key={`${row.title}-${index.toString()}`} row={row} />
              ))}
            </ul>
            {restExcluded.length > 0 ? (
              <div className="mt-2">
                <DialogDetails summary={`${restExcluded.length.toString()} more`}>
                  <ul aria-label={`${COPY.excluded}, more`} className={ROW_CARD_CLASS}>
                    {restExcluded.map((row, index) => (
                      <ExcludedPhotoRow key={`${row.title}-more-${index.toString()}`} row={row} />
                    ))}
                  </ul>
                </DialogDetails>
              </div>
            ) : null}
          </section>
        ) : null}

        {includedRows.length > 0 ? (
          <section aria-label={COPY.included}>
            <h3 className={`${DIALOG_SECTION_LABEL_CLASS} mb-1.5`}>{COPY.included}</h3>
            <ul className={ROW_CARD_CLASS}>
              {visibleIncluded.map((row) => (
                <IncludedPhotoRow key={row.id} row={row} />
              ))}
            </ul>
            {restIncluded.length > 0 ? (
              <div className="mt-2">
                <DialogDetails summary={`${restIncluded.length.toString()} more`}>
                  <ul aria-label={`${COPY.included}, more`} className={ROW_CARD_CLASS}>
                    {restIncluded.map((row) => (
                      <IncludedPhotoRow key={row.id} row={row} />
                    ))}
                  </ul>
                </DialogDetails>
              </div>
            ) : null}
          </section>
        ) : null}

        <DialogDetails summary="Backup details">
          <div className="space-y-3">
            <BackupList lines={PROJECT_BACKUP_COPY.outside} title={PROJECT_BACKUP_COPY.outsideTitle} tone="out" />
            <dl className={ROW_CARD_CLASS}>
              <div className="flex min-h-9 items-center justify-between gap-3 px-3 py-2 text-[12px]">
                <dt className="shrink-0 text-muted">{COPY.name}</dt>
                <dd className="min-w-0 truncate text-right text-primary">
                  {receipt.projectName ?? COPY.unavailableName}
                </dd>
              </div>
              <div className="flex min-h-9 items-center justify-between gap-3 px-3 py-2 text-[12px]">
                <dt className="shrink-0 text-muted">{COPY.filename}</dt>
                <dd className="min-w-0 truncate text-right text-primary">{receipt.filename}</dd>
              </div>
              <div className="flex min-h-9 items-center justify-between gap-3 px-3 py-2 text-[12px]">
                <dt className="shrink-0 text-muted">{COPY.sourceTypes}</dt>
                <dd className="min-w-0 text-right tabular-nums text-primary">{projectArchiveSourceCounts(receipt)}</dd>
              </div>
            </dl>
            <div className="space-y-1.5 px-1 text-[12px] leading-5 text-secondary">
              <p>{COPY.scope}</p>
              <p>{COPY.detached}</p>
              {!recoveryAvailable ? <p>{COPY.recoveryUnavailable}</p> : null}
            </div>
            {includedRows.length > 0 ? (
              <div>
                <p className={`${DIALOG_SECTION_LABEL_CLASS} mb-1.5`}>{COPY.identity}</p>
                <ul className={ROW_CARD_CLASS}>
                  {includedRows.map((row) => (
                    <li
                      className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 px-3 py-2 text-[11px]"
                      key={`ref-${row.id}`}
                    >
                      <span className="font-medium text-primary">{row.title}</span>
                      <span className="break-all font-mono text-muted">{row.id}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>
        </DialogDetails>
      </div>

      <div className={`${DIALOG_SPLIT_FOOTER_CLASS} mt-4 items-center`}>
        <div className="flex items-center gap-1">
          <button
            aria-disabled={!exportAvailable || undefined}
            className={DIALOG_CANCEL_BUTTON_CLASS}
            onClick={(event) => {
              if (exportAvailable) onExport(event.currentTarget);
            }}
            type="button"
          >
            {COPY.exportAgain}
          </button>
          {recoveryAvailable ? (
            <button
              className={DIALOG_CANCEL_BUTTON_CLASS}
              onClick={(event) => onRecover(event.currentTarget)}
              type="button"
            >
              {COPY.recover}
            </button>
          ) : null}
        </div>
        <button
          className={DIALOG_SUBMIT_BUTTON_CLASS}
          onClick={onClose}
          ref={primaryActionRef}
          type="button"
        >
          Done
        </button>
      </div>
    </>
  );
}
