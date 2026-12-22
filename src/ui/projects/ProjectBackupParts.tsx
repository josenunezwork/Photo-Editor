import { Check, Minus, type LucideIcon } from 'lucide-react';
import { DIALOG_SECTION_LABEL_CLASS } from '@/ui/primitives/dialogParts';
import { ProgressFill } from '@/ui/primitives/ProgressFill';
import { ProgressStatus } from './ProgressStatus';

/** A labelled group of short facts, one glyph each. Renders nothing without lines. */
export function BackupList({ title, lines, tone }: { title: string; lines: readonly string[]; tone: 'in' | 'out' }) {
  if (lines.length === 0) return null;
  const Glyph: LucideIcon = tone === 'in' ? Check : Minus;
  return <section aria-label={title}>
    <h3 className={`${DIALOG_SECTION_LABEL_CLASS} mb-1.5`}>{title}</h3>
    <ul className="space-y-1 text-[12px] leading-5 text-primary">
      {lines.map((line, index) => <li className="flex items-start gap-2" key={`${line}-${index.toString()}`}>
        <Glyph aria-hidden="true" className={`mt-[3px] h-3.5 w-3.5 shrink-0 ${tone === 'in' ? 'text-success' : 'text-muted'}`} strokeWidth={2} />
        <span className="min-w-0 break-words">{line}</span>
      </li>)}
    </ul>
  </section>;
}

export function BackupProgress({ label, text, done, total }: { label: string; text: string; done: number; total: number }) {
  return <div className="space-y-2">
    <ProgressStatus className="text-[12px] tabular-nums text-primary" done={done} phase={label} text={text} total={total} />
    <div aria-label={label} aria-valuemax={Math.max(1, total)} aria-valuemin={0} aria-valuenow={done} aria-valuetext={text}
      className="h-1 overflow-hidden rounded-full bg-control-track" role="progressbar">
      <ProgressFill percent={total > 0 ? done / total * 100 : 0} />
    </div>
  </div>;
}
