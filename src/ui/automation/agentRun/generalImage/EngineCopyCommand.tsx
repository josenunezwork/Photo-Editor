import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Check, Copy } from 'lucide-react';
import { ASK_CONTROL_CLASS } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { ENGINE_CONNECTION_COPY as COPY } from './generalImageConnectionCopy';

/** How long a Copy button shows its check after a successful copy. */
export const ENGINE_COPY_CONFIRM_MS = 2_000;

/**
 * An engine command and the button that copies it. The command stays on its own lines and scrolls sideways when the
 * column is narrow: wrapped, it broke after a hyphen inside a folder name and read as two commands. `hideCommand` drops the command block for a caller whose sentence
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
    {hideCommand ? null : <code title={command} className="block max-w-full overflow-x-auto whitespace-pre pb-0.5 text-primary [mask-image:linear-gradient(to_right,black_calc(100%-16px),transparent)] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">{command}</code>}
    <div className="flex flex-wrap items-center gap-2"><button type="button" className={`${ASK_CONTROL_CLASS} inline-flex w-fit items-center gap-1.5`} onClick={async () => {
      // Only the clipboard write is guarded: a caller's `onOutcome` that throws must not turn a real copy into a failure.
      let copied = true;
      try { await navigator.clipboard.writeText(command); } catch { copied = false; }
      settle(copied ? 'copied' : 'failed');
    }}><Icon aria-hidden="true" data-engine-copy-icon={outcome === 'copied' ? 'check' : 'copy'} strokeWidth={1.5} absoluteStrokeWidth className={`h-3.5 w-3.5 shrink-0 ${outcome === 'copied' ? 'text-success' : ''}`} />{label}</button>{children}
      {outcome ? <span role="status" className={outcome === 'failed' ? 'basis-full' : 'sr-only'}>{outcome === 'copied' ? COPY.copied : COPY.copyFailed}</span> : null}</div>
  </div>;
}
