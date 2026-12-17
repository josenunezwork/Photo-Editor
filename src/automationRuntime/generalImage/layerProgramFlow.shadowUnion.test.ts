import { describe, expect, it } from 'vitest';
import type { Layer, LayerProgram, MatteExpr, Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import type { SceneModel } from '@/lib/automation/generalImage/sceneModelTypes';
import { buildLayerProgramOperationRaster, renderLayerProgramPublication } from '@/lib/automation/generalImage/layerProgramKeep';
import { projectWriteScope, resolveMatte } from '@/lib/automation/generalImage/matteExpr';
import { runLayerProgramFlow, attachedShadowUnion, type LayerProgramFlowInput } from './layerProgramFlow';
import { createFixture, rect, size } from './layerProgramFlow.unionPaid.fixture';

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
