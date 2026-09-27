import { ClipboardList, FileDown } from 'lucide-react';

import { editorHandoffFallbackMeta } from '@/lib/shell/editorHandoff';
import { Dialog } from '@/ui/primitives';
import { DIALOG_ACTION_HEIGHT_CLASS, DIALOG_CANCEL_BUTTON_CLASS, DIALOG_SPLIT_FOOTER_CLASS } from '@/ui/primitives/dialogLayout';

export function EditorHandoffFallbackDialog({
  onCopyAgain,
  onDownload,
  onOpenChange,
  open,
  text,
}: {
  onCopyAgain: () => void;
  onDownload: () => void;
  onOpenChange: (open: boolean) => void;
  open: boolean;
  text: string;
}) {
  const meta = editorHandoffFallbackMeta(text);

  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="Editor Handoff Pack">
      <div className="grid gap-3">
        <p className="text-[12px] leading-5 text-secondary">{meta.description}</p>
        <textarea
          aria-label="Editor handoff pack text"
          className="focus-ring h-72 w-full resize-none rounded border border-border bg-input p-2 font-mono text-[11px] leading-4 text-secondary"
          onFocus={(event) => event.currentTarget.select()}
          readOnly
          spellCheck={false}
          value={text}
        />
      </div>
      <div className={DIALOG_SPLIT_FOOTER_CLASS + ' flex-col items-stretch sm:flex-row sm:items-center'}>
        <span className="numeric self-start text-[11px] text-muted sm:self-center">{meta.statsLabel}</span>
        <div className="flex w-full flex-wrap justify-end gap-2 sm:w-auto">
          <button
            className={DIALOG_CANCEL_BUTTON_CLASS}
            onClick={() => onOpenChange(false)}
            type="button"
          >
            Close
          </button>
          <button
            className={`focus-ring inline-flex ${DIALOG_ACTION_HEIGHT_CLASS} items-center gap-1.5 rounded border border-border bg-input px-3 text-[12px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary`}
            onClick={onDownload}
            type="button"
          >
            <FileDown aria-hidden="true" className="h-3.5 w-3.5" />
            Save Text
          </button>
          <button
            className={`focus-ring inline-flex ${DIALOG_ACTION_HEIGHT_CLASS} items-center gap-1.5 rounded border border-accent-muted bg-accent-muted px-3 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-action hover:ring-1 hover:ring-inset hover:ring-action-border hover:text-white`}
            onClick={onCopyAgain}
            type="button"
          >
            <ClipboardList aria-hidden="true" className="h-3.5 w-3.5" />
            Copy Again
          </button>
        </div>
      </div>
    </Dialog>
  );
}
