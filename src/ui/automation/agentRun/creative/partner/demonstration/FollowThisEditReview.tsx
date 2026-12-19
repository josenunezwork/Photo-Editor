import { useId, useRef } from 'react';
import { ASK_CONTROL_CLASS } from '@/ui/automation/agentRun/creative/partner/askCopy';
import type { DemonstrationReviewViewV1 } from '@/automationRuntime/creativePartner/demonstrationCoordinator';
import { FOLLOW_THIS_EDIT_COPY as COPY, FOLLOW_THIS_EDIT_FAILURE_COPY } from './followThisEditCopy';
import { DEMONSTRATION_RANGE_COPY as RANGE_COPY } from './demonstrationRangeCopy';

export interface FollowThisEditReviewProps {
  readonly view: DemonstrationReviewViewV1;
  readonly onExplain: (reviewId: string, explanation: string) => void;
  readonly onPropose: (reviewId: string) => boolean | void;
  readonly adoptionAvailable?: boolean;
  readonly editingAvailable?: boolean;
  readonly onCancel: () => void;
  readonly onStop: () => void;
}
const control = ASK_CONTROL_CLASS;

/** Controlled, pixel-free review. It cannot select history, Keep, share or save anything. */
export function FollowThisEditReview({ view, onExplain, onPropose, onCancel, onStop,
  adoptionAvailable = true, editingAvailable = true }: FollowThisEditReviewProps) {
  const id = useId();
  const submitted = useRef<string | null>(null);
  const editable = editingAvailable && view.phase === 'review' && view.reviewId !== null;
  const canPropose = adoptionAvailable && editable && view.example?.changed === true;
  if (view.phase === 'idle') return null;
  const status = view.refusal ? FOLLOW_THIS_EDIT_FAILURE_COPY(view.refusal)
    : view.phase === 'preparing' ? COPY.preparing : view.phase === 'proposed' ? COPY.proposed
      : view.phase === 'stopped' ? COPY.stopped : view.example?.changed === false ? COPY.unchanged : COPY.description;
  return <section aria-labelledby={`${id}-title`} className="grid min-w-0 gap-3 rounded-[6px] bg-panel p-3">
    <h3 id={`${id}-title`} className="text-[13px] font-medium text-primary">{COPY.title}</h3>
    <p role="status" className="text-[12px] leading-5 text-secondary">{status}</p>
    {view.example ? <dl className="numeric grid grid-cols-2 gap-2 text-[12px] text-primary">
      <div><dt className="text-secondary">{COPY.before}</dt><dd>{COPY.value(view.example.before)}</dd></div>
      <div><dt className="text-secondary">{COPY.after}</dt><dd>{COPY.value(view.example.after)}</dd></div>
      <div className="col-span-2 text-secondary">{COPY.steps(view.example.commandCount)}</div>
    </dl> : null}
    <label htmlFor={`${id}-explanation`} className="text-[12px] text-primary">{COPY.explanation}</label>
    <textarea id={`${id}-explanation`} value={view.explanation} maxLength={2000} readOnly={!editable} placeholder={COPY.placeholder}
      className="control-field focus-ring min-h-20 w-full resize-y rounded-[6px] border border-transparent bg-control-fill p-2.5 text-[13px] leading-5 text-primary placeholder:text-muted transition-colors duration-150 ease-pro hover:bg-control-fill-hover [@media(prefers-contrast:more)]:border-control"
      onChange={event => { if (editable && view.reviewId) onExplain(view.reviewId, event.target.value); }} />
    <p className="text-[12px] leading-5 text-secondary">{COPY.noReplay}</p>
    {view.phase === 'review' && !adoptionAvailable ? <p id={`${id}-availability`} className="text-[12px] leading-5 text-secondary">{RANGE_COPY.directionUnavailable}</p> : null}
    <div className="flex flex-wrap gap-2">
      {view.phase === 'review' ? <button type="button" className={control} disabled={!canPropose}
        aria-describedby={!adoptionAvailable ? `${id}-availability` : undefined}
        onClick={() => { if (canPropose && view.reviewId && submitted.current !== view.reviewId
          && onPropose(view.reviewId) !== false) submitted.current = view.reviewId; }}>{COPY.propose}</button> : null}
      {view.phase === 'preparing' ? <button type="button" className={control} onClick={onStop}>{COPY.stop}</button>
        : <button type="button" className={control} onClick={onCancel}>{COPY.cancel}</button>}
    </div>
  </section>;
}
