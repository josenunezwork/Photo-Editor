/** Only beside a large photo does the desk's Python give memory back at once, for that makes every program slower. */
import { mkdirSync, mkdtempSync, rmSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';

import { hasLargePhoto } from './largePhoto';
import { canTestDesk, lockedPython } from './lockedPython';

let folder = '', given = '';
beforeEach(() => { folder = mkdtempSync(join(tmpdir(), 'large-photo-')); given = join(folder, 'given'); for (const one of ['given', 'work/.tmp']) mkdirSync(join(folder, one), { recursive: true }); });
afterEach(() => { rmSync(folder, { recursive: true, force: true }); });

const four = (value: number): readonly number[] => [value >>> 24, value >>> 16 & 255, value >>> 8 & 255, value & 255], two = (value: number): readonly number[] => four(value).slice(2);
const png = (width: number, height: number): Uint8Array => Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, ...four(13), 0x49, 0x48, 0x44, 0x52, ...four(width), ...four(height), 8, 6, 0, 0, 0]);
/** With notes of the camera and a table before its size, as in a real one. */
const jpeg = (width: number, height: number): Uint8Array => Uint8Array.from([0xff, 0xd8, 0xff, 0xe1, ...two(40_000), ...new Array<number>(39_998).fill(0xff), 0xff, 0xc4, ...two(4), 9, 9, 0xff, 0xc2, ...two(17), 8, ...two(height), ...two(width), 3, ...new Array<number>(20).fill(1)]);

it.each([['png', png], ['jpg', jpeg]] as const)('reads the size that a %s says, whatever it weighs', (ending, made) => {
  writeFileSync(join(given, `small.${ending}`), made(4000, 3000));
  truncateSync(join(given, `small.${ending}`), 30 * 1024 ** 2);
  expect(hasLargePhoto(given)).toBe(false);
  writeFileSync(join(given, `large.${ending}`), made(8000, 6000));
  expect(hasLargePhoto(given)).toBe(true);
});

it('goes by the weight of any other file, and without files nothing is large', () => {
  expect([hasLargePhoto(given), hasLargePhoto(join(folder, 'not there'))]).toEqual([false, false]);
  writeFileSync(join(given, 'prices.csv'), 'item,price\nmug,12\n');
  writeFileSync(join(given, 'empty.jpg'), '');
  expect(hasLargePhoto(given)).toBe(false);
  writeFileSync(join(given, 'page.psd'), '8BPS');
  truncateSync(join(given, 'page.psd'), 5 * 1024 ** 2);
  expect(hasLargePhoto(given)).toBe(true);
});

it.runIf(canTestDesk())('is told to the Python as it starts', () => {
  expect(lockedPython(folder).env).not.toHaveProperty('MallocLargeCache');
  writeFileSync(join(given, 'large.png'), png(8000, 6000));
  expect(lockedPython(folder).env).toHaveProperty('MallocLargeCache', '0');
});
