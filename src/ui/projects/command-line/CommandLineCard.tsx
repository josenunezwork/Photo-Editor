import { useEffect, useRef, useState } from 'react';
import { Check, Copy, Terminal } from 'lucide-react';
import { Dialog } from '@/ui/primitives/Dialog';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';
import { COMMAND_LINE_COPY as COPY } from './commandLineCopy';
import { COMMAND_LINE_RUN_TEXT } from './commandLineText';

export interface CommandLineCardProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly writeClipboard?: (text: string) => Promise<void>;
}

const COPIED_MS = 2000;

function defaultWriteClipboard(text: string): Promise<void> {
  return navigator.clipboard.writeText(text);
}

/**
 * The command for running a saved look over a folder, and what it reads, writes and sends.
 * Its props are the whole of what it knows: no project, look or photo reaches it.
 */
export function CommandLineCard({ open, onClose, writeClipboard = defaultWriteClipboard }: CommandLineCardProps) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const commandRef = useRef<HTMLElement>(null);
  const doneRef = useRef<HTMLButtonElement>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => {
    if (timerRef.current) clearTimeout(timerRef.current);
  }, []);

  const selectCommand = () => {
    const node = commandRef.current;
    const selection = window.getSelection();
    if (!node || !selection) return;
    const range = document.createRange();
    range.selectNodeContents(node);
    selection.removeAllRanges();
    selection.addRange(range);
  };

  const handleCopy = async () => {
    if (timerRef.current) clearTimeout(timerRef.current);
    try {
      await writeClipboard(COMMAND_LINE_RUN_TEXT);
      setState('copied');
      timerRef.current = setTimeout(() => setState('idle'), COPIED_MS);
    } catch {
      setState('failed');
      selectCommand();
    }
  };

  if (!open) return null;

  const rows = [
    [COPY.readsLabel, COPY.reads],
    [COPY.writesLabel, COPY.writes],
    [COPY.sendsLabel, COPY.sends],
  ] as const;

  return (
    <Dialog
      icon={Terminal}
      initialFocusRef={doneRef}
      onOpenChange={next => { if (!next) onClose(); }}
      open={open}
      surfaceWidthClass="w-[min(520px,calc(100vw-32px))]"
      title={COPY.title}
      footer={
        <div className="ml-auto flex shrink-0 items-center gap-2" data-command-line-footer="true">
          <button
            className={`${DIALOG_SUBMIT_BUTTON_CLASS} whitespace-nowrap`}
            onClick={onClose}
            ref={doneRef}
            type="button"
          >
            {COPY.close}
          </button>
        </div>
      }
    >
      <div className="flex flex-col gap-3 text-[13px] leading-5 text-primary" data-command-line-card="true">
        <ol className="flex list-decimal flex-col gap-2 pl-5">
          <li>{COPY.stepSave}</li>
          <li>
            {COPY.stepRun}
            <code
              className="mt-2 block select-all whitespace-pre-wrap break-words rounded-floating bg-inset px-3 py-2 font-mono text-[12px] leading-5 text-primary"
              data-command-line-text="true"
              ref={commandRef}
            >
              {COMMAND_LINE_RUN_TEXT}
            </code>
            <div className="mt-2 flex items-center gap-2">
              <button
                className={`${DIALOG_CANCEL_BUTTON_CLASS} inline-flex items-center gap-1.5 whitespace-nowrap`}
                data-command-line-copy="true"
                onClick={() => void handleCopy()}
                type="button"
              >
                {state === 'copied' ? (
                  <Check aria-hidden="true" className="h-3.5 w-3.5 animate-done" strokeWidth={2} />
                ) : (
                  <Copy aria-hidden="true" className="h-3.5 w-3.5" strokeWidth={2} />
                )}
                <span
                  className="inline-grid after:invisible after:h-0 after:overflow-hidden after:content-[attr(data-reserve)]"
                  data-reserve={COPY.copy}
                >
                  {state === 'copied' ? COPY.copied : COPY.copy}
                </span>
              </button>
              {state === 'failed' ? <span className="text-[12px] text-warn" role="status">{COPY.copyFailed}</span> : null}
            </div>
            <span className="mt-2 block text-[12px] leading-5 text-secondary">{COPY.placeholders}</span>
          </li>
        </ol>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-[12px] leading-5 text-secondary">
          {rows.map(([label, text]) => (
            <div className="contents" key={label}>
              <dt className="font-medium text-primary">{label}</dt>
              <dd>{text}</dd>
            </div>
          ))}
        </dl>
        <p className="text-[12px] leading-5 text-secondary">{COPY.nothingFromProject}</p>
      </div>
    </Dialog>
  );
}

export default CommandLineCard;
