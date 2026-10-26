import { useEffect, useId, useState } from 'react';
import type { GeneralImageAttempt } from '@/lib/automation/generalImage/types';
import { Clock3, Gauge, LoaderCircle } from 'lucide-react';
import { GENERAL_IMAGE_LIMITS } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_COPY as SHARED_COPY, GENERAL_IMAGE_REQUEST_COPY, GENERAL_IMAGE_STATUS_COPY } from './generalImageCopy';
import { GENERAL_IMAGE_PROGRESS_COPY as COPY, generalImageAllowanceCopy, generalImageHoldPointCopy, generalImagePaceMeaning, generalImageRequestCopy, generalImageTimeLeftCopy, generalImageUsedCountCopy } from './generalImageSetupCopy';
import type { ProgressProps } from './generalImageWorkspaceTypes';

export function GeneralImageProgress({ view, worker, allowanceMicros, onPaceChange, now }: Readonly<ProgressProps>) {
  const id = useId();
  const [current, setCurrent] = useState(() => now());
  useEffect(() => {
    setCurrent(now());
    const interval = window.setInterval(() => setCurrent(now()), 1_000);
    return () => window.clearInterval(interval);
  }, [now]);
  const remaining = view.deadlineAt === null ? null : Math.max(0, view.deadlineAt - current);
  const finalMinute = remaining !== null && remaining <= 60_000;
  const allowance = generalImageAllowanceCopy(view.imageCostMicros, allowanceMicros);
  const holdPoint = generalImageHoldPointCopy(view.holdPoint, worker);
  const showRequest = view.phase !== 'held' || holdPoint === null;
  return <section aria-label={COPY.progress} className={`grid gap-2 rounded border p-2.5 animate-pop-in ${view.phase === 'held' ? 'border-action-border bg-accent-surface' : finalMinute ? 'border-warn-border bg-warn-surface' : 'border-border bg-panel-raised'}`}>
    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1"><div className="flex min-w-0 items-center gap-2"><span className="text-[12px] font-medium text-primary">{GENERAL_IMAGE_STATUS_COPY[view.phase]}</span>{view.activeRequest ? <LoaderCircle className="shrink-0 animate-spin text-secondary" size={15} aria-hidden="true" /> : <Gauge className="shrink-0 text-secondary" size={15} aria-hidden="true" />}</div><div className="flex items-center gap-1.5"><Clock3 size={14} aria-hidden="true" className={finalMinute ? 'text-warn' : 'text-secondary'} /><span className="text-[11px] text-secondary">{COPY.timeLeft}</span><output aria-label={COPY.timeLeft} aria-live="off" className="tabular-nums text-[12px] font-medium text-primary">{generalImageTimeLeftCopy(view.deadlineAt, current)}</output></div></div>
    <div className="grid gap-0.5">{showRequest ? <p className="break-words text-[12px] leading-4 text-primary"><span className="text-secondary">{COPY.now} · </span>{generalImageRequestCopy(view.activeRequest, GENERAL_IMAGE_REQUEST_COPY, current)}</p> : null}{holdPoint ? <p className="break-words text-[11px] leading-4 text-secondary">{holdPoint}</p> : null}{view.phase === 'held' ? <p className="text-[11px] leading-4 text-secondary">{COPY.taskTimeContinues}</p> : null}</div>
    <div className="grid gap-1 border-t border-border pt-2 sm:grid-cols-[13rem_minmax(0,1fr)] sm:items-end sm:gap-2"><label className="grid gap-1 text-[11px] font-medium text-secondary" htmlFor={`${id}-pace`}>{COPY.pace}<select id={`${id}-pace`} aria-describedby={`${id}-pace-description`} className="focus-ring min-h-11 rounded border border-control bg-input px-2 text-[12px] font-normal text-primary" value={view.pace} onChange={event => onPaceChange(event.target.value as typeof view.pace)}><option value="until-accepted">{SHARED_COPY.paceUntilAccepted}</option><option value="until-complete">{SHARED_COPY.paceUntilComplete}</option><option value="each-candidate">{SHARED_COPY.paceEachCandidate}</option></select></label><p id={`${id}-pace-description`} className="text-[11px] leading-4 text-secondary">{generalImagePaceMeaning(view.pace)}</p></div>
    <div className="grid gap-1 border-t border-border pt-2"><div className="grid grid-cols-2 gap-x-3 gap-y-1 text-[11px] leading-4 text-secondary sm:grid-cols-4"><Usage label={generalImageUsedCountCopy(view.modelCalls, GENERAL_IMAGE_LIMITS.maxModelCalls, COPY.modelCall)} /><Usage label={generalImageUsedCountCopy(view.experiments, GENERAL_IMAGE_LIMITS.maxExperiments, COPY.experiment)} /><Usage label={generalImageUsedCountCopy(view.inspections, GENERAL_IMAGE_LIMITS.maxInspections, COPY.inspection)} /><Usage label={generalImageUsedCountCopy(view.candidates.length, GENERAL_IMAGE_LIMITS.maxCandidates, COPY.candidate)} /></div><div className="flex flex-wrap gap-x-2 gap-y-0.5 text-[11px] leading-4 text-secondary"><span>{COPY.task(view.step, GENERAL_IMAGE_LIMITS.maxAssignmentTasks)}</span>{allowance ? <span className="break-words">{allowance}</span> : null}</div></div>
    {view.attempts.length ? <details className="border-t border-border pt-2 text-[11px] leading-4 text-secondary"><summary className="focus-ring min-h-11 cursor-pointer rounded py-2 text-primary">{COPY.attempts(view.attempts.length)}</summary><p className="mt-1">{COPY.attemptMeaning(view.attempts.length, view.noProgressStreak)}</p><ol className="mt-2 grid gap-2 border-t border-border pt-2">{view.attempts.map(attempt => <AttemptEntry key={attempt.sequence} attempt={attempt} />)}</ol></details> : null}
  </section>;
}

function Usage({ label }: Readonly<{ label: string }>) { return <span className="tabular-nums text-primary">{label}</span>; }

function AttemptEntry({ attempt }: Readonly<{ attempt: GeneralImageAttempt }>) {
  return <li className="grid gap-0.5 border-l-2 border-border pl-2">
    <span className="text-primary">{COPY.attemptEntry(attempt.sequence, attempt.kind, attempt.outcome)}</span>
    <span>{COPY.attemptRequirements(attempt.requirementIds)} · {COPY.attemptReview(attempt.verdict)}</span>
    {attempt.candidateId ? <span>{COPY.attemptCandidate(attempt.candidateId)}</span> : null}
    {attempt.note ? <span>{COPY.attemptNote(attempt.note.slice(0, 240))}</span> : null}
  </li>;
}
