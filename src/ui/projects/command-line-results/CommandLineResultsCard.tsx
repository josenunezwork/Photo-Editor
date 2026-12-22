import { useRef, useState } from 'react';
import { Check, Copy, FolderOpen } from 'lucide-react';
import { Dialog } from '@/ui/primitives/Dialog';
import {
  DIALOG_CANCEL_BUTTON_CLASS,
  DIALOG_CANCEL_REFUSABLE_BUTTON_CLASS,
  DIALOG_SUBMIT_BUTTON_CLASS,
} from '@/ui/primitives/dialogLayout';
import { COMMAND_LINE_RESULTS_COPY as COPY } from './commandLineResultsCopy';
import { COMMAND_LINE_REVIEW_TEXT } from './commandLineResultsText';

export interface CommandLineResultsCardProps {
  readonly open: boolean;
  readonly onClose: () => void;
  /** The app's Open File. Null when the canvas is not ready: the button is then shown as not available with "Open File is not ready yet." */
  readonly onOpenFile: (() => Promise<void>) | null;
  readonly writeClipboard?: (text: string) => Promise<void>;
}

const OPEN_FILE_REASON_ID = 'command-line-results-open-file-reason';

const defaultWriteClipboard = (text: string): Promise<void> => navigator.clipboard.writeText(text);

export function CommandLineResultsCard({
  open,
  onClose,
  onOpenFile,
  writeClipboard = defaultWriteClipboard,
}: CommandLineResultsCardProps) {
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const resetTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const commandRef = useRef<HTMLElement>(null);
  const doneRef = useRef<HTMLButtonElement>(null);

  const selectCommand = () => {
    const node = commandRef.current;
    const selection = typeof window !== 'undefined' ? window.getSelection() : null;
    if (!node || !selection) return;
    const range = document.createRange();
    range.selectNodeContents(node);
    selection.removeAllRanges();
    selection.addRange(range);
  };

  const handleCopy = async () => {
    if (resetTimer.current) clearTimeout(resetTimer.current);
    try {
      await writeClipboard(COMMAND_LINE_REVIEW_TEXT);
      setCopyState('copied');
      resetTimer.current = setTimeout(() => setCopyState('idle'), 2000);
    } catch {
      setCopyState('failed');
      selectCommand();
    }
  };

  // Close first, then open the picker, so focus never returns to a dialog that is gone.
  const handleOpenFile = () => {
    if (!onOpenFile) return;
    onClose();
    void onOpenFile();
  };

  return (
    <Dialog
      icon={FolderOpen}
      initialFocusRef={doneRef}
      onOpenChange={next => { if (!next) onClose(); }}
      open={open}
      surfaceWidthClass="w-[min(520px,calc(100vw-32px))]"
      title={COPY.title}
      footer={
        <div className="ml-auto flex shrink-0 items-center gap-2">
          <button
            className={`${DIALOG_SUBMIT_BUTTON_CLASS} whitespace-nowrap`}
            data-project-command-line-results-done="true"
            onClick={onClose}
            ref={doneRef}
            type="button"
          >
            {COPY.close}
          </button>
        </div>
      }
    >
      <div className="flex flex-col gap-3 text-[13px] leading-5 text-primary" data-project-command-line-results-dialog="true">
        <p className="text-secondary">{COPY.intro}</p>
        <p>{COPY.packLine}</p>
        <code
          className="block select-all whitespace-pre-wrap break-words rounded-floating bg-inset px-3 py-2 font-mono text-[12px] leading-5"
          data-project-command-line-results-command="true"
          ref={commandRef}
        >
          {COMMAND_LINE_REVIEW_TEXT}
        </code>
        <div className="flex items-center gap-2">
          <button
            className={`${DIALOG_CANCEL_BUTTON_CLASS} inline-flex items-center gap-1.5 whitespace-nowrap`}
            data-project-command-line-results-copy="true"
            onClick={() => void handleCopy()}
            type="button"
          >
            {copyState === 'copied' ? (
              <Check aria-hidden="true" className="h-3.5 w-3.5 animate-done" strokeWidth={2} />
            ) : (
              <Copy aria-hidden="true" className="h-3.5 w-3.5" strokeWidth={2} />
            )}
            <span
              className="inline-grid after:invisible after:h-0 after:overflow-hidden after:content-[attr(data-reserve)]"
              data-reserve={COPY.copy}
            >
              {copyState === 'copied' ? COPY.copied : COPY.copy}
            </span>
          </button>
          {copyState === 'failed' ? (
            <span className="text-[12px] text-warn" role="status">{COPY.copyFailed}</span>
          ) : null}
        </div>
        <p>{COPY.openLine}</p>
        <div className="flex items-center gap-2">
          <button
            className={`${DIALOG_CANCEL_REFUSABLE_BUTTON_CLASS} whitespace-nowrap`}
            data-project-command-line-results-open-file="true"
            aria-describedby={!onOpenFile ? OPEN_FILE_REASON_ID : undefined}
            aria-disabled={!onOpenFile || undefined}
            onClick={handleOpenFile}
            type="button"
          >
            {COPY.openFile}
          </button>
          {!onOpenFile ? <span className="text-[12px] text-secondary" id={OPEN_FILE_REASON_ID}>{COPY.openFileNotReady}</span> : null}
        </div>
        <p className="text-[12px] leading-5 text-secondary">{COPY.why}</p>
      </div>
    </Dialog>
  );
}

export default CommandLineResultsCard;
