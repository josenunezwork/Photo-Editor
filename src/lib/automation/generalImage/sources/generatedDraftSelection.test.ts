import { describe, expect, it } from 'vitest';
import type { Raster, ResolvedMatte } from '@/lib/automation/generalImage/layerProgramTypes';
import { computeRing, DEFAULT_MATTE_BAND_PX } from '@/lib/automation/generalImage/matteExpr';
import { selectGeneratedOverLocalDraft } from './compete';
import {
  evaluateGeneratedVsLocalDraft,
  GENERATED_SELECTION_MIN_IMPROVEMENT,
} from './generatedDraftSelection';
import { measureCoherentPlaqueRetention } from './removalDraftSignals';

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
    const substrate = (x: number, _y: number): readonly [number, number, number] => {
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

  it('accepts occluded dark grille recovery on a tan panel even with admitsEdgeWrites set', () => {
    const Wg = 192;
    const Hg = 192;
    const makeBig = (pixel: (x: number, y: number) => readonly [number, number, number]): Raster => {
      const data = new Uint8Array(Wg * Hg * 4);
      for (let y = 0; y < Hg; y += 1) {
        for (let x = 0; x < Wg; x += 1) {
          const [r, g, b] = pixel(x, y);
          const o = (y * Wg + x) * 4;
          data[o] = Math.max(0, Math.min(255, Math.round(r)));
          data[o + 1] = Math.max(0, Math.min(255, Math.round(g)));
          data[o + 2] = Math.max(0, Math.min(255, Math.round(b)));
          data[o + 3] = 255;
        }
      }
      return { width: Wg, height: Hg, data };
    };
    // Periodic dark vent slots across the panel; the mark covers the top row of slots so the immediate
    // ring around the matte is mostly tan paint while matching dark slots live in the wider surround.
    const cleanPixel = (x: number, y: number): readonly [number, number, number] => {
      const grain = ((x * 23 + y * 47) % 5) - 2;
      const inSlotCol = x >= 44 && x < 148 && ((x - 44) % 24) < 14;
      const inSlotRow = y >= 56 && y < 156 && ((y - 56) % 22) < 12;
      if (inSlotCol && inSlotRow) return [24 + grain, 22 + grain, 20 + grain];
      return [178 + grain, 158 + grain, 134 + grain];
    };
    const alphaBig = new Uint8Array(Wg * Hg);
    const coreBig = new Uint8Array(Wg * Hg);
    for (let y = 52; y < 96; y += 1) {
      for (let x = 58; x < 134; x += 1) {
        alphaBig[y * Wg + x] = 255;
        if (y >= 56 && y < 92 && x >= 62 && x < 130) coreBig[y * Wg + x] = 255;
      }
    }
    const adj = computeRing(alphaBig, Wg, Hg, 1);
    const bandBig = computeRing(alphaBig, Wg, Hg, DEFAULT_MATTE_BAND_PX).map((v, i) => (adj[i] ? 0 : v));
    const edgeWriteMatte: ResolvedMatte = {
      roi: { x: 0, y: 0, width: Wg, height: Hg },
      alpha: alphaBig,
      band: bandBig,
      reliable: true,
      admitsEdgeWrites: true,
    };
    const before = makeBig((x, y) => (coreBig[y * Wg + x] ? [218, 36, 46] : cleanPixel(x, y)));
    const flatTanLocal = makeBig((x, y) => (alphaBig[y * Wg + x] ? [178, 158, 134] : cleanPixel(x, y)));
    const cleanPaid = makeBig(cleanPixel);

    const selection = evaluateGeneratedVsLocalDraft({
      taskKind: 'clean-plate',
      before,
      local: flatTanLocal,
      generated: cleanPaid,
      matte: edgeWriteMatte,
      core: coreBig,
    });
    expect(selection.winner).toBe('paid');
    expect(selection.reason).toBe('paid-measurably-better');
    expect(selection.paid.hallucinationFlagged).toBe(false);
    expect(selection.paid.textureCollapse).toBeLessThan(selection.local.textureCollapse ?? 1);
    expect(selection.paid.boundaryFluxWitnesses).toBeGreaterThan(0);

    // A genuine hallucination (dark geometric blotch on a completely flat tan wall) must stay rejected.
    const flatWall = (x: number, y: number): readonly [number, number, number] => {
      const grain = ((x * 23 + y * 47) % 5) - 2;
      return [178 + grain, 158 + grain, 134 + grain];
    };
    const flatBefore = makeBig((x, y) => (coreBig[y * Wg + x] ? [218, 36, 46] : flatWall(x, y)));
    const flatLocal = makeBig(flatWall);
    const hallucinated = makeBig((x, y) => {
      if (x >= 76 && x < 116 && y >= 62 && y < 86) return [24, 22, 20];
      return flatWall(x, y);
    });
    const hallucSelection = evaluateGeneratedVsLocalDraft({
      taskKind: 'clean-plate',
      before: flatBefore,
      local: flatLocal,
      generated: hallucinated,
      matte: edgeWriteMatte,
      core: coreBig,
    });
    expect(hallucSelection.winner).toBe('local');
    expect(hallucSelection.paid.hallucinationFlagged).toBe(true);
  });

  it('rejects coherent untouched plaques, rim-outline halos, and degraded registration quality', () => {
    const clean = (x: number, y: number): readonly [number, number, number] => {
      const seam = Math.abs(x - 48) <= 1 ? -46 : 0;
      const g = ((x * 17 + y * 31) % 5) - 2;
      return [184 + seam + g, 184 + seam + g, 184 + seam + g];
    };
    // 1. Coherent opaque plaque kept untouched with only interior digits swapped.
    const plaqueBefore = makeRaster((x, y) => {
      if (core[y * W + x]) {
        const stroke = x >= 40 && x <= 44 && y >= 40 && y <= 56 ? 245 : 0;
        return stroke ? [245, 245, 245] : [26, 72, 138];
      }
      return clean(x, y);
    });
    const plaqueLocal = makeRaster((x, y) => (core[y * W + x] ? [178, 178, 178] : clean(x, y)));
    const plaqueKept = makeRaster((x, y) => {
      if (core[y * W + x]) {
        const stroke = x >= 50 && x <= 54 && y >= 40 && y <= 56 ? 245 : 0;
        return stroke ? [245, 245, 245] : [26, 72, 138];
      }
      return clean(x, y);
    });
    const plaqueVerdict = evaluateGeneratedVsLocalDraft({
      taskKind: 'clean-plate',
      before: plaqueBefore,
      local: plaqueLocal,
      generated: plaqueKept,
      matte,
      core,
    });
    expect(plaqueVerdict.winner).toBe('local');
    expect(['retained-mark-contour', 'hallucination-flagged']).toContain(plaqueVerdict.reason);
    const plaqueMetrics = measureCoherentPlaqueRetention(plaqueBefore, plaqueKept, core, [184, 184, 184]);
    expect(plaqueMetrics).not.toBeNull();
    expect(plaqueMetrics!.retainedContour).toBeGreaterThan(0.45);
    expect(plaqueMetrics!.anomalyRetainedFraction).toBeGreaterThanOrEqual(0.72);

    // 2. Rim-outline step + broken crossing seam over an already clean local draft.
    const markBefore = makeRaster((x, y) => (core[y * W + x] ? [216, 48, 56] : clean(x, y)));
    const cleanLocal = makeRaster(clean);
    const rimHaloDraft = makeRaster((x, y) => {
      if (!alpha[y * W + x]) return clean(x, y);
      const onRim = x === 28 || x === 67 || y === 28 || y === 67;
      if (onRim) return [150, 150, 150];
      if (Math.abs(x - 48) <= 3 && y >= 52) return [184, 184, 184];
      return clean(x, y);
    });
    const rimVerdict = evaluateGeneratedVsLocalDraft({
      taskKind: 'clean-plate',
      before: markBefore,
      local: cleanLocal,
      generated: rimHaloDraft,
      matte,
      core,
    });
    expect(rimVerdict.winner).toBe('local');
    expect(rimVerdict.paid.symBoundarySeam).toBeGreaterThan(rimVerdict.local.symBoundarySeam);
    expect(['seam-regressed', 'boundary-flux-regressed', 'no-measurable-improvement']).toContain(rimVerdict.reason);

    // 3. Degraded registration quality penalizes the generated score relative to perfect alignment.
    const flatLocal = makeRaster((x, y) => (alpha[y * W + x] ? [184, 184, 184] : clean(x, y)));
    const wellAligned = evaluateGeneratedVsLocalDraft({
      taskKind: 'clean-plate',
      before: markBefore,
      local: flatLocal,
      generated: cleanLocal,
      matte,
      core,
      registrationQuality: { ncc: 0.99, contextResidual: 1.2, contextCeiling: 12 },
    });
    const poorlyAligned = evaluateGeneratedVsLocalDraft({
      taskKind: 'clean-plate',
      before: markBefore,
      local: flatLocal,
      generated: cleanLocal,
      matte,
      core,
      registrationQuality: { ncc: 0.72, contextResidual: 11.8, contextCeiling: 12 },
    });
    expect(wellAligned.winner).toBe('paid');
    expect(poorlyAligned.paid.qualityScore).toBeLessThan(wellAligned.paid.qualityScore);

    // 4. Outside-matte collateral write on removal path -> fail-closed hard-check-failed.
    const leakedRemoval = cleanLocal.data.slice();
    leakedRemoval[0] = leakedRemoval[0]! === 0 ? 1 : 0;
    const leakedVerdict = evaluateGeneratedVsLocalDraft({
      taskKind: 'clean-plate',
      before: markBefore,
      local: flatLocal,
      generated: { width: W, height: H, data: leakedRemoval },
      matte,
      core,
    });
    expect(leakedVerdict.winner).toBe('local');
    expect(leakedVerdict.reason).toBe('hard-check-failed');
    expect(leakedVerdict.paid.outsideMatteViolatedPixels).toBeGreaterThan(0);
  });

  it('accepts ground-truth clean plates over broken local fills across >= 90% of occluded-structure families', () => {
    const families: readonly ((x: number, y: number) => readonly [number, number, number])[] = [
      // Vertical recessed seam
      (x, y) => { const s = Math.abs(x - 48) <= 2 ? -52 : 0; const g = ((x * 29 + y * 53) % 5) - 2; return [168 + s + g, 168 + s + g, 168 + s + g]; },
      // Horizontal periodic louver ribs
      (x, y) => { const r = y % 10 < 5 ? 102 : 178; const g = ((x * 37 + y * 71) % 5) - 2; return [r + g, r + g, r + g]; },
      // Vertical periodic grille bars
      (x, y) => { const r = x % 8 < 4 ? 72 : 186; const g = ((x * 19 + y * 43) % 5) - 2; return [r + g, r + g, r + g]; },
      // Diagonal trim bevel
      (x, y) => { const d = Math.abs(x - y) <= 2 ? -55 : x > y ? 12 : -12; const g = ((x * 17 + y * 31) % 5) - 2; return [156 + d + g, 150 + d + g, 144 + d + g]; },
      // Two-tone cabinet door split
      (x, y) => { const g = ((x * 23 + y * 41) % 5) - 2; return x < 48 ? [84 + g, 126 + g, 168 + g] : [188 + g, 178 + g, 164 + g]; },
      // Checkerboard mesh texture
      (x, y) => { const c = (((x >> 2) + (y >> 2)) & 1) ? 174 : 96; return [c, c, c]; },
      // Double-rail trim with warm paint
      (x, y) => { const rail = (Math.abs(y - 42) <= 1 || Math.abs(y - 54) <= 1) ? -64 : 0; const g = ((x * 31 + y * 61) % 5) - 2; return [192 + rail + g, 172 + rail + g, 146 + rail + g]; },
      // Brushed directional metal with central seam
      (x, y) => { const streak = ((y * 37) % 15) - 7; const seam = Math.abs(x - 46) <= 1 ? -48 : 0; return [160 + streak + seam, 162 + streak + seam, 166 + streak + seam]; },
      // Dark corner hardware seam crossing matte
      (x, y) => { const g = ((x * 13 + y * 29) % 5) - 2; const dark = (x >= 44 && x <= 52) || (y >= 44 && y <= 52) ? -62 : 0; return [172 + dark + g, 172 + dark + g, 172 + dark + g]; },
      // Colourful multi-stripe graphic substrate
      (x, y) => { const g = ((x * 11 + y * 23) % 5) - 2; const band = Math.floor(y / 14) % 3; return band === 0 ? [184 + g, 152 + g, 92 + g] : band === 1 ? [86 + g, 156 + g, 168 + g] : [172 + g, 118 + g, 134 + g]; },
    ];

    let accepted = 0;
    for (const substrate of families) {
      const before = makeRaster((x, y) => (core[y * W + x] ? [222, 38, 44] : substrate(x, y)));
      // Mean colour of matte.band to emulate a flat local smear over occluded structure.
      let sr = 0;
      let sg = 0;
      let sb = 0;
      let sn = 0;
      for (let i = 0; i < W * H; i += 1) {
        if (!matte.band[i]) continue;
        sr += before.data[i * 4]!;
        sg += before.data[i * 4 + 1]!;
        sb += before.data[i * 4 + 2]!;
        sn += 1;
      }
      const meanRgb: readonly [number, number, number] = [sr / sn, sg / sn, sb / sn];
      const flatLocal = makeRaster((x, y) => (alpha[y * W + x] ? meanRgb : substrate(x, y)));
      const cleanTruth = makeRaster(substrate);

      const sel = evaluateGeneratedVsLocalDraft({
        taskKind: 'clean-plate',
        before,
        local: flatLocal,
        generated: cleanTruth,
        matte,
        core,
      });
      if (sel.winner === 'paid') accepted += 1;
    }
    expect(accepted / families.length).toBeGreaterThanOrEqual(0.9);
  });
});
