import { describe, expect, it, vi } from 'vitest';
import { adaptResolveMatteForRunner } from '@/automationRuntime/generalImage/layerProgramFlow';
import { encodeLinear, SRGB8_TO_LINEAR } from '@/lib/marketplace/color';
import {
  assertCompositeProductBytes, bindCompositeProductPreview, compositeProductCore, compositeProductPreviewCrop, restoreCompositeProduct,
} from './compositeProductProtection';
import { buildLayerProgramOperationRaster, renderLayerProgramPublication } from './layerProgramKeep';
import { createLayerRenderCache, executeLayerProgram } from './layerProgramRunner';
import type { LayerProgram, PartAtlas, RunSourceFn } from './layerProgramTypes';
import { projectWriteScope } from './matteExpr';
import type { GeneralImagePixels } from './types';

// A synthetic cut-out whose matte fades over `ramp` px. Pixels with partial coverage carry the old
// light backdrop as spill. The ground-composite step paints a dark floor outside the silhouette and
// poisons every pixel inside it.
const size = { width: 56, height: 56 };
const lin = (v: number) => SRGB8_TO_LINEAR[v]!;
const oldBackdrop = [236, 238, 240];
const floorAt = (x: number, y: number) => [30 + (x * 7 + y * 3) % 5, 32 + (x + y) % 3, 38];
const productAt = (x: number, y: number) => (x + y) % 6 < 3 ? [150, 42, 40] : [158, 46, 44];
const mix = (a: number, f: number[], b: number[]) => f.map((c, k) => encodeLinear(a * lin(c) + (1 - a) * lin(b[k]!)));
const MAGENTA = [255, 0, 255];

function scene(ramp: number) {
  const coverage = new Float64Array(size.width * size.height);
  for (let i = 0; i < coverage.length; i++) {
    const r = Math.hypot(i % size.width + 0.5 - 28, Math.floor(i / size.width) + 0.5 - 28);
    coverage[i] = ramp ? Math.min(1, Math.max(0, (16 - r) / ramp)) : r < 16 ? 1 : 0;
  }
  const matte = Uint8Array.from(coverage, a => Math.round(255 * a));
  const silhouette = Uint8Array.from(matte, a => a ? 255 : 0);
  const build = (background: (x: number, y: number) => number[]) => {
    const data = new Uint8Array(coverage.length * 4);
    for (let i = 0; i < coverage.length; i++) {
      const x = i % size.width, y = Math.floor(i / size.width);
      data.set([...mix(coverage[i]!, productAt(x, y), background(x, y)), 255], i * 4);
    }
    return data;
  };
  const source = { ...size, data: build(() => oldBackdrop) };
  const truth = build(floorAt);
  const atlas: PartAtlas = {
    nativeSize: size, workingSize: size,
    getMask(ref, _grid, roi) {
      if (!('part' in ref)) return null;
      const mask = ref.part === 'product' ? matte : ref.part === 'whole-photo' ? new Uint8Array(matte.length).fill(255) : null;
      return mask && projectWriteScope(mask, size, size, roi ?? { x: 0, y: 0, ...size });
    },
    isReliable: () => true,
    listParts: () => ['product', 'whole-photo'],
    listPicks: () => [],
  };
  return { matte, silhouette, source, truth, atlas };
}

const program: LayerProgram = {
  programId: 'rim-adaptive', sourceSha256: 'c'.repeat(64), steerEpoch: 0,
  pre: [{ id: 'ground', kind: 'patch', source: { op: 'ground-composite', params: {} }, where: { part: 'whole-photo' }, detail: 'none' }],
  post: [], reframe: null, intent: [], queries: [], attempts: [],
};

async function render(ramp: number) {
  const s = scene(ramp);
  const solver = vi.fn<RunSourceFn>((_op, crop) => ({
    ...crop, data: Uint8Array.from(crop.data, (value, i) => {
      const at = Math.floor(i / 4);
      const x = crop.roi.x + at % crop.width, y = crop.roi.y + Math.floor(at / crop.width);
      if (i % 4 === 3) return value;
      return s.matte[y * size.width + x] ? MAGENTA[i % 4]! : floorAt(x, y)[i % 4]!;
    }),
  }));
  const execution = await executeLayerProgram({
    program, atlas: s.atlas, cache: createLayerRenderCache(), target: 'preview',
    workingSource: s.source, resolveMatte: adaptResolveMatteForRunner(), runSource: solver,
  });
  expect(solver).toHaveBeenCalledOnce();
  const operation = buildLayerProgramOperationRaster(execution);
  const interior = operation.productInterior!;
  expect(interior).toBeDefined();
  const kept = renderLayerProgramPublication(s.source, operation.programSteps!, undefined, interior).after.data;
  // The fixed 2 px rim as main computes it: the same interior without the matte's soft edge.
  const unpainted = renderLayerProgramPublication(s.source, operation.programSteps!).after;
  const fixed = restoreCompositeProduct(s.source, unpainted, { size, alpha: interior.alpha.slice() }).data;
  return { ...s, interior, preview: execution.raster.data, kept, fixed };
}

const bandError = (data: Uint8Array, truth: Uint8Array, band: number[]) => band.reduce((sum, i) => sum
  + [0, 1, 2].reduce((t, c) => t + Math.abs(data[i * 4 + c]! - truth[i * 4 + c]!), 0), 0) / band.length / 3;
const moved = (data: Uint8Array, source: Uint8Array, set: number[]) =>
  set.filter(i => [0, 1, 2].some(c => data[i * 4 + c] !== source[i * 4 + c])).length;

describe('ground-composite rim follows the matte soft edge', () => {
  it('unmixes the 4 px soft band beyond 2 px at preview and native Keep with 0 core bytes changed', async () => {
    const r = await render(4);
    const fixedCore = compositeProductCore(r.silhouette, size);
    // Soft pixels the fixed 2 px rim locks: the halo this change targets.
    const deepSoft = [...r.matte.keys()].filter(i => fixedCore[i] && r.matte[i]! < 255);
    const softBand = [...r.matte.keys()].filter(i => r.matte[i]! > 0 && r.matte[i]! < 255);
    expect(deepSoft.length).toBeGreaterThan(100);
    expect(r.interior.softEdge?.capPx).toBe(4);
    // Core = full-coverage pixels beyond 2 px, plus soft pixels beyond the 4 px cap.
    const core = Uint8Array.from(fixedCore, (v, i) => v && (r.matte[i] === 255 || compositeProductCore(r.silhouette, size, 4)[i]) ? 255 : 0);
    const fullCore = [...core.keys()].filter(i => core[i] && r.matte[i] === 255);
    expect(fullCore.length).toBeGreaterThan(300);
    expect(moved(r.fixed, r.source.data, deepSoft)).toBe(0);
    const baseError = bandError(r.fixed, r.truth, softBand);
    for (const [label, data] of [['preview', r.preview], ['keep', r.kept]] as const) {
      assertCompositeProductBytes(r.source.data, data, core);
      expect(moved(data, r.source.data, fullCore), `${label} full-coverage core moved`).toBe(0);
      expect(moved(data, r.source.data, deepSoft), `${label} soft pixels beyond 2 px moved`).toBeGreaterThan(deepSoft.length / 2);
      expect(bandError(data, r.truth, softBand), `${label} soft-band halo`).toBeLessThan(baseError * 0.7);
      expect(r.silhouette.some((v, i) => v && data[i * 4] === 255 && data[i * 4 + 1] === 0 && data[i * 4 + 2] === 255)).toBe(false);
    }
    expect(Buffer.compare(Buffer.from(r.kept), Buffer.from(r.preview))).toBe(0);
  });

  it('keeps soft pixels deeper than the cap locked', async () => {
    const r = await render(9);
    const beyondCap = [...r.matte.keys()].filter(i => compositeProductCore(r.silhouette, size, 4)[i] && r.matte[i]! < 255);
    expect(beyondCap.length).toBeGreaterThan(100);
    for (const data of [r.preview, r.kept]) expect(moved(data, r.source.data, beyondCap)).toBe(0);
  });

  it.each([['binary', 0], ['1 px anti-aliased', 1]] as const)('leaves a hard-edged (%s) matte byte-identical to the fixed rim', async (_label, ramp) => {
    const r = await render(ramp);
    expect(Buffer.compare(Buffer.from(r.preview), Buffer.from(r.fixed))).toBe(0);
    expect(Buffer.compare(Buffer.from(r.kept), Buffer.from(r.fixed))).toBe(0);
    if (ramp === 0) expect(r.interior.softEdge).toBeUndefined();
  });

  it('carries the soft edge and its cap into scoped preview crops', async () => {
    const r = await render(4);
    const pixels = {} as GeneralImagePixels;
    bindCompositeProductPreview(pixels, r.interior);
    const roi = { x: 8, y: 0, width: 40, height: 56 };
    const crop = compositeProductPreviewCrop(pixels, size, roi)!;
    expect(crop.softEdge?.capPx).toBe(r.interior.softEdge!.capPx);
    expect(crop.softEdge!.coverage).toEqual(projectWriteScope(r.matte, size, size, roi));
  });
});
