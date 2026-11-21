type Release = () => void;
type SchedulerResource = 'task' | 'model' | 'image' | 'sandbox' | 'native' | 'compute' | 'sam';

export class GeneralImageSchedulerBusyError extends Error {
  constructor(readonly resource: SchedulerResource) {
    super('The image worker scheduling queue is full.');
    this.name = 'GeneralImageSchedulerBusyError';
  }
}

interface Waiter {
  readonly signal: AbortSignal;
  readonly resolve: (release: Release) => void;
  readonly reject: (error: Error) => void;
  readonly abort: () => void;
}

function aborted(): Error { return new DOMException('The operation was aborted.', 'AbortError'); }

/** Waiting retains no resource permit; cancellation removes its listener and queue entry. */
class Pool {
  private active = 0;
  private readonly waiters: Waiter[] = [];
  constructor(
    private limit: number,
    private readonly resource: SchedulerResource,
    private readonly maxQueued = 8,
    private readonly onIdle?: () => void,
  ) {}

  get idle(): boolean { return this.active === 0 && this.waiters.length === 0; }

  setLimit(limit: number): void {
    if (!Number.isSafeInteger(limit) || limit < 1) throw new RangeError('Invalid scheduler limit.');
    this.limit = limit;
    this.drain();
  }

  async acquire(signal: AbortSignal): Promise<Release> {
    if (signal.aborted) throw aborted();
    if (this.active < this.limit && this.waiters.length === 0) return this.enter();
    if (this.waiters.length >= this.maxQueued) throw new GeneralImageSchedulerBusyError(this.resource);
    return await new Promise<Release>((resolve, reject) => {
      const waiter: Waiter = {
        signal, resolve, reject,
        abort: () => {
          const index = this.waiters.indexOf(waiter);
          if (index < 0) return;
          this.waiters.splice(index, 1);
          signal.removeEventListener('abort', waiter.abort);
          reject(aborted());
          this.notifyIdle();
        },
      };
      this.waiters.push(waiter);
      signal.addEventListener('abort', waiter.abort, { once: true });
      if (signal.aborted) waiter.abort();
      else this.drain();
    });
  }

  private enter(): Release {
    this.active += 1;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.active -= 1;
      this.drain();
    };
  }

  private notifyIdle(): void { if (this.idle) this.onIdle?.(); }

  private drain(): void {
    while (this.active < this.limit && this.waiters.length > 0) {
      const waiter = this.waiters.shift()!;
      waiter.signal.removeEventListener('abort', waiter.abort);
      if (waiter.signal.aborted) { waiter.reject(aborted()); continue; }
      waiter.resolve(this.enter());
    }
    this.notifyIdle();
  }
}

export interface GeneralImageServiceSchedulerOptions {
  readonly maxQueuedPerTask?: number;
  readonly maxResourceWaiters?: number;
  readonly serializeLocalCompute?: boolean;
  /** Maximum concurrent isolated Python sandbox containers (1..3); defaults to 1. */
  readonly sandboxConcurrency?: number;
}

/** Callers acquire task ordering before resource pools and retain it through cleanup. */
export class GeneralImageServiceScheduler {
  private readonly tasks = new Map<string, Pool>();
  private readonly model: Pool;
  private readonly sam: Pool;
  private readonly sandbox: Pool;
  private readonly branchSandbox = new Pool(3, 'sandbox');
  private readonly native: Pool;
  private readonly image: Pool;
  private readonly maxQueuedPerTask: number;

  constructor(options: GeneralImageServiceSchedulerOptions = {}) {
    this.maxQueuedPerTask = options.maxQueuedPerTask ?? 2;
    if (!Number.isSafeInteger(this.maxQueuedPerTask) || this.maxQueuedPerTask < 0 || this.maxQueuedPerTask > 8) {
      throw new RangeError('Invalid task scheduling queue limit.');
    }
    const sandboxConcurrency = options.sandboxConcurrency ?? 1;
    if (!Number.isSafeInteger(sandboxConcurrency) || sandboxConcurrency < 1 || sandboxConcurrency > 3) {
      throw new RangeError('Invalid sandbox concurrency limit.');
    }
    const maxResourceWaiters = options.maxResourceWaiters ?? 8;
    this.model = new Pool(4, 'model', maxResourceWaiters);
    this.image = new Pool(4, 'image', maxResourceWaiters);
    this.sam = new Pool(1, 'sam', maxResourceWaiters);
    this.sandbox = new Pool(sandboxConcurrency, 'sandbox', maxResourceWaiters);
    this.native = options.serializeLocalCompute ? this.sandbox : new Pool(1, 'native', maxResourceWaiters);
  }

  setModelLimit(limit: number): void { this.model.setLimit(limit); }
  acquireModel(signal: AbortSignal): Promise<Release> { return this.model.acquire(signal); }
  acquireSandbox(signal: AbortSignal): Promise<Release> { return this.sandbox.acquire(signal); }
  acquireBranchSandbox(signal: AbortSignal): Promise<Release> { return this.branchSandbox.acquire(signal); }
  acquireNative(signal: AbortSignal): Promise<Release> { return this.native.acquire(signal); }
  acquireLocal(signal: AbortSignal): Promise<Release> { return this.acquireNative(signal); }
  acquireSam(signal: AbortSignal): Promise<Release> { return this.sam.acquire(signal); }
  acquireImage(signal: AbortSignal): Promise<Release> { return this.image.acquire(signal); }

  /** Idle describes scheduler ownership only; grant retirement remains service-owned. */
  isTaskIdle(taskId: string): boolean { return !this.tasks.has(taskId); }

  async acquireTask(taskId: string, signal: AbortSignal): Promise<Release> {
    if (signal.aborted) throw aborted();
    let pool = this.tasks.get(taskId);
    if (!pool) {
      const created = new Pool(1, 'task', this.maxQueuedPerTask, () => {
        if (this.tasks.get(taskId) === created) this.tasks.delete(taskId);
      });
      pool = created;
      this.tasks.set(taskId, pool);
    }
    return await pool.acquire(signal);
  }
}
