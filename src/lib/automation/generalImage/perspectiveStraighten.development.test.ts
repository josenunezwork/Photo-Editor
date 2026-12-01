import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import jpeg from 'jpeg-js';
import { describe, expect, it } from 'vitest';
import type { RgbaImage } from '@/lib/marketplace/types';
import { renderGeneralImageFrame } from './framingRaster';
import { applyLayerReframe } from './layerProgramRunner';
import { measurePerspectiveCorrection } from './perspectiveStraighten';
import { downsampleWholePhotoRgba, planWholePhotoScale } from './wholePhotoScale';

const requestedRoot = process.env.PERSPECTIVE_DEVELOPMENT_PHOTOS;
const evidence = resolve('.tmp/perspective-straighten-development');
const rooms = [
  ['S30', 'smb/lockers/60-Business_Lockers2.jpg'],
  ['band', 'smb/lockers/69-Band_lockers_DesignerGear.jpg'],
  ['locker-room', 'smb/lockers/70-Locker-Room_v5.jpg'],
  ['wood', 'smb/lockers/71-WoodLockers_Premier_FogLockers.jpg'],
  ['country-club', 'smb/lockers/72-Country_Club_2.jpg'],
  ['high-school', 'smb/lockers/59-High_School_3_Tier.jpg'],
] as const;

function developmentPath(path: string): string {
  if (/holdout|heldout/iu.test(path)) throw new Error('Only named development photos may be opened.');
  return path;
}

async function recordPhoto(id: string, raster: RgbaImage) {
  const width = Math.min(920, raster.width), height = Math.round(raster.height * width / raster.width);
  const data = downsampleWholePhotoRgba(raster.data, raster.width, raster.height, width, height);
  await writeFile(developmentPath(join(evidence, id + '.jpg')), jpeg.encode({ width, height, data }, 90).data);
}

describe.skipIf(!requestedRoot)('perspective crop on named development rooms', () => {
  it.each(rooms)('measures and renders %s with no unfilled pixel', async (id, relative) => {
    const root = developmentPath(await realpath(developmentPath(requestedRoot!)));
    const path = developmentPath(await realpath(developmentPath(join(root, relative))));
    expect(path.startsWith(root + sep)).toBe(true);
    const native = jpeg.decode(await readFile(path), { useTArray: true, maxMemoryUsageInMB: 1024 });
    const capture = planWholePhotoScale(native.width, native.height, { providerTarget: null })!;
    const { requestWidth: width, requestHeight: height } = capture;
    const working = capture.downscaled
      ? { width, height, data: downsampleWholePhotoRgba(native.data, native.width, native.height, width, height) } : native;
    const start = performance.now();
    const measurement = measurePerspectiveCorrection(working, native)!;
    const measureMs = Math.round(performance.now() - start);
    expect(measurement).not.toBeNull();
    expect(measurement.afterDegrees).toBeLessThanOrEqual(0.5);
    expect(measurement.afterDegrees).toBeLessThan(measurement.beforeDegrees);
    const previewStart = performance.now();
    const draft = applyLayerReframe(working, { kind: 'perspective', width: 0, height: 0 }, null, 'preview', native);
    const previewMs = Math.round(performance.now() - previewStart);
    const { output, beforeDegrees, afterDegrees, verticalLines, horizontalLines } = measurement;
    const keepStart = performance.now();
    const kept = { ...output, data: renderGeneralImageFrame(native, output, draft.frame!.transform, null) };
    const nativeMs = Math.round(performance.now() - keepStart);
    let unfilledPixels = 0;
    for (let offset = 3; offset < kept.data.length; offset += 4) if (kept.data[offset] !== 255) unfilledPixels++;
    expect(unfilledPixels).toBe(0);
    await mkdir(developmentPath(evidence), { recursive: true });
    expect(developmentPath(await realpath(evidence))).toBe(evidence);
    await recordPhoto(id + '-source', native);
    await recordPhoto(id + '-kept', kept);
    const receipt = { id, relative, source: [native.width, native.height], working: [width, height],
      preview: [draft.raster.width, draft.raster.height], kept: [kept.width, kept.height],
      verticalLines, horizontalLines, beforeDegrees, afterDegrees, unfilledPixels, measureMs, previewMs, nativeMs };
    await writeFile(developmentPath(join(evidence, id + '.json')), JSON.stringify(receipt, null, 2) + '\n');
  }, 120_000);
});
