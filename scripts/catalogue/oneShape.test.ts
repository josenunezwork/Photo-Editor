// The promise of catalogue:one-shape: nothing invented and nothing cut is reported as fine.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { PNG } from 'pngjs';
import { describe, expect, it } from 'vitest';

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
    ['a horizon that would have to be drawn on', photo(200, 140, (_, y) => y > 90 ? [178, 176, 172] : [232, 232, 232])],
    ['a faint line along the edge that would show as a join', photo(200, 82, (_, y) => y > 78 ? [236, 236, 236] : [240, 240, 240], { x: 60, y: 6, width: 80, height: 60 })],
    ['a product cut by the photo', photo(200, 140, () => [240, 240, 240], { x: 60, y: 80, width: 80, height: 60 })],
    ['a photo with no product', photo(200, 140, () => [240, 240, 240], { x: 0, y: 0, width: 0, height: 0 })],
    ['a photo far too small', photo(60, 42, () => [240, 240, 240], { x: 20, y: 14, width: 20, height: 14 })],
  ])('holds %s', (_name, source) => {
    expect(oneShape(source, policy)).toMatchObject({ verdict: 'held', image: null });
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
    } finally {
      await Promise.all([root, input].map(path => rm(path, { recursive: true, force: true })));
    }
  }, 30_000);
});
