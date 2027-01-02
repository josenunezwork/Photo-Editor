/**
 * The Python desk: hard work on photos in stages, each a cell of Python in one locked process that lasts for the request. The request's folder is
 * its record: `given` (the photos), `cells` (each one and what it returned), `views`, `store` (what costly calls gave), `result`, `record.json`,
 * and `work`, the only place where the Python may write. A process that is gone comes back by running the earlier cells again, out of the store.
 */
import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { brokenTool } from './brokenTool';
import { AGAIN, CELL_MB, CELL_MS, LARGE_PIXELS, MOST_FILES, TOOL_MS } from './deskLimits';
import { callDigest, deskStore, pictureDigest } from './deskStore';
import type { DeskAnswer, DeskPicture, DeskTools, NamedCall, Place } from './deskToolsPort';
import { stayedFor, takeHanded, takeSaved, tooMany, whyUnwritten } from './forPerson';
import { isRecord } from './frames';
import { handIn, largestIn } from './handIn';
import { startKernel, type CellEnd, type CellLimits, type EndFault, type Kernel, type KernelAnswer, type KernelCall, type OwnFault, type Shown, type StageLeft, type Stopped } from './kernelProcess';
import { deskPrints } from './lockedPython';
import { removeLeft } from './plainFiles';
import { afterWork } from './workTime';

/** Saved results of different days can be told apart by it. `cg`: a print of our own Python files. `python`: of the Python and the libraries under them. */
export interface MadeBy {
  readonly in: 'app' | 'command'; readonly cg: string; readonly python: string;
  /** A print of the guide that the writer had, and the models that wrote, as far as whoever asked them says. */
  readonly guide?: string; readonly models?: readonly string[];
  /** Of the app: those with an answer that the program used. */
  readonly tools: readonly string[];
}
export interface DeskRecord {
  readonly is: 'creative-gates-python-desk'; readonly version: 1;
  goals: readonly string[];
  findings: readonly { readonly cell: number; readonly text: string }[];
  /** What the tools of cg found wrong in their own work, cell by cell, whatever became of it. */
  steps: readonly (OwnFault & { readonly cell: number })[];
  /** `cellMs`: the cells' own work; `toolMs`: that of the app's tools; `usd`: what models cost, as whoever asks them says. */
  spent: { cellMs: number; toolMs: number; usd: number };
  finished: (NonNullable<CellEnd['finished']> & { readonly cell: number }) | null;
  /** `peakMb` of each cell that has one. This and what made it are not in a record of before. */
  peaks?: readonly { readonly cell: number; readonly mb: number }[];
  madeBy?: MadeBy;
}
export interface CellResult {
  readonly cell: number;
  readonly ok: boolean;
  readonly stopped: Stopped | null;
  readonly why: string | null;
  /** Cut short in the middle. */
  readonly printed: string;
  readonly views: readonly { readonly file: string; readonly width: number; readonly height: number; readonly at: readonly number[]; readonly scale: number }[];
  readonly calls: readonly { readonly tool: string; readonly isKept: boolean; readonly ms: number; /** For the app, not for the cell. */ readonly wrong?: string; /** The same of a part of the tool, without which it answered. */ readonly broke?: string; /** The same call may get a better answer another time. */ readonly isPassing?: true }[];
  readonly goals: readonly string[] | null;
  readonly asked: string | null;
  readonly look: string | null;
  readonly finished: CellEnd['finished'];
  /** Files that cg.finish was given and that the app does not take, each with the reason. */
  readonly stayed?: readonly string[];
  /** The given files that it read. Not in a record of before. */
  readonly opened?: readonly string[];
  readonly steps: readonly OwnFault[];
  readonly stepsEnd: readonly EndFault[];
  readonly ms: number;
  /** As in CellEnd. Not in a record of before. */
  readonly peakMb?: number;
  readonly limits: CellLimits;
  /** The process had to come back before this cell: the cells that ran again, and those that ended otherwise than the first time. */
  readonly again?: { readonly cells: readonly number[]; readonly otherwise: readonly number[] };
  /** It began from the memory as it was before that earlier cell: that one and all after it count no more. */
  readonly backTo?: number;
  /** At a desk of stages: what the cell left in memory, and in `views` a small picture of the last thing that can be seen. `large`: as `largeFor` asked. */
  readonly left?: { readonly names: StageLeft['names']; readonly seen: { readonly file: string; readonly name: string; readonly isMask: boolean; readonly width: number; readonly height: number; readonly large?: string } | null };
}
export interface PyDeskAsk {
  readonly folder: string;
  /** Copied into the folder once; cg opens them by their names. */
  readonly photos?: readonly string[];
  readonly tools: DeskTools;
  /** One store for several requests; without it the request has its own. */
  readonly store?: string;
  readonly limits?: Partial<CellLimits>;
  /** The Python environment, where it is not the one that desktop/python/setup.sh makes. */
  readonly env?: string;
  /** Each cell is a stage that can be gone back to. It costs memory: what a stage could change is copied before it. `once`: nobody goes back in this process, so nothing is copied. */
  readonly isStaged?: boolean | 'once';
  /** A stage's picture of this size is laid into `views` a second time, up to 1600 long: for the person's screen alone. Nothing of it may stand in a question to a model. */
  readonly largeFor?: Shown;
  /** The Python starts with the first cell that is run, and brings back only what that one goes on from. */
  readonly isLate?: boolean;
  /** Ends whatever the desk is at, and its process with it. `close` does the same. */
  readonly signal?: AbortSignal;
}
/** What a program had finished when it stopped. Nobody measured it or looked at it, so it is never a result. `files`: with their folder. */
export interface Unchecked { readonly folder: string; readonly files: readonly string[]; readonly note: string; readonly stayed: readonly string[]; readonly changed: readonly string[]; /** Why there are none, though the program had finished some. */ readonly lost?: string }
/** One of the cells that what lies in memory is made of. */
export interface LiveCell { readonly cell: number; readonly code: string; readonly ok: boolean; readonly limits: CellLimits; readonly result: CellResult }
export interface PyDesk {
  readonly record: Readonly<DeskRecord>;
  /** In order. A stopped cell left nothing and is none of them. */
  readonly live: () => readonly LiveCell[];
  readonly run: (code: string, limits?: Partial<CellLimits>, backTo?: number) => Promise<CellResult>;
  /** After a cell that stopped: what cg.each and cg.same had finished until then, taken into `folder` like a result. Null where there is nothing, or it went with the process. */
  readonly rest: (folder: string) => Promise<Unchecked | null>;
  readonly addFinding: (cell: number, text: string) => Promise<void>;
  readonly addSpent: (usd: number) => Promise<void>;
  /** Somebody wrote for it: what they had as a guide, and who it was, where that is known. */
  readonly addWriter: (guide: string, model?: string) => Promise<void>;
  readonly close: () => Promise<void>;
}

const LIMITS: CellLimits = { ms: CELL_MS, mb: CELL_MB }, FOLDERS = ['given', 'cells', 'views', 'store', 'result', 'work'] as const;
const HEAD = 6000, TAIL = 2000, MOST_WORDS = 200, PLAIN_NAME = /^[^/\\\0.][^/\\\0]{0,200}$/u;

const numbered = (cell: number): string => cell.toString().padStart(3, '0');
const cutShort = (text: string): string => (text.length <= HEAD + TAIL ? text : `${text.slice(0, HEAD)}\n… ${text.length - HEAD - TAIL} letters left out …\n${text.slice(-TAIL)}`);

/** `find` and `cutout`, held to the form cg gives them. */
function askedOf({ args, pictures: [picture, ...more], tool }: KernelCall): { readonly tool: 'find' | 'cutout'; readonly args: { readonly words: string | null; readonly box: Place | null }; readonly picture: NonNullable<KernelCall['pictures'][0]> } | null {
  if (!isRecord(args) || !picture || more.length) return null;
  const { box = null, words } = args;
  if (words !== null && (typeof words !== 'string' || !words || words.length > MOST_WORDS)) return null;
  if (tool === 'find' && box === null) return { tool, args: { words, box }, picture };
  if (tool !== 'cutout') return null;
  if (box === null) return { tool, args: { words, box }, picture };
  if (!Array.isArray(box) || box.length !== 4 || !box.every((one): one is number => Number.isSafeInteger(one) && Number(one) >= 0)) return null;
  const [x0, y0, x1, y1] = box as unknown as Place;
  return x0 < x1 && y0 < y1 && x1 <= picture.width && y1 <= picture.height ? { tool, args: { words, box: [x0, y0, x1, y1] }, picture } : null;
}

/** Any other tool: only one that whoever opened the desk brought, by its own key, with values it takes. */
async function namedOf({ more: held }: DeskTools, { args, pictures, tool }: KernelCall): Promise<NamedCall | null> {
  if (tool === 'find' || tool === 'cutout' || !isRecord(args)) return null;
  const more = typeof held === 'function' ? await held() : held;
  return more && Object.hasOwn(more, tool) ? more[tool]!(args, pictures) : null;
}

async function inTime<T>(work: (signal: AbortSignal) => Promise<T>, stop: AbortSignal): Promise<T> {
  const late = new AbortController(), signal = AbortSignal.any([stop, late.signal]), stopClock = afterWork(TOOL_MS, () => { late.abort(); });
  let leave = (): void => undefined;
  const ended = new Promise<never>((_, fail) => { leave = () => { fail(new Error('The tool did not answer in time.')); }; signal.addEventListener('abort', leave, { once: true }); });
  try { return await Promise.race([work(signal), ended]); } finally { stopClock(); signal.removeEventListener('abort', leave); }
}

export async function layWhole(path: string, value: object): Promise<void> { await writeFile(`${path}.part`, `${JSON.stringify(value, null, 1)}\n`); await rename(`${path}.part`, path); }

/** The earlier cells did not run again as they did. Whoever has the whole program may run all of it from its first cell. */
export class NotBack extends Error {}
/** In words for the person, where the disk is at fault. */
const inWords = (error: unknown): unknown => (['ENOSPC', 'EDQUOT'].includes((error as NodeJS.ErrnoException).code ?? '') ? new Error('The disk of this Mac has no room left for what the program made. Make room and run it again.', { cause: error }) : error);

/** A new request, or one that lies in the folder already: that one goes on where it ended. */
export async function openPyDesk({ env, folder, isLate = false, isStaged = false, largeFor, limits: own, photos = [], signal, store: storeFolder, tools }: PyDeskAsk): Promise<PyDesk> {
  for (const one of FOLDERS) await mkdir(join(folder, one), { recursive: true });
  const home = await realpath(folder), at = (...parts: readonly string[]): string => join(home, ...parts), store = deskStore(storeFolder ?? at('store')), limits = { ...LIMITS, ...own };
  for (const photo of photos) await handIn(photo, at('given'));
  const record: DeskRecord = await readFile(at('record.json'), 'utf8').then((text) => JSON.parse(text) as DeskRecord, () => ({ is: 'creative-gates-python-desk', version: 1, goals: [], findings: [], steps: [], spent: { cellMs: 0, toolMs: 0, usd: 0 }, finished: null }));
  // All cells run anew with what is here now, so that made it; who wrote and which tools answered is known from before. A desk without its files says so itself when it starts.
  const prints = await deskPrints(env).catch(() => null);
  if (prints) record.madeBy = { tools: [], ...record.madeBy, in: process.versions.electron ? 'app' : 'command', ...prints };
  let saving: Promise<void> = Promise.resolve();
  /** One after the other: two at once would take each other's half-written file away. */
  const save = (): Promise<void> => { const mine = saving.then(() => layWhole(at('record.json'), record)); saving = mine.catch(() => undefined); return mine; };

  const ran: LiveCell[] = [];
  const undo = (from: number): void => { const at = ran.findIndex(({ cell }) => cell >= from); if (at >= 0) ran.splice(at); };
  const there = (await readdir(at('cells'))).sort();
  for (const name of there.filter((one) => one.endsWith('.json'))) {
    const result = JSON.parse(await readFile(at('cells', name), 'utf8')) as CellResult, { backTo, cell, limits: most, ok, stopped } = result;
    if (backTo !== undefined) undo(backTo);
    if (!stopped) ran.push({ cell, ok, limits: most, result, code: await readFile(at('cells', `${numbered(cell)}.py`), 'utf8') });
  }
  let last = Math.max(0, ...there.map((name) => parseInt(name, 10) || 0)), isBusy = false, isClosed = false;

  const serveInto = (calls: CellResult['calls'][number][]) => async (call: KernelCall, stop: AbortSignal): Promise<KernelAnswer> => {
    const from = performance.now(), tell = (isKept: boolean, { broke, isPassing, wrong }: { readonly broke?: string; readonly wrong?: string; readonly isPassing?: boolean | undefined } = {}): void => { const ms = Math.round(performance.now() - from); record.spent.toolMs += ms; calls.push({ tool: call.tool, isKept, ms, ...(wrong ? { wrong } : {}), ...(broke ? { broke } : {}), ...(isPassing ? { isPassing } : {}) }); };
    const { args, pictures, tool } = call, key = callDigest({ tools: tools.name, tool, args: isRecord(args) ? args : [args], pictures: pictures.map(({ print }) => print) });
    const answered = ({ masks, value }: DeskAnswer): KernelAnswer => ({ ok: true, value, blocks: masks });
    // Only what a tool answered is kept, so a call that is there was good and needs no tool to say so.
    const kept = await store.read(key);
    if (kept) { tell(true); return answered(kept); }
    try {
      const cut = askedOf(call), named = cut ? null : await namedOf(tools, call);
      if (!cut && !named) { tell(false, { wrong: 'No such call.' }); return { ok: false, why: 'The app has no such tool, or not with these values.' }; }
      const pixels = await call.pixels();
      const photos = pictures.map(({ height, print, width }, n): DeskPicture => {
        const bytes = pixels[n];
        // A cell's word for a picture is not taken: an answer kept under the print of another photo would be given out for that one.
        if (!bytes || bytes.length !== width * height * 4 || pictureDigest(width, height, bytes) !== print) throw new Error('The pixels are not those of the print.');
        return { width, height, data: new Uint8ClampedArray(bytes.buffer, bytes.byteOffset, bytes.length) };
      });
      const made = await inTime(async (signal): Promise<DeskAnswer> => {
        if (cut) return tools[cut.tool](photos[0]!, cut.args, signal);
        const { blocks, ...rest } = await named!.make(photos, signal);
        return { ...rest, masks: blocks };
      }, stop);
      const sizes = named ? named.sizes(made.value) : made.masks.map(() => cut!.picture.width * cut!.picture.height);
      if (made.masks.length !== sizes.length || made.masks.some(({ length }, n) => length !== sizes[n])) throw new Error('A block of the answer has not the size its tool says.');
      const isPassing = made.isPassing || made.broke !== undefined;
      if (!isPassing && !made.isOpen) await store.keep(key, made);
      tell(false, { isPassing, ...(made.broke === undefined ? {} : { broke: brokenTool(made.broke).cause || 'Error' }) });
      return answered(made);
    } catch (error) { const { cause, why } = brokenTool(error); tell(false, { wrong: cause }); return { ok: false, why }; }
  };

  let kernel: Kernel | null = null, starting: Promise<unknown> = Promise.resolve();
  const closed = new AbortController(), until = signal ? AbortSignal.any([signal, closed.signal]) : closed.signal;
  /** The Python with the state of all cells so far. Its own folder begins empty, or a cell would find there what only a later one made. */
  const bringBack = async (): Promise<{ readonly kernel: Kernel; readonly again?: NonNullable<CellResult['again']> }> => {
    if (kernel && !kernel.isOver()) return { kernel };
    await kernel?.close();
    await removeLeft(at('work'));
    await mkdir(at('work', '.tmp'), { recursive: true });
    const start = startKernel(home, env, until, await largestIn(at('given')) > LARGE_PIXELS), otherwise: number[] = [];
    starting = start.catch(() => undefined);
    const fresh = await start;
    for (const { cell, code, limits: most, ok } of ran) {
      const { stopped, why } = await fresh.run(cell, code, { ...most, ms: most.ms * AGAIN }, serveInto([]), isStaged);
      until.throwIfAborted();
      if (stopped) { await fresh.close(); throw new NotBack(`The desk could not come back: cell ${cell} did not run to its end again. ${why ?? ''}`); }
      if ((why === null) !== ok) otherwise.push(cell);
    }
    kernel = fresh;
    return { kernel, ...(ran.length ? { again: { cells: ran.map(({ cell }) => cell), otherwise } } : {}) };
  };
  await save();
  if (!isLate) await bringBack().catch(async (error: unknown) => { await store.close(); throw error; });

  const runCell = async (code: string, most: CellLimits, backTo?: number): Promise<CellResult> => {
    if (backTo !== undefined) { undo(backTo); if (kernel && !kernel.isOver() && !await kernel.goBack(backTo)) await kernel.close(); }
    const { again, kernel: ready } = await bringBack(), cell = last += 1, calls: CellResult['calls'][number][] = [];
    await writeFile(at('cells', `${numbered(cell)}.py`), code);
    const { asked, finished, goals, left, look, ms, opened, peakMb, printed, steps, stepsEnd, stopped, views, why } = await ready.run(cell, code, most, serveInto(calls), isStaged, largeFor), shown: CellResult['views'][number][] = [], files: string[] = [], stayed: string[] = [];
    until.throwIfAborted();
    if (stopped === 'disk') await removeLeft(at('work'));
    for (const [n, { jpeg, ...view }] of views.entries()) { const file = `${numbered(cell)}-${n + 1}.jpg`; await writeFile(at('views', file), jpeg); shown.push({ file, ...view }); }
    for (const name of finished?.files ?? []) {
      const why = PLAIN_NAME.test(name) ? await takeHanded(at('work', name), at('result', name), until) : 'it is no plain name';
      if (why === null) files.push(name); else stayed.push(stayedFor(name, why));
    }
    const small = left?.seen ? { file: `${numbered(cell)}-left.jpg`, name: left.seen.name, isMask: left.seen.isMask, width: left.seen.width, height: left.seen.height } : null;
    if (small) await writeFile(at('views', small.file), left!.seen!.jpeg);
    const large = left?.seen?.large ? `${numbered(cell)}-left-large.jpg` : null;
    // The work does not need it: a disk without room for it takes nothing else away.
    const hasLarge = large !== null && await writeFile(at('views', large), left!.seen!.large!).then(() => true, () => rm(at('views', large), { force: true }).then(() => false, () => false));
    const seen = small && { ...small, ...(hasLarge ? { large } : {}) };
    const result: CellResult = { cell, ok: !stopped && why === null, stopped, why, printed: cutShort(printed), views: shown, calls, goals, asked, look, finished: finished && { ...finished, files }, ...(stayed.length ? { stayed } : {}), opened, steps, stepsEnd, ms: Math.round(ms * 100) / 100, ...(peakMb === null ? {} : { peakMb }), limits: most, ...(again ? { again } : {}), ...(backTo === undefined ? {} : { backTo }), ...(left ? { left: { names: left.names, seen } } : {}) };
    record.spent.cellMs += Math.round(ms);
    if (peakMb !== null) record.peaks = [...record.peaks ?? [], { cell, mb: peakMb }];
    if (record.madeBy) record.madeBy = { ...record.madeBy, tools: [...new Set([...record.madeBy.tools, ...calls.filter(({ wrong }) => wrong === undefined).map(({ tool }) => tool)])] };
    if (goals) record.goals = goals;
    record.steps = [...record.steps ?? [], ...steps.map((one) => ({ cell, ...one }))];
    if (result.finished) record.finished = { cell, ...result.finished };
    await layWhole(at('cells', `${numbered(cell)}.json`), result);
    await save();
    if (!stopped) ran.push({ cell, code, ok: result.ok, limits: most, result });
    return result;
  };

  return {
    record, live: () => [...ran],
    run: async (code, given, backTo) => {
      if (isClosed) throw new Error('The desk is closed.');
      if (isBusy) throw new Error('The desk runs one cell at a time.');
      isBusy = true;
      try { return await runCell(code, { ...limits, ...given }, backTo); } catch (error) { throw inWords(error); } finally { isBusy = false; }
    },
    rest: async (folder) => {
      if (isClosed || isBusy || !kernel || kernel.isOver()) return null;
      isBusy = true;
      const none = (code: unknown): Unchecked => ({ folder, files: [], note: '', stayed: [], changed: [], lost: until.aborted ? 'it was stopped' : whyUnwritten(code) });
      // Why the program stopped is worth more than this, so nothing that goes wrong here is thrown.
      try {
        const made = await kernel.rest();
        if (!made || until.aborted) return made && none(null);
        if ('lost' in made) return none(made.lost);
        await rm(folder, { recursive: true, force: true });
        const all = made.files.filter((name) => PLAIN_NAME.test(name)), { changed, stayed, taken } = await takeSaved(all.slice(0, MOST_FILES).map((name) => [at('work', name), name]), folder, until);
        return taken.length ? { folder, files: taken, note: made.note, stayed: [...stayed, ...tooMany(all.length)], changed } : null;
      } catch (error) {
        await rm(folder, { recursive: true, force: true }).catch(() => undefined);
        return none((error as NodeJS.ErrnoException).code);
      } finally { isBusy = false; }
    },
    addFinding: async (cell, text) => { record.findings = [...record.findings, { cell, text }]; await save(); },
    addSpent: async (usd) => { record.spent.usd += usd; await save(); },
    addWriter: async (page, model) => {
      const { madeBy } = record, guide = createHash('sha256').update(page).digest('hex').slice(0, 16);
      if (!madeBy || (madeBy.guide === guide && (model === undefined || madeBy.models?.includes(model)))) return;
      record.madeBy = { ...madeBy, guide, ...(model === undefined ? {} : { models: [...new Set([...madeBy.models ?? [], model])] }) };
      await save();
    },
    close: async () => { isClosed = true; closed.abort(new Error('The desk is closed.')); const closing = tools.close(); await starting; await kernel?.close(); await store.close(); await closing; },
  };
}
