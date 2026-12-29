import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { parseBatchArgs } from '../marketplaceBatch/args';
import { marketplacePhotoWorker, runMarketplaceBatch, type MarketplaceWork } from '../marketplaceBatch/pipeline';
import { runStatus } from '../run/live';
import { main as runRead, runText } from '../run/readCli';
import { replaceOutput } from '../run/replaced';
import { BatchRun, withContinuedBatch } from './batchContinue';
import { batchArtifact, batchLock } from './batchJournal';
import { PersistentPhotoWorker } from './batchSupervisor';
import { emptyTally, repeatMayHelp, tallyFinished } from './batchTally';
import { fixCatalogue, reportCatalogue, worker } from './consistencyIO';

const names = ['a.png', 'b.png', 'c.png'];
let root = '', input = '';
let asked: string[] = [];
/** The run dies, as on a full disk, when it reaches this photo: nothing after it is written, no report included. */
let dieAt: string | null = null;
/** Ctrl+C is pressed while this photo is being made. */
let stopAt: string | null = null;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'batch-continue-'));
  input = join(root, 'input');
  await mkdir(input);
  for (const [index, name] of names.entries()) {
    const data = new Uint8Array(240 * 240 * 4).fill(255);
    for (let y = 40; y < 200; y++) for (let x = 70; x < 170; x++) data.set([40 + index * 30, 50, 75, 255], (y * 240 + x) * 4);
    await writeFile(join(input, name), encodeRgba8Png({ width: 240, height: 240, data }));
  }
  asked = [];
  dieAt = stopAt = null;
  const marketplace = marketplacePhotoWorker();
  vi.spyOn(PersistentPhotoWorker.prototype, 'request').mockImplementation(async (work: unknown) => {
    const name = 'file' in (work as object) ? (work as MarketplaceWork).file : basename((work as { source: string }).source);
    if (name === dieAt) throw Object.assign(new Error('disk full'), { code: 'ENOSPC' });
    if (name === stopAt) process.emit('SIGINT', 'SIGINT');
    asked.push(name);
    return name === (work as Partial<MarketplaceWork>).file ? marketplace.request(work as MarketplaceWork) : worker(work as Parameters<typeof worker>[0]);
  });
});
afterEach(async () => {
  vi.restoreAllMocks();
  await rm(root, { recursive: true, force: true });
});

const images = async (folder: string) => Promise.all((await readdir(folder)).sort().map(async name => [name, await readFile(join(folder, name))] as const));

it('catalogue:consistency and catalogue:fix continue without a flag and refuse a different target', async () => {
  const measured = join(root, 'measured'), fixed = join(root, 'fixed'), policy = { width: 200, height: 200, margin: 0.1 };
  const measure = (out: string, target = policy) => reportCatalogue(input, out, target, 'product-groups', false, false, undefined, undefined, 1);
  const fix = (out: string, from = measured) => fixCatalogue(join(from, 'report.json'), out, false, 1);
  await measure(join(root, 'clean'));
  await fix(join(root, 'clean-fixed'), join(root, 'clean'));

  for (const step of [() => measure(measured), () => fix(fixed)]) {
    dieAt = 'b.png';
    await expect(step()).rejects.toThrow('disk full');
    dieAt = null; asked = [];
    await step();
    expect(asked).toEqual(['b.png', 'c.png']);
    asked = [];
    await step();
    expect(asked).toEqual([]);
  }
  expect(await readFile(join(measured, 'report.json'))).toEqual(await readFile(join(root, 'clean/report.json')));
  expect(await images(join(fixed, 'images'))).toEqual(await images(join(root, 'clean-fixed/images')));
  expect(await readFile(join(fixed, 'manifest.json'))).toEqual(await readFile(join(root, 'clean-fixed/manifest.json')));

  await expect(measure(measured, { ...policy, margin: 0.2 })).rejects.toThrow('--margin was 0.1, now 0.2');
  await measure(join(root, 'other'), { ...policy, margin: 0.2 });
  await expect(fix(fixed, join(root, 'other'))).rejects.toThrow("the report's margin was 0.1, now 0.2");
}, 120_000);

/** What `run:read --json` says about a folder, without the photos. */
async function told(out: string, ...more: string[]) {
  const lines: string[] = [], said = vi.spyOn(process.stdout, 'write').mockImplementation(line => { lines.push(String(line)); return true; });
  try { return { code: await runRead([out, '--json', ...more]), ...JSON.parse(lines.join('')) as Record<string, unknown> }; }
  finally { said.mockRestore(); }
}

it('finishes the photo in hand at Ctrl+C, says how far it got, gives the folder back and makes only the rest next time', async () => {
  const policy = { width: 200, height: 200, margin: 0.1 }, out = join(root, 'out');
  const measure = (folder: string) => reportCatalogue(input, folder, policy, 'product-groups', false, false, undefined, undefined, 1);
  await measure(join(root, 'clean'));
  const listeners = process.listenerCount('SIGINT');
  asked = [];
  stopAt = 'b.png';
  await expect(measure(out)).rejects.toThrow('Stopped by you');
  expect(asked).toEqual(['a.png', 'b.png']);
  expect(await told(out)).toMatchObject({ code: 0, state: 'stopped-by-you', process: null, done: 2, doneEarlier: 0, left: 1, total: 3 });
  expect([await readdir(join(out, '.batch-locks')), process.listenerCount('SIGINT')]).toEqual([[], listeners]);

  stopAt = null; asked = [];
  await measure(out);
  expect(asked).toEqual(['c.png']);
  expect(await told(out)).toMatchObject({ code: 0, state: 'finished', done: 3, total: 3 });
  expect(await readFile(join(out, 'report.json'))).toEqual(await readFile(join(root, 'clean/report.json')));

  // Ctrl+C as the finished run is started once more, with a photo added: the three are not left to do, although this run saw none of them.
  await writeFile(join(input, 'd.png'), await readFile(join(input, 'a.png')));
  const said: string[] = [];
  asked = [];
  await expect(reportCatalogue(input, out, policy, 'product-groups', false, false, undefined, undefined, 1, undefined, {
    log: line => { said.push(line); if (line.startsWith('Continuing')) process.emit('SIGINT', 'SIGINT'); },
  })).rejects.toThrow('Stopped by you');
  expect(asked).toEqual([]);
  expect(await told(out)).toMatchObject({ state: 'stopped-by-you', done: 0, doneEarlier: 3, left: 1, total: 4 });
  expect(said.at(-1)).toMatch(/not checked in this one: 3\n {2}Left for the next run: 1$/u);
}, 60_000);

it('never says to leave out --fresh while the folder holds photos that it was to make again', async () => {
  const out = join(root, 'out');
  const measure = (fresh: boolean) => reportCatalogue(input, out, { width: 200, height: 200, margin: 0.1 }, 'product-groups', false, false, undefined, undefined, 1, undefined, { fresh });
  stopAt = 'b.png';
  await expect(measure(true)).rejects.toThrow('Run it again without --fresh to go on.');
  stopAt = null; asked = [];
  await measure(false);
  expect(asked).toEqual(['c.png']);

  stopAt = 'b.png';
  await expect(measure(true)).rejects.toThrow('Run the same command again to make every photo again.');
  expect(await told(out)).toMatchObject({ state: 'stopped-by-you', goOn: 'Run the same command again to make every photo again.' });
  // Without the option the photo that was not made again passes for one that was.
  stopAt = null; asked = [];
  await measure(false);
  expect(asked).toEqual([]);
}, 60_000);

it('tells a live run from one that was killed, and waits only for the live one', async () => {
  const out = join(root, 'out'), locks = join(out, '.batch-locks');
  dieAt = 'c.png';
  await expect(reportCatalogue(input, out, { width: 200, height: 200, margin: 0.1 }, 'product-groups', false, false, undefined, undefined, 1)).rejects.toThrow('disk full');
  expect(await told(out)).toMatchObject({ code: 0, state: 'did-not-finish', problem: 'disk full' });
  // What a run leaves when it is killed: a record that says running, how far it was, and its claim on the folder.
  const run = JSON.parse(await readFile(join(out, 'run-v1/run.json'), 'utf8')) as Record<string, unknown>;
  await writeFile(join(out, 'run-v1/run.json'), JSON.stringify({ ...run, state: 'running', problem: undefined, finishedAt: null, exit: null }));
  const now = { startedAt: new Date().toISOString(), done: 2, doneEarlier: 0, left: 1, total: 3, stopAsked: false, problem: null };
  const claimed = async (pid: number) => {
    await rm(locks, { recursive: true });
    await mkdir(locks);
    await writeFile(join(locks, `${pid}-00000000-0000-4000-8000-000000000000`), '');
    await writeFile(join(out, 'run-v1/now.json'), JSON.stringify({ ...now, process: pid }));
  };
  await claimed(process.pid);
  expect(await told(out)).toMatchObject({ code: 0, state: 'running', process: process.pid, done: 2, total: 3 });
  expect(await told(out, '--wait', '--timeout', '0')).toMatchObject({ code: 124, state: 'running' });
  // No process has a number this high.
  await claimed(99_999_999);
  expect(await told(out, '--wait')).toMatchObject({ code: 0, state: 'died', process: null, done: 2, total: 3 });
  // `catalogue:release` takes a folder and does not say how far it is: neither what an earlier run left nor a zero is the answer.
  await writeFile(join(locks, `${process.pid}-00000000-0000-4000-8000-000000000000`), '');
  expect(await told(out)).toMatchObject({ state: 'running', process: process.pid, done: null, doneEarlier: null, left: null, total: null });
  await rm(join(out, 'run-v1'), { recursive: true });
  expect(await told(out)).toMatchObject({ code: 0, state: 'running', done: null, run: null });
  expect(runText(null, runStatus(null, [7]))).toBe('running (process 7). How many photos are done is not known\n');
});

it('counts a held photo as held, not as one to look at, and offers a repeat only where it can help', () => {
  const run = new BatchRun(false), photo = (name: string) => ({ photo: name, stage: '', action: '', reasons: [], severity: [] });
  for (const name of names) run.record(name, { reused: name === 'c.png', retries: 0, failed: null });
  run.judge([{ ...photo('a.png'), status: 'review' }, { ...photo('b.png'), status: 'review' }, { ...photo('c.png'), status: 'abstained' }]);
  expect(run.tally(new Map([['a.png', 'look'], ['b.png', 'held'], ['c.png', 'held']])))
    .toMatchObject({ done: 2, needReview: 1, held: 1, alreadyDone: 1, alreadyDoneNeedReview: 0, alreadyDoneHeld: 1 });
  // `catalogue:prepare` saves its count and does not count held photos apart: a zero there would be read as "none held".
  const saved = emptyTally();
  tallyFinished(saved, 'a.png', 0, true);
  expect(JSON.parse(JSON.stringify(saved))).toEqual({ done: 1, needReview: 1, retriedAndDone: [], failed: [], alreadyDone: 0, alreadyDoneNeedReview: 0 });
  expect(['Worker lost on all 3 tries (crash)', 'Error: too-large: the PNG is over 64 megapixels', 'outcome-unknown', 'words nobody knows'].map(repeatMayHelp))
    .toEqual([true, false, false, true]);
});

it('takes over the lock of a killed run whose process number another program now has', async () => {
  const locks = join(root, '.batch-locks'), left = join(locks, `${process.pid}-00000000-0000-4000-8000-000000000000`);
  await mkdir(locks);
  await writeFile(left, '');
  await expect(batchLock(root)).rejects.toThrow('locked by another run');
  const beforeThisProcess = new Date(Date.now() - process.uptime() * 1000 - 3_600_000);
  await utimes(left, beforeThisProcess, beforeThisProcess);
  await (await batchLock(root))();
  expect(await readdir(locks)).toEqual([]);
});

it('leaves a folder of somebody else exactly as it was', async () => {
  const out = join(root, 'mine');
  await mkdir(out);
  await writeFile(join(out, 'report.json'), 'my own');
  await expect(runMarketplaceBatch(parseBatchArgs(['--in', input, '--out', out, '--profile', 'shopify', '--resume']))).rejects.toThrow('Use a new or empty folder');
  expect(await readdir(out)).toEqual(['report.json']);
  expect(await readFile(join(out, 'report.json'), 'utf8')).toBe('my own');
});

it('moves the picture of a photo that left the folder aside, and leaves those of photos this run was not asked for', async () => {
  const out = join(root, 'shop'), run = (...more: string[]) => runMarketplaceBatch(parseBatchArgs(['--in', input, '--out', out, '--profile', 'shopify', '--resume', ...more]));
  await run();
  const pictures = await images(join(out, 'images/shopify'));
  expect(pictures).toHaveLength(3);
  await run('--limit', '1');
  expect(await images(join(out, 'images/shopify'))).toEqual(pictures);
  await rm(join(input, 'b.png'));
  await run();
  expect(await images(join(out, 'images/shopify'))).toEqual([pictures[0], pictures[2]]);
  expect(await images(join(out, '.replaced-outputs/images/shopify'))).toEqual([pictures[1]]);
});

/** A run whose pictures are copies of their photos, named by `pictureOf`. Returns the pictures it answered with, which must be there. */
async function copyRun(out: string, pictureOf: (key: string) => string, answered: (key: string) => Promise<void> = async () => {}): Promise<string[]> {
  const pictures = await withContinuedBatch<null, string[]>(out, { stage: 'copy', input }, {}, { log: () => {} }, async (journal, run) => {
    await mkdir(join(out, 'images'), { recursive: true });
    const named: string[] = [];
    for (const key of (await readdir(input, { recursive: true })).filter(name => name.endsWith('.png')).sort()) {
      const bytes = await readFile(join(input, key));
      let reused = true;
      const row = await journal.run(key, createHash('sha256').update(bytes).digest('hex'), pictureOf(key), 'copy', async () => {
        reused = false;
        await replaceOutput(out, pictureOf(key), bytes, () => key);
        return { outputs: [await batchArtifact(out, pictureOf(key))], status: 'completed', reason: null, result: null };
      });
      if (row.reason) throw new Error(row.reason);
      run.record(key, { reused, retries: 0, failed: null });
      named.push(row.outputs[0]!.path);
      await answered(key);
    }
    return named;
  });
  for (const picture of pictures) expect((await stat(join(out, picture))).isFile(), picture).toBe(true);
  return pictures;
}

it.each([['Blue Mug.png', 'blue_mug.png'], ['Straße.png', 'STRASSE .png']])('keeps the picture of %s, renamed to %s, whose new name is the same file on the disk', async (before, after) => {
  const out = join(await realpath(root), 'out'), pictureOf = (key: string) => `images/${key.replace(' .', '.').replace(' ', '_')}`;
  await rename(join(input, 'a.png'), join(input, before));
  await copyRun(out, pictureOf);
  await rename(join(input, before), join(input, after));
  expect(await copyRun(out, pictureOf)).toContain(pictureOf(after));
});

it('keeps the picture of a photo that leaves the folder after this run answered with it, made or used again, until the next run', async () => {
  const out = join(await realpath(root), 'out'), pictureOf = (key: string) => `images/${key}`;
  const leaves = (gone: string) => async (key: string) => { if (key === gone) await rm(join(input, gone)); };
  expect(await copyRun(out, pictureOf, leaves('a.png'))).toHaveLength(3);
  expect(await copyRun(out, pictureOf, leaves('b.png'))).toHaveLength(2);
  expect(await readdir(join(out, '.replaced-outputs/images'))).toEqual(['a.png']);
  await copyRun(out, pictureOf);
  expect(await readdir(join(out, '.replaced-outputs/images'))).toEqual(['a.png', 'b.png']);
});

it('moves the earlier picture aside when only the capitals of the photo changed, or a file took the place of its folder', async () => {
  const out = join(await realpath(root), 'out'), numbers = new Map<string, string>();
  const pictureOf = (key: string) => numbers.get(key) ?? numbers.set(key, `images/${numbers.size}.png`).get(key)!;
  await mkdir(join(input, 'mugs'));
  await rename(join(input, 'c.png'), join(input, 'mugs/c.png'));
  await copyRun(out, pictureOf);
  await rename(join(input, 'a.png'), join(input, 'A.png'));
  await rm(join(input, 'mugs'), { recursive: true });
  await writeFile(join(input, 'mugs'), 'no folder');
  expect(await copyRun(out, pictureOf)).toEqual(['images/3.png', 'images/1.png']);
  expect(await readdir(join(out, 'images'))).toEqual(['1.png', '3.png']);
});
