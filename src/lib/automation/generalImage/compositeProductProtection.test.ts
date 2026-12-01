import { adaptResolveMatteForRunner } from '@/automationRuntime/generalImage/layerProgramFlow';
import { PNG } from 'pngjs';
import { describe, expect, it, vi } from 'vitest';
import { assertCompositeProductBytes, bindCompositeProductPreview, compositeProductPreviewCrop, hasCompositeProductPreview } from './compositeProductProtection';
import { buildLayerProgramOperationRaster, renderLayerProgramPublication } from './layerProgramKeep';
import { createLayerRenderCache, executeLayerProgram, type LayerProgramPartialListener } from './layerProgramRunner';
import type { LayerProgram, PartAtlas, PixelRect, Raster, RunSourceFn } from './layerProgramTypes';
import { projectWriteScope } from './matteExpr';
import { renderRetainedOperationRaster } from './operationPlanRunner';
import { preparePixels } from './pixelPreparation';
import { encodeGeneralImagePixels } from './pixels';
import { downsampleWholePhotoRgba } from './wholePhotoScale';

const nativeSize = { width: 465, height: 319 };
const workingSize = { width: 217, height: 149 };
const productBox = { x: 90, y: 30, width: 204, height: 216 };
const rect = (size: { width: number; height: number }) => ({ x: 0, y: 0, ...size });

function rectangle(area: PixelRect) {
  const mask = new Uint8Array(nativeSize.width * nativeSize.height);
  for (let y = area.y; y < area.y + area.height; y += 1) {
    mask.fill(255, y * nativeSize.width + area.x, y * nativeSize.width + area.x + area.width);
  }
  return mask;
}

const product = rectangle(productBox);
const independentInterior = rectangle({ x: 92, y: 32, width: 200, height: 212 });
const approved = rectangle({ x: 55, y: 165, width: 280, height: 120 });
const native: Raster = { ...nativeSize, data: new Uint8Array(nativeSize.width * nativeSize.height * 4).fill(255) };
for (let i = 0; i < product.length; i += 1) {
  // The lower product and the new floor have the same colour. The product's upper
  // grain disappears on the working grid, which makes dense native upsampling observable.
  const color = product[i] && Math.floor(i / nativeSize.width) < 170 ? 110 + i % 3 : 110;
  native.data.fill(color, i * 4, i * 4 + 3);
}
const working = { ...workingSize, data: downsampleWholePhotoRgba(native.data, native.width, native.height, workingSize.width, workingSize.height) };
const atlas: PartAtlas = {
  nativeSize, workingSize,
  getMask(ref, grid, roi) {
    const size = grid === 'working' ? workingSize : nativeSize;
    if (!('part' in ref)) return null;
    const mask = ref.part === 'product' ? product
      : ref.part === 'whole-photo' ? new Uint8Array(product.length).fill(255) : null;
    return mask && projectWriteScope(mask, nativeSize, size, roi ?? rect(size));
  },
  isReliable: () => true,
  listParts: () => ['product', 'whole-photo'],
  listPicks: () => [],
};
const program: LayerProgram = {
  programId: 'product-composite', sourceSha256: 'a'.repeat(64), steerEpoch: 0,
  pre: [
    { id: 'ground', kind: 'patch', source: { op: 'ground-composite', params: {} }, where: { part: 'whole-photo' }, detail: 'none' },
    { id: 'grade', kind: 'adjust', where: { part: 'whole-photo' }, node: { type: 'exposure', params: { exposure: 0.5 } } },
  ],
  post: [], reframe: null, intent: [], queries: [], attempts: [],
};

describe('native composite product protection', () => {
  it('protects a same-colour product at preview and Keep while permitting its neighbouring floor', async () => {
    const solver = vi.fn<RunSourceFn>((_source, crop) => ({
      ...crop, data: Uint8Array.from(crop.data, (value, i) => i % 4 === 3 ? value : 60),
    }));
    const partial = vi.fn<LayerProgramPartialListener>();
    const execution = await executeLayerProgram({
      program, atlas, cache: createLayerRenderCache(), target: 'preview', workingSource: working,
      resolveMatte: adaptResolveMatteForRunner(), runSource: solver, onPartialPreview: partial,
      writePermissionMask: { alpha: approved, size: nativeSize },
    });
    expect(solver).toHaveBeenCalledTimes(1);
    expect(partial).toHaveBeenCalledTimes(2);
    expect(partial.mock.calls.every(([frame]) => hasCompositeProductPreview(frame.pixels))).toBe(true);
    const operation = buildLayerProgramOperationRaster(execution);
    expect(operation.productInterior?.alpha).toEqual(independentInterior);
    const pixels = encodeGeneralImagePixels(execution.raster.width, execution.raster.height, execution.raster.data)!;
    bindCompositeProductPreview(pixels, operation.productInterior!);
    const viewport = rect(nativeSize);
    const png = await preparePixels({
      kind: 'nativeScaled', original: native.data, source: working.data, candidate: pixels,
      documentWidth: nativeSize.width, documentHeight: nativeSize.height, rect: viewport,
      product: compositeProductPreviewCrop(pixels, nativeSize, viewport),
    });
    const preview = new Uint8Array(PNG.sync.read(Buffer.from(png!)).data);
    const kept = renderLayerProgramPublication(native, operation.programSteps!, approved, operation.productInterior);
    const floor = (250 * native.width + 150) * 4;
    const productBase = (240 * native.width + 150) * 4;
    const outside = (250 * native.width + 48) * 4;
    expect(native.data[productBase]).toBe(native.data[floor]);
    for (const data of [preview, kept.after.data]) {
      assertCompositeProductBytes(native.data, data, independentInterior);
      expect(data[floor]).not.toBe(native.data[floor]);
      expect(data[outside]).toBe(native.data[outside]);
    }
    expect(kept.layers).toHaveLength(1);
    expect(kept.layers[0]).toMatchObject({ kind: 'adjust' });
  });

  it('uses actual selection crop dimensions when the atlas describes the full document', async () => {
    const scopedAtlas: PartAtlas = { ...atlas, nativeSize: { width: 1000, height: 902 } };
    const execution = await executeLayerProgram({
      program, atlas: scopedAtlas, cache: createLayerRenderCache(), target: 'preview', workingSource: working,
      resolveMatte: adaptResolveMatteForRunner(), writePermissionMask: { alpha: approved, size: nativeSize },
      runSource: (_source, crop) => ({ ...crop, data: new Uint8Array(crop.data.length).fill(210) }),
    });
    const operation = buildLayerProgramOperationRaster(execution);
    expect(operation.productInterior?.size).toEqual(nativeSize);
    const result = renderLayerProgramPublication(native, operation.programSteps!, approved, operation.productInterior).after;
    assertCompositeProductBytes(native.data, result.data, independentInterior);
  });

  it('lets a product exposure edit proceed when the request preserves its cast shadow', async () => {
    const execution = await executeLayerProgram({
      program: { ...program, pre: [{ ...program.pre[1]!, where: { part: 'product' } }] },
      atlas, cache: createLayerRenderCache(), target: 'preview', workingSource: working,
      goal: 'Make the product brighter. Keep the background and cast shadow unchanged.',
      resolveMatte: adaptResolveMatteForRunner(),
      runSource: () => { throw new Error('An exposure adjustment needs no raster source.'); },
    });
    expect(execution.productInterior).toBeUndefined();
    expect(execution.traces[0]?.changedPixels).toBeGreaterThan(0);
  });

  it.each([
    ['Brighten the product without changing the floor shadow.', 'grade'],
    ['Previous request: Blend the product into the room.\nFollow-up: Make the product brighter.', 'grade'],
    ['Match the locker colour to the navy swatch.', 'recolor'],
    ['Clean up the rough edges of the red sticker on the locker.', 'clean'],
  ])('renders ordinary product edits unchanged by composite wording at preview and native Keep (%s)', async (goal, edit) => {
    const layer = edit === 'grade' ? { ...program.pre[1]!, where: { part: 'product' } } as const : {
      id: edit, kind: 'patch', where: { part: edit === 'clean' ? 'mark' : 'product' }, detail: 'none',
      source: edit === 'clean' ? { fill: 'match-ring' } : { op: 'recolor-surface', params: {} },
    } as const;
    const mark = rectangle({ x: 125, y: 70, width: 35, height: 25 });
    const editAtlas: PartAtlas = {
      ...atlas,
      getMask(ref, grid, roi) {
        const size = grid === 'working' ? workingSize : nativeSize;
        return 'part' in ref && ref.part === 'mark'
          ? projectWriteScope(mark, nativeSize, size, roi ?? rect(size))
          : atlas.getMask(ref, grid, roi);
      },
      listParts: () => [...atlas.listParts(), 'mark'],
    };
    for (const target of ['preview', 'native-keep'] as const) {
      const run = (request: string) => executeLayerProgram({
        program: { ...program, pre: [layer] },
        atlas: editAtlas, cache: createLayerRenderCache(), target, workingSource: working, nativeSource: native,
        goal: request, resolveMatte: adaptResolveMatteForRunner(),
        runSource: (_source, crop) => ({
          ...crop, data: Uint8Array.from(crop.data, (value, i) => i % 4 === 3 ? value : 60),
        }),
      });
      const control = await run('Apply this edit.');
      const result = await run(goal);
      expect(control.traces[0]?.changedPixels).toBeGreaterThan(0);
      expect(result.traces[0]?.changedPixels).toBe(control.traces[0]?.changedPixels);
      expect(result.raster.data).toEqual(control.raster.data);
      expect(result.productInterior).toBeUndefined();
    }
  });

  it('restores source RGBA at the publication boundary even if a step drops its limit', async () => {
    const execution = await executeLayerProgram({
      program, atlas, cache: createLayerRenderCache(), target: 'preview', workingSource: working,
      resolveMatte: adaptResolveMatteForRunner(),
      runSource: (_source, crop) => ({ ...crop, data: new Uint8Array(crop.data.length).fill(210) }),
    });
    const operation = buildLayerProgramOperationRaster(execution);
    const corrupted = operation.programSteps!.map(step => step.kind === 'masked-patch'
      ? { ...step, patch: { ...step.patch, nativeWriteLimit: undefined } } : step);
    const unprotected = renderLayerProgramPublication(native, corrupted).after;
    expect(() => assertCompositeProductBytes(native.data, unprotected.data, independentInterior))
      .toThrow('Composite changed protected product pixels.');
    const published = renderLayerProgramPublication(native, corrupted, undefined, operation.productInterior);
    const batch = renderRetainedOperationRaster(native, { ...operation, programSteps: corrupted });
    assertCompositeProductBytes(native.data, published.after.data, independentInterior);
    assertCompositeProductBytes(native.data, batch.data, independentInterior);
    expect(published.layers.some(layer => layer.kind === 'raster')).toBe(true);
  });
});
