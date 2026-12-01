import { expect, it, vi } from 'vitest';
import { encodeLinear, SRGB8_TO_LINEAR } from '@/lib/marketplace/color';
import { buildLayerProgramOperationRaster, renderLayerProgramPublication } from './layerProgramKeep';
import { createLayerRenderCache, executeLayerProgram } from './layerProgramRunner';
import type { LayerProgram, PartAtlas, PixelRect, Raster, ResolveMatteFn, RunSourceFn } from './layerProgramTypes';
import { sliceDestinationRoi } from './detailTransfer';
import { canExecuteNativeRoi, nativeContextPadPx, padPixelRect, previewNativeRoi, retainNativeRoi } from './nativeRoiExecution';

const source = { op: 'remove-mark', params: {} } as const;

it('tests the padded cutoff, the fractional preview area, and the linear transfer', () => {
  const size = { width: 4000, height: 4000 };
  expect(canExecuteNativeRoi(source, size, { x: 96, y: 70, width: 1154, height: 1104 })).toBe(true);
  expect(canExecuteNativeRoi(source, size, { x: 96, y: 70, width: 1155, height: 1104 })).toBe(false);
  expect(canExecuteNativeRoi({ generative: { prompt: 'fixture', refs: [] } }, size, { x: 0, y: 0, width: 40, height: 40 })).toBe(false);
  expect(nativeContextPadPx(size, { width: 1000, height: 1000 }, { x: 800, y: 640, width: 64, height: 60 })).toBe(192);
  expect(nativeContextPadPx(size, { width: 1000, height: 1000 }, { x: 96, y: 70, width: 1154, height: 1104 })).toBe(48);
  expect(nativeContextPadPx(size, size, { x: 800, y: 640, width: 64, height: 60 })).toBe(48);
  expect(padPixelRect({ x: 0, y: 1, width: 5, height: 4 }, { width: 7, height: 6 }, 3)).toEqual({ x: 0, y: 0, width: 7, height: 6 });

  const roi = { x: 1, y: 0, width: 1, height: 1 };
  const pixel = (value: number) => ({ width: 1, height: 1, data: Uint8Array.of(value, value, value, 255) });
  const patch = retainNativeRoi({ width: 3, height: 1 }, roi, pixel(0).data, pixel(255), Uint8Array.of(255));
  const first = { ...pixel(0), roi: { ...roi, x: 0 } };
  const second = { ...pixel(0), roi };
  const expected = encodeLinear(1 / 3);
  expect(previewNativeRoi(first, patch, { width: 2, height: 1 }, Uint8Array.of(255)).data[0]).toBe(expected);
  expect(previewNativeRoi(second, patch, { width: 2, height: 1 }, Uint8Array.of(255)).data[0]).toBe(expected);
  expect(previewNativeRoi(second, patch, { width: 2, height: 1 }, Uint8Array.of(0)).data).toEqual(second.data);
});

it('keeps the native detail on a 16 MP raster, reuses the draft, and locks the protected neighbour', async () => {
  const nativeSize = { width: 4000, height: 4000 };
  const workingSize = { width: 1000, height: 1000 };
  const nativeRoi = { x: 800, y: 640, width: 64, height: 60 };
  const workingRoi = { x: 200, y: 160, width: 16, height: 15 };
  const neighbour = { x: nativeRoi.x + 4, y: nativeRoi.y + 4, width: 4, height: 4 };
  const makeRaster = ({ width, height }: { width: number; height: number }): Raster => {
    const data = new Uint8Array(width * height * 4).fill(96);
    for (let i = 3; i < data.length; i += 4) data[i] = 255;
    return { width, height, data };
  };
  const working = makeRaster(workingSize);
  const native = makeRaster(nativeSize);
  const alphaFor = (roi: PixelRect, protectedRegion: PixelRect) => Uint8Array.from(
    { length: roi.width * roi.height },
    (_, i) => {
      const x = roi.x + i % roi.width;
      const y = roi.y + Math.floor(i / roi.width);
      return x >= protectedRegion.x && x < protectedRegion.x + protectedRegion.width
        && y >= protectedRegion.y && y < protectedRegion.y + protectedRegion.height ? 0 : 255;
    },
  );
  const nativeAllowed = alphaFor(nativeRoi, neighbour);
  const workingAllowed = alphaFor(workingRoi, { x: 201, y: 161, width: 1, height: 1 });
  const atlas: PartAtlas = {
    nativeSize, workingSize, getMask: () => null, listPicks: () => [], listParts: () => [], isReliable: () => true,
    getPartMeta: () => ({
      id: 'mark', kind: 'mark', label: 'Mark', box: { left: 2000, top: 1600, right: 2160, bottom: 1750 },
      coverage: 0.00024, dominantRgb: [96, 96, 96], reliable: true, nativeMarkGrounded: true,
    }),
    getWriteScope: () => targetGrid => targetGrid === 'native-roi' ? nativeAllowed : workingAllowed,
  };
  const resolveMatte: ResolveMatteFn = (_where, _protect, _atlas, grid) => {
    const roi = grid === 'native-roi' ? nativeRoi : workingRoi;
    const alpha = grid === 'native-roi' ? nativeAllowed : workingAllowed;
    return { roi, alpha: new Uint8Array(alpha.length).fill(255), band: new Uint8Array(alpha.length), reliable: true,
      writeScope: (targetGrid) => targetGrid === 'native-roi' ? nativeAllowed : workingAllowed };
  };
  const program: LayerProgram = { programId: 'mark', sourceSha256: 'a'.repeat(64), steerEpoch: 0,
    pre: [{ kind: 'patch', id: 'mark', where: { part: 'mark' }, source, detail: 'none' }],
    post: [], reframe: null, intent: [], queries: [], attempts: [] };
  const mean = encodeLinear((SRGB8_TO_LINEAR[70]! + SRGB8_TO_LINEAR[170]!) / 2);
  const colourAt = (x: number) => x % 2 ? 170 : 70;
  const runSource = vi.fn<RunSourceFn>((_source, crop, _alpha, _ring, stage) => {
    const data = crop.data.slice();
    for (let i = 0; i < data.length; i += 4) {
      data.fill(stage?.grid === 'native-roi' ? colourAt((i / 4) % crop.width) : mean, i, i + 3);
      data[i + 3] = 5;
    }
    return { ...crop, data };
  });
  const cache = createLayerRenderCache();
  const input = { workingSource: working, atlas, resolveMatte, runSource, target: 'preview' as const, program };
  const baseline = await executeLayerProgram({ ...input, cache: createLayerRenderCache() });
  const readNativeRoi = vi.fn(async (roi: PixelRect) => sliceDestinationRoi(native, roi));
  const execution = await executeLayerProgram({ ...input, readNativeRoi, cache });
  expect(readNativeRoi).toHaveBeenCalledWith(padPixelRect(nativeRoi, nativeSize, 192));
  expect(execution.retainedPatches[0]?.nativeRoi).toBeDefined();
  expect(execution.raster.data[(161 * working.width + 201) * 4]).toBe(96);
  const cached = await executeLayerProgram({ ...input, readNativeRoi, cache });
  expect(cached.cacheHits).toBe(1);
  expect(runSource.mock.calls.map(call => call[4]?.grid)).toEqual(['working', 'native-roi']);
  const publish = (result: typeof execution, before = native, permission?: Uint8Array) =>
    renderLayerProgramPublication(before, buildLayerProgramOperationRaster(result).programSteps!, permission).after;
  const old = publish(baseline);
  const kept = publish(cached);
  let baselineError = 0, error = 0, outsideAuthorizedMaxDelta = 0, samples = 0;
  for (let y = 0; y < native.height; y++) {
    for (let x = 0; x < native.width; x++) {
      const offset = (y * native.width + x) * 4;
      if (x >= nativeRoi.x && x < nativeRoi.x + nativeRoi.width && y >= nativeRoi.y && y < nativeRoi.y + nativeRoi.height
        && nativeAllowed[(y - nativeRoi.y) * nativeRoi.width + x - nativeRoi.x]) {
        for (let c = 0; c < 3; c++) {
          error += Math.abs(kept.data[offset + c]! - colourAt(x));
          baselineError += Math.abs(old.data[offset + c]! - colourAt(x));
        }
        samples += 3;
        outsideAuthorizedMaxDelta = Math.max(outsideAuthorizedMaxDelta, Math.abs(kept.data[offset + 3]! - 255));
      } else {
        for (let c = 0; c < 4; c++) outsideAuthorizedMaxDelta = Math.max(outsideAuthorizedMaxDelta, Math.abs(kept.data[offset + c]! - native.data[offset + c]!));
      }
    }
  }
  expect(error / samples).toBeLessThanOrEqual(baselineError / samples * 0.65);
  expect(outsideAuthorizedMaxDelta).toBe(0);

  const stale = { ...native, data: native.data.slice() };
  stale.data[(nativeRoi.y * native.width + nativeRoi.x) * 4] = 97;
  expect(publish(cached, stale).data).toBe(stale.data);
  const permission = new Uint8Array(native.width * native.height);
  expect(publish(cached, native, permission).data.every((value, i) => value === native.data[i])).toBe(true);
  console.info(`Native ROI reached=1 triggered=1 adversarialRejected=2 insideRgbMae=${baselineError / samples}->${error / samples} outsideAuthorizedMaxDelta=${outsideAuthorizedMaxDelta}`);
});
