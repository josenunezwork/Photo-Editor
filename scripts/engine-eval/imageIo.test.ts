import { homedir } from 'node:os';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import jpeg from 'jpeg-js';
import { expect, it, onTestFinished } from 'vitest';
import { readImageRgba } from './imageIo';
import { developmentPath } from './removalPhysicsBank';

const DEV_PRODUCTS = `${homedir()}/Projects/Photo Editor/tests/fixtures/photos/open/product`;
const largeRgbJpeg = join(DEV_PRODUCTS, 'handbag-and-purse-48709107547.jpg');
const largeCmykJpeg = join(DEV_PRODUCTS, 'luis-trenker-kosmetikartikel.jpg');

it.runIf(existsSync(largeRgbJpeg))('decodes all 50 MP from an RGB camera JPEG', async () => {
  const image = await readImageRgba(await developmentPath(largeRgbJpeg));
  expect([image.width, image.height, image.data.length]).toEqual([5792, 8688, 5792 * 8688 * 4]);
  expect(image.data.at(-1)).toBe(255);
}, 45_000);

it.runIf(existsSync(largeCmykJpeg))('decodes a 48 MP CMYK JPEG using its embedded profile', async () => {
  const image = await readImageRgba(await developmentPath(largeCmykJpeg));
  expect([image.width, image.height, image.data.length]).toEqual([8495, 5663, 8495 * 5663 * 4]);
  const offset = (2540 * image.width + 3200) * 4;
  const srgb = [194, 193, 182, 255];
  const delta = Array.from(image.data.subarray(offset, offset + 4), (value, channel) => Math.abs(value - srgb[channel]!));
  expect(Math.max(...delta)).toBeLessThanOrEqual(1);
}, 45_000);

it('rejects a JPEG above 100 MP before decoding its scan', async () => {
  await mkdir('.tmp', { recursive: true });
  const directory = await mkdtemp('.tmp/eval-jpeg-');
  onTestFinished(() => rm(directory, { recursive: true, force: true }));
  const image = jpeg.encode({ width: 1, height: 1, data: Buffer.from([255, 255, 255, 255]) }).data;
  const sof = image.indexOf(Buffer.from([0xff, 0xc0]));
  expect(sof).toBeGreaterThan(0);
  image.writeUInt16BE(10_001, sof + 5);
  image.writeUInt16BE(10_001, sof + 7);
  const file = await developmentPath(join(directory, 'oversize.jpg'), true);
  await writeFile(file, image);
  await expect(readImageRgba(file)).rejects.toThrow('maxResolutionInMP');
});
