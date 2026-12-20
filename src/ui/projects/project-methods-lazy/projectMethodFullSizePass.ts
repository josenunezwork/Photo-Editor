import type { LocalMethodReceipt } from '@/lib/automation/generalImage/methodLocalRunner';
import { automationJobsDatabase } from '@/lib/automation/project/jobs/database';
import type { ProjectMethodBatchPool } from '@/lib/automation/project/jobs/projectMethodBatchPool';
import { validateMethodCandidate, type ProjectMethodMaterialization } from '@/lib/automation/project/jobs/projectMethodCandidate';
import { PROJECT_METHOD_COPY } from '@/lib/automation/project/jobs/projectMethodCopy';
import { projectMethodTargetCurrent, readProjectMethodPlan } from '@/lib/automation/project/jobs/projectMethodPlan';
import { projectMethodRunIsLive, projectMethodSource, type ProjectMethodCandidateRecord } from '@/lib/automation/project/jobs/projectMethodTypes';
import type { AutomationJobPlan, AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import { loadProjectStrict } from '@/lib/library/libraryDb';
import { withProjectPhotoWrite } from '@/lib/library/projectPhotoOpenLock';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { catalogueKeepAllProgress, subscribeCatalogueKeepAll } from '@/ui/projects/catalogue-flow/catalogueKeepAllState';
import { projectMethodKeepPoolLimits, projectMethodKeepWorkingBytes } from './projectMethodKeepPool';

const FULL_SIZE_PASS_MAX_WORKERS = 3;
const FULL_SIZE_PASS_LARGE_PHOTO_PIXELS = 12_000_000;
const FULL_SIZE_PASS_LARGE_PHOTO_MAX_WORKERS = 2;

function targetPixels(target: { readonly sourceJson?: string } | undefined): number {
  if (!target?.sourceJson) return 0;
  try {
    const source = projectMethodSource(target as Parameters<typeof projectMethodSource>[0]);
    return Number.isFinite(source.width) && Number.isFinite(source.height) ? source.width * source.height : 0;
  } catch {
    return 0;
  }
}

/**
 * Memory-bounded concurrency for the full-size pass: up to 3 workers via `projectMethodKeepPoolLimits`
 * within the working-bytes budget, capped at 2 workers above 12 MP (where `memCap` drops to 1 above
 * ~25.4 MP under the 1.8 GiB pool ceiling, or earlier when device memory or heap headroom is tight).
 */
export function fullSizePassConcurrency(
  targets: readonly ({ readonly sourceJson?: string } | undefined)[],
  count: number,
  capacity?: Parameters<typeof projectMethodKeepPoolLimits>[1],
): number {
  if (count <= 1) return 1;
  let maxPixels = 0;
  for (const target of targets) maxPixels = Math.max(maxPixels, targetPixels(target));
  const memory = typeof performance !== 'undefined'
    ? (performance as Performance & { memory?: { jsHeapSizeLimit: number; usedJSHeapSize: number } }).memory
    : undefined;
  const resolvedCapacity = capacity ?? {
    hardwareConcurrency: typeof navigator !== 'undefined' ? navigator.hardwareConcurrency || 4 : 4,
    deviceMemory: typeof navigator !== 'undefined' ? (navigator as Navigator & { deviceMemory?: number }).deviceMemory : undefined,
    heapLimit: memory?.jsHeapSizeLimit,
    heapUsed: memory?.usedJSHeapSize,
  };
  const limits = projectMethodKeepPoolLimits(count, resolvedCapacity);
  const memCap = Math.max(1, Math.floor(limits.budget / projectMethodKeepWorkingBytes(maxPixels)));
  // Above 12 MP, cap the background pass at 2 workers rather than dropping straight to 1: a 4032x3024
  // camera photo is 12.19 MP, and `memCap` already serializes anything that will not fit two workers in budget.
  const maxWorkers = maxPixels > FULL_SIZE_PASS_LARGE_PHOTO_PIXELS
    ? FULL_SIZE_PASS_LARGE_PHOTO_MAX_WORKERS
    : FULL_SIZE_PASS_MAX_WORKERS;
  return Math.max(1, Math.min(maxWorkers, limits.workers, memCap));
}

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
  /** Maximum drafts materialized concurrently; defaults to 1. */
  readonly concurrency?: number | ((job: AutomationJobRecord, ordinals: readonly number[]) => number);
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

  type PreparedMeasurement =
    | { readonly kind: 'passed'; readonly recordInput?: Parameters<FullSizePassPorts['recordPassed']>[0] }
    | { readonly kind: 'failed'; readonly payloadDigest: string; readonly receipt?: LocalMethodReceipt }
    | { readonly kind: 'unmeasured' };

  const prepareOne = async (ordinal: number, photo: AbortSignal): Promise<PreparedMeasurement | null> => {
    const draft = await ports.readDraft(jobId, ordinal);
    if (photo.aborted || !draft || draft.jobId !== jobId || draft.ordinal !== ordinal) return null;
    // Keyed by digest, so a draft made again (a Review choice) is measured afresh.
    if (failedDrafts.get(jobId)?.get(ordinal) === draft.payloadDigest) {
      return { kind: 'failed', payloadDigest: draft.payloadDigest };
    }
    // A draft made at full size already passed every full-size check when it was made.
    if (!draft.candidate.deferredRaster) return draft.nativePixels ? { kind: 'passed' } : { kind: 'unmeasured' };
    const result = await ports.materialize(job.plan, draft, photo);
    if (photo.aborted) return null;
    if (result.kind === 'needs-check') {
      return { kind: 'failed', payloadDigest: draft.payloadDigest, receipt: result.receipt };
    }
    if (result.kind !== 'full') return { kind: 'unmeasured' };
    // The same acceptance Keep applies before publishing; the record is not kept past this check.
    const { record } = result;
    if (record.id !== draft.id || record.receipt.planDigest !== draft.receipt.planDigest
      || record.candidate.deferredRaster || !record.nativePixels) return { kind: 'unmeasured' };
    if (!await validateMethodCandidate(job.plan, record) || photo.aborted) return null;
    const refId = job.plan.projectMethod?.targets[ordinal]?.documentRefId;
    if (!refId) return { kind: 'unmeasured' };
    return {
      kind: 'passed',
      recordInput: {
        jobId, ordinal, refId, receipt: record.receipt, ...(record.reviewOverride !== undefined ? { reviewOverride: record.reviewOverride } : {}),
      },
    };
  };

  const runPrepared = async (ordinal: number): Promise<PreparedMeasurement> => {
    for (;;) {
      if (!await waitForTurn()) return { kind: 'unmeasured' };
      // Given up, not failed, when the machine is wanted mid-photo: the same draft is tried again once it is free.
      const yielded = new AbortController();
      const yieldIfBusy = () => { if (!ports.mayWork()) yielded.abort(); };
      const unsubscribe = ports.subscribeMayWork?.(yieldIfBusy);
      const poll = setInterval(yieldIfBusy, FULL_SIZE_PASS_WAIT_MS);
      let prepared: PreparedMeasurement | null = null;
      try {
        prepared = await prepareOne(ordinal, AbortSignal.any([signal, yielded.signal]));
      } catch {
        prepared = { kind: 'unmeasured' }; /* Tried again on the next start. */
      } finally {
        unsubscribe?.();
        clearInterval(poll);
      }
      if (signal.aborted) return { kind: 'unmeasured' };
      if (prepared !== null) return prepared;
      if (!yielded.signal.aborted) return { kind: 'unmeasured' };
    }
  };

  const commitPrepared = async (ordinal: number, prepared: PreparedMeasurement): Promise<'passed' | 'failed' | null> => {
    if (signal.aborted) return null;
    if (prepared.kind === 'passed') {
      if (prepared.recordInput) {
        // A record that cannot be written still counts for this visit.
        await ports.recordPassed(prepared.recordInput).catch(() => undefined);
      }
      return 'passed';
    }
    if (prepared.kind === 'failed') {
      if (!prepared.receipt) return 'failed';
      if (!await ports.recordFailed(job.plan, jobId, ordinal, prepared.payloadDigest, prepared.receipt)) return null;
      if (!failedDrafts.has(jobId)) failedDrafts.set(jobId, new Map());
      failedDrafts.get(jobId)!.set(ordinal, prepared.payloadDigest);
      return 'failed';
    }
    return null;
  };

  void (async () => {
    let before: ReadonlySet<number> = new Set();
    try { before = await ports.measuredBefore(jobId); } catch { /* Measuring again is safe. */ }
    if (signal.aborted) return;
    for (const ordinal of walk) if (before.has(ordinal)) passed.add(ordinal);
    update(true);
    const remaining = walk.filter(ordinal => !passed.has(ordinal));
    const width = Math.max(1, typeof ports.concurrency === 'function' ? ports.concurrency(job, remaining) : (ports.concurrency ?? 1));
    const slots = new Map<number, { result?: PreparedMeasurement }>();
    let nextIdx = 0;
    let active = 0;
    let wake: (() => void) | undefined;
    const notify = () => { wake?.(); wake = undefined; };
    const onAbort = () => notify();
    signal.addEventListener('abort', onAbort, { once: true });
    const fill = () => {
      while (!signal.aborted && ports.mayWork() && nextIdx < remaining.length && active < width && slots.size < width) {
        const ordinal = remaining[nextIdx++]!;
        const slot: { result?: PreparedMeasurement } = {};
        slots.set(ordinal, slot);
        active++;
        void runPrepared(ordinal).then(result => {
          active--;
          slot.result = result;
          notify();
          fill();
        });
      }
    };
    try {
      for (const ordinal of remaining) {
        if (signal.aborted) return;
        if (!slots.has(ordinal)) {
          if (!await waitForTurn()) return;
          fill();
        }
        let slot = slots.get(ordinal);
        while (!signal.aborted && (!slot || !slot.result)) {
          if (!slot) {
            if (!await waitForTurn()) return;
            fill();
            slot = slots.get(ordinal);
            continue;
          }
          await new Promise<void>(resolve => { wake = resolve; });
          slot = slots.get(ordinal);
        }
        if (signal.aborted || !slot?.result) return;
        const outcome = await commitPrepared(ordinal, slot.result);
        slots.delete(ordinal);
        if (signal.aborted) return;
        if (outcome === 'passed') passed.add(ordinal);
        if (outcome === 'failed') failedOrdinals.add(ordinal);
        if (outcome === null) unmeasured.add(ordinal);
        update(true);
        fill();
      }
    } finally {
      signal.removeEventListener('abort', onAbort);
      slots.clear();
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
  let poolWidth = 1;
  return {
    ...record,
    concurrency(job, ordinals) {
      const targets = job.plan.projectMethod?.targets;
      const selected = targets ? ordinals.map(ordinal => targets[ordinal]) : [];
      poolWidth = fullSizePassConcurrency(selected, ordinals.length);
      return poolWidth;
    },
    readDraft: (jobId, ordinal) => automationJobsDatabase.readMethodCandidate(jobId, ordinal),
    // Keep's own materialize, in a memory-bounded worker pool. Without a worker it measures nothing: work on the main
    // thread would freeze a page the person did not ask to wait on, so those drafts are left to Keep.
    async materialize(plan, candidate, signal) {
      if (typeof Worker === 'undefined' || typeof OffscreenCanvas === 'undefined' || signal.aborted) return { kind: 'unavailable' };
      const { ProjectMethodBatchPool: Pool } = await import('@/lib/automation/project/jobs/projectMethodBatchPool');
      const width = pool ? pool.width : (poolWidth > 1 ? poolWidth : fullSizePassConcurrency(plan.projectMethod?.targets ?? [], plan.projectMethod?.targets.length ?? 1));
      const activePool = pool ??= new Pool(width);
      try {
        return await activePool.materialize(plan, candidate, signal);
      } catch {
        // On a yield to Keep All, ending the pool frees every worker's full-size picture before Keep's starts.
        if (signal.aborted && pool === activePool) {
          activePool.dispose();
          pool = undefined;
        }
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
