import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { promisify } from 'node:util';
import { workerProgram } from '../batchBuild/built';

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

export type WorkerLossKind = 'crash' | 'out of memory' | 'timeout';

/** The worker ended or stopped answering, so nothing was learned about the photo: another worker may still finish it. */
export class WorkerLostError extends Error {
  constructor(message: string, readonly kind: WorkerLossKind) {
    super(message);
    this.name = 'WorkerLostError';
  }
}

/** `environmentError` (storage.ts) knows this by name, so no per-photo catch turns it into one more failed photo. */
export class BatchStoppedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BatchStoppedError';
  }
}

const OUT_OF_MEMORY = /heap out of memory|out of memory|allocation failed|cannot allocate memory|ENOMEM/iu;
/** A worker that outlived its browser answers every later photo with one of these, so the worker is lost too. */
const BROWSER_GONE = /Target crashed|Page crashed|Target (?:page, context or browser|closed)|browser has been closed/iu;

export const outOfMemoryText = (text: string): boolean => OUT_OF_MEMORY.test(text);

export const firstLine = (text: string): string => text.split('\n', 1)[0]!.trim();

/**
 * What one batch does about photos whose worker died, shared by all of its worker slots. A photo gets `retries` fresh
 * workers, then is set aside. `stopAfter` different photos set aside with no answer for any photo in between means the
 * machine or the setup is at fault, so the batch stops instead of spending the rest of its photos.
 */
export class WorkerLosses {
  private readonly inARow = new Set<string>();
  private stopped: BatchStoppedError | undefined;

  constructor(
    private readonly log: (line: string) => void = line => console.error(line),
    readonly retries = 2,
    private readonly stopAfter = 5,
  ) {}

  check(): void { if (this.stopped) throw this.stopped; }

  answered(): void { this.inARow.clear(); }

  retrying(photo: string, reason: string, retry: number): void {
    this.log(`${photo}: ${firstLine(reason)}. Trying it again on a fresh worker (retry ${retry} of ${this.retries}).`);
  }

  setAside(photo: string, reason: string): void {
    this.log(`${photo}: set aside after ${this.retries + 1} tries. ${firstLine(reason)}`);
    this.inARow.add(photo);
    if (this.inARow.size < this.stopAfter) return;
    this.stopped = new BatchStoppedError(`Stopped: ${this.inARow.size} photos in a row ended their worker on every try (`
      + [...this.inARow].join(', ') + `). Last reason: ${firstLine(reason)}. Finished photos are saved; `
      + 'fix the cause, then run the same command again to continue.');
    throw this.stopped;
  }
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

export const WORKER_MARK_ENV = 'GIMPSHOP_WORKER_MARK';

/**
 * Ends the browsers a dead worker left behind. Playwright gives Chromium its own process group, so neither killing the
 * worker's group nor a worker crash ends it. Every process a worker starts inherits its random mark in the environment,
 * so the mark selects only that worker's processes. `ps` output is matched here and never logged.
 */
export async function endWorkerProcesses(mark: string): Promise<void> {
  if (process.platform === 'win32') return;
  // The user's own processes with their environment: BSD `E` on macOS, `e` elsewhere.
  const { stdout } = await promisify(execFile)('ps', [process.platform === 'darwin' ? 'xwwE' : 'xwwe', '-o', 'pid=,command='],
    { maxBuffer: 256 * 1024 ** 2 });
  for (const line of stdout.split('\n')) {
    if (!line.includes(WORKER_MARK_ENV + '=' + mark)) continue;
    try { process.kill(Number.parseInt(line, 10), 'SIGKILL'); } catch { /* already gone */ }
  }
}

export class PersistentPhotoWorker<Work, Result> {
  private child: ChildProcess | undefined;
  /** Workers whose death settled the pending photo; one per worker however many of error/exit/close/disconnect fire. */
  private deaths = 0;
  get deathCount(): number { return this.deaths; }
  private current: { resolve: (value: Result) => void; reject: (error: Error) => void } | undefined;
  private stderr = '';
  /** Settles when browsers of workers that died are gone, so a fresh worker does not share the memory with them. */
  private browsersEnded: Promise<unknown> = Promise.resolve();
  private busy = false;
  private closing = false;
  private retried = 0;
  /** Photos sent again to a fresh worker, over this slot's life. */
  get retryCount(): number { return this.retried; }

  constructor(
    private readonly operation: string,
    private readonly timeoutMs = PHOTO_TIMEOUT_MS,
    private readonly workerScript = resolve(import.meta.dirname, 'batchPhotoWorker.ts'),
    /** Absent, a lost photo rejects at once and the caller decides. Pass it only for work that is safe to repeat. */
    private readonly losses?: WorkerLosses,
  ) {}

  private start(): ChildProcess {
    const mark = randomUUID();
    const child = spawn(process.execPath, workerProgram(this.workerScript), {
      serialization: 'advanced', detached: process.platform !== 'win32', stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
      env: { ...process.env, [WORKER_MARK_ENV]: mark },
    });
    // A worker that ends by itself (exit 0) has closed its browser. Registered first, so kill() finds this already set.
    child.once('exit', code => {
      if (code !== 0) this.browsersEnded = Promise.allSettled([this.browsersEnded, endWorkerProcesses(mark)]);
    });
    this.child = child;
    this.stderr = '';
    child.stderr?.on('data', chunk => { if (this.child === child) this.stderr = (this.stderr + String(chunk)).slice(-2048); });
    // First of error, exit, close and disconnect settles the pending photo, once (the guard). 'exit' matters: a worker
    // killed after its IPC channel is gone may never get 'close' (a grandchild still holds stderr), which stalled the batch.
    let lostChannel = false;
    const dead = (reason: string) => {
      if (this.child !== child) return;
      this.child = undefined;
      this.deaths++;
      const detail = reason + (this.stderr.trim() ? ': ' + this.stderr.trim() : '');
      this.current?.reject(new WorkerLostError(detail, OUT_OF_MEMORY.test(detail) ? 'out of memory' : 'crash'));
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
      this.current = undefined;
      if (message.error !== undefined) current.reject(new Error(message.error));
      else current.resolve(message.result!);
    });
    return child;
  }

  /** `photo` names the work in messages. */
  async request(work: Work, photo = this.operation): Promise<Result> {
    if (this.busy) throw new Error('Image worker already has a photo');
    this.busy = true;
    this.closing = false;
    try {
      for (let retry = 0; ; retry++) {
        this.losses?.check();
        try {
          const result = await this.deliver(work);
          this.losses?.answered();
          return result;
        } catch (error) {
          if (!(error instanceof WorkerLostError)) {
            this.losses?.answered();
            throw error;
          }
          // A close() mid-photo ends the worker on purpose; a retry would start one that nobody closes.
          if (!this.losses || this.closing) throw error;
          if (retry < this.losses.retries) {
            this.retried++;
            this.losses.retrying(photo, error.message, retry + 1);
            continue;
          }
          const lost = new WorkerLostError(`Worker lost on all ${retry + 1} tries (${error.kind}): ${error.message}`, error.kind);
          this.losses.setAside(photo, lost.message);
          throw lost;
        }
      }
    } finally { this.busy = false; }
  }

  private async deliver(work: Work): Promise<Result> {
    const first = await this.attempt(work);
    if (!('unsent' in first)) return first.result;
    // The photo never reached the worker (its channel closed after the last answer but before Node reported it): give
    // it to a fresh worker once rather than fail the batch.
    await this.stop(first.child);
    const second = await this.attempt(work);
    if ('unsent' in second) throw new WorkerLostError(second.unsent.message, 'crash');
    return second.result;
  }

  private async attempt(work: Work): Promise<{ result: Result } | { unsent: Error; child: ChildProcess }> {
    if (this.child && !this.child.connected) await this.stop(this.child);
    if (!this.child) await this.browsersEnded;
    const child = this.child ?? this.start();
    let unsent = null as Error | null;
    let timedOut = false as boolean;
    try {
      return { result: await photoDeadline(this.operation, () => new Promise<Result>((resolve, reject) => {
        this.current = { resolve, reject };
        child.send({ operation: this.operation, work }, error => { if (error) { unsent = error; reject(error); } });
      }), () => { timedOut = true; return this.stop(child); }, this.timeoutMs) };
    } catch (error) {
      if (timedOut) throw new WorkerLostError((error as Error).message, 'timeout');
      if (unsent) return { unsent, child };
      if (error instanceof Error && !(error instanceof WorkerLostError) && BROWSER_GONE.test(error.message)) {
        await this.stop(child);
        throw new WorkerLostError('Image worker lost its browser: ' + error.message, 'crash');
      }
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
    this.closing = true;
    const child = this.child;
    if (child) {
      await photoDeadline('Image worker shutdown', () => {
        const done = exited(child);
        if (child.connected) child.disconnect();
        return done;
      }, () => this.stop(child), 5000).catch(() => undefined);
    }
    await this.browsersEnded;
  }
}
