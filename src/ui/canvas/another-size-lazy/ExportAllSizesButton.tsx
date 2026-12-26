import type { ButtonHTMLAttributes, MouseEvent } from 'react';

import { canonicalExportFileName } from '@/lib/export/exportFormats';
import { lastExportOf } from '@/lib/export/quickPresets';
import { formatBeside } from '@/lib/export/sizeExports';
import { useSizeNews } from '@/lib/shell/anotherSizeState';
import type { ExportFileDescriptor } from '@/ui/dialogs/exportFormatSetModel';
import type { rememberExportRun } from '@/ui/dialogs/lastExportFiles';
import { Tooltip } from '@/ui/primitives';
import { DIALOG_ACTION_HEIGHT_CLASS } from '@/ui/primitives/dialogLayout';

import { EXPORT_SIZES_COPY as COPY } from './copy';
import { exportSizes } from './exportSizes';

/**
 * Beside Export, while sizes of the picture are open: one press sends them all, this one as it is set here and each other
 * the way it last went out. The run says over the photo how it goes.
 */
export function ExportAllSizesButton({ asSetHere, disabledReason, guard, onClose, quality, remember, source, targets }: {
  asSetHere: Omit<Parameters<typeof rememberExportRun>[3], 'repeated' | 'withSizes'>;
  disabledReason: string | null;
  /** Holds back a press that would lose a size still being typed. */
  guard: { readonly press: ButtonHTMLAttributes<HTMLButtonElement>; readonly admit: (event: MouseEvent<HTMLButtonElement>) => boolean };
  onClose: () => void;
  quality: number;
  remember: typeof rememberExportRun;
  /** The picture the dialog shows, while it is still the one that is open. */
  source: () => { readonly summary: { readonly documentId: string | null; readonly documentName: string }; readonly expectation: { readonly replacementEpoch: number } } | null;
  targets: readonly ExportFileDescriptor[];
}) {
  const { behind, open } = useSizeNews(), first = targets[0];
  if (open.length < 2 || !first) return null;
  const nameOf = ({ documentId, isOpen, name, offered }: (typeof open)[number]): string => {
    if (isOpen) return targets.map(({ fileName }) => fileName).join(', ');
    const own = lastExportOf(documentId);
    return canonicalExportFileName(own?.sourceName === name && own.fileName ? own.fileName : name, own?.format ?? formatBeside(first.format, offered));
  };
  const label = behind.size > 0 ? COPY.updateFirst(open.length) : COPY.all(open.length);
  const send = (event: MouseEvent<HTMLButtonElement>) => {
    const shown = !disabledReason && guard.admit(event) ? source() : null;
    if (!shown) return;
    const { expectation, summary } = shown;
    remember({
      completed: 0, documentId: summary.documentId, quality, scope: 'document', targets: [...targets],
      files: targets.map(({ fileName }) => ({ status: 'not-requested', fileName, decision: null, hadUnconfirmedRequest: false })),
    }, summary.documentName, expectation.replacementEpoch, { ...asSetHere, withSizes: true });
    onClose();
    void exportSizes(behind.size > 0 ? 'update' : 'ask');
  };
  return (
    <Tooltip content={disabledReason ?? open.map(nameOf).join(', ')} side="top">
      <button
        aria-label={disabledReason ? `${label} — ${disabledReason}` : undefined}
        className={`btn btn-quiet focus-ring mo-press ${DIALOG_ACTION_HEIGHT_CLASS} rounded bg-button-fill px-3 text-[12px] font-medium text-primary hover:bg-button-fill-hover aria-disabled:cursor-not-allowed aria-disabled:opacity-dim`}
        aria-disabled={disabledReason !== null || undefined} {...guard.press} onClick={send} type="button"
      >
        {label}
      </button>
    </Tooltip>
  );
}
