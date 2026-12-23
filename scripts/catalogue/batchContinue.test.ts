import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, truncate, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import type { RunPhoto } from '@/lib/run/contract';
import { parseBatchArgs } from '../marketplaceBatch/args';
import { marketplacePhotoWorker, runMarketplaceBatch, type MarketplaceWork } from '../marketplaceBatch/pipeline';
import { batchLock } from './batchJournal';
import { PersistentPhotoWorker } from './batchSupervisor';
import { fixCatalogue, reportCatalogue, worker } from './consistencyIO';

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
}, 120_000);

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
