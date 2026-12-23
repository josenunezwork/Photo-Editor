import { downsampleWholePhotoRgba } from './wholePhotoScale';
import { adaptResolveMatteForRunner, measureLayerProgramExecution } from '@/automationRuntime/generalImage/layerProgramFlow';
import { describe, expect, it, vi } from 'vitest';
import { measureOutsideMatteMaxDelta } from './detailTransfer';
import { generalImageFrameMarginPixels, generalImageFramePreviewSize } from './framing';
import { applyAdjustmentNodeToRaster } from './layerProgramAdjustments';
import { parseLayerProgram } from './layerProgramContract';
import { GENERAL_IMAGE_LAYER_PROGRAM_COPY as COPY } from './layerProgramCopy';
import {
  LayerSourceRefusedError,
  applyLayerBlend,
  applyLayerPhotoResize,
  applyLayerReframe,
  createLayerProgramRenderer,
  renderNativeLayerRoi,
  createLayerRenderCache,
  computeRasterDigest,
  emitFencedPartialPreview,
  executeLayerProgram,
  independentLayerProgramSuffix,
  planLayerFrameExpansion,
  reframeLayerProgramAtlas,
  reframeLayerProgramPermission,
} from './layerProgramRunner';
import { buildLayerProgramOperationRaster, issueLayerProgramFrameKeep, renderLayerProgramPublication } from './layerProgramKeep';
import { renderRetainedOperationRaster } from './operationPlanRunner';
import { evaluateProgramMeasuredChecks, measureFrameMarginsCheck, REFRAME_LAYER_ID } from './measuredVerification';
import {
  createSteerEpochFence,
  diffLayerPrograms,
  listSteerableControls,
  steerProgramParam,
  steerProgramStrengthFromBase,
} from './layerProgramSteering';
import type {
  LayerProgram,
  MatteExpr,
  PartAtlas,
  PartRef,
  PixelRect,
  Raster,
  ResolveMatteFn,
  RunSourceFn,
  Source,
} from './layerProgramTypes';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from './pixels';
import { createLargeDocumentHost } from '@/test/generalImageNativeCanvasFixture';
import { useEditorStore } from '@/state/editorStore';
import { extractMatteCrop, projectWriteScope, resolveMatte } from './matteExpr';
import { groundedMarkWriteScope } from './matteWriteScope';
import { runSource } from './sources';
import { fitSmoothSurface, renderSmoothSurface } from './sources/fillSource';
import { registerMarkCollar } from './markCollarRepair';
import { registerPaidMarkSource } from './paidMarkFootprint';

function makePhoto(width: number, height: number): Raster {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const p = (y * width + x) * 4;
      data[p] = 70 + ((x * 3) % 80);
      data[p + 1] = 85 + ((y * 2) % 70);
      data[p + 2] = 100 + (((x + y) * 2) % 60);
      data[p + 3] = 255;
    }
  }
  return { width, height, data };
}

function rectMask(width: number, height: number, rect: PixelRect): Uint8Array {
  const mask = new Uint8Array(width * height);
  for (let y = rect.y; y < rect.y + rect.height; y += 1) {
    for (let x = rect.x; x < rect.x + rect.width; x += 1) {
      if (x >= 0 && x < width && y >= 0 && y < height) mask[y * width + x] = 255;
    }
  }
  return mask;
}

it('replays a chosen global adjustment after a cached patch and refuses a cache miss before it', async () => {
  const source = makePhoto(32, 24);
  const atlas = makeTestAtlas(source, {
    mark: { x: 3, y: 5, width: 9, height: 6 },
    'whole-photo': { x: 0, y: 0, width: source.width, height: source.height },
  });
  const patch = { id: 'mark', kind: 'patch', where: { part: 'mark' }, source: { fill: [50, 70, 90] }, detail: 'none' } as const;
  const tone = { id: 'tone', kind: 'adjust', where: { part: 'whole-photo' },
    node: { type: 'exposure', params: { exposure: 0.5, blackLevel: 0 } } } as const;
  const prefix: LayerProgram = {
    programId: 'mark', sourceSha256: 'a'.repeat(64), steerEpoch: 0,
    pre: [patch], post: [], reframe: null, intent: [], queries: [], attempts: [],
  };
  const program = { ...prefix, post: [tone] };
  const sourceCall = vi.fn(runSource);
  const input = { workingSource: source, atlas, resolveMatte: adaptResolveMatteForRunner(), runSource: sourceCall, target: 'preview' as const };
  const cache = createLayerRenderCache();
  const beforeTone = await executeLayerProgram({ ...input, cache, program: prefix });
  const replay = { cacheOnly: true, replaySuffixAfter: patch.id };
  const result = await executeLayerProgram({ ...input, cache, program, ...replay });
  expect(result.traces.map(trace => [trace.layerId, trace.fromCache])).toEqual([['mark', true], ['tone', false]]);
  expect(result.raster.data).not.toEqual(beforeTone.raster.data);
  expect(result.retainedAdjustments).toHaveLength(1);
  await expect(executeLayerProgram({ ...input, program, cache: createLayerRenderCache(), ...replay })).rejects.toThrow('no longer cached');
  for (const dependent of [
    { ...program, post: [{ ...tone, where: { part: 'mark' } }] },
    { ...program, post: [{ ...patch, id: 'another-patch' }] },
    { ...program, reframe: { kind: 'perspective', width: 0, height: 0 } as const },
    { ...program, reframe: { kind: 'frame', width: 48, height: 28, square: false,
      margin: null, marginPixels: null, padding: [200, 200, 200], subject: { part: 'mark' } } as const },
  ]) {
    expect(independentLayerProgramSuffix(dependent, patch.id)).toBeNull();
    await expect(executeLayerProgram({ ...input, program: dependent, cache, ...replay })).rejects.toThrow('cannot be replayed independently');
  }
  expect(sourceCall).toHaveBeenCalledOnce();
});

// A bright photo clips to the same white bytes after either lift, yet the editor holds different values behind them.
it.each(['preview', 'native-keep'] as const)('draws adjustments in a row the same from a cache as cold (%s)', async target => {
  const photo = makePhoto(32, 24);
  const source = { ...photo, data: photo.data.map((value, i) => i % 4 === 3 ? 255 : 150 + (value >> 1)) };
  const atlas = makeTestAtlas(source, {
    mark: { x: 3, y: 5, width: 9, height: 6 },
    'whole-photo': { x: 0, y: 0, width: source.width, height: source.height },
  });
  const tone = (id: string, type: 'exposure' | 'clarity', params: Record<string, number>) =>
    ({ id, kind: 'adjust', where: { part: 'whole-photo' }, node: { type, params } }) as const;
  const patch = { id: 'mark', kind: 'patch', where: { part: 'mark' }, source: { fill: [50, 70, 90] }, detail: 'none' } as const;
  const program = (lift: number, steps: number): LayerProgram => ({
    programId: 'tones', sourceSha256: 'a'.repeat(64), steerEpoch: 0, reframe: null, intent: [], queries: [], attempts: [],
    pre: [tone('lift', 'exposure', { exposure: lift }), patch, tone('clear', 'clarity', { radius: 4, amount: 0.4 }),
      tone('lower', 'exposure', { exposure: -2 })].slice(0, steps),
    post: [],
  });
  const run = (lift: number, steps: number, cache = createLayerRenderCache()) => executeLayerProgram({
    program: program(lift, steps), cache, workingSource: source, atlas, resolveMatte: adaptResolveMatteForRunner(), runSource, target,
  });
  expect((await run(3, 1)).outputDigest).toBe((await run(4, 1)).outputDigest);
  const cache = createLayerRenderCache();
  const seen = new Set<string>();
  // Growing, shrinking and repeating the program meets each layer drawn as the last one and as one of several.
  for (const [lift, steps] of [[3, 1], [3, 2], [3, 3], [3, 4], [4, 4], [3, 4], [4, 3], [4, 4], [4, 4]] as const) {
    const [cached, cold] = [await run(lift, steps, cache), await run(lift, steps)];
    expect(cached.raster.data).toEqual(cold.raster.data);
    if (steps === 4) seen.add(cold.outputDigest);
    if (target === 'native-keep') {
      expect(renderRetainedOperationRaster(source, buildLayerProgramOperationRaster(cold)).data).toEqual(cold.raster.data);
    }
  }
  expect(seen.size).toBe(2);
  const again = await run(4, 4, cache);
  expect(again.cacheHits).toBeGreaterThan(target === 'preview' ? 3 : 0);
  // What a run drew is a photo like any other to the next one: its bytes, as after a save and reopen.
  const reopened = { ...again.raster, data: again.raster.data.slice() };
  const lower = { steps: [], tone: [], programSteps: buildLayerProgramOperationRaster(again).programSteps!.slice(-1) };
  expect(renderRetainedOperationRaster(again.raster, lower).data).toEqual(renderRetainedOperationRaster(reopened, lower).data);
});

it.each(['preview', 'native-keep'] as const)('reads a patch over a brightened photo as one even layer, whichever bytes it wrote (%s)', async target => {
  const size = { width: 24, height: 16 };
  const source = { ...size, data: new Uint8Array(size.width * size.height * 4).fill(230).map((value, i) => i % 4 === 3 ? 255 : value) };
  const roi = { x: 4, y: 3, width: 12, height: 8 };
  const atlas = makeTestAtlas(size, { mark: roi, 'whole-photo': { x: 0, y: 0, ...size } });
  const tone = (id: string, exposure: number, opacity = 1) =>
    ({ id, kind: 'adjust', where: { part: 'whole-photo' }, node: { type: 'exposure', params: { exposure }, opacity } }) as const;
  const patch = { id: 'mark', kind: 'patch', where: { part: 'mark' }, source: { fill: [255, 255, 255] }, detail: 'none' } as const;
  const program = (...pre: LayerProgram['pre']): LayerProgram => ({
    programId: 'patched', sourceSha256: 'a'.repeat(64), steerEpoch: 0, reframe: null, intent: [], queries: [], attempts: [], pre, post: [] });
  // White beside almost white, under a soft edge.
  const speckled: RunSourceFn = (_source, crop) =>
    ({ ...crop, data: crop.data.map((_, i) => i % 4 === 3 ? 255 : (i >> 2) % 2 ? 254 : 255) });
  const soft: ResolveMatteFn = (...args) => {
    const matte = resolveTestMatte(...args);
    return matte.roi.width === roi.width ? { ...matte, alpha: matte.alpha.map((value, i) => value && (i % roi.width < 3 ? 90 : 255)) } : matte;
  };
  const run = (layers: LayerProgram['pre'], cache = createLayerRenderCache()) => executeLayerProgram({
    program: program(...layers), cache, workingSource: source, atlas, resolveMatte: soft, runSource: speckled, target });
  const drawn = await run([tone('up', 1), patch, tone('down', -1)]);
  const red = (data: Uint8Array, x: number, y: number) => data[(y * size.width + x) * 4]!;
  const inside = Array.from({ length: roi.width * roi.height }, (_, i) => red(drawn.raster.data, roi.x + i % roi.width, roi.y + Math.floor(i / roi.width)));
  expect(Math.max(...inside)).toBeLessThanOrEqual(188);
  expect(Math.min(...inside)).toBeGreaterThanOrEqual(186);
  expect(red(drawn.raster.data, 0, 0)).toBe(230);

  // Keep hands the editor the patch as its own layer, so that layer must hold every written pixel too.
  const publication = renderLayerProgramPublication(source, buildLayerProgramOperationRaster(drawn).programSteps!);
  expect(publication.after.data).toEqual(drawn.raster.data);
  const layer = publication.layers.find(item => item.kind === 'raster')!;
  expect(layer).toMatchObject({ x: roi.x, y: roi.y, raster: { width: roi.width, height: roi.height } });
  expect(layer.kind === 'raster' && layer.raster.data.every((value, i) => i % 4 !== 3 || value === 255)).toBe(true);

  // A step at no strength keeps what the step before it held, or says that it did not.
  const cache = createLayerRenderCache();
  const off = tone('off', 0.5, 0);
  await run([tone('up', 1), off], cache);
  const layers = [tone('up', 1), off, tone('down', -1)];
  expect((await run(layers, cache)).raster.data).toEqual((await run(layers)).raster.data);
});

it('replays a post-resize alternative after the same cached retained framing', async () => {
  const source = makePhoto(80, 80);
  const size = { width: 40, height: 40 };
  const { frame } = applyLayerPhotoResize(source, size, source)!;
  const atlas = makeTestAtlas(source, {
    mark: { x: 16, y: 16, width: 16, height: 16 },
    'whole-photo': { x: 0, y: 0, width: source.width, height: source.height },
  });
  const patch = { id: 'mark', kind: 'patch', where: { part: 'mark' }, source: { fill: [50, 70, 90] }, detail: 'none' } as const;
  const tone = { id: 'tone', kind: 'adjust', where: { part: 'whole-photo' },
    node: { type: 'exposure', params: { exposure: 0.5, blackLevel: 0 } } } as const;
  const program: LayerProgram = {
    programId: 'resize-alternative', sourceSha256: 'a'.repeat(64), steerEpoch: 0,
    pre: [], post: [patch, tone], intent: [], queries: [], attempts: [],
    reframe: { kind: 'frame', ...size, square: false, margin: null, marginPixels: null, padding: 'transparent' },
  };
  const sourceCall = vi.fn(runSource);
  const cache = createLayerRenderCache();
  const input = { workingSource: source, atlas, resolveMatte: adaptResolveMatteForRunner(), runSource: sourceCall,
    target: 'preview' as const, retainedReframe: () => frame, cache };
  const winner = await executeLayerProgram({ ...input, program });
  const alternative: LayerProgram = {
    ...program, post: [{ ...patch, source: { fill: [90, 100, 110] } }, tone],
  };
  const beforeTone = await executeLayerProgram({ ...input, program: { ...alternative, post: alternative.post.slice(0, 1) } });
  const replay = { program: alternative, cacheOnly: true, replaySuffixAfter: patch.id };
  const result = await executeLayerProgram({ ...input, ...replay });
  expect(result.reframeFromCache).toBe(true);
  expect(result.reframeFrame).toBe(winner.reframeFrame);
  expect(result.traces.map(trace => [trace.layerId, trace.fromCache])).toEqual([['mark', true], ['tone', false]]);
  const adjustment = result.retainedAdjustments[0]!;
  expect(result.raster.data).toEqual(applyAdjustmentNodeToRaster(beforeTone.raster, adjustment.roi,
    new Uint8Array(adjustment.roi.width * adjustment.roi.height).fill(255), tone.node).data);
  expect(result.outputDigest).not.toBe(winner.outputDigest);
  await expect(executeLayerProgram({ ...input, ...replay, retainedReframe: () => ({ ...frame }) })).rejects.toThrow('framing is no longer cached');
  await expect(executeLayerProgram({ ...input, ...replay, cache: createLayerRenderCache() })).rejects.toThrow('framing is no longer cached');
  expect(sourceCall).toHaveBeenCalledTimes(2);
});

describe('measured collar publication limits', () => {
  const size = { width: 16, height: 16 };
  const roi = { x: 0, y: 0, ...size };
  const prior = rectMask(16, 16, { x: 7, y: 7, width: 1, height: 1 });
  const admitted = rectMask(16, 16, { x: 7, y: 7, width: 2, height: 1 });
  const pigment = [4, 240, 13, 255] as const;
  const layer = {
    id: 'mark', kind: 'patch', detail: 'none', where: { part: 'mark' }, source: { inpaint: 'donor' },
  } as const;
  const program: LayerProgram = {
    programId: 'mark', sourceSha256: 'a'.repeat(64), steerEpoch: 0,
    pre: [layer], post: [], reframe: null, intent: [], queries: [], attempts: [],
  };
  const render = async (working: Raster, atlas: PartAtlas, resolve: ResolveMatteFn, where = program.pre[0]!.where) => {
    const registered = { ...layer, where };
    const active = { ...program, pre: [registered] };
    registerMarkCollar(registered, { size, mask: admitted, prior, pigment: 0x04f00d });
    return executeLayerProgram({
      program: active, atlas, workingSource: working, target: 'preview', resolveMatte: resolve, cache: createLayerRenderCache(),
      runSource: (_source, crop) => ({
        ...crop, data: Uint8Array.from(crop.data, (_value, index) => index % 4 === 3 ? 255 : 220),
      }),
    }).then(execution => ({ execution, active }));
  };

  it('clips an overreaching preview matte to the registered collar', async () => {
    const working = makePhoto(16, 16);
    working.data.set(pigment, (7 * 16 + 8) * 4);
    const atlas = makeTestAtlas(size, { mark: roi });
    const { execution } = await render(working, atlas, () => ({
      roi, alpha: new Uint8Array(256).fill(255), band: new Uint8Array(256), reliable: true,
    }));
    const expected = working.data.slice();
    expected.set([220, 220, 220, 255, 220, 220, 220, 255], (7 * 16 + 7) * 4);
    expect(execution.raster.data).toEqual(expected);
  });

  it('skips the source when the original working mask cannot be resolved', async () => {
    const working = makePhoto(16, 16);
    const atlas = makeTestAtlas(size, {});
    const { execution } = await render(working, atlas, adaptResolveMatteForRunner());
    expect(execution.raster.data).toEqual(working.data);
    expect(execution.retainedPatches).toEqual([]);
  });

  it('clips native Keep to matching pigment on the actual native photo', async () => {
    const working = makePhoto(16, 16);
    working.data.set(pigment, (7 * 16 + 8) * 4);
    const native = makePhoto(64, 64);
    const coloured = (28 * 64 + 32) * 4, clean = (28 * 64 + 33) * 4, detached = (28 * 64 + 35) * 4;
    native.data.set(pigment, coloured);
    native.data.set(pigment, detached);
    const atlas: PartAtlas = {
      ...makeTestAtlas(size, { mark: roi }), nativeSize: native,
      getMask(_ref, grid, crop) {
        const output = grid === 'working' ? size : native;
        return new Uint8Array((crop ?? output).width * (crop ?? output).height).fill(255);
      },
    };
    const { execution } = await render(working, atlas, adaptResolveMatteForRunner());
    const steps = buildLayerProgramOperationRaster(execution).programSteps ?? [];
    const kept = renderLayerProgramPublication(native, steps).after;
    expect(kept.data.slice(coloured, coloured + 4)).toEqual(Uint8Array.of(220, 220, 220, 255));
    expect(kept.data.slice(clean, clean + 4)).toEqual(native.data.slice(clean, clean + 4));
    expect(kept.data.slice(detached, detached + 4)).toEqual(Uint8Array.from(pigment));
    const permission = new Uint8Array(64 * 64).fill(255);
    permission[coloured / 4] = 0;
    const scoped = renderLayerProgramPublication(native, steps, permission).after;
    expect(scoped.data.slice(coloured, coloured + 4)).toEqual(Uint8Array.from(pigment));
    for (let i = 3; i < kept.data.length; i += 4) expect(kept.data[i]).toBe(native.data[i]);
  });

  it.each(['minus', 'pick', 'protected part', 'missing mask'] as const)(
    'rechecks a %s exclusion on the native grid before publication', async exclusion => {
      const working = makePhoto(16, 16);
      working.data.set(pigment, (7 * 16 + 8) * 4);
      const native = makePhoto(32, 32);
      for (const y of [14, 15]) for (const x of [16, 17]) native.data.set(pigment, (y * 32 + x) * 4);
      const atlas: PartAtlas = {
        ...makeTestAtlas(size, { mark: roi, logo: roi }), nativeSize: native, listEdgeProtectedParts: () => exclusion === 'protected part' ? ['logo'] : [],
        getMask(ref, grid, crop) {
          const output = grid === 'working' ? size : native;
          const area = crop ?? { x: 0, y: 0, width: output.width, height: output.height };
          if (grid === 'native-roi' && exclusion === 'missing mask') return null;
          if ('part' in ref && ref.part === 'mark') return new Uint8Array(area.width * area.height).fill(255);
          const block = grid === 'native-roi' ? rectMask(32, 32, { x: 16, y: 14, width: 2, height: 2 }) : new Uint8Array(256);
          return projectWriteScope('part' in ref ? block : block.map(value => 255 - value), output, output, area);
        },
      };
      const where: MatteExpr = exclusion === 'minus' ? { minus: [layer.where, { part: 'logo' }] }
        : exclusion === 'pick' ? { intersect: [layer.where, { pick: 1 }] } : layer.where;
      const { execution } = await render(working, atlas, adaptResolveMatteForRunner(), where);
      expect(execution.raster.data[(7 * 16 + 8) * 4]).toBe(220);
      const kept = renderLayerProgramPublication(native, buildLayerProgramOperationRaster(execution).programSteps!).after;
      for (const y of [14, 15]) for (const x of [16, 17]) {
        const offset = (y * 32 + x) * 4;
        expect(kept.data.subarray(offset, offset + 4)).toEqual(native.data.subarray(offset, offset + 4));
      }
      if (exclusion === 'protected part') {
        const neighbour = (14 * 32 + 15) * 4;
        expect(kept.data.subarray(neighbour, neighbour + 4)).toEqual(native.data.subarray(neighbour, neighbour + 4));
      }
      expect(kept.data[(14 * 32 + 14) * 4]).toBe(exclusion === 'missing mask' ? native.data[(14 * 32 + 14) * 4] : 220);
    },
  );

  it.each(['minus', 'pick', 'user scope'] as const)(
    'verifies outside the original %s even when the registered collar is wider', async exclusion => {
      const working = makePhoto(16, 16);
      working.data.set(pigment, (7 * 16 + 8) * 4);
      const atlas = makeTestAtlas(size, { mark: roi, logo: { x: 8, y: 0, width: 8, height: 16 }, left: { x: 0, y: 0, width: 8, height: 16 } });
      const where: MatteExpr = exclusion === 'minus' ? { minus: [layer.where, { part: 'logo' }] }
        : exclusion === 'pick' ? { intersect: [layer.where, { pick: 3 }] } : layer.where;
      const resolve = adaptResolveMatteForRunner();
      const { active, execution } = await render(working, atlas, resolve, where);
      const escaped = { ...working, data: execution.raster.data.slice() };
      escaped.data.set([220, 220, 220, 255], (7 * 16 + 8) * 4);
      const { measured } = measureLayerProgramExecution({
        program: active, goal: 'Remove the sticker.', execution: { ...execution, raster: escaped }, workingSource: working, atlas, resolveMatte,
        scene: { native: size, working: size, backdrop: 'plain', subject: null, tilt: null, corners: [], logoReference: false, upscale: false, parts: [] },
        ...(exclusion === 'user scope' ? { writePermissionMask: { alpha: rectMask(16, 16, { x: 0, y: 0, width: 8, height: 16 }), size } } : {}),
      });
      expect(measured.measurements.outsideMatte?.violatedPixels).toBe(1);
    },
  );
});

function makeTestAtlas(size: { width: number; height: number }, parts: Readonly<Record<string, PixelRect>>): PartAtlas {
  const pickList = Object.keys(parts);
  const lookup = (ref: PartRef): PixelRect | null => {
    if ('part' in ref) return parts[ref.part] ?? null;
    const key = pickList[ref.pick - 1];
    return key ? parts[key] ?? null : null;
  };
  return {
    workingSize: size,
    nativeSize: size,
    getMask(ref) {
      const box = lookup(ref);
      return box ? rectMask(size.width, size.height, box) : null;
    },
    isReliable(ref) {
      return lookup(ref) !== null;
    },
    listPicks: () => pickList.map((_, idx) => idx + 1),
    listParts: () => pickList,
  };
}

describe('local fills over detected people', () => {
  function personPatch(width: number, patchSource: Source = { fill: 'match-ring' }, reliable = true) {
    const workingSource = makePhoto(64, 64);
    const size = { width: 64, height: 64 };
    const person = { x: 20, y: 20, width: 20, height: 20 };
    const untypedAtlas = makeTestAtlas(size, { person, target: { ...person, width } });
    const atlas: PartAtlas = {
      ...untypedAtlas,
      getMask(ref, grid, roi) {
        const mask = untypedAtlas.getMask(ref, grid);
        if (!mask || !roi) return mask;
        const crop = new Uint8Array(roi.width * roi.height);
        for (let row = 0; row < roi.height; row++) {
          const start = (roi.y + row) * size.width + roi.x;
          crop.set(mask.subarray(start, start + roi.width), row * roi.width);
        }
        return crop;
      },
      listPartMeta: () => [{
        id: 'person', kind: 'person', label: 'person', reliable,
        coverage: 400 / (64 * 64), dominantRgb: [70, 85, 100],
        box: { left: 3125, top: 3125, right: 6250, bottom: 6250 },
      }],
    };
    const program: LayerProgram = {
      programId: 'person-cover', sourceSha256: 'a'.repeat(64), steerEpoch: 0,
      pre: [{ id: 'patch', kind: 'patch', where: { part: 'target' }, source: patchSource, detail: 'none' }],
      post: [], reframe: null, intent: [], queries: [], attempts: [],
    };
    const render = vi.fn<RunSourceFn>((_source, crop) => ({
      ...crop, data: new Uint8Array(crop.data.length).fill(180),
    }));
    return { workingSource, atlas, cache: createLayerRenderCache(), resolveMatte: adaptResolveMatteForRunner(), runSource: render, program };
  }

  it.each([
    ['preview', 20, { fill: 'match-ring' }, 'fill:match-ring'],
    ['preview', 10, { fill: 'match-ring' }, 'fill:match-ring'],
    ['native-keep', 20, { fill: 'match-ring' }, 'fill:match-ring'],
    ['preview', 20, { inpaint: 'donor' }, 'inpaint:donor'],
    ['preview', 20, { inpaint: 'lama' }, 'inpaint:lama'],
    ['preview', 20, { op: 'remove-mark', params: {} }, 'op:remove-mark'],
    ['preview', 20, { op: 'remove-corner-mark', params: {} }, 'op:remove-corner-mark'],
    ['preview', 20, { fill: 'continue-seam' }, 'fill:continue-seam'],
    ['preview', 20, { fill: 'extrude-rail' }, 'fill:extrude-rail'],
  ] as const)('refuses %s with a %i-wide person overlap and %j before rendering', async (target, width, patchSource, sourceKind) => {
    const input = personPatch(width, patchSource);
    const before = input.workingSource.data.slice();
    const digest = await computeRasterDigest(input.workingSource);
    const error = await executeLayerProgram({ ...input, target }).then(() => null, (error: unknown) => error);
    expect(error).toBeInstanceOf(LayerSourceRefusedError);
    expect(error).toMatchObject({ layerId: 'patch', sourceKind, message: COPY.localPersonRemovalRefused });
    expect(input.runSource).not.toHaveBeenCalled();
    expect(input.workingSource.data).toEqual(before);
    expect(await computeRasterDigest(input.workingSource)).toBe(digest);
  });

  it.each([
    ['30% of the person', personPatch(6)],
    ['an unreliable detection', personPatch(20, { fill: 'match-ring' }, false)],
    ['a generative source', personPatch(20, { generative: { prompt: 'Restore the background', refs: [] } })],
    ['a solid fill', personPatch(20, { fill: [40, 80, 160] })],
  ] as const)('renders %s', async (_label, input) => {
    const execution = await executeLayerProgram({ ...input, target: 'preview' });
    expect(execution.traces[0]?.changedPixels).toBeGreaterThan(0);
  });

  it('checks writable coverage after applying the user’s limit', async () => {
    const input = personPatch(20);
    const size = { width: 64, height: 64 };
    const alpha = rectMask(64, 64, { x: 20, y: 20, width: 6, height: 20 });
    const execution = await executeLayerProgram({ ...input, target: 'preview', writePermissionMask: { size, alpha } });
    expect(execution.traces[0]?.changedPixels).toBe(120);
    expect(measureOutsideMatteMaxDelta(input.workingSource, execution.raster, { ...size, x: 0, y: 0 }, alpha)).toBe(0);
  });

  it('checks the native preview window against the full native person mask', async () => {
    const input = personPatch(6);
    const nativeSource = makePhoto(128, 128);
    const nativeRoi = { x: 40, y: 40, width: 24, height: 40 };
    const workingRoi = { x: 20, y: 20, width: 6, height: 20 };
    const atlas: PartAtlas = {
      ...input.atlas,
      nativeSize: { width: nativeSource.width, height: nativeSource.height },
      getMask(ref, grid, roi) {
        if (grid === 'native-roi' && 'part' in ref && ref.part === 'person') {
          return rectMask(128, 128, { ...nativeRoi, width: 40 });
        }
        return input.atlas.getMask(ref, grid, roi);
      },
    };
    const matte = (roi: PixelRect) => ({
      roi, alpha: new Uint8Array(roi.width * roi.height).fill(255),
      band: new Uint8Array(roi.width * roi.height), reliable: true,
    });
    const layer = input.program.pre[0]!;
    if (layer.kind !== 'patch') throw new Error('Expected a patch fixture.');
    const native = {
      window: { ...nativeSource, roi: { x: 0, y: 0, width: nativeSource.width, height: nativeSource.height } },
      matte: matte(nativeRoi),
    };
    await expect(renderNativeLayerRoi(layer, native, input.workingSource, matte(workingRoi), atlas, input.runSource))
      .rejects.toBeInstanceOf(LayerSourceRefusedError);
    expect(input.runSource).not.toHaveBeenCalled();
  });

  it('does not replay a cached fill after reliable person evidence arrives', async () => {
    const input = personPatch(20);
    const preview = { ...input, target: 'preview' as const };
    const unknownPerson = { ...input.atlas, listPartMeta: () => [] };
    const oldDraft = await executeLayerProgram({ ...preview, atlas: unknownPerson });
    expect(oldDraft.traces[0]?.changedPixels).toBeGreaterThan(0);
    const cachedDraft = await executeLayerProgram({ ...preview, atlas: unknownPerson, cacheOnly: true });
    expect(cachedDraft.traces[0]?.fromCache).toBe(true);
    input.runSource.mockClear();
    const onPartialPreview = vi.fn();
    await expect(executeLayerProgram({ ...preview, cacheOnly: true, onPartialPreview })).rejects.toBeInstanceOf(LayerSourceRefusedError);
    expect(onPartialPreview).not.toHaveBeenCalled();
    expect(input.runSource).not.toHaveBeenCalled();
  });
});

function evalExprMask(expr: MatteExpr, atlas: PartAtlas): Uint8Array {
  const { width, height } = atlas.workingSize;
  const full = new Uint8Array(width * height);
  if ('pick' in expr || 'part' in expr) {
    return atlas.getMask(expr, 'working') ?? full;
  }
  if ('union' in expr) {
    for (const child of expr.union) {
      const m = evalExprMask(child, atlas);
      for (let i = 0; i < full.length; i += 1) if (m[i]! > full[i]!) full[i] = m[i]!;
    }
    return full;
  }
  if ('minus' in expr) {
    const a = evalExprMask(expr.minus[0], atlas);
    const b = evalExprMask(expr.minus[1], atlas);
    for (let i = 0; i < full.length; i += 1) full[i] = Math.max(0, a[i]! - b[i]!);
    return full;
  }
  if ('not' in expr) {
    const a = evalExprMask(expr.not, atlas);
    for (let i = 0; i < full.length; i += 1) full[i] = 255 - a[i]!;
    return full;
  }
  return full;
}

const resolveTestMatte: ResolveMatteFn = (where, protect, atlas) => {
  const { width, height } = atlas.workingSize;
  const wMask = evalExprMask(where, atlas);
  const pMask = protect ? evalExprMask(protect, atlas) : null;
  const effective = new Uint8Array(width * height);
  for (let i = 0; i < effective.length; i += 1) {
    effective[i] = Math.max(0, wMask[i]! - (pMask ? pMask[i]! : 0));
  }
  const band = new Uint8Array(width * height);
  return {
    roi: { x: 0, y: 0, width, height },
    alpha: effective,
    band,
    reliable: true,
  };
};

it('requires a native write limit before retaining a cached smooth-surface candidate', async () => {
  const source = makePhoto(33, 29);
  const roi = { x: 0, y: 0, width: source.width, height: source.height };
  const mark = { x: 9, y: 9, width: 14, height: 10 };
  const alpha = rectMask(source.width, source.height, mark);
  const permit = alpha.slice();
  const protectedPixel = 13 * source.width + 14;
  permit[protectedPixel] = 0;
  for (let i = 0; i < alpha.length; i++) {
    const tone = alpha[i] ? 20 : 90 + i % source.width + Math.floor(i / source.width) * 2;
    source.data.set([tone, tone, tone, 255], i * 4);
  }
  const crop = { ...source, roi };
  const witness = fitSmoothSurface(crop, alpha)!;
  const fill = renderSmoothSurface(crop, alpha, permit, witness)!;
  const cache = { get: vi.fn(() => ({
    raster: fill.crop, patch: fill.crop, patchAlpha: fill.alpha, preserveCoverage: true as const,
    nativeReplay: { kind: 'smooth-surface' as const, witness },
  })), set: vi.fn() };
  const program: LayerProgram = {
    programId: 'smooth', sourceSha256: 'a'.repeat(64), steerEpoch: 0,
    pre: [{ id: 'mark', kind: 'patch', where: { part: 'mark' }, source: { fill: 'match-ring' }, detail: 'none' }],
    post: [], intent: [], queries: [], attempts: [], reframe: null,
  };
  const input = {
    program, atlas: makeTestAtlas(source, { mark }), cache, workingSource: source,
    target: 'preview' as const, resolveMatte: resolveTestMatte, runSource,
  };
  await expect(executeLayerProgram(input)).rejects.toThrow('The smooth surface has no native write scope.');
  const execution = await executeLayerProgram({ ...input, userPermissionMask: { alpha: permit, size: source } });
  expect(cache.get).toHaveBeenCalledTimes(2);
  expect(execution.retainedPatches[0]?.nativeReplay?.kind).toBe('smooth-surface');
  const publication = renderLayerProgramPublication(source, buildLayerProgramOperationRaster(execution).programSteps!);
  expect(publication.after.data).toEqual(fill.crop.data);
  expect(publication.after.data.slice(protectedPixel * 4, protectedPixel * 4 + 4)).toEqual(new Uint8Array([20, 20, 20, 255]));
});

describe('LayerProgram runner, cache, and slider steering', () => {
  it('replays a bounded resize on native pixels and projects odd-axis masks by the full source footprint', async () => {
    const native = makePhoto(11, 9);
    const workingSource = makePhoto(5, 4);
    const size = { width: 8, height: 7 };
    const prepared = applyLayerPhotoResize(workingSource, size, native)!;
    const reframe = { kind: 'frame', ...size, square: false, margin: null, marginPixels: null, padding: 'transparent' } as const;
    const program: LayerProgram = {
      programId: 'resize', sourceSha256: 'a'.repeat(64), steerEpoch: 0,
      pre: [], post: [], reframe, intent: [], queries: [], attempts: [],
    };
    const execution = await executeLayerProgram({
      program, atlas: { ...makeTestAtlas(workingSource, {}), nativeSize: native }, workingSource,
      target: 'preview', cache: createLayerRenderCache(), runSource, resolveMatte: resolveTestMatte,
      retainedReframe: () => prepared.frame,
    });
    expect(execution.raster).toEqual(workingSource);
    expect(execution.reframeFrame).toBe(prepared.frame);
    const steps = buildLayerProgramOperationRaster(execution).programSteps!;
    expect(renderLayerProgramPublication(native, steps).after).toEqual({
      ...size, data: downsampleWholePhotoRgba(native.data, native.width, native.height, size.width, size.height),
    });
    const alpha = new Uint8Array(native.width * native.height).fill(255);
    for (let y = 0; y < native.height; y++) alpha[y * native.width + 1] = 0;
    const projected = reframeLayerProgramPermission({ alpha, size: native }, prepared.frame, size, true)!.alpha;
    for (let y = 0; y < size.height; y++) expect(projected.slice(y * size.width, (y + 1) * size.width))
      .toEqual(Uint8Array.of(0, 0, 255, 255, 255, 255, 255, 255));
  });

  it('keeps 10% margins at native size and on a reduced preview', () => {
    const requested = { width: 3000, height: 3000 };
    const preview = generalImageFramePreviewSize(requested)!;
    const margins = { margin: 0.1, marginPixels: 0 };
    expect(preview.width).toBeLessThan(requested.width);
    expect(generalImageFrameMarginPixels(margins, preview, requested)).toBeCloseTo(preview.width / 10);
    expect(generalImageFrameMarginPixels(margins, requested)).toBe(300);
    expect(generalImageFrameMarginPixels(margins, { width: 2000, height: 2000 })).toBe(200);
  });

  it.each([
    { label: 'frame', reframe: { kind: 'frame', width: 0, height: 0, square: false, margin: 0, marginPixels: null, padding: 'auto' }, previewSize: { width: 120, height: 80 }, expected: { width: 241, height: 163 } },
    { label: 'square frame', reframe: { kind: 'frame', width: 0, height: 0, square: true, margin: 0, marginPixels: null, padding: 'auto' }, previewSize: { width: 241, height: 241 }, expected: { width: 241, height: 241 } },
    { label: 'straighten', reframe: { kind: 'straighten', width: 0, height: 0, rotationDegrees: 1 }, previewSize: { width: 120, height: 80 }, expected: { width: 241, height: 163 } },
    { label: 'straighten with width', reframe: { kind: 'straighten', width: 202, height: 0, rotationDegrees: 1 }, previewSize: { width: 202, height: 163 }, expected: { width: 202, height: 163 } },
  ] as const)('verifies and retains the native requested size for implicit $label', ({ reframe, previewSize, expected }) => {
    const source = makePhoto(120, 80);
    const nativeRaster = makePhoto(241, 163);
    const program: LayerProgram = {
      programId: 'implicit-frame', sourceSha256: 'a'.repeat(64), steerEpoch: 0,
      pre: [], post: [], reframe, intent: [], queries: [], attempts: [],
    };
    const preview = applyLayerReframe(source, reframe, null, 'preview', nativeRaster);
    const requestedSize = preview.frame?.requestedSize;
    const measure = (after: Raster, requestedOutputSize = requestedSize) =>
      evaluateProgramMeasuredChecks({ program, before: source, after, requestedOutputSize, nativeSourceSize: nativeRaster });
    expect(measure(preview.raster).passedCheckIds).toContain(`${REFRAME_LAYER_ID}:output-size`);
    expect(measure(preview.raster, { width: expected.width - 1, height: expected.height }).failedCheckIds)
      .toContain(`${REFRAME_LAYER_ID}:output-size`);
    expect(requestedSize).toEqual(expected);
    expect(preview.frame?.transform.output).toEqual(previewSize);
    const publication = renderLayerProgramPublication(nativeRaster, [{ kind: 'frame', frame: preview.frame! }]);
    expect({ width: publication.after.width, height: publication.after.height }).toEqual(expected);
  });

  it('uses the full long edge when squaring an unscaled wide photo', () => {
    const photo = makePhoto(800, 400);
    const { frame, raster } = applyLayerReframe(photo, {
      kind: 'frame', width: 0, height: 0, square: true, margin: null, marginPixels: null, padding: 'auto',
    }, null, 'preview');
    expect(frame?.requestedSize).toEqual({ width: 800, height: 800 });
    expect(frame?.transform.scale).toBeCloseTo(0.85, 6);
    expect(raster).toMatchObject({ width: 800, height: 800 });
  });

  it('bounds an implicit preview when the source grid itself exceeds the preview budget', () => {
    const photo = makePhoto(2400, 1800);
    const { raster } = applyLayerReframe(photo, {
      kind: 'frame', width: 0, height: 0, square: false, margin: 0, marginPixels: null, padding: 'auto',
    }, null, 'preview');
    expect(raster).toMatchObject(generalImageFramePreviewSize(photo)!);
    expect(raster.width).toBeLessThan(photo.width);
  });

  it('keeps cached implicit and explicitly sized previews on their own grids', async () => {
    const workingSource = makePhoto(120, 80);
    const atlas = { ...makeTestAtlas(workingSource, {}), nativeSize: { width: 241, height: 163 } };
    const implicit = { kind: 'frame', width: 0, height: 0, square: false, margin: 0, marginPixels: null, padding: 'auto' } as const;
    const program: LayerProgram = {
      programId: 'frame-cache', sourceSha256: 'a'.repeat(64), steerEpoch: 0,
      pre: [], post: [], reframe: implicit, intent: [], queries: [], attempts: [],
    };
    const cache = createLayerRenderCache();
    const execute = (reframe: LayerProgram['reframe']) => executeLayerProgram({
      program: { ...program, reframe }, atlas, workingSource, cache, target: 'preview', runSource, resolveMatte: resolveTestMatte,
    });
    const working = await execute(implicit);
    const explicit = await execute({ ...implicit, ...atlas.nativeSize });
    const cached = await execute(implicit);
    expect(working.raster).toEqual(workingSource);
    expect(explicit.raster).toMatchObject(atlas.nativeSize);
    expect(explicit.reframeFrame?.transform.output).toEqual(atlas.nativeSize);
    expect(cached.reframeFromCache).toBe(true);
    expect(cached.raster).toEqual(working.raster);
    expect(cached.reframeFrame).toEqual(working.reframeFrame);
  });

  it.each([
    { width: 400, height: 200, margin: 0.1, marginPixels: null, expected: 20 },
    { width: 400, height: 200, margin: 0.1, marginPixels: 0, expected: 20 },
    { width: 400, height: 200, margin: null, marginPixels: 0, expected: 0 },
    { width: 400, height: 200, margin: null, marginPixels: 20, expected: 20 },
    { width: 400, height: 200, margin: 0.1, marginPixels: 12, expected: 12 },
    { width: 200, height: 400, margin: 0.1, marginPixels: null, expected: 20 },
  ])('fits a $expected px minimum gutter on a $width × $height frame', ({ width, height, margin, marginPixels, expected }) => {
    const source = makePhoto(width > height ? width : Math.floor(width / 3), height > width ? height : Math.floor(height / 3));
    const spec = { kind: 'frame', width, height, square: false, margin, marginPixels, padding: [255, 255, 255] } as const;
    for (const target of ['preview', 'native-keep'] as const) {
      const { raster } = applyLayerReframe(source, spec, null, target);
      const { observedMargins } = measureFrameMarginsCheck(raster, spec);
      expect(observedMargins).not.toBeNull();
      expect(Math.min(...Object.values(observedMargins!))).toBe(expected);
    }
  });

  it.each([
    [4000, 3000, 1930, 1448, 305],
    [4000, 3000, 1930, 1448, 30],
    [3000, 4000, 1448, 1930, 300],
  ])('preserves the photo and joins the right extension on %i × %i (%i × %i working, %i px added)', async (
    width, height, workingWidth, workingHeight, right,
  ) => {
    const native = makePhoto(width, height);
    const working = makePhoto(workingWidth, workingHeight);
    const atlas = { ...makeTestAtlas(working, {}), nativeSize: { width, height } };
    const program: LayerProgram = {
      programId: 'extension', sourceSha256: 'a'.repeat(64), steerEpoch: 0,
      intent: [], queries: [], attempts: [], pre: [],
      reframe: { kind: 'frame', width: 0, height: 0, square: false, margin: null, marginPixels: null, padding: 'auto',
        expand: { left: 0, top: 0, right, bottom: 0 } },
      post: [{ id: 'exterior', kind: 'patch', where: { part: 'frame-extension' }, source: { fill: [40, 80, 120] }, detail: 'none' }],
    };
    const execution = await executeLayerProgram({
      program, atlas, cache: createLayerRenderCache(), target: 'preview', workingSource: working,
      resolveMatte: adaptResolveMatteForRunner(), runSource,
    });
    const preview = execution.raster;
    const operation = buildLayerProgramOperationRaster(execution);
    const published = renderLayerProgramPublication(native, operation.programSteps!);
    expect(preview.height).toBe(workingHeight);
    expect(preview.height).toBeLessThanOrEqual(2160);
    const patch = execution.retainedPatches[0]!;
    expect(patch.roi).toMatchObject({ y: 0, height: workingHeight });
    expect(patch.roi.x + patch.alpha.findIndex(Boolean)).toBe(workingWidth);
    expect(patch.alpha.filter(Boolean).length).toBe((preview.width - workingWidth) * workingHeight);
    expect(published.after).toMatchObject({ width: width + right, height });
    for (const [photo, framed] of [[working, preview], [native, published.after]] as const) {
      let exact = true;
      const firstExtensionPixels = new Set<number>();
      for (let y = 0; y < photo.height; y++) {
        const start = y * framed.width * 4;
        const seam = start + photo.width * 4;
        const originalRow = photo.data.subarray(y * photo.width * 4, (y + 1) * photo.width * 4);
        exact &&= framed.data.subarray(start, seam).every((value, i) => value === originalRow[i]);
        firstExtensionPixels.add(new DataView(framed.data.buffer, seam, 4).getUint32(0));
      }
      expect(exact).toBe(true);
      expect(firstExtensionPixels).toEqual(new Set([0x285078ff]));
    }
  });

  it('keeps a grounded subject byte-exact when paid floor repair overlaps its soft edge', async () => {
    const source = makePhoto(80, 60);
    const subjectBox = { x: 30, y: 15, width: 20, height: 26 };
    const floorBox = { x: 8, y: 30, width: 62, height: 24 };
    const testAtlas = makeTestAtlas(source, { product: subjectBox, floor: floorBox });
    const atlas = { ...testAtlas, getMask: (ref: PartRef) => {
      const mask = testAtlas.getMask(ref, 'working');
      if (mask && 'part' in ref && ref.part === 'product') {
        for (let y = 15; y < 41; y++) mask[y * source.width + 30] = 128;
      }
      return mask;
    } };
    const grounding = { id: 'ground', kind: 'patch', where: { part: 'product' },
      source: { op: 'ground-composite', params: {} }, detail: 'none' } as const;
    const repair = { id: 'shadow', kind: 'patch', where: { part: 'floor' },
      source: { generative: { prompt: 'Add a floor shadow.', refs: [] } }, detail: 'none' } as const;
    const program: LayerProgram = {
      programId: 'composite', sourceSha256: 'a'.repeat(64), steerEpoch: 0,
      intent: [], attempts: [], queries: [], pre: [grounding], reframe: null, post: [],
    };
    const producer: RunSourceFn = (source, crop, alpha, ring) =>
      runSource({ fill: 'generative' in source ? [200, 11, 20] : [10, 170, 20] }, crop, alpha, ring);
    const execute = (pre: LayerProgram['pre']) => executeLayerProgram({
      program: { ...program, pre }, atlas, cache: createLayerRenderCache(), target: 'preview',
      workingSource: source, resolveMatte: resolveTestMatte, runSource: producer,
    });
    const grounded = await execute([grounding]);
    const repaired = await execute([grounding, repair]);
    for (let y = 30; y < 41; y++) {
      const start = (y * source.width + 30) * 4;
      expect(repaired.raster.data.slice(start, start + 80)).toEqual(grounded.raster.data.slice(start, start + 80));
    }
    const floor = (42 * source.width + 24) * 4;
    expect(repaired.raster.data.slice(floor, floor + 4)).toEqual(new Uint8Array([200, 11, 20, 255]));
  });

  it('can preview an extension when the captured source fills the pixel budget', () => {
    const source = { width: 2048, height: 2048 };
    const frame = planLayerFrameExpansion(source, source, {
      kind: 'frame', width: 0, height: 0, square: false, margin: null, marginPixels: null,
      padding: 'transparent', expand: { left: 0, top: 0, right: 100, bottom: 0 },
    }, 'preview');
    expect(frame).not.toBeNull();
    expect(frame?.requestedSize).toEqual({ width: 2148, height: 2048 });
    expect(frame?.transform.scale).toBeLessThan(1);
    expect(frame?.transform.output.width).toBeGreaterThan(frame!.transform.output.height);
  });

  it('locks a protected native subject at its translated position after expansion', async () => {
    const working = makePhoto(80, 60), native = makePhoto(160, 120);
    const atlas: PartAtlas = {
      workingSize: working, nativeSize: native, isReliable: () => true,
      listParts: () => ['product', 'floor'], listPicks: () => [],
      getMask(ref, grid, roi) {
        if (!('part' in ref)) return null;
        const workingGrid = grid === 'working';
        const size = workingGrid ? working : native;
        const box = ref.part === 'floor' ? { x: 12, y: 10, width: size.width - 24, height: size.height - 20 }
          : workingGrid ? { x: 30, y: 15, width: 20, height: 26 } : { x: 59, y: 29, width: 42, height: 54 };
        const alpha = rectMask(size.width, size.height, box);
        if (!roi) return alpha;
        return Uint8Array.from({ length: roi.width * roi.height }, (_, i) =>
          alpha[(roi.y + Math.floor(i / roi.width)) * size.width + roi.x + i % roi.width]!);
      },
    };
    const program: LayerProgram = {
      programId: 'protected-expansion', sourceSha256: 'a'.repeat(64), steerEpoch: 0, queries: [], intent: [], attempts: [], pre: [],
      reframe: { kind: 'frame', width: 0, height: 0, square: false, margin: null, marginPixels: null,
        padding: 'auto', expand: { left: 1, top: 0, right: 0, bottom: 0 } },
      post: [{ id: 'floor', kind: 'patch', where: { part: 'floor' }, protect: { part: 'product' },
        source: { generative: { prompt: 'Repair the floor.', refs: [] } }, detail: 'none' }],
    };
    const execution = await executeLayerProgram({
      program, atlas, cache: createLayerRenderCache(), target: 'preview', workingSource: working,
      resolveMatte: adaptResolveMatteForRunner(),
      runSource: (_source, crop, alpha, ring) => runSource({ fill: [225, 60, 100] }, crop, alpha, ring),
    });
    const replay = renderLayerProgramPublication(native, buildLayerProgramOperationRaster(execution).programSteps!);
    const before = (60 * native.width + 59) * 4;
    const after = (60 * replay.after.width + 60) * 4;
    expect(replay.after.data.slice(after, after + 4)).toEqual(native.data.slice(before, before + 4));
    expect(replay.after.data.slice(after - 16, after - 12)).toEqual(new Uint8Array([225, 60, 100, 255]));
  });

  it('retains extension pixels alongside a separate approved source edit on Keep', async () => {
    const source = makePhoto(64, 48);
    const mark = { x: 10, y: 10, width: 10, height: 8 };
    const atlas = makeTestAtlas(source, { mark });
    const program: LayerProgram = {
      programId: 'extension', sourceSha256: 'a'.repeat(64), steerEpoch: 0,
      intent: [], queries: [], attempts: [],
      pre: [{ id: 'mark', kind: 'adjust', where: { part: 'mark' }, node: { type: 'exposure', params: { exposure: -0.3 } } }],
      reframe: { kind: 'frame', width: 0, height: 0, square: false, margin: null, marginPixels: null, padding: 'auto',
        expand: { left: 0, top: 0, right: 14, bottom: 0 } },
      post: [{ id: 'exterior', kind: 'patch', where: { part: 'frame-extension' }, source: { fill: [40, 80, 120] }, detail: 'none' }],
    };
    const execution = await executeLayerProgram({
      program, atlas, cache: createLayerRenderCache(), target: 'preview', workingSource: source,
      resolveMatte: adaptResolveMatteForRunner(), runSource,
    });
    const operation = buildLayerProgramOperationRaster(execution);
    const permission = rectMask(source.width, source.height, mark);
    const published = renderLayerProgramPublication(source, operation.programSteps!, permission);
    expect(published.after).toEqual(execution.raster);
    expect(renderRetainedOperationRaster(source, operation)).toEqual(execution.raster);
    expect(published.postPermission?.[source.width - 1]).toBe(0);
    expect(published.postPermission?.[source.width]).toBe(255);
    expect(published.after.data.slice(source.width * 4, (source.width + 1) * 4)).toEqual(new Uint8Array([40, 80, 120, 255]));
  });

  it('retains native framing geometry for a post layer past the working-image limit', async () => {
    const native = makePhoto(2600, 2000);
    const program: LayerProgram = {
      programId: 'native-frame', sourceSha256: 'a'.repeat(64), steerEpoch: 0,
      intent: [], queries: [], attempts: [], pre: [],
      reframe: { kind: 'frame', width: 2700, height: 2000, square: false, margin: 0, marginPixels: null, padding: 'auto' },
      post: [{ id: 'patch', kind: 'patch', where: { pick: 1 }, source: { fill: [80, 120, 180] }, detail: 'none' }],
    };
    const execution = await executeLayerProgram({
      program, atlas: makeTestAtlas(native, { badge: { x: 40, y: 50, width: 30, height: 30 } }),
      cache: createLayerRenderCache(), target: 'native-keep', workingSource: native,
      resolveMatte: (where, protect, atlas, grid) => {
        const matte = resolveMatte(where, protect, atlas, grid);
        return { ...matte, ...extractMatteCrop(matte, atlas.nativeSize, matte.roi) };
      },
      runSource,
    });
    expect(execution.reframeFrame?.transform.output).toEqual({ width: 2700, height: 2000 });
    const offset = (60 * 2700 + 100) * 4;
    expect([...execution.raster.data.subarray(offset, offset + 4)]).toEqual([80, 120, 180, 255]);
    expect(execution.traces[0]?.outsideMatteMaxDelta).toBe(0);
  });
  const size = { width: 96, height: 72 };
  const source = makePhoto(size.width, size.height);
  const atlas = makeTestAtlas(size, {
    badge: { x: 64, y: 48, width: 20, height: 16 },
    subject: { x: 16, y: 12, width: 40, height: 40 },
    logo: { x: 24, y: 20, width: 12, height: 12 },
  });

  const sampleProgram: LayerProgram = {
    programId: 'prog-1',
    sourceSha256: 'a'.repeat(64),
    steerEpoch: 0,
    intent: [
      { id: 'i1', say: 'Remove corner badge', layerId: 'remove-badge' },
      { id: 'i2', say: 'Brighten subject', layerId: 'brighten-subject' },
    ],
    queries: [],
    pre: [
      {
        id: 'remove-badge',
        kind: 'patch',
        where: { part: 'badge' },
        source: { fill: [240, 240, 240] },
        detail: 'none',
      },
      {
        id: 'brighten-subject',
        kind: 'adjust',
        where: { part: 'subject' },
        protect: { part: 'logo' },
        node: { type: 'exposure', params: { blackLevel: 0, exposure: 0.6 }, opacity: 1 },
      },
    ],
    reframe: null,
    post: [],
    attempts: [],
  };

  const stubRunSource: RunSourceFn = (src, crop) => {
    const out = new Uint8Array(crop.data.length);
    const fill = 'fill' in src && Array.isArray(src.fill) ? src.fill : [255, 0, 255];
    for (let i = 0; i < out.length; i += 4) {
      // Deliberately write across the entire crop to prove device-side matte clamping.
      out[i] = fill[0]!;
      out[i + 1] = fill[1]!;
      out[i + 2] = fill[2]!;
      out[i + 3] = 255;
    }
    return { ...crop, data: out };
  };

  it('produces byte-identical output between cold render and cached replay, and isolates hostile Sources', async () => {
    const coldCache = createLayerRenderCache();
    const cold = await executeLayerProgram({
      program: sampleProgram,
      atlas,
      cache: coldCache,
      target: 'preview',
      workingSource: source,
      resolveMatte: resolveTestMatte,
      runSource: stubRunSource,
    });
    expect(cold.aborted).toBe(false);
    expect(cold.cacheHits).toBe(0);
    expect(cold.cacheMisses).toBe(2);
    expect(cold.traces.every(trace => trace.outsideMatteMaxDelta === 0)).toBe(true);

    // Protected logo pixel inside subject must stay byte-identical to source.
    const logoP = (26 * size.width + 28) * 4;
    expect(cold.raster.data.slice(logoP, logoP + 4)).toEqual(source.data.slice(logoP, logoP + 4));

    // Unrelated background pixel must stay byte-identical even though stubRunSource painted the whole crop.
    const bgP = (4 * size.width + 4) * 4;
    expect(cold.raster.data.slice(bgP, bgP + 4)).toEqual(source.data.slice(bgP, bgP + 4));

    // Badge pixel is filled with [240, 240, 240, 255].
    const badgeP = (54 * size.width + 72) * 4;
    expect(Array.from(cold.raster.data.slice(badgeP, badgeP + 4))).toEqual([240, 240, 240, 255]);

    // Warm replay hits cache for every layer and returns byte-identical pixels without invoking runSource.
    const spySource = vi.fn(stubRunSource);
    const warm = await executeLayerProgram({
      program: sampleProgram,
      atlas,
      cache: coldCache,
      target: 'preview',
      workingSource: source,
      resolveMatte: resolveTestMatte,
      runSource: spySource,
    });
    expect(spySource).not.toHaveBeenCalled();
    expect(warm.cacheHits).toBe(2);
    expect(warm.cacheMisses).toBe(0);
    expect(warm.raster.data).toEqual(cold.raster.data);
    expect(warm.outputDigest).toBe(cold.outputDigest);
    expect(warm.retainedPatches).toEqual(cold.retainedPatches);

    // Conforms to the frozen RenderProgramFn signature.
    const render = createLayerProgramRenderer({
      workingSource: source,
      resolveMatte: resolveTestMatte,
      runSource: stubRunSource,
    });
    const rendered = await render(sampleProgram, atlas, createLayerRenderCache(), 'preview');
    expect(rendered.data).toEqual(cold.raster.data);
  });

  it('reuses cached upstream prefix when slider steering adjusts a downstream layer and fences stale epochs', async () => {
    const cache = createLayerRenderCache();
    const runSourceSpy = vi.fn(stubRunSource);
    const baseRun = await executeLayerProgram({
      program: sampleProgram,
      atlas,
      cache,
      target: 'preview',
      workingSource: source,
      resolveMatte: resolveTestMatte,
      runSource: runSourceSpy,
    });
    expect(runSourceSpy).toHaveBeenCalledTimes(1);

    const controls = listSteerableControls(sampleProgram);
    expect(controls.some(c => c.kind === 'adjust-param' && c.layerId === 'brighten-subject' && c.paramName === 'exposure')).toBe(true);
    expect(controls.some(c => c.kind === 'adjust-opacity' && c.layerId === 'brighten-subject')).toBe(true);

    // Invalid param edit fails closed.
    expect(steerProgramParam(sampleProgram, { kind: 'adjust-param', layerId: 'brighten-subject', paramName: 'nonexistent', value: 1 })).toBeNull();
    expect(steerProgramParam(sampleProgram, { kind: 'adjust-opacity', layerId: 'brighten-subject', opacity: 2 })).toBeNull();

    const steered = steerProgramParam(sampleProgram, {
      kind: 'adjust-param',
      layerId: 'brighten-subject',
      paramName: 'exposure',
      value: 1.2,
    })!;
    expect(steered.steerEpoch).toBe(1);
    const diff = diffLayerPrograms(sampleProgram, steered);
    expect(diff).toMatchObject({ earliestStage: 'pre', earliestLayerIndex: 1, changedLayerIds: ['brighten-subject'], steerEpochDelta: 1 });

    // Upstream patch layer hits cache; runSource is NOT re-invoked!
    const steeredRun = await executeLayerProgram({
      program: steered,
      atlas,
      cache,
      target: 'preview',
      workingSource: source,
      resolveMatte: resolveTestMatte,
      runSource: runSourceSpy,
    });
    expect(runSourceSpy).toHaveBeenCalledTimes(1);
    expect(steeredRun.cacheHits).toBe(1);
    expect(steeredRun.cacheMisses).toBe(1);
    expect(steeredRun.raster.data).not.toEqual(baseRun.raster.data);

    // Cold render of the steered program equals the partial-cache steered replay byte-for-byte.
    const coldSteered = await executeLayerProgram({
      program: steered,
      atlas,
      cache: createLayerRenderCache(),
      target: 'preview',
      workingSource: source,
      resolveMatte: resolveTestMatte,
      runSource: stubRunSource,
    });
    expect(steeredRun.raster.data).toEqual(coldSteered.raster.data);

    // Strength steering anchored to base does not compound rounding drift.
    const half = steerProgramStrengthFromBase(sampleProgram, 1, 0.5)!;
    const restored = steerProgramStrengthFromBase(sampleProgram, half.steerEpoch, 1.0)!;
    expect((restored.pre[1] as Extract<LayerProgram['pre'][number], { kind: 'adjust' }>).node.params.exposure).toBeCloseTo(0.6, 6);

    // Epoch fence rejects stale renders and stale partial preview frames.
    const fence = createSteerEpochFence(steered.steerEpoch);
    const staleRun = await executeLayerProgram({
      program: sampleProgram, // steerEpoch 0 < fence 1
      atlas,
      cache: createLayerRenderCache(),
      target: 'preview',
      workingSource: source,
      resolveMatte: resolveTestMatte,
      runSource: stubRunSource,
      isSteerEpochCurrent: fence.isCurrent,
    });
    expect(staleRun.aborted).toBe(true);

    const received: number[] = [];
    const previewPixels = encodeGeneralImagePixels(size.width, size.height, source.data)!;
    expect(emitFencedPartialPreview(
      frame => received.push(frame.index),
      { layerId: 'remove-badge', steerEpoch: 0, index: 1, total: 3, pixels: previewPixels },
      { expectedSize: size, isSteerEpochCurrent: fence.isCurrent },
    )).toBe(false);
    expect(emitFencedPartialPreview(
      frame => received.push(frame.index),
      { layerId: 'remove-badge', steerEpoch: 1, index: 2, total: 3, pixels: previewPixels },
      { expectedSize: size, isSteerEpochCurrent: fence.isCurrent },
    )).toBe(true);
    expect(received).toEqual([2]);
  });

  it('enforces user-drawn permission masks on pre layers and snaps unit-scale reframes to integer shifts', async () => {
    const userRect = { x: 64, y: 48, width: 10, height: 10 };
    const userMask = rectMask(size.width, size.height, userRect);
    const run = await executeLayerProgram({
      program: sampleProgram,
      atlas,
      cache: createLayerRenderCache(),
      target: 'preview',
      workingSource: source,
      resolveMatte: resolveTestMatte,
      runSource: stubRunSource,
      userPermissionMask: { alpha: userMask, size },
    });
    expect(measureOutsideMatteMaxDelta(source, run.raster, { x: 0, y: 0, ...size }, userMask)).toBe(0);

    // Reframe with unit scale on an integer margin copies pixels byte-exact inside the placed frame.
    const reframedProgram: LayerProgram = {
      ...sampleProgram,
      pre: [],
      reframe: {
        kind: 'frame',
        width: 116,
        height: 92,
        square: false,
        margin: null,
        marginPixels: 10,
        padding: [255, 255, 255],
      },
    };
    const reframed = await executeLayerProgram({
      program: reframedProgram,
      atlas,
      cache: createLayerRenderCache(),
      target: 'native-keep',
      workingSource: source,
      resolveMatte: resolveTestMatte,
      runSource: stubRunSource,
    });
    expect(reframed.raster.width).toBe(116);
    expect(reframed.raster.height).toBe(92);
    // Top-left padding pixel is pure white.
    expect(Array.from(reframed.raster.data.slice(0, 4))).toEqual([255, 255, 255, 255]);
    // Interior pixel at (10 + 12, 10 + 14) matches source (12, 14) byte-for-byte.
    const dstP = (24 * 116 + 22) * 4;
    const srcP = (14 * size.width + 12) * 4;
    expect(reframed.raster.data.slice(dstP, dstP + 4)).toEqual(source.data.slice(srcP, srcP + 4));
  });

  it('emits fenced partial previews from executeLayerProgram and suppresses frames when steerEpoch is stale', async () => {
    const seen: string[] = [];
    const liveExec = await executeLayerProgram({
      program: sampleProgram,
      atlas,
      cache: createLayerRenderCache(),
      target: 'preview',
      workingSource: source,
      resolveMatte: resolveTestMatte,
      runSource: stubRunSource,
      onPartialPreview: frame => { seen.push(`${frame.layerId}:${frame.index}/${frame.total}@${frame.steerEpoch}`); },
      isSteerEpochCurrent: ep => ep === sampleProgram.steerEpoch,
    });
    expect(liveExec.aborted).toBe(false);
    expect(seen).toEqual(['remove-badge:0/2@0', 'brighten-subject:1/2@0']);

    const staleSeen: string[] = [];
    const staleExec = await executeLayerProgram({
      program: sampleProgram,
      atlas,
      cache: createLayerRenderCache(),
      target: 'preview',
      workingSource: source,
      resolveMatte: resolveTestMatte,
      runSource: stubRunSource,
      onPartialPreview: frame => { staleSeen.push(frame.layerId); },
      isSteerEpochCurrent: () => false,
    });
    expect(staleExec.aborted).toBe(true);
    expect(staleSeen).toEqual([]);
  });

  it('projects the source atlas onto the output grid for post layers after upscale and smaller frame reframes', async () => {
    const stripedData = new Uint8Array(size.width * size.height * 4);
    for (let y = 0; y < size.height; y += 1) {
      for (let x = 0; x < size.width; x += 1) {
        const o = (y * size.width + x) * 4;
        const inSubject = x >= 16 && x < 80 && y >= 12 && y < 60;
        const even = (x + y) % 2 === 0;
        stripedData[o] = inSubject ? (even ? 40 : 210) : 250;
        stripedData[o + 1] = inSubject ? (even ? 60 : 190) : 250;
        stripedData[o + 2] = inSubject ? (even ? 90 : 170) : 250;
        stripedData[o + 3] = 255;
      }
    }
    const striped = { width: size.width, height: size.height, data: stripedData };
    const upscaledPostProgram: LayerProgram = {
      programId: 'prog-upscale-post',
      sourceSha256: 'e'.repeat(64),
      steerEpoch: 0,
      intent: [{ id: 'i1', say: 'Upscale and sharpen subject.', layerId: 'post-sharpen' }],
      queries: [],
      pre: [],
      reframe: { kind: 'upscale', scale: 2, width: 192, height: 144 },
      post: [{
        id: 'post-sharpen',
        kind: 'adjust',
        where: { part: 'subject' },
        node: { type: 'unsharp-mask', params: { stdDev: 1, scale: 0.8, threshold: 0 }, opacity: 1 },
      }],
      attempts: [],
    };
    const upscaled = await executeLayerProgram({
      program: { ...upscaledPostProgram, reframe: { kind: 'upscale', scale: 2, width: 0, height: 0 } },
      atlas,
      cache: createLayerRenderCache(),
      target: 'preview',
      workingSource: striped,
      resolveMatte: resolveTestMatte,
      runSource: stubRunSource,
    });
    expect(upscaled.aborted).toBe(false);
    expect(upscaled.raster.width).toBe(192);
    expect(upscaled.raster.height).toBe(144);
    expect(upscaled.reframeFrame?.requestedSize).toEqual({ width: 192, height: 144 });
    expect(upscaled.retainedAdjustments[0]?.maskSize).toEqual({ width: 192, height: 144 });
    // Sharpening must reach the upscaled subject beyond source width (x >= 96), while outer backdrop stays byte-exact.
    let changedBeyondSource = 0;
    for (let y = 72; y < 120; y += 1) {
      for (let x = 96; x < 160; x += 1) {
        const o = (y * 192 + x) * 4;
        if (
          upscaled.raster.data[o] !== upscaled.postReframeRaster!.data[o]
          || upscaled.raster.data[o + 1] !== upscaled.postReframeRaster!.data[o + 1]
          || upscaled.raster.data[o + 2] !== upscaled.postReframeRaster!.data[o + 2]
        ) {
          changedBeyondSource += 1;
        }
      }
    }
    expect(changedBeyondSource).toBeGreaterThan(0);
    expect(Array.from(upscaled.raster.data.slice(0, 4))).toEqual(Array.from(upscaled.postReframeRaster!.data.slice(0, 4)));

    // Downscaling via `frame` below source size must also project the post atlas without throwing RangeError.
    const smallerFrameProgram: LayerProgram = {
      ...upscaledPostProgram,
      programId: 'prog-smaller-frame-post',
      reframe: { kind: 'frame', width: 48, height: 36, square: false, margin: 0.1, marginPixels: null, padding: [255, 255, 255] },
    };
    const smaller = await executeLayerProgram({
      program: smallerFrameProgram,
      atlas,
      cache: createLayerRenderCache(),
      target: 'preview',
      workingSource: striped,
      resolveMatte: resolveTestMatte,
      runSource: stubRunSource,
    });
    expect(smaller.aborted).toBe(false);
    expect(smaller.raster.width).toBe(48);
    expect(smaller.raster.height).toBe(36);
    expect(smaller.retainedAdjustments[0]?.maskSize).toEqual({ width: 48, height: 36 });
  });
});

it('projects part metadata with the masks and withholds a grid cell cropped out by reframing', () => {
  const source = { width: 50, height: 20 };
  const output = { width: 25, height: 20 };
  const base = makeTestAtlas(source, { left: { x: 3, y: 4, width: 7, height: 12 }, right: { x: 35, y: 4, width: 7, height: 12 } });
  const parts = [
    { id: 'left', pick: 1, box: { left: 600, right: 2000, top: 2000, bottom: 8000 } },
    { id: 'right', pick: 2, box: { left: 7000, right: 8400, top: 2000, bottom: 8000 } },
  ].map(part => ({ ...part, kind: 'product', label: 'Door', coverage: 0.084, dominantRgb: [80, 85, 80] as const, reliable: true }));
  const atlas: PartAtlas = {
    ...base,
    getPartMeta: ref => parts.find(part => 'pick' in ref ? ref.pick === part.pick : ref.part === part.id) ?? null,
    listPartMeta: () => parts,
    listGrids: () => [{ gridId: 'doors', kind: 'door', rows: 1, cols: 2, cells: parts.map((part, i) => ({
      partId: part.id, pick: part.pick, box: part.box, row: 1, col: i + 1, rows: 1, cols: 2,
    })) }],
  };
  const reframed = reframeLayerProgramAtlas(atlas, { transform: {
    source, output, centerX: 12.5, centerY: 10, scale: 1, rotation: 0,
  }, requestedSize: null, subjectMask: null }, 'working');
  expect(reframed.getPartMeta?.({ pick: 1 })).toMatchObject({ id: 'left', box: { left: 1200, right: 4000 } });
  expect(reframed.getPartMeta?.({ pick: 2 })).toBeNull();
  expect(reframed.listGrids?.()).toEqual([]);
});

it('admits a reframed selection pixel only when its full source footprint is selected', () => {
  const source = { width: 4, height: 2 };
  const output = { width: 2, height: 1 };
  const frame = { transform: { source, output, centerX: 2, centerY: 1, scale: 0.5, rotation: 0 },
    requestedSize: null, subjectMask: null };
  const permission = { size: source, alpha: Uint8Array.of(0, 255, 255, 255, 0, 255, 255, 255) };
  expect(reframeLayerProgramPermission(permission, frame, output)?.alpha).toEqual(Uint8Array.of(255, 255));
  expect(reframeLayerProgramPermission(permission, frame, output, true)?.alpha).toEqual(Uint8Array.of(0, 255));
});

it('keeps each grounded mark aligned with the mark core after a literal resize', () => {
  const source = makePhoto(8, 8);
  const output = { width: 4, height: 6 };
  const { frame } = applyLayerPhotoResize(source, output, source)!;
  const top = { x: 0, y: 0, width: 2, height: 2 };
  const bottom = { x: 6, y: 6, width: 2, height: 2 };
  const core = rectMask(source.width, source.height, top);
  const bottomMask = rectMask(source.width, source.height, bottom);
  for (let i = 0; i < core.length; i++) core[i] = Math.max(core[i]!, bottomMask[i]!);
  const atlas: PartAtlas = {
    ...makeTestAtlas(source, { marks: { x: 0, y: 0, width: source.width, height: source.height } }),
    getMarkCore: () => core,
    getGroundedMarkTargets: () => [top, bottom].map((roi, index) => ({
      id: `marks:${index}`, roi, alpha: new Uint8Array(roi.width * roi.height).fill(255),
    })),
  };
  const reframed = reframeLayerProgramAtlas(atlas, frame, 'working');
  const ref = { part: 'marks' } as const;
  const targets = reframed.getGroundedMarkTargets?.(ref);
  expect(targets).toEqual([
    { id: 'marks:0', roi: { x: 0, y: 0, width: 1, height: 1 }, alpha: Uint8Array.of(255) },
    { id: 'marks:1', roi: { x: 3, y: 4, width: 1, height: 2 }, alpha: Uint8Array.of(255, 255) },
  ]);
  for (const target of targets!) expect(target.alpha).toEqual(reframed.getMarkCore?.(ref, 'working', target.roi));
});

it('keeps reframed soft-edge and hard-edge bounds separate for named parts', () => {
  const source = { width: 4, height: 2 };
  const roi = { x: 0, y: 0, ...source };
  const atlas: PartAtlas = {
    ...makeTestAtlas(source, { door: roi, 'door:soft': roi }),
    getWriteScope: ref => (_grid, area) => new Uint8Array(area.width * area.height)
      .fill('part' in ref && ref.part === 'door' ? 255 : 0),
  };
  const reframed = reframeLayerProgramAtlas(atlas, { transform: {
    source, output: source, centerX: 2, centerY: 1, scale: 1, rotation: 0,
  }, requestedSize: null, subjectMask: null }, 'working');
  expect(reframed.getWriteScope?.({ part: 'door' })?.('working', roi, source, true)).toEqual(new Uint8Array(8).fill(255));
  expect(reframed.getWriteScope?.({ part: 'door:soft' })?.('working', roi)).toEqual(new Uint8Array(8));
});

it('keeps a subpixel parent exclusion through preview and native reframing', () => {
  const source = { width: 4, height: 2 };
  const output = { width: 2, height: 1 };
  const roi = { x: 0, y: 0, ...output };
  const atlas = makeTestAtlas(source, { mark: { x: 0, y: 0, ...source }, trim: { x: 0, y: 0, width: 1, height: 2 } });
  const frame = { transform: { source, output, centerX: 2, centerY: 1, scale: 0.5, rotation: 0 },
    requestedSize: null, subjectMask: null };
  const where = { minus: [{ part: 'mark' }, { part: 'trim' }] } as const;
  for (const grid of ['working', 'native-roi'] as const) {
    const framed = reframeLayerProgramAtlas(atlas, frame, grid);
    expect(framed.getMask({ part: 'trim' }, grid, roi)).toEqual(Uint8Array.of(0, 0));
    const scope = groundedMarkWriteScope(where, undefined, framed, false);
    expect(scope?.(grid, roi)).toEqual(Uint8Array.of(0, 255));
  }
});

it('retains the named allowed area when a touch-up parent intersects it with a picked mark', () => {
  const size = { width: 4, height: 2 };
  const roi = { x: 0, y: 0, ...size };
  const fence = Uint8Array.of(255, 255, 0, 0, 255, 255, 0, 0);
  const atlas: PartAtlas = {
    ...makeTestAtlas(size, { 'allowed-area': { x: 0, y: 0, width: 2, height: 2 } }),
    getMask(ref) { return 'pick' in ref ? new Uint8Array(8).fill(255) : fence; },
    isReliable: () => true,
  };
  const where = { intersect: [{ pick: 1 }, { part: 'allowed-area' }] } as const;
  const scope = groundedMarkWriteScope(where, undefined, atlas, false);
  expect(scope?.('working', roi)).toEqual(fence);
  expect(scope?.('native-roi', roi)).toEqual(fence);
});

describe('native detail on a grounded removal footprint', () => {
  const width = 1000, height = 800;
  const workWidth = 250, workHeight = 200;
  const mark = { x: 110, y: 95, width: 30, height: 10 };
  const halo = { x: 95, y: 80, width: 60, height: 40 };
  const footprint = rectMask(workWidth, workHeight, mark);

  // Identical inputs render identical native output, so tests that share a case share one render.
  const kept = new Map<string, Promise<Uint8Array>>();
  function keep(source: Extract<LayerProgram['pre'][number], { kind: 'patch' }>['source'], goal?: string, intent?: string) {
    const key = JSON.stringify([source, goal, intent]);
    let output = kept.get(key);
    if (!output) kept.set(key, output = renderKeep(source, goal, intent));
    return output;
  }

  async function renderKeep(source: Extract<LayerProgram['pre'][number], { kind: 'patch' }>['source'], goal?: string, intent?: string) {
    const data = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const marked = footprint[Math.floor(y / 4) * workWidth + Math.floor(x / 4)] !== 0;
        const texture = (x + y) % 2 === 0 ? 16 : -16;
        const value = 160 + (marked ? texture * 2 : texture);
        const p = (y * width + x) * 4;
        data[p] = data[p + 1] = data[p + 2] = value;
        data[p + 3] = 255;
      }
    }
    const native = { width, height, data };
    const working = { width: workWidth, height: workHeight,
      data: downsampleWholePhotoRgba(data, width, height, workWidth, workHeight) };
    const atlas: PartAtlas = {
      ...makeTestAtlas(working, { overlay: halo }),
      nativeSize: native,
      getMarkCore(ref, _grid, roi) {
        if (!('part' in ref) || ref.part !== 'overlay') return null;
        if (!roi) return footprint;
        const crop = new Uint8Array(roi.width * roi.height);
        for (let y = 0; y < roi.height; y++) {
          const start = (roi.y + y) * workWidth + roi.x;
          crop.set(footprint.subarray(start, start + roi.width), y * roi.width);
        }
        return crop;
      },
    };
    const program: LayerProgram = {
      programId: 'mark-detail', sourceSha256: 'a'.repeat(64), steerEpoch: 0,
      intent: intent ? [{ id: 'intent', layerId: 'remove', say: intent }] : [], attempts: [], queries: [], reframe: null, post: [],
      pre: [{ id: 'remove', kind: 'patch', where: { part: 'overlay' }, source, detail: 'preserve-hf' }],
    };
    const cache = createLayerRenderCache();
    const preview = () => executeLayerProgram({
      program, atlas, cache, target: 'preview', workingSource: working, goal,
      resolveMatte: adaptResolveMatteForRunner(),
      runSource: (_source, crop, alpha, ring) => runSource({ fill: [161, 161, 161] }, crop, alpha, ring),
    });
    const fresh = await preview();
    const cached = await preview();
    const publish = (execution: typeof fresh) => renderLayerProgramPublication(
      native, buildLayerProgramOperationRaster(execution).programSteps!,
    ).after.data;
    const output = publish(fresh);
    expect(publish(cached)).toEqual(output);
    return output;
  }

  it('keeps fine texture in the clean repair surround', async () => {
    const output = await keep({ op: 'remove-mark', params: {} });
    let texture = 0;
    for (let y = 370; y < 410; y++) {
      for (let x = 388; x < 428; x++) {
        texture += Math.abs(output[(y * width + x) * 4]! - 161);
      }
    }
    expect(texture / 1600).toBeGreaterThan(10);
  });

  it('does not restore mark detail in a generative patch of the grounded mark', async () => {
    const output = await keep({ generative: { prompt: 'Remove the caption.', refs: [] } });
    const markInterior = (400 * width + 480) * 4;
    expect(output[markInterior]).toBe(output[markInterior + 4]);
    const surround = (400 * width + 404) * 4;
    expect(Math.abs(output[surround]! - output[surround + 4]!)).toBeGreaterThan(20);
  });

  it('uses the grounded core for a generative removal regardless of the overall goal wording', async () => {
    const output = await keep({ generative: { prompt: 'Heal the blemish.', refs: [] } },
      'Make this photo without the blemish.', 'Remove the blemish.');
    const inside = (400 * width + 480) * 4;
    expect(output[inside]).toBe(output[inside + 4]);
  });

  it('does not treat a product-label recolor as removal of its detail', async () => {
    const output = await keep({ generative: { prompt: 'Recolor the product label to warm grey.', refs: [] } });
    const inside = (400 * width + 480) * 4;
    expect(Math.abs(output[inside]! - output[inside + 4]!)).toBeGreaterThan(20);
  });

  it('uses the layer action when the overall goal names a different edit', async () => {
    const source = { generative: { prompt: 'Remove the caption.', refs: [] } } as const;
    const recolorGoal = await keep(source, 'Recolor the label.', 'Remove the label.');
    const recolorLayer = await keep(source, 'Remove the sticker and recolor the label.', 'Recolor the label.');
    const inside = (400 * width + 480) * 4;
    expect(recolorGoal[inside]).toBe(recolorGoal[inside + 4]);
    expect(Math.abs(recolorLayer[inside]! - recolorLayer[inside + 4]!)).toBeGreaterThan(20);
  });

  it('does not let detail exclusion grow beyond the mark contour at native size', async () => {
    const output = await keep({ generative: { prompt: 'Remove the caption.', refs: [] } });
    const clean = (400 * width + 436) * 4;
    expect(Math.abs(output[clean]! - output[clean + 4]!)).toBeGreaterThan(20);
  });
});

it('passes only admitted removal alpha to a generative source and skips an empty scope', async () => {
  const source = makePhoto(48, 32);
  const mark = { x: 10, y: 8, width: 24, height: 16 };
  const program = parseLayerProgram({
    programId: 'generative-removal', sourceSha256: 'a'.repeat(64), steerEpoch: 0,
    intent: [{ id: 'intent', say: 'Remove the watermark.', layerId: 'remove' }],
    queries: [], post: [], reframe: null, attempts: [],
    pre: [{ id: 'remove', kind: 'patch', where: { part: 'mark' },
      source: { generative: { prompt: 'Remove the watermark.', refs: [] } }, detail: 'preserve-hf' }],
  });
  expect(program?.pre[0]).toMatchObject({ detail: 'preserve-hf' });
  const retained = async (left: number) => {
    const atlas: PartAtlas = {
      ...makeTestAtlas(source, { mark }),
      getWriteScope: () => (_grid, roi) =>
        Uint8Array.from({ length: roi.width * roi.height }, (_, i) => roi.x + i % roi.width >= left ? 255 : 0),
    };
    const producer = vi.fn<RunSourceFn>(async (_source, crop, alpha) => {
      expect(alpha.some(Boolean)).toBe(true);
      expect(alpha.every((value, i) => !value || crop.roi.x + i % crop.roi.width >= left)).toBe(true);
      return { ...crop, data: Uint8Array.from(crop.data, (value, i) => i % 4 === 3 ? value : 64) };
    });
    await executeLayerProgram({
      atlas, program: program!, cache: createLayerRenderCache(), target: 'preview', workingSource: source,
      resolveMatte: adaptResolveMatteForRunner(), runSource: producer,
    });
    return producer.mock.calls.length;
  };
  expect(await retained(22)).toBe(1);
  expect(await retained(48)).toBe(0);
});

it('clips the editable adjustment mask again on the native grid', async () => {
  const source = makePhoto(48, 32);
  const native = makePhoto(96, 64);
  const mark = { x: 8, y: 8, width: 24, height: 16 };
  const atlas: PartAtlas = {
    ...makeTestAtlas(source, { mark }),
    nativeSize: native,
    getWriteScope: () => (grid, roi) => Uint8Array.from({ length: roi.width * roi.height }, (_, i) =>
      roi.x + i % roi.width >= (grid === 'working' ? 12 : 25) ? 255 : 0),
  };
  const program = parseLayerProgram({
    programId: 'adjustment-scope', sourceSha256: 'a'.repeat(64), steerEpoch: 0,
    intent: [{ id: 'intent', say: 'Brighten the mark.', layerId: 'tone' }],
    queries: [], post: [], reframe: null, attempts: [],
    pre: [{ id: 'tone', kind: 'adjust', where: { part: 'mark' }, node: { type: 'exposure', params: { exposure: 1 } } }],
  })!;
  const execution = await executeLayerProgram({
    atlas, program, cache: createLayerRenderCache(), target: 'preview', workingSource: source,
    resolveMatte: adaptResolveMatteForRunner(), runSource,
  });
  const steps = buildLayerProgramOperationRaster(execution).programSteps!;
  const publication = renderLayerProgramPublication(native, steps);
  const [layer] = publication.layers;
  expect(layer?.kind).toBe('adjust');
  if (layer?.kind !== 'adjust') throw new Error('Missing editable adjustment');
  expect(layer.adjustment.mask?.slice(32 * native.width + 23, 32 * native.width + 26)).toEqual(Uint8Array.of(0, 0, 255));
});

it.each(['protect', 'minus'] as const)('keeps a same-colour neighbour excluded by %s at preview and native Keep', async exclusion => {
  const makeBar = (width: number, height: number, edge: number) => {
    const data = new Uint8Array(width * height * 4);
    for (let i = 0; i < width * height; i++) {
      const value = i % width < edge ? 142 : 48;
      data.set([value, value, value, 255], i * 4);
    }
    return { width, height, data };
  };
  const source = makeBar(32, 24, 8);
  const native = makeBar(128, 96, 30);
  const part = { part: 'bar' } as const;
  const neighbour = { part: 'neighbour' } as const;
  const atlas: PartAtlas = {
    ...makeTestAtlas(source, { bar: { x: 8, y: 0, width: 24, height: 24 }, neighbour: { x: 7, y: 10, width: 2, height: 2 } }),
    nativeSize: native,
    getMask(ref, grid, roi) {
      const scale = grid === 'working' ? 1 : 4;
      const fullSize = grid === 'working' ? source : native;
      const rect = roi ?? { x: 0, y: 0, ...fullSize };
      const box = 'part' in ref && ref.part === 'neighbour'
        ? { x: 7, y: 10, width: 2, height: 2 } : { x: 8, y: 0, width: 24, height: 24 };
      return rectMask(rect.width, rect.height, { x: box.x * scale - rect.x, y: box.y * scale - rect.y,
        width: box.width * scale, height: box.height * scale });
    },
  };
  const layer = { id: 'tone', kind: 'adjust', where: part, node: { type: 'exposure', params: { exposure: 1 } } } as const;
  const run = async (adjustment: Extract<LayerProgram['pre'][number], { kind: 'adjust' }>) => {
    const program: LayerProgram = { programId: 'guide', sourceSha256: 'a'.repeat(64), steerEpoch: 0,
      intent: [], queries: [], pre: [adjustment], reframe: null, post: [], attempts: [] };
    const preview = await executeLayerProgram({ program, atlas, workingSource: source, target: 'preview',
      cache: createLayerRenderCache(), resolveMatte: adaptResolveMatteForRunner(), runSource });
    const kept = renderLayerProgramPublication(native, buildLayerProgramOperationRaster(preview).programSteps!);
    return { preview: preview.raster, kept: kept.after };
  };
  const open = await run(layer);
  const bounded = await run(exclusion === 'protect' ? { ...layer, protect: neighbour } : { ...layer, where: { minus: [part, neighbour] } });
  expect(open.kept.data[(42 * native.width + 30) * 4]).toBeGreaterThan(48);
  const previewExcluded = rectMask(source.width, source.height, { x: 7, y: 10, width: 2, height: 2 });
  const nativeExcluded = rectMask(native.width, native.height, { x: 28, y: 40, width: 8, height: 8 });
  for (const [before, after, mask] of [[source, bounded.preview, previewExcluded], [native, bounded.kept, nativeExcluded]] as const) {
    let changed = 0;
    for (let i = 0; i < mask.length; i++) if (mask[i] && before.data[i * 4] !== after.data[i * 4]) changed++;
    expect(changed).toBe(0);
  }
});

it('samples outside a spatial adjustment ROI in preview and native Keep without changing protected pixels', async () => {
  const working = makePhoto(96, 80);
  const native = makePhoto(193, 161);
  const mark = { x: 27, y: 1, width: 26, height: 42 };
  // Contrast beyond the runner's matte padding must still affect the blurred result.
  for (const [source, stripWidth] of [[working, 14], [native, 28]] as const) {
    for (let y = 0; y < source.height; y += 1) {
      const row = y * source.width;
      source.data.fill(255, row * 4, (row + stripWidth) * 4);
    }
  }
  const atlas: PartAtlas = {
    ...makeTestAtlas(working, { mark }),
    nativeSize: native,
    getWriteScope: () => (grid, roi) => Uint8Array.from({ length: roi.width * roi.height }, (_, i) =>
      roi.x + i % roi.width > (grid === 'working' ? 27 : 55) ? 255 : 0),
  };
  const node = { type: 'gaussian-blur', params: { stdDevX: 18, stdDevY: 1.1 } } as const;
  const program: LayerProgram = {
    programId: 'spatial-adjustment-scope', sourceSha256: 'a'.repeat(64), steerEpoch: 0,
    intent: [], queries: [], post: [], reframe: null, attempts: [],
    pre: [{ id: 'blur', kind: 'adjust', where: { part: 'mark' }, node }],
  };
  const preview = await executeLayerProgram({
    atlas, program, cache: createLayerRenderCache(), target: 'preview', workingSource: working,
    resolveMatte: adaptResolveMatteForRunner(), runSource,
  });
  const steps = buildLayerProgramOperationRaster(preview).programSteps!;
  const publication = renderLayerProgramPublication(native, steps);
  const [keptLayer] = publication.layers;
  if (keptLayer?.kind !== 'adjust' || !keptLayer.adjustment.mask) throw new Error('Missing native adjustment mask');

  // The node's radii are native pixels: the preview draws them at working over native size.
  const workingScale = Math.min(working.width / native.width, working.height / native.height);
  const matrices = [
    { source: working, result: preview.raster, matte: preview.retainedAdjustments[0]!.mask, neighbour: 27, scale: workingScale },
    { source: native, result: publication.after, matte: keptLayer.adjustment.mask, neighbour: 55, scale: 1 },
  ];
  const fullFrameDeltas: number[] = [];
  for (const { source, result, matte, neighbour, scale } of matrices) {
    const fullFrame = { x: 0, y: 0, width: source.width, height: source.height };
    const reference = applyAdjustmentNodeToRaster(source, fullFrame, matte, node, undefined, scale);
    expect(result.data).not.toEqual(source.data);
    expect(matte[10 * source.width + neighbour]).toBe(0);
    expect(matte[10 * source.width + neighbour + 1]).toBeGreaterThan(0);
    expect(measureOutsideMatteMaxDelta(source, result, fullFrame, matte)).toBe(0);
    fullFrameDeltas.push(measureOutsideMatteMaxDelta(reference, result, fullFrame, new Uint8Array(matte.length)));
  }
  expect(fullFrameDeltas).toEqual([0, 0]);
});

it('keeps a paid source-reverted cell unchanged at native size on fresh and cached previews', async () => {
  const working = makePhoto(16, 16);
  const native = makePhoto(32, 32);
  const roi = { x: 0, y: 0, width: 16, height: 16 };
  const alpha = new Uint8Array(16 * 16).fill(255);
  const source = { generative: { prompt: 'Remove the mark.', refs: [] } } as const;
  registerPaidMarkSource(source, { roi, alpha });
  const program: LayerProgram = {
    programId: 'paid-revert', sourceSha256: 'a'.repeat(64), steerEpoch: 0,
    pre: [{ id: 'mark', kind: 'patch', where: { part: 'mark' }, source, detail: 'none' }],
    post: [], reframe: null, intent: [], queries: [], attempts: [],
  };
  const atlas: PartAtlas = {
    ...makeTestAtlas(working, { mark: roi }),
    nativeSize: native,
    getMask(_ref, grid, crop) {
      const size = crop ?? (grid === 'working' ? working : native);
      return new Uint8Array(size.width * size.height).fill(255);
    },
  };
  const cache = createLayerRenderCache();
  const producer = vi.fn<RunSourceFn>((_source, crop) => {
    const data = crop.data.slice();
    for (let i = 0; i < data.length; i += 4) {
      if (i / 4 === 8 * 16 + 8) continue;
      data.set([220, 220, 220, 255], i);
    }
    return { ...crop, data };
  });
  const preview = () => executeLayerProgram({
    program, atlas, workingSource: working, target: 'preview', resolveMatte: adaptResolveMatteForRunner(),
    cache, runSource: producer,
  });
  for (let run = 0; run < 2; run++) {
    const execution = await preview();
    expect(execution.retainedPatches).toHaveLength(1);
    const kept = renderLayerProgramPublication(native, buildLayerProgramOperationRaster(execution).programSteps!).after;
    for (const y of [16, 17]) for (const x of [16, 17]) {
      const offset = (y * 32 + x) * 4;
      expect(kept.data.slice(offset, offset + 4)).toEqual(native.data.slice(offset, offset + 4));
    }
    expect(kept.data[(16 * 32 + 8) * 4]).toBe(220);
    expect(execution.retainedPatches[0]!.alpha[8 * 16 + 8]).toBe(0);
    expect(execution.retainedPatches[0]!.alpha[8 * 16 + 7]).toBe(255);
  }
  expect(producer).toHaveBeenCalledTimes(1);
});

it.each([1000, 4000])('keeps the measured blend at %i px with zero writes across a protected edge', async nativeWidth => {
  const size = { width: 1000, height: 1000 };
  const nativeSize = { width: nativeWidth, height: nativeWidth };
  const working = { ...size, data: new Uint8Array(size.width * size.height * 4).fill(170) };
  const native = { ...nativeSize, data: new Uint8Array(nativeWidth * nativeWidth * 4).fill(170) };
  for (const raster of [working, native]) {
    for (let i = 3; i < raster.data.length; i += 4) raster.data[i] = 255;
  }
  const mark = rectMask(size.width, size.height, { x: 68, y: 64, width: 48, height: 40 });
  const hardware = rectMask(size.width, size.height, { x: 68, y: 74, width: 3, height: 18 });
  const scope = (ref: PartRef, grid: 'working' | 'native-roi', roi?: PixelRect) => {
    const output = grid === 'working' ? size : nativeSize;
    const mask = 'part' in ref && ref.part === 'hardware' ? hardware : mark;
    return projectWriteScope(mask, size, output, roi ?? { x: 0, y: 0, ...output });
  };
  const atlas: PartAtlas = {
    workingSize: size, nativeSize, getMask: scope, getWriteScope: () => (grid, roi) => scope({ part: 'mark' }, grid, roi),
    isReliable: () => true, listParts: () => ['mark', 'hardware'], listPicks: () => [],
    getPartMeta: () => ({ id: 'mark', kind: 'mark', label: 'Mark', reliable: true, coverage: 0.00192,
      nativeMarkGrounded: true, dominantRgb: [220, 20, 20], box: { left: 680, top: 640, right: 1160, bottom: 1040 } }),
  };
  const patch = { id: 'mark', kind: 'patch', where: { part: 'mark' }, protect: { part: 'hardware' },
    source: { op: 'remove-mark', params: {} }, detail: 'none' } as const;
  const program: LayerProgram = { programId: 'test-blend', sourceSha256: 'a'.repeat(64), steerEpoch: 0, reframe: null,
    queries: [], intent: [{ id: 'i', layerId: 'mark', say: 'Remove the mark.' }], attempts: [], pre: [patch], post: [] };
  const blend = { ...program, pre: [{ ...patch, blend: { poissonSeam: true } }] } as const;
  const port: RunSourceFn = (_source, crop) => ({ ...crop, data: crop.data.map((value, i) => i % 4 === 3 ? value : 150) });
  const input = { atlas, program, workingSource: working, nativeSource: native, goal: 'Remove the mark.',
    runSource: port, resolveMatte: adaptResolveMatteForRunner(), target: 'preview' as const };
  const cache = createLayerRenderCache();
  const control = await executeLayerProgram({ ...input, cache });
  const preview = await executeLayerProgram({ ...input, program: blend, cache });
  const warm = await executeLayerProgram({ ...input, program: blend, cache });
  expect(warm.traces[0]?.fromCache).toBe(true);
  expect(warm.raster.data).toEqual(preview.raster.data);
  const boundary = (70 * size.width + 68) * 4;
  expect(control.raster.data[boundary]).toBe(150);
  expect(preview.raster.data[boundary]).toBeGreaterThan(150);
  const kept = renderLayerProgramPublication(native, buildLayerProgramOperationRaster(preview).programSteps!).after;
  const cold = await executeLayerProgram({ ...input, program: blend, workingSource: native, target: 'native-keep',
    cache: createLayerRenderCache() });
  const n = nativeWidth / size.width;
  let changed = 0, maxDrift = 0, rejected = 0;
  for (let y = 63 * n; y < 105 * n; y++) {
    for (let x = 67 * n; x < 117 * n; x++) {
      const p = (y * native.width + x) * 4;
      const q = Math.floor(y / n) * size.width + Math.floor(x / n);
      maxDrift = Math.max(maxDrift, Math.abs(kept.data[p]! - cold.raster.data[p]!));
      if (kept.data[p] !== native.data[p]) changed++;
      if (hardware[q] || !mark[q]) {
        rejected++;
        expect(kept.data.subarray(p, p + 4)).toEqual(native.data.subarray(p, p + 4));
      }
    }
  }
  const reduced = n === 1 ? kept.data : downsampleWholePhotoRgba(kept.data, nativeWidth, nativeWidth, size.width, size.height);
  let previewDrift = 0;
  for (let y = 63; y < 105; y++) for (let x = 67; x < 117; x++) {
    const i = (y * size.width + x) * 4;
    for (let channel = 0; channel < 4; channel++) {
      previewDrift = Math.max(previewDrift, Math.abs(reduced[i + channel]! - preview.raster.data[i + channel]!));
    }
  }
  expect(changed).toBeGreaterThan(0);
  expect(rejected).toBeGreaterThan(0);
  expect(maxDrift).toBeLessThanOrEqual(1);
  expect(previewDrift).toBeLessThanOrEqual(1);
  const host = createLargeDocumentHost(nativeWidth, nativeWidth, native.data);
  const signal = new AbortController().signal;
  try {
    const capture = (await host.port.capture(signal))!;
    const grid = { width: capture.asset.width, height: capture.asset.height };
    const boundAtlas: PartAtlas = {
      ...atlas, workingSize: grid,
      getMask: (ref, gridName, roi) => {
        const output = gridName === 'native-roi' ? nativeSize : grid;
        const mask = 'part' in ref && ref.part === 'hardware' ? hardware : mark;
        return projectWriteScope(mask, size, output, roi ?? { x: 0, y: 0, ...output });
      },
      getWriteScope: () => (gridName, roi) => boundAtlas.getMask({ part: 'mark' }, gridName, roi)!,
    };
    const hostPreview = await executeLayerProgram({ ...input, program: blend, atlas: boundAtlas,
      workingSource: { ...grid, data: decodeGeneralImagePixels(capture.asset)! }, cache: createLayerRenderCache() });
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    const issued = issueLayerProgramFrameKeep({ binding: capture.binding, sourcePixels: capture.asset,
      execution: hostPreview, nativeSize })!;
    const publish = (frameKeep: typeof issued.frameKeep) => host.port.publish({
      binding: capture.binding, pixels: issued.pixels, frameKeep, signal, name: 'Blend patch', form: 'replacement',
    });
    await expect(publish({ ...issued.frameKeep })).resolves.toMatchObject({ status: 'invalid' });
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    await expect(publish(issued.frameKeep)).resolves.toMatchObject({ status: 'published' });
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document).toEqual(host.originalDoc);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    expect(host.installedRasters.size).toBe(0);
  } finally {
    useEditorStore.getState().setDocument(null);
    useEditorStore.setState({ resourceBridge: null });
  }
  console.info('LayerProgram BlendSpec', { nativeWidth, reached: 1, triggered: changed, adversarialRejected: rejected, maxDrift, previewDrift,
    keepHistory: 1, undoHistory: 0 });
}, 45_000);

it('refines a witnessed seam while preserving the adjacent denied cells byte for byte', () => {
  const source = { width: 96, height: 48, data: new Uint8Array(96 * 48 * 4) };
  const roi = { x: 8, y: 0, width: 88, height: source.height };
  const alpha = new Uint8Array(roi.width * roi.height).fill(255);
  const limit = alpha.slice();
  const draft = { ...source, data: source.data.slice() };
  for (let y = 0; y < source.height; y++) {
    for (let x = 0; x < source.width; x++) {
      const i = (y * source.width + x) * 4;
      source.data.set([170, 170, 170, 255], i);
      draft.data.set(x < roi.x ? [170, 170, 170, 255] : [145, 145, 145, 255], i);
    }
    if (y >= 18 && y < 30) limit[y * roi.width] = 0;
  }
  const blended = applyLayerBlend(source, draft, roi, alpha, { poissonSeam: true }, limit);
  let denied = 0, corrected = 0;
  for (let y = 0; y < source.height; y++) {
    const i = (y * source.width + roi.x) * 4;
    if (limit[y * roi.width] === 0) {
      denied++;
      expect(blended.data.subarray(i, i + 4)).toEqual(draft.data.subarray(i, i + 4));
    } else if (blended.data[i]! > draft.data[i]!) corrected++;
  }
  expect(corrected).toBeGreaterThan(0);
  expect(applyLayerBlend(source, source, roi, alpha, { poissonSeam: true }, limit)).toBe(source);
  console.info('Measured blend scope', { reached: 1, triggered: corrected, adversarialRejected: denied });
});

it('passes patchBlendDetail into renderNativeLayerRoi so detailTransfer activates preserve-hf on asset patches', async () => {
  const nativeSize = { width: 32, height: 32 };
  const workingSize = { width: 16, height: 16 };
  const roi = { x: 4, y: 4, width: 24, height: 24 };
  const workingRoi = { x: 2, y: 2, width: 12, height: 12 };
  const windowData = new Uint8Array(nativeSize.width * nativeSize.height * 4);
  for (let y = 0; y < nativeSize.height; y++) {
    for (let x = 0; x < nativeSize.width; x++) {
      const texture = (x + y) % 2 === 0 ? 200 : 120;
      windowData.set([texture, texture, texture, 255], (y * nativeSize.width + x) * 4);
    }
  }
  const working: Raster = { ...workingSize, data: new Uint8Array(workingSize.width * workingSize.height * 4).fill(160) };
  for (let i = 3; i < working.data.length; i += 4) working.data[i] = 255;
  const nativeAlpha = new Uint8Array(roi.width * roi.height).fill(255);
  const workingAlpha = new Uint8Array(workingRoi.width * workingRoi.height).fill(255);
  const atlas: PartAtlas = {
    workingSize, nativeSize,
    getMask: () => nativeAlpha,
    isReliable: () => true, listParts: () => ['badge'], listPicks: () => [],
  };
  const native = {
    window: { ...nativeSize, roi: { x: 0, y: 0, ...nativeSize }, data: windowData },
    matte: { roi, alpha: nativeAlpha, band: new Uint8Array(nativeAlpha.length), reliable: true },
  };
  const workingMatte = { roi: workingRoi, alpha: workingAlpha, band: new Uint8Array(workingAlpha.length), reliable: true };
  const flatAsset: RunSourceFn = (_source, crop) => {
    const half = { width: crop.width / 2, height: crop.height / 2 };
    return {
      ...crop, ...half,
      data: Uint8Array.from({ length: half.width * half.height * 4 }, (_, i) => i % 4 === 3 ? 255 : 150),
    };
  };
  const baseLayer = { id: 'logo', kind: 'patch', where: { part: 'badge' },
    source: { asset: 'logo-1', fit: 'contain' }, detail: 'none' } as const;
  const plain = await renderNativeLayerRoi(baseLayer, native, working, workingMatte, atlas, flatAsset);
  const withDetail = await renderNativeLayerRoi(
    { ...baseLayer, blend: { detailTransfer: true } }, native, working, workingMatte, atlas, flatAsset,
  );
  expect(plain?.nativeRoi).toBeDefined();
  expect(withDetail?.nativeRoi).toBeDefined();
  // Plain detail='none' writes flat grey (all equal); blend.detailTransfer transfers the textured native HF.
  const plainLinear = plain!.nativeRoi!.linear;
  const detailLinear = withDetail!.nativeRoi!.linear;
  const spread = (arr: Float32Array) => Math.max(...arr) - Math.min(...arr);
  expect(spread(plainLinear)).toBeLessThan(0.01);
  expect(spread(detailLinear)).toBeGreaterThan(0.05);
});
