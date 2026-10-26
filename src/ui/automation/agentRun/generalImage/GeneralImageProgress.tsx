import { useEffect, useId, useState } from 'react';
import type { GeneralImageAttempt } from '@/lib/automation/generalImage/types';
import { Clock3, Gauge, LoaderCircle } from 'lucide-react';
import { GENERAL_IMAGE_LIMITS } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_COPY as SHARED_COPY, GENERAL_IMAGE_REQUEST_COPY, GENERAL_IMAGE_STATUS_COPY } from './generalImageCopy';
import { GENERAL_IMAGE_PROGRESS_COPY as COPY, generalImageAllowanceCopy, generalImageHoldPointCopy, generalImagePaceMeaning, generalImageRequestCopy, generalImageTimeLeftCopy, generalImageUsedCountCopy } from './generalImageSetupCopy';
import type { ProgressProps } from './generalImageWorkspaceTypes';

export function GeneralImageProgress({ view, worker, allowanceMicros, onPaceChange, now }: Readonly<ProgressProps>) {
  const id = useId();
  const terminal = ['published', 'stopped', 'expired', 'failed'].includes(view.phase);
  const [current, setCurrent] = useState(() => now());
  useEffect(() => {
    if (terminal) return;
    setCurrent(now());
    const interval = window.setInterval(() => setCurrent(now()), 1_000);
    return () => window.clearInterval(interval);
  }, [now, terminal]);
  const remaining = view.deadlineAt === null ? null : Math.max(0, view.deadlineAt - current);
  const finalMinute = remaining !== null && remaining <= 60_000;
  const deadlineWarning = finalMinute && !terminal;
  const allowance = generalImageAllowanceCopy(view.imageCostMicros, allowanceMicros);
  const holdPoint = generalImageHoldPointCopy(view.holdPoint, worker);
  const showRequest = !terminal && view.activeRequest !== null;
  const usage = [[view.modelCalls, GENERAL_IMAGE_LIMITS.maxModelCalls, COPY.modelCall], [view.experiments, GENERAL_IMAGE_LIMITS.maxExperiments, COPY.experiment], [view.inspections, GENERAL_IMAGE_LIMITS.maxInspections, COPY.inspection], [view.candidates.length, GENERAL_IMAGE_LIMITS.maxCandidates, COPY.candidate]] as const;
  return <section aria-label={COPY.progress} className={`grid gap-1 rounded border px-2 py-1.5 animate-pop-in ${view.phase === 'held' ? 'border-action-border bg-accent-surface' : deadlineWarning ? 'border-warn-border bg-warn-surface' : 'border-border bg-panel-raised'}`}>
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1"><span className="flex items-center gap-1.5 text-[12px] font-medium text-primary">{view.activeRequest && !terminal ? <LoaderCircle className="shrink-0 animate-spin text-secondary" size={15} aria-hidden="true" /> : <Gauge className="shrink-0 text-secondary" size={15} aria-hidden="true" />}{GENERAL_IMAGE_STATUS_COPY[view.phase]}</span>{showRequest ? <span className="break-words text-[11px] leading-4 text-secondary"><span>{COPY.now} · </span>{generalImageRequestCopy(view.activeRequest, GENERAL_IMAGE_REQUEST_COPY, current)}</span> : null}{!terminal ? <span className="ml-auto flex items-center gap-1.5"><Clock3 size={14} aria-hidden="true" className={deadlineWarning ? 'text-warn' : 'text-secondary'} /><span className="sr-only">{COPY.timeLeft}</span><output aria-label={COPY.timeLeft} aria-live="off" className="tabular-nums text-[12px] font-medium text-primary">{generalImageTimeLeftCopy(view.deadlineAt, current)}</output></span> : null}</div>
    {view.phase === 'held' ? <p className="text-[11px] leading-4 text-secondary">{holdPoint ? `${holdPoint} ` : ''}{COPY.taskTimeContinues}</p> : null}
    {deadlineWarning ? <p className="text-[11px] leading-4 text-primary">{SHARED_COPY.finalMinuteWarning}</p> : null}
    <details className="border-t border-border"><summary className="focus-ring min-h-11 cursor-pointer rounded py-2 text-[12px] text-primary">{COPY.details}</summary><div className="grid gap-2 border-t border-border py-2"><div className="grid gap-1 sm:grid-cols-[13rem_minmax(0,1fr)] sm:items-end sm:gap-2"><label className="grid gap-1 text-[11px] font-medium text-secondary" htmlFor={`${id}-pace`}>{COPY.pace}<select id={`${id}-pace`} aria-describedby={`${id}-pace-description`} className="focus-ring min-h-11 rounded border border-control bg-input px-2 text-[12px] font-normal text-primary" value={view.pace} onChange={event => onPaceChange(event.target.value as typeof view.pace)}><option value="until-accepted">{SHARED_COPY.paceUntilAccepted}</option><option value="until-complete">{SHARED_COPY.paceUntilComplete}</option><option value="each-candidate">{SHARED_COPY.paceEachCandidate}</option></select></label><p id={`${id}-pace-description`} className="text-[11px] leading-4 text-secondary">{generalImagePaceMeaning(view.pace)}</p></div><p className="break-words text-[11px] leading-4 text-secondary">{usage.map(([value, maximum, noun]) => generalImageUsedCountCopy(value, maximum, noun)).join(' · ')} · {COPY.task(view.step, GENERAL_IMAGE_LIMITS.maxAssignmentTasks)}{allowance ? ` · ${allowance}` : ''}</p>{view.attempts.length ? <section className="grid gap-1 text-[11px] leading-4 text-secondary"><p className="text-primary">{COPY.attempts(view.attempts.length)}</p><p>{COPY.attemptMeaning(view.attempts.length, view.noProgressStreak)}</p><ol className="grid gap-2">{view.attempts.map(attempt => <AttemptEntry key={attempt.sequence} attempt={attempt} />)}</ol></section> : null}</div></details>
  </section>;
}

function AttemptEntry({ attempt }: Readonly<{ attempt: GeneralImageAttempt }>) {
  return <li className="grid gap-0.5 border-l-2 border-border pl-2">
    <span className="text-primary">{COPY.attemptEntry(attempt.sequence, attempt.kind, attempt.outcome)}</span>
    <span>{COPY.attemptRequirements(attempt.requirementIds)} · {COPY.attemptReview(attempt.verdict)}</span>
    {attempt.candidateId ? <span>{COPY.attemptCandidate(attempt.candidateId)}</span> : null}
    {attempt.note ? <span>{COPY.attemptNote(attempt.note)}</span> : null}
  </li>;
}
