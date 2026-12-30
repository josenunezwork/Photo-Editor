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
// npm forwards Ctrl+C in addition to the terminal's own signal, delivering two signals milliseconds apart for one press.
const SAME_PRESS_MS = 500;
const EXIT_CODES = { SIGINT: 130, SIGTERM: 143 } as const;
type StopSignal = keyof typeof EXIT_CODES;
const STOP_SIGNALS = Object.keys(EXIT_CODES) as StopSignal[];

export const GO_ON = {
  same: 'Run the same command again to go on.',
  withoutFresh: 'Run it again without --fresh to go on.',
  startOver: 'Run the same command again to make every photo again.',
} as const;

class StoppedByPersonError extends BatchStoppedError {
  constructor(goOn: string) { super(`Stopped by you. Finished photos are saved. ${goOn}`); }
  override toString(): string { return this.message; }
}

export interface RunProgress {
  readonly done: number | null;
  readonly doneEarlier: number | null;
  readonly left: number | null;
  readonly total: number | null;
}
const NOT_KNOWN: RunProgress = { done: null, doneEarlier: null, left: null, total: null };

interface RunNow extends RunProgress {
  readonly process: number;
  readonly startedAt: string;
  readonly stopAsked: boolean;
  readonly goOn: string | null;
  readonly problem: string | null;
}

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
  private readonly stopping = new AbortController();
  private goOn: string = GO_ON.same;
  private file: { readonly path: string; readonly folder: RunFolder; readonly before: string | null } | undefined;
  private timer: NodeJS.Timeout | undefined;
  private tail: Promise<unknown> = Promise.resolve();
  private ended = false;
  private problem: string | null = null;

  constructor(private readonly log: (line: string) => void) {
    for (const signal of STOP_SIGNALS) {
      // vite-node's own server exits the process on SIGTERM, so clear its listeners first.
      process.removeAllListeners(signal);
      process.on(signal, this.onSignal);
    }
    process.on('exit', this.onExit);
  }

  get signal(): AbortSignal { return this.stopping.signal; }

  async goesOn(goOn: string): Promise<void> {
    this.goOn = goOn;
    await this.save();
  }

  async open(out: string): Promise<void> {
    if (working.get(out) === this) return;
    working.set(out, this);
    const folder = await openRunFolder(out).catch(() => undefined);
    if (!folder) return;
    this.file = { path: join(out, RUN_FOLDER, NOW_FILE), folder, before: await folder.read(NOW_FILE).catch(() => null) };
    await this.save();
  }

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

  /** What the run ends with: after a stop the first thing to break is only its consequence. */
  reason(error: unknown): unknown { return this.signal.aborted && !(error instanceof BatchStoppedError) ? this.signal.reason : error; }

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
    const madeNothing = problem !== undefined && !this.photos && !this.signal.aborted;
    if (madeNothing && before !== null) await folder.replace(NOW_FILE, before).catch(() => undefined);
    else if (madeNothing || problem === undefined) await unlink(path).catch(() => undefined);
    else {
      this.problem = firstLine(message(problem));
      await this.save();
    }
  }

  private text(): string {
    return JSON.stringify({ process: process.pid, startedAt: this.startedAt, ...this.progress,
      stopAsked: this.signal.aborted, goOn: this.goOn, problem: this.problem } satisfies RunNow) + '\n';
  }

  private save(): Promise<unknown> {
    return this.tail = this.tail.then(() => this.file?.folder.replace(NOW_FILE, this.text())).catch(() => undefined);
  }

  private readonly onSignal = (signal: NodeJS.Signals): void => {
    const now = performance.now();
    if (this.askedAt === undefined) {
      this.askedAt = now;
      endBySignal(signal);
      this.log('Stopping: no new photo is started. Those in hand can take a minute. Press Ctrl+C again to end at once.');
      this.stopping.abort(new StoppedByPersonError(this.goOn));
      void this.save();
    } else if (now - this.askedAt > SAME_PRESS_MS) process.exit(EXIT_CODES[signal as StopSignal]);
  };

  private readonly onExit = (): void => {
    if (this.file) try { writeFileSync(this.file.path, this.text()); } catch { /* The folder is gone. */ }
  };
}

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
    const count = (value: unknown) => typeof value === 'number' ? value : null, words = (value: unknown) => typeof value === 'string' ? value : null;
    return { process: now.process, startedAt: now.startedAt, done: count(now.done), doneEarlier: count(now.doneEarlier), left: count(now.left),
      total: count(now.total), stopAsked: now.stopAsked === true, goOn: words(now.goOn), problem: words(now.problem) };
  } catch { return null; }
}

export interface RunStatus extends RunProgress {
  readonly state: 'running' | 'finished' | 'stopped-by-you' | 'died' | 'did-not-finish';
  readonly process: number | null;
  readonly problem: string | null;
  readonly goOn: string | null;
  readonly stopping?: true;
}

const progressOf = ({ done, doneEarlier, left, total }: RunProgress): RunProgress => ({ done, doneEarlier, left, total });

export function runStatus(read: ReadRun | null, holders: readonly number[] = [], now: RunNow | null = null): RunStatus {
  if (holders.length) {
    const mine = now && holders.includes(now.process) ? now : null;
    return { state: 'running', process: mine?.process ?? holders[0]!, ...progressOf(mine ?? NOT_KNOWN), problem: null, goOn: null, ...(mine?.stopAsked ? { stopping: true } : {}) };
  }
  const total = read?.run.inputs.photos ?? null;
  const ended = read !== null && read.run.finishedAt !== null && (!now || read.run.finishedAt >= now.startedAt);
  if (ended && read.finished) return { state: 'finished', process: null, done: total, doneEarlier: 0, left: 0, total, problem: null, goOn: null };
  const problem = now?.problem ?? (ended ? read.run.problem ?? null : null);
  return { state: now?.stopAsked ? 'stopped-by-you' : ended || problem !== null ? 'did-not-finish' : 'died',
    process: null, ...(now ? progressOf(now) : { ...NOT_KNOWN, total }), problem, goOn: now?.goOn ?? null };
}
