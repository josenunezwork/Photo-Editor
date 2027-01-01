import { describe, expect, it } from 'vitest';

import { readLayerPixels, readPhotoshopFile } from '@/lib/project/photoshopColorModes';

import { isReadWhereItLies, joinPsd, splitPsd } from './container';
import { storedPicture, unlike, type Unlike } from './finished';
import { block, photoshopFile } from './photoshopSaved.harness';
import type { Box, Picture } from './pictures';
import { readFacts, readPixels } from './records';

/** Numbers that look like chance and are the same in each run. */
function noise(width: number, height: number, seed: number, covers: readonly number[]): Picture {
  let now = seed;
  const next = (): number => (now = (now * 48271) % 0x7fffffff), data = new Uint8ClampedArray(width * height * 4);
  for (let at = 0; at < data.length; at += 4) data.set([next() % 256, next() % 256, next() % 256, covers[next() % covers.length]!], at);
  return { width, height, left: 0, top: 0, data };
}
/** The same look said plainly: each pixel laid on white, and the farthest of its three colors. */
function plainly(one: Picture, other: Picture): Unlike {
  const counts = new Map<string, number>(), boxes: Box[] = [];
  let sum = 0;
  for (let y = 0; y < one.height; y += 1) for (let x = 0; x < one.width; x += 1) {
    const at = (y * one.width + x) * 4, onWhite = ({ data }: Picture, channel: number): [number, number] => { const a = data[at + 3]! / 255; return [data[at + channel]! * a, 255 * (1 - a)]; };
    const off = Math.max(...[0, 1, 2].map((channel) => { const [a, b] = onWhite(one, channel), [c, d] = onWhite(other, channel); return Math.abs(a + b - c - d); })), cell = `${Math.floor(y / 16).toString()} ${Math.floor(x / 16).toString()}`;
    sum += off;
    if (off > 20) counts.set(cell, (counts.get(cell) ?? 0) + 1);
  }
  for (let y = 0; y < one.height / 16; y += 1) for (let x = 0; x < one.width / 16; x += 1) if ((counts.get(`${y.toString()} ${x.toString()}`) ?? 0) > 256 * 0.33) boxes.push({ left: x * 16, top: y * 16, right: (x + 1) * 16, bottom: (y + 1) * 16 });
  return { share: boxes.length * 256 / (one.width * one.height), mean: sum / (one.width * one.height), boxes };
}

describe('the finished picture against the layers', () => {
  it('looks at every pixel, whole, half clear and clear, with the numbers of the plain way', () => {
    for (const [width, height] of [[1, 1], [37, 50], [64, 32]] as const) for (const covers of [[255], [0, 255], [0, 1, 128, 254, 255]]) {
      const one = noise(width, height, 7, covers), near = { ...one, data: one.data.map((value, at) => (at % 4 === 3 || at % 64 < 40 ? value : 255 - value)) };
      for (const other of [one, near, noise(width, height, 11, covers)]) expect(unlike(one, other)).toEqual(plainly(one, other));
    }
  });

  it('sees one changed place, also in the last row and the last column', () => {
    const one = noise(50, 50, 3, [255]), other = { ...one, data: one.data.slice() };
    for (let y = 34; y < 50; y += 1) for (let x = 34; x < 50; x += 1) other.data.set([0, 1, 2].map((channel) => (one.data[(y * 50 + x) * 4 + channel]! + 128) % 256), (y * 50 + x) * 4);
    expect(unlike(one, other).boxes).toContainEqual({ left: 32, top: 32, right: 48, bottom: 48 });
  });
});

describe('pixels read where they lie', () => {
  const layers = [{ ...block('Ground', 1, 0, 0, 61, 43, '#336699'), imageData: noise(61, 43, 5, [255]) }, { ...block('Dot', 2, 50, 30, 33, 29, '#ff0000'), imageData: noise(33, 29, 9, [0, 90, 255]) }];
  const file = splitPsd(photoshopFile(layers, { width: 61, height: 43 }));

  it('are those of the reader of whole files', () => {
    expect(storedPicture(file)!.data).toEqual(new Uint8ClampedArray(readPhotoshopFile(joinPsd({ ...file, records: [], resources: [], blocks: [] }), { useImageData: true }).imageData!.data));
    for (const record of file.records) expect(readPixels(file, record, true)!.data).toEqual(new Uint8ClampedArray(readLayerPixels(readFacts(file, [record], true))!.data));
  });

  it('leave a size beyond the limits to that reader, which refuses it', () => {
    expect([[30_000, 17_895], [1, 1]].every(([width, height]) => isReadWhereItLies(width!, height!))).toBe(true);
    for (const [width, height] of [[30_001, 1], [1, 30_001], [30_000, 30_000], [0, 5], [5, -1]] as const) expect(isReadWhereItLies(width, height)).toBe(false);
    const { rect } = file.records[1]!;
    expect(() => readPixels(file, { ...file.records[1]!, channels: [...file.records[1]!.channels], rect: { ...rect, right: rect.left + 40_000 } })).toThrow('Invalid layer size');
  });
});
