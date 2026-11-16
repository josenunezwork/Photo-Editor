import { readFileSync } from 'node:fs';

import { describe, expect, it, vi } from 'vitest';

import * as color from '@/lib/color/color';

import {
  CARVE_WORKING_CAP,
  carveHeight,
  carveHeightSteps,
  carveWidth,
  computeEnergy,
  findLowestVerticalSeams,
  findLowestVerticalSeamsSteps,
  findVerticalSeam,
  insertVerticalSeams,
  insertVerticalSeamsSteps,
  planCarveWorking,
  removeVerticalSeam,
  removeVerticalSeamsBatch,
  removeVerticalSeamsBatchSteps,
  resampleBilinear,
  resampleBilinearSteps,
  resampleBilinearUncached,
  seamCarveSteps,
  seamCarve,
  transposeImage,
  transposeImageSteps,
  type CarveImage,
} from './seamCarving';

/** Build a solid-color RGBA image. */
function solid(width: number, height: number, r: number, g: number, b: number, a = 255): CarveImage {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i += 1) {
    data[i * 4] = r;
    data[i * 4 + 1] = g;
    data[i * 4 + 2] = b;
    data[i * 4 + 3] = a;
  }
  return { width, height, data };
}

/** Paint a full vertical column a single color. */
function paintColumn(img: CarveImage, x: number, r: number, g: number, b: number): void {
  for (let y = 0; y < img.height; y += 1) {
    const i = (y * img.width + x) * 4;
    img.data[i] = r;
    img.data[i + 1] = g;
    img.data[i + 2] = b;
    img.data[i + 3] = 255;
  }
}

/** Frozen pre-PERF3 oracle: keep byte association and channel semantics explicit. */
function baselineResample(img: CarveImage, targetWidth: number, targetHeight: number): CarveImage {
  const tw = Math.max(1, Math.round(targetWidth));
  const th = Math.max(1, Math.round(targetHeight));
  const { width, height, data } = img;
  if (tw === width && th === height) return { width, height, data: new Uint8ClampedArray(data) };

  const out = new Uint8ClampedArray(tw * th * 4);
  const scaleX = width / tw;
  const scaleY = height / th;
  for (let y = 0; y < th; y += 1) {
    const sy = Math.min(height - 1, Math.max(0, (y + 0.5) * scaleY - 0.5));
    const y0 = Math.floor(sy);
    const y1 = Math.min(height - 1, y0 + 1);
    const fy = sy - y0;
    for (let x = 0; x < tw; x += 1) {
      const sx = Math.min(width - 1, Math.max(0, (x + 0.5) * scaleX - 0.5));
      const x0 = Math.floor(sx);
      const x1 = Math.min(width - 1, x0 + 1);
      const fx = sx - x0;
      const offsets = [
        (y0 * width + x0) * 4,
        (y0 * width + x1) * 4,
        (y1 * width + x0) * 4,
        (y1 * width + x1) * 4,
      ];
      const weights = [(1 - fx) * (1 - fy), fx * (1 - fy), (1 - fx) * fy, fx * fy];
      const dst = (y * tw + x) * 4;
      const alpha = offsets.reduce((sum, offset, index) => sum + data[offset + 3] * weights[index], 0) / 255;
      out[dst + 3] = Math.round(alpha * 255);
      for (let channel = 0; channel < 3; channel += 1) {
        const linear = offsets.reduce((sum, offset, index) => {
          const straight = color.srgbToLinearChannel(data[offset + channel] / 255);
          return sum + (alpha === 0
            ? straight * weights[index]
            : straight * (data[offset + 3] / 255) * weights[index]);
        }, 0);
        out[dst + channel] = Math.round(color.linearToSrgbChannel(alpha === 0 ? linear : linear / alpha) * 255);
      }
    }
  }
  return { width: tw, height: th, data: out };
}

function patterned(width: number, height: number): CarveImage {
  const data = new Uint8ClampedArray(width * height * 4);
  let state = 0x6d2b79f5;
  for (let index = 0; index < data.length; index += 1) {
    state = (state * 1664525 + 1013904223) >>> 0;
    data[index] = state >>> 24;
  }
  return { width, height, data };
}

function drainSteps<T>(steps: Generator<void, T, void>): { value: T; yields: number } {
  let yields = 0;
  let next = steps.next();
  while (!next.done) { yields += 1; next = steps.next(); }
  return { value: next.value, yields };
}

describe('computeEnergy', () => {
  it('is zero everywhere for a uniform image (replicated borders)', () => {
    const img = solid(3, 3, 120, 120, 120);
    const energy = computeEnergy(img.data, img.width, img.height);
    expect(Array.from(energy)).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0]);
  });

  it('peaks beside a one-pixel-wide bright stripe, not on it (central difference)', () => {
    const img = solid(5, 3, 100, 100, 100);
    paintColumn(img, 2, 255, 255, 255);
    const energy = computeEnergy(img.data, img.width, img.height);
    // The stripe column sees equal neighbours on both sides → gradient 0.
    expect(energy[2]).toBe(0);
    // The columns immediately left/right of the stripe see the contrast.
    expect(energy[1]).toBeGreaterThan(0);
    expect(energy[3]).toBeGreaterThan(0);
  });

  it('biases energy by the weight field (protect up, remove down)', () => {
    const img = solid(3, 1, 50, 50, 50);
    const weights = new Float32Array([0, 1, -1]);
    const energy = computeEnergy(img.data, img.width, img.height, weights);
    expect(energy[0]).toBe(0);
    expect(energy[1]).toBeGreaterThan(10_000); // protected
    expect(energy[2]).toBeLessThan(-10_000); // marked for removal
  });
});

describe('findVerticalSeam', () => {
  it('follows the minimum-cost path through a hand-built energy map', () => {
    // Cheapest diagonal: (0,0) -> (1,1) -> (2,2).
    const energy = new Float32Array([
      0, 5, 5,
      5, 0, 5,
      5, 5, 0,
    ]);
    const seam = findVerticalSeam(energy, 3, 3);
    expect(Array.from(seam)).toEqual([0, 1, 2]);
  });

  it('keeps the seam connected (adjacent rows differ by at most 1)', () => {
    const img = solid(8, 8, 80, 90, 100);
    paintColumn(img, 4, 255, 0, 0);
    const energy = computeEnergy(img.data, img.width, img.height);
    const seam = findVerticalSeam(energy, img.width, img.height);
    for (let y = 1; y < seam.length; y += 1) {
      expect(Math.abs(seam[y] - seam[y - 1])).toBeLessThanOrEqual(1);
    }
  });

  it('avoids a strongly protected column and targets a remove-marked one', () => {
    const img = solid(5, 4, 60, 60, 60);
    const protectWeights = new Float32Array(5 * 4);
    for (let y = 0; y < 4; y += 1) protectWeights[y * 5 + 2] = 1; // protect column 2
    const protectEnergy = computeEnergy(img.data, img.width, img.height, protectWeights);
    const protectSeam = findVerticalSeam(protectEnergy, img.width, img.height);
    expect(Array.from(protectSeam)).not.toContain(2);

    const removeWeights = new Float32Array(5 * 4);
    for (let y = 0; y < 4; y += 1) removeWeights[y * 5 + 2] = -1; // mark column 2 for removal
    const removeEnergy = computeEnergy(img.data, img.width, img.height, removeWeights);
    const removeSeam = findVerticalSeam(removeEnergy, img.width, img.height);
    expect(Array.from(removeSeam)).toEqual([2, 2, 2, 2]);
  });
});

describe('removeVerticalSeam', () => {
  it('drops exactly one pixel per row and preserves height', () => {
    const img = solid(2, 2, 0, 0, 0);
    // Tag each pixel so we can see which survives. (x,y) -> red = x*10 + y.
    for (let y = 0; y < 2; y += 1) {
      for (let x = 0; x < 2; x += 1) {
        img.data[(y * 2 + x) * 4] = x * 10 + y;
      }
    }
    const result = removeVerticalSeam(img, new Int32Array([1, 0])); // remove (1,0) and (0,1)
    expect(result.width).toBe(1);
    expect(result.height).toBe(2);
    expect(result.data[0]).toBe(0); // row 0 kept x=0 → 0*10+0
    expect(result.data[4]).toBe(11); // row 1 kept x=1 → 1*10+1
  });
});

describe('carveWidth', () => {
  it('shrinks to the exact target width and preserves height', () => {
    const img = solid(10, 6, 130, 140, 150);
    paintColumn(img, 5, 255, 0, 0); // a subject the carve should prefer to keep
    const result = carveWidth(img, 6);
    expect(result.width).toBe(6);
    expect(result.height).toBe(6);
  });

  it('grows to the exact target width', () => {
    const img = solid(4, 3, 200, 100, 50);
    const result = carveWidth(img, 7);
    expect(result.width).toBe(7);
    expect(result.height).toBe(3);
    // A uniform image grown by averaged seams stays uniform.
    for (let i = 0; i < result.width * result.height; i += 1) {
      expect(result.data[i * 4]).toBe(200);
      expect(result.data[i * 4 + 1]).toBe(100);
      expect(result.data[i * 4 + 2]).toBe(50);
    }
  });

  it('grows past 2x without leaving an uninitialized trailing column (regression)', () => {
    const img = solid(4, 3, 180, 90, 30); // opaque; target 9 > 2x width (8)
    const result = carveWidth(img, 9);
    expect(result.width).toBe(9);
    expect(result.height).toBe(3);
    for (let i = 0; i < result.width * result.height; i += 1) {
      expect(result.data[i * 4 + 3]).toBe(255); // no transparent-black columns
    }
  });

  it('returns a copy (not the same buffer) when the target equals the width', () => {
    const img = solid(4, 4, 10, 20, 30);
    const result = carveWidth(img, 4);
    expect(result.width).toBe(4);
    expect(result.data).not.toBe(img.data);
    expect(Array.from(result.data)).toEqual(Array.from(img.data));
  });

  it('is deterministic — identical inputs produce identical output', () => {
    const a = solid(12, 8, 90, 90, 90);
    paintColumn(a, 7, 0, 200, 0);
    const b = solid(12, 8, 90, 90, 90);
    paintColumn(b, 7, 0, 200, 0);
    const ra = carveWidth(a, 8);
    const rb = carveWidth(b, 8);
    expect(Array.from(ra.data)).toEqual(Array.from(rb.data));
  });
});

describe('insertVerticalSeams', () => {
  it('caps insertion at width-1 (the max number of distinct seams) per call', () => {
    const img = solid(3, 2, 1, 2, 3);
    const result = insertVerticalSeams(img, 100);
    expect(result.width).toBe(5); // 3 + min(100, width-1=2)
  });

  it('no-ops for a non-positive count', () => {
    const img = solid(3, 2, 1, 2, 3);
    expect(insertVerticalSeams(img, 0).width).toBe(3);
    expect(insertVerticalSeams(img, -4).width).toBe(3);
  });

  it('fills every output column — never leaves a transparent trailing column', () => {
    const img = solid(5, 3, 200, 100, 50); // fully opaque
    const result = insertVerticalSeams(img, 3);
    expect(result.width).toBe(8);
    // Every column must have real pixels (opaque), not zero-initialized transparent black.
    for (let i = 0; i < result.width * result.height; i += 1) {
      expect(result.data[i * 4 + 3]).toBe(255);
    }
  });

  it('inserts a linear-light, premultiplied midpoint for unequal alpha', () => {
    const img: CarveImage = {
      width: 3,
      height: 1,
      data: new Uint8ClampedArray([
        255, 0, 0, 64,
        0, 0, 255, 192,
        12, 34, 56, 255,
      ]),
    };
    // The large negative bias makes the first seam deterministic, so the new
    // pixel is the midpoint of the red and blue texels above.
    const result = insertVerticalSeams(img, 1, new Float32Array([-1, 0, 0]));

    expect(Array.from(result.data.slice(0, 4))).toEqual([255, 0, 0, 64]);
    expect(Array.from(result.data.slice(4, 8))).toEqual([137, 0, 225, 128]);
  });

  it('keeps an inserted endpoint texel byte-exact', () => {
    const img: CarveImage = {
      width: 3,
      height: 1,
      data: new Uint8ClampedArray([
        12, 34, 56, 78,
        90, 123, 45, 67,
        210, 180, 150, 129,
      ]),
    };
    const result = insertVerticalSeams(img, 1, new Float32Array([0, 0, -1]));

    expect(Array.from(result.data.slice(8, 12))).toEqual([210, 180, 150, 129]);
    expect(Array.from(result.data.slice(12, 16))).toEqual([210, 180, 150, 129]);
  });

  it('interpolates hidden RGB in linear light when an inserted midpoint is fully transparent', () => {
    const img: CarveImage = {
      width: 3,
      height: 1,
      data: new Uint8ClampedArray([
        255, 0, 0, 0,
        0, 255, 0, 0,
        1, 2, 3, 255,
      ]),
    };
    const result = insertVerticalSeams(img, 1, new Float32Array([-1, 0, 0]));

    expect(Array.from(result.data.slice(4, 8))).toEqual([188, 188, 0, 0]);
  });

  it('keeps a fully transparent duplicated endpoint byte-exact', () => {
    const img: CarveImage = {
      width: 3,
      height: 1,
      data: new Uint8ClampedArray([
        255, 0, 0, 255,
        0, 255, 0, 255,
        12, 34, 56, 0,
      ]),
    };
    const result = insertVerticalSeams(img, 1, new Float32Array([0, 0, -1]));

    expect(Array.from(result.data.slice(8, 12))).toEqual([12, 34, 56, 0]);
    expect(Array.from(result.data.slice(12, 16))).toEqual([12, 34, 56, 0]);
  });
});

describe('transposeImage', () => {
  it('swaps dimensions and is its own inverse', () => {
    const img = solid(4, 2, 0, 0, 0);
    for (let i = 0; i < 8; i += 1) img.data[i * 4] = i; // tag reds 0..7
    const t = transposeImage(img);
    expect(t.width).toBe(2);
    expect(t.height).toBe(4);
    const back = transposeImage(t);
    expect(Array.from(back.data)).toEqual(Array.from(img.data));
  });
});

describe('carveHeight', () => {
  it('shrinks and grows height to the target while preserving width', () => {
    const img = solid(5, 10, 70, 80, 90);
    expect(carveHeight(img, 4)).toMatchObject({ width: 5, height: 4 });
    expect(carveHeight(img, 14)).toMatchObject({ width: 5, height: 14 });
  });
});

describe('findLowestVerticalSeams + removeVerticalSeamsBatch', () => {
  it('finds the requested number of distinct seams and removes them in one pass', () => {
    const img = solid(10, 6, 100, 100, 100);
    const seams = findLowestVerticalSeams(img, 3);
    expect(seams).toHaveLength(3);
    // Each row removes 3 distinct columns.
    for (let y = 0; y < 6; y += 1) {
      const cols = new Set(seams.map((s) => s[y]));
      expect(cols.size).toBe(3);
    }
    const result = removeVerticalSeamsBatch(img, seams);
    expect(result.width).toBe(7);
    expect(result.height).toBe(6);
  });

  it('matches iterative carving exactly (batched == one-at-a-time)', () => {
    const build = () => {
      const img = solid(16, 10, 90, 100, 110);
      paintColumn(img, 9, 250, 10, 10);
      paintColumn(img, 3, 10, 250, 10);
      return img;
    };
    const batched = carveWidth(build(), 10); // uses the batch path internally
    // Reference: remove seams one at a time, recomputing energy each step.
    let ref = build();
    for (let i = 0; i < 6; i += 1) {
      const energy = computeEnergy(ref.data, ref.width, ref.height);
      ref = removeVerticalSeam(ref, findVerticalSeam(energy, ref.width, ref.height));
    }
    expect(ref.width).toBe(10);
    expect(Array.from(batched.data)).toEqual(Array.from(ref.data));
  });

  it('matches iterative carving seam-for-seam across odd, degenerate, weighted, and tie-heavy inputs', () => {
    const cases = [
      patterned(7, 5),
      solid(9, 7, 80, 80, 80),
      patterned(11, 3),
      patterned(7, 2),
      patterned(2, 5),
      patterned(5, 1),
    ];
    for (const [caseIndex, image] of cases.entries()) {
      const weights = new Float32Array(image.width * image.height);
      for (let y = 0; y < image.height; y += 1) {
        weights[y * image.width + (caseIndex % image.width)] = -0.75;
        weights[y * image.width + image.width - 1] = 0.125;
      }
      const removals = image.width - 1;
      const seams = findLowestVerticalSeams(image, removals, weights);
      const batched = removeVerticalSeamsBatch(image, seams);
      let reference: CarveImage = { ...image, data: new Uint8ClampedArray(image.data) };
      let referenceWeights = new Float32Array(weights);
      let originalColumns = new Int32Array(image.width * image.height);
      for (let index = 0; index < originalColumns.length; index += 1) originalColumns[index] = index % image.width;
      const referenceSeams: Int32Array[] = [];
      for (let removal = 0; removal < removals; removal += 1) {
        const seam = findVerticalSeam(computeEnergy(reference.data, reference.width, reference.height, referenceWeights), reference.width, reference.height);
        const originalSeam = new Int32Array(reference.height);
        const nextWeights = new Float32Array((reference.width - 1) * reference.height);
        const nextColumns = new Int32Array((reference.width - 1) * reference.height);
        for (let y = 0; y < reference.height; y += 1) {
          const removed = seam[y];
          originalSeam[y] = originalColumns[y * reference.width + removed];
          nextWeights.set(referenceWeights.subarray(y * reference.width, y * reference.width + removed), y * (reference.width - 1));
          nextWeights.set(referenceWeights.subarray(y * reference.width + removed + 1, (y + 1) * reference.width), y * (reference.width - 1) + removed);
          nextColumns.set(originalColumns.subarray(y * reference.width, y * reference.width + removed), y * (reference.width - 1));
          nextColumns.set(originalColumns.subarray(y * reference.width + removed + 1, (y + 1) * reference.width), y * (reference.width - 1) + removed);
        }
        referenceSeams.push(originalSeam);
        reference = removeVerticalSeam(reference, seam);
        referenceWeights = nextWeights;
        originalColumns = nextColumns;
      }
      expect(seams.map((seam) => Array.from(seam))).toEqual(referenceSeams.map((seam) => Array.from(seam)));
      expect(Array.from(batched.data)).toEqual(Array.from(reference.data));
    }
  });

  it('recomputes only the connected seam neighbourhood after the initial energy pass', () => {
    const image = patterned(17, 9);
    const weights = new Float32Array(image.width * image.height);
    for (let y = 0; y < image.height; y += 1) {
      // Force a connected zigzag through two adjacent columns, so the guard
      // covers the three-row dependency band rather than a straight seam.
      weights[y * image.width + (y % 2 === 0 ? 6 : 7)] = -1;
    }
    const sqrt = vi.spyOn(Math, 'sqrt');
    const seams = findLowestVerticalSeams(image, 4, weights);
    const energyEvaluations = sqrt.mock.calls.length;
    sqrt.mockRestore();
    expect(seams).toHaveLength(4);
    expect(new Set(Array.from(seams[0])).size).toBeGreaterThan(1);
    // One full initial map, then at most five affected positions per row for
    // every non-final removal. A full scan mutant deterministically exceeds it.
    expect(energyEvaluations).toBeLessThanOrEqual(image.width * image.height + 5 * image.height * (seams.length - 1));
  });

  it('matches the iterative reference through a forced jagged weighted seam', () => {
    const image = patterned(9, 7);
    const weights = new Float32Array(image.width * image.height);
    for (let y = 0; y < image.height; y += 1) weights[y * image.width + (y % 2 === 0 ? 3 : 4)] = -1;
    const actual = findLowestVerticalSeams(image, 3, weights);

    let reference: CarveImage = { ...image, data: new Uint8ClampedArray(image.data) };
    let referenceWeights = new Float32Array(weights);
    let columns = new Int32Array(image.width * image.height);
    for (let index = 0; index < columns.length; index += 1) columns[index] = index % image.width;
    const expected: Int32Array[] = [];
    for (let removal = 0; removal < 3; removal += 1) {
      const seam = findVerticalSeam(computeEnergy(reference.data, reference.width, reference.height, referenceWeights), reference.width, reference.height);
      const nextWeights = new Float32Array((reference.width - 1) * reference.height);
      const nextColumns = new Int32Array((reference.width - 1) * reference.height);
      const originalSeam = new Int32Array(reference.height);
      for (let y = 0; y < reference.height; y += 1) {
        const removed = seam[y];
        originalSeam[y] = columns[y * reference.width + removed];
        nextWeights.set(referenceWeights.subarray(y * reference.width, y * reference.width + removed), y * (reference.width - 1));
        nextWeights.set(referenceWeights.subarray(y * reference.width + removed + 1, (y + 1) * reference.width), y * (reference.width - 1) + removed);
        nextColumns.set(columns.subarray(y * reference.width, y * reference.width + removed), y * (reference.width - 1));
        nextColumns.set(columns.subarray(y * reference.width + removed + 1, (y + 1) * reference.width), y * (reference.width - 1) + removed);
      }
      expected.push(originalSeam);
      reference = removeVerticalSeam(reference, seam);
      referenceWeights = nextWeights;
      columns = nextColumns;
    }
    expect(actual.map((seam) => Array.from(seam))).toEqual(expected.map((seam) => Array.from(seam)));
  });

  it('keeps the center-first cumulative-cost tie order during batched seam selection', () => {
    const image = solid(3, 2, 80, 80, 80);
    const weights = new Float32Array(6);
    weights[5] = -1;
    expect(Array.from(findLowestVerticalSeams(image, 1, weights)[0])).toEqual([2, 2]);
  });
});

describe('resampleBilinear', () => {
  it('step core matches the synchronous wrapper and checkpoints a skinny large row', () => {
    const image = patterned(7, 1);
    const stepped = drainSteps(resampleBilinearSteps(image, 2_049, 1));
    expect(Array.from(stepped.value.data)).toEqual(Array.from(resampleBilinear(image, 2_049, 1).data));
    expect(stepped.yields).toBeGreaterThan(1);
  });
  it('returns an identical copy for a 1:1 resample (no softening)', () => {
    const img = solid(5, 4, 12, 34, 56);
    paintColumn(img, 2, 200, 100, 50);
    for (const resample of [resampleBilinear, resampleBilinearUncached]) {
      const result = resample(img, 5, 4);
      expect(result.data).not.toBe(img.data);
      expect(Array.from(result.data)).toEqual(Array.from(img.data));
    }
  });

  it('resizes to the exact target dimensions', () => {
    const img = solid(8, 8, 40, 40, 40);
    expect(resampleBilinear(img, 20, 12)).toMatchObject({ width: 20, height: 12 });
    expect(resampleBilinear(img, 3, 5)).toMatchObject({ width: 3, height: 5 });
  });

  it('preserves a constant color exactly when upsampling', () => {
    const img = solid(4, 4, 70, 140, 210);
    const result = resampleBilinear(img, 9, 7);
    for (let i = 0; i < result.width * result.height; i += 1) {
      expect(result.data[i * 4]).toBe(70);
      expect(result.data[i * 4 + 1]).toBe(140);
      expect(result.data[i * 4 + 2]).toBe(210);
    }
  });

  it('resamples in linear premultiplied space and ignores transparent hidden RGB', () => {
    const img: CarveImage = {
      width: 2,
      height: 2,
      data: new Uint8ClampedArray([
        255, 0, 0, 0,
        0, 0, 0, 255,
        255, 255, 255, 255,
        0, 255, 0, 0,
      ]),
    };

    expect(Array.from(resampleBilinear(img, 1, 1).data)).toEqual([188, 188, 188, 128]);
  });

  it('interpolates fully transparent straight RGB in linear light', () => {
    const img: CarveImage = {
      width: 2,
      height: 2,
      data: new Uint8ClampedArray([
        255, 0, 0, 0,
        0, 255, 0, 0,
        0, 0, 255, 0,
        255, 255, 255, 0,
      ]),
    };

    expect(Array.from(resampleBilinear(img, 1, 1).data)).toEqual([188, 188, 188, 0]);
  });

  it('keeps colour when a positive alpha rounds to zero', () => {
    const img: CarveImage = {
      width: 2,
      height: 2,
      data: new Uint8ClampedArray([
        255, 0, 0, 1,
        0, 0, 0, 0,
        0, 0, 0, 0,
        0, 0, 0, 0,
      ]),
    };

    expect(Array.from(resampleBilinear(img, 1, 1).data)).toEqual([255, 0, 0, 0]);
  });

  it('is byte-identical to the frozen corrected oracle for odd, masked, and one-axis scales', () => {
    const source = patterned(7, 5);
    const alphaClasses = [0, 1, 2, 127, 254, 255];
    for (let pixel = 0; pixel < source.width * source.height; pixel += 1) {
      source.data[pixel * 4 + 3] = alphaClasses[pixel % alphaClasses.length];
    }
    for (const [width, height] of [
      [13, 9], [3, 2], [7, 11], [1, 5], [17, 1], [8, 4],
    ]) {
      const expected = baselineResample(source, width, height);
      expect(Array.from(resampleBilinear(source, width, height).data)).toEqual(Array.from(expected.data));
      expect(Array.from(resampleBilinearUncached(source, width, height).data)).toEqual(Array.from(expected.data));
    }
  });

  it('keeps cached and uncached paths byte-identical for hidden RGB through shrinking and enlarging', () => {
    const source: CarveImage = {
      width: 5,
      height: 3,
      data: new Uint8ClampedArray([
        255, 0, 0, 0, 1, 2, 3, 1, 4, 5, 6, 127, 7, 8, 9, 254, 10, 11, 12, 255,
        0, 255, 0, 0, 13, 14, 15, 2, 16, 17, 18, 128, 19, 20, 21, 253, 22, 23, 24, 255,
        0, 0, 255, 0, 25, 26, 27, 1, 28, 29, 30, 129, 31, 32, 33, 254, 34, 35, 36, 255,
      ]),
    };

    for (const [width, height] of [[3, 2], [11, 7]]) {
      const expected = baselineResample(source, width, height);
      const cached = resampleBilinear(source, width, height);
      const uncached = resampleBilinearUncached(source, width, height);
      expect(Array.from(cached.data)).toEqual(Array.from(expected.data));
      expect(Array.from(uncached.data)).toEqual(Array.from(expected.data));
    }
  });

  it('drains every worker resampling checkpoint before returning the complete image', () => {
    const source = patterned(7, 5);
    const expected = baselineResample(source, 37, 29);
    const result = resampleBilinearUncached(source, 37, 29);
    expect(result.width).toBe(37);
    expect(result.height).toBe(29);
    expect(Array.from(result.data)).toEqual(Array.from(expected.data));
  });

  it('keeps the shared arithmetic core callback explicit and required', () => {
    const source = readFileSync(new URL('./bilinearResample.ts', import.meta.url), 'utf8');
    expect(source).toContain('encodeByte: LinearToSrgbByte,');
    expect(source).toContain('interpolateRgbaLinearPremultiplied(\n        data,\n        out,\n        dst,\n        encodeByte,');
    expect(source).toContain('linearToSrgbByteUncached,\n    [],');
  });

  it('keeps full x offsets beyond Uint16 range byte-identical to the frozen oracle', () => {
    const source = patterned(32_767, 1);
    const expected = baselineResample(source, 32_766, 1);
    const actual = resampleBilinear(source, 32_766, 1);
    expect(Array.from(actual.data)).toEqual(Array.from(expected.data));
  });

  it('retains Float64 pixel-center fractions at rounding-sensitive scale ratios', () => {
    const source = patterned(13, 11);
    for (let pixel = 0; pixel < source.width * source.height; pixel += 1) source.data[pixel * 4 + 3] = pixel % 3 === 0 ? 1 : 255;
    for (let width = 2; width <= 41; width += 1) {
      for (let height = 2; height <= 23; height += 1) {
        expect(Array.from(resampleBilinear(source, width, height).data)).toEqual(Array.from(baselineResample(source, width, height).data));
      }
    }
  });

  it('uses the authoritative encoder only for ambiguous lookup buckets after warm-up', () => {
    // The first call builds the fixed 65,537-entry endpoint cache. Count only
    // the representative caller below, so initialization cannot disguise a
    // removed fast return as useful work avoidance.
    resampleBilinear(patterned(2, 2), 3, 3);
    const encoder = vi.spyOn(color, 'linearToSrgbChannel');
    const width = 127;
    const height = 113;
    resampleBilinear(patterned(31, 29), width, height);
    const directCalls = encoder.mock.calls.length;
    encoder.mockRestore();
    expect(directCalls).toBeGreaterThan(0);
    expect(directCalls).toBeLessThan((width * height * 3) / 20);
  });

});

describe('seam work avoidance structure', () => {
  it('stops before compacting scratch state after the final returned seam', () => {
    const source = readFileSync(new URL('./seamCarving.ts', import.meta.url), 'utf8');
    expect(source).toContain('if (s + 1 >= count || curWidth <= 2) break;');
  });
});

describe('seamCarve', () => {
  it('step core matches sync output and checkpoints skinny multi-seam work', () => {
    const image = patterned(19, 7);
    const stepped = drainSteps(seamCarveSteps(image, 11, 5));
    expect(Array.from(stepped.value.data)).toEqual(Array.from(seamCarve(image, 11, 5).data));
    expect(stepped.yields).toBeGreaterThan(3);
  });
  it('reaches the target on both axes', () => {
    const img = solid(8, 6, 110, 120, 130);
    paintColumn(img, 4, 255, 255, 0);
    const result = seamCarve(img, 5, 4);
    expect(result.width).toBe(5);
    expect(result.height).toBe(4);
  });

  it('grows on one axis while shrinking the other', () => {
    const img = solid(8, 8, 40, 50, 60);
    const result = seamCarve(img, 12, 5);
    expect(result.width).toBe(12);
    expect(result.height).toBe(5);
  });

  it('grows BOTH axes past 2x with no uninitialized edge (regression)', () => {
    const img = solid(5, 5, 70, 140, 210); // opaque; 10x10 = exactly 2x both axes
    const result = seamCarve(img, 10, 10);
    expect(result.width).toBe(10);
    expect(result.height).toBe(10);
    for (let i = 0; i < result.width * result.height; i += 1) {
      expect(result.data[i * 4 + 3]).toBe(255);
    }
  });
});

describe('planCarveWorking', () => {
  it('bounds an enlargement whose SOURCE is already under the cap (regression)', () => {
    // 1000x1000 -> 4096x1000 is under a source-only cap, so the carve used to run
    // at the full 4096px target: ~1e10 elementary iterations in one synchronous,
    // uncancellable callback.
    const plan = planCarveWorking(1000, 1000, 4096, 1000);

    expect(plan.scale).toBeCloseTo(CARVE_WORKING_CAP / 4096, 12);
    expect(plan.scale).toBeLessThan(1);
    expect(Math.max(plan.width, plan.height)).toBeLessThanOrEqual(CARVE_WORKING_CAP);
    // The working SOURCE is bounded by the same scale, not just the target.
    expect(Math.round(1000 * plan.scale)).toBeLessThanOrEqual(CARVE_WORKING_CAP);
  });

  it('leaves a large-source shrink on exactly the scale it used before', () => {
    // 4096x3072 -> 2048x3072: the source long edge still decides, so this case is
    // unchanged by the target-aware bound.
    const plan = planCarveWorking(4096, 3072, 2048, 3072);

    expect(plan.scale).toBeCloseTo(CARVE_WORKING_CAP / 4096, 12);
    expect(plan.width).toBe(Math.round(2048 * plan.scale));
    expect(plan.height).toBe(Math.round(3072 * plan.scale));
  });

  it('does not scale when both the source and the target fit the cap', () => {
    const plan = planCarveWorking(800, 600, 900, 640);

    expect(plan.scale).toBe(1);
    expect(plan.width).toBe(900);
    expect(plan.height).toBe(640);
  });

  it('never returns a degenerate or out-of-range plan', () => {
    const tiny = planCarveWorking(4000, 4000, 1, 1);
    expect(tiny.scale).toBeGreaterThan(0);
    expect(tiny.width).toBeGreaterThanOrEqual(1);
    expect(tiny.height).toBeGreaterThanOrEqual(1);

    const degenerate = planCarveWorking(0, 0, 0, 0);
    expect(degenerate.scale).toBe(1);
    expect(degenerate.width).toBe(1);
    expect(degenerate.height).toBe(1);
  });

  it('keeps a bounded plan bounded on the axis that grows the most', () => {
    for (const [sw, sh, tw, th] of [
      [1000, 1000, 4096, 1000],
      [50, 50, 16384, 16384],
      [16384, 50, 50, 16384],
      [1200, 900, 3000, 200],
    ]) {
      const plan = planCarveWorking(sw, sh, tw, th);
      const workingSourceEdge = Math.max(Math.round(sw * plan.scale), Math.round(sh * plan.scale));
      expect(Math.max(plan.width, plan.height)).toBeLessThanOrEqual(CARVE_WORKING_CAP);
      expect(workingSourceEdge).toBeLessThanOrEqual(CARVE_WORKING_CAP);
    }
  });

  it('carves inside the cap and the caller still reaches the exact requested size', () => {
    const img = solid(40, 40, 90, 100, 110);
    paintColumn(img, 20, 250, 30, 30);
    const plan = planCarveWorking(img.width, img.height, 120, 40, 20);

    expect(plan.scale).toBeCloseTo(20 / 120, 12);
    const working = resampleBilinear(img, Math.round(img.width * plan.scale), Math.round(img.height * plan.scale));
    const carved = seamCarve(working, plan.width, plan.height);
    expect(Math.max(carved.width, carved.height)).toBeLessThanOrEqual(20);

    const finalImage = resampleBilinear(carved, 120, 40);
    expect(finalImage.width).toBe(120);
    expect(finalImage.height).toBe(40);
  });
});


describe('cooperative phase boundaries', () => {
  it('yields before map setup reaches energy calculation', () => {
    const energy = vi.spyOn(Math, 'sqrt');
    const steps = findLowestVerticalSeamsSteps(patterned(16_385, 1), 1);
    try {
      expect(steps.next().done).toBe(false);
      expect(energy).not.toHaveBeenCalled();
    } finally { steps.return([]); energy.mockRestore(); }
  });

  it('adds insertion scheduling checkpoints independently of seam-search checkpoints', () => {
    const image = patterned(513, 33);
    resampleBilinear(patterned(2, 2), 3, 3); // Warm only the fixed encode table.
    const search = drainSteps(findLowestVerticalSeamsSteps(image, 512));
    const insertion = drainSteps(insertVerticalSeamsSteps(image, 512));
    expect(insertion.yields - search.yields).toBe(Math.floor(512 * 33 / 16_384) + Math.floor(33 / 16) + 1);
  });

  it.each([7, 33])('checkpoints every seam phase at height %i', (height) => {
    const steps = drainSteps(findLowestVerticalSeamsSteps(patterned(19, height), 2));
    // One energy phase, two DP phases, one compaction and one local refresh.
    expect(steps.yields).toBe(5 * (Math.floor(height / 16) + 1));
  });

  it('matches independent synchronous component paths including odd transparent pixels and weights', () => {
    for (const [width, height] of [[7, 5], [5, 33], [1, 19]]) {
      const image = patterned(width, height);
      const weights = Float32Array.from({ length: width * height }, (_, i) => (i % 9 - 4) / 3);
      const seams = findLowestVerticalSeams(image, 3, weights);
      expect(drainSteps(insertVerticalSeamsSteps(image, 3, weights)).value).toEqual(insertVerticalSeams(image, 3, weights));
      expect(drainSteps(removeVerticalSeamsBatchSteps(image, seams)).value).toEqual(removeVerticalSeamsBatch(image, seams));
      expect(drainSteps(transposeImageSteps(image)).value).toEqual(transposeImage(image));
    }
  });

  it('checkpoints weighted transpose and preserves independently transposed weights', () => {
    const image = patterned(7, 33);
    const weights = Float32Array.from({ length: 7 * 33 }, (_, i) => (i % 9 - 4) / 3);
    const transposedWeights = new Float32Array(weights.length);
    for (let y = 0; y < image.height; y += 1) for (let x = 0; x < image.width; x += 1) transposedWeights[x * image.height + y] = weights[y * image.width + x];
    const expected = transposeImage(carveWidth(transposeImage(image), 29, transposedWeights));
    const steps = drainSteps(carveHeightSteps(image, 29, weights));
    expect(steps.value).toEqual(expected);
    const unweighted = drainSteps(carveHeightSteps(image, 29));
    expect(steps.yields - unweighted.yields).toBe(Math.floor(image.height / 16) + 1);
  });

  it('retires a partial cold table and publishes only a completed encode table', async () => {
    vi.resetModules();
    const freshColor = await import('@/lib/color/color');
    const fresh = await import('./seamCarving');
    const encoder = vi.spyOn(freshColor, 'linearToSrgbChannel');
    const image = patterned(3, 3);
    try {
      const cancelled = fresh.resampleBilinearSteps(image, 5, 5);
      expect(cancelled.next().done).toBe(false);
      expect(encoder).toHaveBeenCalledTimes(512);
      cancelled.return(image);
      encoder.mockClear();
      const next = fresh.resampleBilinearSteps(image, 5, 5);
      expect(next.next().done).toBe(false);
      expect(encoder).toHaveBeenCalledTimes(512); // Partial table cannot be reused.
      const completed = drainSteps(next).value;
      expect(completed).toEqual(baselineResample(image, 5, 5));
      const warmed = drainSteps(fresh.resampleBilinearSteps(image, 5, 5));
      expect(warmed.yields).toBe(0);
      expect(warmed.value).toEqual(completed);
    } finally { encoder.mockRestore(); }
  });
});
