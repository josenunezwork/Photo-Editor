import type { BrandMarkSet } from '@/lib/automation/generalImage/methodBrandMarks';
import type { LocalMethodCapabilitySessionHandle } from '@/lib/automation/generalImage/methodLocalRunner';
import type { LibraryProject } from '@/lib/library/types';
import { projectPhotoPrepKey } from '@/lib/library/projectPhotoPrepStore';
import type { AutomationRunGuard } from '@/lib/automation/recipe/runtime';
import type { AutomationJobsDatabase } from './database';
import {
  browserProjectBatchPoolLimits, projectBatchWindowLimits, projectBatchWorkerPeakBytes, projectMethodWorkerDeadlineMs, projectMethodWorkerRetryNote, projectMethodWorkerRetryOrdinal,
  ProjectMethodWorkerTimeoutError, runOrderedProjectMethodWindow, takeProjectMethodBatchPool, typicalProjectBatchPixels,
  type ProjectMethodBatchPool,
} from './projectMethodBatchPool';
import type { ProjectMethodWorkerOutcome } from './projectMethodBatchProtocol';
import { PROJECT_METHOD_COPY as COPY } from './projectMethodCopy';
import type { ProjectMethodContextNotes, ProjectMethodExecutionPorts } from './projectMethodExecutor';
import { projectMethodTargetCurrent, type readProjectMethodPlan } from './projectMethodPlan';
import { createProjectMethodRunCommitter, type ProjectMethodStorageHold } from './projectMethodRunCommit';
import { createInThreadProjectMethodDriver, type ProjectMethodInThreadServices, type ProjectMethodPhotoDriver } from './projectMethodRunDriver';
import { projectMethodSourceInput } from './projectMethodSourceReader';
import { markProjectMethodTiming, measureProjectMethodTiming } from './projectMethodTiming';
import { projectMethodChunkEnd, projectMethodSource, publishProjectMethodInFlight } from './projectMethodTypes';
import type { AutomationJobFence, AutomationJobRecord } from './types';

/** Retry notes stop this many events short of the job's event limit, so later notes (a storage hold, a resume) still fit. */
const RETRY_NOTE_EVENT_RESERVE = 50;

export type { ProjectMethodStorageHold } from './projectMethodRunCommit';

/** The worker pool as a run driver: it may make the next `width` photos while earlier ones wait for their commit. */
function projectMethodPoolDriver(pool: ProjectMethodBatchPool): ProjectMethodPhotoDriver {
  return {
    width: pool.width,
    lookAhead: pool.width,
    configure: (config, startOrdinal, onRetry) => pool.configure(config, startOrdinal, onRetry),
    prepare: (ordinal, { source, sam, capabilitySessions, preparedPhoto, openModel, deadlineMs }) =>
      pool.prepare(ordinal, source, sam, capabilitySessions, preparedPhoto, openModel, deadlineMs),
    releasePorts: ordinal => pool.releasePorts(ordinal),
    dropIdleWorkers: () => pool.dropIdleWorkers(),
    completePorts: ordinal => pool.completePorts(ordinal),
    dispose: reason => pool.dispose(reason),
  };
}

/**
 * Makes and stores a method run's photos from the job's next ordinal on. With `browserWorker` the photos are made by
 * the worker pool; with `inThread` (a host without `Worker` or `OffscreenCanvas`) one at a time on this thread. Every
 * other step, and every stored write, is the same for both.
 */
export async function applyProjectMethodItems(input: {
  readonly parsed: Awaited<ReturnType<typeof readProjectMethodPlan>>;
  readonly job: AutomationJobRecord;
  readonly fence: AutomationJobFence;
  readonly database: AutomationJobsDatabase;
  readonly readProject: (id: string) => Promise<LibraryProject | null>;
  readonly capabilitySessions: ReadonlyMap<string, LocalMethodCapabilitySessionHandle>;
  readonly effectiveMarkSet: BrandMarkSet | null;
  readonly photoSetDigest: string;
  readonly markCheckError: string | null;
  readonly guard: AutomationRunGuard;
  readonly workerSignal?: AbortSignal;
  readonly onProgress?: () => void;
  /** The run's shadow notes; the workers then report each photo's context, recorded here after its own write. */
  readonly contextNotes?: ProjectMethodContextNotes;
} & ({ readonly browserWorker: NonNullable<ProjectMethodExecutionPorts['browserWorker']>; readonly inThread?: undefined }
  | { readonly inThread: ProjectMethodInThreadServices; readonly browserWorker?: undefined })): Promise<{ stopped: boolean; markCheckError: string | null; hold?: ProjectMethodStorageHold }> {
  const { parsed, job, fence, database, readProject, browserWorker, inThread, capabilitySessions,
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
  // One photo at a time on this thread holds nothing in flight, so only the pool is sized.
  const limits = browserWorker ? browserProjectBatchPoolLimits(Math.max(outputPixels, typicalProjectBatchPixels(sourcePixels.slice(start))), targetCount)
    : { applyWorkers: 1, maxInFlightCandidateBytes: Infinity, poolBudgetBytes: Infinity, shared: undefined };
  const signals = [guard.signal, workerSignal].filter((signal): signal is AbortSignal => !!signal);
  const signal = signals.length ? AbortSignal.any(signals) : undefined;
  const driver = input.markCheckError !== null ? null
    : browserWorker ? projectMethodPoolDriver(takeProjectMethodBatchPool(projectId, limits.applyWorkers))
      : createInThreadProjectMethodDriver(inThread!, signal);
  const stopWorkers = () => driver?.dispose(signal?.reason);
  signal?.addEventListener('abort', stopWorkers, { once: true });

  const committer = createProjectMethodRunCommitter({ parsed, job, fence, database, photoSetDigest,
    markCheckError: input.markCheckError, guard, signal, contextNotes });
  const result = () => {
    const { stopped, markCheckError, hold } = committer;
    return hold ? { stopped, markCheckError, hold } : { stopped, markCheckError };
  };
  let nextOrdinal = start;
  // Tiles read this to show every photo being made; the finally below removes it however the run ends, and a worker
  // the window left behind (a retry still starting) cannot publish it again afterwards.
  const inFlight = new Set<number>();
  let ended = false;
  const publishInFlight = () => { if (!ended) publishProjectMethodInFlight(job.id, { nextOrdinal, ordinals: inFlight }); };
  const { honorControl } = committer;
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
  // Every note still being written; the run waits for them before it returns or throws, so a run that fails right
  // after a retry still saves that retry's note.
  const pendingNotes = new Set<Promise<void>>();
  const noteRetry = (ordinal: number) => {
    const note = (async () => {
      const saved = await loadSavedNotes();
      if (saved.has(ordinal) || retryNoteRoom <= 0) return;
      saved.add(ordinal);
      retryNoteRoom--;
      await database.appendEvent(job.id, fence, { type: 'info', message: projectMethodWorkerRetryNote(ordinal) });
    })().catch(() => undefined);
    pendingNotes.add(note);
    void note.then(() => pendingNotes.delete(note));
  };

  publishInFlight();
  try {
    if (await honorControl()) return { stopped: true, markCheckError: committer.markCheckError };
    signal?.throwIfAborted();
    if (driver) {
      const readCurrentProject = browserWorker?.createCurrentProjectReader?.(projectId) ?? (() => readProject(projectId));
      const sourceProject = await measureProjectMethodTiming('prepare.head-read', readCurrentProject);
      const refs = new Map(sourceProject?.documents.map(ref => [ref.id, ref]));
      signal?.throwIfAborted();
      driver.configure({ jobId: job.id, plan: job.plan, markSet: effectiveMarkSet, useBrowserSubject: !scope.offlineOnly,
        reviewDrafts: scope.reviewDrafts, ...(contextNotes ? { photoContext: true } : {}),
        capabilitySummaries: [...capabilitySessions].map(([id, { setSummary }]) => ({ id, setSummary })) }, start, noteRetry);
      markProjectMethodTiming('prepare.first-progress');
      const runChunk = (from: number, end: number) => runOrderedProjectMethodWindow<ProjectMethodWorkerOutcome>({
        from, end, workers: driver.width, lookAhead: driver.lookAhead, ...projectBatchWindowLimits(limits),
        estimateBytes: ordinal => 14 * sourcePixels[ordinal]! + 8 * outputPixels,
        estimateRunningBytes: ordinal => projectBatchWorkerPeakBytes(workPixels(ordinal)),
        isolate: (ordinal, error) => committer.photoFailed(ordinal, error, error instanceof ProjectMethodWorkerTimeoutError),
        // A photo that never reached a worker still holds its turn, and a photo beside it may be waiting for that turn.
        beforeAlone: driver.releasePorts,
        makeRoom: driver.dropIdleWorkers,
        async prepare(ordinal) {
          // Do not start reading or preparing another look-ahead photo once this run's own results have filled storage.
          if (committer.storageExhaustedReason !== null) return { kind: 'skip', reason: committer.storageExhaustedReason };
          if (!inFlight.has(ordinal)) { inFlight.add(ordinal); publishInFlight(); }
          const target = scope.targets[ordinal]!;
          if (!projectMethodTargetCurrent(sourceProject, scope, target)) return { kind: 'skip', reason: COPY.staleSource };
          // In-thread, the host's own read port holds the access it needs, as it always has.
          const source = await projectMethodSourceInput(sourceProject!, target.documentRefId, browserWorker?.ensureReadPermission).catch(() => null);
          if (!source) return { kind: 'skip', reason: COPY.unavailableSource };
          const prepKey = projectPhotoPrepKey(projectId, refs.get(target.documentRefId)!);
          const preparedPhoto = prepKey ? { prepKey, projectCreatedAt: sourceProject!.createdAt } : undefined;
          const sam = !scope.browserOnly && !scope.offlineOnly ? await browserWorker?.getPairedSam?.() : undefined;
          signal?.throwIfAborted();
          return measureProjectMethodTiming('prepare.worker',
            () => driver.prepare(ordinal, { project: sourceProject!, source, sam, capabilitySessions, preparedPhoto,
              openModel: browserWorker?.openObjectSegmentation, deadlineMs: projectMethodWorkerDeadlineMs(workPixels(ordinal)) }));
        },
        async commit(ordinal, prepared) {
          if (!await committer.commit(ordinal, prepared, readCurrentProject)) return false;
          nextOrdinal = ordinal + 1;
          inFlight.delete(ordinal); publishInFlight();
          onProgress?.();
          if (committer.markCheckError !== null || committer.storageExhaustedReason !== null) return false;
          driver.completePorts(ordinal);
          return true;
        },
        signal,
      });
      for (let from = start; from < scope.targets.length;) {
        if (from !== start && await honorControl()) return { stopped: true, markCheckError: committer.markCheckError };
        signal?.throwIfAborted();
        const end = projectMethodChunkEnd(from, scope.targets.length);
        await runChunk(from, end);
        if (committer.stopped || committer.markCheckError !== null || committer.storageExhaustedReason !== null) break;
        from = end;
      }
    }
    if (committer.stopped) return result();
    if (committer.markCheckError !== null) {
      driver?.dispose();
      if (!await committer.skipAfterMarkError(nextOrdinal, onProgress)) return { stopped: true, markCheckError: committer.markCheckError };
    } else if (committer.storageExhaustedReason !== null) {
      driver?.dispose();
      inFlight.clear(); publishInFlight();
      if (!await committer.skipAfterStorageExhausted(nextOrdinal, onProgress)) return { stopped: true, markCheckError: committer.markCheckError };
    }
    return { stopped: false, markCheckError: committer.markCheckError };
  } catch (error) {
    if (signal?.aborted && await honorControl()) return { stopped: true, markCheckError: committer.markCheckError };
    throw error;
  } finally {
    ended = true;
    publishProjectMethodInFlight(job.id, null);
    driver?.dispose();
    signal?.removeEventListener('abort', stopWorkers);
    // Fenced writes: a note cannot land after the lease is lost. Settled (never rejected), so no outcome changes.
    await Promise.all(pendingNotes);
  }
}
