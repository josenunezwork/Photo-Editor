/**
 * Direct coverage for the healing brush's pixel maths and the Spot Heal
 * eligibility gate.
 *
 * ADR 0068 §2 recorded that this code could not be covered because "jsdom can't
 * drive the gestures". That was true while `healPixelsFromStroke` was private
 * to the 6,126-line gesture coordinator. It is module scope in
 * `strokeSamples.ts` now, and it is a total function of a stroke, a source
 * buffer and a destination buffer — so a synthetic 8×8 layer with one hot pixel
 * is enough to pin what the membrane solve promises: source *texture* is kept,
 * destination *tone* is blended in at the stroke boundary, and alpha stays
 * exactly the clone path's coverage-scaled source alpha.
 */
import { describe, expect, it } from 'vitest';

import type { PixelBuffer } from '@/lib/export/encode';
import { createRasterLayer, type Layer } from '@/model/Layer';
import type { BrushStroke } from '@/tools/paint/brush';

import { healPixelsFromStroke, spotHealLayerIsEligible } from './strokeSamples';

/** A stroke with full coverage over `rect` and nothing outside it. */
function coveredStroke(width: number, height: number, rect: { x: number; y: number; w: number; h: number }): BrushStroke {
  const coverage = new Float32Array(width * height);
  for (let y = rect.y; y < rect.y + rect.h; y += 1) {
    for (let x = rect.x; x < rect.x + rect.w; x += 1) coverage[y * width + x] = 1;
  }

  return {
    width,
    height,
    documentOffset: { x: 0, y: 0 },
    rotation: 0,
    displaySize: { w: width, h: height },
    coverage,
    last: { x: rect.x, y: rect.y, pressure: 1 },
    distanceSinceLastDab: 0,
    bounds: { x0: rect.x, y0: rect.y, x1: rect.x + rect.w - 1, y1: rect.y + rect.h - 1 },
  };
}

function buffer(width: number, height: number, fill: (x: number, y: number) => readonly [number, number, number, number]): PixelBuffer {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const [r, g, b, a] = fill(x, y);
      const offset = (y * width + x) * 4;
      data[offset] = r;
      data[offset + 1] = g;
      data[offset + 2] = b;
      data[offset + 3] = a;
    }
  }

  return { width, height, data };
}

const SIZE = 8;
const COVERED = { x: 2, y: 2, w: 4, h: 4 };
const HOT = { x: 3, y: 3 };
const COOL = { x: 4, y: 4 };

/** Mid-grey with one bright pixel: the texture the heal must carry over. */
const source = buffer(SIZE, SIZE, (x, y) => (x === HOT.x && y === HOT.y ? [200, 200, 200, 255] : [120, 120, 120, 255]));
/** Uniformly dark: the tone the heal must blend toward. */
const destination = buffer(SIZE, SIZE, () => [20, 20, 20, 255]);

function heal(stroke: BrushStroke, from: PixelBuffer, into: PixelBuffer): Uint8Array {
  return healPixelsFromStroke(stroke, from, into, { x: 0, y: 0 }, 'layer', null);
}

function rgba(out: Uint8Array, width: number, x: number, y: number): readonly [number, number, number, number] {
  const offset = (y * width + x) * 4;
  return [out[offset]!, out[offset + 1]!, out[offset + 2]!, out[offset + 3]!];
}

describe('healPixelsFromStroke', () => {
  it('writes coverage-scaled source alpha and leaves uncovered pixels transparent', () => {
    const out = heal(coveredStroke(SIZE, SIZE, COVERED), source, destination);

    expect(out).toHaveLength(SIZE * SIZE * 4);
    expect(rgba(out, SIZE, HOT.x, HOT.y)[3]).toBe(255);
    expect(rgba(out, SIZE, 0, 0)[3]).toBe(0);
  });

  it('takes the destination tone where the source is flat, instead of stamping the source', () => {
    const out = heal(coveredStroke(SIZE, SIZE, COVERED), source, destination);

    // The clone path would leave the source's 120 here. A flat source patch
    // has a zero gradient, so the membrane carries the boundary tone — the
    // destination's 20 — across the whole covered region.
    expect(rgba(out, SIZE, COOL.x, COOL.y)[0]).toBe(20);
  });

  it('keeps the source texture exactly: the hot pixel stays 80 above its neighbour', () => {
    const out = heal(coveredStroke(SIZE, SIZE, COVERED), source, destination);
    const sourceContrast = 200 - 120;
    const healedContrast = rgba(out, SIZE, HOT.x, HOT.y)[0] - rgba(out, SIZE, COOL.x, COOL.y)[0];

    // Tone is replaced, contrast is not: that is the whole promise of a
    // gradient-domain repair, and it is exact, not approximate.
    expect(healedContrast).toBe(sourceContrast);
  });

  it('reads the destination ring HEAL_BOUNDARY_MARGIN adds around the covered rect', () => {
    // Nothing here is covered outside COVERED, so a clone would ignore these
    // pixels entirely. The membrane's boundary condition is exactly them.
    const brighterRing = buffer(SIZE, SIZE, (x, y) => {
      const inside = x >= COVERED.x && x < COVERED.x + COVERED.w && y >= COVERED.y && y < COVERED.y + COVERED.h;
      return inside ? [20, 20, 20, 255] : [220, 220, 220, 255];
    });

    const dark = heal(coveredStroke(SIZE, SIZE, COVERED), source, destination);
    const bright = heal(coveredStroke(SIZE, SIZE, COVERED), source, brighterRing);

    expect(rgba(bright, SIZE, COOL.x, COOL.y)[0]).toBeGreaterThan(rgba(dark, SIZE, COOL.x, COOL.y)[0]);
  });

  it('falls back to the raw clone sample when the patch is too small for a membrane', () => {
    // A 2×2 stroke cannot grow a 3-wide patch even with the margin, so the
    // guard returns the clone baseline rather than solving a degenerate system.
    const tiny = coveredStroke(2, 2, { x: 0, y: 0, w: 2, h: 2 });
    const tinySource = buffer(2, 2, () => [120, 120, 120, 255]);
    const tinyDestination = buffer(2, 2, () => [20, 20, 20, 255]);

    expect(rgba(heal(tiny, tinySource, tinyDestination), 2, 0, 0)).toEqual([120, 120, 120, 255]);
  });

  it('still returns an exact-size, coverage-exact result past HEAL_SOLVE_CAP', () => {
    // 400 px long edge is over the 320 px solve cap, so healRegion downsamples
    // and upsamples the correction. A stride slip in that path shows up as
    // wrong alpha or a wrong buffer length, both pinned here.
    const wide = 400;
    const stroke = coveredStroke(wide, SIZE, { x: 10, y: 2, w: 380, h: 4 });
    const wideSource = buffer(wide, SIZE, () => [120, 120, 120, 255]);
    const wideDestination = buffer(wide, SIZE, () => [20, 20, 20, 255]);

    const out = heal(stroke, wideSource, wideDestination);

    expect(out).toHaveLength(wide * SIZE * 4);
    expect(rgba(out, wide, 200, 3)[3]).toBe(255);
    expect(rgba(out, wide, 0, 3)[3]).toBe(0);
    expect(rgba(out, wide, 200, 3)[0]).toBeLessThan(120);
  });
});

describe('spotHealLayerIsEligible', () => {
  const eligible = createRasterLayer({ id: 'ok', name: 'OK', width: 16, height: 16 });

  it('admits a translation-only raster', () => {
    expect(spotHealLayerIsEligible(eligible)).toBe(true);
  });

  it('refuses a locked layer', () => {
    expect(spotHealLayerIsEligible({ ...eligible, locked: true })).toBe(false);
  });

  it('refuses a rotated layer', () => {
    expect(spotHealLayerIsEligible({ ...eligible, rotation: 90 })).toBe(false);
  });

  it('refuses a scaled layer, because document-to-source resampling has no contract yet', () => {
    expect(spotHealLayerIsEligible({ ...eligible, size: { w: 32, h: 16 } })).toBe(false);
    expect(spotHealLayerIsEligible({ ...eligible, size: { w: 16, h: 32 } })).toBe(false);
  });

  it('refuses a perspective-warped layer', () => {
    const warped: Layer = {
      ...eligible,
      quad: { corners: [{ x: 0, y: 0 }, { x: 16, y: 1 }, { x: 15, y: 16 }, { x: 1, y: 15 }] },
    };

    expect(spotHealLayerIsEligible(warped)).toBe(false);
  });

  it('refuses anything that is not a raster', () => {
    expect(spotHealLayerIsEligible({ ...eligible, type: 'group' })).toBe(false);
  });
});
