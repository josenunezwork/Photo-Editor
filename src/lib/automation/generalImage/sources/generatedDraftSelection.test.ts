import { describe, expect, it } from 'vitest';
import type { Raster, ResolvedMatte } from '@/lib/automation/generalImage/layerProgramTypes';
import { computeRing, DEFAULT_MATTE_BAND_PX } from '@/lib/automation/generalImage/matteExpr';
import { selectGeneratedOverLocalDraft } from './compete';
import {
  evaluateGeneratedVsLocalDraft,
  GENERATED_SELECTION_MIN_IMPROVEMENT,
} from './generatedDraftSelection';

const W = 96;
const H = 96;

function makeRaster(pixel: (x: number, y: number) => readonly [number, number, number]): Raster {
  const data = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W; x += 1) {
      const [r, g, b] = pixel(x, y);
      const o = (y * W + x) * 4;
      data[o] = Math.max(0, Math.min(255, Math.round(r)));
      data[o + 1] = Math.max(0, Math.min(255, Math.round(g)));
      data[o + 2] = Math.max(0, Math.min(255, Math.round(b)));
      data[o + 3] = 255;
    }
  }
  return { width: W, height: H, data };
}

function boxMask(x0: number, y0: number, x1: number, y1: number): Uint8Array {
  const mask = new Uint8Array(W * H);
  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      mask[y * W + x] = 255;
    }
  }
  return mask;
}

function makeMatte(alpha: Uint8Array): ResolvedMatte {
  const adjacent = computeRing(alpha, W, H, 1);
  const band = computeRing(alpha, W, H, DEFAULT_MATTE_BAND_PX).map((v, i) => (adjacent[i] ? 0 : v));
  return { roi: { x: 0, y: 0, width: W, height: H }, alpha, band, reliable: true };
}

describe('evaluateGeneratedVsLocalDraft & selectGeneratedOverLocalDraft', () => {
  const alpha = boxMask(28, 28, 68, 68);
  const core = boxMask(32, 32, 64, 64);
  const matte = makeMatte(alpha);

  it('keeps local when generated repaints an old plaque into a different colour instead of removing it', () => {
    const substrate = (x: number, y: number): readonly [number, number, number] => {
      const stripe = Math.abs(x - 48) <= 2 ? -42 : 0;
      const grain = ((x * 29 + y * 53) % 5) - 2;
      return [176 + stripe + grain, 176 + stripe + grain, 176 + stripe + grain];
    };
    const before = makeRaster((x, y) => (core[y * W + x] ? [216, 158, 186] : substrate(x, y)));
    const local = makeRaster((x, y) => (core[y * W + x] ? [176, 176, 176] : substrate(x, y)));
    const wrongColourPlaque = makeRaster((x, y) => (core[y * W + x] ? [78, 100, 124] : substrate(x, y)));

    const selection = evaluateGeneratedVsLocalDraft({
      taskKind: 'clean-plate',
      before,
      local,
      generated: wrongColourPlaque,
      matte,
      core,
    });
    expect(selection.winner).toBe('local');
    expect(selection.paid.qualityScore).toBeLessThan(selection.local.qualityScore);
    const competed = selectGeneratedOverLocalDraft({
      taskKind: 'clean-plate',
      before,
      local,
      generated: wrongColourPlaque,
      matte,
      core,
    });
    expect(competed.raster).toBe(local);
  });

  it('keeps paid when generated clearly restores crossing structure and colour over a flat local smear', () => {
    const substrate = (x: number, y: number): readonly [number, number, number] => {
      const rail = y % 12 < 6 ? 115 : 178;
      const grain = ((x * 37 + y * 71) % 5) - 2;
      return [rail + grain, rail + grain, rail + grain];
    };
    const before = makeRaster((x, y) => (core[y * W + x] ? [220, 42, 42] : substrate(x, y)));
    const flatSmearLocal = makeRaster((x, y) => (alpha[y * W + x] ? [146, 146, 146] : substrate(x, y)));
    const cleanPaid = makeRaster((x, y) => substrate(x, y));

    const selection = evaluateGeneratedVsLocalDraft({
      taskKind: 'clean-plate',
      before,
      local: flatSmearLocal,
      generated: cleanPaid,
      matte,
      core,
    });
    expect(selection.winner).toBe('paid');
    expect(selection.reason).toBe('paid-measurably-better');
    expect(selection.improvement).toBeGreaterThanOrEqual(GENERATED_SELECTION_MIN_IMPROVEMENT);
    expect(selection.paid.boundaryFluxMeanError).toBeLessThan(selection.local.boundaryFluxMeanError);

    const competed = selectGeneratedOverLocalDraft({
      taskKind: 'clean-plate',
      before,
      local: flatSmearLocal,
      generated: cleanPaid,
      matte,
      core,
    });
    expect(competed.raster).toBe(cleanPaid);
  });

  it('rejects a generated draft that breaks crossing boundary-edge flux even when mean colour matches', () => {
    const substrate = (x: number, y: number): readonly [number, number, number] => {
      const stripe = x % 10 < 5 ? 92 : 184;
      return [stripe, stripe, stripe];
    };
    const before = makeRaster((x, y) => (core[y * W + x] ? [210, 45, 45] : substrate(x, y)));
    const local = makeRaster((x, y) => substrate(x, y));
    // Invert the phase inside the mask so mean colour matches the surround while crossing stripes break.
    const brokenFlux = makeRaster((x, y) => {
      if (!alpha[y * W + x]) return substrate(x, y);
      const inverted = x % 10 < 5 ? 184 : 92;
      return [inverted, inverted, inverted];
    });

    const selection = evaluateGeneratedVsLocalDraft({
      taskKind: 'repair',
      before,
      local,
      generated: brokenFlux,
      matte,
      core,
    });
    expect(selection.winner).toBe('local');
    expect(selection.reason).toBe('boundary-flux-regressed');
    expect(selection.paid.boundaryFluxWitnesses).toBeGreaterThanOrEqual(6);
    expect(selection.paid.boundaryFluxMeanError).toBeGreaterThan(selection.local.boundaryFluxMeanError);
  });

  it('rejects ties, byte-identical returns, outside-matte writes, and severe noise explosions', () => {
    const base = (x: number, y: number): readonly [number, number, number] => {
      const g = ((x * 13 + y * 29) % 3) - 1;
      return [140 + g, 142 + g, 144 + g];
    };
    const before = makeRaster((x, y) => (core[y * W + x] ? [220, 120, 70] : base(x, y)));
    const local = makeRaster((x, y) => base(x, y));

    // 1. Byte-identical -> kept local.
    const identical = evaluateGeneratedVsLocalDraft({
      taskKind: 'repair',
      before,
      local,
      generated: { width: W, height: H, data: local.data.slice() },
      matte,
    });
    expect(identical.winner).toBe('local');
    expect(identical.reason).toBe('identical-to-local');

    // 2. Outside-matte collateral write -> hard-check-failed.
    const leakedData = local.data.slice();
    leakedData[0] = 0;
    const leaked = evaluateGeneratedVsLocalDraft({
      taskKind: 'repair',
      before,
      local,
      generated: { width: W, height: H, data: leakedData },
      matte,
    });
    expect(leaked.winner).toBe('local');
    expect(leaked.reason).toBe('hard-check-failed');
    expect(leaked.paid.outsideMatteViolatedPixels).toBeGreaterThan(0);

    // 3. Severe interior noise explosion relative to smooth photo physics profile -> rejected.
    const noisy = makeRaster((x, y) => {
      if (!alpha[y * W + x]) return base(x, y);
      const salt = ((x + y) % 2 === 0 ? 42 : -42);
      return [140 + salt, 142 + salt, 144 + salt];
    });
    const noisySelection = evaluateGeneratedVsLocalDraft({
      taskKind: 'repair',
      before,
      local,
      generated: noisy,
      matte,
    });
    expect(noisySelection.winner).toBe('local');
    expect(noisySelection.paid.grainMismatch).toBeGreaterThan(noisySelection.local.grainMismatch);
  });

  it('accepts clean repair over a damaged local draft that equals source (symmetric seam evaluation)', () => {
    const clean = (x: number, y: number): readonly [number, number, number] => {
      const g = ((x * 19 + y * 41) % 5) - 2;
      return [145 + g, 118 + g, 92 + g];
    };
    const damaged = makeRaster((x, y) => {
      const [r, g, b] = clean(x, y);
      return alpha[y * W + x] ? [Math.min(255, r + 72), Math.min(255, g + 48), Math.min(255, b + 16)] : [r, g, b];
    });
    const repaired = makeRaster((x, y) => clean(x, y));

    const selection = evaluateGeneratedVsLocalDraft({
      taskKind: 'repair',
      before: damaged,
      local: damaged,
      generated: repaired,
      matte,
    });
    expect(selection.winner).toBe('paid');
    expect(selection.reason).toBe('paid-measurably-better');
    expect(selection.paid.symBoundarySeam).toBeLessThan(selection.local.symBoundarySeam);
    expect(selection.paid.ringColorOffset).toBeLessThan(selection.local.ringColorOffset);
    expect(selection.improvement).toBeGreaterThan(0.1);
  });
});
