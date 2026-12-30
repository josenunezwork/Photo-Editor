import { describe, expect, it, vi } from 'vitest';
import { enlargeWithDetail } from '@/ui/canvas/pixelOps/detailUpscaleClient';
import { detailSourceRows, enlargeBand } from './detailUpscale';

type Rgba = [r: number, g: number, b: number, alpha: number];
interface Picture { width: number; height: number; at: (x: number, y: number) => Rgba }

/** The nearest half float, for the plain numbers used here. */
function half(value: number): number {
  if (value === 0) return 0;
  const exponent = Math.floor(Math.log2(value));
  return Math.round(((value / 2 ** exponent - 1) + exponent + 15) * 1024);
}
const number = (bits: number) => (bits === 0 ? 0 : (1 + (bits & 1023) / 1024) * 2 ** ((bits >> 10) - 15));

function pixelsOf({ width, height, at }: Picture): Uint16Array<ArrayBuffer> {
  return Uint16Array.from({ length: width * height * 4 }, (_, i) => half(at(Math.floor(i / 4) % width, Math.floor(i / 4 / width))[i % 4]!));
}

/** The whole larger picture, made in bands of `bandRows`. */
function enlarge(photo: Picture, scale: number, crispness = 0.5, bandRows = 512): Picture {
  const pixels = pixelsOf(photo);
  const width = photo.width * scale;
  const height = photo.height * scale;
  const made = new Uint16Array(width * height * 4);
  for (let top = 0; top < height; top += bandRows) {
    const band = { width: photo.width, height: photo.height, targetWidth: width, targetHeight: height, crispness, top, bottom: Math.min(height, top + bandRows) };
    const [first, end] = detailSourceRows(band);
    const tiles = enlargeBand({ ...band, pixels: pixels.slice(first * photo.width * 4, end * photo.width * 4) },
      (values, target, at) => { target.set(Array.from(values, half), at); });
    let tile = tiles.next();
    while (!tile.done) tile = tiles.next();
    for (let y = top; y < band.bottom; y += 1) made.set(tile.value.subarray((band.bottom - 1 - y) * width * 4, (band.bottom - y) * width * 4), y * width * 4);
  }
  return { width, height, at: (x, y) => Array.from(made.subarray((y * width + x) * 4, (y * width + x) * 4 + 4), number) as Rgba };
}

function largestDifference(a: Picture, b: Picture): number {
  let most = 0;
  for (let y = 0; y < a.height; y += 1) for (let x = 0; x < a.width; x += 1) {
    const other = b.at(x, y);
    // As the eye steps through tones: 1/255 is one step of an 8-bit picture.
    a.at(x, y).forEach((value, c) => { most = Math.max(most, Math.abs(Math.sqrt(value) - Math.sqrt(other[c]!))); });
  }
  return most;
}

/** A slanted edge, soft over `soft` pixels. */
const edge = (width: number, height: number, scale = 1): Picture => ({
  width, height,
  at: (x, y) => {
    const t = Math.max(0, Math.min(1, ((x + 0.5) / scale - (y + 0.5) / scale * 1.15 - width / scale * 0.1) * 0.7 + 0.5));
    return [0.02 + 0.8 * t, 0.03 + 0.4 * t, 0.06 + 0.2 * t, 1];
  },
});

describe('Detail', () => {
  it('shows no seam, whichever bands and tiles the picture is made in', () => {
    const photo = edge(320, 60);
    const whole = enlarge(photo, 3);
    expect(largestDifference(enlarge(photo, 3, 0.5, 50), whole)).toBeLessThan(1.5 / 255);
    // Mirrored, the tiles meet elsewhere in the photo.
    const mirrored = enlarge({ ...photo, at: (x, y) => photo.at(photo.width - 1 - x, y) }, 3);
    expect(largestDifference({ ...mirrored, at: (x, y) => mirrored.at(mirrored.width - 1 - x, y) }, whole)).toBeLessThan(1.5 / 255);
  });

  it('draws a slanted edge closer to the real one than plain enlarging, with no halo and the same colors', () => {
    const photo = edge(32, 32);
    const real = edge(128, 128, 4);
    const plain: Picture = { width: 128, height: 128, at: (x, y) => {
      const [sx, sy] = [x, y].map((v) => Math.max(0, Math.min(31, (v + 0.5) / 4 - 0.5))) as [number, number];
      const [x0, y0] = [Math.floor(sx), Math.floor(sy)];
      const corners = [[x0, y0], [Math.min(31, x0 + 1), y0], [x0, Math.min(31, y0 + 1)], [Math.min(31, x0 + 1), Math.min(31, y0 + 1)]].map(([cx, cy]) => photo.at(cx!, cy!));
      const [fx, fy] = [sx - x0, sy - y0];
      return corners[0]!.map((_, c) => (corners[0]![c]! * (1 - fx) + corners[1]![c]! * fx) * (1 - fy) + (corners[2]![c]! * (1 - fx) + corners[3]![c]! * fx) * fy) as Rgba;
    } };
    const error = (picture: Picture) => {
      let sum = 0;
      for (let y = 0; y < 128; y += 1) for (let x = 0; x < 128; x += 1) sum += (Math.sqrt(picture.at(x, y)[0]) - Math.sqrt(real.at(x, y)[0])) ** 2;
      return sum;
    };
    const detail = enlarge(photo, 4, 1);
    expect(error(detail)).toBeLessThan(error(plain) * 0.7);
    for (let y = 0; y < 128; y += 1) for (let x = 0; x < 128; x += 1) {
      const [r, g, b, alpha] = detail.at(x, y);
      expect(r).toBeGreaterThan(0.0199);
      expect(r).toBeLessThan(0.8205);
      expect(alpha).toBe(1);
      if (r < 0.0201) expect([g, b].map((value) => Math.round(value * 100))).toEqual([3, 6]);
    }
  });

  it('keeps what 8 bits cannot hold, and the color under clear pixels', () => {
    // Steps of a tenth of an 8-bit level, and a light four times brighter than white.
    const deep = enlarge({ width: 24, height: 8, at: (x) => (x < 20 ? [0.5 + x / 2550, 0.5, 0.5, 1] : [4, 4, 4, 1]) }, 2);
    const tones = new Set(Array.from({ length: 30 }, (_, x) => deep.at(x, 8)[0]));
    expect(tones.size).toBeGreaterThan(8);
    expect(deep.at(46, 8)).toEqual([4, 4, 4, 1]);

    const cutOut = enlarge({ width: 24, height: 24, at: (x, y) => [0.75, 0.5, 0.25, x > 5 && x < 18 && y > 5 && y < 18 ? 1 : 0] }, 2);
    for (let x = 0; x < 48; x += 1) expect(cutOut.at(x, 24).slice(0, 3).map((value) => value.toFixed(2))).toEqual(['0.75', '0.50', '0.25']);
    expect(cutOut.at(2, 24)[3]).toBe(0);
    expect(cutOut.at(24, 24)[3]).toBe(1);
  });

  it('cleans 8x8 JPEG-like block seams in flat areas without inventing pattern on smooth ramps', () => {
    const blocky: Picture = {
      width: 32, height: 32,
      at: (x, y) => {
        // Two flat 8x8 blocks with a small JPEG-like step on the x=8 boundary (about 4 sRGB steps).
        const base = x < 8 ? 0.25 : x < 16 ? 0.268 : 0.268;
        const ramp = y * 0.0005;
        return [base + ramp, base + ramp, base + ramp, 1];
      },
    };
    const enlarged = enlarge(blocky, 2, 0.5);
    // Across the x=8 boundary (at output x=15..16), the step is softened rather than sharpened.
    const jump = Math.abs(Math.sqrt(enlarged.at(16, 32)[0]) - Math.sqrt(enlarged.at(15, 32)[0]));
    const rawJump = Math.abs(Math.sqrt(0.268) - Math.sqrt(0.25));
    expect(jump).toBeLessThan(rawJump * 0.65);
    // Flat interior stays completely calm.
    expect(Math.abs(enlarged.at(24, 32)[0] - enlarged.at(25, 32)[0])).toBeLessThan(0.002);
  });

  it('shows no tile or band seam on layers with partial transparency', () => {
    const base = edge(360, 48);
    // Single clear pixel at (0, 0) makes Tile 0 non-opaque while Tile 1 stays opaque across x = 512.
    const oneClear: Picture = {
      ...base,
      at: (x, y) => (x === 0 && y === 0 ? [0.2, 0.2, 0.2, 0] : base.at(x, y)),
    };
    const enlarged = enlarge(oneClear, 3, 0.5, 512);
    const opaqueRef = enlarge(base, 3, 0.5, 512);
    // Far from (0, 0), especially across the Tile 0 / Tile 1 seam at x = 511..512, RGB must match the opaque run.
    let maxSeamDiff = 0;
    for (let y = 0; y < enlarged.height; y += 1) {
      for (let x = 480; x < 544; x += 1) {
        const a = enlarged.at(x, y), b = opaqueRef.at(x, y);
        for (let c = 0; c < 3; c += 1) maxSeamDiff = Math.max(maxSeamDiff, Math.abs(Math.sqrt(a[c]!) - Math.sqrt(b[c]!)));
      }
    }
    expect(maxSeamDiff).toBeLessThan(0.5 / 255);
  });

  it('does not corrupt premultiplied RGB on semi-transparent layers along 8 px boundaries', () => {
    const cases: readonly [rgb: number, aLeft: number, aRight: number][] = [
      [0.5, 0.0002, 0.002],
      [0.8, 0.0005, 0.0025],
      [0.5, 0.05, 0.08],
    ];
    for (const [rgb, aLeft, aRight] of cases) {
      const layer: Picture = {
        width: 32, height: 32,
        at: (x) => [rgb, rgb, rgb, x < 8 ? aLeft : aRight],
      };
      const enlarged = enlarge(layer, 2, 0.5);
      let maxErr = 0;
      for (let y = 4; y < 60; y += 1) {
        for (let x = 4; x < 60; x += 1) {
          const [r, g, b] = enlarged.at(x, y);
          maxErr = Math.max(maxErr, Math.abs(r - rgb), Math.abs(g - rgb), Math.abs(b - rgb));
        }
      }
      expect(maxErr).toBeLessThan(0.005);
    }
  });

  it('does without workers where none start, and stops when one breaks or the person cancels', async () => {
    const pixels = pixelsOf(edge(8, 8));
    const run = (createWorker: () => Worker, signal = new AbortController().signal) => {
      const onBand = vi.fn().mockResolvedValue(undefined);
      return { onBand, done: enlargeWithDetail({ width: 8, height: 8, targetWidth: 16, targetHeight: 16, crispness: 0.5, pixels, signal, onBand, createWorker }) };
    };
    const refused = run(() => { throw new Error('No workers here.'); });
    await refused.done;
    expect(refused.onBand).toHaveBeenCalledExactlyOnceWith({ top: 0, height: 16, pixels: expect.any(Uint16Array) as Uint16Array });

    const terminate = vi.fn();
    const worker = (answer: (fake: Worker) => void) => () => {
      const fake = { terminate, postMessage: () => { answer(fake); } } as unknown as Worker;
      queueMicrotask(() => fake.onmessage?.({ data: 'ready' } as MessageEvent));
      return fake;
    };
    await expect(run(worker((fake) => fake.onmessage?.({ data: 'failed' } as MessageEvent))).done).rejects.toThrow('Detail stopped');
    const cancel = new AbortController();
    await expect(run(worker(() => { cancel.abort(); }), cancel.signal).done).rejects.toThrow('aborted');
    expect(terminate).toHaveBeenCalledTimes(2);
  });
});
