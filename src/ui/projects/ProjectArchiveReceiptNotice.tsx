import { PROJECT_ARCHIVE_RECEIPT_COPY as COPY, projectArchiveByteCount, projectArchiveReceiptSummary, projectArchiveRequestCopy } from './projectArchiveReceiptCopy';
import type { ProjectArchiveReceipt } from './projectArchiveReceiptModel';

export function ProjectArchiveReceiptNotice({ receipt, busy, onView }: {
  receipt: ProjectArchiveReceipt; busy: boolean; onView: (opener: HTMLButtonElement) => void;
}) {
  return <section className="mt-3 rounded border border-border bg-panel px-3 py-2 text-[12px] text-primary"
    aria-label={COPY.title} data-project-archive-receipt="true">
    <p className="break-words" role="status">{projectArchiveReceiptSummary(receipt)} {projectArchiveRequestCopy(receipt.requestStatus)}</p>
    <p className="mt-1 break-words text-secondary">{receipt.filename} · {projectArchiveByteCount(receipt.byteCount)}</p>
    <button className="btn btn-quiet focus-ring mo-press mt-2 min-h-8 rounded border border-transparent bg-button-fill px-3 font-medium text-primary hover:bg-button-fill-hover"
      aria-disabled={busy} onClick={event => { if (!busy) onView(event.currentTarget); }} type="button">{COPY.view}</button>
  </section>;
}
