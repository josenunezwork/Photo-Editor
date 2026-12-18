import type { BrandMarkSet } from '@/lib/automation/generalImage/methodBrandMarks';
import type { LocalMethodCapabilitySessionHandle } from '@/lib/automation/generalImage/methodLocalRunner';
import type { LibraryProject } from '@/lib/library/types';
import { projectPhotoPrepKey } from '@/lib/library/projectPhotoPrepStore';
import type { AutomationRunGuard } from '@/lib/automation/recipe/runtime';
import { StorageFullError } from '@/lib/platform/storageFullCopy';
import type { AutomationJobsDatabase, AutomationJobMutationResult } from './database';
import {
  browserProjectBatchPoolLimits, projectBatchWorkerPeakBytes, projectMethodWorkerDeadlineMs, projectMethodWorkerRetryNote, projectMethodWorkerRetryOrdinal,
  ProjectMethodWorkerTimeoutError, runOrderedProjectMethodWindow, takeProjectMethodBatchPool, typicalProjectBatchPixels,
} from './projectMethodBatchPool';
import type { ProjectMethodWorkerOutcome } from './projectMethodBatchProtocol';
import { rememberEncodedCandidate } from './projectMethodCandidateCodec';
import { PROJECT_METHOD_COPY as COPY } from './projectMethodCopy';
import type { ProjectMethodContextNotes, ProjectMethodExecutionPorts } from './projectMethodExecutor';
import { methodJobJson, projectMethodTargetCurrent, type readProjectMethodPlan } from './projectMethodPlan';
import { projectMethodSourceInput } from './projectMethodSourceReader';
import { markProjectMethodTiming, measureProjectMethodTiming } from './projectMethodTiming';
import { projectMethodChunkEnd, projectMethodSource, publishProjectMethodInFlight } from './projectMethodTypes';
import type { AutomationJobFence, AutomationJobRecord } from './types';

const MARK_CHECK_FAILED_JSON = methodJobJson({ failures: ['mark-check-failed'] });
const WORKER_FAILED_JSON = methodJobJson({ failures: ['internal-method-error'] });
const WORKER_TIMED_OUT_JSON = methodJobJson({ failures: ['execution-time-limit'] });
/**
 * One photo that fails twice is that photo's problem. This many in a row, each on two new workers, is the
 * run's problem (a worker that cannot start, a service that is down), and the run fails with the cause
 * instead of marking every remaining photo as needing a check.
 */
const MAX_CONSECUTIVE_WORKER_FAILURES = 3;
const STORAGE_HOLD_ACTOR = 'prepared-results-storage';
/** Retry notes stop this many events short of the job's event limit, so later notes (a storage hold, a resume) still fit. */
const RETRY_NOTE_EVENT_RESERVE = 50;
/** The prepared-results limit projectMethodStorage enforces, for all runs together and for one run alone. */
const PREPARED_RESULTS_LIMIT_BYTES = 4 * 1024 ** 3;

/** The run paused itself at this photo because prepared results had no room; the photo and every later one stay pending. */
export interface ProjectMethodStorageHold {
  readonly kind: 'storage-full';
  readonly ordinal: number;
  readonly reason: string;
  readonly heldByOtherJobs: number | null;
  readonly neededBytes: number | null;
}

export async function honorProjectMethodControl(database: AutomationJobsDatabase, jobId: string, fence: AutomationJobFence,
  current?: AutomationJobRecord | null): Promise<boolean> {
  const job = current ?? (await database.load(jobId)).job;
  if (!job || job.status !== 'running' || job.lease.ownerId !== fence.ownerId || job.lease.fencingEpoch !== fence.fencingEpoch) {
    throw new Error(COPY.leaseUnavailable);
  }
  const result = job.control.kind === 'pause' ? await database.transition(jobId, fence, { status: 'paused' })
    : job.control.kind === 'cancel' ? await database.finalizeProjectBatchCancellation(jobId, fence, COPY.cancelled) : null;
  if (!result) return false;
  if (result.status !== 'updated') throw new Error(COPY.checkpointRefused);
  return true;
}

export async function applyProjectMethodItems(input: {
  readonly parsed: Awaited<ReturnType<typeof readProjectMethodPlan>>;
  readonly job: AutomationJobRecord;
  readonly fence: AutomationJobFence;
  readonly database: AutomationJobsDatabase;
  readonly readProject: (id: string) => Promise<LibraryProject | null>;
  readonly browserWorker: NonNullable<ProjectMethodExecutionPorts['browserWorker']>;
  readonly capabilitySessions: ReadonlyMap<string, LocalMethodCapabilitySessionHandle>;
  readonly effectiveMarkSet: BrandMarkSet | null;
  readonly photoSetDigest: string;
  readonly markCheckError: string | null;
  readonly guard: AutomationRunGuard;
  readonly workerSignal?: AbortSignal;
  readonly onProgress?: () => void;
  /** The run's shadow notes; the workers then report each photo's context, recorded here after its own write. */
  readonly contextNotes?: ProjectMethodContextNotes;
}): Promise<{ stopped: boolean; markCheckError: string | null; hold?: ProjectMethodStorageHold }> {
  const { parsed, job, fence, database, readProject, browserWorker, capabilitySessions,
    effectiveMarkSet, photoSetDigest, guard, workerSignal, onProgress, contextNotes } = input;
  const { scope, projectId, version } = parsed;
  const start = job.batchSummary?.nextOrdinal ?? 0;
  const targetCount = scope.targets.length - start;
  if (!targetCount) return { stopped: false, markCheckError: input.markCheckError };

  const output = version.definition.artifact.kind === 'recipe' ? version.definition.artifact.targetProfile : null;
  const outputPixels = (output?.width ?? 0) * (output?.height ?? 0);
  const sourcePixels = scope.targets.map(target => {
    const witness = projectMethodSource(target);
    return witness.width * witness.height;
  });
  const workPixels = (ordinal: number) => Math.max(outputPixels, sourcePixels[ordinal]!);
  const limits = browserProjectBatchPoolLimits(Math.max(outputPixels, typicalProjectBatchPixels(sourcePixels.slice(start))), targetCount);
  const pool = input.markCheckError === null ? takeProjectMethodBatchPool(projectId, limits.applyWorkers) : null;
  const signals = [guard.signal, workerSignal].filter((signal): signal is AbortSignal => !!signal);
  const signal = signals.length ? AbortSignal.any(signals) : undefined;
  const stopWorkers = () => pool?.dispose(signal?.reason);
  signal?.addEventListener('abort', stopWorkers, { once: true });

  let markCheckError = input.markCheckError;
  let nextOrdinal = start;
  let firstReady = false;
  let stopped = false;
  let hold = null as ProjectMethodStorageHold | null;
  let consecutiveWorkerFailures = 0;
  const workerFailures = new Map<number, unknown>();
  // Tiles read this to show every photo being made; the finally below removes it however the run ends, and a worker
  // the window left behind (a retry still starting) cannot publish it again afterwards.
  const inFlight = new Set<number>();
  let ended = false;
  const publishInFlight = () => { if (!ended) publishProjectMethodInFlight(job.id, { nextOrdinal, ordinals: inFlight }); };
  const honorControl = () => honorProjectMethodControl(database, job.id, fence);
  // Saved so Review shows the retry count after a reload or in another tab. A note that cannot be written (a lost
  // lease, a full event list) costs only that count, never the run.
  let retryNoteRoom = database.policy.maxEventsPerJob - RETRY_NOTE_EVENT_RESERVE - job.nextEventSequence;
  // The pool's own once-per-photo memory is per tab and evicted after 8 jobs, so the job's saved notes decide.
  let savedNotes: Promise<Set<number>> | undefined;
  const loadSavedNotes = () => savedNotes ??= database.listEvents(job.id).then(({ events }) => new Set(
    events.flatMap(event => {
      const noted = event.payload.type === 'info' ? projectMethodWorkerRetryOrdinal(event.payload.message) : null;
      return noted === null ? [] : [noted];
    })), () => new Set<number>());
  const noteRetry = (ordinal: number) => {
    void (async () => {
      const saved = await loadSavedNotes();
      if (saved.has(ordinal) || retryNoteRoom <= 0) return;
      saved.add(ordinal);
      retryNoteRoom--;
      await database.appendEvent(job.id, fence, { type: 'info', message: projectMethodWorkerRetryNote(ordinal) });
    })().catch(() => undefined);
  };
  const accept = async (result: AutomationJobMutationResult) => {
    if (result.status === 'updated') return true;
    if (result.status === 'invalid-transition' && await honorControl()) { stopped = true; return false; }
    throw new Error(COPY.checkpointRefused);
  };
  const skip = (ordinal: number, reason: string, failureJson?: string) =>
    database.skipNextMethodItem(job.id, fence, ordinal, reason, failureJson);
  // Skipping here would mark every later photo too, since each would be prepared and refused in turn. A pause
  // keeps them pending, and Resume continues from this photo once there is room.
  const holdForStorage = async (next: ProjectMethodStorageHold, current?: AutomationJobRecord | null) => {
    const live = current ?? (await database.load(job.id)).job;
    // A cancel that is already waiting wins: the run ends cancelled, with no storage warning and no hold.
    if (live?.control.kind !== 'cancel') {
      await database.appendEvent(job.id, fence, { type: 'warning', message: next.reason }).catch(() => undefined);
      const requested = await database.requestControl(job.id, 'pause', STORAGE_HOLD_ACTOR);
      if (requested.status !== 'updated') throw new Error(COPY.checkpointRefused);
    }
    if (!await honorControl()) throw new Error(COPY.checkpointRefused);
    if ((await database.load(job.id)).job?.status === 'paused') hold = next;
    stopped = true;
  };

  publishInFlight();
  try {
    if (await honorControl()) return { stopped: true, markCheckError };
    signal?.throwIfAborted();
    if (pool) {
      const readCurrentProject = browserWorker.createCurrentProjectReader?.(projectId) ?? (() => readProject(projectId));
      const sourceProject = await measureProjectMethodTiming('prepare.head-read', readCurrentProject);
      const refs = new Map(sourceProject?.documents.map(ref => [ref.id, ref]));
      signal?.throwIfAborted();
      pool.configure({ jobId: job.id, plan: job.plan, markSet: effectiveMarkSet, useBrowserSubject: !scope.offlineOnly,
        reviewDrafts: scope.reviewDrafts, ...(contextNotes ? { photoContext: true } : {}),
        capabilitySummaries: [...capabilitySessions].map(([id, { setSummary }]) => ({ id, setSummary })) }, start, noteRetry);
      markProjectMethodTiming('prepare.first-progress');
      const runChunk = (from: number, end: number) => runOrderedProjectMethodWindow<ProjectMethodWorkerOutcome>({
        from, end, workers: limits.applyWorkers, byteLimit: limits.maxInFlightCandidateBytes,
        estimateBytes: ordinal => 14 * sourcePixels[ordinal]! + 8 * outputPixels,
        runningByteLimit: limits.poolBudgetBytes,
        estimateRunningBytes: ordinal => projectBatchWorkerPeakBytes(workPixels(ordinal)),
        isolate(ordinal, error) {
          workerFailures.set(ordinal, error);
          return { kind: 'skip', reason: COPY.failedChecks,
            failureJson: error instanceof ProjectMethodWorkerTimeoutError ? WORKER_TIMED_OUT_JSON : WORKER_FAILED_JSON };
        },
        async prepare(ordinal) {
          if (!inFlight.has(ordinal)) { inFlight.add(ordinal); publishInFlight(); }
          const target = scope.targets[ordinal]!;
          if (!projectMethodTargetCurrent(sourceProject, scope, target)) return { kind: 'skip', reason: COPY.staleSource };
          const source = await projectMethodSourceInput(sourceProject!, target.documentRefId, browserWorker.ensureReadPermission).catch(() => null);
          if (!source) return { kind: 'skip', reason: COPY.unavailableSource };
          const prepKey = projectPhotoPrepKey(projectId, refs.get(target.documentRefId)!);
          const preparedPhoto = prepKey ? { prepKey, projectCreatedAt: sourceProject!.createdAt } : undefined;
          const sam = !scope.browserOnly && !scope.offlineOnly ? await browserWorker.getPairedSam?.() : undefined;
          signal?.throwIfAborted();
          return measureProjectMethodTiming('prepare.worker',
            () => pool.prepare(ordinal, source, sam, capabilitySessions, preparedPhoto, browserWorker.openObjectSegmentation,
              projectMethodWorkerDeadlineMs(workPixels(ordinal))));
        },
        async commit(ordinal, prepared) {
          signal?.throwIfAborted();
          await guard.checkpoint?.(); guard.assertActive();
          if (!workerFailures.has(ordinal)) consecutiveWorkerFailures = 0;
          else if (++consecutiveWorkerFailures >= MAX_CONSECUTIVE_WORKER_FAILURES) throw workerFailures.get(ordinal);
          workerFailures.delete(ordinal);
          const target = scope.targets[ordinal]!;
          const project = await measureProjectMethodTiming('prepare.head-read', readCurrentProject);
          if (!projectMethodTargetCurrent(project, scope, target)) prepared = { kind: 'skip', reason: COPY.staleSource };
          signal?.throwIfAborted();
          if (prepared.kind === 'mark-error') {
            if (!await accept(await database.failProjectMethodMarkLearning(job.id, fence, photoSetDigest, prepared.error,
              COPY.markCheckFailed, MARK_CHECK_FAILED_JSON, ordinal))) return false;
            markCheckError = prepared.error;
          } else if (prepared.kind === 'skip') {
            if (!await accept(await skip(ordinal, prepared.reason, prepared.failureJson))) return false;
            contextNotes?.held(ordinal, prepared.context);
          } else {
            const { record, stored } = prepared;
            // The worker already compressed this record; staging adopts the row only after checking it matches.
            if (stored) rememberEncodedCandidate(record, stored);
            let result: Awaited<ReturnType<AutomationJobsDatabase['stageNextMethodItem']>>;
            try {
              result = await measureProjectMethodTiming('prepare.stage',
                () => database.stageNextMethodItem(job.id, fence, record, job.plan));
            } catch (error) {
              if (error instanceof StorageFullError) {
                // The device itself is full. If even the pause cannot be written, the run fails with the storage error.
                try {
                  await holdForStorage({ kind: 'storage-full', ordinal, reason: error.message, heldByOtherJobs: null,
                    neededBytes: error.requiredBytes ?? null });
                } catch { throw error; }
                return false;
              }
              // A rejected storage promise can have committed. Only a still-pending boundary can become uncertain.
              await database.markItemUncertain(job.id, fence, ordinal, COPY.uncertainStorage, true);
              throw error;
            }
            if (result.status === 'storage-full') {
              const current = (await database.load(job.id)).job;
              const ownBytes = current?.batchSummary?.candidateStorageBytes;
              // A pause helps only when removing other runs' results would make room. A run that has filled the
              // limit with its own results, or a result too large for it, would be refused again on every Resume,
              // so that photo is skipped and the run finishes reviewable.
              if (result.heldByOtherJobs > 0 && ownBytes !== undefined
                && ownBytes + result.neededBytes <= PREPARED_RESULTS_LIMIT_BYTES) {
                await holdForStorage({ kind: 'storage-full', ordinal, reason: COPY.storageLimit(result.heldByOtherJobs),
                  heldByOtherJobs: result.heldByOtherJobs, neededBytes: result.neededBytes }, current);
                return false;
              }
              if (!await accept(await skip(ordinal, COPY.storageLimit(result.heldByOtherJobs)))) return false;
            } else if (result.status === 'invalid-transition') {
              if (!await accept(await skip(ordinal, COPY.storageRefused))) return false;
            } else {
              if (!await accept(result)) return false;
              contextNotes?.released(ordinal, prepared.context);
              if (!firstReady) { firstReady = true; markProjectMethodTiming('prepare.first-ready'); }
            }
          }
          nextOrdinal = ordinal + 1;
          inFlight.delete(ordinal); publishInFlight();
          onProgress?.();
          if (markCheckError !== null) return false;
          pool.completePorts(ordinal);
          return true;
        },
        signal,
      });
      for (let from = start; from < scope.targets.length;) {
        if (from !== start && await honorControl()) return { stopped: true, markCheckError };
        signal?.throwIfAborted();
        const end = projectMethodChunkEnd(from, scope.targets.length);
        await runChunk(from, end);
        if (stopped || markCheckError !== null) break;
        from = end;
      }
    }
    if (stopped) return hold ? { stopped, markCheckError, hold } : { stopped, markCheckError };
    if (markCheckError !== null) {
      pool?.dispose();
      for (let ordinal = nextOrdinal; ordinal < scope.targets.length; ordinal++) {
        signal?.throwIfAborted();
        await guard.checkpoint?.(); guard.assertActive();
        if (!await accept(await skip(ordinal, COPY.markCheckFailed, MARK_CHECK_FAILED_JSON))) return { stopped: true, markCheckError };
        onProgress?.();
      }
    }
    return { stopped: false, markCheckError };
  } catch (error) {
    if (signal?.aborted && await honorControl()) return { stopped: true, markCheckError };
    throw error;
  } finally {
    ended = true;
    publishProjectMethodInFlight(job.id, null);
    pool?.dispose();
    signal?.removeEventListener('abort', stopWorkers);
  }
}
