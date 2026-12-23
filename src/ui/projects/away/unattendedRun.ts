import type { Sha256Hex } from '@/lib/automation/core';
import type { ProjectKeyV1, RunBoundFixV1 } from '@/lib/automation/project/record';
import { type UnattendedStartedBy, type UnattendedLimits, type UnattendedRefusal, record } from '@/ui/projects/away/unattended';

/** A project's schedule identity: the project key only, so an earlier project with the same id has no tick. */
export async function scheduleIdentity(project: ProjectKeyV1): Promise<Sha256Hex> {
  const { recordDigest } = await import('@/lib/automation/project/record/index');
  return recordDigest('folder', { schedule: project.projectId, createdAt: project.projectCreatedAt });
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
}): Promise<{ readonly ok: true; readonly limits: UnattendedLimits; readonly targets: readonly string[]; } | { readonly ok: false; readonly why: UnattendedRefusal; }> {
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
      { folderDigest: input.identity, turnedOnFolderDigest: input.identity }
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
}): Promise<{ readonly started: boolean; readonly bound: boolean; }> {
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
