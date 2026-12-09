// The "Retried" count on a running batch, read back from the notes the run saves on its job, so it survives a reload
// and shows in another tab. The running tab joins them with its own in-memory retries, which land first.
import { projectMethodWorkerRetryOrdinal } from '@/lib/automation/project/jobs/projectMethodBatchPool';
import type { AutomationJobEventRecord } from '@/lib/automation/project/jobs/types';

/** How often a live Review reads the saved notes; a reload or another tab sees a new retry within this long. */
export const RETRY_NOTES_POLL_MS = 5_000;

export type ProjectMethodRetryNotesReader = (jobId: string) => Promise<{ readonly events: readonly AutomationJobEventRecord[] }>;

/** Loaded on first read: Review already holds the jobs database, so this adds no download. */
export const readProjectMethodRetryNotes: ProjectMethodRetryNotesReader = async jobId =>
  (await import('@/lib/automation/project/jobs/database')).automationJobsDatabase.listEvents(jobId);

/** The photos (zero-based ordinals) the run's saved notes say needed another worker, each once. */
export function projectMethodSavedRetries(events: readonly AutomationJobEventRecord[]): ReadonlySet<number> {
  const ordinals = new Set<number>();
  for (const { payload } of events) {
    if (payload.type !== 'info') continue;
    const ordinal = projectMethodWorkerRetryOrdinal(payload.message);
    if (ordinal !== null) ordinals.add(ordinal);
  }
  return ordinals;
}

/** Photos that needed another worker, counting a photo once whether it is saved, in this tab's memory, or both. */
export function projectMethodRetriedCount(saved: ReadonlySet<number>, live: readonly number[]): number {
  let count = saved.size;
  for (const ordinal of new Set(live)) if (!saved.has(ordinal)) count++;
  return count;
}
