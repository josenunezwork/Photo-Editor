import { useId, useRef } from 'react';
import { ClipboardList, FileDown } from 'lucide-react';

import { editorHandoffFallbackMeta } from '@/lib/shell/editorHandoff';
import { Dialog } from '@/ui/primitives';
import {
  DIALOG_ACTION_HEIGHT_CLASS,
  DIALOG_CANCEL_BUTTON_CLASS,
  DIALOG_SUBMIT_BUTTON_CLASS,
} from '@/ui/primitives/dialogLayout';
import { DIALOG_SECTION_LABEL_CLASS } from '@/ui/primitives/dialogParts';

const DIALOG_WIDTH_CLASS = 'w-[min(520px,calc(100vw-24px))]';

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
  const copyAgainRef = useRef<HTMLButtonElement>(null);
  const textareaId = useId();
  const helperId = useId();

  const footer = (
    <>
      <button
        className={`btn btn-ghost focus-ring mo-press ${DIALOG_ACTION_HEIGHT_CLASS} mr-auto inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded px-2 text-[12px] font-medium text-secondary transition-[color,background-color,transform] duration-[var(--motion-fast)] ease-pro hover:bg-control-fill-hover hover:text-primary active:scale-[.98]`}
        onClick={onDownload}
        type="button"
      >
        <FileDown aria-hidden="true" className="h-3.5 w-3.5" />
        Save Text
      </button>
      <button
        className={`${DIALOG_CANCEL_BUTTON_CLASS} shrink-0 whitespace-nowrap`}
        onClick={() => onOpenChange(false)}
        type="button"
      >
        Close
      </button>
      <button
        className={`${DIALOG_SUBMIT_BUTTON_CLASS} inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap`}
        onClick={onCopyAgain}
        ref={copyAgainRef}
        type="button"
      >
        <ClipboardList aria-hidden="true" className="h-3.5 w-3.5" />
        Copy Again
      </button>
    </>
  );

  return (
    <Dialog
      footer={footer}
      icon={ClipboardList}
      initialFocusRef={copyAgainRef}
      onOpenChange={onOpenChange}
      open={open}
      subtitle={`Clipboard blocked · ${meta.statsLabel}`}
      surfaceWidthClass={DIALOG_WIDTH_CLASS}
      title="Full Editor Report"
      tone="warn"
    >
      <div className="flex flex-col gap-2">
        <label className={DIALOG_SECTION_LABEL_CLASS} htmlFor={textareaId}>
          Report text
        </label>
        <textarea
          aria-describedby={helperId}
          aria-label="Editor handoff pack text"
          className="focus-ring h-64 w-full resize-none rounded-floating bg-control-fill p-3 font-mono text-[11px] leading-4 text-primary transition-colors duration-150 ease-pro hover:bg-control-fill-hover"
          id={textareaId}
          onFocus={(event) => event.currentTarget.select()}
          readOnly
          spellCheck={false}
          value={text}
        />
        <p className="text-[11px] leading-4 text-muted" id={helperId}>
          Click the text to select all and copy manually, or save it as a text file.
        </p>
      </div>
    </Dialog>
  );
}
