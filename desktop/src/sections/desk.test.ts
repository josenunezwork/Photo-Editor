// The window's door to the Python desk, through the real router. Behind it stand two hosts: the built one, whose programs run in the real Python in its lock (skipped,
// or failing, as desktop/scripts/pydesk/pyDesk.test.ts is), and one over the same wire that only asks questions.
// Claude is a script of this test, or a server of its own on this Mac. The key is made up; nothing that the host gets or is started with may hold it.

import { execFileSync, fork, spawn, type ChildProcess } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { build } from 'esbuild';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ safeStorage: {} }));

import { writeAskWay } from '../../../scripts/claudeKey/askWayChoice';
import { LOOK_PAGES } from '../../../scripts/deskHost/deskQuestion';
import { saveHandImage } from '../../../scripts/hand/io';
import { OTHER_SIGN_IN, OTHER_SIGN_IN_LATER } from '../../../scripts/deskHost/whoAnswers';
import type { AnyDeskRow, DeskJob, DesktopAccountCli } from '../../../src/lib/platform/host/desktopBridgeContract';
import { buildDeskHost } from '../../scripts/buildDeskHost.mjs';
import { canTestDesk } from '../../scripts/pydesk/lockedPython';
import { createRoute, type AppWindowLike, type DesktopSection } from '../ipcRouter';
import { createSection, deskModelsFor, type DeskBundle } from './desk';
import { createKeyStore, type SafeStorageLike } from './keys';

const ROOT = resolve(import.meta.dirname, '../../..'), KEY = 'sk-ant-test-made-up-0000', PAGE = LOOK_PAGES[0]!;
const safeStorage: SafeStorageLike = { isEncryptionAvailable: () => true, encryptString: (plain) => Buffer.from(plain, 'utf8').map((byte) => byte ^ 0x5a) as Buffer, decryptString: (hidden) => Buffer.from(hidden.map((byte) => byte ^ 0x5a)).toString('utf8') };
/** `cutout` holds up the whole host, as a tool that works on a large picture does. */
const STUBS = `export const deskTools = () => ({ name: 'stubs', close: () => undefined, find: () => new Promise(() => undefined), cutout: () => { for (const end = Date.now() + 2500; Date.now() < end;); return Promise.reject(new Error('Too late.')); } });`;
/** It asks what stands in `ask.json`, one after the other or a list of them at once, and tells in its last row what came back. */
const ASKING_HOST = `import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { askOverWire } from './scripts/deskHost/hostWire';
const root = process.argv[2], rows = new Map(), stops = new Map(), post = (message) => { process.send(message); }, asker = askOverWire(post);
writeFileSync(join(root, 'env.json'), JSON.stringify(process.env));
const tell = (id, row) => { const all = rows.get(id) ?? []; all.push({ at: Date.now(), ...row }); rows.set(id, all); post({ is: 'row', id, at: all.length - 1, row: all.at(-1) }); };
async function work({ id }) {
  const stop = new AbortController(), heard = [];
  stops.set(id, stop);
  const ask = (one) => asker.of(id)(one, stop.signal).catch(({ message, usd }) => ({ why: message, usd }));
  for (const one of JSON.parse(readFileSync(join(root, 'ask.json'), 'utf8'))) heard.push(...Array.isArray(one) ? await Promise.all(one.map(ask)) : [await ask(one)]);
  tell(id, { is: 'ended', end: 'done', engine: 'python', model: null, tools: [], files: [], note: JSON.stringify(heard), stages: 0, redos: 0, answers: heard.length, usd: 0, seconds: 0 });
}
const calls = { start: ({ job }) => { void work(job); return null; }, stop: ({ id }) => { stops.get(id)?.abort(new Error('Stopped.')); return null; }, rows: ({ from, id }) => { const all = rows.get(id) ?? []; return { rows: all.slice(from), next: all.length, isOver: all.length > 0 }; }, give: () => null };
process.on('message', (message) => { if (message.is === 'said') asker.said(message); else if (message.is === 'end') process.exit(0); else if (message.is === 'call') post({ is: 'reply', n: message.n, reply: { ok: true, value: calls[message.call](message.given) } }); });
post({ is: 'ready', lacks: null, cutOff: [] });`;
/** Answers as `mode` beside it says, and writes down what it was asked: its words on the command line and its input. */
const CLAUDE = `#!${process.execPath}
const { appendFileSync, readFileSync, writeFileSync } = require('node:fs'), { join } = require('node:path');
const mode = readFileSync(join(__dirname, 'mode'), 'utf8'), args = process.argv.slice(2), after = (name) => args[args.indexOf(name) + 1], model = after('--model');
appendFileSync(join(__dirname, 'asked.jsonl'), JSON.stringify({ at: Date.now(), model, effort: after('--effort'), page: after('--system-prompt'), env: Object.keys(process.env), content: JSON.parse(readFileSync(0, 'utf8')).message.content }) + '\\n');
const looks = () => { const all = JSON.parse(readFileSync(join(__dirname, 'looks'), 'utf8')), nth = readFileSync(join(__dirname, 'asked.jsonl'), 'utf8').split('\\n').filter((line) => line.includes('"effort":"low"')).length; return JSON.stringify(all[Math.min(nth, all.length) - 1]); };
const isFirst = readFileSync(join(__dirname, 'asked.jsonl'), 'utf8').trim().split('\\n').length === 1, stay = () => { process.on('SIGTERM', () => undefined); setInterval(() => undefined, 1000); appendFileSync(join(__dirname, 'pids'), process.pid + '\\n'); };
if (mode === 'stays, then hangs') { stay(); if (isFirst) console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: 'From ' + model })); }
else if (mode === 'hang' || (mode === 'top hangs' && model.includes('opus'))) { process.on('SIGTERM', () => undefined); setInterval(() => undefined, 1000); writeFileSync(join(__dirname, 'pid'), String(process.pid)); }
else if (mode === 'writes' || mode === 'top hangs') console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: after('--effort') === 'low' ? looks() : after('--system-prompt').startsWith('Two programs') ? '{"parts": [], "why": "They are the same.", "better": 1}' : readFileSync(join(__dirname, 'program'), 'utf8') }));
else if (mode === 'fail' || (mode === 'no opus' && model.includes('opus'))) process.exit(1);
else setTimeout(() => console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: 'From ' + model })), mode === 'slow' ? 300 : 0);`;

interface App { readonly call: (channel: string, payload?: unknown) => Promise<Reply>; readonly section: DesktopSection; readonly wire: unknown[]; readonly children: ChildProcess[]; readonly folder: string }
type Reply = { readonly ok: true; readonly value: unknown } | { readonly ok: false; readonly code: string };
type Row = Readonly<Record<string, unknown>>;
type WishJob = Extract<DeskJob, { is: 'wish' }>;
interface Heard { readonly text?: string; readonly by?: string; readonly usd: number; readonly why?: string }
interface Asked { readonly at: number; readonly model: string; readonly effort: string; readonly page: string; readonly env: readonly string[]; readonly content: readonly { readonly type: string; readonly text?: string }[] }
const OK = { ok: true, value: null };
/** One that has ended counts as gone, also while a busy parent has not taken note of it. */
const isAlive = (pid: number): boolean => { try { return !/^\s*(?:Z|$)/u.test(execFileSync('/bin/ps', ['-o', 'stat=', '-p', pid.toString()], { encoding: 'utf8' })); } catch { return false; } };
const until = async (isSo: () => boolean): Promise<void> => { while (!isSo()) await new Promise((done) => { setTimeout(done, 10); }); };
const pythonsOf = ({ children }: App): number[] => children.flatMap(({ pid }) => { try { return execFileSync('/usr/bin/pgrep', ['-P', pid!.toString(), '-f', 'kernel.py'], { encoding: 'utf8' }).trim().split('\n').map(Number); } catch { return []; } });

describe('the door to the Python desk', { timeout: 120_000 }, () => {
  let home = '', shipped: DeskBundle, slow: DeskBundle, asking: DeskBundle, claude = '', lastId = 0, apps: App[] = [], signIn: Pick<DesktopAccountCli, 'paidBy' | 'signedIn' | 'installed'>, onSignIn: () => void, steps: string[] = [], shut: () => void = () => undefined;
  beforeAll(async () => {
    home = realpathSync(mkdtempSync(join(tmpdir(), 'desk-door-')));
    const { bundle: host, question } = await buildDeskHost({ root: ROOT, out: join(home, 'shipped'), tools: STUBS });
    shipped = { host, question };
    slow = { host: (await buildDeskHost({ root: ROOT, out: join(home, 'slow'), tools: STUBS.replace('2500', '5000') })).bundle, question };
    asking = { host: join(home, 'asking/bundle/host.mjs'), question };
    await build({ stdin: { contents: ASKING_HOST, resolveDir: ROOT, loader: 'js' }, outfile: asking.host, bundle: true, platform: 'node', format: 'esm', alias: { '@': join(ROOT, 'src') }, logLevel: 'silent' });
  }, 120_000);
  beforeEach(() => {
    claude = mkdtempSync(join(home, 'claude-'));
    writeFileSync(join(claude, 'claude'), CLAUDE);
    chmodSync(join(claude, 'claude'), 0o755);
    signIn = { installed: true, signedIn: 'yes', paidBy: 'plan' };
    onSignIn = () => undefined;
    steps = [];
    does('answer'); sees('fine');
  });
  afterEach(async () => { shut(); shut = () => undefined; vi.unstubAllEnvs(); for (const { children, section } of apps) { await section.stop?.(); for (const one of children) one.kill('SIGKILL'); } apps = []; });
  afterAll(() => { rmSync(home, { recursive: true, force: true }); });

  const does = (mode: 'answer' | 'fail' | 'hang' | 'no opus' | 'slow' | 'stays, then hangs' | 'top hangs' | 'writes'): void => { writeFileSync(join(claude, 'mode'), mode); };
  /** Every look in its turn, and the last one for all that come after it. */
  const sees = (...grades: readonly ('fine' | 'back')[]): void => { writeFileSync(join(claude, 'looks'), JSON.stringify(grades.map((grade) => ({ answers: [{ q: 'wish', see: grade === 'fine' ? 'All there.' : 'The box is still blue.', grade, kind: grade === 'fine' ? null : 'other', picture: 1, at: grade === 'fine' ? null : [10, 10, 40, 30], stage: null }, { q: 'words', see: 'There are none.', grade: 'fine' }] })))); };
  const asked = (): readonly Asked[] => (existsSync(join(claude, 'asked.jsonl')) ? readFileSync(join(claude, 'asked.jsonl'), 'utf8').trim().split('\n').map((line) => JSON.parse(line) as Asked) : []);
  const app = (bundle: DeskBundle | null, folder = mkdtempSync(join(home, 'app-'))): App => {
    const frame = { url: 'gimpshop://app/index.html', parent: null }, wire: unknown[] = [], children: ChildProcess[] = [], window = { webContents: { mainFrame: frame, send: () => undefined, isDestroyed: () => false }, isDestroyed: () => false } as unknown as AppWindowLike;
    const context = { userDataPath: folder, isSmoke: false, isPackaged: false, getWindow: () => window, emit: () => undefined };
    const section = createSection(context, {
      bundle: () => bundle, now: Date.now,
      fork: (entry, args, env, hear) => {
        const child = fork(entry, [...args], { serialization: 'advanced', env, execArgv: [], stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
        children.push(child);
        child.on('message', (message) => { wire.push(message); hear(message); });
        return { post: (message) => { wire.push(message); if (child.connected) child.send(message as object, () => undefined); }, kill: () => { child.kill(); }, gone: new Promise((done) => { child.once('exit', done); }) };
      },
      models: (one, root) => deskModelsFor(context, one, root, safeStorage, {
        signIn: () => { const now = signIn; steps.push('look'); onSignIn(); return Promise.resolve({ id: 'claude', ...now }); },
        // So long that only a Stop or a quit ends a claude that stays after its answer.
        ai: { leaveMs: 600_000, makeTempDir: () => { steps.push('files'); return Promise.resolve(mkdtempSync(join(home, 'run-'))); }, detect: () => { steps.push('list'); return Promise.resolve({ clis: [], local: [], needsCheck: [], runnable: new Map([['claude', { kind: 'claude', id: 'claude', path: join(claude, 'claude'), version: '9.0.0' }]]) }); }, spawn: (file, args, options) => { steps.push('start'); return spawn(file, [...args], options); } },
      }),
    });
    const route = createRoute({ getWindow: () => window, sections: { names: ['window', 'desk'], sections: new Map([['desk', section]]) } });
    const one: App = { section, wire, children, folder, call: (channel, payload = {}) => route(channel, { sender: window.webContents, senderFrame: frame }, payload) as Promise<Reply> };
    apps.push(one);
    return one;
  };
  const id = (): string => (lastId += 1).toString(16).padStart(32, '0');
  /** Reads on from where it is, as the window does, until the job is over or `isEnough`. */
  const read = async ({ call }: App, job: DeskJob, isEnough: (row: Row) => boolean = () => false): Promise<readonly Row[]> => {
    const all: Row[] = [];
    for (;;) {
      const said = await call('desk.rows', { id: job.id, from: all.length, waitMs: 5000 });
      // The call that was under way when the host died.
      if (!said.ok && said.code !== 'unavailable') throw new Error(said.code);
      const { isOver, rows } = (said.ok ? said.value : { rows: [], isOver: false }) as { readonly rows: readonly AnyDeskRow[]; readonly isOver: boolean }, some = rows as unknown as readonly Row[];
      all.push(...some);
      if ((isOver && some.length === 0) || some.some(isEnough)) return all;
      await new Promise((done) => { setTimeout(done, 10); });
    }
  };

  it('has the host do a job in the smoke check; without the host that fails a packaged app, and no other', async () => {
    const no = (): never => { throw new Error('Nothing is started.'); }, { children, section } = app(null), packaged = createSection({ userDataPath: home, isSmoke: true, isPackaged: true, getWindow: () => null, emit: () => undefined }, { bundle: () => null, now: Date.now, fork: no, models: no });
    expect([await section.smoke?.(), await packaged.smoke?.(), children]).toEqual([{}, { 'host-does-a-job': false }, []]);
    if (canTestDesk()) expect(await app(shipped).section.smoke?.()).toEqual({ 'host-does-a-job': true });
  });

  it('says that the host is not there, and starts nothing', async () => {
    const { call, children, section } = app(null), job: DeskJob = { is: 'program', id: id(), program: 'x', photos: ['a.jpg'] };
    expect([await call('desk.status'), await call('desk.start', { job }), section.keepsAppAlive?.(), children]).toEqual([{ ok: true, value: { lacks: 'host', jobs: [] } }, { ok: false, code: 'unavailable' }, null, []]);
  });

  describe.runIf(canTestDesk())('to the built host', () => {
    const RED = "# stage: open it\nimg = cg.open('cup.png')\n# stage: color it\nimg = img.copy()\nimg[..., 0] = 90\n# stage: hand it over\ncg.finish(img, 'It is red.')";
    /** Goes on once the test lays a file there. */
    const WAITS = RED.replace('# stage: color it\n', "# stage: color it\nimport os, time\nopen('begun', 'w').close()\nwhile not os.path.exists('go'): time.sleep(.02)\n"), ENDLESS = "# stage: wait\nopen('begun', 'w').close()\nwhile True: pass", BUSY = "img = cg.open('cup.png')\nopen('begun', 'w').close()\ncg.cutout(img)\nwhile True: pass";
    const CUP = { name: 'cup.png', width: 60, height: 40, pixels: new Uint8Array(60 * 40 * 4).fill(200) };
    const workOf = ({ folder }: App, job: DeskJob, name: string): string => join(folder, 'desk', job.id, 'work', name);
    const begin = async (one: App, program: string): Promise<DeskJob> => {
      const job: DeskJob = { is: 'program', id: id(), program, photos: ['cup.png'] };
      expect([await one.call('desk.give', { id: job.id, ...CUP }), await one.call('desk.start', { job })]).toEqual([OK, OK]);
      return job;
    };

    it('a job goes on while the page reloads, and the page that comes back gets every row and the file', async () => {
      const one = app(shipped), job = await begin(one, WAITS), before = await read(one, job, ({ stage }) => stage === 1);
      await until(() => existsSync(workOf(one, job, 'begun')));
      one.section.pageGone?.();
      expect([one.section.keepsAppAlive?.(), await one.call('desk.status')]).toMatchObject(['work', { ok: true, value: { lacks: null, jobs: [{ id: job.id, state: 'working' }] } }]);
      writeFileSync(workOf(one, job, 'go'), '');
      const rows = await read(one, job), end = rows.at(-1)!, [file] = end.files as readonly { readonly file: string }[];
      expect(rows.slice(0, before.length)).toEqual(before);
      expect([rows[0]!.is, end.is, end.note, rows.filter(({ is }) => is === 'started').length]).toEqual(['started', 'ended', 'It is red.', 1]);
      const taken = await one.call('desk.take', { id: job.id, file: file!.file });
      expect(taken.ok && Buffer.from((taken.value as { readonly bytes: Uint8Array }).bytes).subarray(1, 4).toString('latin1')).toBe('PNG');
      expect([one.section.keepsAppAlive?.(), one.children.length]).toEqual([null, 1]);
    });

    it('two windows that come at the same moment share one host, and their one job runs once', async () => {
      const one = app(shipped), job: DeskJob = { is: 'program', id: id(), program: RED, photos: ['cup.png'] };
      const window = async (): Promise<Reply> => { await one.call('desk.status'); await one.call('desk.give', { id: job.id, ...CUP }); return one.call('desk.start', { job }); };
      expect(new Set(await Promise.all([window(), window()]))).toEqual(new Set([OK, { ok: false, code: 'exists' }]));
      const [rows, other] = await Promise.all([read(one, job), read(one, job)]), count = (kind: string): number => rows!.filter(({ is }) => is === kind).length;
      expect([other, count('started'), count('try'), count('ended'), one.children.length]).toEqual([rows, 1, 1, 1, 1]);
    });

    it.each([['a stop', ENDLESS], ['the quit', ENDLESS], ['a stop', BUSY], ['the quit', BUSY]])('within a second of %s no Python of the job is left: %#', async (how, program) => {
      const one = app(shipped), job = await begin(one, program);
      await until(() => existsSync(workOf(one, job, 'begun')));
      const pythons = pythonsOf(one), from = Date.now(), done = how === 'a stop' ? one.call('desk.stop', { id: job.id }) : one.section.stop?.();
      expect(pythons).toHaveLength(1);
      await until(() => !pythons.some(isAlive));
      expect(Date.now() - from).toBeLessThan(1000);
      await done;
      if (how === 'a stop') expect((await read(one, job)).at(-1)).toMatchObject({ is: 'stopped', by: 'person' });
    });

    const brokeOff = (reply: Reply): unknown => (reply.ok ? (reply.value as { readonly brokeOff?: unknown }).brokeOff : reply);
    it('what broke off when the host died is told as that, starts only by a press, and goes on where it was; after the third death no host is started', async () => {
      const one = app(shipped), job = await begin(one, WAITS), next = await begin(one, RED);
      await until(() => existsSync(workOf(one, job, 'begun')));
      const die = async (): Promise<void> => { const last = one.children.at(-1)!, gone = new Promise((done) => { last.once('exit', done); }); last.kill('SIGKILL'); await gone; };
      await die();
      const before = await read(one, job);
      expect([before.at(-1)!.is, one.section.keepsAppAlive?.(), pythonsOf(one)]).toEqual(['step', null, []]);
      expect(brokeOff(await one.call('desk.status'))).toEqual([{ id: job.id, is: 'program', at: before[0]!.at, goesOn: true }, { id: next.id, is: 'program', at: 0, goesOn: true }]);
      expect([await one.call('desk.start', { job }), await one.call('desk.goOn', { id: id() })]).toEqual([{ ok: false, code: 'exists' }, { ok: false, code: 'not-found' }]);
      rmSync(workOf(one, job, 'begun'), { force: true });
      expect([await one.call('desk.goOn', { id: job.id }), await one.call('desk.goOn', { id: job.id })]).toEqual([OK, { ok: false, code: 'not-found' }]);
      await until(() => existsSync(workOf(one, job, 'begun')));
      writeFileSync(workOf(one, job, 'go'), '');
      const rows = await read(one, job);
      expect([rows.slice(0, before.length), rows.filter(({ is }) => is === 'started').length, rows.at(-1)!.note, await read(one, next)]).toEqual([before, 2, 'It is red.', []]);
      expect([await one.call('desk.stop', { id: next.id }), brokeOff(await one.call('desk.status'))]).toEqual([OK, undefined]);
      await die();
      await one.call('desk.status');
      await die();
      expect([await one.call('desk.status'), one.children.length]).toEqual([{ ok: true, value: { lacks: 'host', jobs: [] } }, 3]);
    });

    it.each(['starts', 'goes on'])('Stop while a job %s and the host is not there yet: the program never begins', async (how) => {
      let one = app(shipped), job: DeskJob = { is: 'program', id: id(), program: ENDLESS, photos: ['cup.png'] };
      if (how === 'goes on') { job = await begin(one, ENDLESS); await until(() => existsSync(workOf(one, job, 'begun'))); await one.section.stop?.(); rmSync(workOf(one, job, 'begun')); one = app(shipped, one.folder); } else void one.call('desk.give', { id: job.id, ...CUP });
      const begins = how === 'goes on' ? one.call('desk.goOn', { id: job.id }) : one.call('desk.start', { job }), stops = one.call('desk.stop', { id: job.id });
      expect([await begins, await stops]).toEqual([{ ok: false, code: 'cancelled' }, OK]);
      await new Promise((done) => { setTimeout(done, 300); });
      expect([existsSync(workOf(one, job, 'begun')), pythonsOf(one), one.section.keepsAppAlive?.(), brokeOff(await one.call('desk.status'))]).toEqual([false, [], null, undefined]);
    });

    it('a stop right behind a start, with the host there, ends it as well; a quit ends a host that is not ready', async () => {
      const one = app(shipped);
      await one.call('desk.status');
      const job: DeskJob = { is: 'program', id: id(), program: ENDLESS, photos: ['cup.png'] };
      await one.call('desk.give', { id: job.id, ...CUP });
      await Promise.all([one.call('desk.start', { job }), one.call('desk.stop', { id: job.id })]);
      await new Promise((done) => { setTimeout(done, 300); });
      expect([pythonsOf(one), existsSync(workOf(one, job, 'begun'))]).toEqual([[], false]);
      const mute = join(home, 'mute.mjs');
      writeFileSync(mute, 'setInterval(() => undefined, 1000);');
      const two = app({ ...shipped, host: mute }), from = Date.now();
      void two.call('desk.status');
      await until(() => two.children.length === 1);
      await two.section.stop?.();
      expect([Date.now() - from < 1500, two.children.length]).toEqual([true, 1]);
    });

    it('waits for the host of an app that was killed in the middle of a tool, which still has the folder, and starts no crowd', async () => {
      const one = app(slow), job = await begin(one, BUSY);
      // In the tool itself: the program says that it has begun a moment earlier, and a host that is not in a tool yet leaves at once.
      await until(() => existsSync(workOf(one, job, 'begun')) && readFileSync(join(one.folder, 'desk', job.id, 'rows.jsonl'), 'utf8').includes('"is":"tool"'));
      // The app is gone without a word to its host.
      one.children[0]!.disconnect();
      const two = app(shipped, one.folder);
      expect(await two.call('desk.status')).toMatchObject({ ok: true, value: { lacks: null, jobs: [], brokeOff: [{ id: job.id }] } });
      expect([two.children.length > 1, two.children.length <= 4, two.children.filter(({ exitCode, signalCode }) => exitCode === null && signalCode === null).length]).toEqual([true, true, 1]);
    });

    it('a host that never gets ready is started four times, and then it is said that it is not there', async () => {
      const broken = join(home, 'broken.mjs');
      writeFileSync(broken, 'process.exit(1);');
      const { call, children } = app({ ...shipped, host: broken });
      expect([await call('desk.status'), children.length]).toEqual([{ ok: true, value: { lacks: 'host', jobs: [] } }, 4]);
    });

    it('a new run of the app starts nothing of the one before: it lists what was cut off, the newest first, and a stopped job not at all', async () => {
      const one = app(shipped), stopped = await begin(one, ENDLESS);
      await until(() => existsSync(workOf(one, stopped, 'begun')));
      await one.call('desk.stop', { id: stopped.id });
      const job = await begin(one, WAITS);
      await until(() => existsSync(workOf(one, job, 'begun')));
      await one.section.stop?.();
      const text = (): string => readFileSync(join(one.folder, 'desk', job.id, 'rows.jsonl'), 'utf8'), before = text(), two = app(shipped, one.folder), status = await two.call('desk.status');
      expect(status).toMatchObject({ ok: true, value: { jobs: [], over: [{ id: stopped.id }], brokeOff: [{ id: job.id, goesOn: true }] } });
      await new Promise((done) => { setTimeout(done, 300); });
      expect([text() === before, pythonsOf(two), two.section.keepsAppAlive?.()]).toEqual([true, [], null]);
    });
  });

  describe.runIf(canTestDesk())('a wish, from the window to Claude and back', () => {
    const WISH: Omit<WishJob, 'id'> = { is: 'wish', wish: 'Make the blue box red', photos: ['box.png'], way: 'plan', pays: 'plan', mostUsd: 0 };
    const begin = async (one: App, program: string, more: Partial<WishJob> = {}): Promise<DeskJob> => {
      const job: DeskJob = { ...WISH, ...more, id: id() }, path = join(claude, 'box.png');
      await saveHandImage(path, 60, 40, Uint8ClampedArray.from({ length: 60 * 40 * 4 }, (_, n) => (n % 4 === 3 ? 255 : n % 4 === 2 ? 220 : 40)));
      writeFileSync(join(claude, 'program'), `\`\`\`python\n${program}\n\`\`\``);
      expect([await one.call('desk.give', { id: job.id, name: 'box.png', words: new Uint8Array(readFileSync(path)) }), await one.call('desk.start', { job })]).toEqual([OK, OK]);
      return job;
    };
    const OPEN = "img = cg.open('box.png')\nprint(img.shape)\nred = img.copy()\nred[..., 0] = 200\n", ENDLESS = `${OPEN}open('begun', 'w').close()\nwhile True: pass`;

    it('Claude writes the program from the app’s own page, the Python makes the file, and the look sees it', async () => {
      does('writes');
      const one = app(shipped), job = await begin(one, `${OPEN}cg.finish(red, 'It is red.')`), rows = await read(one, job), end = rows.at(-1)!, [file] = end.files as readonly { readonly file: string }[];
      expect([end.is, end.end, end.note, rows.filter(({ is }) => is === 'started').length]).toEqual(['ended', 'done', 'It is red.', 1]);
      expect(readFileSync(join(one.folder, 'desk', job.id, file!.file)).subarray(1, 4).toString('latin1')).toBe('PNG');
      const [write, ...looks] = asked();
      expect([write!.model, looks.map(({ model }) => model), write!.page.includes('cg.finish'), write!.content.map(({ type }) => type)]).toEqual(['claude-sonnet-5-6', ['claude-sonnet-5-6', 'claude-sonnet-5-6'], true, ['text', 'image', 'text']]);
      expect(pythonsOf(one)).toEqual([]);
    });

    it('when the program asks a question, the desk emits the question row before ending so the app can ask the person', async () => {
      does('writes');
      const one = app(shipped), job = await begin(one, `${OPEN}cg.ask('Which corner for the logo?')`), rows = await read(one, job);
      expect(rows.find(({ is }) => is === 'question')).toMatchObject({ is: 'question', by: 'program', asks: 'Which corner for the logo?', answer: null });
      expect(rows.at(-1)).toMatchObject({ is: 'ended', end: 'refused', files: [] });
      expect(pythonsOf(one)).toEqual([]);
    });

    it('a question after a look begins with a piece that is letter by letter the first question, and nothing of a look at the result is kept', async () => {
      does('writes');
      const one = app(shipped), job = await begin(one, `${OPEN}try:\n    seen\nexcept NameError:\n    seen = True\n    cg.show(red)\n    cg.look('Is it red?')\ncg.finish(red, 'It is red.')`);
      expect((await read(one, job)).at(-1)).toMatchObject({ is: 'ended', end: 'done' });
      const [first, then, ...looks] = asked(), many = first!.content.length;
      expect(then!.content.slice(0, many)).toEqual([...first!.content.slice(0, -1), { ...first!.content.at(-1), cache_control: { type: 'ephemeral' } }]);
      expect(then!.content[many]!.text).toMatch(/^\nYou wrote this/u);
      expect([first, then, ...looks].map((one) => one!.env.filter((name) => name.includes('PROMPT_CACHING')))).toEqual([['FORCE_PROMPT_CACHING_5M'], ['FORCE_PROMPT_CACHING_5M'], ['DISABLE_PROMPT_CACHING'], ['DISABLE_PROMPT_CACHING']]);
      expect(JSON.stringify(looks)).not.toContain('cache_control');
    });
    it('where Sonnet does not get there Opus goes on, on a plan, and the one result that stands comes with what speaks against it', async () => {
      does('writes'); sees('back');
      const one = app(shipped), job = await begin(one, `${OPEN}cg.finish(red, 'It is red.')`), rows = await read(one, job), end = rows.at(-1)!, all = asked();
      expect([end.is, end.end, end.model, end.answers, end.files]).toEqual(['ended', 'in doubt', 'claude-opus-5-6', all.length, [{ file: 'tries/try-2/result.png', name: 'result.png', width: 60, height: 40 }]]);
      // Sonnet writes and looks, and every look at what Opus made is Sonnet's, too. The two results are laid beside each other.
      expect([all[0]!.model, all.filter(({ effort }) => effort === 'low').every(({ model }) => model === 'claude-sonnet-5-6'), all.some(({ model, page }) => model === 'claude-opus-5-6' && page.startsWith('Two programs'))]).toEqual(['claude-sonnet-5-6', true, true]);
      expect(rows.filter(({ is, went }) => is === 'try' && went !== 'checked').map(({ model, try: nth, went }) => [nth, went, model])).toEqual([[1, 'made', 'claude-sonnet-5-6'], [2, 'made', 'claude-opus-5-6'], [1, 'dropped', 'claude-sonnet-5-6'], [2, 'kept', 'claude-opus-5-6']]);
      expect(rows.findLast(({ by, is }) => is === 'doubt' && by === 'look')).toMatchObject({ why: expect.stringContaining('The box is still blue.') as string, try: 2, picture: 0, place: [10, 10, 40, 30], weight: 2 });
      expect(rows.filter(({ is }) => is === 'step').map(({ says }) => says)).toContain('That is not enough yet, so Claude Opus goes on');
      expect(rows.findLast(({ is }) => is === 'spent')).toMatchObject({ way: 'plan', usd: 0, answers: all.length });
      // What the steps needed is gone, and the result is there.
      await until(() => !existsSync(join(one.folder, 'desk', job.id, '2-opus')) && !existsSync(join(one.folder, 'desk', job.id, 'tries/try-1/result.png')));
      expect(await one.call('desk.take', { id: job.id, file: 'tries/try-2/result.png' })).toMatchObject({ ok: true });
    });

    it('at Stop what is finished is handed over with what is known of it, and its file is still there', async () => {
      does('top hangs'); sees('back');
      const one = app(shipped), job = await begin(one, `${OPEN}cg.finish(red, 'It is red.')`);
      await until(() => existsSync(join(claude, 'pid')));
      expect(await one.call('desk.stop', { id: job.id })).toEqual(OK);
      const rows = await read(one, job);
      expect([rows.at(-1), rows.findLast(({ is }) => is === 'try')]).toMatchObject([{ is: 'stopped', by: 'person' }, { try: 1, went: 'kept', model: 'claude-sonnet-5-6', files: [{ file: 'tries/try-1/result.png' }] }]);
      expect(rows.filter(({ is }) => is === 'doubt').map(({ why }) => why)).toContainEqual(expect.stringContaining('The box is still blue.'));
      await until(() => !existsSync(join(one.folder, 'desk', job.id, '1-sonnet')));
      expect(await one.call('desk.take', { id: job.id, file: 'tries/try-1/result.png' })).toMatchObject({ ok: true });
    });

    it.each(['billed', 'unknown'] as const)('over a sign-in that is %s Sonnet alone does it: no question goes to Opus, and nobody is told of one', async (pays) => {
      does('writes'); sees('back');
      signIn = pays === 'billed' ? { ...signIn, paidBy: 'billed' } : { installed: true, signedIn: 'yes' };
      const one = app(shipped), rows = await read(one, await begin(one, `${OPEN}cg.finish(red, 'It is red.')`, { pays }));
      expect([rows.at(-1), new Set(asked().map(({ model }) => model))]).toMatchObject([{ is: 'ended', end: 'in doubt', model: 'claude-sonnet-5-6' }, new Set(['claude-sonnet-5-6'])]);
      expect(JSON.stringify(rows)).not.toMatch(/Opus/u);
    });

    it('a wish by key that has come to its most sends nothing more, hands over the result it has and tells the limit', async () => {
      const one = app(shipped), most: number[] = [];
      await createKeyStore(one.folder, safeStorage).set('claude', KEY); writeAskWay(one.folder, 'key');
      // The window asks for 2 dollars. The program took nearly all of the one that a wish may cost: a look does not fit in any more.
      const server = createServer((request, response) => {
        let body = '';
        request.setEncoding('utf8').on('data', (piece: string) => { body += piece; }).on('end', () => {
          most.push((JSON.parse(body) as { readonly max_tokens: number }).max_tokens);
          response.end([{ type: 'message_start', message: { usage: { input_tokens: 100, output_tokens: 1 } } }, { type: 'content_block_delta', delta: { type: 'text_delta', text: readFileSync(join(claude, 'program'), 'utf8') } }, { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 99_000 } }, { type: 'message_stop' }].map((each) => `data: ${JSON.stringify(each)}\n\n`).join(''));
        });
      });
      await new Promise<void>((done) => { server.listen(0, '127.0.0.1', done); });
      shut = () => { server.closeAllConnections(); server.close(); };
      vi.stubEnv('GIMPSHOP_CLAUDE_API', `http://127.0.0.1:${(server.address() as AddressInfo).port.toString()}`);
      const job = await begin(one, `${OPEN}cg.finish(red, 'It is red.')`, { way: 'key', pays: 'key', mostUsd: 2 }), rows = await read(one, job), end = rows.at(-1)!, [file] = end.files as readonly { readonly file: string }[];
      expect([most.length, rows.filter(({ is }) => is === 'limit')]).toMatchObject([1, [{ limit: 'usd', value: 1, says: 'This wish has come to the most that it may cost on your API key, which is $1' }]]);
      expect([end.is, end.end, readFileSync(join(one.folder, 'desk', job.id, file!.file)).subarray(1, 4).toString('latin1')]).toEqual(['ended', 'in doubt', 'PNG']);
    });

    it.each(['while Claude writes', 'while the Python works'])('Stop %s: within a second neither is left, and nothing starts a second time, in this run or the next', async (when) => {
      does(when === 'while Claude writes' ? 'hang' : 'writes');
      const one = app(shipped), job = await begin(one, ENDLESS), pid = join(claude, 'pid');
      await until(() => existsSync(pid) || existsSync(join(one.folder, 'desk', job.id, '1-sonnet/work/begun')));
      const some = [...pythonsOf(one), ...(existsSync(pid) ? [Number(readFileSync(pid, 'utf8'))] : [])], questions = asked().length, from = Date.now();
      expect([some.length > 0, some.every(isAlive), questions]).toEqual([true, true, 1]);
      const stopped = one.call('desk.stop', { id: job.id });
      await until(() => !some.some(isAlive));
      expect([Date.now() - from < 1000, await stopped]).toEqual([true, OK]);
      const rows = await read(one, job);
      expect(rows.at(-1)).toMatchObject({ is: 'stopped', by: 'person' });
      await one.section.stop?.();
      const two = app(shipped, one.folder);
      expect(await two.call('desk.status')).toMatchObject({ ok: true, value: { jobs: [], over: [{ id: job.id }] } });
      await new Promise((done) => { setTimeout(done, 300); });
      expect([asked().length, await read(two, job), pythonsOf(two)]).toEqual([1, rows, []]);
    });

    it('a wish that broke off with an earlier run of the app is listed, is not started, and cannot be taken up: nobody knows what it has cost', async () => {
      does('writes');
      const one = app(shipped), job = await begin(one, ENDLESS);
      await until(() => existsSync(join(one.folder, 'desk', job.id, '1-sonnet/work/begun')));
      await one.section.stop?.();
      const two = app(shipped, one.folder);
      expect(await two.call('desk.status')).toMatchObject({ ok: true, value: { jobs: [], brokeOff: [{ id: job.id, is: 'wish', goesOn: false }] } });
      expect([await two.call('desk.goOn', { id: job.id }), await two.call('desk.start', { job }), asked().length]).toEqual([{ ok: false, code: 'gone' }, { ok: false, code: 'exists' }, 1]);
    });
  });

  describe('questions to Claude', () => {
    const HARD = 'Take the sticker off the blue box', question = (to: 'writer' | 'eye', ...said: readonly string[]): object => ({ to, about: 'program', page: PAGE, said }), WRITE = question('writer', 'Write.'), ON_TOP = { ...WRITE, step: 'opus' };
    const wish = async (one: App, questions: readonly object[], more: Partial<WishJob> = {}): Promise<DeskJob> => {
      const job: DeskJob = { is: 'wish', id: id(), wish: HARD, photos: ['box.jpg'], way: 'plan', pays: more.way === 'key' ? 'key' : 'plan', mostUsd: 0, ...more };
      mkdirSync(join(one.folder, 'desk'), { recursive: true });
      writeFileSync(join(one.folder, 'desk/ask.json'), JSON.stringify(questions));
      expect(await one.call('desk.start', { job })).toEqual(OK);
      return job;
    };
    /** What the host heard to each question. */
    const heardBy = async (one: App, job: DeskJob): Promise<readonly Heard[]> => JSON.parse((await read(one, job)).at(-1)!.note as string) as readonly Heard[];
    const heard = async (questions: readonly object[], more: Partial<WishJob> = {}, one = app(asking), areTogether = false): Promise<readonly Heard[]> => heardBy(one, await wish(one, areTogether ? [questions] as never : questions, more));

    it('Sonnet begins and looks, also where the wish is hard, and Opus answers only what its own step asks: with the page, the words and no key', async () => {
      vi.stubEnv('ANTHROPIC_API_KEY', KEY);
      expect(await heard([question('writer', `The wish:\n${HARD}`), question('eye', 'Look.'), ON_TOP, WRITE])).toEqual([['claude-sonnet-5-6', 'large'], ['claude-sonnet-5-6', 'large'], ['claude-opus-5-6', 'lead'], ['claude-sonnet-5-6', 'large']].map(([model, by]) => ({ text: `From ${model}`, usd: 0, by, model })));
      expect(asked().map(({ effort }) => effort)).toEqual(['medium', 'low', 'medium', 'medium']);
      expect(asked()[0]).toMatchObject({ page: PAGE, content: [{ type: 'text', text: `The wish:\n${HARD}` }] });
      expect(asked().flatMap(({ env }) => env)).not.toContain('ANTHROPIC_API_KEY');
    });

    it('no other model answers in the place of the one that was asked', async () => {
      does('no opus');
      expect(await heard([ON_TOP, WRITE])).toMatchObject([{ why: expect.stringContaining('No answer came.') as string }, { by: 'large' }]);
      expect(asked().map(({ model }) => model)).toEqual(['claude-opus-5-6', 'claude-sonnet-5-6']);
    });

    it.each(['billed', undefined] as const)('where the sign-in is %s it never asks Opus, takes no amount, and says that a question without an answer may have cost something', async (paidBy) => {
      signIn = { installed: true, signedIn: 'yes', ...(paidBy ? { paidBy } : {}) };
      const pays = paidBy ?? 'unknown';
      expect(await heard([WRITE, ON_TOP], { pays })).toMatchObject([{ text: 'From claude-sonnet-5-6', by: 'large' }, { why: 'Claude Opus is asked only where a Claude plan pays, so this question was not sent.' }]);
      expect(asked()).toHaveLength(1);
      does('fail');
      expect(await heard([WRITE], { pays })).toEqual([{ why: expect.stringMatching(/No answer came.*may still have cost something/u) as string, usd: 0 }]);
      const before = asked().length;
      expect(await heard([WRITE], { pays, mostUsd: 0.5 })).toEqual([{ why: expect.stringMatching(/cannot hold it to an amount\. So the amount .* nothing was sent\.$/u) as string, usd: 0 }]);
      expect(asked()).toHaveLength(before);
    });

    it.each([['plan', 'billed'], ['plan', undefined], ['unknown', 'billed'], ['billed', 'plan']] as const)('a card that said %s holds: with a sign-in that is %s by then nothing is sent, at the first question or later', async (pays, later) => {
      const other = { installed: true, signedIn: 'yes', ...(later ? { paidBy: later } : {}) } as const;
      signIn = other;
      expect(await heard([WRITE, WRITE], { pays })).toMatchObject([{ why: `${OTHER_SIGN_IN}.` }, { why: `${OTHER_SIGN_IN}.` }]);
      expect(asked()).toEqual([]);
      signIn = { installed: true, signedIn: 'yes', ...(pays === 'unknown' ? {} : { paidBy: pays }) };
      // Looked at twice for the first question, when it comes and when its turn has come, and once for each later one.
      let looks = 0;
      onSignIn = () => { looks += 1; if (looks === 2) signIn = other; };
      const all = await heard([WRITE, WRITE], { pays });
      expect([typeof all[0]!.text, all[1]!.why, asked().length]).toEqual(['string', `${OTHER_SIGN_IN_LATER}.`, 1]);
    });

    it('a sign-in that changes while questions wait for their turn holds back those that wait', async () => {
      does('slow');
      const one = app(asking), job = await wish(one, [Array.from({ length: 4 }, () => WRITE)] as never);
      await until(() => asked().length === 2);
      signIn = { installed: true, signedIn: 'yes', paidBy: 'billed' };
      const all = await heardBy(one, job);
      expect([all.filter(({ text }) => text).length, all.filter(({ why }) => why === `${OTHER_SIGN_IN_LATER}.`).length, asked().length]).toEqual([2, 2, 2]);
    });

    it('a sign-in that changes between Sonnet and Opus keeps the question from Opus', async () => {
      let looks = 0;
      // The second look at the first question, which Sonnet then answers.
      onSignIn = () => { looks += 1; if (looks === 2) signIn = { installed: true, signedIn: 'yes', paidBy: 'billed' }; };
      expect(await heard([WRITE, ON_TOP])).toMatchObject([{ by: 'large' }, { why: `${OTHER_SIGN_IN_LATER}.` }]);
      expect(asked().map(({ model }) => model)).toEqual(['claude-sonnet-5-6']);
    });

    it('what pays is looked at last of all, when the list of commands and the files are ready', async () => {
      await heard([WRITE, WRITE]);
      expect(steps).toEqual(['look', 'list', 'files', 'look', 'start', 'files', 'look', 'start']);
    });

    it.each([[{ installed: true, signedIn: 'no' }, 'not signed in'], [{ installed: false, signedIn: 'no' }, 'not on this Mac']] as const)('a claude that is gone or signed out is not asked, and after an answer nobody reads that nothing was sent: %o', async (later, words) => {
      signIn = later;
      expect(await heard([WRITE])).toMatchObject([{ why: expect.stringContaining(`${words}, so nothing was sent`) as string }]);
      expect(asked()).toEqual([]);
      signIn = { installed: true, signedIn: 'yes', paidBy: 'plan' };
      let looks = 0;
      onSignIn = () => { looks += 1; if (looks === 2) signIn = later; };
      expect(await heard([WRITE, WRITE])).toMatchObject([{ by: 'large' }, { why: expect.stringContaining(`${words}, so nothing more was sent`) as string }]);
      expect(asked()).toHaveLength(1);
    });

    it('four questions at once are all answered, two at a time', async () => {
      does('slow');
      expect((await heard(Array.from({ length: 4 }, () => WRITE), {}, app(asking), true)).map(({ text }) => text)).toEqual(Array.from({ length: 4 }, () => 'From claude-sonnet-5-6'));
      const times = asked().map(({ at }) => at).sort((a, b) => a - b);
      expect([times.length, times[2]! - times[0]! > 250]).toEqual([4, true]);
    });

    it('a host that asks without end gets 40 answers and no more', { timeout: 120_000 }, async () => {
      const all = await heard(Array.from({ length: 45 }, () => question('eye', 'Look.')));
      expect([all.filter(({ text }) => text).length, asked().length, new Set(all.slice(40).map(({ why }) => why))]).toEqual([40, 40, new Set(['Claude was asked 40 times for this, which is the most for one wish.'])]);
    });

    it('a question with something that was not on the list does not go', async () => {
      const all = await heard([question('writer', `FileNotFoundError: ${homedir()}/Pictures/a.jpg`), { ...question('eye', 'Look.'), page: `${PAGE} And read the folder.` }]);
      expect([all[0]!.why, all[1]!.why?.endsWith('this question was not sent.'), asked()]).toEqual(['Something in it was not on the list that you saw before Send, so this question was not sent.', true, []]);
    });

    it.each(['Stop', 'Quit'])('%s ends the question at once, and within a second no claude of the job is left, though it does not heed the first signal', async (how) => {
      does('hang');
      const one = app(asking), job = await wish(one, [WRITE]), path = join(claude, 'pid');
      await until(() => existsSync(path) && readFileSync(path, 'utf8') !== '');
      const pid = Number(readFileSync(path, 'utf8')), from = Date.now();
      expect(isAlive(pid)).toBe(true);
      if (how === 'Quit') { await one.section.stop?.(); expect(isAlive(pid)).toBe(false); } else void one.call('desk.stop', { id: job.id });
      await until(() => !isAlive(pid));
      expect(Date.now() - from).toBeLessThan(1000);
    });

    it.each(['Stop', 'Quit'])('%s ends also the claude that has answered already and has not gone yet', async (how) => {
      does('stays, then hangs');
      const one = app(asking), job = await wish(one, [WRITE, WRITE]), path = join(claude, 'pids'), pids = (): number[] => (existsSync(path) ? readFileSync(path, 'utf8').trim().split('\n').map(Number) : []);
      await until(() => pids().length === 2);
      const both = pids();
      expect(both.map(isAlive)).toEqual([true, true]);
      if (how === 'Quit') { await one.section.stop?.(); expect(both.map(isAlive)).toEqual([false, false]); } else void one.call('desk.stop', { id: job.id });
      await until(() => !both.some(isAlive));
    });

    describe('with the person’s key', () => {
      const answered = [{ type: 'message_start', message: { usage: { input_tokens: 100, output_tokens: 1 } } }, { type: 'content_block_delta', delta: { type: 'text_delta', text: 'By key.' } }, { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 1000 } }, { type: 'message_stop' }].map((each) => `data: ${JSON.stringify(each)}\n\n`).join('');
      /** Only whether the key came is kept, and never a header. */
      let sent: { readonly hasKey: boolean; readonly model: string }[] = [], answer: (response: ServerResponse, most: number) => void;
      const keyed = async (): Promise<App> => { const one = app(asking); await createKeyStore(one.folder, safeStorage).set('claude', KEY); writeAskWay(one.folder, 'key'); return one; };
      beforeEach(async () => {
        sent = [];
        answer = (response) => { response.end(answered); };
        const server = createServer((request, response) => { let body = ''; request.setEncoding('utf8').on('data', (piece: string) => { body += piece; }).on('end', () => { const { max_tokens: most, model } = JSON.parse(body) as { readonly max_tokens: number; readonly model: string }; sent.push({ hasKey: request.headers['x-api-key'] === KEY, model }); answer(response, most); }); });
        await new Promise<void>((done) => { server.listen(0, '127.0.0.1', done); });
        shut = () => { server.closeAllConnections(); server.close(); };
        vi.stubEnv('GIMPSHOP_CLAUDE_API', `http://127.0.0.1:${(server.address() as AddressInfo).port.toString()}`);
      });

      it('main asks with it: it is in no message to or from the host, and not in the host’s environment', async () => {
        vi.stubEnv('ANTHROPIC_API_KEY', KEY);
        const one = await keyed(), said = await heard([question('writer', `The wish:\n${HARD}`), question('eye', 'Look.'), ON_TOP], { way: 'key', mostUsd: 0.5 }, one);
        expect([said.map(({ by, text }) => [by, text]), sent]).toEqual([[['large', 'By key.'], ['large', 'By key.'], [undefined, undefined]], [{ hasKey: true, model: 'claude-sonnet-5-6' }, { hasKey: true, model: 'claude-sonnet-5-6' }]]);
        expect(said[2]!.why).toContain('Claude Opus is asked only where a Claude plan pays');
        expect(said[0]!.usd).toBeCloseTo(0.0102, 4);
        const all = JSON.stringify(one.wire), env = JSON.parse(readFileSync(join(one.folder, 'desk/env.json'), 'utf8')) as Record<string, string>;
        expect([all.includes('By key.'), all.includes('"said"'), one.wire.length > 6]).toEqual([true, true, true]);
        for (const form of [KEY, Buffer.from(KEY).toString('base64').slice(0, 24), Buffer.from(KEY).toString('hex'), 'x-api-key']) expect([all.includes(form), JSON.stringify(env).includes(form)], form).toEqual([false, false]);
        expect(Object.keys(env).filter((name) => /key|token|secret|anthropic|claude/iu.test(name))).toEqual([]);
      });

      it('keeps to the amount over all questions of the wish, and tells what one without an answer may have cost', async () => {
        const one = await keyed();
        expect(await heard([WRITE, WRITE], { way: 'key', mostUsd: 0.022 }, one)).toMatchObject([{ text: 'By key.' }, { why: 'This would have cost more than was said, so it was stopped.', usd: 0 }]);
        answer = (response) => { response.write('data: {"type":"message_start"}\n\n'); setTimeout(() => { response.destroy(); }, 20); };
        const [none] = await heard([WRITE], { way: 'key', mostUsd: 0.1 }, one);
        expect(none!.why).toMatch(/It may still have cost up to \d+ cents on your API key\.$/u);
        expect(none!.usd).toBeGreaterThan(0.05);
      });

      it('questions that come at once go one after the other, so that a wish of letters without words stays within its most', async () => {
        const one = await keyed(), dense = 'qXvZkJwQ'.repeat(45_000 / 8), handed = join(one.folder, 'desk', (lastId + 1).toString(16).padStart(32, '0'), 'handed');
        // The person's own list: a program could not print that.
        mkdirSync(handed, { recursive: true }); writeFileSync(join(handed, 'list.txt'), dense);
        let now = 0, atOnce = 0;
        // Each letter is one token, and every answer is as long as it may be.
        answer = (response, most) => { atOnce = Math.max(atOnce, now += 1); setTimeout(() => { now -= 1; response.end(answered.replace('"input_tokens":100', '"input_tokens":0,"cache_creation_input_tokens":45000').replace('"output_tokens":1000', `"output_tokens":${most.toString()}`)); }, 20); };
        const said = await heard(Array.from({ length: 12 }, () => question('writer', `The wish:\n${HARD}\n${dense}`)), { way: 'key', mostUsd: 1, texts: ['list.txt'] }, one, true), usd = said.reduce((sum, each) => sum + each.usd, 0);
        expect([atOnce, sent.length > 1, usd <= 1], usd.toString()).toEqual([1, true, true]);
      });

      it('a saved choice of the plan keeps the key unused', async () => {
        const one = await keyed();
        writeAskWay(one.folder, 'plan');
        expect([await heard([WRITE], { way: 'key', mostUsd: 0.5 }, one), sent]).toMatchObject([[{ why: expect.stringContaining('nothing was sent with your API key') as string }], []]);
      });
    });
  });
});
