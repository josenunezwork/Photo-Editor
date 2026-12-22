import type { AutomationJobsDatabase } from '@/lib/automation/project/jobs/database';
import {
  KEPT,
  LOOK_STATE_RANK,
  type ProjectHeldPhotoRun,
  readProjectMethodStates,
  visitProjectItemRanks,
} from '@/lib/automation/project/jobs/projectMethodCoverage';
import type { LibraryProject } from '@/lib/library/types';

/**
 * The run that holds `documentRefId` (its look state is `needs-check`), or null when the photo is not held: kept,
 * ready, untried or unreadable. The recorded head is the one Review's Fix ledger records for that result.
 */
export async function readProjectHeldPhotoRun(
  project: LibraryProject,
  documentRefId: string,
  database: Pick<AutomationJobsDatabase, 'list' | 'listItems'>
): Promise<ProjectHeldPhotoRun | null> {
  let best = 0;
  let held: (ProjectHeldPhotoRun & { readonly createdAt: number }) | null = null;
  await visitProjectItemRanks(project, database, undefined, (job, item, target, rank) => {
    if (item.documentRefId !== documentRefId) return;
    best = Math.max(best, rank);
    if (rank !== LOOK_STATE_RANK['needs-check'] || (held && held.createdAt >= job.createdAt)) return;
    const head = item.methodResult?.sourceHead ?? item.methodFailureSourceHead;
    const recordedHead = head
      ? { tileDocumentId: head.headTileDocumentId, revisionAtAdd: head.revisionAtAdd, versionCount: head.versionCount }
      : target?.headTileDocumentId !== undefined
        ? { tileDocumentId: target.headTileDocumentId, revisionAtAdd: target.revisionAtAdd ?? null, versionCount: target.versionCount ?? 0 }
        : null;
    if (recordedHead) held = { jobId: job.id, ordinal: item.ordinal, recordedHead, createdAt: job.createdAt };
  });
  const found = held as (ProjectHeldPhotoRun & { readonly createdAt: number }) | null;
  return best === LOOK_STATE_RANK['needs-check'] && found
    ? { jobId: found.jobId, ordinal: found.ordinal, recordedHead: found.recordedHead } : null;
}

export async function readProjectMethodKeptPhotoIds(
  project: LibraryProject,
  methodId: string,
  database: Pick<AutomationJobsDatabase, 'list' | 'listItems'>
): Promise<readonly string[]> {
  const { photos, states } = await readProjectMethodStates(project, [methodId], database);
  const coverage = states.get(methodId);
  if (!coverage) return [];
  return photos.filter(ref => coverage.get(ref.id) === KEPT).map(ref => ref.id);
}

export async function readProjectKeptLooks(project: LibraryProject, database: Pick<AutomationJobsDatabase, 'list' | 'listItems'>,
  signal: AbortSignal): Promise<ReadonlyMap<string, readonly string[]>> {
  const { states } = await readProjectMethodStates(project, null, database, signal);
  const kept = new Map<string, string[]>();
  for (const [methodId, photos] of states) {
    for (const [refId, state] of photos) {
      if (state !== KEPT) continue;
      const looks = kept.get(refId);
      if (looks) looks.push(methodId); else kept.set(refId, [methodId]);
    }
  }
  return kept;
}
