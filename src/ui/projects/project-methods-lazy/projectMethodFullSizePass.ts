import type { LocalMethodReceipt } from '@/lib/automation/generalImage/methodLocalRunner';
import { automationJobsDatabase } from '@/lib/automation/project/jobs/database';
import type { ProjectMethodBatchPool } from '@/lib/automation/project/jobs/projectMethodBatchPool';
import { validateMethodCandidate, type ProjectMethodMaterialization } from '@/lib/automation/project/jobs/projectMethodCandidate';
import { PROJECT_METHOD_COPY } from '@/lib/automation/project/jobs/projectMethodCopy';
import { projectMethodTargetCurrent, readProjectMethodPlan } from '@/lib/automation/project/jobs/projectMethodPlan';
import { projectMethodRunIsLive, type ProjectMethodCandidateRecord } from '@/lib/automation/project/jobs/projectMethodTypes';
import type { AutomationJobPlan, AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import { loadProjectStrict } from '@/lib/library/libraryDb';
import { withProjectPhotoWrite } from '@/lib/library/projectPhotoOpenLock';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { catalogueKeepAllProgress, subscribeCatalogueKeepAll } from '@/ui/projects/catalogue-flow/catalogueKeepAllState';

/**
 * The full-size pass: after a review-draft run finishes, each ready draft is materialized at full size in the
 * background, one photo at a time, exactly as Keep would. Only a draft that passed counts as ready; one that fails
 * is recorded under "need you" through the same storage writer a refused Keep uses. It publishes nothing and keeps
 * no full-size pixels after measuring a photo: Keep still materializes for itself.
 */
export interface FullSizePassPorts {
  readonly readDraft: (jobId: string, ordinal: number) => Promise<ProjectMethodCandidateRecord | null>;
  readonly materialize: (plan: AutomationJobPlan, candidate: ProjectMethodCandidateRecord, signal: AbortSignal) => Promise<ProjectMethodMaterialization>;
  /**
   * Shaped as Keep's own full-size result (`ProjectMethodFullSizeResult`) plus the photo, so the page can hand it to
   * the project record through the same queue; `reviewOverride` is the measured draft's, the basis Keep would use.
   */
  readonly recordPassed: (input: {
    jobId: string; ordinal: number; refId: string; receipt: LocalMethodReceipt; reviewOverride?: ProjectMethodCandidateRecord['reviewOverride'];
  }) => Promise<void>;
  /** True only when this call moved the draft to "need you"; anything else (lock refused, photo changed, another tab won) is not this pass's. */
  readonly recordFailed: (plan: AutomationJobPlan, jobId: string, ordinal: number, payloadDigest: string, receipt: LocalMethodReceipt) => Promise<boolean>;
  readonly measuredBefore: (jobId: string) => Promise<ReadonlySet<number>>;
  /** Asked before each photo; false while a look run, a Keep All or a hidden page should have the machine. */
  readonly mayWork: () => boolean;
  /**
   * Tells the pass when `mayWork` may have changed, so a photo in flight is given up at once when a Keep All or a
   * run starts rather than competing with it. Without it the pass still re-asks every `FULL_SIZE_PASS_WAIT_MS`.
   */
  readonly subscribeMayWork?: (listener: () => void) => () => void;
}

export interface FullSizePassState {
  readonly jobId: string;
  readonly passed: ReadonlySet<number>;
  /**
   * Drafts this walk tried and got no answer for (an unavailable result, an error, a refused lock, a changed photo,
   * a failure another writer recorded). They are neither ready nor failed; Keep measures them itself. Emptied when
   * a new walk starts, because each is tried again.
   */
  readonly unmeasured: ReadonlySet<number>;
  /**
   * Drafts this walk moved to "need you". The page refreshes its jobs from these at once, and until it has, they are
   * neither ready nor working: a tile must never read Working for a draft that is already waiting on the person.
   */
  readonly failedOrdinals: ReadonlySet<number>;
  readonly failed: number;
  readonly left: number;
  readonly working: boolean;
}

/** How often a waiting pass asks `mayWork` again. */
export const FULL_SIZE_PASS_WAIT_MS = 1_000;

const states = new Map<string, FullSizePassState>();
const running = new Map<string, AbortController>();
const listeners = new Set<() => void>();
/** Per run, the drafts this pass moved to "need you", by payload digest: a restart does not measure them again. */
const failedDrafts = new Map<string, Map<number, string>>();

export function subscribeFullSizePass(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** A new object on every change, so `useSyncExternalStore` sees each step. */
export function fullSizePassState(jobId: string): FullSizePassState | null {
  return states.get(jobId) ?? null;
}

function publish(state: FullSizePassState) {
  states.set(state.jobId, state);
  for (const listener of listeners) listener();
}

const idle = { stop() { /* Nothing was started. */ } };

/**
 * Walks `ordinals` in run order. Earlier passes in this visit and `measuredBefore` both count as measured, so a
 * remount or a reload does not measure twice; a photo that could not be measured is tried again on the next start.
 */
export function startFullSizePass(job: AutomationJobRecord, ordinals: readonly number[], ports: FullSizePassPorts): { stop(): void } {
  if (!job.plan.projectMethod?.reviewDrafts || projectMethodRunIsLive(job)) return idle;
  const jobId = job.id;
  running.get(jobId)?.abort();
  const controller = new AbortController();
  running.set(jobId, controller);
  const { signal } = controller;
  const walk = [...new Set(ordinals)].sort((a, b) => a - b);
  const passed = new Set(states.get(jobId)?.passed ?? []);
  const unmeasured = new Set<number>();
  const failedOrdinals = new Set<number>();
  const left = () => walk.filter(ordinal => !passed.has(ordinal)).length - failedOrdinals.size;
  const update = (working: boolean) => publish({ jobId, passed: new Set(passed), unmeasured: new Set(unmeasured),
    failedOrdinals: new Set(failedOrdinals), failed: failedOrdinals.size, left: left(), working });
  update(true);

  const waitForTurn = async () => {
    while (!signal.aborted && !ports.mayWork()) {
      await new Promise<void>(resolve => {
        const timer = setTimeout(done, FULL_SIZE_PASS_WAIT_MS);
        function done() { clearTimeout(timer); signal.removeEventListener('abort', done); resolve(); }
        signal.addEventListener('abort', done);
      });
    }
    return !signal.aborted;
  };

  const measureOne = async (ordinal: number, photo: AbortSignal): Promise<'passed' | 'failed' | null> => {
    const draft = await ports.readDraft(jobId, ordinal);
    if (photo.aborted || !draft || draft.jobId !== jobId || draft.ordinal !== ordinal) return null;
    // Keyed by digest, so a draft made again (a Review choice) is measured afresh.
    if (failedDrafts.get(jobId)?.get(ordinal) === draft.payloadDigest) return 'failed';
    // A draft made at full size already passed every full-size check when it was made.
    if (!draft.candidate.deferredRaster) return draft.nativePixels ? 'passed' : null;
    const result = await ports.materialize(job.plan, draft, photo);
    if (photo.aborted) return null;
    if (result.kind === 'needs-check') {
      if (!await ports.recordFailed(job.plan, jobId, ordinal, draft.payloadDigest, result.receipt)) return null;
      if (!failedDrafts.has(jobId)) failedDrafts.set(jobId, new Map());
      failedDrafts.get(jobId)!.set(ordinal, draft.payloadDigest);
      return 'failed';
    }
    if (result.kind !== 'full') return null;
    // The same acceptance Keep applies before publishing; the record is not kept past this check.
    const { record } = result;
    if (record.id !== draft.id || record.receipt.planDigest !== draft.receipt.planDigest
      || record.candidate.deferredRaster || !record.nativePixels) return null;
    if (!await validateMethodCandidate(job.plan, record) || photo.aborted) return null;
    const refId = job.plan.projectMethod?.targets[ordinal]?.documentRefId;
    if (!refId) return null;
    // A record that cannot be written still counts for this visit.
    await ports.recordPassed({
      jobId, ordinal, refId, receipt: record.receipt, ...(record.reviewOverride !== undefined ? { reviewOverride: record.reviewOverride } : {}),
    }).catch(() => undefined);
    return 'passed';
  };

  void (async () => {
    let before: ReadonlySet<number> = new Set();
    try { before = await ports.measuredBefore(jobId); } catch { /* Measuring again is safe. */ }
    if (signal.aborted) return;
    for (const ordinal of walk) if (before.has(ordinal)) passed.add(ordinal);
    update(true);
    for (const ordinal of walk) {
      if (passed.has(ordinal)) continue;
      let outcome: 'passed' | 'failed' | null = null;
      for (;;) {
        if (!await waitForTurn()) return;
        // Given up, not failed, when the machine is wanted mid-photo: the same draft is tried again once it is free.
        const yielded = new AbortController();
        const yieldIfBusy = () => { if (!ports.mayWork()) yielded.abort(); };
        const unsubscribe = ports.subscribeMayWork?.(yieldIfBusy);
        const poll = setInterval(yieldIfBusy, FULL_SIZE_PASS_WAIT_MS);
        try { outcome = await measureOne(ordinal, AbortSignal.any([signal, yielded.signal])); } catch { outcome = null; /* Tried again on the next start. */ } finally {
          unsubscribe?.();
          clearInterval(poll);
        }
        if (signal.aborted) return;
        // An answer reached before the yield stands: its record is already written.
        if (outcome !== null || !yielded.signal.aborted) break;
      }
      if (outcome === 'passed') passed.add(ordinal);
      if (outcome === 'failed') failedOrdinals.add(ordinal);
      if (outcome === null) unmeasured.add(ordinal);
      update(true);
    }
    if (running.get(jobId) === controller) running.delete(jobId);
    update(false);
  })();

  return {
    stop() {
      if (signal.aborted) return;
      controller.abort();
      if (running.get(jobId) === controller) {
        running.delete(jobId);
        update(false);
      }
    },
  };
}

/**
 * The real ports, built here so the page's hook stays small and loads all of this with the pass. `recordPassed`
 * and `measuredBefore` come from the project record, which this module does not own.
 */
export function createFullSizePassPorts(projectId: string,
  record: Pick<FullSizePassPorts, 'recordPassed' | 'measuredBefore'>): FullSizePassPorts & { dispose(): void } {
  let pool: ProjectMethodBatchPool | undefined;
  return {
    ...record,
    readDraft: (jobId, ordinal) => automationJobsDatabase.readMethodCandidate(jobId, ordinal),
    // Keep's own materialize, in one worker. Without a worker it measures nothing: work on the main thread would
    // freeze a page the person did not ask to wait on, so those drafts are left to Keep, which measures for itself.
    async materialize(plan, candidate, signal) {
      if (typeof Worker === 'undefined' || typeof OffscreenCanvas === 'undefined' || signal.aborted) return { kind: 'unavailable' };
      const { ProjectMethodBatchPool: Pool } = await import('@/lib/automation/project/jobs/projectMethodBatchPool');
      pool ??= new Pool(1);
      try {
        return await pool.materialize(plan, candidate, signal);
      } catch {
        // Also the path of a yield to Keep All: ending the worker frees its full-size picture before Keep's starts.
        pool.dispose();
        pool = undefined;
        return { kind: 'unavailable' };
      }
    },
    // The same write a refused Keep makes, under the same photo lock, so a Keep or a second tab cannot race it.
    async recordFailed(plan, jobId, ordinal, payloadDigest, receipt) {
      const { scope, projectId: planProjectId } = await readProjectMethodPlan(plan);
      const target = scope.targets[ordinal];
      if (!target || planProjectId !== projectId) return false;
      const outcome = await withProjectPhotoWrite(projectId, target.documentRefId, async () => {
        if (!projectMethodTargetCurrent(await loadProjectStrict(projectId), scope, target)) return false;
        return (await automationJobsDatabase.recordMethodRasterFailure(
          plan, jobId, ordinal, payloadDigest, receipt, PROJECT_METHOD_COPY.fullSizeCheckFailed,
        )).status === 'updated';
      });
      return outcome === true;
    },
    mayWork: () => (typeof document === 'undefined' || document.visibilityState !== 'hidden')
      && catalogueKeepAllProgress(projectId) === null
      && !useAutomationJobsStore.getState().jobs.some(job => job.plan.projectMethod && projectMethodRunIsLive(job)),
    subscribeMayWork(listener) {
      const offKeepAll = subscribeCatalogueKeepAll(listener);
      const offJobs = useAutomationJobsStore.subscribe(listener);
      if (typeof document !== 'undefined') document.addEventListener('visibilitychange', listener);
      return () => {
        offKeepAll();
        offJobs();
        if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', listener);
      };
    },
    dispose() {
      pool?.dispose();
      pool = undefined;
    },
  };
}
