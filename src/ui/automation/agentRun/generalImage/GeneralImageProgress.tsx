import { generalImageSpendCopy as imageReceiptCopy } from '@/lib/automation/generalImage/imageSpend';
import { generalImageLiveStage, generalImageStageTiming } from './generalImageStageTiming';
import { generalImageTaskInspectionLimit } from '@/lib/automation/generalImage/ordinaryTaskPolicy';
import { useEffect, useId, useState } from 'react';
import type { GeneralImageAttempt } from '@/lib/automation/generalImage/types';
import { Clock3 } from 'lucide-react';
import { EnergyMark } from '@/ui/primitives/energyEdge';
import { askEnergyForPanelStage } from '@/ui/automation/agentRun/creative/partner/askEnergy';
import { GENERAL_IMAGE_LIMITS } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_COPY as SHARED_COPY } from './generalImageCopy';
import { GENERAL_IMAGE_PERFORMANCE_COPY as PERFORMANCE_COPY } from './generalImagePerformanceCopy';
import { GeneralImageAboutNumbers, GeneralImagePerformance } from './GeneralImagePerformance';
import { GeneralImagePaceControl } from './GeneralImagePaceControl';
import { GENERAL_IMAGE_PROGRESS_COPY as COPY, generalImageAllowanceCopy, generalImageModelAllowanceCopy, generalImageSpendCopy, generalImageModelReceiptCopy, generalImageHoldPointCopy, generalImageTimeLeftCopy, generalImageUsedCountCopy } from './generalImageSetupCopy';
import { GENERAL_IMAGE_CANVAS_RESULT_COPY as RESULT_COPY } from './generalImageCanvasResultCopy';
import { ASK_CONTROL_CLASS } from '@/ui/automation/agentRun/creative/partner/askCopy';
import type { ProgressProps } from './generalImageWorkspaceTypes';
import type { GeneralImageTaskView } from '@/lib/automation/generalImage/types';

const TERMINAL_PHASES: readonly GeneralImageTaskView['phase'][] = ['published', 'stopped', 'expired', 'failed'];

/** Whether the task's activity has ended: a terminal phase, or a recorded outcome still open to Keep or a correction. */
export function generalImageProgressFinished(view: GeneralImageTaskView): boolean {
  return TERMINAL_PHASES.includes(view.phase) || (['ready', 'partial', 'unsupported'].includes(view.phase)
    && view.tasks.some(task => task.taskId === view.taskId && task.outcome === view.phase));
}

/**
 * Whether the Progress block shows its own Stop: while work is under way, not while paused or settled. The action
 * bar shows its Stop only when this is false, so the panel never offers two Stops and never none mid-run.
 */
export function generalImageProgressStopShown(view: Pick<GeneralImageTaskView, 'phase' | 'activeRequest' | 'imageVariantsPending'>): boolean {
  if (TERMINAL_PHASES.includes(view.phase)) return false;
  const stage = generalImageLiveStage(view);
  return stage !== null && stage !== 'paused';
}

/**
 * The controller's reservations and settled charges share formatters with the usage details.
 * Image charges can exceed a reservation, so this line must not promise a hard upper bound.
 */
export function GeneralImageSpendLine({ view, imageAllowanceMicros }: Readonly<{ view: GeneralImageTaskView; imageAllowanceMicros: number | null }>) {
  return <p data-general-image-spend="true" className="break-words text-[11px] leading-4 text-secondary">{[generalImageSpendCopy(view.modelCostMicros, view.modelAllowanceMicros, view.imageCostMicros, imageAllowanceMicros), ...(view.imageReceipts ?? []).map(imageReceiptCopy)].join(' ')}</p>;
}

/** A clock that ticks once a second while `ticking`, and stops (no timer at all) otherwise. */
function useTaskClock(now: () => number, ticking: boolean): number {
  const [current, setCurrent] = useState(() => now());
  useEffect(() => {
    if (!ticking) return;
    setCurrent(now());
    const interval = window.setInterval(() => setCurrent(now()), 1_000);
    return () => window.clearInterval(interval);
  }, [now, ticking]);
  return current;
}

/** Current work and its deadline stay visible while cost and receipt details stay in the disclosure. */
export function GeneralImageProgress({ view, worker, now, onStop }: Readonly<ProgressProps> & { readonly onStop?: () => void }) {
  const terminal = TERMINAL_PHASES.includes(view.phase);
  const recordedOutcome = !terminal && generalImageProgressFinished(view);
  const current = useTaskClock(now, !terminal);
  const remaining = view.deadlineAt === null ? null : Math.max(0, view.deadlineAt - current);
  const deadlineWarning = remaining !== null && remaining < 120_000 && !terminal;
  const stage = generalImageLiveStage(view);
  if (terminal || (recordedOutcome && !deadlineWarning) || (!stage && !deadlineWarning)) return null;
  const holdPoint = generalImageHoldPointCopy(view.holdPoint, worker);
  const elapsed = view.startedAt === null ? null : COPY.elapsed(current - view.startedAt);
  const running = stage !== 'paused';
  const timeLeftLabel = recordedOutcome ? COPY.reviewTimeLeft : COPY.timeLeft;
  return <section aria-label={COPY.progress} className={`grid gap-1 py-2 animate-pop-in ${view.phase === 'held' ? 'rounded bg-panel-raised px-2' : deadlineWarning ? 'border-l-2 border-warn-border bg-warn-surface px-2' : ''}`}>
    {stage ? <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
      <span role="status" data-general-image-now className="flex min-w-0 flex-1 items-center gap-1.5 text-[12px] leading-4 text-primary">
        <EnergyMark view={askEnergyForPanelStage(stage)} />
        <span>{COPY.stage[stage]}</span>
      </span>
      {elapsed !== null ? <output aria-live="off" aria-label={COPY.elapsedLabel} className="numeric shrink-0 text-[11px] text-secondary">{elapsed}</output> : null}
      {onStop && running && generalImageProgressStopShown(view) ? <button type="button" className={`${ASK_CONTROL_CLASS} shrink-0`} onClick={onStop}>{RESULT_COPY.stop}</button> : null}
    </div> : null}
    {view.phase === 'held' ? <p className="text-[11px] leading-4 text-secondary">{holdPoint ? `${holdPoint} ` : ''}{COPY.taskTimeContinues}</p> : null}
    {deadlineWarning ? <p className="flex flex-wrap items-center gap-1.5 text-[11px] leading-4 text-primary">
      <Clock3 size={14} aria-hidden="true" className="text-warn" />
      {SHARED_COPY.finalMinuteWarning}
      <output aria-label={timeLeftLabel} aria-live="off" className="tabular-nums">{generalImageTimeLeftCopy(view.deadlineAt, current)}</output>
    </p> : null}
  </section>;
}

/**
 * Usage, pace and the recorded attempts, for the panel's Details. A recorded outcome also states here how long a
 * result can still be kept. The clock runs only while something on it is shown.
 */
export function GeneralImageProgressUsage({ view, allowanceMicros, onPaceChange, now }: Readonly<Omit<ProgressProps, 'worker'>>) {
  const id = useId();
  const terminal = TERMINAL_PHASES.includes(view.phase);
  const recordedOutcome = !terminal && generalImageProgressFinished(view);
  const [open, setOpen] = useState(false);
  const current = useTaskClock(now, !terminal && (open || recordedOutcome));
  const timing = generalImageStageTiming(view);
  const allowance = generalImageAllowanceCopy(view.imageCostMicros, allowanceMicros);
  const hasSpend = view.modelCostMicros > 0 || view.imageCostMicros > 0 || !!view.imageReceipts?.length;
  const usage = [[view.modelCalls, GENERAL_IMAGE_LIMITS.maxModelCalls, COPY.modelCall], [view.experiments, GENERAL_IMAGE_LIMITS.maxExperiments, COPY.experiment], [view.inspections, generalImageTaskInspectionLimit(view), COPY.inspection], [view.candidates.length, GENERAL_IMAGE_LIMITS.maxCandidates, COPY.draft]] as const;
  return <>
    {!terminal && !recordedOutcome && hasSpend ? <GeneralImageSpendLine view={view} imageAllowanceMicros={allowanceMicros} /> : null}
    {timing ? <p data-general-image-stage-timing className="text-[11px] leading-4 text-secondary" title={RESULT_COPY.stageTimingMeaning}>{RESULT_COPY.stageTiming(timing)}</p> : null}
    {recordedOutcome ? <div className="grid gap-1 text-[11px] leading-4 text-secondary"><p className="flex items-center gap-1.5"><Clock3 size={14} aria-hidden="true" />{COPY.reviewTimeLeft} <output aria-label={COPY.reviewTimeLeft} aria-live="off" className="tabular-nums text-[12px] font-medium text-primary">{generalImageTimeLeftCopy(view.deadlineAt, current)}</output></p><p>{COPY.recordedOutcomeTime}</p></div> : null}
    <details className="border-t border-border" onToggle={event => setOpen(event.currentTarget.open)}><summary className="focus-ring min-h-11 cursor-pointer rounded py-2 text-[12px] text-primary">{COPY.details}</summary><div className="grid gap-2 border-t border-border py-2">{!terminal && !recordedOutcome ? <p className="text-[11px] text-secondary">{COPY.timeLeft} <output aria-label={COPY.timeLeft} aria-live="off">{generalImageTimeLeftCopy(view.deadlineAt, current)}</output></p> : null}<GeneralImagePerformance view={view} now={current} /><GeneralImagePaceControl id={`${id}-pace`} pace={view.pace} onPaceChange={onPaceChange} /><p className="break-words text-[11px] leading-4 text-secondary">{usage.map(([value, maximum, noun]) => generalImageUsedCountCopy(value, maximum, noun)).join(' · ')} · {COPY.request(view.step, GENERAL_IMAGE_LIMITS.maxAssignmentTasks)}</p><GeneralImageAboutNumbers><p className="break-words">{PERFORMANCE_COPY.workCountsMeaning}</p></GeneralImageAboutNumbers><p className="break-words text-[11px] leading-4 text-secondary">{COPY.modelUsage}: {generalImageModelAllowanceCopy(view.modelCostMicros, view.modelAllowanceMicros)}</p>{allowance ? <p className="break-words text-[11px] leading-4 text-secondary">{COPY.imageUsage}: {allowance}</p> : null}{view.modelReceipts.length ? <details className="border-t border-border text-[11px] leading-4 text-secondary"><summary className="focus-ring min-h-11 cursor-pointer rounded py-2 text-[12px] text-primary">{COPY.modelReceipts}</summary><p>{COPY.modelReceiptMeaning}</p><ol className="grid gap-1 py-2">{view.modelReceipts.map((receipt, index) => <li className="break-words border-l-2 border-border pl-2" key={`${receipt.taskId}-${receipt.intentEpoch}-${index}`}>{generalImageModelReceiptCopy(receipt)}</li>)}</ol></details> : null}{view.attempts.length ? <section className="grid gap-1 text-[11px] leading-4 text-secondary"><p className="text-primary">{COPY.attempts(view.attempts.length)}</p><p>{COPY.attemptMeaning(view.attempts.length, view.noProgressStreak)}</p><ol className="grid gap-2">{view.attempts.map(attempt => <AttemptEntry key={attempt.sequence} attempt={attempt} />)}</ol></section> : null}</div></details>
  </>;
}

function AttemptEntry({ attempt }: Readonly<{ attempt: GeneralImageAttempt }>) {
  return <li className="grid gap-0.5 border-l-2 border-border pl-2">
    <span className="text-primary">{COPY.attemptEntry(attempt.sequence, attempt.kind, attempt.outcome)}</span>
    <span>{COPY.attemptRequirements(attempt.requirementIds)} · {COPY.attemptReview(attempt.verdict)}</span>
    {attempt.candidateId ? <span>{COPY.attemptDraft(/\d+$/.exec(attempt.candidateId)?.[0])}</span> : null}
    {attempt.note ? <span>{COPY.attemptNote(attempt.note)}</span> : null}
  </li>;
}
