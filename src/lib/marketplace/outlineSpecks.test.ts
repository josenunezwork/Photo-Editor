import { describe, expect, it } from 'vitest';
import { cpuBudgetMs, measureBestCpuMs } from '@/test/cpuBudget';
import { mendOutline } from './outlineFromPhoto';
import { dropOutlineSpecks } from './outlineSpecks';

function fill(mask: Uint8Array, width: number, x0: number, y0: number, w: number, h: number, value = 255): void {
  for (let y = y0; y < y0 + h; y += 1) for (let x = x0; x < x0 + w; x += 1) mask[y * width + x] = value;
}

const W = 400, H = 300;
/** A 100x100 product (area 10,000) in the middle of a 400x300 frame. */
function product(): Uint8Array {
  const mask = new Uint8Array(W * H);
  fill(mask, W, 150, 100, 100, 100);
  return mask;
}

describe('dropOutlineSpecks', () => {
  it('drops a small detached speck and its faint fringe, keeping the product', () => {
    const mask = product();
    fill(mask, W, 20, 20, 5, 5); // 25 px: 0.25% of the product, far away
    mask[19 * W + 22] = 20; // faint fringe pixel touching the speck
    const result = dropOutlineSpecks(mask, W, H);
    expect(result.dropped).toBe(1);
    expect(result.droppedArea).toBe(25);
    expect(result.mask).not.toBe(mask);
    expect(result.mask[22 * W + 22]).toBe(0);
    expect(result.mask[19 * W + 22]).toBe(0);
    expect(result.mask[150 * W + 200]).toBe(255);
    expect(result.mask.reduce((s, v) => s + (v ? 1 : 0), 0)).toBe(10_000);
    // The input is not changed.
    expect(mask[22 * W + 22]).toBe(255);
  });

  it('keeps a detached part of 3% of the product', () => {
    const mask = product();
    fill(mask, W, 20, 20, 15, 20); // 300 px = 3%
    const result = dropOutlineSpecks(mask, W, H);
    expect(result.mask).toBe(mask);
    expect(result.dropped).toBe(0);
  });

  it('keeps a small fragment 2 px from the product (an edge fragment, not a speck)', () => {
    const mask = product();
    fill(mask, W, 252, 140, 10, 10); // 1%, 2 px right of the product's edge at x = 249
    const result = dropOutlineSpecks(mask, W, H);
    expect(result.mask).toBe(mask);
  });

  it('refuses when a candidate touches the frame', () => {
    const mask = product();
    fill(mask, W, 20, 20, 5, 5);
    fill(mask, W, 0, 280, 4, 4);
    const result = dropOutlineSpecks(mask, W, H);
    expect(result.mask).toBe(mask);
    expect(result.dropped).toBe(0);
  });

  it('refuses when the specks together exceed 0.5% of the product', () => {
    const mask = product();
    // Each under 2% (200 px), together 85 px > 0.5% (50 px).
    fill(mask, W, 20, 20, 7, 7);
    fill(mask, W, 40, 250, 6, 6);
    const result = dropOutlineSpecks(mask, W, H);
    expect(result.mask).toBe(mask);
    expect(result.dropped).toBe(0);
  });

  it('returns the same instance with no pieces or one piece', () => {
    const empty = new Uint8Array(W * H);
    expect(dropOutlineSpecks(empty, W, H).mask).toBe(empty);
    const one = product();
    expect(dropOutlineSpecks(one, W, H).mask).toBe(one);
    // Faint pixels under alpha 31 are not pieces.
    const faint = product();
    fill(faint, W, 20, 20, 5, 5, 30);
    expect(dropOutlineSpecks(faint, W, H).mask).toBe(faint);
  });

  it('labels a 4000x3000 outline within budget', () => {
    const width = 4000, height = 3000, mask = new Uint8Array(width * height);
    fill(mask, width, 800, 500, 2400, 2000);
    fill(mask, width, 100, 100, 20, 20);
    let result = null as ReturnType<typeof dropOutlineSpecks> | null;
    const ms = measureBestCpuMs(() => {
      result = dropOutlineSpecks(mask, width, height);
    });
    expect(result!.dropped).toBe(1);
    console.info(`dropOutlineSpecks 4000x3000: ${ms.toFixed(1)} ms CPU`);
    // Process CPU time bound so a busy machine does not flake; the report quotes the measured figure.
    expect(ms).toBeLessThan(cpuBudgetMs(1000));
  });
  describe('size-tiered gap and badge gate', () => {
    const S = 1536;
    /** A 600x600 product (area 360,000) centred in a 1536x1536 frame; the wide gap there is 15 px. */
    function big(): Uint8Array {
      const mask = new Uint8Array(S * S);
      fill(mask, S, 468, 468, 600, 600);
      return mask;
    }

    it('drops tiny base flecks 5-14 px from the product (only the 4 px floor applies under 0.05%)', () => {
      const mask = big();
      fill(mask, S, 600, 1073, 3, 3); // 9 px = 0.0025%, 5 px below the product
      fill(mask, S, 700, 1078, 9, 9); // 81 px = 0.0225%, 10 px below
      fill(mask, S, 800, 1082, 5, 4); // 20 px, 14 px below
      const result = dropOutlineSpecks(mask, S, S);
      expect(result.dropped).toBe(3);
      expect(result.droppedArea).toBe(110);
      expect(result.mask.reduce((s, v) => s + (v ? 1 : 0), 0)).toBe(360_000);
    });

    it('keeps a 0.04% part 3 px from the product (under the 4 px floor)', () => {
      const mask = big();
      fill(mask, S, 600, 1070, 12, 12); // 144 px = 0.04%, 3 px from the product's bottom row (y = 1067)
      expect(dropOutlineSpecks(mask, S, S).mask).toBe(mask);
    });

    it('keeps a 1% part 2 px from the product, and a 0.1% part 8 px away (wide gap for larger pieces)', () => {
      const near = big();
      fill(near, S, 1070, 700, 60, 60); // 3,600 px = 1%, 2 px right
      expect(dropOutlineSpecks(near, S, S).mask).toBe(near);
      const mid = big();
      fill(mid, S, 700, 1076, 19, 19); // 361 px = 0.1%, 8 px below: under the 15 px wide gap
      expect(dropOutlineSpecks(mid, S, S).mask).toBe(mid);
    });

    /** An 800x800 product (640,000 px) in a 1000x1000 frame: 0.2% of the frame (2,000 px) is under the 0.5% cap (3,200 px). */
    function wide(): Uint8Array {
      const mask = new Uint8Array(1000 * 1000);
      fill(mask, 1000, 100, 100, 800, 800);
      return mask;
    }

    it('refuses the drop when a badge-sized candidate sits in a corner', () => {
      const mask = wide();
      fill(mask, 1000, 20, 20, 48, 48); // 2,304 px: 0.23% of the frame, 0.36% of the product
      fill(mask, 1000, 500, 950, 3, 3); // a real speck beside it is kept too
      const result = dropOutlineSpecks(mask, 1000, 1000);
      expect(result.mask).toBe(mask);
      expect(result.dropped).toBe(0);
    });

    it('refuses the drop when any candidate is at least 0.2% of the frame', () => {
      const mask = wide();
      fill(mask, 1000, 20, 476, 48, 48); // same size, mid left edge, outside the corner zones
      const result = dropOutlineSpecks(mask, 1000, 1000);
      expect(result.mask).toBe(mask);
      expect(result.dropped).toBe(0);
    });

    it('drops the four release badge shapes never (1.5-1.9% of the product, each corner)', () => {
      for (const [x, y] of [[40, 40], [1400, 40], [40, 1400], [1400, 1400]] as const) {
        for (const side of [74, 83]) { // 5,476 and 6,889 px: 1.52% and 1.91% of the product
          const mask = big();
          fill(mask, S, x, y, side, side);
          expect(dropOutlineSpecks(mask, S, S).mask).toBe(mask);
        }
      }
    });

    it('nearTinyOnly drops only tiny pieces within two wide gaps (30 px here)', () => {
      const mask = big();
      fill(mask, S, 600, 1073, 3, 3); // tiny, 6 px below: dropped
      fill(mask, S, 900, 1110, 3, 3); // tiny, 43 px below: kept
      fill(mask, S, 1090, 700, 19, 19); // 0.1%, 23 px right: not tiny, kept
      fill(mask, S, 200, 200, 8, 12); // tiny hook far off the product: kept
      const result = dropOutlineSpecks(mask, S, S, { nearTinyOnly: 2 });
      expect(result.dropped).toBe(1);
      expect(result.droppedArea).toBe(9);
      expect(result.mask[1074 * S + 601]).toBe(0);
      expect(result.mask[1111 * S + 901]).toBe(255);
      expect(result.mask[701 * S + 1091]).toBe(255);
      expect(result.mask[201 * S + 201]).toBe(255);
      // Without the option all four go.
      expect(dropOutlineSpecks(mask, S, S).dropped).toBe(4);
    });

    it('nearTinyOnly still counts far candidates toward the cap', () => {
      const mask = big();
      fill(mask, S, 600, 1073, 3, 3); // near tiny speck
      for (let k = 0; k < 20; k += 1) fill(mask, S, 100 + k * 60, 200, 1, 97); // 1,940 px far away: over the 1,800 px cap
      expect(dropOutlineSpecks(mask, S, S, { nearTinyOnly: 2 }).mask).toBe(mask);
    });

    it('leaves a fleck cluster over the cap unchanged (22 flecks, 0.59% of the product)', () => {
      const mask = big();
      // 22 flecks of 97 px (0.027% each) spread below and beside the product: 2,134 px = 0.59%.
      for (let k = 0; k < 22; k += 1) fill(mask, S, 300 + (k % 11) * 80, k < 11 ? 1150 : 300, 1, 97);
      const result = dropOutlineSpecks(mask, S, S);
      expect(result.mask).toBe(mask);
      expect(result.dropped).toBe(0);
    });
  });
});

describe('mendOutline', () => {
  // A blue cloth on a grey sheet; `lid` gives it a part in the sheet's own grey.
  const photo = (lid: boolean) => {
    const rgba = new Uint8Array(W * H * 4);
    for (let i = 0; i < W * H; i += 1) {
      const x = i % W, y = (i - x) / W, grain = (x * 7 + y * 13) % 5, cloth = x >= 150 && x < 250 && y >= 100 && y < 200;
      rgba.set(cloth && !(lid && y < 130) ? [40 + grain, 60 + grain, 140, 255] : [176 + grain, 174 + grain, 170 + grain, 255], i * 4);
    }
    return { width: W, height: H, rgba };
  };

  it('gives back the old backdrop an outline took in and the product it left out, and changes nothing else', () => {
    const mask = product();
    fill(mask, W, 250, 120, 4, 40);
    fill(mask, W, 180, 197, 30, 3, 0);
    for (let k = 0; k < 8; k += 1) fill(mask, W, 160 + k * 10, 150, 2, 2, 0);
    const mended = mendOutline(photo(false), mask, [255, 255, 255])!;
    expect(mended.held).toBe('background-residual'); // so far off that a person sees the mended picture first
    expect([mended.mask[140 * W + 252], mended.mask[198 * W + 195]]).toEqual([0, 255]);
    expect(mended.mask[150 * W + 200]).toBe(255); // a pinhole in cloth-coloured cloth
    expect(mended.mask.reduce((sum, v) => sum + (v >= 128 ? 1 : 0), 0)).toBeGreaterThan(9_900);
  });

  it('leaves a right outline alone, on a sheet of the product\'s own grey and on a white one', () => {
    const mask = product(), white = photo(false);
    white.rgba.forEach((v, i) => { if (v > 160) white.rgba[i] = 252; });
    for (const source of [photo(false), photo(true), white]) expect(mendOutline(source, mask, [255, 255, 255])).toMatchObject({ mask, held: null });
  });

  it('keeps a good outline a pixel off on a dark cloth, and a highlight that runs out to the edge', () => {
    // Drawn on a model's coarser grid, an outline sits a pixel off here and there; on a small dark product that was held.
    const dark = new Uint8Array(400 * 320 * 4), given = new Uint8Array(400 * 320), inside = (x: number, y: number) => ((x - 200) / 90) ** 2 + ((y - 160) / 110) ** 2 <= 1;
    // A red block with a pale band across it, on a pink sheet: the band is no old backdrop.
    const red = photo(false), mask = product();
    for (let i = 0; i < given.length; i += 1) {
      const x = i % 400, y = (i - x) / 400, cloth = ((x >> 3) + (y >> 3)) % 2 ? 50 : 30;
      dark.set(inside(x, y) ? [12, 12, 14, 255] : [cloth, cloth - 4, cloth + 6, 255], i * 4);
      given[i] = inside(x, y + 1) ? 255 : 0;
    }
    for (let i = 0; i < W * H; i += 1) {
      const x = i % W, y = (i - x) / W, grain = (x * 7 + y * 13) % 5;
      red.rgba.set(mask[i] ? y >= 140 && y < 148 ? [226 + grain, 158, 166, 255] : [200 + grain, 20, 30, 255] : [240, 186 + grain, 198, 255], i * 4);
    }
    const small = mendOutline({ width: 400, height: 320, rgba: dark }, given, [255, 255, 255])!, block = mendOutline(red, mask, [255, 255, 255])!;
    expect([small.held, small.mask === given, block.held, block.mask === mask]).toEqual([null, true, null, true]);
  });

  it('believes an outline the object model drew where the photo has its edge there, and holds one drawn too wide', () => {
    // A band in nearly the sheet's own grey runs out to both sides of the cloth: by the colours alone it is old backdrop.
    const banded = photo(false);
    for (let i = 140 * W; i < 150 * W; i += 1) if (i % W >= 150 && i % W < 250) banded.rgba.set([166, 164, 160, 255], i * 4);
    const held = (by: number, seen: boolean) => {
      const mask = new Uint8Array(W * H);
      fill(mask, W, 150 - by, 100 - by, 100 + 2 * by, 100 + 2 * by);
      return mendOutline(banded, mask, [255, 255, 255], seen)!.held;
    };
    expect([held(0, false), held(0, true)]).toEqual(['background-residual', null]);
    expect([held(3, true), held(12, true)]).toEqual(['background-residual', 'background-residual']);
  });
});
