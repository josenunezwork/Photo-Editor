import { describe, expect, it } from 'vitest';
import type { Raster, ResolvedMatte } from '@/lib/automation/generalImage/layerProgramTypes';
import { measureRemovalDraftDefects, shouldEscalateRemoval } from './removalFloorTrigger';

// Reviewer repro (q5-escalwire review 1): a perfect fill on a colour-grained surface reads a chroma seam step near the
// surface's own floor; chroma-seam-absolute must not escalate it.
const W = 160, H = 120;
function rng(seed: number) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 0x100000000; }; }
function raster(pixel: (x: number, y: number) => readonly [number, number, number]): Raster {
  const data = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
    const [r, g, b] = pixel(x, y);
    data.set([Math.round(r), Math.round(g), Math.round(b), 255], (y * W + x) * 4);
  }
  return { width: W, height: H, data };
}
const inMark = (x: number, y: number) => Math.hypot(x - 80, y - 60) <= 18;
const alpha = new Uint8Array(W * H);
for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) if (inMark(x, y)) alpha[y * W + x] = 255;
const matte: ResolvedMatte = { roi: { x: 0, y: 0, width: W, height: H }, alpha, band: new Uint8Array(W * H), reliable: true };
function grain(amp: number, seed: number) {
  const next = rng(seed);
  const field = Array.from({ length: W * H },
    () => [150 + (next() - 0.5) * amp, 140 + (next() - 0.5) * amp, 120 + (next() - 0.5) * amp] as const);
  return (x: number, y: number) => field[y * W + x]!;
}

describe('chroma-seam-absolute on a perfect result', () => {
  for (const amp of [4, 8, 12, 16, 24, 40]) {
    it(`perfect fill on colour grain amplitude ${amp} stays clean`, () => {
      const surface = grain(amp, 7);
      const before = raster((x, y) => (inMark(x, y) ? [214, 36, 40] : surface(x, y)));
      const witness = measureRemovalDraftDefects({ before, draft: raster(surface), matte });
      expect(witness.defect).toBe(false);
      expect(shouldEscalateRemoval(witness)).toEqual({ escalate: false, reason: 'clean-local-draft' });
    });
  }
});

describe('chroma-seam-absolute on tiny marks (review 1 low: sampling noise)', () => {
  it('a perfect fill under a radius-3 mark on colour grain amplitude 16 stays clean over 80 seeds', () => {
    const tiny = (x: number, y: number) => Math.hypot(x - 80, y - 60) <= 3;
    const tinyAlpha = new Uint8Array(W * H);
    for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) if (tiny(x, y)) tinyAlpha[y * W + x] = 255;
    const tinyMatte: ResolvedMatte = { ...matte, alpha: tinyAlpha };
    const fired: string[] = [];
    for (let seed = 1; seed <= 80; seed += 1) {
      const surface = grain(16, seed);
      const before = raster((x, y) => (tiny(x, y) ? [214, 36, 40] : surface(x, y)));
      const witness = measureRemovalDraftDefects({ before, draft: raster(surface), matte: tinyMatte });
      const decision = shouldEscalateRemoval(witness);
      if (!witness.kinds.some(kind => kind !== 'chroma-seam-absolute') && decision.escalate) fired.push(`seed ${seed}: ${decision.reason}`);
    }
    expect(fired).toEqual([]);
  });
});
