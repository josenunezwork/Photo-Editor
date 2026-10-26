import { useEffect, useState } from 'react';
import { Clock3, Gauge, LoaderCircle } from 'lucide-react';
import { GENERAL_IMAGE_LIMITS } from '@/lib/automation/generalImage/types';
import { ToggleGroup } from '@/ui/primitives';
import { GENERAL_IMAGE_COPY as SHARED_COPY, GENERAL_IMAGE_REQUEST_COPY, GENERAL_IMAGE_STATUS_COPY } from './generalImageCopy';
import { GENERAL_IMAGE_PROGRESS_COPY as COPY, generalImageAllowanceCopy, generalImageHoldPointCopy, generalImagePhaseStatusCopy, generalImageRequestCopy, generalImageTimeLeftCopy, generalImageUsedCountCopy } from './generalImageSetupCopy';
import type { ProgressProps } from './generalImageWorkspaceTypes';

export function GeneralImageProgress({ view, worker, allowanceMicros, onPaceChange, now }: Readonly<ProgressProps>) {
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
  return <section aria-label={COPY.progress} className={`grid gap-3 rounded border p-3 animate-pop-in ${view.phase === 'held' ? 'border-action-border bg-accent-surface' : finalMinute ? 'border-warn-border bg-warn-surface' : 'border-border bg-panel-raised'}`}>
    <div className="flex flex-wrap items-start justify-between gap-2"><div className="min-w-0"><p className="text-[12px] font-medium text-primary">{COPY.progress}</p><p className="mt-1 break-words text-[12px] leading-5 text-primary">{generalImagePhaseStatusCopy(view.phase, GENERAL_IMAGE_STATUS_COPY[view.phase])}</p></div>{view.activeRequest ? <LoaderCircle className="animate-spin text-secondary" size={17} aria-hidden="true" /> : <Gauge className="text-secondary" size={17} aria-hidden="true" />}</div>
    <div className="grid gap-1"><p className="text-[11px] font-medium text-secondary">{COPY.now}</p><p className="break-words text-[12px] leading-5 text-primary">{generalImageRequestCopy(view.activeRequest, GENERAL_IMAGE_REQUEST_COPY, current)}</p>{holdPoint ? <p className="break-words text-[11px] leading-4 text-secondary">{holdPoint}</p> : null}</div>
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1"><Clock3 size={15} aria-hidden="true" className={finalMinute ? 'text-warn' : 'text-secondary'} /><span className="text-[11px] text-secondary">{COPY.timeLeft}</span><output aria-label={COPY.timeLeft} aria-live="off" className="text-[12px] font-medium text-primary">{generalImageTimeLeftCopy(view.deadlineAt, current)}</output>{view.phase === 'held' ? <span className="text-[11px] leading-4 text-secondary">{COPY.taskTimeContinues}</span> : null}</div>
    <div className="grid gap-1"><p className="text-[11px] font-medium text-secondary">{COPY.pace}</p><ToggleGroup coarse="floor" label={COPY.pace} value={view.pace} onValueChange={value => onPaceChange(value === 'each-candidate' ? 'each-candidate' : 'until-accepted')} items={[{ value: 'until-accepted', label: SHARED_COPY.paceUntilAccepted }, { value: 'each-candidate', label: SHARED_COPY.paceEachCandidate }]} /></div>
    <div className="grid gap-2"><p className="text-[11px] font-medium text-secondary">{COPY.counts}</p><div className="flex flex-wrap gap-1"><Usage label={generalImageUsedCountCopy(view.modelCalls, GENERAL_IMAGE_LIMITS.maxModelCalls, COPY.modelCall)} /><Usage label={generalImageUsedCountCopy(view.experiments, GENERAL_IMAGE_LIMITS.maxExperiments, COPY.experiment)} /><Usage label={generalImageUsedCountCopy(view.inspections, GENERAL_IMAGE_LIMITS.maxInspections, COPY.inspection)} /><Usage label={generalImageUsedCountCopy(view.candidates.length, GENERAL_IMAGE_LIMITS.maxCandidates, COPY.candidate)} /></div><p className="text-[11px] leading-4 text-secondary">{COPY.task(view.step, GENERAL_IMAGE_LIMITS.maxAssignmentTasks)}</p>{allowance ? <p className="break-words text-[11px] leading-4 text-secondary">{allowance}</p> : null}</div>
  </section>;
}

function Usage({ label }: Readonly<{ label: string }>) { return <span className="rounded border border-border bg-panel px-2 py-1 text-[11px] leading-4 text-primary">{label}</span>; }
