import { automationJobsDatabase } from '@/lib/automation/project/jobs/database';
import { validFixedPhotoIds } from '@/lib/automation/project/jobs/projectMethodFixedPhotos';
import type { AutomationJobItem, AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import type { LibraryProject } from '@/lib/library/types';
import { loadFixes, subscribeFixes } from '@/ui/projects/projectMethodFixes';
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
  const report = () => {
    if (stopped) return;
    const counts = new Map<string, number>();
    for (const { project, runs } of groups) {
      const fixes = loadFixes(project);
      const fixed = fixes.ok ? validFixedPhotoIds(project.documents, fixes.fixes) : new Set<string>();
      for (const [id, count] of openLookRunChecks(runs, items, project, fixed)) counts.set(id, count);
    }
    onCounts(counts);
  };
  const unsubscribe = subscribeFixes(report);
  void Promise.all(groups.flatMap(group => group.runs).map(async job => {
    try { items.set(job.id, (await listItems(job.id)).items); } catch { /* Left out: the row keeps the recorded count. */ }
  })).then(report);
  return () => { stopped = true; unsubscribe(); };
}
