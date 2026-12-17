import { describe, expect, it, vi } from 'vitest';
import { adaptResolveMatteForRunner } from '@/automationRuntime/generalImage/layerProgramFlow';
import { encodeLinear, SRGB8_TO_LINEAR } from '@/lib/marketplace/color';
import type { Size } from '@/lib/marketplace/types';
import { compositeProductCore, restoreCompositeProduct } from './compositeProductProtection';
import { buildLayerProgramOperationRaster } from './layerProgramKeep';
import { createLayerRenderCache, executeLayerProgram } from './layerProgramRunner';
import type { LayerProgram, PartAtlas, RunSourceFn } from './layerProgramTypes';
import { projectWriteScope } from './matteExpr';

// The adaptive-rim synthetic on two grids: the product is resolved on a 96 px native grid while the
// preview runs on a 72 px working grid (ratio 0.75). The matte fades over `ramp` native px.
const native = { width: 96, height: 96 };
const working = { width: 72, height: 72 };
const lin = (v: number) => SRGB8_TO_LINEAR[v]!;
const oldBackdrop = [236, 238, 240];
const floorAt = (x: number, y: number) => [30 + (x * 7 + y * 3) % 5, 32 + (x + y) % 3, 38];
const productAt = (x: number, y: number) => (x + y) % 6 < 3 ? [150, 42, 40] : [158, 46, 44];
const mix = (a: number, f: number[], b: number[]) => f.map((c, k) => encodeLinear(a * lin(c) + (1 - a) * lin(b[k]!)));
const MAGENTA = [255, 0, 255];

function grid(size: Size, ramp: number) {
  const scale = size.width / native.width;
  const coverage = new Float64Array(size.width * size.height);
  for (let i = 0; i < coverage.length; i++) {
    const r = Math.hypot(i % size.width + 0.5 - 48 * scale, Math.floor(i / size.width) + 0.5 - 48 * scale);
    coverage[i] = ramp ? Math.min(1, Math.max(0, (32 * scale - r) / (ramp * scale))) : r < 32 * scale ? 1 : 0;
  }
  const matte = Uint8Array.from(coverage, a => Math.round(255 * a));
  const data = new Uint8Array(coverage.length * 4);
  for (let i = 0; i < coverage.length; i++) {
    data.set([...mix(coverage[i]!, productAt(i % size.width, Math.floor(i / size.width)), oldBackdrop), 255], i * 4);
  }
  return { matte, source: { ...size, data } };
}

/** The ground step's output: new floor outside the matte, every covered pixel poisoned. */
function painted(size: Size, matte: Uint8Array, x0 = 0, y0 = 0, width = size.width) {
  return (value: number, i: number) => {
    const at = Math.floor(i / 4);
    const x = x0 + at % width, y = y0 + Math.floor(at / width);
    if (i % 4 === 3) return value;
    return matte[y * size.width + x] ? MAGENTA[i % 4]! : floorAt(x, y)[i % 4]!;
  };
}

const program: LayerProgram = {
  programId: 'rim-grid', sourceSha256: 'd'.repeat(64), steerEpoch: 0,
  pre: [{ id: 'ground', kind: 'patch', source: { op: 'ground-composite', params: {} }, where: { part: 'whole-photo' }, detail: 'none' }],
  post: [], reframe: null, intent: [], queries: [], attempts: [],
};

async function render(ramp: number, workSize: Size = working) {
  const n = grid(native, ramp), w = grid(workSize, ramp);
  const atlas: PartAtlas = {
    nativeSize: native, workingSize: workSize,
    getMask(ref, maskGrid, roi) {
      if (!('part' in ref)) return null;
      const size = maskGrid === 'working' ? workSize : native;
      const matte = maskGrid === 'working' ? w.matte : n.matte;
      const mask = ref.part === 'product' ? matte : ref.part === 'whole-photo' ? new Uint8Array(matte.length).fill(255) : null;
      return mask && projectWriteScope(mask, size, size, roi ?? { x: 0, y: 0, ...size });
    },
    isReliable: () => true,
    listParts: () => ['product', 'whole-photo'],
    listPicks: () => [],
  };
  const solver = vi.fn<RunSourceFn>((_op, crop) => ({
    ...crop, data: Uint8Array.from(crop.data, painted(workSize, w.matte, crop.roi.x, crop.roi.y, crop.width)),
  }));
  const execution = await executeLayerProgram({
    program, atlas, cache: createLayerRenderCache(), target: 'preview',
    workingSource: w.source, nativeSource: n.source, resolveMatte: adaptResolveMatteForRunner(), runSource: solver,
  });
  expect(solver).toHaveBeenCalledOnce();
  const interior = buildLayerProgramOperationRaster(execution).productInterior!;
  expect(interior.size).toEqual(native);
  // Native Keep's final step on the product grid (layerProgramKeep restores with the native interior).
  const kept = restoreCompositeProduct(n.source, { ...native, data: n.source.data.map(painted(native, n.matte)) }, interior).data;
  // Main's preview: the projected interior restored without a soft edge (the fixed 2 px rim).
  const projected = projectWriteScope(interior.alpha.map(v => 255 - v), native, workSize, { x: 0, y: 0, ...workSize }).map(v => v ? 0 : 255);
  const unpainted = { ...workSize, data: w.source.data.map(painted(workSize, w.matte)) };
  // A fresh raster object: the runner's whole-grid limit is registered against `w.source` itself.
  const fixed = restoreCompositeProduct({ ...w.source }, unpainted, { size: workSize, alpha: projected }).data;
  return { n, w, interior, projected, preview: execution.raster.data, kept, fixed };
}

const movedMask = (data: Uint8Array, source: Uint8Array) =>
  Uint8Array.from({ length: source.length / 4 }, (_, i) => [0, 1, 2].some(c => data[i * 4 + c] !== source[i * 4 + c]) ? 1 : 0);

/** Share of each working pixel's native footprint that is set in `mask`. */
function footprintShare(mask: Uint8Array, size: Size): Float64Array {
  const share = new Float64Array(size.width * size.height);
  for (let y = 0; y < size.height; y++) {
    for (let x = 0; x < size.width; x++) {
      const x0 = Math.floor(x * native.width / size.width), x1 = Math.ceil((x + 1) * native.width / size.width);
      const y0 = Math.floor(y * native.height / size.height), y1 = Math.ceil((y + 1) * native.height / size.height);
      let set = 0;
      for (let sy = y0; sy < y1; sy++) for (let sx = x0; sx < x1; sx++) set += mask[sy * native.width + sx]!;
      share[y * size.width + x] = set / ((x1 - x0) * (y1 - y0));
    }
  }
  return share;
}

describe('ground-composite rim on a working grid smaller than the product', () => {
  it('writes the same rim at preview as native Keep downsampled to the working grid', async () => {
    const r = await render(4);
    expect(r.interior.softEdge?.capPx).toBe(4);
    const keptMoved = movedMask(r.kept, r.n.source.data);
    const previewMoved = movedMask(r.preview, r.w.source.data);
    const fixedMoved = movedMask(r.fixed, r.w.source.data);
    const share = footprintShare(keptMoved, working);
    // Tolerance: a working pixel whose native footprint is partly written and partly locked straddles
    // the native rim boundary (the grids do not align), so either answer is right there. Every pixel
    // whose footprint native Keep writes entirely must be written by the preview, and every interior
    // pixel whose footprint Keep leaves entirely alone must stay put.
    const wholeRim = [...share.keys()].filter(i => share[i] === 1 && r.w.matte[i]);
    const wholeLocked = [...share.keys()].filter(i => share[i] === 0 && r.w.matte[i]);
    expect(wholeRim.length).toBeGreaterThan(100);
    const missed = wholeRim.filter(i => !previewMoved[i]).length;
    const extra = wholeLocked.filter(i => previewMoved[i] && r.w.matte[i] === 255).length;
    // Main's preview keeps the fixed 2 px rim: at least a quarter of the whole-rim pixels stay locked.
    expect(wholeRim.filter(i => !fixedMoved[i]).length).toBeGreaterThan(wholeRim.length / 4);
    console.log('rim-grid', { wholeRim: wholeRim.length, mainMissed: wholeRim.filter(i => !fixedMoved[i]).length, missed, extra });
    expect(missed, 'whole-rim pixels the preview left locked').toBe(0);
    expect(extra, 'full-coverage pixels written outside native Keep\'s rim').toBe(0);
    // Full-coverage pixels on the projected core never move.
    const core = compositeProductCore(r.projected, working, 2);
    expect([...core.keys()].filter(i => core[i] && r.w.matte[i] === 255 && previewMoved[i]).length).toBe(0);
    expect(r.w.matte.some((v, i) => v && r.preview[i * 4] === 255 && r.preview[i * 4 + 1] === 0 && r.preview[i * 4 + 2] === 255)).toBe(false);
  });

  it.each([['binary', 0], ['1 px anti-aliased', 1]] as const)('leaves a hard-edged (%s) matte byte-identical to the fixed rim', async (_label, ramp) => {
    const r = await render(ramp);
    expect(Buffer.compare(Buffer.from(r.preview), Buffer.from(r.fixed))).toBe(0);
  });

  it('keeps the fixed rim when the scaled cap does not exceed 2 px', async () => {
    const r = await render(4, { width: 48, height: 48 });
    expect(Buffer.compare(Buffer.from(r.preview), Buffer.from(r.fixed))).toBe(0);
  });
});
