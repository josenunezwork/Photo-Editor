import type { BrandMarkSet } from '@/lib/automation/generalImage/methodBrandMarks';
import type { LocalMethodCapabilitySessionHandle } from '@/lib/automation/generalImage/methodLocalRunner';
import type { LibraryProject } from '@/lib/library/types';
import { projectPhotoPrepKey } from '@/lib/library/projectPhotoPrepStore';
import type { AutomationRunGuard } from '@/lib/automation/recipe/runtime';
import { StorageFullError } from '@/lib/platform/storageFullCopy';
import type { AutomationJobsDatabase, AutomationJobMutationResult } from './database';
import { browserProjectBatchPoolLimits, runOrderedProjectMethodWindow, takeProjectMethodBatchPool } from './projectMethodBatchPool';
import type { ProjectMethodWorkerOutcome } from './projectMethodBatchProtocol';
import { PROJECT_METHOD_COPY as COPY } from './projectMethodCopy';
import type { ProjectMethodExecutionPorts } from './projectMethodExecutor';
import { methodJobJson, projectMethodTargetCurrent, type readProjectMethodPlan } from './projectMethodPlan';
import { projectMethodSourceInput } from './projectMethodSourceReader';
import { markProjectMethodTiming, measureProjectMethodTiming } from './projectMethodTiming';
import { projectMethodChunkEnd, projectMethodSource } from './projectMethodTypes';
import type { AutomationJobFence, AutomationJobRecord } from './types';

const MARK_CHECK_FAILED_JSON = methodJobJson({ failures: ['mark-check-failed'] });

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
}): Promise<{ stopped: boolean; markCheckError: string | null }> {
  const { parsed, job, fence, database, readProject, browserWorker, capabilitySessions,
    effectiveMarkSet, photoSetDigest, guard, workerSignal, onProgress } = input;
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
  const limits = browserProjectBatchPoolLimits(Math.max(outputPixels, ...sourcePixels.slice(start)), targetCount);
  const pool = input.markCheckError === null ? takeProjectMethodBatchPool(projectId, limits.applyWorkers) : null;
  const signals = [guard.signal, workerSignal].filter((signal): signal is AbortSignal => !!signal);
  const signal = signals.length ? AbortSignal.any(signals) : undefined;
  const stopWorkers = () => pool?.dispose(signal?.reason);
  signal?.addEventListener('abort', stopWorkers, { once: true });

  let markCheckError = input.markCheckError;
  let nextOrdinal = start;
  let firstReady = false;
  let stopped = false;
  const honorControl = () => honorProjectMethodControl(database, job.id, fence);
  const accept = async (result: AutomationJobMutationResult) => {
    if (result.status === 'updated') return true;
    if (result.status === 'invalid-transition' && await honorControl()) { stopped = true; return false; }
    throw new Error(COPY.checkpointRefused);
  };
  const skip = (ordinal: number, reason: string, failureJson?: string) =>
    database.skipNextMethodItem(job.id, fence, ordinal, reason, failureJson);

  try {
    if (await honorControl()) return { stopped: true, markCheckError };
    signal?.throwIfAborted();
    if (pool) {
      const readCurrentProject = browserWorker.createCurrentProjectReader?.(projectId) ?? (() => readProject(projectId));
      const sourceProject = await measureProjectMethodTiming('prepare.head-read', readCurrentProject);
      const refs = new Map(sourceProject?.documents.map(ref => [ref.id, ref]));
      signal?.throwIfAborted();
      pool.configure({ jobId: job.id, plan: job.plan, markSet: effectiveMarkSet, useBrowserSubject: !scope.offlineOnly,
        reviewDrafts: scope.reviewDrafts,
        capabilitySummaries: [...capabilitySessions].map(([id, { setSummary }]) => ({ id, setSummary })) }, start);
      markProjectMethodTiming('prepare.first-progress');
      const runChunk = (from: number, end: number) => runOrderedProjectMethodWindow<ProjectMethodWorkerOutcome>({
        from, end, workers: limits.applyWorkers, byteLimit: limits.maxInFlightCandidateBytes,
        estimateBytes: ordinal => 14 * sourcePixels[ordinal]! + 8 * outputPixels,
        async prepare(ordinal) {
          const target = scope.targets[ordinal]!;
          if (!projectMethodTargetCurrent(sourceProject, scope, target)) return { kind: 'skip', reason: COPY.staleSource };
          const source = await projectMethodSourceInput(sourceProject!, target.documentRefId, browserWorker.ensureReadPermission).catch(() => null);
          if (!source) return { kind: 'skip', reason: COPY.unavailableSource };
          const prepKey = projectPhotoPrepKey(projectId, refs.get(target.documentRefId)!);
          const preparedPhoto = prepKey ? { prepKey, projectCreatedAt: sourceProject!.createdAt } : undefined;
          const sam = !scope.browserOnly && !scope.offlineOnly ? await browserWorker.getPairedSam?.() : undefined;
          signal?.throwIfAborted();
          return measureProjectMethodTiming('prepare.worker',
            () => pool.prepare(ordinal, source, sam, capabilitySessions, preparedPhoto, browserWorker.openObjectSegmentation));
        },
        async commit(ordinal, prepared) {
          signal?.throwIfAborted();
          await guard.checkpoint?.(); guard.assertActive();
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
          } else {
            const { record } = prepared;
            let result: Awaited<ReturnType<AutomationJobsDatabase['stageNextMethodItem']>>;
            try {
              result = await measureProjectMethodTiming('prepare.stage',
                () => database.stageNextMethodItem(job.id, fence, record, job.plan));
            } catch (error) {
              if (error instanceof StorageFullError) {
                await skip(ordinal, error.message).catch(() => undefined);
                throw error;
              }
              // A rejected storage promise can have committed. Only a still-pending boundary can become uncertain.
              await database.markItemUncertain(job.id, fence, ordinal, COPY.uncertainStorage, true);
              throw error;
            }
            if (result.status === 'storage-full') {
              if (!await accept(await skip(ordinal, COPY.storageLimit(result.heldByOtherJobs)))) return false;
            } else if (result.status === 'invalid-transition') {
              if (!await accept(await skip(ordinal, COPY.storageRefused))) return false;
            } else {
              if (!await accept(result)) return false;
              if (!firstReady) { firstReady = true; markProjectMethodTiming('prepare.first-ready'); }
            }
          }
          nextOrdinal = ordinal + 1;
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
    if (stopped) return { stopped, markCheckError };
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
    pool?.dispose();
    signal?.removeEventListener('abort', stopWorkers);
  }
}
