import { describe, expect, it } from 'vitest';

import { medianCut, medianCutPalette, type QuantizeImage, type QuantizeOptions } from './medianCut';
import { floydSteinbergDither } from './pixelOps/floydSteinberg';

// Reference: the original Map-based implementation, kept verbatim for parity.
interface Bucket {
  key: number; // 15-bit packed quantized colour
  r: number; // count-weighted average channels (0..255)
  g: number;
  b: number;
  count: number;
}

interface Box {
  buckets: Bucket[];
  count: number;
}

const packKey = (r: number, g: number, b: number): number => ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);

function buildBuckets(data: Uint8ClampedArray, count: number): Bucket[] {
  const map = new Map<number, { r: number; g: number; b: number; count: number }>();
  for (let i = 0; i < count; i += 1) {
    if (data[i * 4 + 3] === 0) continue; // skip fully transparent
    const r = data[i * 4];
    const g = data[i * 4 + 1];
    const b = data[i * 4 + 2];
    const key = packKey(r, g, b);
    const e = map.get(key);
    if (e) {
      e.r += r;
      e.g += g;
      e.b += b;
      e.count += 1;
    } else {
      map.set(key, { r, g, b, count: 1 });
    }
  }
  const buckets: Bucket[] = [];
  for (const [key, e] of map) {
    buckets.push({ key, r: e.r / e.count, g: e.g / e.count, b: e.b / e.count, count: e.count });
  }
  return buckets;
}

function boxOf(buckets: Bucket[]): Box {
  let count = 0;
  for (const b of buckets) count += b.count;
  return { buckets, count };
}

/** Longest channel range of a box: returns [channel, range]. */
function widestChannel(box: Box): [number, number] {
  let minR = Infinity;
  let maxR = -Infinity;
  let minG = Infinity;
  let maxG = -Infinity;
  let minB = Infinity;
  let maxB = -Infinity;
  for (const e of box.buckets) {
    if (e.r < minR) minR = e.r;
    if (e.r > maxR) maxR = e.r;
    if (e.g < minG) minG = e.g;
    if (e.g > maxG) maxG = e.g;
    if (e.b < minB) minB = e.b;
    if (e.b > maxB) maxB = e.b;
  }
  const rangeR = maxR - minR;
  const rangeG = maxG - minG;
  const rangeB = maxB - minB;
  if (rangeR >= rangeG && rangeR >= rangeB) return [0, rangeR];
  if (rangeG >= rangeB) return [1, rangeG];
  return [2, rangeB];
}

/**
 * Quantize an image to an adaptive palette. Returns the quantized image and the
 * palette. Input is not mutated; alpha is preserved.
 */
function referenceMedianCut(img: QuantizeImage, options: QuantizeOptions = {}): { image: QuantizeImage; palette: Array<[number, number, number]> } {
  const { width, height, data } = img;
  const out: QuantizeImage = { width, height, data: new Uint8ClampedArray(data) };
  const colors = Math.max(2, Math.min(256, Math.floor(options.colors ?? 16)));
  const n = width * height;

  const buckets = buildBuckets(data, n);
  if (buckets.length === 0) {
    return { image: out, palette: [] };
  }

  // Recursive median-cut: split the widest box until we reach `colors` boxes.
  const boxes: Box[] = [boxOf(buckets)];
  while (boxes.length < colors) {
    // Choose the splittable box (>1 bucket) with the widest channel range.
    let target = -1;
    let bestRange = -1;
    for (let i = 0; i < boxes.length; i += 1) {
      if (boxes[i].buckets.length < 2) continue;
      const [, range] = widestChannel(boxes[i]);
      if (range > bestRange) {
        bestRange = range;
        target = i;
      }
    }
    if (target < 0) break; // nothing left to split

    const box = boxes[target];
    const [channel] = widestChannel(box);
    const sorted = box.buckets
      .slice()
      .sort((p, q) => (channel === 0 ? p.r - q.r : channel === 1 ? p.g - q.g : p.b - q.b));

    // Split at the count-weighted median.
    const half = box.count / 2;
    let acc = 0;
    let splitIndex = 0;
    for (let i = 0; i < sorted.length; i += 1) {
      acc += sorted[i].count;
      if (acc >= half) {
        splitIndex = i + 1;
        break;
      }
    }
    // Guarantee both halves are non-empty.
    if (splitIndex <= 0) splitIndex = 1;
    if (splitIndex >= sorted.length) splitIndex = sorted.length - 1;

    const left = boxOf(sorted.slice(0, splitIndex));
    const right = boxOf(sorted.slice(splitIndex));
    boxes.splice(target, 1, left, right);
  }

  // Palette = count-weighted average per box; map each bucket key → palette index.
  const palette: Array<[number, number, number]> = [];
  const keyToPalette = new Map<number, number>();
  boxes.forEach((box, paletteIndex) => {
    let sr = 0;
    let sg = 0;
    let sb = 0;
    let c = 0;
    for (const e of box.buckets) {
      sr += e.r * e.count;
      sg += e.g * e.count;
      sb += e.b * e.count;
      c += e.count;
      keyToPalette.set(e.key, paletteIndex);
    }
    const safe = c > 0 ? c : 1;
    palette.push([Math.round(sr / safe), Math.round(sg / safe), Math.round(sb / safe)]);
  });

  // Map pixels through the palette (transparent pixels keep their original RGB).
  for (let i = 0; i < n; i += 1) {
    if (data[i * 4 + 3] === 0) continue;
    const key = packKey(data[i * 4], data[i * 4 + 1], data[i * 4 + 2]);
    const pi = keyToPalette.get(key);
    if (pi === undefined) continue;
    const [r, g, b] = palette[pi];
    out.data[i * 4] = r;
    out.data[i * 4 + 1] = g;
    out.data[i * 4 + 2] = b;
  }

  return { image: out, palette };
}

function noisy(width: number, height: number, seed: number, alphaHoles: boolean): QuantizeImage {
  const data = new Uint8ClampedArray(width * height * 4);
  let s = seed >>> 0;
  const rnd = () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s >>> 24;
  };
  for (let i = 0; i < width * height; i += 1) {
    data[i * 4] = (rnd() + (i % width)) & 255;
    data[i * 4 + 1] = rnd();
    data[i * 4 + 2] = (rnd() >> 1) + 40;
    data[i * 4 + 3] = alphaHoles && rnd() < 40 ? 0 : 255;
  }
  return { width, height, data };
}

describe('medianCut parity with the Map-based reference', () => {
  const cases: Array<[number, number, number, boolean, QuantizeOptions]> = [
    [64, 48, 1, false, { colors: 16 }],
    [97, 33, 2, true, { colors: 5 }],
    [128, 128, 3, true, { colors: 256 }],
    [50, 50, 4, false, {}],
    [8, 8, 5, true, { colors: 2 }],
  ];
  for (const [w, h, seed, holes, opts] of cases) {
    it('matches palette and image for ' + w + 'x' + h + ' seed ' + seed, () => {
      const img = noisy(w, h, seed, holes);
      const ref = referenceMedianCut(img, opts);
      const got = medianCut(img, opts);
      expect(got.palette).toEqual(ref.palette);
      expect(Array.from(got.image.data)).toEqual(Array.from(ref.image.data));
      expect(medianCutPalette(img, opts)).toEqual(ref.palette);
    });
  }

  it('returns an empty palette for a fully transparent image', () => {
    const img = { width: 4, height: 4, data: new Uint8ClampedArray(64) };
    expect(medianCutPalette(img)).toEqual([]);
    expect(medianCut(img).palette).toEqual([]);
  });

  it('floydSteinbergDither only uses colours of the reference palette', () => {
    const img = noisy(40, 40, 9, true);
    const ref = referenceMedianCut(img, { colors: 8 }).palette.map((p) => p.join(','));
    const out = floydSteinbergDither(img, { colors: 8 });
    for (let i = 0; i < 1600; i += 1) {
      if (img.data[i * 4 + 3] === 0) continue;
      expect(ref).toContain([out.data[i * 4], out.data[i * 4 + 1], out.data[i * 4 + 2]].join(','));
    }
  });
});
