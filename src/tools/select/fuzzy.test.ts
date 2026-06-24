import { describe, expect, it } from 'vitest';
import { fuzzySelect, selectByColor, type FuzzySelectOptions, type PixelBuffer } from './fuzzy';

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
