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
  const open: { readonly rank: number; readonly isUndone: boolean; readonly createdAt: number; readonly held: ProjectHeldPhotoRun | null }[] = [];
  let newest = -Infinity;
  await visitProjectItemRanks(project, database, undefined, (job, item, target, rank) => {
    if (item.documentRefId !== documentRefId) return;
    if (item.startedAt !== null) newest = Math.max(newest, job.createdAt);
    if (rank !== LOOK_STATE_RANK.ready && rank !== LOOK_STATE_RANK['needs-check']) return;
    const head = item.methodResult?.sourceHead ?? item.methodFailureSourceHead;
    const recordedHead = head
      ? { tileDocumentId: head.headTileDocumentId, revisionAtAdd: head.revisionAtAdd, versionCount: head.versionCount }
      : target?.headTileDocumentId !== undefined
        ? { tileDocumentId: target.headTileDocumentId, revisionAtAdd: target.revisionAtAdd ?? null, versionCount: target.versionCount ?? 0 }
        : null;
    open.push({ rank, isUndone: item.methodKeep?.state === 'undone', createdAt: job.createdAt,
      held: rank === LOOK_STATE_RANK['needs-check'] && recordedHead ? { jobId: job.id, ordinal: item.ordinal, recordedHead } : null });
  });
  // The page's rule (`readProjectPhotoLooks`): a ready result goes before a check, but an undone Keep's gives way to a later run.
  if (open.some(({ rank, isUndone, createdAt }) => rank === LOOK_STATE_RANK.ready && !(isUndone && newest > createdAt))) return null;
  return open.filter(({ held }) => held).sort((left, right) => right.createdAt - left.createdAt)[0]?.held ?? null;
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
