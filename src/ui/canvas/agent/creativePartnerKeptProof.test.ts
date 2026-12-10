import { describe, expect, it } from 'vitest';
import type { Compositor } from '@/engine/Compositor';
import type { CreativeAssignmentCompiledV1 } from '@/lib/automation/agent/creativePartner/assignmentPorts';
import { creativeAssignmentRegionFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import { createDocument } from '@/model/Document';
import { createAdjustmentLayer, createGroupLayer, createRasterLayer } from '@/model/Layer';
import { proveCreativePartnerKeptComplementV1, selectionClipsKeptWork } from './creativePartnerKeptProof';

function fixture() {
  const width = 2, height = 2;
  const source = createRasterLayer({ id: 'source', name: 'source', width, height });
  const adjustment = createAdjustmentLayer({ id: 'region-layer', name: 'region', width, height, effects: [] });
  adjustment.hasMask = true;
  const document = createDocument({ name: 'test', width, height, layers: [source, adjustment] });
  const region = { ...creativeAssignmentRegionFixtureV1(), regionId: 'area', width, height, polarity: 'edit-inside' as const };
  const masks = [{ region, alpha8: new Uint8Array([0, 255, 0, 0]) }];
  const compiled = { code: 'compiled', document, strategy: 'masked-adjustment-v1',
    resourcePlan: [{ kind: 'mask-only', targetLayerId: adjustment.id, regionId: region.regionId }],
    proofStages: [{ adjustmentLayerId: adjustment.id, regionId: region.regionId }], affectedLayerIds: [], affectedEffectIds: [], nativeNodeCount: 0, proofRequirements: [] } as CreativeAssignmentCompiledV1;
  const baseline = new Uint8Array([10, 20, 30, 255, 10, 20, 30, 255, 10, 20, 30, 255, 10, 20, 30, 255]);
  const result = baseline.slice(); result[12] = 90;
  const live = new Set<object>();
  const state = { released: 0, mask: true, readCount: 0 };
  const renderer = {
    resources: { getMask: () => state.mask ? { width, height } : null },
    deepColorReadbackSupported: () => false,
    invalidate: () => { live.clear(); },
    openCreativeNativeCapture: async (doc: typeof document) => {
      const ticket = { width, height, storage: 'rgba8', data: doc.layers.length === 1 ? baseline : result };
      live.add(ticket); return ticket;
    },
    creativeNativeCaptureIsCurrent: (ticket: object) => live.has(ticket),
    readCreativeNativeCaptureTileInto: async (ticket: { data: Uint8Array }, request: { target: Uint8Array }) => {
      state.readCount += 1; request.target.set(ticket.data); return width * height;
    },
    releaseCreativeNativeCapture: (ticket: object) => { state.released += 1; live.delete(ticket); },
  } as unknown as Compositor;
  const controller = new AbortController();
  const run = () => proveCreativePartnerKeptComplementV1({ renderer, compiled, masks, signal: controller.signal, isCurrent: () => true });
  return { run, baseline, result, state, controller, compiled, document, renderer, masks };
}

describe('kept regional complement proof', () => {
  it('allows edits inside the mask and releases both native captures', async () => {
    const h = fixture(); expect(await h.run()).toBe(true); expect(h.state.released).toBe(2);
  });
  it('refuses changed outside pixels and changed alpha even within the region', async () => {
    const outside = fixture(); outside.result[0] += 1; expect(await outside.run()).toBe(false); expect(outside.state.released).toBe(2);
    const alpha = fixture(); alpha.result[15] -= 1; expect(await alpha.run()).toBe(false); expect(alpha.state.released).toBe(2);
  });
  it('refuses missing masks and cancellation before native capture', async () => {
    const missing = fixture(); missing.state.mask = false; expect(await missing.run()).toBe(false); expect(missing.state.readCount).toBe(0);
    const cancelled = fixture(); cancelled.controller.abort(); expect(await cancelled.run()).toBe(false);
  });
  it('proves the original floating-point selection complement without quantizing small coverage', async () => {
    const h = fixture();
    const selection = { id: 'selection', width: 2, height: 2, data: new Float32Array([0, 0.001, 0, 0]), bounds: null, feather: 0 };
    const selected = { ...h.document, selection };
    const compiled = { ...h.compiled, document: selected, proofStages: [], resourcePlan: [] };
    const baselineDocument = { ...h.document, layers: h.document.layers.slice(0, 1), selection };
    const run = () => proveCreativePartnerKeptComplementV1({ renderer: h.renderer, compiled, masks: [], baselineDocument,
      signal: h.controller.signal, isCurrent: () => true });
    expect(await run()).toBe(true);
    h.result[0] += 1;
    expect(await run()).toBe(false);
    expect(h.state.released).toBe(4);
  });
  it('uses GPU complement verification with zero CPU tile readbacks above 3 MP and fails closed on refusal', async () => {
    const width = 2000, height = 1600;
    const source = createRasterLayer({ id: 'source', name: 'source', width, height });
    const adjustment = createAdjustmentLayer({ id: 'region-layer', name: 'region', width, height, effects: [] });
    adjustment.hasMask = true;
    const document = createDocument({ name: 'big-region', width, height, layers: [source, adjustment] });
    const region = { ...creativeAssignmentRegionFixtureV1(), regionId: 'area', width, height, polarity: 'edit-inside' as const };
    const alpha8 = new Uint8Array(width * height);
    alpha8[0] = 255;
    const masks = [{ region, alpha8 }];
    const compiled = {
      code: 'compiled',
      document,
      strategy: 'masked-adjustment-v1',
      resourcePlan: [{ kind: 'mask-only', targetLayerId: adjustment.id, regionId: region.regionId }],
      proofStages: [{ adjustmentLayerId: adjustment.id, regionId: region.regionId }],
      affectedLayerIds: [],
      affectedEffectIds: [],
      nativeNodeCount: 0,
      proofRequirements: [],
    } as CreativeAssignmentCompiledV1;

    let cpuTileReads = 0, gpuChecks = 0, gpuReductions = 0, released = 0, gpuAccept = true, reduceAccept = true;
    const live = new Set<object>();
    const renderer = {
      resources: { getMask: () => ({ width, height }) },
      deepColorReadbackSupported: () => true,
      invalidate: () => { live.clear(); },
      openCreativeNativeCapture: async () => {
        const ticket = { width, height, storage: 'rgba16f-float32' as const, retainedBytes: width * height * 8 };
        live.add(ticket);
        return ticket;
      },
      creativeNativeCaptureIsCurrent: (ticket: object) => live.has(ticket),
      verifyCreativeNativeComplementGpu: async (before: object, after: object, cov: Uint8Array | Float32Array) => {
        gpuChecks += 1;
        return gpuAccept && live.has(before) && live.has(after) && cov === alpha8;
      },
      reduceCreativeNativeCapture: async (ticket: object) => {
        gpuReductions += 1;
        return reduceAccept && live.has(ticket)
          ? { nativeDigest: 'a'.repeat(64), examinedBytes: width * height * 8, examinedChannels: width * height * 4, tileCount: 1, reservedWorkingBytes: 1024 }
          : null;
      },
      readCreativeNativeCaptureTileInto: async () => { cpuTileReads += 1; return false; },
      releaseCreativeNativeCapture: (ticket: object) => { if (live.delete(ticket)) released += 1; },
    } as unknown as Compositor;

    const controller = new AbortController();
    const digests: string[] = [];
    expect(await proveCreativePartnerKeptComplementV1({
      renderer,
      compiled,
      masks,
      signal: controller.signal,
      isCurrent: () => true,
      onFinalNativeDigest: digest => digests.push(digest),
    })).toBe(true);
    expect(gpuChecks).toBe(1);
    expect(gpuReductions).toBe(1);
    expect(digests).toEqual(['a'.repeat(64)]);
    expect(cpuTileReads).toBe(0);
    expect(released).toBe(2);

    reduceAccept = false;
    expect(await proveCreativePartnerKeptComplementV1({
      renderer,
      compiled,
      masks,
      signal: controller.signal,
      isCurrent: () => true,
      onFinalNativeDigest: digest => digests.push(digest),
    })).toBe(false);
    expect(digests).toHaveLength(1);
    expect(released).toBe(4);

    reduceAccept = true;
    gpuAccept = false;
    expect(await proveCreativePartnerKeptComplementV1({
      renderer,
      compiled,
      masks,
      signal: controller.signal,
      isCurrent: () => true,
      onFinalNativeDigest: digest => digests.push(digest),
    })).toBe(false);
    expect(gpuChecks).toBe(3);
    expect(gpuReductions).toBe(2);
    expect(digests).toHaveLength(1);
    expect(cpuTileReads).toBe(0);
    expect(released).toBe(6);
  });

  it('admits alpha reduction only inside a transparent subject-safe color-fill mask and keeps subject pixels exact', async () => {
    const makeCase = (transparent: boolean) => {
      const h = fixture();
      const adj = h.document.layers[1]!;
      adj.effects = [{
        id: 'bg-fill',
        type: 'color-fill',
        params: { color: '#000000', opacity: 1, subjectSafeMask: true, ...(transparent ? { transparent: true } : {}) },
        enabled: true,
        opacity: 1,
      }];
      return h;
    };

    // Mask is [0, 255, 0, 0] in top-down order; WebGL lower-left row 1 col 1 (pixel offset 12..15) is mask = 255.
    const validTransparent = makeCase(true);
    validTransparent.result[12] = 0;
    validTransparent.result[13] = 0;
    validTransparent.result[14] = 0;
    validTransparent.result[15] = 0;
    expect(await validTransparent.run()).toBe(true);

    // Subject pixel (mask === 0 at offset 0..3) may never drop alpha, even on a transparent color-fill stage.
    const leakedSubjectAlpha = makeCase(true);
    leakedSubjectAlpha.result[15] = 0;
    leakedSubjectAlpha.result[3] = 254;
    expect(await leakedSubjectAlpha.run()).toBe(false);

    // Subject pixel RGB (mask === 0) may never change.
    const leakedSubjectRgb = makeCase(true);
    leakedSubjectRgb.result[15] = 0;
    leakedSubjectRgb.result[0] = 11;
    expect(await leakedSubjectRgb.run()).toBe(false);

    // Solid color-fill (transparent !== true) still requires exact alpha everywhere on opaque sources.
    const solidDroppedAlpha = makeCase(false);
    solidDroppedAlpha.result[15] = 0;
    expect(await solidDroppedAlpha.run()).toBe(false);

    // On a translucent cutout source, solid color-fill admits alpha increasing inside the background
    // mask (0 -> 255) while keeping opaque subject pixels (mask === 0) bit-exact.
    const cutoutSolidFill = makeCase(false);
    cutoutSolidFill.baseline[15] = 0;
    cutoutSolidFill.result[12] = 255;
    cutoutSolidFill.result[13] = 255;
    cutoutSolidFill.result[14] = 255;
    cutoutSolidFill.result[15] = 255;
    expect(await proveCreativePartnerKeptComplementV1({
      renderer: cutoutSolidFill.renderer,
      compiled: cutoutSolidFill.compiled,
      masks: cutoutSolidFill.masks,
      sourceAllowsTranslucent: true,
      isCurrent: () => true,
      signal: new AbortController().signal,
    })).toBe(true);
  });

  it('lets a blur or pixelation move alpha inside its mask on a translucent photo, and nowhere else', async () => {
    const makeCase = (type: 'gaussian-blur' | 'pixelize' | 'brightness-contrast') => {
      const h = fixture();
      h.document.layers[1]!.effects = [{ id: 'area', type, enabled: true, opacity: 1,
        params: type === 'gaussian-blur' ? { stdDevX: 4, stdDevY: 4 } : type === 'pixelize'
          ? { sizeX: 2, sizeY: 2, offsetX: 0, offsetY: 0, ratioX: 1, ratioY: 1 } : { brightness: 0.2, contrast: 0 } }];
      // A soft edge inside the mask (WebGL row 1, column 1: offsets 12..15) averages with a transparent neighbour.
      h.baseline[15] = 10; h.result[15] = 70;
      const run = (sourceAllowsTranslucent: boolean) => proveCreativePartnerKeptComplementV1({ renderer: h.renderer, compiled: h.compiled,
        masks: h.masks, sourceAllowsTranslucent, isCurrent: () => true, signal: new AbortController().signal });
      return { ...h, run };
    };
    expect(await makeCase('gaussian-blur').run(true)).toBe(true);
    expect(await makeCase('pixelize').run(true)).toBe(true);
    // An opaque photo stays opaque, and a pointwise edit never moves alpha.
    expect(await makeCase('gaussian-blur').run(false)).toBe(false);
    expect(await makeCase('brightness-contrast').run(true)).toBe(false);
    // Outside the mask every channel, alpha included, must still be identical.
    const leaked = makeCase('gaussian-blur'); leaked.result[3] = 200;
    expect(await leaked.run(true)).toBe(false);
  });

  it('reads tiles in batches with one full currentness check per read, and refuses an error in any batch', async () => {
    const width = 1100, height = 700, edge = 256;
    const tileCount = Math.ceil(width / edge) * Math.ceil(height / edge);
    const make = () => {
      const source = createRasterLayer({ id: 'source', name: 'source', width, height });
      const adjustment = createAdjustmentLayer({ id: 'region-layer', name: 'region', width, height, effects: [] });
      adjustment.hasMask = true;
      const document = createDocument({ name: 'batched', width, height, layers: [source, adjustment] });
      const region = { ...creativeAssignmentRegionFixtureV1(), regionId: 'area', width, height, polarity: 'edit-inside' as const };
      const alpha8 = new Uint8Array(width * height);
      for (let y = 100; y < 300; y += 1) alpha8.fill(255, y * width + 200, y * width + 700);
      const compiled = { code: 'compiled', document, strategy: 'masked-adjustment-v1',
        resourcePlan: [{ kind: 'mask-only', targetLayerId: adjustment.id, regionId: region.regionId }],
        proofStages: [{ adjustmentLayerId: adjustment.id, regionId: region.regionId }], affectedLayerIds: [], affectedEffectIds: [], nativeNodeCount: 0, proofRequirements: [] } as CreativeAssignmentCompiledV1;
      const baseline = new Uint8Array(width * height * 4).fill(40);
      for (let i = 3; i < baseline.length; i += 4) baseline[i] = 255;
      const result = baseline.slice();
      // Inside the mark (top-left rows 100..299 → GL rows height-300..height-101), the edit moves colour.
      for (let glY = height - 300; glY < height - 100; glY += 1) for (let x = 200; x < 700; x += 1) result[(glY * width + x) * 4] = 200;
      const state = { batches: 0, singles: 0, failBatch: -1, isCurrentCalls: 0, stopAfter: Infinity };
      const live = new Set<object>();
      const renderer = {
        resources: { getMask: () => ({ width, height }) },
        deepColorReadbackSupported: () => false,
        invalidate: () => { live.clear(); },
        openCreativeNativeCapture: async (doc: typeof document, request: { isCurrent: () => boolean }) => {
          const ticket = { width, height, storage: 'rgba8', data: doc.layers.length === 1 ? baseline : result, isCurrent: request.isCurrent };
          live.add(ticket); return ticket;
        },
        creativeNativeCaptureIsCurrent: (ticket: { isCurrent: () => boolean }) => live.has(ticket) && ticket.isCurrent(),
        readCreativeNativeCaptureTileInto: async () => { state.singles += 1; return false; },
        readCreativeNativeCaptureTilesInto: async (ticket: { data: Uint8Array }, request: { reads: readonly { tile: { x: number; glY: number; width: number; height: number }; target: Uint8Array }[]; isCurrent: () => boolean }) => {
          const batch = state.batches++;
          if (!request.isCurrent() || batch === state.failBatch) return false; // e.g. getError after the batch's reads
          return request.reads.map(({ tile, target }) => {
            for (let row = 0; row < tile.height; row += 1) {
              const from = ((tile.glY + row) * width + tile.x) * 4;
              target.set(ticket.data.subarray(from, from + tile.width * 4), row * tile.width * 4);
            }
            return tile.width * tile.height;
          });
        },
        releaseCreativeNativeCapture: (ticket: object) => { live.delete(ticket); },
      } as unknown as Compositor;
      const run = () => proveCreativePartnerKeptComplementV1({ renderer, compiled, masks: [{ region, alpha8 }], signal: new AbortController().signal,
        isCurrent: () => { state.isCurrentCalls += 1; return state.isCurrentCalls <= state.stopAfter; } });
      return { run, state, result };
    };
    const ok = make();
    expect(await ok.run()).toBe(true);
    const batches = Math.ceil(tileCount / 8) * 2;
    expect(ok.state.batches).toBe(batches);
    expect(ok.state.singles).toBe(0);
    // About two full checks per batch read, not several per tile.
    expect(ok.state.isCurrentCalls).toBeLessThanOrEqual(batches + 12);
    for (let failBatch = 0; failBatch < batches; failBatch += 1) {
      const failed = make(); failed.state.failBatch = failBatch;
      expect(await failed.run()).toBe(false);
    }
    const leaked = make(); leaked.result[(10 * width + 1050) * 4 + 1] += 1; // last tile column, outside the mark
    expect(await leaked.run()).toBe(false);
    const stale = make(); stale.state.stopAfter = 8;
    expect(await stale.run()).toBe(false);
  });

  it('keeps a blur over a translucent photo above 3 MP on the GPU rules, with no CPU tile reads', async () => {
    const width = 2000, height = 1600;
    const source = createRasterLayer({ id: 'source', name: 'source', width, height });
    const adjustment = createAdjustmentLayer({ id: 'region-layer', name: 'region', width, height,
      effects: [{ id: 'blur', type: 'gaussian-blur', enabled: true, opacity: 1, params: { stdDevX: 4, stdDevY: 4 } }] });
    adjustment.hasMask = true;
    const document = createDocument({ name: 'big-translucent', width, height, layers: [source, adjustment] });
    const region = { ...creativeAssignmentRegionFixtureV1(), regionId: 'area', width, height, polarity: 'edit-inside' as const };
    const alpha8 = new Uint8Array(width * height); alpha8[0] = 255;
    const compiled = { code: 'compiled', document, strategy: 'masked-adjustment-v1',
      resourcePlan: [{ kind: 'mask-only', targetLayerId: adjustment.id, regionId: region.regionId }],
      proofStages: [{ adjustmentLayerId: adjustment.id, regionId: region.regionId }], affectedLayerIds: [], affectedEffectIds: [], nativeNodeCount: 0, proofRequirements: [] } as CreativeAssignmentCompiledV1;
    const rules: unknown[] = [];
    let cpuTileReads = 0;
    const live = new Set<object>();
    const renderer = {
      resources: { getMask: () => ({ width, height }) },
      deepColorReadbackSupported: () => true,
      invalidate: () => { live.clear(); },
      openCreativeNativeCapture: async () => { const ticket = { width, height, storage: 'rgba16f-float32' as const }; live.add(ticket); return ticket; },
      creativeNativeCaptureIsCurrent: (ticket: object) => live.has(ticket),
      verifyCreativeNativeComplementGpu: async (_before: object, _after: object, _coverage: unknown, options: Record<string, unknown>) => {
        rules.push({ reduce: options.allowMaskedAlphaReduction, increase: options.allowMaskedAlphaIncrease, range: options.allowMaskedAlphaRange });
        return true;
      },
      readCreativeNativeCaptureTileInto: async () => { cpuTileReads += 1; return false; },
      readCreativeNativeCaptureTilesInto: async () => { cpuTileReads += 1; return false; },
      releaseCreativeNativeCapture: (ticket: object) => { live.delete(ticket); },
    } as unknown as Compositor;
    expect(await proveCreativePartnerKeptComplementV1({ renderer, compiled, masks: [{ region, alpha8 }], sourceAllowsTranslucent: true,
      isCurrent: () => true, signal: new AbortController().signal })).toBe(true);
    expect(rules).toEqual([{ reduce: false, increase: false, range: true }]);
    expect(cpuTileReads).toBe(0);
  });
});

describe('selectionClipsKeptWork', () => {
  const size = { width: 2, height: 2 };
  const base = createRasterLayer({ id: 'base', name: 'Base', ...size });
  const overlay = createRasterLayer({ id: 'overlay', name: 'Overlay', ...size });
  const ask = (id: string, temperature: number, extra: Partial<Parameters<typeof createAdjustmentLayer>[0]> = {}) => createAdjustmentLayer({
    id, name: 'Ask', ...size, adjustmentSelection: 'ignore', ...extra,
    effects: [{ id: `${id}-e`, type: 'color-temperature', enabled: true, opacity: 1, params: { temperature, tint: 0 } }],
  });
  const doc = (layers: Parameters<typeof createDocument>[0]['layers']) => createDocument({ id: 'd', name: 'd', ...size, layers });

  it('needs no selection proof when the Keep only appends selection-ignoring Ask layers', () => {
    expect(selectionClipsKeptWork(doc([base, overlay, ask('cp-adj-1', 0.2)]), doc([base, overlay]))).toBe(false);
  });

  it('needs no selection proof for a second Keep that updates the first Keep\'s Ask layer in place', () => {
    const baseline = doc([base, overlay, ask('cp-adj-1', 0.2)]);
    expect(selectionClipsKeptWork(doc([base, overlay, ask('cp-adj-1', 0.5)]), baseline)).toBe(false);
    // ...or that drops an earlier selection-ignoring area layer while keeping whole-photo work.
    expect(selectionClipsKeptWork(doc([base, overlay, ask('cp-adj-1', 0.5)]), doc([base, overlay, ask('cp-adj-1', 0.2), ask('cp-area', 0.1)]))).toBe(false);
    // ...or that only drops that area layer, leaving the first look exactly as kept (layered and single-layer photos).
    expect(selectionClipsKeptWork(doc([base, overlay, ask('cp-adj-1', 0.2)]), doc([base, overlay, ask('cp-adj-1', 0.2), ask('cp-area', 0.1)]))).toBe(false);
    expect(selectionClipsKeptWork(doc([base]), doc([base, ask('cp-area', 0.1)]))).toBe(false);
  });

  it('still proves against the selection for anything else', () => {
    const baseline = doc([base, overlay]);
    expect(selectionClipsKeptWork(doc([base, overlay]), baseline)).toBe(true);
    expect(selectionClipsKeptWork(doc([base, overlay, ask('cp-adj-1', 0.2, { adjustmentSelection: undefined })]), baseline)).toBe(true);
    // A nested layer would wake its group, whose own effects follow the selection.
    const group = createGroupLayer({ id: 'group', name: 'Group', ...size });
    const nested = { ...ask('cp-adj-1', 0.2), parentId: 'group' };
    expect(doc([base, overlay, group, nested]).layers.at(-1)?.parentId).toBe('group');
    expect(selectionClipsKeptWork(doc([base, overlay, group, nested]), doc([base, overlay, group]))).toBe(true);
    expect(selectionClipsKeptWork(doc([{ ...base, opacity: 0.5 }, overlay, ask('cp-adj-1', 0.2)]), baseline)).toBe(true);
    // Removing a layer that followed the selection changes pixels outside it.
    expect(selectionClipsKeptWork(doc([base, ask('cp-adj-1', 0.2)]), baseline)).toBe(true);
    expect(selectionClipsKeptWork(doc([base, overlay, ask('base', 0.2)]), baseline)).toBe(true);
    expect(selectionClipsKeptWork(doc([base, overlay, ask('cp-adj-1', 0.2)]), undefined)).toBe(true);
  });
});
