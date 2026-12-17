import { describe, expect, it, vi } from 'vitest';
import { layerSourceNeedsTiles } from '@/lib/automation/generalImage/layerSourceTiling';
import { parseGeneralImageLayerSourceRequest } from '@/lib/automation/generalImage/layerSourceProtocol';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import {
  GENERAL_IMAGE_LIMITS, GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageExperimentRequest,
} from '@/lib/automation/generalImage/types';
import { executeTiledExperiment, executeWorkerLayerSource, TILED_MEASURED_SOURCE_REFUSAL } from './layerSourceExecutor';
import { GENERAL_IMAGE_INPAINT_HELPER_REVISION, GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION, qualifiedGeneralImagePythonTools } from './pythonToolContext';
import type { GeneralImageComputeRunner } from './service';

function stubRunner(measurements: Record<string, number>) {
  const experiment = vi.fn<GeneralImageComputeRunner['experiment']>(async (req: GeneralImageExperimentRequest) => {
    const source = req.assets[0]!;
    const out = decodeGeneralImagePixels(source)!;
    out.fill(40);
    return { kind: 'candidate', pixels: encodeGeneralImagePixels(source.width, source.height, out)!,
      report: { summary: 'Stub solve.', measurements } };
  });
  const runner: GeneralImageComputeRunner = {
    qualifiedPythonTools: () => qualifiedGeneralImagePythonTools({
      imageId: `sha256:${'b'.repeat(64)}`, revision: GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION,
      inpaintRegion: GENERAL_IMAGE_INPAINT_HELPER_REVISION,
    }),
    experiment,
    available: async () => true,
    cancel: async () => {},
  };
  return { runner, experiment };
}

/** A source and masks whose pixel total needs host tiles; the mark spans two 1024-px tile columns. */
function tiledRequest(maskCount: number, emptyAfterFirst = false): GeneralImageExperimentRequest {
  const width = 2100, height = 1400;
  const rgba = new Uint8Array(width * height * 4).fill(200);
  const mask = new Uint8Array(width * height * 4);
  for (let y = 100; y < 300; y++) for (let x = 100; x < 1500; x++) mask[(y * width + x) * 4 + 3] = 255;
  const asset = (id: string, role: GeneralImageAsset['role'], data: Uint8Array): GeneralImageAsset =>
    ({ id, name: id, role, ...encodeGeneralImagePixels(width, height, data)! });
  return {
    version: GENERAL_IMAGE_PROTOCOL, taskId: 'tiled-measure', intentEpoch: 0, program: 'def edit(images, context):\n    pass',
    assets: [asset('source', 'source', rgba), ...Array.from({ length: maskCount }, (_, i) =>
      asset(`m${i}`, 'mask', i > 0 && emptyAfterFirst ? new Uint8Array(mask.length) : mask))],
  };
}

describe('tiled measurement reach (donor, remove-mark)', () => {
  it('two equal-size assets need tiles only above maxPixels, which the wire never carries', () => {
    const side = Math.sqrt(GENERAL_IMAGE_LIMITS.maxPixels);
    expect(layerSourceNeedsTiles({ width: side, height: side }, 2)).toBe(false);
    expect(layerSourceNeedsTiles({ width: side + 1, height: side }, 2)).toBe(true);
    const over = { width: side + 1, height: side, rgbaBase64: 'AAAA' };
    expect(parseGeneralImageLayerSourceRequest({
      version: GENERAL_IMAGE_PROTOCOL, taskId: 't', kind: 'donor', fullPhoto: over,
      roi: { x: 0, y: 0, width: 1, height: 1 }, alpha8Base64: 'AA==',
    })).toBeNull();
    expect(parseGeneralImageLayerSourceRequest({
      version: GENERAL_IMAGE_PROTOCOL, taskId: 't', kind: 'remove-mark', crop: over, alpha8Base64: 'AA==',
      inpaintQualified: false, ventGuard: false,
    })).toBeNull();
  });

  it('a direct caller above maxPixels is refused before any solve', async () => {
    const side = Math.sqrt(GENERAL_IMAGE_LIMITS.maxPixels);
    const over = { width: side + 1, height: side, rgbaBase64: 'AAAA' };
    const { runner, experiment } = stubRunner({ donorApplied: 1, donorVerified: 1 });
    const signal = new AbortController().signal;
    const donor = await executeWorkerLayerSource({
      version: GENERAL_IMAGE_PROTOCOL, taskId: 't', kind: 'donor', fullPhoto: over,
      roi: { x: 0, y: 0, width: 1, height: 1 }, alpha8Base64: 'AA==',
    }, runner, signal);
    const removal = await executeWorkerLayerSource({
      version: GENERAL_IMAGE_PROTOCOL, taskId: 't', kind: 'remove-mark', crop: over, alpha8Base64: 'AA==',
      inpaintQualified: false, ventGuard: false,
    }, runner, signal);
    expect(donor).toMatchObject({ kind: 'refused', reason: 'Invalid donor inpaint mask.' });
    expect(removal).toMatchObject({ kind: 'refused', reason: 'Invalid mark-removal mask.' });
    expect(experiment).not.toHaveBeenCalled();
  });

  it('a donor at exactly maxPixels runs as one whole solve and keeps its measurements', async () => {
    const side = Math.sqrt(GENERAL_IMAGE_LIMITS.maxPixels);
    const photo = encodeGeneralImagePixels(side, side, new Uint8Array(side * side * 4).fill(180))!;
    const roi = { x: 10, y: 10, width: 4, height: 4 };
    const measurements = { donorApplied: 1, donorVerified: 1, donorPhaseChecked: 1 };
    const { runner, experiment } = stubRunner(measurements);
    const result = await executeWorkerLayerSource({
      version: GENERAL_IMAGE_PROTOCOL, taskId: 't', kind: 'donor', fullPhoto: photo, roi,
      alpha8Base64: Buffer.alloc(16, 255).toString('base64'),
    }, runner, new AbortController().signal);
    expect(experiment).toHaveBeenCalledTimes(1);
    expect(experiment.mock.calls[0]![0].assets.map(a => a.width * a.height)).toEqual([side * side, side * side]);
    expect(result).toMatchObject({ kind: 'pixels', measurements });
  });
});

describe('executeTiledExperiment refuses measured kinds', () => {
  // Main assembled these into { helperTiles: 2 }: the donor checks then always refused, and a remove-mark whose
  // every tile reported removalMethod 0 was admitted.
  it.each([
    ['donor', { donorApplied: 1, donorVerified: 1, donorPhaseChecked: 1 }],
    ['remove-mark', { removalMethod: 0 }],
  ] as const)('%s needing tiles is refused before any tile solve', async (kind, measurements) => {
    const { runner, experiment } = stubRunner(measurements);
    const request = tiledRequest(2);
    expect(layerSourceNeedsTiles(request.assets[0]!, request.assets.length)).toBe(true);
    await expect(executeTiledExperiment(kind, request, runner, new AbortController().signal))
      .rejects.toThrow(TILED_MEASURED_SOURCE_REFUSAL);
    expect(experiment).not.toHaveBeenCalled();
  });

  it('recolor-surface with a protect mask still assembles two tiles with only helperTiles', async () => {
    const { runner, experiment } = stubRunner({ recolorPixels: 5 });
    const outcome = await executeTiledExperiment('recolor-surface', tiledRequest(2, true), runner, new AbortController().signal);
    expect(experiment).toHaveBeenCalledTimes(2);
    expect(outcome.kind === 'candidate' && outcome.report.measurements).toEqual({ helperTiles: 2 });
  });

  it('ground-composite still aggregates groundApplied over two tiles', async () => {
    const { runner, experiment } = stubRunner({ groundApplied: 1, floorPixels: 9 });
    const outcome = await executeTiledExperiment('ground-composite', tiledRequest(2), runner, new AbortController().signal);
    expect(experiment).toHaveBeenCalledTimes(2);
    expect(outcome.kind === 'candidate' && outcome.report.measurements).toEqual({ helperTiles: 2, groundApplied: 1 });
  });
});
