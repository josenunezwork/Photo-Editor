type Release = () => void;

interface Waiter {
  readonly signal: AbortSignal;
  readonly resolve: (release: Release) => void;
  readonly reject: (error: Error) => void;
  readonly abort: () => void;
}

function aborted(): Error { return new DOMException('The operation was aborted.', 'AbortError'); }

/** An abortable FIFO semaphore never charges callers while they wait for a slot. */
class Pool {
  private active = 0;
  private readonly waiters: Waiter[] = [];
  constructor(private limit: number) {}

  setLimit(limit: number): void { this.limit = limit; this.drain(); }

  async acquire(signal: AbortSignal): Promise<Release> {
    if (signal.aborted) throw aborted();
    return await new Promise<Release>((resolve, reject) => {
      const waiter: Waiter = {
        signal, resolve, reject,
        abort: () => {
          const index = this.waiters.indexOf(waiter);
          if (index >= 0) this.waiters.splice(index, 1);
          signal.removeEventListener('abort', waiter.abort);
          reject(aborted());
        },
      };
      this.waiters.push(waiter);
      signal.addEventListener('abort', waiter.abort, { once: true });
      if (signal.aborted) waiter.abort();
      else this.drain();
    });
  }

  private drain(): void {
    while (this.active < this.limit && this.waiters.length > 0) {
      const waiter = this.waiters.shift()!;
      waiter.signal.removeEventListener('abort', waiter.abort);
      if (waiter.signal.aborted) { waiter.reject(aborted()); continue; }
      this.active += 1;
      let released = false;
      waiter.resolve(() => { if (released) return; released = true; this.active -= 1; this.drain(); });
    }
  }
}

/** Task ordering is acquired before any pool, so queued work cannot mutate its grant. */
export class GeneralImageServiceScheduler {
  private readonly tasks = new Map<string, Promise<void>>();
  private readonly model = new Pool(4);
  private readonly local = new Pool(1);
  private readonly image = new Pool(2);

  setModelLimit(limit: number): void { this.model.setLimit(limit); }
  acquireModel(signal: AbortSignal): Promise<Release> { return this.model.acquire(signal); }
  acquireLocal(signal: AbortSignal): Promise<Release> { return this.local.acquire(signal); }
  acquireImage(signal: AbortSignal): Promise<Release> { return this.image.acquire(signal); }

  async acquireTask(taskId: string, signal: AbortSignal): Promise<Release> {
    if (signal.aborted) throw aborted();
    const previous = this.tasks.get(taskId) ?? Promise.resolve();
    let releaseGate!: () => void;
    const gate = new Promise<void>(resolve => { releaseGate = resolve; });
    const tail = previous.then(() => gate);
    this.tasks.set(taskId, tail);
    void tail.then(() => { if (this.tasks.get(taskId) === tail) this.tasks.delete(taskId); });
    let releaseDone = false;
    const release = () => { if (releaseDone) return; releaseDone = true; releaseGate(); };
    try {
      await new Promise<void>((resolve, reject) => {
        const onAbort = () => { signal.removeEventListener('abort', onAbort); reject(aborted()); };
        signal.addEventListener('abort', onAbort, { once: true });
        previous.then(() => { signal.removeEventListener('abort', onAbort); if (signal.aborted) reject(aborted()); else resolve(); });
        if (signal.aborted) onAbort();
      });
      return release;
    } catch (error) { release(); throw error; }
  }
}
