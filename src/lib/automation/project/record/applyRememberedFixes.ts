/**
 * Remembered choices put to use (ADR draft-ps-m4-remember): turning one on, binding a run to the choices that were on
 * when it started, and making drafts with them after the run. Pure rules over ports; it imports only `record/` and
 * `context/` modules, so it stays in the `project-record` chunk and never reaches the screens.
 */
import type { Sha256Hex } from '@/lib/automation/core/digest';
import type { ContextHoldReason } from '@/lib/automation/project/context/contextTypes';
import type { RunLimitsV1 } from './lookStates';
import type { ProjectRecordDb } from './projectRecordDb';
import type { RecordEventV1 } from './recordEvents';
import type { ProjectKeyV1 } from './recordPrimitives';
import { decodeRunBinding, fixSetDigestOf, type RunBindingV1, type RunBoundFixV1 } from './recordStores';
import {
  MAX_ACTIVE_REMEMBERED_FIXES, actionDigestOf, rememberedFixRefusal,
  type RememberedFixActionV1, type RememberedFixScopeV1, type RememberedFixV1,
} from './rememberedFix';

/** The two choices the app may repeat by itself. Use Originals and Leave Out are never among them. */
export type RememberedOverride = 'keep-size' | 'smaller-result';

const isRememberedOverride = (value: unknown): value is RememberedOverride => value === 'keep-size' || value === 'smaller-result';

const sameScope = (fix: RememberedFixV1, scope: Extract<RememberedFixScopeV1, { kind: 'hold-reason' }>) =>
  fix.scope.kind === 'hold-reason' && fix.scope.lookMethodId === scope.lookMethodId && fix.scope.reason === scope.reason;

export type TurnOnOutcome =
  | { readonly ok: true; readonly fix: RememberedFixV1 }
  | { readonly ok: false; readonly why: 'refused' | 'already-on' | 'not-saved' };

/**
 * Turn one offered choice on. The caller is a person's tick; nothing else may call it. There is no actor argument:
 * every write here is the person's, and the record store refuses any other actor for these moves.
 */
export async function turnOnRememberedChoice(input: {
  readonly project: ProjectKeyV1; readonly lookMethodId: string; readonly reason: ContextHoldReason;
  readonly override: RememberedOverride; readonly fromEventSeqs: readonly number[]; readonly now: number;
}, db: Pick<ProjectRecordDb, 'readRememberedFixes' | 'proposeRememberedFix' | 'moveRememberedFix'>): Promise<TurnOnOutcome> {
  const scope = { kind: 'hold-reason', lookMethodId: input.lookMethodId, reason: input.reason } as const;
  const action: RememberedFixActionV1 = { kind: 'override', override: input.override };
  // Before any read: a denied pair never reaches the store, not even as a proposal. Leaving text out is never
  // remembered, even though the table allows it for its reason.
  if (!isRememberedOverride(input.override) || rememberedFixRefusal(scope, action) !== null) return { ok: false, why: 'refused' };
  try {
    const { rows } = await db.readRememberedFixes(input.project);
    if (rows.some(fix => fix.state === 'active' && sameScope(fix, scope))) return { ok: false, why: 'already-on' };
    const actionDigest = await actionDigestOf(scope, action);
    let id = rows.find(fix => fix.state === 'proposed' && fix.actionDigest === actionDigest)?.id;
    if (id === undefined) {
      // A forgotten row keeps its id for ever, so the next row of the same choice takes the next number.
      const prefix = `${actionDigest.slice(0, 24)}.`;
      id = `${prefix}${rows.filter(fix => fix.id.startsWith(prefix)).length}`;
      const proposed = await db.proposeRememberedFix({
        project: input.project, id, scope, action, origin: 'inferred', fromEventSeqs: input.fromEventSeqs, by: 'person',
      });
      if (!proposed.ok) return { ok: false, why: 'not-saved' };
    }
    const moved = await db.moveRememberedFix({ project: input.project, id, to: 'active', by: 'person' });
    return moved.ok ? { ok: true, fix: moved.value } : { ok: false, why: 'not-saved' };
  } catch {
    return { ok: false, why: 'not-saved' };
  }
}

/** The active choices a run of this look is bound to: sorted by id, at most MAX_ACTIVE_REMEMBERED_FIXES. */
export function boundFixesFor(fixes: readonly RememberedFixV1[], lookMethodId: string): readonly RunBoundFixV1[] {
  return fixes
    .filter(fix => fix.state === 'active' && fix.scope.kind === 'hold-reason' && fix.scope.lookMethodId === lookMethodId)
    // `confirmedThisRun` is false always: this wave has no screen where a person confirms a choice for a run.
    .map((fix): RunBoundFixV1 => ({ id: fix.id, scope: fix.scope, action: fix.action, actionDigest: fix.actionDigest, confirmedThisRun: false }))
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .slice(0, MAX_ACTIVE_REMEMBERED_FIXES);
}

/**
 * Writes the run's binding once. 'bound' also when a binding already exists: then that one is returned, because
 * another writer got there first and its fix list rules. Any other refusal is 'not-bound', and the run then uses no
 * remembered choice.
 */
export async function bindRunAtStart(input: {
  readonly project: ProjectKeyV1; readonly jobId: string; readonly lookMethodId: string; readonly lookContentDigest: Sha256Hex;
  readonly limits: RunLimitsV1; readonly now: number;
}, db: Pick<ProjectRecordDb, 'readRememberedFixes' | 'writeRunBinding' | 'readRunBinding'>):
  Promise<{ readonly status: 'bound'; readonly binding: RunBindingV1 } | { readonly status: 'not-bound' }> {
  try {
    const fixes = boundFixesFor((await db.readRememberedFixes(input.project)).rows, input.lookMethodId);
    // Exactly the decoder's keys: an extra or optional key would make the store refuse the row.
    const row: RunBindingV1 = {
      v: 1, jobId: input.jobId, projectId: input.project.projectId, projectCreatedAt: input.project.projectCreatedAt,
      lookMethodId: input.lookMethodId, lookContentDigest: input.lookContentDigest, limits: input.limits, fixes,
      fixSetDigest: await fixSetDigestOf(fixes), scope: null, createdAt: input.now,
    };
    if (decodeRunBinding(row) === null) return { status: 'not-bound' };
    const written = await db.writeRunBinding(row);
    if (written.ok) return { status: 'bound', binding: written.value };
    if (written.refusal !== 'already-written') return { status: 'not-bound' };
    const existing = await db.readRunBinding(input.jobId);
    return existing.row ? { status: 'bound', binding: existing.row } : { status: 'not-bound' };
  } catch {
    return { status: 'not-bound' };
  }
}

export interface HeldItem { readonly ordinal: number; readonly refId: string; readonly failureTokens: readonly string[] }

export interface ApplyPorts {
  readonly db: Pick<ProjectRecordDb, 'readRunBinding' | 'readRememberedFixes' | 'readEventsOfType' | 'appendEvent'>;
  /** Items of the run that need the person now and have never been kept. */
  readonly heldItems: (jobId: string) => Promise<readonly HeldItem[]>;
  /** Photos of this project with a kept result from any run. */
  readonly keptRefIds: () => Promise<ReadonlySet<string>>;
  /** Ordinals of this run the person already decided (a choice, Use Originals, Leave Out, a fix). */
  readonly decidedOrdinals: (jobId: string) => Promise<ReadonlySet<number>>;
  /**
   * Review's own entry for these ordinals; resolves with the ordinals that now hold a draft. A photo another tab
   * promoted first comes back missing from the list; it is counted as skipped and never tried again in a loop.
   */
  readonly resolve: (jobId: string, override: RememberedOverride, ordinals: readonly number[], signal?: AbortSignal,
    onProgress?: (done: number, total: number) => void) => Promise<readonly number[]>;
  /**
   * Review's Holds list, for a draft that arrived after its choice was forgotten: it goes back under "need you" the way
   * Forget's Put Back sends it. False when the Hold could not be saved.
   */
  readonly hold: (jobId: string, ordinal: number, refId: string) => boolean;
}

export interface ApplyOutcome {
  /** 'model-not-on-device' is the page runtime's: the look can ask for the object model and it is not in this browser. */
  readonly status: 'applied' | 'no-binding' | 'nothing-bound' | 'stopped' | 'model-not-on-device';
  readonly applied: readonly { readonly fixId: string; readonly ordinal: number }[];
  /**
   * Photos that were candidates but hold no remembered draft (the mark could not be written, or resolve did not
   * promote them), plus one per confirmed Use Originals / Leave Out choice, which this wave has no port to apply.
   */
  readonly skipped: number;
}

/** Every event of one type in the project, read page by page so a long record is never cut short. */
async function eventsOfType(db: ApplyPorts['db'], project: ProjectKeyV1, type: 'choice-made' | 'run-started'): Promise<readonly RecordEventV1[]> {
  const out: RecordEventV1[] = [];
  let afterSeq = 0;
  for (;;) {
    const read = await db.readEventsOfType(project, type, { afterSeq });
    out.push(...read.rows);
    const last = read.rows[read.rows.length - 1];
    if (!read.truncated || !last || last.seq <= afterSeq) return out;
    afterSeq = last.seq;
  }
}

const isAbort = (error: unknown) => error instanceof DOMException && error.name === 'AbortError';

/**
 * After a run: drafts, made with each choice the run was bound to, for its photos that need the person for that
 * choice's reason and have no kept result. Each photo is marked in the record before its draft is made; a photo whose
 * mark cannot be written stays needing the person. Nothing is kept. Safe to call twice: the second call finds the
 * marks and writes nothing.
 */
export async function applyRememberedAfterRun(input: {
  readonly project: ProjectKeyV1; readonly jobId: string; readonly signal?: AbortSignal;
  readonly onProgress?: (done: number, total: number) => void;
}, ports: ApplyPorts): Promise<ApplyOutcome> {
  const { project, jobId, signal } = input;
  const read = await ports.db.readRunBinding(jobId);
  const binding = read.row;
  if (!binding || read.unreadable || binding.jobId !== jobId
    || binding.projectId !== project.projectId || binding.projectCreatedAt !== project.projectCreatedAt) {
    return { status: 'no-binding', applied: [], skipped: 0 };
  }
  // Only a run a person started that stays on this device: checked here from the binding and from the record's own
  // 'run-started' rows, whatever wrote the binding. A watched-folder or scheduled run never uses a remembered choice.
  if (binding.limits.startedBy !== 'person' || binding.limits.leavesDevice !== false) return { status: 'nothing-bound', applied: [], skipped: 0 };
  const starts = await eventsOfType(ports.db, project, 'run-started');
  if (starts.some(event => event.type === 'run-started' && event.jobId === jobId && event.startedBy !== 'person')) {
    return { status: 'nothing-bound', applied: [], skipped: 0 };
  }
  const current = new Map((await ports.db.readRememberedFixes(project)).rows.map(fix => [fix.id, fix] as const));
  let skipped = 0;
  const usable: { readonly fix: RunBoundFixV1; readonly reason: ContextHoldReason; readonly override: RememberedOverride }[] = [];
  for (const fix of binding.fixes) {
    const now = current.get(fix.id);
    // Forgotten (or lapsed) since the run started: not used, whatever the binding says.
    if (!now || now.state !== 'active' || now.actionDigest !== fix.actionDigest) continue;
    // Checked again here, never trusted from the binding: the never-adjust table rules at use too.
    if (rememberedFixRefusal(fix.scope, fix.action) !== null) continue;
    if (fix.action.kind === 'use-original' || fix.action.kind === 'leave-out') {
      // Only ever confirmed by a person for a run a person started, and even then no port applies it this wave.
      if (fix.confirmedThisRun === true) skipped += 1;
      continue;
    }
    if (fix.scope.kind !== 'hold-reason' || fix.action.kind !== 'override' || !isRememberedOverride(fix.action.override)) continue;
    usable.push({ fix, reason: fix.scope.reason, override: fix.action.override });
  }
  if (usable.length === 0) return { status: 'nothing-bound', applied: [], skipped };

  const [held, kept, decided, events] = await Promise.all([
    ports.heldItems(jobId), ports.keptRefIds(), ports.decidedOrdinals(jobId), eventsOfType(ports.db, project, 'choice-made'),
  ]);
  const marked = new Set(events.filter(event => event.type === 'choice-made' && event.jobId === jobId)
    .map(event => (event as Extract<RecordEventV1, { type: 'choice-made' }>).ordinal));
  const taken = new Set<number>();
  const plans = usable.map(entry => {
    const photos = held
      .filter(item => item.failureTokens.length === 1 && item.failureTokens[0] === entry.reason)
      .filter(item => !kept.has(item.refId) && !decided.has(item.ordinal) && !marked.has(item.ordinal) && !taken.has(item.ordinal))
      .sort((a, b) => a.ordinal - b.ordinal);
    for (const item of photos) taken.add(item.ordinal);
    return { ...entry, photos };
  });
  const total = plans.reduce((sum, plan) => sum + plan.photos.length, 0);
  let done = 0;
  input.onProgress?.(0, total);
  const applied: { fixId: string; ordinal: number }[] = [];
  // Read again before each photo and after each resolve: Forget may be pressed while this works (in this tab or another).
  const stillActive = async (fix: RunBoundFixV1) => {
    const row = (await ports.db.readRememberedFixes(project)).rows.find(candidate => candidate.id === fix.id);
    return row?.state === 'active' && row.actionDigest === fix.actionDigest;
  };
  try {
    for (const plan of plans) {
      signal?.throwIfAborted();
      const written: number[] = [];
      let forgotten = false;
      for (const item of plan.photos) {
        signal?.throwIfAborted();
        if (forgotten || !await stillActive(plan.fix)) {
          forgotten = true;
          skipped += 1;
          continue;
        }
        const appended = await ports.db.appendEvent({
          projectId: project.projectId, projectCreatedAt: project.projectCreatedAt, actor: 'remembered', refId: item.refId, jobId,
          type: 'choice-made', ordinal: item.ordinal, reason: plan.reason, outcome: plan.override,
        }).catch(() => null);
        if (appended?.ok) written.push(item.ordinal);
        else skipped += 1;
      }
      const base = done + plan.photos.length - written.length;
      const promoted = written.length === 0 ? new Set<number>() : new Set(await ports.resolve(jobId, plan.override, written, signal,
        step => input.onProgress?.(base + step, total)));
      // Forgotten while its drafts were being made: they go back under "need you" and are not counted as applied.
      const forgottenSince = promoted.size > 0 && !await stillActive(plan.fix);
      const refOf = new Map(plan.photos.map(item => [item.ordinal, item.refId] as const));
      for (const ordinal of written) {
        if (!promoted.has(ordinal)) skipped += 1;
        else if (!forgottenSince) applied.push({ fixId: plan.fix.id, ordinal });
        else {
          try { ports.hold(jobId, ordinal, refOf.get(ordinal)!); } catch { /* A Hold that cannot be saved leaves it a draft. */ }
          skipped += 1;
        }
      }
      done += plan.photos.length;
      input.onProgress?.(done, total);
    }
  } catch (error) {
    if (signal?.aborted || isAbort(error)) return { status: 'stopped', applied, skipped };
    throw error;
  }
  return { status: 'applied', applied, skipped };
}
