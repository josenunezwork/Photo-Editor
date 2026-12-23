import type { LibraryProject } from '@/lib/library/types';
import type { AutomationRunGuard } from '@/lib/automation/recipe/runtime';
import { StorageFullError } from '@/lib/platform/storageFullCopy';
import type { AutomationJobsDatabase, AutomationJobMutationResult } from './database';
import type { ProjectMethodWorkerOutcome } from './projectMethodBatchProtocol';
import { rememberEncodedCandidate } from './projectMethodCandidateCodec';
import { PROJECT_METHOD_COPY as COPY } from './projectMethodCopy';
import type { ProjectMethodContextNotes } from './projectMethodExecutor';
import { methodJobJson, projectMethodTargetCurrent, type readProjectMethodPlan } from './projectMethodPlan';
import { markProjectMethodTiming, measureProjectMethodTiming } from './projectMethodTiming';
import type { AutomationJobFence, AutomationJobRecord } from './types';

const MARK_CHECK_FAILED_JSON = methodJobJson({ failures: ['mark-check-failed'] });
const PHOTO_FAILED_JSON = methodJobJson({ failures: ['internal-method-error'] });
const PHOTO_TIMED_OUT_JSON = methodJobJson({ failures: ['execution-time-limit'] });
/**
 * One photo that fails twice is that photo's problem. This many in a row, each on two new workers, is the
 * run's problem (a worker that cannot start, a service that is down), and the run fails with the cause
 * instead of marking every remaining photo as needing a check.
 */
const MAX_CONSECUTIVE_PHOTO_FAILURES = 3;
const STORAGE_HOLD_ACTOR = 'prepared-results-storage';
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

/**
 * Honours a waiting pause or cancel: true when the run stopped here. `beforeStop` runs first, while the job is still
 * running under this lease, so the run's last writes land before another tab can claim it.
 */
export async function honorProjectMethodControl(database: AutomationJobsDatabase, jobId: string, fence: AutomationJobFence,
  current?: AutomationJobRecord | null, beforeStop?: () => Promise<void>): Promise<boolean> {
  const job = current ?? (await database.load(jobId)).job;
  if (!job || job.status !== 'running' || job.lease.ownerId !== fence.ownerId || job.lease.fencingEpoch !== fence.fencingEpoch) {
    throw new Error(COPY.leaseUnavailable);
  }
  if (job.control.kind !== 'pause' && job.control.kind !== 'cancel') return false;
  await beforeStop?.();
  const result = job.control.kind === 'pause' ? await database.transition(jobId, fence, { status: 'paused' })
    : await database.finalizeProjectBatchCancellation(jobId, fence, COPY.cancelled);
  if (result.status !== 'updated') throw new Error(COPY.checkpointRefused);
  return true;
}

/**
 * Every stored write for a method run's photos, whichever driver made them. Writes go to the next pending item only
 * (`stageNextMethodItem`, `skipNextMethodItem`), so a photo is never claimed and a stop leaves nothing half-done; a
 * write refused because a pause or cancel is waiting honours that control and ends the run at this photo.
 */
export function createProjectMethodRunCommitter(input: {
  readonly parsed: Awaited<ReturnType<typeof readProjectMethodPlan>>;
  readonly job: AutomationJobRecord;
  readonly fence: AutomationJobFence;
  readonly database: AutomationJobsDatabase;
  readonly photoSetDigest: string;
  readonly markCheckError: string | null;
  readonly guard: AutomationRunGuard;
  readonly signal?: AbortSignal;
  readonly contextNotes?: ProjectMethodContextNotes;
}) {
  const { parsed: { scope }, job, fence, database, photoSetDigest, guard, signal, contextNotes } = input;
  let markCheckError = input.markCheckError;
  let storageExhaustedReason = null as string | null;
  let stopped = false;
  let hold = null as ProjectMethodStorageHold | null;
  let firstReady = false;
  let consecutivePhotoFailures = 0;
  const photoFailures = new Map<number, unknown>();

  // The run's queued shadow notes are written before the stop, while no other tab can resume the job.
  const honorControl = () => honorProjectMethodControl(database, job.id, fence, undefined, contextNotes?.settle);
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

  return {
    get stopped() { return stopped; },
    get hold() { return hold; },
    get markCheckError() { return markCheckError; },
    get storageExhaustedReason() { return storageExhaustedReason; },
    honorControl,

    /** A photo whose driver failed twice: its own outcome, and counted toward the run's consecutive-failure rule. */
    photoFailed(ordinal: number, error: unknown, timedOut: boolean): ProjectMethodWorkerOutcome {
      photoFailures.set(ordinal, error);
      return { kind: 'skip', reason: COPY.failedChecks, failureJson: timedOut ? PHOTO_TIMED_OUT_JSON : PHOTO_FAILED_JSON };
    },

    /**
     * Stores one photo's outcome, in photo order. True when the photo is settled and the run goes on; false when the
     * run stopped here (a control honoured, a storage pause), and then `stopped` says so.
     */
    async commit(ordinal: number, outcome: ProjectMethodWorkerOutcome,
      readCurrentProject: () => Promise<LibraryProject | null>): Promise<boolean> {
      let prepared = outcome;
      signal?.throwIfAborted();
      await guard.checkpoint?.(); guard.assertActive();
      if (!photoFailures.has(ordinal)) consecutivePhotoFailures = 0;
      else if (++consecutivePhotoFailures >= MAX_CONSECUTIVE_PHOTO_FAILURES) throw photoFailures.get(ordinal);
      photoFailures.delete(ordinal);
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
        // After the hold is stored, and never in its way: a picture with no room, or none, leaves the photo held as it is.
        if (prepared.heldPicture && prepared.failureJson) await database.storeHeldMethodDraft(job.id, ordinal, prepared.failureJson, prepared.heldPicture).catch(() => false);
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
          const reason = COPY.storageLimit(result.heldByOtherJobs);
          let ownLimitExhausted = result.heldByOtherJobs === 0 && result.neededBytes < PREPARED_RESULTS_LIMIT_BYTES;
          if (result.heldByOtherJobs > 0) {
            const current = (await database.load(job.id)).job;
            const ownBytes = current?.batchSummary?.candidateStorageBytes;
            // A pause helps only when removing other runs' results would make room. A run that has filled the
            // limit with its own results, or a result too large for it, would be refused again on every Resume,
            // so that photo is skipped and the run finishes reviewable.
            if (ownBytes !== undefined && ownBytes + result.neededBytes <= PREPARED_RESULTS_LIMIT_BYTES) {
              await holdForStorage({ kind: 'storage-full', ordinal, reason,
                heldByOtherJobs: result.heldByOtherJobs, neededBytes: result.neededBytes }, current);
              return false;
            }
            ownLimitExhausted = result.neededBytes < PREPARED_RESULTS_LIMIT_BYTES
              && ownBytes !== undefined && ownBytes + result.neededBytes > PREPARED_RESULTS_LIMIT_BYTES;
          }
          // Latch before the skip write so look-ahead workers do not start preparing later photos while this skips;
          // clear it if a waiting control beats the skip so the stopped run stays pending at this ordinal.
          if (ownLimitExhausted) storageExhaustedReason = reason;
          if (!await accept(await skip(ordinal, reason))) {
            storageExhaustedReason = null;
            return false;
          }
        } else if (result.status === 'invalid-transition') {
          if (!await accept(await skip(ordinal, COPY.storageRefused))) return false;
        } else {
          if (!await accept(result)) return false;
          contextNotes?.released(ordinal, prepared.context);
          if (!firstReady) { firstReady = true; markProjectMethodTiming('prepare.first-ready'); }
        }
      }
      return true;
    },

    /**
     * After a mark error, every photo from `from` on is skipped as failing the mark check. False when a control was
     * honoured on the way, and then `stopped` says so.
     */
    async skipAfterMarkError(from: number, onProgress?: () => void): Promise<boolean> {
      for (let ordinal = from; ordinal < scope.targets.length; ordinal++) {
        signal?.throwIfAborted();
        await guard.checkpoint?.(); guard.assertActive();
        if (!await accept(await skip(ordinal, COPY.markCheckFailed, MARK_CHECK_FAILED_JSON))) return false;
        onProgress?.();
      }
      return true;
    },

    /**
     * After this run's own results fill the prepared-results limit, every photo from `from` on is skipped with the
     * same storage-limit reason without preparing it. False when a control was honoured on the way, and then `stopped`
     * says so.
     */
    async skipAfterStorageExhausted(from: number, onProgress?: () => void): Promise<boolean> {
      const reason = storageExhaustedReason;
      if (reason === null) return true;
      for (let ordinal = from; ordinal < scope.targets.length; ordinal++) {
        signal?.throwIfAborted();
        await guard.checkpoint?.(); guard.assertActive();
        if (!await accept(await skip(ordinal, reason))) return false;
        onProgress?.();
      }
      return true;
    },
  };
}

export type ProjectMethodRunCommitter = ReturnType<typeof createProjectMethodRunCommitter>;
