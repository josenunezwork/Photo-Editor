import jpeg from 'jpeg-js';
import { describe, expect, it } from 'vitest';
import { createGeneralImageProgramWorkerSources } from '@/automationRuntime/generalImage/generalImageProgramWorkerSources';
import { adaptResolveMatteForRunner } from '@/automationRuntime/generalImage/layerProgramFlow';
import { measureCompressionArtefacts, repairCompressionArtefacts, repairCompressionArtefactsTiled } from './compressionRepair';
import { buildLayerProgramOperationRaster, renderNativeLayerProgramPublication } from './layerProgramKeep';
import { createLayerRenderCache, executeLayerProgram } from './layerProgramRunner';
import type { LayerProgram, PartAtlas, PixelRect, Raster } from './layerProgramTypes';
import { COMPRESSION_CLEAN_NOTE, evaluateProgramMeasuredChecks } from './measuredVerification';
import { encodeGeneralImagePixels } from './pixels';
import type { GeneralImageAsset, GeneralImageWorkerPort } from './types';

// 5 MP: above the 4.2 MP tile limit, so preview and Keep both take the tiled repair.
const NW = 2600, NH = 1950;

/** Smooth gradients, a dark bar, a red panel and a real step on a seam, repeated every 400×320 native pixels. */
function scene(width: number, height: number): Raster {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const u = (x % 400) / 2, v = (y % 320) / 2;
    let r = 60 + u * 0.7 + v * 0.25, g = 70 + u * 0.6 + v * 0.3, b = 90 + u * 0.5 + v * 0.2;
    if (u >= 37 && u < 61) { r = 25; g = 25; b = 30; }
    if (u >= 117 && u < 171 && v >= 43 && v < 115) { r = 205; g = 32; b = 38; }
    if (u >= 80 && v >= 124 && v < 152) { r += 30; g += 30; b += 30; }
    const o = (y * width + x) * 4;
    data[o] = Math.round(r); data[o + 1] = Math.round(g); data[o + 2] = Math.round(b); data[o + 3] = 255;
  }
  return { width, height, data };
}

function jpegRoundTrip(image: Raster, quality: number): Raster {
  const encoded = jpeg.encode({ width: image.width, height: image.height, data: Buffer.from(image.data) }, quality);
  const decoded = jpeg.decode(encoded.data, { useTArray: true, formatAsRGBA: true });
  return { width: decoded.width, height: decoded.height, data: new Uint8Array(decoded.data) };
}

/** Box downscale to the 1024×768 working grid (a non-integer factor, as for real photos): each native pixel to one cell. */
function shrink(image: Raster, width = 1024, height = 768): Raster {
  const sums = new Float64Array(width * height * 4), counts = new Uint32Array(width * height);
  for (let sy = 0; sy < image.height; sy++) {
    const y = Math.floor((sy + 0.5) * height / image.height);
    for (let sx = 0; sx < image.width; sx++) {
      const cell = y * width + Math.floor((sx + 0.5) * width / image.width);
      counts[cell]!++;
      for (let c = 0; c < 4; c++) sums[cell * 4 + c]! += image.data[(sy * image.width + sx) * 4 + c]!;
    }
  }
  return { width, height, data: Uint8Array.from(sums, (v, i) => Math.round(v / counts[i >> 2]!)) };
}

function slice(image: Raster, roi: PixelRect): Uint8Array {
  const data = new Uint8Array(roi.width * roi.height * 4);
  for (let y = 0; y < roi.height; y++) {
    const from = ((roi.y + y) * image.width + roi.x) * 4;
    data.set(image.data.subarray(from, from + roi.width * 4), y * roi.width * 4);
  }
  return data;
}

/** Mean low-activity luma step on the measured 8×8 seams over the mean on the other phases, minus one (0 = no grid). */
function seamExcess(image: Raster, phaseX: number, phaseY: number): number {
  const luma = (i: number) => 0.299 * image.data[i * 4]! + 0.587 * image.data[i * 4 + 1]! + 0.114 * image.data[i * 4 + 2]!;
  let seam = 0, seamN = 0, other = 0, otherN = 0;
  const { width, height } = image;
  for (let y = 1; y < height; y++) for (let x = 1; x < width; x++) {
    const i = y * width + x;
    for (const [d, onSeam] of [[Math.abs(luma(i) - luma(i - 1)), (x & 7) === phaseX], [Math.abs(luma(i) - luma(i - width)), (y & 7) === phaseY]] as const) {
      if (d >= 24) continue;
      if (onSeam) { seam += d; seamN++; } else { other += d; otherN++; }
    }
  }
  return seam / seamN - other / otherN;
}

function noopWorker(): GeneralImageWorkerPort {
  const unused = async (): Promise<never> => { throw new Error('Unexpected worker call'); };
  return { status: unused, propose: unused, imageEdit: unused, experiment: unused, cancel: unused };
}

function wholePhotoAtlas(working: Raster, native: Raster): PartAtlas {
  return {
    workingSize: { width: working.width, height: working.height },
    nativeSize: { width: native.width, height: native.height },
    listParts: () => ['whole-photo'],
    listPicks: () => [],
    isReliable: ref => 'part' in ref && ref.part === 'whole-photo',
    getPartMeta: ref => 'part' in ref && ref.part === 'whole-photo' ? {
      id: 'whole-photo', kind: 'surface', label: 'Whole photo', box: { left: 0, top: 0, right: 10000, bottom: 10000 },
      coverage: 1, dominantRgb: [128, 128, 128], reliable: true,
    } : null,
    getMask: (ref, grid, roi) => {
      if (!('part' in ref) || ref.part !== 'whole-photo') return null;
      const size = grid === 'working' ? working : native;
      const r = roi ?? { x: 0, y: 0, width: size.width, height: size.height };
      return new Uint8Array(r.width * r.height).fill(255);
    },
  };
}

const program: LayerProgram = {
  programId: 'jpeg-native', sourceSha256: 'd'.repeat(64), steerEpoch: 0, intent: [], queries: [], attempts: [],
  reframe: null, post: [],
  pre: [{ id: 'jpeg', kind: 'patch', where: { part: 'whole-photo' }, source: { op: 'repair-compression', params: {} }, detail: 'none' }],
};

/** The Ask path: the production Source factory with the task's native reader, preview, verification, then Keep. */
async function askRepair(native: Raster) {
  const working = shrink(native);
  const reads: PixelRect[] = [];
  const sourceAsset: GeneralImageAsset = {
    id: 'source', name: 'Source', role: 'source', ...encodeGeneralImagePixels(working.width, working.height, working.data)!,
  };
  const runSource = createGeneralImageProgramWorkerSources(noopWorker(), {
    source: sourceAsset, workingBytes: working.data, nativeSize: { width: native.width, height: native.height },
    readNativeRoi: async roi => { reads.push(roi); return slice(native, roi); },
    assets: [sourceAsset], layerSources: [], sceneModel: null, taskId: 'jpeg-native', signal: AbortSignal.timeout(60_000),
    dispatchGenerativeSource: async () => { throw new Error('No paid call.'); },
  });
  const atlas = wholePhotoAtlas(working, native);
  const preview = await executeLayerProgram({
    program, atlas, target: 'preview', workingSource: working, nativeSource: native,
    cache: createLayerRenderCache(), resolveMatte: adaptResolveMatteForRunner(), runSource,
  });
  const verdict = evaluateProgramMeasuredChecks({
    program, before: working, after: preview.raster, nativeSourceSize: { width: native.width, height: native.height },
    mattes: [{ layerId: 'jpeg', matte: { roi: { x: 0, y: 0, width: working.width, height: working.height },
      alpha: new Uint8Array(working.width * working.height).fill(255), band: new Uint8Array(working.width * working.height), reliable: true } }],
  });
  const retained = buildLayerProgramOperationRaster(preview, 0, { width: native.width, height: native.height });
  const keep = await renderNativeLayerProgramPublication(native, retained.programSteps!, AbortSignal.timeout(60_000));
  return { working, preview, verdict, keep: keep.after, reads };
}

describe('repair-compression on a photo larger than the working preview', () => {
  it('repairs the native 8×8 grid in the preview, passes edit-effect and Keeps the same native repair', async () => {
    const native = jpegRoundTrip(scene(NW, NH), 30);
    const report = measureCompressionArtefacts(native);
    expect(report.detected).toBe(true);
    // The downscaled preview alone has lost the grid: this is why the op was identity on real photos.
    expect(measureCompressionArtefacts(shrink(native)).gridPhase).toEqual({ x: null, y: null });

    const { working, preview, verdict, keep, reads } = await askRepair(native);
    const changed = preview.traces[0]!.changedPixels;
    expect(changed).toBeGreaterThan(0);
    expect(reads).toEqual([{ x: 0, y: 0, width: NW, height: NH }]);
    expect(verdict.failedCheckIds).not.toContain('jpeg:effect-present');
    expect(verdict.passedCheckIds).toContain('jpeg:effect-present');
    expect(verdict.fastFailed).toBe(false);

    // Keep writes the native repair itself, not an upsampled working patch.
    expect(keep.width).toBe(NW);
    expect(Buffer.from(keep.data).equals(Buffer.from(repairCompressionArtefactsTiled(native).data))).toBe(true);
    const { x: px, y: py } = report.gridPhase;
    const before = seamExcess(native, px!, py!), after = seamExcess(keep, px!, py!);
    expect(after).toBeLessThan(before * 0.6);

    // The preview shows what Keep wrote: the downscaled Keep is within rounding of the preview almost everywhere
    // (the preview averages the change in linear light, the test downscale in sRGB, which differs only on hard edges).
    const shrunk = shrink(keep);
    let worst = 0, sum = 0, off = 0;
    for (let i = 0; i < shrunk.data.length; i++) {
      if (i % 4 === 3) continue;
      const d = Math.abs(shrunk.data[i]! - preview.raster.data[i]!);
      worst = Math.max(worst, d); sum += d;
      if (d > 2) off++;
    }
    const channels = shrunk.data.length * 0.75;
    expect(sum / channels).toBeLessThan(0.5);
    expect(off / channels).toBeLessThan(0.002);
    console.log(`jpeg-native changed=${changed}/${working.width * working.height} seamExcess ${before.toFixed(2)}->${after.toFixed(2)} previewVsKeep mean=${(sum / channels).toFixed(3)} max=${worst} over2=${off}`);
  }, 120_000);

  it('abstains on a clean lossless photo with an explicit notice, not a fast-fail', async () => {
    const native = scene(NW, NH);
    const { working, preview, verdict, keep } = await askRepair(native);
    expect(Buffer.from(preview.raster.data).equals(Buffer.from(working.data))).toBe(true);
    expect(Buffer.from(keep.data).equals(Buffer.from(native.data))).toBe(true);
    expect(verdict.fastFailed).toBe(false);
    const doubt = verdict.doubts.find(d => d.layerId === 'jpeg' && d.primitive === 'edit-effect');
    expect(doubt).toMatchObject({ gating: false, actionable: false, note: COMPRESSION_CLEAN_NOTE });
  }, 120_000);

  it('repairs a photo above the tile limit tile by tile and leaves a clean one untouched', () => {
    const width = 2304, height = 2056;
    const clean = scene(width, height);
    const blocky = { width, height, data: clean.data.slice() };
    // Pure 8×8 block offsets on a smooth gradient: a seam every eight pixels on both axes.
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const offset = ((x >> 3) * 7 + (y >> 3) * 3) % 5 - 2;
      for (let c = 0; c < 3; c++) {
        const o = (y * width + x) * 4 + c;
        blocky.data[o] = Math.max(0, Math.min(255, blocky.data[o]! + offset));
      }
    }
    const repaired = repairCompressionArtefactsTiled(blocky);
    expect(repaired).not.toBe(blocky);
    expect(seamExcess(repaired, 0, 0)).toBeLessThan(seamExcess(blocky, 0, 0) * 0.6);
    expect(repairCompressionArtefactsTiled(clean)).toBe(clean);
  }, 120_000);
});
