import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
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
    prepare: () => Promise.reject(new Error('unused')), close: async () => {},
    caption: async () => { await searching(); return { decoded: false }; },
    execute: async (photo, context) => {
      making(++made);
      return methodWorker.executeMethodWork({ ...context.run, ...photo });
    },
  }));
});
afterEach(async () => { vi.restoreAllMocks(); vi.unstubAllEnvs(); await rm(root, { recursive: true, force: true }); });

const run = async (to = 'out', parameters = {}) => continueMethodRun(
  { method: await localMethodFixture(), input: join(root, 'in'), out: join(root, to), brandMarks: 'off', jobs: 1, parameters }, { log: line => said.push(line) });
const rows = async () => (await readFile(join(out, 'rows.ndjson'), 'utf8')).trim().split('\n').map(line => (JSON.parse(line) as { source: string }).source);
/** What `run:read` says when no process works in the folder. */
const status = async () => runStatus(await readRunIn(out), [], await readNow(out));

// A terminal's Ctrl+C reaches the workers too: one ends, another still answers, without what its models would have found.
it.each(['ends', 'answers'])('keeps nothing of the photo a worker had at Ctrl+C when the worker %s, and makes only the rest on the next run', async worker => {
  making = photo => {
    if (photo !== 2) return;
    process.emit('SIGINT', 'SIGINT');
    if (worker === 'ends') throw new Error('method-worker-exited');
  };
  const before = process.listenerCount('SIGINT');
  await expect(run()).rejects.toThrow('Stopped by you');
  expect([made, await rows(), process.listenerCount('SIGINT')]).toEqual([2, ['1.png'], before]);
  // The photo is not tried again, and nobody is told so.
  expect(said.filter(line => line.startsWith('2.png'))).toEqual([]);
  expect(await status()).toMatchObject({ state: 'stopped-by-you', done: 1, left: 2, total: 3 });

  making = () => {}; made = 0;
  const { receipt } = await run();
  expect([made, await rows(), await readdir(join(out, 'run-v1'))]).toEqual([2, ['1.png', '2.png', '3.png'], expect.not.arrayContaining(['now.json'])]);
  expect(receipt.rows).toEqual((await run('clean')).receipt.rows);
}, 60_000);

it('answers for itself, not for the run before, from the moment it has the folder until its first photo', async () => {
  making = photo => { if (photo === 2) process.emit('SIGINT', 'SIGINT'); };
  await expect(run()).rejects.toThrow('Stopped by you');
  const counts = { done: 0, doneEarlier: 1, left: 2, total: 3 };
  // Killed now, a run leaves exactly these files.
  let killed: unknown;
  searching = async () => { killed ??= await status(); process.emit('SIGINT', 'SIGINT'); };
  await expect(run()).rejects.toThrow('Stopped by you');
  expect(killed).toMatchObject({ state: 'died', ...counts });
  expect(await status()).toMatchObject({ state: 'stopped-by-you', ...counts });
  expect(said.at(-1)).toMatch(/not checked in this one: 1\n {2}Left for the next run: 2$/u);

  // A run that is refused changes nothing, so what the last one did still stands.
  const last = await status();
  await expect(run('out', { margin: 0.2 })).rejects.toThrow('Nothing in it was changed');
  expect(await status()).toEqual(last);
  searching = async () => { throw new Error('no memory'); };
  await expect(run()).rejects.toThrow('no memory');
  expect(await status()).toMatchObject({ state: 'did-not-finish', problem: 'no memory', ...counts });
}, 60_000);
