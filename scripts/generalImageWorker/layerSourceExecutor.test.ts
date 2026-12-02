import { createGeneralImageProgramWorkerSources } from '@/automationRuntime/generalImage/generalImageProgramWorkerSources';
import { parseGeneralImageLayerSourceRequest } from '@/lib/automation/generalImage/layerSourceProtocol';
import { parseGeneralImageExperimentRequest } from '@/lib/automation/generalImage/protocol';
import { describe, expect, it, vi } from 'vitest';
import { bytesToBase64, encodeGeneralImagePixels, decodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_LIMITS, GENERAL_IMAGE_PROTOCOL, type GeneralImageExperimentRequest, type GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import type { PartAtlas } from '@/lib/automation/generalImage/layerProgramTypes';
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
    const [first, second] = experiment.mock.calls;
    expect(first![0].assets[0]!.width).toBe(448);
    expect(second![0].assets[0]!.width).toBe(364);
    console.info('LaMa reached=2 triggered=2');
    if (result.kind !== 'pixels') throw new Error(result.reason);
    const output = decodeGeneralImagePixels(result.pixels)!;
    const expected = pixels.map((value, offset) => alpha[Math.floor(offset / 4)] && offset % 4 !== 3 ? 25 : value);
    expect(Buffer.from(output)).toEqual(Buffer.from(expected));
  });

  it.each([[448, 1], [449, 2]])('uses %i px crop width with %i contextual solve(s)', async (width, calls) => {
    const { request, runner, experiment } = fixture(width, 70, (x, y) => x >= 16 && x < width - 16 && y >= 20 && y < 50);
    expect((await executeWorkerLayerSource(request, runner, new AbortController().signal)).kind).toBe('pixels');
    expect(experiment).toHaveBeenCalledTimes(calls);
  });

  it('refuses a completely masked image before starting Python', async () => {
    const { request, runner, experiment } = fixture(128, 128, () => true);
    const result = await executeWorkerLayerSource(request, runner, new AbortController().signal);
    expect(result).toMatchObject({ kind: 'refused', reason: expect.stringContaining('visible unmasked context') });
    expect(experiment).not.toHaveBeenCalled();
    console.info('LaMa adversarialRejected=1');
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

it('admits a 16 MP masked source through bounded helper calls and blends the overlap in linear light', async () => {
  const { runner } = fixture(16, 16, () => false);
  const width = 4000, height = 4000;
  const raster = { width, height, data: new Uint8Array(width * height * 4).fill(240) };
  const roi = { x: 0, y: 0, width, height };
  const alpha = new Uint8Array(width * height);
  alpha.fill(255, 100 * width + 50, 100 * width + 2249);
  const protectedIndex = 100 * width + 1074;
  const protect = new Uint8Array(width * height);
  protect[protectedIndex] = 255;
  const experimentSizes: number[] = [];
  let maxPixelsErrors = 0;
  const experiment: GeneralImageComputeRunner['experiment'] = async request => {
    const admitted = parseGeneralImageExperimentRequest(request);
    if (!admitted) maxPixelsErrors++;
    expect(admitted).not.toBeNull();
    const asset = request.assets[0]!;
    experimentSizes.push(asset.width * asset.height);
    const data = new Uint8Array(asset.width * asset.height * 4).fill(experimentSizes.length === 1 ? 0 : 255);
    return { kind: 'candidate', pixels: encodeGeneralImagePixels(asset.width, asset.height, data)!,
      report: { summary: 'Recoloured.', measurements: {} } };
  };
  const runLayerSource: NonNullable<GeneralImageWorkerPort['runLayerSource']> = (request, signal) => {
    const parsed = parseGeneralImageLayerSourceRequest(request);
    expect(parsed).not.toBeNull();
    return executeWorkerLayerSource(parsed!, { ...runner, experiment }, signal);
  };
  const small = encodeGeneralImagePixels(1, 1, new Uint8Array(4))!;
  const runSource = createGeneralImageProgramWorkerSources({ runLayerSource } as GeneralImageWorkerPort, {
    source: { ...small, id: 'source', name: 'Source', role: 'source' }, workingBytes: new Uint8Array(4),
    nativeSize: raster, sceneModel: null, assets: [], layerSources: ['recolor-surface'], taskId: 'test-helper-16mp',
    signal: new AbortController().signal, dispatchGenerativeSource: () => { throw new Error('Unexpected paid source.'); },
  });
  const atlas: PartAtlas = { nativeSize: raster, workingSize: raster, getMask: () => null, listPicks: () => [], listParts: () => [], isReliable: () => true };
  const start = performance.now();
  const result = await runSource({ op: 'recolor-surface', params: { targetRgb: [25, 50, 75], protect } },
    { ...raster, roi }, alpha, new Uint8Array(alpha.length), { raster, atlas, grid: 'native-roi', frame: null });
  expect(experimentSizes).toHaveLength(3);
  expect(Math.max(...experimentSizes) * 3).toBeLessThanOrEqual(GENERAL_IMAGE_LIMITS.maxTotalPixels);
  expect(maxPixelsErrors).toBe(0);
  const edge = 100 * width + 50 + 1024;
  expect(result.data[(edge - 33) * 4]).toBe(0);
  expect(result.data[(edge + 32) * 4]).toBe(255);
  expect(result.data[(edge + 1) * 4]).toBeCloseTo(194, -1);
  expect(result.data[protectedIndex * 4]).toBe(240);
  const adversarialRejected = Number(result.data[protectedIndex * 4] === 240);
  expect(result.data.every((value, i) => i % 4 !== 3 && alpha[Math.floor(i / 4)] && Math.floor(i / 4) !== protectedIndex
    ? true : value === raster.data[i])).toBe(true);
  console.info(`Full helper reached=${experimentSizes.length} triggered=${experimentSizes.length} adversarialRejected=${adversarialRejected} totalPixels=${width * height} maxPixelsErrors=${maxPixelsErrors} seconds=${((performance.now() - start) / 1000).toFixed(3)}`);
}, 15_000);

it('splits an admitted three-asset source before it can exceed the experiment pixel budget', async () => {
  const { request, alpha, runner } = fixture(1700, 1700, (x, y) => x >= 55 && x < 1120 && y === 90);
  const experiment = vi.fn<GeneralImageComputeRunner['experiment']>(async input => {
    const { width, height } = input.assets[0]!;
    return { kind: 'candidate', pixels: encodeGeneralImagePixels(width, height, new Uint8Array(width * height * 4).fill(25))!,
      report: { summary: 'Recoloured.', measurements: {} } };
  });
  const protect = new Uint8Array(alpha.length);
  protect[90 * 1700 + 250] = 255;
  const result = await executeWorkerLayerSource({
    version: GENERAL_IMAGE_PROTOCOL, taskId: 'test-three-assets', kind: 'recolor-surface', crop: request.crop,
    alpha8Base64: request.alpha8Base64, protect8Base64: bytesToBase64(protect), targetRgb: [25, 50, 75],
    featherPx: 0, protectHardware: true, strength: 1, unmixEdges: false,
  }, { ...runner, experiment }, new AbortController().signal);
  expect(result.kind).toBe('pixels');
  expect(experiment).toHaveBeenCalledTimes(2);
  for (const [input] of experiment.mock.calls) expect(parseGeneralImageExperimentRequest(input)).not.toBeNull();
  if (result.kind !== 'pixels') throw new Error(result.reason);
  const output = decodeGeneralImagePixels(result.pixels)!;
  expect(output[(90 * 1700 + 251) * 4]).toBe(25);
  expect(output[(90 * 1700 + 250) * 4]).toBe(255);
  expect(output[(90 * 1700 + 251) * 4 + 3]).toBe(255);
  console.info('Worker asset budget reached=2 triggered=2 adversarialRejected=1');
}, 15_000);
