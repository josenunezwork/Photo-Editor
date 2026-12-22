import { describe, expect, it, vi } from 'vitest';

import { LOCAL_METHOD_PIXEL_OPTIONS } from '@/lib/automation/generalImage/methodLocalPixels';
import type { LocalMethodCandidate } from '@/lib/automation/generalImage/methodLocalRunner';
import { estimateStudioSweepField, localMethodWorkingSource } from '@/lib/automation/generalImage/methodLocalSubject';
import type { GeneralImageMethodRecipeCheck } from '@/lib/automation/generalImage/methodRecipeTypes';
import { deltaE2000Lab, srgb8ToLab } from '@/lib/marketplace/color';
import { alphaBoundingBox } from '@/lib/marketplace/layout';
import { frameSubjectOnBackground } from '@/lib/selection/subjectBackgroundFill';
import { buildLook, FRAMES, type RecipeLook } from '../draftKeep/shared';
import {
  buildPassingBaseCases,
  measureCandidateFill,
  plantDefectOnDraft,
  plantFrameConfirmOnDraft,
  type PassingBaseCase,
  type PlantedTrialParams,
} from './helpers';
import {
  DEFECT_KINDS,
  mulberry32,
  PLANTED_DEFECTS_SEED,
  planPlantedDefectsTrials,
  runCli,
  runFrameConfirmExperiment,
  scoreE10Picks,
  solveLabDeltaForDe,
  type E10SheetKey,
} from './measure';

function withLookChecks(look: RecipeLook, checks: readonly GeneralImageMethodRecipeCheck[]): RecipeLook {
  return {
    ...look,
    artifact: {
      ...look.artifact,
      checks,
    },
  } as RecipeLook;
}

describe('plantedDefects harness helpers', () => {
  it('defines all 10 planted defect kinds in spec order', () => {
    expect(DEFECT_KINDS.map(k => k.number)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  });

  it('produces deterministic mulberry32 sequences', () => {
    const a = mulberry32(42);
    const b = mulberry32(42);
    expect([a(), a(), a()]).toEqual([b(), b(), b()]);
  });

  it('solves CIELAB delta to hit deltaE2000 of 5.0 within 0.05', () => {
    const meanRgb = [140, 90, 70] as const;
    const base = srgb8ToLab(meanRgb[0], meanRgb[1], meanRgb[2]);
    for (const axis of ['L+', 'L-', 'a+', 'a-', 'b+', 'b-'] as const) {
      const [dL, dA, dB] = solveLabDeltaForDe(meanRgb, axis, 5);
      const de = deltaE2000Lab(base, { l: base.l + dL, a: base.a + dA, b: base.b + dB });
      expect(Math.abs(de - 5)).toBeLessThan(0.05);
    }
  });

  it('scores E10 picks against the bar (>= 9 of 18 planted, <= 30 total picked)', () => {
    const key: E10SheetKey = {
      label: 'test',
      tilePx: 104,
      tilesPerSheet: 150,
      plantedPerSheet: 6,
      sheets: [
        { sheet: 1, file: 's1.jpg', plantedTileNumbers: [1, 2, 3, 4, 5, 6], plantedKindsByTile: {} },
        { sheet: 2, file: 's2.jpg', plantedTileNumbers: [10, 20, 30, 40, 50, 60], plantedKindsByTile: {} },
        { sheet: 3, file: 's3.jpg', plantedTileNumbers: [11, 22, 33, 44, 55, 66], plantedKindsByTile: {} },
      ],
    };
    const pass = scoreE10Picks(key, [[1, 2, 3, 99], [10, 20, 30], [11, 22, 33]]);
    expect(pass).toMatchObject({ hits: 9, totalPlanted: 18, totalPicked: 10, pass: true });

    const tooManyPicks = scoreE10Picks(key, [
      [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
      [10, 20, 30, 1, 2, 3, 4, 5, 6, 7, 8],
      [11, 22, 33, 1, 2, 3, 4, 5, 6, 7, 8],
    ]);
    expect(tooManyPicks.hits).toBe(12);
    expect(tooManyPicks.totalPicked).toBe(33);
    expect(tooManyPicks.pass).toBe(false);
  });

  it('projects mark-corner patches from output-frame corners back into source space outside the product', () => {
    const w = 200, h = 200;
    const rgba = new Uint8Array(w * h * 4).fill(255);
    const cover = new Float32Array(w * h);
    const mask = new Uint8Array(w * h);
    for (let y = 70; y < 130; y += 1) {
      for (let x = 70; x < 130; x += 1) {
        cover[y * w + x] = 1;
        mask[y * w + x] = 255;
      }
    }
    const base = {
      key: 'synthetic/white/s2',
      scene: 'synthetic',
      backdrop: 'white',
      scale: 2,
      drawn: { w, h, d: rgba, truth: { cover, fg: new Float32Array(w * h * 3), light: new Float32Array(w * h).fill(1) } },
      draft: {
        candidate: {
          width: 100,
          height: 100,
          source: { width: w, height: h, rgba },
          mask,
          transform: {
            scale: 1,
            translateX: -50,
            translateY: -50,
            canvas: { width: 100, height: 100 },
            placedBox: { left: 20, top: 20, right: 80, bottom: 80 },
          },
          deferredRaster: { margin: 0.05, requiresSubject: true, maxMainPieces: 1 },
        },
      },
    } as unknown as PassingBaseCase;

    const mutated = plantDefectOnDraft(base, { kind: 'mark-corner', baseKey: base.key, corner: 0 });
    // Output corner (12..18, 12..18) maps under inverse transform (+50, +50) to source (62..68, 62..68).
    let paintedInExpectedCorner = 0;
    for (let y = 62; y < 66; y += 1) {
      for (let x = 62; x < 66; x += 1) {
        if (mutated.mask[y * w + x] === 255) paintedInExpectedCorner += 1;
      }
    }
    expect(paintedInExpectedCorner).toBeGreaterThan(0);
    // Source corner (12, 12) would be off-canvas in output space and must stay untouched.
    expect(mutated.mask[12 * w + 12]).toBe(0);
  });

  it('sizes offset-past-limit from the look subject-position tolerance plus 0.01 and skips when absent', async () => {
    const look = await buildLook({ width: 1000, height: 1000, margin: FRAMES.shop.margin, maxEnlargement: FRAMES.shop.enlarge });
    const makeBase = (overrideLook: RecipeLook): PassingBaseCase => ({
      key: 'synthetic/white/s3',
      scene: 'synthetic',
      backdrop: 'white',
      scale: 3,
      drawn: {
        w: 100,
        h: 100,
        d: new Uint8Array(100 * 100 * 4).fill(255),
        truth: { cover: new Float32Array(100 * 100), fg: new Float32Array(100 * 100 * 3), light: new Float32Array(100 * 100).fill(1) },
      },
      look: overrideLook,
      draft: {
        candidate: {
          width: 1000,
          height: 1000,
          source: { width: 100, height: 100, rgba: new Uint8Array(100 * 100 * 4).fill(255) },
          mask: new Uint8Array(100 * 100),
          transform: {
            scale: 1,
            translateX: 50,
            translateY: 50,
            canvas: { width: 1000, height: 1000 },
            placedBox: { left: 50, top: 50, right: 950, bottom: 950 },
            mode: 'centre',
          },
        },
      },
    } as unknown as PassingBaseCase);

    const plantedX = plantFrameConfirmOnDraft(makeBase(look), { kind: 'offset-past-limit', axis: 'x', sign: 1 });
    expect(plantedX.status).toBe('planted');
    if (plantedX.status === 'planted') {
      expect(plantedX.tolerance).toBeCloseTo(0.025, 8);
      expect(plantedX.delta).toBeCloseTo(0.035, 8);
      expect(plantedX.candidate.transform.translateX - 50).toBeCloseTo(35, 6);
      expect(plantedX.candidate.transform.placedBox.left - 50).toBeCloseTo(35, 6);
    }

    const customLook = withLookChecks(
      look,
      look.artifact.checks.map(c => c.metric === 'subject-position' ? { ...c, tolerance: 0.06 } : c),
    );
    const plantedCustomY = plantFrameConfirmOnDraft(makeBase(customLook), { kind: 'offset-past-limit', axis: 'y', sign: -1 });
    expect(plantedCustomY.status).toBe('planted');
    if (plantedCustomY.status === 'planted') {
      expect(plantedCustomY.tolerance).toBeCloseTo(0.06, 8);
      expect(plantedCustomY.delta).toBeCloseTo(0.07, 8);
      expect(plantedCustomY.candidate.transform.translateY - 50).toBeCloseTo(-70, 6);
    }

    const noPosLook = withLookChecks(
      look,
      look.artifact.checks.filter(c => c.metric !== 'subject-position'),
    );
    expect(plantFrameConfirmOnDraft(makeBase(noPosLook), { kind: 'offset-past-limit', axis: 'x', sign: 1 })).toEqual({ status: 'no-limit' });
  });

  it('scales scale-past-limit so rendered fill changes by subject-fill tolerance plus 0.01 within 0.002', async () => {
    const { passing } = await buildPassingBaseCases({ scenes: ['handle gap'], backdrops: ['white'], scales: [3] });
    expect(passing.length).toBe(1);
    const base = passing[0]!;

    const measureRenderedFill = (candidate: LocalMethodCandidate): number => {
      const cleanSource = candidate.deferredRaster?.cleanedRgba
        ? { ...candidate.source, rgba: candidate.deferredRaster.cleanedRgba }
        : candidate.source;
      const sweep = estimateStudioSweepField(localMethodWorkingSource(cleanSource));
      const rendered = frameSubjectOnBackground({
        ...cleanSource,
        subjectAlpha: candidate.mask,
        refractiveTrimap: false,
        background: candidate.background!,
        shadow: candidate.shadow === 'add' ? 'none' : candidate.shadow,
        sweep,
        toneLuts: null,
        targetSize: { width: candidate.width, height: candidate.height },
        transform: candidate.transform,
        filterStudioShadowStrokes: true,
        ...LOCAL_METHOD_PIXEL_OPTIONS,
      }, false);
      const bounds = alphaBoundingBox(rendered.alpha, rendered, 0.12);
      expect(bounds).not.toBeNull();
      return Math.max(bounds!.width / rendered.width, bounds!.height / rendered.height);
    };

    const baseFill = measureRenderedFill(base.draft.candidate);
    expect(Math.abs(measureCandidateFill(base.draft.candidate) - baseFill)).toBeLessThan(0.002);

    for (const sign of [1, -1] as const) {
      const planted = plantFrameConfirmOnDraft(base, { kind: 'scale-past-limit', sign });
      expect(planted.status).toBe('planted');
      if (planted.status === 'planted') {
        const renderedFill = measureRenderedFill(planted.candidate);
        expect(Math.abs((renderedFill - baseFill) - sign * 0.05)).toBeLessThan(0.002);
      }
    }

    const tighterLook = withLookChecks(
      base.look,
      base.look.artifact.checks.map(c => c.metric === 'subject-fill' ? { ...c, tolerance: 0.02 } : c),
    );
    const plantedTighter = plantFrameConfirmOnDraft({ ...base, look: tighterLook }, { kind: 'scale-past-limit', sign: -1 });
    expect(plantedTighter.status).toBe('planted');
    if (plantedTighter.status === 'planted') {
      const renderedFill = measureRenderedFill(plantedTighter.candidate);
      expect(Math.abs((renderedFill - baseFill) - (-0.03))).toBeLessThan(0.002);
    }

    const clippedBase: PassingBaseCase = {
      ...base,
      draft: {
        ...base.draft,
        candidate: {
          ...base.draft.candidate,
          transform: {
            ...base.draft.candidate.transform,
            placedBox: { left: 2, top: 2, right: 998, bottom: 998 },
          },
        },
      },
    };
    expect(plantFrameConfirmOnDraft(clippedBase, { kind: 'scale-past-limit', sign: 1 }).status).toBe('clipped-frame');
  }, 15000);

  it('keeps kind 9 planted parameters and count byte-for-byte identical for the same seed', async () => {
    const passingKeys = Array.from({ length: 12 }, (_, i) => `scene-${i}/white/s3`);
    const paleKeys = passingKeys.slice(0, 4);
    const handleGapKeys = passingKeys.slice(0, 2);

    // Baseline PRNG draw sequence for E2 kinds 1..10 prior to adding --frame-confirm.
    const baselineRand = mulberry32(PLANTED_DEFECTS_SEED);
    const toneAxes = ['L+', 'L-', 'a+', 'a-', 'b+', 'b-'] as const;
    const expectedKind9: PlantedTrialParams[] = [];
    for (const meta of DEFECT_KINDS) {
      const pool = meta.id === 'pale-part-erased' ? paleKeys : meta.id === 'gap-filled' ? handleGapKeys : passingKeys;
      for (let t = 0; t < 50; t += 1) {
        const baseKey = pool[Math.floor(baselineRand() * pool.length)]!;
        const trial: PlantedTrialParams = {
          kind: meta.id,
          baseKey,
          ...(meta.id === 'mark-corner' ? { corner: Math.floor(baselineRand() * 4) } : {}),
          ...(meta.id === 'hairline-under' ? { hairlineGap: 3 + Math.floor(baselineRand() * 4) } : {}),
          ...(meta.id === 'part-cut-off' ? { side: baselineRand() < 0.5 ? 'left' : 'right' } : {}),
          ...(meta.id === 'tone-shift-de5' ? { toneAxis: toneAxes[Math.floor(baselineRand() * toneAxes.length)]! } : {}),
          ...(meta.id === 'transform-3pct'
            ? {
                transformMode: t < 25 ? (baselineRand() < 0.5 ? 'offset-x' : 'offset-y') : 'scale',
                transformSign: baselineRand() < 0.5 ? 1 : -1,
              }
            : {}),
          ...(meta.id === 'patch-replaced-5pct' ? { patchJitterX: baselineRand() * 2 - 1, patchJitterY: baselineRand() * 2 - 1 } : {}),
        };
        if (meta.id === 'transform-3pct') expectedKind9.push(trial);
      }
    }

    const planned = planPlantedDefectsTrials({ passingKeys, paleKeys, handleGapKeys, trialsPerKind: 50, seed: PLANTED_DEFECTS_SEED });
    expect(planned['transform-3pct']).toHaveLength(50);
    expect(JSON.stringify(planned['transform-3pct'])).toBe(JSON.stringify(expectedKind9));
    expect(planned['transform-3pct'].filter(p => p.transformMode === 'scale')).toHaveLength(25);
    expect(planned['transform-3pct'].filter(p => p.transformMode !== 'scale')).toHaveLength(25);

    const look = await buildLook({ width: 1000, height: 1000, margin: FRAMES.shop.margin, maxEnlargement: FRAMES.shop.enlarge });
    const alteredLook = withLookChecks(
      look,
      look.artifact.checks.map(c =>
        c.metric === 'subject-position' ? { ...c, tolerance: 0.08 } : c.metric === 'subject-fill' ? { ...c, tolerance: 0.09 } : c),
    );
    const base = {
      key: 'synthetic/white/s3',
      scene: 'synthetic',
      backdrop: 'white',
      scale: 3,
      drawn: {
        w: 100,
        h: 100,
        d: new Uint8Array(100 * 100 * 4).fill(255),
        truth: { cover: new Float32Array(100 * 100), fg: new Float32Array(100 * 100 * 3), light: new Float32Array(100 * 100).fill(1) },
      },
      look: alteredLook,
      draft: {
        candidate: {
          width: 1000,
          height: 1000,
          source: { width: 100, height: 100, rgba: new Uint8Array(100 * 100 * 4).fill(255) },
          mask: new Uint8Array(100 * 100),
          transform: {
            scale: 1,
            translateX: 50,
            translateY: 50,
            canvas: { width: 1000, height: 1000 },
            placedBox: { left: 50, top: 50, right: 950, bottom: 950 },
            mode: 'centre',
          },
        },
      },
    } as unknown as PassingBaseCase;
    const shifted = plantDefectOnDraft(base, { kind: 'transform-3pct', baseKey: base.key, transformMode: 'offset-x', transformSign: 1 });
    expect(shifted.transform.translateX - 50).toBeCloseTo(30, 6);
    const scaled = plantDefectOnDraft(base, { kind: 'transform-3pct', baseKey: base.key, transformMode: 'scale', transformSign: 1 });
    expect(scaled.transform.scale).toBeCloseTo(1.03, 6);
  });

  it('prints exactly one formatted line and nothing else on stdout in --frame-confirm mode', async () => {
    const { passing } = await buildPassingBaseCases({ scenes: ['handle gap'], backdrops: ['white'], scales: [3] });
    expect(passing.length).toBe(1);

    const lines: string[] = [];
    const logSpy = vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
      lines.push(args.map(String).join(' '));
    });
    const writeSpy = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    try {
      await runCli(['--frame-confirm'], { passing });
    } finally {
      logSpy.mockRestore();
      writeSpy.mockRestore();
    }

    expect(writeSpy).not.toHaveBeenCalled();
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(
      /^frameConfirm offsetCaught \d+\/50 scaleCaught \d+\/50 offsetBy [a-z0-9_+:-]+=\d+(?:,[a-z0-9_+:-]+=\d+)* scaleBy [a-z0-9_+:-]+=\d+(?:,[a-z0-9_+:-]+=\d+)* noLimit 0$/,
    );

    const base = passing[0]!;
    const strippedLook = withLookChecks(
      base.look,
      base.look.artifact.checks.filter(c => c.metric !== 'subject-position' && c.metric !== 'subject-fill'),
    );
    const noLimitRun = await runFrameConfirmExperiment({ passing: [{ ...base, look: strippedLook }] });
    expect(noLimitRun.noLimit).toBe(100);
    expect(noLimitRun.offsetPlanted).toBe(0);
    expect(noLimitRun.scalePlanted).toBe(0);
    expect(noLimitRun.pass).toBe(false);
  // 100 full planted renders and judgements: about 30 s on a busy machine or a CI runner.
  }, 120_000);
});
