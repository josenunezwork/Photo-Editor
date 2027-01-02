/**
 * The jobs of the desk host: one works, the others wait in their order. Each has a folder under its id: `job.json` (the job as it was started), `handed`
 * (its pictures and files of words), `rows.jsonl` (all that it told), and what the desk itself leaves there. Once a job is over only what came of it stays, and
 * that until the window lets go of it (`letGo`), because the person kept it or threw it away.
 */
import { closeSync, constants, existsSync, ftruncateSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, realpathSync, renameSync, rmdirSync, rmSync, statfsSync, statSync, writeFileSync, writeSync } from 'node:fs';
import { mkdir, open, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { setImmediate as nextRound, setTimeout as pause } from 'node:timers/promises';
import { promisify } from 'node:util';
import { crc32, deflate } from 'node:zlib';

import { onlyPicture } from '@/lib/automation/askDesk/deskDoor';
import { DESKTOP_MAX_TRANSFER_BYTES, DESKTOP_MOST_DESK_JOBS, DESKTOP_MOST_DESK_OVER, deskRoom, isGrantId, parseRequest, type DesktopDeskGive, type DesktopDeskJob, type DesktopDeskLack, type DesktopDeskOver } from '@/lib/platform/host/desktopBridgeContract';

import { DESK_ROWS_VERSION, isDeskJob, type AnyDeskRow, type DeskJob } from '../../desktop/scripts/pydesk/deskRows';
import type { DeskTools } from '../../desktop/scripts/pydesk/deskToolsPort';
import { removeLeft } from '../../desktop/scripts/pydesk/plainFiles';
import type { AskModel } from '../../desktop/scripts/pydesk/resultEye';
import type { DeskCall, DeskRefusal, DeskReply, HostReady } from './hostWire';
import { endProcesses, isJobProcess, seeEveryStart, watchProcesses, type JobProcess } from './jobProcesses';
import { JOB_FILE, JOB_OVER_FILE, jobRows, TooMuchTold, type JobRows } from './jobRows';
import { handedOver, runProgramJob, type JobPorts, type LastRow, type Told } from './programJob';
import { askOf } from './questionCount';
import { runWishJob } from './wishJob';

export interface DeskJobsAsk {
  /** Where the folders of all jobs lie. */
  readonly root: string;
  readonly lacks: () => DesktopDeskLack | null;
  /** `masks`: a folder of the job's own. */
  readonly openTools: (masks: string) => DeskTools;
  readonly askFor: (id: string) => AskModel;
  readonly onRow: (id: string, row: AnyDeskRow, at: number) => void;
  /** Does a wish with what a program gets, and with `ask`, which is counted here. Without a word by the ladder (wishJob.ts). */
  readonly runWish?: (job: Extract<DeskJob, { readonly is: 'wish' }>, ports: JobPorts) => Promise<LastRow>;
  /** When this run of the app began, as `Date.now()` says it. What was handed in since then, and has no job yet, is not cleared: its start may still come, also to the host after one that died. */
  readonly since?: number;
  /** In bytes: how much room the disk of that folder has. */
  readonly free?: (folder: string) => number;
}
export interface DeskJobs {
  /** Broken off when this began, in the order they were started in. Nothing starts them but another call: a wish that starts again spends what the person has. */
  readonly cutOff: HostReady['cutOff'];
  /** What came over the wire, held to the form of the bridge. */
  readonly call: (call: DeskCall, given: unknown) => Promise<DeskReply<DeskCall>>;
  /** Ends the processes that a host before this one left in this folder, and clears what nobody needs any more. */
  readonly endLeft: () => Promise<void>;
  /** Ends all work without an end in its rows: it is broken off. */
  readonly leave: () => Promise<void>;
}
interface Held { readonly job: DeskJob; readonly rows: JobRows; readonly stop: AbortController; readonly over: Promise<void>; readonly end: () => void; isWorking: boolean; /** Of a wish that is ended early: its last row, once it has said what of it stands. */ ending?: LastRow; /** Its last row, or the mark that it is over, lies on the disk. */ isWritten: boolean }

const NOT_YET = 'Not yet: this desk runs one program for all the photos of a job, and no folder photo by photo.';
/** A wish that is ended early says itself what of it stands. Where a tool holds it up for so long, its end is written without that. */
const LAST_WORD_MS = 4000;
const refuse = (code: DeskRefusal['code'], why: string): DeskRefusal => ({ ok: false, code, why });
const done: DeskReply<DeskCall> = { ok: true, value: null };
const said = (error: unknown): string => (error instanceof Error ? error.message : String(error)), codeOf = (error: unknown): string => (error as NodeJS.ErrnoException | null)?.code ?? '';
const freeAt = (folder: string): number => { const { bavail, bsize } = statfsSync(folder); return bavail * bsize; };
/** What a hand-in makes before its job is there: a folder with nothing else in it never became one. */
const HANDING = /^(?:handed|handing-\d+\.part|job\.json\.part)$/u, GONE = /^[0-9a-f]{32}\.gone$/u;

/**
 * Two hosts in one folder would both run its jobs, so it belongs to the one that holds this file, which says which process that is. macOS gives a file that is opened
 * so to one process alone and takes it back when that one is gone, however it went: no claim is ever left over. One that is just ending has a moment to do so.
 */
const ALONE = 0x20, MOST_WAIT = 30;
/** So long an app that quits waits for folders to be cleared. */
const MOST_CLEARS_MS = 1000;
export async function takeFolder(root: string): Promise<boolean> {
  mkdirSync(root, { recursive: true });
  for (let times = 0; times < MOST_WAIT; times += 1) {
    try {
      const file = openSync(join(root, 'host.lock'), constants.O_RDWR | constants.O_CREAT | constants.O_NOFOLLOW | constants.O_NONBLOCK | ALONE);
      // Only for whoever looks: it is held without that, too, and a full disk takes no note.
      try { ftruncateSync(file); writeSync(file, JSON.stringify({ pid: process.pid, since: Date.now() })); } catch { /* It is held. */ }
      return true;
    } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EAGAIN') throw error; }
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

const filesOf = (row: AnyDeskRow | undefined): readonly unknown[] => { const { files } = (row ?? {}) as { readonly files?: unknown }; return Array.isArray(files) ? files.map((one: { readonly file?: unknown }) => one.file) : []; };
/** Only files that a row named go out. */
const namedIn = (rows: readonly AnyDeskRow[]): ReadonlySet<unknown> => new Set(rows.flatMap((row) => { const { file, large } = row as { readonly file?: unknown; readonly large?: unknown }; return [file, large, ...filesOf(row)]; }));
/** What came of a job that is over: what its last row hands over, or else all that it had made until then. */
const madeIn = (rows: readonly AnyDeskRow[]): readonly unknown[] => { const last = filesOf(rows.at(-1)); return last.length > 0 ? last : rows.filter(({ is }) => is === 'try').flatMap(filesOf); };

export function openDeskJobs({ askFor, free = freeAt, lacks, onRow, openTools, root: given, runWish = runWishJob, since = 0 }: DeskJobsAsk): DeskJobs {
  mkdirSync(given, { recursive: true });
  // With the letters as the disk has them: the desk names its files so.
  const root = realpathSync.native(given);
  seeEveryStart();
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
  const there = readdirSync(root).flatMap((id) => {
    const job = jobIn(id);
    // Rows that cannot be read say neither that it ended nor that it did not: nobody runs it again for that.
    try { if (!job) return []; const rows = jobRows(folderOf(id)); return [rows.isOver() ? { job, over: overOf(job, rows), since: 0n } : { job, over: null, since: statSync(join(folderOf(id), JOB_FILE), { bigint: true }).mtimeNs }]; } catch { return []; }
  }).sort((a, b) => Number(a.since - b.since));
  let over: readonly DesktopDeskOver[] = there.flatMap((one) => one.over ?? []);
  const cutOff = there.filter((one) => one.over === null).map(({ job }) => job);

  /** The rows of a job that is over stay in memory until another is asked for: a window reads many of them in many calls. */
  /** Of jobs whose end a full disk did not take: what it was is known only here, and the window fetches the files that it names. */
  const untold = new Map<string, JobRows>();
  let lastRead: { readonly id: string; readonly rows: JobRows } | null = null;
  const rowsOf = (id: string): JobRows | null => {
    if (live.has(id)) return live.get(id)!.rows;
    if (untold.has(id)) return untold.get(id)!;
    if (lastRead?.id === id) return lastRead.rows;
    if (!jobIn(id)) return null;
    const rows = jobRows(folderOf(id));
    if (rows.isOver()) lastRead = { id, rows };
    return rows;
  };

  /** The folder itself, where this host or one before it made it. */
  const ownFolder = (id: string): string | null => { const folder = folderOf(id); return isGrantId(id) && lstatSync(folder, { throwIfNoEntry: false })?.isDirectory() ? folder : null; };
  const isNeverStarted = (folder: string): boolean => readdirSync(folder).every((name) => HANDING.test(name));
  const isOfThisRun = (folder: string): boolean => statSync(folder).mtimeMs >= since;
  /** In one step under another name, so that no half of a job is ever found, and then from the disk. */
  const clearJob = async (id: string): Promise<void> => {
    const folder = ownFolder(id);
    if (!folder || (!jobIn(id) && !isNeverStarted(folder))) return;
    await removeLeft(`${folder}.gone`);
    renameSync(folder, `${folder}.gone`);
    await removeLeft(`${folder}.gone`);
  };
  /** A job that is over goes on no more: of three copies of a photo and four of its result, one of the result is of use. What it told and looked at on the way is small and stays. */
  const keepMade = async (id: string, rows: JobRows): Promise<void> => {
    const folder = ownFolder(id);
    if (!folder) return;
    // What a full disk or a stop kept from being told may be the only good result: without a last row that names files, all tries stay until the window lets go of the job.
    const isNamed = filesOf(rows.all().at(-1)).length > 0, made = new Set(madeIn(rows.all()).map((file) => String(file).normalize())), stays = new Set(['views', 'cells', 'tries', ...[...made].map((file) => file.split('/')[0])]);
    for (const one of await readdir(folder, { withFileTypes: true })) if (one.isDirectory() ? !stays.has(one.name) : HANDING.test(one.name)) await removeLeft(join(folder, one.name));
    if (!isNamed || !existsSync(join(folder, 'tries'))) return;
    for (const one of await readdir(dirname(ownPath(id, 'tries/any')), { recursive: true, withFileTypes: true })) {
      const path = join(one.parentPath, one.name);
      if (!one.isDirectory() && !made.has(path.slice(folder.length + 1).normalize())) await rm(path, { force: true });
    }
  };
  /** Clearing that is under way, each after what came before it for that job. Where it fails, the next start takes it up. */
  const clearing = new Map<string, Promise<unknown>>();
  const clears = (id: string, work: () => Promise<void>): Promise<boolean> => {
    const mine = Promise.resolve(clearing.get(id)).then(work).then(() => true, () => false);
    clearing.set(id, mine);
    void mine.then(() => { if (clearing.get(id) === mine) clearing.delete(id); });
    return mine;
  };
  const tellLast = (rows: JobRows, last: LastRow): void => {
    try { rows.tell({ at: Date.now(), ...last }); } catch (error) { if (!(error instanceof TooMuchTold)) throw error; rows.tell({ is: 'stopped', at: Date.now(), by: 'limit', why: error.message }); }
  };

  const begin = ({ job, rows }: Pick<Held, 'job' | 'rows'>): void => {
    rows.tell({ is: 'started', at: Date.now(), version: DESK_ROWS_VERSION, job: job.id, does: job.is, wish: job.is === 'wish' ? job.wish : null, photos: job.photos?.length ?? 0, ...(rows.all().length ? { isAgain: true as const } : {}) });
  };
  /** Every end of a job goes through here, whatever brought it. Without a last row it is none: the host itself goes, and the job is broken off. False: nothing of it could be written. */
  const endJob = ({ job, rows }: Pick<Held, 'job' | 'rows'>, last: LastRow | null): boolean => {
    if (!last || rows.isOver()) return true;
    let isWritten = true;
    try {
      if (!rows.all().length) begin({ job, rows });
      const isTold = rows.all().some(({ is }) => is === 'try'), made = job.is === 'program' && last.is === 'stopped' && !isTold ? handedOver(folderOf(job.id)) : null;
      // What is too long to be told takes the reason of the end with it no more than anything else.
      if (made) try { rows.tell({ at: Date.now(), ...made } as AnyDeskRow); } catch (error) { if (!(error instanceof TooMuchTold)) throw error; }
      tellLast(rows, last);
    } catch { untold.set(job.id, rows); try { rows.tellUnwritten({ at: Date.now(), ...last }); } catch { isWritten = false; } }
    over = [...over, overOf(job, rows)];
    return isWritten;
  };

  const close = (held: Held, last: LastRow | null): void => {
    if (!held.rows.isOver()) held.isWritten = endJob(held, last);
    // All of them are ended, so nobody has to look for them.
    try { rmSync(join(folderOf(held.job.id), PROCESSES), { force: true }); } catch { /* The next host finds none of them alive. */ }
    live.delete(held.job.id);
    if (held.rows.isOver()) void clears(held.job.id, () => keepMade(held.job.id, held.rows));
    held.end();
  };
  /** Its end is written first, and then its work is ended: whatever happens in between, nobody takes it for broken off. */
  const endEarly = (held: Held, by: 'person' | 'limit' | 'trouble', why: string | null): void => {
    if (held.ending) return;
    if (held.job.is === 'wish' && held.isWorking && !held.rows.isOver()) {
      const ending: LastRow = held.ending = { is: 'stopped', by, why }, late = setTimeout(() => { if (!held.rows.isOver()) held.isWritten = endJob(held, ending); }, LAST_WORD_MS);
      void held.over.then(() => { clearTimeout(late); });
    }
    else if (!held.rows.isOver()) held.isWritten = endJob(held, { is: 'stopped', by, why });
    held.stop.abort(new Error(why ?? 'The job was stopped.'));
  };
  const PROCESSES = 'processes.jsonl';
  const noteProcess = (held: Held, one: JobProcess, went: 'begun' | 'over'): void => {
    try {
      if (went === 'begun') {
        const file = openSync(ownPath(held.job.id, PROCESSES), constants.O_WRONLY | constants.O_APPEND | constants.O_CREAT | constants.O_NOFOLLOW);
        try { writeSync(file, `${JSON.stringify(one)}\n`); } finally { closeSync(file); }
      }
      held.rows.tell({ is: 'process', at: Date.now(), ...one, went });
    } catch (error) { endEarly(held, 'trouble', whyOf(error)); }
  };
  const doJob = async (held: Held): Promise<LastRow> => {
    const { job, rows, stop: { signal } } = held, folder = folderOf(job.id);
    begin(held);
    await handing.get(job.id);
    if (job.is === 'folder') return { is: 'ended', end: 'refused', engine: 'python', model: null, tools: [], files: [], note: NOT_YET, stages: 0, redos: 0, answers: 0, usd: 0, seconds: 0 };
    const tools = openTools(join(folder, 'cuts'));
    const tell = (row: Told): void => {
      if (signal.aborted && !held.ending) return;
      // A tool may be telling it, and what a tool throws only goes back to the program.
      try { rows.tell({ at: Date.now(), ...row } as AnyDeskRow); } catch (error) { endEarly(held, error instanceof TooMuchTold ? 'limit' : 'trouble', whyOf(error)); }
    };
    const ports: JobPorts = { folder, tools, signal, ask: askOf(job, askFor(job.id), tell), tell };
    try { return await (job.is === 'wish' ? runWish(job, ports) : runProgramJob(job, ports)); } finally { tools.close(); }
  };
  const work = async (): Promise<void> => {
    if (isBusy) return;
    isBusy = true;
    for (let held = live.values().next().value; held && !isLeaving; held = live.values().next().value) {
      held.isWorking = true;
      const { signal } = held.stop, mine = held, watch = watchProcesses((one, went) => { noteProcess(mine, one, went); });
      signal.addEventListener('abort', watch.end, { once: true });
      const last = await watch.run(() => doJob(mine)).catch((error: unknown): LastRow => ({ is: 'stopped', by: 'trouble', why: whyOf(error) }));
      watch.end();
      // Whoever stops it ends its Python from outside, too, and that is seen here sooner than the word that came before it: one round reads what has come.
      if (last.is === 'stopped') { await nextRound(); await nextRound(); }
      close(held, signal.aborted ? held.ending ?? null : last);
    }
    isBusy = false;
  };

  const startJob = (job: DeskJob): DeskReply<DeskCall> => {
    const folder = folderOf(job.id), before = jobIn(job.id), lack = lacks();
    if (lack) return refuse('unavailable', `Nothing can run here: ${lack}.`);
    if (live.size >= DESKTOP_MOST_DESK_JOBS) return refuse('too-large', 'Too many jobs wait already.');
    const rows = jobRows(folder, (row, at) => { onRow(job.id, row, at); });
    if (live.has(job.id) || (before && (rows.isOver() || JSON.stringify(before) !== JSON.stringify(job)))) return refuse('exists', 'There is a job of that name already.');
    // What is still on its way in is waited for, and looked for then.
    const missing = handing.has(job.id) ? [] : [...(job.photos ?? []), ...('texts' in job ? job.texts ?? [] : [])].filter((name) => !existsSync(join(folder, 'handed', name)));
    if (missing.length) return refuse('not-found', `Never handed in: ${missing.join(', ')}.`);
    mkdirSync(folder, { recursive: true });
    const part = ownPath(job.id, `${JOB_FILE}.part`);
    try { writeFileSync(part, JSON.stringify(job)); renameSync(part, join(folder, JOB_FILE)); } catch (error) { rmSync(part, { force: true }); throw error; }
    let end = (): void => undefined;
    const over = new Promise<void>((come) => { end = come; });
    live.set(job.id, { job, rows, over, end, stop: new AbortController(), isWorking: false, isWritten: false });
    // The answer goes out before the first row.
    setImmediate(() => { void work(); });
    return done;
  };

  const calls: { readonly [C in DeskCall]: (given: never) => Promise<DeskReply<DeskCall>> | DeskReply<DeskCall> } = {
    status: () => ({ ok: true, value: { lacks: lacks(), jobs: [...live.values()].map(({ isWorking, job, rows }): DesktopDeskJob => ({ id: job.id, is: job.is, state: isWorking ? 'working' : 'waiting', rows: rows.all().length })), over: [...over].sort((a, b) => b.at - a.at).slice(0, DESKTOP_MOST_DESK_OVER), free: Math.max(0, Math.floor(free(root))) } }),
    start: ({ job }: { readonly job: DeskJob }) => { const first = clearing.get(job.id); return first ? first.then(() => startJob(job)) : startJob(job); },
    stop: async ({ id }: { readonly id: string }) => {
      const held = live.get(id);
      const rows = rowsOf(id);
      if (!rows || (!held && rows.isOver())) return done;
      const unwritten = refuse('failed', 'The job was stopped, and that could not be written down.');
      // It was cut off, and is not to go on.
      if (!held) return endJob({ job: jobIn(id)!, rows }, { is: 'stopped', by: 'person', why: null }) ? done : unwritten;
      endEarly(held, 'person', null);
      if (!held.isWorking) close(held, null);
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
      // Before the first byte: a wish that fails in the middle has cost the person answers.
      if ('pixels' in given && free(root) < deskRoom(given.width * given.height)) return refuse('no-room', 'The disk has too little room for work on that photo.');
      const own = folderOf(given.id), folder = join(own, 'handed'), part = join(own, `handing-${(parts += 1).toString()}.part`);
      const laid = (async () => {
        try {
          await clearing.get(given.id);
          await mkdir(folder, { recursive: true });
          ownPath(given.id, `handed/${given.name}`);
          await writeFile(part, 'words' in given ? given.words : await pngOf(given));
          await rename(part, join(folder, given.name));
        } catch (error) {
          await rm(part, { force: true }).catch(() => undefined);
          // A folder that has something in it stays.
          for (const empty of [folder, own]) try { rmdirSync(empty); } catch { /* It is of use, or never came. */ }
          throw error;
        }
      })();
      const all = Promise.allSettled([handing.get(given.id), laid]);
      handing.set(given.id, all);
      void all.then(() => { if (handing.get(given.id) === all) handing.delete(given.id); });
      await laid;
      return done;
    },
    take: async ({ file, id }: { readonly id: string; readonly file: string }) => {
      const rows = rowsOf(id), none = refuse('not-found', 'No row of that job named such a file.');
      if (!rows || !namedIn(rows.all()).has(file)) return none;
      // Whatever else keeps a file that is there from being read may be over in a moment.
      let found: Awaited<ReturnType<typeof open>>;
      try { found = await open(ownPath(id, file), constants.O_RDONLY | constants.O_NOFOLLOW); } catch (error) { return ['ENOENT', 'ELOOP'].includes(codeOf(error)) ? none : refuse('failed', said(error)); }
      // A program can send a view of its own making: of that only the picture goes out. Results were written anew already.
      try {
        const facts = await found.stat();
        if (facts.size > DESKTOP_MAX_TRANSFER_BYTES) return refuse('too-large', 'That file is larger than what the app takes at once.');
        if (!facts.isFile() || facts.size === 0) return none;
        const bytes = new Uint8Array(await found.readFile()), seen = file.startsWith('views/') ? onlyPicture(bytes)?.jpeg : bytes;
        return seen ? { ok: true, value: { bytes: seen } } : none;
      } finally { await found.close(); }
    },
    letGo: async ({ id }: { readonly id: string }) => {
      if (live.has(id)) return refuse('exists', 'That job is not over.');
      await handing.get(id);
      if (!await clears(id, () => clearJob(id))) return refuse('failed', 'That folder could not be cleared.');
      over = over.filter((one) => one.id !== id);
      if (lastRead?.id === id) lastRead = null;
      untold.delete(id);
      return done;
    },
  };

  return {
    cutOff,
    endLeft: async () => {
      for (const id of readdirSync(root)) try {
        const path = ownPath(id, PROCESSES), all = readFileSync(path, 'utf8').split('\n').flatMap((line) => { try { const one: unknown = JSON.parse(line); return isJobProcess(one) ? [one] : []; } catch { return []; } });
        await endProcesses(all);
        rmSync(path);
      } catch { /* It left none. */ }
      // What a host before this one did not get to. A result that waits for the person stays, and so does a job that broke off.
      for (const id of readdirSync(root)) {
        if (GONE.test(id)) { void clears(id, () => removeLeft(join(root, id))); continue; }
        const folder = ownFolder(id);
        if (!folder) continue;
        if (isNeverStarted(folder)) { if (!isOfThisRun(folder)) void clears(id, () => clearJob(id)); continue; }
        if (over.some((one) => one.id === id)) void clears(id, () => keepMade(id, jobRows(folder)));
        else if (jobIn(id)) for (const name of readdirSync(folder)) if (name.startsWith('handing-') && HANDING.test(name)) rmSync(join(folder, name), { force: true });
      }
    },
    call: async (call, given) => {
      if (!Object.hasOwn(calls, call)) return refuse('bad-request', 'The desk has no such call.');
      const asked = parseRequest(`desk.${call}`, given);
      if (!asked.ok) return refuse(asked.code, `The values of “${call}” are not as they have to be.`);
      try { return await calls[call](asked.value as never); } catch (error) { return refuse(['ENOSPC', 'EDQUOT'].includes(codeOf(error)) ? 'no-room' : 'failed', said(error)); }
    },
    leave: async () => {
      isLeaving = true;
      const working = [...live.values()].filter((held) => held.isWorking);
      for (const { stop } of working) stop.abort(new Error('The desk host ends.'));
      await Promise.all(working.map(({ over }) => over));
      await Promise.race([Promise.all(clearing.values()), pause(MOST_CLEARS_MS)]);
    },
  };
}
