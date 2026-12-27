import type { ButtonHTMLAttributes, MouseEvent } from 'react';

import { openDocumentTabs } from '@/lib/document/documentTabLabels';
import { countText, shortenName } from '@/lib/shell/copyFormat';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { peekPublishedCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { Tooltip } from '@/ui/primitives';
import { DIALOG_ACTION_HEIGHT_CLASS } from '@/ui/primitives/dialogLayout';

import type { ExportFileDescriptor } from './exportFormatSetModel';
import { exportRunSettings, type rememberExportRun } from './lastExportFiles';

export interface ExportOpenPhotosButtonProps {
  asSetHere: Omit<Parameters<typeof rememberExportRun>[3], 'repeated' | 'withSizes'>;
  disabledReason: string | null;
  /** Holds back a press that would lose a size still being typed. */
  guard: { readonly press: ButtonHTMLAttributes<HTMLButtonElement>; readonly admit: (event: MouseEvent<HTMLButtonElement>) => boolean };
  onClose: () => void;
  quality: number;
  /** The photo the dialog shows, while it is still the one that is open. */
  source: () => { readonly summary: { readonly documentId: string | null; readonly documentName: string }; readonly expectation: { readonly replacementEpoch: number } } | null;
  targets: readonly ExportFileDescriptor[];
}

function openPhotosTooltip(titles: readonly string[]): string {
  const shown = titles.slice(0, 3).map((title) => shortenName(title, 28)).join(', ');
  const rest = titles.length - 3;
  return rest > 0 ? `${shown} and ${countText(rest)} more` : shown;
}

/**
 * Beside Export when two or more photos are open (and the one in front has no other size open):
 * one press closes the window and exports every open photo with these settings.
 */
export function ExportOpenPhotosButton({ asSetHere, disabledReason, guard, onClose, quality, source, targets }: ExportOpenPhotosButtonProps) {
  const tabs = useDocumentTabsStore((state) => state.tabs);
  const activeTabId = useDocumentTabsStore((state) => state.activeTabId);
  const document = useEditorStore((state) => state.document);
  const first = targets[0];
  if (!first) return null;
  const titles = openDocumentTabs(tabs, activeTabId, document).map(({ title }) => title);
  if (titles.length < 2) return null;

  const label = `Export All ${countText(titles.length)} Photos`;
  const send = (event: MouseEvent<HTMLButtonElement>) => {
    const shown = !disabledReason && guard.admit(event) ? source() : null;
    if (!shown) return;
    const { expectation, summary } = shown;
    const preset = exportRunSettings({
      quality, scope: 'document', targets: [...targets],
      files: targets.map(({ fileName }) => ({ status: 'not-requested', fileName, decision: null, hadUnconfirmedRequest: false })),
    }, summary.documentName, asSetHere);
    const frontTabId = useDocumentTabsStore.getState().activeTabId;
    if (!preset || !frontTabId) return;
    const authored = targets.find((target) => target.metadata)?.metadata;
    const request = {
      frontTabId,
      frontDocumentId: summary.documentId,
      frontReplacementEpoch: expectation.replacementEpoch,
      preset,
      ...(authored ? { authored } : {}),
    };
    onClose();
    void import('@/ui/canvas/another-size-lazy/exportSizes')
      .then(({ exportOpenPhotos }) => exportOpenPhotos(request))
      .catch(() => {
        peekPublishedCanvasActions()?.showToast('Could not start exporting all photos. Try again.', 'error');
      });
  };

  return (
    <Tooltip content={disabledReason ?? openPhotosTooltip(titles)} side="top">
      <button
        aria-label={disabledReason ? `${label} — ${disabledReason}` : undefined}
        className={`btn btn-quiet focus-ring mo-press ${DIALOG_ACTION_HEIGHT_CLASS} whitespace-nowrap rounded bg-button-fill px-3 text-[12px] font-medium text-primary hover:bg-button-fill-hover aria-disabled:cursor-not-allowed aria-disabled:opacity-dim`}
        aria-disabled={disabledReason !== null || undefined}
        {...guard.press}
        onClick={send}
        type="button"
      >
        {label}
      </button>
    </Tooltip>
  );
}
