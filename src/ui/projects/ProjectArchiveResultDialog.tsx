import { useRef } from 'react';

import { Dialog } from '@/ui/primitives';
import { DIALOG_FOOTER_CLASS } from '@/ui/primitives/dialogLayout';

import { archiveCountLabel, archiveResultSummary, type ArchiveResultItem } from './projectArchiveResultModel';

interface ProjectArchiveResultDialogProps {
  actionLabel: string;
  excluded: ArchiveResultItem[];
  included?: ArchiveResultItem[];
  includedCount: number;
  onAction: () => void;
  onOpenChange: (open: boolean) => void;
  open: boolean;
  title: string;
}

/** Accessible, bounded detail surface for an incomplete archive transfer. */
export function ProjectArchiveResultDialog({
  actionLabel,
  excluded,
  included = [],
  includedCount,
  onAction,
  onOpenChange,
  open,
  title,
}: ProjectArchiveResultDialogProps) {
  const cancelRef = useRef<HTMLButtonElement>(null);
  const summary = archiveResultSummary(includedCount, excluded);
  const isEmpty = summary.kind === 'empty';

  return (
    <Dialog
      description={
        isEmpty
          ? 'No documents could be included in this archive. Re-grant access to the original files, add a saved snapshot, or download the cloud source, then try again.'
          : `This archive includes ${archiveCountLabel(includedCount, 'document')} and excludes ${archiveCountLabel(excluded.length, 'document')}.`
      }
      descriptionClassName="rounded border border-border bg-input px-3 py-2 text-[12px] leading-5 text-secondary"
      initialFocusRef={cancelRef}
      onOpenChange={onOpenChange}
      open={open}
      role="alertdialog"
      showCloseButton={false}
      surfaceWidthClass="w-[min(32rem,calc(100vw-2rem))]"
      title={title}
    >
      {included.length > 0 ? (
        <section className="mt-3" aria-label="Added documents">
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
      {excluded.length > 0 ? (
        <section className="mt-3" aria-label="Excluded documents">
          <p className="mb-1 text-[11px] font-medium uppercase tracking-wide text-muted">Skipped</p>
          <ul className="max-h-40 space-y-1.5 overflow-y-auto rounded border border-border bg-panel p-2">
          {excluded.map((item, index) => (
            <li className="rounded bg-input px-2.5 py-2 text-[12px] leading-4" key={`${item.title}-${item.reason}-${index.toString()}`}>
              <p className="truncate font-medium text-primary">{item.title}</p>
              <p className="mt-0.5 text-secondary">{item.reason}</p>
            </li>
          ))}
          </ul>
        </section>
      ) : null}
      <div className={DIALOG_FOOTER_CLASS + ' mt-4'}>
        <button
          className="focus-ring h-8 rounded border border-border bg-input px-3 text-[12px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
          onClick={() => onOpenChange(false)}
          ref={cancelRef}
          type="button"
        >
          {isEmpty ? 'Close' : 'Cancel'}
        </button>
        {!isEmpty ? (
          <button
            className="focus-ring h-8 rounded border border-action-border bg-action ring-1 ring-inset ring-action-border px-3 text-[12px] font-medium text-white transition-colors duration-150 ease-pro hover:bg-action-hover"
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
