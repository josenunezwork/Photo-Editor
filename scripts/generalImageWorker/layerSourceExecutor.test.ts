import { describe, expect, it, vi } from 'vitest';
import { encodeGeneralImagePixels, decodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageExperimentRequest } from '@/lib/automation/generalImage/types';
import { executeWorkerLayerSource } from './layerSourceExecutor';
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

it('runs measured edge cleanup after harmonizing the subject and adding floor contact', async () => {
  const { request, runner, experiment, alpha } = fixture(48, 48, (x, y) => x >= 12 && x < 36 && y >= 6 && y < 36);
  const floor = Uint8Array.from(alpha, (_, index) => index >= 36 * 48 ? 255 : 0);
  const result = await executeWorkerLayerSource({
    version: GENERAL_IMAGE_PROTOCOL, taskId: 'test-composite', kind: 'ground-composite', crop: request.crop,
    subjectAlpha8Base64: request.alpha8Base64, floorAlpha8Base64: Buffer.from(floor).toString('base64'),
    harmonize: 0.4, contact: 0.5,
  }, runner, new AbortController().signal);
  expect(result.kind).toBe('pixels');
  expect(experiment).toHaveBeenCalledTimes(1);
  const program = experiment.mock.calls[0]![0].program;
  expect(program).toContain('defringe_subject_edges(merged["pixels"], subject');
  expect(program).toContain('edit_mask=subject');
  expect(program).toContain('attached_mask=floor');
  expect(program).toContain('haloEnergyAfter');
});
