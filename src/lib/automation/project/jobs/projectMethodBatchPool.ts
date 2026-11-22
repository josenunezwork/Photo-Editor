import type { MethodSamPort } from '@/lib/automation/generalImage/methodLocalSam';
import type { LocalMethodCapabilitySessionHandle } from '@/lib/automation/generalImage/methodLocalRunner';
import type { MethodSampleWitness } from '@/lib/automation/generalImage/methodSampleProof';
import type { ProjectPhotoPrepLocator } from '@/lib/library/projectPhotoPrepStore';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import type { BrandMarkPhotoSummary } from '@/lib/marketplace/brandMarks';
import type { ObjectSegmentationConnection, OpenObjectSegmentation } from '@/lib/segmentation/objectSegmentationPort';
import type {
  ProjectMethodWorkerCall, ProjectMethodWorkerConfig, ProjectMethodWorkerOutcome, ProjectMethodWorkerRequest,
  ProjectMethodWorkerCallValue, ProjectMethodWorkerResponse, ProjectMethodWorkerResult, ProjectMethodWorkerTask,
} from './projectMethodBatchProtocol';
import { projectMethodCandidateTransfers } from './projectMethodBatchProtocol';
import type { ProjectMethodCandidateRecord } from './projectMethodTypes';
import type { AutomationJobPlan } from './types';
import { projectMethodSourceInput, type ProjectMethodReadPermission, type ProjectMethodSourceInput } from './projectMethodSourceReader';

const MIB = 1024 ** 2;
const GIB = 1024 ** 3;
const WITNESS_CACHE_BYTES = 128 * MIB;

export interface BatchPoolSizingInput {
  readonly hardwareConcurrency: number;
  readonly deviceMemoryGiB: number | null;
  readonly jsHeapLimitBytes: number | null;
  readonly maxTargetPixels: number;
  readonly targetCount: number;
}

export function computeProjectBatchPoolLimits(input: BatchPoolSizingInput) {
  const perWorkerPeakBytes = 64 * MIB + 64 * input.maxTargetPixels;
  const deviceBudget = input.deviceMemoryGiB !== null ? input.deviceMemoryGiB * GIB * 0.25
    : input.jsHeapLimitBytes !== null ? input.jsHeapLimitBytes * 0.45 : 768 * MIB;
  // Workers share renderer memory with the editor. Bitmap and canvas backing stores
  // escape V8's heap limit, and the candidate window has its own queued buffers.
  const poolBudgetBytes = Math.min(768 * MIB, deviceBudget);
  const cpuCap = Math.min(9, Math.max(1, Math.floor(input.hardwareConcurrency / 2)));
  const memCap = Math.max(1, Math.floor(poolBudgetBytes / perWorkerPeakBytes));
  const applyWorkers = Math.min(input.targetCount, cpuCap, memCap);
  return { applyWorkers, keepWorkers: Math.min(4, applyWorkers), perWorkerPeakBytes,
    maxInFlightCandidateBytes: Math.floor(poolBudgetBytes * 0.5) };
}

export function browserProjectBatchPoolLimits(maxTargetPixels: number, targetCount: number) {
  const device = navigator as Navigator & { deviceMemory?: number };
  const timing = performance as Performance & { memory?: { jsHeapSizeLimit?: number } };
  return computeProjectBatchPoolLimits({
    hardwareConcurrency: device.hardwareConcurrency || 4, deviceMemoryGiB: device.deviceMemory ?? null,
    jsHeapLimitBytes: timing.memory?.jsHeapSizeLimit ?? null, maxTargetPixels, targetCount,
  });
}

type Settled<T> = { readonly value: T } | { readonly error: unknown };

/** One consumer owns the commit boundary. Reserved bytes cover running and completed work alike. */
export async function runOrderedProjectMethodWindow<T>(input: {
  readonly from: number;
  readonly end: number;
  readonly workers: number;
  readonly byteLimit: number;
  readonly estimateBytes: (ordinal: number) => number;
  readonly prepare: (ordinal: number) => Promise<T>;
  readonly commit: (ordinal: number, result: T) => boolean | Promise<boolean>;
  readonly signal?: AbortSignal;
}): Promise<void> {
  const { from, end, workers, byteLimit, estimateBytes, prepare, commit, signal } = input;
  const window = new Map<number, { bytes: number; result?: Settled<T> }>();
  let next = from;
  let active = 0;
  let reserved = 0;
  let wake: (() => void) | undefined;
  let stopped = false;
  const changed = () => { wake?.(); wake = undefined; };
  const fill = () => {
    while (!stopped && !signal?.aborted && next < end && active < workers && window.size < 2 * workers) {
      const bytes = estimateBytes(next);
      // A single ordinary full-size target must be able to run even when it exceeds the queue allowance.
      if (window.size && reserved + bytes > byteLimit) return;
      const ordinal = next++;
      const slot: { bytes: number; result?: Settled<T> } = { bytes };
      window.set(ordinal, slot);
      reserved += bytes;
      active++;
      const settle = (result: Settled<T>) => {
        active--;
        if (stopped) return;
        slot.result = result;
        changed();
        fill();
      };
      void Promise.resolve().then(() => prepare(ordinal)).then(
        value => settle({ value }), error => settle({ error }),
      );
    }
  };
  signal?.addEventListener('abort', changed);
  try {
    fill();
    for (let ordinal = from; ordinal < end; ordinal++) {
      signal?.throwIfAborted();
      let slot = window.get(ordinal);
      while (!slot?.result) {
        await new Promise<void>(resolve => { wake = resolve; });
        signal?.throwIfAborted();
        slot = window.get(ordinal);
      }
      if ('error' in slot.result) throw slot.result.error;
      if (!await commit(ordinal, slot.result.value)) return;
      reserved -= slot.bytes;
      window.delete(ordinal);
      fill();
    }
  } finally {
    stopped = true;
    window.clear();
    signal?.removeEventListener('abort', changed);
  }
}

/** Capability, SAM, and the first mixed-backend model inference observe the serial photo order. */
class ProjectMethodPortTurns {
  private readonly finished = new Set<number>();
  private readonly waiting = new Map<number, { promise: Promise<void>; release: () => void }>();

  constructor(private next: number) {}

  wait(ordinal: number): Promise<void> {
    if (ordinal <= this.next) return Promise.resolve();
    const waiting = this.waiting.get(ordinal);
    if (waiting) return waiting.promise;
    let release!: () => void;
    const promise = new Promise<void>(resolve => { release = resolve; });
    this.waiting.set(ordinal, { promise, release });
    return promise;
  }

  finish(ordinal: number): void {
    if (ordinal < this.next) return;
    this.finished.add(ordinal);
    while (this.finished.delete(this.next)) this.next++;
    this.waiting.get(this.next)?.release();
    this.waiting.delete(this.next);
  }

  dispose(): void {
    for (const { release } of this.waiting.values()) release();
    this.waiting.clear();
  }
}

type Post = (message: ProjectMethodWorkerRequest, transfer?: Transferable[]) => void;
type Service = (call: ProjectMethodWorkerCall, post: Post, id: number, signal: AbortSignal) => Promise<{ value: ProjectMethodWorkerCallValue; transfer?: Transferable[] }>;
interface WorkerSlot {
  readonly worker: Worker;
  failed?: boolean;
  pending?: { id: number; fail: (error: unknown) => void };
}

export class ProjectMethodBatchPool {
  private readonly slots: WorkerSlot[] = [];
  private readonly affinity = new Map<string, WorkerSlot>();
  private nextId = 0;
  private closed = false;
  private config?: ProjectMethodWorkerConfig;
  private turns?: ProjectMethodPortTurns;
  private readonly aborter = new AbortController();

  constructor(readonly width: number) {}

  configure(config: ProjectMethodWorkerConfig, startOrdinal: number): void {
    this.config = config;
    this.turns = new ProjectMethodPortTurns(startOrdinal);
    for (const { worker } of this.slots) worker.postMessage({ kind: 'configure', config } satisfies ProjectMethodWorkerRequest);
  }

  completePorts(ordinal: number): void { this.turns?.finish(ordinal); }

  private acquire(sourceId: string): WorkerSlot {
    const preferred = this.affinity.get(sourceId);
    if (preferred && !preferred.pending && !preferred.failed) return preferred;
    const idle = this.slots.find(slot => !slot.pending && !slot.failed);
    if (idle) return idle;
    const failed = this.slots.findIndex(slot => slot.failed);
    if (failed >= 0) this.slots.splice(failed, 1);
    if (this.slots.length >= this.width) throw new Error('The local method worker pool is at capacity.');
    const worker = new Worker(new URL('./projectMethodBatch.worker.ts', import.meta.url), { type: 'module' });
    const slot: WorkerSlot = { worker };
    this.slots.push(slot);
    if (this.config) worker.postMessage({ kind: 'configure', config: this.config } satisfies ProjectMethodWorkerRequest);
    return slot;
  }

  private send(task: ProjectMethodWorkerTask, options: {
    readonly service?: Service;
    readonly portsDone?: () => void;
    readonly signal?: AbortSignal;
  } = {}): Promise<ProjectMethodWorkerResult> {
    if (this.closed) return Promise.reject(this.aborter.signal.reason);
    options.signal?.throwIfAborted();
    const slot = this.acquire(task.kind === 'materialize' ? task.record.id : task.source.id);
    if (task.kind === 'witness' || task.kind === 'brand-summary') this.affinity.set(task.source.id, slot);
    const id = ++this.nextId;
    const { worker } = slot;
    const post: Post = (message, transfer = []) => {
      if (slot.pending?.id === id) worker.postMessage(message, transfer);
    };
    return new Promise((resolve, reject) => {
      const calls = new Map<number, AbortController>();
      const finish = () => {
        options.signal?.removeEventListener('abort', cancel);
        for (const controller of calls.values()) controller.abort();
        calls.clear();
        slot.pending = undefined;
        worker.onmessage = worker.onerror = worker.onmessageerror = null;
        options.portsDone?.();
      };
      const fail = (error: unknown) => { finish(); reject(error); };
      const cancel = () => {
        worker.terminate();
        slot.failed = true;
        fail(options.signal?.reason);
      };
      slot.pending = { id, fail };
      options.signal?.addEventListener('abort', cancel, { once: true });
      const loseWorker = () => {
        worker.terminate();
        slot.failed = true;
        fail(new Error('A local method worker stopped responding.'));
      };
      worker.onerror = loseWorker;
      worker.onmessageerror = loseWorker;
      worker.onmessage = ({ data }: MessageEvent<ProjectMethodWorkerResponse>) => {
        if (data.id !== id) return;
        if (data.kind === 'ports-done') { options.portsDone?.(); return; }
        if (data.kind === 'result') { finish(); resolve(data.result); return; }
        if (data.kind === 'failed') { fail(new Error(data.error)); return; }
        if (data.kind === 'call-abort') { calls.get(data.callId)?.abort(); return; }
        const { call, callId } = data;
        const controller = new AbortController();
        calls.set(callId, controller);
        void Promise.resolve().then(() => {
          if (!options.service) throw new Error('This method worker task does not have a service port.');
          return options.service(call, post, id, controller.signal);
        }).then(
          response => post({ kind: 'reply', id, callId, value: response.value }, response.transfer),
          (error: unknown) => post({ kind: 'reply', id, callId, error: {
            message: error instanceof Error ? error.message : 'The local method service failed.',
            code: typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'string' ? error.code : undefined,
          } }),
        ).catch(fail).finally(() => calls.delete(callId));
      };
      try {
        post({ kind: 'task', id, task }, task.kind === 'materialize' ? projectMethodCandidateTransfers(task.record) : undefined);
      }
      catch (error) { fail(error); }
    });
  }

  async witness(source: ProjectMethodSourceInput): Promise<MethodSampleWitness | null> {
    const result = await this.send({ kind: 'witness', source, cacheBytes: Math.floor(WITNESS_CACHE_BYTES / this.width) });
    if (result.kind !== 'witness') throw new Error('The method worker returned the wrong response.');
    return result.witness;
  }

  async brandSummary(source: Extract<ProjectMethodSourceInput, { kind: 'snapshot' }>): Promise<BrandMarkPhotoSummary | null> {
    const result = await this.send({ kind: 'brand-summary', source, cacheBytes: Math.floor(WITNESS_CACHE_BYTES / this.width) });
    if (result.kind !== 'brand-summary') throw new Error('The method worker returned the wrong response.');
    return result.summary;
  }

  async prepare(ordinal: number, source: ProjectMethodSourceInput, sam: MethodSamPort | undefined,
    sessions: ReadonlyMap<string, LocalMethodCapabilitySessionHandle>, preparedPhoto?: ProjectPhotoPrepLocator,
    openModel?: OpenObjectSegmentation): Promise<ProjectMethodWorkerOutcome> {
    if (!this.turns) throw new Error('The method pool has no active job.');
    const turns = this.turns;
    const lifetime = this.aborter.signal;
    let connection: ObjectSegmentationConnection | undefined;
    const result = await this.send({ kind: 'prepare', source, ordinal, usePairedSam: sam !== undefined, preparedPhoto }, {
      async service(call, post, id, callerSignal) {
        const signal = AbortSignal.any([lifetime, callerSignal]);
        await turns.wait(ordinal);
        signal.throwIfAborted();
        if (call.service === 'model') {
          if (!openModel) throw new Error('Local object segmentation is unavailable.');
          const opened = await openModel(() => post({ kind: 'model-failed', id }), signal);
          if (signal.aborted) {
            opened.disconnect();
            signal.throwIfAborted();
          }
          connection = opened;
          return { value: connection.port, transfer: [connection.port] };
        }
        if (call.service === 'sam') {
          if (!sam) throw new Error('The local SAM session is unavailable.');
          return { value: await sam.segment(call.request, signal) };
        }
        const handle = sessions.get(call.capabilityId);
        if (!handle) throw new Error('The proven capability session is unavailable.');
        return { value: await handle.session.executePhoto(call.photo, handle.setSummary) };
      },
      portsDone() {
        connection?.disconnect();
        connection = undefined;
      },
    });
    if (result.kind === 'witness' || result.kind === 'brand-summary' || result.kind === 'materialized') throw new Error('The method worker returned the wrong response.');
    return result;
  }

  async materialize(plan: AutomationJobPlan, record: ProjectMethodCandidateRecord, signal?: AbortSignal) {
    const result = await this.send({ kind: 'materialize', plan, record }, { signal });
    if (result.kind !== 'materialized') throw new Error('The method worker returned the wrong response.');
    return result.result;
  }

  dispose(reason?: unknown): void {
    if (this.closed) return;
    this.closed = true;
    this.aborter.abort(reason);
    this.turns?.dispose();
    for (const slot of this.slots) {
      slot.pending?.fail(this.aborter.signal.reason);
      if (!slot.failed) slot.worker.terminate();
    }
    this.slots.length = 0;
    this.affinity.clear();
  }
}

let parked: { projectId: string; pool: ProjectMethodBatchPool; timeout: ReturnType<typeof setTimeout> } | null = null;

function parkProjectMethodBatchPool(projectId: string, pool: ProjectMethodBatchPool): void {
  if (parked) {
    clearTimeout(parked.timeout);
    parked.pool.dispose();
  }
  parked = { projectId, pool, timeout: setTimeout(() => { parked = null; pool.dispose(); }, 15_000) };
}

export function takeProjectMethodBatchPool(projectId: string, width: number): ProjectMethodBatchPool {
  if (!parked || parked.projectId !== projectId) return new ProjectMethodBatchPool(width);
  const { pool, timeout } = parked;
  parked = null;
  clearTimeout(timeout);
  if (pool.width === width) return pool;
  pool.dispose();
  return new ProjectMethodBatchPool(width);
}

export async function computeSnapshotBrandSummaries(
  projectId: string,
  docs: readonly LibraryDocumentRef[],
  signal?: AbortSignal,
): Promise<ReadonlyMap<LibraryDocumentRef, BrandMarkPhotoSummary | null>> {
  const snapshots = docs.flatMap(doc => doc.source.kind === 'snapshot' ? [{ doc, source: doc.source }] : []);
  const summaries = new Map<LibraryDocumentRef, BrandMarkPhotoSummary | null>();
  if (!snapshots.length) return summaries;
  const maxPixels = snapshots.reduce((max, { doc }) => Math.max(max, doc.width * doc.height), 0);
  const limits = browserProjectBatchPoolLimits(maxPixels, snapshots.length);
  const pool = takeProjectMethodBatchPool(projectId, limits.applyWorkers);
  try {
    await runOrderedProjectMethodWindow({
      from: 0, end: snapshots.length, workers: limits.applyWorkers, byteLimit: limits.maxInFlightCandidateBytes,
      estimateBytes: ordinal => {
        const { doc } = snapshots[ordinal]!;
        return doc.width * doc.height * 4;
      },
      prepare(ordinal) {
        const { doc, source } = snapshots[ordinal]!;
        return pool.brandSummary({ kind: 'snapshot', id: doc.id, tileDocumentId: source.tileDocumentId });
      },
      commit(ordinal, summary) {
        summaries.set(snapshots[ordinal]!.doc, summary);
        return true;
      },
      signal,
    });
    parkProjectMethodBatchPool(projectId, pool);
    return summaries;
  } catch (error) {
    pool.dispose(error);
    throw error;
  }
}

export async function computeTargetWitnessesParallel(project: LibraryProject, refIds: readonly string[],
  ensureReadPermission: ProjectMethodReadPermission, onProgress?: (done: number) => void, signal?: AbortSignal): Promise<readonly (MethodSampleWitness | null)[]> {
  const relevant = new Set(refIds);
  const docs = project.documents.filter(doc => relevant.has(doc.id));
  const maxPixels = docs.reduce((max, { width, height }) => Math.max(max, width * height), 0);
  const limits = browserProjectBatchPoolLimits(maxPixels, refIds.length);
  // A permission prompt and a linked file whose dimensions may have changed need a single foreground intake.
  const width = docs.some(doc => doc.source.kind === 'handle') ? 1 : limits.applyWorkers;
  if (!width) return [];
  const pool = new ProjectMethodBatchPool(width);
  const witnesses: (MethodSampleWitness | null)[] = [];
  try {
    await runOrderedProjectMethodWindow({
      from: 0, end: refIds.length, workers: width, byteLimit: limits.maxInFlightCandidateBytes,
      estimateBytes: () => maxPixels * 4,
      async prepare(ordinal) {
        const input = await projectMethodSourceInput(project, refIds[ordinal]!, ensureReadPermission).catch(() => null);
        return input ? pool.witness(input) : null;
      },
      commit(_ordinal, witness) {
        witnesses.push(witness);
        onProgress?.(witnesses.length);
        return true;
      },
      signal,
    });
    parkProjectMethodBatchPool(project.id, pool);
    return witnesses;
  } catch (error) {
    pool.dispose(error);
    throw error;
  }
}
