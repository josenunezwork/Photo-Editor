import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';

import { blendHealChannel, blendHealPixelOver, healRegion } from './heal';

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

  it('keeps the same contracts with the multigrid solve the brush uses', () => {
    const flat = healRegion(grey(9, 9, () => 15), grey(9, 9, () => 240), borderBoundaryMask(9, 9), 9, 9, { linearLight: true, multigrid: true });
    expect(flat[(4 * 9 + 4) * 4]).toBe(240);
    expect(flat[0]).toBe(15);
    const source = grey(17, 17, (x, y) => 140 + ((x + y) % 2) * 20);
    const destination = grey(17, 17, (x, y) => x > 4 && x < 12 && y > 4 && y < 12 ? 20 : 140 + ((x + y) % 2) * 20);
    expect(healRegion(source, destination, borderBoundaryMask(17, 17), 17, 17, { linearLight: true, multigrid: true })).toEqual(source);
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

  it('matches blendHealChannel bit-for-bit on opaque destinations and composites visible alpha on transparent retouch layers', () => {
    const out = new Uint8Array(4);
    for (const weight of [0, 0.01, 0.25, 0.5, 0.75, 0.99, 1]) {
      for (const [dr, dg, db, hr, hg, hb] of [
        [0, 128, 255, 255, 64, 0],
        [18, 90, 210, 200, 150, 40],
        [140, 140, 140, 140, 140, 140],
      ] as const) {
        blendHealPixelOver(dr, dg, db, 255, hr, hg, hb, weight, out, 0);
        expect(out[0]).toBe(blendHealChannel(dr, hr, weight));
        expect(out[1]).toBe(blendHealChannel(dg, hg, weight));
        expect(out[2]).toBe(blendHealChannel(db, hb, weight));
        expect(out[3]).toBe(255);
      }
    }

    // Transparent retouch layer: writes feathered straight-alpha pixels with healed RGB.
    blendHealPixelOver(0, 0, 0, 0, 180, 150, 120, 0.5, out, 0);
    expect(Array.from(out)).toEqual([180, 150, 120, 128]);

    // Full coverage on transparent layer writes opaque healed RGB.
    blendHealPixelOver(0, 0, 0, 0, 180, 150, 120, 1, out, 0);
    expect(Array.from(out)).toEqual([180, 150, 120, 255]);

    // Zero or sub-half-byte coverage leaves transparent pixels clean (no hidden RGB).
    blendHealPixelOver(0, 0, 0, 0, 180, 150, 120, 0, out, 0);
    expect(Array.from(out)).toEqual([0, 0, 0, 0]);
    blendHealPixelOver(0, 0, 0, 0, 180, 150, 120, 0.001, out, 0);
    expect(Array.from(out)).toEqual([0, 0, 0, 0]);

    // Semi-transparent retouch layer (overlapping dab): linear-light straight-alpha src-over.
    blendHealPixelOver(0, 0, 0, 128, 255, 255, 255, 0.5, out, 0);
    // da = 128/255, sa = 0.5 -> outA ≈ 0.75098 (192), srcFactor = sa / outA ≈ 0.6658.
    expect(out[3]).toBe(192);
    expect(out[0]).toBe(blendHealChannel(0, 255, 0.5 / (0.5 + (128 / 255) * 0.5)));
    expect(out[1]).toBe(out[0]);
    expect(out[2]).toBe(out[0]);
  });
});

describe('healing beside a cut-out edge', () => {
  // A bright subject (left half) beside transparent pixels (right half). The
  // dab straddles the edge, so its ring touches both.
  const W = 32;
  const H = 32;
  function cutout(hidden: readonly [number, number, number]): Uint8ClampedArray {
    const data = new Uint8ClampedArray(W * H * 4);
    for (let i = 0; i < W * H; i += 1) {
      const opaque = i % W < 16;
      data.set(opaque ? [200, 200, 200, 255] : [...hidden, 0], i * 4);
    }
    return data;
  }
  const source = grey(W, H, () => 180);
  const mask = new Uint8Array(W * H);
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
    if (Math.hypot(x + 0.5 - 15, y + 0.5 - 16) <= 7) mask[y * W + x] = 1;
  }

  it.each([
    ['black', [0, 0, 0]],
    ['saturated red', [255, 0, 0]],
    ['saturated blue', [0, 0, 255]],
  ] as const)('matches the visible tone with no fringe when the hidden colour is %s', (_label, hidden) => {
    for (const multigrid of [true, false]) {
      const destination = cutout(hidden);
      const healed = healRegion(source, destination, mask, W, H, { linearLight: true, multigrid });
      let worst = 0;
      for (let i = 0; i < W * H; i += 1) {
        if (!mask[i] || destination[i * 4 + 3] === 0) continue;
        for (let c = 0; c < 3; c += 1) worst = Math.max(worst, Math.abs((healed[i * 4 + c] ?? 0) - 200));
      }
      expect(worst, `multigrid=${multigrid}`).toBeLessThanOrEqual(2);
      // Alpha is never written.
      for (let i = 0; i < W * H; i += 1) expect(healed[i * 4 + 3]).toBe(source[i * 4 + 3]);
    }
  });

  it('keeps fully opaque destinations on the unchanged solve', () => {
    const destination = grey(W, H, (x) => 120 + x);
    const before = healRegion(source, destination, mask, W, H, { linearLight: true, multigrid: true });
    destination[3] = 254; // A partly transparent ring pixel is still a real boundary colour.
    const after = healRegion(source, destination, mask, W, H, { linearLight: true, multigrid: true });
    expect(Array.from(after)).toEqual(Array.from(before));
  });
});
