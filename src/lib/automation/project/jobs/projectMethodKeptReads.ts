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
  const runs = new Map<string, { kept: boolean; undone: boolean; rank: number; held: (ProjectHeldPhotoRun & { readonly createdAt: number }) | null }>();
  let hasKept = false;
  await visitProjectItemRanks(project, database, undefined, (job, item, target, rank) => {
    const run = runs.get(job.id) ?? { kept: false, undone: false, rank: 0, held: null };
    runs.set(job.id, run);
    if (rank === LOOK_STATE_RANK.kept) run.kept = true;
    if (item.methodKeep?.state === 'undone') run.undone = true;
    if (item.documentRefId !== documentRefId) return;
    if (rank === LOOK_STATE_RANK.kept) { hasKept = true; return; }
    if (rank > run.rank) run.rank = rank;
    if (rank !== LOOK_STATE_RANK['needs-check']) return;
    const head = item.methodResult?.sourceHead ?? item.methodFailureSourceHead;
    const recordedHead = head
      ? { tileDocumentId: head.headTileDocumentId, revisionAtAdd: head.revisionAtAdd, versionCount: head.versionCount }
      : target?.headTileDocumentId !== undefined
        ? { tileDocumentId: target.headTileDocumentId, revisionAtAdd: target.revisionAtAdd ?? null, versionCount: target.versionCount ?? 0 }
        : null;
    if (recordedHead && (!run.held || job.createdAt > run.held.createdAt)) {
      run.held = { jobId: job.id, ordinal: item.ordinal, recordedHead, createdAt: job.createdAt };
    }
  });
  let activeRank = 0, fallbackRank = 0;
  let activeHeld: (ProjectHeldPhotoRun & { readonly createdAt: number }) | null = null;
  let fallbackHeld: (ProjectHeldPhotoRun & { readonly createdAt: number }) | null = null;
  for (const run of runs.values()) {
    const abandoned = run.undone && !run.kept;
    if (abandoned) {
      if (run.rank > fallbackRank) fallbackRank = run.rank;
      if (run.held && (!fallbackHeld || run.held.createdAt > fallbackHeld.createdAt)) fallbackHeld = run.held;
    } else {
      if (run.rank > activeRank) activeRank = run.rank;
      if (run.held && (!activeHeld || run.held.createdAt > activeHeld.createdAt)) activeHeld = run.held;
    }
  }
  const chosen = activeRank > 0
    ? (activeRank === LOOK_STATE_RANK['needs-check'] ? activeHeld : null)
    : !hasKept && fallbackRank === LOOK_STATE_RANK['needs-check'] ? fallbackHeld : null;
  return chosen ? { jobId: chosen.jobId, ordinal: chosen.ordinal, recordedHead: chosen.recordedHead } : null;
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
