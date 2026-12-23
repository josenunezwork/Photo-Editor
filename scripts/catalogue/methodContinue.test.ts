import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { localMethodFixture, localMethodPixels } from '@/test/localMethodFixture';
import { readNow, readRunIn, runStatus } from '../run/live';
import { continueMethodRun } from './methodContinue';
import * as methodWorker from './methodWorker';

let root = '';
afterEach(async () => { vi.restoreAllMocks(); vi.unstubAllEnvs(); await rm(root, { recursive: true, force: true }); });

// A terminal's Ctrl+C reaches the workers too: one ends, another still answers, without what its models would have found.
it.each(['ends', 'answers'])('keeps nothing of the photo a worker had at Ctrl+C when the worker %s, and makes only the rest on the next run', async worker => {
  root = await mkdtemp(join(tmpdir(), 'method-stop-'));
  const input = join(root, 'in'), pixels = localMethodPixels();
  await mkdir(input);
  for (const name of ['1.png', '2.png', '3.png']) await writeFile(join(input, name), encodeRgba8Png({ ...pixels, data: pixels.rgba }));
  vi.stubEnv('GIMPSHOP_ENGINE_SETTINGS', join(root, 'engine.json'));
  vi.stubEnv('GIMPSHOP_LOCAL_OBJECT_MODEL', 'off');
  let made = 0, stopAt = 2;
  vi.spyOn(methodWorker, 'createMethodWorker').mockImplementation(() => ({
    prepare: () => Promise.reject(new Error('unused')), caption: async () => ({ decoded: false }), close: async () => {},
    execute: async (photo, context) => {
      if (++made === stopAt) {
        process.emit('SIGINT', 'SIGINT');
        if (worker === 'ends') throw new Error('method-worker-exited');
      }
      return methodWorker.executeMethodWork({ ...context.run, ...photo });
    },
  }));
  const said: string[] = [];
  const run = (out: string) => continueMethodRun({ method, input, out: join(root, out), brandMarks: 'off', jobs: 1 }, { log: line => said.push(line) });
  const method = await localMethodFixture(), before = process.listenerCount('SIGINT');
  await expect(run('out')).rejects.toThrow('Stopped by you');
  const out = join(root, 'out'), rows = async () => (await readFile(join(out, 'rows.ndjson'), 'utf8')).trim().split('\n').map(line => (JSON.parse(line) as { source: string }).source);
  expect([made, await rows(), process.listenerCount('SIGINT')]).toEqual([2, ['1.png'], before]);
  // The photo is not tried again, and nobody is told so.
  expect(said.filter(line => line.startsWith('2.png'))).toEqual([]);
  expect(runStatus(await readRunIn(out), [], await readNow(out))).toMatchObject({ state: 'stopped-by-you', done: 1, total: 3 });

  stopAt = Infinity; made = 0;
  const { receipt } = await run('out');
  expect([made, await rows(), await readdir(join(out, 'run-v1'))]).toEqual([2, ['1.png', '2.png', '3.png'], expect.not.arrayContaining(['now.json'])]);
  expect(receipt.rows).toEqual((await run('clean')).receipt.rows);
}, 60_000);
