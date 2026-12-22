import { describe, expect, it, vi } from 'vitest';

import { scanForTrim, startingTrimBasis, trimResult, type ReadTrimRegion, type TrimSettings } from './trimScan';

type Pixel = readonly [number, number, number, number];
interface Picture { data: Uint8Array; height: number; width: number }

function picture(width: number, height: number, at: (x: number, y: number) => Pixel): Picture {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) data.set(at(x, y), (y * width + x) * 4);
  return { data, height, width };
}

function reader(source: Picture): ReadTrimRegion {
  return async (rect) => {
    const out = new Uint8Array(rect.w * rect.h * 4);
    for (let y = 0; y < rect.h; y += 1) {
      const from = ((rect.y + y) * source.width + rect.x) * 4;
      out.set(source.data.subarray(from, from + rect.w * 4), y * rect.w * 4);
    }
    return out;
  };
}

const ALL = { bottom: true, left: true, right: true, top: true };
const settings = (over: Partial<TrimSettings> = {}): TrimSettings => ({ basis: 'top-left', margin: 0, sides: ALL, tolerance: 0, ...over });
const WHITE: Pixel = [255, 255, 255, 255];
const RED: Pixel = [200, 0, 0, 255];
const product = (x: number, y: number) => x >= 5 && x < 12 && y >= 3 && y < 6;

async function scan(source: Picture) {
  const result = await scanForTrim(source, reader(source));
  if (!result) throw new Error('expected a scan');
  return result;
}

describe('trim scan', () => {
  it('frames a product on a plain color exactly', async () => {
    const result = await scan(picture(20, 10, (x, y) => product(x, y) ? RED : WHITE));
    expect(trimResult(result, settings())).toEqual({ kind: 'trim', rect: { height: 3, width: 7, x: 5, y: 3 } });
    expect(startingTrimBasis(result)).toBe('top-left');
  });

  it('frames a cut-out by its transparent pixels, whatever color they hide', async () => {
    const result = await scan(picture(20, 10, (x, y) => product(x, y) ? RED : [x * 9, y * 9, 77, 0]));
    const expected = { kind: 'trim', rect: { height: 3, width: 7, x: 5, y: 3 } };
    expect(trimResult(result, settings({ basis: 'transparent' }))).toEqual(expected);
    expect(trimResult(result, settings({ basis: 'top-left' }))).toEqual(expected);
    expect(startingTrimBasis(result)).toBe('transparent');
  });

  it('matches the border within the tolerance and no further', async () => {
    const result = await scan(picture(20, 10, (x, y) => product(x, y) ? RED : (x + y) % 2 ? [249, 255, 255, 255] : WHITE));
    expect(trimResult(result, settings({ tolerance: 5 })).kind).toBe('nothing');
    expect(trimResult(result, settings({ tolerance: 6 }))).toEqual({ kind: 'trim', rect: { height: 3, width: 7, x: 5, y: 3 } });
  });

  it('uses the chosen corner when the two borders differ', async () => {
    const result = await scan(picture(10, 4, (x) => x < 3 ? WHITE : x < 6 ? RED : [0, 0, 0, 255]));
    expect(trimResult(result, settings({ basis: 'top-left' }))).toEqual({ kind: 'trim', rect: { height: 4, width: 7, x: 3, y: 0 } });
    expect(trimResult(result, settings({ basis: 'bottom-right' }))).toEqual({ kind: 'trim', rect: { height: 4, width: 6, x: 0, y: 0 } });
  });

  it('keeps the sides that are off, and stops a margin at the edge of the photo', async () => {
    const result = await scan(picture(20, 10, (x, y) => product(x, y) ? RED : WHITE));
    expect(trimResult(result, settings({ sides: { ...ALL, left: false, bottom: false } }))).toEqual({ kind: 'trim', rect: { height: 7, width: 12, x: 0, y: 3 } });
    expect(trimResult(result, settings({ margin: 4 }))).toEqual({ kind: 'trim', rect: { height: 10, width: 15, x: 1, y: 0 } });
    expect(trimResult(result, settings({ margin: 50 })).kind).toBe('nothing');
    expect(trimResult(result, settings({ sides: { bottom: false, left: false, right: false, top: false } })).kind).toBe('nothing');
  });

  it('refuses a photo with no border and a photo that is all border', async () => {
    expect(trimResult(await scan(picture(6, 6, (x, y) => [x * 40, y * 40, 0, 255])), settings()).kind).toBe('nothing');
    const blank = await scan(picture(6, 6, () => WHITE));
    expect(trimResult(blank, settings()).kind).toBe('blank');
    expect(trimResult(blank, settings({ basis: 'transparent' })).kind).toBe('nothing');
  });

  it('gives the same answer when a large photo is read in strips', async () => {
    const width = 2_000;
    const source = picture(width, 1_200, (x, y) => x >= 400 && x < 1_500 && y >= 100 && y < 1_150 ? RED : WHITE);
    const read = vi.fn(reader(source));
    const result = await scanForTrim(source, read);
    expect(read.mock.calls.length).toBe(4);
    expect(trimResult(result!, settings())).toEqual({ kind: 'trim', rect: { height: 1_050, width: 1_100, x: 400, y: 100 } });
  });

  it('gives no answer from a photo it could only partly read', async () => {
    const source = picture(8, 8, () => WHITE);
    const read = reader(source);
    expect(await scanForTrim(source, async (rect) => rect.w === 1 ? read(rect) : null)).toBeNull();
    expect(await scanForTrim(source, async () => null)).toBeNull();
  });
});
