import { beforeEach, describe, expect, it } from 'vitest';
import { estimateStudioSweepField, resetStudioSweepMemoryForTests, type StudioSweepFieldOptions } from './plainBackgroundCutout';

function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/** A synthetic studio frame: a pale (or warm paper, or rough) backdrop with a vertical falloff and a product blob. */
function canvas(seed: number, width = 200, height = 180): Uint8ClampedArray {
  const rand = rng(seed);
  const kind = seed % 4;
  const top = 225 + rand() * 25, fall = rand() * 30, noise = kind === 3 ? 40 : 1 + rand() * 3;
  const tint: [number, number, number] = kind === 2 ? [1, 0.88, 0.72] : [1, 0.99 - rand() * 0.02, 0.97 - rand() * 0.03];
  const cx = width * (0.35 + rand() * 0.3), cy = height * (0.4 + rand() * 0.3), rx = width * (0.1 + rand() * 0.15), ry = height * (0.1 + rand() * 0.2);
  const ink: [number, number, number] = [rand() * 160, rand() * 160, rand() * 160];
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    const t = y / (height - 1), v = (kind === 2 ? 0.82 : 1) * (top - fall * t * t);
    for (let x = 0; x < width; x += 1) {
      const p = (y * width + x) * 4, e = (rand() - 0.5) * noise;
      const inside = ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1;
      for (let c = 0; c < 3; c += 1) data[p + c] = inside ? ink[c]! + e : v * tint[c]! + e;
      data[p + 3] = 255;
    }
  }
  return data;
}

function fresh(width: number, height: number, data: Uint8ClampedArray, options?: StudioSweepFieldOptions) {
  resetStudioSweepMemoryForTests();
  return estimateStudioSweepField({ width, height, data: new Uint8ClampedArray(data) }, options);
}

describe('estimateStudioSweepField memory', () => {
  beforeEach(() => resetStudioSweepMemoryForTests());

  it('returns a remembered answer deep-equal to a fresh computation on 200 seeded canvases', () => {
    let fitted = 0, remembered = 0;
    for (let seed = 0; seed < 200; seed += 1) {
      const width = 160 + (seed % 5) * 24, height = 160 + (seed % 3) * 32;
      const data = canvas(seed, width, height);
      const options: StudioSweepFieldOptions | undefined = seed % 2 ? { profile: 'mid-tone' } : undefined;
      const first = estimateStudioSweepField({ width, height, data }, options);
      const again = estimateStudioSweepField({ width, height, data: new Uint8ClampedArray(data) }, options);
      if (first) { fitted += 1; if (again === first) remembered += 1; }
      expect(again).toEqual(fresh(width, height, data, options));
    }
    // Most canvases fit, and every fit was answered from memory on the second call.
    expect(fitted).toBeGreaterThanOrEqual(80);
    expect(remembered).toBe(fitted);
  });

  it('reuses the answer for equal bytes in a different array', () => {
    const data = canvas(4);
    const first = estimateStudioSweepField({ width: 200, height: 180, data });
    expect(first).not.toBeNull();
    expect(estimateStudioSweepField({ width: 200, height: 180, data: new Uint8ClampedArray(data) })).toBe(first);
    expect(estimateStudioSweepField({ width: 200, height: 180, data: new Uint8Array(data) })).toBe(first);
  });

  it('computes afresh for one changed byte, a changed size and a changed profile', () => {
    const data = canvas(8);
    const first = estimateStudioSweepField({ width: 200, height: 180, data })!;
    expect(first).not.toBeNull();

    const oneByte = new Uint8ClampedArray(data);
    oneByte[(90 * 200 + 20) * 4 + 1] ^= 1;
    const changed = estimateStudioSweepField({ width: 200, height: 180, data: oneByte });
    expect(changed).not.toBe(first);
    expect(changed).toEqual(fresh(200, 180, oneByte));

    const transposed = estimateStudioSweepField({ width: 180, height: 200, data: new Uint8ClampedArray(data) });
    expect(transposed).not.toBe(first);
    expect(transposed).toEqual(fresh(180, 200, data));

    resetStudioSweepMemoryForTests();
    const base = estimateStudioSweepField({ width: 200, height: 180, data })!;
    const midTone = estimateStudioSweepField({ width: 200, height: 180, data }, { profile: 'mid-tone' });
    expect(midTone).not.toBe(base);
    expect(midTone).toEqual(fresh(200, 180, data, { profile: 'mid-tone' }));
  });

  it('computes afresh after an in-place edit of the same array', () => {
    const data = canvas(12);
    const first = estimateStudioSweepField({ width: 200, height: 180, data })!;
    expect(first).not.toBeNull();
    for (let i = 0; i < 200 * 4; i += 4) data[(170 * 200) * 4 + i] = 255;
    const edited = estimateStudioSweepField({ width: 200, height: 180, data });
    expect(edited).not.toBe(first);
    expect(edited).toEqual(fresh(200, 180, data));
  });

  it('evicts the oldest of four remembered rasters, counting a remembered refusal', () => {
    const rasters = [0, 4, 8, 12, 16].map(seed => canvas(seed));
    const oldest = estimateStudioSweepField({ width: 200, height: 180, data: rasters[0]! })!;
    expect(oldest).not.toBeNull();
    // A rough backdrop passes the border gate and is refused by the smoothness test: that null is remembered too.
    const rough = canvas(3);
    expect(estimateStudioSweepField({ width: 200, height: 180, data: rough })).toBeNull();
    for (const data of rasters.slice(1, 4)) estimateStudioSweepField({ width: 200, height: 180, data });
    // Five distinct rasters (with the refusal) were fitted: the first is gone.
    const after = estimateStudioSweepField({ width: 200, height: 180, data: rasters[0]! });
    expect(after).not.toBe(oldest);
    expect(after).toEqual(oldest);

    resetStudioSweepMemoryForTests();
    const kept = estimateStudioSweepField({ width: 200, height: 180, data: rasters[0]! })!;
    for (const data of rasters.slice(1, 4)) estimateStudioSweepField({ width: 200, height: 180, data });
    expect(estimateStudioSweepField({ width: 200, height: 180, data: rasters[0]! })).toBe(kept);
  });
});
