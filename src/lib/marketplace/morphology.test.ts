import { describe, expect, it } from 'vitest';

import { dilate, erode, labelComponents, nearestSiteIndex, siteBounds, squaredDistanceTransform } from './morphology';

/** Deterministic pseudo-random mask (LCG), so the parity sweep is reproducible. */
function randomMask(width: number, height: number, density: number, seed: number): Uint8Array {
  let state = seed >>> 0;
  const out = new Uint8Array(width * height);
  for (let i = 0; i < out.length; i += 1) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    out[i] = state / 2 ** 32 < density ? 1 : 0;
  }
  return out;
}

function bruteDilate(mask: Uint8Array, width: number, height: number, radius: number): Uint8Array {
  const out = new Uint8Array(mask.length);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    for (let sy = 0; sy < height && !out[y * width + x]; sy += 1) for (let sx = 0; sx < width; sx += 1) {
      if (mask[sy * width + sx] && (sx - x) ** 2 + (sy - y) ** 2 <= radius * radius) { out[y * width + x] = 1; break; }
    }
  }
  return out;
}

/** Erosion by definition: every pixel of the disk, with the frame exterior counted as outside, is in the mask. */
function bruteErode(mask: Uint8Array, width: number, height: number, radius: number): Uint8Array {
  const out = new Uint8Array(mask.length), r = Math.ceil(radius);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    let all = mask[y * width + x] === 1;
    for (let dy = -r - 1; dy <= r + 1 && all; dy += 1) for (let dx = -r - 1; dx <= r + 1; dx += 1) {
      if (dx * dx + dy * dy > radius * radius) continue;
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= width || ny >= height || !mask[ny * width + nx]) { all = false; break; }
    }
    out[y * width + x] = all ? 1 : 0;
  }
  return out;
}

function bruteComponentCount(mask: Uint8Array, width: number, height: number, connectivity: 4 | 8): number {
  const parent = Array.from({ length: mask.length }, (_, i) => i);
  const find = (i: number): number => { while (parent[i] !== i) i = parent[i] = parent[parent[i]!]!; return i; };
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const i = y * width + x;
    if (!mask[i]) continue;
    const neighbours: [number, number][] = connectivity === 4 ? [[1, 0], [0, 1]] : [[1, 0], [0, 1], [1, 1], [-1, 1]];
    for (const [dx, dy] of neighbours) {
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= width || ny >= height || !mask[ny * width + nx]) continue;
      parent[find(i)] = find(ny * width + nx);
    }
  }
  const roots = new Set<number>();
  for (let i = 0; i < mask.length; i += 1) if (mask[i]) roots.add(find(i));
  return roots.size;
}

describe('marketplace morphology', () => {
  it('matches brute-force disk dilation and frame-aware erosion on random masks', () => {
    for (const [seed, density] of [[1, 0.05], [2, 0.3], [3, 0.7], [4, 0.95]] as const) {
      const w = 23, h = 17, mask = randomMask(w, h, density, seed);
      for (const radius of [1, 2, 3]) {
        expect(Array.from(dilate(mask, w, h, radius))).toEqual(Array.from(bruteDilate(mask, w, h, radius)));
        expect(Array.from(erode(mask, w, h, radius))).toEqual(Array.from(bruteErode(mask, w, h, radius)));
      }
    }
  });

  it('returns an exact squared distance and Infinity without sites', () => {
    const sites = new Uint8Array(25);
    sites[12] = 1;
    const d = squaredDistanceTransform(sites, 5, 5);
    expect(d[0]).toBe(8);
    expect(d[2]).toBe(4);
    expect(squaredDistanceTransform(new Uint8Array(4), 2, 2)[0]).toBe(Infinity);
  });

  it('erodes a full mask from the frame inwards', () => {
    const full = new Uint8Array(7 * 7).fill(1);
    const eroded = erode(full, 7, 7, 2);
    expect(eroded.reduce((sum, value) => sum + value, 0)).toBe(9);
    expect(eroded[3 * 7 + 3]).toBe(1);
  });

  it('counts 4- and 8-connected components like a union-find reference and reports frame contact', () => {
    for (const seed of [5, 6, 7]) {
      const w = 31, h = 19, mask = randomMask(w, h, 0.45, seed);
      expect(labelComponents(mask, w, h, 8).components).toHaveLength(bruteComponentCount(mask, w, h, 8));
      expect(labelComponents(mask, w, h, 4).components).toHaveLength(bruteComponentCount(mask, w, h, 4));
    }
    const ring = new Uint8Array(25);
    for (const i of [6, 7, 8, 11, 13, 16, 17, 18]) ring[i] = 1;
    const background = Uint8Array.from(ring, (value) => (value ? 0 : 1));
    const parts = labelComponents(background, 5, 5, 4).components;
    expect(parts.map((part) => [part.pixels, part.touchesFrame])).toEqual([[16, true], [1, false]]);
  });

  it('maps pixels to a chessboard-nearest site within the step limit', () => {
    const sites = new Uint8Array(9 * 1);
    sites[0] = 1; sites[8] = 1;
    const nearest = nearestSiteIndex(sites, 9, 1, 3);
    expect(Array.from(nearest)).toEqual([0, 0, 0, 0, -1, 8, 8, 8, 8]);
  });

  it('dilates a sparse mask inside its own neighbourhood with the same bits as a whole-frame transform', () => {
    /** The whole-frame dilation this module used before it cropped to the sites. */
    const frameDilate = (mask: Uint8Array, width: number, height: number, radius: number) => {
      const distance = squaredDistanceTransform(mask, width, height);
      return Uint8Array.from(distance, value => (value <= radius * radius ? 1 : 0));
    };
    const w = 41, h = 29;
    const at = (points: readonly (readonly [number, number])[], value = 1) => {
      const mask = new Uint8Array(w * h);
      for (const [x, y] of points) mask[y * w + x] = value;
      return mask;
    };
    const masks = [
      at([[20, 14]]), at([[0, 0]]), at([[40, 28]]), at([[3, 27], [5, 26]]), at([[18, 10], [22, 11], [19, 13]], 255),
      randomMask(w, h, 0.01, 11), randomMask(w, h, 0.002, 12),
    ];
    let cropped = 0;
    for (const mask of masks) {
      for (const radius of [1, 2, 2.5, 4, 7]) {
        const crop = siteBounds(mask, w, h, Math.ceil(radius));
        if (crop && crop.width * crop.height < w * h) cropped += 1;
        const fast = Array.from(dilate(mask, w, h, radius));
        expect(fast).toEqual(Array.from(frameDilate(mask, w, h, radius)));
        expect(fast).toEqual(Array.from(bruteDilate(mask, w, h, radius)));
      }
    }
    // The parity above covers the cropped path, not only whole-frame crops.
    expect(cropped).toBeGreaterThan(20);
    expect(Array.from(dilate(new Uint8Array(w * h), w, h, 3))).toEqual(new Array(w * h).fill(0));
    expect(siteBounds(new Uint8Array(w * h), w, h, 3)).toBeNull();
    expect(siteBounds(at([[1, 2], [6, 4]]), w, h, 2)).toEqual({ x: 0, y: 0, width: 9, height: 7 });
  });
});
