import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { filtersWasmCallCount, loadFiltersWasm, resetFiltersWasmForTests, setFiltersWasmEnabled } from './filtersWasm';
import { multiScaleRetinex, type RetinexOptions } from './retinex';
import type { RgbaImage } from './rgbaImage';

// The interleaved WASM retinex (one [R,G,B,weight] plane, horizontal passes per row, in-place vertical passes,
// one ln of the surround product) against the JS reference, on the parity shapes plus frames large enough that
// every default box radius (up to ~250 px) is far from the image edges and far from tiny-image special cases.

type AlphaKind = 'opaque' | 'holes' | 'ramp' | 'soft';

function synthetic(width: number, height: number, alpha: AlphaKind, seed: number): RgbaImage {
  const data = new Uint8ClampedArray(width * height * 4);
  let s = seed >>> 0;
  const next = () => (s = (Math.imul(s, 1103515245) + 12345) >>> 0) >>> 24;
  for (let p = 0; p < width * height; p += 1) {
    const x = p % width, y = Math.floor(p / width), i = p * 4;
    data[i] = ((x * 255) / Math.max(1, width - 1) + (next() & 31)) & 255;
    data[i + 1] = x > width / 2 ? 230 - (next() & 15) : 20 + (next() & 15);
    data[i + 2] = next();
    data[i + 3] = alpha === 'opaque' ? 255
      : alpha === 'holes' ? (next() < 40 ? 0 : 255)
        : alpha === 'ramp' ? ((x + y * 3) % 7 === 0 ? 0 : next())
          : Math.max(0, Math.min(255, Math.round(510 * (1 - Math.abs(x / Math.max(1, width - 1) - 0.5) * 2))));
  }
  return { width, height, data };
}

function stats(a: ArrayLike<number>, b: ArrayLike<number>) {
  let max = 0, sum = 0, count = 0, alphaMax = 0;
  for (let i = 0; i < a.length; i += 1) {
    const d = Math.abs(a[i]! - b[i]!);
    if (i % 4 === 3) alphaMax = Math.max(alphaMax, d);
    else { max = Math.max(max, d); sum += d; count += 1; }
  }
  return { max, mean: count ? sum / count : 0, alphaMax };
}

function compare(img: RgbaImage, options: RetinexOptions, label: string, failures: string[]): void {
  const before = filtersWasmCallCount();
  const actual = multiScaleRetinex(img, options);
  // Rule 12: the WASM path ran (it did not hand back to JS).
  if (filtersWasmCallCount() !== before + 1) failures.push(`${label} WASM did not run`);
  setFiltersWasmEnabled(false);
  let expected: RgbaImage;
  try { expected = multiScaleRetinex(img, options); } finally { setFiltersWasmEnabled(true); }
  const d = stats(actual.data, expected.data);
  if (d.max > 2 || d.mean > 0.5 || d.alphaMax !== 0) failures.push(`${label} max=${d.max} mean=${d.mean.toFixed(4)} alpha=${d.alphaMax}`);
}

beforeAll(async () => {
  resetFiltersWasmForTests();
  expect(await loadFiltersWasm()).toBe(true);
});

afterEach(() => setFiltersWasmEnabled(true));

describe('filters.wasm interleaved retinex', () => {
  it('matches JS within 2/255 on every parity shape and option set, including r >> image size', () => {
    const failures: string[] = [];
    const options: RetinexOptions[] = [{}, { scales: [3, 9], alpha: 60, beta: 20, clip: 3 }, { scales: [250], clip: 0 },
      { scales: [1, 2, 5, 15, 40, 80, 160, 250, 400] }];
    let cells = 0;
    for (const [w, h] of [[2, 2], [3, 3], [3, 5], [9, 2], [17, 13], [64, 48], [129, 65], [200, 150]] as const) {
      for (const kind of ['opaque', 'holes', 'ramp', 'soft'] as const) {
        for (const [o, option] of options.entries()) {
          compare(synthetic(w, h, kind, w + h * 7 + o), option, `${w}x${h} ${kind} opt${o}`, failures);
          cells += 1;
        }
      }
    }
    expect(failures).toEqual([]);
    expect(cells).toBe(8 * 4 * 4);
  });

  it('matches JS within 2/255 on larger frames with the default scales (odd sizes, all alpha kinds)', () => {
    const failures: string[] = [];
    compare(synthetic(1200, 900, 'opaque', 11), {}, '1200x900 opaque', failures);
    compare(synthetic(1500, 1000, 'ramp', 12), {}, '1500x1000 ramp', failures);
    compare(synthetic(997, 613, 'holes', 13), {}, '997x613 holes', failures);
    compare(synthetic(613, 997, 'soft', 14), {}, '613x997 soft', failures);
    expect(failures).toEqual([]);
  }, 300_000);
});
