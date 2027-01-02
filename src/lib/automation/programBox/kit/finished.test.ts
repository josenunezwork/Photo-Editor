import { describe, expect, it } from 'vitest';

import { readLayerPixels, readPhotoshopFile } from '@/lib/project/photoshopColorModes';

import { isReadWhereItLies, joinPsd, splitPsd } from './container';
import { drawLayers, type Drawable } from './draw';
import { patched, storedPicture, unlike, type Unlike } from './finished';
import { block, photoshopFile } from './photoshopSaved.harness';
import { blankPicture, type Box, type Picture } from './pictures';
import { readFacts, readPixels } from './records';

const ODD_SIZES: readonly (readonly [number, number])[] = [[1, 1], [1, 17], [17, 1], [3, 5], [13, 9], [37, 53], [65, 49]];
const SOFT_VALUES = [0, 1, 63, 127, 128, 191, 254, 255] as const;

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

function makeLayer(name: string, picture: Picture, options: { opacity?: number; blendMode?: Drawable['blendMode'] } = {}): Drawable {
  return {
    name,
    hidden: false,
    opacity: options.opacity ?? 1,
    fillOpacity: 1,
    blendMode: options.blendMode ?? 'normal',
    clipping: false,
    inside: null,
    facts: {},
    isStale: false,
    pixels: () => picture,
    coverage: () => null,
  };
}

function plainPatched(base: Picture, layers: readonly Drawable[], places: readonly Box[]): Picture {
  const out: Picture = { ...base, data: base.data.slice() };
  const merged = places
    .map(({ bottom, left, right, top }) => ({ left: Math.max(0, Math.floor(left)), top: Math.max(0, Math.floor(top)), right: Math.min(base.width, Math.ceil(right)), bottom: Math.min(base.height, Math.ceil(bottom)) }))
    .filter(({ bottom, left, right, top }) => right > left && bottom > top);
  for (let again = true; again;) {
    again = false;
    for (let a = 0; a < merged.length && !again; a += 1) for (let b = a + 1; b < merged.length; b += 1) {
      const one = merged[a]!, two = merged[b]!;
      if (one.left > two.right || two.left > one.right || one.top > two.bottom || two.top > one.bottom) continue;
      merged.splice(b, 1);
      merged[a] = { left: Math.min(one.left, two.left), top: Math.min(one.top, two.top), right: Math.max(one.right, two.right), bottom: Math.max(one.bottom, two.bottom) };
      again = true;
      break;
    }
  }
  const drawn = drawLayers(blankPicture(base.width, base.height, 0, 0), layers);
  for (const place of merged) for (let y = place.top; y < place.bottom; y += 1) for (let x = place.left; x < place.right; x += 1) {
    const at = (y * base.width + x) * 4;
    out.data[at] = drawn.data[at]!;
    out.data[at + 1] = drawn.data[at + 1]!;
    out.data[at + 2] = drawn.data[at + 2]!;
    out.data[at + 3] = drawn.data[at + 3]!;
  }
  return out;
}

describe('the finished picture against the layers', () => {
  it('looks at every pixel, whole, half clear and clear, with the numbers of the plain way', () => {
    for (const [width, height] of [[1, 1], [37, 50], [64, 32], ...ODD_SIZES] as const) for (const covers of [[255], [0], [0, 255], [0, 1, 128, 254, 255], SOFT_VALUES]) {
      const one = noise(width, height, 7, covers), near = { ...one, data: one.data.map((value, at) => (at % 4 === 3 || at % 64 < 40 ? value : 255 - value)) };
      const flipped = { ...one, data: Uint8ClampedArray.from(one.data, (value, at) => (at % 4 === 3 ? value : (value + 128) % 256)) };
      const edge = { ...one, data: one.data.slice() };
      for (let x = 0; x < width; x += 1) for (const y of [0, height - 1]) { const at = (y * width + x) * 4; edge.data[at] = 255 - edge.data[at]!; edge.data[at + 3] = 255; }
      for (let y = 0; y < height; y += 1) for (const x of [0, width - 1]) { const at = (y * width + x) * 4; edge.data[at + 1] = 255 - edge.data[at + 1]!; edge.data[at + 3] = 255; }
      for (const other of [one, near, flipped, edge, noise(width, height, 11, covers)]) expect(unlike(one, other)).toEqual(plainly(one, other));
    }
  });

  it('sees one changed place, also in the last row and the last column', () => {
    const one = noise(50, 50, 3, [255]), other = { ...one, data: one.data.slice() };
    for (let y = 34; y < 50; y += 1) for (let x = 34; x < 50; x += 1) other.data.set([0, 1, 2].map((channel) => (one.data[(y * 50 + x) * 4 + channel]! + 128) % 256), (y * 50 + x) * 4);
    expect(unlike(one, other).boxes).toContainEqual({ left: 32, top: 32, right: 48, bottom: 48 });
  });

  it('holds the exact difference and cell-count boundaries', () => {
    const base = { width: 16, height: 16, left: 0, top: 0, data: new Uint8ClampedArray(16 * 16 * 4).fill(255) };
    const atTwenty = { ...base, data: base.data.slice() };
    for (let i = 0; i < 256; i += 1) atTwenty.data[i * 4] = 235;
    expect(unlike(base, atTwenty)).toEqual(plainly(base, atTwenty));
    expect(unlike(base, atTwenty).boxes).toEqual([]);
    const eightyFour = { ...base, data: base.data.slice() }, eightyFive = { ...base, data: base.data.slice() };
    for (let i = 0; i < 84; i += 1) { eightyFour.data[i * 4] = 234; eightyFive.data[i * 4] = 234; }
    eightyFive.data[84 * 4] = 234;
    expect(unlike(base, eightyFour)).toEqual(plainly(base, eightyFour));
    expect(unlike(base, eightyFour).boxes).toEqual([]);
    expect(unlike(base, eightyFive)).toEqual(plainly(base, eightyFive));
    expect(unlike(base, eightyFive).boxes).toEqual([{ left: 0, top: 0, right: 16, bottom: 16 }]);
  });
});

describe('patched regions', () => {
  it('matches the plain reference bit-for-bit across odd sizes, place layouts and semi-transparent layers without mutating base', () => {
    for (const [width, height] of ODD_SIZES) {
      const base = noise(width, height, 17, SOFT_VALUES);
      const before = base.data.slice();
      const under = noise(width, height, 23, SOFT_VALUES);
      const over: Picture = { ...noise(width, height, 29, SOFT_VALUES), left: -2, top: -1 };
      const top = noise(width, height, 31, [0, 63, 128, 191, 255]);
      const layers: Drawable[] = [
        makeLayer('Under', under, { opacity: 0.75 }),
        makeLayer('Over', over, { opacity: 0.6, blendMode: 'multiply' }),
        makeLayer('Top', top, { opacity: 0.4 }),
      ];
      const placeSets: Box[][] = [
        [],
        [{ left: 0, top: 0, right: width, bottom: height }],
        [{ left: -5, top: -4, right: width + 7, bottom: height + 6 }],
        [{ left: -10, top: -10, right: -1, bottom: -1 }, { left: width + 1, top: height + 1, right: width + 5, bottom: height + 5 }, { left: 3, top: 3, right: 3, bottom: 5 }, { left: 4, top: 4, right: 2, bottom: 6 }],
        [{ left: 0.2, top: 0.7, right: Math.min(width, 4.1), bottom: Math.min(height, 5.9) }],
        [
          { left: 0, top: 0, right: Math.ceil(width / 2), bottom: Math.ceil(height / 2) },
          { left: Math.ceil(width / 2), top: Math.ceil(height / 2), right: width, bottom: height },
        ],
        [
          { left: 0, top: 0, right: Math.max(1, Math.floor(width / 3)), bottom: Math.max(1, Math.floor(height / 3)) },
          { left: Math.max(0, Math.floor(width / 3) - 1), top: Math.max(0, Math.floor(height / 3) - 1), right: Math.min(width, Math.floor(width * 2 / 3)), bottom: Math.min(height, Math.floor(height * 2 / 3)) },
          { left: Math.min(width, Math.floor(width * 2 / 3)), top: 0, right: width, bottom: Math.max(1, Math.floor(height / 2)) },
        ],
        [
          { left: 0, top: 0, right: 1, bottom: 1 },
          { left: width - 1, top: height - 1, right: width, bottom: height },
        ],
      ];
      for (const places of placeSets) {
        const actual = patched(base, layers, places);
        const expected = plainPatched(base, layers, places);
        expect(actual.data).not.toBe(base.data);
        expect(base.data).toEqual(before);
        expect(actual.width).toBe(base.width);
        expect(actual.height).toBe(base.height);
        expect(actual.left).toBe(base.left);
        expect(actual.top).toBe(base.top);
        expect(actual.data).toEqual(expected.data);
      }
    }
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
