import { expect, it } from 'vitest';
import { adaptResolveMatteForRunner } from '@/automationRuntime/generalImage/layerProgramFlow';
import { applyHomography, homographyFromUnitSquare, invertHomography, type QuadCorners } from '@/lib/homography';
import { buildLayerProgramOperationRaster, renderLayerProgramPublication } from '@/lib/automation/generalImage/layerProgramKeep';
import { createLayerRenderCache, executeLayerProgram } from '@/lib/automation/generalImage/layerProgramRunner';
import type { LayerProgram, PartAtlas, RgbCrop } from '@/lib/automation/generalImage/layerProgramTypes';
import { compositeBrandMarkChannel } from '@/lib/automation/generalImage/logoPlacement';
import { runSourceWithContext } from './runSource';

function panel(scale = 1) {
  const width = Math.round(112 * scale), height = Math.round(88 * scale);
  const corners: QuadCorners = [{ x: 17, y: 17 }, { x: 93, y: 26 }, { x: 87, y: 68 }, { x: 22, y: 75 }];
  const inverse = invertHomography(homographyFromUnitSquare(corners)!)!;
  const allowed = new Uint8Array(width * height);
  const data = new Uint8Array(allowed.length * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = y * width + x;
    const pos = applyHomography(inverse, { x: (x + 0.5) * 112 / width, y: (y + 0.5) * 88 / height });
    if (pos && pos.x >= 0 && pos.x < 1 && pos.y >= 0 && pos.y < 1) allowed[i] = 255;
    const light = Math.round(82 + x / scale + (y % 2 ? 2 : -2));
    data.set(allowed[i] ? [light, light, light, 255] : [144, 65, 28, 255], i * 4);
  }
  const roi = { x: 0, y: 0, width, height };
  return { raster: { width, height, data, roi }, allowed };
}

const operation = { asset: 'supplied-graphic', fit: 'contain' } as const;

function graphic(alpha = 255) {
  const width = 20, height = 12;
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < data.length; i += 4) data.set([144, 65, 28, alpha], i);
  return { width, height, data };
}

it('preserves the rectangular contain path byte for byte', async () => {
  const width = 44, height = 30;
  const allowed = new Uint8Array(width * height);
  const ring = new Uint8Array(allowed.length).fill(255);
  const crop: RgbCrop = { width, height, roi: { x: 0, y: 0, width, height }, data: new Uint8Array(allowed.length * 4).fill(255) };
  const expected = crop.data.slice();
  for (let y = 3; y < 27; y++) for (let x = 2; x < 42; x++) {
    const pixel = y * width + x;
    allowed[pixel] = 255;
    ring[pixel] = 0;
    expected.set([144, 65, 28].map(channel => compositeBrandMarkChannel(255, channel, 1)), pixel * 4);
  }
  // Uniform artwork makes the legacy integer contain/resample result exact at every pixel.
  const result = await runSourceWithContext(operation, crop, allowed, ring, { resolveAsset: () => graphic() });
  expect(result.data).toEqual(expected);
});

it('uses the planar source during preview and cold native execution without changing protected bytes', async () => {
  const working = panel();
  const native = panel(2.15);
  const atlas: PartAtlas = {
    workingSize: working.raster, nativeSize: native.raster,
    listParts: () => ['panel'], listPicks: () => [], isReliable: () => true,
    getMask: (_ref, grid, roi) => {
      const { raster, allowed } = grid === 'working' ? working : native;
      if (!roi) return allowed;
      const mask = new Uint8Array(roi.width * roi.height);
      for (let y = 0; y < roi.height; y++) {
        const offset = (roi.y + y) * raster.width + roi.x;
        mask.set(allowed.subarray(offset, offset + roi.width), y * roi.width);
      }
      return mask;
    },
  };
  const program: LayerProgram = {
    programId: 'surface-art', sourceSha256: 'f'.repeat(64), steerEpoch: 0,
    intent: [], queries: [], attempts: [], post: [], reframe: null,
    pre: [{ id: 'art', kind: 'patch', where: { part: 'panel' }, source: operation, detail: 'none' }],
  };
  let runs = 0, written = 0;
  for (const target of ['preview', 'native-keep'] as const) {
    const { raster, allowed } = target === 'preview' ? working : native;
    const result = await executeLayerProgram({
      program, atlas, target, workingSource: working.raster, nativeSource: native.raster,
      cache: createLayerRenderCache(), resolveMatte: adaptResolveMatteForRunner(),
      runSource: (src, crop, alpha, ring) => {
        runs++;
        return runSourceWithContext(src, crop, alpha, ring, { resolveAsset: () => graphic() });
      },
    });
    const publication = renderLayerProgramPublication(raster, buildLayerProgramOperationRaster(result).programSteps!, allowed);
    expect(publication.after.data).toEqual(result.raster.data);
    const left = (Math.floor(raster.height * 0.52) * raster.width + Math.floor(raster.width * 0.32)) * 4;
    const right = left + Math.floor(raster.width * 0.34) * 4;
    expect(result.raster.data[right]).toBeGreaterThan(result.raster.data[left]! + 14);
    for (let i = 0; i < allowed.length; i++) {
      const p = i * 4;
      if (result.raster.data[p + 3] !== raster.data[p + 3]) throw new Error('Surface changed alpha.');
      if (result.raster.data[p] === raster.data[p] && result.raster.data[p + 1] === raster.data[p + 1]
        && result.raster.data[p + 2] === raster.data[p + 2]) continue;
      expect(allowed[i]).toBe(255);
      written++;
    }
  }
  expect(runs).toBe(2);
  expect(written).toBeGreaterThan(3_000);
  console.log(`assetSource reached=${runs} triggered=${runs} authorizedWrites=${written} outsideWrites=0`);
});

it('rejects even faint same-colour ink over an internal protected pixel at both scales', async () => {
  let rejected = 0;
  for (const scale of [1, 2.15]) {
    const { raster, allowed } = panel(scale);
    const protectedPixel = Math.floor(43 * scale) * raster.width + Math.floor(54 * scale);
    allowed[protectedPixel] = 0;
    raster.data.set([144, 65, 28, 255], protectedPixel * 4);
    const before = raster.data.slice();
    const outcome = await runSourceWithContext(operation, raster, allowed, new Uint8Array(allowed.length),
      { resolveAsset: () => graphic(1) }).catch((error: unknown) => error);
    expect(outcome instanceof Error ? outcome.message : 'rendered').toContain('overlaps protected pixels');
    expect(raster.data).toEqual(before);
    rejected++;
  }
  expect(rejected).toBe(2);
  console.log(`paintBrandMark scope reached=2 triggered=2 adversarialRejected=${rejected}`);
});
