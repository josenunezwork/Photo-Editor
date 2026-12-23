import { useState } from 'react';
import { X } from 'lucide-react';
import { savesGoStraightToDownloads } from '@/ui/canvas/hooks/projectSaveCopy';
import { Tooltip } from '@/ui/primitives/Tooltip';
import { ICON_GHOST, SECONDARY } from './projectButtonStyles';
import { PROJECT_ARCHIVE_RECEIPT_COPY as COPY, projectArchiveByteCount, projectArchiveReceiptSummary, projectArchiveRequestCopy } from './projectArchiveReceiptCopy';
import type { ProjectArchiveReceipt } from './projectArchiveReceiptModel';

export function ProjectArchiveReceiptNotice({ receipt, busy, onView }: {
  receipt: ProjectArchiveReceipt; busy: boolean; onView: (opener: HTMLButtonElement) => void;
}) {
  const [closed, setClosed] = useState<ProjectArchiveReceipt | null>(null);
  if (closed === receipt) return null;
  // The page's own saved line already says how many photos went out, so this adds only what that line does not.
  const sent = receipt.requestStatus === 'requested' && receipt.includedCount > 0;
  const news = [
    sent && receipt.excludedCount === 0 ? null : projectArchiveReceiptSummary(receipt),
    sent && savesGoStraightToDownloads() ? null : projectArchiveRequestCopy(receipt.requestStatus),
  ].filter(Boolean).join(' ');
  return <section className="mt-3 flex items-center gap-3 rounded-floating bg-panel-raised px-3 py-2 text-[12px] text-primary"
    aria-label={COPY.title} data-project-archive-receipt="true">
    <div className="min-w-0 flex-1">
      <p className="break-words">{receipt.filename} · {projectArchiveByteCount(receipt.byteCount)}</p>
      <p className="break-words text-secondary" role="status">{news}</p>
    </div>
    <button className={SECONDARY}
      aria-disabled={busy} onClick={event => { if (!busy) onView(event.currentTarget); }} type="button">{COPY.view}</button>
    <Tooltip content={COPY.close} side="bottom"><button aria-label={COPY.close} className={ICON_GHOST} onClick={() => {
      setClosed(receipt);
      document.querySelector<HTMLElement>('[data-project-photo-target]')?.focus({ preventScroll: true });
    }} type="button"><X aria-hidden="true" className="h-3.5 w-3.5" /></button></Tooltip>
  </section>;
}
