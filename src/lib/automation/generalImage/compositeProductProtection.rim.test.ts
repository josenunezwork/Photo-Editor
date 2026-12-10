import { describe, expect, it, vi } from 'vitest';
import { adaptResolveMatteForRunner } from '@/automationRuntime/generalImage/layerProgramFlow';
import { encodeLinear, SRGB8_TO_LINEAR } from '@/lib/marketplace/color';
import { assertCompositeProductBytes, compositeProductCore } from './compositeProductProtection';
import { buildLayerProgramOperationRaster, renderLayerProgramPublication } from './layerProgramKeep';
import { createLayerRenderCache, executeLayerProgram } from './layerProgramRunner';
import type { LayerProgram, PartAtlas, RunSourceFn } from './layerProgramTypes';
import { projectWriteScope } from './matteExpr';

// A cut-out shaped like the insertion bank's: a soft 4 px matte ramp whose outer pixels carry the
// old light backdrop. The ground-composite step paints a dark floor outside the silhouette and also
// tries to write inside it, as the worker's defringe does on this route.
const size = { width: 56, height: 56 };
const lin = (v: number) => SRGB8_TO_LINEAR[v]!;
const oldBackdrop = [236, 238, 240];
const floorAt = (x: number, y: number) => [30 + (x * 7 + y * 3) % 5, 32 + (x + y) % 3, 38];
const productAt = (x: number, y: number) => (x + y) % 6 < 3 ? [150, 42, 40] : [158, 46, 44];
const coverage = new Float64Array(size.width * size.height);
for (let y = 0; y < size.height; y++) {
  for (let x = 0; x < size.width; x++) {
    const r = Math.hypot(x + 0.5 - 28, y + 0.5 - 28);
    coverage[y * size.width + x] = Math.min(1, Math.max(0, (16 - r) / 4));
  }
}
const matte = Uint8Array.from(coverage, a => Math.round(255 * a));
const silhouette = Uint8Array.from(matte, a => a ? 255 : 0);
// The rim is the fixed 2 px plus the matte's soft pixels up to the 4 px cap (adaptiveRim.test.ts).
const deepCore = compositeProductCore(silhouette, size, 4);
const core = compositeProductCore(silhouette, size).map((v, i) => v && (matte[i] === 255 || deepCore[i]) ? 255 : 0);
const rim = [...silhouette.keys()].filter(i => silhouette[i] && !core[i]);
const mix = (a: number, f: number[], b: number[]) => f.map((c, k) => encodeLinear(a * lin(c) + (1 - a) * lin(b[k]!)));
const build = (background: (x: number, y: number) => number[]) => {
  const data = new Uint8Array(size.width * size.height * 4);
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
const program: LayerProgram = {
  programId: 'rim-write', sourceSha256: 'b'.repeat(64), steerEpoch: 0,
  pre: [{ id: 'ground', kind: 'patch', source: { op: 'ground-composite', params: {} }, where: { part: 'whole-photo' }, detail: 'none' }],
  post: [], reframe: null, intent: [], queries: [], attempts: [],
};
const MAGENTA = [255, 0, 255];
const isMagenta = (data: Uint8Array, i: number) => data[i * 4] === 255 && data[i * 4 + 1] === 0 && data[i * 4 + 2] === 255;
const rimMoved = (data: Uint8Array) => rim.filter(i => [0, 1, 2].some(c => data[i * 4 + c] !== source.data[i * 4 + c])).length;
const rimError = (data: Uint8Array) => rim.reduce((sum, i) => sum
  + [0, 1, 2].reduce((s, c) => s + Math.abs(data[i * 4 + c]! - truth[i * 4 + c]!), 0), 0) / rim.length / 3;

async function runPreview() {
  // Poison every pixel with product coverage: none of it may reach the output.
  const solver = vi.fn<RunSourceFn>((_op, crop) => ({
    ...crop, data: Uint8Array.from(crop.data, (value, i) => {
      const at = Math.floor(i / 4);
      const x = crop.roi.x + at % crop.width, y = crop.roi.y + Math.floor(at / crop.width);
      if (i % 4 === 3) return value;
      return matte[y * size.width + x] ? MAGENTA[i % 4]! : floorAt(x, y)[i % 4]!;
    }),
  }));
  const execution = await executeLayerProgram({
    program, atlas, cache: createLayerRenderCache(), target: 'preview',
    workingSource: source, resolveMatte: adaptResolveMatteForRunner(), runSource: solver,
  });
  expect(solver).toHaveBeenCalledOnce();
  return execution;
}

describe('ground-composite product rim at preview and native Keep', () => {
  it('unmixes the soft-matte rim toward the new floor while the eroded core stays byte-exact', async () => {
    expect(rim.length).toBeGreaterThan(150);
    // The whole 4 px soft ramp is within the cap: the locked core is full coverage only.
    expect(core.filter((v, i) => v && matte[i]! < 255).length).toBe(0);
    const execution = await runPreview();
    const preview = execution.raster.data;
    const operation = buildLayerProgramOperationRaster(execution);
    expect(operation.productInterior).toBeDefined();
    const kept = renderLayerProgramPublication(source, operation.programSteps!, undefined, operation.productInterior).after.data;

    for (const [label, data] of [['preview', preview], ['keep', kept]] as const) {
      assertCompositeProductBytes(source.data, data, core);
      const moved = rimMoved(data);
      expect(moved, `${label} rim pixels moved`).toBeGreaterThan(rim.length / 2);
      expect(rimError(data), `${label} rim error`).toBeLessThan(rimError(source.data) * 0.25);
      // The worker's writes inside the silhouette are discarded; only the restore's unmix lands.
      expect(silhouette.some((v, i) => v && isMagenta(data, i)), `${label} poison`).toBe(false);
      // Rim pixels only move toward the floor: never brighter than the source in any channel here.
      expect(rim.every(i => [0, 1, 2].every(c => data[i * 4 + c]! <= source.data[i * 4 + c]!)), `${label} direction`).toBe(true);
    }
    expect(Buffer.compare(Buffer.from(kept), Buffer.from(preview))).toBe(0);
  });

  it('keeps the rim at source bytes when Keep is replayed without the product interior', async () => {
    // The call shape of a Keep replay that omits the interior: no restore runs, so the rim never moves.
    const execution = await runPreview();
    const operation = buildLayerProgramOperationRaster(execution);
    const bare = renderLayerProgramPublication(source, operation.programSteps!).after.data;
    expect(rimMoved(bare)).toBe(0);
    expect(rimMoved(execution.raster.data)).toBeGreaterThan(0);
  });
});
