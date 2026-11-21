import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_FOOTER_CLASS } from '@/ui/primitives/dialogLayout';
import { PROJECT_ARCHIVE_RECEIPT_COPY as COPY, projectArchiveByteCount, projectArchiveSourceCounts, projectArchiveRowSize, projectArchiveExcludedReason } from '@/ui/projects/projectArchiveReceiptCopy';
import type { ProjectArchiveReceipt } from '@/ui/projects/projectArchiveReceiptModel';

export interface ProjectArchiveReceiptDialogProps {
  receipt: ProjectArchiveReceipt;
  recoveryAvailable: boolean;
  exportAvailable: boolean;
  onClose: () => void;
  onRecover: (opener: HTMLButtonElement) => void;
  onExport: (opener: HTMLButtonElement) => void;
}

/** Optional body in Project Detail's stable Dialog host; loading never replaces the focus host. */
export function ProjectArchiveReceiptDialog({ receipt, recoveryAvailable, exportAvailable, onClose, onRecover, onExport }: ProjectArchiveReceiptDialogProps) {
  return <>
    <dl className="mt-3 space-y-2 text-[12px]">
      <div><dt className="text-secondary">{COPY.name}</dt><dd className="break-words text-primary">{receipt.projectName ?? COPY.unavailableName}</dd></div>
      <div><dt className="text-secondary">{COPY.filename}</dt><dd className="break-words text-primary">{receipt.filename}</dd></div>
      <div><dt className="text-secondary">{COPY.bytes}</dt><dd className="text-primary">{projectArchiveByteCount(receipt.byteCount)}</dd></div>
      <div><dt className="text-secondary">{COPY.sourceTypes}</dt><dd className="text-primary">{projectArchiveSourceCounts(receipt)}</dd></div>
    </dl>
    {!receipt.detailsAvailable ? <p className="mt-3 rounded border border-warn-border bg-warn-surface p-3 text-[12px] text-primary">{COPY.unavailableDetails}</p> : null}
    {(['included', 'excluded'] as const).map(kind => {
      const rows = receipt.rows.filter(row => row.kind === kind);
      return rows.length ? <section key={kind} className="mt-3" aria-label={kind === 'included' ? COPY.included : COPY.excluded}>
        <h3 className="mb-1 text-[12px] font-medium text-primary">{kind === 'included' ? COPY.included : COPY.excluded}</h3>
        <ul className="max-h-40 space-y-2 overflow-y-auto rounded border border-border bg-input p-2 text-[12px]">
          {rows.map((row, index) => <li key={index} className="break-words text-primary">
            <p className="font-medium">{row.title}</p>
            {row.kind === 'included' ? <>
              <p className="text-secondary">{row.sourceKind === 'snapshot' ? COPY.snapshot : COPY.original} · {projectArchiveRowSize(row.width, row.height)}</p>
              <p className="text-secondary">{COPY.identity}: {row.id}</p>
            </> : <p className="text-secondary">{projectArchiveExcludedReason(row.reason)}</p>}
          </li>)}
        </ul>
      </section> : null;
    })}
    <p className="mt-3 text-[12px] leading-5 text-secondary">{COPY.scope}</p>
    <p className="mt-2 text-[12px] leading-5 text-secondary">{COPY.detached}</p>
    {!recoveryAvailable ? <p className="mt-2 text-[12px] leading-5 text-secondary">{COPY.recoveryUnavailable}</p> : null}
    <div className={DIALOG_FOOTER_CLASS + ' mt-4 flex-wrap'}>
      <button className={DIALOG_CANCEL_BUTTON_CLASS} onClick={onClose} type="button">{COPY.close}</button>
      <button className={DIALOG_CANCEL_BUTTON_CLASS + ' aria-disabled:opacity-40'} aria-disabled={!recoveryAvailable}
        onClick={event => { if (recoveryAvailable) onRecover(event.currentTarget); }} type="button">{COPY.recover}</button>
      <button className={DIALOG_CANCEL_BUTTON_CLASS + ' aria-disabled:opacity-40'} aria-disabled={!exportAvailable}
        onClick={event => { if (exportAvailable) onExport(event.currentTarget); }} type="button">{COPY.exportAgain}</button>
    </div>
  </>;
}
