/**
 * The jobs of the desk host: one works, the others wait in their order. Each has a folder under its id: `job.json` (the job as it was started), `handed`
 * (its pictures and files of words), `rows.jsonl` (all that it told), and what the desk itself leaves there.
 */
import { execFile } from 'node:child_process';
import { constants, mkdirSync, openSync, readdirSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { mkdir, open, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { promisify } from 'node:util';
import { crc32, deflate } from 'node:zlib';

import { DESKTOP_MAX_TRANSFER_BYTES, DESKTOP_MOST_DESK_JOBS, DESKTOP_MOST_DESK_OVER, parseRequest, type DesktopDeskGive, type DesktopDeskJob, type DesktopDeskLack, type DesktopDeskOver } from '@/lib/platform/host/desktopBridgeContract';

import { DESK_ROWS_VERSION, isDeskJob, type AnyDeskRow, type DeskJob, type DeskStoppedRow } from '../../desktop/scripts/pydesk/deskRows';
import type { DeskTools } from '../../desktop/scripts/pydesk/deskToolsPort';
import type { AskModel } from '../../desktop/scripts/pydesk/resultEye';
import type { DeskCall, DeskRefusal, DeskReply, HostReady } from './hostWire';
import { JOB_FILE, JOB_OVER_FILE, jobRows, TooMuchTold, type JobRows } from './jobRows';
import { handedOver, runProgramJob, type LastRow, type Told } from './programJob';

export interface DeskJobsAsk {
  /** Where the folders of all jobs lie. */
  readonly root: string;
  readonly lacks: () => DesktopDeskLack | null;
  /** `masks`: a folder of the job's own. */
  readonly openTools: (masks: string) => DeskTools;
  readonly askFor: (id: string) => AskModel;
  readonly onRow: (id: string, row: AnyDeskRow, at: number) => void;
}
export interface DeskJobs {
  /** As it was when this began, in the order they were started in. */
  readonly cutOff: HostReady['cutOff'];
  /** What came over the wire, held to the form of the bridge. */
  readonly call: (call: DeskCall, given: unknown) => Promise<DeskReply<DeskCall>>;
  /** Ends all work without an end in its rows, so that it goes on another time. */
  readonly leave: () => Promise<void>;
}
interface Held { readonly job: DeskJob; readonly rows: JobRows; readonly stop: AbortController; readonly over: Promise<void>; readonly end: () => void; isWorking: boolean; isWritten: boolean; /** Why it ends before it is done. A stop by the person counts also where the host leaves in the same moment. */ early: Pick<DeskStoppedRow, 'by' | 'why'> | null }

const NOT_YET = { wish: 'Not yet: this desk runs programs that are there already, and asks no model for one.', folder: 'Not yet: this desk runs one program for all the photos of a job, and no folder photo by photo.' } as const;
const refuse = (code: DeskRefusal['code'], why: string): DeskRefusal => ({ ok: false, code, why });
const done: DeskReply<DeskCall> = { ok: true, value: null };
const said = (error: unknown): string => (error instanceof Error ? error.message : String(error));

const childrenOf = (pid: number): Promise<readonly number[]> => new Promise((tell) => { execFile('/usr/bin/pgrep', ['-P', pid.toString()], (_, found) => { tell(found.split('\n').filter(Boolean).map(Number)); }); });
const kill = (pid: number): void => { try { process.kill(pid, 'SIGKILL'); } catch { /* It is gone already. */ } };
/**
 * Every process that this one started, again and again until the job has let go: a desk that is just starting its Python, or measuring a result, starts
 * another after a stop, and hears of the stop only later. Only one job works at a time, so all of them are its own.
 */
async function endChildren(until: Promise<unknown>): Promise<void> {
  let isOver = false;
  void until.finally(() => { isOver = true; });
  do { (await childrenOf(process.pid)).forEach(kill); await pause(40); } while (!isOver);
}
/** The Python of a host that was killed ends by itself, unless its program switched that off: then nobody is left to hold it to its time and memory. */
export async function endLeftPythons(): Promise<void> {
  const all = await new Promise<string>((tell) => { execFile('/bin/ps', ['-axo', 'pid=,ppid=,command='], { maxBuffer: 64 * 1024 * 1024 }, (_, found) => { tell(found); }); });
  for (const [, pid] of all.matchAll(/^ *(\d+) +1 +\S.* -s -P -B .*\/kernel\.py(?: .*)?$/gmu)) kill(Number(pid));
}

/** macOS gives a file with this to one process alone, until that one is gone, however it went. */
const ALONE = 0x20, MOST_WAIT = 30;
/** Two hosts in one folder would both run its jobs. One that is just ending has a moment to do so. */
export async function takeFolder(root: string): Promise<boolean> {
  mkdirSync(root, { recursive: true });
  for (let times = 0; times < MOST_WAIT; times += 1) {
    try { openSync(join(root, 'host.lock'), constants.O_RDWR | constants.O_CREAT | constants.O_NOFOLLOW | constants.O_NONBLOCK | ALONE); return true; } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EAGAIN') throw error; }
    await pause(100);
  }
  return false;
}

const pack = promisify<Uint8Array, { level: number }, Buffer>(deflate);
/** Packed hardly at all: it is read once, a moment later, on this Mac. */
async function pngOf({ height, pixels, width }: Extract<DesktopDeskGive, { readonly pixels: Uint8Array }>): Promise<Buffer> {
  const line = width * 4, lines = Buffer.alloc(height * (line + 1)), head = Buffer.alloc(13);
  for (let y = 0; y < height; y += 1) lines.set(pixels.subarray(y * line, (y + 1) * line), y * (line + 1) + 1);
  head.writeUInt32BE(width, 0); head.writeUInt32BE(height, 4); head.set([8, 6, 0, 0, 0], 8);
  const part = (name: string, body: Uint8Array): Buffer => { const out = Buffer.alloc(body.length + 12); out.writeUInt32BE(body.length, 0); out.write(name, 4, 'latin1'); out.set(body, 8); out.writeUInt32BE(crc32(out.subarray(4, body.length + 8)), body.length + 8); return out; };
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), part('IHDR', head), part('IDAT', await pack(lines, { level: 0 })), part('IEND', new Uint8Array())]);
}

/** Only files that a row named go out. */
function namedIn(rows: readonly AnyDeskRow[]): ReadonlySet<unknown> {
  return new Set(rows.flatMap((row) => { const { file, files } = row as { readonly file?: unknown; readonly files?: unknown }; return [file, ...(Array.isArray(files) ? files.map((one: { readonly file?: unknown }) => one.file) : [])]; }));
}

export function openDeskJobs({ askFor, lacks, onRow, openTools, root: given }: DeskJobsAsk): DeskJobs {
  mkdirSync(given, { recursive: true });
  const root = realpathSync(given);
  /** All that are not over, in their order. */
  const live = new Map<string, Held>();
  /** What is being laid into a job's folder just now: a job that was started in the same breath waits for it. */
  const handing = new Map<string, Promise<unknown>>();
  let isLeaving = false, isBusy = false, parts = 0;
  const folderOf = (id: string): string => join(root, id);
  /** For a row: no path of this Mac goes into one. */
  const whyOf = (error: unknown): string => said(error).replaceAll(root, 'the folder of the jobs').slice(0, 4000);
  /** Every file of a job is reached through here: where a link stands for a folder on the way, it lies elsewhere and is not touched. */
  const ownPath = (id: string, name: string): string => {
    const path = join(folderOf(id), name), folder = dirname(path);
    if (realpathSync(folder) !== folder) throw new Error('A link stands in the place of a folder of that job.');
    return path;
  };
  const jobIn = (id: string): DeskJob | null => {
    for (const name of [JOB_FILE, JOB_OVER_FILE]) try { const job: unknown = JSON.parse(readFileSync(ownPath(id, name), 'utf8')); if (isDeskJob(job) && job.id === id) return job; } catch { /* Not under that name. */ }
    return null;
  };
  const overOf = (job: DeskJob, rows: JobRows): DesktopDeskOver => ({ id: job.id, is: job.is, rows: rows.all().length, at: Number(rows.all().at(-1)?.at) || 0 });
  const newest = (all: readonly DesktopDeskOver[]): readonly DesktopDeskOver[] => [...all].sort((a, b) => b.at - a.at).slice(0, DESKTOP_MOST_DESK_OVER);
  const there = readdirSync(root).flatMap((id) => {
    const job = jobIn(id);
    // Rows that cannot be read say neither that it ended nor that it did not: nobody runs it again for that.
    try { if (!job) return []; const rows = jobRows(folderOf(id)); return [rows.isOver() ? { job, over: overOf(job, rows), since: 0n } : { job, over: null, since: statSync(join(folderOf(id), JOB_FILE), { bigint: true }).mtimeNs }]; } catch { return []; }
  }).sort((a, b) => Number(a.since - b.since));
  let over = newest(there.flatMap((one) => one.over ?? []));
  const cutOff = there.filter((one) => one.over === null).map(({ job }) => job);

  /** The rows of a job that is over stay in memory until another is asked for: a window reads many of them in many calls. */
  let lastRead: { readonly id: string; readonly rows: JobRows } | null = null;
  const rowsOf = (id: string): JobRows | null => {
    if (live.has(id)) return live.get(id)!.rows;
    if (lastRead?.id === id) return lastRead.rows;
    if (!jobIn(id)) return null;
    const rows = jobRows(folderOf(id));
    if (rows.isOver()) lastRead = { id, rows };
    return rows;
  };
  const tellLast = (rows: JobRows, last: LastRow): void => {
    try { rows.tell({ at: Date.now(), ...last }); } catch (error) { if (!(error instanceof TooMuchTold)) throw error; rows.tell({ is: 'stopped', at: Date.now(), by: 'limit', why: error.message }); }
  };

  const begin = ({ job, rows }: Pick<Held, 'job' | 'rows'>): void => {
    rows.tell({ is: 'started', at: Date.now(), version: DESK_ROWS_VERSION, job: job.id, does: job.is, wish: job.is === 'wish' ? job.wish : null, photos: job.photos?.length ?? 0, ...(rows.all().length ? { isAgain: true as const } : {}) });
  };
  /** Every end of a job goes through here, whatever brought it. Without a last row it is none: the host itself goes, and the job goes on another time. False: nothing of it could be written. */
  const endJob = ({ job, rows }: Pick<Held, 'job' | 'rows'>, last: LastRow | null): boolean => {
    if (!last || rows.isOver()) return true;
    let isWritten = true;
    try {
      if (!rows.all().length) begin({ job, rows });
      const isTold = rows.all().some(({ is }) => is === 'try'), made = job.is === 'program' && last.is === 'stopped' && !isTold ? handedOver(folderOf(job.id)) : null;
      if (made) rows.tell({ at: Date.now(), ...made } as AnyDeskRow);
      tellLast(rows, last);
    } catch { try { rows.tellUnwritten({ at: Date.now(), ...last }); } catch { isWritten = false; } }
    over = newest([overOf(job, rows), ...over]);
    return isWritten;
  };

  const close = (held: Held, last: LastRow | null): void => {
    held.isWritten = endJob(held, last);
    live.delete(held.job.id);
    held.end();
  };
  const endEarly = (held: Held, early: NonNullable<Held['early']>): void => { held.early ??= early; held.stop.abort(new Error(early.why ?? 'The job was stopped.')); };
  const doJob = async (held: Held): Promise<LastRow> => {
    const { job, rows, stop: { signal } } = held, folder = folderOf(job.id);
    begin(held);
    await handing.get(job.id);
    if (job.is !== 'program') return { is: 'ended', end: 'refused', engine: 'python', model: null, tools: [], files: [], note: NOT_YET[job.is], stages: 0, redos: 0, answers: 0, usd: 0, seconds: 0 };
    const tools = openTools(join(folder, 'cuts'));
    try { return await runProgramJob(job, { folder, tools, signal, ask: askFor(job.id), tell: (row: Told) => {
      if (signal.aborted) return;
      // A tool may be telling it, and what a tool throws only goes back to the program.
      try { rows.tell({ at: Date.now(), ...row } as AnyDeskRow); } catch (error) { endEarly(held, { by: error instanceof TooMuchTold ? 'limit' : 'trouble', why: whyOf(error) }); }
    } }); } finally { tools.close(); }
  };
  const work = async (): Promise<void> => {
    if (isBusy) return;
    isBusy = true;
    for (let held = live.values().next().value; held && !isLeaving; held = live.values().next().value) {
      held.isWorking = true;
      const { signal } = held.stop, doing = doJob(held).catch((error: unknown): LastRow => ({ is: 'stopped', by: 'trouble', why: whyOf(error) }));
      let sweeping: Promise<void> | null = null;
      signal.addEventListener('abort', () => { sweeping = endChildren(doing); }, { once: true });
      const last = await doing;
      await sweeping;
      close(held, held.early ? { is: 'stopped', by: held.early.by, why: held.early.why } : isLeaving ? null : last);
    }
    isBusy = false;
  };

  const calls: { readonly [C in DeskCall]: (given: never) => Promise<DeskReply<DeskCall>> | DeskReply<DeskCall> } = {
    status: () => ({ ok: true, value: { lacks: lacks(), jobs: [...live.values()].map(({ isWorking, job, rows }): DesktopDeskJob => ({ id: job.id, is: job.is, state: isWorking ? 'working' : 'waiting', rows: rows.all().length })), over } }),
    start: ({ job }: { readonly job: DeskJob }) => {
      const folder = folderOf(job.id), before = jobIn(job.id), lack = lacks();
      if (lack) return refuse('unavailable', `Nothing can run here: ${lack}.`);
      if (live.size >= DESKTOP_MOST_DESK_JOBS) return refuse('too-large', 'Too many jobs wait already.');
      const rows = jobRows(folder, (row, at) => { onRow(job.id, row, at); });
      if (live.has(job.id) || (before && (rows.isOver() || JSON.stringify(before) !== JSON.stringify(job)))) return refuse('exists', 'There is a job of that name already.');
      mkdirSync(folder, { recursive: true });
      writeFileSync(ownPath(job.id, `${JOB_FILE}.part`), JSON.stringify(job));
      renameSync(join(folder, `${JOB_FILE}.part`), join(folder, JOB_FILE));
      let end = (): void => undefined;
      const over = new Promise<void>((come) => { end = come; });
      live.set(job.id, { job, rows, over, end, stop: new AbortController(), isWorking: false, isWritten: false, early: null });
      // The answer goes out before the first row.
      setImmediate(() => { void work(); });
      return done;
    },
    stop: async ({ id }: { readonly id: string }) => {
      const held = live.get(id);
      const rows = rowsOf(id);
      if (!rows || rows.isOver()) return done;
      const last = { is: 'stopped', by: 'person', why: null } as const, unwritten = refuse('failed', 'The job was stopped, and that could not be written down.');
      // It was cut off, and is not to go on.
      if (!held) return endJob({ job: jobIn(id)!, rows }, last) ? done : unwritten;
      endEarly(held, last);
      if (!held.isWorking) close(held, last);
      await held.over;
      return held.isWritten ? done : unwritten;
    },
    answer: () => refuse('unavailable', 'Not yet: a program that asks something ends there.'),
    rows: async ({ from, id, waitMs = 0 }: { readonly id: string; readonly from: number; readonly waitMs?: number }) => {
      const rows = rowsOf(id);
      return rows ? { ok: true, value: await rows.from(from, waitMs) } : refuse('not-found', 'There is no such job.');
    },
    give: async (given: DesktopDeskGive) => {
      if (rowsOf(given.id)?.isOver()) return refuse('gone', 'That job is over.');
      const folder = join(folderOf(given.id), 'handed'), part = join(folderOf(given.id), `handing-${(parts += 1).toString()}.part`);
      const laid = (async () => { await mkdir(folder, { recursive: true }); ownPath(given.id, `handed/${given.name}`); await writeFile(part, 'words' in given ? given.words : await pngOf(given)); await rename(part, join(folder, given.name)); })();
      const all = Promise.allSettled([handing.get(given.id), laid]);
      handing.set(given.id, all);
      void all.then(() => { if (handing.get(given.id) === all) handing.delete(given.id); });
      await laid;
      return done;
    },
    take: async ({ file, id }: { readonly id: string; readonly file: string }) => {
      const rows = rowsOf(id), none = refuse('not-found', 'No row of that job named such a file.');
      if (!rows || !namedIn(rows.all()).has(file)) return none;
      const found = await open(ownPath(id, file), constants.O_RDONLY | constants.O_NOFOLLOW).catch(() => null);
      if (!found) return none;
      try { const facts = await found.stat(); if (facts.size > DESKTOP_MAX_TRANSFER_BYTES) return refuse('too-large', 'That file is larger than what the app takes at once.'); return facts.isFile() && facts.size > 0 ? { ok: true, value: { bytes: new Uint8Array(await found.readFile()) } } : none; } finally { await found.close(); }
    },
  };

  return {
    cutOff,
    call: async (call, given) => {
      if (!Object.hasOwn(calls, call)) return refuse('bad-request', 'The desk has no such call.');
      const asked = parseRequest(`desk.${call}`, given);
      if (!asked.ok) return refuse(asked.code, `The values of “${call}” are not as they have to be.`);
      try { return await calls[call](asked.value as never); } catch (error) { return refuse('failed', said(error)); }
    },
    leave: async () => {
      isLeaving = true;
      const working = [...live.values()].filter((held) => held.isWorking);
      for (const { stop } of working) stop.abort(new Error('The desk host ends.'));
      await Promise.all(working.map(({ over }) => over));
    },
  };
}
