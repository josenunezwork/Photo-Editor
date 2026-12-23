import { History } from 'lucide-react';
import { useRef } from 'react';
import { MAX_DOCUMENT_VERSIONS } from '@/lib/library/libraryDb';
import { Dialog } from '@/ui/primitives';
import {
  DIALOG_ACTION_HEIGHT_CLASS,
  DIALOG_CANCEL_BUTTON_CLASS,
  DIALOG_FOOTER_CLASS,
  DIALOG_SUBMIT_BUTTON_CLASS,
} from '@/ui/primitives/dialogLayout';
import { DialogStatRow } from '@/ui/primitives/dialogParts';
import { DialogPreviewStrip } from '@/ui/primitives/dialogChoiceParts';
import { PROJECT_VERSION_SAVE_COPY as COPY } from './projectVersionSaveCopy';

export interface ProjectVersionEvictionSummary {
  readonly id: string;
  readonly description: string;
  readonly bytesLabel: string;
  /** The version that would be removed; shown when the caller has one. */
  readonly thumbnailSrc?: string;
}

interface ProjectVersionEvictionDialogProps {
  open: boolean;
  evicting: ProjectVersionEvictionSummary | null;
  onCancel: () => void;
  onKeepForeverAndSave: () => void;
  onReplaceOldestAndSave: () => void;
}

/**
 * Explicit consent boundary before any Save Version removes an older unpinned
 * version. Pinned (“keep forever”) versions are never eligible for eviction.
 */
export function ProjectVersionEvictionDialog({
  open,
  evicting,
  onCancel,
  onKeepForeverAndSave,
  onReplaceOldestAndSave,
}: ProjectVersionEvictionDialogProps) {
  const keepButtonRef = useRef<HTMLButtonElement>(null);

  if (!open || !evicting) {
    return null;
  }

  return (
    <Dialog
      description={COPY.evictionBody(evicting.description, evicting.bytesLabel, MAX_DOCUMENT_VERSIONS)}
      descriptionClassName="text-[12px] leading-5 text-secondary"
      icon={History}
      initialFocusRef={keepButtonRef}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onCancel();
      }}
      open={open}
      role="alertdialog"
      surfaceWidthClass="w-[min(480px,calc(100vw-24px))]"
      title={COPY.evictionTitle}
      tone="warn"
    >
      <div className="mt-3 space-y-3">
        {evicting.thumbnailSrc ? <DialogPreviewStrip images={[{ alt: '', src: evicting.thumbnailSrc }]} label="Version that would be removed" /> : null}
        <DialogStatRow
          label="Version limit"
          stats={[
            { label: 'Versions kept', value: MAX_DOCUMENT_VERSIONS.toString() },
            { label: 'Removed on save', value: evicting.bytesLabel },
          ]}
        />
      </div>
      <div className={DIALOG_FOOTER_CLASS + ' mt-4 flex-wrap'}>
        <button
          className={DIALOG_CANCEL_BUTTON_CLASS}
          onClick={onCancel}
          type="button"
        >
          {COPY.evictionCancel}
        </button>
        <button
          className={
            `focus-ring-danger ${DIALOG_ACTION_HEIGHT_CLASS} rounded border border-danger bg-danger-action px-3 text-[12px] font-medium text-white ring-1 ring-inset ring-danger transition-colors duration-150 ease-pro hover:bg-danger-action-hover`
          }
          onClick={onReplaceOldestAndSave}
          type="button"
        >
          {COPY.evictionReplaceOldest}
        </button>
        <button
          className={DIALOG_SUBMIT_BUTTON_CLASS}
          onClick={onKeepForeverAndSave}
          ref={keepButtonRef}
          type="button"
        >
          {COPY.evictionKeepForever}
        </button>
      </div>
    </Dialog>
  );
}
