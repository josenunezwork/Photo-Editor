import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Check, Copy } from 'lucide-react';
import { ASK_CONTROL_CLASS } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { ENGINE_CONNECTION_COPY as COPY } from './generalImageConnectionCopy';

/** How long a Copy button shows its check after a successful copy. */
export const ENGINE_COPY_CONFIRM_MS = 2_000;

/**
 * An engine command and the button that copies it. `hideCommand` drops the command block for a caller whose sentence
 * already shows the command inline, so it is never printed twice.
 */
export function EngineCopyCommand({ command, label, onOutcome, hideCommand = false, children }: Readonly<{
  command: string; label: string; onOutcome: (outcome: 'copied' | 'failed') => void; hideCommand?: boolean; children?: ReactNode;
}>) {
  // The outcome lives on the button: a check for a moment after a copy, or the way forward beside it when the
  // clipboard refuses. Assistive technology hears "Copied" from a visually hidden status.
  const [outcome, setOutcome] = useState<'copied' | 'failed' | null>(null);
  const timer = useRef<number | null>(null);
  useEffect(() => () => { if (timer.current !== null) window.clearTimeout(timer.current); }, []);
  const settle = (next: 'copied' | 'failed') => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
    setOutcome(next);
    if (next === 'copied') timer.current = window.setTimeout(() => { timer.current = null; setOutcome(null); }, ENGINE_COPY_CONFIRM_MS);
    onOutcome(next);
  };
  const Icon = outcome === 'copied' ? Check : Copy;
  return <div className="grid min-w-0 gap-1">
    {hideCommand ? null : <code className="break-words whitespace-pre-wrap text-primary">{command}</code>}
    <div className="flex flex-wrap items-center gap-2"><button type="button" className={`${ASK_CONTROL_CLASS} inline-flex w-fit items-center gap-1.5`} onClick={async () => {
      try { await navigator.clipboard.writeText(command); settle('copied'); }
      catch { settle('failed'); }
    }}><Icon aria-hidden="true" data-engine-copy-icon={outcome === 'copied' ? 'check' : 'copy'} strokeWidth={1.5} absoluteStrokeWidth className={`h-3.5 w-3.5 shrink-0 ${outcome === 'copied' ? 'text-success' : ''}`} />{label}</button>{children}
      {outcome ? <span role="status" className={outcome === 'failed' ? 'basis-full' : 'sr-only'}>{outcome === 'copied' ? COPY.copied : COPY.copyFailed}</span> : null}</div>
  </div>;
}
