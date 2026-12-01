import { expect, it, vi } from 'vitest';
import { buildLayerProgramOperationRaster, renderLayerProgramPublication, renderNativeLayerProgramPublication } from './layerProgramKeep';
import { createLayerRenderCache, executeLayerProgram, type LayerProgramRunnerDeps } from './layerProgramRunner';
import type { LayerProgram, PartAtlas } from './layerProgramTypes';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from './pixels';
import type { GeneralImageUpscaler } from './upscaleRaster';

it('uses model pixels for reframe preview and Keep and does not run a second inference on an identical source', async () => {
  const size = { width: 16, height: 12 };
  const workingSource = { ...size, data: new Uint8Array(size.width * size.height * 4).fill(255) };
  const atlas: PartAtlas = {
    workingSize: size, nativeSize: size, getMask: () => null, isReliable: () => true,
    listPicks: () => [], listParts: () => [],
  };
  const modelSize = { width: 32, height: 24 };
  const modelData = new Uint8Array(modelSize.width * modelSize.height * 4).fill(127);
  const upscaleReframe = vi.fn<GeneralImageUpscaler>(async input => {
    const rgba = modelData.slice();
    rgba[0] = decodeGeneralImagePixels(input)![0]! === 255 ? 127 : 100;
    return encodeGeneralImagePixels(modelSize.width, modelSize.height, rgba)!;
  });
  const program: LayerProgram = {
    programId: 'upscale', sourceSha256: 'a'.repeat(64), steerEpoch: 0, pre: [], post: [],
    reframe: { kind: 'upscale', width: 0, height: 0, scale: 2 }, intent: [], queries: [], attempts: [],
  };
  const deps = { workingSource, resolveMatte: vi.fn(), runSource: vi.fn(), upscaleReframe } satisfies LayerProgramRunnerDeps;
  const input = { ...deps, program, atlas, cache: createLayerRenderCache(), target: 'preview' } as const;
  const result = await executeLayerProgram(input);
  expect(upscaleReframe).toHaveBeenCalledTimes(1);
  expect(result.reframeFrame?.requestedSize).toEqual(modelSize);
  expect(result.raster.data).toEqual(modelData);
  const clone = { ...workingSource, data: workingSource.data.slice() };
  const cached = await executeLayerProgram(input);
  expect(cached.reframeFromCache).toBe(true);
  const steps = buildLayerProgramOperationRaster(cached).programSteps!;
  const published = renderLayerProgramPublication(clone, steps);
  expect(published.base.data).toEqual(modelData);
  expect(upscaleReframe).toHaveBeenCalledTimes(1);
  clone.data[0] = 200;
  const native = await renderNativeLayerProgramPublication(clone, steps, new AbortController().signal);
  expect(native.base.data[0]).toBe(100);
  expect(upscaleReframe).toHaveBeenCalledTimes(2);
  await expect(executeLayerProgram({
    ...input, userPermissionMask: { alpha: new Uint8Array(size.width * size.height), size },
  })).rejects.toThrow();
  expect(upscaleReframe).toHaveBeenCalledTimes(2);
});
