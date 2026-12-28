import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { localMethodFixture, localMethodPixels } from '@/test/localMethodFixture';
import { readNow, readRunIn, runStatus } from '../run/live';
import { continueMethodRun } from './methodContinue';
import * as methodWorker from './methodWorker';

let root = '', out = '';
let made = 0, said: string[] = [];
/** What a worker does with a photo, before it makes it, and in the search for captions that all photos go through first. */
let making: (photo: number) => void, searching: () => Promise<void>;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'method-stop-'));
  out = join(root, 'out');
  const pixels = localMethodPixels();
  await mkdir(join(root, 'in'));
  for (const name of ['1.png', '2.png', '3.png']) await writeFile(join(root, 'in', name), encodeRgba8Png({ ...pixels, data: pixels.rgba }));
  vi.stubEnv('GIMPSHOP_ENGINE_SETTINGS', join(root, 'engine.json'));
  vi.stubEnv('GIMPSHOP_LOCAL_OBJECT_MODEL', 'off');
  made = 0; said = [];
  making = () => {}; searching = async () => {};
  vi.spyOn(methodWorker, 'createMethodWorker').mockImplementation(() => ({
    prepare: () => Promise.reject(new Error('unused')), person: () => Promise.reject(new Error('unused')), close: async () => {},
    caption: async () => { await searching(); return { decoded: false }; },
    execute: async (photo, context) => {
      making(++made);
      return methodWorker.executeMethodWork({ ...context.run, ...photo });
    },
  }));
});
afterEach(async () => { vi.restoreAllMocks(); vi.unstubAllEnvs(); await rm(root, { recursive: true, force: true }); });

const run = async (to = 'out', parameters = {}, fresh = false) => continueMethodRun(
  { method: await localMethodFixture(), input: join(root, 'in'), out: join(root, to), brandMarks: 'off', jobs: 1, parameters }, { log: line => said.push(line), fresh });
const rows = async () => (await readFile(join(out, 'rows.ndjson'), 'utf8')).trim().split('\n').map(line => (JSON.parse(line) as { source: string }).source);
/** What `run:read` says when no process works in the folder. */
const status = async () => runStatus(await readRunIn(out), [], await readNow(out));

it.each(['ends', 'answers'])('finishes the photo in hand at Ctrl+C when its worker %s, and makes only the rest on the next run', async worker => {
  making = photo => {
    if (photo !== 2) return;
    process.emit('SIGINT', 'SIGINT');
    if (worker === 'ends') throw new Error('method-worker-exited');
  };
  const before = process.listenerCount('SIGINT');
  await expect(run()).rejects.toThrow('Stopped by you. Finished photos are saved. Run the same command again');
  expect([await rows(), process.listenerCount('SIGINT')]).toEqual([['1.png', '2.png'], before]);
  expect(await status()).toMatchObject({ state: 'stopped-by-you', done: 2, left: 1, total: 3 });

  making = () => {}; made = 0;
  const { receipt } = await run();
  expect([made, await rows(), await readNow(out)]).toEqual([1, ['1.png', '2.png', '3.png'], null]);
  expect(receipt.rows).toEqual((await run('clean')).receipt.rows);
}, 60_000);

it('refuses to make one photo again in a folder where that would take the other finished pictures away', async () => {
  await run();
  const before = await readFile(join(out, 'receipt.json'), 'utf8'), only = { method: await localMethodFixture(), input: join(root, 'in'), brandMarks: 'off' as const, jobs: 1, parameters: {}, sources: ['2.png'] };
  await expect(continueMethodRun({ ...only, out }, { log: () => {}, fresh: true })).rejects.toThrow('--out holds 2 finished pictures of photos that --sources leaves out');
  expect([await readFile(join(out, 'receipt.json'), 'utf8'), await rows()]).toEqual([before, ['1.png', '2.png', '3.png']]);
  expect((await continueMethodRun({ ...only, out: join(root, 'again') }, { log: () => {} })).receipt.rows.map(row => row.source)).toEqual(['2.png']);
}, 60_000);

it('keeps the finished photos of a run from before the app was renamed, under the names they have', async () => {
  making = photo => { if (photo === 2) process.emit('SIGINT', 'SIGINT'); };
  await expect(run()).rejects.toThrow('Stopped by you');
  for (const photo of ['0001-1.png', '0002-2.png']) await rename(join(out, `${photo}-result.gates`), join(out, `${photo}-result.gimpshop`));
  const journal = join(out, 'rows.ndjson');
  await writeFile(journal, (await readFile(journal, 'utf8')).replaceAll('-result.gates', '-result.gimpshop'));

  making = () => {}; made = 0;
  const { receipt } = await run();
  expect([made, receipt.rows.map(row => row.outputs[1]!.path)])
    .toEqual([1, ['0001-1.png-result.gimpshop', '0002-2.png-result.gimpshop', '0003-3.png-result.gates']]);
}, 60_000);

it('says to leave out --fresh only once the run has started over, and what it says makes every photo again exactly once', async () => {
  await run();
  const stopped = async () => { const { goOn, problem } = await status(); return [goOn, problem]; };
  // Before the first photo the journal is still the earlier run's: without --fresh its photos would all be kept.
  searching = async () => { process.emit('SIGINT', 'SIGINT'); };
  await expect(run('out', {}, true)).rejects.toThrow('Run the same command again to go on.');
  expect(await rows()).toHaveLength(3);
  expect(await stopped()).toEqual(['Run the same command again to go on.', expect.stringContaining('Run the same command again to go on.')]);

  searching = async () => {}; made = 0;
  making = photo => { if (photo === 1) process.emit('SIGINT', 'SIGINT'); };
  await expect(run('out', {}, true)).rejects.toThrow('Run it again without --fresh to go on.');
  expect(await stopped()).toEqual(['Run it again without --fresh to go on.', expect.stringContaining('without --fresh')]);
  making = () => {};
  await run();
  expect([made, await rows()]).toEqual([3, ['1.png', '2.png', '3.png']]);
}, 60_000);

it('answers for itself, not for the run before, from the moment it has the folder until its first photo', async () => {
  making = photo => { if (photo === 2) process.emit('SIGINT', 'SIGINT'); };
  await expect(run()).rejects.toThrow('Stopped by you');
  const counts = { done: 0, doneEarlier: 2, left: 1, total: 3 };
  // Killed now, a run leaves exactly these files.
  let killed: unknown;
  searching = async () => { killed ??= await status(); process.emit('SIGINT', 'SIGINT'); };
  await expect(run()).rejects.toThrow('Stopped by you');
  expect(killed).toMatchObject({ state: 'died', ...counts });
  expect(await status()).toMatchObject({ state: 'stopped-by-you', ...counts });
  expect(said.at(-1)).toMatch(/not checked in this one: 2\n {2}Left for the next run: 1$/u);

  // A run that is refused changes nothing, so what the last one did still stands.
  const last = await status();
  await expect(run('out', { margin: 0.2 })).rejects.toThrow('Nothing in it was changed');
  expect(await status()).toEqual(last);
  searching = async () => { throw new Error('no memory'); };
  await expect(run()).rejects.toThrow('no memory');
  expect(await status()).toMatchObject({ state: 'did-not-finish', problem: 'no memory', ...counts });
}, 60_000);
