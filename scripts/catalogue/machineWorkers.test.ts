import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { consistencyWorkerBytes, largestPhotoPixels, machineWorkerCount, readMachine, type Machine } from './machineWorkers';

const GIB = 1024 ** 3;
const mac = (cores: number, idleCores: number, available: number, total: number): Machine =>
  ({ cores, idleCores, availableBytes: available * GIB, totalBytes: total * GIB });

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
