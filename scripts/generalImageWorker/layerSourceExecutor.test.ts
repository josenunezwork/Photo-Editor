import { execFileSync } from 'node:child_process';
import { resolveIsolatedPython } from '../gate/pythonRuntime.mjs';
import { describe, expect, it, vi } from 'vitest';
import { createGeneralImageProgramWorkerSources } from '@/automationRuntime/generalImage/generalImageProgramWorkerSources';
import { parseGeneralImageLayerSourceRequest, parseGeneralImageLayerSourceResult } from '@/lib/automation/generalImage/layerSourceProtocol';
import { parseGeneralImageExperimentRequest } from '@/lib/automation/generalImage/protocol';
import { bytesToBase64, encodeGeneralImagePixels, decodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_LIMITS, GENERAL_IMAGE_PROTOCOL, type GeneralImageExperimentOutcome, type GeneralImageExperimentRequest, type GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import type { PartAtlas } from '@/lib/automation/generalImage/layerProgramTypes';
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

it.each([48, 1700])('retains the ground-composite diagnostic on a %i px source', async side => {
  const sample = fixture(side, side, (x, y) => x >= 8 && x < 36 && y >= 8 && y < 36);
  const floor = new Uint8Array(sample.alpha.length);
  floor.fill(255, 36 * side, 48 * side);
  const experiment = vi.fn<GeneralImageComputeRunner['experiment']>(async () => ({
    kind: 'refused',
    diagnostic: { stage: 'execute', code: 'attribute-unavailable', exceptionClass: 'AttributeError', programLine: 10 },
  }));
  const result = await executeWorkerLayerSource({
    version: GENERAL_IMAGE_PROTOCOL, taskId: 'ground-composite-refusal', kind: 'ground-composite', crop: sample.request.crop,
    subjectAlpha8Base64: sample.request.alpha8Base64, floorAlpha8Base64: bytesToBase64(floor),
    harmonize: 0.65, contact: 0.5,
  }, { ...sample.runner, experiment }, AbortSignal.timeout(15_000));
  expect(experiment).toHaveBeenCalledTimes(1);
  expect(experiment.mock.calls[0]![0].assets[0]!.width).toBeLessThanOrEqual(1024 + 128);
  expect(result).toEqual({
    kind: 'refused', sourceKind: 'op:ground-composite',
    reason: 'Worker source refused (execute:attribute-unavailable:AttributeError).',
  });
}, 15_000);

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
      const stdout = execFileSync(resolveIsolatedPython(), ['-I', '-c', `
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
  expect(result.measurements.castPixels).toBeGreaterThan(0);
  const output = decodeGeneralImagePixels(result.pixels)!;
  expect(output.every((byte, offset) => {
    const i = Math.floor(offset / 4);
    return ((offset % 4 !== 3) && (sample.alpha[i] || floor[i])) || byte === sample.pixels[offset];
  })).toBe(true);

  for (let y = 58; y <= 64; y++) for (let x = 104; x <= 109; x++) sample.pixels.set(background, 4 * (y * width + x));
  const flat = await run();
  if (flat.kind !== 'pixels') throw new Error(flat.reason);
  expect(flat.measurements.roomLightInferred).toBe(0);
  expect(flat.measurements.castPixels).toBe(0);
  console.info('ground worker evidence', {
    reached: 2, triggered: result.measurements.roomLightInferred, adversarialRejected: 1,
    defringeLinePixels: result.measurements.defringeLinePixels, castPixels: result.measurements.castPixels,
  });
});

it('keeps a visible ground-composite contact on a blown-out white floor and reports the headroom ramp', async () => {
  const side = 96;
  const sample = fixture(side, side, (x, y) => x >= 30 && x < 66 && y >= 12 && y < 70);
  const floor = Uint8Array.from(sample.alpha, (a, i) => !a && Math.floor(i / side) >= 50 ? 255 : 0);
  const python: GeneralImageComputeRunner['experiment'] = async request => {
    const packed = prepareGeneralImageProgram(request.program);
    const stdout = execFileSync(resolveIsolatedPython(), ['-I', '-c', `
import base64, json, sys
import numpy as np
request = json.load(sys.stdin)
images = {a['id']: np.frombuffer(base64.b64decode(a['rgbaBase64']), np.uint8).reshape(a['height'], a['width'], 4) for a in request['assets']}
env = {}
exec(request['program'], env)
result = env['edit'](images, {'sourceAssetId': 'source'})
p = result['pixels']
json.dump({'kind': 'candidate', 'pixels': {'width': p.shape[1], 'height': p.shape[0], 'rgbaBase64': base64.b64encode(p.tobytes()).decode('ascii')},
           'report': {'summary': result['summary'], 'measurements': result['measurements']}}, sys.stdout)
`], { input: JSON.stringify({ assets: request.assets, program: packed!.program }), encoding: 'utf8', timeout: 10_000 });
    return JSON.parse(stdout) as GeneralImageExperimentOutcome;
  };
  const run = async (ground: number) => {
    const pixels = Uint8Array.from(sample.pixels, (v, i) => i % 4 === 3 ? 255 : sample.alpha[Math.floor(i / 4)] ? 90 : ground);
    const result = await executeWorkerLayerSource({
      version: GENERAL_IMAGE_PROTOCOL, taskId: 'white-sweep-composite', kind: 'ground-composite',
      crop: encodeGeneralImagePixels(side, side, pixels)!,
      subjectAlpha8Base64: Buffer.from(sample.alpha).toString('base64'), floorAlpha8Base64: Buffer.from(floor).toString('base64'),
      harmonize: 0, contact: 0.5,
    }, { ...sample.runner, experiment: python }, AbortSignal.timeout(20_000));
    if (result.kind !== 'pixels') throw new Error(result.reason);
    return result.measurements;
  };
  const white = await run(255);
  expect(white.shadowPixels).toBeGreaterThan(0);
  expect(white.maxDarkening).toBeGreaterThan(0.1);
  expect(white.headroomClipped).toBe(1);
  const grey = await run(200);
  expect(grey.shadowPixels).toBeGreaterThan(0);
  expect(grey.headroomClipped).toBe(0);
  console.info('white sweep composite', { white, grey });
}, 30_000);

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

describe('worker-grown removal coverage', () => {
  // A 3 px horizontal cable: thin enough that the worker widens it before solving.
  const width = 120, height = 40;
  const cable = (x: number, y: number) => x >= 10 && x < 110 && y >= 18 && y < 21;
  const grownOf = (result: Awaited<ReturnType<typeof executeWorkerLayerSource>>) => {
    if (result.kind !== 'pixels') throw new Error(result.reason);
    // The client parser must accept the new key, or the whole reply is dropped.
    const parsed = parseGeneralImageLayerSourceResult(JSON.parse(JSON.stringify(result)));
    expect(parsed).toEqual(result);
    expect(result.grownCoverage8Base64).toBeDefined();
    return Buffer.from(result.grownCoverage8Base64!, 'base64');
  };

  it.each(['lama', 'remove-mark'] as const)('%s reports the grown rim beyond the requested matte', async kind => {
    const { request, runner, alpha } = fixture(width, height, cable);
    runner.experiment = vi.fn<GeneralImageComputeRunner['experiment']>(async req => {
      const source = req.assets.find(a => a.role === 'source')!;
      const out = decodeGeneralImagePixels(source)!.fill(25);
      return { kind: 'candidate', pixels: encodeGeneralImagePixels(source.width, source.height, out)!,
        report: { summary: 'Removed.', measurements: { removalMethod: 1 } } };
    });
    const result = await executeWorkerLayerSource(kind === 'lama' ? request
      : { ...request, kind, inpaintQualified: false, ventGuard: false }, runner, new AbortController().signal);
    const grown = grownOf(result);
    expect(grown).toHaveLength(width * height);
    // Grown coverage sits outside the requested matte, next to it, and nowhere far away.
    expect([...grown].every((value, i) => value === 0 || (value === 255 && !alpha[i]))).toBe(true);
    expect(grown[16 * width + 60]).toBe(255);
    expect(grown[22 * width + 60]).toBe(255);
    expect(grown[19 * width + 60]).toBe(0);
    expect(grown[2 * width + 60]).toBe(0);
  });

  it('omits the field when the matte is not thin', async () => {
    const { request, runner } = fixture(width, height, (x, y) => x >= 30 && x < 90 && y >= 5 && y < 35);
    const result = await executeWorkerLayerSource(request, runner, new AbortController().signal);
    expect(result.kind).toBe('pixels');
    expect('grownCoverage8Base64' in result).toBe(false);
  });

  it('carries the grown coverage through the client reader and the Source boundary', async () => {
    const { runner } = fixture(16, 16, () => false);
    const pixels = new Uint8Array(width * height * 4);
    // Textured stripes so the device does not take the flat match-ring shortcut.
    for (let i = 0; i < width * height; i++) pixels.set(Math.floor(i / width) % 4 < 2 ? [40, 60, 80, 255] : [200, 210, 220, 255], i * 4);
    const alpha = new Uint8Array(width * height);
    for (let i = 0; i < alpha.length; i++) if (cable(i % width, Math.floor(i / width))) alpha[i] = 255;
    const experiment: GeneralImageComputeRunner['experiment'] = async req => {
      const source = req.assets.find(a => a.role === 'source')!;
      const out = decodeGeneralImagePixels(source)!.fill(25);
      return { kind: 'candidate', pixels: encodeGeneralImagePixels(source.width, source.height, out)!,
        report: { summary: 'Removed.', measurements: { removalMethod: 1 } } };
    };
    const runLayerSource: NonNullable<GeneralImageWorkerPort['runLayerSource']> = async (request, signal) => {
      const parsed = parseGeneralImageLayerSourceRequest(request);
      expect(parsed).not.toBeNull();
      const reply = await executeWorkerLayerSource(parsed!, { ...runner, experiment }, signal);
      return parseGeneralImageLayerSourceResult(JSON.parse(JSON.stringify(reply)))!;
    };
    const photo = { width, height, data: pixels };
    const encoded = encodeGeneralImagePixels(width, height, pixels)!;
    const runSource = createGeneralImageProgramWorkerSources({ runLayerSource } as GeneralImageWorkerPort, {
      source: { ...encoded, id: 'source', name: 'Source', role: 'source' }, workingBytes: pixels,
      nativeSize: photo, sceneModel: null, assets: [], layerSources: ['remove-mark'], taskId: 'test-grown',
      signal: new AbortController().signal, dispatchGenerativeSource: () => { throw new Error('Unexpected paid source.'); },
    });
    const atlas: PartAtlas = { nativeSize: photo, workingSize: photo, getMask: () => null, listPicks: () => [], listParts: () => [], isReliable: () => true };
    const roi = { x: 0, y: 8, width, height: 24 };
    const cropAlpha = alpha.slice(roi.y * width, (roi.y + roi.height) * width);
    const crop = { width, height: roi.height, roi, data: pixels.slice(roi.y * width * 4, (roi.y + roi.height) * width * 4) };
    const result = await runSource({ op: 'remove-mark', params: {} }, crop, cropAlpha, new Uint8Array(cropAlpha.length),
      { raster: photo, atlas, grid: 'working', frame: null });
    // The Source boundary still writes only the requested matte.
    expect(result.data.every((value, i) => i % 4 === 3 || cropAlpha[Math.floor(i / 4)] ? true : value === crop.data[i])).toBe(true);
    const grown = result.grownCoverage;
    expect(grown).toBeDefined();
    expect(grown!.alpha).toHaveLength(cropAlpha.length);
    const above = (16 - roi.y) * width + 60;
    expect(grown!.alpha[above]).toBe(255);
    expect(grown!.data[above * 4]).toBe(25);
    expect(grown!.alpha[(19 - roi.y) * width + 60]).toBe(0);
  });
});

describe('remove-mark beside a competing LaMa candidate', () => {
  const run = async (extra: { lamaCompetes?: boolean }) => {
    const { request, runner, experiment } = fixture(64, 64, (x, y) => x >= 20 && x < 44 && y >= 20 && y < 44);
    const removal = { ...request, kind: 'remove-mark' as const, inpaintQualified: true, ventGuard: false, ...extra };
    const parsed = parseGeneralImageLayerSourceRequest(JSON.parse(JSON.stringify(removal)));
    expect(parsed).toEqual(removal);
    await executeWorkerLayerSource(parsed as typeof removal, runner, new AbortController().signal);
    return experiment.mock.calls[0]![0].program;
  };

  it('skips the embedded LaMa when the same competition runs inpaint:lama', async () => {
    expect(await run({ lamaCompetes: true })).toContain('_MEASURED_REMOVAL_INPAINT_QUALIFIED = False');
  });

  it('keeps the embedded LaMa by default', async () => {
    expect(await run({})).toContain('_MEASURED_REMOVAL_INPAINT_QUALIFIED = True');
    expect(await run({ lamaCompetes: false })).toContain('_MEASURED_REMOVAL_INPAINT_QUALIFIED = True');
  });
});
