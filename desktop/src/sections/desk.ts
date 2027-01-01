// The `desk` section: the window's door to the Python desk. Behind it stands the desk host (scripts/deskHost/host.ts), a process of its own without a key and
// without the network, which main starts at the first call, one for the app. What the window says goes on to it as it is. What the host wants to know of
// Claude main asks for it (deskModels.ts).
//
// - A job belongs to no page: the window may reload, close or come back, and reads on from the row it had. While a job works the app outlives its window.
// - Nothing starts by itself. Where the host died or the app was quit, a job is told as one that broke off, and only `desk.goOn`, a press, takes it up again.
//   A wish of an earlier run of the app is not taken up at all: what it had spent of its amount is known only to the run that began it.
// - Stop does not wait for the host, which may be busy with a tool for seconds: main ends the question to Claude and, by the numbers that the host told, the
//   job's own processes (scripts/deskHost/hostWire.ts).
// - After the third death of the host in five minutes none is started until the app is.

import { existsSync, mkdirSync, realpathSync } from 'node:fs';
import { homedir, totalmem } from 'node:os';
import * as nodePath from 'node:path';
import { Worker } from 'node:worker_threads';

import { deskHostDoor, deskHostEnv, type BoxKeeper, type DeskCall, type DeskGiven, type DeskHostDoor, type DeskReply } from '../../../scripts/deskHost/hostWire';
import { heldToMost } from '../../../scripts/deskHost/whoAnswers';
import { boxesAtOnce } from '../../../src/lib/automation/programBox/programBox';
import { DESKTOP_MOST_DESK_OVER, isDeskJobOver, type AnyDeskRow, type DeskJob, type DesktopDeskStatus, type DesktopResponse } from '../../../src/lib/platform/host/desktopBridgeContract';
import { askWayHandlers } from '../askWayByKey';
import { APP_SHORT_NAME } from '../brand';
import { appBoxes } from '../codeBox/appBox';
import { createCliAccounts, nodeCliAccountsDeps } from '../cliAccounts';
import { claudeInputInPlaces, DESK_GRACE_MS, openDeskModels, type DeskModels, type DeskModelsDeps } from '../deskModels';
import { deskHostChecks } from '../deskSmoke';
import { deskBoxKeeper } from '../deskWords';
import { openQuestionCheck } from '../deskQuestionCheck';
import { DesktopSectionError, type DesktopSection, type SectionContext } from '../ipcRouter';
import { createSection as createAiSection, type AiDeps } from './ai';
import { createKeyStore, type SafeStorageLike } from './keys';

/** The jobs' folders, in the app's own data folder. */
const JOBS = 'desk';
const READY_MS = 30_000, END_MS = 4000, MOST_DEATHS = 3, DEATHS_WITHIN_MS = 5 * 60_000;
/** A host waits some three seconds for the folder of the jobs, and goes where another still has it: one that an app left behind in the middle of a tool keeps it until that tool is done. */
const MOST_STARTS = 4, BETWEEN_STARTS_MS = 250;

/** The host, and the thread that checks its questions. */
export interface DeskBundle { readonly host: string; readonly question: string }
/** A started host. `gone` settles when its process is no more. */
export interface HostChild { readonly post: (message: unknown) => void; readonly kill: () => void; readonly gone: Promise<unknown> }
export interface DeskSectionDeps {
  readonly bundle: () => DeskBundle | null;
  readonly fork: (entry: string, args: readonly string[], env: Readonly<Record<string, string>>, hear: (message: unknown) => void) => HostChild;
  readonly models: (bundle: DeskBundle, root: string) => DeskModels;
  /** The boxes that the tools set words in, for one host. Without it no words are set. */
  readonly boxes?: () => BoxKeeper;
  readonly now: () => number;
}

interface Host { readonly door: DeskHostDoor; readonly child: HostChild }

export function createSection(context: SectionContext, deps: DeskSectionDeps = electronDeps(context)): DesktopSection {
  /** Jobs that this run of the app started and that are not over. */
  const live = new Map<string, DeskJob>(), /** Each with the time of its first row. */ brokeOff = new Map<string, { readonly job: DeskJob; readonly at: number }>(), /** Begun in this run, so that their amounts are known. */ own = new Set<string>(), /** Starts that the host has not answered yet. */ starting = new Map<string, { isUnwanted: boolean; done: Promise<unknown> }>();
  const since = deps.now();
  let up: Promise<Host> | null = null, models: DeskModels | null = null, deaths: readonly number[] = [], isStopping = false, /** A host that is not ready yet. */ unready: HostChild | null = null;

  const isOver = (id: string): void => { live.delete(id); brokeOff.delete(id); own.delete(id); models?.forget(id); };
  const isWorn = (): boolean => deaths.filter((at) => deps.now() - at < DEATHS_WITHIN_MS).length >= MOST_DEATHS;
  const onRow = (id: string, row: AnyDeskRow): void => { if (isDeskJobOver([row])) isOver(id); };

  const countDeath = (): void => { if (!isStopping) deaths = [...deaths, deps.now()].slice(-MOST_DEATHS); };
  /** Null where it went by itself before it was ready. */
  const startHost = async (bundle: DeskBundle, root: string, answers: DeskModels): Promise<Host | null> => {
    const child = deps.fork(bundle.host, [root, since.toString()], deskHostEnv(process.env), (message) => { door.hear(message); });
    const door = deskHostDoor(child.post, { ask: (id, question, signal) => answers.ask(live.get(id), question, signal), ...(deps.boxes ? { boxes: deps.boxes() } : {}), onRow });
    let isReady = false, isGone = false;
    unready = child;
    const late = setTimeout(child.kill, READY_MS);
    void child.gone.then(() => { isGone = true; clearTimeout(late); door.lost(); if (!isReady) return; up = null; live.clear(); countDeath(); });
    try {
      const { cutOff } = await door.ready;
      isReady = true; unready = null;
      clearTimeout(late);
      brokeOff.clear();
      await Promise.all(cutOff.map(async (job) => { const said = await door.call('rows', { id: job.id, from: 0 }), at = said.ok ? said.value.rows[0]?.at : undefined; brokeOff.set(job.id, { job, at: typeof at === 'number' ? at : 0 }); }));
      if (isGone) throw new DesktopSectionError('unavailable');
      return { door, child };
    } catch (error) {
      if (!isReady && isGone) return null;
      // The next one starts only when this one is no more: two of them would do every job twice.
      child.kill();
      await child.gone;
      throw error;
    }
  };

  const open = async (): Promise<Host> => {
    const bundle = deps.bundle();
    if (isStopping || !bundle || isWorn()) throw new DesktopSectionError('unavailable');
    const folder = nodePath.join(context.userDataPath, JOBS);
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    const root = realpathSync(folder), answers = models ??= deps.models(bundle, root);
    for (let starts = 1; ; starts += 1) {
      const one = await startHost(bundle, root, answers);
      if (one) return one;
      if (starts >= MOST_STARTS || isStopping) { countDeath(); throw new DesktopSectionError('unavailable'); }
      await new Promise((done) => { setTimeout(done, BETWEEN_STARTS_MS); });
    }
  };
  const host = (): Promise<Host> => {
    if (up) return up;
    const mine = open();
    up = mine;
    mine.catch(() => { if (up === mine) up = null; });
    return mine;
  };

  const call = async <C extends DeskCall>(name: C, given: DeskGiven<C>): Promise<DesktopResponse<`desk.${C}`>> => {
    const { door } = await host().catch(() => { throw new DesktopSectionError('unavailable'); }), reply: DeskReply<C> = await door.call(name, given);
    if (!reply.ok) throw new DesktopSectionError(reply.code);
    return reply.value;
  };
  /** The one way in: what is asked for it later goes by `live`. */
  const begin = async (asked: DeskJob): Promise<null> => {
    const job = heldToMost(asked);
    live.set(job.id, job); own.add(job.id);
    try { return await call('start', { job }); } catch (error) { live.delete(job.id); throw error; }
  };
  /** Counts from the press on, and not only once the host is there. A stop before the host has heard of the job takes the start back, and a later one comes behind it. */
  const startOnce = async (id: string, start: (check: () => void) => Promise<null>): Promise<null> => {
    if (starting.has(id)) throw new DesktopSectionError('exists');
    const mine = { isUnwanted: false, done: Promise.resolve() as Promise<unknown> }, going = host().then(() => start(() => { if (mine.isUnwanted) throw new DesktopSectionError('cancelled'); }), () => { throw new DesktopSectionError('unavailable'); });
    mine.done = going;
    starting.set(id, mine);
    try { return await going; } finally { starting.delete(id); }
  };
  const goesOn = ({ id, is }: DeskJob): boolean => is !== 'wish' || own.has(id);

  const handlers: DesktopSection['handlers'] = {
    'desk.status': async (given): Promise<DesktopDeskStatus> => {
      try {
        const now = await call('status', given), some = [...brokeOff.values()].sort((a, b) => b.at - a.at).slice(0, DESKTOP_MOST_DESK_OVER);
        return some.length === 0 ? now : { ...now, brokeOff: some.map(({ at, job }) => ({ id: job.id, is: job.is, at, goesOn: goesOn(job) })) };
      } catch { return { lacks: 'host', jobs: [] }; }
    },
    'desk.start': ({ job }) => startOnce(job.id, async (check) => {
      check();
      if (live.has(job.id) || brokeOff.has(job.id)) throw new DesktopSectionError('exists');
      return begin(job);
    }),
    'desk.goOn': ({ id }) => startOnce(id, async (check) => {
      check();
      const one = brokeOff.get(id);
      if (!one) throw new DesktopSectionError('not-found');
      if (!goesOn(one.job)) throw new DesktopSectionError('gone');
      brokeOff.delete(id);
      try { return await begin(one.job); } catch (error) { if (up) brokeOff.set(id, one); throw error; }
    }),
    'desk.stop': async (given) => {
      models?.halt(given.id);
      const begins = starting.get(given.id);
      if (begins) { begins.isUnwanted = true; await begins.done.catch(() => undefined); models?.halt(given.id); }
      const said = await call('stop', given);
      isOver(given.id);
      return said;
    },
    'desk.letGo': async (given) => {
      if (live.has(given.id) || starting.has(given.id)) throw new DesktopSectionError('exists');
      const said = await call('letGo', given);
      isOver(given.id);
      return said;
    },
    'desk.answer': (given) => call('answer', given),
    'desk.rows': async (given) => {
      await host().catch(() => undefined);
      if (!brokeOff.has(given.id)) return call('rows', given);
      // No more will come, and nobody is to wait for it.
      const said = await call('rows', { id: given.id, from: given.from });
      return said.rows.length === 0 ? { ...said, isOver: true } : said;
    },
    'desk.give': (given) => call('give', given),
    'desk.take': (given) => call('take', given),
  };
  return {
    handlers,
    smoke: () => deskHostChecks((name, given) => Promise.resolve((handlers as Readonly<Record<string, (given: unknown) => unknown>>)[name]!(given)), context.isPackaged, (line) => { process.stderr.write(`${line}\n`); }),
    keepsAppAlive: () => (live.size > 0 ? 'work' : null),
    stop: async () => {
      isStopping = true;
      // It has no job yet, and may take its time to hear of this.
      unready?.kill();
      const quiet = models?.stop(), now = await up?.catch(() => null);
      if (now) {
        const { child, door } = now, late = setTimeout(child.kill, END_MS);
        door.end();
        await child.gone;
        clearTimeout(late);
      }
      await quiet;
    },
  };
}

/** Where the app has what `desktop/scripts/buildDeskHost.mjs` made. */
function bundleIn(folder: string): DeskBundle | null {
  const host = nodePath.join(folder, 'bundle/host.mjs'), question = nodePath.join(folder, 'bundle/question.mjs');
  return existsSync(host) && existsSync(question) ? { host, question } : null;
}
function electronDeps(context: SectionContext): DeskSectionDeps {
  // A runtime require keeps `electron` out of this bundle and out of module load in tests.
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- electron is external to the section bundle.
  const electron = (): typeof import('electron') => require('electron') as typeof import('electron');
  return {
    bundle: () => bundleIn(context.isPackaged ? nodePath.join(process.resourcesPath, 'deskhost') : nodePath.join(__dirname, '../../desktop-deskhost')),
    fork: (entry, args, env, hear) => {
      const child = electron().utilityProcess.fork(entry, [...args], { stdio: ['ignore', 'ignore', 'ignore'], serviceName: `${APP_SHORT_NAME} Python desk`, env: { ...env } });
      child.on('message', hear);
      return { post: (message) => { child.postMessage(message); }, kill: () => { child.kill(); }, gone: new Promise((done) => { child.once('exit', done); }) };
    },
    models: (bundle, root) => deskModelsFor(context, bundle, root, electron().safeStorage),
    // One sets words, and the others change layered files side by side.
    boxes: () => deskBoxKeeper(appBoxes(__dirname), boxesAtOnce(totalmem()) + 1),
    now: Date.now,
  };
}
/** The app's own ways to Claude, in instances that tell the window nothing. */
export function deskModelsFor(context: SectionContext, { host, question }: DeskBundle, root: string, safeStorage: SafeStorageLike, more: Partial<Pick<DeskModelsDeps, 'signIn'>> & { readonly ai?: Partial<AiDeps> } = {}): DeskModels {
  const silent: SectionContext = { ...context, getWindow: () => null, emit: () => undefined }, accounts = createCliAccounts(nodeCliAccountsDeps(context.userDataPath));
  return openDeskModels({
    ai: (mayStart) => createAiSection(silent, { claudeInput: claudeInputInPlaces, graceMs: DESK_GRACE_MS, ...more.ai, mayStart }), askWay: askWayHandlers(silent, createKeyStore(context.userDataPath, safeStorage), undefined, true),
    signIn: more.signIn ?? (() => accounts.one('claude')), check: openQuestionCheck(() => new Worker(question, { env: deskHostEnv(process.env), stdout: true, stderr: true })),
    places: [homedir(), root, nodePath.dirname(nodePath.dirname(host))], handedOf: (id) => nodePath.join(root, id, 'handed'),
  });
}
