import { PROJECT_METHOD_JOB_KIND } from './projectMethodTypes';
import type { ProjectMethodExecutionPorts } from './projectMethodExecutor';
import { projectBatchRetentionPreimage } from './projectBatchRetention';
import type { LibraryProject } from '@/lib/library/types';
import type { OpPreset } from '@/engine/ops/presets';

import {
  materializeProjectDocuments,
  runAutomationProjectBatch,
  type AutomationRunCheckpointOptions,
  type AutomationRuntime,
  type AutomationBatchStepCompleted,
  type ProjectDocumentMaterializationDeps,
} from '@/lib/automation/recipe/runtime';
import {
  AutomationJobsDatabase,
  type AutomationJobMutationResult,
  type AutomationJobRecoveredRun,
} from './database';
import {
  executeProjectBatchPlan,
  executeProjectBatchTarget,
  executeAdaptiveProjectBatchTarget,
  prepareProjectBatchCriticEvidence,
  prepareProjectBatchExecution,
} from './projectBatchExecutor';
import { createBatchTargetPreviewCollector } from './batchResultPreviews';
import { decodeProjectBatchPlan } from './projectBatchPlan';
import type { ProjectLookRolloutTargetPortV1 } from './projectLookRolloutPlan';
import {
  checkpointedProjectReportSummary,
  projectBatchPartialReportSummary,
  projectBatchReportSummary,
} from './projectBatchFinishedReport';
import { CREATIVE_SERIES_RUNTIME_COPY } from './creativeSeriesRuntimeCopy';
import { CREATIVE_SERIES_JOB_KIND, PROJECT_LOOK_ROLLOUT_JOB_KIND } from './types';
import type {
  ProjectLookRolloutPlanV1,
  AutomationJobFence,
  AutomationJobPlannerProvenance,
  AutomationJobRecord,
} from './types';
import { AUTOMATION_EXECUTION_ALREADY_EXCLUSIVE, type AutomationExecutionAlreadyExclusive } from '@/lib/automation/recipe/executionGate';

// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Coordinator Contracts           — Options, run results, and lease constants define what a runner may be handed.
//   2. Plan and Ledger Predicates       — Adaptive support and V3 ledger integrity decide what may be claimed at all.
//   3. The Coordinator                  — Claim, checkpointed target loop, reports, cancellation, and controls share one fence.
// Search for "── N." to jump. Readers that parse this file as text: none.
// ─────────────────────────────────────────────────────────────────────────────

export { projectBatchCancellationReportSummary } from './projectBatchReport';
export { projectBatchPartialReportSummary, projectBatchReportSummary } from './projectBatchFinishedReport';

// ── 1. Coordinator Contracts ───────────────────────────────────────────────

export interface AutomationJobCoordinatorOptions {
  database: AutomationJobsDatabase;
  ownerId: string;
  getProject: (projectId: string) => Promise<LibraryProject | null>;
  getRuntime: () => AutomationRuntime | null;
  materialization?: ProjectDocumentMaterializationDeps;
  projectMethod?: ProjectMethodExecutionPorts;
  /** The browser host can yield a newly queued job to a foreground tab. */
  canClaim?: (job: AutomationJobRecord) => boolean;
  /** Runtime seam for deterministic tests; production uses runAutomationProjectBatch. */
  runProjectBatch?: typeof runAutomationProjectBatch;
  /** Observational IDs only; delivery failure cannot change execution or durable outcomes. */
  onChanged?: (jobId: string, options?: { urgent: boolean }) => void;
  leaseMs?: number;
  heartbeatMs?: number;
  /**
   * Runs the lease heartbeat. Absent means the page's `setInterval`, which a hidden page may slow; a timer
   * that keeps time while hidden plugs in here without changing the lease or heartbeat lengths.
   */
  heartbeatTimer?: AutomationJobHeartbeatTimer;
  /** Clock seam for deterministic lease-boundary tests. */
  now?: () => number;
  resolveLookPreset?: (presetId: string) => OpPreset | undefined;
  /** Reader-first rollout gate: an older runner observes but never claims adaptive records. */
  adaptiveExecutionCapability?: boolean;
  /**
   * CR9 — the ONLY thing that makes a `project-look-rollout-v1` job runnable.
   *
   * The durable record says `executionAuthority: 'none'` and means it: without
   * this gate — a fresh tab, a reload, an expired grant, a Stop — the job is
   * never claimed and its remaining targets stay parked. The item ledger is
   * evidence of what happened, never permission to continue.
   */
  projectLookRolloutGate?: ProjectLookRolloutGateV1;
  /** Live joined account/consent projection used by rollout currentness checks. */
  cloudBackupBlocksLocalMutation?: (projectId: string) => boolean;
  /**
   * What keeps a Look run orphaned by a closed tab from continuing in this tab
   * without a person, or `null` when nothing does. Must never prompt: a photo
   * that cannot be read right now is a blocker. Absent means orphans wait for a person.
   */
  findAutoResumeBlocker?: (job: AutomationJobRecord) => Promise<AutoResumeBlocker | null>;
  /**
   * Whether this run was working when the person quit the app, so it waits for their Resume instead of
   * continuing by itself. Absent or throwing means no: a crash or forced kill still continues when safe.
   */
  stoppedByQuit?: (job: AutomationJobRecord) => boolean;
  /**
   * The lock on the open documents, taken by the caller that already holds the run-host lock (never the other way
   * round; see `AutomationExecutionLock`). It covers recovery, cleanup and the claim for every job, and the whole run
   * of a job that drives the editor. A saved Look makes its photos off the page and stores them as results, so it
   * lets this lock go once claimed. Absent means the caller already holds whatever the run needs.
   */
  editorGate?: { runExclusive<T>(work: () => Promise<T>): Promise<T> };
}

/** The lease heartbeat's timer: `set` starts a repeating tick, `clear` stops it with the handle `set` returned. */
export interface AutomationJobHeartbeatTimer {
  set(tick: () => void, ms: number): unknown;
  clear(handle: unknown): void;
}

const PAGE_HEARTBEAT_TIMER: AutomationJobHeartbeatTimer = {
  set: (tick, ms) => setInterval(tick, ms),
  clear: (handle) => clearInterval(handle as ReturnType<typeof setInterval>),
};

/** Why an orphaned Look run was left Stopped for a person instead of continuing. */
const AUTO_RESUME_REFUSALS = ['uncertain-ledger', 'attempt-limit', 'no-progress', 'control-pending', 'stopped-by-quit',
  'photos-need-access', 'photo-gone', 'project-gone', 'library-unreadable',
  // Only in notes stored before 29 December 2026, when it stood for any of the four above.
  'sources-need-access'] as const;
export type AutoResumeRefusal = typeof AUTO_RESUME_REFUSALS[number];
/** What the run needs and does not have here, as `findAutoResumeBlocker` answers it. */
export type AutoResumeBlocker = Extract<AutoResumeRefusal, 'photos-need-access' | 'photo-gone' | 'project-gone' | 'library-unreadable' | 'uncertain-ledger'>;

export const AUTO_RESUME_ACTOR = 'automatic-recovery';
export const AUTO_RESUME_CONTINUED_MESSAGE = 'Continued after the tab closed.';
const AUTO_RESUME_REFUSAL_PREFIX = 'Not continued after the tab closed: ';

/** The info event left on a run that stays Stopped; the refusal code ends it so a screen can read it back. */
export function autoResumeRefusalMessage(refusal: AutoResumeRefusal): string {
  return `${AUTO_RESUME_REFUSAL_PREFIX}${refusal}`;
}

/** The refusal recorded by `autoResumeRefusalMessage`, or `null` for any other event text. */
export function autoResumeRefusalFromMessage(message: string): AutoResumeRefusal | null {
  if (!message.startsWith(AUTO_RESUME_REFUSAL_PREFIX)) return null;
  const code = message.slice(AUTO_RESUME_REFUSAL_PREFIX.length);
  return AUTO_RESUME_REFUSALS.find((refusal) => refusal === code) ?? null;
}
/** A crash loop stops here: at most this many automatic resumes in a row that settle no photo. */
const MAX_AUTO_RESUMES_WITHOUT_PROGRESS = 2;

/** CR9 — the in-memory grant, seen by the coordinator as three questions. */
export interface ProjectLookRolloutGateV1 {
  /** Is a live, unexpired grant bound to this exact job right now? */
  hasLiveGrant(jobId: string): boolean;
  prepareSeriesTarget?: (jobId: string, plan: import('./types').AutomationJobPlan, project: LibraryProject | null, items: readonly import('./types').AutomationJobItem[], refId: string, port: ProjectLookRolloutTargetPortV1) => ReturnType<import('./creativeSeriesJobPort').CreativeSeriesLiveExecutionV1['prepareTarget']>;
  /** Spend one count on one exact target. `false` means do not mutate it. */
  claimTarget(jobId: string, documentRefId: string, rehearsalDigest?: string, scope?: ProjectLookRolloutPlanV1): boolean;
  /** The per-target Library operations, or `null` when they are unavailable. */
  createTargetPort(jobId: string): ProjectLookRolloutTargetPortV1 | null;
  revoke(jobId: string, reason: string): void;
}

export type AutomationCoordinatorRunResult =
  | { status: 'ran'; jobId: string }
  | { status: 'idle' | 'blocked' | 'ineligible'; jobId?: string }
  | { status: 'lost-fence'; jobId: string };

const DEFAULT_LEASE_MS = 12_000;
const DEFAULT_HEARTBEAT_MS = 3_000;
const PROGRESS_EVENT_INTERVAL = 25;
const RESERVED_TERMINAL_ARTIFACT_SLOTS = 1;
const RESERVED_SYSTEM_EVENT_SLOTS = 4;
const GARBAGE_COLLECTION_INTERVAL_MS = 30_000;

/** Current writer supports only the measured opacity proof family. */
// ── 2. Plan and Ledger Predicates ──────────────────────────────────────────

function adaptivePlanSupported(job: AutomationJobRecord): boolean {
  const decoded = decodeProjectBatchPlan(job.plan);
  const envelope = decoded?.goalEnvelopeSnapshot;
  if (!decoded || !envelope || decoded.approvedCanaryDocumentRefId === null
    || !decoded.documentRefIds.includes(decoded.approvedCanaryDocumentRefId)
    || envelope.maxMutationsPerTarget !== 1 || envelope.measurement.scope !== 'active-layer'
    || envelope.measurement.maxSamples !== 1 || envelope.measurement.metrics.length !== 1
    || envelope.measurement.metrics[0] !== 'opacity-basis-points'
    || envelope.operations.length !== 1 || envelope.operations[0]?.operation !== 'set-layer-opacity'
    || envelope.operations[0].parameterBounds.length !== 1
    || envelope.operations[0].parameterBounds[0]?.key !== 'opacityBps'
    || envelope.operations[0].parameterBounds[0]?.min !== 1
    || envelope.operations[0].parameterBounds[0]?.max !== 9_999
    || envelope.requiredPostconditions.length !== 1
    || envelope.requiredPostconditions[0]?.metric !== 'opacity-basis-points'
    || envelope.requiredPostconditions[0]?.comparator !== 'gte'
    || envelope.requiredPostconditions[0]?.value !== 1
    || envelope.requiredPostconditions[0]?.tolerance !== 0) return false;
  return decoded.recipe.steps.length === 1 && decoded.recipe.steps[0]?.type === 'export'
    && decoded.recipe.steps[0].export.format === 'png'
    && decoded.recipe.steps[0].export.scale === 1
    && decoded.recipe.steps[0].export.background === 'transparent'
    && decoded.recipe.steps[0].export.fileSuffix === 'adaptive';
}

function shouldRecordBatchProgress(
  completed: number,
  total: number,
  emitted: number,
  maxEvents: number,
): boolean {
  if (emitted >= maxEvents) return false;
  return (
    completed === 1 ||
    completed === total ||
    completed % PROGRESS_EVENT_INTERVAL === 0
  );
}

function failureMessage(error: unknown): string {
  const message =
    error instanceof Error ? error.message : 'Automation job failed.';
  return message.slice(0, 2_000);
}

function exportMimeType(format: string): string {
  return format === 'jpeg'
    ? 'image/jpeg'
    : format === 'avif'
      ? 'image/avif'
      : `image/${format}`;
}

function mutationIsCurrent(result: AutomationJobMutationResult): boolean {
  return result.status === 'updated';
}

function mutationLostFence(result: AutomationJobMutationResult): boolean {
  return (
    result.status === 'fenced' ||
    result.status === 'missing' ||
    result.status === 'corrupt'
  );
}

/**
 * The V3 item ledger is the resume authority. A malformed or stale ledger
 * must never be mistaken for an empty/successful batch: that could either
 * skip work silently or replay a target whose side effects are unknown.
 */
function batchLedgerProblem(
  job: Extract<AutomationJobRecord, { status: 'running' }>,
  items: Awaited<ReturnType<AutomationJobsDatabase['listItems']>>,
  requireTerminal: boolean,
): string | null {
  const summary = job.batchSummary;
  if (!summary) return 'The batch checkpoint ledger is unavailable.';
  if (items.corruptCount > 0)
    return 'The batch checkpoint ledger contains corrupt targets.';
  const attachments = job.plan.attachments.filter(
    (entry): entry is Extract<typeof entry, { kind: 'project-document' }> =>
      entry.kind === 'project-document',
  );
  if (
    items.items.length !== summary.total ||
    attachments.length !== summary.total
  )
    return 'The batch checkpoint ledger target count does not match the approved plan.';
  let succeeded = 0;
  let skipped = 0;
  let exported = 0;
  let runningOrdinal: number | null = null;
  let uncertainOrdinal: number | null = null;
  for (let ordinal = 0; ordinal < summary.total; ordinal += 1) {
    const item = items.items[ordinal];
    const attachment = attachments[ordinal];
    if (
      !item ||
      !attachment ||
      item.jobId !== job.id ||
      item.ordinal !== ordinal ||
      item.attachmentId !== attachment.id ||
      item.documentRefId !== attachment.documentRefId
    ) {
      return 'The batch checkpoint ledger does not match the approved target order.';
    }
    // An active or uncertain target may already have initiated a download.
    // Its receipt remains part of the truthful batch total even though the
    // target cannot safely be replayed.
    exported += item.exportCount;
    if (item.status === 'succeeded') {
      succeeded += 1;
    } else if (item.status === 'skipped') skipped += 1;
    else if (item.status === 'running') {
      if (runningOrdinal !== null)
        return 'The batch checkpoint ledger has more than one active target.';
      runningOrdinal = ordinal;
    } else if (item.status === 'uncertain') {
      if (uncertainOrdinal !== null)
        return 'The batch checkpoint ledger has more than one uncertain target.';
      uncertainOrdinal = ordinal;
    }
  }
  const completed = succeeded + skipped;
  if (
    summary.nextOrdinal !== completed ||
    summary.completed !== completed ||
    summary.processed !== succeeded ||
    summary.skipped !== skipped ||
    summary.exported !== exported
  ) {
    return 'The batch checkpoint totals do not match the confirmed target ledger.';
  }
  if (
    runningOrdinal !== summary.activeOrdinal ||
    (runningOrdinal !== null && runningOrdinal !== completed)
  ) {
    return 'The batch checkpoint active target does not match the target ledger.';
  }
  if (
    summary.resumeSafety === 'safe' &&
    (runningOrdinal !== null ||
      uncertainOrdinal !== null ||
      summary.activeOrdinal !== null)
  ) {
    return 'The batch checkpoint ledger is not safely resumable.';
  }
  if (
    summary.resumeSafety === 'uncertain' &&
    (runningOrdinal !== null ||
      uncertainOrdinal !== completed ||
      summary.activeOrdinal !== null)
  ) {
    return 'The batch checkpoint uncertainty does not match the target ledger.';
  }
  for (let ordinal = 0; ordinal < summary.total; ordinal += 1) {
    const status = items.items[ordinal]!.status;
    if (ordinal < completed && status !== 'succeeded' && status !== 'skipped')
      return 'The batch checkpoint ledger terminal prefix is not contiguous.';
    if (
      ordinal === completed &&
      (status === 'running' || status === 'uncertain')
    )
      continue;
    if (ordinal >= completed && status !== 'pending')
      return 'The batch checkpoint ledger terminal prefix is not contiguous.';
  }
  if (!requireTerminal) return null;
  if (
    summary.activeOrdinal !== null ||
    summary.resumeSafety !== 'safe' ||
    summary.nextOrdinal !== summary.total ||
    runningOrdinal !== null ||
    uncertainOrdinal !== null
  ) {
    return 'The batch checkpoint ledger has a target without a confirmed terminal result.';
  }
  return null;
}

/**
 * Browser-neutral foreground worker. The jobs DB claim/fence is the authority
 * for origin-wide exclusivity; this class intentionally owns no UI state.
 */
// ── 3. The Coordinator ─────────────────────────────────────────────────────

export class AutomationJobCoordinator {
  private readonly leaseMs: number;
  private readonly heartbeatMs: number;
  private readonly now: () => number;
  private running = false;
  private changedTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly pendingChangedJobIds = new Set<string>();
  private changeObserver: AutomationJobCoordinatorOptions['onChanged'];
  private changeObserverGeneration = 0;
  private lastGarbageCollectionAt: number | null = null;
  private methodPreparation: { jobId: string; fence: AutomationJobFence; controller: AbortController } | null = null;
  private readonly autoResumeRefusals = new Map<string, AutoResumeRefusal>();
  private readonly autoResumeNotePending = new Set<string>();

  constructor(private readonly options: AutomationJobCoordinatorOptions) {
    if (!options.ownerId)
      throw new Error('Automation job coordinator requires an owner id.');
    this.leaseMs = options.leaseMs ?? DEFAULT_LEASE_MS;
    this.heartbeatMs = options.heartbeatMs ?? DEFAULT_HEARTBEAT_MS;
    this.now = options.now ?? Date.now;
    this.changeObserver = options.onChanged;
    if (
      !Number.isFinite(this.leaseMs) ||
      this.leaseMs <= 0 ||
      !Number.isFinite(this.heartbeatMs) ||
      this.heartbeatMs <= 0
    ) {
      throw new Error('Automation job coordinator timings must be positive.');
    }
  }

  /**
   * Pass `AUTOMATION_EXECUTION_ALREADY_EXCLUSIVE` only from inside
   * `automationRunHostGate.runExclusive`: it tells recovery that no other
   * owner can hold a live runner, so another owner's running job is
   * interrupted at once (`recoverStaleRunning({ exclusiveOwnerId })`).
   *
   * Recovery also needs `editorGate`: a tab still open on a build without the
   * run-host lock holds the editor lock for its whole run, and must finish
   * before its running job may be taken for an orphan.
   */
  async runNext(exclusive?: AutomationExecutionAlreadyExclusive): Promise<AutomationCoordinatorRunResult> {
    if (this.running) return { status: 'blocked' };
    this.running = true;
    try {
      const { editorGate } = this.options;
      const step = editorGate
        ? await editorGate.runExclusive(() => this.claimNext(exclusive))
        : await this.claimNext(exclusive);
      return 'look' in step ? await this.runClaimed(step.look, step.fence) : step;
    } finally {
      this.running = false;
    }
  }

  /**
   * Recovers, cleans up and claims the next job. A claimed Look run is handed back for the caller to run once the
   * editor lock is free; every other kind drives the editor, so it runs here, inside the lock.
   */
  private async claimNext(exclusive?: AutomationExecutionAlreadyExclusive):
  Promise<AutomationCoordinatorRunResult | { look: AutomationJobRecord; fence: AutomationJobFence }> {
    let orphanedLookRuns = null as AutomationJobRecoveredRun[] | null;
    if (exclusive === AUTOMATION_EXECUTION_ALREADY_EXCLUSIVE) {
      const exclusiveOwnerId = this.options.ownerId;
      if (this.options.findAutoResumeBlocker && this.options.projectMethod) {
        // The control each run carried is read inside its recovery
        // transaction, so a Stop that lands just before recovery is kept.
        orphanedLookRuns = (await this.options.database.recoverStaleRunningReporting({ exclusiveOwnerId })).runs
          .filter((run) => run.kind === PROJECT_METHOD_JOB_KIND && run.ownerId !== exclusiveOwnerId && run.status === 'interrupted');
      } else await this.options.database.recoverStaleRunning({ exclusiveOwnerId });
    } else await this.options.database.recoverStaleRunning();
    // The provider holds the run-host lock around the entire runNext call.
    // Keep cleanup in that same lock window: otherwise a second tab could
    // prune receipts while this worker is recovering, choosing, or executing
    // a candidate. The editor lock, held here too, keeps the sweep apart from
    // a document change that is writing the same stores. Avoid re-running
    // bounded cleanup for every completed job in the provider's pump loop.
    const now = this.now();
    if (
      this.lastGarbageCollectionAt === null ||
      now - this.lastGarbageCollectionAt >= GARBAGE_COLLECTION_INTERVAL_MS
    ) {
      // The memory and mask store sweep is loaded here rather than inside
      // garbageCollect, so the Method Keep worker (which bundles the jobs
      // database) does not carry those stores.
      await import('@/lib/automation/project/memory/maintenance').then((module) => module.collectLocalAutomationStores()).catch(() => undefined);
      await this.options.database.garbageCollect();
      this.lastGarbageCollectionAt = now;
    }
    const listing = await this.options.database.list();
    // Interrupted records are not candidates: a person resumes or reviews
    // them after an uncertain side effect. The one exception (draft ADR
    // pn2-auto-resume): a Look run this call just took over from a closed
    // tab, at a safe ledger boundary, is resumed here before candidates are
    // chosen, so the same claim path below picks it up.
    const jobs = orphanedLookRuns && orphanedLookRuns.length > 0
      ? await this.autoResumeOrphans(orphanedLookRuns, listing.jobs)
      : listing.jobs;
    const queuedProjectJobs = jobs
      .filter(
        (job) =>
          job.status === 'queued' && (job.plan.kind === 'project-batch-v1' || job.plan.kind === PROJECT_METHOD_JOB_KIND && !!this.options.projectMethod)
          && (job.notBeforeAt === undefined || job.notBeforeAt <= now),
      );
    // CR9 — a rollout job becomes a candidate only while its session grant
    // is alive in THIS tab. Everything else about it — the plan, the ledger,
    // the receipts — survives a reload; the permission does not.
    const grantedRollouts = jobs.filter(
      (job) => job.status === 'queued' && (job.plan.kind === PROJECT_LOOK_ROLLOUT_JOB_KIND || job.plan.kind === CREATIVE_SERIES_JOB_KIND)
        && (job.notBeforeAt === undefined || job.notBeforeAt <= now)
        && this.options.projectLookRolloutGate?.hasLiveGrant(job.id) === true,
    );
    const unsupportedAdaptive = queuedProjectJobs.find((job) => job.plan.goalEnvelopeSnapshot !== undefined && (this.options.adaptiveExecutionCapability !== true || !adaptivePlanSupported(job)));
    const candidate = [
      ...queuedProjectJobs
        .filter((job) => (job.plan.goalEnvelopeSnapshot === undefined) || (this.options.adaptiveExecutionCapability === true && adaptivePlanSupported(job))),
      ...grantedRollouts,
    ]
      .filter(job => job.attempts.length < this.options.database.policy.maxAttemptsPerJob)
      .sort(
        (left, right) =>
          left.createdAt - right.createdAt || left.id.localeCompare(right.id),
      )[0];
    // Keep an unsupported record queued: its source cannot be replayed or
    // silently downgraded by a rollback reader.
    if (!candidate) return unsupportedAdaptive
      ? { status: 'blocked', jobId: unsupportedAdaptive.id }
      : { status: 'idle' };
    // Keep a queued job queued while the editor surface is temporarily absent.
    if (candidate.plan.kind !== PROJECT_METHOD_JOB_KIND && !this.options.getRuntime())
      return { status: 'blocked', jobId: candidate.id };
    if (this.options.canClaim?.(candidate) === false) return { status: 'ineligible', jobId: candidate.id };
    const claim = await this.options.database.claim(
      candidate.id,
      this.options.ownerId,
      this.leaseMs,
    );
    if (claim.status === 'blocked' || claim.status === 'busy')
      return { status: 'blocked', jobId: candidate.id };
    if (claim.status !== 'claimed')
      return { status: 'ineligible', jobId: candidate.id };
    this.changed(candidate.id);
    if (this.autoResumeNotePending.delete(candidate.id)) {
      try {
        await this.options.database.appendEvent(candidate.id, claim.fence, { type: 'info', message: AUTO_RESUME_CONTINUED_MESSAGE });
      } catch {
        // The note is a record for the person, not a condition of running.
      }
    }
    return claim.job.plan.kind === PROJECT_METHOD_JOB_KIND
      ? { look: claim.job, fence: claim.fence }
      : this.runClaimed(claim.job, claim.fence);
  }

  /** The reason the last automatic resume of this job was refused in this tab, if any. */
  autoResumeRefusal(jobId: string): AutoResumeRefusal | null {
    return this.autoResumeRefusals.get(jobId) ?? null;
  }

  /**
   * Continues the Look runs whose tab died, only where a person's Resume would
   * be safe and no photo needs a permission prompt. Every other orphan stays
   * interrupted for a person, with the refusal kept for the screen.
   */
  private async autoResumeOrphans(
    orphans: readonly AutomationJobRecoveredRun[],
    jobs: readonly AutomationJobRecord[],
  ): Promise<AutomationJobRecord[]> {
    const next = [...jobs];
    for (const orphan of orphans) {
      const index = next.findIndex((job) => job.id === orphan.jobId);
      const job = next[index];
      if (!job || job.plan.kind !== PROJECT_METHOD_JOB_KIND) continue;
      // Anything since recovery (a Stop pressed on the interrupted run) is the person's.
      const refusal = job.status !== 'interrupted' || job.updatedAt !== orphan.updatedAt
        ? 'control-pending'
        : await this.autoResumeRefusalFor(job, orphan.controlBeforeRecovery);
      if (refusal) {
        await this.refuseAutoResume(job.id, refusal, job.status === 'interrupted' ? job.updatedAt : null);
        continue;
      }
      let result: AutomationJobMutationResult;
      try {
        result = await this.options.database.resumeOrphanedRun(job.id, orphan.updatedAt, AUTO_RESUME_ACTOR);
      } catch {
        continue;
      }
      if (result.status !== 'updated') {
        await this.refuseAutoResume(job.id, 'control-pending', null);
        continue;
      }
      this.autoResumeRefusals.delete(job.id);
      this.autoResumeNotePending.add(job.id);
      next[index] = result.job;
      this.changed(job.id);
    }
    return next;
  }

  private async refuseAutoResume(jobId: string, refusal: AutoResumeRefusal, interruptedAt: number | null): Promise<void> {
    this.autoResumeRefusals.set(jobId, refusal);
    if (interruptedAt !== null) {
      try {
        await this.options.database.appendInterruptedRunNote(jobId, interruptedAt, autoResumeRefusalMessage(refusal));
      } catch {
        // The note is a record for the person; the run stays Stopped either way.
      }
    }
    this.changed(jobId);
  }

  /**
   * Counts the latest run attempts, newest first, that ended because their tab
   * died and settled no photo, from the stored record alone so a reload does
   * not reset it. The person's own start is the first; each further one is an
   * automatic resume that made no progress.
   */
  private async interruptedAttemptsWithoutProgress(job: AutomationJobRecord): Promise<number> {
    const items = await this.options.database.listItems(job.id);
    let count = 0;
    for (let index = job.attempts.length - 1; index >= 0; index -= 1) {
      const attempt = job.attempts[index]!;
      if (attempt.status !== 'interrupted') break;
      const progressed = items.items.some((item) => (item.status === 'succeeded' || item.status === 'skipped')
        && item.endedAt !== null && item.endedAt >= attempt.startedAt && item.endedAt <= attempt.endedAt);
      if (progressed) break;
      count += 1;
    }
    return count;
  }

  private async autoResumeRefusalFor(
    job: AutomationJobRecord,
    controlAtDeath: AutomationJobRecord['control']['kind'],
  ): Promise<AutoResumeRefusal | null> {
    // A Stop or Cancel the person asked for outlives the tab that would have honoured it.
    if (controlAtDeath !== 'none' || job.control.kind !== 'none') return 'control-pending';
    // Ahead of the ledger: a quit is the reason the person knows, whatever else the run would need.
    if (this.wasStoppedByQuit(job)) return 'stopped-by-quit';
    if (job.batchSummary?.resumeSafety !== 'safe' || job.batchSummary.activeOrdinal !== null) return 'uncertain-ledger';
    if (job.attempts.length >= this.options.database.policy.maxAttemptsPerJob) return 'attempt-limit';
    if (await this.interruptedAttemptsWithoutProgress(job) > MAX_AUTO_RESUMES_WITHOUT_PROGRESS) return 'no-progress';
    try {
      return await this.options.findAutoResumeBlocker?.(job) ?? null;
    } catch {
      return 'library-unreadable';
    }
  }

  private wasStoppedByQuit(job: AutomationJobRecord): boolean {
    try {
      return this.options.stoppedByQuit?.(job) === true;
    } catch {
      return false;
    }
  }

  /** Replacing the presentation owner retires queued delivery, never admitted execution. */
  setChangeObserver(observer: AutomationJobCoordinatorOptions['onChanged']): void {
    this.changeObserverGeneration += 1;
    this.changeObserver = observer;
    if (this.changedTimer !== null) clearTimeout(this.changedTimer);
    this.changedTimer = null;
    this.pendingChangedJobIds.clear();
  }

  observeProjectMethodControl(job: AutomationJobRecord): void {
    const active = this.methodPreparation;
    if (!active || active.jobId !== job.id || job.status !== 'running'
      || job.lease.ownerId !== active.fence.ownerId || job.lease.fencingEpoch !== active.fence.fencingEpoch) return;
    if (job.control.kind === 'pause' || job.control.kind === 'cancel') active.controller.abort();
  }

  private deliverChange(
    jobId: string,
    urgent: boolean,
    generation = this.changeObserverGeneration,
  ): void {
    if (generation !== this.changeObserverGeneration) return;
    try {
      this.changeObserver?.(jobId, { urgent });
    } catch {
      // Only onChanged is observational. Receipt writers and durable fence
      // operations retain their own failure paths outside this boundary.
    }
  }

  private changed(
    jobId: string,
    urgency: 'urgent' | 'coalesced' = 'urgent',
    delayMs = 75,
  ): void {
    if (!this.changeObserver) return;
    if (urgency === 'urgent') {
      this.pendingChangedJobIds.delete(jobId);
      this.deliverChange(jobId, true);
      return;
    }
    this.pendingChangedJobIds.add(jobId);
    if (this.changedTimer !== null) return;
    const generation = this.changeObserverGeneration;
    this.changedTimer = setTimeout(() => {
      if (generation !== this.changeObserverGeneration) return;
      this.changedTimer = null;
      const pending = [...this.pendingChangedJobIds];
      this.pendingChangedJobIds.clear();
      for (const pendingJobId of pending)
        this.deliverChange(pendingJobId, false, generation);
    }, delayMs);
  }

  private async finalizeCheckpointedCancellation(
    jobId: string,
    fence: AutomationJobFence,
    reason: string,
    projectName?: string,
  ): Promise<AutomationJobMutationResult> {
    this.options.projectLookRolloutGate?.revoke(jobId, 'stopped');
    return this.options.database.finalizeProjectBatchCancellation(
      jobId,
      fence,
      reason,
      projectName,
    );
  }

  /** V3 ledger path: each target is committed before the next source is materialized. */
  private async runCheckpointed(
    job: Extract<AutomationJobRecord, { status: 'running' }>,
    fence: AutomationJobFence,
  ): Promise<AutomationCoordinatorRunResult> {
    if (!job.batchSummary) return { status: 'ineligible', jobId: job.id };
    let stop: 'cancelled' | 'lost-fence' | null = null;
    const methodStop = job.plan.kind === PROJECT_METHOD_JOB_KIND ? new AbortController() : null;
    const methodPreparation = methodStop ? new AbortController() : null;
    let methodLeaseDeadline = job.lease.expiresAt;
    if (methodPreparation) this.methodPreparation = { jobId: job.id, fence, controller: methodPreparation };
    let renewalInFlight: Promise<
      Extract<AutomationJobRecord, { status: 'running' }>
    > | null = null;
    let recordedExportArtifacts = job.artifacts.filter(
      (artifact) => artifact.kind === 'file-export',
    ).length;
    const maxRecordedExportArtifacts = Math.max(
      0,
      this.options.database.policy.maxArtifactsPerJob -
        RESERVED_TERMINAL_ARTIFACT_SLOTS,
    );
    let emittedProgressEvents = 0;
    const maxProgressEvents = Math.max(
      0,
      this.options.database.policy.maxEventsPerJob -
        RESERVED_SYSTEM_EVENT_SLOTS -
        job.nextEventSequence,
    );
    const renewDurably = (): Promise<
      Extract<AutomationJobRecord, { status: 'running' }>
    > => {
      if (renewalInFlight) return renewalInFlight;
      renewalInFlight = (async () => {
        try {
          const renewed = await this.options.database.renewLease(
            job.id,
            fence,
            this.leaseMs,
          );
          if (renewed.status !== 'updated') {
            stop = 'lost-fence';
            throw new Error('The automation job lease was lost.');
          }
          if (renewed.job.lease === null) {
            stop = 'lost-fence';
            throw new Error('The automation job lease was lost.');
          }
          methodLeaseDeadline = renewed.job.lease.expiresAt;
          if (methodPreparation) this.observeProjectMethodControl(renewed.job);
          return renewed.job;
        } catch (error) {
          // Storage trouble means we can no longer prove our fence. Never let
          // a later runner checkpoint or export proceed optimistically.
          if (stop === null) stop = 'lost-fence';
          throw error;
        }
      })().finally(() => {
        renewalInFlight = null;
      });
      return renewalInFlight;
    };
    const renewAndObserve = async (
      cancellationMode:
        'normal' | 'defer-external-receipt' | 'target-boundary' = 'normal',
    ): Promise<void> => {
      const renewed = await renewDurably();
      // Apply cancellation policy per observer, not per shared underlying
      // renewal. A heartbeat may share its IDB request with a completed export
      // receipt; it must not make that receipt inherit the heartbeat's stricter
      // cancellation behavior.
      if (renewed.control.kind === 'cancel') {
        if (cancellationMode === 'target-boundary') return;
        stop = 'cancelled';
        if (cancellationMode === 'normal')
          throw new Error('The automation job was canceled.');
      }
    };
    const guard = {
      assertActive: (): void => {
        if (stop === 'cancelled')
          throw new Error('The automation job was canceled.');
        if (stop === 'lost-fence') {
          stop = 'lost-fence';
          throw new Error('The automation job lease was lost.');
        }
      },
      checkpoint: (options?: AutomationRunCheckpointOptions) =>
        renewAndObserve(
          options?.afterExternalSideEffect
            ? 'defer-external-receipt'
            : 'normal',
        ),
    };
    const requireMutation = (
      result: AutomationJobMutationResult,
      operation: string,
    ): void => {
      if (result.status === 'updated') return;
      if (mutationLostFence(result)) {
        stop = 'lost-fence';
        throw new Error('The automation job lease was lost.');
      }
      throw new Error(`The automation job could not ${operation}.`);
    };
    const heartbeatTimer = this.options.heartbeatTimer ?? PAGE_HEARTBEAT_TIMER;
    const heartbeat = heartbeatTimer.set(() => {
      void renewAndObserve().catch(error => methodStop?.abort(error));
    }, this.heartbeatMs);
    try {
      if (job.plan.kind === PROJECT_METHOD_JOB_KIND) {
        if (!this.options.projectMethod) throw new Error('Local method execution is unavailable.');
        const { runProjectMethodJob } = await import('./projectMethodExecutor');
        const projectMethod = this.options.projectMethod;
        await runProjectMethodJob(job, fence, this.options.database, projectMethod, this.options.getProject, {
          ...guard, signal: methodStop?.signal,
          // The write transaction checks the live fence and control. With a recent lease, a second lease write
          // beside every candidate adds contention without giving the commit any further authority.
          checkpoint: projectMethod.browserWorker ? async () => {
            guard.assertActive();
            if (methodLeaseDeadline - this.now() <= this.heartbeatMs) await guard.checkpoint();
          } : guard.checkpoint,
        }, methodPreparation ? { signal: methodPreparation.signal, onProgress: () => this.changed(job.id, 'coalesced', 150) } : undefined);
        this.changed(job.id);
        return { status: 'ran', jobId: job.id };
      }
      // Read the durable phase before looking up a project or materializing a
      // source. A crash after the final target was committed leaves a fully
      // executed batch whose only remaining work is its local metadata report;
      // that recovery must not fail (or replay) because a source was deleted.
      const claimed = await this.options.database.load(job.id);
      if (claimed.job?.status !== 'running')
        return { status: 'lost-fence', jobId: job.id };
      const claimedBatchPhase = claimed.job.steps.find(
        (step) => step.id === 'run-batch',
      );
      if (claimedBatchPhase?.status === 'succeeded') {
        if (claimed.job.control.kind === 'cancel') {
          requireMutation(
            await this.finalizeCheckpointedCancellation(
              job.id,
              fence,
              'Canceled at the final target boundary.',
              claimed.job.plan.target.kind === 'project'
                ? claimed.job.plan.target.projectName
                : undefined,
            ),
            'cancel the batch',
          );
          this.changed(job.id);
          return { status: 'ran', jobId: job.id };
        }
        const terminalLedger = await this.options.database.listItems(job.id);
        const terminalLedgerProblem = batchLedgerProblem(
          claimed.job,
          terminalLedger,
          true,
        );
        if (terminalLedgerProblem) throw new Error(terminalLedgerProblem);
        if (
          !(claimed.job.plan.kind === 'project-batch-v1' || (claimed.job.plan.kind === PROJECT_LOOK_ROLLOUT_JOB_KIND || claimed.job.plan.kind === CREATIVE_SERIES_JOB_KIND)) ||
          claimed.job.plan.target.kind !== 'project'
        ) {
          return { status: 'ineligible', jobId: job.id };
        }
        const summary = claimed.job.batchSummary;
        if (!summary) return { status: 'ineligible', jobId: job.id };
        const skippedReasons = terminalLedger.items
          .filter(
            (item) => item.status === 'skipped' && item.skipReason !== null,
          )
          .map((item) => item.skipReason!);
        const reportPhase = claimed.job.steps.find(
          (step) => step.id === 'record-report',
        );
        if (reportPhase?.status === 'pending') {
          requireMutation(
            await this.options.database.updateStep(
              job.id,
              fence,
              'record-report',
              { status: 'running' },
            ),
            'start the report',
          );
        } else if (
          reportPhase?.status !== 'running' &&
          reportPhase?.status !== 'succeeded'
        ) {
          return { status: 'ineligible', jobId: job.id };
        }
        const withReportPhase = await this.options.database.load(job.id);
        const hasReport =
          withReportPhase.job?.artifacts.some(
            (artifact) =>
              artifact.kind === 'report' && artifact.id === `report:${job.id}`,
          ) ?? false;
        if (!hasReport) {
          const createdAt = Date.now();
          requireMutation(
            await this.options.database.appendArtifact(job.id, fence, {
              kind: 'report',
              id: `report:${job.id}`,
              name: 'Project Batch Report',
              summary: checkpointedProjectReportSummary(
                {
                  projectName:
                    claimed.job.plan.target.projectName ?? 'Deleted Project',
                  projectId: claimed.job.plan.target.projectId,
                  recipeName: claimed.job.plan.recipeSnapshot.name,
                  processed: summary.processed,
                  skipped: summary.skipped,
                  exports: summary.exported,
                  skippedReasons,
                  completedAt: createdAt,
                  ...(claimed.job.plan.plannerProvenance
                    ? { plannerProvenance: claimed.job.plan.plannerProvenance }
                    : {}),
                  ...(claimed.job.plan.projectMissionScope !== undefined
                    ? { omitPlannerFingerprint: true }
                    : {}),
                },
                claimed.job.plan.kind,
              ),
              metrics: {
                processed: summary.processed,
                skipped: summary.skipped,
                exported: summary.exported,
              },
              createdAt,
            }),
            'record the report',
          );
        }
        const reportAfterAppend = await this.options.database.load(job.id);
        if (
          reportAfterAppend.job?.steps.find(
            (step) => step.id === 'record-report',
          )?.status === 'running'
        ) {
          requireMutation(
            await this.options.database.updateStep(
              job.id,
              fence,
              'record-report',
              { status: 'succeeded' },
            ),
            'finish the report',
          );
        }
        requireMutation(
          await this.options.database.transition(job.id, fence, {
            status: 'succeeded',
          }),
          'finish the job',
        );
        this.changed(job.id);
        return { status: 'ran', jobId: job.id };
      }

      const runtime = this.options.getRuntime();
      if (!runtime) return { status: 'ineligible', jobId: job.id };
      const project = await this.options.getProject(
        job.plan.target.kind === 'project' ? job.plan.target.projectId : '',
      );
      // CR9 — a rollout is prepared from its own closed scope. It shares this
      // whole loop's fencing, pause/cancel handling and ledger discipline; only
      // the per-target work below differs.
      // The rollout module is imported HERE, before any lease-held work, on
      // the same rule CR8's evaluator follows: a first-use chunk fetch must
      // never be in flight while a durable lease or a transient document is
      // open. It is dynamic so the closed compiler, the target executor and
      // the currentness chain stay out of the install-precached Jobs graph —
      // nobody who never presses the button pays for them.
      const rolloutModule = (job.plan.kind === PROJECT_LOOK_ROLLOUT_JOB_KIND || job.plan.kind === CREATIVE_SERIES_JOB_KIND)
        ? await import('./projectLookRolloutPlan')
        : null;
      const rollout = rolloutModule ? rolloutModule.decodeProjectLookRolloutPlanV1(job.plan) : null;
      if ((job.plan.kind === PROJECT_LOOK_ROLLOUT_JOB_KIND || job.plan.kind === CREATIVE_SERIES_JOB_KIND) && !rollout) {
        throw new Error('This look rollout job has an invalid durable plan.');
      }
      const rolloutPort = rollout ? this.options.projectLookRolloutGate?.createTargetPort(job.id) ?? null : null;
      if (rollout && !rolloutPort) {
        // The grant vanished between claim and execution. Park rather than run.
        return { status: 'ineligible', jobId: job.id };
      }
      const items = await this.options.database.listItems(job.id);
      const prepared = rollout
        ? null
        : prepareProjectBatchExecution(
          job.plan,
          projectBatchRetentionPreimage(job.plan, project, items.items),
          this.options.resolveLookPreset,
        );
      const cancellationReportInput = {
        projectName: prepared?.project.name ?? (job.plan.target.kind === 'project' ? job.plan.target.projectName ?? 'Deleted Project' : 'Deleted Project'),
        projectId: prepared?.project.id ?? (job.plan.target.kind === 'project' ? job.plan.target.projectId : ''),
        recipeName: job.plan.recipeSnapshot.name,
        ...(job.plan.plannerProvenance
          ? { plannerProvenance: job.plan.plannerProvenance }
          : {}),
      };
      // Preflight the approved source bytes before any other target may mutate.
      if (prepared && prepared.plan.approvedCanaryDocumentRefId) {
        const canary = prepared.project.documents.find(
          (item) => item.id === prepared.plan.approvedCanaryDocumentRefId,
        );
        if (!canary)
          throw new Error('The approved canary source is unavailable.');
        const materialized = await materializeProjectDocuments(
          [canary],
          {
            ...this.options.materialization,
            handleWitnesses: prepared.plan.handleWitnesses,
            requireHandleWitness: true,
            requiredDocumentIds: [canary.id],
          },
          guard,
        );
        if (materialized.errors.length > 0 || materialized.files.length !== 1)
          throw new Error(
            materialized.errors[0]?.message ??
              'The approved canary source is unavailable.',
          );
      }
      // Project lookup and canary materialization can await storage/decoding
      // work longer than a lease. Re-establish the durable fence before the
      // first strict phase mutation rather than self-fencing on local time.
      await renewAndObserve('target-boundary');
      const phases = await this.options.database.load(job.id);
      if (
        phases.job?.steps.find((step) => step.id === 'preflight')?.status ===
        'pending'
      ) {
        requireMutation(
          await this.options.database.updateStep(job.id, fence, 'preflight', {
            status: 'running',
          }),
          'start preflight',
        );
        requireMutation(
          await this.options.database.updateStep(job.id, fence, 'preflight', {
            status: 'succeeded',
          }),
          'finish preflight',
        );
      }
      const batchPhase = (
        await this.options.database.load(job.id)
      ).job?.steps.find((step) => step.id === 'run-batch');
      const replayCompletedBatch = batchPhase?.status === 'succeeded';
      if (batchPhase?.status === 'pending') {
        requireMutation(
          await this.options.database.updateStep(job.id, fence, 'run-batch', {
            status: 'running',
          }),
          'start the batch',
        );
      } else if (
        batchPhase?.status !== 'running' &&
        batchPhase?.status !== 'succeeded'
      ) {
        return { status: 'ineligible', jobId: job.id };
      }
      const initialLedgerProblem = batchLedgerProblem(
        job,
        items,
        replayCompletedBatch,
      );
      if (initialLedgerProblem) throw new Error(initialLedgerProblem);
      if (!replayCompletedBatch)
        for (const item of items.items) {
          if (item.status !== 'pending') continue;
          const current = await this.options.database.load(job.id);
          if (current.job?.status !== 'running')
            return { status: 'lost-fence', jobId: job.id };
          if (current.job.control.kind === 'pause') {
            requireMutation(
              await this.options.database.transition(job.id, fence, {
                status: 'paused',
              }),
              'pause the batch',
            );
            this.changed(job.id);
            return { status: 'ran', jobId: job.id };
          }
          if (current.job.control.kind === 'cancel') {
            requireMutation(
              await this.finalizeCheckpointedCancellation(
                job.id,
                fence,
                'Canceled before the next target.',
                cancellationReportInput.projectName,
              ),
              'cancel the batch',
            );
            this.changed(job.id);
            return { status: 'ran', jobId: job.id };
          }
          // `beginItem` is expiry-fenced. Renew immediately before claiming a
          // fresh target so a stalled UI cannot turn an otherwise safe boundary
          // into an artificial uncertainty.
          await renewAndObserve();
          const begun = await this.options.database.beginItem(
            job.id,
            fence,
            item.ordinal,
          );
          if (!mutationIsCurrent(begun))
            return {
              status: mutationLostFence(begun) ? 'lost-fence' : 'ineligible',
              jobId: job.id,
            };
          this.changed(job.id, 'coalesced');
          const observedExportIds = new Set<string>();
          const recordTargetExport = async (
            stepIndex: number,
            step: { artifact?: { fileName: string; format: string } },
          ): Promise<void> => {
            if (!step.artifact) return;
            const exportId = `export:${job.id}:${item.ordinal}:${stepIndex}`;
            if (observedExportIds.has(exportId)) return;
            observedExportIds.add(exportId);
            const sample =
              recordedExportArtifacts < maxRecordedExportArtifacts
                ? {
                    kind: 'file-export' as const,
                    id: exportId,
                    name: step.artifact.fileName,
                    mimeType: exportMimeType(step.artifact.format),
                    byteLength: null,
                    attachmentId: item.attachmentId,
                    createdAt: Date.now(),
                  }
                : null;
            requireMutation(
              await this.options.database.recordItemExport(
                job.id,
                fence,
                item.ordinal,
                sample,
              ),
              'record a confirmed export',
            );
            if (sample !== null) recordedExportArtifacts += 1;
          };
          // CR8 — the evaluator import is awaited HERE, before any transient
          // document opens, so a first-use chunk fetch never runs while a
          // durable lease is held. A null collector (no port, or an
          // unavailable chunk) leaves the target's behaviour unchanged and
          // settles it with every critic reported as not measured.
          const criticEvidence = await prepareProjectBatchCriticEvidence(runtime.actions?.criticEvidence, runtime, guard);
          const targetPreview = !rollout ? createBatchTargetPreviewCollector(job.id, item.ordinal, runtime, guard) : null;
          try {
            const executorDeps = {
              runtime,
              materialization: this.options.materialization,
              runProjectBatch: this.options.runProjectBatch,
              resolveLookPreset: this.options.resolveLookPreset,
              stepObserver: async (completed: AutomationBatchStepCompleted) => recordTargetExport(completed.step.index, completed.step),
              executionAuthority: AUTOMATION_EXECUTION_ALREADY_EXCLUSIVE,
              ...(criticEvidence ? { criticEvidence } : {}),
              ...(targetPreview ? { targetPreview } : {}),
            };
            if (rollout && rolloutPort) {
              // CR9 — one rollout target. Every precondition is rechecked HERE,
              // against live state, no matter what the preflight said when the
              // person pressed the button.
              const witness = rollout.scope.targetWitnesses.find((entry) => entry.documentRefId === item.documentRefId);
              const liveProject = await this.options.getProject(rollout.scope.projectId);
              const ledgerNow = await this.options.database.listItems(job.id);
              const currentness = rolloutModule!.assertProjectLookRolloutCurrentV1(
                rollout.scope,
                liveProject,
                ledgerNow.items,
                this.options.cloudBackupBlocksLocalMutation?.(rollout.scope.projectId) !== false,
              );
              if (!witness || currentness.status !== 'current') {
                this.options.projectLookRolloutGate?.revoke(job.id, currentness.status === 'current' ? 'target-missing' : currentness.reason);
                requireMutation(
                  await this.options.database.skipItem(job.id, fence, item.ordinal, 'This project changed after the rollout was queued, so this photo was not run.'),
                  'record a skipped target',
                );
                if (job.plan.kind === CREATIVE_SERIES_JOB_KIND) {
                  requireMutation(await this.options.database.transition(job.id, fence, { status: 'interrupted', error: CREATIVE_SERIES_RUNTIME_COPY.targetStopped }), 'park stale series targets');
                  this.changed(job.id); return { status: 'ran', jobId: job.id };
                }
              } else if (job.plan.kind !== CREATIVE_SERIES_JOB_KIND && !this.options.projectLookRolloutGate?.claimTarget(job.id, item.documentRefId, rollout.scope.rehearsalDigest, rollout.scope)) {
                // The count is spent, expired, or revoked. Park by skipping
                // this target with a truthful sentence; nothing was mutated.
                requireMutation(
                  await this.options.database.skipItem(job.id, fence, item.ordinal, 'This rollout permission ended before this photo ran.'),
                  'record a skipped target',
                );
              } else {
                const targetRef = liveProject?.documents.find((document) => document.id === item.documentRefId);
                const series = job.plan.kind === CREATIVE_SERIES_JOB_KIND
                  ? await this.options.projectLookRolloutGate?.prepareSeriesTarget?.(job.id, job.plan, liveProject, ledgerNow.items, item.documentRefId, rolloutPort) ?? null : null;
                if (job.plan.kind === CREATIVE_SERIES_JOB_KIND && !series) {
                  // The series admission hook is read-only. No target executor,
                  // intent, transient document or restore reservation ran yet.
                  this.options.projectLookRolloutGate?.revoke(job.id, 'series-evidence-drift');
                  requireMutation(await this.options.database.skipItem(job.id, fence, item.ordinal, CREATIVE_SERIES_RUNTIME_COPY.evidenceChanged), 'record a refused series admission');
                  requireMutation(await this.options.database.transition(job.id, fence, { status: 'interrupted', error: CREATIVE_SERIES_RUNTIME_COPY.targetStopped }), 'park unstarted series targets');
                  this.changed(job.id); return { status: 'ran', jobId: job.id };
                }
                let result: Awaited<ReturnType<NonNullable<typeof rolloutModule>['executeProjectLookRolloutTargetV1']>>;
                const runtimeActions = runtime.actions;
                const nativeTransient = runtimeActions?.withTransientLibrarySnapshotDocument;
                const seriesRuntime = series?.duringTransient && nativeTransient && runtimeActions ? { ...runtime, actions: { ...runtimeActions,
                  withTransientLibrarySnapshotDocument: ((request, callback, options) => series.duringTransient!(() => nativeTransient(request, callback, options))) as typeof nativeTransient,
                } } : runtime;
                try { result = await rolloutModule!.executeProjectLookRolloutTargetV1({
                  executable: series?.executable ?? rollout.executable,
                  binding: { jobId: job.id, ordinal: item.ordinal, projectId: rollout.scope.projectId, documentRefId: item.documentRefId },
                  title: targetRef?.title ?? item.documentRefId,
                  expectedHeadTileDocumentId: rolloutModule!.expectedHeadTileFor(witness, item.libraryVersion),
                  expectedProjectUpdatedAt: liveProject?.updatedAt ?? rollout.scope.projectUpdatedAt,
                  recordIntent: async (receipt) => {
                    requireMutation(await this.options.database.recordItemLibraryVersion(job.id, fence, item.ordinal, receipt), 'record the Library version intent');
                  },
                  recordPrepared: async (receipt) => {
                    requireMutation(await this.options.database.recordItemLibraryVersion(job.id, fence, item.ordinal, receipt), 'record the prepared Library version');
                  },
                }, series?.port ?? rolloutPort, { ...executorDeps, runtime: seriesRuntime }, guard); } finally { series?.finish(); }
                await renewAndObserve('target-boundary');
                if (result.status === 'skipped') {
                  requireMutation(
                    await this.options.database.skipItem(job.id, fence, item.ordinal, result.reason),
                    'record a skipped target',
                  );
                  if (series) {
                    this.options.projectLookRolloutGate?.revoke(job.id, 'series-target-skipped');
                    requireMutation(await this.options.database.transition(job.id, fence, { status: 'interrupted', error: CREATIVE_SERIES_RUNTIME_COPY.targetStopped }), 'park remaining series targets');
                    this.changed(job.id); return { status: 'ran', jobId: job.id };
                  }
                } else {
                  requireMutation(
                    await this.options.database.finishItem(job.id, fence, item.ordinal, 0, criticEvidence?.receipt(), result.receipt),
                    'finish a target',
                  );
                }
              }
              this.changed(job.id, 'coalesced');
              const afterRollout = await this.options.database.load(job.id);
              if (afterRollout.job?.status === 'running' && afterRollout.job.control.kind === 'cancel') {
                requireMutation(
                  await this.finalizeCheckpointedCancellation(job.id, fence, 'Canceled at a confirmed target boundary.', cancellationReportInput.projectName),
                  'cancel the batch',
                );
                this.changed(job.id);
                return { status: 'ran', jobId: job.id };
              }
              if (afterRollout.job?.status === 'running' && afterRollout.job.control.kind === 'pause') {
                requireMutation(
                  await this.options.database.transition(job.id, fence, { status: 'paused' }),
                  'pause the batch',
                );
                this.changed(job.id);
                return { status: 'ran', jobId: job.id };
              }
              continue;
            }
            if (!prepared) return { status: 'ineligible', jobId: job.id };
            const adaptive = prepared.plan.goalEnvelopeSnapshot !== null;
            let retainedResult: import('@/lib/automation/recipe/runtime').AutomationProjectResultReceipt | undefined;
            const run = adaptive
              ? await executeAdaptiveProjectBatchTarget(prepared, item.documentRefId, executorDeps, async (decision) => {
                requireMutation(await this.options.database.recordItemResolvedDecision(job.id, fence, item.ordinal, decision), 'record the adaptive decision');
              }, async (verification) => {
                requireMutation(await this.options.database.recordItemAdaptiveVerification(job.id, fence, item.ordinal, verification), 'record the adaptive verification');
              }, guard)
              : await executeProjectBatchTarget(prepared, item.documentRefId, executorDeps, guard).then(result => { retainedResult = result.retainedResult; return result.run; });
            // The image/compositor work above can block the main thread longer
            // than the nominal lease. Renew at the target boundary before any
            // fenced receipt/settlement write; the durable renewal decides
            // whether this owner may continue, never the local wall clock.
            await renewAndObserve('target-boundary');
            // A per-target run may produce no materialized file without being a fatal project error.
            const needsCheck = run.result.files[0]?.result.needsCheck;
            const unavailableReason = needsCheck ?? (adaptive ? 'Adaptive Batch Treatment produced no durable output.' : run.materialization.errors[0]?.message ?? 'Project source was unavailable.');
            if (run.result.processedFileCount === 0 || needsCheck) {
              requireMutation(
                await this.options.database.skipItem(
                  job.id,
                  fence,
                  item.ordinal,
                  unavailableReason,
                  Boolean(needsCheck) && !run.result.files[0]?.result.leftAlone,
                ),
                'record a skipped target',
              );
            } else {
              const finalSteps = run.result.files[0]?.result.steps ?? [];
              for (const [stepIndex, step] of finalSteps.entries())
                await recordTargetExport(stepIndex, step);
              const finalExports = finalSteps.filter(
                (step) => step.artifact !== undefined,
              ).length;
              requireMutation(
                await this.options.database.finishItem(
                  job.id,
                  fence,
                  item.ordinal,
                  finalExports,
                  criticEvidence?.receipt(),
                  undefined,
                  retainedResult,
                ),
                'finish a target',
              );
              await targetPreview?.persist();
            }
          } catch (error) {
            await targetPreview?.persist();
            if (rollout) this.options.projectLookRolloutGate?.revoke(job.id, 'uncertain-mutation');
            const message = failureMessage(error);
            // A runner may observe a lost lease at a checkpoint. Do not attempt
            // to settle the active item or terminalize after that fence is gone.
            if (stop === 'lost-fence')
              return { status: 'lost-fence', jobId: job.id };
            // A throw after beginItem has no durable proof that no side effect
            // occurred. Only an explicit completed zero-file result above may
            // become a retry-safe skip; textual error matching is unsafe here.
            requireMutation(
              await this.options.database.markItemUncertain(
                job.id,
                fence,
                item.ordinal,
                message,
              ),
              'record an uncertain target',
            );
            const current = await this.options.database.load(job.id);
            if (
              current.job?.status === 'running' &&
              current.job.control.kind === 'cancel'
            ) {
              requireMutation(
                await this.finalizeCheckpointedCancellation(
                  job.id,
                  fence,
                  message,
                  cancellationReportInput.projectName,
                ),
                'cancel the uncertain batch',
              );
            } else {
              requireMutation(
                await this.options.database.transition(job.id, fence, {
                  status: 'interrupted',
                  error: message,
                }),
                'stop the uncertain batch',
              );
            }
            this.changed(job.id);
            return { status: 'ran', jobId: job.id };
          } finally {
            // Advisory only: an outstanding baseline never outlives its target,
            // on the success path or any failure path above.
            criticEvidence?.revoke();
          }
          this.changed(job.id, 'coalesced');
          const fresh = await this.options.database.load(job.id);
          if (
            fresh.job?.status === 'running' &&
            fresh.job.control.kind === 'cancel'
          ) {
            requireMutation(
              await this.finalizeCheckpointedCancellation(
                job.id,
                fence,
                'Canceled at a confirmed target boundary.',
                cancellationReportInput.projectName,
              ),
              'cancel the batch',
            );
            this.changed(job.id);
            return { status: 'ran', jobId: job.id };
          }
          if (
            fresh.job?.status === 'running' &&
            fresh.job.control.kind === 'pause'
          ) {
            requireMutation(
              await this.options.database.transition(job.id, fence, {
                status: 'paused',
              }),
              'pause the batch',
            );
            this.changed(job.id);
            return { status: 'ran', jobId: job.id };
          }
          const completed = item.ordinal + 1;
          if (
            shouldRecordBatchProgress(
              completed,
              items.items.length,
              emittedProgressEvents,
              maxProgressEvents,
            )
          ) {
            await this.options.database.appendEvent(job.id, fence, {
              type: 'progress',
              stepId: 'run-batch',
              completed,
              total: items.items.length,
              message: `Completed target ${completed} of ${items.items.length}.`,
            });
            emittedProgressEvents += 1;
            this.changed(job.id, 'coalesced');
          }
        }
      const beforeReport = await this.options.database.load(job.id);
      if (beforeReport.job?.status !== 'running')
        return { status: 'lost-fence', jobId: job.id };
      if (beforeReport.job.control.kind === 'cancel') {
        requireMutation(
          await this.finalizeCheckpointedCancellation(
            job.id,
            fence,
            'Canceled at the final target boundary.',
            cancellationReportInput.projectName,
          ),
          'cancel the batch',
        );
        this.changed(job.id);
        return { status: 'ran', jobId: job.id };
      }
      const terminalLedger = await this.options.database.listItems(job.id);
      const terminalLedgerProblem =
        beforeReport.job?.status === 'running'
          ? batchLedgerProblem(beforeReport.job, terminalLedger, true)
          : 'The batch checkpoint ledger is unavailable.';
      if (terminalLedgerProblem) throw new Error(terminalLedgerProblem);
      // Safe skips are durable item outcomes. Include only their existing
      // bounded reason strings in the receipt; target names and identifiers
      // remain out of the report.
      const skippedReasons = terminalLedger.items
        .filter((item) => item.status === 'skipped' && item.skipReason !== null)
        .map((item) => item.skipReason!);
      if (!replayCompletedBatch)
        requireMutation(
          await this.options.database.updateStep(job.id, fence, 'run-batch', {
            status: 'succeeded',
          }),
          'finish the batch',
        );
      const final = await this.options.database.load(job.id);
      const summary = final.job?.batchSummary;
      if (!summary) return { status: 'ineligible', jobId: job.id };
      const reportPhase = final.job?.steps.find(
        (step) => step.id === 'record-report',
      );
      if (reportPhase?.status === 'pending')
        requireMutation(
          await this.options.database.updateStep(
            job.id,
            fence,
            'record-report',
            { status: 'running' },
          ),
          'start the report',
        );
      const withReportPhase = await this.options.database.load(job.id);
      const hasReport =
        withReportPhase.job?.artifacts.some(
          (artifact) =>
            artifact.kind === 'report' && artifact.id === `report:${job.id}`,
        ) ?? false;
      if (!hasReport)
        requireMutation(
          await this.options.database.appendArtifact(job.id, fence, {
            kind: 'report',
            id: `report:${job.id}`,
            name: 'Project Batch Report',
            summary: checkpointedProjectReportSummary(
              {
                projectName: cancellationReportInput.projectName,
                projectId: cancellationReportInput.projectId,
                recipeName: job.plan.recipeSnapshot.name,
                processed: summary.processed,
                skipped: summary.skipped,
                exports: summary.exported,
                skippedReasons,
                completedAt: Date.now(),
                ...(job.plan.plannerProvenance
                  ? { plannerProvenance: job.plan.plannerProvenance }
                  : {}),
                ...(job.plan.projectMissionScope !== undefined
                  ? { omitPlannerFingerprint: true }
                  : {}),
              },
              job.plan.kind,
            ),
            metrics: {
              processed: summary.processed,
              skipped: summary.skipped,
              exported: summary.exported,
            },
            createdAt: Date.now(),
          }),
          'record the report',
        );
      const reportAfterAppend = await this.options.database.load(job.id);
      if (
        reportAfterAppend.job?.steps.find((step) => step.id === 'record-report')
          ?.status === 'running'
      )
        requireMutation(
          await this.options.database.updateStep(
            job.id,
            fence,
            'record-report',
            { status: 'succeeded' },
          ),
          'finish the report',
        );
      requireMutation(
        await this.options.database.transition(job.id, fence, {
          status: 'succeeded',
        }),
        'finish the job',
      );
      if (rollout) this.options.projectLookRolloutGate?.revoke(job.id, 'spent');
      this.changed(job.id);
      return { status: 'ran', jobId: job.id };
    } catch (error) {
      if (job.plan.kind === CREATIVE_SERIES_JOB_KIND || job.plan.kind === PROJECT_LOOK_ROLLOUT_JOB_KIND) this.options.projectLookRolloutGate?.revoke(job.id, 'execution-ended');
      if (stop === 'lost-fence') return { status: 'lost-fence', jobId: job.id };
      const message = failureMessage(error);
      const active = await this.options.database.load(job.id);
      const cancelling =
        stop === 'cancelled' ||
        (active.job?.status === 'running' &&
          active.job.control.kind === 'cancel');
      const terminal = cancelling
        ? await this.finalizeCheckpointedCancellation(job.id, fence, message)
        : await this.options.database.transition(job.id, fence, {
            status: 'failed',
            error: message,
          });
      if (mutationLostFence(terminal))
        return { status: 'lost-fence', jobId: job.id };
      if (!mutationIsCurrent(terminal))
        return { status: 'ineligible', jobId: job.id };
      this.changed(job.id);
      return { status: 'ran', jobId: job.id };
    } finally {
      heartbeatTimer.clear(heartbeat);
      if (methodPreparation) this.methodPreparation = null;
    }
  }

  /** Resolves only the cancel-vs-terminalization control conflict, not fences. */
  private async resolveTerminalControlConflict(
    jobId: string,
    fence: AutomationJobFence,
  ): Promise<AutomationCoordinatorRunResult | null> {
    const fresh = await this.options.database.load(jobId);
    if (fresh.job?.status !== 'running' || fresh.job.control.kind !== 'cancel')
      return null;
    const cancelled =
      fresh.job.plan.kind === 'project-batch-v1' || (fresh.job.plan.kind === PROJECT_LOOK_ROLLOUT_JOB_KIND || fresh.job.plan.kind === CREATIVE_SERIES_JOB_KIND)
        ? await this.options.database.finalizeProjectBatchCancellation(
            jobId,
            fence,
            'Canceled before automation completion was committed.',
          )
        : await this.options.database.transition(jobId, fence, {
            status: 'cancelled',
            reason: 'Canceled before automation completion was committed.',
          });
    if (mutationIsCurrent(cancelled)) {
      this.changed(jobId);
      return { status: 'ran', jobId };
    }
    if (mutationLostFence(cancelled)) return { status: 'lost-fence', jobId };
    return { status: 'ineligible', jobId };
  }

  private async runClaimed(
    job: AutomationJobRecord,
    fence: AutomationJobFence,
  ): Promise<AutomationCoordinatorRunResult> {
    if (job.status !== 'running' || job.lease === null) {
      throw new Error('Claimed automation job is missing its active lease.');
    }
    if (job.batchSummary) return this.runCheckpointed(job, fence);
    let active = true;
    let lostFence = false;
    const recordedArtifacts = new Set<string>();
    const observedExportIds = new Set<string>();
    const completedDocumentIds = new Set<string>();
    let partialReportContext: {
      projectName: string;
      projectId: string;
      recipeName: string;
      plannerProvenance?: AutomationJobPlannerProvenance;
      omitPlannerFingerprint?: boolean;
    } | null = null;
    let externalCompletionObserved = false;
    let stopReason = 'The automation job lease was lost.';
    let renewal: Promise<void> | null = null;
    const ensureCurrent = (): void => {
      if (!active) throw new Error(stopReason);
    };
    // The options are the checkpoint seam's, not the renewal's: deferring a
    // newly observed cancellation is `checkpoint`'s job below, so the renewal
    // itself reads nothing from them.
    const renew = (_options?: AutomationRunCheckpointOptions): Promise<void> => {
      if (renewal) return renewal;
      renewal = (async () => {
        try {
          const result = await this.options.database.renewLease(
            job.id,
            fence,
            this.leaseMs,
          );
          if (!mutationIsCurrent(result) || result.status !== 'updated') {
            active = false;
            lostFence = true;
            stopReason = 'The automation job lease was lost.';
            throw new Error(stopReason);
          }
          // Only the durable result is authoritative; never extrapolate a
          // local deadline after a blocked main-thread operation.
          if (result.job.lease === null) {
            active = false;
            lostFence = true;
            stopReason = 'The automation job lease was lost.';
            throw new Error(stopReason);
          }
          if (result.job.control.kind === 'cancel') {
            active = false;
            stopReason = 'The automation job was canceled.';
          } else if (result.job.control.kind === 'pause') {
            active = false;
            stopReason = 'The automation job was paused.';
          }
          this.changed(job.id);
        } catch (error) {
          if (active) {
            active = false;
            lostFence = true;
            stopReason = 'The automation job lease could not be renewed.';
          }
          throw error;
        } finally {
          renewal = null;
        }
      })();
      return renewal;
    };
    const checkpoint = async (
      options?: AutomationRunCheckpointOptions,
    ): Promise<void> => {
      ensureCurrent();
      await renew(options);
      if (!options?.afterExternalSideEffect) ensureCurrent();
    };
    const heartbeatTimer = this.options.heartbeatTimer ?? PAGE_HEARTBEAT_TIMER;
    const heartbeat = heartbeatTimer.set(() => {
      void renew().catch(() => undefined);
    }, this.heartbeatMs);
    const mutateStep = async (
      id: string,
      update: Parameters<AutomationJobsDatabase['updateStep']>[3],
    ): Promise<void> => {
      ensureCurrent();
      const result = await this.options.database.updateStep(
        job.id,
        fence,
        id,
        update,
      );
      if (!mutationIsCurrent(result)) {
        active = false;
        lostFence = mutationLostFence(result);
        throw new Error(
          lostFence
            ? 'The automation job lease was lost.'
            : 'The automation job step could not advance.',
        );
      }
      this.changed(job.id);
    };
    const recordExport = async (
      documentId: string,
      fileIndex: number,
      step: { index: number; artifact?: { fileName: string; format: string } },
    ): Promise<void> => {
      const attachment = job.plan.attachments.find(
        (entry) =>
          entry.kind === 'project-document' &&
          entry.documentRefId === documentId,
      );
      if (!attachment)
        throw new Error(
          'Project batch export source is not in the durable job plan.',
        );
      if (!step.artifact) return;
      // The export has already completed by the time the runtime reports its
      // artifact. Mark the side effect before durable metadata is appended so
      // an IndexedDB failure cannot make the attempt look safely retryable.
      externalCompletionObserved = true;
      const id = `export:${job.id}:${fileIndex}:${step.index}`.slice(0, 512);
      // Both observers report the same completed step. Count and persist it
      // once so a partial report remains accurate even when their callbacks
      // overlap.
      if (observedExportIds.has(id)) return;
      observedExportIds.add(id);
      const appended = await this.options.database.appendArtifact(
        job.id,
        fence,
        {
          kind: 'file-export',
          id,
          name: step.artifact.fileName,
          mimeType: exportMimeType(step.artifact.format),
          byteLength: null,
          attachmentId: attachment.id,
          createdAt: Date.now(),
        },
      );
      if (!mutationIsCurrent(appended)) {
        if (mutationLostFence(appended)) {
          lostFence = true;
          throw new Error('The automation job lease was lost.');
        }
        throw new Error(
          'The automation job export metadata could not be recorded.',
        );
      }
      recordedArtifacts.add(id);
      this.changed(job.id);
    };
    try {
      if (job.plan.kind !== 'project-batch-v1')
        throw new Error('This coordinator only runs project-batch jobs.');
      const runtime = this.options.getRuntime();
      if (!runtime)
        throw new Error('The editor is not ready to run this automation job.');
      await mutateStep('preflight', { status: 'running' });
      const project = await this.options.getProject(
        job.plan.target.kind === 'project' ? job.plan.target.projectId : '',
      );
      // Strict preflight completes before any handles/snapshots are materialized.
      const prepared = prepareProjectBatchExecution(
        job.plan,
        project,
        this.options.resolveLookPreset,
      );
      partialReportContext = {
        projectName: prepared.project.name,
        projectId: prepared.project.id,
        recipeName: job.plan.recipeSnapshot.name,
        ...(job.plan.plannerProvenance
          ? { plannerProvenance: job.plan.plannerProvenance }
          : {}),
        ...(job.plan.projectMissionScope !== undefined
          ? { omitPlannerFingerprint: true }
          : {}),
      };
      await mutateStep('preflight', { status: 'succeeded' });
      await mutateStep('run-batch', { status: 'running' });
      const execution = await executeProjectBatchPlan(
        job.plan,
        project,
        {
          runtime,
          materialization: this.options.materialization,
          runProjectBatch: this.options.runProjectBatch,
          observer: async (completed) => {
            for (const step of completed.result.steps)
              await recordExport(completed.documentId, completed.index, step);
            completedDocumentIds.add(completed.documentId);
          },
          stepObserver: async (completed) =>
            recordExport(completed.documentId, completed.index, completed.step),
          resolveLookPreset: this.options.resolveLookPreset,
        },
        { assertActive: ensureCurrent, checkpoint },
      );
      // A legacy whole-batch runner can likewise return after a blocked image
      // operation. Establish the durable fence before recording its receipts.
      await checkpoint();
      const skipped = execution.run.materialization.errors.length;
      const exports = execution.run.result.exportFiles.length;
      for (const [fileIndex, file] of execution.run.result.files.entries()) {
        const entry = execution.run.materialization.entries[fileIndex];
        if (!entry)
          throw new Error('Project batch result attribution was lost.');
        for (const step of file.result.steps)
          await recordExport(entry.documentId, fileIndex, step);
      }
      if (skipped > 0) {
        await this.options.database.appendEvent(job.id, fence, {
          type: 'warning',
          message: `Skipped ${skipped} project document${skipped === 1 ? '' : 's'} during materialization.`,
        });
      }
      await mutateStep('run-batch', { status: 'succeeded' });
      await mutateStep('record-report', { status: 'running' });
      const reportCreatedAt = Date.now();
      const skippedReasons = execution.run.materialization.errors
        .map((entry) => entry.message.slice(0, 320))
        .slice(0, 12);
      const report = projectBatchReportSummary({
        projectName: prepared.project.name,
        projectId: prepared.project.id,
        recipeName: job.plan.recipeSnapshot.name,
        processed: execution.run.result.processedFileCount,
        skipped,
        exports,
        skippedReasons,
        completedAt: reportCreatedAt,
        ...(job.plan.plannerProvenance
          ? { plannerProvenance: job.plan.plannerProvenance }
          : {}),
        ...(job.plan.projectMissionScope !== undefined
          ? { omitPlannerFingerprint: true }
          : {}),
      });
      const reportResult = await this.options.database.appendArtifact(
        job.id,
        fence,
        {
          kind: 'report',
          id: `report:${job.id}:${fence.fencingEpoch}`,
          name: 'Project Batch Report',
          summary: report,
          metrics: {
            processed: execution.run.result.processedFileCount,
            skipped,
            exported: exports,
            ...(skippedReasons.length === 0 ? {} : { skippedReasons }),
          },
          createdAt: reportCreatedAt,
        },
      );
      if (!mutationIsCurrent(reportResult)) {
        if (mutationLostFence(reportResult)) {
          lostFence = true;
          throw new Error('The automation job lease was lost.');
        }
        throw new Error('The automation job report could not be recorded.');
      }
      await mutateStep('record-report', { status: 'succeeded' });
      const completion = await this.options.database.transition(job.id, fence, {
        status: 'succeeded',
      });
      if (!mutationIsCurrent(completion)) {
        if (mutationLostFence(completion))
          return { status: 'lost-fence', jobId: job.id };
        // A cancel request can win the narrow window after the final milestone
        // and before success terminalization. Cancellation must dominate; do
        // not misreport this as a lease loss or leave a running record behind.
        const controlled = await this.resolveTerminalControlConflict(
          job.id,
          fence,
        );
        if (controlled) return controlled;
        return { status: 'ineligible', jobId: job.id };
      }
      this.changed(job.id);
      return { status: 'ran', jobId: job.id };
    } catch (error) {
      if (lostFence) return { status: 'lost-fence', jobId: job.id };
      const message = failureMessage(error);
      if (externalCompletionObserved) {
        const uncertainty = await this.options.database.updateStep(
          job.id,
          fence,
          'run-batch',
          { status: 'uncertain', error: message },
        );
        if (mutationLostFence(uncertainty))
          return { status: 'lost-fence', jobId: job.id };
      }
      if (
        (externalCompletionObserved || completedDocumentIds.size > 0) &&
        partialReportContext
      ) {
        // This is deliberately best effort: the durable receipt must not mask
        // the original execution error or change the terminal outcome if its
        // own write fails.
        try {
          const createdAt = Date.now();
          const reportResult = await this.options.database.appendArtifact(
            job.id,
            fence,
            {
              kind: 'report',
              id: `report:partial:${job.id}:${fence.fencingEpoch}`,
              name: 'Project Batch Partial Outcome',
              summary: projectBatchPartialReportSummary({
                ...partialReportContext,
                processed: completedDocumentIds.size,
                exports: observedExportIds.size,
                error: message,
                completedAt: createdAt,
              }),
              // There is no sound skipped count after an interrupted runner;
              // omit metrics rather than encode an invented zero.
              createdAt,
            },
          );
          if (mutationIsCurrent(reportResult)) this.changed(job.id);
        } catch {
          // The original failure below remains authoritative.
        }
      }
      const fresh = await this.options.database.load(job.id);
      const requested =
        fresh.job?.status === 'running' ? fresh.job.control.kind : 'none';
      const result =
        requested === 'cancel' && (fresh.job?.plan.kind === 'project-batch-v1' || (fresh.job?.plan.kind === PROJECT_LOOK_ROLLOUT_JOB_KIND || fresh.job?.plan.kind === CREATIVE_SERIES_JOB_KIND))
          ? await this.options.database.finalizeProjectBatchCancellation(
              job.id,
              fence,
              message,
            )
          : await this.options.database.transition(
              job.id,
              fence,
              requested === 'cancel'
                ? { status: 'cancelled', reason: message }
                : requested === 'pause'
                  ? { status: 'paused' }
                  : { status: 'failed', error: message },
            );
      if (!mutationIsCurrent(result)) {
        if (mutationLostFence(result))
          return { status: 'lost-fence', jobId: job.id };
        const controlled = await this.resolveTerminalControlConflict(
          job.id,
          fence,
        );
        if (controlled) return controlled;
        return { status: 'ineligible', jobId: job.id };
      }
      this.changed(job.id);
      return { status: 'ran', jobId: job.id };
    } finally {
      heartbeatTimer.clear(heartbeat);
    }
  }
}
