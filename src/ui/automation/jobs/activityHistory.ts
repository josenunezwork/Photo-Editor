import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import { automationJobDisplayName } from './automationJobsViewModel';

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
