import { describe, expect, it } from 'vitest';

import { applySpotHealPatches, copySpotHealRegion, solveMarkedSpotHeal } from '@/lib/automation/generalImage/markedSpotHeal';

import { findSpotHealSource, largestFittingHealDiameter, spotHealAutomaticSearchPlan, spotHealDabRect, spotHealSearchHasRoom, spotHealSearchRect, spotHealSourceRegionIsOpaque, SPOT_HEAL_AUTOMATIC_MAX_RADIUS, SPOT_HEAL_MAX_CANDIDATES } from './spotHeal';

function image(width: number, height: number, fill: (x: number, y: number) => readonly [number, number, number, number]) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const rgba = fill(x, y);
    data.set(rgba, (y * width + x) * 4);
  }
  return { width, height, data };
}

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
    const started = performance.now();
    const result = findSpotHealSource(pixels, { x: 310, y: 310 }, { radius: 96, maxSearchRadius: 96 });
    expect(result).not.toBeNull();
    // The implementation samples at most this many candidate footprints; the
    // loose duration ceiling catches an accidental exhaustive-ring regression
    // without treating CI scheduling jitter as a pixel-correctness failure.
    expect(SPOT_HEAL_MAX_CANDIDATES).toBe(128);
    expect(performance.now() - started).toBeLessThan(1_000);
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

  it('shares caller/helper search geometry and requires an explicit source above a 96px brush', () => {
    const plan = spotHealAutomaticSearchPlan(16);
    expect(SPOT_HEAL_AUTOMATIC_MAX_RADIUS).toBe(48);
    expect(plan).toMatchObject({ radius: 16, exclusion: 33, maxSearchRadius: 96, searchPad: 116 });
    expect((plan!.searchPad * 2 + 1) ** 2).toBeLessThanOrEqual(512 * 512);
    expect(spotHealAutomaticSearchPlan(30)).toMatchObject({ radius: 30, maxSearchRadius: 180 });
    expect(spotHealAutomaticSearchPlan(48)).not.toBeNull();
    expect(spotHealAutomaticSearchPlan(49)).toBeNull();
    expect(spotHealAutomaticSearchPlan(96)).toBeNull();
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

const ground = [175, 178, 182, 255] as const;
const rail = [32, 34, 38, 255] as const;
const redSpeck = [245, 40, 40, 255] as const;
const shelfPoint = { x: 120, y: 120, radius: 14 };
const seamPoint = { x: 120, y: 120, radius: 12 };

function shelf(sibling = false) {
  const truth = image(240, 240, (_x, y) => Math.abs(y - 120) <= 2 ? rail : ground);
  const damaged = image(240, 240, (x, y) => {
    if (Math.abs(x - 120) <= 3 && Math.abs(y - 120) <= 8) return [235, 235, 235, 255];
    if (sibling && Math.hypot(x - 148, y - 120) <= 4) return redSpeck;
    return Math.abs(y - 120) <= 2 ? rail : ground;
  });
  return { truth, damaged };
}

function verticalSeam() {
  const column = (x: number): readonly [number, number, number, number] =>
    x < 119 ? [182, 180, 174, 255] : x <= 120 ? [34, 36, 40, 255] : [156, 154, 148, 255];
  return {
    truth: image(240, 240, column),
    damaged: image(240, 240, (x, y) => x >= 114 && x <= 125 && Math.abs(y - 120) <= 3
      ? [242, 86, 58, 255] : column(x)),
  };
}

function healDab(damaged: ReturnType<typeof image>, point: typeof shelfPoint) {
  const { width, height, data } = damaged;
  const result = solveMarkedSpotHeal({
    size: { width, height },
    points: [point],
    coverageAt: () => 1,
    readRegion: rect => copySpotHealRegion(data, width, rect),
  });
  expect(result.components[0]).toMatchObject({ status: 'changed', sourceCandidates: 128 });
  if (!result.patches) throw new Error('The planted spot could not be healed');
  const healed = Uint8Array.from(data);
  applySpotHealPatches(healed, { x: 0, y: 0, w: width, h: height }, result.patches);
  let outside = 0;
  let alpha = 0;
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const i = (y * width + x) * 4;
    if (healed[i + 3] !== data[i + 3]) alpha += 1;
    if (Math.hypot(x - point.x, y - point.y) >= point.radius
      && (healed[i] !== data[i] || healed[i + 1] !== data[i + 1] || healed[i + 2] !== data[i + 2])) outside += 1;
  }
  expect({ outside, alpha }).toEqual({ outside: 0, alpha: 0 });
  return healed;
}

function mae(truth: ReturnType<typeof image>, healed: Uint8Array, included: (x: number, y: number) => boolean) {
  let total = 0;
  let count = 0;
  for (let y = 0; y < truth.height; y += 1) for (let x = 0; x < truth.width; x += 1) {
    if (!included(x, y)) continue;
    const i = (y * truth.width + x) * 4;
    for (let c = 0; c < 3; c += 1) total += Math.abs(healed[i + c]! - truth.data[i + c]!);
    count += 3;
  }
  return total / count;
}

const inShelfBand = (x: number, y: number) => Math.abs(x - 120) <= 12 && Math.abs(y - 120) <= 2;

describe('spot heal ring scoring', () => {
  it('preserves a horizontal shelf rail across a vertical scratch', () => {
    const { truth, damaged } = shelf();
    expect(mae(truth, healDab(damaged, shelfPoint), inShelfBand)).toBeLessThanOrEqual(1);
  });

  it('keeps a two-pixel vertical seam aligned across a scratch', () => {
    const { truth, damaged } = verticalSeam();
    const healed = healDab(damaged, seamPoint);
    expect(mae(truth, healed, (x, y) => Math.hypot(x - seamPoint.x, y - seamPoint.y) < seamPoint.radius))
      .toBeLessThanOrEqual(3);
  });

  it('preserves the rail without copying a sibling speck 28 pixels away', () => {
    const { truth, damaged } = shelf(true);
    const healed = healDab(damaged, shelfPoint);
    let copied = 0;
    for (let y = 107; y <= 133; y += 1) for (let x = 107; x <= 133; x += 1) {
      if (Math.hypot(x - 120, y - 120) >= shelfPoint.radius) continue;
      const i = (y * truth.width + x) * 4;
      if (Math.hypot(healed[i]! - redSpeck[0], healed[i + 1]! - redSpeck[1], healed[i + 2]! - redSpeck[2]) <= 40) copied += 1;
    }
    expect.soft(copied).toBe(0);
    expect(mae(truth, healed, inShelfBand)).toBeLessThanOrEqual(1);
  });

  it('preserves a printed corner without bringing ground onto the outline', () => {
    const point = { x: 117, y: 117, radius: 10 };
    const green = [48, 148, 72, 255] as const;
    const black = [20, 20, 22, 255] as const;
    const corner = (x: number, y: number) => x < 114 || y < 114 ? green : x < 120 || y < 120 ? black : [205, 46, 42, 255] as const;
    const truth = image(240, 240, corner);
    const damaged = image(240, 240, (x, y) => Math.abs(x - point.x) <= 2 && Math.abs(y - point.y) <= 4
      ? [235, 235, 235, 255] : corner(x, y));
    const healed = healDab(damaged, point);
    let groundOnOutline = 0;
    for (let y = 108; y <= 126; y += 1) for (let x = 108; x <= 126; x += 1) {
      if (corner(x, y) !== black || Math.hypot(x - point.x, y - point.y) >= point.radius) continue;
      const i = (y * truth.width + x) * 4;
      if (Math.hypot(healed[i]! - green[0], healed[i + 1]! - green[1], healed[i + 2]! - green[2]) <= 40) groundOnOutline += 1;
    }
    expect.soft(groundOnOutline).toBe(0);
    expect(mae(truth, healed, (x, y) => Math.hypot(x - point.x, y - point.y) < point.radius))
      .toBeLessThanOrEqual(30.472131147540985);
  });

  it('keeps the flat-field donor and healed bytes identical to main', () => {
    const colour = [140, 145, 150, 255] as const;
    const damaged = image(240, 240, (x, y) => Math.hypot(x - 120, y - 120) <= 4 ? [230, 230, 230, 255] : colour);
    expect(findSpotHealSource(damaged, seamPoint, { radius: seamPoint.radius })).toEqual({ x: 145, y: 120, score: 0 });
    expect(Buffer.compare(healDab(damaged, seamPoint), Uint8Array.from(image(240, 240, () => colour).data))).toBe(0);
  });

  it('reaches the new scoring terms on shelf and seam candidates', () => {
    for (const { point, damaged } of [
      { point: shelfPoint, damaged: shelf().damaged },
      { point: seamPoint, damaged: verticalSeam().damaged },
    ]) {
      const stats = { isotropicGuardReached: 0, signedGradientReached: 0 };
      const options = { radius: point.radius, stats };
      expect(findSpotHealSource(damaged, point, options)).not.toBeNull();
      expect.soft(stats.signedGradientReached).toBeGreaterThan(0);
      if (point === shelfPoint) expect.soft(stats.isotropicGuardReached).toBeGreaterThan(0);
    }
  });
});
