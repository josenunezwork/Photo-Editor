import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { PersistentPhotoWorker } from './batchSupervisor';
import { fixCatalogue, reportCatalogue, worker } from './consistencyIO';
import * as machineWorkers from './machineWorkers';
import { consistencyWorkerBytes, largestPhotoPixels, machineWorkerCount, parseSwapUsed, readMachine, type Machine } from './machineWorkers';

const GIB = 1024 ** 3;
afterEach(() => { vi.restoreAllMocks(); });
const mac = (cores: number, idleCores: number, available: number, total: number, swapped = 0): Machine =>
  ({ cores, idleCores, availableBytes: available * GIB, swappedBytes: swapped * GIB, totalBytes: total * GIB });

it('follows the idle cores and keeps a quarter of them free', () => {
  expect(machineWorkerCount(mac(18, 18, 60, 64), 2 * GIB, 16)).toBe(13);
  expect(machineWorkerCount(mac(18, 12.9, 60, 64), 2 * GIB, 16)).toBe(7);
  expect(machineWorkerCount(mac(30, 30, 90, 96), 2 * GIB, 16)).toBe(16);
});

it('keeps the old four on a busy machine and one core free on a small one', () => {
  expect(machineWorkerCount(mac(18, 0, 60, 64), 2 * GIB, 16)).toBe(4);
  expect(machineWorkerCount(mac(4, 4, 14, 16), 2 * GIB, 16)).toBe(3);
  expect(machineWorkerCount(mac(1, 1, 14, 16), 2 * GIB, 16)).toBe(1);
});

it('never starts more workers than free memory holds, less an eighth of the RAM', () => {
  expect(machineWorkerCount(mac(18, 18, 20, 64), 2 * GIB, 16)).toBe(6);
  expect(machineWorkerCount(mac(18, 0, 13, 64), 2 * GIB, 16)).toBe(2);
  expect(machineWorkerCount(mac(8, 8, 6, 8), 2 * GIB, 16)).toBe(2);
  expect(machineWorkerCount(mac(18, 18, 1, 64), 2 * GIB, 16)).toBe(1);
});

it('never goes above the old four on a Mac deep in swap, however roomy the available figure looks', () => {
  expect(machineWorkerCount(mac(18, 18, 34, 64, 49.6), 2 * GIB, 16)).toBe(4);
  expect(machineWorkerCount(mac(18, 18, 34, 64, 10), 2 * GIB, 16)).toBe(13);
  expect(machineWorkerCount(mac(18, 18, 13, 64, 49.6), 2 * GIB, 16)).toBe(2);
  expect(parseSwapUsed('total = 52428.80M  used = 50790.40M  free = 1638.40M  (encrypted)\n')).toBe(50790.4 * 1024 ** 2);
  expect(parseSwapUsed('')).toBe(0);
});

it('sizes a consistency worker by its largest photo and takes the most for an unknown one', () => {
  expect(consistencyWorkerBytes(1_000_000)).toBe(2 * GIB);
  expect(consistencyWorkerBytes(16_000_000)).toBe(1.5 * GIB + 1_024_000_000);
  expect(consistencyWorkerBytes(64_000_000)).toBe(5 * GIB);
  expect(consistencyWorkerBytes(undefined)).toBe(5 * GIB);
});

it('reads this machine within its own bounds', async () => {
  const machine = await readMachine();
  expect(machine.idleCores).toBeGreaterThanOrEqual(0);
  expect(machine.idleCores).toBeLessThanOrEqual(machine.cores);
  expect(machine.availableBytes).toBeGreaterThan(0);
  expect(machine.availableBytes).toBeLessThanOrEqual(machine.totalBytes);
  expect(machine.swappedBytes).toBeGreaterThanOrEqual(0);
});

it('reads the largest photo from headers, and answers unknown when one cannot be read', async () => {
  const root = await mkdtemp(join(tmpdir(), 'machine-workers-'));
  try {
    const png = (width: number, height: number) => encodeRgba8Png({ width, height, data: new Uint8Array(width * height * 4) });
    const small = join(root, 'small.png'), large = join(root, 'large.png'), broken = join(root, 'broken.jpg');
    await Promise.all([writeFile(small, png(10, 10)), writeFile(large, png(40, 30)), writeFile(broken, 'not a photo')]);
    expect(await largestPhotoPixels([large, small])).toBe(1200);
    expect(await largestPhotoPixels([small, broken, large])).toBeUndefined();
  } finally { await rm(root, { recursive: true, force: true }); }
});

it('report and fix take the count from the machine, an explicit number wins, and the pictures do not change', async () => {
  const root = await mkdtemp(join(tmpdir(), 'machine-workers-run-'));
  const machine = vi.spyOn(machineWorkers, 'readMachine').mockResolvedValue(mac(18, 18, 60, 64));
  vi.spyOn(console, 'error').mockImplementation(() => {});
  let busy = 0, peak = 0;
  vi.spyOn(PersistentPhotoWorker.prototype, 'request').mockImplementation(async work => {
    peak = Math.max(peak, ++busy);
    await new Promise(resolve => setTimeout(resolve, 50));
    try { return await worker(work as Parameters<typeof worker>[0]); } finally { busy--; }
  });
  try {
    const input = join(root, 'input'), data = new Uint8Array(64 * 64 * 4).fill(255);
    await mkdir(input);
    for (let index = 0; index < 6; index++) {
      for (let y = 15; y < 45; y++) for (let x = 12; x < 40; x++) data.set([60 + index * 10, 80, 90, 255], (y * 64 + x) * 4);
      await writeFile(join(input, `p${index}.png`), encodeRgba8Png({ width: 64, height: 64, data }));
    }
    const policy = { width: 80, height: 100, margin: 0.1 };
    const run = async (name: string, workers?: number) => {
      const report = join(root, name, 'report'), fix = join(root, name, 'fix'), peaks: number[] = [];
      peak = 0;
      await reportCatalogue(input, report, policy, 'product-groups', false, false, undefined, undefined, workers);
      peaks.push(peak); peak = 0;
      await fixCatalogue(join(report, 'report.json'), fix, false, workers);
      return { peaks: [...peaks, peak], manifest: await readFile(join(fix, 'manifest.json'), 'utf8') };
    };
    const explicit = await run('explicit', 2);
    expect(explicit.peaks).toEqual([2, 2]);
    expect(machine).not.toHaveBeenCalled();
    const automatic = await run('automatic');
    expect(automatic.peaks).toEqual([6, 6]);
    expect(automatic.manifest).toBe(explicit.manifest);
  } finally { await rm(root, { recursive: true, force: true }); }
});
