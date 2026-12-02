import { execFileSync } from 'node:child_process';
import { describe, expect, it, vi } from 'vitest';
import { encodeGeneralImagePixels, decodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageExperimentOutcome, type GeneralImageExperimentRequest } from '@/lib/automation/generalImage/types';
import { encodeLinear, SRGB8_TO_LINEAR } from '@/lib/marketplace/color';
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

it('runs measured edge cleanup after harmonizing the subject and adding floor contact', async () => {
  const { request, runner, experiment, alpha } = fixture(48, 48, (x, y) => x >= 12 && x < 36 && y >= 6 && y < 36);
  const fringe = 14 * 48 + 12;
  alpha[fringe] = 63;
  const floor = Uint8Array.from(alpha, (_, index) => index >= 36 * 48 ? 255 : 0);
  const result = await executeWorkerLayerSource({
    version: GENERAL_IMAGE_PROTOCOL, taskId: 'test-composite', kind: 'ground-composite', crop: request.crop,
    subjectAlpha8Base64: Buffer.from(alpha).toString('base64'), floorAlpha8Base64: Buffer.from(floor).toString('base64'),
    harmonize: 0.4, contact: 0.5,
  }, runner, new AbortController().signal);
  expect(result.kind).toBe('pixels');
  expect(experiment).toHaveBeenCalledTimes(1);
  const subject = experiment.mock.calls[0]![0].assets.find(asset => asset.id === 'subject-mask')!;
  expect(decodeGeneralImagePixels(subject)![fringe * 4 + 3]).toBe(63);
  const program = experiment.mock.calls[0]![0].program;
  expect(program).toContain('harmonize_subject_to_scene(source, coverage');
  expect(program).toContain('defringe_subject_edges(merged["pixels"], coverage');
  expect(program).toContain('add_contact_shadow(source, coverage');
  expect(program).toContain('edit_mask=subject');
  expect(program).toContain('attached_mask=floor');
  expect(program).toContain('protect_mask=protected');
  expect(program).toContain('cast_strength=0 if light is None else 0.5');
  expect(program).toContain('rim["residualAfter"] < rim["residualBefore"]');
});

it('retains a measured colour-line repair and casts only with a protected room reference', async () => {
  const width = 136, height = 100;
  const sample = fixture(width, height, (x, y) => x >= 15 && x < 51 && y >= 20 && y < 62);
  const floor = new Uint8Array(sample.alpha.length);
  const background = [175, 181, 191] as const;
  const foreground = [46, 65, 128] as const;
  for (let i = 0; i < floor.length; i++) {
    const x = i % width, y = Math.floor(i / width);
    const reference = x >= 88 && x < 108 && y >= 28 && y < 58;
    const existingShadow = x >= 104 && x <= 109 && y >= 58 && y <= 64;
    floor[i] = !reference && !sample.alpha[i] && (y >= 62 || (x >= 70 && y >= 8)) ? 255 : 0;
    const rim = sample.alpha[i] && (y < 23 || x < 18 || x >= 48);
    if (rim && y === 20) sample.alpha[i] = 192;
    const mix = rim ? 0.64 * sample.alpha[i]! / 255 : 1;
    const rgb = sample.alpha[i] ? foreground.map((v, c) => encodeLinear(
      mix * SRGB8_TO_LINEAR[v]! + (1 - mix) * SRGB8_TO_LINEAR[background[c]!]!,
    )) : reference ? [61, 66, 70] : existingShadow ? [139, 145, 154] : background;
    sample.pixels.set([...rgb, i === 0 ? 193 : 255], 4 * i);
  }
  const run = async () => executeWorkerLayerSource({
    version: GENERAL_IMAGE_PROTOCOL, taskId: 'fractional-composite', kind: 'ground-composite',
    crop: encodeGeneralImagePixels(width, height, sample.pixels)!,
    subjectAlpha8Base64: Buffer.from(sample.alpha).toString('base64'), floorAlpha8Base64: Buffer.from(floor).toString('base64'),
    harmonize: 0, contact: 0.5,
  }, {
    ...sample.runner,
    async experiment(request) {
      const packed = prepareGeneralImageProgram(request.program);
      expect(packed).not.toBeNull();
      const stdout = execFileSync('python3.11', ['-I', '-c', `
import base64, json, sys
import numpy as np
request = json.load(sys.stdin)
images = {a['id']: np.frombuffer(base64.b64decode(a['rgbaBase64']), np.uint8).reshape(a['height'], a['width'], 4)
          for a in request['assets']}
env = {}
exec(request['program'], env)
result = env['edit'](images, {'sourceAssetId': 'source'})
pixels = result['pixels']
json.dump({'kind': 'candidate', 'pixels': {'width': pixels.shape[1], 'height': pixels.shape[0],
          'rgbaBase64': base64.b64encode(pixels.tobytes()).decode('ascii')},
          'report': {'summary': result['summary'], 'measurements': result['measurements']}}, sys.stdout)
`], { input: JSON.stringify({ assets: request.assets, program: packed!.program }), encoding: 'utf8', timeout: 10_000 });
      return JSON.parse(stdout) as GeneralImageExperimentOutcome;
    },
  }, AbortSignal.timeout(20_000));

  const result = await run();
  if (result.kind !== 'pixels') throw new Error(result.reason);
  expect(result.measurements.defringeLinePixels).toBeGreaterThan(0);
  expect(result.measurements.roomLightInferred).toBe(1);
  expect(result.measurements.shadowPixels).toBeGreaterThan(0);
  const output = decodeGeneralImagePixels(result.pixels)!;
  expect(output.every((byte, offset) => {
    const i = Math.floor(offset / 4);
    return ((offset % 4 !== 3) && (sample.alpha[i] || floor[i])) || byte === sample.pixels[offset];
  })).toBe(true);

  for (let y = 58; y <= 64; y++) for (let x = 104; x <= 109; x++) sample.pixels.set(background, 4 * (y * width + x));
  const flat = await run();
  if (flat.kind !== 'pixels') throw new Error(flat.reason);
  expect(flat.measurements.roomLightInferred).toBe(0);
  console.info('ground worker evidence', {
    reached: 2, triggered: result.measurements.roomLightInferred, adversarialRejected: 1,
    defringeLinePixels: result.measurements.defringeLinePixels,
  });
});
