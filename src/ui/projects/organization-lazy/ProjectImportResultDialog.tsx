import { useRef, useState } from 'react';

import * as DialogPrimitive from '@radix-ui/react-dialog';
import { CheckCircle2, Circle, TriangleAlert, X } from 'lucide-react';

import { PROJECT_IMPORT_UPGRADE_COPY as UPGRADE_COPY } from '@/lib/library/organization-lazy/projectImportUpgradeCopy';
import { dialogCloseMeta } from '@/lib/shell/dialogMeta';
import { IconButton, Select, Tooltip } from '@/ui/primitives';
import { useQuietCloseTooltip } from '@/ui/primitives/Dialog';
import {
  DIALOG_ACTION_HEIGHT_CLASS,
  DIALOG_BODY_CLASS,
  DIALOG_CANCEL_BUTTON_CLASS,
  DIALOG_HEADER_RICH_CLASS,
  DIALOG_PINNED_FOOTER_CLASS,
  DIALOG_RICH_TITLE_CLASS,
  DIALOG_SUBTITLE_CLASS,
  DIALOG_SUBMIT_BUTTON_CLASS,
  dialogSurfaceClass,
} from '@/ui/primitives/dialogLayout';
import {
  DIALOG_CHECKLIST_VISIBLE_ROWS,
  DIALOG_SECTION_LABEL_CLASS,
  DialogDetails,
  DialogIconTile,
  DialogStatRow,
} from '@/ui/primitives/dialogParts';
import { PROJECT_FOLDER_SCAN_MAX_FILES, folderScanLimitNotice } from '@/ui/projects/folderScanCopy';
import { PROJECT_IMPORT_RESULT_COPY as COPY } from '@/ui/projects/projectImportResultCopy';
import {
  PROJECT_IMPORT_RESULT_LIMITS,
  type ProjectImportResult,
  type ProjectImportResultRow,
} from '@/ui/projects/projectImportResultModel';
import type { ProjectImportResultReview, ProjectImportResults } from '@/ui/projects/useProjectImportResults';

export interface ProjectImportResultDialogProps {
  result: ProjectImportResult;
  reports?: readonly ProjectImportResult[];
  review: ProjectImportResultReview;
  workflow: Pick<
    ProjectImportResults,
    | 'close'
    | 'dismiss'
    | 'restoreFocus'
    | 'openUpgrade'
    | 'dismissUpgrade'
    | 'startUpgrade'
    | 'stopUpgrade'
    | 'completeUpgrade'
    | 'retryUpgrade'
    | 'isRetryingUpgrade'
    | 'undoUpgrade'
  >;
}

const ROW_CARD_CLASS = 'flex flex-col divide-y divide-hairline rounded-floating bg-control-fill py-0.5';

const ACCENT_SECONDARY_BUTTON_CLASS =
  `focus-ring ${DIALOG_ACTION_HEIGHT_CLASS} rounded bg-accent-surface px-3 text-[12px] font-medium text-accent transition-[color,background-color,transform] duration-[var(--motion-fast)] ease-pro hover:bg-control-fill-hover active:scale-[.98] disabled:cursor-not-allowed disabled:opacity-40 disabled:active:scale-100`;

function ImportAttentionRow({ row }: { row: ProjectImportResultRow }) {
  const skipped = row.kind === 'skipped';
  return (
    <li className="flex items-start gap-2.5 px-3 py-2.5 text-[13px] text-primary">
      {skipped ? (
        <TriangleAlert aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warn" strokeWidth={2} />
      ) : (
        <Circle aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted" strokeWidth={2} />
      )}
      <div className="min-w-0 flex-1">
        <p className="truncate font-medium leading-5 text-primary" title={row.name.text}>
          {row.name.text}
        </p>
        <p className="mt-0.5 [overflow-wrap:anywhere] text-[12px] leading-4 text-secondary">
          {row.reason?.text ?? COPY.noReason}
        </p>
      </div>
      <span
        className={
          'shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium ' +
          (skipped ? 'bg-warn-surface text-warn' : 'bg-control-fill-hover text-secondary')
        }
      >
        {skipped ? COPY.skipRow : COPY.tailRow}
      </span>
    </li>
  );
}

/** The private Radix focus return is visit-gated; it cannot restore into a departed Hub. */
export function ProjectImportResultDialog({
  result: initialResult,
  reports = [initialResult],
  review,
  workflow,
}: ProjectImportResultDialogProps) {
  const [selectedResultId, setSelectedResultId] = useState(initialResult.id);
  const result = reports.find((report) => report.id === selectedResultId) ?? initialResult;
  const [page, setPage] = useState(0);
  const doneButton = useRef<HTMLButtonElement>(null);
  const closeMeta = dialogCloseMeta(COPY.title);
  const closeTooltip = useQuietCloseTooltip(true);

  const pages = Math.max(1, Math.ceil(result.rows.length / PROJECT_IMPORT_RESULT_LIMITS.page));
  const currentPage = Math.min(page, pages - 1);
  const rows = result.rows.slice(
    currentPage * PROJECT_IMPORT_RESULT_LIMITS.page,
    (currentPage + 1) * PROJECT_IMPORT_RESULT_LIMITS.page,
  );
  const visibleRows = rows.slice(0, DIALOG_CHECKLIST_VISIBLE_ROWS);
  const overflowRows = rows.slice(DIALOG_CHECKLIST_VISIBLE_ROWS);

  const hasIssues =
    result.kind === 'incomplete' ||
    result.stopped ||
    result.scanLimitReached ||
    (result.skipped ?? 0) > 0 ||
    (result.unattempted ?? 0) > 0;

  const summaryText = COPY.summary(result);
  const subtitleContext = COPY.subtitleContext(result);

  const stats: readonly { label: string; value: string }[] = [
    { label: COPY.resolved, value: COPY.count(result.resolvedTotal) },
    { label: COPY.added, value: COPY.count(result.reportedAdded) },
    { label: COPY.skipped, value: COPY.count(result.skipped) },
    { label: COPY.tail, value: COPY.count(result.unattempted) },
  ];

  return (
    <DialogPrimitive.Root
      onOpenChange={(open) => {
        if (!open) workflow.close(review);
      }}
      open
    >
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/55 data-[state=open]:animate-fade-in data-[state=closed]:animate-fade-out" />
        <DialogPrimitive.Content
          className={
            dialogSurfaceClass({ widthClass: 'w-[min(640px,calc(100vw-24px))]' }) +
            ' data-[state=open]:animate-dialog-in data-[state=closed]:animate-dialog-out'
          }
          data-gimpshop-focus-layer="true"
          data-project-import-result-dialog=""
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            workflow.restoreFocus(review);
          }}
          onEscapeKeyDown={(event) => {
            if (event.isComposing || event.keyCode === 229) event.preventDefault();
          }}
          onKeyDownCapture={closeTooltip.wake}
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            doneButton.current?.focus();
          }}
          onPointerMove={closeTooltip.wake}
        >
          <div className={DIALOG_HEADER_RICH_CLASS}>
            <div className="flex min-w-0 flex-1 items-center gap-3">
              <DialogIconTile icon={hasIssues ? TriangleAlert : CheckCircle2} tone={hasIssues ? 'warn' : 'success'} />
              <div className="flex min-w-0 flex-1 flex-col">
                <DialogPrimitive.Title className={DIALOG_RICH_TITLE_CLASS}>{COPY.title}</DialogPrimitive.Title>
                <DialogPrimitive.Description className={DIALOG_SUBTITLE_CLASS}>
                  <span>{subtitleContext}</span>
                  {result.kind === 'incomplete' ? (
                    <span>{` · ${COPY.incomplete}`}</span>
                  ) : summaryText ? (
                    <>
                      {' · '}
                      <span>{summaryText}</span>
                    </>
                  ) : null}
                </DialogPrimitive.Description>
              </div>
            </div>
            <Tooltip content={closeMeta.tooltip} {...closeTooltip.tooltip} side="bottom">
              <DialogPrimitive.Close asChild>
                <IconButton label={closeMeta.ariaLabel} size="lg">
                  <X aria-hidden="true" className="h-4 w-4" />
                </IconButton>
              </DialogPrimitive.Close>
            </Tooltip>
          </div>

          <div className={`${DIALOG_BODY_CLASS} space-y-4`}>
            {reports.length > 1 ? (
              <div className="space-y-1.5">
                <div className={DIALOG_SECTION_LABEL_CLASS}>{COPY.chooseResult}</div>
                <Select
                  label={COPY.chooseResult}
                  onChange={(value) => {
                    setSelectedResultId(Number(value));
                    setPage(0);
                  }}
                  options={[...reports]
                    .reverse()
                    .map((report) => ({ value: String(report.id), label: COPY.resultOption(report) }))}
                  value={String(result.id)}
                />
              </div>
            ) : null}

            {result.stopReason ? (
              <div className="flex items-start gap-2.5 rounded-floating bg-warn-surface px-3 py-2.5">
                <TriangleAlert aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warn" strokeWidth={2} />
                <p className="min-w-0 flex-1 [overflow-wrap:anywhere] text-[12px] leading-5 text-primary" role="status">
                  {result.stopReason.text}
                </p>
              </div>
            ) : null}

            {result.kind === 'incomplete' ? (
              <div className="flex items-start gap-2.5 rounded-floating bg-warn-surface px-3 py-2.5">
                <TriangleAlert aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warn" strokeWidth={2} />
                <div className="min-w-0 flex-1 space-y-1 text-[12px] leading-5">
                  <p className="font-medium text-primary">{COPY.incompleteBody}</p>
                  {result.failure?.text && result.failure.text !== COPY.incompleteBody ? (
                    <p className="[overflow-wrap:anywhere] text-secondary">{result.failure.text}</p>
                  ) : null}
                </div>
              </div>
            ) : null}

            <DialogStatRow label={COPY.title} stats={stats} />

            {result.upgrade ? (
              <div
                className="rounded-floating bg-control-fill p-3 text-[12px]"
                data-project-import-dialog-upgrade={result.upgrade.phase}
              >
                {result.upgrade.phase === 'available' ? (
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="min-w-0 flex-1 text-primary">{result.upgrade.noticeText}</p>
                    <button
                      className={ACCENT_SECONDARY_BUTTON_CLASS}
                      onClick={(event) => workflow.openUpgrade?.(result.id, event.currentTarget)}
                      type="button"
                    >
                      {result.upgrade.actionLabel}
                    </button>
                    <button
                      className={DIALOG_CANCEL_BUTTON_CLASS}
                      onClick={() => workflow.dismissUpgrade?.(result.id)}
                      type="button"
                    >
                      {UPGRADE_COPY.keepSeparate}
                    </button>
                  </div>
                ) : result.upgrade.phase === 'replacing' ? (
                  <p className="text-secondary" role="status">
                    {result.upgrade.stopping
                      ? UPGRADE_COPY.stoppingProgress(result.upgrade.done, result.upgrade.total)
                      : UPGRADE_COPY.replacingProgress(result.upgrade.done, result.upgrade.total)}
                  </p>
                ) : result.upgrade.phase === 'replaced' ? (
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="min-w-0 flex-1 text-primary">
                        {result.upgrade.summaryText}
                        {result.upgrade.undoError ? ` · ${result.upgrade.undoError}` : ''}
                      </p>
                      {(result.upgrade.retryPairs?.length ?? 0) > 0 ? (
                        <button
                          className={DIALOG_CANCEL_BUTTON_CLASS}
                          disabled={Boolean(workflow.isRetryingUpgrade?.(result.id)) || result.upgrade.undoing}
                          onClick={() => workflow.retryUpgrade?.(result.id)}
                          type="button"
                        >
                          {workflow.isRetryingUpgrade?.(result.id)
                            ? UPGRADE_COPY.retryingAction
                            : UPGRADE_COPY.tryAgainAction}
                        </button>
                      ) : null}
                      {result.upgrade.undoReceipt ? (
                        <>
                          <span className="text-[11px] text-secondary">{UPGRADE_COPY.undoLifetime}</span>
                          <button
                            className={DIALOG_CANCEL_BUTTON_CLASS}
                            disabled={result.upgrade.undoing || Boolean(workflow.isRetryingUpgrade?.(result.id))}
                            onClick={() => workflow.undoUpgrade?.(result.id)}
                            type="button"
                          >
                            {result.upgrade.undoing ? UPGRADE_COPY.undoingAction : UPGRADE_COPY.undoAction}
                          </button>
                        </>
                      ) : null}
                    </div>
                    {result.upgrade.skipped.length > 0 ? (
                      <div className="space-y-1 border-t border-hairline pt-2 text-[11px] text-secondary">
                        <p className="font-medium text-primary">{UPGRADE_COPY.skippedHeading}</p>
                        <ul className="space-y-0.5">
                          {result.upgrade.skipped.map((item) => (
                            <li key={item.existingId}>{UPGRADE_COPY.skippedRow(item.title, item.reason)}</li>
                          ))}
                        </ul>
                      </div>
                    ) : null}
                  </div>
                ) : (
                  <p className="text-secondary">{result.upgrade.summaryText}</p>
                )}
              </div>
            ) : null}

            {rows.length > 0 ? (
              <section aria-label={COPY.attentionHeading} className="space-y-2">
                <h3 className={DIALOG_SECTION_LABEL_CLASS}>{COPY.attentionHeading}</h3>
                <ul className={ROW_CARD_CLASS}>
                  {visibleRows.map((row, index) => (
                    <ImportAttentionRow
                      key={currentPage * PROJECT_IMPORT_RESULT_LIMITS.page + index}
                      row={row}
                    />
                  ))}
                </ul>
                {overflowRows.length > 0 ? (
                  <DialogDetails summary={COPY.moreFiles(overflowRows.length)}>
                    <ul aria-label={`${COPY.attentionHeading}, more`} className={ROW_CARD_CLASS}>
                      {overflowRows.map((row, index) => (
                        <ImportAttentionRow
                          key={
                            currentPage * PROJECT_IMPORT_RESULT_LIMITS.page +
                            DIALOG_CHECKLIST_VISIBLE_ROWS +
                            index
                          }
                          row={row}
                        />
                      ))}
                    </ul>
                  </DialogDetails>
                ) : null}
                {pages > 1 ? (
                  <nav aria-label={COPY.pagination} className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
                    <button
                      className={DIALOG_CANCEL_BUTTON_CLASS}
                      disabled={currentPage === 0}
                      onClick={() => setPage((current) => Math.max(0, current - 1))}
                      type="button"
                    >
                      {COPY.previous}
                    </button>
                    <span aria-live="polite" className="tabular-nums text-secondary" role="status">
                      {COPY.page(currentPage + 1, pages)}
                    </span>
                    <button
                      className={DIALOG_CANCEL_BUTTON_CLASS}
                      disabled={currentPage + 1 >= pages}
                      onClick={() => setPage((current) => Math.min(pages - 1, current + 1))}
                      type="button"
                    >
                      {COPY.next}
                    </button>
                  </nav>
                ) : null}
              </section>
            ) : null}

            <DialogDetails summary={COPY.details}>
              <div className="space-y-2 rounded-floating bg-control-fill px-3 py-2.5 text-[12px] leading-5 text-secondary">
                {result.kind === 'incomplete' ? null : <p>{COPY.evidence}</p>}
                <p>{COPY.scope}</p>
                {result.scanLimitReached ? (
                  <p className="rounded bg-warn-surface px-2.5 py-2 text-primary">
                    {folderScanLimitNotice('ingest', PROJECT_FOLDER_SCAN_MAX_FILES)}
                  </p>
                ) : null}
                <p>{COPY.recovery}</p>
                {result.truncatedFields > 0 ? <p>{COPY.truncated(result.truncatedFields)}</p> : null}
                {result.omittedSkipped + result.omittedUnattempted > 0 ? (
                  <p>{COPY.omitted(result.omittedSkipped, result.omittedUnattempted)}</p>
                ) : null}
                {rows.length === 0 && result.kind === 'returned' ? <p>{COPY.noRows}</p> : null}
              </div>
            </DialogDetails>
          </div>

          <div className={DIALOG_PINNED_FOOTER_CLASS}>
            <button
              className={`${DIALOG_CANCEL_BUTTON_CLASS} mr-auto`}
              onClick={() => workflow.dismiss(result.id)}
              type="button"
            >
              {COPY.dismiss}
            </button>
            <button
              className={DIALOG_SUBMIT_BUTTON_CLASS}
              onClick={() => workflow.close(review)}
              ref={doneButton}
              type="button"
            >
              {COPY.done}
            </button>
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
