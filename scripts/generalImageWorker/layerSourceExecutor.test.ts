import { describe, expect, it, vi } from 'vitest';
import { encodeGeneralImagePixels, decodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_LIMITS, GENERAL_IMAGE_PROTOCOL, type GeneralImageExperimentRequest } from '@/lib/automation/generalImage/types';
import { executeWorkerLayerSource } from './layerSourceExecutor';
import { prepareGeneralImageProgram } from './pythonPreludes';
import { GENERAL_IMAGE_INPAINT_HELPER_REVISION, GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION, qualifiedGeneralImagePythonTools } from './pythonToolContext';
import type { GeneralImageComputeRunner } from './service';

function fixture(width: number, height: number, mask: (x: number, y: number) => boolean) {
  const pixels = new Uint8Array(width * height * 4).fill(255);
  const alpha = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (mask(x, y)) alpha[y * width + x] = 255;
    }
  }
  const request = {
    version: GENERAL_IMAGE_PROTOCOL, taskId: 'test-lama', kind: 'lama',
    crop: encodeGeneralImagePixels(width, height, pixels)!,
    alpha8Base64: Buffer.from(alpha).toString('base64'),
  } as const;
  const experiment = vi.fn<GeneralImageComputeRunner['experiment']>(async (req: GeneralImageExperimentRequest) => {
    const source = req.assets.find(a => a.role === 'source')!;
    const matte = decodeGeneralImagePixels(req.assets.find(a => a.role === 'mask')!)!;
    const out = decodeGeneralImagePixels(source)!;
    const activeX = matte.filter((value, i) => i % 4 === 3 && value > 0).length;
    if (source.width > 512 || source.height > 512) {
      return { kind: 'refused', diagnostic: { stage: 'execute', code: 'program-error', exceptionClass: 'ValueError', programLine: 1 } };
    }
    // The host owns the exact write boundary even if a solver modifies extra pixels.
    out.fill(25);
    return { kind: 'candidate', pixels: encodeGeneralImagePixels(source.width, source.height, out)!,
      report: { summary: 'Reconstructed the region.', measurements: { inpaintPixels: activeX } } };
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
  return { request, runner, experiment, pixels, alpha };
}

describe('worker LaMa tiling', () => {
  it('fills a wide connected mark in native-size windows and locks exterior and alpha', async () => {
    const { request, runner, experiment, pixels, alpha } = fixture(720, 180, (x, y) => x >= 50 && x < 670 && y >= 40 && y < 150);
    const result = await executeWorkerLayerSource(request, runner, new AbortController().signal);
    expect(result.kind).toBe('pixels');
    expect(experiment).toHaveBeenCalledTimes(2);
    if (result.kind !== 'pixels') throw new Error(result.reason);
    const output = decodeGeneralImagePixels(result.pixels)!;
    const expected = pixels.map((value, offset) => alpha[Math.floor(offset / 4)] && offset % 4 !== 3 ? 25 : value);
    expect(Buffer.from(output)).toEqual(Buffer.from(expected));
  });

  it('refuses a completely masked image before starting Python', async () => {
    const { request, runner, experiment } = fixture(128, 128, () => true);
    const result = await executeWorkerLayerSource(request, runner, new AbortController().signal);
    expect(result).toMatchObject({ kind: 'refused', reason: expect.stringContaining('visible unmasked context') });
    expect(experiment).not.toHaveBeenCalled();
  });
});

it('fits both removal programs and their helpers within the worker program limit', async () => {
  const { request, runner, experiment } = fixture(64, 64, (x, y) => x >= 15 && x < 35 && y >= 15 && y < 35);
  const signal = new AbortController().signal;
  const { crop, ...base } = request;
  for (const enabled of [true, false]) {
    await executeWorkerLayerSource({ ...base, crop, kind: 'remove-mark',
      inpaintQualified: enabled, ventGuard: enabled }, runner, signal);
    await executeWorkerLayerSource({ ...base, kind: 'donor', fullPhoto: crop,
      roi: { x: 0, y: 0, width: crop.width, height: crop.height }, requireVerified: enabled }, runner, signal);
  }
  expect(experiment).toHaveBeenCalledTimes(4);
  for (const [{ program }] of experiment.mock.calls) {
    const packed = prepareGeneralImageProgram(program);
    expect(packed).not.toBeNull();
    expect(packed!.program.length).toBeLessThanOrEqual(GENERAL_IMAGE_LIMITS.maxProgramCharacters);
  }
});
