/**
 * The built desk host, started as the app starts it, by a stand-in for the app's main side. Its programs run in the real Python in its lock, so it is skipped,
 * or fails, as desktop/scripts/pydesk/pyDesk.test.ts is.
 */
import { execFileSync, fork, type ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import { buildDeskHost } from '../../desktop/scripts/buildDeskHost.mjs';
import { isDeskJobOver, rowsOfLines, type AnyDeskRow, type DeskEndedRow, type DeskFile, type DeskJob, type DeskTryRow } from '../../desktop/scripts/pydesk/deskRows';
import { canTestDesk } from '../../desktop/scripts/pydesk/lockedPython';
import { deskHostDoor, deskHostEnv, type DeskHostDoor } from './hostWire';

/** `cutout` answers at once; `find` never comes back and does not hear of a stop, as a tool that hangs. */
const STUBS = `export const deskTools = () => ({
  name: 'stubs', close: () => undefined,
  find: () => new Promise(() => undefined),
  cutout: ({ height, width }) => Promise.resolve({ value: { box: [0, 0, width / 2, height], sure: true, why: '' }, masks: [Uint8Array.from({ length: width * height }, (_, p) => (p % width < width / 2 ? 255 : 0))] }),
});`;
const WIDTH = 60, HEIGHT = 40, RED = 90;
/** Each pixel another one, and some that can be seen through. */
const PIXELS = Uint8Array.from({ length: WIDTH * HEIGHT * 4 }, (_, n) => (n % 4 === 3 ? 255 - (n % 3) * 60 : (n * 7) % 251));
/** A thing that came cut out: the real tools take its own edge, and need no model for it. */
const CUT = Uint8Array.from({ length: WIDTH * HEIGHT * 4 }, (_, n) => { const p = n >> 2, x = p % WIDTH, y = Math.floor(p / WIDTH); return n % 4 === 3 ? (x >= 15 && x < 45 && y >= 10 && y < 30 ? 255 : 0) : 120 + (n % 4) * 30; });
const GOOD = `# stage: open it\nimg = cg.open('cup.jpg')\nprint(img.shape, int(img.sum()))\ncg.show(img)\ncut = cg.cutout(img)\n# stage 2: color it\nred = img.copy()\nred[..., 0] = ${RED}\nred[..., 3] = 255\n# stage: hand it over\ncg.finish(red, 'It is red.')\n# stage: never\nmissing`;
const ENDLESS = "# stage: wait\nopen('begun', 'w').close()\nwhile True: pass";

/** A row as it lies in the file: what its kind is, is asked field by field. */
type Row = Readonly<Record<string, unknown>>;
interface Started { readonly child: ChildProcess; readonly door: DeskHostDoor; readonly rows: Map<string, AnyDeskRow[]>; readonly beside: () => string; readonly gone: Promise<number | null> }

describe.runIf(canTestDesk())('the built desk host', { timeout: 120_000 }, () => {
  let home = '', shipped = '', stubbed = '', outside: readonly string[] = [], lastId = 0, open: Started[] = [];
  beforeAll(async () => {
    home = realpathSync(mkdtempSync(join(tmpdir(), 'desk-host-')));
    const root = resolve(import.meta.dirname, '../..');
    ({ bundle: shipped, outside } = await buildDeskHost({ root, out: join(home, 'shipped') }));
    ({ bundle: stubbed } = await buildDeskHost({ root, out: join(home, 'stubbed'), tools: STUBS }));
  }, 120_000);
  afterEach(async () => { for (const { child, gone } of open) { child.kill('SIGKILL'); await gone; } open = []; });
  afterAll(() => { rmSync(home, { recursive: true, force: true }); });

  const start = (jobs: string, { bundle = stubbed, env = {}, execArgv = [] }: { readonly bundle?: string; readonly env?: Record<string, string>; readonly execArgv?: string[] } = {}): Started => {
    const child = fork(bundle, [join(home, jobs)], { serialization: 'advanced', env: { ...deskHostEnv(process.env), ...env }, execArgv, stdio: ['ignore', 'ignore', 'pipe', 'ipc'] }), rows = new Map<string, AnyDeskRow[]>();
    let beside = '';
    child.stderr!.setEncoding('utf8').on('data', (piece: string) => { beside += piece; });
    const door = deskHostDoor((message) => { child.send(message); }, { ask: () => Promise.reject(new Error('No model here.')), onRow: (id, row, at) => { const all = rows.get(id) ?? []; all[at] = row; rows.set(id, all); } });
    child.on('message', door.hear);
    const gone = new Promise<number | null>((done) => { child.once('exit', (code) => { door.lost(); done(code); }); }), one = { child, door, rows, beside: () => beside, gone };
    open.push(one);
    return one;
  };
  const program = (code: string): DeskJob => ({ is: 'program', id: (lastId += 1).toString(16).padStart(32, '0'), program: code, photos: ['cup.jpg'] });
  const begin = async ({ door }: Started, job: DeskJob, pixels = PIXELS): Promise<void> => {
    // In one breath: the job waits for what is still being handed in.
    expect(await Promise.all([door.call('give', { id: job.id, name: 'cup.jpg', width: WIDTH, height: HEIGHT, pixels }), door.call('start', { job })])).toEqual([{ ok: true, value: null }, { ok: true, value: null }]);
  };
  /** Reads on from where it is, as the window does, until the job is over or `isEnough`. */
  const read = async ({ door }: Started, { id }: DeskJob, isEnough: (row: Row) => boolean = () => false): Promise<readonly Row[]> => {
    const all: Row[] = [];
    for (;;) {
      const said = await door.call('rows', { id, from: all.length, waitMs: 30_000 });
      if (!said.ok) throw new Error(said.why);
      const some = said.value.rows as unknown as readonly Row[];
      all.push(...some);
      if (said.value.isOver || some.some(isEnough)) return all;
    }
  };
  const kinds = (rows: readonly Row[]): string[] => rows.map(({ does, is, went }) => [is, does, went].filter((one) => typeof one === 'string').join(' '));
  const pythons = ({ child }: Started): number[] => { try { return execFileSync('/usr/bin/pgrep', ['-P', child.pid!.toString(), '-f', 'kernel.py'], { encoding: 'utf8' }).trim().split('\n').map(Number); } catch { return []; } };
  const isAlive = (pid: number): boolean => { try { process.kill(pid, 0); return true; } catch { return false; } };
  const until = async (isSo: () => boolean): Promise<void> => { while (!isSo()) await new Promise((done) => { setTimeout(done, 20); }); };
  /** The process of a program that says with a file that it is in its loop. */
  const inLoop = async (host: Started, jobs: string, { id }: DeskJob): Promise<number> => { await until(() => existsSync(join(home, jobs, id, 'work/begun'))); return pythons(host)[0]!; };
  const runs = (row: Row): boolean => row.is === 'step' && row.does === 'run';

  it('runs a program, tells it in order, keeps the same rows in the folder, and hands out only the files that a row named', async () => {
    const host = start('whole'), job = program(GOOD);
    expect(await host.door.ready).toEqual({ is: 'ready', lacks: null, cutOff: [] });
    await begin(host, job);
    const rows = await read(host, job), folder = join(home, 'whole', job.id);
    // Signs that code sees in such a small picture are no matter here.
    expect(kinds(rows.filter(({ is }) => is !== 'doubt'))).toEqual(['started program', 'step run', 'tool begun', 'tool done', 'view', 'view', 'step run', 'view', 'step run', 'view', 'step measure', 'try made', 'ended']);
    expect(rows.filter(runs).map(({ says, title }) => [says, title])).toEqual([['Stage 1 of 4', 'open it'], ['Stage 2 of 4', 'color it'], ['Stage 3 of 4', 'hand it over']]);
    expect(rowsOfLines(readFileSync(join(folder, 'rows.jsonl'), 'utf8'))).toEqual({ rows, unread: 0 });
    expect(host.rows.get(job.id)).toEqual(rows);
    const made = rows.find(({ is }) => is === 'try') as unknown as DeskTryRow, end = rows.at(-1) as unknown as DeskEndedRow, [result] = end.files as readonly [DeskFile];
    expect([made.engine, made.tools]).toEqual(['python', ['cutout']]);
    expect([made.files, end.end, end.note, end.tools, result.name, result.width, result.height]).toEqual([end.files, 'done', 'It is red.', ['cutout'], 'result.png', WIDTH, HEIGHT]);
    // The program saw the very pixels that were handed in.
    const cell = JSON.parse(readFileSync(join(folder, 'cells/001.json'), 'utf8')) as { readonly printed: string };
    expect(cell.printed).toContain(`(${HEIGHT.toString()}, ${WIDTH.toString()}, 4) ${PIXELS.reduce((sum, one) => sum + one, 0).toString()}\n`);
    for (const { file } of rows.filter(({ is }) => is === 'view')) { const taken = await host.door.call('take', { id: job.id, file: file as string }); expect(taken).toMatchObject({ ok: true }); }
    const taken = await host.door.call('take', { id: job.id, file: result.file });
    expect(taken.ok && 'bytes' in taken.value && Buffer.from(taken.value.bytes).equals(readFileSync(join(folder, result.file)))).toBe(true);
    for (const file of ['job.json', 'rows.jsonl', 'handed/cup.jpg']) expect(await host.door.call('take', { id: job.id, file })).toMatchObject({ ok: false, code: 'not-found' });
    expect(await host.door.call('start', { job })).toMatchObject({ ok: false, code: 'exists' });
    host.door.end();
    expect(await host.gone).toBe(0);
  });

  it('asks the real tools of the command line, which are in the bundle', async () => {
    const host = start('real', { bundle: shipped }), job = program("img = cg.open('cup.jpg')\ncut = cg.cutout(img)\nprint(tuple(cut.box))\ncg.finish(cg.recolor(img, cut, '#2040c0'), 'Blue.')");
    await begin(host, job, CUT);
    const rows = await read(host, job);
    expect(rows.filter(({ is }) => is === 'tool').map(({ tool, went }) => [tool, went])).toEqual([['cutout', 'begun'], ['cutout', 'done'], ['recolor', 'begun'], ['recolor', 'done']]);
    expect(rows.at(-1)).toMatchObject({ is: 'ended', tools: ['cutout', 'recolor'] });
    expect((JSON.parse(readFileSync(join(home, 'real', job.id, 'cells/001.json'), 'utf8')) as { readonly printed: string }).printed).toContain('(15, 10, 45, 30)\n');
  });

  it('says so when its Python is killed in the middle, ends that job, and does the next', async () => {
    const host = start('killed'), job = program(ENDLESS), next = program(GOOD);
    await begin(host, job);
    await begin(host, next);
    await read(host, job, runs);
    expect(await host.door.call('status', {})).toMatchObject({ value: { jobs: [{ id: job.id, state: 'working' }, { id: next.id, state: 'waiting', rows: 0 }] } });
    process.kill(await inLoop(host, 'killed', job), 'SIGKILL');
    expect((await read(host, job)).at(-1)).toMatchObject({ is: 'stopped', by: 'trouble', why: 'The Python ended by itself.', engine: 'python', model: null, tools: [] });
    const after = await read(host, next);
    expect([after.at(-1)!.is, after[0]!.at as number >= (host.rows.get(job.id)!.at(-1)!.at as number), pythons(host)]).toEqual(['ended', true, []]);
    expect(await host.door.call('status', {})).toMatchObject({ ok: true, value: { lacks: null, jobs: [], over: [{ id: next.id, is: 'program', rows: after.length, at: after.at(-1)!.at }, { id: job.id }] } });
  });

  it('ends the Python at once on a stop: while it starts, while it works, while a tool hangs, and while the result is measured', async () => {
    const host = start('stopped');
    for (const [code, when] of [[ENDLESS, 'is about to start'], [ENDLESS, 'starts'], [ENDLESS, 'works'], ["img = cg.open('cup.jpg')\ncg.find(img)", 'asks'], [GOOD, 'measures']] as const) {
      const job = program(code), waits = program(GOOD);
      await begin(host, job);
      await begin(host, waits);
      await read(host, job, when === 'asks' ? ({ is }) => is === 'tool' : when === 'measures' ? ({ does }) => does === 'measure' : runs);
      // Its process is there and has not said yet that it is ready: whoever started it cannot end it before that, and then runs the cell.
      if (when === 'starts') await until(() => pythons(host).length > 0);
      if (when === 'works') await inLoop(host, 'stopped', job);
      expect(await host.door.call('stop', { id: waits.id })).toMatchObject({ ok: true });
      expect(await host.door.call('stop', { id: job.id })).toMatchObject({ ok: true });
      expect(pythons(host), when).toEqual([]);
      for (const one of [job, waits]) expect((await read(host, one)).at(-1), when).toMatchObject({ is: 'stopped', by: 'person' });
    }
  });

  it('knows after a crash which jobs did not end, leaves no Python behind, and goes on with the stages that are done', async () => {
    const first = start('crash'), job = program(`# stage: open it\nimg = cg.open('cup.jpg')\n# stage: turn it\nback = img[:, ::-1].copy()\n${ENDLESS}`), waited = program(GOOD);
    await begin(first, job);
    await begin(first, waited);
    await read(first, job, (row) => runs(row) && row.stage === 2);
    const pid = await inLoop(first, 'crash', job);
    first.child.kill('SIGKILL');
    await first.gone;
    const path = join(home, 'crash', job.id, 'rows.jsonl');
    writeFileSync(path, '{"is":"step","at":17', { flag: 'a' });
    expect([isDeskJobOver(rowsOfLines(readFileSync(path, 'utf8')).rows), isAlive(pid)]).toEqual([false, true]);

    const second = start('crash'), { cutOff } = await second.door.ready;
    expect(new Set(cutOff)).toEqual(new Set([job, waited]));
    await until(() => !isAlive(pid));
    expect(await second.door.call('rows', { id: job.id, from: 0 })).toMatchObject({ value: { isOver: false, rows: [{ is: 'started' }, { does: 'run' }, { is: 'view' }, { does: 'run' }, { is: 'view' }, { does: 'run' }] } });
    expect(await second.door.call('start', { job: { ...job, program: 'other' } as DeskJob })).toMatchObject({ ok: false, code: 'exists' });
    expect(await second.door.call('start', { job })).toMatchObject({ ok: true });
    // What it echoes counts on from the rows of the first one.
    const on = (): readonly Row[] => (second.rows.get(job.id) ?? []) as unknown as readonly Row[];
    await until(() => on().some(runs));
    expect(on().flatMap(({ is, isAgain, stage }, at) => [[at, is, is === 'started' ? isAgain : stage]])).toEqual([[6, 'started', true], [7, 'step', 2]]);
    // The app goes without asking: the job is to go on the next time as well, and nothing of it is left running.
    second.child.disconnect();
    expect([await second.gone, pythons(second)]).toEqual([0, []]);
    const { rows, unread } = rowsOfLines(readFileSync(path, 'utf8'));
    expect([unread, isDeskJobOver(rows), (rows as unknown as readonly Row[]).filter(runs).map(({ stage }) => stage)]).toEqual([0, false, [0, 1, 2, 2]]);
  });

  it('answers a wish and a folder with “not yet”, and a program whose photo was never handed in with what is missing', async () => {
    const host = start('not-yet'), base = program(GOOD), { program: code } = base as Extract<DeskJob, { is: 'program' }>;
    const wish: DeskJob = { is: 'wish', id: program('').id, wish: 'White ground', photos: ['cup.jpg'], way: 'plan', mostUsd: 0.5 }, folder: DeskJob = { is: 'folder', id: program('').id, program: code, photos: ['cup.jpg'] };
    for (const job of [wish, folder]) { await begin(host, job); const rows = await read(host, job); expect([rows.length, rows[0]!.does, rows[1]!.end, rows[1]!.note]).toEqual([2, job.is, 'refused', expect.stringMatching(/^Not yet: /u)]); }
    expect(await host.door.call('start', { job: base })).toMatchObject({ ok: true });
    expect((await read(host, base)).at(-1)).toMatchObject({ is: 'stopped', by: 'trouble', why: 'Never handed in: cup.jpg.' });
    expect(await host.door.call('give', { id: base.id, name: '../out', words: new Uint8Array(3) })).toMatchObject({ ok: false, code: 'bad-request' });
    expect(await host.door.call('rows', { id: 'f'.repeat(32), from: 0 })).toMatchObject({ ok: false, code: 'not-found' });
  });

  it('has no module of the network in it, and whatever tries to connect fails and reaches nobody', async () => {
    expect(outside.filter((name) => /^(?:node:)?(?:net|tls|https?|http2|dgram|dns)/u.test(name))).toEqual([]);
    let reached = 0;
    const server = createServer((socket) => { reached += 1; socket.destroy(); });
    await new Promise<void>((done) => { server.listen(0, '127.0.0.1', done); });
    const { port } = server.address() as { readonly port: number }, probe = join(home, 'probe.mjs'), out = join(home, 'tried.json');
    // It lies in the same process, loaded before the host, and tries once the host is ready.
    writeFileSync(probe, `import net from 'node:net'; import http from 'node:http'; import tls from 'node:tls'; import dns from 'node:dns'; import dgram from 'node:dgram'; import { writeFileSync } from 'node:fs';
const ways = { fetch: () => fetch('http://127.0.0.1:${port}/'), http: () => new Promise((done, fail) => http.get('http://127.0.0.1:${port}/', done).on('error', fail)), net: () => new Promise((done, fail) => net.connect(${port}, '127.0.0.1', done).on('error', fail)), tls: () => new Promise((done, fail) => tls.connect(${port}, '127.0.0.1', done).on('error', fail)), dns: () => dns.promises.resolve4('localhost'), lookup: () => new Promise((done) => dns.lookup('localhost', done)), udp: () => new Promise((done) => dgram.createSocket('udp4').send('x', ${port}, '127.0.0.1', done)), listen: () => new Promise((done) => net.createServer().listen(0, done)) };
const told = {}; const send = process.send.bind(process);
process.send = (message, ...more) => { if (message.is !== 'ready') return send(message, ...more); void (async () => { for (const [name, way] of Object.entries(ways)) told[name] = await (async () => way())().then(() => 'THROUGH', ({ message: why }) => why); writeFileSync(${JSON.stringify(out)}, JSON.stringify(told)); send(message); })(); };`);
    try {
      await start('network', { bundle: shipped, execArgv: ['--import', probe] }).door.ready;
      const told = JSON.parse(readFileSync(out, 'utf8')) as Record<string, string>;
      expect([Object.keys(told).length, new Set(Object.values(told)), reached]).toEqual([8, new Set(['The desk host makes no connection.']), 0]);
    } finally { server.close(); }
  });

  it('does not start with a key in its environment, and throws away what else it does not need', async () => {
    const wrong = start('key', { env: { SOME_API_KEY: 'sk-nothing' } });
    await expect(wrong.door.ready).rejects.toThrow('gone');
    expect(await wrong.gone).toBe(1);
    await until(() => wrong.beside().endsWith('there is SOME_API_KEY.\n'));
    expect(wrong.beside()).not.toContain('sk-nothing');
    const probe = join(home, 'names.mjs'), out = join(home, 'names.json');
    writeFileSync(probe, `import { writeFileSync } from 'node:fs'; const send = process.send.bind(process); process.send = (message, ...more) => { if (message.is === 'ready') writeFileSync(${JSON.stringify(out)}, JSON.stringify(Object.keys(process.env))); return send(message, ...more); };`);
    await start('names', { env: { HTTPS_PROXY: 'http://somebody@127.0.0.1:9', VITEST: '1' }, execArgv: ['--import', probe] }).door.ready;
    expect((JSON.parse(readFileSync(out, 'utf8')) as string[]).filter((name) => !['HOME', 'USER', 'LOGNAME', 'TMPDIR', 'LANG', 'PATH', '__CF_USER_TEXT_ENCODING', 'GIMPSHOP_MODEL_CACHE', 'GIMPSHOP_OBJECT_MODEL_THREADS'].includes(name))).toEqual([]);
  });
});
