import { HEAL_AUTOMATIC_MAX_RADIUS } from '@/lib/shell/healReadout';
import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';

import { blendHealChannel, blendHealPixelOver, healRegion } from './heal';
import { composeMultiSourceDonor, healComposedDonor, microAlignSampledSource } from './healMultiSource';
import * as spotHeal from './spotHeal';
import { seekSpotUnderBrush } from './spotUnderBrush';
import { createRasterLayer } from '@/model/Layer';
import { healDabGeometry } from '@/ui/canvas/hooks/gesturePolicies';
import { aimHealDab } from '@/ui/canvas/pixelOps/healDabAim';
import { cpuBudgetMs, measureBestCpuMs } from '@/test/cpuBudget';
import {
  applySpotHealPatches,
  copySpotHealRegion,
  solveMarkedSpotHeal,
} from '@/lib/automation/generalImage/markedSpotHeal';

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

describe('spotHeal', () => {
  const {
    findSpotHealSource, largestFittingHealDiameter, spotHealAutomaticSearchPlan, spotHealDabRect, spotHealSearchHasRoom,
    spotHealSearchRect, spotHealSourceRegionIsOpaque, SPOT_HEAL_AUTOMATIC_MAX_RADIUS, SPOT_HEAL_MAX_CANDIDATES,
  } = spotHeal;

  function image(width: number, height: number, fill: (x: number, y: number) => readonly [number, number, number, number]) {
    const data = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
      const rgba = fill(x, y);
      data.set(rgba, (y * width + x) * 4);
    }
    return { width, height, data };
  }

  const findSpotUnderBrush = (...input: Parameters<typeof seekSpotUnderBrush>) => {
    const seeking = seekSpotUnderBrush(...input);
    let step = seeking.next();
    while (!step.done) step = seeking.next();
    return step.value;
  };

  it('covers a spot the brush only just holds, and never a larger shape it only touches or lies on', () => {
    const disc = (radius: number, speck = 0) => image(160, 160, (x, y) => {
      const distance = Math.hypot(x + 0.5 - 80, y + 0.5 - 80);
      const value = distance < speck ? 20 : distance < radius ? 90 : 200 + (x + y) % 2;
      return [value, value, value, 255];
    });
    const spot = findSpotUnderBrush(disc(10), { x: 80, y: 80 }, 9, () => true)!;
    expect(spot.radius).toBeGreaterThan(11);
    expect(spot.coverageAt(80.5, 70.5)).toBe(1);
    expect(spot.coverageAt(80.5, 60.5)).toBe(0);
    // Beside a button: the repair stays the brush's own size and keeps the button's colour out.
    const beside = findSpotUnderBrush(disc(11), { x: 95, y: 80 }, 8, () => true)!;
    expect([beside.radius, beside.touchesAt(89, 80), beside.coverageAt(80, 80)]).toEqual([8, true, 0]);
    // A speck on the button, well inside the brush: nothing to add.
    expect(findSpotUnderBrush(disc(15, 3), { x: 80, y: 80 }, 9, () => true)).toBeNull();
  });

  it('takes in the halo of a soft spot on speckled ground, also with a ring that lies inside it', () => {
    const speckle = (x: number, y: number) => ((x * 7919 + y * 104729 + x * y * 31) % 41) - 20;
    const soft = (halo: number) => image(240, 240, (x, y) => {
      const fade = Math.max(0, 1 - Math.hypot(x + 0.5 - 120, y + 0.5 - 120) / 40);
      const value = 170 + speckle(x, y);
      return [value, value - halo * fade, value - halo * fade, 255];
    });
    for (const ring of [15, 24]) {
      const spot = findSpotUnderBrush(soft(110), { x: 122, y: 119 }, ring, () => true)!;
      expect(spot.radius).toBeGreaterThan(32);
      expect(spot.radius).toBeLessThan(52);
      expect(spot.coverageAt(120, 90)).toBe(1);
    }
    expect(findSpotUnderBrush(soft(0), { x: 122, y: 119 }, 24, () => true)).toBeNull();
  });

  it('covers nothing on the far side of a click whose soft spot reaches as far as is looked', () => {
    const soft = image(120, 120, (x, y) => {
      const value = Math.floor(180 - Math.max(0, 1 - Math.hypot(x + 0.5 - 67.5, y + 0.5 - 60.5) / 30) * 100);
      return [value, value, value, 255];
    });
    const spot = findSpotUnderBrush(soft, { x: 60.5, y: 60.5 }, 10, () => true)!;
    expect(spot.coverageAt(90, 60)).toBe(1);
    for (let y = 0; y < 120; y += 1) for (let x = 0; x < 28; x += 1) expect(spot.coverageAt(x, y)).toBe(0);
  });

  describe('healing edge capacity', () => {
    it.each([
      [{ x: 16.75, y: 500 }, 25],
      [{ x: 500, y: 982.4 }, 26],
      [{ x: 500, y: 999 }, 0],
    ])('fits the dab and its comparison ring at %j up to %i px', (center, capacity) => {
      const space = { center, width: 1000, height: 1000 };
      const fits = (diameter: number) => Boolean(spotHealDabRect(space, diameter)
        && spotHealSearchRect(space, spotHealAutomaticSearchPlan(diameter / 2)!));
      expect(largestFittingHealDiameter(48, fits)).toBe(capacity);
      if (capacity) expect(fits(capacity)).toBe(true);
      expect(fits(capacity + 1)).toBe(false);
    });

    it('allows clipped search windows and agrees with source lookup at fractional edges', () => {
      const center = { x: 30.25, y: 982.4 };
      const space = { center, width: 1000, height: 1000 };
      const rect = spotHealSearchRect(space, spotHealAutomaticSearchPlan(12.5)!)!;
      expect(rect.x).toBe(0);
      expect(rect.y + rect.h).toBe(1000);
      const pixels = image(rect.w, rect.h, () => [80, 90, 100, 255]);
      const target = { x: center.x - rect.x, y: center.y - rect.y };
      expect(findSpotHealSource(pixels, target, { radius: 12.5 })).not.toBeNull();
      expect(spotHealDabRect(space, 26)).not.toBeNull();
      expect(spotHealSearchRect(space, spotHealAutomaticSearchPlan(13)!)).not.toBeNull();
      expect(spotHealSearchRect(space, spotHealAutomaticSearchPlan(13.5)!)).toBeNull();
    });

    it('offers only sizes with room for an automatic source on small drawables', () => {
      const center = { x: 25, y: 25 };
      const pixels = image(50, 50, () => [80, 90, 100, 255]);
      const space = { ...pixels, center };
      const footprintFits = (diameter: number) => Boolean(spotHealDabRect(space, diameter)
        && spotHealSearchRect(space, spotHealAutomaticSearchPlan(diameter / 2)!));
      const sourceFits = (diameter: number) => {
        const plan = spotHealAutomaticSearchPlan(diameter / 2)!;
        const rect = spotHealSearchRect(space, plan)!;
        return spotHealSearchHasRoom({ center: { x: center.x - rect.x, y: center.y - rect.y }, width: rect.w, height: rect.h }, plan);
      };
      expect(largestFittingHealDiameter(48, footprintFits)).toBe(38);
      const capacity = largestFittingHealDiameter(48, footprintFits, sourceFits);
      expect(capacity).toBe(16);
      expect(findSpotHealSource(pixels, center, { radius: capacity / 2 })).not.toBeNull();
      expect(findSpotHealSource(pixels, center, { radius: (capacity + 1) / 2 })).toBeNull();
    });
  });

  describe('findSpotHealSource', () => {
    it('chooses a deterministic non-overlapping source from the closest suitable ring', () => {
      const pixels = image(25, 25, (x, y) => [x * 4, y * 4, (x + y) * 2, 255]);
      const first = findSpotHealSource(pixels, { x: 12, y: 12 }, { radius: 3 });
      const second = findSpotHealSource(pixels, { x: 12, y: 12 }, { radius: 3 });
      expect(first).toEqual(second);
      expect(first).not.toBeNull();
      expect(Math.max(Math.abs(first!.x - 12), Math.abs(first!.y - 12))).toBeGreaterThan(4);
    });

    it('avoids another blemish inside a source whose boundary matches perfectly', () => {
      const pixels = image(260, 260, (x, y) => {
        const defect = Math.hypot(x - 163, y - 130) < 4;
        return defect ? [20, 20, 20, 255] : [180, 180, 180, 255];
      });
      const source = findSpotHealSource(pixels, { x: 130, y: 130 }, { radius: 16 });
      expect(source).not.toBeNull();
      expect(Math.hypot(source!.x - 163, source!.y - 130)).toBeGreaterThan(20);
    });

    it('refuses target points whose comparison ring does not fit the drawable', () => {
      const pixels = image(8, 8, () => [100, 100, 100, 255]);
      expect(findSpotHealSource(pixels, { x: 0, y: 0 }, { radius: 3 })).toBeNull();
    });

    it('refuses when no candidate has an opaque full brush footprint and boundary ring', () => {
      const pixels = image(20, 20, (x, _y) => [120, 120, 120, x > 11 ? 0 : 255]);
      const result = findSpotHealSource(pixels, { x: 8, y: 10 }, { radius: 2, maxSearchRadius: 8 });
      expect(result).toBeNull();
    });

    it('supports the 96px footprint with deterministic bounded work', () => {
      const pixels = image(620, 620, () => [120, 120, 120, 255]);
      let result = null as ReturnType<typeof findSpotHealSource> | null;
      const cpuMs = measureBestCpuMs(() => {
        result = findSpotHealSource(pixels, { x: 310, y: 310 }, { radius: 96, maxSearchRadius: 96 });
      });
      expect(result).not.toBeNull();
      // The implementation samples at most this many candidate footprints; the
      // CPU budget catches an accidental exhaustive-ring regression without
      // treating OS scheduling jitter as a pixel-correctness failure.
      expect(SPOT_HEAL_MAX_CANDIDATES).toBe(128);
      expect(cpuMs).toBeLessThan(cpuBudgetMs(1_000));
    });

    it('does not inspect every alpha in candidates that cannot win at 48 or 96 px', () => {
      for (const radius of [24, 48]) {
        const width = 505;
        const target = { x: 252, y: 252 };
        let alphaReads = 0;
        const data: ArrayLike<number> = new Proxy({ length: width * width * 4 } as ArrayLike<number>, {
          get(array, property) {
            if (property === 'length') return array.length;
            if (Number(property) % 4 !== 3) return 120;
            alphaReads++;
            return 255;
          },
        });
        let candidates = 0;
        const result = findSpotHealSource({ width, height: width, data }, target, { radius }, () => { candidates++; return true; });
        expect(candidates).toBe(128);
        expect(result?.score).toBe(0);
        expect(alphaReads).toBeLessThan(candidates * (radius * 2 + 1) ** 2 / 2);
      }
    });

    it('shares caller/helper search geometry and scores a brush of up to 384px on a reduced copy', () => {
      const plan = spotHealAutomaticSearchPlan(16);
      expect(SPOT_HEAL_AUTOMATIC_MAX_RADIUS).toBe(48);
      expect(plan).toMatchObject({ radius: 16, exclusion: 33, maxSearchRadius: 96, searchPad: 116 });
      expect((plan!.searchPad * 2 + 1) ** 2).toBeLessThanOrEqual(512 * 512);
      expect(spotHealAutomaticSearchPlan(30)).toMatchObject({ radius: 30, maxSearchRadius: 180 });
      expect(spotHealAutomaticSearchPlan(48)).not.toBeNull();
      expect(spotHealAutomaticSearchPlan(HEAL_AUTOMATIC_MAX_RADIUS)).not.toBeNull();
      expect(spotHealAutomaticSearchPlan(HEAL_AUTOMATIC_MAX_RADIUS + 1)).toBeNull();
    });

    it('requires every source and Poisson-boundary pixel to remain opaque', () => {
      const source = image(5, 5, (x, y) => [1, 2, 3, x === 0 && y === 0 ? 0 : 255]);
      expect(spotHealSourceRegionIsOpaque(source)).toBe(false);
      expect(spotHealSourceRegionIsOpaque(image(5, 5, () => [1, 2, 3, 255]))).toBe(true);
    });

    it('reaches a valid far-annulus source instead of exhausting near rings', () => {
      const width = 620;
      const data = new Uint8ClampedArray(width * width * 4);
      const fillSquare = (cx: number, cy: number, radius: number, alpha: number) => {
        for (let y = cy - radius; y <= cy + radius; y += 1) for (let x = cx - radius; x <= cx + radius; x += 1) {
          const offset = (y * width + x) * 4;
          data[offset] = 80; data[offset + 1] = 90; data[offset + 2] = 100; data[offset + 3] = alpha;
        }
      };
      // target plus the final stratified (192px) candidate and its 40px boundary.
      fillSquare(310, 310, 40, 255);
      fillSquare(118, 298, 40, 255);
      const result = findSpotHealSource({ width, height: width, data }, { x: 310, y: 310 }, { radius: 32, maxSearchRadius: 192 });
      expect(result).toEqual(expect.objectContaining({ x: 118, y: 298 }));
    });

    it('rejects a semi-transparent pixel anywhere in the full source boundary square', () => {
      const pixels = image(60, 60, () => [80, 90, 100, 255]);
      pixels.data[((10 * 60 + 10) * 4) + 3] = 128;
      expect(spotHealSourceRegionIsOpaque(pixels)).toBe(false);
    });

    it('rejects a sampled score winner with a semi-transparent pixel between samples', () => {
      const pixels = image(260, 260, () => [80, 90, 100, 255]);
      const target = { x: 130, y: 130 };
      const allowed = (x: number, y: number) => (x === 163 && y === 130) || (x === 133 && y === 96);
      expect(findSpotHealSource(pixels, target, { radius: 16 }, allowed)).toMatchObject({ x: 163, y: 130 });
      pixels.data[(131 * pixels.width + 163) * 4 + 3] = 128;
      expect(findSpotHealSource(pixels, target, { radius: 16 }, allowed)).toMatchObject({ x: 133, y: 96 });
    });
  });


  it('keeps textured sources ahead of a smooth interior with an equally matching boundary', () => {
    const pixels = image(260, 260, (x, y) => [170 + ((x + y) % 2) * 20, 170 + ((x + y) % 2) * 20, 170 + ((x + y) % 2) * 20, 255]);
    // The closest source's ring is unchanged, but its interior has no texture.
    for (let y = 114; y <= 146; y++) for (let x = 147; x <= 179; x++) {
      const i = (y * 260 + x) * 4;
      pixels.data[i] = 180; pixels.data[i + 1] = 180; pixels.data[i + 2] = 180;
    }
    const found = findSpotHealSource(pixels, { x: 130, y: 130 }, { radius: 16 });
    expect(found).not.toBeNull();
    const i = (found!.y * 260 + found!.x) * 4;
    expect(Math.abs(pixels.data[i]! - pixels.data[i + 4]!)).toBe(20);
  });

  const dabCenter = { x: 120, y: 120 };
  const scratch = [242, 86, 58, 255] as const;
  const speck = [245, 40, 40, 255] as const;
  const ground = [48, 148, 72, 255] as const;

  function horizontalGroove() {
    const truth = image(240, 240, (_x, y) => {
      if (y < dabCenter.y) return [182, 180, 176, 255];
      if (y <= dabCenter.y + 1) return [55, 58, 62, 255];
      return [170, 168, 164, 255];
    });
    const damaged = { ...truth, data: truth.data.slice() };
    for (let y = 115; y <= 125; y += 1) for (let x = 117; x <= 123; x += 1) {
      damaged.data.set(scratch, (y * truth.width + x) * 4);
    }
    return { truth, damaged };
  }

  function verticalBevel() {
    const truth = image(240, 240, (x) => {
      if (x === 119 || x === 120) return [156, 130, 104, 255];
      if (x === 121) return [252, 248, 232, 255];
      return [210, 182, 150, 255];
    });
    const damaged = { ...truth, data: truth.data.slice() };
    for (let y = 115; y <= 125; y += 1) for (let x = 117; x <= 123; x += 1) {
      if (Math.hypot(x - dabCenter.x, y - dabCenter.y) <= 5.5) damaged.data.set(scratch, (y * truth.width + x) * 4);
    }
    return { truth, damaged };
  }

  function healDab(
    damaged: ReturnType<typeof image>,
    radius: number,
    coverageAt = (_x: number, _y: number) => 1,
  ) {
    const { width, height, data } = damaged;
    const stats = { signedGradientReached: 0 };
    const lookup = vi.spyOn(spotHeal, 'findSpotHealSource').mockImplementation((pixels, target, options, allowed) =>
      findSpotHealSource(pixels, target, { ...options, stats }, allowed));
    let result: ReturnType<typeof solveMarkedSpotHeal>;
    try {
      result = solveMarkedSpotHeal({
        size: { width, height },
        points: [{ ...dabCenter, radius }],
        coverageAt,
        readRegion: rect => copySpotHealRegion(data, width, rect),
      });
    } finally {
      lookup.mockRestore();
    }
    expect(result.components).toMatchObject([{ status: 'changed', sourceCandidates: 128 }]);
    expect(result.patches).not.toBeNull();
    const healed = Uint8Array.from(data);
    applySpotHealPatches(healed, { x: 0, y: 0, w: width, h: height }, result.patches!);

    const sampled: number[] = [];
    let outsideChanges = 0;
    let alphaChanges = 0;
    for (let i = 0; i < healed.length; i += 4) {
      const x = (i / 4) % width;
      const y = Math.floor(i / 4 / width);
      if (healed[i + 3] !== data[i + 3]) alphaChanges++;
      if (Math.hypot(x - dabCenter.x, y - dabCenter.y) < radius && coverageAt(x, y) > 0) sampled.push(i);
      else if (healed[i] !== data[i] || healed[i + 1] !== data[i + 1] || healed[i + 2] !== data[i + 2]) outsideChanges++;
    }
    expect(outsideChanges).toBe(0);
    expect(alphaChanges).toBe(0);
    return { healed, sampled, reached: stats.signedGradientReached };
  }

  function dabMae({ healed, sampled }: ReturnType<typeof healDab>, truth: ArrayLike<number>) {
    let error = 0;
    for (const i of sampled) for (let c = 0; c < 3; c += 1) error += Math.abs(healed[i + c]! - truth[i + c]!);
    return error / (sampled.length * 3);
  }

  function distanceRgb(data: ArrayLike<number>, index: number, color: readonly number[]) {
    return Math.hypot(data[index]! - color[0]!, data[index + 1]! - color[1]!, data[index + 2]! - color[2]!);
  }

  describe('signed ring-gradient Spot Heal scoring', () => {
    it('preserves an admitted horizontal groove across a scratch', () => {
      const { truth, damaged } = horizontalGroove();
      expect(dabMae(healDab(damaged, 10), truth.data)).toBeLessThanOrEqual(1);
    });

    it('locks onto a beveled vertical seam without a lateral jog', () => {
      const { truth, damaged } = verticalBevel();
      for (const radius of [10, 12]) {
        expect.soft(dabMae(healDab(damaged, radius), truth.data)).toBeLessThanOrEqual(3);
      }
    });

    it('avoids copying a sibling speck on the aligned groove donor', () => {
      const { damaged } = horizontalGroove();
      for (let y = 116; y <= 124; y += 1) for (let x = 73; x <= 81; x += 1) {
        if (Math.hypot(x - 77, y - 120) <= 4) damaged.data.set(speck, (y * damaged.width + x) * 4);
      }
      const { healed, sampled, reached } = healDab(damaged, 10);
      expect(sampled.filter(i => distanceRgb(healed, i, speck) <= 40)).toHaveLength(0);
      expect(reached).toBeGreaterThan(0);
    });

    it('keeps ground color off a printed outline', () => {
      const outline = [20, 20, 22, 255] as const;
      const truth = image(240, 240, x => x < 117 ? ground : x < 123 ? outline : [205, 46, 42, 255]);
      const damaged = { ...truth, data: truth.data.slice() };
      for (let y = 116; y <= 124; y += 1) for (let x = 118; x <= 122; x += 1) {
        damaged.data.set([235, 235, 235, 255], (y * truth.width + x) * 4);
      }
      const result = healDab(damaged, 10);
      expect(dabMae(result, truth.data)).toBeLessThanOrEqual(11.90);
      expect(result.sampled.filter(i => truth.data[i] === outline[0] && distanceRgb(result.healed, i, ground) <= 40)).toHaveLength(0);
      expect(result.reached).toBeGreaterThan(0);
    });

    it('keeps the flat-field donor and healed bytes identical to main', () => {
      const flat = [140, 145, 150, 255] as const;
      const truth = image(240, 240, () => flat);
      const damaged = image(240, 240, (x, y) => Math.hypot(x - dabCenter.x, y - dabCenter.y) <= 4
        ? [230, 230, 230, 255] : flat);
      expect(findSpotHealSource(damaged, dabCenter, { radius: 12 })).toEqual({ x: 145, y: 120, score: 0 });
      const { healed, reached } = healDab(damaged, 12);
      expect(reached).toBe(0);
      expect(Buffer.compare(healed, Uint8Array.from(truth.data))).toBe(0);
    });

    it('reaches the signed-gradient term on both seam orientations', () => {
      expect.soft(healDab(horizontalGroove().damaged, 10).reached).toBeGreaterThan(0);
      expect.soft(healDab(verticalBevel().damaged, 10).reached).toBeGreaterThan(0);
    });

    it('preserves touching pixels with the scratch color outside explicit coverage', () => {
      const { damaged } = verticalBevel();
      const rightOfCoverage = dabCenter.x + 3;
      damaged.data.set(scratch, (dabCenter.y * damaged.width + rightOfCoverage) * 4);
      expect(healDab(damaged, 10, x => x < rightOfCoverage ? 1 : 0).reached).toBeGreaterThan(0);
    });

    it('keeps gradient reads within the admitted rows of the target and source', () => {
      const width = 240;
      // At radius 12 the stride lands on the last row of the 15 px ring.
      const rowAfterRing = dabCenter.y + 16;
      let readsAfterRing = 0;
      const data = new Proxy({ length: width * width * 4 } as ArrayLike<number>, {
        get(array, key) {
          if (key === 'length') return array.length;
          const index = Number(key);
          if (Math.floor(index / 4 / width) === rowAfterRing) readsAfterRing++;
          return index % 4 === 3 ? 255 : 140;
        },
      });
      const source = findSpotHealSource({ width, height: width, data }, dabCenter, { radius: 12 },
        (x, y) => x === 145 && y === dabCenter.y);
      expect(source).toEqual({ x: 145, y: 120, score: 0 });
      expect(readsAfterRing).toBe(0);
    });
  });

  describe('multi-source composition and sampled micro-alignment', () => {
    it('stitches two spatially distinct donors along a two-texture boundary and closes the internal seam in linear light', () => {
      const w = 41, h = 41, cx = 20, cy = 20, r = 13;
      const holes = new Uint8Array(w * h);
      for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
        if (Math.hypot(x - cx, y - cy) <= r) holes[y * w + x] = 1;
      }
      // Destination: left half vertical stripes (185 ± 35), right half horizontal stripes (115 ± 35), dark blemish inside hole.
      const leftTex = (x: number) => 185 + Math.round(35 * Math.sin(x * 0.85));
      const rightTex = (y: number) => 115 + Math.round(35 * Math.sin(y * 0.85));
      const dest = grey(w, h, (x, y) => (holes[y * w + x] ? 25 : x < cx ? leftTex(x) : rightTex(y)));
      // Donor A carries only the left vertical texture; Donor B carries only the right horizontal texture.
      const srcA = grey(w, h, (x) => leftTex(x));
      const srcB = grey(w, h, (_x, y) => rightTex(y));
      const composed = composeMultiSourceDonor([srcA, srcB], dest, holes, w, h);
      expect(composed.stitched).toBe(true);
      expect(composed.seamPush).toBeDefined();
      const multi = healComposedDonor(composed, dest, holes, w, h);
      const single = healRegion(srcA, dest, holes, w, h, { linearLight: true, multigrid: true });
      // Multi-source preserves the right half's horizontal stripe variation (which single-source srcA lacks entirely).
      let multiRightErr = 0, singleRightErr = 0, n = 0;
      for (let y = cy - 7; y <= cy + 7; y += 1) for (let x = cx + 4; x <= cx + 9; x += 1) {
        if (!holes[y * w + x]) continue;
        const truth = rightTex(y);
        multiRightErr += Math.abs(multi[(y * w + x) * 4]! - truth);
        singleRightErr += Math.abs(single[(y * w + x) * 4]! - truth);
        n += 1;
      }
      expect(multiRightErr / n).toBeLessThan(singleRightErr / n * 0.55);
    });

    it('snaps a user-sampled patch within +-3 px to align a stripe phase on the rim', () => {
      const tw = 31, th = 31, pad = 3;
      const stripe = (x: number, y: number) => 130 + Math.round(40 * Math.sin((x + y * 0.25) * 0.75));
      const target = { width: tw, height: th, data: grey(tw, th, stripe) };
      // Source window shifted by (+2, 0) so the optimal snap back is (-2, 0).
      const sw = tw + pad * 2, sh = th + pad * 2;
      const win = { width: sw, height: sh, data: grey(sw, sh, (x, y) => stripe(x - pad + 2, y - pad)) };
      const shift = microAlignSampledSource(target, win, pad, 10, pad);
      expect(shift).toEqual({ dx: -2, dy: 0 });
    });

    it('reads document-space target pixels when micro-aligning All layers on an offset plain layer', () => {
      const W = 220, H = 220;
      // Vertical stripes in document space; target at doc (140, 140) on a layer offset by (+60, +60).
      const stripe = (x: number, y: number) => 130 + Math.round(40 * Math.sin((x + y * 0.25) * 0.75));
      const docPx = grey(W, H, stripe);
      const layer = { ...createRasterLayer({ name: 'Offset', width: 160, height: 160 }), offset: { x: 60, y: 60 } };
      const doc = { id: 'd', width: W, height: H, layers: [layer], selection: null } as unknown as Parameters<typeof healDabGeometry>[1];
      const target = { kind: 'layer' as const, layer, width: 160, height: 160, offset: layer.offset };
      const readRects: { x: number; y: number; w: number; h: number }[] = [];
      const readDoc = (rect: { x: number; y: number; w: number; h: number }) => {
        readRects.push(rect);
        const data = new Uint8Array(rect.w * rect.h * 4);
        for (let y = 0; y < rect.h; y += 1) {
          const s = ((rect.y + y) * W + rect.x) * 4;
          data.set(docPx.subarray(s, s + rect.w * 4), y * rect.w * 4);
        }
        return { width: rect.w, height: rect.h, data };
      };
      // Source point shifted by +2 px in X relative to stripes so micro-alignment snaps dx = -2 if it reads doc (140,140).
      const geomAt = (sz: number) => healDabGeometry(target, doc, { x: 140, y: 140 }, { x: 62, y: 140 }, true, sz);
      const geom = geomAt(20)!;
      const gen = aimHealDab({
        geometry: geom, geometryAt: geomAt, diameter: 20, layer, docPoint: { x: 140, y: 140 },
        sampleMerged: true, space: { width: W, height: H }, firstDab: true, read: readDoc,
      });
      let step = gen.next();
      while (!step.done) step = gen.next();
      // Every document read for the target must sit around doc x≈140 (layer x=80 + offset 60), never at un-offset layer x=80.
      const targetRead = readRects.find((r) => r.w === geom.targetRect.w && r.h === geom.targetRect.h);
      expect(targetRead).toEqual({
        x: geom.targetRect.x + 60,
        y: geom.targetRect.y + 60,
        w: geom.targetRect.w,
        h: geom.targetRect.h,
      });
    });
  });
});
