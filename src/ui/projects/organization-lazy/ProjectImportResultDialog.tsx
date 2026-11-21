import { useRef, useState } from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { DIALOG_BODY_CLASS, DIALOG_HEADER_CLASS, DIALOG_TITLE_CLASS, DIALOG_PINNED_FOOTER_CLASS,
  DIALOG_CANCEL_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS, dialogSurfaceClass } from '@/ui/primitives/dialogLayout';
import { PROJECT_IMPORT_UPGRADE_COPY as UPGRADE_COPY } from '@/lib/library/organization-lazy/projectImportUpgradeCopy';
import { PROJECT_IMPORT_RESULT_COPY as COPY } from '@/ui/projects/projectImportResultCopy';
import { PROJECT_FOLDER_SCAN_MAX_FILES, folderScanLimitNotice } from '@/ui/projects/folderScanCopy';
import { PROJECT_IMPORT_RESULT_LIMITS, type ProjectImportResult } from '@/ui/projects/projectImportResultModel';
import type { ProjectImportResultReview, ProjectImportResults } from '@/ui/projects/useProjectImportResults';

export interface ProjectImportResultDialogProps {
  result: ProjectImportResult;
  reports?: readonly ProjectImportResult[];
  review: ProjectImportResultReview;
  workflow: Pick<ProjectImportResults, 'close' | 'dismiss' | 'restoreFocus' | 'openUpgrade' | 'dismissUpgrade' | 'startUpgrade' | 'stopUpgrade' | 'completeUpgrade' | 'retryUpgrade' | 'isRetryingUpgrade' | 'undoUpgrade'>;
}
/** The private Radix focus return is visit-gated; it cannot restore into a departed Hub. */
export function ProjectImportResultDialog({ result: initialResult, reports = [initialResult], review, workflow }: ProjectImportResultDialogProps) {
  const [selectedResultId, setSelectedResultId] = useState(initialResult.id);
  const result = reports.find(report => report.id === selectedResultId) ?? initialResult;
  const [page, setPage] = useState(0);
  const closeButton = useRef<HTMLButtonElement>(null);
  const pages = Math.max(1, Math.ceil(result.rows.length / PROJECT_IMPORT_RESULT_LIMITS.page));
  const rows = result.rows.slice(page * PROJECT_IMPORT_RESULT_LIMITS.page, (page + 1) * PROJECT_IMPORT_RESULT_LIMITS.page);
  const totals: readonly { label: string; value: number | null }[] = [
    { label: COPY.resolved, value: result.resolvedTotal }, { label: COPY.added, value: result.reportedAdded },
    { label: COPY.skipped, value: result.skipped }, { label: COPY.tail, value: result.unattempted },
  ];
  return <DialogPrimitive.Root open onOpenChange={open => { if (!open) workflow.close(review); }}>
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/55" />
      <DialogPrimitive.Content data-project-import-result-dialog data-gimpshop-focus-layer="true"
        className={dialogSurfaceClass({ widthClass: 'w-[min(720px,calc(100vw-24px))]' })}
        onOpenAutoFocus={event => { event.preventDefault(); closeButton.current?.focus(); }}
        onCloseAutoFocus={event => { event.preventDefault(); workflow.restoreFocus(review); }}
        onEscapeKeyDown={event => { if (event.isComposing || event.keyCode === 229) event.preventDefault(); }}>
        <div className={DIALOG_HEADER_CLASS}><DialogPrimitive.Title className={DIALOG_TITLE_CLASS}>{COPY.title}</DialogPrimitive.Title></div>
        <div className={DIALOG_BODY_CLASS}>
          <DialogPrimitive.Description className="text-[12px] leading-5 text-secondary">{COPY.description}</DialogPrimitive.Description>
          {reports.length > 1 ? <label className="mt-3 grid gap-1 text-[12px] text-secondary">
            {COPY.chooseResult}
            <select className="focus-ring min-h-8 rounded border border-border bg-input px-2 text-primary" value={result.id}
              onChange={event => { setSelectedResultId(Number(event.currentTarget.value)); setPage(0); }}>
              {[...reports].reverse().map(report => <option key={report.id} value={report.id}>{COPY.resultOption(report)}</option>)}
            </select>
          </label> : null}
          <p className="mt-3 [overflow-wrap:anywhere] text-[13px] text-primary">{COPY.notice(result)}</p>
          {result.stopReason ? <p className="mt-2 rounded border border-warn-border bg-warn-surface p-2 [overflow-wrap:anywhere] text-[13px] text-primary">{result.stopReason.text}</p> : null}
          <dl className="mt-3 grid grid-cols-2 gap-3 text-[12px] sm:grid-cols-4">
            {totals.map(({ label, value }) =>
              <div key={label}><dt className="text-secondary">{label}</dt><dd className="numeric text-primary">{COPY.count(value)}</dd></div>)}
          </dl>
          {COPY.summary(result) ? <p className="mt-3 text-[13px] text-primary">{COPY.summary(result)}</p> : null}
          {result.stopReason ? <p className="mt-3 text-[13px] text-primary" role="status">{result.stopReason.text}</p> : null}
          {result.upgrade ? <div data-project-import-dialog-upgrade={result.upgrade.phase} className="mt-3 rounded border border-border bg-panel-raised p-3 text-[12px]">
            {result.upgrade.phase === 'available' ? <div className="flex flex-wrap items-center gap-2">
              <p className="min-w-0 flex-1 text-primary">{result.upgrade.noticeText}</p>
              <button type="button" className={DIALOG_SUBMIT_BUTTON_CLASS}
                onClick={event => workflow.openUpgrade?.(result.id, event.currentTarget)}>{result.upgrade.actionLabel}</button>
              <button type="button" className={DIALOG_CANCEL_BUTTON_CLASS}
                onClick={() => workflow.dismissUpgrade?.(result.id)}>{UPGRADE_COPY.keepSeparate}</button>
            </div> : result.upgrade.phase === 'replacing' ? <p className="text-secondary" role="status">
              {result.upgrade.stopping
                ? UPGRADE_COPY.stoppingProgress(result.upgrade.done, result.upgrade.total)
                : UPGRADE_COPY.replacingProgress(result.upgrade.done, result.upgrade.total)}
            </p> : result.upgrade.phase === 'replaced' ? <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <p className="min-w-0 flex-1 text-primary">{result.upgrade.summaryText}{result.upgrade.undoError ? ` · ${result.upgrade.undoError}` : ''}</p>
                {(result.upgrade.retryPairs?.length ?? 0) > 0 ? <button type="button" disabled={Boolean(workflow.isRetryingUpgrade?.(result.id)) || result.upgrade.undoing} className={DIALOG_CANCEL_BUTTON_CLASS}
                  onClick={() => workflow.retryUpgrade?.(result.id)}>{workflow.isRetryingUpgrade?.(result.id) ? UPGRADE_COPY.retryingAction : UPGRADE_COPY.tryAgainAction}</button> : null}
                {result.upgrade.undoReceipt ? <>
                  <span className="text-[11px] text-secondary">{UPGRADE_COPY.undoLifetime}</span>
                  <button type="button" disabled={result.upgrade.undoing || Boolean(workflow.isRetryingUpgrade?.(result.id))} className={DIALOG_CANCEL_BUTTON_CLASS}
                    onClick={() => workflow.undoUpgrade?.(result.id)}>{result.upgrade.undoing ? UPGRADE_COPY.undoingAction : UPGRADE_COPY.undoAction}</button>
                </> : null}
              </div>
              {result.upgrade.skipped.length > 0 ? <div className="space-y-1 border-t border-border pt-2 text-[11px] text-secondary">
                <p className="font-medium text-primary">{UPGRADE_COPY.skippedHeading}</p>
                <ul className="space-y-0.5">{result.upgrade.skipped.map(item =>
                  <li key={item.existingId}>{UPGRADE_COPY.skippedRow(item.title, item.reason)}</li>)}</ul>
              </div> : null}
            </div> : <p className="text-secondary">{result.upgrade.summaryText}</p>}
          </div> : null}
          <details className="mt-3 text-[12px] text-secondary"><summary className="focus-ring cursor-pointer">{COPY.details}</summary>
          <div className="mt-3 space-y-2 text-[12px] leading-5 text-secondary">
            {result.kind === 'incomplete' ? <><p className="text-primary">{COPY.incompleteBody}</p><p className="[overflow-wrap:anywhere]">{result.failure?.text}</p></> : <p>{COPY.evidence}</p>}
            <p>{COPY.scope}</p>
            {result.scanLimitReached ? <p className="rounded border border-warn-border bg-warn-surface p-2 text-primary">{folderScanLimitNotice('ingest', PROJECT_FOLDER_SCAN_MAX_FILES)}</p> : null}
            <p>{COPY.recovery}</p>
            {result.truncatedFields > 0 ? <p>{COPY.truncated(result.truncatedFields)}</p> : null}
            {result.omittedSkipped + result.omittedUnattempted > 0 ? <p>{COPY.omitted(result.omittedSkipped, result.omittedUnattempted)}</p> : null}
          </div>
          {rows.length ? <div className="mt-3 overflow-x-auto"><table className="w-full table-fixed text-left text-[12px]">
            <thead className="text-secondary"><tr><th className="w-2/5 px-2 py-2">{COPY.filename}</th><th className="w-1/5 px-2 py-2">{COPY.outcome}</th><th className="px-2 py-2">{COPY.reason}</th></tr></thead>
            <tbody>{rows.map((row, index) => <tr key={page * PROJECT_IMPORT_RESULT_LIMITS.page + index} className="border-t border-border align-top text-primary">
              <td className="px-2 py-2 [overflow-wrap:anywhere]">{row.name.text}</td>
              <td className="px-2 py-2 [overflow-wrap:anywhere]">{row.kind === 'skipped' ? COPY.skipRow : COPY.tailRow}</td>
              <td className="px-2 py-2 [overflow-wrap:anywhere] text-secondary">{row.reason?.text ?? COPY.noReason}</td>
            </tr>)}</tbody>
          </table></div> : result.kind === 'returned' ? <p className="mt-3 text-[12px] text-secondary">{COPY.noRows}</p> : null}
          {pages > 1 ? <nav aria-label={COPY.pagination} className="mt-3 flex flex-wrap items-center gap-2 text-[12px]">
            <button type="button" disabled={page === 0} className={DIALOG_CANCEL_BUTTON_CLASS} onClick={() => setPage(current => current - 1)}>{COPY.previous}</button>
            <span role="status" aria-live="polite" className="text-secondary">{COPY.page(page + 1, pages)}</span>
            <button type="button" disabled={page + 1 >= pages} className={DIALOG_CANCEL_BUTTON_CLASS} onClick={() => setPage(current => current + 1)}>{COPY.next}</button>
          </nav> : null}
          </details>
        </div>
          <div className={DIALOG_PINNED_FOOTER_CLASS}>
            <button type="button" className={DIALOG_CANCEL_BUTTON_CLASS} onClick={() => workflow.dismiss(result.id)}>{COPY.dismiss}</button>
            <button ref={closeButton} type="button" className={DIALOG_CANCEL_BUTTON_CLASS} onClick={() => workflow.close(review)}>{COPY.close}</button>
          </div>
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  </DialogPrimitive.Root>;
}
