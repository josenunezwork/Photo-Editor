import { describe, expect, it, afterEach, vi } from 'vitest';
import type { Layer, LayerProgram, MatteExpr, Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import type { SceneModel } from '@/lib/automation/generalImage/sceneModelTypes';
import {
  buildLayerProgramOperationRaster,
  renderLayerProgramPublication,
  renderNativeLayerProgramPublication,
} from '@/lib/automation/generalImage/layerProgramKeep';
import { projectWriteScope, resolveMatte, rectMatteAlpha } from '@/lib/automation/generalImage/matteExpr';
import {
  runLayerProgramFlow,
  attachedShadowUnion,
  type LayerProgramFlowInput,
  adaptResolveMatteForRunner,
  createSceneModelQueryResolver,
  reparseHostLayerProgram,
} from './layerProgramFlow';
import { createFixture, rect, size } from './layerProgramFlow.unionPaid.fixture';
import { createHash } from 'node:crypto';
import type { PartAtlas } from '@/lib/automation/generalImage/layerProgramTypes';
import type { Source } from '@/lib/automation/generalImage/layerProgramTypes';
import { paidMarkSourceScope } from '@/lib/automation/generalImage/paidMarkFootprint';
import * as verification from '@/lib/automation/generalImage/measuredVerification';
import { readFileSync, realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { PNG } from 'pngjs';
import { resampleRgbaCatmullRom, sliceDestinationRoi } from '@/lib/automation/generalImage/detailTransfer';
import {
  createLayerRenderCache,
  executeLayerProgram,
  layerStructuralLineConstraint,
} from '@/lib/automation/generalImage/layerProgramRunner';
import type { CandidateRankerFn, RunSourceFn } from '@/lib/automation/generalImage/layerProgramTypes';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { buildTier0SceneModel } from '@/lib/automation/generalImage/sceneModel';
import type { NormRect, PixelRect } from '@/lib/automation/generalImage/layerProgramTypes';
import { NORM_RECT_GRID } from '@/lib/automation/generalImage/measuredVerification';
import { synthesizeVerdict } from '@/lib/automation/generalImage/reviewContract';
import { runSourceWithContext, runSource } from '@/lib/automation/generalImage/sources/runSource';
import * as flow from './layerProgramFlow';
import { parseGeneralImageLayerProgramReply } from '@/lib/automation/generalImage/layerProgramContract';
import type { GeneralImageAsset, GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import type { RecordedAutomationV1, RecordedStepV1 } from '@/lib/automation/recorded/recordedAutomationTypes';
import { bindRecordedToPhotoV1, compileRecordedV1 } from '@/lib/automation/recorded/recordedCompile';
import {
  buildRecordedStepContextV1,
  type RecordedContextDocumentV1,
} from '@/lib/automation/recorded/recordedStepContext';
import { createGeneralImageProgramWorkerSources } from './generalImageProgramWorkerSources';
import { projectRememberedLayerProgram } from './generalImageRememberedProgram';
import { planRecordedReplayV1 } from '@/lib/automation/recorded/recordedReplay';

// A local (inpaint) removal takes the cast shadow the scene measured attached to its target into its matte, so the
// on-device draft removes the shadow with the object instead of leaving it on the surface. Planted-shadow truth:
// the clean surface is known, the shadow darkens it to 60%, and a perfect inpaint fills whatever its matte covers.

const W = size.width;
const cable = rect(32, 30, 32, 10);
// Rows 40–47, touching the cable's lower edge.
const castRect = { x: 36, y: 40, w: 24, h: 8 };
const cast = rect(castRect.x, castRect.y, castRect.w, castRect.h);
const surface = (i: number): [number, number, number] => {
  const v = 120 + (i * 7) % 31;
  return [v, v + 3, v - 5];
};

function setup(options: Readonly<{
  sceneModel: LayerProgramFlowInput['sceneModel'];
  where?: MatteExpr;
  protect?: MatteExpr;
  source?: Layer extends infer L ? L extends { kind: 'patch'; source: infer S } ? S : never : never;
  extraMasks?: Record<string, Uint8Array>;
}>) {
  const f = createFixture('single');
  Object.assign(f.masks, options.extraMasks ?? {});
  const truth = new Uint8Array(W * size.height * 4);
  for (let i = 0; i < cable.length; i++) {
    const [r, g, b] = surface(i);
    truth.set([r, g, b, 255], i * 4);
    if (!cable[i]) {
      const k = cast[i] ? 0.6 : 1;
      f.source.data.set([Math.round(r * k), Math.round(g * k), Math.round(b * k), 255], i * 4);
    }
  }
  const removal: Extract<Layer, { kind: 'patch' }> = { id: 's1', kind: 'patch', where: options.where ?? { part: 's1' }, detail: 'none',
    source: options.source ?? { inpaint: 'lama' }, ...(options.protect ? { protect: options.protect } : {}) };
  const plan = { kind: 'layer-program-plan' as const, reframe: null, post: [], pre: [removal],
    queries: [{ id: 's1', query: { kind: 'find' as const, noun: 'white charging cable', count: 'one' as const } }],
    intent: [{ id: 'i-s1', layerId: 's1', say: 'Remove the cable.' }], summary: 'Remove the cable.' };
  let localCalls = 0;
  const input: LayerProgramFlowInput = {
    ...f.flowInput,
    goal: 'Remove the white charging cable.',
    sceneModel: options.sceneModel,
    atlas: { ...f.flowInput.atlas, getMarkCore: () => null },
    groundQuery: query => ({ kind: 'resolved', id: query.id, reliable: true, box: { left: 0, top: 0, right: 10000, bottom: 10000 } }),
    scene: { ...f.flowInput.scene, markRemoval: undefined, parts: [
      { id: 's1', kind: 'object', label: 'cable', reliable: true, box: { left: 3300, top: 3100, right: 6700, bottom: 4200 } },
      ...Object.keys(options.extraMasks ?? {}).map(id => ({ id, kind: 'object' as const, label: id, reliable: true,
        box: { left: 0, top: 0, right: 10000, bottom: 10000 } }))] },
    hasImageServiceCapacity: () => false,
    propose: async context => context.mode === 'plan' ? plan
      : { kind: 'layer-program-cannot-meet', layerId: 's1', reason: 'Retain.', deliverBestDraft: true, summary: 'Retain.' },
    review: async () => ({ state: 'clean', doubts: [] }),
    // A perfect local fill: every pixel its matte covers becomes the clean surface.
    runSource: (operation, crop, alpha) => {
      if (!('generative' in operation)) localCalls++;
      const data = crop.data.slice();
      for (let y = 0; y < crop.height; y++) for (let x = 0; x < crop.width; x++) {
        const at = (y + crop.roi.y) * W + x + crop.roi.x;
        if (alpha[y * crop.width + x]! >= 128) data.set(truth.subarray(at * 4, at * 4 + 4), (y * crop.width + x) * 4);
      }
      return { ...crop, data };
    },
  };
  return { input, truth, source: f.source, get localCalls() { return localCalls; } };
}

const model = (shadow: Uint8Array | null) => ({ getAttachedShadow: (name: string) => name === 's1' ? shadow : null } as unknown as SceneModel);

async function draft(input: LayerProgramFlowInput): Promise<Raster> {
  const outcome = await runLayerProgramFlow(input) as { status: string; execution?: { raster: Raster } | null };
  expect(outcome.execution, outcome.status).toBeTruthy();
  return outcome.execution!.raster;
}

/** Mean absolute RGB error against the clean surface over `region`. */
function truthError(raster: Raster, truth: Uint8Array, region: Uint8Array): number {
  let sum = 0, count = 0;
  for (let i = 0; i < region.length; i++) {
    if (!region[i]) continue;
    for (let c = 0; c < 3; c++) sum += Math.abs(raster.data[i * 4 + c]! - truth[i * 4 + c]!);
    count += 3;
  }
  return sum / count;
}

describe('attached shadow in local removal mattes', () => {
  it('removes a planted cast shadow with its object on device (truth error)', async () => {
    const without = setup({ sceneModel: null });
    const before = truthError(await draft(without.input), without.truth, cast);
    const withShadow = setup({ sceneModel: model(cast) });
    const after = truthError(await draft(withShadow.input), withShadow.truth, cast);
    // Main leaves the shadow (60% of the surface, about 54 levels); the union takes it away.
    expect(before).toBeGreaterThan(40);
    expect(after).toBeLessThan(1);
    expect(withShadow.localCalls).toBeGreaterThan(0);
  });

  it('unions the shadow into a compound where (a union of parts, the left side of a minus)', async () => {
    const extraMasks = { plug: rect(70, 30, 6, 6), keep: rect(50, 44, 4, 4) };
    for (const where of [
      { union: [{ part: 's1' }, { part: 'plug' }] },
      { minus: [{ part: 's1' }, { part: 'keep' }] },
    ] as MatteExpr[]) {
      const run = setup({ sceneModel: model(cast), where, extraMasks });
      const raster = await draft(run.input);
      const kept = new Uint8Array(cast.length);
      for (let i = 0; i < cast.length; i++) kept[i] = cast[i] && !('minus' in where && extraMasks.keep[i]) ? 255 : 0;
      expect(truthError(raster, run.truth, kept), JSON.stringify(where)).toBeLessThan(1);
      if ('minus' in where) {
        // The subtracted branch still wins over the shadow: 0 pixels written there.
        for (let i = 0; i < cast.length; i++) if (extraMasks.keep[i]) {
          expect(Array.from(raster.data.subarray(i * 4, i * 4 + 4))).toEqual(Array.from(run.source.data.subarray(i * 4, i * 4 + 4)));
        }
      }
    }
  });

  it('never writes a protected neighbour inside the shadow', async () => {
    const neighbour = rect(44, 42, 6, 6);
    const run = setup({ sceneModel: model(cast), protect: { part: 'neighbour' }, extraMasks: { neighbour } });
    const raster = await draft(run.input);
    const rest = Uint8Array.from(cast, (value, i) => value && !neighbour[i] ? 255 : 0);
    expect(truthError(raster, run.truth, rest), 'the rest of the shadow is removed').toBeLessThan(1);
    let written = 0;
    for (let i = 0; i < neighbour.length; i++) {
      if (!neighbour[i]) continue;
      for (let c = 0; c < 4; c++) if (raster.data[i * 4 + c] !== run.source.data[i * 4 + c]) { written++; break; }
    }
    expect(written).toBe(0);
  });

  it('the 2x native Keep removes the shadow too and never writes the protected neighbour', async () => {
    const neighbour = rect(44, 42, 6, 6);
    const run = setup({ sceneModel: model(cast), protect: { part: 'neighbour' }, extraMasks: { neighbour } });
    const nativeSize = { width: W * 2, height: size.height * 2 };
    const nativeSource: Raster = { ...nativeSize, data: new Uint8Array(nativeSize.width * nativeSize.height * 4) };
    for (let ny = 0; ny < nativeSize.height; ny++) for (let nx = 0; nx < nativeSize.width; nx++) {
      const wi = (ny >> 1) * W + (nx >> 1);
      nativeSource.data.set(run.source.data.subarray(wi * 4, wi * 4 + 4), (ny * nativeSize.width + nx) * 4);
    }
    const base = run.input.atlas;
    const outcome = await runLayerProgramFlow({
      ...run.input,
      atlas: {
        ...base, nativeSize,
        getMask: (ref, grid, roi) => {
          const working = base.getMask(ref, 'working');
          if (!working || grid === 'working') return base.getMask(ref, grid, roi);
          return projectWriteScope(working, size, nativeSize, roi ?? { x: 0, y: 0, ...nativeSize });
        },
      },
      scene: { ...run.input.scene, native: nativeSize },
    }) as { status: string; execution?: Parameters<typeof buildLayerProgramOperationRaster>[0] | null };
    expect(outcome.execution, outcome.status).toBeTruthy();
    const steps = buildLayerProgramOperationRaster(outcome.execution!, 0, nativeSize).programSteps!;
    const kept = renderLayerProgramPublication(nativeSource, steps).after;
    // The protect keeps a one-pixel rim around the neighbour; the shadow beyond it is scored against truth.
    const nearNeighbour = rect(43, 41, 8, 8);
    let shadowSum = 0, shadowCount = 0, neighbourWritten = 0, coreSum = 0, coreCount = 0;
    for (let ny = 0; ny < nativeSize.height; ny++) for (let nx = 0; nx < nativeSize.width; nx++) {
      const wi = (ny >> 1) * W + (nx >> 1);
      const o = (ny * nativeSize.width + nx) * 4;
      if (neighbour[wi]) {
        for (let c = 0; c < 4; c++) if (kept.data[o + c] !== nativeSource.data[o + c]) { neighbourWritten++; break; }
      } else if (cable[wi]) {
        for (let c = 0; c < 3; c++) coreSum += Math.abs(kept.data[o + c]! - run.truth[wi * 4 + c]!);
        coreCount += 3;
      } else if (cast[wi] && !nearNeighbour[wi]) {
        for (let c = 0; c < 3; c++) shadowSum += Math.abs(kept.data[o + c]! - run.truth[wi * 4 + c]!);
        shadowCount += 3;
      }
    }
    expect(neighbourWritten).toBe(0);
    // Keep resamples the working fill onto the native grid, so the object itself scores a few levels too; the
    // shadow scores the same (it was about 54 levels before the union).
    expect(shadowSum / shadowCount).toBeLessThan(6);
    expect(shadowSum / shadowCount).toBeLessThanOrEqual(coreSum / coreCount + 1);
  });

  it('is byte-identical to main without a shadow, with an unconfident one, or one on another grid', async () => {
    const main = await draft(setup({ sceneModel: undefined }).input);
    const lit = rect(36, 70, 24, 8); // surface that is not darker than its surround
    for (const sceneModel of [null, model(null), model(lit), model(new Uint8Array(10).fill(255))]) {
      const raster = await draft(setup({ sceneModel }).input);
      expect(Buffer.from(raster.data).equals(Buffer.from(main.data))).toBe(true);
    }
  });
});

describe('attachedShadowUnion', () => {
  const atlas = createFixture('single').flowInput.atlas;
  const shadows = (part: string) => part === 's1' ? cast : null;
  const program = (layers: Layer[]): LayerProgram => ({ queries: [], reframe: null, pre: layers, post: [], intent: [], attempts: [] }) as unknown as LayerProgram;
  const covered = (resolve: typeof resolveMatte, where: MatteExpr) => {
    const matte = resolve(where, undefined, atlas, 'working');
    let count = 0;
    for (let y = 0; y < matte.roi.height; y++) for (let x = 0; x < matte.roi.width; x++) {
      const at = (y + matte.roi.y) * W + x + matte.roi.x;
      const value = matte.alpha.length === W * size.height ? matte.alpha[at]! : matte.alpha[y * matte.roi.width + x]!;
      if (cast[at] && value >= 128) count++;
    }
    return count;
  };

  it('leaves paid, mark-op, post, negated and intersected layers alone (no union at all)', () => {
    const where: MatteExpr = { part: 's1' };
    for (const layer of [
      { id: 'a', kind: 'patch', where, detail: 'none', source: { generative: { prompt: 'x' } } },
      { id: 'a', kind: 'patch', where, detail: 'none', source: { op: 'remove-mark', params: {} } },
      { id: 'a', kind: 'patch', where: { not: { part: 's1' } }, detail: 'none', source: { inpaint: 'lama' } },
      { id: 'a', kind: 'patch', where: { intersect: [{ part: 's1' }, { part: 's1' }] }, detail: 'none', source: { inpaint: 'lama' } },
    ] as unknown as Layer[]) {
      expect(attachedShadowUnion(program([layer]), shadows, size)).toBeNull();
    }
    const local = { id: 'a', kind: 'patch', where, detail: 'none', source: { inpaint: 'lama' } } as Layer;
    expect(attachedShadowUnion({ ...program([]), post: [local] } as LayerProgram, shadows, size)).toBeNull();
  });

  it('grows the local removal matte by the shadow, and only for that layer’s where', () => {
    const where: MatteExpr = { part: 's1' };
    const local = { id: 'a', kind: 'patch', where, detail: 'none', source: { inpaint: 'donor' } } as Layer;
    const resolve = attachedShadowUnion(program([local]), shadows, size)!.resolve(resolveMatte);
    expect(covered(resolve, where)).toBe(cast.filter(Boolean).length);
    expect(covered(resolve, { part: 's1' })).toBe(0);
    expect(covered(resolveMatte, where)).toBe(0);
  });
});

describe('layerProgramFlow.shadowCompete', () => {
// A competed local removal fences every candidate with the attached shadow its matte took in, so each competing
// source fills the shadow and the cached winner is the draft execution keeps (no second source call).
//
// Competition is on here on purpose: the shared fixture turns removal competition off
// (`competitionConfig: { enabledKinds: { removal: false } }`), which is why the shadow-union tests never saw the
// competed scopes leave the shadow out. Two proposals (lama, donor) keep the call count exact.

const W = size.width;
const cable = rect(32, 30, 32, 10);
// Rows 40–47, touching the cable's lower edge.
const cast = rect(36, 40, 24, 8);
// A protected neighbour inside the shadow, touching the cable's lower edge.
const neighbour = rect(44, 40, 6, 6);
const shadowPixels = cast.filter(Boolean).length;
const surface = (i: number): [number, number, number] => {
  const v = 120 + (i * 7) % 31;
  return [v, v + 3, v - 5];
};

type Call = Readonly<{ source: string; grid: string; shadow: number; neighbour: number; total: number }>;

function setup(options: Readonly<{ sceneModel: LayerProgramFlowInput['sceneModel']; protect?: boolean; nativeScale?: number; say?: string }>) {
  const scale = options.nativeScale ?? 1;
  const f = createFixture('single');
  if (options.protect) f.masks.neighbour = neighbour;
  const truth = new Uint8Array(W * size.height * 4);
  for (let i = 0; i < cable.length; i++) {
    const [r, g, b] = surface(i);
    truth.set([r, g, b, 255], i * 4);
    if (!cable[i]) {
      const k = cast[i] ? 0.6 : 1;
      f.source.data.set([Math.round(r * k), Math.round(g * k), Math.round(b * k), 255], i * 4);
    }
  }
  const removal: Extract<Layer, { kind: 'patch' }> = { id: 's1', kind: 'patch', where: { part: 's1' }, detail: 'none',
    source: { inpaint: 'lama' }, ...(options.protect ? { protect: { part: 'neighbour' } } : {}) };
  const plan = { kind: 'layer-program-plan' as const, reframe: null, post: [], pre: [removal],
    queries: [{ id: 's1', query: { kind: 'find' as const, noun: 'white charging cable', count: 'one' as const } }],
    intent: [{ id: 'i-s1', layerId: 's1', say: options.say ?? 'Remove the cable.' }], summary: 'Remove the cable.' };
  const calls: Call[] = [];
  const nativeSize = { width: W * scale, height: size.height * scale };
  const base = { ...f.flowInput.atlas, getMarkCore: () => null };
  const atlas: PartAtlas = scale === 1 ? base : {
    ...base, nativeSize,
    getMask: ((ref, grid, roi) => {
      const working = base.getMask(ref, 'working');
      if (!working || grid === 'working') return base.getMask(ref, grid, roi);
      return projectWriteScope(working, size, nativeSize, roi ?? { x: 0, y: 0, ...nativeSize });
    }) satisfies typeof base.getMask,
    getPartMeta: (ref: Parameters<NonNullable<typeof base.getPartMeta>>[0]) => 'part' in ref && ref.part === 's1'
      ? { id: 's1', kind: 'object' as const, label: 'cable', reliable: true, nativeMarkGrounded: true as const, coverage: 0.035,
        dominantRgb: [18, 28, 28] as const, box: { left: 3300, top: 3100, right: 6700, bottom: 4200 } }
      : null,
  };
  let nativeSource = null as Raster | null;
  if (scale !== 1) {
    nativeSource = { ...nativeSize, data: new Uint8Array(nativeSize.width * nativeSize.height * 4) };
    for (let ny = 0; ny < nativeSize.height; ny++) for (let nx = 0; nx < nativeSize.width; nx++) {
      const wi = Math.floor(ny / scale) * W + Math.floor(nx / scale);
      nativeSource.data.set(f.source.data.subarray(wi * 4, wi * 4 + 4), (ny * nativeSize.width + nx) * 4);
    }
  }
  const input: LayerProgramFlowInput = {
    ...f.flowInput,
    goal: options.say ?? 'Remove the white charging cable.',
    sceneModel: options.sceneModel,
    atlas,
    ...(nativeSource ? { nativeSource } : {}),
    competitionConfig: { maxCandidates: 2 },
    scene: { ...f.flowInput.scene, markRemoval: undefined, native: nativeSize, parts: [
      { id: 's1', kind: 'object', label: 'cable', reliable: true, box: { left: 3300, top: 3100, right: 6700, bottom: 4200 } },
      ...(options.protect ? [{ id: 'neighbour', kind: 'object' as const, label: 'neighbour', reliable: true,
        box: { left: 0, top: 0, right: 10000, bottom: 10000 } }] : [])] },
    hasImageServiceCapacity: () => false,
    propose: async context => context.mode === 'plan' ? plan
      : { kind: 'layer-program-cannot-meet', layerId: 's1', reason: 'Retain.', deliverBestDraft: true, summary: 'Retain.' },
    review: async () => ({ state: 'clean', doubts: [] }),
    // A perfect local fill: every pixel its matte covers becomes the clean surface (sampled from the working truth).
    runSource: (operation, crop, alpha, _band, stage) => {
      const grid = stage?.grid ?? 'working';
      const k = grid === 'native-roi' ? scale : 1;
      const data = crop.data.slice();
      let shadow = 0, onNeighbour = 0, total = 0;
      for (let y = 0; y < crop.height; y++) for (let x = 0; x < crop.width; x++) {
        if (alpha[y * crop.width + x]! < 128) continue;
        const at = Math.floor((y + crop.roi.y) / k) * W + Math.floor((x + crop.roi.x) / k);
        total++;
        if (cast[at]) shadow++;
        if (options.protect && neighbour[at]) onNeighbour++;
        data.set(truth.subarray(at * 4, at * 4 + 4), (y * crop.width + x) * 4);
      }
      calls.push({ source: JSON.stringify(operation), grid, shadow, neighbour: onNeighbour, total });
      return { ...crop, data };
    },
  };
  return { input, truth, source: f.source, nativeSource, nativeSize, calls };
}

const model = (shadow: Uint8Array | null) => ({ getAttachedShadow: (name: string) => name === 's1' ? shadow : null } as unknown as SceneModel);

async function run(input: LayerProgramFlowInput) {
  const outcome = await runLayerProgramFlow(input) as { status: string; execution?: Parameters<typeof buildLayerProgramOperationRaster>[0] & { raster: Raster } | null };
  expect(outcome.execution, outcome.status).toBeTruthy();
  return outcome.execution!;
}

function truthError(raster: Raster, truth: Uint8Array, region: Uint8Array): number {
  let sum = 0, count = 0;
  for (let i = 0; i < region.length; i++) {
    if (!region[i]) continue;
    for (let c = 0; c < 3; c++) sum += Math.abs(raster.data[i * 4 + c]! - truth[i * 4 + c]!);
    count += 3;
  }
  return sum / count;
}

function writtenOn(after: Raster, before: Raster, region: Uint8Array, scale = 1): number {
  let written = 0;
  for (let y = 0; y < after.height; y++) for (let x = 0; x < after.width; x++) {
    if (!region[Math.floor(y / scale) * W + Math.floor(x / scale)]) continue;
    const o = (y * after.width + x) * 4;
    for (let c = 0; c < 4; c++) if (after.data[o + c] !== before.data[o + c]) { written++; break; }
  }
  return written;
}

const sources = (calls: readonly Call[]) => calls.map(call => call.source);

describe('competed local removal with an attached shadow', () => {
  it('fences every candidate with the shadow and reuses the cached winner at execution', async () => {
    const shadowed = setup({ sceneModel: model(cast) });
    const execution = await run(shadowed.input);
    // Main: lama 0/320, donor 0/320, then the winner ran again with the shadow (0 → 192 of 512): three calls.
    expect(sources(shadowed.calls)).toEqual(['{"inpaint":"lama"}', '{"inpaint":"donor"}']);
    for (const call of shadowed.calls) expect(call, call.source).toMatchObject({ shadow: shadowPixels, total: cable.filter(Boolean).length + shadowPixels });
    expect(execution.traces[0]?.fromCache).toBe(true);
    expect(truthError(execution.raster, shadowed.truth, cast)).toBeLessThan(1);
  });

  it('without a shadow it is byte-identical to main with the same call count', async () => {
    for (const sceneModel of [undefined, null, model(null)]) {
      const plain = setup({ sceneModel });
      const execution = await run(plain.input);
      expect(sources(plain.calls)).toEqual(['{"inpaint":"lama"}', '{"inpaint":"donor"}']);
      for (const call of plain.calls) expect(call).toMatchObject({ shadow: 0, total: cable.filter(Boolean).length });
      // sha256 of main's draft at b970cb84b on these inputs.
      expect(createHash('sha256').update(execution.raster.data).digest('hex')).toBe(MAIN_PLAIN_DIGEST);
    }
  });

  it('fences a candidate with no removal target (the plain write limit) with the shadow too', async () => {
    // A layer whose intent is not a removal has no local removal target, so competition limits it through
    // `writeLimit` rather than `localRemovalScope`. This path already kept the shadow on main (the resolved matte's
    // own write scope carries it); the pin keeps it that way now that it reads the shadow atlas.
    const say = 'Even out the surface under the cable.';
    const shadowed = setup({ sceneModel: model(cast), say });
    const execution = await run(shadowed.input);
    expect(sources(shadowed.calls)).toEqual(['{"inpaint":"lama"}', '{"inpaint":"donor"}']);
    for (const call of shadowed.calls) expect(call.shadow, call.source).toBe(shadowPixels);
    expect(truthError(execution.raster, shadowed.truth, cast)).toBeLessThan(1);
  });

  it('never writes a protected neighbour that touches the shadow at preview', async () => {
    const guarded = setup({ sceneModel: model(cast), protect: true });
    const execution = await run(guarded.input);
    expect(guarded.calls).toHaveLength(2);
    for (const call of guarded.calls) {
      expect(call.shadow, call.source).toBeGreaterThan(0);
      expect(call.neighbour, call.source).toBe(0);
    }
    expect(writtenOn(execution.raster, guarded.source, neighbour)).toBe(0);
  });

  it('the native ROI candidate takes the shadow and never writes the protected neighbour at native Keep', async () => {
    const guarded = setup({ sceneModel: model(cast), protect: true, nativeScale: 2 });
    const execution = await run(guarded.input);
    const native = guarded.calls.filter(call => call.grid === 'native-roi');
    expect(native.map(call => call.source)).toEqual(['{"inpaint":"lama"}']);
    expect(native[0]!.shadow).toBeGreaterThan(0);
    expect(native[0]!.neighbour).toBe(0);
    expect(guarded.calls).toHaveLength(2);
    const kept = renderLayerProgramPublication(guarded.nativeSource!,
      buildLayerProgramOperationRaster(execution, 0, guarded.nativeSize).programSteps!).after;
    expect(writtenOn(kept, guarded.nativeSource!, neighbour, 2)).toBe(0);
    expect(writtenOn(execution.raster, guarded.source, neighbour)).toBe(0);
  });
});

const MAIN_PLAIN_DIGEST = 'cc9cab9c08940f526da7e621193c4ed5a4be7ee0cf788efb0fb156d19d9a37f4';
});

describe('layerProgramFlow.attachedShadow', () => {
  // The cast shadow the scene model measured attached to a removal target joins the paid removal zone, so the one
  // regional call replaces the shadow with the object instead of leaving it floating on the surface.

  const removal: Extract<Layer, { kind: 'patch' }> = { id: 's1', kind: 'patch', where: { part: 's1' }, detail: 'none', source: { inpaint: 'lama' } };
  const plan = { kind: 'layer-program-plan' as const, reframe: null, post: [], pre: [removal],
    queries: [{ id: 's1', query: { kind: 'find' as const, noun: 'white charging cable', count: 'one' as const } }],
    intent: [{ id: 'i-s1', layerId: 's1', say: 'Remove the cable.' }], summary: 'Remove the cable.' };
  // Rows 70–74: further below the cable (rows 30–39) than the zone's halo and relight band reach (to row 64).
  const shadow = rect(40, 70, 16, 5);

  function setup(sceneModel: LayerProgramFlowInput['sceneModel']) {
    const f = createFixture('single');
    const mask = f.masks.s1!;
    const surround = (i: number) => 120 + (i * 7) % 31;
    for (let i = 0; i < mask.length; i++) if (!mask[i]) f.source.data.set([surround(i), surround(i) + 3, surround(i) - 5, 255], i * 4);
    const paid: Source[] = [];
    const input: LayerProgramFlowInput = {
      ...f.flowInput,
      goal: 'Remove the white charging cable.',
      sceneModel,
      atlas: { ...f.flowInput.atlas, getMarkCore: () => null },
      groundQuery: query => ({ kind: 'resolved', id: query.id, reliable: true, unconfirmed: true as const, box: { left: 0, top: 0, right: 10000, bottom: 10000 } }),
      scene: { ...f.flowInput.scene, markRemoval: undefined, parts: [
        { id: 's1', kind: 'object', label: 'cable', reliable: true, box: { left: 3300, top: 3100, right: 6700, bottom: 4200 } }] },
      hasImageServiceCapacity: () => true,
      hasPaidComparisonCapacity: () => true,
      propose: async context => context.mode === 'plan' ? plan
        : { kind: 'layer-program-cannot-meet', layerId: 's1', reason: 'Retain.', deliverBestDraft: true, summary: 'Retain.' },
      review: async () => ({ state: 'clean', doubts: [] }),
      runSource: (operation, crop) => {
        const data = crop.data.slice();
        if ('generative' in operation) paid.push(operation);
        for (let y = 0; y < crop.height; y++) for (let x = 0; x < crop.width; x++) {
          const at = (y + crop.roi.y) * size.width + x + crop.roi.x;
          if (mask[at]) data.set('generative' in operation ? [surround(at), surround(at) + 3, surround(at) - 5, 255] : [92, 70, 50, 255], (y * crop.width + x) * 4);
        }
        return { ...crop, data };
      },
    };
    return { input, paid };
  }

  const zoneAt = (source: Source | undefined, x: number, y: number) => {
    const scope = source ? paidMarkSourceScope(source) : undefined;
    if (!scope) return -1;
    const zx = x - scope.roi.x, zy = y - scope.roi.y;
    return zx < 0 || zy < 0 || zx >= scope.roi.width || zy >= scope.roi.height ? 0 : scope.alpha[zy * scope.roi.width + zx]!;
  };

  it('the attached cast shadow of a removal target joins the paid removal zone', async () => {
    const model = { getAttachedShadow: (name: string) => name === 's1' ? shadow : null } as unknown as SceneModel;
    const { input, paid } = setup(model);
    await runLayerProgramFlow(input);
    expect(paid).toHaveLength(1);
    expect(zoneAt(paid[0], 48, 72), 'a shadow pixel').toBe(255);
  });

  it('without an attached shadow (or one on another grid) the zone stays around the target', async () => {
    for (const model of [null, { getAttachedShadow: () => new Uint8Array(10).fill(255) } as unknown as SceneModel]) {
      const { input, paid } = setup(model);
      await runLayerProgramFlow(input);
      expect(paid).toHaveLength(1);
      expect(zoneAt(paid[0], 48, 72)).toBe(0);
    }
  });
});

describe('layerProgramFlow.groupedRemoval', () => {
  afterEach(() => vi.restoreAllMocks());

  function readDevelopmentCapture(name: 'source' | 'clean'): Raster {
    const path = resolve('scripts/generalImageWorker/__fixtures__/overlay-structure/two-marks', name + '.png');
    if (/holdout|heldout/i.test(path)) throw new Error('Expected a development fixture.');
    const physicalPath = realpathSync(path);
    if (/holdout|heldout/i.test(physicalPath)) throw new Error('Expected a development fixture.');
    const { width, height, data } = PNG.sync.read(readFileSync(physicalPath));
    return { width, height, data: new Uint8Array(data) };
  }

  function captureTargets() {
    const source = readDevelopmentCapture('source');
    const clean = readDevelopmentCapture('clean');
    const { width, height } = source;
    const overlay = new Uint8Array(width * height);
    const watermark = new Uint8Array(width * height);
    const partial = { ...source, data: source.data.slice() };
    const complete = { ...source, data: source.data.slice() };
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = y * width + x;
        const o = i * 4;
        const r = source.data[o]!;
        const g = source.data[o + 1]!;
        const b = source.data[o + 2]!;
        // Every pixel that the words or their soft shadow changed by 8 levels or more.
        if (x >= 250 && x < 750 && y >= 230 && y < 630 && Math.max(Math.abs(r - clean.data[o]!), Math.abs(g - clean.data[o + 1]!), Math.abs(b - clean.data[o + 2]!)) >= 8) {
          overlay[i] = 255;
          partial.data.set(clean.data.subarray(o, o + 4), o);
          complete.data.set(clean.data.subarray(o, o + 4), o);
        }
        if (x >= 750 && x < 984 && y >= 925 && y < 984 && Math.min(r, g, b) < 247) {
          watermark[i] = 255;
          complete.data.set([255, 255, 255, 255], o);
        }
      }
    }
    return { source, overlay, watermark, partial, complete };
  }

  it.each(['A', 'B'] as const)('keeps the complete development candidate through grounding, competition, and Keep when a ranker would pick %s', async winner => {
    const { source, overlay, watermark, partial, complete } = captureTargets();
    const { width, height } = source;
    const size = { width, height };
    const goal = 'Retouch the photo annotations.';
    const model = buildTier0SceneModel({
      pixels: encodeGeneralImagePixels(width, height, source.data)!,
      nativeSize: size,
      documentRevision: 'grouped-removal-development',
      tools: {
        segmentText: async noun => noun === 'annotations' ? [overlay, watermark].map((alpha, index) => ({
          width, height, alpha, score: 0.98 - index * 0.02, scoreKind: 'detector-confidence',
        })) : [],
      },
    })!;
    const program: LayerProgram = {
      programId: 'grouped-removal', sourceSha256: model.sourceSha256, steerEpoch: 0,
      queries: [{ id: 'marks', query: { kind: 'find', noun: 'annotations', count: 'all' } }],
      pre: [{ id: 'remove', kind: 'patch', where: { part: 'marks' }, source: { inpaint: 'donor' }, detail: 'none' }],
      intent: [{ id: 'remove-marks', layerId: 'remove', say: goal }],
      post: [], reframe: null, attempts: [],
    };
    const runSource = vi.fn<RunSourceFn>((method, crop) => ({
      ...crop, data: sliceDestinationRoi('inpaint' in method && method.inpaint === 'donor' ? partial : complete, crop.roi),
    }));
    const chosenKind = winner === 'A' ? 'inpaint:donor' : 'inpaint:lama';
    const rank = vi.fn<CandidateRankerFn>(async ({ candidates }) => {
      const pick = candidates.find(candidate => candidate.sourceKind === chosenKind)!.label;
      return { winner: pick, ranking: [pick, pick === 'A' ? 'B' : 'A'], rejected: [],
        reason: 'Replay the selected candidate.', defectBox: null };
    });
    const onDraftArrived = vi.fn<NonNullable<Parameters<typeof runLayerProgramFlow>[0]['onDraftArrived']>>();
    const propose = vi.fn(async () => null);
    const score = vi.spyOn(verification, 'scoreLayerCandidate');
    const result = await runLayerProgramFlow({
      programId: program.programId, sourceSha256: program.sourceSha256, existingProgram: program,
      goal, workingSource: source, atlas: model.toPartAtlas(source),
      writePermissionMask: { size, alpha: overlay.map((value, i) => Math.max(value, watermark[i]!)) },
      scene: { native: size, working: size, backdrop: 'plain', subject: null, tilt: null, corners: [],
        logoReference: false, upscale: false, inpaintDonorAvailable: true, inpaintLamaAvailable: true, parts: [] },
      groundQuery: createSceneModelQueryResolver(model), runSource, propose, onDraftArrived, rankLayerCandidates: rank,
      pace: 'until-complete', sharePreviews: true, imageServicesAllowed: false,
      competitionConfig: { maxCandidates: 2, planCandidatesByLayerId: { remove: [{ inpaint: 'lama' }] } },
      steerEpoch: 0, isSteerEpochCurrent: () => true, signal: new AbortController().signal,
      review: async () => ({ state: 'clean', doubts: [] }),
    });
    const scores = score.mock.results.flatMap(item => item.type === 'return' ? [{
      failure: item.value.hardFailureReason,
      coverage: item.value.targetCoverage?.map(({ id, admittedPixels, changedPixels }) => ({ id, admittedPixels, changedPixels })),
    }] : []);
    // Candidate A leaves the watermark (residue), so removal draft signals keep B at $0 whatever the ranker would say.
    expect(rank).not.toHaveBeenCalled();
    const confirmation = false;
    const selected = 'B' as const;
    const expectedCoverage = (label: 'A' | 'B') => [
      { id: 'marks:0', admittedPixels: 53_369, changedPixels: 53_369 },
      { id: 'marks:1', admittedPixels: 5_510, changedPixels: label === 'A' ? 0 : 5_510 },
    ];
    expect(scores).toEqual([
      { failure: null, coverage: expectedCoverage('A') },
      { failure: null, coverage: expectedCoverage('B') },
    ]);
    expect(propose).not.toHaveBeenCalled();
    expect(result.status).toBe('completed');
    if (result.status !== 'completed') throw new Error('Expected a keepable draft.');
    const expected = selected === 'B' ? complete : partial;
    expect(result.execution.retainedPatches[0]?.targetCoverage).toMatchObject(expectedCoverage(selected));
    expect(Buffer.from(result.execution.raster.data).equals(expected.data)).toBe(true);
    const kept = renderLayerProgramPublication(source, buildLayerProgramOperationRaster(result.execution).programSteps!).after;
    expect(Buffer.from(kept.data).equals(expected.data)).toBe(true);
    expect(onDraftArrived).toHaveBeenCalledTimes(confirmation ? 2 : 1);
    if (confirmation) expect(onDraftArrived.mock.calls[0]?.[0].rankingPending).toBe(true);
    const finalArrival = onDraftArrived.mock.calls.at(-1)?.[0];
    expect(finalArrival?.measuredChecksPassed).toBe(true);
    const missed = selected !== 'B' ? [expect.objectContaining({
      groundedMarkTargetId: 'marks:1', primitive: 'edit-effect', from: 'measured', gating: false,
    })] : [];
    expect(result.verdict.doubts).toEqual(missed);
    expect(finalArrival?.verdict?.doubts).toEqual(missed);
    expect(result.verdict.doubts.every(doubt => doubt.suggestedFix === undefined)).toBe(true);
  });

  it('keeps the hole and adjacent type unchanged across an odd-sized native grid', async () => {
    const size = { width: 81, height: 67 };
    const nativeSize = { width: 163, height: 137 };
    const source: Raster = { ...size, data: new Uint8Array(size.width * size.height * 4) };
    const edited = { ...size, data: new Uint8Array(source.data.length) };
    const large = new Uint8Array(size.width * size.height);
    const small = new Uint8Array(large.length);
    for (let y = 0; y < size.height; y++) {
      for (let x = 0; x < size.width; x++) {
        const i = y * size.width + x;
        const hole = x >= 15 && x < 21 && y >= 19 && y < 25;
        const sticker = x >= 10 && x < 27 && y >= 13 && y < 31 && !hole;
        const print = x >= 41 && x < 46 && y >= 34 && y < 44;
        const adjacent = x === 46 && y >= 34 && y < 44;
        large[i] = sticker ? 255 : 0;
        small[i] = print ? 255 : 0;
        const level = print || adjacent ? 157 : 160;
        edited.data.set([level, level, level, 255], i * 4);
        source.data.set(sticker ? [210, 32, 39, 255] : edited.data.subarray(i * 4, i * 4 + 4), i * 4);
      }
    }
    const model = buildTier0SceneModel({
      pixels: encodeGeneralImagePixels(size.width, size.height, source.data)!,
      nativeSize, documentRevision: 'odd-native-group',
      tools: { segmentText: async () => [large, small].map(alpha => ({ ...size, alpha, score: 0.95, scoreKind: 'detector-confidence' })) },
    })!;
    expect((await model.groundPartQuery('marks', { kind: 'find', noun: 'annotations', count: 'all' })).status).toBe('resolved');
    const program: LayerProgram = {
      programId: 'odd-native-group', sourceSha256: model.sourceSha256, steerEpoch: 0, queries: [], attempts: [],
      pre: [{ id: 'remove', kind: 'patch', where: { part: 'marks' }, source: { inpaint: 'donor' }, detail: 'none' }],
      intent: [{ id: 'intent', layerId: 'remove', say: 'Retouch the photo annotations.' }], post: [], reframe: null,
    };
    const permission = large.map((value, i) => Math.max(value, small[i]!));
    const native = resampleRgbaCatmullRom(source, nativeSize.width, nativeSize.height);
    const execution = await executeLayerProgram({
      program, atlas: model.toPartAtlas(native), cache: createLayerRenderCache(), target: 'preview', workingSource: source,
      writePermissionMask: { alpha: permission, size },
      resolveMatte: adaptResolveMatteForRunner(resolveMatte),
      runSource: (_method, crop) => ({ ...crop, data: sliceDestinationRoi(edited, crop.roi) }),
    });
    expect(execution.retainedPatches[0]?.targetCoverage).toMatchObject([
      { id: 'marks:0', changedPixels: 270 },
      { id: 'marks:1', changedPixels: 0 },
    ]);
    expect(Buffer.from(execution.raster.data).equals(edited.data)).toBe(true);
    const kept = renderLayerProgramPublication(native, buildLayerProgramOperationRaster(execution).programSteps!).after;
    const nativeRoi = { x: 0, y: 0, ...nativeSize };
    const nativeAllowed = projectWriteScope(permission, size, nativeSize, nativeRoi);
    const nativeSticker = projectWriteScope(large, size, nativeSize, nativeRoi);
    let inside = 0;
    let outside = 0;
    for (let i = 0; i < nativeAllowed.length; i++) {
      const o = i * 4;
      if (kept.data[o] === native.data[o] && kept.data[o + 1] === native.data[o + 1]
        && kept.data[o + 2] === native.data[o + 2] && kept.data[o + 3] === native.data[o + 3]) continue;
      if (nativeSticker[i]) inside++;
      if (!nativeAllowed[i]) outside++;
    }
    expect(inside).toBeGreaterThan(0);
    expect(outside).toBe(0);
  });
});

describe('layerProgramFlow.structuralLineProtection', () => {
function pxToNorm(box: PixelRect, width: number, height: number): NormRect {
  return {
    left: Math.floor((box.x / width) * NORM_RECT_GRID),
    top: Math.floor((box.y / height) * NORM_RECT_GRID),
    right: Math.ceil(((box.x + box.width) / width) * NORM_RECT_GRID),
    bottom: Math.ceil(((box.y + box.height) / height) * NORM_RECT_GRID),
  };
}

function makeLockerDoorFixture(scale = 1): {
  readonly clean: Raster;
  readonly scratched: Raster;
  readonly gapMask: Uint8Array;
  readonly scratchMask: Uint8Array;
  readonly nearBox: PixelRect;
} {
  const width = 180 * scale;
  const height = 140 * scale;
  const cleanData = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    const o = i * 4;
    cleanData[o] = 172;
    cleanData[o + 1] = 172;
    cleanData[o + 2] = 170;
    cleanData[o + 3] = 255;
  }

  const gapMask = new Uint8Array(width * height);
  const gapY0 = 46 * scale;
  const gapY1 = 48 * scale;
  for (let y = gapY0; y < gapY1; y++) {
    for (let x = 10 * scale; x < 170 * scale; x++) {
      const idx = y * width + x;
      const o = idx * 4;
      cleanData[o] = 64;
      cleanData[o + 1] = 64;
      cleanData[o + 2] = 64;
      gapMask[idx] = 255;
    }
  }

  const scratchedData = cleanData.slice();
  const scratchMask = new Uint8Array(width * height);
  for (let y = 51 * scale; y < 54 * scale; y++) {
    for (let x = 58 * scale; x < 122 * scale; x++) {
      const idx = y * width + x;
      const o = idx * 4;
      scratchedData[o] = 242;
      scratchedData[o + 1] = 242;
      scratchedData[o + 2] = 240;
      scratchMask[idx] = 255;
    }
  }

  return {
    clean: { width, height, data: cleanData },
    scratched: { width, height, data: scratchedData },
    gapMask,
    scratchMask,
    nearBox: { x: 48 * scale, y: 40 * scale, width: 84 * scale, height: 22 * scale },
  };
}

function maskDiffStats(a: Raster, b: Raster, mask: Uint8Array): { mae: number; maxDelta: number; changedPx: number } {
  let sum = 0;
  let count = 0;
  let maxDelta = 0;
  let changedPx = 0;
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i]) continue;
    const o = i * 4;
    const d = (Math.abs(a.data[o]! - b.data[o]!) + Math.abs(a.data[o + 1]! - b.data[o + 1]!) + Math.abs(a.data[o + 2]! - b.data[o + 2]!)) / 3;
    sum += d;
    if (d > maxDelta) maxDelta = d;
    if (d > 0) changedPx++;
    count++;
  }
  return { mae: count ? sum / count : 0, maxDelta, changedPx };
}

function makeWireScene(width: number, height: number) {
  const size = { width, height };
  return {
    working: size,
    native: size,
    backdrop: 'plain' as const,
    subject: null,
    tilt: null,
    corners: [],
    parts: [],
    logoReference: false,
    upscale: false,
    inpaintDonorAvailable: true as const,
  };
}

describe('layerProgramFlow structural line protection', () => {
  it('leaves first-pass default removal goals untouched by follow-up structural constraints', () => {
    const firstPassProgram: LayerProgram = {
      programId: 'default-r04',
      sourceSha256: '0'.repeat(64),
      steerEpoch: 0,
      intent: [{ id: 'i1', layerId: 'remove-tag', say: 'Remove the green price tag covering the wood door seam. Keep the grain and the seams as they were.' }],
      queries: [],
      pre: [{
        id: 'remove-tag',
        kind: 'patch',
        where: { part: 'price-tag' },
        source: { inpaint: 'donor' },
        detail: 'none',
      }],
      reframe: null,
      post: [],
      attempts: [],
    };
    expect(layerStructuralLineConstraint(firstPassProgram, firstPassProgram.pre[0]!)).toBeNull();
  });

  it('protects an adjacent door gap line on first pass, on follow-up protect diff, on intent-only diff, and at 2x native Keep', async () => {
    const working = makeLockerDoorFixture(1);
    const native = makeLockerDoorFixture(2);
    const { width, height } = working.scratched;
    const near = pxToNorm(working.nearBox, width, height);
    const signal = new AbortController().signal;

    const encoded = encodeGeneralImagePixels(width, height, working.scratched.data)!;
    const sceneModel = buildTier0SceneModel({
      pixels: encoded,
      nativeSize: { width: native.scratched.width, height: native.scratched.height },
      documentRevision: 'test-locker-flow',
    })!;
    const atlas = sceneModel.toPartAtlas();
    const groundQuery = createSceneModelQueryResolver(sceneModel);
    const wireScene = {
      ...makeWireScene(width, height),
      native: { width: native.scratched.width, height: native.scratched.height },
    };

    const firstProgram: LayerProgram = {
      programId: 'locker-scratch-test',
      sourceSha256: '1'.repeat(64),
      steerEpoch: 0,
      intent: [{ id: 'intent-scratch', layerId: 'fix-scratch', say: 'Fix the scratch on the locker door.' }],
      queries: [{ id: 'scratch-mark', query: { kind: 'mark-stroke', near } }],
      pre: [{
        id: 'fix-scratch',
        kind: 'patch',
        where: { part: 'scratch-mark' },
        source: { inpaint: 'donor' },
        detail: 'none',
      }],
      reframe: null,
      post: [],
      attempts: [],
    };

    // 1. First-pass repair removes the scratch while keeping 0 pixels changed on the door gap line.
    const first = await runLayerProgramFlow({
      programId: firstProgram.programId,
      sourceSha256: firstProgram.sourceSha256,
      goal: 'fix the scratch',
      existingProgram: firstProgram,
      workingSource: working.scratched,
      nativeSource: native.scratched,
      scene: wireScene,
      atlas,
      pace: 'until-complete',
      imageServicesAllowed: false,
      sharePreviews: false,
      steerEpoch: 0,
      isSteerEpochCurrent: () => true,
      signal,
      runSource: (source, crop, alpha, ring, stage) =>
        runSourceWithContext(source, crop, alpha, ring, { fullPhoto: stage?.raster }),
      groundQuery,
      propose: async () => null,
      review: async () => synthesizeVerdict({ measuredDoubts: [], reviewDoubts: [] }),
    });
    expect(first.status).toBe('completed');
    if (first.status !== 'completed') return;
    const beforeScratch = maskDiffStats(working.scratched, working.clean, working.scratchMask);
    const firstScratch = maskDiffStats(first.execution.raster, working.clean, working.scratchMask);
    const firstGap = maskDiffStats(first.execution.raster, working.clean, working.gapMask);
    expect(firstScratch.mae).toBeLessThan(beforeScratch.mae * 0.2);
    expect(firstGap.changedPx).toBe(0);

    // 2. Follow-up with explicit `protect: { part: 'door-frame-lines' }` (unboxed find query!).
    const followProtect = await runLayerProgramFlow({
      programId: firstProgram.programId,
      sourceSha256: firstProgram.sourceSha256,
      goal: 'fix the scratch',
      existingProgram: first.program,
      steerDirection: 'Too far, back off. Keep the door frame lines.',
      workingSource: working.scratched,
      nativeSource: native.scratched,
      scene: wireScene,
      atlas,
      pace: 'until-complete',
      imageServicesAllowed: false,
      sharePreviews: false,
      steerEpoch: 1,
      isSteerEpochCurrent: () => true,
      signal,
      runSource: (source, crop, alpha, ring, stage) =>
        runSourceWithContext(source, crop, alpha, ring, { fullPhoto: stage?.raster }),
      groundQuery,
      propose: async (ctx) => {
        if (ctx.mode !== 'diff') return null;
        return {
          kind: 'layer-program-diff',
          intent: [{ id: 'intent-scratch', layerId: 'fix-scratch', say: 'Fix only the scratch; keep the door frame lines.' }],
          queries: [{ id: 'door-frame-lines', query: { kind: 'find', noun: 'door frame lines', count: 'all' } }],
          removeLayerIds: [],
          upsertPre: [{
            id: 'fix-scratch',
            kind: 'patch',
            where: { part: 'scratch-mark' },
            protect: { part: 'door-frame-lines' },
            source: { inpaint: 'donor' },
            detail: 'none',
          }],
          keepReframe: true,
          reframe: null,
          upsertPost: [],
          summary: 'Protect the door frame lines while fixing the scratch.',
        };
      },
      review: async () => synthesizeVerdict({ measuredDoubts: [], reviewDoubts: [] }),
    });
    expect(followProtect.status).toBe('completed');
    if (followProtect.status !== 'completed') return;
    expect(maskDiffStats(followProtect.execution.raster, working.clean, working.scratchMask).mae)
      .toBeLessThan(beforeScratch.mae * 0.2);
    expect(maskDiffStats(followProtect.execution.raster, working.clean, working.gapMask).changedPx).toBe(0);

    // 2x native Keep publication must also keep 0 pixels changed on the door gap line.
    const keepProtectSteps = buildLayerProgramOperationRaster(followProtect.execution).programSteps ?? [];
    const keptProtect = await renderNativeLayerProgramPublication(native.scratched, keepProtectSteps, signal);
    expect(maskDiffStats(keptProtect.after, native.clean, native.gapMask).changedPx).toBe(0);

    // 3. Follow-up where planner rewrites intent WITHOUT a `protect` part, even on a loose mask
    //    that directly covers BOTH the scratch AND the door gap line! Host constraint must still protect the gap line.
    const looseMask = new Uint8Array(width * height);
    for (let y = working.nearBox.y; y < working.nearBox.y + working.nearBox.height; y++) {
      looseMask.fill(255, y * width + working.nearBox.x, y * width + working.nearBox.x + working.nearBox.width);
    }
    const baseAtlas = sceneModel.toPartAtlas();
    const looseAtlas: typeof baseAtlas = {
      ...baseAtlas,
      getMask: (ref, grid, roi) => {
        if ('part' in ref && ref.part === 'loose-scratch-area') {
          const targetSize = grid === 'native-roi' ? baseAtlas.nativeSize : baseAtlas.workingSize;
          const rx = roi?.x ?? 0;
          const ry = roi?.y ?? 0;
          const rw = roi?.width ?? targetSize.width;
          const rh = roi?.height ?? targetSize.height;
          const out = new Uint8Array(rw * rh);
          const sx = width / targetSize.width;
          const sy = height / targetSize.height;
          for (let y = 0; y < rh; y++) {
            const wy = Math.min(height - 1, Math.floor((ry + y) * sy));
            for (let x = 0; x < rw; x++) {
              const wx = Math.min(width - 1, Math.floor((rx + x) * sx));
              out[y * rw + x] = looseMask[wy * width + wx]!;
            }
          }
          return out;
        }
        return baseAtlas.getMask(ref, grid, roi);
      },
      isReliable: (ref) => ('part' in ref && ref.part === 'loose-scratch-area') || baseAtlas.isReliable(ref),
      listParts: () => Object.freeze([...baseAtlas.listParts(), 'loose-scratch-area']),
    };

    const looseWireScene = {
      ...wireScene,
      parts: [{
        id: 'loose-scratch-area',
        kind: 'mark',
        label: 'loose scratch area',
        box: near,
        coverage: 0.08,
        dominantRgb: [180, 180, 180] as readonly [number, number, number],
        reliable: true,
      }],
    };
    const followIntentOnly = await runLayerProgramFlow({
      programId: firstProgram.programId,
      sourceSha256: firstProgram.sourceSha256,
      goal: 'fix the scratch',
      existingProgram: first.program,
      steerDirection: 'Too far, back off. Keep the door frame lines.',
      workingSource: working.scratched,
      nativeSource: native.scratched,
      scene: looseWireScene,
      atlas: looseAtlas,
      pace: 'until-complete',
      imageServicesAllowed: false,
      sharePreviews: false,
      steerEpoch: 2,
      isSteerEpochCurrent: () => true,
      signal,
      runSource: (source, crop, alpha, ring, stage) =>
        runSourceWithContext(source, crop, alpha, ring, { fullPhoto: stage?.raster }),
      groundQuery,
      propose: async (ctx) => {
        if (ctx.mode !== 'diff') return null;
        return {
          kind: 'layer-program-diff',
          intent: [{ id: 'intent-scratch', layerId: 'fix-scratch', say: 'Fix only the scratch and keep the door frame lines.' }],
          queries: [],
          removeLayerIds: [],
          upsertPre: [{
            id: 'fix-scratch',
            kind: 'patch',
            where: { part: 'loose-scratch-area' },
            source: { inpaint: 'donor' },
            detail: 'none',
          }],
          keepReframe: true,
          reframe: null,
          upsertPost: [],
          summary: 'Back off and keep the door frame lines.',
        };
      },
      review: async () => synthesizeVerdict({ measuredDoubts: [], reviewDoubts: [] }),
    });
    expect(followIntentOnly.status).toBe('completed');
    if (followIntentOnly.status !== 'completed') return;
    expect(maskDiffStats(followIntentOnly.execution.raster, working.clean, working.scratchMask).mae)
      .toBeLessThan(beforeScratch.mae * 0.25);
    expect(maskDiffStats(followIntentOnly.execution.raster, working.clean, working.gapMask).changedPx).toBe(0);

    // 2x native Keep publication for intent-only follow-up must also protect the door gap line at native resolution!
    const keepIntentSteps = buildLayerProgramOperationRaster(followIntentOnly.execution).programSteps ?? [];
    const keptIntent = await renderNativeLayerProgramPublication(native.scratched, keepIntentSteps, signal);
    expect(maskDiffStats(keptIntent.after, native.clean, native.gapMask).changedPx).toBe(0);
  });
});
});

describe('layerProgramFlow.rect', () => {
  const S = 64;
  const RECT = { left: 2500, top: 2500, right: 5000, bottom: 7500 };

  const atlas: PartAtlas = {
    workingSize: { width: S, height: S }, nativeSize: { width: S, height: S },
    getMask: () => null, isReliable: () => false, listPicks: () => [], listParts: () => [], getPartMeta: () => null,
  };
  const document: RecordedContextDocumentV1 = {
    width: S, height: S,
    layers: [{ type: 'raster', visible: true, opacity: 1, blendMode: 'normal', offset: { x: 0, y: 0 }, size: { width: S, height: S } }],
  } as RecordedContextDocumentV1;

  const boxed = {
    id: 's1', say: 'Brighten the product', from: { historyIndex: 1, producer: 'operator-add-adjustment' }, kind: 'role-layer',
    literal: { id: 's1', kind: 'adjust', intent: 'Brighten', where: { role: 'subject' }, node: { type: 'brightness-contrast', params: { brightness: 0.4 } } },
    binding: { kind: 'relative-box', of: 'canvas', x0: 0.25, y0: 0.25, x1: 0.5, y1: 0.75 }, status: 'decided',
  } as unknown as RecordedStepV1;
  const automation: RecordedAutomationV1 = {
    schema: 'recorded-automation-v1', id: 'automation-1', name: 'Test', createdAt: '2026-12-12T00:00:00.000Z', steer: null, constraints: [], steps: [boxed],
  };

  function boundBoxProgram(): LayerProgram {
    const bound = bindRecordedToPhotoV1(compileRecordedV1(automation), {
      sourceSha256: 'b'.repeat(64), atlas, context: buildRecordedStepContextV1(document, null, atlas),
    });
    expect(bound.layerProgram?.pre[0]?.where).toEqual({ rect: RECT });
    return bound.layerProgram!;
  }

  type Reparse = (candidate: LayerProgram, base: LayerProgram) => LayerProgram | null;
  const reparse = (candidate: LayerProgram, base: LayerProgram): LayerProgram | null =>
    ((flow as unknown as { reparseHostLayerProgram?: Reparse }).reparseHostLayerProgram ?? (() => null))(candidate, base);

  function scene(): Raster {
    const data = new Uint8Array(S * S * 4);
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const o = (y * S + x) * 4;
      data[o] = 60 + x; data[o + 1] = 80 + y; data[o + 2] = (x * 3 + y * 5) % 200; data[o + 3] = 255;
    }
    return { width: S, height: S, data };
  }

  function noopWorker(): GeneralImageWorkerPort {
    const unused = async (): Promise<never> => { throw new Error('Unexpected worker call'); };
    return { status: unused, propose: unused, imageEdit: unused, experiment: unused, cancel: unused };
  }

  async function run(program: LayerProgram, viaWorker: boolean) {
    const working = scene();
    const asset: GeneralImageAsset = { id: 'source', name: 'Source', role: 'source', ...encodeGeneralImagePixels(S, S, working.data)! };
    const sources = viaWorker
      ? createGeneralImageProgramWorkerSources(noopWorker(), {
        source: asset, workingBytes: working.data, nativeSize: { width: S, height: S }, assets: [asset], layerSources: [],
        sceneModel: null, taskId: 'rect-flow', signal: AbortSignal.timeout(60_000),
        dispatchGenerativeSource: async () => { throw new Error('No paid call.'); },
      })
      : runSource;
    const result = await executeLayerProgram({
      program, atlas, target: 'preview', workingSource: working, nativeSource: working,
      cache: createLayerRenderCache(), resolveMatte: flow.adaptResolveMatteForRunner(), runSource: sources,
    });
    return { before: working, after: result.raster };
  }

  describe('recorded box program through the flow re-parses (rec-rectworker)', () => {
    it('survives the remembered projection and the host re-parse, then runs on the worker with exact pixels', async () => {
      const projected = projectRememberedLayerProgram(boundBoxProgram(), 'task-1', 'Brighten the product');
      expect(projected).not.toBeNull();
      expect(projected!.pre[0]!.where).toEqual({ rect: RECT });
      const repaired = { ...projected!, attempts: [] };
      expect(reparse(repaired, projected!)).not.toBeNull();

      const main = await run(projected!, false);
      const worker = await run(projected!, true);
      expect(Buffer.from(worker.after.data).equals(Buffer.from(main.after.data))).toBe(true);
      const alpha = rectMatteAlpha(RECT, { width: S, height: S }, { x: 0, y: 0, width: S, height: S });
      let inside = 0, outside = 0;
      for (let i = 0; i < S * S; i++) {
        const changed = [0, 1, 2].some(c => worker.after.data[i * 4 + c] !== worker.before.data[i * 4 + c]);
        if (changed && alpha[i] === 0) outside++;
        if (changed && alpha[i] === 255) inside++;
      }
      expect(outside).toBe(0);
      expect(inside).toBe(alpha.filter(a => a === 255).length);
    });

    it('a rect never enters a program whose base carried none (model-authored plans)', () => {
      const projected = projectRememberedLayerProgram(boundBoxProgram(), 'task-1', 'Brighten the product');
      expect(projected).not.toBeNull();
      const rectFree = { ...projected!, pre: [{ ...projected!.pre[0]!, where: { part: 'product' } }] } as LayerProgram;
      expect(reparse(rectFree, rectFree)).not.toBeNull();
      expect(reparse(projected!, rectFree)).toBeNull();
    });

    it('a model reply carrying rect is still refused', () => {
      const plan = (where: unknown) => ({ kind: 'layer-program-plan', intent: [], queries: [], summary: 'Brighten.', reframe: null, post: [],
        pre: [{ id: 'a', kind: 'adjust', where, node: { type: 'brightness-contrast', params: { brightness: 0.4 } } }] });
      expect(parseGeneralImageLayerProgramReply(plan({ part: 'product' }))).not.toBeNull();
      expect(parseGeneralImageLayerProgramReply(plan({ rect: RECT }))).toBeNull();
    });
  });
});

describe('layerProgramFlow.rectReparse', () => {
  type Rect = readonly [number, number, number, number];
  function facts(size: number, parts: Readonly<Record<string, readonly Rect[]>>) {
    const masks = new Map(Object.entries(parts).map(([id, rects]) => {
      const mask = new Uint8Array(size * size);
      for (const [x0, y0, x1, y1] of rects) for (let y = y0; y < y1; y++) mask.fill(255, y * size + x0, y * size + x1);
      return [id, mask] as const;
    }));
    const ids = [...masks.keys()];
    const atlas: PartAtlas = {
      workingSize: { width: size, height: size }, nativeSize: { width: size, height: size },
      getMask: (ref) => ('part' in ref ? masks.get(ref.part) ?? null : null),
      isReliable: () => true, listPicks: () => ids.map((_, i) => i + 1), listParts: () => ids, getPartMeta: () => null,
    };
    const document = { width: size, height: size, layers: [{ type: 'raster' as const, visible: true, opacity: 1, blendMode: 'normal', offset: { x: 0, y: 0 }, size: { width: size, height: size } }] };
    return { sourceSha256: 'd'.repeat(64), atlas, context: buildRecordedStepContextV1(document, null, atlas) };
  }
  const brighten: RecordedStepV1 = {
    id: 's1', say: 'Brighten the product', from: { historyIndex: 1, producer: 'operator-add-adjustment' }, kind: 'role-layer',
    literal: { id: 's1', kind: 'adjust', intent: 'Brighten', where: { role: 'subject' }, node: { type: 'brightness-contrast', params: { brightness: 0.4 } } },
    binding: { kind: 'role', where: { role: 'subject' } }, status: 'decided',
  };
  const box = (id: string, of: unknown, x0: number, y0: number, x1: number, y1: number) => ({
    ...brighten, id, literal: { ...brighten.literal, id }, binding: { kind: 'relative-box', of, x0, y0, x1, y1 },
  }) as unknown as RecordedStepV1;
  const automationOf = (steps: readonly RecordedStepV1[]): RecordedAutomationV1 =>
    ({ schema: 'recorded-automation-v1', id: 'automation-1', name: 'Test', createdAt: '2026-12-12T00:00:00.000Z', steer: null, constraints: [], steps });

  function bound(): LayerProgram {
    const photo = facts(128, { subject: [[32, 32, 96, 96]] });
    const plan = planRecordedReplayV1(compileRecordedV1(automationOf([brighten, box('b1', 'canvas', 0.1, 0.1, 0.3, 0.3)])), photo);
    expect(plan.status).toBe('ready');
    const base = (plan as { layerProgram: LayerProgram }).layerProgram;
    expect(base.pre.map(l => l.id)).toEqual(['s1', 'b1']);
    return base;
  }

  describe('reparseHostLayerProgram keeps every fixed-place layer of the base', () => {
    it('P2 refuses a candidate that drops a base rect layer or swaps it for a product-aimed layer', () => {
      const base = bound();
      const dropped: LayerProgram = { ...base, pre: base.pre.filter(l => l.id !== 'b1'), intent: base.intent.filter(i => i.layerId !== 'b1') };
      const replaced: LayerProgram = {
        ...base,
        pre: base.pre.map(l => l.id === 'b1' ? { ...l, id: 'b2', where: base.pre[0]!.where } : l),
        intent: base.intent.map(i => i.layerId === 'b1' ? { ...i, layerId: 'b2' } : i),
      };
      const d = reparseHostLayerProgram(dropped, base), r = reparseHostLayerProgram(replaced, base);
      console.log('P2 dropped accepted', d !== null, 'replaced accepted', r !== null);
      expect(d).toBeNull();
      expect(r).toBeNull();
    });

    it('accepts the base itself and a candidate that changes only a rect-free layer', () => {
      const base = bound();
      expect(reparseHostLayerProgram(base, base)).not.toBeNull();
      const tweaked: LayerProgram = {
        ...base,
        pre: base.pre.map(l => l.id === 's1' && l.kind === 'adjust' ? { ...l, node: { type: 'brightness-contrast', params: { brightness: 0.2 } } } : l),
      } as LayerProgram;
      expect(reparseHostLayerProgram(tweaked, base)).not.toBeNull();
      // Dropping the rect-free layer keeps every fixed place: still accepted.
      const noRole: LayerProgram = { ...base, pre: base.pre.filter(l => l.id !== 's1'), intent: base.intent.filter(i => i.layerId !== 's1') };
      expect(reparseHostLayerProgram(noRole, base)).not.toBeNull();
    });
  });
});
