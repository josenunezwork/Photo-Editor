import { ChevronRight, ShieldCheck } from 'lucide-react';
import type { mapProjectBriefRules } from '@/lib/automation/agent/creativePartner/projectBriefRules';
import { BUTTON_CHIP_GHOST } from '@/ui/primitives/buttonStyles';
import { ASK_PROJECT_COPY } from './askProjectCopy';

/** What Ask holds this project to, at the top of the thread: the lines it enforces, the rest as notes, and the way to edit them. */
export function AskProjectInstructions({ onEdit, rules }: {
  readonly onEdit: () => void;
  readonly rules: ReturnType<typeof mapProjectBriefRules>;
}) {
  const enforced = [rules.protectLabelColours ? ASK_PROJECT_COPY.labels : null, rules.protectWhiteBackground ? ASK_PROJECT_COPY.white : null]
    .filter(line => line !== null);
  return <section aria-label={ASK_PROJECT_COPY.following} className="grid gap-1.5 rounded-panel bg-control-fill py-2 pl-3 pr-2 text-[11px] leading-4 text-secondary" data-ask-project-brief="true">
    <div className="flex min-h-6 items-center justify-between gap-2">
      <h3 className="min-w-0 truncate text-[12px] font-medium text-primary">{ASK_PROJECT_COPY.following}</h3>
      <button aria-label={ASK_PROJECT_COPY.editLabel} className={BUTTON_CHIP_GHOST} data-ask-project-brief-edit="true" onClick={onEdit} type="button">{ASK_PROJECT_COPY.edit}</button>
    </div>
    {enforced.map(line => <p className="flex items-start gap-1.5" key={line}>
      <ShieldCheck aria-hidden="true" className="mt-px h-3.5 w-3.5 shrink-0 text-success" />
      <span className="min-w-0">{line}</span>
    </p>)}
    {rules.noted.length ? <details className="group">
      <summary className="focus-ring -mx-1.5 flex min-h-6 w-fit cursor-pointer list-none items-center gap-1 rounded px-1.5 transition-colors duration-150 ease-pro hover:bg-button-fill hover:text-primary [&::-webkit-details-marker]:hidden">
        <ChevronRight aria-hidden="true" className="h-3.5 w-3.5 shrink-0 transition-transform duration-150 ease-pro group-open:rotate-90 motion-reduce:transition-none" />
        <span>{ASK_PROJECT_COPY.noted}</span>
        <span className="numeric text-muted">{rules.noted.length}</span>
      </summary>
      <ul className="mt-1 grid gap-1 pl-[18px]">{rules.noted.map((line, index) => <li className="break-words" key={index}>{line}</li>)}</ul>
    </details> : null}
  </section>;
}
