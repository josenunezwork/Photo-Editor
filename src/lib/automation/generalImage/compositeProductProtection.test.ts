import { createGeneralImageProgramWorkerSources } from '@/automationRuntime/generalImage/generalImageProgramWorkerSources';
import { adaptResolveMatteForRunner } from '@/automationRuntime/generalImage/layerProgramFlow';
import { PNG } from 'pngjs';
import { describe, expect, it, vi } from 'vitest';
import { encodeLinear, SRGB8_TO_LINEAR } from '@/lib/marketplace/color';
import { assertCompositeProductBytes, bindCompositeProductPreview, compositeProductCore, compositeProductPreviewCrop, hasCompositeProductPreview, restoreCompositeProduct } from './compositeProductProtection';
import { buildLayerProgramOperationRaster, renderLayerProgramPublication, renderNativeLayerProgramPublication } from './layerProgramKeep';
import { createLayerRenderCache, executeLayerProgram, type LayerProgramPartialListener } from './layerProgramRunner';
import type { Layer, LayerProgram, PartAtlas, PixelRect, Raster, RunSourceFn } from './layerProgramTypes';
import { projectWriteScope } from './matteExpr';
import { renderRetainedOperationRaster } from './operationPlanRunner';
import { preparePixels } from './pixelPreparation';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from './pixels';
import type { GeneralImageWorkerPort } from './types';
import { buildTier0SceneModel, createScenePartMaskHandle } from './sceneModel';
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
    expect(operation.productInterior?.alpha).toEqual(product);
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
      assertCompositeProductBytes(native.data, data, product);
      expect(data[floor]).not.toBe(native.data[floor]);
      expect(data[outside]).toBe(native.data[outside]);
    }
    expect(kept.layers).toHaveLength(1);
    expect(kept.layers[0]).toMatchObject({ kind: 'adjust' });
  });

  it.each([
    { legacyBox: false, label: 'cabinet' },
    { legacyBox: true, label: 'cabinet' },
    { legacyBox: false, label: 'surface-mounted cabinet' },
  ])('keeps $label exact and edits the floor between its legs (legacy box: $legacyBox)', async ({ legacyBox, label }) => {
    const size = { width: 100, height: 100 };
    const pixel = (x: number, y: number) => y * size.width + x;
    const subject = new Uint8Array(10000);
    const room: Raster = { ...size, data: new Uint8Array(40000) };
    for (let y = 0; y < size.height; y++) {
      for (let x = 0; x < size.width; x++) {
        const i = pixel(x, y);
        const cabinet = x >= 24 && x < 76 && y >= 16 && y < 82
          && (y < 64 || x < 32 || x >= 68);
        subject[i] = cabinet ? 255 : 0;
        const rgb = cabinet ? [82, 106, 144] : y > 62 ? [204, 200, 195] : x < 47 ? [170, 145, 130] : [72, 80, 90];
        room.data.set([...rgb, 255], i * 4);
      }
    }
    for (const size of [{ width: 100, height: 100 }, { width: 200, height: 200 }, { width: 201, height: 203 }]) {
      const scene = buildTier0SceneModel({
        pixels: encodeGeneralImagePixels(room.width, room.height, room.data)!, nativeSize: size, documentRevision: 'room',
        tools: { segmentText: async () => [{ ...room, alpha: subject, score: 0.99, scoreKind: 'detector-confidence', regionId: 'cabinet', label }] },
      })!;
      expect(scene.hasPart('product')).toBe(false);
      expect((await scene.groundPartQuery('cabinet', { kind: 'find', noun: label, count: 'one' })).status).toBe('resolved');
      expect(scene.getPart('cabinet')?.kind).toBe('custom');
      expect(scene.getPart('cabinet')?.label).toBe(label);
      const floor = Uint8Array.from(subject, (value, i) => !value && i >= 63 * room.width ? 255 : 0);
      scene.registerPart({ ...scene.getPart('cabinet')!, name: 'floor', kind: 'floor', label: 'Floor',
        mask: createScenePartMaskHandle({ workingAlpha: floor, working: room, native: size }),
      });
      const roomProgram: LayerProgram = { ...program, pre: [
        {
          id: 'ground', kind: 'patch', source: { op: 'ground-composite', params: legacyBox
            ? { left: 2400, top: 1600, right: 7600, bottom: 8200, contact: 0.7, harmonize: 0 }
            : { contact: 0.7, harmonize: 0 } },
          where: { minus: [{ part: 'whole-photo' }, { part: 'cabinet' }] }, detail: 'none',
        },
        ...(legacyBox ? [program.pre[1]!] : []),
      ] };
      const source = { ...encodeGeneralImagePixels(room.width, room.height, room.data)!, id: 'source', name: 'Room', role: 'source' as const };
      const unavailable = async (): Promise<never> => { throw new Error('Only the local floor solver is used.'); };
      const runLayerSource = vi.fn<NonNullable<GeneralImageWorkerPort['runLayerSource']>>(async request => {
        if (request.kind !== 'ground-composite') throw new Error('Expected the floor solver.');
        expect(request.crop.width).toBe(room.width);
        expect(request.crop.height).toBe(room.height);
        expect(Buffer.compare(Buffer.from(request.subjectAlpha8Base64, 'base64'), subject)).toBe(0);
        expect(Buffer.compare(Buffer.from(request.floorAlpha8Base64, 'base64'), floor)).toBe(0);
        const rgba = decodeGeneralImagePixels(request.crop)!;
        for (let i = 0; i < floor.length; i++) {
          if (floor[i]) rgba.fill(60, i * 4, i * 4 + 3);
        }
        return { kind: 'pixels', pixels: encodeGeneralImagePixels(room.width, room.height, rgba)!,
          summary: 'Floor shadow', measurements: { groundApplied: 1 } };
      });
      const solver = createGeneralImageProgramWorkerSources({
        runLayerSource, status: unavailable, propose: unavailable, experiment: unavailable, imageEdit: unavailable, cancel: unavailable,
      }, { source, workingBytes: room.data, nativeSize: size, assets: [source], layerSources: ['ground-composite'],
        sceneModel: scene, taskId: 'room', signal: new AbortController().signal, dispatchGenerativeSource: unavailable,
      });
      const execution = await executeLayerProgram({
        program: roomProgram, atlas: scene.toPartAtlas(), cache: createLayerRenderCache(), target: 'preview',
        workingSource: room, resolveMatte: adaptResolveMatteForRunner(), runSource: solver,
      });
      expect(runLayerSource).toHaveBeenCalledOnce();
      assertCompositeProductBytes(room.data, execution.raster.data, subject);
      expect(execution.raster.data[pixel(50, 74) * 4]).not.toBe(room.data[pixel(50, 74) * 4]);
      const operation = buildLayerProgramOperationRaster(execution);
      const input = { ...size, data: new Uint8Array(size.width * size.height * 4) };
      const truth = new Uint8Array(size.width * size.height);
      for (let y = 0; y < size.height; y++) {
        for (let x = 0; x < size.width; x++) {
          const source = pixel(Math.floor((x + 0.5) * room.width / size.width), Math.floor((y + 0.5) * room.height / size.height));
          const dest = y * size.width + x;
          truth[dest] = subject[source]!;
          input.data.set(room.data.subarray(source * 4, source * 4 + 4), dest * 4);
        }
      }
      const kept = renderLayerProgramPublication(input, operation.programSteps!, undefined, operation.productInterior).after;
      assertCompositeProductBytes(input.data, kept.data, truth);
      const betweenLegs = (Math.floor(size.height * 0.74) * size.width + Math.floor(size.width * 0.5)) * 4;
      expect(kept.data[betweenLegs]).not.toBe(input.data[betweenLegs]);
    }
  });

  it.each([1, 2, 2.01, 4])('preserves every handle and floor-coloured base pixel through Keep at %sx', async scale => {
    const preview = { width: 150, height: 150 };
    const size = { width: Math.floor(preview.width * scale), height: Math.round(preview.height * scale) + (scale === 2.01 ? 1 : 0) };
    const truth = new Uint8Array(size.width * size.height);
    const original = { ...size, data: new Uint8Array(truth.length * 4).fill(255) };
    const workingAlpha = new Uint8Array(preview.width * preview.height);
    const workingRaster = { ...preview, data: new Uint8Array(workingAlpha.length * 4).fill(255) };
    const handle = (x: number, y: number) => x >= 122 && x < 136 && y >= 55 && y < 57;
    const cabinet = (x: number, y: number) => x >= 20 && x < 122 && y >= 15 && y < 117;
    for (const [raster, subject] of [[original, truth], [workingRaster, workingAlpha]] as const) {
      for (let y = 0; y < raster.height; y++) {
        for (let x = 0; x < raster.width; x++) {
          const wx = Math.floor((x + 0.5) * preview.width / raster.width);
          const wy = Math.floor((y + 0.5) * preview.height / raster.height);
          const i = y * raster.width + x;
          subject[i] = handle(wx, wy) || cabinet(wx, wy) ? 255 : 0;
          const v = handle(wx, wy) ? 45 + x % 31 : cabinet(wx, wy) && wy < 115 ? 90 : wy >= 115 ? 204 : 244;
          raster.data.fill(v, i * 4, i * 4 + 3);
        }
      }
    }
    const sceneAtlas: PartAtlas = {
      ...atlas, nativeSize: size, workingSize: preview,
      getMask(ref, grid, roi) {
        if (!('part' in ref)) return null;
        const dimensions = grid === 'working' ? preview : size;
        const matte = grid === 'working' ? workingAlpha : truth;
        if (ref.part === 'whole-photo') return new Uint8Array((roi ?? dimensions).width * (roi ?? dimensions).height).fill(255);
        return ref.part === 'product' ? projectWriteScope(matte, dimensions, dimensions, roi ?? rect(dimensions)) : null;
      },
    };
    const solver = vi.fn<RunSourceFn>((_source, crop) => ({
      ...crop, data: Uint8Array.from(crop.data, (value, i) => {
        const at = Math.floor(i / 4);
        const x = crop.roi.x + at % crop.width;
        const y = crop.roi.y + Math.floor(at / crop.width);
        return i % 4 === 3 || workingAlpha[y * preview.width + x] ? value : value - 40;
      }),
    }));
    const execution = await executeLayerProgram({
      program: { ...program, pre: [program.pre[0]!] }, atlas: sceneAtlas, cache: createLayerRenderCache(), target: 'preview',
      workingSource: workingRaster, resolveMatte: adaptResolveMatteForRunner(), runSource: solver,
    });
    expect(solver).toHaveBeenCalledOnce();
    assertCompositeProductBytes(workingRaster.data, execution.raster.data, workingAlpha);
    const operation = buildLayerProgramOperationRaster(execution);
    expect(operation.productInterior?.alpha.some((value, i) => value !== truth[i])).toBe(false);
    const kept = renderLayerProgramPublication(original, operation.programSteps!, undefined, operation.productInterior).after;
    assertCompositeProductBytes(original.data, kept.data, truth);
    expect(kept.data[(size.height - 2) * size.width * 4]).toBeLessThan(original.data[(size.height - 2) * size.width * 4]!);
  });

  it.each([{ width: 150, height: 150 }, { width: 300, height: 300 }, { width: 301, height: 303 }])(
    'grades the entire first floor ring through the scene atlas at $width × $height', async size => {
      const preview = { width: 150, height: 150 };
      const workingAlpha = new Uint8Array(preview.width * preview.height);
      const studio = { ...preview, data: new Uint8Array(workingAlpha.length * 4).fill(255) };
      for (let y = 0; y < preview.height; y++) {
        for (let x = 0; x < preview.width; x++) {
          const i = y * preview.width + x;
          const subject = x >= 20 && x < 122 && y >= 15 && y < 117;
          workingAlpha[i] = subject ? 255 : 0;
          studio.data.fill(subject ? 85 : 244, i * 4, i * 4 + 3);
        }
      }
      const scene = buildTier0SceneModel({
        pixels: encodeGeneralImagePixels(preview.width, preview.height, studio.data)!, nativeSize: size, documentRevision: 'studio',
      })!;
      scene.registerPart({ ...scene.getPart('product')!,
        mask: createScenePartMaskHandle({ workingAlpha, working: preview, native: size }),
      });
      const sceneAtlas = scene.toPartAtlas();
      const solver = vi.fn<RunSourceFn>((_source, crop) => crop);
      const gradingProgram = { ...program, pre: [program.pre[0]!, {
        id: 'floor-grade', kind: 'adjust' as const, where: { part: 'whole-photo' },
        node: { type: 'exposure' as const, params: { exposure: -0.45 } },
      }] };
      const execution = await executeLayerProgram({
        program: gradingProgram, atlas: sceneAtlas, cache: createLayerRenderCache(), target: 'preview',
        workingSource: studio, resolveMatte: adaptResolveMatteForRunner(), runSource: solver,
      });
      expect(solver).toHaveBeenCalledOnce();
      for (let x = 25; x < 117; x++) expect(execution.raster.data[(117 * preview.width + x) * 4]).toBeLessThan(244);
      const original = { ...size, data: new Uint8Array(size.width * size.height * 4).fill(255) };
      const truth = new Uint8Array(size.width * size.height);
      const floorRing: number[] = [];
      for (let y = 0; y < size.height; y++) {
        for (let x = 0; x < size.width; x++) {
          const wx = Math.floor((x + 0.5) * preview.width / size.width);
          const wy = Math.floor((y + 0.5) * preview.height / size.height);
          const i = y * size.width + x;
          truth[i] = workingAlpha[wy * preview.width + wx]!;
          original.data.fill(truth[i] ? 85 : 244, i * 4, i * 4 + 3);
          if (wy === 117 && wx >= 25 && wx < 117) floorRing.push(i);
        }
      }
      const operation = buildLayerProgramOperationRaster(execution);
      const kept = renderLayerProgramPublication(original, operation.programSteps!, undefined, operation.productInterior).after;
      assertCompositeProductBytes(original.data, kept.data, truth);
      const shadowOnly = renderLayerProgramPublication(original, operation.programSteps!.filter(step => step.kind !== 'adjust'),
        undefined, operation.productInterior).after;
      expect(floorRing.filter(i => kept.data[i * 4]! < shadowOnly.data[i * 4]!).length).toBe(floorRing.length);
    },
  );

  it.each(['bloated matte', 'unreliable matte', 'enclosed mask defect', 'explicit aperture'] as const)(
    'preserves the actual product and allows explicit halo cleanup with a %s', async defect => {
      const workingSize = { width: 120, height: 120 };
      const truth = new Uint8Array(workingSize.width * workingSize.height);
      const apparent = new Uint8Array(truth.length);
      const pixels = { ...workingSize, data: new Uint8Array(truth.length * 4).fill(255) };
      for (let y = 0; y < workingSize.height; y++) {
        for (let x = 0; x < workingSize.width; x++) {
          const i = y * workingSize.width + x;
          const subject = x >= 25 && x < 95 && y >= 20 && y < 95;
          const halo = defect === 'bloated matte' && x >= 19 && x < 101 && y >= 14 && y < 101;
          const hole = (defect === 'enclosed mask defect' || defect === 'explicit aperture') && x >= 52 && x < 62 && y >= 74 && y < 84;
          truth[i] = subject && !(hole && defect === 'explicit aperture') ? 255 : 0;
          apparent[i] = halo || subject && !hole && (defect !== 'unreliable matte' || y < 55) ? 255 : 0;
          pixels.data.fill(truth[i] ? 85 : halo ? 252 : 226, i * 4, i * 4 + 3);
        }
      }
      for (const size of [workingSize, { width: 240, height: 240 }, { width: 241, height: 243 }]) {
        const scene = buildTier0SceneModel({
          pixels: encodeGeneralImagePixels(pixels.width, pixels.height, pixels.data)!, nativeSize: size, documentRevision: 'studio-matte',
        })!;
        const product = scene.getPart('product')!;
        const mask = (workingAlpha: Uint8Array) => createScenePartMaskHandle({ workingAlpha, working: workingSize, native: size });
        scene.registerPart({ ...product, mask: mask(apparent), ...(defect === 'unreliable matte' ? { unreliable: true } : {}) });
        if (defect === 'bloated matte' || defect === 'unreliable matte') {
          scene.registerPart({ ...product, name: 'confirmed-subject', mask: mask(truth) });
        }
        const sceneAtlas = scene.toPartAtlas();
        const haloGrade = {
          id: 'halo-grade', kind: 'adjust' as const, where: { not: { part: 'confirmed-subject' } },
          node: { type: 'exposure' as const, params: { exposure: -0.75 } },
        };
        const solver = vi.fn<RunSourceFn>((_source, crop) => ({
          ...crop, data: Uint8Array.from(crop.data, (value, i) =>
            i % 4 === 3 || (defect === 'bloated matte' && value !== 252) ? value : Math.max(0, value - 20)),
        }));
        const ground = program.pre[0]!;
        const pre = defect === 'bloated matte' ? [haloGrade, ground] : defect === 'explicit aperture'
          ? [ground, { ...haloGrade, where: { holesOf: { part: 'product' } } }] : [ground];
        const execution = await executeLayerProgram({
          program: { ...program, pre },
          atlas: sceneAtlas, cache: createLayerRenderCache(), target: 'preview',
          workingSource: pixels, resolveMatte: adaptResolveMatteForRunner(), runSource: solver,
        });
        expect(solver).toHaveBeenCalledOnce();
        assertCompositeProductBytes(pixels.data, execution.raster.data, truth);
        const operation = buildLayerProgramOperationRaster(execution);
        const native = { ...size, data: new Uint8Array(size.width * size.height * 4) };
        const nativeTruth = new Uint8Array(size.width * size.height);
        const haloPixels: number[] = [];
        for (let y = 0; y < size.height; y++) {
          for (let x = 0; x < size.width; x++) {
            const wx = Math.floor((x + 0.5) * workingSize.width / size.width);
            const wy = Math.floor((y + 0.5) * workingSize.height / size.height);
            const si = wy * workingSize.width + wx;
            const di = y * size.width + x;
            nativeTruth[di] = truth[si]!;
            native.data.set(pixels.data.subarray(si * 4, si * 4 + 4), di * 4);
            if (defect === 'bloated matte' && apparent[si] && !truth[si]) haloPixels.push(di);
          }
        }
        const kept = renderLayerProgramPublication(native, operation.programSteps!, undefined, operation.productInterior).after;
        assertCompositeProductBytes(native.data, kept.data, nativeTruth);
        if (defect === 'explicit aperture') {
          const i = Math.floor(79 * size.height / workingSize.height) * size.width + Math.floor(57 * size.width / workingSize.width);
          expect(kept.data[i * 4]).toBeLessThan(native.data[i * 4]!);
        }
        if (defect === 'bloated matte') {
          expect(haloPixels.length).toBeGreaterThan(0);
          expect(haloPixels.filter(i => kept.data[i * 4]! < native.data[i * 4]!).length).toBe(haloPixels.length);
        }
      }
    },
  );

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
    assertCompositeProductBytes(native.data, result.data, rectangle({ x: 92, y: 32, width: 200, height: 212 }));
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
    const layer: Layer = edit === 'grade' ? { ...program.pre[1]!, where: { part: 'product' } } : {
      id: edit, kind: 'patch', where: { part: edit === 'clean' ? 'mark' : 'product' }, detail: 'none',
      source: edit === 'clean' ? { fill: 'match-ring' } : { op: 'recolor-surface', params: {} },
    };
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
      expect(result.raster.data.some((value, i) => value !== control.raster.data[i])).toBe(false);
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
    const signal = new AbortController().signal;
    const unprotected = (await renderNativeLayerProgramPublication(native, corrupted, signal)).after;
    expect(() => assertCompositeProductBytes(native.data, unprotected.data, product))
      .toThrow('Composite changed protected product pixels.');
    const published = await renderNativeLayerProgramPublication(native, corrupted, signal, undefined, operation.productInterior);
    const batch = renderRetainedOperationRaster(native, { ...operation, programSteps: corrupted });
    assertCompositeProductBytes(native.data, published.after.data, product);
    assertCompositeProductBytes(native.data, batch.data, product);
    expect(published.layers.some(layer => layer.kind === 'raster')).toBe(true);
  });
});

describe('composite product rim defringe', () => {
  const size = { width: 48, height: 48 };
  const light = [240, 240, 240];
  const lin = (v: number) => SRGB8_TO_LINEAR[v]!;
  const floorAt = (x: number, y: number) => [28 + (x * 7 + y * 3) % 5, 30 + (x + y) % 3, 36];
  const productAt = (x: number, y: number) => {
    // Crisp interior lettering; a flat band near the edge.
    const r = Math.hypot(x + 0.5 - 24, y + 0.5 - 24);
    return r < 6 && x % 4 < 2 ? [190, 70, 60] : [150, 40, 40];
  };
  const coverage = new Float64Array(size.width * size.height);
  for (let y = 0; y < size.height; y++) {
    for (let x = 0; x < size.width; x++) {
      let inside = 0;
      for (let sy = 0; sy < 4; sy++) for (let sx = 0; sx < 4; sx++) {
        if (Math.hypot(x + (sx + 0.5) / 4 - 24, y + (sy + 0.5) / 4 - 24) < 12.4) inside++;
      }
      coverage[y * size.width + x] = inside / 16;
    }
  }
  const solid = Uint8Array.from(coverage, a => a > 0 ? 255 : 0);
  const mix = (a: number, f: number[], b: number[]) => f.map((c, k) => encodeLinear(a * lin(c) + (1 - a) * lin(b[k]!)));
  const build = (background: (x: number, y: number) => number[]) => {
    const data = new Uint8Array(size.width * size.height * 4);
    for (let y = 0; y < size.height; y++) {
      for (let x = 0; x < size.width; x++) {
        const i = y * size.width + x;
        data.set([...mix(coverage[i]!, productAt(x, y), background(x, y)), 255], i * 4);
      }
    }
    return data;
  };
  // Product photographed on a light backdrop: its anti-aliased rim carries the light colour.
  const studio = { ...size, data: build(() => light) };
  const truth = build(floorAt);
  // The floor solver replaced every exterior pixel; the matte kept the rim at its studio colour.
  const placed = studio.data.slice();
  for (let i = 0; i < solid.length; i++) if (!solid[i]) placed.set(truth.subarray(i * 4, i * 4 + 4), i * 4);
  const rim = [...solid.keys()].filter(i => solid[i] && coverage[i]! < 1);
  const rimError = (data: Uint8Array) => rim.reduce((sum, i) => sum
    + Math.abs(data[i * 4]! - truth[i * 4]!) + Math.abs(data[i * 4 + 1]! - truth[i * 4 + 1]!) + Math.abs(data[i * 4 + 2]! - truth[i * 4 + 2]!), 0) / rim.length / 3;
  const halo = (data: Uint8Array) => rim.filter(i => data[i * 4 + 1]! > 60).length;

  it('unmixes a light studio rim against the new dark floor while the eroded core stays byte-identical', () => {
    expect(rim.length).toBeGreaterThan(40);
    expect(halo(placed)).toBeGreaterThan(20);
    // Keep may reconstruct the product region from a graded raster; the core must come back exact.
    const graded = placed.map((value, i) => i % 4 === 3 ? value : Math.max(0, value - 25));
    const kept = restoreCompositeProduct(studio, { ...size, data: graded }, { size, alpha: solid }).data;
    expect(halo(kept)).toBe(0);
    expect(rimError(kept)).toBeLessThan(rimError(placed) * 0.15);
    const core = compositeProductCore(solid, size);
    expect(core.filter(Boolean).length).toBeGreaterThan(300);
    assertCompositeProductBytes(studio.data, kept, core);
    for (let i = 0; i < solid.length; i++) if (!solid[i]) expect(kept[i * 4]).toBe(graded[i * 4]);
  });

  it('changes nothing when the background behind the rim is unchanged', () => {
    const kept = restoreCompositeProduct(studio, { ...size, data: studio.data.slice() }, { size, alpha: solid }).data;
    expect(Buffer.compare(Buffer.from(kept), Buffer.from(studio.data))).toBe(0);
  });

  it('is idempotent and matches between preview and native Keep', async () => {
    const productAtlas: PartAtlas = {
      nativeSize: size, workingSize: size,
      getMask(ref, _grid, roi) {
        if (!('part' in ref)) return null;
        const mask = ref.part === 'product' ? solid : ref.part === 'whole-photo' ? new Uint8Array(solid.length).fill(255) : null;
        return mask && projectWriteScope(mask, size, size, roi ?? rect(size));
      },
      isReliable: () => true,
      listParts: () => ['product', 'whole-photo'],
      listPicks: () => [],
    };
    const solver = vi.fn<RunSourceFn>((_source, crop) => ({
      ...crop, data: Uint8Array.from(crop.data, (value, i) => {
        const at = Math.floor(i / 4);
        const x = crop.roi.x + at % crop.width;
        const y = crop.roi.y + Math.floor(at / crop.width);
        return i % 4 === 3 ? value : floorAt(x, y)[i % 4]!;
      }),
    }));
    const execution = await executeLayerProgram({
      program: { ...program, pre: [program.pre[0]!] }, atlas: productAtlas, cache: createLayerRenderCache(), target: 'preview',
      workingSource: studio, resolveMatte: adaptResolveMatteForRunner(), runSource: solver,
    });
    expect(solver).toHaveBeenCalledOnce();
    const preview = execution.raster.data;
    expect(halo(preview)).toBe(0);
    expect(rimError(preview)).toBeLessThan(rimError(placed) * 0.15);
    assertCompositeProductBytes(studio.data, preview, compositeProductCore(solid, size));
    const operation = buildLayerProgramOperationRaster(execution);
    const kept = renderLayerProgramPublication(studio, operation.programSteps!, undefined, operation.productInterior).after.data;
    expect(Buffer.compare(Buffer.from(kept), Buffer.from(preview))).toBe(0);
    const again = restoreCompositeProduct(studio, { ...size, data: kept }, operation.productInterior!).data;
    expect(Buffer.compare(Buffer.from(again), Buffer.from(kept))).toBe(0);
  });
});
