import { useEffect, useState } from 'react';
import { LibraryThumbnailImage } from '@/ui/projects/LibraryThumbnailImage';
import { readRunNoticePermission, requestRunNoticePermission, type RunNoticePermission } from '@/lib/platform/runFinishNotice';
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
/** Quiet time after the first photo before the pace line says the next one is still being worked on. */
export const RUNNING_STALL_MS = 20_000;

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

/**
 * The pace line: a starting note before the first photo, "Almost done." when too few photos remain for a pace to
 * settle, the pace once it has, and a still-working note after a quiet spell. Settled paces read as before.
 */
export function runPaceLine(pace: RunPace | null, completed: number, total: number, stalled: boolean): string {
  if (completed === 0) return COPY.starting;
  const settled = Boolean(pace?.msPerPhoto) && (pace?.settled ?? 0) >= RUNNING_PACE_SETTLE;
  const base = !settled && total - completed < RUNNING_PACE_SETTLE ? COPY.almostDone : runPaceText(pace, total);
  return stalled ? `${base} ${COPY.stillOnNext}` : base;
}

/** "Cancel Run" in the live footer: a ghost in the danger hue, kept away from the forward action. */
const CHIP = 'inline-flex h-6 items-center gap-1.5 rounded-full bg-input px-2 text-[12px] tabular-nums text-primary';
const DOT = 'h-1.5 w-1.5 rounded-full';

/**
 * The live run as one calm, centred block: the count large enough to read across the room, a thin bar, and the
 * latest results as photos directly under it. Six slots are always laid out so the block does not grow as results land.
 */
export function ProjectMethodRunningView({ summary, recent }: {
  readonly summary: ProjectMethodRunningSummary;
  readonly recent: readonly ProjectMethodRunningRecent[];
}) {
  const { completed, total, ready, needsCheck, holdReasons, retried } = summary;
  const [pace, setPace] = useState<RunPace | null>(null);
  useEffect(() => { setPace(current => nextRunPace(current, completed, Date.now())); }, [completed]);
  const [stalled, setStalled] = useState(false);
  useEffect(() => {
    setStalled(false);
    if (completed === 0) return undefined;
    const timer = setTimeout(() => setStalled(true), RUNNING_STALL_MS);
    return () => clearTimeout(timer);
  }, [completed]);
  const percent = Math.min(100, Math.round((completed / Math.max(1, total)) * 100));
  const reasons = holdReasons.slice(0, RUNNING_REASON_LIMIT);
  const shown = recent.slice(0, RUNNING_RECENT_LIMIT);
  const empty = RUNNING_RECENT_LIMIT - shown.length;
  return <section className="mx-auto grid w-full max-w-[560px] gap-4 py-6" data-project-method-running="true">
    <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
      <p className="text-[20px] font-semibold tabular-nums text-primary" data-project-method-running-count="true">{COPY.progressCount(completed, total)}</p>
      <p className="text-[13px] tabular-nums text-secondary" data-project-method-running-pace="true">{runPaceLine(pace, completed, total, stalled)}</p>
    </div>
    <div aria-label={COPY.progressLabel} aria-valuemax={total} aria-valuemin={0} aria-valuenow={completed}
      className="h-1 w-full overflow-hidden rounded-full bg-[var(--control-track-fill)]" role="progressbar">
      {/* Known progress in the energy language: the Ask hue, filling and still between photos. */}
      <div className="h-full rounded-full bg-ask transition-[width] duration-300 ease-pro motion-reduce:transition-none" data-energy-progress="known" style={{ width: `${percent}%` }} />
    </div>
    <ul aria-label={COPY.recentHeading} className="grid grid-cols-6 gap-2" data-project-method-running-recent="true">
      {shown.map(photo => <li key={photo.id} title={photo.title}>
        <LibraryThumbnailImage alt={photo.title} className="max-h-full max-w-full object-contain" fallback={null} value={photo.thumbnail}
          wrapperClassName="flex aspect-square w-full max-w-20 items-center justify-center overflow-hidden rounded-lg bg-input" />
      </li>)}
      {Array.from({ length: empty }, (_unused, index) => <li aria-hidden="true" className="aspect-square w-full max-w-20 rounded-lg bg-input opacity-50"
        data-project-method-running-slot="true" key={`slot-${index}`} />)}
    </ul>
    <ul className="flex flex-wrap items-center gap-2">
      <li className={CHIP}><span aria-hidden="true" className={`${DOT} bg-accent`} />{COPY.ready(ready)}</li>
      <li className={CHIP}><span aria-hidden="true" className={`${DOT} bg-warn`} />{COPY.needsCheck(needsCheck)}</li>
      {retried ? <li className={CHIP}><span aria-hidden="true" className={`${DOT} bg-muted`} />{COPY.retried(retried)}</li> : null}
    </ul>
    {reasons.length > 0 ? <div className="flex flex-wrap items-baseline gap-x-1 text-[11px] tabular-nums text-secondary" data-project-method-running-reasons="true">
      <span>{COPY.reasonsLead}</span>
      <ul className="contents">
        {reasons.map(reason => <li className="before:mr-1 before:content-['·'] first:before:content-none" key={reason.key}>{COPY.reason(reason.title, reason.count)}</li>)}
      </ul>
    </div> : null}
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <p className="text-[11px] text-secondary">{COPY.walkAway}</p>
      <RunFinishNoticeOptIn />
    </div>
  </section>;
}

export interface RunNoticePermissionPort {
  readonly read: () => RunNoticePermission;
  /** Asks the browser; called only from the opt-in click. */
  readonly request: () => Promise<RunNoticePermission>;
}

const BROWSER_NOTICE_PERMISSION: RunNoticePermissionPort = { read: readRunNoticePermission, request: requestRunNoticePermission };

/**
 * The one place the app asks for notification permission, and only from this click. The browser's answer is the
 * setting: granted shows a line saying a notice will come, refused or unsupported shows one plain line instead.
 */
export function RunFinishNoticeOptIn({ permission = BROWSER_NOTICE_PERMISSION }: { readonly permission?: RunNoticePermissionPort }) {
  const [state, setState] = useState<RunNoticePermission>(() => permission.read());
  const [asking, setAsking] = useState(false);
  if (state === 'granted') return <p className="text-[11px] text-secondary" data-run-finish-notice="on">{COPY.notifyOn}</p>;
  if (state !== 'default') return <p className="text-[11px] text-secondary" data-run-finish-notice="unavailable">{COPY.notifyUnavailable}</p>;
  return <button aria-disabled={asking || undefined} className="focus-ring h-6 rounded px-2 text-[11px] text-secondary hover:bg-hover hover:text-primary aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
    data-run-finish-notice="ask" type="button"
    onClick={() => {
      if (asking) return;
      setAsking(true);
      void permission.request().then(setState, () => setState(permission.read())).finally(() => setAsking(false));
    }}>{COPY.notifyMe}</button>;
}
