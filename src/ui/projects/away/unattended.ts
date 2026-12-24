// A run nobody started: the person's tick per watched folder (or per project schedule), the gate every such run asks
// before it starts, and the record rows it leaves. The tick is an `autonomy-set` row with actor 'person'; only a
// person's click may call `setUnattended` (ADR 0294). The record is reached only through import(), so the project
// page's first load does not carry it. Nothing here imports the hot folder.

import type { Sha256Hex } from '@/lib/automation/core/digest';
import type { ProjectKeyV1 } from '@/lib/automation/project/record/recordPrimitives';
import type { RunLimitsV1 } from '@/lib/automation/project/record/lookStates';

export type UnattendedStartedBy = 'watch-folder' | 'schedule';
export type UnattendedRefusal = 'not-turned-on' | 'model-not-on-device' | 'nothing-new' | 'refused';
export type UnattendedLimits = Extract<RunLimitsV1, { readonly startedBy: UnattendedStartedBy }>;

/** A job as far as settling needs it. `updatedAt` is when the job last moved. */
export interface UnattendedJobFacts {
  readonly id: string;
  readonly status: string;
  readonly updatedAt: number;
}

/** A run found ended later than this after it ended counts as finished while nobody was looking. */
export const UNATTENDED_SETTLE_LIVE_MS = 60_000;

export const record = async () => {
  const module = await import('@/lib/automation/project/record/index');
  return { module, db: module.projectRecord() };
};

/** The watched folder's identity: the desktop grant id only. A different folder is a different grant, so it has no tick. */
export async function watchedFolderIdentity(grantId: string): Promise<Sha256Hex> {
  const { recordDigest } = await import('@/lib/automation/project/record/index');
  return recordDigest('folder', { watched: grantId });
}

/** Whether the newest tick for this identity is on. Fails closed: an unreadable record is false. */
export async function readUnattended(project: ProjectKeyV1, identity: Sha256Hex): Promise<boolean> {
  try {
    const { module, db } = await record();
    return await module.unattendedTurnedOn(db, project, identity);
  } catch {
    return false;
  }
}

/** Writes the person's tick. Call only from the person's click. False when the record refused it. */
export async function setUnattended(project: ProjectKeyV1, identity: Sha256Hex, on: boolean): Promise<boolean> {
  try {
    const { db } = await record();
    const written = await db.appendEvent({
      ...project, actor: 'person', refId: null, jobId: null, type: 'autonomy-set', what: 'run-look-on-new-photos', folderDigest: identity, on,
    });
    return written.ok;
  } catch {
    return false;
  }
}

const ENDED = new Set(['succeeded', 'failed', 'cancelled']);

/**
 * Appends one `run-ended` for each run nobody started whose job has ended and has none yet. `finishedHidden` is
 * `!hasFocus()` for a run that ended moments ago and true for one found later. Returns how many rows it wrote.
 */
export async function settleUnattendedRuns(project: ProjectKeyV1, jobs: readonly UnattendedJobFacts[], hasFocus: () => boolean,
  now: number = Date.now()): Promise<number> {
  try {
    const { db } = await record();
    const startedRead = await db.readEventsOfType(project, 'run-started');
    const endedRead = await db.readEventsOfType(project, 'run-ended');
    const ended = new Set(endedRead.rows.map(row => row.jobId));
    const unattended = new Set(startedRead.rows.flatMap(row =>
      row.type === 'run-started' && row.startedBy !== 'person' && row.jobId ? [row.jobId] : []));
    let written = 0;
    for (const job of jobs) {
      if (!unattended.has(job.id) || ended.has(job.id) || !ENDED.has(job.status)) continue;
      const live = now - job.updatedAt <= UNATTENDED_SETTLE_LIVE_MS;
      const row = await db.appendEvent({
        ...project, actor: 'run', refId: null, jobId: job.id, type: 'run-ended',
        status: job.status as 'succeeded' | 'failed' | 'cancelled', finishedHidden: live ? !hasFocus() : true,
      });
      if (row.ok) { written++; ended.add(job.id); }
    }
    return written;
  } catch {
    return 0;
  }
}
