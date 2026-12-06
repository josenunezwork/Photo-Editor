import { useEffect, useState } from 'react';
import { LibraryThumbnailImage } from '@/ui/projects/LibraryThumbnailImage';
import { PROJECT_METHOD_RUNNING_COPY as COPY } from './projectMethodRunningCopy';

/** One reason photos went to Need a check, with how many so far. */
export interface ProjectMethodRunningReason {
  readonly key: string;
  readonly title: string;
  readonly count: number;
}

export interface ProjectMethodRunningRecent {
  readonly id: string;
  readonly title: string;
  readonly thumbnail: string | null | undefined;
}

/**
 * What the live run shows. The counts come from the run summary when it carries them and from the settled
 * rows otherwise, so a richer summary plugs in here without changing the view.
 */
export interface ProjectMethodRunningSummary {
  readonly completed: number;
  readonly total: number;
  readonly ready: number;
  readonly needsCheck: number;
  /** Largest first; the view shows the first RUNNING_REASON_LIMIT. */
  readonly holdReasons: readonly ProjectMethodRunningReason[];
  /** Photos a worker problem sent back for another try. Absent until the run summary records it. */
  readonly retried?: number;
}

export const RUNNING_REASON_LIMIT = 4;
export const RUNNING_RECENT_LIMIT = 6;
/** Settled photos the pace needs before it is shown, so one fast or slow photo does not set it. */
export const RUNNING_PACE_SETTLE = 3;
const PACE_SMOOTHING = 0.3;

export interface RunPace {
  readonly at: number;
  readonly completed: number;
  /** Photos counted since the first progress tick this view saw; the time before that tick is unknown. */
  readonly settled: number;
  readonly msPerPhoto: number | null;
  readonly primed: boolean;
}

/** Exponential moving average of time per photo; a count that goes backwards (a new run) starts over. */
export function nextRunPace(pace: RunPace | null, completed: number, at: number): RunPace {
  if (!pace || completed < pace.completed) return { at, completed, settled: 0, msPerPhoto: null, primed: false };
  if (completed === pace.completed) return pace;
  if (!pace.primed) return { at, completed, settled: 0, msPerPhoto: null, primed: true };
  const delta = completed - pace.completed;
  const sample = Math.max(0, at - pace.at) / delta;
  const msPerPhoto = pace.msPerPhoto === null ? sample : PACE_SMOOTHING * sample + (1 - PACE_SMOOTHING) * pace.msPerPhoto;
  return { at, completed, settled: pace.settled + delta, msPerPhoto, primed: true };
}

/** Need-a-check groups as live reasons, largest first. */
export function runningHoldReasons(groups: readonly { readonly groupKey: string; readonly title: string; readonly rows: readonly unknown[] }[]): ProjectMethodRunningReason[] {
  return groups.map(group => ({ key: group.groupKey, title: group.title, count: group.rows.length }))
    .sort((left, right) => right.count - left.count);
}

export function runPaceText(pace: RunPace | null, total: number): string {
  if (!pace?.msPerPhoto || pace.settled < RUNNING_PACE_SETTLE) return COPY.estimating;
  const perMinute = Math.max(1, Math.round(60_000 / pace.msPerPhoto));
  return COPY.pace(perMinute, Math.max(0, total - pace.completed) * pace.msPerPhoto / 1000);
}

export function ProjectMethodRunningView({ summary, recent }: {
  readonly summary: ProjectMethodRunningSummary;
  readonly recent: readonly ProjectMethodRunningRecent[];
}) {
  const { completed, total, ready, needsCheck, holdReasons, retried } = summary;
  const [pace, setPace] = useState<RunPace | null>(null);
  useEffect(() => { setPace(current => nextRunPace(current, completed, Date.now())); }, [completed]);
  const percent = Math.min(100, Math.round((completed / Math.max(1, total)) * 100));
  const reasons = holdReasons.slice(0, RUNNING_REASON_LIMIT);
  const shown = recent.slice(0, RUNNING_RECENT_LIMIT);
  return <section className="grid gap-3 rounded border border-border bg-panel-raised p-3" data-project-method-running="true">
    <div aria-label={COPY.progressLabel} aria-valuemax={total} aria-valuemin={0} aria-valuenow={completed}
      className="h-2 w-full overflow-hidden rounded-full bg-inset" role="progressbar">
      <div className="h-full rounded-full bg-action transition-[width] duration-300" style={{ width: `${percent}%` }} />
    </div>
    <p className="text-[12px] tabular-nums text-secondary" data-project-method-running-pace="true">{runPaceText(pace, total)}</p>
    <ul className="flex flex-wrap gap-x-4 gap-y-1 text-[12px] tabular-nums text-primary">
      <li>{COPY.ready(ready)}</li>
      <li>{COPY.needsCheck(needsCheck)}</li>
      {retried ? <li>{COPY.retried(retried)}</li> : null}
    </ul>
    {reasons.length > 0 ? <div className="grid gap-1" data-project-method-running-reasons="true">
      <h4 className="text-[12px] font-semibold text-primary">{COPY.reasonsHeading}</h4>
      <ul className="flex flex-wrap gap-x-3 gap-y-1 text-[12px] tabular-nums text-secondary">
        {reasons.map(reason => <li key={reason.key}>{COPY.reason(reason.title, reason.count)}</li>)}
      </ul>
    </div> : null}
    {shown.length > 0 ? <div className="grid gap-1">
      <h4 className="text-[12px] font-semibold text-primary">{COPY.recentHeading}</h4>
      <ul className="grid grid-cols-6 gap-2" data-project-method-running-recent="true">
        {shown.map(photo => <li key={photo.id} title={photo.title}>
          <LibraryThumbnailImage alt={photo.title} className="max-h-full max-w-full object-contain" fallback={null} value={photo.thumbnail}
            wrapperClassName="flex h-16 items-center justify-center overflow-hidden rounded border border-border bg-input" />
        </li>)}
      </ul>
    </div> : null}
    <p className="text-[12px] text-secondary">{COPY.walkAway}</p>
  </section>;
}
