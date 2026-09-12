import { describe, expect, it } from 'vitest';

import {
  CARVE_WORKING_CAP,
  carveHeight,
  carveWidth,
  computeEnergy,
  findLowestVerticalSeams,
  findVerticalSeam,
  insertVerticalSeams,
  planCarveWorking,
  removeVerticalSeam,
  removeVerticalSeamsBatch,
  resampleBilinear,
  seamCarve,
  transposeImage,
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
});

describe('resampleBilinear', () => {
  it('returns an identical copy for a 1:1 resample (no softening)', () => {
    const img = solid(5, 4, 12, 34, 56);
    paintColumn(img, 2, 200, 100, 50);
    const result = resampleBilinear(img, 5, 4);
    expect(result.data).not.toBe(img.data);
    expect(Array.from(result.data)).toEqual(Array.from(img.data));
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
});

describe('seamCarve', () => {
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
