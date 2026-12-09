import { describe, expect, it } from 'vitest';
import type { Raster, ResolvedMatte } from '@/lib/automation/generalImage/layerProgramTypes';
import { measureRemovalDraftDefects, shouldEscalateRemoval } from './removalFloorTrigger';

// Review 1 re-review repro: a perfect fill on directional colour grain under a mark lying along the grain reads a chroma
// seam step well over the both-axes floor; chroma-seam-absolute must not escalate it. Plus a sweep over grain
// orientation x mark aspect: no perfect fill fires.
const W = 160, H = 120;
type Px = readonly [number, number, number];
function rng(seed: number) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 0x100000000; }; }
function raster(pixel: (x: number, y: number) => Px): Raster {
  const data = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
    const [r, g, b] = pixel(x, y);
    data.set([Math.round(r), Math.round(g), Math.round(b), 255], (y * W + x) * 4);
  }
  return { width: W, height: H, data };
}
function matteOf(inMark: (x: number, y: number) => boolean): ResolvedMatte {
  const alpha = new Uint8Array(W * H);
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) if (inMark(x, y)) alpha[y * W + x] = 255;
  return { roi: { x: 0, y: 0, width: W, height: H }, alpha, band: new Uint8Array(W * H), reliable: true };
}
/** Colour streaks: constant over `run` px along the grain, independent across it. `vertical` turns the grain 90 degrees. */
function streaks(amp: number, run: number, vertical = false, seed = amp * 7 + run) {
  const next = rng(seed);
  const lines = vertical ? W : H, along = vertical ? H : W;
  const rows: Px[][] = [];
  for (let line = 0; line < lines; line += 1) {
    const segs: Px[] = [];
    for (let k = 0; k <= along / run; k += 1) {
      segs.push([150 + (next() - 0.5) * amp * 2, 120 + (next() - 0.5) * amp, 80 + (next() - 0.5) * amp * 2]);
    }
    rows.push(segs);
  }
  return (x: number, y: number) => (vertical ? rows[x]![Math.floor(y / run)]! : rows[y]![Math.floor(x / run)]!);
}
function perfectFill(surface: (x: number, y: number) => Px, inMark: (x: number, y: number) => boolean) {
  const before = raster((x, y) => (inMark(x, y) ? [214, 36, 40] : surface(x, y)));
  return measureRemovalDraftDefects({ before, draft: raster(surface), matte: matteOf(inMark) });
}

describe('chroma-seam-absolute on a perfect result, directional grain under a wide mark', () => {
  const wideBar = (x: number, y: number) => Math.abs(x - 80) <= 50 && Math.abs(y - 60) <= 4;
  for (const amp of [6, 10, 16]) {
    it(`perfect fill on horizontal colour grain amplitude ${amp} stays clean`, () => {
      const witness = perfectFill(streaks(amp, 12), wideBar);
      expect(witness.defect).toBe(false);
      expect(shouldEscalateRemoval(witness)).toEqual({ escalate: false, reason: 'clean-local-draft' });
    });
  }
});

describe('chroma-seam-absolute anisotropic sweep: no perfect fill fires', () => {
  const shapes: Record<string, (x: number, y: number) => boolean> = {
    'wide bar 100x8': (x, y) => Math.abs(x - 80) <= 50 && Math.abs(y - 60) <= 4,
    'tall bar 8x80': (x, y) => Math.abs(x - 80) <= 4 && Math.abs(y - 60) <= 40,
    'strip 120x16': (x, y) => Math.abs(x - 80) <= 60 && Math.abs(y - 60) <= 8,
    'block 40x30': (x, y) => Math.abs(x - 80) <= 20 && Math.abs(y - 60) <= 15,
    'circle r18': (x, y) => Math.hypot(x - 80, y - 60) <= 18,
  };
  for (const vertical of [false, true]) {
    for (const run of [4, 12, 160]) {
      it(`${vertical ? 'vertical' : 'horizontal'} grain, run ${run}`, () => {
        const fired: string[] = [];
        for (const amp of [6, 10, 16]) {
          for (const seed of [1, 2]) {
            const surface = streaks(amp, run, vertical, seed * 1000 + amp * 7 + run);
            for (const [name, shape] of Object.entries(shapes)) {
              const witness = perfectFill(surface, shape);
              const decision = shouldEscalateRemoval(witness);
              if (!witness.defect && decision.escalate) fired.push(`${name} amp ${amp} seed ${seed}: ${decision.reason}`);
            }
          }
        }
        expect(fired).toEqual([]);
      });
    }
  }
});
