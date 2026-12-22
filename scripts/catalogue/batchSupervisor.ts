import { spawn, type ChildProcess } from 'node:child_process';
import { resolve } from 'node:path';

export const PHOTO_TIMEOUT_MS = 60_000;
/** How long a worker whose IPC channel closed mid-photo may take to exit on its own before it is killed. */
const DISCONNECT_GRACE_MS = 200;

export function photoDeadline<T>(
  label: string, run: () => Promise<T>, stop: () => void | Promise<void>, timeoutMs = PHOTO_TIMEOUT_MS,
): Promise<T> {
  return new Promise((accept, reject) => {
    let expired = false;
    const timer = setTimeout(() => {
      expired = true;
      const timeout = new Error(label + ' timed out after ' + timeoutMs + ' ms');
      Promise.resolve().then(stop).then(() => reject(timeout), () => reject(timeout));
    }, timeoutMs);
    Promise.resolve().then(run).then(
      result => { if (!expired) accept(result); },
      error => { if (!expired) reject(error); },
    ).finally(() => clearTimeout(timer));
  });
}

export async function superviseBatch<T, R>(
  items: readonly T[], concurrency: number, run: (item: T, index: number, workerIndex: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  let failed = false;
  let failure: unknown;
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, async (_, workerIndex) => {
    while (!failed && next < items.length) {
      const index = next++;
      try { results[index] = await run(items[index]!, index, workerIndex); }
      catch (error) { failed = true; failure = error; }
    }
  }));
  if (failed) throw failure;
  return results;
}

/** A worker sends `received` as soon as it takes a photo, before any work on it, then one `result` or `error`. */
interface WorkerResponse<T> { received?: true; result?: T; error?: string }

/**
 * Settles when the child has exited. Not 'close': once the parent disconnects the IPC channel, Node never emits
 * 'close' for the child, so waiting on it cost every shutdown its full deadline and, after a kill, hung forever.
 */
function exited(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
  return new Promise<void>(resolve => child.once('exit', () => resolve()));
}

/** Settles once the IPC channel has delivered its last message (or after 1 s, should a grandchild hold it open). */
function drained(child: ChildProcess): Promise<void> {
  if (!child.connected) return Promise.resolve();
  return new Promise<void>(resolve => {
    const timer = setTimeout(resolve, 1000);
    timer.unref();
    child.once('disconnect', () => { clearTimeout(timer); resolve(); });
  });
}

export class PersistentPhotoWorker<Work, Result> {
  private child: ChildProcess | undefined;
  /** Workers whose death settled the pending photo; one per worker however many of error/exit/close/disconnect fire. */
  private deaths = 0;
  get deathCount(): number { return this.deaths; }
  private current: { resolve: (value: Result) => void; reject: (error: Error) => void; received: boolean; untaken?: Error } | undefined;
  private stderr = '';

  constructor(
    private readonly operation: string,
    private readonly timeoutMs = PHOTO_TIMEOUT_MS,
    private readonly workerScript = resolve(import.meta.dirname, 'batchPhotoWorker.ts'),
  ) {}

  private start(): ChildProcess {
    const child = spawn(process.execPath, [resolve('node_modules/vite-node/vite-node.mjs'), this.workerScript], {
      serialization: 'advanced', detached: process.platform !== 'win32', stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
    });
    this.child = child;
    this.stderr = '';
    child.stderr?.on('data', chunk => { if (this.child === child) this.stderr = (this.stderr + String(chunk)).slice(-2048); });
    // First of error, exit, close and disconnect settles the pending photo, once (the guard). 'exit' matters: a worker
    // killed after its IPC channel is gone may never get 'close' (a grandchild still holds stderr), which stalled the batch.
    let lostChannel = false;
    let confirms = false; // this worker says when it takes a photo
    const dead = (reason: string) => {
      if (this.child !== child) return;
      this.child = undefined;
      this.deaths++;
      const error = new Error(reason + (this.stderr.trim() ? ': ' + this.stderr.trim() : ''));
      if (this.current && confirms && !this.current.received) this.current.untaken = error;
      this.current?.reject(error);
    };
    const exitReason = () => 'Image worker exited (' + (child.signalCode ?? child.exitCode) + ')'
      + (lostChannel ? ' after its IPC channel closed mid-photo' : '');
    child.once('error', error => dead(error.message));
    child.once('close', () => dead(exitReason()));
    // A result sent just before exiting is still buffered on a live channel: wait for its end (bounded) so it wins.
    void exited(child).then(() => drained(child)).then(() => dead(exitReason()));
    // A live worker whose channel is gone can never answer: kill it rather than hold the photo to its deadline. The exit
    // path then settles it, naming the lost channel. A short grace first: a result sent just before the disconnect
    // (already settled by 'message') wins, and a worker that is exiting anyway (a crash) keeps its own exit reason.
    // With no photo pending this is close() or an idle drop: request() replaces such a worker.
    child.once('disconnect', () => {
      const grace = new Promise<void>(resolve => setTimeout(resolve, DISCONNECT_GRACE_MS).unref());
      void Promise.race([exited(child), grace]).then(() => {
        if (this.child !== child || !this.current || child.exitCode !== null || child.signalCode !== null) return;
        lostChannel = true;
        this.kill(child).catch((error: unknown) => dead('Image worker IPC channel closed mid-photo; kill failed: ' + String(error)));
      });
    });
    child.on('message', (message: WorkerResponse<Result>) => {
      const current = this.current;
      if (this.child !== child || !current) return;
      if (message.received) { confirms = true; current.received = true; return; }
      this.current = undefined;
      if (message.error !== undefined) current.reject(new Error(message.error));
      else current.resolve(message.result!);
    });
    return child;
  }

  async request(work: Work): Promise<Result> {
    if (this.current) throw new Error('Image worker already has a photo');
    const first = await this.attempt(work);
    if (!('unsent' in first)) return first.result;
    // The worker never took the photo (it dropped its channel after the last answer, before or just after this photo was
    // sent): no work on it began, so give it to a fresh worker once rather than fail the batch.
    await this.stop(first.child);
    const second = await this.attempt(work);
    if ('unsent' in second) throw second.unsent;
    return second.result;
  }

  private async attempt(work: Work): Promise<{ result: Result } | { unsent: Error; child: ChildProcess }> {
    if (this.child && !this.child.connected) await this.stop(this.child);
    const child = this.child ?? this.start();
    let unsent = null as Error | null;
    let current = null as typeof this.current | null;
    try {
      return { result: await photoDeadline(this.operation, () => new Promise<Result>((resolve, reject) => {
        this.current = { resolve, reject, received: false };
        current = this.current;
        child.send({ operation: this.operation, work }, error => { if (error) { unsent = error; reject(error); } });
      }), () => this.stop(child), this.timeoutMs) };
    } catch (error) {
      const untaken = unsent ?? current?.untaken;
      if (untaken) return { unsent: untaken, child };
      throw error;
    } finally { this.current = undefined; }
  }

  private async stop(child: ChildProcess): Promise<void> {
    if (this.child === child) this.child = undefined;
    await this.kill(child);
  }

  /** Kills the worker's process group and settles once it has exited. Leaves `child` current, so death still settles. */
  private async kill(child: ChildProcess): Promise<void> {
    if (child.exitCode !== null || child.signalCode !== null || !child.pid) return;
    const closed = exited(child);
    if (process.platform === 'win32') child.kill('SIGKILL');
    else {
      try { process.kill(-child.pid, 'SIGKILL'); }
      catch (error) {
        // The group is this user's own, so macOS answers EPERM only when all that is left of it has exited and Node has
        // not yet been told: nothing to kill, and 'exit' is on its way.
        if (!['ESRCH', 'EPERM'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error;
      }
    }
    await closed;
  }

  async close(): Promise<void> {
    const child = this.child;
    if (!child) return;
    await photoDeadline('Image worker shutdown', () => {
      const done = exited(child);
      if (child.connected) child.disconnect();
      return done;
    }, () => this.stop(child), 5000).catch(() => undefined);
  }
}
