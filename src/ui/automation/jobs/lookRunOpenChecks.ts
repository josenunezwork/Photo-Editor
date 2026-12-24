import { automationJobsDatabase } from '@/lib/automation/project/jobs/database';
import { readProjectPhotoLooks, type ProjectPhotoLooks } from '@/lib/automation/project/jobs/projectMethodCoverage';
import type { AutomationJobItem, AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import type { LibraryProject } from '@/lib/library/types';
import { currentPhotoAnswers, standingAnswerKinds, subscribePhotoAnswers } from '@/ui/projects/photoAnswers';
import { openLookRunChecks } from '@/ui/projects/projectWaitingModel';

/** Finished Look runs per project that left photos to check, with the newer runs that may have settled some of them. */
function runsToRead(jobs: readonly AutomationJobRecord[], projects: readonly LibraryProject[]) {
  return projects.flatMap(project => {
    if (project.deletedAt !== undefined) return [];
    const runs = jobs.filter(job => job.outcome !== null && job.plan.target.kind === 'project'
      && job.plan.target.projectId === project.id && job.plan.projectMethod?.projectCreatedAt === project.createdAt);
    const oldest = Math.min(...runs.filter(job => (job.batchSummary?.needsCheck ?? 0) > 0).map(job => job.createdAt));
    const needed = runs.filter(job => job.createdAt >= oldest);
    return needed.length > 0 ? [{ project, runs: needed }] : [];
  });
}

/**
 * Reports how many photos of each finished Look run still wait on the person, and again whenever they resolve one.
 * A run whose ledger cannot be read is left out, so its row keeps the count the run recorded. Read-only.
 */
export function watchLookRunOpenChecks(
  jobs: readonly AutomationJobRecord[],
  projects: readonly LibraryProject[],
  onCounts: (counts: ReadonlyMap<string, number>) => void,
  listItems: (jobId: string) => Promise<{ readonly items: readonly AutomationJobItem[] }> = id => automationJobsDatabase.listItems(id),
): () => void {
  let stopped = false;
  const groups = runsToRead(jobs, projects);
  const items = new Map<string, readonly AutomationJobItem[]>();
  /** By project id: what the runs left to the person, which decides whether an answer still settles its photo. */
  const looks = new Map<string, ProjectPhotoLooks>();
  const report = () => {
    if (stopped) return;
    const counts = new Map<string, number>();
    for (const { project, runs } of groups) {
      const settled = new Set(standingAnswerKinds(currentPhotoAnswers(project), looks.get(project.id) ?? null).keys());
      for (const [id, count] of openLookRunChecks(runs, items, project, settled)) counts.set(id, count);
    }
    onCounts(counts);
  };
  const unsubscribe = subscribePhotoAnswers(report);
  const readGroup = async ({ project, runs }: (typeof groups)[number]) => {
    await Promise.all(runs.map(async job => {
      try { items.set(job.id, (await listItems(job.id)).items); } catch { /* Left out: the row keeps the recorded count. */ }
    }));
    looks.set(project.id, await readProjectPhotoLooks(project, {
      list: async () => ({ jobs: runs.filter(job => items.has(job.id)), corruptCount: 0 }),
      listItems: async id => ({ items: [...items.get(id)!], corruptCount: 0 }),
    }));
  };
  // Without the runs' own reading every answer counts, as it did when it was given.
  void Promise.all(groups.map(group => readGroup(group).catch(() => undefined))).then(report);
  return () => { stopped = true; unsubscribe(); };
}
