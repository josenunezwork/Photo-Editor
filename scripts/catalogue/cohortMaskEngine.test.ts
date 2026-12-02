import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { expect, it, vi } from 'vitest';
import type { Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import { MIN_SHARED_OVERLAY_PHOTOS } from '@/lib/marketplace/sharedOverlay';
import * as rails from '@/lib/automation/generalImage/sources/railExtrusion';
import * as candidates from '@/lib/automation/generalImage/sources/compete';
import type { GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { writePngRgba } from '../engine-eval/imageIo';
import { resolveIsolatedPython } from '../gate/pythonRuntime.mjs';
import { outsideWrites } from '../engine-eval/removalMaskAtlas';
import { groundCatalogueRemoval, runCatalogueRemoval } from './cohortMaskEngine';
import { cohortMaskPython } from './cohortMaskIO';

const exec = promisify(execFile);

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
    expect(hardware).toMatchObject({ admitted: false, duplicatedCount: 1 });
    expect(verified.result).toBeUndefined();
    expect(verified.stats.hardChecks).toBe(false);
    expect(verified.stats.refusal).toBe('The finished fill did not pass the hardware inventory check.');
    console.info('Cohort hardware check (rejected)', { reached: verified.stats.shopReady?.native.reached, ...hardware });

    // Admitted case: clean fill matching the true unprinted panel passes hardware inventory and preserves outside bytes.
    const cleanPanel: Raster = { width, height, data: new Uint8Array(mask.length * 4) };
    const cleanMask = new Uint8Array(mask.length);
    const cleanProtected = new Uint8Array(mask.length);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = y * width + x;
        const mark = x >= 220 && x < 268 && y >= 150 && y < 180;
        const guard = x >= 220 && x < 224 && y >= 150 && y < 156;
        cleanMask[i] = mark ? 255 : 0;
        cleanProtected[i] = guard ? 255 : 0;
        cleanPanel.data.set(mark && !guard ? [209, 74, 54, 255] : [160, 158, 154, 255], i * 4);
      }
    }
    const cleanItem = { id: 'v2-catalogue-mask-0001', group: 'cohort-text', seedBox: [220, 150, 268, 180],
      grounding: 'mark-stroke', erodedSam: false } as const;
    const cleanPath = join(directory, 'clean-source.png');
    await writePngRgba(cleanPath, cleanPanel);
    const cleanGround = await groundCatalogueRemoval(cleanItem, directory, cleanPath);
    const cleanSupport = { mask: cleanMask, protectedPixels: cleanProtected, ink: support.ink };
    const cleanLimit = cleanMask.map((value, i) => cleanProtected[i] ? 0 : value);
    const admitted = await runCatalogueRemoval(cleanItem, directory, worker, cleanGround, cleanSupport, undefined,
      { ...ghostOptions, verifyCohortFill: true, shopReadyReview: cleanSupport });
    expect(admitted.stats.cohortFinish?.native.entered).toBe(1);
    expect(admitted.stats.shopReady?.preview.final.gates.hardwareAndLabels).toBe(true);
    expect(admitted.stats.shopReady?.native.final.gates.hardwareAndLabels).toBe(true);
    expect(admitted.stats.shopReady?.native.final.evidence?.hardware.admitted).toBe(true);
    expect(admitted.stats.hardChecks).toBe(true);
    expect(admitted.result).toBeDefined();
    expect(outsideWrites(cleanPanel, admitted.result!, cleanLimit)).toBe(0);
    console.info('Cohort hardware check (admitted)', { reached: admitted.stats.shopReady?.native.reached,
      ...admitted.stats.shopReady?.native.final.evidence?.hardware });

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

it('enforces the six-scene cohort minimum by rejecting 5 distinct scenes and admitting 6', async () => {
  expect(MIN_SHARED_OVERLAY_PHOTOS).toBe(6);
  await mkdir('.tmp', { recursive: true });
  const directory = await mkdtemp(join('.tmp', 'catalogue-scenes-test-'));
  try {
    const helper = fileURLToPath(new URL('./cohortTextTests.py', import.meta.url));
    await exec(resolveIsolatedPython(), ['-B', helper, '--prepare', directory]);
    const input = join(directory, 'input');
    const allRows = JSON.parse(await readFile(join(directory, 'census.json'), 'utf8')) as Array<{
      sourceName: string; marks: Record<string, unknown>;
    }>;
    const marked = allRows.filter(row => Object.keys(row.marks).length > 0);
    expect(marked).toHaveLength(6);

    const census5 = join(directory, 'census-5.json');
    const census6 = join(directory, 'census.json');
    const dropSixth = marked[5]!.sourceName;
    await writeFile(census5, JSON.stringify(allRows.map(row => row.sourceName === dropSixth ? { ...row, marks: {} } : row)) + '\n');

    const out5 = join(directory, 'out-5');
    await cohortMaskPython([
      'prepare', '--input', input, '--out', out5, '--census', census5,
      '--artworks', 'example-text', '--minimum-scenes', String(MIN_SHARED_OVERLAY_PHOTOS),
    ]);
    const plan5 = JSON.parse(await readFile(join(out5, 'mask-plan.json'), 'utf8')) as {
      cohorts: Record<string, unknown>;
      rows: Array<{ cohort?: string; reason: string | null }>;
    };
    expect(Object.keys(plan5.cohorts)).toHaveLength(0);
    expect(plan5.rows.filter(row => row.cohort && !row.reason)).toHaveLength(0);

    const out6 = join(directory, 'out-6');
    await cohortMaskPython([
      'prepare', '--input', input, '--out', out6, '--census', census6,
      '--artworks', 'example-text', '--minimum-scenes', String(MIN_SHARED_OVERLAY_PHOTOS),
    ]);
    const plan6 = JSON.parse(await readFile(join(out6, 'mask-plan.json'), 'utf8')) as {
      cohorts: Record<string, unknown>;
      rows: Array<{ cohort?: string; reason: string | null }>;
    };
    expect(Object.keys(plan6.cohorts)).toHaveLength(1);
    expect(plan6.rows.filter(row => row.cohort && !row.reason)).toHaveLength(6);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}, 60_000);
