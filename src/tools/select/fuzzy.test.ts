import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  computeWandSelection,
  fuzzySelect,
  selectByColor,
  type FuzzySelectOptions,
  type PixelBuffer,
  type SelectByColorReference,
} from './fuzzy';
import { createWandPreviewScheduler, wandSamplePoint } from './wandPreviewScheduler';
import { boundsFromMask, type SelectionBounds } from '@/model/Selection';
import type { SelectCriterion } from '@/model/ToolValueTypes';

// --- helpers -----------------------------------------------------------------

type RGBA = [number, number, number, number];

const BLACK: RGBA = [0, 0, 0, 255];
const WHITE: RGBA = [255, 255, 255, 255];

/** Build a {width,height,data:Uint8Array RGBA} buffer from a 2D array of pixels (row-major). */
function makeBuffer(rows: RGBA[][]): PixelBuffer {
  const height = rows.length;
  const width = rows[0].length;
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const px = rows[y][x];
      const base = (y * width + x) * 4;
      data[base] = px[0];
      data[base + 1] = px[1];
      data[base + 2] = px[2];
      data[base + 3] = px[3];
    }
  }
  return { width, height, data };
}

/** Read selection coverage at a pixel coordinate. */
function at(sel: { width: number; data: Float32Array }, x: number, y: number): number {
  return sel.data[y * sel.width + x] ?? 0;
}

const baseOptions: FuzzySelectOptions = {
  threshold: 0,
  criterion: 'composite',
  antialias: false,
  diagonal: false,
};

// A 4x4 split down the middle: columns 0-1 black, columns 2-3 white.
function splitBuffer(): PixelBuffer {
  return makeBuffer([
    [BLACK, BLACK, WHITE, WHITE],
    [BLACK, BLACK, WHITE, WHITE],
    [BLACK, BLACK, WHITE, WHITE],
    [BLACK, BLACK, WHITE, WHITE],
  ]);
}

// -----------------------------------------------------------------------------

describe('fuzzySelect — contiguous flood fill', () => {
  it('selects exactly the seeded color region (left black half)', () => {
    const buf = splitBuffer();
    const sel = fuzzySelect(buf, 0, 0, baseOptions);

    // Left two columns selected fully.
    for (let y = 0; y < 4; y += 1) {
      expect(at(sel, 0, y)).toBe(1);
      expect(at(sel, 1, y)).toBe(1);
    }
    // Right two columns (white) not selected.
    for (let y = 0; y < 4; y += 1) {
      expect(at(sel, 2, y)).toBe(0);
      expect(at(sel, 3, y)).toBe(0);
    }
  });

  it('selects the white region when seeding inside it', () => {
    const buf = splitBuffer();
    const sel = fuzzySelect(buf, 3, 2, baseOptions);

    for (let y = 0; y < 4; y += 1) {
      expect(at(sel, 2, y)).toBe(1);
      expect(at(sel, 3, y)).toBe(1);
      expect(at(sel, 0, y)).toBe(0);
      expect(at(sel, 1, y)).toBe(0);
    }
  });

  it('reports bounds covering only the selected region', () => {
    const buf = splitBuffer();
    const sel = fuzzySelect(buf, 0, 0, baseOptions);
    expect(sel.bounds).toEqual({ x: 0, y: 0, w: 2, h: 4 });
  });

  it('produces a mask matching the source dimensions', () => {
    const buf = splitBuffer();
    const sel = fuzzySelect(buf, 0, 0, baseOptions);
    expect(sel.width).toBe(4);
    expect(sel.height).toBe(4);
    expect(sel.data.length).toBe(16);
  });
});

describe('fuzzySelect — threshold behavior', () => {
  it('threshold 0 only matches the exact seed color (no near matches)', () => {
    // Seed black; a near-black pixel differs by 10/255 > 0 threshold.
    const NEAR_BLACK: RGBA = [10, 10, 10, 255];
    const buf = makeBuffer([
      [BLACK, NEAR_BLACK, WHITE, WHITE],
      [BLACK, NEAR_BLACK, WHITE, WHITE],
      [BLACK, NEAR_BLACK, WHITE, WHITE],
      [BLACK, NEAR_BLACK, WHITE, WHITE],
    ]);
    const sel = fuzzySelect(buf, 0, 0, { ...baseOptions, threshold: 0 });
    // Only the exact black column survives.
    for (let y = 0; y < 4; y += 1) {
      expect(at(sel, 0, y)).toBe(1);
      expect(at(sel, 1, y)).toBe(0);
    }
  });

  it('a larger threshold pulls in near-color neighbors', () => {
    const NEAR_BLACK: RGBA = [10, 10, 10, 255];
    const buf = makeBuffer([
      [BLACK, NEAR_BLACK, WHITE, WHITE],
      [BLACK, NEAR_BLACK, WHITE, WHITE],
      [BLACK, NEAR_BLACK, WHITE, WHITE],
      [BLACK, NEAR_BLACK, WHITE, WHITE],
    ]);
    // threshold 20 (=20/255) comfortably covers diff of 10/255.
    const sel = fuzzySelect(buf, 0, 0, { ...baseOptions, threshold: 20 });
    for (let y = 0; y < 4; y += 1) {
      expect(at(sel, 0, y)).toBe(1);
      expect(at(sel, 1, y)).toBe(1);
    }
    // White is still well beyond the threshold.
    expect(at(sel, 2, 0)).toBe(0);
  });

  it('threshold at the exact diff boundary still selects (diff <= threshold)', () => {
    // diff of exactly 10/255 with threshold option 10 -> 10/255 <= 10/255 selects.
    const NEAR_BLACK: RGBA = [10, 0, 0, 255];
    const buf = makeBuffer([
      [BLACK, NEAR_BLACK],
      [BLACK, NEAR_BLACK],
    ]);
    const sel = fuzzySelect(buf, 0, 0, { ...baseOptions, threshold: 10 });
    expect(at(sel, 1, 0)).toBe(1);
    expect(at(sel, 1, 1)).toBe(1);
  });

  it('full threshold (255) selects every contiguous pixel', () => {
    const buf = splitBuffer();
    const sel = fuzzySelect(buf, 0, 0, { ...baseOptions, threshold: 255 });
    for (let i = 0; i < sel.data.length; i += 1) {
      expect(sel.data[i]).toBe(1);
    }
  });
});

describe('fuzzySelect — contiguity vs diagonal option', () => {
  // Two isolated single-pixel black islands with a clear gap between them; the
  // rest is white. A contiguous fill from one island must never reach the other.
  function islandBuffer(): PixelBuffer {
    return makeBuffer([
      [BLACK, WHITE, WHITE, WHITE],
      [WHITE, WHITE, WHITE, WHITE],
      [WHITE, WHITE, WHITE, WHITE],
      [WHITE, WHITE, WHITE, BLACK],
    ]);
  }

  it('fills only the contiguous island, never the disconnected same-color one (diagonal=false)', () => {
    const sel = fuzzySelect(islandBuffer(), 0, 0, { ...baseOptions, diagonal: false });
    expect(at(sel, 0, 0)).toBe(1); // seed island
    expect(at(sel, 3, 3)).toBe(0); // disconnected island stays unselected
    expect(sel.bounds).toEqual({ x: 0, y: 0, w: 1, h: 1 });
  });

  it('diagonal=true terminates on a bounded region (regression: used to overflow the queue)', () => {
    // Previously the diagonal expansion re-enqueued non-matching boundary pixels unboundedly until the
    // queue array overflowed with "RangeError: Invalid array length". The seed-reject guard bounds it.
    const buf = splitBuffer();
    expect(() => fuzzySelect(buf, 0, 0, { ...baseOptions, diagonal: true })).not.toThrow();
  });

  it('diagonal=true connects corner-adjacent regions that 4-connectivity does not', () => {
    // Two black pixels touching only at a corner, white elsewhere.
    const buf = makeBuffer([
      [BLACK, WHITE, WHITE],
      [WHITE, BLACK, WHITE],
      [WHITE, WHITE, WHITE],
    ]);
    const ortho = fuzzySelect(buf, 0, 0, { ...baseOptions, diagonal: false });
    expect(at(ortho, 0, 0)).toBe(1);
    expect(at(ortho, 1, 1)).toBe(0); // only diagonally adjacent -> not reached

    const diag = fuzzySelect(buf, 0, 0, { ...baseOptions, diagonal: true });
    expect(at(diag, 0, 0)).toBe(1);
    expect(at(diag, 1, 1)).toBe(1); // diagonal connectivity reaches it
    expect(at(diag, 2, 2)).toBe(0); // white stays unselected
  });

  it('diagonal=true on an all-black buffer selects everything', () => {
    const buf = makeBuffer([
      [BLACK, BLACK, BLACK],
      [BLACK, BLACK, BLACK],
      [BLACK, BLACK, BLACK],
    ]);
    const sel = fuzzySelect(buf, 1, 1, { ...baseOptions, diagonal: true });
    for (let i = 0; i < sel.data.length; i += 1) {
      expect(sel.data[i]).toBe(1);
    }
  });

  it('only fills the contiguous island, not a same-color island across a barrier', () => {
    // Left black column and right black column separated by white columns.
    const buf = makeBuffer([
      [BLACK, WHITE, WHITE, BLACK],
      [BLACK, WHITE, WHITE, BLACK],
      [BLACK, WHITE, WHITE, BLACK],
      [BLACK, WHITE, WHITE, BLACK],
    ]);
    const sel = fuzzySelect(buf, 0, 0, baseOptions);
    for (let y = 0; y < 4; y += 1) {
      expect(at(sel, 0, y)).toBe(1);
      expect(at(sel, 3, y)).toBe(0); // same color but disconnected
    }
  });
});

describe('fuzzySelect — seed clamping & edge cases', () => {
  it('clamps an out-of-range seed into the buffer', () => {
    const buf = splitBuffer();
    // Seed far past the right edge lands on the white region.
    const sel = fuzzySelect(buf, 99, 99, baseOptions);
    expect(at(sel, 3, 3)).toBe(1);
    expect(at(sel, 3, 2)).toBe(1);
    expect(at(sel, 0, 0)).toBe(0);
  });

  it('clamps a negative seed to the top-left pixel', () => {
    const buf = splitBuffer();
    const sel = fuzzySelect(buf, -5, -5, baseOptions);
    expect(at(sel, 0, 0)).toBe(1);
    expect(at(sel, 3, 3)).toBe(0);
  });

  it('floors a fractional seed coordinate', () => {
    const buf = splitBuffer();
    // 1.9 floors to column 1 (black region), not column 2 (white).
    const sel = fuzzySelect(buf, 1.9, 0.4, baseOptions);
    expect(at(sel, 1, 0)).toBe(1);
    expect(at(sel, 0, 0)).toBe(1);
    expect(at(sel, 2, 0)).toBe(0);
  });

  it('a single-pixel buffer selects only that pixel', () => {
    const buf = makeBuffer([[BLACK]]);
    const sel = fuzzySelect(buf, 0, 0, baseOptions);
    expect(sel.data.length).toBe(1);
    expect(at(sel, 0, 0)).toBe(1);
    expect(sel.bounds).toEqual({ x: 0, y: 0, w: 1, h: 1 });
  });
});

describe('fuzzySelect — criterion selectivity', () => {
  it("'red' criterion ignores differences in other channels", () => {
    const RED: RGBA = [255, 0, 0, 255];
    const RED_DIFFERENT_GB: RGBA = [255, 200, 200, 255];
    const DIFFERENT_RED: RGBA = [0, 0, 0, 255];
    const buf = makeBuffer([
      [RED, RED_DIFFERENT_GB],
      [DIFFERENT_RED, DIFFERENT_RED],
    ]);
    const sel = fuzzySelect(buf, 0, 0, { ...baseOptions, criterion: 'red', threshold: 0 });
    // Same red channel (255) -> selected even though green/blue differ.
    expect(at(sel, 1, 0)).toBe(1);
    // Different red channel -> not selected.
    expect(at(sel, 0, 1)).toBe(0);
  });

  it("'composite' criterion is sensitive to any channel difference", () => {
    const RED: RGBA = [255, 0, 0, 255];
    const RED_DIFFERENT_GB: RGBA = [255, 200, 200, 255];
    const buf = makeBuffer([
      [RED, RED_DIFFERENT_GB],
      [RED, RED],
    ]);
    const sel = fuzzySelect(buf, 0, 0, { ...baseOptions, criterion: 'composite', threshold: 0 });
    // Green/blue differ by 200 -> composite rejects at threshold 0.
    expect(at(sel, 1, 0)).toBe(0);
    expect(at(sel, 0, 1)).toBe(1);
  });

  it("'alpha' criterion ignores RGB differences while matching opacity", () => {
    const OPAQUE_RED: RGBA = [255, 0, 0, 255];
    const OPAQUE_BLUE: RGBA = [0, 0, 255, 255];
    const TRANSPARENT_RED: RGBA = [255, 0, 0, 0];
    const buf = makeBuffer([
      [OPAQUE_RED, OPAQUE_BLUE],
      [TRANSPARENT_RED, TRANSPARENT_RED],
    ]);

    const sel = fuzzySelect(buf, 0, 0, { ...baseOptions, criterion: 'alpha', threshold: 0 });

    expect(at(sel, 1, 0)).toBe(1);
    expect(at(sel, 0, 1)).toBe(0);
  });
});

describe('fuzzySelect — antialias', () => {
  it('antialias yields fractional coverage between full and zero', () => {
    // Build a gradient away from the seed so partial coverage occurs.
    // selectValue(diff, threshold, true): 1.5 - diff/threshold, capped.
    const SEED: RGBA = [0, 0, 0, 255];
    // diff = 30/255; threshold option 30 -> threshold = 30/255; ratio = 1.
    // aa = 1.5 - 1 = 0.5 -> branch returns 1 (since aa < 0.5 is false).
    // Use diff with ratio ~1.2 to land in the partial band.
    const MID: RGBA = [36, 0, 0, 255]; // diff 36/255, threshold 30/255 -> ratio 1.2
    const buf = makeBuffer([
      [SEED, MID],
      [SEED, MID],
    ]);
    const sel = fuzzySelect(buf, 0, 0, { ...baseOptions, antialias: true, threshold: 30 });
    const v = at(sel, 1, 0);
    // aa = 1.5 - 1.2 = 0.3; 0.3 < 0.5 -> 0.3 * 2 = 0.6
    expect(v).toBeGreaterThan(0);
    expect(v).toBeLessThan(1);
    expect(v).toBeCloseTo(0.6, 5);
  });
});

describe('selectByColor — global by-color selection', () => {
  it('selects ALL pixels matching the reference color regardless of contiguity', () => {
    // Two disconnected black islands; selectByColor should grab both.
    const buf = makeBuffer([
      [BLACK, WHITE, WHITE, BLACK],
      [WHITE, WHITE, WHITE, WHITE],
      [WHITE, WHITE, WHITE, WHITE],
      [BLACK, WHITE, WHITE, BLACK],
    ]);
    const opts = { threshold: 0, criterion: 'composite' as const, antialias: false };
    const sel = selectByColor(buf, 0, opts); // reference = pixel index 0 (black corner)
    // All four black corners selected even though disconnected.
    expect(at(sel, 0, 0)).toBe(1);
    expect(at(sel, 3, 0)).toBe(1);
    expect(at(sel, 0, 3)).toBe(1);
    expect(at(sel, 3, 3)).toBe(1);
    // White interior untouched.
    expect(at(sel, 1, 1)).toBe(0);
    expect(at(sel, 2, 2)).toBe(0);
  });

  it('threshold 0 still selects exact matches (epsilon bump in selectByColor)', () => {
    const buf = splitBuffer();
    const opts = { threshold: 0, criterion: 'composite' as const, antialias: false };
    const sel = selectByColor(buf, 0, opts); // reference = black
    for (let y = 0; y < 4; y += 1) {
      expect(at(sel, 0, y)).toBe(1);
      expect(at(sel, 1, y)).toBe(1);
      expect(at(sel, 2, y)).toBe(0);
      expect(at(sel, 3, y)).toBe(0);
    }
  });

  it('clamps an out-of-range reference index', () => {
    const buf = splitBuffer();
    const opts = { threshold: 0, criterion: 'composite' as const, antialias: false };
    // Index 999 clamps to the last pixel (15) which is white.
    const sel = selectByColor(buf, 999, opts);
    expect(at(sel, 3, 3)).toBe(1);
    expect(at(sel, 0, 0)).toBe(0);
    // Negative clamps to index 0 (black).
    const sel2 = selectByColor(buf, -10, opts);
    expect(at(sel2, 0, 0)).toBe(1);
    expect(at(sel2, 3, 3)).toBe(0);
  });

  it('a high threshold selects the whole image', () => {
    const buf = splitBuffer();
    const opts = { threshold: 255, criterion: 'composite' as const, antialias: false };
    const sel = selectByColor(buf, 0, opts);
    for (let i = 0; i < sel.data.length; i += 1) {
      expect(sel.data[i]).toBe(1);
    }
  });

  it('matches by a single channel under the "red" criterion', () => {
    const RED: RGBA = [255, 0, 0, 255];
    const OTHER_RED: RGBA = [255, 128, 64, 255];
    const NOT_RED: RGBA = [0, 200, 50, 255];
    const buf = makeBuffer([
      [RED, OTHER_RED],
      [NOT_RED, NOT_RED],
    ]);
    const opts = { threshold: 0, criterion: 'red' as const, antialias: false };
    const sel = selectByColor(buf, 0, opts);
    expect(at(sel, 0, 0)).toBe(1);
    expect(at(sel, 1, 0)).toBe(1); // same red channel
    expect(at(sel, 0, 1)).toBe(0); // different red channel
    expect(at(sel, 1, 1)).toBe(0);
  });

  it('matches by opacity under the "alpha" criterion', () => {
    const OPAQUE_RED: RGBA = [255, 0, 0, 255];
    const OPAQUE_BLUE: RGBA = [0, 0, 255, 255];
    const TRANSPARENT_BLUE: RGBA = [0, 0, 255, 0];
    const buf = makeBuffer([
      [OPAQUE_RED, TRANSPARENT_BLUE],
      [OPAQUE_BLUE, TRANSPARENT_BLUE],
    ]);
    const opts = { threshold: 0, criterion: 'alpha' as const, antialias: false };

    const sel = selectByColor(buf, 0, opts);

    expect(at(sel, 0, 0)).toBe(1);
    expect(at(sel, 0, 1)).toBe(1);
    expect(at(sel, 1, 0)).toBe(0);
    expect(at(sel, 1, 1)).toBe(0);
  });
});

// The Color Range dialog has a swatch, not a pixel location. GIMP's own
// by-color path takes a colour (GIMP_ALGORITHMS.md §5.4), so the reference is
// additive: every existing index caller must keep behaving identically.
describe('selectByColor — explicit reference colour', () => {
  it('matches the index form exactly when the colour is the referenced pixel', () => {
    const buf = splitBuffer();
    const opts = { threshold: 30, criterion: 'composite' as const, antialias: true };
    const byIndex = selectByColor(buf, 0, opts);
    const byColor = selectByColor(buf, { r: 0, g: 0, b: 0 }, opts);

    expect(Array.from(byColor.data)).toEqual(Array.from(byIndex.data));
    expect(byColor.bounds).toEqual(byIndex.bounds);
  });

  it('selects around a colour that appears in no pixel of the image', () => {
    const NEAR_BLACK: RGBA = [12, 12, 12, 255];
    const buf = makeBuffer([
      [NEAR_BLACK, WHITE],
      [WHITE, NEAR_BLACK],
    ]);
    // 40 is nowhere in the image but is within threshold of the near-black pair.
    const sel = selectByColor(buf, { r: 40, g: 40, b: 40 }, {
      antialias: false,
      criterion: 'composite',
      threshold: 40,
    });

    expect(at(sel, 0, 0)).toBe(1);
    expect(at(sel, 1, 1)).toBe(1);
    expect(at(sel, 1, 0)).toBe(0);
    expect(at(sel, 0, 1)).toBe(0);
  });

  it('defaults an explicit reference to fully opaque under the alpha criterion', () => {
    const OPAQUE: RGBA = [10, 20, 30, 255];
    const CLEAR: RGBA = [10, 20, 30, 0];
    const buf = makeBuffer([[OPAQUE, CLEAR]]);
    const opts = { threshold: 0, criterion: 'alpha' as const, antialias: false };

    expect(at(selectByColor(buf, { r: 0, g: 0, b: 0 }, opts), 0, 0)).toBe(1);
    expect(at(selectByColor(buf, { r: 0, g: 0, b: 0 }, opts), 1, 0)).toBe(0);
    expect(at(selectByColor(buf, { r: 0, g: 0, b: 0, a: 0 }, opts), 1, 0)).toBe(1);
  });

  it('honours every criterion through the explicit reference', () => {
    const buf = makeBuffer([
      [[255, 0, 0, 255], [255, 128, 64, 255]],
      [[0, 200, 50, 255], [0, 0, 0, 255]],
    ]);
    const red = selectByColor(buf, { r: 255, g: 0, b: 0 }, {
      antialias: false,
      criterion: 'red',
      threshold: 0,
    });

    expect(at(red, 0, 0)).toBe(1);
    expect(at(red, 1, 0)).toBe(1);
    expect(at(red, 0, 1)).toBe(0);

    const hue = selectByColor(buf, { r: 255, g: 0, b: 0 }, {
      antialias: false,
      criterion: 'hue',
      threshold: 10,
    });

    expect(at(hue, 0, 0)).toBe(1);
    expect(at(hue, 0, 1)).toBe(0);
  });

  it('clamps and rounds out-of-range or non-finite reference channels', () => {
    const buf = makeBuffer([[WHITE, BLACK]]);
    const opts = { threshold: 0, criterion: 'composite' as const, antialias: false };

    expect(at(selectByColor(buf, { r: 900, g: 900, b: 900 }, opts), 0, 0)).toBe(1);
    expect(at(selectByColor(buf, { r: -50, g: -50, b: -50 }, opts), 1, 0)).toBe(1);
    expect(at(selectByColor(buf, { r: Number.NaN, g: Number.NaN, b: Number.NaN }, opts), 1, 0)).toBe(1);
  });

  it('leaves the pixel source untouched', () => {
    const buf = splitBuffer();
    const before = buf.data.slice();

    selectByColor(buf, { r: 128, g: 128, b: 128 }, {
      antialias: true,
      criterion: 'composite',
      threshold: 200,
    });

    expect(buf.data).toEqual(before);
  });
});

describe('transparency contract (GIMP_ALGORITHMS.md §5.1)', () => {
  const CLEAR: RGBA = [0, 0, 0, 0];
  const CLEAR_WHITE: RGBA = [255, 255, 255, 0];
  const DARK_OPAQUE: RGBA = [5, 5, 5, 255];
  const NON_ALPHA_CRITERIA = ['composite', 'red', 'green', 'blue', 'hue', 'saturation', 'value'] as const;

  it('does not flood from transparent (0,0,0,0) into opaque black (0,0,0,255)', () => {
    const buf = makeBuffer([
      [CLEAR, CLEAR_WHITE, BLACK, DARK_OPAQUE],
      [CLEAR, CLEAR, BLACK, DARK_OPAQUE],
    ]);

    for (const criterion of NON_ALPHA_CRITERIA) {
      const flood = fuzzySelect(buf, 0, 0, {
        threshold: 15,
        criterion,
        antialias: false,
        diagonal: false,
      });

      expect(at(flood, 0, 0), `${criterion}: transparent seed`).toBe(1);
      expect(at(flood, 1, 0), `${criterion}: adjacent transparent pixel with different RGB`).toBe(1);
      expect(at(flood, 2, 0), `${criterion}: opaque black must stay excluded`).toBe(0);
      expect(at(flood, 3, 0), `${criterion}: dark opaque must stay excluded`).toBe(0);
      expect(flood.bounds).toEqual({ x: 0, y: 0, w: 2, h: 2 });

      const byColor = selectByColor(buf, 0, {
        threshold: 15,
        criterion,
        antialias: false,
      });
      expect(at(byColor, 0, 0), `${criterion} byColor: transparent seed`).toBe(1);
      expect(at(byColor, 1, 0), `${criterion} byColor: transparent pixel`).toBe(1);
      expect(at(byColor, 2, 0), `${criterion} byColor: opaque black excluded`).toBe(0);
    }
  });

  it('does not flood from opaque dark (5,5,5,255) into transparent (0,0,0,0)', () => {
    const buf = makeBuffer([
      [CLEAR, DARK_OPAQUE, BLACK, CLEAR],
      [CLEAR, DARK_OPAQUE, BLACK, CLEAR],
    ]);

    for (const criterion of NON_ALPHA_CRITERIA) {
      const flood = fuzzySelect(buf, 1, 0, {
        threshold: 15,
        criterion,
        antialias: false,
        diagonal: false,
      });

      expect(at(flood, 1, 0), `${criterion}: dark opaque seed`).toBe(1);
      expect(at(flood, 2, 0), `${criterion}: adjacent opaque black`).toBe(1);
      expect(at(flood, 0, 0), `${criterion}: transparent left must stay excluded`).toBe(0);
      expect(at(flood, 3, 0), `${criterion}: transparent right must stay excluded`).toBe(0);
      expect(flood.bounds).toEqual({ x: 1, y: 0, w: 2, h: 2 });
    }
  });

  it('excludes transparent (0,0,0,0) when selectByColor uses explicit { r: 0, g: 0, b: 0 }', () => {
    const buf = makeBuffer([
      [CLEAR, BLACK, DARK_OPAQUE, CLEAR_WHITE],
    ]);

    for (const criterion of NON_ALPHA_CRITERIA) {
      const sel = selectByColor(buf, { r: 0, g: 0, b: 0 }, {
        threshold: 15,
        criterion,
        antialias: false,
      });
      expect(at(sel, 0, 0), `${criterion}: transparent (0,0,0,0) excluded`).toBe(0);
      expect(at(sel, 3, 0), `${criterion}: transparent white excluded`).toBe(0);
      expect(at(sel, 1, 0), `${criterion}: opaque black included`).toBe(1);
      expect(at(sel, 2, 0), `${criterion}: dark opaque included`).toBe(1);
      expect(sel.bounds).toEqual({ x: 1, y: 0, w: 2, h: 1 });
    }

    // Even at maximum threshold, an opaque reference must never grab alpha === 0 pixels.
    const maxThr = selectByColor(buf, { r: 0, g: 0, b: 0 }, {
      threshold: 255,
      criterion: 'composite',
      antialias: true,
    });
    expect(at(maxThr, 0, 0)).toBe(0);
    expect(at(maxThr, 3, 0)).toBe(0);
    expect(at(maxThr, 1, 0)).toBe(1);
  });

  it('keeps opaque alpha === 255 images bit-identical across contiguous and global modes', () => {
    const buf = makeBuffer([
      [[10, 20, 30, 255], [18, 25, 35, 255], [200, 100, 50, 255]],
      [[12, 22, 32, 255], [150, 150, 150, 255], [10, 20, 30, 255]],
    ]);
    const flood = fuzzySelect(buf, 0, 0, {
      threshold: 10,
      criterion: 'composite',
      antialias: true,
      diagonal: false,
    });
    const byColor = selectByColor(buf, 0, {
      threshold: 10,
      criterion: 'composite',
      antialias: true,
    });

    expect(Array.from(flood.data)).toEqual([1, 1, 0, 1, 0, 0]);
    expect(flood.bounds).toEqual({ x: 0, y: 0, w: 2, h: 2 });
    expect(Array.from(byColor.data)).toEqual([1, 1, 0, 1, 0, 1]);
    expect(byColor.bounds).toEqual({ x: 0, y: 0, w: 3, h: 2 });
  });
});

describe('wand preview computation seam', () => {
  it('resolves merged and active-layer sampling coordinates without editor state', () => {
    expect(wandSamplePoint(true, { x: 7.9, y: 4.2 }, { x: 1.4, y: 9.8 })).toEqual({
      source: 'document',
      x: 7,
      y: 4,
    });
    expect(wandSamplePoint(false, { x: 7.9, y: 4.2 }, { x: 1.4, y: 9.8 })).toEqual({
      source: 'layer',
      x: 1,
      y: 9,
    });
  });

  it('honors contiguous versus global-by-color matching from the same pure input', () => {
    const buf = makeBuffer([
      [BLACK, WHITE, WHITE, BLACK],
      [BLACK, WHITE, WHITE, BLACK],
    ]);
    const contiguous = computeWandSelection(buf, 0, 0, {
      ...baseOptions,
      contiguous: true,
    });
    const global = computeWandSelection(buf, 0, 0, {
      ...baseOptions,
      contiguous: false,
    });

    expect(at(contiguous, 0, 0)).toBe(1);
    expect(at(contiguous, 3, 0)).toBe(0);
    expect(at(global, 0, 0)).toBe(1);
    expect(at(global, 3, 0)).toBe(1);
  });

  it('does not mutate its pixel source while producing a detached selection mask', () => {
    const buf = splitBuffer();
    const before = buf.data.slice();
    const selection = computeWandSelection(buf, 0, 0, {
      ...baseOptions,
      contiguous: true,
      threshold: 20,
    });

    expect(buf.data).toEqual(before);
    expect(selection.data).not.toBe(buf.data);
  });
});

describe('wand preview trailing-frame scheduler', () => {
  interface Request {
    dedupePoint: { x: number; y: number };
    key: string;
    point: { x: number; y: number };
    value: number;
  }

  function frameHarness() {
    let nextId = 1;
    const frames = new Map<number, () => void>();
    return {
      cancelFrame: (id: number) => frames.delete(id),
      flush: () => {
        const callbacks = [...frames.values()];
        frames.clear();
        callbacks.forEach((callback) => callback());
      },
      pending: () => frames.size,
      requestFrame: (callback: () => void) => {
        const id = nextId;
        nextId += 1;
        frames.set(id, callback);
        return id;
      },
    };
  }

  async function flushPromises(): Promise<void> {
    for (let index = 0; index < 8; index += 1) {
      await Promise.resolve();
    }
  }

  it('coalesces pointer moves into one trailing frame and skips movement of one pixel or less', async () => {
    const frames = frameHarness();
    const computed: number[] = [];
    const published: number[] = [];
    const scheduler = createWandPreviewScheduler<Request, number>({
      cancelFrame: frames.cancelFrame,
      compute: (request) => {
        computed.push(request.value);
        return request.value;
      },
      publish: (result) => published.push(result),
      requestFrame: frames.requestFrame,
    });

    scheduler.request({ dedupePoint: { x: 10, y: 10 }, key: 'same', point: { x: 10, y: 10 }, value: 1 });
    scheduler.request({ dedupePoint: { x: 10.8, y: 10 }, key: 'same', point: { x: 10.8, y: 10 }, value: 2 });
    scheduler.request({ dedupePoint: { x: 12, y: 10 }, key: 'same', point: { x: 12, y: 10 }, value: 3 });
    expect(frames.pending()).toBe(1);

    frames.flush();
    await flushPromises();
    expect(computed).toEqual([3]);
    expect(published).toEqual([3]);

    scheduler.request({ dedupePoint: { x: 12.5, y: 10.5 }, key: 'same', point: { x: 12.5, y: 10.5 }, value: 4 });
    expect(frames.pending()).toBe(0);
    scheduler.request({ dedupePoint: { x: 12.5, y: 10.5 }, key: 'changed-options', point: { x: 12.5, y: 10.5 }, value: 5 });
    expect(frames.pending()).toBe(1);
  });

  it('deduplicates in resolved sample space rather than document space', async () => {
    const frames = frameHarness();
    const computed: number[] = [];
    const scheduler = createWandPreviewScheduler<Request, number>({
      cancelFrame: frames.cancelFrame,
      compute: (request) => {
        computed.push(request.value);
        return request.value;
      },
      publish: () => undefined,
      requestFrame: frames.requestFrame,
    });

    scheduler.request({ dedupePoint: { x: 11, y: 20 }, key: 'layer', point: { x: 1.1, y: 2 }, value: 1 });
    frames.flush();
    await flushPromises();
    scheduler.request({ dedupePoint: { x: 19, y: 20 }, key: 'layer', point: { x: 1.9, y: 2 }, value: 2 });
    expect(frames.pending()).toBe(1);
    frames.flush();
    await flushPromises();

    expect(computed).toEqual([1, 2]);
  });

  it('skips scheduling during in-flight work and publishes only the newest request', async () => {
    const frames = frameHarness();
    const published: number[] = [];
    let resolveFirst: ((value: number) => void) | null = null;
    const scheduler = createWandPreviewScheduler<Request, number>({
      cancelFrame: frames.cancelFrame,
      compute: (request) => request.value === 1
        ? new Promise<number>((resolve) => {
            resolveFirst = resolve;
          })
        : request.value,
      publish: (result) => published.push(result),
      requestFrame: frames.requestFrame,
    });

    scheduler.request({ dedupePoint: { x: 1, y: 1 }, key: 'first', point: { x: 1, y: 1 }, value: 1 });
    frames.flush();
    await Promise.resolve();
    scheduler.request({ dedupePoint: { x: 4, y: 1 }, key: 'second', point: { x: 4, y: 1 }, value: 2 });
    expect(frames.pending()).toBe(0);

    (resolveFirst as ((value: number) => void) | null)?.(1);
    await flushPromises();
    expect(published).toEqual([]);
    expect(frames.pending()).toBe(1);

    frames.flush();
    await flushPromises();
    expect(published).toEqual([2]);
  });

  it('invalidates an in-flight result when the preview is cleared', async () => {
    const frames = frameHarness();
    const published: number[] = [];
    let resolveCompute: ((value: number) => void) | null = null;
    const scheduler = createWandPreviewScheduler<Request, number>({
      cancelFrame: frames.cancelFrame,
      compute: () => new Promise<number>((resolve) => {
        resolveCompute = resolve;
      }),
      publish: (result) => published.push(result),
      requestFrame: frames.requestFrame,
    });

    scheduler.request({ dedupePoint: { x: 2, y: 2 }, key: 'preview', point: { x: 2, y: 2 }, value: 1 });
    frames.flush();
    await Promise.resolve();
    scheduler.clear();
    (resolveCompute as ((value: number) => void) | null)?.(1);
    await flushPromises();

    expect(published).toEqual([]);
    expect(frames.pending()).toBe(0);
  });
});

/**
 * F1 — `fuzzySelect` and `selectByColor` hand their mask to
 * `createSelectionFromNormalizedMask`, skipping the clamping copy
 * `createSelectionFromMask` makes. That saves a second full-mask Float32Array
 * (48 MiB at 4096x3072) and a full-image pass per wand computation, and it is
 * only sound while `selectValue` stays inside 0..1 on every branch. These pins
 * guard that precondition directly: without the clamp, an out-of-range coverage
 * now reaches the Selection instead of being silently corrected.
 */
describe('fuzzy selection coverage normalization', () => {
  const RAMP_SEED: RGBA = [0, 0, 0, 255];

  /** A row whose distance from the seed sweeps the whole antialias band. */
  function rampBuffer(): PixelBuffer {
    return makeBuffer([
      [RAMP_SEED, [40, 40, 40, 255], [80, 80, 80, 255], [110, 110, 110, 255]],
      [[120, 120, 120, 255], [130, 130, 130, 255], [140, 140, 140, 255], [160, 160, 160, 255]],
    ]);
  }

  function coverageReport(data: Float32Array): { max: number; min: number; partial: number } {
    let max = Number.NEGATIVE_INFINITY;
    let min = Number.POSITIVE_INFINITY;
    let partial = 0;

    for (const value of data) {
      expect(Number.isFinite(value)).toBe(true);
      max = Math.max(max, value);
      min = Math.min(min, value);

      if (value > 0 && value < 1) {
        partial += 1;
      }
    }

    return { max, min, partial };
  }

  it('keeps every antialiased fuzzySelect coverage inside 0..1', () => {
    const report = coverageReport(
      fuzzySelect(rampBuffer(), 0, 0, { ...baseOptions, antialias: true, threshold: 100 }).data,
    );

    // A vacuous pin would pass on an all-0/all-1 mask, so require the fractional
    // branch — the only one that can leave 0..1 — to actually be exercised.
    expect(report.partial).toBeGreaterThan(0);
    expect(report.min).toBeGreaterThanOrEqual(0);
    expect(report.max).toBeLessThanOrEqual(1);
  });

  it('keeps every antialiased selectByColor coverage inside 0..1', () => {
    const report = coverageReport(
      selectByColor(rampBuffer(), 0, { antialias: true, criterion: 'composite', threshold: 100 }).data,
    );

    expect(report.partial).toBeGreaterThan(0);
    expect(report.min).toBeGreaterThanOrEqual(0);
    expect(report.max).toBeLessThanOrEqual(1);
  });

  it('builds its selections through the no-copy constructor', () => {
    const source = readFileSync(
      join(dirname(fileURLToPath(import.meta.url)), 'fuzzy.ts'),
      'utf8',
    );

    expect(source).toContain('createSelectionFromNormalizedMask');
    // The clamping constructor is what the swap removed; reintroducing it here
    // reinstates the per-computation mask copy this module exists to avoid.
    expect(source).not.toContain('createSelectionFromMask(');
  });

  it('publishes an async cold-hover preview and never makes a transient null sticky at the same point', async () => {
    let nextFrameId = 1;
    const frames = new Map<number, () => void>();
    const published: Array<string | null> = [];
    let attempt = 0;

    const scheduler = createWandPreviewScheduler({
      cancelFrame: (id) => {
        frames.delete(id);
      },
      compute: async () => {
        attempt += 1;
        await Promise.resolve();
        return attempt === 1 ? null : 'warm-preview';
      },
      publish: (result) => {
        published.push(result);
      },
      requestFrame: (cb) => {
        const id = nextFrameId++;
        frames.set(id, cb);
        return id;
      },
    });

    const req = { dedupePoint: { x: 100, y: 80 }, key: 'doc:1', point: { x: 100, y: 80 } };
    scheduler.request(req);
    frames.get(1)?.();
    frames.delete(1);
    await new Promise((r) => setTimeout(r, 0));
    expect(published).toEqual([null]);

    // Retrying the exact same stationary point after a transient null must not be dropped by lastStarted deduplication.
    scheduler.request(req);
    expect(frames.size).toBe(1);
    frames.get(2)?.();
    frames.delete(2);
    await new Promise((r) => setTimeout(r, 0));
    expect(published).toEqual([null, 'warm-preview']);
  });
});

describe('fuzzy.parity', () => {
const EPSILON = 1e-6;

function refChannel(data: Uint8Array | Uint8ClampedArray, index: number): number {
  return (data[index] ?? 0) / 255;
}

function refRgbToHsv(r: number, g: number, b: number): { h: number; s: number; v: number } {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;
  const s = max <= EPSILON ? 0 : delta / max;
  let h = 0;

  if (delta > EPSILON) {
    if (max === r) {
      h = (g - b) / delta + (g < b ? 6 : 0);
    } else if (max === g) {
      h = (b - r) / delta + 2;
    } else {
      h = (r - g) / delta + 4;
    }

    h /= 6;
  }

  return { h, s, v: max };
}

function refPixelDifference(
  referenceData: Uint8Array | Uint8ClampedArray,
  a: number,
  data: Uint8Array | Uint8ClampedArray,
  b: number,
  criterion: SelectCriterion,
): number {
  if (criterion === 'red') {
    return Math.abs(refChannel(referenceData, a) - refChannel(data, b));
  }

  if (criterion === 'green') {
    return Math.abs(refChannel(referenceData, a + 1) - refChannel(data, b + 1));
  }

  if (criterion === 'blue') {
    return Math.abs(refChannel(referenceData, a + 2) - refChannel(data, b + 2));
  }

  if (criterion === 'alpha') {
    return Math.abs(refChannel(referenceData, a + 3) - refChannel(data, b + 3));
  }

  if (criterion === 'hue' || criterion === 'saturation' || criterion === 'value') {
    const hsvA = refRgbToHsv(
      refChannel(referenceData, a),
      refChannel(referenceData, a + 1),
      refChannel(referenceData, a + 2),
    );
    const hsvB = refRgbToHsv(
      refChannel(data, b),
      refChannel(data, b + 1),
      refChannel(data, b + 2),
    );

    if (criterion === 'hue') {
      if ((hsvA.s <= EPSILON) !== (hsvB.s <= EPSILON)) {
        return 10;
      }

      const m = Math.abs(hsvA.h - hsvB.h);
      return Math.min(m, 1 - m);
    }

    if (criterion === 'saturation') {
      return Math.abs(hsvA.s - hsvB.s);
    }

    return Math.abs(hsvA.v - hsvB.v);
  }

  return Math.max(
    Math.abs(refChannel(referenceData, a) - refChannel(data, b)),
    Math.abs(refChannel(referenceData, a + 1) - refChannel(data, b + 1)),
    Math.abs(refChannel(referenceData, a + 2) - refChannel(data, b + 2)),
  );
}

function refSelectValue(diff: number, threshold: number, antialias: boolean): number {
  if (antialias && threshold > 0) {
    const aa = 1.5 - diff / threshold;

    if (aa <= 0) {
      return 0;
    }

    return aa < 0.5 ? aa * 2 : 1;
  }

  return diff > threshold ? 0 : 1;
}

function refEvaluatePixel(
  referenceData: Uint8Array | Uint8ClampedArray,
  a: number,
  data: Uint8Array | Uint8ClampedArray,
  b: number,
  criterion: SelectCriterion,
  threshold: number,
  antialias: boolean,
): number {
  const refAlpha = referenceData[a + 3] ?? 0;
  if (criterion === 'alpha' || refAlpha === 0) {
    return refSelectValue(
      Math.abs(refChannel(referenceData, a + 3) - refChannel(data, b + 3)),
      threshold,
      antialias,
    );
  }
  if ((data[b + 3] ?? 0) === 0) {
    return 0;
  }
  return refSelectValue(
    refPixelDifference(referenceData, a, data, b, criterion),
    threshold,
    antialias,
  );
}

function referenceFuzzySelect(
  source: PixelBuffer,
  sx: number,
  sy: number,
  options: FuzzySelectOptions,
): { data: Float32Array; bounds: SelectionBounds | null } {
  const width = source.width;
  const height = source.height;
  const x = Math.min(width - 1, Math.max(0, Math.floor(sx)));
  const y = Math.min(height - 1, Math.max(0, Math.floor(sy)));
  const threshold = Math.min(1, Math.max(0, options.threshold / 255));
  const mask = new Float32Array(width * height);
  const seen = new Uint8Array(width * height);
  const seedBase = (y * width + x) * 4;
  const queue: number[] = [y * width + x];

  while (queue.length > 0) {
    const point = queue.pop();

    if (point === undefined || seen[point]) {
      continue;
    }

    const seedValue = refEvaluatePixel(
      source.data,
      seedBase,
      source.data,
      point * 4,
      options.criterion,
      threshold,
      options.antialias,
    );

    if (seedValue <= 0) {
      seen[point] = 1;
      continue;
    }

    const py = Math.floor(point / width);
    const px = point - py * width;
    let xl = px;

    while (xl >= 0) {
      const index = py * width + xl;
      if (seen[index]) break;
      const value = refEvaluatePixel(
        source.data,
        seedBase,
        source.data,
        index * 4,
        options.criterion,
        threshold,
        options.antialias,
      );
      if (value <= 0) break;
      mask[index] = value;
      seen[index] = 1;
      xl -= 1;
    }
    xl += 1;

    let xr = px + 1;
    while (xr < width) {
      const index = py * width + xr;
      if (seen[index]) break;
      const value = refEvaluatePixel(
        source.data,
        seedBase,
        source.data,
        index * 4,
        options.criterion,
        threshold,
        options.antialias,
      );
      if (value <= 0) break;
      mask[index] = value;
      seen[index] = 1;
      xr += 1;
    }
    xr -= 1;

    const start = options.diagonal ? Math.max(0, xl - 1) : xl;
    const end = options.diagonal ? Math.min(width - 1, xr + 1) : xr;

    for (const nextY of [py - 1, py + 1]) {
      if (nextY < 0 || nextY >= height) continue;
      for (let nx = start; nx <= end; nx += 1) {
        const nextIndex = nextY * width + nx;
        if (!seen[nextIndex]) {
          queue.push(nextIndex);
        }
      }
    }
  }

  return { data: mask, bounds: boundsFromMask(width, height, mask) };
}

function referenceSelectByColor(
  source: PixelBuffer,
  reference: SelectByColorReference,
  options: Omit<FuzzySelectOptions, 'diagonal'>,
): { data: Float32Array; bounds: SelectionBounds | null } {
  const threshold = Math.min(1, Math.max(0, options.threshold / 255)) + 0.0001;
  const mask = new Float32Array(source.width * source.height);
  const byte = (value: number) => Math.min(255, Math.max(0, Math.round(Number.isFinite(value) ? value : 0)));
  const explicit = typeof reference === 'number'
    ? null
    : Uint8Array.of(byte(reference.r), byte(reference.g), byte(reference.b), byte(reference.a ?? 255));
  const referenceData = explicit ?? source.data;
  const referenceBase = explicit
    ? 0
    : Math.min(source.width * source.height - 1, Math.max(0, reference as number)) * 4;

  for (let index = 0; index < mask.length; index += 1) {
    mask[index] = refEvaluatePixel(
      referenceData,
      referenceBase,
      source.data,
      index * 4,
      options.criterion,
      threshold,
      options.antialias,
    );
  }

  return { data: mask, bounds: boundsFromMask(source.width, source.height, mask) };
}

function expectMasksBitIdentical(actual: Float32Array, expected: Float32Array): void {
  expect(actual.length).toBe(expected.length);
  const actualBits = new Uint32Array(actual.buffer, actual.byteOffset, actual.length);
  const expectedBits = new Uint32Array(expected.buffer, expected.byteOffset, expected.length);

  for (let i = 0; i < actualBits.length; i += 1) {
    if (actualBits[i] !== expectedBits[i]) {
      throw new Error(
        `Mask mismatch at pixel ${i}: actual=${actual[i]} (0x${actualBits[i]?.toString(16)}) vs expected=${expected[i]} (0x${expectedBits[i]?.toString(16)})`,
      );
    }
  }
}

function buildSyntheticFixtures(): Array<{ name: string; buffer: PixelBuffer; seeds: Array<[number, number]> }> {
  // 1. Multi-channel smooth gradient + hue wheel + alpha ramp + achromatic patches
  const gradW = 64;
  const gradH = 48;
  const gradData = new Uint8Array(gradW * gradH * 4);
  for (let y = 0; y < gradH; y += 1) {
    for (let x = 0; x < gradW; x += 1) {
      const idx = (y * gradW + x) * 4;
      if (y < 8 && x < 8) {
        // Pure achromatic gray ramp for hue/saturation zero-chroma edge cases
        const gray = x * 32;
        gradData[idx] = gray;
        gradData[idx + 1] = gray;
        gradData[idx + 2] = gray;
        gradData[idx + 3] = 255;
      } else {
        gradData[idx] = Math.round((x / (gradW - 1)) * 255);
        gradData[idx + 1] = Math.round((y / (gradH - 1)) * 255);
        gradData[idx + 2] = Math.round(((gradW - 1 - x + y) / (gradW + gradH - 2)) * 255);
        gradData[idx + 3] = ((x * 7 + y * 13) & 255);
      }
    }
  }

  // 2. Deterministic pseudo-random textured noise + islands + barriers
  const noiseW = 53;
  const noiseH = 41;
  const noiseData = new Uint8Array(noiseW * noiseH * 4);
  let rng = 0x12345678;
  const nextByte = () => {
    rng = (Math.imul(rng, 1664525) + 1013904223) >>> 0;
    return (rng >>> 24) & 0xff;
  };
  for (let i = 0; i < noiseData.length; i += 4) {
    noiseData[i] = nextByte();
    noiseData[i + 1] = nextByte();
    noiseData[i + 2] = nextByte();
    noiseData[i + 3] = nextByte();
  }
  // Carve winding spiral / serpentine channels to stress span-stack re-entry
  for (let y = 2; y < noiseH - 2; y += 2) {
    for (let x = 2; x < noiseW - 2; x += 1) {
      const idx = (y * noiseW + x) * 4;
      noiseData[idx] = 120 + (x % 5);
      noiseData[idx + 1] = 180 - (y % 7);
      noiseData[idx + 2] = 210;
      noiseData[idx + 3] = 240;
    }
    const bridgeX = (y % 4 === 2) ? noiseW - 3 : 2;
    if (y + 1 < noiseH - 2) {
      const idx = ((y + 1) * noiseW + bridgeX) * 4;
      noiseData[idx] = 122;
      noiseData[idx + 1] = 178;
      noiseData[idx + 2] = 210;
      noiseData[idx + 3] = 240;
    }
  }

  // 3. Hue wraparound fixture (reds just above 0 deg and purples/reds near 360 deg)
  const hueW = 32;
  const hueH = 24;
  const hueData = new Uint8Array(hueW * hueH * 4);
  for (let y = 0; y < hueH; y += 1) {
    for (let x = 0; x < hueW; x += 1) {
      const idx = (y * hueW + x) * 4;
      hueData[idx] = 250 - (x % 12);
      hueData[idx + 1] = y % 2 === 0 ? x * 3 : 0;
      hueData[idx + 2] = y % 2 === 1 ? x * 3 : 0;
      hueData[idx + 3] = (x + y) % 5 === 0 ? 0 : 255;
    }
  }

  return [
    {
      name: 'gradient+gray+alpha',
      buffer: { width: gradW, height: gradH, data: gradData },
      seeds: [[0, 0], [4, 4], [32, 24], [63, 47]],
    },
    {
      name: 'serpentine+noise',
      buffer: { width: noiseW, height: noiseH, data: noiseData },
      seeds: [[2, 2], [26, 20], [10, 11], [50, 38]],
    },
    {
      name: 'hue-wraparound',
      buffer: { width: hueW, height: hueH, data: hueData },
      seeds: [[0, 0], [5, 4], [5, 5], [20, 12]],
    },
  ];
}

const CRITERIA: readonly SelectCriterion[] = [
  'composite',
  'red',
  'green',
  'blue',
  'alpha',
  'hue',
  'saturation',
  'value',
];

const THRESHOLDS = [0, 1, 7, 15, 32, 64, 128, 255] as const;

describe('fuzzySelect & selectByColor bit-exact parity with reference algorithm', () => {
  const fixtures = buildSyntheticFixtures();

  for (const fixture of fixtures) {
    it(`matches reference fuzzySelect bit-for-bit on ${fixture.name} across all criteria, tolerances, antialias, and diagonal modes`, () => {
      for (const criterion of CRITERIA) {
        for (const threshold of THRESHOLDS) {
          for (const antialias of [false, true]) {
            for (const diagonal of [false, true]) {
              const [sx, sy] = fixture.seeds[(threshold + (antialias ? 1 : 0) + (diagonal ? 2 : 0)) % fixture.seeds.length]!;
              const options: FuzzySelectOptions = { threshold, criterion, antialias, diagonal };
              const actual = fuzzySelect(fixture.buffer, sx, sy, options);
              const expected = referenceFuzzySelect(fixture.buffer, sx, sy, options);

              expect(actual.bounds).toEqual(expected.bounds);
              expectMasksBitIdentical(actual.data, expected.data);
            }
          }
        }
      }
    });

    it(`matches reference selectByColor bit-for-bit on ${fixture.name} across all criteria, tolerances, and reference forms`, () => {
      for (const criterion of CRITERIA) {
        for (const threshold of THRESHOLDS) {
          for (const antialias of [false, true]) {
            const [sx, sy] = fixture.seeds[(threshold + (antialias ? 1 : 0)) % fixture.seeds.length]!;
            const seedIndex = sy * fixture.buffer.width + sx;
            const options = { threshold, criterion, antialias };

            const actualByIndex = selectByColor(fixture.buffer, seedIndex, options);
            const expectedByIndex = referenceSelectByColor(fixture.buffer, seedIndex, options);
            expect(actualByIndex.bounds).toEqual(expectedByIndex.bounds);
            expectMasksBitIdentical(actualByIndex.data, expectedByIndex.data);

            const explicitColor = { r: 123, g: 175, b: 208, a: 192 };
            const actualByColor = selectByColor(fixture.buffer, explicitColor, options);
            const expectedByColor = referenceSelectByColor(fixture.buffer, explicitColor, options);
            expect(actualByColor.bounds).toEqual(expectedByColor.bounds);
            expectMasksBitIdentical(actualByColor.data, expectedByColor.data);
          }
        }
      }
    });
  }
});
});
