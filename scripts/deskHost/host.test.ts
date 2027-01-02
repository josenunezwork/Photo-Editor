/**
 * The built desk host, started as the app starts it, by a stand-in for the app's main side. Its programs run in the real Python in its lock, so it is skipped,
 * or fails, as desktop/scripts/pydesk/pyDesk.test.ts is.
 */
import { execFileSync, fork, type ChildProcess } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { onlyPicture } from '@/lib/automation/askDesk/deskDoor';

import { canTestBox, openBox } from '../../desktop/scripts/askHarness/boxPort';
import { EDGE_NETWORK_NAMES, EDGE_NETWORKS, edgeFolder } from '../../desktop/scripts/askHarness/fineEdge/edgeNetworks';
import { buildDeskHost } from '../../desktop/scripts/buildDeskHost.mjs';
import { isDeskJobOver, rowsOfLines, type AnyDeskRow, type DeskEndedRow, type DeskFile, type DeskJob, type DeskTryRow } from '../../desktop/scripts/pydesk/deskRows';
import { canTestDesk } from '../../desktop/scripts/pydesk/lockedPython';
import { deskHostDoor, deskHostEnv, type BoxKeeper, type DeskHostDoor } from './hostWire';

/** `cutout` answers at once. `find` never comes back and does not hear of a stop, as a tool that hangs; with words it starts a process long after that, or keeps the whole host busy. */
const STUBS = `export const deskTools = () => ({
  name: 'stubs', close: () => undefined,
  find: (_, { words }) => {
    if (words === 'busy') { const from = Date.now(); while (Date.now() - from < 2500); return Promise.resolve({ value: { things: [] }, masks: [] }); }
    if (words === 'late') setTimeout(() => { process.getBuiltinModule('node:child_process').spawn('/bin/sleep', ['77.7'], { stdio: 'ignore' }); }, 400);
    return new Promise(() => undefined);
  },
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
/** It speaks for the desk over the desk's own channel: a view with more behind its picture. */
const FORGED_VIEW = `import io, json, os
from PIL import Image
b = io.BytesIO(); Image.new('RGB', (40, 20)).save(b, 'JPEG'); b = b.getvalue() + b'SECRET' * 50
rest = memoryview(json.dumps({'is': 'view', 'at': [0, 0, 40, 20], 'width': 40, 'height': 20, 'scale': 1, 'bytes': [len(b)]}).encode() + b'\\n' + b)
while rest: rest = rest[os.write(4, rest):]
cg.finish(cg.open('cup.jpg'), 'Done.')`;
/** Its note takes more bytes than a row may have in the host with small limits. */
const WORDY = "cg.finish(cg.open('cup.jpg'), '\u754c' * 1900)";
interface Started { readonly child: ChildProcess; readonly door: DeskHostDoor; readonly rows: Map<string, AnyDeskRow[]>; readonly beside: () => string; readonly gone: Promise<number | null> }

describe.runIf(canTestDesk())('the built desk host', { timeout: 120_000 }, () => {
  let home = '', shipped = '', stubbed = '', small = '', outside: readonly string[] = [], lastId = 0xffff, open: Started[] = [];
  beforeAll(async () => {
    home = realpathSync(mkdtempSync(join(tmpdir(), 'desk-host-')));
    const root = resolve(import.meta.dirname, '../..');
    // Built as on a Mac that has the networks for a fine edge, as far as a quick look goes.
    vi.stubEnv('GIMPSHOP_MODEL_CACHE', join(home, 'models'));
    mkdirSync(edgeFolder(), { recursive: true });
    writeFileSync(join(edgeFolder(), 'files.json'), JSON.stringify(Object.fromEntries([['edgeNetworks', { byteLength: null }], ...EDGE_NETWORK_NAMES.map((name) => [`${name}.mlmodelc/weights/weight.bin`, { byteLength: null, sha256: EDGE_NETWORKS[name].weights.sha256 }])])));
    ({ bundle: shipped, outside } = await buildDeskHost({ root, out: join(home, 'shipped') }));
    vi.unstubAllEnvs();
    ({ bundle: stubbed } = await buildDeskHost({ root, out: join(home, 'stubbed'), tools: STUBS }));
    ({ bundle: small } = await buildDeskHost({ root, out: join(home, 'small'), tools: STUBS, limits: readFileSync(join(root, 'scripts/deskHost/jobLimits.ts'), 'utf8').replace('180_000', '4_000').replace('6000', '700').replace('row: MB', 'row: 3_000') }));
  }, 120_000);
  afterEach(async () => { for (const { child, gone } of open) { child.kill('SIGKILL'); await gone; } open = []; });
  afterAll(() => { rmSync(home, { recursive: true, force: true }); });

  const start = (jobs: string, { ask = () => Promise.reject(new Error('No model here.')), boxes, bundle = stubbed, env = {}, execArgv = [] }: { readonly ask?: Parameters<typeof deskHostDoor>[1]['ask']; readonly bundle?: string; readonly env?: Record<string, string>; readonly boxes?: BoxKeeper; readonly execArgv?: string[] } = {}): Started => {
    const child = fork(bundle, [join(home, jobs)], { serialization: 'advanced', env: { ...deskHostEnv(process.env), ...env }, execArgv, stdio: ['ignore', 'ignore', 'pipe', 'ipc'] }), rows = new Map<string, AnyDeskRow[]>();
    let beside = '';
    child.stderr!.setEncoding('utf8').on('data', (piece: string) => { beside += piece; });
    const door = deskHostDoor((message) => { child.send(message); }, { ask, ...(boxes ? { boxes } : {}), onRow: (id, row, at) => { const all = rows.get(id) ?? []; all[at] = row; rows.set(id, all); } });
    child.on('message', door.hear);
    const gone = new Promise<number | null>((done) => { child.once('exit', (code) => { door.lost(); done(code); }); }), one = { child, door, rows, beside: () => beside, gone };
    open.push(one);
    return one;
  };
  // Ids that fall, so that the order of the folders is not by chance that of the starts.
  const program = (code: string, photo = 'cup.jpg'): DeskJob => ({ is: 'program', id: (lastId -= 1).toString(16).padStart(32, '0'), program: code, photos: [photo] });
  const begin = async ({ door }: Started, job: DeskJob, pixels = PIXELS, [width, height] = [WIDTH, HEIGHT]): Promise<void> => {
    // In one breath: the job waits for what is still being handed in.
    expect(await Promise.all([door.call('give', { id: job.id, name: job.photos![0]!, width, height, pixels }), door.call('start', { job })])).toEqual([{ ok: true, value: null }, { ok: true, value: null }]);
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
  /** One that was killed stays a name without a process until whoever started it has time to look. */
  const isAlive = (pid: number): boolean => { try { return !execFileSync('/bin/ps', ['-o', 'stat=', '-p', pid.toString()], { encoding: 'utf8' }).startsWith('Z'); } catch { return false; } };
  const until = async (isSo: () => boolean): Promise<void> => { while (!isSo()) await new Promise((done) => { setTimeout(done, 20); }); };
  /** The process of a program that says with a file that it is in its loop. */
  const inLoop = async (host: Started, jobs: string, { id }: DeskJob): Promise<number> => { await until(() => existsSync(join(home, jobs, id, 'work/begun'))); return pythons(host)[0]!; };
  const runs = (row: Row): boolean => row.is === 'step' && row.does === 'run';

  it('does a wish by the ladder: Sonnet begins and looks, and Opus is asked only by its own step', async () => {
    const steps: (string | undefined)[] = [], host = start('ladder', { ask: (_, { step }) => { steps.push(step); return Promise.resolve({ text: 'I cannot.', usd: 0 }); } });
    const job: DeskJob = { is: 'wish', id: program('').id, wish: 'White ground', photos: ['cup.jpg'], way: 'plan', pays: 'plan', mostUsd: 0 };
    await begin(host, job);
    const rows = await read(host, job);
    expect(rows.at(-1)).toMatchObject({ is: 'ended', end: 'refused', files: [] });
    // No program came from Sonnet, so Opus goes on, and says so in each of its questions.
    expect([steps[0] ?? 'sonnet', steps.at(-1), rows.filter((row) => row.is === 'step').map(({ says }) => says)]).toEqual(['sonnet', 'opus', expect.arrayContaining(['Claude Sonnet is writing the program', 'That is not enough yet, so Claude Opus goes on', 'Claude Opus is writing the program'])]);
  });

  it('tells what the look found before anybody else is asked, and at the end why Opus could not go on', async () => {
    const LOST = 'The plan is used up.', FOUND = 'The rim shows blue.', code = `red = cg.open('cup.jpg').copy()\nred[..., 0] = ${RED}\ncg.finish(red, 'It is red.')`;
    const look = JSON.stringify({ answers: [{ q: 'wish', see: FOUND, grade: 'back', kind: 'other', picture: 1, at: null, stage: null }, { q: 'words', see: 'There are none.', grade: 'fine' }] });
    const host = start('found', { ask: (_, { step, to }) => (step === 'opus' ? Promise.reject(new Error(LOST)) : Promise.resolve({ text: to === 'writer' ? `\`\`\`python\n${code}\n\`\`\`` : look, usd: 0 })) });
    const job: DeskJob = { is: 'wish', id: program('').id, wish: 'Make it red', photos: ['cup.jpg'], way: 'plan', pays: 'plan', mostUsd: 0 };
    await begin(host, job);
    const rows = await read(host, job), goesOn = rows.findIndex(({ says }) => says === 'That is not enough yet, so Claude Opus goes on');
    const told = (some: readonly Row[]): unknown[] => some.flatMap(({ by, is, try: nth, went, why }) => (is === 'try' ? [[went, nth]] : is === 'doubt' ? [[by, why]] : []));
    expect([told(rows.slice(0, goesOn)), told(rows.slice(goesOn))]).toEqual([[['made', 1], ['checked', 1], ['nobody', 'Nobody could look at the result.'], ['checked', 1], ['look', FOUND]], [['kept', 1], ['look', FOUND], ['way', LOST], ['nobody', expect.stringMatching(/^Claude was asked about .* and did not answer\.$/u)]]]);
  });

  it('hands over what a wish had finished before its program stopped, as a try that nobody checked', async () => {
    const code = "img = cg.open('cup.jpg')\nmade = cg.each({'a.png': img, 'b.png': img}, lambda one: one.img)\nmissing", host = start('before', { ask: (_, { to }) => Promise.resolve({ text: to === 'writer' ? `\`\`\`python\n${code}\n\`\`\`` : 'I cannot.', usd: 0 }) });
    const job: DeskJob = { is: 'wish', id: program('').id, wish: 'Both of them', photos: ['cup.jpg'], way: 'plan', pays: 'billed', mostUsd: 0 };
    await begin(host, job);
    const rows = await read(host, job), tries = rows.filter(({ is }) => is === 'try') as unknown as readonly DeskTryRow[];
    expect([tries.map(({ files, went }) => [went, files.map(({ name }) => name)]), rows.at(-1)]).toMatchObject([[['made', ['a.png', 'b.png']]], { is: 'ended', end: 'refused', files: [] }]);
    for (const { file } of tries[0]!.files) expect(await host.door.call('take', { id: job.id, file })).toMatchObject({ ok: true });
  });

  it('tells of a wish the picture that each stage leaves, as it comes, small, and the whole one also for the screen, but for a mask, and at the end what its writer wants the person to look at', async () => {
    const stages = `# stage: open it\nimg = cg.open('cup.jpg')\n# stage: find it\nmask = img[..., 0] > 9\n# stage: see it close\nclose = img[:, :900]\n# stage: color it\nred = img.copy()\nred[..., 0] = ${RED}\nred[..., 3] = 255\n# stage: hand it over\nimport stages\nstages.LARGE = 1700\ncg.finish(red, 'It is red.', 'Red on red is hard to read.')`;
    const host = start('pictures', { ask: (_, { to }) => Promise.resolve({ text: to === 'writer' ? `\`\`\`python\n${stages}\n\`\`\`` : 'I cannot.', usd: 0 }) });
    const job: DeskJob = { is: 'wish', id: program('').id, wish: 'Make it red', photos: ['cup.jpg'], way: 'plan', pays: 'billed', mostUsd: 0 };
    await begin(host, job, new Uint8Array(1700 * 40 * 4).fill(200), [1700, 40]);
    const rows = await read(host, job), at = rows.findIndex(({ is }) => is === 'try'), told = rows.slice(0, at).filter(({ is }) => is === 'view');
    expect(told.map(({ isWhole, name, of }) => [of, name, isWhole])).toEqual([['stage', 'img', true], ['stage', 'close', undefined], ['stage', 'red', true], ['stage', 'red', true]]);
    const sizeOf = async (file: unknown): Promise<readonly number[] | null> => { const taken = await host.door.call('take', { id: job.id, file: file as string }), seen = taken.ok && 'bytes' in taken.value ? onlyPicture(taken.value.bytes) : null; return seen && [seen.width, seen.height]; };
    // The last one is the program's own doing, and too long for a screen.
    expect(await Promise.all(told.map(async ({ file, height, large, width }) => [[width, height], await sizeOf(file), large === undefined ? null : await sizeOf(large)]))).toEqual([[[480, 11], [480, 11], [1600, 38]], [[480, 21], [480, 21], null], [[480, 11], [480, 11], [1600, 38]], [[480, 11], [480, 11], null]]);
    expect([rows.filter(({ by, is }) => is === 'doubt' && by === 'writer').map(({ why }) => why), (rows.at(-1) as unknown as DeskEndedRow).note]).toEqual([['Red on red is hard to read.'], 'It is red.']);
  });

  it('runs a program, tells it in order, keeps the same rows in the folder, and hands out only the files that a row named', async () => {
    const host = start('whole'), job = program(GOOD);
    expect(await host.door.ready).toEqual({ is: 'ready', lacks: null, cutOff: [] });
    await begin(host, job);
    const rows = await read(host, job), folder = join(home, 'whole', job.id);
    // Signs that code sees in such a small picture are no matter here.
    // Every process it started is in the rows, and before anything else that it did.
    const at = rows.findIndex(({ is }) => is === 'process');
    expect([at, rows[at], rows.filter(({ is, went }) => is === 'process' && went === 'begun').length]).toMatchObject([2, { pid: expect.any(Number) as number, since: expect.any(Number) as number, went: 'begun' }, 2]);
    expect(kinds(rows.filter(({ is }) => is !== 'doubt' && is !== 'process'))).toEqual(['started program', 'step run', 'tool begun', 'tool done', 'view', 'view', 'step run', 'view', 'step run', 'view', 'step measure', 'try made', 'ended']);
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
    // A view of the program's own making goes out as its picture alone.
    const own = program(FORGED_VIEW);
    await begin(host, own);
    const view = (await read(host, own)).find(({ is }) => is === 'view')!, kept = readFileSync(join(home, 'whole', own.id, view.file as string)), out = await host.door.call('take', { id: own.id, file: view.file as string });
    expect([kept.includes('SECRET'), out.ok && 'bytes' in out.value && !Buffer.from(out.value.bytes).includes('SECRET') && out.value.bytes.length > 300]).toEqual([true, true]);
    for (const file of ['job.json', 'rows.jsonl', 'handed/cup.jpg']) expect(await host.door.call('take', { id: job.id, file })).toMatchObject({ ok: false, code: 'not-found' });
    // Nor is a folder that somebody else linked there: nothing is laid into it, and nothing taken out.
    const away = join(home, 'away'), linked = program(GOOD);
    mkdirSync(away);
    mkdirSync(join(home, 'whole', linked.id));
    symlinkSync(away, join(home, 'whole', linked.id, 'handed'));
    expect(await host.door.call('give', { id: linked.id, name: 'cup.jpg', width: WIDTH, height: HEIGHT, pixels: PIXELS })).toMatchObject({ ok: false });
    expect(readdirSync(away)).toEqual([]);
    // A link that came into the place of such a file is not followed.
    const { file: shown } = rows.find(({ is }) => is === 'view') as { readonly file: string };
    rmSync(join(folder, shown));
    symlinkSync(join(folder, 'job.json'), join(folder, shown));
    expect(await host.door.call('take', { id: job.id, file: shown })).toMatchObject({ ok: false, code: 'not-found' });
    expect(await host.door.call('start', { job })).toMatchObject({ ok: false, code: 'exists' });
    host.door.end();
    expect(await host.gone).toBe(0);
  });

  it('says nothing in the name of its tools of what lies on the Mac that built it', () => { expect(readFileSync(shipped, 'utf8')).toMatch(/"desk tools [0-9a-f]{16}"/u); });

  it('names no command that brings a model, for nobody runs one in the app', async () => {
    expect(readFileSync(shipped, 'utf8')).not.toContain('npm run desk:models');
    const host = start('bare', { bundle: shipped, env: { GIMPSHOP_MODEL_CACHE: join(home, 'none') } }), job = program("import numpy as np\nimg = cg.open('cup.jpg')\ncut = cg.cutout(img, mask=np.tile(np.clip(1.5 - 2 * np.abs(np.linspace(-1, 1, 60)), 0, 1), (40, 1)))\ncg.finish(cut, 'Cut out.')");
    await begin(host, job);
    await read(host, job);
    const { printed } = JSON.parse(readFileSync(join(home, 'bare', job.id, 'cells/001.json'), 'utf8')) as { readonly printed: string };
    expect([printed.includes('.soft has a finer rim'), printed.includes('npm run')]).toEqual([true, false]);
  });

  it('asks the real tools of the command line, which are in the bundle', async () => {
    const host = start('real', { bundle: shipped }), job = program("img = cg.open('cup.jpg')\ncut = cg.cutout(img)\nprint(tuple(cut.box))\ncg.finish(cg.recolor(img, cut, '#2040c0'), 'Blue.')");
    await begin(host, job, CUT);
    const rows = await read(host, job);
    expect(rows.filter(({ is }) => is === 'tool').map(({ says, went }) => [says, went])).toEqual(['Cutting it out', 'Finishing its edge', 'Changing a color'].flatMap((says) => [[says, 'begun'], [says, 'done']]));
    expect(rows.at(-1)).toMatchObject({ is: 'ended', tools: ['cutout', 'edge', 'recolor'] });
    expect((JSON.parse(readFileSync(join(home, 'real', job.id, 'cells/001.json'), 'utf8')) as { readonly printed: string }).printed).toContain('(15, 10, 45, 30)\n');
    // Each kind is written anew by what lies beside the bundle, and as small as a file for the web is: packed step by step, which nothing else here does.
    const kinds = program("img = cg.open('cup.jpg')[..., :3]\nfor name in ('a.jpg', 'a.webp', 'a.png', 'a.tif'): cg.save(img, name)\ncg.finish(['a.jpg', 'a.webp', 'a.png', 'a.tif'])");
    await begin(host, kinds);
    const all = await read(host, kinds), files = all.at(-1)!.files as readonly { readonly file: string; readonly name: string }[], jpeg = readFileSync(join(home, 'real', kinds.id, files[0]!.file));
    expect([files.map(({ name }) => name), all.filter(({ why }) => String(why).startsWith('Not handed over')), jpeg.includes(Buffer.from([0xff, 0xc2]))]).toEqual([['a.jpg', 'a.webp', 'a.png', 'a.tif'], [], true]);
  });

  it('fills a place without the larger fill, which never runs in there, and names no command that could not bring it', async () => {
    const host = start('fill', { bundle: shipped }), job = program("boards = np.full((160, 220, 4), 255, np.uint8)\nboards[..., :3] = 120 + 60 * (np.arange(160)[:, None, None] // 10 % 2)\nmask = np.zeros((160, 220))\nmask[60:100, 90:130] = 1\ncg.clear(boards, mask)\ncg.finish(cg.open('cup.jpg'), 'Looked at.')");
    await begin(host, job);
    await read(host, job);
    const { printed } = JSON.parse(readFileSync(join(home, 'fill', job.id, 'cells/001.json'), 'utf8')) as { readonly printed: string };
    expect(printed).toContain('cg.clear: The ground there is not even');
    expect(printed).not.toContain('npm run');
  });

  it('runs the newest abilities (parts, take, repairs) inside the shipped host and returns layered PSD results', async () => {
    const host = start('newest', { bundle: shipped });
    const job = program([
      "img = cg.open('cup.jpg')",
      "parts = cg.parts(img, [('thing', (15, 10, 45, 30)), 'the rest'], fill='none')",
      "parts.doc.save('parts.psd')",
      "kit = cg.layered('parts.psd')",
      "taken = kit.take('thing')",
      'plain = np.full((120, 160, 4), (210, 200, 190, 255), np.uint8)',
      "framed = cg.frame(plain, 4, '#202020', mat=2, mat_color='#1060b0')",
      'bar = plain.copy()',
      'bar[52:64, 40:100, :3] = (30, 30, 30)',
      'spot = np.zeros((120, 160), np.float32); spot[50:66, 38:85] = 1',
      'cleared = cg.clear(bar, spot, shadow=False)',
      'fixed = cg.clear(bar, cleared.wider, shadow=False) if cleared.wider is not None else cleared',
      'page = cg.doc(framed.shape[1], framed.shape[0])',
      "page.add(framed, 'Framed')",
      "page.add(taken, 'Taken', at=(6, 6))",
      "page.save('result.psd')",
      'from psd_tools import PSDImage',
      "names = [layer.name for layer in PSDImage.open('result.psd')]",
      "print('NEWEST', len(parts), names, framed.ok, framed.shape, cleared.wider is not None, fixed.ok)",
      "cg.finish('result.psd', 'Parts, take and repairs in layers.')",
    ].join('\n'));
    await begin(host, job, CUT);
    const rows = await read(host, job);
    const end = rows.at(-1) as unknown as DeskEndedRow;
    expect(end.is).toBe('ended');
    expect(end.files.map(({ name }) => name)).toContain('result.psd');
    const { printed } = JSON.parse(readFileSync(join(home, 'newest', job.id, 'cells/001.json'), 'utf8')) as { readonly printed: string };
    expect(printed).toContain("NEWEST 2 ['Framed', 'Taken'] True (132, 172, 4) True True");
  });

  it.runIf(canTestBox())('sets words in a box of whoever started it, and they stay text in a layered file', async () => {
    const made = new Map<number, Awaited<ReturnType<typeof openBox>>>(), boxes: BoxKeeper = {
      run: async (box, does, frame) => { const one = made.get(box) ?? await openBox(); made.set(box, one); return one.port[does](frame); },
      over: (box, isOver) => { const one = made.get(box); one?.port.end(); if (isOver) { one?.close(); made.delete(box); } }, allOver: () => { for (const one of made.values()) one.close(); made.clear(); },
    };
    const host = start('words', { bundle: shipped, boxes });
    const job = program("words = cg.text('SALE 20%', 60, '#c02020', font='Georgia', bold=True)\npage = cg.doc(600, 200)\npage.add(words, 'Title', at=(40, 50))\npage.save('page.psd')\nfrom psd_tools import PSDImage\none = PSDImage.open('page.psd')[0]\nprint(one.kind, one.text, one.left, one.top)\ncg.finish('page.psd', 'A page.')");
    await begin(host, job);
    const rows = await read(host, job);
    expect([rows.at(-1), rows.filter(({ is }) => is === 'try').flatMap(({ files }) => (files as readonly { readonly name: string }[]).map(({ name }) => name))]).toMatchObject([{ is: 'ended', end: expect.stringMatching(/^(?:done|in doubt)$/u) as string, tools: expect.arrayContaining(['text']) as unknown }, expect.arrayContaining(['page.psd'])]);
    expect((JSON.parse(readFileSync(join(home, 'words', job.id, 'cells/001.json'), 'utf8')) as { readonly printed: string }).printed).toContain('type SALE 20% 40 50');
    // The job closes its box, for the next one may be days away.
    expect(made.size).toBe(0);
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
      // The bare word, without the door, which ends them from outside as well.
      const stop = ({ id }: DeskJob): Promise<unknown> => new Promise((done) => {
        const n = Number.parseInt(id, 16) + 1e6, hear = (message: unknown): void => { const { is, n: of, reply } = message as { readonly is: string; readonly n?: number; readonly reply?: unknown }; if (is === 'reply' && of === n) { host.child.off('message', hear); done(reply); } };
        host.child.on('message', hear);
        host.child.send({ is: 'call', n, call: 'stop', given: { id } });
      });
      expect(await stop(waits)).toMatchObject({ ok: true });
      expect(await stop(job)).toMatchObject({ ok: true });
      expect(pythons(host), when).toEqual([]);
      for (const one of [job, waits]) expect((await read(host, one)).at(-1), when).toMatchObject({ is: 'stopped', by: 'person' });
    }
  });

  it('is stopped from outside while the host is busy, and ends what a tool starts after the stop', async () => {
    const host = start('busy'), busy = program("cg.find(cg.open('cup.jpg'), 'busy')\nwhile True: pass"), late = program("cg.find(cg.open('cup.jpg'), 'late')");
    await begin(host, busy);
    await until(() => (host.rows.get(busy.id) ?? []).some((row) => row.is === 'tool'));
    const [pid] = pythons(host) as [number], answers: string[] = [];
    const stopped = host.door.call('stop', { id: busy.id }).then((reply) => { answers.push('the host'); return reply; });
    await until(() => !isAlive(pid));
    answers.push('the Python is gone');
    expect(await stopped).toMatchObject({ ok: true });
    expect(answers).toEqual(['the Python is gone', 'the host']);
    expect((await read(host, busy)).at(-1)).toMatchObject({ is: 'stopped', by: 'person' });
    await begin(host, late);
    await read(host, late, ({ is }) => is === 'tool');
    await host.door.call('stop', { id: late.id });
    await new Promise((done) => { setTimeout(done, 800); });
    expect(execFileSync('/bin/ps', ['-axo', 'ppid=,command='], { encoding: 'utf8' }).split('\n').filter((line) => line.trim().startsWith(`${host.child.pid!.toString()} `))).toEqual([]);
    // The same where the app goes: its Python does not wait for the tool either, and the job is broken off.
    const left = program("cg.find(cg.open('cup.jpg'), 'busy')\nwhile True: pass");
    await begin(host, left);
    await until(() => (host.rows.get(left.id) ?? []).some((row) => row.is === 'tool'));
    const [other] = pythons(host) as [number];
    host.door.end();
    await until(() => !isAlive(other));
    expect(host.child.exitCode).toBe(null);
    expect(await host.gone).toBe(0);
    expect((await start('busy').door.ready).cutOff).toEqual([left]);
  });

  it('holds a result against its photo whatever the photo is called', async () => {
    // The folder is called otherwise on the disk, which takes both for one.
    mkdirSync(join(home, 'Names'));
    const host = start('names'), ends: unknown[] = [];
    for (const name of ['cup.JPG', 'IMG_1.HEIC', 'cup']) {
      const job = program(`cg.finish(cg.open('${name}'), 'As it was.')`, name);
      await begin(host, job);
      const rows = await read(host, job);
      ends.push([rows.at(-1)!.end, rows.filter(({ is, weight }) => is === 'doubt' && weight === 2).length]);
    }
    // Nothing in it changed, and code says so.
    expect(ends).toEqual([['in doubt', 1], ['in doubt', 1], ['in doubt', 1]]);
  });

  it('ends a job in every way with a last row that the next host reads, and only what the host itself left goes on', async () => {
    const all: { readonly way: string; readonly job: DeskJob; readonly last: object; readonly isMade?: true }[] = [], goOn: DeskJob[] = [], person = { is: 'stopped', by: 'person' }, trouble = { is: 'stopped', by: 'trouble' };
    const one = start('ways', { bundle: small });
    const ended = async (way: string, job: DeskJob, last: object, act: () => Promise<unknown> = () => Promise.resolve(), isMade?: true): Promise<void> => { await begin(one, job); await act(); await read(one, job); all.push({ way, job, last, ...(isMade ? { isMade } : {}) }); };
    await ended('done', program(GOOD), { is: 'ended', end: 'done' }, undefined, true);
    await ended('prints a gigabyte', program("for _ in range(1000): print('x' * 1_000_000)\ncg.finish(cg.open('cup.jpg'))"), { is: 'ended' }, undefined, true);
    await ended('nothing handed over', program('a = 1'), { is: 'ended', end: 'refused' });
    await ended('it asks', program("cg.ask('Which?')"), { is: 'ended', end: 'refused' });
    await ended('a fault', program('missing'), { ...trouble, why: expect.stringContaining('NameError') as string });
    await ended('time', program('while True: pass'), { is: 'stopped', by: 'limit', why: expect.stringContaining('seconds') as string });
    await ended('memory', program('much = np.ones(2 ** 30, np.uint8)\nwhile True: pass'), { is: 'stopped', by: 'limit', why: expect.stringContaining('MB of memory') as string });
    await ended('told too much', program(WORDY), { is: 'stopped', by: 'limit', why: expect.stringContaining('told more') as string });
    const killed = program(ENDLESS), stopped = program(ENDLESS), measured = program(GOOD), full = program(ENDLESS);
    await ended('its Python killed', killed, trouble, async () => { process.kill(await inLoop(one, 'ways', killed), 'SIGKILL'); });
    await ended('Stop', stopped, person, async () => { await inLoop(one, 'ways', stopped); expect(await one.door.call('stop', { id: stopped.id })).toMatchObject({ ok: true }); });
    const unmeasured = program(GOOD), shut = program(ENDLESS);
    await ended('its measurer killed', unmeasured, { is: 'ended', end: 'in doubt' }, async () => {
      const begun = (): readonly Row[] => ((one.rows.get(unmeasured.id) ?? []) as unknown as readonly Row[]).filter(({ is, went }) => is === 'process' && went === 'begun');
      await until(() => begun().length === 2);
      process.kill(begun()[1]!.pid as number, 'SIGKILL');
      expect((await read(one, unmeasured)).filter(({ is }) => is === 'doubt').map(({ why }) => why)).toContainEqual(expect.stringMatching(/^result\.png was not measured: /u));
    }, true);
    await ended('in a folder that takes no change', shut, person, async () => { await inLoop(one, 'ways', shut); chmodSync(join(home, 'ways', shut.id), 0o555); await one.door.call('stop', { id: shut.id }); chmodSync(join(home, 'ways', shut.id), 0o755); });
    // What it had made is there and is told, though nobody measured it.
    await ended('Stop while it is measured', measured, person, async () => { await read(one, measured, ({ does }) => does === 'measure'); await one.door.call('stop', { id: measured.id }); }, true);
    // Written anew, and never the program's own bytes.
    expect((await read(one, measured)).find(({ is }) => is === 'try')!.files).toMatchObject([{ file: 'tries/try-1/result.png' }]);
    const halved = program("open('bad.png', 'w').write('none')\ncg.finish([cg.open('cup.jpg'), 'bad.png'])");
    await ended('Stop while it is measured, with one that stayed behind', halved, person, async () => { await read(one, halved, ({ does }) => does === 'measure'); await one.door.call('stop', { id: halved.id }); }, true);
    expect((await read(one, halved)).find(({ is }) => is === 'try')!.why).toMatch(/Not handed over: bad\.png \(/u);
    const lost = program("open('bad.png', 'w').write('none')\ncg.save(cg.open('cup.jpg'), 'good.png')\ncg.finish(['bad.png', 'good.png'])");
    await ended('a result that cannot be opened', lost, { is: 'ended', end: 'in doubt' }, undefined, true);
    expect((await read(one, lost)).filter(({ is }) => is === 'doubt').map(({ why }) => why)).toContainEqual(expect.stringMatching(/^Not handed over: bad\.png \(/u));
    // No row can be written any more, as on a full disk.
    await ended('no room for its last row', full, { is: 'stopped' }, async () => { await inLoop(one, 'ways', full); chmodSync(join(home, 'ways', full.id, 'rows.jsonl'), 0o444); expect(await one.door.call('stop', { id: full.id })).toMatchObject({ ok: true }); });
    const [now, waits, left] = [program(ENDLESS), program(GOOD), program(GOOD)];
    for (const job of [now, waits, left]) await begin(one, job);
    await inLoop(one, 'ways', now);
    void one.door.call('stop', { id: now.id });
    void one.door.call('stop', { id: waits.id });
    one.door.end();
    expect(await one.gone).toBe(0);
    all.push({ way: 'Stop, and the end of the host in the same moment', job: now, last: person }, { way: 'the same for one that waits', job: waits, last: person });
    goOn.push(left);

    const two = start('ways', { bundle: small }), [ending, crashing] = [program(ENDLESS), program(ENDLESS)];
    expect((await two.door.ready).cutOff).toEqual(goOn);
    await begin(two, ending);
    await inLoop(two, 'ways', ending);
    two.door.end();
    await two.gone;
    const three = start('ways', { bundle: small });
    await begin(three, crashing);
    await inLoop(three, 'ways', crashing);
    three.child.kill('SIGKILL');
    await three.gone;
    const last = start('ways', { bundle: small });
    expect((await last.door.ready).cutOff).toEqual([left, ending, crashing]);
    expect(await last.door.call('stop', { id: crashing.id })).toMatchObject({ ok: true });
    all.push({ way: 'Stop of one that was cut off', job: crashing, last: person });
    for (const { isMade, job, last: row, way } of all) {
      const rows = await read(last, job);
      expect([way, rows.at(-1)], way).toMatchObject([way, row]);
      const [made] = rows.flatMap(({ files, is }) => (is === 'try' ? files as readonly DeskFile[] : []));
      expect([way, made !== undefined && (await last.door.call('take', { id: job.id, file: made.file })).ok]).toEqual([way, isMade === true]);
    }
    last.door.end();
    await last.gone;
    expect((await start('ways', { bundle: small }).door.ready).cutOff).toEqual([left, ending]);
  });

  it('is the only one in its folder while it lives, and answers a message that it does not know', async () => {
    const host = start('alone'), heard: unknown[] = [], job = program(GOOD);
    await host.door.ready;
    host.child.on('message', (message) => { heard.push(message); });
    for (const message of [{ is: 'of-a-later-version', n: 77 }, 'what', { is: 'call', n: 78, call: 'toString', given: {} }]) host.child.send(message);
    await until(() => heard.length === 3);
    expect(heard).toMatchObject([{ is: 'reply', n: 77, reply: { ok: false, code: 'bad-request' } }, { is: 'reply', n: -1, reply: { ok: false } }, { is: 'reply', n: 78, reply: { ok: false, code: 'bad-request' } }]);
    const other = start('alone');
    await expect(other.door.ready).rejects.toThrow('gone');
    expect(await other.gone).toBe(1);
    await begin(host, job);
    expect((await read(host, job)).at(-1)).toMatchObject({ is: 'ended' });
  });

  it('knows after a crash which jobs did not end, leaves no Python behind, and goes on with the stages that are done', async () => {
    // It switched off what ends the Python by itself once its host is gone.
    const first = start('crash'), job = program(`# stage: open it\nimport os\nos._exit = lambda _: None\nimg = cg.open('cup.jpg')\n# stage: turn it\nback = img[:, ::-1].copy()\n${ENDLESS}`), waited = program(GOOD);
    await begin(first, job);
    await begin(first, waited);
    await read(first, job, (row) => runs(row) && row.stage === 2);
    const pid = await inLoop(first, 'crash', job);
    first.child.kill('SIGKILL');
    await first.gone;
    const path = join(home, 'crash', job.id, 'rows.jsonl');
    writeFileSync(path, '{"is":"step","at":17', { flag: 'a' });
    expect(isDeskJobOver(rowsOfLines(readFileSync(path, 'utf8')).rows)).toBe(false);

    const second = start('crash'), { cutOff } = await second.door.ready;
    expect(cutOff).toEqual([job, waited]);
    await until(() => !isAlive(pid));
    expect(await second.door.call('rows', { id: job.id, from: 0 })).toMatchObject({ value: { isOver: false, rows: [{ is: 'started' }, { does: 'run' }, { is: 'process', pid }, { is: 'view' }, { does: 'run' }, { is: 'view' }, { does: 'run' }] } });
    expect(await second.door.call('start', { job: { ...job, program: 'other' } as DeskJob })).toMatchObject({ ok: false, code: 'exists' });
    expect(await second.door.call('start', { job })).toMatchObject({ ok: true });
    // What it echoes counts on from the rows of the first one.
    const on = (): readonly Row[] => (second.rows.get(job.id) ?? []) as unknown as readonly Row[];
    await until(() => on().some(runs));
    expect(on().flatMap(({ is, isAgain, stage }, at) => (is === 'process' ? [] : [[at, is, is === 'started' ? isAgain : stage]]))).toEqual([[7, 'started', true], [8, 'step', 2]]);
    // The app goes without asking: the job is to go on the next time as well, and nothing of it is left running.
    second.child.disconnect();
    expect([await second.gone, pythons(second)]).toEqual([0, []]);
    const { rows, unread } = rowsOfLines(readFileSync(path, 'utf8'));
    expect([unread, isDeskJobOver(rows), (rows as unknown as readonly Row[]).filter(runs).map(({ stage }) => stage)]).toEqual([0, false, [0, 1, 2, 2]]);
  });

  it('answers a folder with “not yet”, and a program whose photo was never handed in with what is missing', async () => {
    const host = start('not-yet'), base = program(GOOD), { program: code } = base as Extract<DeskJob, { is: 'program' }>;
    const folder: DeskJob = { is: 'folder', id: program('').id, program: code, photos: ['cup.jpg'] };
    await begin(host, folder);
    const rows = await read(host, folder);
    expect([rows.length, rows[0]!.does, rows[1]!.end, rows[1]!.note]).toEqual([2, 'folder', 'refused', expect.stringMatching(/^Not yet: /u)]);
    expect(await host.door.call('start', { job: base })).toEqual({ ok: false, code: 'not-found', why: 'Never handed in: cup.jpg.' });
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
