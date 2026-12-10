import { describe, expect, it, vi } from 'vitest';
import { parseGeneralImageLayerSourceResult } from '@/lib/automation/generalImage/layerSourceProtocol';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { liftShadedChannel } from '@/lib/automation/generalImage/shadowRatioLift';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageExperimentRequest } from '@/lib/automation/generalImage/types';
import { executeWorkerLayerSource, growThinRemovalMatte } from './layerSourceExecutor';
import { GENERAL_IMAGE_INPAINT_HELPER_REVISION, GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION, qualifiedGeneralImagePythonTools } from './pythonToolContext';
import type { GeneralImageComputeRunner } from './service';

// "main" below is the executor with the lift refused, which is the path every refused or absent lift takes.
const lift = vi.hoisted(() => ({ disabled: false, refusals: [] as string[] }));
vi.mock('@/lib/automation/generalImage/shadowRatioLift', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/automation/generalImage/shadowRatioLift')>();
  return {
    ...actual,
    liftAttachedShadow: (...args: Parameters<typeof actual.liftAttachedShadow>) => {
      if (lift.disabled) return { refused: 'disabled-for-main' };
      const result = actual.liftAttachedShadow(...args);
      if ('refused' in result) lift.refusals.push(result.refused);
      return result;
    },
  };
});

const width = 160, height = 120;
const hash = (x: number, y: number, c: number) => {
  let h = (x * 374761393 + y * 668265263 + c * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};
const surface = (x: number, y: number, c: number) => 90 + Math.floor(hash(x, y, c) * 81);
const isCable = (x: number, y: number) => y >= 50 && y <= 54 && x >= 20 && x <= 139;
const isShadow = (x: number, y: number) => y >= 55 && y <= 64 && x >= 20 && x <= 139;

/** The textured surface with the cable drawn dark and the band below it changed by `band` per channel. */
function scene(band: (value: number, c: number) => number) {
  const rgba = new Uint8Array(width * height * 4);
  const clean = new Uint8Array(width * height * 4);
  const alpha = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      for (let c = 0; c < 3; c++) {
        const v = surface(x, y, c);
        clean[i * 4 + c] = v;
        rgba[i * 4 + c] = isCable(x, y) ? 20 : isShadow(x, y) ? Math.round(band(v, c)) : v;
      }
      rgba[i * 4 + 3] = clean[i * 4 + 3] = 255;
      if (isCable(x, y)) alpha[i] = 255;
    }
  }
  return { rgba, clean, alpha };
}

function runnerFilling25() {
  const masks: Uint8Array[] = [];
  const experiment = vi.fn<GeneralImageComputeRunner['experiment']>(async (req: GeneralImageExperimentRequest) => {
    const source = req.assets.find(a => a.role === 'source')!;
    const matte = decodeGeneralImagePixels(req.assets.find(a => a.role === 'mask')!)!;
    masks.push(Uint8Array.from({ length: source.width * source.height }, (_, i) => matte[i * 4 + 3]!));
    const out = decodeGeneralImagePixels(source)!;
    out.fill(25);
    return { kind: 'candidate', pixels: encodeGeneralImagePixels(source.width, source.height, out)!,
      report: { summary: 'Reconstructed the region.', measurements: {} } };
  });
  const runner: GeneralImageComputeRunner = {
    qualifiedPythonTools: () => qualifiedGeneralImagePythonTools({
      imageId: `sha256:${'a'.repeat(64)}`, revision: GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION,
      inpaintRegion: GENERAL_IMAGE_INPAINT_HELPER_REVISION,
    }),
    experiment,
    available: async () => true,
    cancel: async () => {},
  };
  return { runner, masks };
}

async function solve(rgba: Uint8Array, alpha: Uint8Array, disabled: boolean) {
  lift.disabled = disabled;
  lift.refusals.length = 0;
  const { runner, masks } = runnerFilling25();
  const result = await executeWorkerLayerSource({
    version: GENERAL_IMAGE_PROTOCOL, taskId: 'test-shadow-lift', kind: 'lama',
    crop: encodeGeneralImagePixels(width, height, rgba)!, alpha8Base64: Buffer.from(alpha).toString('base64'),
  }, runner, new AbortController().signal);
  lift.disabled = false;
  if (result.kind !== 'pixels') throw new Error(result.reason);
  return { result, masks, output: decodeGeneralImagePixels(result.pixels)!, refusals: [...lift.refusals] };
}

function errorStats(output: Uint8Array, clean: Uint8Array, at: (x: number, y: number) => boolean) {
  const errors: number[] = [];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!at(x, y)) continue;
      for (let c = 0; c < 3; c++) errors.push(Math.abs(output[(y * width + x) * 4 + c]! - clean[(y * width + x) * 4 + c]!));
    }
  }
  errors.sort((a, b) => a - b);
  return { mean: errors.reduce((s, v) => s + v, 0) / errors.length, p95: errors[Math.floor(0.95 * (errors.length - 1))]! };
}

const outsideGrown = (x: number, y: number) => y >= 59 && y <= 64 && x >= 20 && x <= 139;
const interior = (x: number, y: number) => y >= 60 && y <= 63 && x >= 24 && x <= 135;

describe('thin-matte attached shadow lift', () => {
  it('(a) keeps the shadowed surface out of the LaMa hole and lifts it close to the clean texture', async () => {
    const { rgba, clean, alpha } = scene(v => v * 0.6);
    const main = await solve(rgba, alpha, true);
    const branch = await solve(rgba, alpha, false);
    const masked = (masks: Uint8Array[]) => {
      let n = 0;
      for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (outsideGrown(x, y) && masks.some(m => m[y * width + x])) n++;
      return n;
    };
    const mainStats = errorStats(main.output, clean, outsideGrown);
    const branchInterior = errorStats(branch.output, clean, interior);
    const thin = growThinRemovalMatte(rgba, alpha, width, height)!;
    const liftedAt = (x: number, y: number) => Boolean(thin.shadow?.[y * width + x]);
    const branchLifted = errorStats(branch.output, clean, liftedAt);
    console.info(`shadow-lift main masked=${masked(main.masks)} mainErr=${mainStats.mean.toFixed(1)} branch masked=${masked(branch.masks)}`
      + ` interiorMean=${branchInterior.mean.toFixed(2)} interiorP95=${branchInterior.p95} liftedMean=${branchLifted.mean.toFixed(2)}`
      + ` lifted=${String(branch.result.measurements?.thinMatteShadowLifted)}`);
    expect(masked(main.masks)).toBe(6 * 120);
    expect(main.output[(62 * width + 60) * 4]).toBe(25);
    expect(masked(branch.masks)).toBe(0);
    expect(branchInterior.mean).toBeLessThanOrEqual(5);
    expect(branchInterior.p95).toBeLessThanOrEqual(12);
    expect(branchLifted.mean).toBeLessThanOrEqual(8);
    expect(branch.result.measurements?.thinMatteShadowLifted).toBe(thin.shadowPixels);
    expect(main.result.measurements).not.toHaveProperty('thinMatteShadowLifted');
  });

  it('(b, g) leaves grown coverage and shadow pixel count unchanged and round-trips through the client parser', async () => {
    const { rgba, alpha } = scene(v => v * 0.6);
    const thin = growThinRemovalMatte(rgba, alpha, width, height)!;
    const expected = Buffer.from(Uint8Array.from(thin.alpha, (value, i) => (value && !alpha[i] ? 255 : 0))).toString('base64');
    const main = await solve(rgba, alpha, true);
    const branch = await solve(rgba, alpha, false);
    for (const { result } of [main, branch]) {
      expect(result.grownCoverage8Base64).toBe(expected);
      expect(result.measurements?.thinMatteShadowPixels).toBe(thin.shadowPixels);
      expect(parseGeneralImageLayerSourceResult(JSON.parse(JSON.stringify(result)))).toEqual(result);
    }
  });

  it.each([
    ['(c) coloured stain', 'chroma', (v: number, c: number) => v * [0.45, 0.85, 0.85][c]!],
    ['(d) flat painted stripe', 'texture', () => 40],
    ['(e) near-black shadow', 'mean-shade', (v: number) => v * 0.15],
  ] as const)('%s is refused and the result equals main', async (_name, reason, band) => {
    const { rgba, alpha } = scene(band);
    expect(growThinRemovalMatte(rgba, alpha, width, height)!.shadowPixels).toBeGreaterThan(0);
    const main = await solve(rgba, alpha, true);
    const branch = await solve(rgba, alpha, false);
    console.info(`shadow-lift refusal ${reason}: ${branch.refusals.join(',')}`);
    expect(branch.refusals).toEqual([reason]);
    expect(branch.result).toEqual(main.result);
  });

  it('(f) a non-thin matte is untouched', async () => {
    const { rgba } = scene(v => v * 0.6);
    const alpha = new Uint8Array(width * height);
    for (let y = 30; y < 90; y++) for (let x = 40; x < 120; x++) alpha[y * width + x] = 255;
    const main = await solve(rgba, alpha, true);
    const branch = await solve(rgba, alpha, false);
    expect(branch.result.measurements).not.toHaveProperty('thinMatteShadowLifted');
    expect(branch.result).toEqual(main.result);
  });

  it('(h) the per-pixel lift matches the catalogue inverse composite with a black shadow', () => {
    // Restated from the shadow-correction loop in scripts/catalogue/cohortGhostSuppression.ts ("const inv = 1 / Math.max(0.25, 1 - aSh)") with shadowRgb = [0, 0, 0].
    const catalogue = (draft: number, aSh: number) => {
      const inv = 1 / Math.max(0.25, 1 - aSh);
      return Math.round(Math.max(0, Math.min(255, (draft - aSh * 0) * inv)));
    };
    let checked = 0;
    for (let v = 0; v <= 255; v++) {
      for (let step = 0; step <= 80; step++) {
        const a = step / 100;
        expect(liftShadedChannel(v, 1 - a)).toBe(catalogue(v, Math.min(0.75, a)));
        checked++;
      }
    }
    expect(checked).toBe(256 * 81);
  });
});
