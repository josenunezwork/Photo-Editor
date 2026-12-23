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
import { BatchStoppedError, firstLine } from '../catalogue/batchSupervisor';
import { message } from '../catalogue/storage';
import { endBySignal } from './exitCodes';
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
  constructor(fresh: boolean) {
    super(`Stopped by you. Finished photos are saved. Run ${fresh ? 'it again without --fresh' : 'the same command again'} to go on.`);
  }
  override toString(): string { return this.message; }
}

/** Every photo of the run is in one of `done`, `doneEarlier` and `left`. Null is not known. */
export interface RunProgress {
  /** Photos with an answer in this run, those it checked and kept included. */
  readonly done: number | null;
  /** Photos that an earlier run finished and this one has not come to. Only checking them tells whether they are kept. */
  readonly doneEarlier: number | null;
  /** Photos that no run has finished. */
  readonly left: number | null;
  readonly total: number | null;
}
const NOT_KNOWN: RunProgress = { done: null, doneEarlier: null, left: null, total: null };

interface RunNow extends RunProgress {
  readonly process: number;
  readonly startedAt: string;
  readonly stopAsked: boolean;
  /** Why it did not get to its end. Null while it works, and for good when it was killed. */
  readonly problem: string | null;
}

/** The runs of this process by output folder. A tool names its photos only to its record, which tells them to the run here. */
const working = new Map<string, LiveRun>();
export const liveRunIn = (out: string): LiveRun | undefined => working.get(out);

/** Listens for Ctrl+C and SIGTERM from the moment it is made; `end` must follow. */
export class LiveRun {
  private readonly startedAt = new Date().toISOString();
  private readonly done = new Set<string>();
  private photos: readonly string[] | undefined;
  private earlier: ReadonlySet<string> = new Set();
  private readonly listeners = new Map(STOP_SIGNALS.map(signal => [signal, process.rawListeners(signal) as NodeJS.SignalsListener[]]));
  private askedAt: number | undefined;
  private file: { readonly path: string; readonly folder: RunFolder; readonly before: string | null } | undefined;
  private timer: NodeJS.Timeout | undefined;
  private tail: Promise<unknown> = Promise.resolve();
  private ended = false;
  private problem: string | null = null;

  constructor(private readonly log: (line: string) => void, private readonly fresh = false) {
    for (const signal of STOP_SIGNALS) {
      // vite-node's own server ends the process on SIGTERM.
      process.removeAllListeners(signal);
      process.on(signal, this.onSignal);
    }
    process.on('exit', this.onExit);
  }

  get stopAsked(): boolean { return this.askedAt !== undefined; }

  /**
   * Call it as soon as the folder is this run's: until then `run:read` answers for the run before. It makes `run-v1/`, so a folder
   * that holds no run yet must have the tool's first file before.
   */
  async open(out: string): Promise<void> {
    if (working.get(out) === this) return;
    working.set(out, this);
    // Like the record: a run never depends on it, and what is wrong with the folder is said when the record is opened.
    const folder = await openRunFolder(out).catch(() => undefined);
    if (!folder) return;
    this.file = { path: join(out, RUN_FOLDER, NOW_FILE), folder, before: await folder.read(NOW_FILE).catch(() => null) };
    await this.save();
  }

  /** The photos this run sets out to do. Wait for it before the record is opened, which clears unfinished writes in the folder. */
  async expects(photos: readonly string[]): Promise<void> {
    this.photos = photos;
    await this.save();
  }

  finishedEarlier(photos: Iterable<string>): void { this.earlier = new Set(photos); }

  answered(photo: string): void {
    this.done.add(photo);
    this.timer ??= setTimeout(() => { this.timer = undefined; void this.save(); }, SAVE_EVERY_MS).unref();
  }

  get progress(): RunProgress {
    const done = this.done.size;
    if (!this.photos) return { ...NOT_KNOWN, done };
    const open = this.photos.filter(photo => !this.done.has(photo));
    const doneEarlier = open.filter(photo => this.earlier.has(photo)).length;
    return { done, doneEarlier, left: open.length - doneEarlier, total: this.photos.length };
  }

  throwIfStopped(): void { if (this.stopAsked) throw new StoppedByPersonError(this.fresh); }

  /** What the run ends with: after a stop the first thing to break is only its consequence. */
  reason(error: unknown): unknown { return this.stopAsked && !(error instanceof BatchStoppedError) ? new StoppedByPersonError(this.fresh) : error; }

  /** Without a `problem` the run is finished. Only the first call counts. */
  async end(problem?: unknown): Promise<void> {
    if (this.ended) return;
    this.ended = true;
    clearTimeout(this.timer);
    process.off('exit', this.onExit);
    for (const [signal, listeners] of this.listeners) {
      process.off(signal, this.onSignal);
      for (const listener of listeners) process.on(signal, listener);
    }
    for (const [out, run] of working) if (run === this) working.delete(out);
    await this.tail;
    if (!this.file) return;
    const { path, folder, before } = this.file;
    // A run that is refused, or breaks before it knows its photos, has made nothing: the one before it is still the folder's last run.
    const madeNothing = problem !== undefined && !this.photos && !this.stopAsked;
    if (madeNothing && before !== null) await folder.replace(NOW_FILE, before).catch(() => undefined);
    else if (madeNothing || problem === undefined) await unlink(path).catch(() => undefined);
    else {
      this.problem = firstLine(message(problem));
      await this.save();
    }
  }

  private text(): string {
    return JSON.stringify({ process: process.pid, startedAt: this.startedAt, ...this.progress, stopAsked: this.stopAsked, problem: this.problem } satisfies RunNow) + '\n';
  }

  private save(): Promise<unknown> {
    return this.tail = this.tail.then(() => this.file?.folder.replace(NOW_FILE, this.text())).catch(() => undefined);
  }

  private readonly onSignal = (signal: NodeJS.Signals): void => {
    const now = performance.now();
    if (this.askedAt === undefined) {
      this.askedAt = now;
      endBySignal(signal);
      this.log('Stopping: no new photo is started. Press Ctrl+C again to stop at once.');
      void this.save();
    } else if (now - this.askedAt > SAME_PRESS_MS) process.exit(EXIT_CODES[signal as StopSignal]);
  };

  /** The second Ctrl+C, or a browser of this process that ends it on the first one. */
  private readonly onExit = (): void => {
    if (this.file) try { writeFileSync(this.file.path, this.text()); } catch { /* The folder is gone. */ }
  };
}

/** The record in an output folder, or null when there is none. */
export async function readRunIn(out: string): Promise<ReadRun | null> {
  const folder = await realpath(join(out, RUN_FOLDER)).catch(() => null);
  if (folder === null) return null;
  const text = (name: string) => batchRead(join(folder, name)).then(bytes => bytes.toString('utf8'), (error: unknown) => { if (missing(error)) return null; throw error; });
  const [run, photos] = await Promise.all([text(RUN_FILE), text(PHOTOS_FILE)]);
  if (run === null || photos === null) return null;
  const read = readRun({ run, photos });
  if (!read.ok) throw new Error('The record cannot be used: ' + read.problem);
  return read.value;
}

export async function readNow(out: string): Promise<RunNow | null> {
  const bytes = await batchRead(join(out, RUN_FOLDER, NOW_FILE)).catch((error: unknown) => { if (!missing(error)) throw error; });
  try {
    const now: unknown = JSON.parse(bytes?.toString('utf8') ?? 'null');
    if (!isRecord(now) || typeof now.process !== 'number' || typeof now.startedAt !== 'string') return null;
    const count = (value: unknown) => typeof value === 'number' ? value : null;
    return { process: now.process, startedAt: now.startedAt, done: count(now.done), doneEarlier: count(now.doneEarlier), left: count(now.left),
      total: count(now.total), stopAsked: now.stopAsked === true, problem: typeof now.problem === 'string' ? now.problem : null };
  } catch { return null; }
}

export interface RunStatus extends RunProgress {
  readonly state: 'running' | 'finished' | 'stopped-by-you' | 'died' | 'did-not-finish';
  /** The process that is working. */
  readonly process: number | null;
  /** Why it did not finish. */
  readonly problem: string | null;
  /** It was asked to stop, and is still working on that. */
  readonly stopping?: true;
}

const progressOf = ({ done, doneEarlier, left, total }: RunProgress): RunProgress => ({ done, doneEarlier, left, total });

/** `holders` are the processes that work in the folder (`whoHolds`); `read` is null when it holds no record. */
export function runStatus(read: ReadRun | null, holders: readonly number[] = [], now: RunNow | null = null): RunStatus {
  if (holders.length) {
    // What is in the folder may be an earlier run's: `catalogue:release` and others take a folder and do not say how far they are.
    const mine = now && holders.includes(now.process) ? now : null;
    return { state: 'running', process: mine?.process ?? holders[0]!, ...progressOf(mine ?? NOT_KNOWN), problem: null, ...(mine?.stopAsked ? { stopping: true } : {}) };
  }
  const total = read?.run.inputs.photos ?? null;
  const ended = read !== null && read.run.finishedAt !== null && (!now || read.run.finishedAt >= now.startedAt);
  if (ended && read.finished) return { state: 'finished', process: null, done: total, doneEarlier: 0, left: 0, total, problem: null };
  const problem = now?.problem ?? (ended ? read.run.problem ?? null : null);
  return { state: now?.stopAsked ? 'stopped-by-you' : ended || problem !== null ? 'did-not-finish' : 'died',
    process: null, ...(now ? progressOf(now) : { ...NOT_KNOWN, total }), problem };
}
