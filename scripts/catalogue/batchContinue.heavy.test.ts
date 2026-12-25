import { spawn } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, truncate, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import type { RunPhoto } from '@/lib/run/contract';
import { readNow, readRunIn, runStatus } from '../run/live';
import { parseBatchArgs } from '../marketplaceBatch/args';
import { marketplacePhotoWorker, runMarketplaceBatch, type MarketplaceWork } from '../marketplaceBatch/pipeline';
import { batchLock, whoHolds } from './batchJournal';
import { PersistentPhotoWorker } from './batchSupervisor';
import { worker } from './consistencyIO';

const names = ['a.png', 'b.png', 'c.png'];
let root = '', input = '';
let asked: string[] = [];
/** The run dies, as on a full disk, when it reaches this photo: nothing after it is written, no report included. */
let dieAt: string | null = null;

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
  dieAt = null;
  const marketplace = marketplacePhotoWorker();
  vi.spyOn(PersistentPhotoWorker.prototype, 'request').mockImplementation(async (work: unknown) => {
    const name = 'file' in (work as object) ? (work as MarketplaceWork).file : basename((work as { source: string }).source);
    if (name === dieAt) throw Object.assign(new Error('disk full'), { code: 'ENOSPC' });
    asked.push(name);
    return name === (work as Partial<MarketplaceWork>).file ? marketplace.request(work as MarketplaceWork) : worker(work as Parameters<typeof worker>[0]);
  });
});
afterEach(async () => {
  vi.restoreAllMocks();
  await rm(root, { recursive: true, force: true });
});

const images = async (folder: string) => Promise.all((await readdir(folder)).sort().map(async name => [name, await readFile(join(folder, name))] as const));

it('marketplace:batch continues an unrecorded, interrupted folder and refuses other settings or a second run', async () => {
  const lines: string[] = [];
  const run = (out: string, ...more: string[]) => runMarketplaceBatch(parseBatchArgs(['--in', input, '--out', join(root, out),
    '--profile', 'shopify', '--format', 'jpeg', '--concurrency', '1', ...more]), { log: line => lines.push(line) });
  await run('clean');
  const expected = await images(join(root, 'clean/images/shopify'));

  dieAt = 'c.png';
  await expect(run('out')).rejects.toThrow('disk full');
  expect(await readdir(join(root, 'out'))).not.toContain('report.json');
  // As left by a version that recorded no settings, with one finished file cut short.
  await rm(join(root, 'out/batch-settings.json'));
  await truncate(join(root, 'out/images/shopify/b.jpg'), 100);
  dieAt = null; asked = []; lines.length = 0;
  const { report } = await run('out');
  expect(asked).toEqual(['b.png', 'c.png']);
  expect(report.images.map(image => image.error)).toEqual([null, null, null]);
  expect(await images(join(root, 'out/images/shopify'))).toEqual(expected);
  expect(lines.join('\n')).toContain('1 kept, 2 made again or new');

  asked = [];
  await expect(run('out', '--shadow', 'contact-soft')).rejects.toThrow(/--shadow was none, now contact-soft.*--resume.*--fresh/u);
  const unlock = await batchLock(join(root, 'out'));
  await expect(run('out')).rejects.toThrow('locked by another run');
  await unlock();
  await run('out');
  expect(asked).toEqual([]);
  // Fewer photos is not a change of settings: nothing is refused or made again.
  expect((await run('out', '--limit', '1')).report.images).toHaveLength(1);
  expect(asked).toEqual([]);
  await run('out', '--fresh');
  expect(asked).toEqual(names);
  expect(await images(join(root, 'out/images/shopify'))).toEqual(expected);

  // A new photo takes over the name a.jpg. The picture that had it is still a.png's.
  await copyFile(join(input, 'c.png'), join(input, 'a.jpeg'));
  await run('out');
  expect(await readFile(join(root, 'out/.replaced-outputs/images/shopify/a.jpg'))).toEqual(expected[0]![1]);
  const photos = (await readFile(join(root, 'out/run-v1/photos.ndjson'), 'utf8')).trim().split('\n').map(line => JSON.parse(line) as RunPhoto);
  const owners = photos.filter(photo => photo.replaced?.some(file => file.path === '.replaced-outputs/images/shopify/a.jpg')).map(photo => photo.key);
  expect(owners).toEqual(['a.png']);
}, 180_000);

it('a real command stops on SIGTERM and ends by it, reads as died after SIGKILL, and is finished by the runs after it with no photo made twice', async () => {
  const photos = join(root, 'many'), out = join(root, 'one-shape');
  await mkdir(photos);
  const data = new Uint8Array(1200 * 1200 * 4).fill(255);
  for (let y = 300; y < 900; y++) for (let x = 350; x < 850; x++) data.set([40, 50, 75, 255], (y * 1200 + x) * 4);
  for (let index = 0; index < 24; index++) await writeFile(join(photos, `${index}.png`), encodeRgba8Png({ width: 1200, height: 1200, data }));
  const rows = async () => (await readFile(join(out, 'rows.ndjson'), 'utf8').catch(() => '')).split('\n').slice(0, -1);
  const run = async (signal: NodeJS.Signals | null, after: number) => {
    const child = spawn(process.execPath, [resolve('node_modules/vite-node/vite-node.mjs'), 'scripts/catalogue/oneShapeCli.ts', '--input', photos, '--out', out,
      '--width', '400', '--height', '400', '--concurrency', '2'], { stdio: 'ignore' });
    const ended = new Promise<number | string | null>(done => child.once('exit', (code, killed) => done(code ?? killed)));
    while (signal && child.exitCode === null && (await rows()).length < after) await sleep(5);
    if (signal) child.kill(signal);
    const how = await ended;
    return { how, ...runStatus(await readRunIn(out), await whoHolds(out), await readNow(out)) };
  };
  expect(await run('SIGTERM', 4)).toMatchObject({ how: 'SIGTERM', state: 'stopped-by-you', total: 24, done: (await rows()).length });
  expect(await run('SIGKILL', 10)).toMatchObject({ how: 'SIGKILL', state: 'died', total: 24 });
  expect(await run(null, 0)).toMatchObject({ how: 0, state: 'finished', done: 24 });
  const made = (await rows()).map(row => (JSON.parse(row) as { key: string }).key);
  expect([made.length, new Set(made).size]).toEqual([24, 24]);
}, 180_000);
