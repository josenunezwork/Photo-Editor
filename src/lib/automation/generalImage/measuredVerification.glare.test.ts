import { describe, expect, it } from 'vitest';
import { encodeLinear, SRGB8_TO_LINEAR } from '@/lib/marketplace/color';
import { createGeneralImageProgramWorkerSources } from '@/automationRuntime/generalImage/generalImageProgramWorkerSources';
import { adaptResolveMatteForRunner } from '@/automationRuntime/generalImage/layerProgramFlow';
import { buildLayerProgramOperationRaster, renderNativeLayerProgramPublication } from './layerProgramKeep';
import { createLayerRenderCache, executeLayerProgram } from './layerProgramRunner';
import type { LayerProgram, PartAtlas, PixelRect, Raster } from './layerProgramTypes';
import { evaluateProgramMeasuredChecks, GLARE_CLEAN_NOTE } from './measuredVerification';
import { encodeGeneralImagePixels } from './pixels';
import type { GeneralImageAsset, GeneralImageWorkerPort } from './types';

/** The Ask path for repair-glare on a photo larger than the preview: Source factory, preview, verification, Keep. */
const NW = 1600, NH = 1200, WW = 800, WH = 600;
const lin = (v: number) => SRGB8_TO_LINEAR[v]!;
const box = [lin(196), lin(62), lin(38)];
const ink = [lin(30), lin(18), lin(16)];
// One native-pixel ink lines across the box: the preview grid only carries them at half strength.
const print = (x: number, y: number) => x >= 300 && x < 1300 && y >= 300 && y < 900 && (y % 14 === 0 || x % 17 === 0);
const hotspot = (x: number, y: number) => {
  const r = Math.hypot(x - 800, y - 600);
  return r < 40 ? 1 : Math.exp(-((r - 40) ** 2) / (2 * 90 ** 2));
};

function photo(glared: boolean): Raster {
  const data = new Uint8Array(NW * NH * 4);
  for (let y = 0; y < NH; y++) for (let x = 0; x < NW; x++) {
    const s = print(x, y) ? ink : box;
    const shade = 0.9 + 0.2 * x / NW;
    const a = glared ? hotspot(x, y) : 0;
    for (let c = 0; c < 3; c++) data[(y * NW + x) * 4 + c] = encodeLinear((1 - a) * s[c]! * shade + a);
    data[(y * NW + x) * 4 + 3] = 255;
  }
  return { width: NW, height: NH, data };
}

function shrink(image: Raster): Raster {
  const data = new Uint8Array(WW * WH * 4);
  for (let y = 0; y < WH; y++) for (let x = 0; x < WW; x++) {
    for (let c = 0; c < 3; c++) {
      let sum = 0;
      for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) sum += lin(image.data[((2 * y + dy) * NW + 2 * x + dx) * 4 + c]!);
      data[(y * WW + x) * 4 + c] = encodeLinear(sum / 4);
    }
    data[(y * WW + x) * 4 + 3] = 255;
  }
  return { width: WW, height: WH, data };
}

function slice(image: Raster, roi: PixelRect): Uint8Array {
  const data = new Uint8Array(roi.width * roi.height * 4);
  for (let y = 0; y < roi.height; y++) {
    const from = ((roi.y + y) * image.width + roi.x) * 4;
    data.set(image.data.subarray(from, from + roi.width * 4), y * roi.width * 4);
  }
  return data;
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
  programId: 'glare', sourceSha256: 'e'.repeat(64), steerEpoch: 0, intent: [], queries: [], attempts: [],
  reframe: null, post: [],
  pre: [{ id: 'glare', kind: 'patch', where: { part: 'whole-photo' }, source: { op: 'repair-glare', params: {} }, detail: 'none' }],
};

async function askRepair(native: Raster) {
  const working = shrink(native);
  const sourceAsset: GeneralImageAsset = {
    id: 'source', name: 'Source', role: 'source', ...encodeGeneralImagePixels(working.width, working.height, working.data)!,
  };
  const runSource = createGeneralImageProgramWorkerSources(noopWorker(), {
    source: sourceAsset, workingBytes: working.data, nativeSize: { width: NW, height: NH },
    readNativeRoi: async roi => slice(native, roi),
    assets: [sourceAsset], layerSources: [], sceneModel: null, taskId: 'glare', signal: AbortSignal.timeout(60_000),
    dispatchGenerativeSource: async () => { throw new Error('No paid call.'); },
  });
  const preview = await executeLayerProgram({
    program, atlas: wholePhotoAtlas(working, native), target: 'preview', workingSource: working, nativeSource: native,
    cache: createLayerRenderCache(), resolveMatte: adaptResolveMatteForRunner(), runSource,
  });
  const verdict = evaluateProgramMeasuredChecks({
    program, before: working, after: preview.raster, nativeSourceSize: { width: NW, height: NH },
    mattes: [{ layerId: 'glare', matte: { roi: { x: 0, y: 0, width: WW, height: WH },
      alpha: new Uint8Array(WW * WH).fill(255), band: new Uint8Array(WW * WH), reliable: true } }],
  });
  const retained = buildLayerProgramOperationRaster(preview, 0, { width: NW, height: NH });
  const keep = await renderNativeLayerProgramPublication(native, retained.programSteps!, AbortSignal.timeout(60_000));
  return { working, preview, verdict, keep: keep.after };
}

const luma = (data: ArrayLike<number>, i: number) =>
  0.2126 * lin(data[i * 4]!) + 0.7152 * lin(data[i * 4 + 1]!) + 0.0722 * lin(data[i * 4 + 2]!);

describe('repair-glare on the Ask path', () => {
  it('passes edit-effect on a whole-photo patch and Keeps the repair on native pixels', async () => {
    const native = photo(true);
    const truth = photo(false);
    const { preview, verdict, keep } = await askRepair(native);
    const changed = preview.traces[0]!.changedPixels;
    // The hotspot is a few percent of the frame: a whole-photo patch must not read as a skipped target.
    expect(changed).toBeGreaterThan(0);
    expect(changed / (WW * WH)).toBeLessThan(0.2);
    expect(verdict.passedCheckIds).toContain('glare:effect-present');
    expect(verdict.fastFailed).toBe(false);
    expect(keep.width).toBe(NW);
    let truthInk = 0, keptInk = 0, glaredInk = 0, n = 0, far = 0;
    for (let y = 0; y < NH; y++) for (let x = 0; x < NW; x++) {
      const i = y * NW + x;
      if (hotspot(x, y) < 0.001 && [0, 1, 2].some(c => keep.data[i * 4 + c] !== native.data[i * 4 + c])) far++;
      if (!print(x, y) || hotspot(x, y) < 0.2 || hotspot(x, y) > 0.6) continue;
      truthInk += luma(truth.data, i); keptInk += luma(keep.data, i); glaredInk += luma(native.data, i); n++;
    }
    // 1 px native print in the halo comes back close to its unglared darkness.
    expect(glaredInk / n - truthInk / n).toBeGreaterThan(0.15);
    expect(keptInk / n - truthInk / n).toBeLessThan(0.03);
    expect(far).toBe(0);
  }, 120_000);

  it('abstains on a photo with no reflection with an explicit notice, not a fast-fail', async () => {
    const native = photo(false);
    const { working, preview, verdict, keep } = await askRepair(native);
    expect(Buffer.from(preview.raster.data).equals(Buffer.from(working.data))).toBe(true);
    expect(Buffer.from(keep.data).equals(Buffer.from(native.data))).toBe(true);
    expect(verdict.fastFailed).toBe(false);
    const doubt = verdict.doubts.find(d => d.layerId === 'glare' && d.primitive === 'edit-effect');
    expect(doubt).toMatchObject({ gating: false, actionable: false, note: GLARE_CLEAN_NOTE });
  }, 120_000);
});
