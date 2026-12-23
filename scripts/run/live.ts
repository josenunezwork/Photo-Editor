/**
 * A run while it works: how far it is, and how a person stops it. `<out>/run-v1/now.json` is not part of the `run-v1` contract.
 * It is there only while a run works, and stays behind when the run did not get to its end, so that `run:read` can say how far it got.
 */
import { writeFileSync } from 'node:fs';
import { realpath, unlink } from 'node:fs/promises';
import { join } from 'node:path';

import { isRecord } from '@/lib/guards';
import { PHOTOS_FILE, readRun, RUN_FILE, RUN_FOLDER, type ReadRun, type RunFolder } from '@/lib/run/contract';
import { batchRead, missing } from '../catalogue/batchJournal';
import { BatchStoppedError } from '../catalogue/batchSupervisor';
import { openRunFolder } from './runFolder';

const NOW_FILE = 'now.json';
const SAVE_EVERY_MS = 1000;
/** `npm` passes Ctrl+C on to the command, which the terminal has told already: two signals, a few milliseconds apart, for one press. */
const SAME_PRESS_MS = 500;
const EXIT_CODES = { SIGINT: 130, SIGTERM: 143 } as const;
type StopSignal = keyof typeof EXIT_CODES;
const STOP_SIGNALS = Object.keys(EXIT_CODES) as StopSignal[];

/** A `BatchStoppedError`, so that nothing turns it into one more failed photo. */
class StoppedByPersonError extends BatchStoppedError {
  constructor() { super('Stopped by you. Finished photos are saved. Run the same command again to go on.'); }
  override toString(): string { return this.message; }
}

interface RunNow {
  readonly process: number;
  readonly startedAt: string;
  /** Photos with an answer in this run, those kept from an earlier run included. */
  readonly done: number;
  readonly stopAsked: boolean;
}

/** Listens for Ctrl+C and SIGTERM from the moment it is made; `end` must follow. */
export class LiveRun {
  private readonly startedAt = new Date().toISOString();
  private readonly done = new Set<string>();
  private readonly earlier = new Map(STOP_SIGNALS.map(signal => [signal, process.rawListeners(signal) as NodeJS.SignalsListener[]]));
  private askedAt: number | undefined;
  private file: { readonly path: string; readonly folder: RunFolder } | undefined;
  private timer: NodeJS.Timeout | undefined;
  private tail: Promise<unknown> = Promise.resolve();
  private ended = false;

  constructor(private readonly log: (line: string) => void) {
    for (const signal of STOP_SIGNALS) {
      // vite-node's own server ends the process on SIGTERM.
      process.removeAllListeners(signal);
      process.on(signal, this.onSignal);
    }
    process.on('exit', this.onExit);
  }

  get stopAsked(): boolean { return this.askedAt !== undefined; }

  /** Call it after the tool's first file and before the record is opened, which clears unfinished writes in the folder. */
  async open(out: string): Promise<void> {
    // Like the record: a run never depends on it, and what is wrong with the folder is said when the record is opened.
    const folder = await openRunFolder(out).catch(() => undefined);
    if (!folder) return;
    this.file = { path: join(out, RUN_FOLDER, NOW_FILE), folder };
    await this.save();
  }

  answered(photo: string): void {
    this.done.add(photo);
    this.timer ??= setTimeout(() => { this.timer = undefined; void this.save(); }, SAVE_EVERY_MS).unref();
  }

  throwIfStopped(): void { if (this.stopAsked) throw new StoppedByPersonError(); }

  /** What the run ends with: after a stop the first thing to break is only its consequence. */
  reason(error: unknown): unknown { return this.stopAsked && !(error instanceof BatchStoppedError) ? new StoppedByPersonError() : error; }

  async end(finished: boolean): Promise<void> {
    if (this.ended) return;
    this.ended = true;
    clearTimeout(this.timer);
    process.off('exit', this.onExit);
    for (const [signal, listeners] of this.earlier) {
      process.off(signal, this.onSignal);
      for (const listener of listeners) process.on(signal, listener);
    }
    await this.save();
    if (finished && this.file) await unlink(this.file.path).catch(() => undefined);
  }

  private text(): string {
    return JSON.stringify({ process: process.pid, startedAt: this.startedAt, done: this.done.size, stopAsked: this.stopAsked } satisfies RunNow) + '\n';
  }

  private save(): Promise<unknown> {
    return this.tail = this.tail.then(() => this.file?.folder.replace(NOW_FILE, this.text())).catch(() => undefined);
  }

  private readonly onSignal = (signal: NodeJS.Signals): void => {
    const now = performance.now();
    if (this.askedAt === undefined) {
      this.askedAt = now;
      this.log('Stopping: no new photo is started. Press Ctrl+C again to stop at once.');
      void this.save();
    } else if (now - this.askedAt > SAME_PRESS_MS) process.exit(EXIT_CODES[signal as StopSignal]);
  };

  /** The second Ctrl+C, or a browser of this process that ends it on the first one. */
  private readonly onExit = (): void => {
    if (this.file) try { writeFileSync(this.file.path, this.text()); } catch { /* The folder is gone. */ }
  };
}

/** The record in an output folder, or a plain sentence that says why there is none. */
export async function readRunIn(out: string): Promise<ReadRun> {
  const none = () => { throw new Error(`There is no ${RUN_FOLDER} record in ${out}`); };
  const folder = await realpath(join(out, RUN_FOLDER)).catch(none);
  const [run, photos] = await Promise.all([RUN_FILE, PHOTOS_FILE].map(async name => {
    const bytes = await batchRead(join(folder, name)).catch((error: unknown) => { if (missing(error)) return none(); throw error; });
    return bytes.toString('utf8');
  }));
  const read = readRun({ run: run!, photos: photos! });
  if (!read.ok) throw new Error('The record cannot be used: ' + read.problem);
  return read.value;
}

export async function readNow(out: string): Promise<RunNow | null> {
  const bytes = await batchRead(join(out, RUN_FOLDER, NOW_FILE)).catch((error: unknown) => { if (!missing(error)) throw error; });
  try {
    const now: unknown = JSON.parse(bytes?.toString('utf8') ?? 'null');
    return isRecord(now) && typeof now.process === 'number' && typeof now.startedAt === 'string' && typeof now.done === 'number'
      ? { process: now.process, startedAt: now.startedAt, done: now.done, stopAsked: now.stopAsked === true } : null;
  } catch { return null; }
}

export interface RunStatus {
  readonly state: 'running' | 'finished' | 'stopped-by-you' | 'died' | 'did-not-finish';
  /** The process that is working. */
  readonly process: number | null;
  /** Null when it is not known. */
  readonly done: number | null;
  readonly total: number | null;
  /** Why it did not finish. */
  readonly problem: string | null;
  /** It was asked to stop, and is still working on that. */
  readonly stopping?: true;
}

/** `holders` are the processes that work in the folder (`whoHolds`); `read` is null when no record was made yet. */
export function runStatus(read: ReadRun | null, holders: readonly number[] = [], now: RunNow | null = null): RunStatus {
  const total = read?.run.inputs.photos ?? null;
  if (holders.length) {
    const mine = now && holders.includes(now.process) ? now : null;
    // Until this run opens its own record, the one in the folder is an earlier run's.
    return { state: 'running', process: mine?.process ?? holders[0]!, done: mine?.done ?? null, total: read?.run.state === 'running' ? total : null, problem: null,
      ...(mine?.stopAsked ? { stopping: true } : {}) };
  }
  const ended = read !== null && read.run.finishedAt !== null && (!now || read.run.finishedAt >= now.startedAt);
  if (ended && read.finished) return { state: 'finished', process: null, done: total, total, problem: null };
  const left = { process: null, done: now?.done ?? null, total, problem: ended ? read.run.problem ?? null : null };
  if (now?.stopAsked) return { state: 'stopped-by-you', ...left };
  return { state: ended ? 'did-not-finish' : 'died', ...left };
}
