/** The desk's Python as a process of its own: started in the lock, given cells, and ended from outside when a cell runs over its time or memory. */
import { execFile } from 'node:child_process';
import { statfs } from 'node:fs/promises';

import { spawnTied } from '../../src/spawnTied';
import { BACK_MS, LEAST_ROOM, LOOK_MS, MEASURE_MS, MOST_TAKEN, START_MS } from './deskLimits';
import { isRecord, messageReader, oneLine, plainText, writtenMessage, type Block, type Message } from './frames';
import { damagedDesk, lockedPython } from './lockedPython';

export interface CellLimits { /** Of the cell's own work: while the app works for it the clock stands still. */ readonly ms: number; readonly mb: number }
export interface Shown { readonly width: number; readonly height: number }
export interface PictureTold extends Shown { /** The cell's word for it, to be held against the pixels. */ readonly print: string }
export interface KernelCall { readonly tool: string; readonly args: unknown; readonly pictures: readonly PictureTold[]; /** Has the pixels sent up, once. */ readonly pixels: () => Promise<readonly Block[]> }
export type KernelAnswer = { readonly ok: true; readonly value: unknown; readonly blocks: readonly Uint8Array[] } | { readonly ok: false; readonly why: string };
export interface CellView extends Shown { readonly at: readonly number[]; readonly scale: number; readonly jpeg: Block }
/** What a stage left in memory: every name with what it is, and a small picture of the last one that can be seen. `large`: the same one for the person's screen. */
export interface StageLeft { readonly names: readonly (readonly [name: string, what: string])[]; readonly seen: (Shown & { readonly name: string; readonly isMask: boolean; readonly jpeg: Block; readonly large?: Block }) | null }
/** What a tool of cg found wrong in its own work (desktop/python/cg/selfcheck.py). `certain`: false where the program may have meant it so. */
export interface OwnFault { readonly tool: string; readonly line: number | null; readonly check: string; readonly why: string; readonly at: readonly [number, number, number, number] | null; readonly numbers: Readonly<Record<string, number>>; readonly certain: boolean }
/** Held against the finished pictures: whether the step's work went `on` into one of them, and which. */
export interface EndFault extends OwnFault { readonly cell: number; readonly went: 'on' | 'gone' | 'unknown'; readonly picture: number }
export type Stopped = 'time' | 'memory' | 'disk' | 'crash';
export interface CellEnd {
  /** Null where the cell ran to its end, in an error or not. After any other end the process is gone. */
  readonly stopped: Stopped | null;
  readonly why: string | null;
  readonly printed: string;
  readonly views: readonly CellView[];
  /** Its own work, without that of the app. */
  readonly ms: number;
  /** The most memory that its process was seen to hold while it ran, in MB, as `limits.mb` counts it: what a cell before it took may still be in it. Null where it was over before anybody looked. */
  readonly peakMb: number | null;
  readonly goals: readonly string[] | null;
  readonly asked: string | null;
  /** What whoever wrote the cell wants to see before it goes on. */
  readonly look: string | null;
  /** `doubts`: what the program wants the person to look at. */
  readonly finished: { readonly files: readonly string[]; readonly note: string; readonly doubts?: readonly string[] } | null;
  /** The given files that it read, as its Python tells it. */
  readonly opened: readonly string[];
  /** Of this cell. */
  readonly steps: readonly OwnFault[];
  /** Where the cell finished: of all cells so far. */
  readonly stepsEnd: readonly EndFault[];
  /** Of a stage that ran to its end without an error. */
  readonly left: StageLeft | null;
}
export interface Kernel {
  readonly isOver: () => boolean;
  /** One cell at a time. `once`: a stage that nobody goes back to. `largeFor`: the size of a stage's picture that is wanted `large`, too. */
  readonly run: (cell: number, code: string, limits: CellLimits, serve: (call: KernelCall, signal: AbortSignal) => Promise<KernelAnswer>, isStage?: boolean | 'once', largeFor?: Shown) => Promise<CellEnd>;
  /** To the memory as it was before that stage. False where it cannot be said for sure: then the cells before it have to run in a new process. */
  readonly goBack: (cell: number) => Promise<boolean>;
  /** After a cell that stopped: what the sets of the program had finished before. Null where there is nothing, or the process is gone; `lost` is the code of the error where it could not be saved. */
  readonly rest: () => Promise<CellEnd['finished'] | { readonly lost: string }>;
  readonly close: () => Promise<void>;
}

/** The note names every photo that was left out or is to be looked at, and a set has up to 1000 of them: cg.finish keeps the reasons short, and a name is never cut off here. */
const MOST_NOTE = 400_000, MOST_DOUBTS = 6, MOST_DOUBT = 600;
const MOST_PRINTED = 250_000, MOST_VIEWS = 6, MOST_JPEG = 20_000_000, MOST_PIXELS = 200_000_000, MOST_PICTURES = 4, MOST_NAMES = 60, MOST_FAULTS = 40, MOST_OPENED = 1000;
const isCount = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) > 0;
const isText = (value: unknown): value is string => typeof value === 'string';

function picturesOf(value: unknown): readonly PictureTold[] {
  if (!Array.isArray(value) || value.length > MOST_PICTURES) throw new Error('A call has no list of pictures.');
  return value.map((one: unknown) => {
    if (!isRecord(one) || !isCount(one.width) || !isCount(one.height) || one.width * one.height > MOST_PIXELS || !isText(one.print) || !/^[0-9a-f]{64}$/u.test(one.print)) throw new Error('A call has a picture that cannot be.');
    return { width: one.width, height: one.height, print: one.print };
  });
}
function viewOf({ at, height, scale, width }: Message, [jpeg]: readonly Block[]): CellView {
  if (!jpeg || jpeg.length > MOST_JPEG || !isCount(width) || !isCount(height) || typeof scale !== 'number' || !Array.isArray(at) || at.length !== 4 || !at.every((one): one is number => Number.isSafeInteger(one))) throw new Error('A view cannot be read.');
  return { width, height, at, scale, jpeg };
}
function leftOf({ height, isMask, name, names, width }: Message, [jpeg, large]: readonly Block[]): StageLeft {
  const all = Array.isArray(names) ? names.filter((one): one is [string, string] => Array.isArray(one) && one.length === 2 && one.every(isText)).slice(0, MOST_NAMES).map(([called, what]) => [oneLine(called, 80), oneLine(what, 200)] as const) : [];
  return { names: all, seen: jpeg && jpeg.length <= MOST_JPEG && isCount(width) && isCount(height) && isText(name) ? { name: oneLine(name, 80), isMask: isMask === true, width, height, jpeg, ...(large ? { large } : {}) } : null };
}
function finishedOf(value: unknown): CellEnd['finished'] {
  if (!isRecord(value) || !Array.isArray(value.files)) return null;
  const doubts = Array.isArray(value.doubts) ? value.doubts.filter(isText).slice(0, MOST_DOUBTS).map((one) => oneLine(one, MOST_DOUBT)) : [];
  return { files: value.files.filter(isText), note: isText(value.note) ? oneLine(value.note, MOST_NOTE) : '', ...(doubts.length ? { doubts } : {}) };
}

function faultsOf(value: unknown): readonly EndFault[] {
  return !Array.isArray(value) ? [] : value.slice(0, MOST_FAULTS).flatMap((one: unknown): EndFault[] => {
    if (!isRecord(one) || !isText(one.tool) || !isText(one.check) || !isText(one.why)) return [];
    const { at, cell, certain, check, line, numbers, picture, tool, went, why } = one;
    return [{
      tool: oneLine(tool, 40), check: oneLine(check, 40), why: oneLine(why, 800), line: isCount(line) ? line : null, certain: certain === true, cell: isCount(cell) ? cell : 0, picture: isCount(picture) ? picture : 0, went: went === 'on' || went === 'gone' ? went : 'unknown',
      at: Array.isArray(at) && at.length === 4 && at.every((side) => Number.isSafeInteger(side)) ? at as unknown as EndFault['at'] : null,
      numbers: isRecord(numbers) ? Object.fromEntries(Object.entries(numbers).filter((pair): pair is [string, number] => typeof pair[1] === 'number').slice(0, 20)) : {},
    }];
  });
}
const ownFault = ({ at, certain, check, line, numbers, tool, why }: EndFault): OwnFault => ({ tool, line, check, why, at, numbers, certain });

/** Only a program that takes much of the last room is stopped: a Mac that was full before, and a large set on a large disk, go on. */
export const takesLastRoom = (before: number, now: number): boolean => now < LEAST_ROOM && before - now > MOST_TAKEN;
const roomAt = (folder: string): Promise<number | null> => statfs(folder).then(({ bavail, bsize }) => bavail * bsize / 1024 ** 2, () => null);

const said = (signal: AbortSignal, command: string, ...args: readonly string[]): Promise<string> => new Promise((done) => { execFile(command, args, { signal, killSignal: 'SIGKILL' }, (error, text) => { done(error ? '' : text); }); });
/** In MB, or null where the process is gone. `ps` says what lies in memory right now. `isWhole`: also what a full Mac has pressed together or written to its disk, which `footprint` goes through page by page. */
async function memoryOf(pid: number, isWhole: boolean, signal: AbortSignal): Promise<number | null> {
  const [now, all] = await Promise.all([said(signal, '/bin/ps', '-o', 'rss=', '-p', pid.toString()), isWhole ? said(signal, '/usr/bin/footprint', '-f', 'bytes', '-p', pid.toString()) : '']);
  const mb = Math.max(Number(now.trim()) / 1024, Number(/Footprint: (\d+) B/u.exec(all)?.[1] ?? 0) / 1024 ** 2);
  return mb || null;
}

/** Runs only while the cell itself works. */
function workClock(most: number, onOver: () => void): { readonly goOn: () => void; readonly rest: () => number } {
  let used = 0, since: number | null = null, timer: ReturnType<typeof setTimeout> | undefined;
  return {
    goOn: () => { if (since !== null) return; since = performance.now(); timer = setTimeout(onOver, Math.max(1, most - used)); },
    rest: () => { clearTimeout(timer); if (since !== null) used += performance.now() - since; since = null; return used; },
  };
}

/** `folder`: the request's, with `work/.tmp` in it. `until`: with it the process ends, whatever it is at, and what waits for it ends too. */
export async function startKernel(folder: string, env?: string, until?: AbortSignal, isForLarge = false): Promise<Kernel> {
  const room = await roomAt(folder);
  // After the wait: a stop that came during it would be heard by nobody.
  until?.throwIfAborted();
  const how = lockedPython(folder, env, isForLarge), child = spawnTied(how.command, how.args, { cwd: how.cwd, env: how.env, stdio: ['pipe', 'pipe', 'pipe'] });
  let isOver = false, beside = '', broken = '', hear: ((message: Message, blocks: readonly Block[]) => void) | null = null, leave: (() => void) | null = null;
  const gone = new Promise<void>((done) => {
    const end = (): void => { isOver = true; done(); leave?.(); };
    child.once('close', end);
    child.once('error', ({ message }) => { beside += message; end(); });
  });
  /** Whoever still counts the memory of a process would hold up its end. */
  const counting = new AbortController(), kill = (): Promise<void> => { counting.abort(); child.kill('SIGKILL'); return gone; }, halt = (): void => { void kill(); };
  until?.addEventListener('abort', halt, { once: true });
  void gone.then(() => { until?.removeEventListener('abort', halt); });
  /** What the app asked for, and nothing while it asked for none. */
  let awaited = 0;
  const read = messageReader((message, blocks) => { hear?.(message, blocks); }, (is) => (is === 'view' || is === 'left' ? MOST_JPEG : is === 'pictures' ? awaited : 0));
  child.stdout.on('data', (piece: Buffer) => {
    if (broken) return;
    try { read(piece); } catch (error) { broken = error instanceof Error ? error.message : String(error); void kill(); }
  });
  child.stderr.setEncoding('utf8').on('data', (piece: string) => { beside = (beside + piece).slice(-4000); });
  // It may end while something is written to it; `close` says so.
  child.stdin.on('error', () => undefined);
  const tell = (message: Message, blocks?: readonly Uint8Array[]): void => { for (const part of writtenMessage(message, blocks)) child.stdin.write(part); };
  let most = Infinity, peak = 0, isLooking = false, ticks = 0, stopCell: ((why: Stopped) => void) | null = null;
  // Also between two cells, where a thread may go on, though not as often: the app may wait there for minutes.
  const looks = setInterval(() => {
    ticks += 1;
    const isFourth = ticks % 4 === 0;
    if (isLooking || (!stopCell && !isFourth)) return;
    isLooking = true;
    const looksAt = stopCell;
    void Promise.all([memoryOf(child.pid!, isFourth, counting.signal), roomAt(folder)]).then(([mb, now]) => {
      isLooking = false;
      // A look that began before this cell saw what the one before it took.
      if (mb !== null && looksAt === stopCell) peak = Math.max(peak, mb);
      if (mb !== null && mb > most) (stopCell ?? halt)('memory'); else if (room !== null && now !== null && takesLastRoom(room, now)) (stopCell ?? halt)('disk');
    });
  }, LOOK_MS);
  void gone.then(() => { clearInterval(looks); });
  const reason = (): string => [broken, beside.trim()].filter(Boolean).join('\n') || 'The Python ended by itself.';

  await new Promise<void>((done, fail) => {
    let isLate = false;
    const timer = setTimeout(() => { isLate = true; void kill(); }, START_MS);
    hear = ({ is }) => { if (is === 'ready') { clearTimeout(timer); hear = null; leave = null; done(); } };
    leave = () => { clearTimeout(timer); fail(until?.aborted ? until.reason as Error : new Error(isLate ? 'This Mac was too busy to start the Python of the desk: try again.' : /^The lock of the desk .*$/mu.exec(beside)?.[0] ?? damagedDesk(), { cause: reason() })); };
  });

  return {
    // From the moment it is ended, not only once the end is heard of: a cell given in between would be lost with it.
    isOver: () => isOver || counting.signal.aborted,
    close: async () => { if (!isOver) await kill(); },
    goBack: (cell) => new Promise((done) => {
      if (isOver) { done(false); return; }
      const end = (isBack: boolean): void => { clearTimeout(timer); hear = null; leave = null; done(isBack); }, timer = setTimeout(() => { void kill(); }, BACK_MS);
      leave = () => { end(false); };
      hear = ({ is, ok }) => { if (is === 'back') end(ok === true); };
      tell({ is: 'back', cell });
    }),
    rest: () => new Promise((done) => {
      if (isOver) { done(null); return; }
      const end = (made: CellEnd['finished'] | { readonly lost: string }): void => { clearTimeout(timer); hear = null; leave = null; done(made); }, timer = setTimeout(() => { void kill(); }, MEASURE_MS);
      leave = () => { end({ lost: 'unknown' }); };
      hear = (message) => { if (message.is === 'rest') end(isText(message.lost) ? { lost: message.lost } : finishedOf(message)); };
      tell({ is: 'rest' });
    }),
    run: (cell, code, limits, serve, isStage = false, largeFor = undefined) => new Promise((done) => {
      const views: CellView[] = [], serving = new AbortController();
      let left: StageLeft | null = null, printed = '', stopped: Stopped = 'crash', sent: ((blocks: readonly Block[]) => void) | null = null, isServing = false;
      const stop = (why: Stopped): void => { stopped = why; void kill(); }, clock = workClock(limits.ms, () => { stop('time'); });
      most = limits.mb; peak = 0; stopCell = stop;
      const end = (of: Pick<CellEnd, 'stopped' | 'why'> & Partial<CellEnd>): void => {
        const ms = clock.rest();
        awaited = 0; stopCell = null; hear = null; leave = null; serving.abort();
        done({ printed, views, ms, peakMb: peak ? Math.round(peak) : null, goals: null, asked: null, look: null, finished: null, opened: [], steps: [], stepsEnd: [], left, ...of });
      };
      leave = () => {
        const over = { time: `The cell ran over its ${limits.ms / 1000} seconds and was stopped.`, memory: `The cell took more than its ${limits.mb} MB of memory and was stopped.`, disk: 'The program filled the disk until this Mac had almost no room left, so it was stopped, and what it had written is gone. Let it save less, or make room.', crash: reason() };
        end({ stopped, why: over[stopped] });
      };
      const answer = async (call: unknown, asked: Omit<KernelCall, 'pixels'>): Promise<void> => {
        isServing = true;
        clock.rest();
        const pixels = (): Promise<readonly Block[]> => new Promise((come, fail) => {
          if (serving.signal.aborted) { fail(new Error('The cell has ended.')); return; }
          serving.signal.addEventListener('abort', () => { fail(new Error('The cell has ended.')); }, { once: true });
          // Until they are here it is the cell's turn, and it may never send them.
          sent = (blocks) => { awaited = 0; clock.rest(); come(blocks); };
          awaited = asked.pictures.reduce((sum, { height, width }) => sum + width * height * 4, 0);
          tell({ is: 'send', call });
          clock.goOn();
        });
        const said = await serve({ ...asked, pixels }, serving.signal).catch((): KernelAnswer => ({ ok: false, why: 'The tool failed.' }));
        if (serving.signal.aborted) return;
        isServing = false;
        if (said.ok) tell({ is: 'answer', call, ok: true, value: said.value }, said.blocks); else tell({ is: 'answer', call, ok: false, why: said.why });
        clock.goOn();
      };
      hear = (message, blocks) => {
        const { args, asked, call, goals, is, look, opened, text, tool, why } = message;
        if (is === 'printed') { if (isText(text) && printed.length < MOST_PRINTED) printed += plainText(text); }
        else if (is === 'view') { if (views.length < MOST_VIEWS) views.push(viewOf(message, blocks)); }
        else if (is === 'left') left = leftOf(message, blocks);
        else if (is === 'call' && isText(tool)) {
          // Each of them would stop the clock for the other.
          if (isServing) throw new Error('The Python asked twice at once.');
          void answer(call, { tool, args, pictures: picturesOf(message.pictures) });
        }
        else if (is === 'pictures') { sent?.(blocks); sent = null; }
        else if (is === 'done') end({ stopped: null, why: isText(why) ? plainText(why).slice(0, 8000) : null, goals: Array.isArray(goals) ? goals.filter(isText).slice(0, 20).map((goal) => oneLine(goal, 300)) : null, asked: isText(asked) ? oneLine(asked, 2000) : null, look: isText(look) ? oneLine(look, 500) : null, finished: finishedOf(message.finished), opened: Array.isArray(opened) ? opened.filter(isText).slice(0, MOST_OPENED) : [], steps: faultsOf(message.steps).map(ownFault), stepsEnd: faultsOf(message.steps_end) });
        else throw new Error('The Python said something unknown.');
      };
      if (isOver) { leave(); return; }
      tell({ is: 'cell', cell, code, ms: limits.ms, ...(isStage ? { stage: true, once: isStage === 'once', ...(largeFor ? { whole: [largeFor.width, largeFor.height] } : {}) } : {}) });
      clock.goOn();
    }),
  };
}
