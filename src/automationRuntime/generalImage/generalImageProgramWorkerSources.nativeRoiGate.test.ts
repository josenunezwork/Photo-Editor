import { describe, expect, it } from 'vitest';
import { repairCompressionArtefacts, repairCompressionArtefactsTiled } from '@/lib/automation/generalImage/compressionRepair';
import { buildLayerProgramOperationRaster, renderNativeLayerProgramPublication } from '@/lib/automation/generalImage/layerProgramKeep';
import { createLayerRenderCache, executeLayerProgram } from '@/lib/automation/generalImage/layerProgramRunner';
import type { LayerProgram, PartAtlas, PixelRect, Raster, RgbCrop } from '@/lib/automation/generalImage/layerProgramTypes';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import type { GeneralImageAsset, GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { createGeneralImageProgramWorkerSources } from './generalImageProgramWorkerSources';
import { adaptResolveMatteForRunner } from './layerProgramFlow';

// Native 880×660 previewed at 400×300: an exact 2.2× factor, so the preview has lost the 8×8 grid.
const NW = 880, NH = 660, WW = 400, WH = 300;
// The planted object, on both grids (11 native px = 5 working px).
const OBJ_N: PixelRect = { x: 330, y: 220, width: 220, height: 220 };
const OBJ_W: PixelRect = { x: 150, y: 100, width: 100, height: 100 };

/** A smooth gradient with a textured dark object, then JPEG-like 8×8 block offsets (strongest on the object). */
function blockyScene(): Raster {
  const data = new Uint8Array(NW * NH * 4);
  for (let y = 0; y < NH; y++) for (let x = 0; x < NW; x++) {
    const inObject = x >= OBJ_N.x && x < OBJ_N.x + OBJ_N.width && y >= OBJ_N.y && y < OBJ_N.y + OBJ_N.height;
    let r = 90 + x * 0.08 + y * 0.04, g = 100 + x * 0.06 + y * 0.05, b = 120 + x * 0.04 + y * 0.03;
    if (inObject) { r = 40 + ((x >> 4) & 1) * 30; g = 45 + ((y >> 4) & 1) * 30; b = 60; }
    const offset = ((x >> 3) * 7 + (y >> 3) * 3) % 5 - 2;
    const o = (y * NW + x) * 4;
    const k = inObject ? 4 : 1;
    data[o] = clamp(r + offset * k); data[o + 1] = clamp(g + offset * k); data[o + 2] = clamp(b + offset * k); data[o + 3] = 255;
  }
  return { width: NW, height: NH, data };
}

const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));

/** Box downscale, each native pixel to one cell (non-integer factors as for real photos). */
function shrink(image: Raster, width = WW, height = WH): Raster {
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

const equal = (a: Uint8Array, b: Uint8Array) => Buffer.from(a.buffer, a.byteOffset, a.byteLength)
  .equals(Buffer.from(b.buffer, b.byteOffset, b.byteLength));

function noopWorker(): GeneralImageWorkerPort {
  const unused = async (): Promise<never> => { throw new Error('Unexpected worker call'); };
  return { status: unused, propose: unused, imageEdit: unused, experiment: unused, cancel: unused };
}

function rectMask(rect: (grid: 'working' | 'native') => PixelRect, size: (grid: 'working' | 'native') => { width: number; height: number }) {
  return (grid: string, roi?: PixelRect): Uint8Array => {
    const g = grid === 'working' ? 'working' : 'native';
    const full = size(g), r = rect(g);
    const area = roi ?? { x: 0, y: 0, width: full.width, height: full.height };
    const out = new Uint8Array(area.width * area.height);
    for (let y = 0; y < area.height; y++) for (let x = 0; x < area.width; x++) {
      const px = area.x + x, py = area.y + y;
      if (px >= r.x && px < r.x + r.width && py >= r.y && py < r.y + r.height) out[y * area.width + x] = 255;
    }
    return out;
  };
}

function atlasFor(working: Raster, native: Raster): PartAtlas {
  const size = (g: 'working' | 'native') => g === 'working' ? working : native;
  const masks: Record<string, (grid: string, roi?: PixelRect) => Uint8Array> = {
    'whole-photo': rectMask(g => ({ x: 0, y: 0, width: size(g).width, height: size(g).height }), size),
    object: rectMask(g => g === 'working' ? OBJ_W : OBJ_N, size),
  };
  const meta = (id: string) => id === 'whole-photo'
    ? { id, kind: 'surface' as const, label: 'Whole photo', box: { left: 0, top: 0, right: 10000, bottom: 10000 },
      coverage: 1, dominantRgb: [128, 128, 128] as const, reliable: true }
    : { id, kind: 'object' as const, label: 'Object', box: { left: 3750, top: 3333, right: 6250, bottom: 6667 },
      coverage: 0.083, dominantRgb: [50, 55, 60] as const, reliable: true };
  return {
    workingSize: { width: working.width, height: working.height },
    nativeSize: { width: native.width, height: native.height },
    listParts: () => Object.keys(masks),
    listPicks: () => [],
    isReliable: ref => 'part' in ref && ref.part in masks,
    getPartMeta: ref => 'part' in ref && ref.part in masks ? meta(ref.part) : null,
    getMask: (ref, grid, roi) => 'part' in ref && ref.part in masks ? masks[ref.part]!(grid, roi) : null,
  } as PartAtlas;
}

function programOf(pre: LayerProgram['pre']): LayerProgram {
  return { programId: 'native-roi-gate', sourceSha256: 'e'.repeat(64), steerEpoch: 0, intent: [], queries: [], attempts: [],
    reframe: null, post: [], pre };
}

const REMOVE = { id: 'remove', kind: 'patch', where: { part: 'object' }, source: { fill: 'match-ring' }, detail: 'none' } as const;
const repairOn = (part: string) =>
  ({ id: 'jpeg', kind: 'patch', where: { part }, source: { op: 'repair-compression', params: {} }, detail: 'none' }) as const;

function sourcesFor(working: Raster, native: Raster, reads: PixelRect[]) {
  const sourceAsset: GeneralImageAsset = {
    id: 'source', name: 'Source', role: 'source', ...encodeGeneralImagePixels(working.width, working.height, working.data)!,
  };
  return createGeneralImageProgramWorkerSources(noopWorker(), {
    source: sourceAsset, workingBytes: working.data, nativeSize: { width: native.width, height: native.height },
    readNativeRoi: async roi => { reads.push(roi); return slice(native, roi); },
    assets: [sourceAsset], layerSources: [], sceneModel: null, taskId: 'native-roi-gate', signal: AbortSignal.timeout(60_000),
    dispatchGenerativeSource: async () => { throw new Error('No paid call.'); },
  });
}

/** Preview through the production Source factory with the native reader, then the native Keep. */
async function previewAndKeep(native: Raster, pre: LayerProgram['pre']) {
  const working = shrink(native);
  const reads: PixelRect[] = [];
  const runSource = sourcesFor(working, native, reads);
  const program = programOf(pre);
  const preview = await executeLayerProgram({
    program, atlas: atlasFor(working, native), target: 'preview', workingSource: working, nativeSource: native,
    cache: createLayerRenderCache(), resolveMatte: adaptResolveMatteForRunner(), runSource,
  });
  const retained = buildLayerProgramOperationRaster(preview, 0, { width: native.width, height: native.height });
  const keep = retained.programSteps
    ? (await renderNativeLayerProgramPublication(native, retained.programSteps, AbortSignal.timeout(60_000))).after
    : native;
  return { working, preview: preview.raster, keep, reads };
}

/** Worst channel gap between the preview and the downscaled Keep inside `rect` (shrunk by `inset` working px). */
function worstGap(preview: Raster, keep: Raster, rect: PixelRect, inset: number): number {
  const shrunk = shrink(keep);
  let worst = 0;
  for (let y = rect.y + inset; y < rect.y + rect.height - inset; y++) for (let x = rect.x + inset; x < rect.x + rect.width - inset; x++) {
    for (let c = 0; c < 3; c++) {
      const i = (y * WW + x) * 4 + c;
      worst = Math.max(worst, Math.abs(shrunk.data[i]! - preview.data[i]!));
    }
  }
  return worst;
}

describe('op:repair-compression native reader after an earlier edit', () => {
  it('previews what Keep writes inside a region an earlier removal changed', async () => {
    const native = blockyScene();
    const removalOnly = await previewAndKeep(native, [REMOVE]);
    const both = await previewAndKeep(native, [REMOVE, repairOn('object')]);
    // Removal alone sets how closely a working preview can match its own native Keep; the repair may not widen it.
    const base = worstGap(removalOnly.preview, removalOnly.keep, OBJ_W, 2);
    const gap = worstGap(both.preview, both.keep, OBJ_W, 2);
    console.log(`native-roi-gate removal-only gap=${base} removal+repair gap=${gap} reads=${both.reads.length}`);
    // Main measured the repair on the native object Keep no longer has: an 11-level gap here.
    expect(gap).toBeLessThanOrEqual(base + 1);
    expect(both.reads).toEqual([]);
  }, 120_000);

  it('keeps the repair as the first or only layer exactly as before: native read, preview and Keep', async () => {
    const native = blockyScene();
    const only = await previewAndKeep(native, [repairOn('whole-photo')]);
    expect(only.reads).toEqual([{ x: 0, y: 0, width: NW, height: NH }]);
    expect(equal(only.keep.data, repairCompressionArtefactsTiled(native).data)).toBe(true);
    expect(equal(only.preview.data, only.working.data)).toBe(false);

    const first = await previewAndKeep(native, [repairOn('whole-photo'), REMOVE]);
    expect(first.reads).toEqual([{ x: 0, y: 0, width: NW, height: NH }]);
    // Outside the removed object the first-layer preview is the only-layer preview, byte for byte.
    const outside = { x: 0, y: 0, width: WW, height: OBJ_W.y - 4 };
    expect(equal(slice(first.preview, outside), slice(only.preview, outside))).toBe(true);
  }, 120_000);

  it('reads natively when the earlier edit lies outside what the repair reads', async () => {
    const native = blockyScene();
    const working = shrink(native);
    const reads: PixelRect[] = [];
    const runSource = sourcesFor(working, native, reads);
    const atlas = atlasFor(working, native);
    const roi: PixelRect = { x: 0, y: 0, width: 60, height: 60 };
    const crop: RgbCrop = { width: roi.width, height: roi.height, roi, data: slice(working, roi) };
    const alpha = new Uint8Array(roi.width * roi.height).fill(255);
    const ring = new Uint8Array(roi.width * roi.height);
    const source = { op: 'repair-compression', params: {} } as const;
    const edited = (rect: PixelRect): Raster => {
      const data = working.data.slice();
      for (let y = rect.y; y < rect.y + rect.height; y++) for (let x = rect.x; x < rect.x + rect.width; x++) data[(y * WW + x) * 4] ^= 1;
      return { width: WW, height: WH, data };
    };
    const stage = (raster: Raster, frame: unknown = null) =>
      ({ raster, atlas, grid: 'working' as const, frame: frame as never, where: { part: 'whole-photo' } });

    await runSource(source, crop, alpha, ring, stage(working));
    expect(reads).toHaveLength(1);
    // The native window is the region plus 16 native px: an edit 9 working px (≈20 native px) away is outside it.
    await runSource(source, crop, alpha, ring, stage(edited({ x: 69, y: 0, width: 10, height: 10 })));
    expect(reads).toHaveLength(2);
    // An edit in the collar the repair reads, though outside the region it writes, withholds the reader.
    const inCollar = await runSource(source, crop, alpha, ring, stage(edited({ x: 62, y: 0, width: 2, height: 2 })));
    expect(reads).toHaveLength(2);
    expect(inCollar.compressionRepairReplay).toBeUndefined();
    expect(equal(inCollar.data, repairCompressionArtefacts({ width: roi.width, height: roi.height, data: crop.data }).data)).toBe(true);
    // A reframed stage never reads native pixels, as before.
    await runSource(source, crop, alpha, ring, stage(working, { requestedSize: { width: NW, height: NH } }));
    expect(reads).toHaveLength(2);
  }, 60_000);
});
