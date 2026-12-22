import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import { automationJobDisplayName } from './automationJobsViewModel';

const DAY_MS = 24 * 60 * 60 * 1000;

/** Midnight as a UTC day number, so a day is one step even across a clock change. */
function calendarDay(date: Date): number {
  return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / DAY_MS;
}

/** One time form for every Activity row: "Today, 3:40 PM", "Yesterday, 3:40 PM", then the date; the year only when it differs. */
export function activityRowTime(at: number, now: number = Date.now()): string {
  if (!Number.isFinite(at) || Math.abs(at) > 8.64e15) return 'Time unavailable';
  const date = new Date(at);
  const today = new Date(now);
  const time = date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  const daysAgo = calendarDay(today) - calendarDay(date);
  if (daysAgo === 0) return `Today, ${time}`;
  if (daysAgo === 1) return `Yesterday, ${time}`;
  const day = date.toLocaleDateString(undefined, {
    month: 'short', day: 'numeric', ...(date.getFullYear() === today.getFullYear() ? {} : { year: 'numeric' as const }),
  });
  return `${day}, ${time}`;
}

export interface ActivityHistoryGroup {
  readonly key: string;
  readonly latest: AutomationJobRecord;
  /** Older runs of the same work on the same project, in the order given. */
  readonly earlier: readonly AutomationJobRecord[];
}

/**
 * Folds repeats of one Look (or one set of recorded steps) on one project under the newest of them. `jobs` is
 * already newest first, so a group sits where its newest run would. Recovery checkpoints all share one name but
 * are different work, so they never fold.
 */
export function groupActivityHistory(jobs: readonly AutomationJobRecord[]): readonly ActivityHistoryGroup[] {
  const groups = new Map<string, { latest: AutomationJobRecord; earlier: AutomationJobRecord[] }>();
  for (const job of jobs) {
    const { kind, target } = job.plan;
    const key = kind === 'interactive-agent-run-v1' || target.kind !== 'project'
      ? job.id
      : JSON.stringify([kind, target.projectId, automationJobDisplayName(job)]);
    const group = groups.get(key);
    if (group) group.earlier.push(job);
    else groups.set(key, { latest: job, earlier: [] });
  }
  return [...groups].map(([key, group]) => ({ key, ...group }));
}
