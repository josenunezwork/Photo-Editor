// The `desk` section: the window's door to the Python desk. Behind it stands the desk host (scripts/deskHost/host.ts), a process of its own without a key and
// without the network, which main starts at the first call, one for the app. What the window says goes on to it as it is. What the host wants to know of
// Claude main asks for it (deskModels.ts).
//
// - A job belongs to no page: the window may reload, close or come back, and reads on from the row it had. While a job is not over the app outlives its window.
// - A host that dies is started again, and the jobs that it had go on, in the order in which they began. Jobs of an earlier run of the app go on with the
//   first call, but not a wish: what it has spent of its amount is known only to the run of the app that began it.
// - A job under which the host died twice is left alone, and after the third death in five minutes no host is started until the app is.

import { existsSync, mkdirSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import * as nodePath from 'node:path';
import { Worker } from 'node:worker_threads';

import { deskHostDoor, deskHostEnv, type DeskCall, type DeskGiven, type DeskHostDoor, type DeskReply } from '../../../scripts/deskHost/hostWire';
import { isDeskJobOver, type AnyDeskRow, type DeskJob, type DesktopDeskStatus, type DesktopResponse } from '../../../src/lib/platform/host/desktopBridgeContract';
import { askWayHandlers } from '../askWayByKey';
import { createCliAccounts, nodeCliAccountsDeps } from '../cliAccounts';
import { claudeInputInPlaces, DESK_GRACE_MS, openDeskModels, type DeskModels, type DeskModelsDeps } from '../deskModels';
import { openQuestionCheck } from '../deskQuestionCheck';
import { DesktopSectionError, type DesktopSection, type SectionContext } from '../ipcRouter';
import { createSection as createAiSection, type AiDeps } from './ai';
import { createKeyStore, type SafeStorageLike } from './keys';

/** The jobs' folders, in the app's own data folder. */
const JOBS = 'desk';
const READY_MS = 30_000, END_MS = 4000, MOST_DEATHS = 3, DEATHS_WITHIN_MS = 5 * 60_000, MOST_DEATHS_OF_A_JOB = 2;

/** The host, and the thread that checks its questions. */
export interface DeskBundle { readonly host: string; readonly question: string }
/** A started host. `gone` settles when its process is no more. */
export interface HostChild { readonly post: (message: unknown) => void; readonly kill: () => void; readonly gone: Promise<unknown> }
export interface DeskSectionDeps {
  readonly bundle: () => DeskBundle | null;
  readonly fork: (entry: string, args: readonly string[], env: Readonly<Record<string, string>>, hear: (message: unknown) => void) => HostChild;
  readonly models: (bundle: DeskBundle, root: string) => DeskModels;
  readonly now: () => number;
}

interface Host { readonly door: DeskHostDoor; readonly child: HostChild }

export function createSection(context: SectionContext, deps: DeskSectionDeps = electronDeps(context)): DesktopSection {
  /** Every job that this run of the app has to do with and that is not over, in the order in which it began. */
  const live = new Map<string, DeskJob>(), died = new Map<string, number>(), /** Wishes of an earlier run. */ leftWishes = new Set<string>();
  let up: Promise<Host> | null = null, models: DeskModels | null = null, deaths: readonly number[] = [], isStopping = false;

  const isOver = (id: string): void => { live.delete(id); models?.forget(id); };
  const isWorn = (): boolean => deaths.filter((at) => deps.now() - at < DEATHS_WITHIN_MS).length >= MOST_DEATHS;
  const isLeftAlone = (id: string): boolean => !live.has(id) && (died.get(id) ?? 0) >= MOST_DEATHS_OF_A_JOB;

  /** When each of them told its first row; one that waited for its turn has told nothing yet, and comes after those that had begun. */
  const inOrder = async (door: DeskHostDoor, jobs: readonly DeskJob[]): Promise<readonly DeskJob[]> => {
    const waited = [...live.keys()], begun = await Promise.all(jobs.map(async (job) => {
      const said = await door.call('rows', { id: job.id, from: 0 }), at = said.ok ? said.value.rows[0]?.at : undefined, nth = waited.indexOf(job.id);
      return { job, at: typeof at === 'number' ? at : Number.MAX_SAFE_INTEGER, nth: nth < 0 ? waited.length : nth };
    }));
    return begun.sort((a, b) => a.at - b.at || a.nth - b.nth).map(({ job }) => job);
  };
  const open = async (): Promise<Host> => {
    const bundle = deps.bundle();
    if (isStopping || !bundle || isWorn()) throw new DesktopSectionError('unavailable');
    const folder = nodePath.join(context.userDataPath, JOBS);
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    const root = realpathSync(folder), answers = models ??= deps.models(bundle, root);
    const child = deps.fork(bundle.host, [root], deskHostEnv(process.env), (message) => { door.hear(message); });
    const door = deskHostDoor(child.post, { ask: (id, question, signal) => answers.ask(live.get(id), question, signal), onRow: (id, row: AnyDeskRow) => { if (isDeskJobOver([row])) isOver(id); } });
    const late = setTimeout(child.kill, READY_MS);
    let isGone = false;
    void child.gone.then(() => { isGone = true; clearTimeout(late); door.lost(); onGone(); });
    try {
      const { cutOff } = await door.ready;
      clearTimeout(late);
      for (const { id, is } of cutOff) if (is === 'wish' && !live.has(id)) leftWishes.add(id);
      for (const job of await inOrder(door, cutOff.filter(({ id }) => !leftWishes.has(id)))) {
        if ((died.get(job.id) ?? 0) >= MOST_DEATHS_OF_A_JOB) { isOver(job.id); continue; }
        live.set(job.id, job);
        const { ok } = await door.call('start', { job });
        // Who went with this host goes on with the next one.
        if (isGone) throw new DesktopSectionError('unavailable');
        if (!ok) isOver(job.id);
      }
      return { door, child };
    } catch (error) {
      // The next one starts only when this one is no more: two of them would do every job twice.
      child.kill();
      await child.gone;
      throw error;
    }
  };
  const host = (): Promise<Host> => {
    if (up) return up;
    const mine = open();
    up = mine;
    mine.catch(() => { if (up === mine) up = null; });
    return mine;
  };
  const onGone = (): void => {
    up = null;
    if (isStopping) return;
    deaths = [...deaths, deps.now()].slice(-MOST_DEATHS);
    // One works at a time, and that is the first of them.
    const [first] = live.keys();
    if (first !== undefined) died.set(first, (died.get(first) ?? 0) + 1);
    if (isWorn()) { for (const id of [...live.keys()]) isOver(id); return; }
    // Nobody may be there to call: a window that is closed does not hold up its job.
    if (live.size > 0) void host().catch(() => undefined);
  };

  const call = async <C extends DeskCall>(name: C, given: DeskGiven<C>): Promise<DesktopResponse<`desk.${C}`>> => {
    const { door } = await host().catch(() => { throw new DesktopSectionError('unavailable'); }), reply: DeskReply<C> = await door.call(name, given);
    if (!reply.ok) throw new DesktopSectionError(reply.code);
    return reply.value;
  };

  return {
    handlers: {
      'desk.status': (given): Promise<DesktopDeskStatus> => call('status', given).catch(() => ({ lacks: 'host', jobs: [] })),
      'desk.start': async (given) => {
        const { job } = given;
        await host().catch(() => { throw new DesktopSectionError('unavailable'); });
        if (live.has(job.id) || leftWishes.has(job.id)) throw new DesktopSectionError('exists');
        live.set(job.id, job);
        try { return await call('start', given); } catch (error) {
          isOver(job.id);
          // The window hears that it has not begun, so it does not: a host that died over it may have laid it down for the next one.
          if ((error as DesktopSectionError).desktopCode === 'unavailable') void call('stop', { id: job.id }).catch(() => undefined);
          throw error;
        }
      },
      // Its question to Claude ends here at once, whatever the host is busy with.
      'desk.stop': (given) => { models?.halt(given.id); return call('stop', given); },
      'desk.answer': (given) => call('answer', given),
      // Nobody is to wait for rows that will not come.
      'desk.rows': (given) => { if (isLeftAlone(given.id)) throw new DesktopSectionError('unavailable'); return call('rows', given); },
      'desk.give': (given) => call('give', given),
      'desk.take': (given) => call('take', given),
    },
    keepsAppAlive: () => (live.size > 0 ? 'work' : null),
    stop: async () => {
      isStopping = true;
      models?.stop();
      const now = await up?.catch(() => null);
      if (!now) return;
      const { child, door } = now, late = setTimeout(child.kill, END_MS);
      door.end();
      await child.gone;
      clearTimeout(late);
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
      const child = electron().utilityProcess.fork(entry, [...args], { stdio: ['ignore', 'ignore', 'ignore'], serviceName: 'Creative Gates Python desk', env: { ...env } });
      child.on('message', hear);
      return { post: (message) => { child.postMessage(message); }, kill: () => { child.kill(); }, gone: new Promise((done) => { child.once('exit', done); }) };
    },
    models: (bundle, root) => deskModelsFor(context, bundle, root, electron().safeStorage),
    now: Date.now,
  };
}
/** The app's own ways to Claude, in instances that tell the window nothing. */
export function deskModelsFor(context: SectionContext, { host, question }: DeskBundle, root: string, safeStorage: SafeStorageLike, more: Partial<Pick<DeskModelsDeps, 'signIn'>> & { readonly ai?: Partial<AiDeps> } = {}): DeskModels {
  const silent: SectionContext = { ...context, getWindow: () => null, emit: () => undefined }, accounts = createCliAccounts(nodeCliAccountsDeps(context.userDataPath));
  return openDeskModels({
    ai: createAiSection(silent, { claudeInput: claudeInputInPlaces, graceMs: DESK_GRACE_MS, ...more.ai }), askWay: askWayHandlers(silent, createKeyStore(context.userDataPath, safeStorage)),
    signIn: more.signIn ?? (() => accounts.one('claude')), check: openQuestionCheck(() => new Worker(question, { env: deskHostEnv(process.env), stdout: true, stderr: true })),
    places: [homedir(), root, nodePath.dirname(nodePath.dirname(host))], handedOf: (id) => nodePath.join(root, id, 'handed'),
  });
}
