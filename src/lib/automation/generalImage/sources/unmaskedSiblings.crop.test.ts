import { describe, expect, it } from 'vitest';
import type { Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import {
  detectUnmaskedSiblings, unmaskedSiblingsSearchBox, type UnmaskedSiblingCluster, type UnmaskedSiblingsInput,
} from './unmaskedSiblings';

type Rgb = readonly [number, number, number];
const CRUMB: Rgb = [92, 58, 34];
const PRODUCT: Rgb = [60, 90, 150];

function hash(x: number, y: number, seed: number): number {
  let h = (x * 374761393 + y * 668265263 + seed * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 0x100000000;
}

interface Speck { readonly x: number; readonly y: number; readonly r: number }
interface Rect { readonly x0: number; readonly y0: number; readonly x1: number; readonly y1: number }

interface Scene {
  readonly width: number;
  readonly height: number;
  readonly removed: readonly Speck[];
  readonly held: readonly Speck[];
  readonly product: Rect | null;
  readonly seed: number;
}

function render(scene: Scene, specks: readonly Speck[]): Raster {
  const { width, height, product, seed } = scene;
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    // Shading and a woodish grain, so every tile has its own median and a misplaced tile lattice shows.
    const shade = 14 * Math.sin(x / 37 + seed) + 10 * Math.sin(y / 53 - seed) + 4 * Math.sin((x + 2 * y) / 7.3);
    const n = (hash(x, y, seed) + hash(x, y, seed + 17) - 1) * 4 + shade;
    let r = 214 + n, g = 208 + n * 0.9, b = 196 + n * 0.8;
    if (product && x >= product.x0 && x < product.x1 && y >= product.y0 && y < product.y1) [r, g, b] = PRODUCT;
    else {
      for (const s of specks) {
        if (Math.abs(x - s.x) > s.r + 1 || Math.abs(y - s.y) > s.r + 1) continue;
        const cover = Math.max(0, Math.min(1, s.r + 0.5 - Math.hypot(x - s.x, y - s.y)));
        r += (CRUMB[0] - r) * cover; g += (CRUMB[1] - g) * cover; b += (CRUMB[2] - b) * cover;
      }
    }
    const o = (y * width + x) * 4;
    data[o] = Math.max(0, Math.min(255, Math.round(r)));
    data[o + 1] = Math.max(0, Math.min(255, Math.round(g)));
    data[o + 2] = Math.max(0, Math.min(255, Math.round(b)));
    data[o + 3] = 255;
  }
  return { width, height, data };
}

function input(scene: Scene): UnmaskedSiblingsInput {
  const { width, height, product } = scene;
  const removedMatte = new Uint8Array(width * height);
  for (const s of scene.removed) {
    const reach = s.r + 3;
    for (let y = Math.max(0, Math.floor(s.y - reach)); y <= Math.min(height - 1, Math.ceil(s.y + reach)); y += 1) {
      for (let x = Math.max(0, Math.floor(s.x - reach)); x <= Math.min(width - 1, Math.ceil(s.x + reach)); x += 1) {
        if (Math.hypot(x - s.x, y - s.y) <= reach) removedMatte[y * width + x] = 255;
      }
    }
  }
  let protectedMask: Uint8Array | null = null;
  if (product) {
    protectedMask = new Uint8Array(width * height);
    for (let y = product.y0; y < product.y1; y += 1) for (let x = product.x0; x < product.x1; x += 1) protectedMask[y * width + x] = 255;
  }
  return {
    before: render(scene, [...scene.removed, ...scene.held]),
    after: render(scene, scene.held),
    removedMatte,
    protectedMask,
  };
}

/** A cluster's exact pixel box from its 0..10000 grid box (exact while the frame is under 10000 px). */
function pixelBox(c: UnmaskedSiblingCluster, width: number, height: number): [number, number, number, number] {
  return [
    Math.ceil((c.box[0] * width) / 10000), Math.ceil((c.box[1] * height) / 10000),
    Math.floor((c.box[2] * width) / 10000), Math.floor((c.box[3] * height) / 10000),
  ];
}

/**
 * Seeded scene: a cluster of removed specks around (cx, cy), two held specks inside the search box and two far
 * outside it, sometimes a product next to the cluster. `scale` picks the instance radius (two scales).
 */
function seededScene(
  seed: number, width: number, height: number, cx: number, cy: number, scale: number, withProduct: boolean, spread = 70,
): Scene {
  const pick = (k: number, lo: number, hi: number) => lo + hash(k, seed, 911) * (hi - lo);
  const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
  const removed: Speck[] = [];
  for (let k = 0; k < 5; k += 1) {
    removed.push({
      x: clamp(Math.round(cx + pick(k, -spread, spread)) + 0.5, scale + 4, width - scale - 5),
      y: clamp(Math.round(cy + pick(k + 50, -spread, spread)) + 0.5, scale + 4, height - scale - 5),
      r: scale * pick(k + 100, 0.8, 1.15),
    });
  }
  const held: Speck[] = [
    { x: clamp(cx + 95, 3, width - 4), y: clamp(cy - 20, 3, height - 4), r: scale },
    { x: clamp(cx - 15, 3, width - 4), y: clamp(cy + 100, 3, height - 4), r: scale * 0.9 },
    // Far outside any search box.
    { x: cx < width / 2 ? width - 60 : 60, y: cy < height / 2 ? height - 60 : 60, r: scale },
    { x: cx < width / 2 ? width - 140 : 140, y: cy < height / 2 ? height - 90 : 90, r: scale * 1.1 },
  ];
  const product = withProduct
    ? { x0: clamp(Math.round(cx + 130), 0, width - 2), y0: clamp(Math.round(cy - 90), 0, height - 2), x1: clamp(Math.round(cx + 260), 1, width), y1: clamp(Math.round(cy + 60), 1, height) }
    : null;
  return { width, height, removed, held, product, seed };
}

const W = 1024;
const H = 768;
/** 12 scenes: frame corners and edges, odd (off-lattice) offsets, a product beside the cluster, two instance scales. */
const SCENES: readonly (readonly [string, Scene])[] = [
  ['centre r3', seededScene(1, W, H, 512, 384, 3, false)],
  ['centre r6', seededScene(2, W, H, 509, 377, 6, false)],
  ['top-left corner r3', seededScene(3, W, H, 75, 77, 3, false)],
  ['bottom-right corner r6', seededScene(4, W, H, W - 81, H - 79, 6, false)],
  ['left edge odd r3', seededScene(5, W, H, 73, 401, 3, true)],
  ['top edge odd r6', seededScene(6, W, H, 433, 75, 6, true)],
  ['right edge r3', seededScene(7, W, H, W - 76, 255, 3, false)],
  ['bottom edge r6', seededScene(8, W, H, 301, H - 77, 6, false)],
  ['odd offset product r3', seededScene(9, W, H, 333, 299, 3, true)],
  ['odd offset product r6', seededScene(10, W, H, 611, 457, 6, true)],
  ['near-lattice offset r3', seededScene(11, W, H, 287, 545, 3, false)],
  ['far quadrant product r6', seededScene(12, W, H, 213, 199, 6, true)],
];

describe('detectUnmaskedSiblings with a search box', () => {
  it.each(SCENES)('equals the full-frame run restricted to the box: %s', (name, scene) => {
    const base = input(scene);
    const box = unmaskedSiblingsSearchBox(base.removedMatte, W, H)!;
    expect(box).not.toBeNull();
    const cropped = detectUnmaskedSiblings({ ...base, searchBox: box });
    const reference = detectUnmaskedSiblings({ ...base, searchBox: box, cropToSearchBox: false });
    const frame = detectUnmaskedSiblings(base);
    console.log(`[unmaskedSiblings.crop] ${name}: box=${box.join(',')} cropped=${cropped.status}/${cropped.missedSiblingCount} `
      + `frame=${frame.status}/${frame.missedSiblingCount}`);
    // Same signature as the whole-frame run, and the whole result equals the frame-wide planes restricted to the box.
    expect(frame.status).toBe('measured');
    expect(cropped.status).toBe('measured');
    expect(cropped.signature).toEqual(frame.signature);
    expect(cropped).toEqual(reference);
    // Findings: exactly the whole-frame findings wholly inside the box (the whole-frame run lists all of them here).
    expect(frame.missedSiblingCount).toBeLessThanOrEqual(6);
    const inside = frame.clusters.filter(c => {
      const [x0, y0, x1, y1] = pixelBox(c, W, H);
      return x0 >= box[0] && y0 >= box[1] && x1 <= box[2] && y1 <= box[3];
    });
    expect(cropped.clusters).toEqual(inside);
    expect(cropped.clusters.length).toBeGreaterThan(0);
    expect(cropped.clusters.length).toBeLessThan(frame.clusters.length);
  });

  it('refuses a box that does not contain the matte, or is not a frame box', () => {
    const base = input(SCENES[0]![1]);
    expect(detectUnmaskedSiblings({ ...base, searchBox: [0, 0, 100, 100] }).reason).toBe('search-box');
    expect(detectUnmaskedSiblings({ ...base, searchBox: [0, 0, W + 1, H] }).reason).toBe('search-box');
    expect(detectUnmaskedSiblings({ ...base, searchBox: [10.5, 0, W, H] }).reason).toBe('search-box');
    expect(unmaskedSiblingsSearchBox(new Uint8Array(W * H), W, H)).toBeNull();
    expect(unmaskedSiblingsSearchBox(new Uint8Array(10), W, H)).toBeNull();
  });

  it('is faster than the whole frame at 1536x1024 with a 200 px matte', () => {
    const scene = seededScene(31, 1536, 1024, 700, 500, 3, true, 105);
    const base = input(scene);
    const box = unmaskedSiblingsSearchBox(base.removedMatte, 1536, 1024)!;
    const time = (run: () => unknown) => {
      const samples: number[] = [];
      for (let k = 0; k < 3; k += 1) {
        const t0 = performance.now();
        run();
        samples.push(performance.now() - t0);
      }
      return samples.sort((p, q) => p - q)[1]!;
    };
    const full = time(() => detectUnmaskedSiblings(base));
    const cropped = time(() => detectUnmaskedSiblings({ ...base, searchBox: box }));
    console.log(`[unmaskedSiblings.crop] timing 1536x1024 box=${box.join(',')}: full=${full.toFixed(1)}ms `
      + `cropped=${cropped.toFixed(1)}ms ratio=${(full / cropped).toFixed(2)}`);
    expect(cropped).toBeLessThan(full);
  });
});
