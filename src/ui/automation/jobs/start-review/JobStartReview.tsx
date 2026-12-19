import { useId, useLayoutEffect, useRef, useState } from 'react';

import type { AutomationJobStartReviewOwner } from '@/ui/automation/jobs/useAutomationJobStartReview';
import type { AutomationJobControlCommand } from '@/ui/automation/jobs/automationJobControlOutcomes';
import { automationJobEarliestStartTime } from '@/ui/automation/jobs/automationJobControlOutcomeCopy';

import { JOB_START_EDITOR_COPY } from './jobStartReviewCopy';
import { jobStartDraft, jobStartDraftProblem, JOB_START_REVIEW_INPUT_LIMIT } from './jobStartReviewModel';

const CONTROL_CLASS = 'btn btn-quiet focus-ring mo-press min-h-7 rounded border border-transparent bg-button-fill px-3 text-[12px] font-medium text-primary hover:bg-button-fill-hover [@media(pointer:coarse)]:min-h-11';

export function JobStartReview({ owner, dispatch }: {
  readonly owner: AutomationJobStartReviewOwner;
  readonly dispatch: (jobId: string, jobName: string, command: AutomationJobControlCommand) => Promise<void>;
}) {
  const [draft, setDraft] = useState(() => jobStartDraft('60', owner.openedAt));
  const composingRef = useRef(false);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const id = useId();
  const copy = JOB_START_EDITOR_COPY;

  useLayoutEffect(() => {
    if (owner.mayFocus()) inputRef.current?.focus({ preventScroll: true });
  }, [owner]);

  const problem = draft.problem ? copy[draft.problem] : null;
  const change = (text: string) => setDraft(jobStartDraft(text, Date.now()));
  const save = () => {
    if (composingRef.current) return;
    const refusal = jobStartDraftProblem(draft.notBeforeAt, Date.now());
    if (refusal) { setDraft({ ...draft, problem: refusal }); return; }
    if (draft.notBeforeAt !== null && !owner.save(draft.notBeforeAt, dispatch)) {
      const elapsed = jobStartDraftProblem(draft.notBeforeAt, Date.now());
      setDraft({ ...draft, problem: elapsed ?? 'changed' });
    }
  };

  return <div className="max-h-[50dvh] shrink-0 space-y-3 overflow-y-auto border-t border-border bg-panel-raised p-3 text-[12px]"
    aria-labelledby={`${id}-title`} data-automation-job-start-review="true" ref={owner.bindContent} role="region">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="font-medium text-primary" id={`${id}-title`}>{copy.title}</h2>
      <button className={CONTROL_CLASS} onClick={owner.close} type="button">{copy.close}</button>
    </div>
    <p className="leading-5 text-secondary" id={`${id}-description`}>{copy.description}</p>
    <dl className="grid gap-x-3 gap-y-1 sm:grid-cols-[auto_minmax(0,1fr)]">
      <dt className="text-secondary">{copy.job}</dt><dd className="break-words">{owner.jobName}</dd>
      <dt className="text-secondary">{copy.saved}</dt><dd>{owner.originalFloor === null ? copy.noFloor : automationJobEarliestStartTime(owner.originalFloor)}</dd>
    </dl>
    {owner.jobNameShortened ? <p className="text-secondary">{copy.shortened}</p> : null}
    <form className="space-y-3" onSubmit={(event) => { event.preventDefault(); event.stopPropagation(); save(); }}>
      <div className="space-y-1">
        <label className="block text-primary" htmlFor={`${id}-minutes`}>{copy.delay}</label>
        <input aria-describedby={`${id}-range ${id}-problem`} aria-invalid={draft.notBeforeAt === null}
          className="control-field focus-ring h-7 w-full rounded bg-control-fill px-3 tabular-nums text-primary transition-colors duration-150 ease-pro hover:bg-control-fill-hover sm:w-40 [@media(pointer:coarse)]:h-11"
          id={`${id}-minutes`} inputMode="numeric" maxLength={JOB_START_REVIEW_INPUT_LIMIT}
          onChange={(event) => change(event.currentTarget.value)}
          onCompositionStart={() => { composingRef.current = true; }}
          onCompositionEnd={(event) => { composingRef.current = false; change(event.currentTarget.value); }}
          onKeyDown={(event) => { if (event.key === 'Enter' && (event.nativeEvent.isComposing || composingRef.current || event.keyCode === 229)) event.preventDefault(); }}
          ref={inputRef} type="text" value={draft.text} />
        <p className="leading-5 text-secondary" id={`${id}-range`}>{copy.range}</p>
      </div>
      <div aria-label={copy.presets} className="flex flex-wrap gap-2" role="group">
        {copy.presetsList.map((preset) => <button className={CONTROL_CLASS} key={preset.minutes}
          onClick={() => change(String(preset.minutes))} type="button">{preset.label}</button>)}
      </div>
      <section aria-labelledby={`${id}-draft`} className="space-y-1 rounded border border-border bg-input p-3">
        <h3 className="font-medium" id={`${id}-draft`}>{copy.draft}</h3>
        <p aria-atomic="true" aria-live="polite">{draft.notBeforeAt === null ? copy.noDraft : automationJobEarliestStartTime(draft.notBeforeAt)}</p>
      </section>
      <p className="text-primary" id={`${id}-problem`} role="status">{problem}</p>
      <button className="btn btn-solid focus-ring mo-press min-h-8 rounded border border-action-border bg-action px-3 text-[12px] font-medium text-on-action hover:bg-action-hover [@media(pointer:coarse)]:min-h-11"
        disabled={draft.notBeforeAt === null || draft.problem !== null} type="submit">{copy.save}</button>
    </form>
    <p className="leading-5 text-secondary">{copy.runtime}</p>
    <p className="leading-5 text-secondary">{copy.concurrency}</p>
    <p className="leading-5 text-secondary">{copy.clear}</p>
  </div>;
}
