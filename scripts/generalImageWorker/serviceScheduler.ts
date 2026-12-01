import { timeImageWorkerPhase } from './phaseTiming';

type Release = () => void;
type SchedulerResource = 'task' | 'model' | 'image' | 'native' | 'sandbox' | 'compute' | 'sam';

export class GeneralImageSchedulerBusyError extends Error {
  constructor(readonly resource: SchedulerResource) {
    super('The image worker scheduling queue is full.');
    this.name = 'GeneralImageSchedulerBusyError';
  }
}

interface Waiter {
  readonly background: boolean;
  readonly permits: number;
  readonly signal: AbortSignal;
  readonly resolve: (release: Release) => void;
  readonly reject: (error: Error) => void;
  readonly abort: () => void;
}

function aborted(): Error { return new DOMException('The operation was aborted.', 'AbortError'); }

/** Waiting retains no resource permit; cancellation removes its listener and queue entry. */
class Pool {
  private usedPermits = 0;
  private readonly waiters: Waiter[] = [];
  constructor(
    private limit: number,
    private readonly resource: SchedulerResource,
    private readonly maxQueued = 8,
    private readonly onIdle?: () => void,
  ) {}

  get idle(): boolean { return this.usedPermits === 0 && this.waiters.length === 0; }

  setLimit(limit: number): void {
    if (!Number.isSafeInteger(limit) || limit < 1) throw new RangeError('Invalid scheduler limit.');
    this.limit = limit;
    this.drain();
  }

  async acquire(signal: AbortSignal, { background = false, permits = 1 } = {}): Promise<Release> {
    if (signal.aborted) throw aborted();
    if (this.usedPermits + permits <= this.limit && this.waiters.length === 0) return this.enter(permits);
    if (this.waiters.length >= this.maxQueued) throw new GeneralImageSchedulerBusyError(this.resource);
    return await new Promise<Release>((resolve, reject) => {
      const waiter: Waiter = {
        background, permits,
        signal, resolve, reject,
        abort: () => {
          const index = this.waiters.indexOf(waiter);
          if (index < 0) return;
          this.waiters.splice(index, 1);
          signal.removeEventListener('abort', waiter.abort);
          reject(aborted());
          this.drain();
        },
      };
      const nextBackground = background ? -1 : this.waiters.findIndex(entry => entry.background);
      if (nextBackground < 0) this.waiters.push(waiter);
      else this.waiters.splice(nextBackground, 0, waiter);
      signal.addEventListener('abort', waiter.abort, { once: true });
      if (signal.aborted) waiter.abort();
      else this.drain();
    });
  }

  private enter(permits: number): Release {
    this.usedPermits += permits;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.usedPermits -= permits;
      this.drain();
    };
  }

  private drain(): void {
    while (this.waiters.length > 0 && this.usedPermits + this.waiters[0]!.permits <= this.limit) {
      const waiter = this.waiters.shift()!;
      waiter.signal.removeEventListener('abort', waiter.abort);
      if (waiter.signal.aborted) { waiter.reject(aborted()); continue; }
      waiter.resolve(this.enter(waiter.permits));
    }
    if (this.idle) this.onIdle?.();
  }
}

export interface GeneralImageServiceSchedulerOptions {
  readonly maxQueuedPerTask?: number;
  readonly maxResourceWaiters?: number;
  readonly maxLocalResourceWaiters?: number;
  readonly sandboxConcurrency?: number;
  readonly layerSourceConcurrency?: number;
}

/** Callers acquire task ordering before resource pools and retain it through cleanup. */
export class GeneralImageServiceScheduler {
  private readonly tasks = new Map<string, Pool>();
  private readonly model: Pool;
  private readonly sam: Pool;
  private readonly native: Pool;
  private readonly image: Pool;
  private readonly sandbox: Pool;
  private readonly maxQueuedPerTask: number;
  private readonly layerSourceConcurrency: number;

  constructor(options: GeneralImageServiceSchedulerOptions = {}) {
    this.maxQueuedPerTask = options.maxQueuedPerTask ?? 2;
    if (!Number.isSafeInteger(this.maxQueuedPerTask) || this.maxQueuedPerTask < 0 || this.maxQueuedPerTask > 8) {
      throw new RangeError('Invalid task scheduling queue limit.');
    }
    this.layerSourceConcurrency = options.layerSourceConcurrency ?? 1;
    if (!Number.isSafeInteger(this.layerSourceConcurrency) || this.layerSourceConcurrency < 1) {
      throw new RangeError('Invalid layer-source concurrency.');
    }
    const maxLocalWaiters = options.maxLocalResourceWaiters ?? options.maxResourceWaiters ?? 8;
    const paidResourceWaiters = options.maxResourceWaiters ?? 32;
    this.model = new Pool(4, 'model', paidResourceWaiters);
    this.image = new Pool(4, 'image', paidResourceWaiters);
    this.sandbox = new Pool(1, 'sandbox', options.maxResourceWaiters ?? 32);
    this.sandbox.setLimit(options.sandboxConcurrency ?? 1);
    this.sam = new Pool(1, 'sam', maxLocalWaiters);
    this.native = new Pool(1, 'native', maxLocalWaiters);
  }

  setModelLimit(limit: number): void { this.model.setLimit(limit); }
  acquireModel(signal: AbortSignal): Promise<Release> { return timeImageWorkerPhase('queue-model', () => this.model.acquire(signal)); }
  acquireSandbox(signal: AbortSignal): Promise<Release> { return timeImageWorkerPhase('queue-sandbox', () => this.sandbox.acquire(signal)); }
  acquireNative(signal: AbortSignal, background = false): Promise<Release> { return timeImageWorkerPhase('queue-native', () => this.native.acquire(signal, { background })); }
  acquireSam(signal: AbortSignal): Promise<Release> { return timeImageWorkerPhase('queue-sam', () => this.sam.acquire(signal)); }
  acquireImage(signal: AbortSignal): Promise<Release> { return timeImageWorkerPhase('queue-image', () => this.image.acquire(signal)); }

  /** Idle describes scheduler ownership only; grant retirement remains service-owned. */
  isTaskIdle(taskId: string): boolean { return !this.tasks.has(taskId); }

  async acquireTask(taskId: string, signal: AbortSignal, mode: 'exclusive' | 'layer-source' = 'exclusive'): Promise<Release> {
    if (signal.aborted) throw aborted();
    let pool = this.tasks.get(taskId);
    if (!pool) {
      const created = new Pool(this.layerSourceConcurrency, 'task', this.maxQueuedPerTask, () => {
        if (this.tasks.get(taskId) === created) this.tasks.delete(taskId);
      });
      pool = created;
      this.tasks.set(taskId, pool);
    }
    // Competing layer sources can share a task. Grant-changing work waits for every source to drain.
    const permits = mode === 'layer-source' ? 1 : this.layerSourceConcurrency;
    return await timeImageWorkerPhase('queue-task', () => pool.acquire(signal, { permits }));
  }
}
