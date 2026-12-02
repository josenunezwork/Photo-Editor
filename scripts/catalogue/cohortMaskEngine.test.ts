import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import type { Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import * as rails from '@/lib/automation/generalImage/sources/railExtrusion';
import * as candidates from '@/lib/automation/generalImage/sources/compete';
import type { GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { writePngRgba } from '../engine-eval/imageIo';
import { outsideWrites } from '../engine-eval/removalMaskAtlas';
import { groundCatalogueRemoval, runCatalogueRemoval } from './cohortMaskEngine';

it('refines the same cohort-mask winner without a second worker pass', async () => {
  const width = 421, height = 337;
  const mask = new Uint8Array(width * height);
  const protectedPixels = new Uint8Array(mask.length);
  const source: Raster = { width, height, data: new Uint8Array(mask.length * 4) };
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const v = y - 68 - 0.013 * (x - 75);
      const tone = Math.round(104 + 106 * Math.exp(-((v + 5) ** 2) / 6)
        - 66 * Math.exp(-((v - 1) ** 2) / 8) + 45 * Math.exp(-((v - 8) ** 2) / 5));
      const i = y * width + x;
      const mark = (x >= 45 && x < 106 && y >= 53 && y < 84) || (x >= 348 && x < 383 && y >= 284 && y < 310);
      const productPrint = mark && y >= 80 && x >= 73 && x < 77;
      mask[i] = mark ? 255 : 0;
      protectedPixels[i] = productPrint ? 255 : 0;
      source.data.set(mark ? [219, 30, 80, 255] : [tone + 5, tone, tone - 7, 255], i * 4);
    }
  }
  const item = { id: 'v2-catalogue-mask-0000', group: 'cohort-text', seedBox: [45, 53, 383, 310],
    grounding: 'mark-stroke', erodedSam: false } as const;
  const unavailable = async (): Promise<never> => { throw new Error('This replay cannot contact a provider.'); };
  const worker: GeneralImageWorkerPort = {
    runLayerSource: async request => ({ kind: 'refused', sourceKind: request.kind, reason: 'No local reply for the planted mark.' }),
    status: unavailable, propose: unavailable, experiment: unavailable, imageEdit: unavailable, cancel: unavailable,
  };
  await mkdir('.tmp', { recursive: true });
  const directory = await mkdtemp(join('.tmp', 'catalogue-rail-test-'));
  const fit = vi.spyOn(rails, 'fitRailCrossing');
  try {
    const path = join(directory, 'source.png');
    await writePngRgba(path, source);
    const ground = await groundCatalogueRemoval(item, directory, path);
    const support = { mask, protectedPixels, ink: { rgb: [209, 74, 54] as const, opacity: 0.69 } };
    const control = await runCatalogueRemoval(item, directory, worker, ground, support);
    expect(fit).not.toHaveBeenCalled();
    expect(control.stats).not.toHaveProperty('toneHarmonisation');
    const treatment = await runCatalogueRemoval(item, directory, worker, ground, support, undefined, { railExtrusion: true });
    expect(treatment.stats.ghostSuppression).toBeUndefined();
    expect(fit.mock.calls.length).toBeGreaterThan(0);
    expect(treatment.stats).toMatchObject({ substitutions: 1, route: control.stats.route,
      previewOutsideWrites: 0, nativeOutsideWrites: 0, workerCalls: control.stats.workerCalls,
      railExtrusion: { fitCalls: fit.mock.calls.length, controlPassed: true, controlRoute: control.stats.route } });
    expect(treatment.stats.railExtrusion?.crossingsExtruded).toBeGreaterThan(0);
    expect(treatment.stats.railExtrusion?.nativeChanged).toBeGreaterThan(0);
    expect(treatment.reference?.data).toEqual(control.result?.data);
    const limit = mask.map((value, i) => protectedPixels[i] ? 0 : value);
    expect(outsideWrites(source, treatment.result!, limit)).toBe(0);

    const ghostOptions = { railExtrusion: true, ghostSuppression: true };
    const withGhost = await runCatalogueRemoval(item, directory, worker, ground, support, undefined, ghostOptions);
    expect(withGhost.stats).toMatchObject({ workerCalls: treatment.stats.workerCalls,
      ghostSuppression: { preview: { entered: 1 }, native: { entered: 1 } } });
    expect(outsideWrites(treatment.result!, withGhost.result!, limit)).toBe(0);

    const combined = await runCatalogueRemoval(item, directory, worker, ground, support, undefined,
      { ...ghostOptions, toneHarmonisation: true });
    expect(combined.stats).toMatchObject({ workerCalls: withGhost.stats.workerCalls,
      ghostSuppression: { preview: { entered: 1 }, native: { entered: 1 } },
      toneHarmonisation: { preview: { status: expect.any(String) }, native: { status: expect.any(String) } } });
    expect(combined.reference?.data).toEqual(control.result!.data);
    expect(outsideWrites(withGhost.result!, combined.result!, limit)).toBe(0);
    const reviewed = await runCatalogueRemoval(item, directory, worker, ground, support, undefined, {
      ...ghostOptions, toneHarmonisation: true, shopReadyReview: support,
    });
    expect(reviewed.stats.shopReady).toMatchObject({
      preview: { reached: 1, final: { outsideWrites: 0, alphaChanges: 0 } },
      native: { reached: 1, final: { outsideWrites: 0, alphaChanges: 0 } },
    });
    expect(reviewed.reference?.data).toEqual(control.result!.data);

    const verified = await runCatalogueRemoval(item, directory, worker, ground, support, undefined,
      { ...ghostOptions, verifyCohortFill: true, shopReadyReview: support });
    expect(verified.stats.workerCalls).toEqual(control.stats.workerCalls);
    expect(verified.stats.cohortFinish?.native.entered).toBe(1);
    expect(verified.stats.shopReady?.native.reached).toBe(1);
    const hardware = verified.stats.shopReady?.native.final.evidence?.hardware;
    expect(hardware).toBeDefined();
    if (hardware?.admitted && verified.stats.shopReady?.preview.final.gates.hardwareAndLabels) {
      expect(outsideWrites(source, verified.result!, limit)).toBe(0);
    } else {
      expect(verified.result).toBeUndefined();
      expect(verified.stats.hardChecks).toBe(false);
    }
    console.info('Cohort hardware check', { reached: verified.stats.shopReady?.native.reached, ...hardware });

    const toneOptions = { railExtrusion: false, toneHarmonisation: true };
    const cleanFill = await runCatalogueRemoval(item, directory, worker, ground, support, undefined, toneOptions);
    expect(cleanFill.stats).toMatchObject({ toneHarmonisation: { native: { status: 'already-smooth', iterations: 0 } } });
    expect(cleanFill.result?.data).toEqual(control.result?.data);

    const biased = new Uint8Array(control.result!.data);
    for (let p = 0; p < limit.length; p++) {
      if (!limit[p]) continue;
      for (let c = 0; c < 3; c++) biased[4 * p + c] = Math.min(255, biased[4 * p + c]! + 9);
    }
    // Keep the real competition and inject a tone mismatch into its winning fill.
    const runCompetition = candidates.runLayerCompetition;
    const inject = vi.spyOn(candidates, 'runLayerCompetition').mockImplementationOnce(async args => {
      const result = await runCompetition(args);
      if (!result) return result;
      const winner = { ...result.winner, raster: { ...result.winner.raster, data: biased } };
      return { ...result, winner, candidates: result.candidates.map(candidate => candidate === result.winner ? winner : candidate) };
    });
    try {
      const harmonised = await runCatalogueRemoval(item, directory, worker, ground, support, undefined, toneOptions);
      expect(inject).toHaveBeenCalledOnce();
      expect(harmonised.stats).toMatchObject({ workerCalls: control.stats.workerCalls,
        toneHarmonisation: { preview: { status: 'applied' }, native: { status: 'applied' } } });
      expect(harmonised.reference?.data).toEqual(biased);
      expect(outsideWrites(source, harmonised.result!, limit)).toBe(0);
      expect(harmonised.stats.toneHarmonisation!.native.changed).toBeGreaterThan(0);
    } finally {
      inject.mockRestore();
    }
  } finally {
    fit.mockRestore();
    await rm(directory, { recursive: true, force: true });
  }
}, 90_000);
