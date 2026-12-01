import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';

import { blendHealChannel, buildHoleMaskFromCoverage, healRegion } from './heal';

describe('buildHoleMaskFromCoverage', () => {
  it('marks covered pixels inside the rect as holes', () => {
    // 4-wide stroke buffer; coverage present on a 2x2 block at (1,1).
    const strokeWidth = 4;
    const coverage = new Float32Array(4 * 4);
    coverage[1 * 4 + 1] = 0.4;
    coverage[1 * 4 + 2] = 1;
    coverage[2 * 4 + 1] = 0.9;
    coverage[2 * 4 + 2] = 0;

    const mask = buildHoleMaskFromCoverage(coverage, strokeWidth, { x: 1, y: 1, w: 2, h: 2 });

    expect(Array.from(mask)).toEqual([
      1, 1,
      1, 0,
    ]);
  });

  it('honours the coverage threshold', () => {
    const coverage = new Float32Array([0.1, 0.6, 0.3, 0.8]);
    const mask = buildHoleMaskFromCoverage(coverage, 2, { x: 0, y: 0, w: 2, h: 2 }, 0.5);
    expect(Array.from(mask)).toEqual([0, 1, 0, 1]);
  });

  it('treats pixels outside the stroke buffer as empty', () => {
    const coverage = new Float32Array([1, 1, 1, 1]);
    // Rect extends one column past the 2-wide buffer.
    const mask = buildHoleMaskFromCoverage(coverage, 2, { x: 1, y: 0, w: 2, h: 2 });
    expect(Array.from(mask)).toEqual([
      1, 0,
      1, 0,
    ]);
  });
});

/** Build an RGBA buffer from a per-pixel grey value (alpha forced opaque). */
function grey(width: number, height: number, valueAt: (x: number, y: number) => number): Uint8ClampedArray {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 4;
      const v = valueAt(x, y);
      data[i] = v;
      data[i + 1] = v;
      data[i + 2] = v;
      data[i + 3] = 255;
    }
  }
  return data;
}

/** Center hole mask: every non-border pixel is a hole. */
function borderBoundaryMask(width: number, height: number): Uint8Array {
  const mask = new Uint8Array(width * height);
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      mask[y * width + x] = 1;
    }
  }
  return mask;
}

describe('healRegion', () => {
  it('blends the hole tone to the destination when boundary correction is constant', () => {
    // Source is flat 100, destination is flat 160 → constant +60 correction.
    const w = 7;
    const h = 7;
    const source = grey(w, h, () => 100);
    const destination = grey(w, h, () => 160);
    const mask = borderBoundaryMask(w, h);

    const out = healRegion(source, destination, mask, w, h);

    // Every hole pixel should reach the destination tone; the membrane of a
    // constant boundary is exactly that constant.
    for (let y = 1; y < h - 1; y += 1) {
      for (let x = 1; x < w - 1; x += 1) {
        expect(out[(y * w + x) * 4]).toBe(160);
      }
    }
  });

  it('keeps source gradients while matching the destination tone at the seam', () => {
    // Source carries a horizontal gradient (texture); destination is the same
    // gradient shifted up by 40 everywhere → dest − source is constant, so the
    // healed hole should reproduce the destination exactly (texture preserved,
    // tone matched).
    const w = 9;
    const h = 9;
    const source = grey(w, h, (x) => 40 + x * 10);
    const destination = grey(w, h, (x) => 80 + x * 10);
    const mask = borderBoundaryMask(w, h);

    const out = healRegion(source, destination, mask, w, h);

    for (let y = 1; y < h - 1; y += 1) {
      for (let x = 1; x < w - 1; x += 1) {
        const healed = out[(y * w + x) * 4];
        // Healed keeps the source's horizontal texture plus the +40 tone shift.
        expect(healed).toBe(80 + x * 10);
      }
    }

    // Source gradient (10 per column) survives inside the hole.
    for (let y = 1; y < h - 1; y += 1) {
      const left = out[(y * w + 2) * 4];
      const right = out[(y * w + 3) * 4];
      expect(right - left).toBe(10);
    }
  });

  it('leaves non-hole pixels and all alpha untouched', () => {
    const w = 5;
    const h = 5;
    const source = grey(w, h, () => 30);
    source[3] = 111; // tweak alpha of a hole pixel to confirm it is preserved.
    const destination = grey(w, h, () => 200);
    const mask = borderBoundaryMask(w, h);

    const out = healRegion(source, destination, mask, w, h);

    // Corner (non-hole) pixel is copied verbatim from the source.
    expect(out[0]).toBe(30);
    // Alpha of the first (hole-row) pixel preserved from source.
    expect(out[3]).toBe(111);
    // All alphas stay opaque/unchanged.
    for (let i = 3; i < out.length; i += 4) {
      expect(out[i]).toBe(source[i]);
    }
  });

  it('produces the same constant-tone result through the downscale cap path', () => {
    const w = 40;
    const h = 40;
    const source = grey(w, h, () => 90);
    const destination = grey(w, h, () => 150);
    const mask = borderBoundaryMask(w, h);

    const out = healRegion(source, destination, mask, w, h, { cap: 12 });

    // Constant membrane survives downscale + bilinear upsample within rounding.
    for (let y = 2; y < h - 2; y += 1) {
      for (let x = 2; x < w - 2; x += 1) {
        expect(Math.abs(out[(y * w + x) * 4] - 150)).toBeLessThanOrEqual(1);
      }
    }
  });
});


describe('linear-light healing', () => {
  it('indexes the covered pixels once even for a large, clipped brush', () => {
    const width = 121;
    const height = 121;
    const source = grey(width, height, (x, y) => 100 + (x + y) % 23);
    const destination = grey(width, height, (x, y) => 20 + (x * x + y) % 181);
    const mask = Uint8Array.from({ length: width * height }, (_, i) => {
      const x = i % width - 60;
      const y = Math.floor(i / width) - 60;
      return x * x + y * y < 48 * 48 && (x < 8 || y > 12) ? 1 : 0;
    });
    let maskReads = 0;
    const countedMask = new Proxy(mask, {
      get(array, property) {
        maskReads++;
        return Reflect.get(array, property, array);
      },
    });
    const result = healRegion(source, destination, countedMask, width, height, { linearLight: true });
    expect(result[(60 * width + 60) * 4]).not.toBe(source[(60 * width + 60) * 4]);
    expect(createHash('sha256').update(result).digest('hex')).toBe('303501e8a63e07f18551123b3db955757d358450c21a67c7f5a7db431113c675');
    expect(maskReads).toBeLessThanOrEqual(mask.length * 4);
    for (let i = 0; i < mask.length; i++) {
      if (mask[i]) continue;
      const offset = i * 4;
      expect(result.subarray(offset, offset + 4)).toEqual(source.subarray(offset, offset + 4));
    }
  });

  it('corrects large tone differences without clipping the signed membrane', () => {
    const source = grey(9, 9, () => 15);
    const destination = grey(9, 9, () => 240);
    const mask = borderBoundaryMask(9, 9);
    const healed = healRegion(source, destination, mask, 9, 9, { linearLight: true });
    expect(healed[(4 * 9 + 4) * 4]).toBe(240);
    expect(healed[0]).toBe(15);
    expect(healed[3]).toBe(255);
  });

  it('keeps source texture and ignores the covered defect when matching tone', () => {
    const source = grey(17, 17, (x, y) => 140 + ((x + y) % 2) * 20);
    const destination = grey(17, 17, (x, y) => x > 4 && x < 12 && y > 4 && y < 12 ? 20 : 140 + ((x + y) % 2) * 20);
    const healed = healRegion(source, destination, borderBoundaryMask(17, 17), 17, 17, { linearLight: true });
    expect(healed).toEqual(source);
  });

  it('feathers in linear light and retains exact endpoints', () => {
    expect(blendHealChannel(0, 255, 0.5)).toBe(188);
    expect(blendHealChannel(22, 200, 0)).toBe(22);
    expect(blendHealChannel(22, 200, 1)).toBe(200);
  });
});
