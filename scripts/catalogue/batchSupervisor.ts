import { spawn, type ChildProcess } from 'node:child_process';
import { resolve } from 'node:path';

export const PHOTO_TIMEOUT_MS = 60_000;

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

interface WorkerResponse<T> { result?: T; error?: string }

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
  /** Workers whose death settled the pending photo; one per worker however many of error/exit/close fire. */
  private deaths = 0;
  get deathCount(): number { return this.deaths; }
  private current: { resolve: (value: Result) => void; reject: (error: Error) => void } | undefined;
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
    // First of error, exit and close settles the pending photo, once (the guard). 'exit' matters: a worker killed after
    // its IPC channel is gone may never get 'close' (a grandchild still holds stderr), which stalled the batch.
    const dead = (reason: string) => {
      if (this.child !== child) return;
      this.child = undefined;
      this.deaths++;
      this.current?.reject(new Error(reason + (this.stderr.trim() ? ': ' + this.stderr.trim() : '')));
    };
    const exitReason = () => 'Image worker exited (' + (child.signalCode ?? child.exitCode) + ')';
    child.once('error', error => dead(error.message));
    child.once('close', () => dead(exitReason()));
    // A result sent just before exiting is still buffered on a live channel: wait for its end (bounded) so it wins.
    void exited(child).then(() => drained(child)).then(() => dead(exitReason()));
    child.on('message', (message: WorkerResponse<Result>) => {
      if (this.child !== child || !this.current) return;
      if (message.error !== undefined) this.current.reject(new Error(message.error));
      else this.current.resolve(message.result!);
    });
    return child;
  }

  async request(work: Work): Promise<Result> {
    if (this.current) throw new Error('Image worker already has a photo');
    const child = this.child ?? this.start();
    try {
      return await photoDeadline(this.operation, () => new Promise<Result>((resolve, reject) => {
        this.current = { resolve, reject };
        child.send({ operation: this.operation, work }, error => { if (error) reject(error); });
      }), () => this.stop(child), this.timeoutMs);
    } finally { this.current = undefined; }
  }

  private async stop(child: ChildProcess): Promise<void> {
    if (this.child === child) this.child = undefined;
    if (child.exitCode !== null || child.signalCode !== null || !child.pid) return;
    const closed = exited(child);
    if (process.platform === 'win32') child.kill('SIGKILL');
    else {
      try { process.kill(-child.pid, 'SIGKILL'); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error; }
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
