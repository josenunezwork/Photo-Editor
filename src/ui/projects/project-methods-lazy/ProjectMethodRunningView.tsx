import { useState } from 'react';
import { readRunNoticePermission, requestRunNoticePermission, type RunNoticePermission } from '@/lib/platform/runFinishNotice';
import { PROJECT_METHOD_RUNNING_COPY as COPY } from './projectMethodRunningCopy';
import { ProjectMethodRunningNow } from './ProjectMethodRunningNow';
import { ProjectMethodRunningReasons, ProjectMethodRunningSplit } from './ProjectMethodRunningTally';

// The pace maths moved beside the band, which now shows it; older importers still find it here.
export { nextRunPace, RUNNING_PACE_SETTLE, RUNNING_STALL_MS, runPaceLine, runPaceText, type RunPace } from '@/ui/projects/catalogue-flow/catalogueStage';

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
  /** Held = the run sent the photo to Need a check. Absent reads as ready. */
  readonly state?: 'ready' | 'held';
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

/** Need-a-check groups as live reasons, largest first. */
export function runningHoldReasons(groups: readonly { readonly groupKey: string; readonly title: string; readonly rows: readonly unknown[] }[]): ProjectMethodRunningReason[] {
  return groups.map(group => ({ key: group.groupKey, title: group.title, count: group.rows.length }))
    .sort((left, right) => right.count - left.count);
}

/**
 * What sits behind the band's Details while a Look run is live: who is being made, why photos need a check so far,
 * the browser-tab advice and the finish notice. The count, the pace, the split and Stop are the band's, and the
 * photos change on the grid itself, so none of that is repeated here.
 */
export function ProjectMethodRunningDetails({ holdReasons, projectId, jobId, photoOf }: {
  readonly holdReasons: readonly ProjectMethodRunningReason[];
  /** The run whose photos being made are named; without it that line is left out. */
  readonly projectId?: string;
  readonly jobId?: string;
  readonly photoOf?: (id: string) => Pick<ProjectMethodRunningRecent, 'title' | 'thumbnail'> | undefined;
}) {
  return <div className="grid w-full gap-2" data-project-method-running-details="true">
    <ProjectMethodRunningNow jobId={jobId} photoOf={photoOf} projectId={projectId} />
    <ProjectMethodRunningReasons holdReasons={holdReasons} limit={RUNNING_REASON_LIMIT} />
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <p className="text-[11px] text-secondary" data-project-method-running-advice="true">{COPY.walkAway}</p>
      <RunFinishNoticeOptIn />
    </div>
  </div>;
}

/**
 * The live run inside Review, which is no longer the running screen (the grid and its band are): the split bar with
 * its legend, then the same body the band's Details shows. The large count, the pace line and the strip of small
 * copies are gone from here. `recent` is read by older callers only.
 */
export function ProjectMethodRunningView({ summary, projectId, jobId, photoOf }: {
  readonly summary: ProjectMethodRunningSummary;
  readonly recent?: readonly ProjectMethodRunningRecent[];
  readonly projectId?: string;
  readonly jobId?: string;
  readonly photoOf?: (id: string) => Pick<ProjectMethodRunningRecent, 'title' | 'thumbnail'> | undefined;
}) {
  const { completed, total, ready, needsCheck, holdReasons, retried } = summary;
  return <section className="mx-auto grid w-full max-w-[560px] gap-3 py-4" data-project-method-running="true">
    <ProjectMethodRunningSplit completed={completed} needsCheck={needsCheck} ready={ready} remaining={Math.max(0, total - completed)}
      retried={retried ?? 0} total={total} />
    <ProjectMethodRunningDetails holdReasons={holdReasons} jobId={jobId} photoOf={photoOf} projectId={projectId} />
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
