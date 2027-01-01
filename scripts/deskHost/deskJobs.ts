/**
 * The jobs of the desk host: one works, the others wait in their order. Each has a folder under its id: `job.json` (the job as it was started), `handed`
 * (its pictures and files of words), `rows.jsonl` (all that it told), and what the desk itself leaves there.
 */
import { execFile } from 'node:child_process';
import { constants, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { mkdir, open, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { promisify } from 'node:util';
import { crc32, deflate } from 'node:zlib';

import { DESK_ROWS_VERSION, isDeskJob, type AnyDeskRow, type DeskJob } from '../../desktop/scripts/pydesk/deskRows';
import type { DeskTools } from '../../desktop/scripts/pydesk/deskToolsPort';
import type { AskModel } from '../../desktop/scripts/pydesk/resultEye';
import { DESKTOP_MOST_DESK_JOBS, DESKTOP_MOST_DESK_OVER, parseRequest, type DesktopDeskGive, type DesktopDeskJob, type DesktopDeskLack, type DesktopDeskOver } from '../../src/lib/platform/host/desktopBridgeContract';
import type { DeskCall, DeskRefusal, DeskReply, HostReady } from './hostWire';
import { jobRows, type JobRows } from './jobRows';
import { runProgramJob, type LastRow, type Told } from './programJob';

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
  /** As it was when this began. */
  readonly cutOff: HostReady['cutOff'];
  /** What came over the wire, held to the form of the bridge. */
  readonly call: (call: DeskCall, given: unknown) => Promise<DeskReply<DeskCall>>;
  /** Ends all work without an end in its rows, so that it goes on another time. */
  readonly leave: () => Promise<void>;
}
interface Held { readonly job: DeskJob; readonly rows: JobRows; readonly stop: AbortController; readonly over: Promise<void>; readonly end: () => void; isWorking: boolean }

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
/** The Python of a host that was killed works on where its cell never ends: nobody is left to hold it to its time. */
export async function endLeftPythons(): Promise<void> {
  const all = await new Promise<string>((tell) => { execFile('/bin/ps', ['-axo', 'pid=,ppid=,command='], { maxBuffer: 64 * 1024 * 1024 }, (_, found) => { tell(found); }); });
  for (const [, pid] of all.matchAll(/^ *(\d+) +1 +\S.* -s -P -B .*\/kernel\.py(?: .*)?$/gmu)) kill(Number(pid));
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

export function openDeskJobs({ askFor, lacks, onRow, openTools, root }: DeskJobsAsk): DeskJobs {
  mkdirSync(root, { recursive: true });
  /** All that are not over, in their order. */
  const live = new Map<string, Held>();
  /** What is being laid into a job's folder just now: a job that was started in the same breath waits for it. */
  const handing = new Map<string, Promise<unknown>>();
  let isLeaving = false, isBusy = false, parts = 0;
  const folderOf = (id: string): string => join(root, id);
  const jobIn = (id: string): DeskJob | null => { try { const job: unknown = JSON.parse(readFileSync(join(folderOf(id), 'job.json'), 'utf8')); return isDeskJob(job) && job.id === id ? job : null; } catch { return null; } };
  const overOf = (job: DeskJob, rows: JobRows): DesktopDeskOver => ({ id: job.id, is: job.is, rows: rows.all().length, at: Number(rows.all().at(-1)?.at) || 0 });
  const newest = (all: readonly DesktopDeskOver[]): readonly DesktopDeskOver[] => [...all].sort((a, b) => b.at - a.at).slice(0, DESKTOP_MOST_DESK_OVER);
  const there = readdirSync(root).flatMap((id) => { const job = jobIn(id); return job ? [{ job, rows: jobRows(folderOf(id)) }] : []; });
  let over = newest(there.filter(({ rows }) => rows.isOver()).map(({ job, rows }) => overOf(job, rows)));
  const cutOff = there.filter(({ rows }) => !rows.isOver()).map(({ job }) => job);

  const close = (held: Held, last: LastRow | null): void => {
    // A disk without room takes no last row either.
    if (last) try { held.rows.tell({ at: Date.now(), ...last }); } catch { held.rows.giveUp(); }
    live.delete(held.job.id);
    if (last) over = newest([overOf(held.job, held.rows), ...over]);
    held.end();
  };
  const begin = ({ job, rows }: Held): void => {
    rows.tell({ is: 'started', at: Date.now(), version: DESK_ROWS_VERSION, job: job.id, does: job.is, wish: job.is === 'wish' ? job.wish : null, photos: job.photos?.length ?? 0, ...(rows.all().length ? { isAgain: true as const } : {}) });
  };
  const doJob = async (held: Held): Promise<LastRow> => {
    const { job, rows, stop: { signal } } = held, folder = folderOf(job.id);
    begin(held);
    await handing.get(job.id);
    if (job.is !== 'program') return { is: 'ended', end: 'refused', engine: 'python', model: null, tools: [], files: [], note: NOT_YET[job.is], stages: 0, redos: 0, answers: 0, usd: 0, seconds: 0 };
    const tools = openTools(join(folder, 'cuts'));
    try { return await runProgramJob(job, { folder, tools, signal, ask: askFor(job.id), tell: (row: Told) => { if (!signal.aborted) rows.tell({ at: Date.now(), ...row } as AnyDeskRow); } }); } finally { tools.close(); }
  };
  const work = async (): Promise<void> => {
    if (isBusy) return;
    isBusy = true;
    for (let held = live.values().next().value; held && !isLeaving; held = live.values().next().value) {
      held.isWorking = true;
      const { signal } = held.stop, doing = doJob(held).catch((error: unknown): LastRow => ({ is: 'stopped', by: 'trouble', why: said(error).slice(0, 4000) }));
      let sweeping: Promise<void> | null = null;
      signal.addEventListener('abort', () => { sweeping = endChildren(doing); }, { once: true });
      const last = await doing;
      await sweeping;
      close(held, isLeaving ? null : signal.aborted ? { is: 'stopped', by: 'person', why: null } : last);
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
      writeFileSync(join(folder, 'job.json.part'), JSON.stringify(job));
      renameSync(join(folder, 'job.json.part'), join(folder, 'job.json'));
      let end = (): void => undefined;
      const over = new Promise<void>((come) => { end = come; });
      live.set(job.id, { job, rows, over, end, stop: new AbortController(), isWorking: false });
      // The answer goes out before the first row.
      setImmediate(() => { void work(); });
      return done;
    },
    stop: async ({ id }: { readonly id: string }) => {
      const held = live.get(id);
      if (!held) return done;
      held.stop.abort(new Error('The job was stopped.'));
      if (!held.isWorking) { begin(held); close(held, { is: 'stopped', by: 'person', why: null }); }
      await held.over;
      return done;
    },
    answer: () => refuse('unavailable', 'Not yet: a program that asks something ends there.'),
    rows: async ({ from, id, waitMs = 0 }: { readonly id: string; readonly from: number; readonly waitMs?: number }) => {
      const held = live.get(id);
      if (!held && !jobIn(id)) return refuse('not-found', 'There is no such job.');
      return { ok: true, value: await (held?.rows ?? jobRows(folderOf(id))).from(from, waitMs) };
    },
    give: async (given: DesktopDeskGive) => {
      if (!live.has(given.id) && jobIn(given.id) && jobRows(folderOf(given.id)).isOver()) return refuse('gone', 'That job is over.');
      const folder = join(folderOf(given.id), 'handed'), part = join(folderOf(given.id), `handing-${(parts += 1).toString()}.part`);
      const laid = (async () => { await mkdir(folder, { recursive: true }); await writeFile(part, 'words' in given ? given.words : await pngOf(given)); await rename(part, join(folder, given.name)); })();
      const all = Promise.allSettled([handing.get(given.id), laid]);
      handing.set(given.id, all);
      void all.then(() => { if (handing.get(given.id) === all) handing.delete(given.id); });
      await laid;
      return done;
    },
    take: async ({ file, id }: { readonly id: string; readonly file: string }) => {
      const rows = live.get(id)?.rows ?? (jobIn(id) ? jobRows(folderOf(id)) : null), none = refuse('not-found', 'No row of that job named such a file.');
      if (!rows || !namedIn(rows.all()).has(file)) return none;
      const found = await open(join(folderOf(id), file), constants.O_RDONLY | constants.O_NOFOLLOW).catch(() => null);
      if (!found) return none;
      try { const facts = await found.stat(); return facts.isFile() && facts.size > 0 ? { ok: true, value: { bytes: new Uint8Array(await found.readFile()) } } : none; } finally { await found.close(); }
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
