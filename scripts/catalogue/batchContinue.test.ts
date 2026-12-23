import { mkdir, mkdtemp, readFile, readdir, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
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
