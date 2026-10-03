import { useId } from 'react';
import { ASK_CONTROL_CLASS, ASK_PRIMARY_CLASS } from '@/ui/automation/agentRun/creative/partner/askCopy';
import type { ProjectContextSelectionReview } from './useProjectContextSelectionReview';
import { CONTEXT_SELECTION_COPY as COPY } from './contextSelectionCopy';

const CONTROL_CLASS = `${ASK_CONTROL_CLASS} aria-disabled:cursor-not-allowed aria-disabled:opacity-50`;
const APPLY_CLASS = `${ASK_PRIMARY_CLASS} aria-disabled:cursor-not-allowed aria-disabled:opacity-50`;

/** Stable action seats stay mounted while native settlement reports factual inclusion. */
export function ProjectContextSelectionControls({ selection }: Readonly<{ selection: ProjectContextSelectionReview }>) {
  const statusId = useId();
  const settled = selection.outcome === 'included' || selection.outcome === 'unchanged';
  const status = selection.pending ? COPY.pending : selection.outcome === 'failed' ? COPY.failed
    : selection.needsReview ? COPY.stale : selection.outcome === 'included' ? COPY.included
      : selection.outcome === 'unchanged' ? COPY.unchanged : COPY.ready;
  return <section aria-label={COPY.title} className="space-y-2 rounded border border-border bg-panel p-3">
    <button type="button" className={CONTROL_CLASS} aria-disabled={selection.active ? selection.pending : !selection.canBegin}
      aria-expanded={selection.active} aria-describedby={selection.active ? statusId : undefined}
      onClick={selection.active ? selection.cancel : selection.begin}>
      {selection.active ? settled ? COPY.close : COPY.cancel : COPY.edit}</button>
    {selection.active && <>
      <p className="text-[12px] text-secondary">{COPY.meaning}</p>
      {selection.changes && <p className="text-[12px] text-primary">
        {COPY.summary(selection.changes.selected, selection.changes.additions, selection.changes.removals)}</p>}
      <p className="text-[12px] text-secondary">{COPY.summaryMeaning}</p>
      <p className="text-[12px] text-secondary">{COPY.consequence}</p>
      <div id={statusId} role="status" aria-live="polite" aria-atomic="true" className="text-[12px] text-secondary"><p>{status}</p></div>
      {selection.changedChoices.map(id => <p key={id} className="break-words text-[12px] text-secondary">{COPY.changedChoice(id)}</p>)}
      {selection.briefChanged && <p className="text-[12px] text-secondary">{COPY.briefChanged}</p>}
      {selection.needsReview && <p className="text-[12px] text-secondary">{COPY.reviewMeaning}</p>}
      {selection.changes?.selected === 0 && <p className="text-[12px] text-secondary">{COPY.empty}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="button" className={APPLY_CLASS} aria-disabled={!selection.canApply}
          aria-describedby={statusId} onClick={selection.apply}>{COPY.apply}</button>
        <button type="button" className={CONTROL_CLASS} aria-disabled={!selection.needsReview || !selection.canReview}
          aria-describedby={statusId} onClick={() => { if (selection.needsReview && selection.canReview) selection.reviewUpdated(); }}>{COPY.review}</button>
      </div>
    </>}
  </section>;
}
