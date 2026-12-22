import { SECONDARY } from './projectButtonStyles';
import { PROJECT_ARCHIVE_RECEIPT_COPY as COPY, projectArchiveByteCount, projectArchiveReceiptSummary, projectArchiveRequestCopy } from './projectArchiveReceiptCopy';
import type { ProjectArchiveReceipt } from './projectArchiveReceiptModel';

export function ProjectArchiveReceiptNotice({ receipt, busy, onView }: {
  receipt: ProjectArchiveReceipt; busy: boolean; onView: (opener: HTMLButtonElement) => void;
}) {
  return <section className="mt-3 rounded-floating bg-panel-raised px-3 py-2 text-[12px] text-primary"
    aria-label={COPY.title} data-project-archive-receipt="true">
    <p className="break-words" role="status">{projectArchiveReceiptSummary(receipt)} {projectArchiveRequestCopy(receipt.requestStatus)}</p>
    <p className="mt-1 break-words text-secondary">{receipt.filename} · {projectArchiveByteCount(receipt.byteCount)}</p>
    <button className={`${SECONDARY} mt-2`}
      aria-disabled={busy} onClick={event => { if (!busy) onView(event.currentTarget); }} type="button">{COPY.view}</button>
  </section>;
}
