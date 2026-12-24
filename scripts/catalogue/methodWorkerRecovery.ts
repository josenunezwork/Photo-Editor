import { fork, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import type { MethodSubjectAdmission } from './methodSubjectAdmission';
import { endWorkerProcesses, outOfMemoryText, WorkerLosses, WorkerLostError, WORKER_MARK_ENV, type WorkerLossKind } from './batchSupervisor';
import { decodedSourceCacheForkEnv } from './localMethod';
import type { CaptionPhoto, CaptionPhotoMeasure } from './methodRecurringCaptions';
import { createMethodWorker, type MethodPhoto, type MethodSetPhoto, type MethodWorkerChild, type MethodWorkerOptions } from './methodWorker';
import { workerProgram } from '../batchBuild/built';
import { OWN_PROCESS_GROUP } from './sharedObjectModel';

/** Starts the `failures` entry of a photo that ended every worker it was given, so a later run tries it again. */
export const METHOD_WORKER_LOST = 'worker-lost';

/**
 * Well past anything a healthy photo needs: three photos may be ahead of it in the shared SAM 3.1 queue at three
 * minutes each, before its own three.
 */
const METHOD_PHOTO_TIMEOUT_MS = 15 * 60_000;

/** What one run did about photos whose worker died, shared by all of its workers. */
export class MethodWorkerRecovery {
  /** Photos that needed a fresh worker, with how many. */
  readonly retried = new Map<string, number>();
  /** Photos the shared marks or captions were learned without. */
  readonly unscanned = new Set<string>();
  readonly losses: WorkerLosses;

  constructor(log?: (line: string) => void, readonly timeoutMs = METHOD_PHOTO_TIMEOUT_MS) {
    this.losses = new WorkerLosses(log, 1);
  }
}

interface LiveWorker { readonly child: ChildProcess; readonly exited: Promise<void>; outOfMemory: boolean }

const lossText: Readonly<Record<WorkerLossKind, string>> = {
  crash: 'its worker process ended', 'out of memory': 'its worker process ran out of memory', timeout: 'it took too long',
};

/**
 * `createMethodWorker` already replaces a dead process on the next request; this sends the photo that was lost with it
 * once more, and ends whatever browser or model process the dead worker started. A photo the worker answers with an
 * error is not repeated: it would fail the same way.
 *
 * `scanWithout`: a photo lost during the set scans is left out of them and noted in `unscanned`, instead of ending the run.
 */
export function createRecoveringMethodWorker(options: MethodWorkerOptions, recovery: MethodWorkerRecovery, scanWithout: boolean) {
  let live = null as LiveWorker | null;
  // Settles when a dead worker's own children are gone, so its replacement does not share the memory with them.
  let ended: Promise<unknown> = Promise.resolve();
  const start = (): MethodWorkerChild => {
    const mark = randomUUID();
    const [program, ...args] = workerProgram(resolve(import.meta.dirname, 'methodWorker.ts'));
    const child = fork(program, [...args, '--method-worker'], {
      ...OWN_PROCESS_GROUP, serialization: 'advanced', stdio: ['ignore', 'ignore', 'pipe', 'ipc'], execArgv: [],
      env: { ...process.env, ...decodedSourceCacheForkEnv(), [WORKER_MARK_ENV]: mark },
    });
    const exited = new Promise<void>(done => {
      child.once('exit', code => {
        if (code !== 0) ended = Promise.allSettled([ended, endWorkerProcesses(mark)]);
        // The last words of an out-of-memory crash can arrive after the exit; a child of the worker may hold the pipe open.
        if (code === 0 || !child.stderr || child.stderr.readableEnded) { done(); return; }
        child.stderr.once('end', done);
        setTimeout(done, 1000).unref();
      });
      child.once('error', () => { if (child.pid === undefined) done(); });
    });
    const worker: LiveWorker = { child, exited, outOfMemory: false };
    let tail = '';
    child.stderr?.on('data', (chunk: Buffer) => {
      process.stderr.write(chunk);
      tail = (tail + String(chunk)).slice(-4096);
      // Kept, because the stack trace that follows pushes the message out of any tail.
      worker.outOfMemory ||= outOfMemoryText(tail);
    });
    live = worker;
    return child as MethodWorkerChild;
  };
  const worker = createMethodWorker({ fork: start, ...options });
  const kill = () => { live?.child.kill('SIGKILL'); };

  async function request<T>(photo: string, run: () => Promise<T>): Promise<T> {
    const { losses } = recovery;
    for (let tries = 1; ; tries++) {
      losses.check();
      await ended;
      let timedOut = false as boolean;
      const timer = setTimeout(() => { timedOut = true; kill(); }, recovery.timeoutMs);
      try {
        const result = await run();
        losses.answered();
        return result;
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        const lost = live as LiveWorker | null;
        if (!timedOut && reason !== 'method-worker-exited' && (lost === null || lost.child.connected)) {
          losses.answered();
          throw error;
        }
        // Its channel may close before it exits; the exit also says whether it ran out of memory.
        kill();
        await lost?.exited;
        const kind: WorkerLossKind = timedOut ? 'timeout' : lost?.outOfMemory ? 'out of memory' : 'crash';
        if (tries <= losses.retries) {
          recovery.retried.set(photo, tries);
          losses.retrying(photo, lossText[kind], tries);
          continue;
        }
        await ended;
        const failure = new WorkerLostError(`The photo was tried ${tries} times and not finished: ${lossText[kind]}`, kind);
        losses.setAside(photo, failure.message);
        throw failure;
      } finally { clearTimeout(timer); }
    }
  }
  /** The set scans learn from the other photos; the photo itself is still run, and fails on its own if it must. */
  const unlessLost = <T>(photo: string, run: () => Promise<T>, absent: T) => request(photo, run).catch((error: unknown) => {
    if (!scanWithout || !(error instanceof WorkerLostError)) throw error;
    recovery.unscanned.add(photo);
    return absent;
  });

  return {
    prepare: (photo: MethodSetPhoto, name: string) => unlessLost(name, () => worker.prepare(photo), null),
    caption: (photo: CaptionPhoto, name: string) => unlessLost<CaptionPhotoMeasure>(name, () => worker.caption(photo), { decoded: false }),
    execute: (photo: MethodPhoto, context: { readonly run: Parameters<typeof worker.execute>[1]['run']; readonly subjectAdmission: MethodSubjectAdmission }, name: string) =>
      request(name, () => worker.execute(photo, context)),
    /** The release's person check of one photo, on this worker's models. */
    person: (input: string, method: unknown, source: string) => request(source, () => worker.person(input, method, source)),
    async close() { await worker.close(); await ended; },
  };
}
