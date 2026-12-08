import { describe, expect, it } from 'vitest';
import type { Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import { detectUnmaskedSiblings, type UnmaskedSiblingsInput, type UnmaskedSiblingsResult } from './unmaskedSiblings';

/** Only `detectUnmaskedSiblings` is imported, so this file also runs against main (where every case here threw). */

const CRUMB = [92, 58, 34] as const;

interface Speck { readonly x: number; readonly y: number; readonly r: number }

function hash(x: number, y: number, seed: number): number {
  let h = (x * 374761393 + y * 668265263 + seed * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 0x100000000;
}

function render(width: number, height: number, specks: readonly Speck[]): Raster {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const n = (hash(x, y, 9) + hash(x, y, 26) - 1) * 4;
    let r = 226 + n, g = 222 + n, b = 214 + n;
    for (const s of specks) {
      const cover = Math.max(0, Math.min(1, s.r + 0.5 - Math.hypot(x - s.x, y - s.y)));
      r += (CRUMB[0] - r) * cover; g += (CRUMB[1] - g) * cover; b += (CRUMB[2] - b) * cover;
    }
    const o = (y * width + x) * 4;
    data[o] = Math.round(r); data[o + 1] = Math.round(g); data[o + 2] = Math.round(b); data[o + 3] = 255;
  }
  return { width, height, data };
}

function scene(width: number, height: number, removed: readonly Speck[], held: readonly Speck[]): UnmaskedSiblingsInput {
  const removedMatte = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    if (removed.some(s => Math.hypot(x - s.x, y - s.y) <= s.r + 3)) removedMatte[y * width + x] = 255;
  }
  return { before: render(width, height, [...removed, ...held]), after: render(width, height, held), removedMatte };
}

function attempt(name: string, input: UnmaskedSiblingsInput): UnmaskedSiblingsResult | string {
  try {
    const result = detectUnmaskedSiblings(input);
    console.log(`[unmaskedSiblings.thin] ${name}: status=${result.status} reason=${result.reason} clusters=${result.clusters.length}`);
    return result;
  } catch (error) {
    console.log(`[unmaskedSiblings.thin] ${name}: threw ${String(error)}`);
    return `threw ${String(error)}`;
  }
}

describe('detectUnmaskedSiblings on thin frames', () => {
  // Discs of radius 10 clipped to 8 rows: cores of equivalent radius ~7, so the instance tile is ~57 px and a whole
  // tile's 15% voter floor (487) exceeds the 57 x 8 = 456 pixels a tile has in this frame (main dereferenced null).
  it('returns a result (never throws) on a frame 8 px high with instances of radius 7', () => {
    const result = attempt('400x8 r7', scene(400, 8, [{ x: 40, y: 4, r: 10 }, { x: 130, y: 4, r: 10 }, { x: 220, y: 4, r: 10 }], [{ x: 320, y: 4, r: 10 }]));
    expect(typeof result).toBe('object');
    // With the voter floor scaled to the clipped tile, the instance-scale tiles vote and the held instance is found.
    expect((result as UnmaskedSiblingsResult).status).toBe('measured');
    expect((result as UnmaskedSiblingsResult).clusters.length).toBe(1);
  });

  it('returns a result (never throws) on a 9x400 strip', () => {
    // Discs of radius 12 clipped to 9 columns: tile 64, floor 614 > 9 x 64 = 576.
    const result = attempt('9x400 r8', scene(9, 400, [{ x: 4, y: 40, r: 12 }, { x: 4, y: 140, r: 12 }, { x: 4, y: 240, r: 12 }], [{ x: 4, y: 340, r: 12 }]));
    expect(typeof result).toBe('object');
    expect((result as UnmaskedSiblingsResult).status).toBe('measured');
    expect((result as UnmaskedSiblingsResult).clusters.length).toBe(1);
  });

  it('refuses as empty-surface when no tile at the instance scale has enough voters', () => {
    // Surface = 12x12 islands every 72 px: the 24 px tile holding an island has 144 voters (>= 15% of 576), but a
    // 64 px tile at the radius-9 instance scale holds at most one island, under 15% of 4096 (and of every clipped
    // edge tile), so the second background field is null.
    const width = 480, height = 216;
    const input = scene(width, height, [{ x: 45, y: 45, r: 9 }, { x: 190, y: 120, r: 9 }, { x: 330, y: 50, r: 9 }], []);
    const surfaceMask = new Uint8Array(width * height);
    for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) if (x % 72 >= 6 && x % 72 < 18 && y % 72 >= 6 && y % 72 < 18) surfaceMask[y * width + x] = 1;
    const result = attempt('islands r9', { ...input, surfaceMask });
    expect(typeof result).toBe('object');
    expect((result as UnmaskedSiblingsResult).status).toBe('refused');
    expect((result as UnmaskedSiblingsResult).reason).toBe('empty-surface');
  });
});
