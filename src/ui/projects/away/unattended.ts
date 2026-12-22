// A run nobody started: the person's tick per watched folder (or per project schedule), the gate every such run asks
// before it starts, and the record rows it leaves. The tick is an `autonomy-set` row with actor 'person'; only a
// person's click may call `setUnattended` (ADR 0294). The record is reached only through import(), so the project
// page's first load does not carry it. Nothing here imports the hot folder.

import type { Sha256Hex } from '@/lib/automation/core/digest';
import type { ProjectKeyV1 } from '@/lib/automation/project/record/recordPrimitives';
import type { RunLimitsV1 } from '@/lib/automation/project/record/lookStates';
import type { RunBoundFixV1 } from '@/lib/automation/project/record/recordStores';

export type UnattendedStartedBy = 'watch-folder' | 'schedule';
export type UnattendedRefusal = 'not-turned-on' | 'model-not-on-device' | 'nothing-new' | 'refused';
type UnattendedLimits = Extract<RunLimitsV1, { readonly startedBy: UnattendedStartedBy }>;

/** A job as far as settling needs it. `updatedAt` is when the job last moved. */
export interface UnattendedJobFacts {
  readonly id: string;
  readonly status: string;
  readonly updatedAt: number;
}

/** A run found ended later than this after it ended counts as finished while nobody was looking. */
export const UNATTENDED_SETTLE_LIVE_MS = 60_000;

const record = async () => {
  const module = await import('@/lib/automation/project/record/index');
  return { module, db: module.projectRecord() };
};

/** The watched folder's identity: the desktop grant id only. A different folder is a different grant, so it has no tick. */
export async function watchedFolderIdentity(grantId: string): Promise<Sha256Hex> {
  const { recordDigest } = await import('@/lib/automation/project/record/index');
  return recordDigest('folder', { watched: grantId });
}

/** A project's schedule identity: the project key only, so an earlier project with the same id has no tick. */
export async function scheduleIdentity(project: ProjectKeyV1): Promise<Sha256Hex> {
  const { recordDigest } = await import('@/lib/automation/project/record/index');
  return recordDigest('folder', { schedule: project.projectId, createdAt: project.projectCreatedAt });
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

/**
 * The tick, telling a person's `off` (or no tick) from a record that could not be read: neither lets a run start, but
 * only `off` may be treated as the person's own choice.
 */
export async function readUnattendedTick(project: ProjectKeyV1, identity: Sha256Hex): Promise<'on' | 'off' | 'unreadable'> {
  try {
    const { module, db } = await record();
    if (await module.unattendedTurnedOn(db, project, identity)) return 'on';
    const read = await db.readEventsOfType(project, 'autonomy-set');
    return read.unreadable > 0 || read.truncated ? 'unreadable' : 'off';
  } catch {
    return 'unreadable';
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

/**
 * The gate for a run nobody started. It keeps only targets that have no result for the look yet, then asks the
 * record for the tick and `mayStartRun` with limits that cannot send or spend. `targets` keeps the caller's order.
 */
export async function unattendedStart(input: {
  readonly project: ProjectKeyV1;
  readonly startedBy: UnattendedStartedBy;
  readonly identity: Sha256Hex;
  readonly targets: readonly string[];
  readonly newTargets: ReadonlySet<string>;
  readonly modelOnDevice: boolean;
}): Promise<{ readonly ok: true; readonly limits: UnattendedLimits; readonly targets: readonly string[] } | { readonly ok: false; readonly why: UnattendedRefusal }> {
  try {
    const targets = input.targets.filter(id => input.newTargets.has(id));
    if (targets.length === 0) return { ok: false, why: 'nothing-new' };
    const { module, db } = await record();
    const on = await module.unattendedTurnedOn(db, input.project, input.identity);
    if (!on) return { ok: false, why: 'not-turned-on' };
    if (!input.modelOnDevice) return { ok: false, why: 'model-not-on-device' };
    const limits: UnattendedLimits = { startedBy: input.startedBy, leavesDevice: false, spendCeilingMicros: 0 };
    const allowed = module.mayStartRun(
      { limits, targetStates: targets.map(() => 'none' as const) },
      { folderDigest: input.identity, turnedOnFolderDigest: input.identity },
    );
    if (!allowed.ok || allowed.limits.startedBy === 'person') return { ok: false, why: 'refused' };
    return { ok: true, limits: allowed.limits, targets };
  } catch {
    return { ok: false, why: 'refused' };
  }
}

/**
 * Records a run nobody started once its job exists: one `run-started` (actor 'run') and the job's one binding. The
 * binding names no remembered choice: those are used only on runs a person starts on this device, so an unattended
 * binding always writes `fixes: []`, whatever a caller passes. Either write may be refused; the run is left as it is
 * and a reader treats a missing binding as the narrowest limits.
 */
export async function bindUnattendedRun(input: {
  readonly project: ProjectKeyV1;
  readonly jobId: string;
  readonly lookMethodId: string;
  readonly lookContentDigest: Sha256Hex;
  readonly limits: UnattendedLimits;
  readonly targetCount: number;
  readonly now?: number;
}): Promise<{ readonly started: boolean; readonly bound: boolean }> {
  try {
    const { module, db } = await record();
    const started = await db.appendEvent({
      ...input.project, actor: 'run', refId: null, jobId: input.jobId, type: 'run-started',
      lookMethodId: input.lookMethodId, lookContentDigest: input.lookContentDigest, targetCount: input.targetCount, startedBy: input.limits.startedBy,
    });
    const fixes: readonly RunBoundFixV1[] = [];
    const bound = await db.writeRunBinding({
      v: 1, jobId: input.jobId, projectId: input.project.projectId, projectCreatedAt: input.project.projectCreatedAt,
      lookMethodId: input.lookMethodId, lookContentDigest: input.lookContentDigest, limits: input.limits, fixes,
      fixSetDigest: await module.fixSetDigestOf(fixes), scope: null, createdAt: input.now ?? Date.now(),
    });
    return { started: started.ok, bound: bound.ok };
  } catch {
    return { started: false, bound: false };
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
