import type { ProjectHeldPhotoRun } from '@/lib/automation/project/jobs/projectMethodCoverage';
import type { AutomationJobsDatabase } from '@/lib/automation/project/jobs/database';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import type { ProjectMethodFix } from '@/lib/automation/project/jobs/projectMethodFixedPhotos';
import { type EvictedProjectMethodFixes } from '@/ui/projects/projectMethodFixes';
import { recordFixesReplacing, clearFixes } from '@/ui/projects/projectMethodFixRecords';

/**
 * A held photo kept from Ask's set review is the person fixing it with Ask, as much as Fix with Ask in the editor is:
 * it is written as that same "fixed with Ask" record in the project's Fix ledger, which the status line, the tile
 * ("Fixed") and the need-you row all read. Without it the kept photo got a new version but stayed "held" to the
 * project, so the line said nothing had changed. The record is ids, heads and a time; the saved photo is untouched.
 */
export interface AskSetHeldFix {
  readonly projectId: string;
  readonly projectCreatedAt: number;
  readonly jobId: string;
  readonly ordinal: number;
  readonly decidedAt: number;
  /**
   * The decision this Keep's record took the place of (Leave Out, Use Original, an earlier fix), exactly as it was
   * saved; null when the result had none. Undo puts it back. It lives with the Undo receipt, in memory only: a reload
   * drops the receipt and its Undo together, so the saved ledger never needs to carry it.
   */
  readonly replaced: ProjectMethodFix | null;
  /** Other results' records this Keep's write dropped at the ledger's bound; absent when it dropped none. Memory only. */
  readonly evicted?: EvictedProjectMethodFixes;
}

type JobsReader = Pick<AutomationJobsDatabase, 'list' | 'listItems'>;

/** The run holding this photo, read before the Keep writes (its head must still be the one the run recorded). */
export async function readAskSetHeldRun(project: LibraryProject, refId: string, database?: JobsReader): Promise<ProjectHeldPhotoRun | null> {
  try {
    const { readProjectHeldPhotoRun } = await import('@/lib/automation/project/jobs/projectMethodKeptReads');
    return await readProjectHeldPhotoRun(project, refId, database ?? await liveJobsReader());
  } catch {
    // An unreadable job ledger records nothing: the Keep itself still stands.
    return null;
  }
}

async function liveJobsReader(): Promise<JobsReader> {
  const [{ automationJobsDatabase }, { useAutomationJobsStore }] = await Promise.all([
    import('@/lib/automation/project/jobs/database'), import('@/state/automationJobsStore')]);
  // The page's own job list, as the grid reads it, so a photo is held here exactly when the grid pins it.
  return { list: async () => ({ jobs: [...useAutomationJobsStore.getState().jobs], corruptCount: 0 }), listItems: id => automationJobsDatabase.listItems(id) };
}

/** Records the Keep as "fixed with Ask" under the photo's new head. Null when nothing could be written. */
export function recordAskSetHeldFix(project: Pick<LibraryProject, 'id' | 'createdAt'>, held: ProjectHeldPhotoRun, saved: LibraryDocumentRef,
  storage?: Pick<Storage, 'getItem' | 'setItem'>, now?: number): AskSetHeldFix | null {
  const written = recordFixesReplacing({ id: project.id, createdAt: project.createdAt },
    [{ fix: { jobId: held.jobId, ordinal: held.ordinal, kind: 'ask', recordedHead: held.recordedHead }, photo: saved }], storage, now);
  const record = written?.records[0];
  return record ? { projectId: project.id, projectCreatedAt: project.createdAt, jobId: record.jobId, ordinal: record.ordinal,
    decidedAt: record.decidedAt, replaced: written.replaced[0] ?? null, ...(written.evicted ? { evicted: written.evicted } : {}) } : null;
}

/**
 * The tile's Undo: while the saved record is still this Keep's, puts back the record that Keep replaced, or removes
 * the Keep's record when it replaced none. A fix of the photo recorded since stays, and nothing is restored over it.
 */
export function undoAskSetHeldFix(fix: AskSetHeldFix, storage?: Pick<Storage, 'getItem' | 'setItem'>): boolean {
  return clearFixes({ id: fix.projectId, createdAt: fix.projectCreatedAt }, fix.jobId,
    [{ ordinal: fix.ordinal, kind: 'ask', decidedAt: fix.decidedAt, ...(fix.replaced ? { restore: fix.replaced } : {}) }], storage, fix.evicted);
}
