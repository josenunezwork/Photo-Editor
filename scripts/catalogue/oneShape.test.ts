// The promise of catalogue:one-shape: nothing invented and nothing cut is reported as fine.
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { PNG } from 'pngjs';
import { describe, expect, it } from 'vitest';

import { resampleSourceOpaque } from '@/lib/marketplace/resample';

import type { DecodedSource } from '../marketplaceBatch/decode';
import { oneShape } from './oneShape';
import { oneShapeCatalogue } from './oneShapeIO';

const policy = { width: 140, height: 140, margin: 0.1 };
type Rgb = readonly [number, number, number];

function photo(width: number, height: number, backdrop: (x: number, y: number) => Rgb, box = { x: 60, y: 40, width: 80, height: 60 }): DecodedSource {
  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const inside = x >= box.x && x < box.x + box.width && y >= box.y && y < box.y + box.height;
    rgba.set([...(inside ? [150, 60, 40] : backdrop(x, y)), 255], (y * width + x) * 4);
  }
  return { width, height, rgba, orientation: 1, format: 'png', alphaInput: false };
}

describe('catalogue one shape', () => {
  it('centers the product and continues a shaded colored backdrop without a visible join', () => {
    const backdrop = (x: number): Rgb => [188 + x / 20, 208 + x / 20, 212 + x / 20];
    const result = oneShape(photo(200, 140, backdrop), policy);
    expect(result).toMatchObject({ verdict: 'pass', reason: null });
    const { rgba } = result.image!, at = (x: number, y: number) => rgba.slice((y * 140 + x) * 4, (y * 140 + x) * 4 + 3);
    expect([...at(70, 70)]).toEqual([150, 60, 40]);
    // Down through the join and to the edge of the canvas, away from the product.
    for (const x of [8, 70, 132]) for (let y = 118; y < 139; y++) for (let c = 0; c < 3; c++) {
      expect(Math.abs(at(x, y)[c]! - at(x, y + 1)[c]!)).toBeLessThanOrEqual(2);
      expect(Math.abs(at(x, y)[c]! - at(x, 118)[c]!)).toBeLessThanOrEqual(5);
    }
  });

  it.each([
    ['a textured backdrop', photo(200, 140, (x, y) => ((x >> 2) + (y >> 2)) % 2 ? [120, 90, 60] : [190, 160, 120])],
    ['a horizon that would have to be drawn on', photo(100, 140, (_, y) => y > 90 ? [178, 176, 172] : [232, 232, 232], { x: 30, y: 20, width: 40, height: 100 })],
    ['a faint line along the edge that would show as a join', photo(200, 82, (_, y) => y > 78 ? [236, 236, 236] : [240, 240, 240], { x: 60, y: 6, width: 80, height: 60 })],
    ['a second, gray product that runs out of the photo', photo(200, 200, (x, y) => x >= 140 && x < 180 && y >= 130 ? [200, 200, 200] : [240, 240, 240])],
    ['a thin gray part along the edge of the photo', photo(200, 200, (x, y) => x >= 30 && x < 150 && y >= 196 ? [200, 200, 200] : [240, 240, 240])],
    ['a product cut by the photo', photo(200, 140, () => [240, 240, 240], { x: 60, y: 80, width: 80, height: 60 })],
    ['a photo with no product', photo(200, 140, () => [240, 240, 240], { x: 0, y: 0, width: 0, height: 0 })],
    ['a photo far too small', photo(60, 42, () => [240, 240, 240], { x: 20, y: 14, width: 20, height: 14 })],
  ])('holds %s', (_name, source) => {
    expect(oneShape(source, policy)).toMatchObject({ verdict: 'held', image: null });
  });

  it('asks for a look when a soft smear in the photo ends at the join', () => {
    const smear = (x: number, y: number) => 14 * Math.min(1, Math.max(0, (12 - Math.abs(x - 150)) / 6)) * Math.min(1, Math.max(0, (y - 140) / 20));
    const source = photo(300, 200, (x, y) => [240 - smear(x, y), 240 - smear(x, y) / 2, 240], { x: 60, y: 30, width: 180, height: 110 });
    expect(oneShape(source, { width: 300, height: 300, margin: 0.2 })).toMatchObject({ verdict: 'look', reason: expect.stringContaining('join') });
  });

  it('changes no pixel of the photo when it continues a fading, grainy backdrop close beside the product', () => {
    let seed = 7;
    const grain = () => ((seed = seed * 16807 % 2147483647) / 2147483647 - 0.5) * 5;
    const source = photo(300, 420, (x, y) => { const v = 236 - 26 * (((x - 150) / 150) ** 2 + ((y - 210) / 210) ** 2) / 2 + grain(); return [v, v - 4, v - 9]; }, { x: 9, y: 60, width: 280, height: 300 });
    const { verdict, reason, image, transform } = oneShape(source, { width: 400, height: 400, margin: 0.1 });
    expect({ verdict, reason }).toEqual({ verdict: 'pass', reason: null });
    const plain = resampleSourceOpaque({ width: 300, height: 420, data: source.rgba }, transform!);
    const { scale, translateX } = transform!, from = Math.ceil(translateX + 4 * scale), to = Math.floor(translateX + 296 * scale);
    let most = 0;
    for (let y = 0; y < 400; y++) for (let i = (y * 400 + from) * 4; i < (y * 400 + to) * 4; i++) most = Math.max(most, Math.abs(image!.rgba[i]! - plain[i]!));
    expect(most).toBe(0);
  });

  it.each([
    ['a long cast shadow', (x: number, y: number): Rgb | null => {
      const inside = Math.min(1, Math.max(0, Math.min(y - 330, 400 - y, 420 - x, x - 200) / 20));
      return inside > 0 ? [240 - 70 * inside, 240 - 70 * inside, 240 - 70 * inside] : null;
    }],
    ['a caption', (x: number, y: number): Rgb | null => y >= 440 && y < 456 && x >= 180 && x < 420 && x % 14 < 6 ? [30, 30, 30] : null],
  ])('keeps %s in the picture and centers the product without it', (_name, extra) => {
    const source = photo(600, 600, (x, y) => extra(x, y) ?? [240, 240, 240], { x: 180, y: 200, width: 150, height: 180 });
    const { image, subjectBox, transform } = oneShape(source, { width: 600, height: 600, margin: 0.25 });
    expect(Math.abs(subjectBox!.x + subjectBox!.width / 2 - 255)).toBeLessThanOrEqual(6);
    expect(Math.abs(subjectBox!.y + subjectBox!.height / 2 - 290)).toBeLessThanOrEqual(12);
    expect(Math.abs((transform!.placedBox.left + transform!.placedBox.right) / 2 - 300)).toBeLessThanOrEqual(1);
    // The far end of the shadow or the caption.
    const dark = Array.from({ length: 600 * 600 }, (_, i) => i).filter(i => image!.rgba[i * 4]! < 200 && i % 600 > transform!.placedBox.right + 5);
    expect(dark.length).toBeGreaterThan(20);
  });

  it('keeps each picture under its own name when photos are added, and takes back one that is now held', async () => {
    const root = await mkdtemp(join(tmpdir(), 'one-shape-')), input = await mkdtemp(join(tmpdir(), 'one-shape-in-')), out = join(root, 'out');
    const save = (name: string, { width, height, rgba }: DecodedSource) => writeFile(join(input, name), PNG.sync.write(Object.assign(new PNG({ width, height }), { data: Buffer.from(rgba) })));
    const run = () => oneShapeCatalogue(input, out, { policy, format: 'png', concurrency: 1 });
    const good = photo(200, 140, () => [240, 240, 240]);
    try {
      await save('b.png', good);
      expect(await run()).toMatchObject({ pass: 1 });
      const first = await readFile(join(out, 'images/000000.png'));
      await save('a.png', photo(200, 140, () => [200, 210, 220]));
      expect(await run()).toMatchObject({ images: 2, pass: 2 });
      expect(await readFile(join(out, 'images/000000.png'))).toEqual(first);
      await save('b.png', photo(200, 140, () => [240, 240, 240], { x: 60, y: 80, width: 80, height: 60 }));
      expect(await run()).toMatchObject({ pass: 1, held: 1 });
      await expect(readFile(join(out, 'images/000000.png'))).rejects.toThrow('ENOENT');
      expect((await readFile(join(out, 'images/000001.png'))).length).toBeGreaterThan(0);
      expect(await readFile(join(out, 'held/000000.png'))).toEqual(first);
      // Other settings: the photo is made again, and the picture it had is kept.
      const before = await readFile(join(out, 'images/000001.png'));
      expect(await oneShapeCatalogue(input, out, { policy: { ...policy, margin: 0.2 }, format: 'png', concurrency: 1, continuing: { resume: true } })).toMatchObject({ pass: 1 });
      expect(await readFile(join(out, 'images/000001.png'))).not.toEqual(before);
      expect(await readFile(join(out, '.replaced-outputs/images/000001.png'))).toEqual(before);
      // A photo taken out of the folder: its picture does not stay among the finished ones, and is not deleted.
      const last = await readFile(join(out, 'images/000001.png'));
      await rm(join(input, 'a.png'));
      expect(await oneShapeCatalogue(input, out, { policy: { ...policy, margin: 0.2 }, format: 'png', concurrency: 1 })).toMatchObject({ images: 1 });
      expect(await readdir(join(out, 'images'))).toEqual([]);
      expect(await readFile(join(out, '.replaced-outputs/images/000001 (2).png'))).toEqual(last);
    } finally {
      await Promise.all([root, input].map(path => rm(path, { recursive: true, force: true })));
    }
  }, 30_000);
});
