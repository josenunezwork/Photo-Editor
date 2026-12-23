import { readFileSync, realpathSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { sliceDestinationRoi } from '@/lib/automation/generalImage/detailTransfer';
import { rankCrops } from '@/lib/automation/generalImage/criticCoverageKernel';
import { withContainmentFence } from '@/lib/automation/generalImage/matteWriteScope';
import { parseGeneralImageLayerProgramContext, parseLayerProgram, type LayerProgramWireScene } from '@/lib/automation/generalImage/layerProgramContract';
import { GENERAL_IMAGE_LAYER_PROGRAM_COPY as COPY } from '@/lib/automation/generalImage/layerProgramCopy';
import { GENERAL_IMAGE_DONOR_PHASE_REFUSAL } from '@/lib/automation/generalImage/layerSourceProtocol';
import type {
  CandidateRankInput,
  Doubt,
  LayerProgram,
  PartAtlas,
  RankCropsFn,
  Raster,
  RgbCrop,
  RunSourceFn,
  Verdict,
} from '@/lib/automation/generalImage/layerProgramTypes';
import { projectWriteScope, resolveMatte } from '@/lib/automation/generalImage/matteExpr';
import { MARK_COLLAR_RUNG } from '@/lib/automation/generalImage/markCollarRepair';
import { applyHostRepairStep, nextRepairWithContext } from '@/lib/automation/generalImage/layerProgramRepair';
import { buildLayerProgramOperationRaster, renderLayerProgramPublication } from '@/lib/automation/generalImage/layerProgramKeep';
import { applyLayerPhotoResize, createLayerRenderCache, executeLayerProgram } from '@/lib/automation/generalImage/layerProgramRunner';
import { decodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { operationTestPhoto } from '@/lib/automation/generalImage/operationTestFixtures';
import { buildTier0SceneModel } from '@/lib/automation/generalImage/sceneModel';
import * as layerSources from '@/lib/automation/generalImage/sources';
import { runDeviceDonorInpaint, runSource, runSourceWithContext, SourceUnavailableError } from '@/lib/automation/generalImage/sources';
import type { PartQueryResolver } from '@/lib/automation/generalImage/layerProgramGrounding';
import * as productMeasurements from '@/lib/automation/generalImage/productReviewMeasurements';
import * as productRegion from '@/lib/automation/generalImage/productReviewRegion';
import { ModelAdmissionError } from './generalImageModelTurns';
import { createPaidPatchCache } from './paidPatchCache';
import { adaptResolveMatteForRunner, computeRasterMeanAbsError, createSceneModelQueryResolver, measureLayerProgramExecution, runLayerProgramFlow } from './layerProgramFlow';

const okGroundQuery: PartQueryResolver = entry => Object.freeze({
  kind: 'resolved' as const,
  id: entry.id,
  reliable: true,
  box: 'near' in entry.query && entry.query.near ? entry.query.near : Object.freeze({ left: 0, top: 0, right: 10_000, bottom: 10_000 }),
});

function makeSolidRaster(width: number, height: number, r: number, g: number, b: number): Raster {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = r; data[i + 1] = g; data[i + 2] = b; data[i + 3] = 255;
  }
  return { width, height, data };
}

function paintBox(raster: Raster, x0: number, y0: number, x1: number, y1: number, r: number, g: number, b: number): Raster {
  const data = raster.data.slice();
  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      const idx = (y * raster.width + x) * 4;
      data[idx] = r; data[idx + 1] = g; data[idx + 2] = b; data[idx + 3] = 255;
    }
  }
  return { width: raster.width, height: raster.height, data };
}

function makeBoxMask(width: number, height: number, x0: number, y0: number, x1: number, y1: number): Uint8Array {
  const mask = new Uint8Array(width * height);
  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) mask[y * width + x] = 255;
  }
  return mask;
}

function makeAtlas(width: number, height: number, masks: Readonly<Record<string, Uint8Array>>, picks: Readonly<Record<number, Uint8Array>>): PartAtlas {
  return {
    workingSize: { width, height },
    nativeSize: { width, height },
    getMask(ref) {
      if ('pick' in ref) return picks[ref.pick] ?? null;
      return masks[ref.part] ?? null;
    },
    isReliable: () => true,
    listPicks: () => Object.keys(picks).map(Number),
    listParts: () => Object.keys(masks),
  };
}

const baseScene: LayerProgramWireScene = {
  native: { width: 64, height: 64 },
  working: { width: 64, height: 64 },
  backdrop: 'plain',
  subject: { x: 8, y: 8, width: 32, height: 40 },
  tilt: null,
  corners: ['bottom-right'],
  logoReference: false,
  upscale: false,
  inpaintDonorAvailable: true,
  inpaintLamaAvailable: true,
  generativeEditAvailable: true,
  parts: [
    { pick: 1, id: 'subject', kind: 'product', label: 'Product', box: { left: 1250, top: 1250, right: 6250, bottom: 7500 }, reliable: true },
    { pick: 2, id: 'badge', kind: 'mark', label: 'Corner badge', box: { left: 7187, top: 7187, right: 9375, bottom: 9375 }, reliable: true },
  ],
};

const protectPlan = {
  kind: 'layer-program-plan',
  queries: [
    { id: 'mark', query: { kind: 'find', noun: 'sticker', count: 'one' } },
    { id: 'hardware', query: { kind: 'find', noun: 'metal door fittings excluding the stickers', count: 'all' } },
  ],
  intent: [{ id: 'i-edit', layerId: 'edit', say: 'Fill the sticker area and preserve the fittings.' }],
  pre: [{ id: 'edit', kind: 'patch', where: { part: 'mark' }, protect: { part: 'hardware' }, source: { fill: [80, 80, 80] }, detail: 'none' }],
  reframe: null, post: [], summary: 'Fill the sticker area.',
} as const;

describe('Turn-1 protect grounding repair', () => {
  it.each([
    ['rephrase', 2, 'completed'],
    ['rename', 2, 'completed'],
    ['drop protect', 2, 'cannot-meet'],
    ['change write scope', 2, 'cannot-meet'],
    ['widen query scope', 2, 'cannot-meet'],
    ['still missing', 2, 'cannot-meet'],
    ['becomes ambiguous', 2, 'cannot-meet'],
    ['introduce paid source', 2, 'cannot-meet'],
    ['repair budget exhausted', 2, 'cannot-meet'],
    ['protect ambiguous', 1, 'cannot-meet'],
    ['missing target', 1, 'cannot-meet'],
    ['both missing', 1, 'cannot-meet'],
    ['already grounded', 1, 'completed'],
  ])('%s uses %i planner turns and ends %s', async (scenario, calls, status) => {
    const source = makeSolidRaster(64, 64, 120, 120, 120);
    const tag = makeBoxMask(64, 64, 23, 14, 28, 21);
    const mark = makeBoxMask(64, 64, 11, 8, 29, 22);
    const atlas = {
      ...makeAtlas(64, 64, { mark, hardware: tag, 'door-fittings': tag }, {}),
      listParts: () => ['mark', 'hardware'],
    };
    const propose = vi.fn<import('./layerProgramFlow').LayerProgramFlowInput['propose']>(async context => {
      if (context.mode === 'plan') return protectPlan;
      expect(context.mode).toBe('repair');
      if (scenario === 'repair budget exhausted') throw new ModelAdmissionError('No repair calls remain.', 'repair-limit');
      expect(parseGeneralImageLayerProgramContext(context)).not.toBeNull();
      expect(context.repair?.doubt.note).toContain('Could not find the requested part.');
      expect(context.repair?.doubt.note).toMatch(/120.*excluding/);
      expect(context.refusedRungs).toContain('source:generative');
      const { protect: _protect, ...layer } = protectPlan.pre[0];
      const part = scenario === 'rename' ? 'door-fittings' : 'hardware';
      return {
        kind: 'layer-program-repair', targetLayerId: 'edit',
        queries: [{ id: part, query: { ...protectPlan.queries[1].query, noun: 'metal door fittings',
          ...(scenario === 'widen query scope' ? { count: 'one' as const } : {}) } }],
        replacementLayers: [{
          ...layer,
          ...(scenario === 'drop protect' ? {} : { protect: { part } }),
          ...(scenario === 'change write scope' ? { where: { part: 'whole-photo' } } : {}),
          ...(scenario === 'introduce paid source' ? { source: { generative: { prompt: 'Replace the area.', refs: [] } } } : {}),
        }],
        reframe: null, summary: 'Find the fittings.',
      };
    });
    const execute = vi.fn(runSource);
    const onDraftArrived = vi.fn();
    const onPhase = vi.fn();
    const missingReason = 'Could not find the requested part.';
    const outcome = await runLayerProgramFlow({
      programId: 'protect-repair', sourceSha256: 'a'.repeat(64), workingSource: source, scene: baseScene,
      atlas, pace: 'until-complete', sharePreviews: false, imageServicesAllowed: scenario === 'introduce paid source',
      steerEpoch: 0, isSteerEpochCurrent: () => true, signal: new AbortController().signal,
      propose, onDraftArrived, onPhase, runSource: execute,
      groundQuery: (entry, signal) => {
        const noun = 'noun' in entry.query ? entry.query.noun : '';
        const originalProtect = entry.id === 'hardware' && noun.includes('excluding');
        if ((scenario === 'protect ambiguous' && originalProtect)
          || (scenario === 'becomes ambiguous' && !originalProtect && entry.id === 'hardware')) {
          return { kind: 'ambiguous', id: entry.id, query: entry.query, noun, candidates: [] };
        }
        if ((entry.id === 'mark' && (scenario === 'missing target' || scenario === 'both missing'))
          || (originalProtect && scenario !== 'already grounded' && scenario !== 'missing target')
          || (entry.id === 'hardware' && scenario === 'still missing')) {
          return { kind: 'missing', id: entry.id, query: entry.query, noun, reason: missingReason };
        }
        return okGroundQuery(entry, signal);
      },
      review: async () => ({ state: 'clean', doubts: [] }),
    });
    expect(propose.mock.calls.map(([context]) => context.mode)).toEqual(calls === 2 ? ['plan', 'repair'] : ['plan']);
    expect(outcome).toMatchObject({ status, modelCalls: calls, repairSteps: calls - 1 });
    expect(onPhase.mock.calls.filter(([, summary]) => summary === COPY.protectGroundingRepairStatus)).toHaveLength(calls - 1);
    if (status === 'cannot-meet') {
      expect(outcome).toMatchObject({ groundingUnresolved: true, execution: null, verdict: { state: 'partial' } });
      if (calls === 2) expect(outcome).toMatchObject({ reason: missingReason, program: { queries: protectPlan.queries } });
      expect(execute).not.toHaveBeenCalled();
      expect(onDraftArrived).not.toHaveBeenCalled();
    } else {
      expect(outcome).toMatchObject({ execution: { raster: expect.anything() } });
      expect(execute).toHaveBeenCalled();
      if (outcome.status !== 'completed') throw new Error('Expected a completed draft.');
      expect(outcome.execution.raster.data).toEqual(paintBox(
        paintBox(source, 11, 8, 29, 22, 80, 80, 80), 23, 14, 28, 21, 120, 120, 120,
      ).data);
    }
  });
});

describe('Scope-filling protect query repair', () => {
  it.each(['rephrase', 'still whole', 'drop protect', 'change scope', 'already grounded'] as const)('%s', async scenario => {
    const source = makeSolidRaster(64, 64, 120, 120, 120);
    const mark = makeBoxMask(64, 64, 11, 8, 29, 22);
    const detail = makeBoxMask(64, 64, 23, 14, 28, 21);
    let protection = scenario === 'already grounded' ? detail : mark;
    const atlas: PartAtlas = { ...makeAtlas(64, 64, { mark }, {}),
      getMask: ref => 'part' in ref && ref.part === 'hardware' ? protection : mark };
    const plan = { ...protectPlan, queries: [protectPlan.queries[0],
      { id: 'hardware', query: { kind: 'find' as const, noun: 'door fittings', count: 'all' as const, within: { part: 'mark' } } }] };
    const propose = vi.fn<import('./layerProgramFlow').LayerProgramFlowInput['propose']>(async context => {
      if (context.mode === 'plan') return plan;
      expect(context.repair?.doubt.note).toContain(COPY.protectFillsScope);
      const { protect: _protect, ...unprotected } = plan.pre[0];
      return { kind: 'layer-program-repair', targetLayerId: 'edit',
        queries: [{ id: 'hardware', query: { ...plan.queries[1]!.query, noun: 'small metal handles' } }],
        replacementLayers: [{ ...(scenario === 'drop protect' ? unprotected : plan.pre[0]),
          ...(scenario === 'change scope' ? { where: { part: 'whole-photo' } } : {}) }],
        reframe: null, summary: 'Find the small fittings.' };
    });
    const groundQuery = vi.fn<PartQueryResolver>((entry, signal) => {
      if (entry.id === 'hardware' && entry.query.kind === 'find' && entry.query.noun === 'small metal handles') {
        protection = scenario === 'still whole' ? mark : detail;
      }
      return okGroundQuery(entry, signal);
    });
    const onDraftArrived = vi.fn();
    const partials: Uint8Array[] = [];
    const outcome = await runLayerProgramFlow({
      programId: 'protect-scope', sourceSha256: 'a'.repeat(64), workingSource: source, scene: baseScene,
      atlas, pace: 'until-complete', sharePreviews: false, imageServicesAllowed: false,
      steerEpoch: 0, isSteerEpochCurrent: () => true, signal: new AbortController().signal,
      propose, groundQuery, onDraftArrived,
      onPartialPreview: frame => { partials.push(decodeGeneralImagePixels(frame.pixels)!); },
      runSource, review: async () => ({ state: 'clean', doubts: [] }),
    });
    expect(propose).toHaveBeenCalledTimes(scenario === 'already grounded' ? 1 : 2);
    if (scenario === 'rephrase' || scenario === 'already grounded') {
      expect(outcome.status).toBe('completed');
      if (outcome.status !== 'completed') throw new Error('Expected repaired draft');
      const expected = paintBox(paintBox(source, 11, 8, 29, 22, 80, 80, 80), 23, 14, 28, 21, 120, 120, 120);
      expect(outcome.execution.raster.data).toEqual(expected.data);
      const operation = buildLayerProgramOperationRaster(outcome.execution, 0, source);
      expect(renderLayerProgramPublication(source, operation.programSteps!).after.data).toEqual(expected.data);
      expect(partials.at(-1)).toEqual(expected.data);
    } else {
      expect(outcome).toMatchObject({ status: 'cannot-meet', execution: null, groundingUnresolved: true });
      expect(onDraftArrived).not.toHaveBeenCalled();
      expect(partials).toHaveLength(0);
    }
    console.info('PROTECT_SCOPE_FLOW', JSON.stringify({ scenario, resolverCalls: groundQuery.mock.calls.length,
      modelCalls: propose.mock.calls.length, status: outcome.status }));
  });
});

const c08ReplayPath = process.env.G5GROUND_C08_REPLAY;
describe.runIf(Boolean(c08ReplayPath))('C08 B1 saved protect grounding replay', () => {
  it.each(['direct', 'rephrase', 'rename', 'drop', 'partial'] as const)('%s', async variant => {
    const path = c08ReplayPath!;
    if (/holdout|heldout/iu.test(path) || !path.endsWith('/C08-4286d2668e812a75/programs/1.json')) {
      throw new Error('Expected the named development capture.');
    }
    const physicalPath = realpathSync(path);
    if (/holdout|heldout/iu.test(physicalPath)) throw new Error('Expected a development capture.');
    const captured = parseLayerProgram(JSON.parse(readFileSync(physicalPath, 'utf8')));
    if (!captured) throw new Error('Saved C08 program is invalid.');
    const protection = captured.queries.find(entry => entry.id === 'tag-glyphs')?.query;
    if (protection?.kind !== 'find') throw new Error('Saved C08 has no protect find.');
    expect(protection.noun).toHaveLength(120);
    expect(protection.noun).toContain('excluding');
    expect(captured.pre.map(layer => layer.protect)).toEqual(Array(3).fill({ part: 'tag-glyphs' }));
    const shortNoun = 'black numbered tags';
    const part = variant === 'rename' ? 'numbered-tags' : 'tag-glyphs';
    const repairedQuery = { id: part, query: { ...protection, noun: shortNoun } };
    const secondProtect = { id: 'other-tags', query: { ...protection, noun: 'parcel labels excluding the printing' } };
    const size = { width: 100, height: 100 };
    const nativeSize = { width: 200, height: 200 };
    const marks = [[37, 24, 70, 33], [39, 36, 68, 46], [33, 49, 74, 59]] as const;
    const tags = [[46, 26, 51, 29], [46, 39, 51, 43], [46, 51, 51, 55]] as const;
    const raster = (scale: number, value: number) => {
      let image = makeSolidRaster(100 * scale, 100 * scale, 210, 210, 210);
      for (const [x0, y0, x1, y1] of marks) image = paintBox(image, x0 * scale, y0 * scale, x1 * scale, y1 * scale, value, value, value);
      for (const [x0, y0, x1, y1] of tags) image = paintBox(image, x0 * scale, y0 * scale, x1 * scale, y1 * scale, 37, 37, 37);
      return image;
    };
    const source = raster(1, 90);
    const native = raster(2, 90);
    const markMasks = marks.map(([x0, y0, x1, y1]) => makeBoxMask(100, 100, x0, y0, x1, y1));
    const tagMasks = tags.map(([x0, y0, x1, y1]) => makeBoxMask(100, 100, x0, y0, x1, y1));
    const protectMask = markMasks[0]!.map((_value, i) => tagMasks.some(mask => mask[i] === 255) ? 255 : 0);
    const masks = new Map([
      ...captured.queries.slice(0, 3).map((entry, index) => [entry.id, markMasks[index]!] as const),
      ['tag-glyphs', protectMask] as const,
    ]);
    const atlas: PartAtlas = {
      workingSize: size, nativeSize,
      listPicks: () => [1],
      listParts: () => [...masks.keys()],
      isReliable: ref => 'pick' in ref || masks.has(ref.part),
      getMask(ref, grid, roi) {
        const output = grid === 'working' ? size : nativeSize;
        const mask = 'pick' in ref ? new Uint8Array(10_000).fill(255) : masks.get(ref.part);
        return mask ? projectWriteScope(mask, size, output, roi ?? { x: 0, y: 0, ...output }) : null;
      },
    };
    const propose = vi.fn<import('./layerProgramFlow').LayerProgramFlowInput['propose']>(async context => {
      if (context.mode === 'plan') {
        return {
          kind: 'layer-program-plan', intent: captured.intent, reframe: captured.reframe, post: captured.post, summary: 'Replay.',
          pre: captured.pre.map((layer, i) => variant === 'partial' && i === 2 ? { ...layer, protect: { part: 'other-tags' } } : layer),
          queries: variant === 'partial' ? [...captured.queries, secondProtect]
            : captured.queries.map(entry => variant === 'direct' && entry.id === part ? repairedQuery : entry),
        };
      }
      expect(context.mode).toBe('repair');
      expect(parseGeneralImageLayerProgramContext(context)).not.toBeNull();
      expect(context.repair).toMatchObject({ targetLayerId: 'custom', frozenLayerIds: [], replayLayerIds: ['colors', 'available'] });
      const { protect: _protect, ...target } = captured.pre[0]!;
      return {
        kind: 'layer-program-repair', targetLayerId: 'custom', reframe: null, summary: 'Find the numbered tags.',
        queries: variant === 'partial' ? [repairedQuery, { ...secondProtect, query: { ...secondProtect.query, noun: 'parcel labels' } }] : [repairedQuery],
        replacementLayers: [{ ...target, ...(variant === 'drop' ? {} : { protect: { part } }) }],
      };
    });
    const execute = vi.fn<RunSourceFn>((operation, crop) => {
      expect(operation).not.toHaveProperty('generative');
      return { ...crop, data: crop.data.map((_value, i) => i % 4 === 3 ? 255 : 210) };
    });
    const outcome = await runLayerProgramFlow({
      programId: captured.programId, sourceSha256: captured.sourceSha256, steerEpoch: captured.steerEpoch,
      workingSource: source, nativeSource: native, scene: { ...baseScene, working: size, native: nativeSize, markRemoval: true },
      atlas, pace: 'until-complete', sharePreviews: false, imageServicesAllowed: false,
      isSteerEpochCurrent: () => true, signal: new AbortController().signal, propose, runSource: execute,
      review: async () => ({ state: 'clean', doubts: [] }),
      groundQuery: (entry, signal) => {
        const noun = 'noun' in entry.query ? entry.query.noun : '';
        if (noun.length >= 120 || /excluding|parcel labels/iu.test(noun)) {
          return { kind: 'missing', id: entry.id, query: entry.query, noun, reason: 'No numbered tags found.' };
        }
        if (noun === shortNoun) masks.set(entry.id, protectMask);
        return okGroundQuery(entry, signal);
      },
    });
    expect(propose.mock.calls.map(([context]) => context.mode)).toEqual(variant === 'direct' ? ['plan'] : ['plan', 'repair']);
    expect(outcome).toMatchObject({ modelCalls: variant === 'direct' ? 1 : 2, repairSteps: variant === 'direct' ? 0 : 1 });
    if (variant === 'drop' || variant === 'partial') {
      expect(outcome).toMatchObject({ status: 'cannot-meet', groundingUnresolved: true, execution: null, reason: 'No numbered tags found.' });
      expect(execute).not.toHaveBeenCalled();
    } else {
      if (outcome.status !== 'completed') throw new Error(`Expected delivery, got ${outcome.status}.`);
      expect(outcome.execution.traces.map(trace => trace.layerId)).toEqual(['custom', 'colors', 'available']);
      expect(outcome.program.pre.map(layer => layer.protect)).toEqual(Array(3).fill({ part }));
      expect(outcome.program.queries.map(entry => entry.id)).toEqual(['custom-ink', 'colors-ink', 'available-ink', part]);
      expect(Buffer.from(outcome.execution.raster.data).equals(raster(1, 210).data)).toBe(true);
      const steps = buildLayerProgramOperationRaster(outcome.execution).programSteps!;
      const kept = renderLayerProgramPublication(native, steps).after;
      expect(Buffer.from(kept.data).equals(raster(2, 210).data)).toBe(true);
    }
  });
});

it.each([[9, 10], [31, 34], [33, 34]])('keeps scene ambiguity with picks %i and %i', async (first, second) => {
  const pixels = operationTestPhoto(true);
  const scene = buildTier0SceneModel({
    pixels, nativeSize: pixels, documentRevision: 'pick-control',
  })!;
  const firstPart = { ...scene.getPart('product')!, name: 'left-tag', label: 'Tag', unreliable: undefined };
  const secondPart = { ...scene.getPart('corner-mark:bottom-right')!, name: 'right-tag', label: 'Tag', unreliable: undefined };
  vi.spyOn(scene, 'groundPartQuery').mockResolvedValue({ status: 'ambiguous', candidates: [firstPart, secondPart], reason: 'Two tags match.' });
  vi.spyOn(scene, 'getPickForPart').mockImplementation(name => name === firstPart.name ? first : second);
  vi.spyOn(scene, 'getPartByPick').mockImplementation(pick => pick === first ? firstPart : pick === second ? secondPart : null);
  const resolve = createSceneModelQueryResolver(scene);
  const entry = { id: 'tag', query: { kind: 'find', noun: 'tag', count: 'one' } } as const;
  const signal = new AbortController().signal;
  const wirePicks = [first, second].filter(pick => pick <= 32);
  expect(await resolve(entry, signal)).toMatchObject({ kind: wirePicks.length === 2 ? 'ambiguous' : 'missing' });
  expect(await resolve(entry, signal, { mayAskPerson: true })).toMatchObject({
    kind: 'ambiguous', candidates: wirePicks.map(pick => expect.objectContaining({ pick })),
    sceneChoices: [first, second].map(pick => expect.objectContaining({ candidate: expect.objectContaining({ pick }) })),
  });
});

describe('runLayerProgramFlow', () => {
  it.each([
    { name: 'protected boundary', target: 'badge', sourceX: 58, outputX: 39, violations: 46 },
    { name: 'adjacent background', target: 'badge', sourceX: 60, outputX: 40, violations: 0 },
    { name: 'explicit person edit', target: 'person:0', sourceX: 58, outputX: 39, violations: 0 },
  ])('measures a post-resize patch on the $name', async ({ target, sourceX, outputX, violations }) => {
    const source = makeSolidRaster(100, 99, 40, 40, 40);
    const native = makeSolidRaster(200, 198, 40, 40, 40);
    const size = { width: 67, height: 66 };
    const resized = applyLayerPhotoResize(source, size, native)!;
    const personMask = makeBoxMask(100, 99, 20, 0, 59, 99);
    const targetMask = makeBoxMask(100, 99, sourceX, 15, sourceX + 1, 84);
    const scene: LayerProgramWireScene = {
      ...baseScene, working: source, native,
      parts: [...baseScene.parts, {
        pick: 3, id: 'person:0', kind: 'person', label: 'Person',
        box: { left: 2000, top: 0, right: 5900, bottom: 10_000 }, reliable: true,
      }],
    };
    const atlas = { ...makeAtlas(100, 99, { [target]: targetMask }, {}), nativeSize: native };
    const program: LayerProgram = {
      programId: 'resized-post-patch', sourceSha256: 'a'.repeat(64), steerEpoch: 0,
      pre: [], intent: [], queries: [], attempts: [],
      reframe: { kind: 'frame', ...size, square: false, margin: null, marginPixels: null, padding: 'transparent' },
      post: [{ id: 'patch', kind: 'patch', where: { part: target }, source: { fill: [220, 40, 40] }, detail: 'none' }],
    };
    const execution = await executeLayerProgram({
      program, workingSource: source, atlas, target: 'preview', cache: createLayerRenderCache(),
      retainedReframe: () => resized.frame, resolveMatte: adaptResolveMatteForRunner(), runSource,
    });
    expect(execution.postReframeRaster?.data).toEqual(resized.raster.data);
    expect(execution.raster.data).toEqual(paintBox(resized.raster, outputX, 10, outputX + 1, 56, 220, 40, 40).data);

    const { measured } = measureLayerProgramExecution({
      program, execution, workingSource: source, scene, atlas, resolveMatte, personMask,
    });
    const personDoubts = measured.doubts.filter(doubt => /protected person mask/.test(doubt.note));
    expect(measured.measurements.personProtection?.violatedPixels).toBe(violations);
    expect(measured.fastFailed).toBe(violations > 0);
    expect(violations > 0 ? measured.failedCheckIds : measured.passedCheckIds).toContain('patch:person-protected');
    expect(personDoubts).toEqual(violations > 0
      ? [expect.objectContaining({ layerId: 'patch', gating: true })] : []);
    if (target === 'badge' && violations === 0) {
      const steps = buildLayerProgramOperationRaster(execution).programSteps!;
      expect(renderLayerProgramPublication(native, steps).after).toEqual(execution.raster);
    }
  });

  it('rejects post-resize competition candidates before offering a draft for Keep', async () => {
    const source = makeSolidRaster(100, 99, 40, 40, 40);
    const size = { width: 67, height: 66 };
    const resized = applyLayerPhotoResize(source, size, source)!;
    const personMask = makeBoxMask(100, 99, 20, 0, 59, 99);
    const targetMask = makeBoxMask(100, 99, 58, 15, 59, 84);
    const onDraftArrived = vi.fn();
    const onVerdict = vi.fn<(verdict: Verdict) => void>();
    const compete = vi.spyOn(layerSources, 'runLayerCompetition');
    try {
      const outcome = await runLayerProgramFlow({
        programId: 'resize-competition', sourceSha256: 'a'.repeat(64), workingSource: source,
        scene: { ...baseScene, working: source, native: source },
        atlas: makeAtlas(100, 99, { badge: targetMask }, { 2: targetMask }),
        pace: 'until-accepted', sharePreviews: false, imageServicesAllowed: false, steerEpoch: 0,
        isSteerEpochCurrent: () => true, signal: new AbortController().signal, groundQuery: okGroundQuery, personMask, resolveMatte,
        retainedReframe: () => resized.frame,
        runSource: (src, crop) => ({
          ...crop, data: makeSolidRaster(crop.width, crop.height, 'fill' in src ? 220 : 180, 40, 40).data,
        }),
        competitionConfig: { enabledKinds: { removal: true }, maxCandidates: 2 },
        onDraftArrived, onVerdict,
        review: async () => ({ state: 'clean', doubts: [] }),
        propose: async ({ mode }) => mode === 'plan' ? {
          kind: 'layer-program-plan', queries: [], pre: [], summary: 'Fill the strip.',
          intent: [{ id: 'fill', say: 'Fill the strip.', layerId: 'patch' }],
          reframe: { kind: 'frame', ...size, square: false, margin: null, marginPixels: null, padding: 'transparent' },
          post: [{ id: 'patch', kind: 'patch', where: { pick: 2 }, source: { fill: 'match-ring' }, detail: 'none' }],
        } : {
          kind: 'layer-program-cannot-meet', layerId: 'patch', reason: 'Overlaps the person.',
          deliverBestDraft: false, summary: 'Overlaps the person.',
        },
      });

      expect(compete).toHaveBeenCalledOnce();
      const competition: Awaited<ReturnType<typeof layerSources.runLayerCompetition>> = await compete.mock.results[0]?.value;
      const candidates = competition?.candidates ?? [];
      expect(candidates).toHaveLength(2);
      expect(candidates.map(candidate => candidate.score.personProtection?.violatedPixels)).toEqual([46, 46]);
      expect(candidates.map(candidate => candidate.score.passedHardChecks)).toEqual([false, false]);
      expect(onVerdict.mock.calls.flatMap(([verdict]) => verdict.doubts)).toContainEqual(
        expect.objectContaining({ primitive: 'protected-detail', note: expect.stringMatching(/46 changed pixel.*protected person mask/), gating: true }),
      );
      expect(onDraftArrived).not.toHaveBeenCalled();
      expect(outcome).toMatchObject({ status: 'cannot-meet', execution: null, deliverBestDraft: false });
    } finally {
      compete.mockRestore();
    }
  });

  it('ranks a later layer on the pixels the render draws when tone steps before it reach past white', async () => {
    const source = makeSolidRaster(100, 99, 230, 210, 190);
    const targetMask = makeBoxMask(100, 99, 30, 15, 59, 60);
    const whole = makeBoxMask(100, 99, 0, 0, 100, 99);
    const tone = (id: string, exposure: number) =>
      ({ id, kind: 'adjust', where: { pick: 1 }, node: { type: 'exposure', params: { exposure } } }) as const;
    const arrived: Awaited<ReturnType<typeof executeLayerProgram>>[] = [];
    await runLayerProgramFlow({
      programId: 'tone-competition', sourceSha256: 'a'.repeat(64), workingSource: source,
      scene: { ...baseScene, working: source, native: source },
      atlas: makeAtlas(100, 99, { badge: targetMask }, { 1: whole, 2: targetMask }),
      pace: 'until-accepted', sharePreviews: false, imageServicesAllowed: false, steerEpoch: 0,
      isSteerEpochCurrent: () => true, signal: new AbortController().signal, groundQuery: okGroundQuery, resolveMatte,
      runSource: (src, crop) => ({ ...crop, data: makeSolidRaster(crop.width, crop.height, 'fill' in src ? 200 : 180, 170, 150).data }),
      competitionConfig: { enabledKinds: { removal: true }, maxCandidates: 2 },
      onDraftArrived: ({ execution }) => { arrived.push(execution); },
      review: async () => ({ state: 'clean', doubts: [] }),
      propose: async ({ mode }) => mode === 'plan' ? {
        kind: 'layer-program-plan', queries: [], summary: 'Fill the strip.', reframe: null,
        intent: [{ id: 'fill', say: 'Fill the strip.', layerId: 'patch' }], pre: [tone('up', 1)],
        post: [tone('down', -1), { id: 'patch', kind: 'patch', where: { pick: 2 }, source: { fill: 'match-ring' }, detail: 'none' }],
      } : { kind: 'layer-program-cannot-meet', layerId: 'patch', reason: 'Done.', deliverBestDraft: true, summary: 'Done.' },
    });
    // The two tone steps cancel, so the photo comes back; from bytes it would come back clipped.
    expect([...arrived[0]!.raster.data.subarray(0, 4)]).toEqual([230, 210, 190, 255]);
    expect(arrived[0]!.traces.map(trace => [trace.layerId, trace.fromCache])).toEqual([['up', true], ['down', true], ['patch', true]]);
  });

  it('ranks a later layer on a sticker removal drawn with its rim, as the render draws it', async () => {
    const width = 140, height = 160;
    // A white sticker on ribbed metal; its edge darkens the two pixels around it.
    const data = Uint8Array.from({ length: width * height * 4 }, (_, i) => {
      if (i % 4 === 3) return 255;
      const x = (i >> 2) % width, y = Math.floor((i >> 2) / width);
      const out = Math.max(36 - x, x - 103, 30 - y, y - 69);
      return out <= 0 ? 244 : 172 + Math.round(34 * Math.sin((x * Math.PI) / 2)) - (out === 1 ? 62 : out === 2 ? 32 : 0);
    });
    const source: Raster = { width, height, data };
    const sticker = makeBoxMask(width, height, 36, 30, 104, 70);
    const strip = makeBoxMask(width, height, 40, 110, 100, 140);
    const atlas = makeAtlas(width, height, { badge: sticker }, { 1: makeBoxMask(width, height, 0, 0, width, height), 2: strip });
    const arrived: Awaited<ReturnType<typeof executeLayerProgram>>[] = [];
    await runLayerProgramFlow({
      programId: 'rim-competition', sourceSha256: 'a'.repeat(64), workingSource: source, goal: 'Remove the sticker.',
      scene: { ...baseScene, working: source, native: source, inpaintLamaAvailable: undefined },
      atlas: { ...atlas, getMarkCore: (ref, grid, roi) => projectWriteScope(atlas.getMask(ref, grid)!, source, source, roi ?? { x: 0, y: 0, width, height }) },
      pace: 'until-accepted', sharePreviews: false, imageServicesAllowed: false, steerEpoch: 0,
      isSteerEpochCurrent: () => true, signal: new AbortController().signal, groundQuery: okGroundQuery, resolveMatte: adaptResolveMatteForRunner(),
      runSource: Object.assign<RunSourceFn, Pick<RunSourceFn, 'workerDonorAvailable'>>((_source, crop, alpha) => {
        const filled = crop.data.slice();
        for (let i = 0; i < alpha.length; i += 1) if (alpha[i]) filled.set([171, 171, 171, 255], i * 4);
        return { ...crop, data: filled };
      }, { workerDonorAvailable: true }),
      competitionConfig: { enabledKinds: { removal: true }, maxCandidates: 2 },
      onDraftArrived: ({ execution }) => { arrived.push(execution); },
      review: async () => ({ state: 'clean', doubts: [] }),
      propose: async ({ mode }) => mode === 'plan' ? {
        kind: 'layer-program-plan', queries: [], summary: 'Remove the sticker.', reframe: null,
        intent: [{ id: 'i-remove', say: 'Remove the sticker.', layerId: 'remove' }],
        pre: [{ id: 'remove', kind: 'patch', where: { part: 'badge' }, source: { inpaint: 'donor' }, detail: 'none' }],
        post: [{ id: 'tone', kind: 'adjust', where: { pick: 1 }, node: { type: 'exposure', params: { exposure: 0.1 } } },
          { id: 'fill', kind: 'patch', where: { pick: 2 }, source: { fill: 'match-ring' }, detail: 'none' }],
      } : { kind: 'layer-program-cannot-meet', layerId: 'fill', reason: 'Done.', deliverBestDraft: true, summary: 'Done.' },
    });
    // More than the 68 by 40 sticker: the rim around it went too.
    expect(arrived[0]!.traces[0]!.changedPixels).toBeGreaterThan(68 * 40);
    expect(arrived[0]!.traces.slice(0, 3).map(trace => [trace.layerId, trace.fromCache])).toEqual([['remove', true], ['tone', true], ['fill', true]]);
  });

  it.each([true, false])('overlaps warmup with planning only with preview sharing (%s)', async sharePreviews => {
    let finishPlanning!: (value: null) => void;
    let failWarmup!: (error: Error) => void;
    const planning = new Promise<null>(resolve => { finishPlanning = resolve; });
    const warmup = new Promise<void>((_resolve, reject) => { failWarmup = reject; });
    const propose = vi.fn(() => planning);
    const prewarm = vi.fn(() => warmup);
    const signal = new AbortController().signal;
    const result = runLayerProgramFlow({
      programId: 'warmup', sourceSha256: 'a'.repeat(64), workingSource: makeSolidRaster(64, 64, 1, 2, 3),
      scene: baseScene, atlas: makeAtlas(64, 64, {}, {}), pace: 'until-accepted',
      sharePreviews, imageServicesAllowed: false, prewarm, signal,
      steerEpoch: 0, isSteerEpochCurrent: () => true, groundQuery: okGroundQuery,
      review: async () => ({ state: 'clean', doubts: [] }), propose,
    });
    await vi.waitFor(() => expect(propose).toHaveBeenCalledOnce());
    if (sharePreviews) {
      expect(prewarm).toHaveBeenCalledExactlyOnceWith(signal);
      expect(propose.mock.invocationCallOrder[0]).toBeLessThan(prewarm.mock.invocationCallOrder[0]!);
    } else {
      expect(prewarm).not.toHaveBeenCalled();
    }
    finishPlanning(null);
    expect((await result).status).toBe('cannot-meet');
    if (sharePreviews) failWarmup(new Error('Unavailable'));
  });

  it.each(['refuse', 'auto'] as const)('runs the selective crop planner reply with padding=%s', async padding => {
    const raster = makeSolidRaster(64, 64, 245, 244, 243);
    const plan = {
      kind: 'layer-program-plan', queries: [], pre: [], post: [], summary: 'Crop around the whole product.',
      intent: [{ id: 'crop', layerId: 'reframe', say: 'Crop around the whole product.' }],
      reframe: { kind: 'crop', box: { left: 2500, top: 0, right: 7500, bottom: 10_000 },
        width: 160, height: 90, margin: 0.06, padding },
    } as const;
    const propose = vi.fn(async () => plan);
    const runSource = vi.fn<RunSourceFn>();
    const checkGenerativeScope = vi.fn();
    const onDraft = vi.fn();
    const result = await runLayerProgramFlow({
      programId: 'crop-proof', sourceSha256: 'c'.repeat(64), workingSource: raster,
      scene: { ...baseScene, subject: null }, atlas: makeAtlas(64, 64, {}, {}),
      pace: 'until-complete', sharePreviews: false, imageServicesAllowed: false,
      steerEpoch: 0, isSteerEpochCurrent: () => true, signal: new AbortController().signal,
      groundQuery: okGroundQuery, propose, resolveMatte, runSource, checkGenerativeScope, onDraftArrived: onDraft,
      review: async () => { throw new Error('Preview sharing is off.'); },
    });
    expect(propose).toHaveBeenCalledTimes(1);
    expect(runSource).not.toHaveBeenCalled();
    if (padding === 'refuse') {
      expect(result).toMatchObject({ status: 'cannot-meet', reason: COPY.cropCannotFit, execution: null, deliverBestDraft: false });
      expect(onDraft).not.toHaveBeenCalled();
      expect(checkGenerativeScope).not.toHaveBeenCalled();
    } else {
      expect(result).toMatchObject({
        status: 'completed', execution: { raster: { width: 160, height: 90 }, reframeFrame: { crop: { padding: [245, 244, 243] } } },
      });
      expect(onDraft).toHaveBeenCalledTimes(1);
      expect(checkGenerativeScope).toHaveBeenCalledTimes(1);
    }
  });

  it('attaches a measured backdrop warning after a product adjustment and keeps it after a clean reply', async () => {
    const workingSource = paintBox(makeSolidRaster(64, 64, 245, 245, 245), 8, 8, 25, 43, 90, 52, 24);
    const subject = makeBoxMask(64, 64, 8, 8, 25, 43);
    const erroneousPocket = makeBoxMask(64, 64, 25, 24, 33, 33);
    const atlas = makeAtlas(64, 64, { subject: subject.map((alpha, i) => alpha | erroneousPocket[i]!) }, {});
    const program: LayerProgram = {
      programId: 'backdrop-with-pocket', sourceSha256: 'a'.repeat(64), steerEpoch: 0, queries: [], attempts: [],
      intent: [{ id: 'backdrop', layerId: 'background', say: 'Replace the background.' }], reframe: null, post: [],
      pre: [
        { id: 'background', kind: 'patch', where: { not: { part: 'subject' } }, source: { fill: [174, 149, 133] }, detail: 'none' },
        { id: 'exposure', kind: 'adjust', where: { part: 'subject' }, node: { type: 'exposure', params: { exposure: 0.2 } } },
      ],
    };
    const rendered = await executeLayerProgram({
      program, atlas, workingSource, cache: createLayerRenderCache(), target: 'preview',
      resolveMatte: adaptResolveMatteForRunner(), runSource,
    });
    const expectedKeep = renderLayerProgramPublication(workingSource, buildLayerProgramOperationRaster(rendered).programSteps!).after;
    const note = expect.objectContaining({ note: COPY.backgroundResidue, from: 'measured', gating: false });
    const review = vi.fn<import('@/lib/automation/generalImage/layerProgramTypes').ReviewDraftFn>(
      async () => ({ state: 'clean', doubts: [] }),
    );
    const onDraftArrived = vi.fn<NonNullable<Parameters<typeof runLayerProgramFlow>[0]['onDraftArrived']>>(
      async arrival => {
        expect(review).not.toHaveBeenCalled();
        expect(arrival.verdict?.doubts).toEqual([note]);
        expect(arrival.measuredChecksPassed).toBe(true);
        expect(arrival.execution.raster.data).toEqual(rendered.raster.data);
      },
    );
    const outcome = await runLayerProgramFlow({
      programId: program.programId, sourceSha256: program.sourceSha256, existingProgram: program,
      workingSource, scene: baseScene, atlas, pace: 'until-complete', sharePreviews: true,
      imageServicesAllowed: false, steerEpoch: 0, isSteerEpochCurrent: () => true,
      signal: new AbortController().signal, groundQuery: okGroundQuery, runSource, review, onDraftArrived,
      propose: async () => { throw new Error('An advisory warning must not request repair.'); },
    });
    expect(onDraftArrived).toHaveBeenCalledTimes(1);
    expect(review).toHaveBeenCalledTimes(1);
    expect(outcome).toMatchObject({ status: 'completed', verdict: { state: 'look', doubts: [note] } });
    if (outcome.status !== 'completed') throw new Error('Expected a keepable draft.');
    const keep = buildLayerProgramOperationRaster(outcome.execution);
    expect(renderLayerProgramPublication(workingSource, keep.programSteps!).after.data).toEqual(expectedKeep.data);
  });

  const removalFixtures = [
    { name: 'red sticker', box: [20, 40, 40, 60], source: { inpaint: 'donor' } },
    { name: 'one-pixel stroke', box: [25, 20, 26, 80], source: { inpaint: 'donor' } },
    { name: 'stroke against same-colour trim', box: [25, 20, 26, 80], source: { inpaint: 'lama' }, scoped: true },
    { name: 'typed mark removal', box: [20, 40, 40, 60], source: { op: 'remove-mark', params: {} }, scoped: true },
    { name: 'typed corner mark removal', box: [82, 82, 100, 100], source: { op: 'remove-corner-mark', params: { corner: 'bottom-right' } }, scoped: true },
  ] as const;

  const nativeGrids = [{ width: 200, height: 200 }, { width: 400, height: 400 }, { width: 201, height: 203 }];
  const removalCases = removalFixtures.flatMap(fixture => nativeGrids.map(nativeSize => ({ ...fixture, nativeSize })));
  it.each(removalCases)('fully erases $name on the first pass at $nativeSize.width × $nativeSize.height', async fixture => {
    const size = { width: 100, height: 100 }, { nativeSize } = fixture;
    const [left, top, right, bottom] = fixture.box;
    const scoped = 'scoped' in fixture;
    const guardX = right === size.width ? left - 1 : right;
    const mark = makeBoxMask(size.width, size.height, left, top, right, bottom);
    const trim = makeBoxMask(size.width, size.height, guardX, top, guardX + 1, bottom);
    const rowAtTop = (y: number, height: number) => Math.floor((y + 0.5) * size.height / height) === top
      && Math.floor((y - 0.5) * size.height / height) < top;
    const buildPhoto = (output: typeof size, isNative: boolean) => {
      const before = makeSolidRaster(output.width, output.height, 160, 160, 160);
      const permission = new Uint8Array(output.width * output.height).fill(255);
      const expected = before.data.slice();
      const pigment = [220, 30, 30, 255];
      let admitted = 0;
      let excluded = 0;
      for (let y = 0; y < output.height; y++) {
        for (let x = 0; x < output.width; x++) {
          const wx = Math.floor((x + 0.5) * size.width / output.width);
          const wy = Math.floor((y + 0.5) * size.height / output.height);
          const cell = wy * size.width + wx;
          const index = y * output.width + x;
          // Exclude the first native row of the mark without moving its working-grid boundary.
          if (scoped && isNative && rowAtTop(y, output.height) && mark[cell]) permission[index] = 0;
          if (mark[cell] || (scoped && trim[cell])) before.data.set(pigment, index * 4);
          // Compound scopes authorize only native pixels whose entire footprint fits inside the mark.
          const withinScope = !scoped || (x * size.width >= left * output.width && (x + 1) * size.width <= right * output.width
            && y * size.height >= top * output.height && (y + 1) * size.height <= bottom * output.height);
          const removable = mark[cell] && permission[index] && withinScope;
          if (removable) admitted++;
          if (!removable && (mark[cell] || (scoped && trim[cell]))) {
            expected.set(before.data.subarray(index * 4, index * 4 + 4), index * 4);
            excluded++;
          }
        }
      }
      return { before, permission, expected, admitted, excluded };
    };
    const working = buildPhoto(size, false);
    const native = buildPhoto(nativeSize, true);
    const atlas: PartAtlas = {
      ...makeAtlas(size.width, size.height, { mark, trim }, {}), nativeSize,
      getMask(ref, grid, roi) {
        if (!('part' in ref)) return null;
        const alpha = ref.part === 'mark' ? mark : ref.part === 'trim' ? trim : null;
        const output = grid === 'working' ? size : nativeSize;
        return alpha ? projectWriteScope(alpha, size, output, roi ?? { x: 0, y: 0, ...output }) : null;
      },
      getMarkCore: scoped ? (_ref, grid, roi) => {
        const output = grid === 'working' ? size : nativeSize;
        return projectWriteScope(mark, size, output, roi ?? { x: 0, y: 0, ...output });
      } : undefined,
    };
    const markRef = { part: 'mark' };
    const program: LayerProgram = {
      programId: 'first-pass-removal', sourceSha256: 'a'.repeat(64), steerEpoch: 0, queries: [],
      pre: [{ id: 'remove', kind: 'patch', source: fixture.source, detail: 'none',
        where: scoped ? { minus: [{ union: [markRef, { part: 'trim' }] }, { part: 'trim' }] } : markRef }],
      post: [], reframe: null, attempts: [],
      intent: [{ id: 'goal', layerId: 'remove', say: 'Remove the mark.' }],
    };
    const cache = createLayerRenderCache();
    const runPatch = vi.fn<RunSourceFn>((_source, crop) => ({
      ...crop, data: makeSolidRaster(crop.width, crop.height, 160, 160, 160).data,
    }));
    const flow = () => runLayerProgramFlow({
      programId: program.programId, sourceSha256: program.sourceSha256, existingProgram: program,
      workingSource: working.before, nativeSource: native.before, cache,
      scene: { ...baseScene, working: size, native: nativeSize, parts: [] }, atlas,
      pace: 'until-complete', sharePreviews: true, imageServicesAllowed: false,
      steerEpoch: 0, isSteerEpochCurrent: () => true, signal: new AbortController().signal,
      groundQuery: okGroundQuery, propose: async () => null, competitionConfig: { enabledKinds: { removal: false } },
      runSource: runPatch, review: async () => ({ state: 'clean', doubts: [] }),
    });
    expect(native.admitted).toBeGreaterThan(0);
    if (scoped) expect(native.excluded).toBeGreaterThan(0);
    for (const fromCache of [false, true]) {
      const outcome = await flow();
      if (outcome.status !== 'completed') throw new Error(`Expected a first-pass draft, got ${outcome.status}.`);
      expect(outcome.program.attempts).toHaveLength(0);
      expect(outcome.execution.traces.map(trace => trace.fromCache)).toEqual([fromCache]);
      expect(outcome.execution.raster.data.every((value, index) => value === working.expected[index])).toBe(true);
      const steps = buildLayerProgramOperationRaster(outcome.execution).programSteps ?? [];
      expect(steps.map(step => step.kind)).toEqual(['masked-patch']);
      const kept = renderLayerProgramPublication(native.before, steps, native.permission).after;
      let mismatchingPixels = 0;
      for (let i = 0; i < kept.data.length; i += 4) {
        if (kept.data[i] !== native.expected[i] || kept.data[i + 1] !== native.expected[i + 1]
          || kept.data[i + 2] !== native.expected[i + 2] || kept.data[i + 3] !== native.expected[i + 3]) mismatchingPixels++;
      }
      expect(mismatchingPixels).toBe(0);
    }
    expect(runPatch).toHaveBeenCalledTimes(1);
  });

  it.each(['fringe', 'target label', 'collateral', 'outside scope', 'explicit protection', 'protected part', 'connected trim'] as const)(
    'preserves the donor boundary during ordinary repairs for %s', async kind => {
      const preprotected = kind === 'fringe' || kind === 'target label' || kind === 'explicit protection';
      const size = { width: 64, height: 64 };
      const { width, height } = size;
      const clean = makeSolidRaster(width, height, 130, 101, 90);
      let source = paintBox(clean, 28, 28, 36, 36, 27, 206, 75);
      if (kind !== 'collateral') source = paintBox(source, 36, 32, 37, 33, 27, 206, 75);
      source = paintBox(source, 38, 32, 39, 33, 27, 206, 75);
      if (kind === 'connected trim') source = paintBox(source, 36, 32, 40, 33, 27, 206, 75);
      const core = makeBoxMask(width, height, 28, 28, 36, 36);
      const target = makeBoxMask(width, height, 28, 28, kind === 'connected trim' ? 36 : 37, 36);
      const logo = makeBoxMask(width, height, 36, 32, 37, 33);
      const near = makeBoxMask(width, height, 24, 24, kind === 'outside scope' ? 36 : 42, 40);
      const atlas: PartAtlas = {
        ...makeAtlas(width, height, { badge: core }, {}),
        getMask: (ref, _grid, roi) => {
          const mask = 'part' in ref && ref.part === 'logo' ? logo : target;
          return roi ? projectWriteScope(mask, size, size, roi) : mask;
        },
        getMarkCore: (_ref, _grid, roi) => roi ? projectWriteScope(core, size, size, roi) : core,
        listEdgeProtectedParts: () => kind === 'protected part' ? ['logo'] : kind === 'target label' ? ['badge'] : [],
      };
      const layer = {
        id: 'badge-edit', kind: 'patch', source: { inpaint: 'donor' }, detail: 'none',
        where: { part: 'badge' },
      } as const;
      const program: LayerProgram = {
        programId: 'collar', sourceSha256: 'a'.repeat(64), steerEpoch: 0,
        intent: [{ id: 'remove', layerId: layer.id, say: 'Remove the printed badge.' }],
        queries: [], pre: [layer], post: [], reframe: null, attempts: [],
      };
      const doubt: Doubt = {
        layerId: layer.id, primitive: kind === 'connected trim' ? 'seam' : 'protected-detail', about: 'where',
        box: { left: 5400, right: 6400, top: 4500, bottom: 5600 },
        from: 'review', gating: true, note: 'Check the detail at the edge of the edit.',
      };
      const protect: LayerProgram['pre'][number]['protect'] = { ring: layer.where, px: -1 };
      const beforeProtection = kind === 'explicit protection' ? { ...program, pre: [{ ...layer, protect }] } : program;
      const protectStep = nextRepairWithContext(beforeProtection, { ...doubt, primitive: 'protected-detail' },
        { imageServicesAllowed: false });
      if (protectStep.kind !== 'host-step') throw new Error('Expected a protect-ring step.');
      const existingProgram = preprotected
        ? applyHostRepairStep(beforeProtection, protectStep, doubt, 'att-1') : program;
      const attempted: string[] = [];
      const reviewedFringe: number[] = [];
      const runPatch: RunSourceFn = (_source, crop) => {
        const data = makeSolidRaster(crop.width, crop.height, 130, 101, 90).data;
        if (kind !== 'collateral') {
          data.set([27, 206, 75, 255], ((32 - crop.roi.y) * crop.width + 36 - crop.roi.x) * 4);
        }
        return { ...crop, data };
      };
      const outcome = await runLayerProgramFlow({
        programId: program.programId, sourceSha256: program.sourceSha256, workingSource: source, existingProgram,
        scene: baseScene, atlas, pace: 'until-complete', sharePreviews: true, imageServicesAllowed: false,
        steerEpoch: 0, isSteerEpochCurrent: () => true, signal: new AbortController().signal,
        resolveMatte, runSource: runPatch, groundQuery: okGroundQuery, propose: async () => null,
        writePermissionMask: { alpha: near, size }, competitionConfig: { enabledKinds: { removal: false } },
        review: async ({ after }) => {
          const pixel = (32 * width + 36) * 4;
          reviewedFringe.push(after.data[pixel]!);
          return after.data[pixel] === 130 && kind !== 'collateral'
            ? { state: 'clean', doubts: [] }
            : { state: 'look', doubts: [doubt] };
        },
        onProgram: program => attempted.push(...program.attempts.map(attempt => attempt.rung)),
      });
      if (kind === 'fringe' || kind === 'target label') {
        expect(attempted[0]).toBe('host:adjust-matte:protect-ring');
        expect(attempted).toContain(MARK_COLLAR_RUNG);
      } else {
        expect(attempted).not.toContain(MARK_COLLAR_RUNG);
      }
      if (kind === 'connected trim') expect(attempted[0]).toBe('model:repair-layer');
      else if (kind === 'explicit protection') expect(attempted[0]).toBe('host:touch-up-over');
      else expect(attempted).toContain('host:adjust-matte:protect-ring');
      expect(reviewedFringe.length).toBeGreaterThan(0);
      expect([...new Set(reviewedFringe)]).toEqual([kind === 'collateral' ? 130 : 27]);
      if (!('execution' in outcome) || !outcome.execution) throw new Error('Expected a retained draft.');
      const steps = buildLayerProgramOperationRaster(outcome.execution).programSteps ?? [];
      expect(renderLayerProgramPublication(source, steps).after.data).toEqual(outcome.execution.raster.data);
    },
  );

  it.each(['minus', 'intersect', 'protected-detail'] as const)(
    'preserves the excluded product trim at preview and native Keep for %s', async kind => {
      const size = { width: 100, height: 100 };
      const nativeSize = { width: 200, height: 200 };
      const photo = ({ width, height }: typeof size, scale: number) =>
        paintBox(makeSolidRaster(width, height, 160, 160, 160), 20 * scale, 40 * scale, 55 * scale, 60 * scale, 220, 30, 30);
      const working = photo(size, 1);
      const native = photo(nativeSize, 2);
      const mark = makeBoxMask(100, 100, kind === 'protected-detail' ? 20 : 21, 40, kind === 'protected-detail' ? 40 : 45, 60);
      const logo = makeBoxMask(100, 100, 40, 40, 55, 60);
      const pick = makeBoxMask(100, 100, 0, 0, 40, 100);
      const leftFringe = makeBoxMask(100, 100, 20, 40, 21, 60);
      const parts: Readonly<Record<string, Uint8Array>> = { mark, logo };
      const atlas: PartAtlas = {
        ...makeAtlas(100, 100, { mark, logo }, { 1: pick }),
        nativeSize,
        getMask(ref, grid, roi) {
          const mask = 'pick' in ref ? ref.pick === 1 ? pick : null
            : ref.part.startsWith('l1_touchup_') ? leftFringe : parts[ref.part];
          const output = grid === 'working' ? size : nativeSize;
          return mask ? projectWriteScope(mask, size, output, roi ?? { x: 0, y: 0, ...output }) : null;
        },
        getMarkCore: (ref, _grid, roi) => 'part' in ref && ref.part === 'mark'
          ? projectWriteScope(mark, size, size, roi ?? { x: 0, y: 0, ...size }) : null,
      };
      const markRef = { part: 'mark' };
      const where: LayerProgram['pre'][number]['where'] = kind === 'minus' ? { minus: [markRef, { part: 'logo' }] }
        : kind === 'intersect' ? { intersect: [markRef, { pick: 1 }] } : markRef;
      const program: LayerProgram = {
        programId: 'trim', sourceSha256: 'a'.repeat(64), steerEpoch: 0, queries: [],
        pre: [{ id: 'l1', kind: 'patch', source: { inpaint: 'donor' }, detail: 'none', where }],
        intent: [{ id: 'remove', layerId: 'l1', say: 'Remove the sticker.' }],
        post: [], reframe: null, attempts: [],
      };
      const doubt: Doubt = {
        layerId: 'l1', from: 'review', gating: true, note: 'Check the edge.',
        primitive: kind === 'protected-detail' ? 'protected-detail' : 'seam',
        about: kind === 'protected-detail' ? 'where' : 'what',
        box: { left: 1800, right: 2400, top: 3800, bottom: 6200 },
      };
      const attempted: string[] = [];
      const outcome = await runLayerProgramFlow({
        programId: program.programId, sourceSha256: program.sourceSha256, workingSource: working, existingProgram: program,
        scene: { ...baseScene, working: size, native: nativeSize, parts: [] }, atlas,
        pace: 'until-complete', sharePreviews: true, imageServicesAllowed: false,
        steerEpoch: 0, isSteerEpochCurrent: () => true, signal: new AbortController().signal,
        groundQuery: okGroundQuery, propose: async () => null, competitionConfig: { enabledKinds: { removal: false } },
        runSource: (_source, crop) => ({ ...crop, data: makeSolidRaster(crop.width, crop.height, 160, 160, 160).data }),
        review: async ({ after }) => attempted.length > 0 || (kind !== 'protected-detail' && after.data[(40 * 100 + 20) * 4] === 160)
          ? { state: 'clean', doubts: [] } : { state: 'look', doubts: [doubt] },
        onProgram: program => attempted.push(...program.attempts.map(attempt => attempt.rung)),
      });
      if (outcome.status !== 'completed') throw new Error(`Expected a repaired draft, got ${outcome.status}.`);
      const kept = renderLayerProgramPublication(native, buildLayerProgramOperationRaster(outcome.execution).programSteps ?? []).after;
      // The pre-collar repair wrote zero pixels here. Compare the actual bytes on each grid.
      for (const [before, after, scale] of [[working, outcome.execution.raster, 1], [native, kept, 2]] as const) {
        for (let y = 0; y < before.height; y++) {
          const start = (y * before.width + 40 * scale) * 4;
          const end = (y + 1) * before.width * 4;
          expect(after.data.subarray(start, end)).toEqual(before.data.subarray(start, end));
        }
      }
      expect(attempted[0]).toBe(kind === 'protected-detail' ? 'host:adjust-matte:protect-ring' : 'host:touch-up-over');
      if (kind !== 'protected-detail') {
        expect(outcome.execution.raster.data[(40 * 100 + 20) * 4]).toBeLessThan(220);
        expect(kept.data[(80 * 200 + 40) * 4]).toBeLessThan(220);
      }
    },
  );

  it.each([
    { size: 80, margin: 8, defect: 'none' },
    { size: 80, margin: 8, defect: 'missing bounds' },
    { size: 80, margin: 8, defect: 'extra clause' },
    { size: 3000, margin: 5, defect: 'large enlargement' },
    { size: 600, margin: 30, defect: 'disconnected piece' },
    { size: 600, margin: 30, defect: 'cast shadow' },
    { size: 200, margin: null, defect: 'zero margins' },
    { size: 600, margin: 30, defect: 'studio gradient' },
    { size: 1600, height: 800, margin: null, percent: 0.1, defect: 'longest side' },
  ])('reviews planner-produced framing with $defect', async ({ size, height = size, margin, percent = null, defect }) => {
    const mask = makeBoxMask(200, 200, 50, 50, 150, 150);
    let source = paintBox(makeSolidRaster(200, 200, 242, 242, 242), 50, 50, 150, 150, 40, 80, 120);
    if (defect === 'disconnected piece') source = paintBox(source, 165, 60, 195, 80, 40, 80, 120);
    if (defect === 'cast shadow') source = paintBox(source, 150, 110, 196, 140, 200, 200, 200);
    if (defect === 'studio gradient') {
      for (let x = 0; x < 200; x++) {
        const grey = Math.round(232 + 20 * x / 199);
        for (let y = 0; y < 200; y++) {
          if (!mask[y * 200 + x]) source.data.fill(grey, (y * 200 + x) * 4, (y * 200 + x) * 4 + 3);
        }
      }
    }
    const dimensions = { width: 200, height: 200 };
    const goal = defect === 'longest side' ? 'Resize to 1600 × 800 with 10% margins on each end of its longest side.'
      : margin === null ? 'Center the product in a square.'
        : `Center the product. Resize to ${size} × ${height} with ${margin} px margins.${defect === 'extra clause' ? ' Remove the logo.' : ''}`;
    const review = vi.fn(async (): Promise<Verdict> => ({ state: 'clean', doubts: [] }));
    await runLayerProgramFlow({
      programId: 'measured-frame', sourceSha256: 'a'.repeat(64), goal, workingSource: source,
      scene: { ...baseScene, native: dimensions, working: dimensions },
      atlas: makeAtlas(200, 200, {}, defect === 'missing bounds' ? {} : { 1: mask }),
      pace: 'until-accepted', sharePreviews: true, imageServicesAllowed: false,
      steerEpoch: 0, isSteerEpochCurrent: () => true, signal: new AbortController().signal,
      resolveMatte, runSource, groundQuery: okGroundQuery, review,
      propose: async () => ({
        kind: 'layer-program-plan', intent: [{ id: 'frame', layerId: 'reframe', say: 'Center the product.' }],
        pre: [], post: [], queries: [], summary: 'Center the product.',
        reframe: { kind: 'frame', width: size, height, square: size === height, margin: percent, marginPixels: margin, padding: 'auto', subject: { pick: 1 } },
      }),
    });
    expect(review).toHaveBeenCalledOnce();
  }, 15_000);

  it.each([true, false])('requires current subject bounds before offering an auto-padding replay (%s)', async available => {
    const openProgram: LayerProgram = {
      programId: 'checked-frame', sourceSha256: 'a'.repeat(64), steerEpoch: 0,
      intent: [{ id: 'frame', layerId: 'reframe', say: 'Square framing with 12 px padding' }],
      queries: [], pre: [], post: [], attempts: [],
      reframe: {
        kind: 'frame', width: 96, height: 96, square: true, margin: null, marginPixels: 12,
        padding: 'auto', subject: { part: 'subject' },
      },
    };
    const subject = makeBoxMask(64, 64, 8, 8, 40, 48);
    const workingSource = paintBox(makeSolidRaster(64, 64, 220, 220, 220), 8, 8, 40, 48, 40, 60, 80);
    const acceptRecipeDraft = vi.fn(async () => null);
    const propose = vi.fn<Parameters<typeof runLayerProgramFlow>[0]['propose']>(async () => ({
      kind: 'layer-program-cannot-meet', layerId: 'reframe', reason: 'Planner declined.', deliverBestDraft: false, summary: 'No draft.',
    }));
    const outcome = await runLayerProgramFlow({
      programId: openProgram.programId, sourceSha256: openProgram.sourceSha256, openProgram,
      openRecipeChecks: ['reframe:output-size', 'reframe:margins'], acceptRecipeDraft,
      workingSource, scene: baseScene, atlas: makeAtlas(64, 64, available ? { subject } : {}, available ? { 1: subject } : {}),
      pace: 'until-accepted', sharePreviews: false, imageServicesAllowed: false,
      steerEpoch: 0, isSteerEpochCurrent: () => true, signal: new AbortController().signal, groundQuery: okGroundQuery, review: async () => ({ state: 'clean', doubts: [] }), propose,
    });
    if (available) {
      expect(outcome).toMatchObject({ status: 'completed', externalPhase: 'ready', modelCalls: 0 });
      expect(acceptRecipeDraft).toHaveBeenCalledWith(expect.objectContaining({ replayChecks: ['reframe:output-size', 'reframe:margins'] }));
      expect(propose).not.toHaveBeenCalled();
    } else {
      expect(acceptRecipeDraft).not.toHaveBeenCalled();
      expect(propose).toHaveBeenCalledOnce();
    }
  });

  it.each([80, 225])('checks that replaying +0.8 EV preserves highlight detail on a product at %i/255', async rgb => {
    const goal = 'Brighten the product by +0.8 EV';
    const openProgram: LayerProgram = {
      programId: 'replay-product-exposure', sourceSha256: 'a'.repeat(64), steerEpoch: 0,
      intent: [{ id: 'level', say: goal, layerId: 'tone' }], queries: [], attempts: [], reframe: null, post: [],
      pre: [{ id: 'tone', kind: 'adjust', where: { part: 'product' }, node: { type: 'exposure', params: { exposure: 0.8 } } }],
    };
    const product = makeBoxMask(64, 64, 8, 8, 40, 48);
    const atlas = {
      ...makeAtlas(64, 64, { product }, { 1: product }),
      getPartMeta: () => ({ ...baseScene.parts[0]!, pick: 1, id: 'product', kind: 'product' as const, coverage: 0.31, dominantRgb: [rgb, rgb, rgb] as const }),
    };
    const acceptRecipeDraft = vi.fn(async () => null);
    const review = vi.fn(async () => { throw new Error('Unchecked replay must reach the planner first.'); });
    const propose = vi.fn<Parameters<typeof runLayerProgramFlow>[0]['propose']>(async () => ({
      kind: 'layer-program-cannot-meet', layerId: 'tone', reason: 'Planner declined.', deliverBestDraft: false, summary: 'No draft.',
    }));
    const outcome = await runLayerProgramFlow({
      programId: openProgram.programId, sourceSha256: openProgram.sourceSha256, goal, openProgram,
      openRecipeChecks: ['pre-0:effect-present', 'pre-0:outside-matte-exact'],
      acceptRecipeDraft, workingSource: paintBox(makeSolidRaster(64, 64, 255, 255, 255), 8, 8, 40, 48, rgb, rgb, rgb),
      scene: baseScene, atlas, pace: 'until-accepted', sharePreviews: false, imageServicesAllowed: false,
      steerEpoch: 0, isSteerEpochCurrent: () => true, signal: new AbortController().signal,
      groundQuery: okGroundQuery, review, propose, resolveMatte,
    });
    expect(review).not.toHaveBeenCalled();
    if (rgb === 225) {
      expect(outcome).toMatchObject({ status: 'cannot-meet', modelCalls: 1 });
      expect(acceptRecipeDraft).not.toHaveBeenCalled();
      expect(propose).toHaveBeenCalledOnce();
    } else {
      expect(outcome).toMatchObject({ status: 'completed', externalPhase: 'ready', modelCalls: 0 });
      expect(acceptRecipeDraft).toHaveBeenCalledOnce();
      expect(propose).not.toHaveBeenCalled();
    }
  });

  it.each(['passes', 'measured check fails', 'delivery check fails'])('replays a checked recipe before any model call when %s', async result => {
    const openProgram: LayerProgram = {
      programId: 'checked-upscale', sourceSha256: 'a'.repeat(64), steerEpoch: 0,
      intent: [{ id: 'size', say: 'Upscale the photo to 128 × 128.', layerId: 'reframe' }],
      queries: [], pre: [], post: [], attempts: [],
      reframe: { kind: 'upscale', scale: 2, width: 128, height: 128 },
    };
    const acceptRecipeDraft = vi.fn(async () => result === 'delivery check fails' ? 'Delivery refused.' : null);
    const review = vi.fn(async () => { throw new Error('Recipe replay must not call a reviewer.'); });
    const propose = vi.fn<Parameters<typeof runLayerProgramFlow>[0]['propose']>(async () => ({
      kind: 'layer-program-cannot-meet', layerId: 'reframe', reason: 'Planner declined.', deliverBestDraft: false, summary: 'No draft.',
    }));
    const onOpenProgramFallback = vi.fn();
    const outcome = await runLayerProgramFlow({
      programId: openProgram.programId, sourceSha256: openProgram.sourceSha256, openProgram,
      openRecipeChecks: result === 'measured check fails' ? ['reframe:tilt'] : ['reframe:output-size'],
      acceptRecipeDraft, onOpenProgramFallback,
      workingSource: makeSolidRaster(64, 64, 120, 120, 120), scene: baseScene,
      atlas: makeAtlas(64, 64, {}, {}), pace: 'until-accepted', sharePreviews: false, imageServicesAllowed: false,
      steerEpoch: 0, isSteerEpochCurrent: () => true, signal: new AbortController().signal,
      groundQuery: okGroundQuery, review, propose,
    });
    expect(review).not.toHaveBeenCalled();
    if (result === 'passes') {
      expect(outcome).toMatchObject({ status: 'completed', externalPhase: 'ready', modelCalls: 0, reviewCalls: 0 });
      expect(acceptRecipeDraft).toHaveBeenCalledOnce();
      expect(propose).not.toHaveBeenCalled();
      expect(onOpenProgramFallback).not.toHaveBeenCalled();
    } else {
      expect(outcome).toMatchObject({ status: 'cannot-meet', modelCalls: 1, deliverBestDraft: false });
      expect(propose).toHaveBeenCalledOnce();
      expect(propose.mock.calls[0]?.[0]).toMatchObject({ mode: 'plan' });
      expect(propose.mock.calls[0]?.[0].startingProgram).toBeUndefined();
      expect(onOpenProgramFallback).toHaveBeenCalledOnce();
      expect(acceptRecipeDraft).toHaveBeenCalledTimes(result === 'delivery check fails' ? 1 : 0);
    }
  });

  it.each([true, false])('keeps a remembered draft accepted despite a device concern (sharePreviews: %s)', async sharePreviews => {
    const badge = makeBoxMask(64, 64, 46, 46, 60, 60);
    const atlas = makeAtlas(64, 64, { badge }, { 2: badge });
    const openProgram: LayerProgram = {
      programId: 'remembered-review', sourceSha256: 'f'.repeat(64), steerEpoch: 0,
      intent: [{ id: 'i-1', say: 'Remove badge.', layerId: 'l-badge' }],
      queries: [], pre: [{ id: 'l-badge', kind: 'patch', where: { pick: 2 }, source: { fill: 'match-ring' }, detail: 'none' }],
      reframe: null, post: [], attempts: [],
    };
    const region = vi.spyOn(productRegion, 'resolveProductReviewRegion').mockReturnValue({
      product: badge, compareSilhouette: false, landmarks: [], paint: null, hardware: null, target: null, floor: null, groundedPeers: [],
    });
    const fact = {
      measurement: 'hardware', layerId: 'l-badge', primitive: 'protected-detail', about: 'what', box: null,
      concern: true, note: 'Measured hardware tint.',
    } as const;
    const measure = vi.spyOn(productMeasurements, 'measureProductReview').mockReturnValue([fact]);
    const onOpenProgramSucceeded = vi.fn();
    const onOpenProgramFallback = vi.fn();
    const propose = vi.fn(async () => { throw new Error('The remembered draft should need no model plan or repair.'); });
    try {
      const outcome = await runLayerProgramFlow({
        programId: openProgram.programId, sourceSha256: openProgram.sourceSha256, openProgram,
        workingSource: paintBox(makeSolidRaster(64, 64, 240, 240, 240), 46, 46, 60, 60, 200, 40, 40),
        scene: baseScene, atlas, pace: 'until-accepted', sharePreviews, imageServicesAllowed: true,
        steerEpoch: 0, isSteerEpochCurrent: () => true, signal: new AbortController().signal,
        resolveMatte, runSource, groundQuery: okGroundQuery, review: async () => ({ state: 'clean', doubts: [] }),
        propose, onOpenProgramSucceeded, onOpenProgramFallback,
      });
      expect(measure).toHaveBeenCalled();
      expect(outcome).toMatchObject({
        status: 'completed', externalPhase: 'ready', exitCode: 0, repairSteps: 0,
        verdict: { state: 'clean', doubts: [], productConcerns: [fact.note] },
      });
      expect(propose).not.toHaveBeenCalled();
      expect(onOpenProgramSucceeded).toHaveBeenCalledOnce();
      expect(onOpenProgramFallback).not.toHaveBeenCalled();
    } finally {
      measure.mockRestore();
      region.mockRestore();
    }
  });

  it.each([true, false])('recovers a refused removal Source and keeps independent edits (fill available: %s)', async fillAvailable => {
    const source = paintBox(makeSolidRaster(64, 64, 210, 210, 210), 40, 40, 54, 54, 230, 20, 25);
    const atlas = makeAtlas(64, 64, { badge: makeBoxMask(64, 64, 40, 40, 54, 54) }, {
      1: makeBoxMask(64, 64, 6, 6, 25, 25),
      2: makeBoxMask(64, 64, 40, 40, 54, 54),
    });
    const existingProgram: LayerProgram = {
      programId: 'refused-source',
      sourceSha256: 'a'.repeat(64),
      steerEpoch: 0,
      intent: [
        { id: 'i-remove', say: 'Remove the badge.', layerId: 'remove' },
        { id: 'i-backdrop', say: 'Colour the backdrop.', layerId: 'backdrop' },
      ],
      queries: [],
      pre: [
        { id: 'remove', kind: 'patch', where: { pick: 2 }, source: { inpaint: 'lama' }, detail: 'preserve-hf' },
        { id: 'backdrop', kind: 'patch', where: { pick: 1 }, source: { fill: [250, 250, 250] }, detail: 'none' },
      ],
      reframe: null,
      post: [],
      attempts: [],
    };
    const propose = vi.fn(async () => ({
      kind: 'layer-program-cannot-meet' as const, layerId: 'remove',
      reason: 'Removal unavailable.', deliverBestDraft: false, summary: 'Removal unavailable.',
    }));
    const outcome = await runLayerProgramFlow({
      programId: existingProgram.programId, sourceSha256: existingProgram.sourceSha256,
      existingProgram, workingSource: source, scene: { ...baseScene, markRemoval: true }, atlas,
      pace: 'until-complete', sharePreviews: true, imageServicesAllowed: false, steerEpoch: 0,
      isSteerEpochCurrent: () => true, signal: new AbortController().signal,
      competitionConfig: { maxCandidates: 2 },
      groundQuery: okGroundQuery, propose,
      runSource: (source, ...args) => {
        if ('inpaint' in source) throw new SourceUnavailableError('worker:layer-source', 'Inpaint unavailable.');
        if ('op' in source) throw new SourceUnavailableError(`op:${source.op}`, 'Mark removal unavailable.');
        if ('fill' in source && source.fill === 'match-ring' && !fillAvailable) {
          throw new SourceUnavailableError('fill:match-ring', 'Surround fill unavailable.');
        }
        return runSource(source, ...args);
      },
      review: async () => ({ state: 'clean', doubts: [] }),
    });
    expect(outcome.status).toBe('completed');
    if (outcome.status !== 'completed') throw new Error('Expected a rendered draft.');
    expect(outcome.execution.raster.data[(10 * 64 + 10) * 4]).toBe(250);
    if (fillAvailable) {
      expect(propose).not.toHaveBeenCalled();
      expect(outcome.program.pre[0]).toMatchObject({ source: { fill: 'match-ring' }, detail: 'match-grain' });
    } else {
      expect(outcome.program.pre.map(layer => layer.id)).toEqual(['backdrop']);
      expect(outcome.verdict).toMatchObject({ state: 'look', doubts: [{ layerId: 'remove', gating: false }] });
    }
  });

  it('reuses the visual finding when a real host repair renders identical pixels', async () => {
    const source = paintBox(makeSolidRaster(64, 64, 210, 210, 210), 40, 40, 54, 54, 230, 20, 25);
    const atlas = makeAtlas(64, 64, {}, { 2: makeBoxMask(64, 64, 40, 40, 54, 54) });
    const existingProgram: LayerProgram = {
      programId: 'identical-repair', sourceSha256: 'a'.repeat(64), steerEpoch: 0,
      intent: [{ id: 'i-remove', say: 'Remove the badge.', layerId: 'remove' }], queries: [],
      pre: [{ id: 'remove', kind: 'patch', where: { pick: 2 }, source: { fill: 'match-ring' }, detail: 'none' }],
      reframe: null, post: [], attempts: [],
    };
    const review = vi.fn(async (): Promise<Verdict> => ({
      state: 'look', doubts: [{
        layerId: 'remove', primitive: 'protected-detail', about: 'where', box: null, from: 'review',
        gating: true, note: 'The badge border has a visible artifact.',
      }],
    }));
    const outcome = await runLayerProgramFlow({
      programId: existingProgram.programId, sourceSha256: existingProgram.sourceSha256,
      existingProgram, workingSource: source, scene: { ...baseScene, inpaintDonorAvailable: undefined, inpaintLamaAvailable: undefined }, atlas,
      pace: 'until-complete', sharePreviews: true, imageServicesAllowed: false, steerEpoch: 0,
      isSteerEpochCurrent: () => true, signal: new AbortController().signal,
      groundQuery: okGroundQuery, runSource, review,
      propose: async () => ({
        kind: 'layer-program-cannot-meet', layerId: 'remove', reason: 'Border unresolved.',
        deliverBestDraft: true, summary: 'Border unresolved.',
      }),
    });
    expect(outcome.status).toBe('cannot-meet');
    expect(review).toHaveBeenCalledTimes(1);
    if (outcome.status !== 'cannot-meet') throw new Error('Expected a partial draft.');
    expect(outcome.deliverBestDraft).toBe(true);
    expect(outcome.program?.attempts).toContainEqual(expect.objectContaining({
      rung: 'host:adjust-matte:protect-ring', outcome: 'superseded',
    }));
  });

  it('reviews and rolls back a repair which only changes pixels outside the finding', async () => {
    const source = makeSolidRaster(96, 96, 220, 220, 220);
    const atlas = makeAtlas(96, 96, {}, { 2: makeBoxMask(96, 96, 61, 61, 78, 78) });
    const program: LayerProgram = {
      programId: 'off-target-repair', sourceSha256: 'a'.repeat(64), steerEpoch: 0, queries: [], attempts: [],
      intent: [{ id: 'patch', layerId: 'patch', say: 'Fill the patch without a visible edge.' }],
      pre: [{ id: 'patch', kind: 'patch', where: { pick: 2 }, source: { fill: [180, 180, 180] }, detail: 'none' }],
      post: [], reframe: null,
    };
    const finding: Doubt = {
      layerId: 'patch', primitive: 'seam', about: 'where', box: { left: 1000, top: 1000, right: 2200, bottom: 2200 },
      from: 'review', gating: true, note: 'The visible edge needs blending.',
    };
    const review = vi.fn<import('@/lib/automation/generalImage/layerProgramTypes').ReviewDraftFn>(
      async (_overview, _crops, _intent, _grounding, _targets, delta) => {
        if (delta) expect(delta.changedBox.left).toBeGreaterThan(finding.box!.right);
        return { state: 'look', doubts: [delta?.targeted ?? finding] };
      },
    );
    const arrived = vi.fn();
    const outcome = await runLayerProgramFlow({
      programId: program.programId, sourceSha256: program.sourceSha256,
      existingProgram: program, workingSource: source, scene: baseScene, atlas, pace: 'until-complete',
      sharePreviews: true, imageServicesAllowed: false, steerEpoch: 0, isSteerEpochCurrent: () => true,
      signal: new AbortController().signal, groundQuery: okGroundQuery, runSource, review, propose: async () => null,
      onDraftArrived: arrived,
      nextRepair: (current, doubt) => current.attempts.length === 0
        ? { kind: 'host-step', layerId: 'patch', action: 'retry-source',
            patch: { source: { fill: [110, 110, 110] } }, rung: 'host:test:off-target' }
        : { kind: 'cannot-meet', layerId: 'patch', reason: 'No distinct local repair.', doubt },
    });
    expect(review).toHaveBeenCalledTimes(2);
    expect(arrived).toHaveBeenCalledTimes(2);
    expect(outcome).toMatchObject({
      status: 'cannot-meet', deliverBestDraft: true,
      program: { attempts: expect.arrayContaining([expect.objectContaining({ outcome: 'superseded' })]) },
    });
    if (outcome.status === 'cannot-meet') expect(outcome.execution?.raster.data[(70 * 96 + 70) * 4]).toBe(180);
  });

  it.each([true, false])('checks source reversion before staging or reviewing a repair (mark removal: %s)', async removal => {
    const source = paintBox(makeSolidRaster(64, 64, 110, 110, 110), 20, 20, 40, 40, 18, 145, 98);
    const mask = makeBoxMask(64, 64, 20, 20, 40, 40);
    const atlas = makeAtlas(64, 64, {}, { 2: mask });
    const program: LayerProgram = {
      programId: 'reverted-mark', sourceSha256: 'a'.repeat(64), steerEpoch: 0, queries: [], attempts: [],
      intent: [{ id: 'i', layerId: 'patch', say: removal ? 'Remove the mark.' : 'Retouch the surface.' }],
      pre: [{ id: 'patch', kind: 'patch', where: { pick: 2 }, source: { fill: 'match-ring' }, detail: 'none' }],
      post: [], reframe: null,
    };
    const doubt: Doubt = { layerId: 'patch', primitive: 'seam', about: 'what', box: null,
      from: 'review', gating: true, note: 'Blend the edge.' };
    const review = vi.fn<import('@/lib/automation/generalImage/layerProgramTypes').ReviewDraftFn>()
      .mockResolvedValueOnce({ state: 'look', doubts: [doubt] })
      .mockResolvedValue({ state: 'clean', doubts: [] });
    const arrive = vi.fn();
    const render = vi.fn<RunSourceFn>((operation, crop) => {
      const edited = makeSolidRaster(crop.width, crop.height, 110, 110, 110);
      if ('inpaint' in operation) {
        edited.data.set(crop.data.subarray(0, Math.floor(crop.width * crop.height / 2) * 4));
      }
      return { ...crop, data: edited.data };
    });
    const outcome = await runLayerProgramFlow({
      programId: program.programId, sourceSha256: program.sourceSha256, existingProgram: program,
      workingSource: source, scene: baseScene, atlas, pace: 'until-complete', sharePreviews: true,
      imageServicesAllowed: false, steerEpoch: 0, isSteerEpochCurrent: () => true,
      signal: new AbortController().signal, groundQuery: okGroundQuery, runSource: render, review,
      propose: async () => null, onDraftArrived: arrive,
      nextRepair: (current, target) => current.attempts.length
        ? { kind: 'cannot-meet', layerId: 'patch', reason: 'No distinct local repair.', doubt: target } : {
        kind: 'host-step', action: 'retry-source', layerId: 'patch', rung: 'host:competition-alternative:patch:lama',
        patch: { source: { inpaint: 'lama' } },
      },
    });
    expect(render.mock.calls.some(([operation]) => 'inpaint' in operation)).toBe(true);
    expect(review).toHaveBeenCalledTimes(removal ? 1 : 2);
    expect(arrive).toHaveBeenCalledTimes(removal ? 1 : 2);
    if (removal) {
      expect(outcome).toMatchObject({ status: 'cannot-meet', deliverBestDraft: true, program: {
        attempts: expect.arrayContaining([expect.objectContaining({ outcome: 'superseded', reason: COPY.markRemovalRepairRegressed })]),
      } });
      if (outcome.status !== 'cannot-meet') throw new Error('Expected the earlier draft to be retained.');
      expect(outcome.execution?.raster.data).toEqual(makeSolidRaster(64, 64, 110, 110, 110).data);
    } else expect(outcome).toMatchObject({ status: 'completed', verdict: { state: 'clean' } });
  });

  it('reuses an earlier raster review after a better intermediate draft and keeps the better draft', async () => {
    const source = makeSolidRaster(64, 64, 220, 220, 220);
    const atlas = makeAtlas(64, 64, {}, { 2: makeBoxMask(64, 64, 40, 40, 54, 54) });
    const first = { id: 'patch', kind: 'patch', where: { pick: 2 }, source: { fill: [180, 180, 180] }, detail: 'none' } as const;
    const program: LayerProgram = {
      programId: 'review-history', sourceSha256: 'a'.repeat(64), steerEpoch: 0, queries: [], attempts: [],
      intent: [{ id: 'patch', layerId: 'patch', say: 'Match the patch with the surrounding tone.' }],
      pre: [first], post: [], reframe: null,
    };
    const review = vi.fn<import('@/lib/automation/generalImage/layerProgramTypes').ReviewDraftFn>(
      async ({ after }, _crops, _intent, _grounding, _targets, delta) => {
        const isFirst = after.data[(48 * 64 + 48) * 4] === 180;
        if (!isFirst) expect(delta?.affected.map(finding => finding.findingId)).toEqual(['f1']);
        return { state: 'look', doubts: [{
          layerId: 'patch', primitive: isFirst ? 'intent' : 'seam', about: 'what',
          box: { left: 6250, top: 6250, right: 8500, bottom: 8500 }, from: 'review',
          gating: true, repairable: true, note: isFirst ? 'The patch is too dark.' : 'The edge has a faint transition.',
        }] };
      },
    );
    const outcome = await runLayerProgramFlow({
      programId: program.programId, sourceSha256: program.sourceSha256,
      existingProgram: program, workingSource: source, scene: baseScene, atlas, pace: 'until-complete',
      sharePreviews: true, imageServicesAllowed: false, steerEpoch: 0, isSteerEpochCurrent: () => true,
      signal: new AbortController().signal, groundQuery: okGroundQuery, runSource, review, propose: async () => null,
      nextRepair: (current, doubt) => current.attempts.length < 2
        ? { kind: 'host-step', layerId: 'patch', action: 'retry-source',
            patch: { source: { fill: current.attempts.length ? first.source.fill : [205, 205, 205] } },
            rung: `host:test:${current.attempts.length}` }
        : { kind: 'cannot-meet', layerId: 'patch', reason: 'No distinct local repair.', doubt },
    });
    expect(review).toHaveBeenCalledTimes(2);
    expect(outcome).toMatchObject({
      status: 'cannot-meet', deliverBestDraft: true, verdict: { doubts: [{ primitive: 'seam' }] },
    });
    if (outcome.status === 'cannot-meet') {
      expect(outcome.execution?.raster.data[(48 * 64 + 48) * 4]).toBe(205);
      expect(outcome.program?.attempts).toContainEqual(expect.objectContaining({ rung: 'host:test:1', outcome: 'superseded' }));
    }
  });

  it('reviews a native-size repair when both reframe previews have identical pixels', async () => {
    const workingSource = makeSolidRaster(64, 64, 120, 120, 120);
    const atlas = makeAtlas(64, 64, {}, {});
    const program: LayerProgram = {
      programId: 'native-resize', sourceSha256: 'a'.repeat(64), steerEpoch: 0, attempts: [], queries: [],
      intent: [{ id: 'size', layerId: 'reframe', say: 'Resize the photo.' }],
      pre: [], post: [], reframe: { kind: 'upscale', scale: 2, width: 2400, height: 2400 },
    };
    const finding: Doubt = { layerId: 'reframe', from: 'review', about: 'intent', primitive: 'intent',
      box: null, gating: true, note: 'Wrong output size.' };
    const review = vi.fn<import('@/lib/automation/generalImage/layerProgramTypes').ReviewDraftFn>()
      .mockResolvedValueOnce({ state: 'look', doubts: [finding] })
      .mockResolvedValueOnce({ state: 'clean', doubts: [] });
    const outcome = await runLayerProgramFlow({
      programId: program.programId, sourceSha256: program.sourceSha256, existingProgram: program,
      workingSource, scene: { ...baseScene, upscale: true }, atlas, pace: 'until-complete', sharePreviews: true,
      imageServicesAllowed: false, steerEpoch: 0, isSteerEpochCurrent: () => true,
      signal: new AbortController().signal, groundQuery: okGroundQuery, review,
      nextRepair: (active, doubt) => active.attempts.length
        ? { kind: 'cannot-meet', layerId: 'reframe', reason: 'Resize retry was exhausted.', doubt }
        : { kind: 'model-prompt', layerId: 'reframe', mode: 'repair-layer', rung: 'model:repair-layer', doubt },
      propose: async () => ({ kind: 'layer-program-repair', targetLayerId: 'reframe',
        replacementLayers: [], queries: [], reframe: { kind: 'upscale', scale: 2, width: 3000, height: 3000 },
        summary: 'Use the requested size.' }),
    });
    expect(review).toHaveBeenCalledTimes(2);
    expect(review.mock.calls.map(([{ after }]) => after.width)).toEqual([2048, 2048]);
    expect(review.mock.calls[1]?.[5]).toBeUndefined();
    expect(outcome).toMatchObject({ status: 'completed', externalPhase: 'ready',
      execution: { reframeFrame: { requestedSize: { width: 3000, height: 3000 } } } });
  });

  it('compares retained detail at native size before classifying identical previews', async () => {
    const workingSource = makeSolidRaster(64, 64, 140, 140, 140);
    const nativeSource = makeSolidRaster(128, 128, 140, 140, 140);
    for (let y = 0; y < nativeSource.height; y += 1) {
      for (let x = 0; x < nativeSource.width; x += 1) {
        const offset = (y * nativeSource.width + x) * 4;
        nativeSource.data.fill((x + y) % 2 ? 120 : 160, offset, offset + 3);
      }
    }
    const atlas = { ...makeAtlas(64, 64, {}, { 2: makeBoxMask(64, 64, 12, 12, 52, 52) }), nativeSize: nativeSource };
    const program: LayerProgram = {
      programId: 'native-texture', sourceSha256: 'a'.repeat(64), steerEpoch: 0, queries: [], attempts: [],
      intent: [{ id: 'tone', layerId: 'patch', say: 'Adjust the colour while retaining texture.' }],
      pre: [{ id: 'patch', kind: 'patch', where: { pick: 2 }, source: { fill: [180, 180, 180] }, detail: 'none' }],
      post: [], reframe: null,
    };
    const finding: Doubt = { layerId: 'patch', primitive: 'surface', about: 'what', box: null,
      from: 'review', gating: true, note: 'The change flattened the native texture.' };
    const review = vi.fn<import('@/lib/automation/generalImage/layerProgramTypes').ReviewDraftFn>()
      .mockResolvedValueOnce({ state: 'look', doubts: [finding] })
      .mockResolvedValueOnce({ state: 'clean', doubts: [] });
    const readNativeSource = vi.fn(async () => nativeSource);
    const outcome = await runLayerProgramFlow({
      programId: program.programId, sourceSha256: program.sourceSha256, existingProgram: program,
      workingSource, readNativeSource, scene: { ...baseScene, native: nativeSource }, atlas,
      pace: 'until-complete', sharePreviews: true, imageServicesAllowed: false,
      steerEpoch: 0, isSteerEpochCurrent: () => true, signal: new AbortController().signal, groundQuery: okGroundQuery,
      review, propose: async () => null, runSource,
      nextRepair: (active, doubt) => active.attempts.length
        ? { kind: 'cannot-meet', layerId: 'patch', reason: 'No further detail option.', doubt }
        : { kind: 'host-step', action: 'retry-source', layerId: 'patch', rung: 'host:fixture:detail', patch: { detail: 'preserve-hf' } },
    });
    expect(readNativeSource).toHaveBeenCalledOnce();
    expect(review).toHaveBeenCalledTimes(2);
    expect(review.mock.calls[0]?.[0].after.data).toEqual(review.mock.calls[1]?.[0].after.data);
    expect(outcome).toMatchObject({ status: 'completed', externalPhase: 'ready',
      program: { pre: [expect.objectContaining({ detail: 'preserve-hf' })] } });
  });

  it.each([true, false])('keeps a draft after a local refusal without measured escalation evidence (%s)', async imageServicesAllowed => {
    const workingSource = makeSolidRaster(64, 64, 220, 220, 220);
    const mask = makeBoxMask(64, 64, 40, 40, 54, 54);
    const atlas = makeAtlas(64, 64, {}, { 2: mask });
    const patch = { id: 'patch', kind: 'patch', where: { pick: 2 }, detail: 'none' } as const;
    const program: LayerProgram = {
      programId: 'local-refusal', sourceSha256: 'a'.repeat(64), steerEpoch: 0, queries: [], attempts: [],
      intent: [{ id: 'patch', layerId: 'patch', say: 'Fill the patch.' }],
      pre: [{ ...patch, source: { fill: [180, 180, 180] } }], post: [], reframe: null,
    };
    const finding: Doubt = { layerId: 'patch', primitive: 'intent', about: 'what',
      box: { left: 6250, top: 6250, right: 8438, bottom: 8438 }, from: 'review',
      gating: false, repairable: true, note: 'The material looks wrong.' };
    const propose = vi.fn<Parameters<typeof runLayerProgramFlow>[0]['propose']>(async context => {
      expect(context.refusedRungs).toContain('source:generative');
      return { kind: 'layer-program-cannot-meet', layerId: 'patch',
        reason: 'Local reconstruction is unavailable.', summary: 'Material remains.', deliverBestDraft: false };
    });
    const review = vi.fn<import('@/lib/automation/generalImage/layerProgramTypes').ReviewDraftFn>()
      .mockResolvedValueOnce({ state: 'look', doubts: [finding] })
      .mockResolvedValueOnce({ state: 'clean', doubts: [] });
    const run = vi.fn<RunSourceFn>((source, crop, alpha, band) =>
      runSource('generative' in source ? { fill: [200, 200, 200] } : source, crop, alpha, band));
    const outcome = await runLayerProgramFlow({
      programId: program.programId, sourceSha256: program.sourceSha256, existingProgram: program,
      workingSource, scene: baseScene, atlas, pace: 'until-complete', sharePreviews: true,
      imageServicesAllowed, steerEpoch: 0, isSteerEpochCurrent: () => true, repairFindingFeasibility: false,
      signal: new AbortController().signal, groundQuery: okGroundQuery, review, propose, runSource: run,
    });
    expect(propose).toHaveBeenCalledOnce();
    for (const [context] of propose.mock.calls) {
      expect(context.repair?.openFindingId).toBeUndefined();
      expect(context.repair?.failedSources).toBeUndefined();
      expect(context.repair?.openFindings).toBeUndefined();
    }
    expect(review.mock.calls.every(args => !args[5])).toBe(true);
    expect(run.mock.calls.filter(([source]) => 'generative' in source)).toHaveLength(0);
    expect(outcome).toMatchObject({ status: 'cannot-meet', deliverBestDraft: true });
  });

  it.each(['deterministic replacement', 'reviewed patch replacement'])(
    'retains an untouched gating finding after a %s', async replacement => {
      const source = makeSolidRaster(96, 96, 220, 220, 220);
      const atlas = makeAtlas(96, 96, {}, {
        1: makeBoxMask(96, 96, 8, 8, 28, 28),
        2: makeBoxMask(96, 96, 62, 62, 86, 86),
      });
      const adjust = { id: 'first', kind: 'adjust', where: { pick: 1 },
        node: { type: 'exposure', params: { exposure: -0.5 } } } as const;
      const patch = { id: 'second', kind: 'patch', where: { pick: 2 },
        source: { fill: [170, 170, 170] }, detail: 'none' } as const;
      const program: LayerProgram = {
        programId: 'untouched-gating', sourceSha256: 'a'.repeat(64), steerEpoch: 0, queries: [], attempts: [],
        intent: [{ id: 'tone', layerId: 'first', say: 'Adjust both areas.' }],
        pre: [adjust, patch], post: [], reframe: null,
      };
      const first: Doubt = { layerId: 'first', primitive: 'protected-detail', about: 'where',
        box: { left: 833, top: 833, right: 2917, bottom: 2917 }, from: 'review', gating: true,
        repairable: true, note: 'The lettering is unreadable.' };
      const second: Doubt = { ...first, layerId: 'second', primitive: 'seam', gating: false,
        box: { left: 6458, top: 6458, right: 8958, bottom: 8958 }, note: 'The edge is visible.' };
      const review = vi.fn<import('@/lib/automation/generalImage/layerProgramTypes').ReviewDraftFn>(
        async (_overview, _crops, _intent, _grounding, _targets, delta) =>
          delta ? { state: 'clean', doubts: [] } : { state: 'look', doubts: [first, second] },
      );
      const propose: Parameters<typeof runLayerProgramFlow>[0]['propose'] = async context => ({
        kind: 'layer-program-repair-findings', summary: 'Repair the second area.',
        decisions: (context.repair?.openFindings ?? []).map(finding => finding.targetLayerId === 'first'
          ? { findingId: finding.findingId, decision: 'cannot', reason: 'Missing detail.' }
          : { findingId: finding.findingId, decision: 'fix-with-operation', operation: {
              queries: [], reframe: null, replacementLayers: [replacement === 'deterministic replacement'
                ? { ...adjust, id: 'second', where: patch.where, node: { type: 'exposure', params: { exposure: -0.2 } } }
                : { ...patch, source: { fill: [195, 195, 195] } }],
            } }),
      });
      const outcome = await runLayerProgramFlow({
        programId: program.programId, sourceSha256: program.sourceSha256, existingProgram: program,
        workingSource: source, scene: baseScene, atlas, pace: 'until-complete', sharePreviews: true,
        imageServicesAllowed: false, steerEpoch: 0, isSteerEpochCurrent: () => true,
        signal: new AbortController().signal, groundQuery: okGroundQuery, runSource, review, propose,
      });
      expect(outcome).toMatchObject({ status: 'cannot-meet', deliverBestDraft: true, verdict: {
        state: 'partial', doubts: [expect.objectContaining({ layerId: 'first', gating: true })],
      } });
    },
  );

  it.each(['infeasible', 'distinct operation', 'unadmitted operation', 'ungrounded operation before independent fix'] as const)(
    'accounts for related findings in one repair assessment (%s)', async decision => {
      const source = makeSolidRaster(64, 64, 220, 220, 220);
      const atlas = makeAtlas(64, 64, {}, {
        1: makeBoxMask(64, 64, 8, 8, 32, 40),
        2: makeBoxMask(64, 64, 46, 46, 60, 60),
      });
      const base = { id: 'base', kind: 'patch', where: { pick: 1 }, source: { fill: [180, 180, 180] }, detail: 'none' } as const;
      const overlay = { ...base, id: 'edge', over: 'base', source: { fill: [185, 185, 185] } } as const;
      const corner = { ...base, id: 'corner', where: { pick: 2 } } as const;
      const program: LayerProgram = {
        programId: 'related-defects', sourceSha256: 'a'.repeat(64), steerEpoch: 0, queries: [], attempts: [],
        intent: [{ id: 'finish', layerId: 'base', say: 'Correct the tones in the selected areas.' }],
        pre: [base, overlay, corner], post: [], reframe: null,
      };
      const defect: Doubt = {
        layerId: 'base', primitive: 'intent', about: 'intent',
        box: { left: 1250, top: 1250, right: 5000, bottom: 6250 },
        from: 'review', gating: false, repairable: true, note: 'The surface still looks flat.',
      };
      const edgeFinding: Doubt = { ...defect, layerId: 'edge', primitive: 'seam', about: 'where', note: 'The edge is visible.' };
      const cornerFinding: Doubt = {
        ...defect, layerId: 'corner', box: { left: 7187, top: 7187, right: 9375, bottom: 9375 },
        note: 'The corner is too dark.',
      };
      const applied = decision !== 'infeasible';
      const arrivals = vi.fn();
      const review = vi.fn<import('@/lib/automation/generalImage/layerProgramTypes').ReviewDraftFn>(
        async ({ after }, _crops, _intent, _grounding, _targets, delta) => {
          if (!delta) return { state: 'look', doubts: [defect, edgeFinding, cornerFinding] };
          const cornerFixed = after.data[(50 * 64 + 50) * 4] === 200;
          return { state: 'look', doubts: delta.affected.filter(finding => !cornerFixed || finding.layerId !== 'corner') };
        },
      );
      const propose = vi.fn<Parameters<typeof runLayerProgramFlow>[0]['propose']>(async context => {
        const open = context.repair?.openFindings ?? [];
        if (decision === 'unadmitted operation' && open.length === 0) {
          return context.repair?.targetLayerId === 'corner'
            ? { kind: 'layer-program-repair', targetLayerId: 'corner', summary: 'Fix the corner.', queries: [],
                reframe: null, replacementLayers: [{ ...corner, source: { fill: [200, 200, 200] } }] }
            : { kind: 'layer-program-cannot-meet', layerId: context.repair?.targetLayerId ?? null,
                reason: 'No repair for the other area.', deliverBestDraft: true, summary: 'Other issue persists.' };
        }
        expect(open.map(finding => [finding.doubt.layerId, finding.targetLayerId])).toEqual([
          ['base', 'base'], ['edge', 'base'], ['corner', 'corner'],
        ]);
        return { kind: 'layer-program-repair-findings', summary: 'The remaining surface needs missing detail.',
          decisions: open.map(finding => {
            if (finding.doubt.layerId === 'base' && decision === 'ungrounded operation before independent fix') {
              return { findingId: finding.findingId, decision: 'fix-with-operation',
                operation: { queries: [{ id: 'missing-edge', query: { kind: 'mark-stroke',
                  near: { left: 1000, top: 1000, right: 4000, bottom: 4000 } } }], reframe: null,
                replacementLayers: [{ ...base, source: { fill: [160, 160, 160] } },
                  { ...overlay, id: 'missing', where: { part: 'missing-edge' } }] } };
            }
            if (finding.targetLayerId === 'corner' && decision !== 'infeasible') {
              return { findingId: finding.findingId, decision: 'fix-with-operation',
                operation: { queries: [], reframe: null,
                  replacementLayers: [{ ...corner, source: decision !== 'unadmitted operation'
                    ? { fill: [200, 200, 200] } : { generative: { prompt: 'Remake the corner.', refs: [] } } }] } };
            }
            return { findingId: finding.findingId, decision: 'cannot', reason: 'The local source does not have the missing detail.' };
          }) };
      });
      const outcome = await runLayerProgramFlow({
        programId: program.programId, sourceSha256: program.sourceSha256, existingProgram: program,
        workingSource: source, scene: baseScene, atlas, pace: 'until-complete', sharePreviews: true,
        imageServicesAllowed: false, steerEpoch: 0, isSteerEpochCurrent: () => true, signal: new AbortController().signal,
        groundQuery: (entry, signal, context) => entry.id === 'missing-edge'
          ? { kind: 'missing', id: entry.id, query: entry.query, noun: 'edge', reason: 'No edge was found.' }
          : okGroundQuery(entry, signal, context),
        runSource, review, propose, onDraftArrived: arrivals,
      });
      if (decision === 'unadmitted operation') {
        expect(propose.mock.calls.map(([context]) => [context.repair?.targetLayerId, Boolean(context.repair?.openFindings)]))
          .toEqual([['base', true], ['base', false], ['corner', false]]);
      } else {
        expect(propose).toHaveBeenCalledOnce();
      }
      if (decision !== 'unadmitted operation') {
        expect(review).toHaveBeenCalledTimes(applied ? 2 : 1);
        expect(arrivals).toHaveBeenCalledTimes(applied ? 2 : 1);
      }
      expect(outcome).toMatchObject({
        status: applied ? 'completed' : 'cannot-meet',
        verdict: { doubts: expect.arrayContaining([expect.objectContaining({
          layerId: decision === 'ungrounded operation before independent fix' ? 'edge' : 'base',
        })]) },
      });
      if (outcome.status !== 'completed' && outcome.status !== 'cannot-meet') throw new Error('Expected a retained draft.');
      expect(outcome.execution?.raster.data[(50 * 64 + 50) * 4]).toBe(applied ? 200 : 180);
      expect(outcome.program?.pre[0]).toEqual(base);
      if (decision === 'ungrounded operation before independent fix') {
        expect(outcome.program?.attempts).toEqual(expect.arrayContaining([
          expect.objectContaining({ layerId: 'base', outcome: 'superseded' }),
          expect.objectContaining({ layerId: 'corner', outcome: 'applied' }),
        ]));
      }
    },
  );

  it('shows the grouped repair turn only major, actionable findings besides the one it repairs', async () => {
    const source = makeSolidRaster(64, 64, 220, 220, 220);
    const atlas = makeAtlas(64, 64, {}, {
      1: makeBoxMask(64, 64, 8, 8, 32, 40),
      2: makeBoxMask(64, 64, 46, 46, 60, 60),
    });
    const base = { id: 'base', kind: 'patch', where: { pick: 1 }, source: { fill: [180, 180, 180] }, detail: 'none' } as const;
    const overlay = { ...base, id: 'edge', over: 'base', source: { fill: [185, 185, 185] } } as const;
    const corner = { ...base, id: 'corner', where: { pick: 2 } } as const;
    const program: LayerProgram = {
      programId: 'minor-findings', sourceSha256: 'a'.repeat(64), steerEpoch: 0, queries: [], attempts: [],
      intent: [{ id: 'finish', layerId: 'base', say: 'Correct the tones in the selected areas.' }],
      pre: [base, overlay, corner], post: [], reframe: null,
    };
    const defect: Doubt = {
      layerId: 'base', primitive: 'intent', about: 'intent', box: { left: 1250, top: 1250, right: 5000, bottom: 6250 },
      from: 'review', gating: false, repairable: true, note: 'The surface still looks flat.',
    };
    const minorEdge: Doubt = { ...defect, layerId: 'edge', primitive: 'seam', about: 'where', severity: 'minor',
      note: 'A faint edge shows at zoom.' };
    const cornerFinding: Doubt = { ...defect, layerId: 'corner', box: { left: 7187, top: 7187, right: 9375, bottom: 9375 },
      note: 'The corner is too dark.' };
    const unfixable: Doubt = { ...cornerFinding, primitive: 'seam', about: 'where', actionable: false,
      box: { left: 7500, top: 7500, right: 9000, bottom: 9000 }, note: 'The original corner grain differs.' };
    const review = vi.fn<import('@/lib/automation/generalImage/layerProgramTypes').ReviewDraftFn>(async () =>
      ({ state: 'look', doubts: [defect, minorEdge, cornerFinding, unfixable] }));
    const grouped: string[][] = [];
    const propose = vi.fn<Parameters<typeof runLayerProgramFlow>[0]['propose']>(async context => {
      const open = context.repair?.openFindings;
      if (open) grouped.push(open.map(finding => finding.doubt.note));
      return { kind: 'layer-program-cannot-meet', layerId: context.repair?.targetLayerId ?? null,
        reason: 'No repair.', deliverBestDraft: true, summary: 'The issue persists.' };
    });
    await runLayerProgramFlow({
      programId: program.programId, sourceSha256: program.sourceSha256, existingProgram: program,
      workingSource: source, scene: baseScene, atlas, pace: 'until-complete', sharePreviews: true,
      imageServicesAllowed: false, steerEpoch: 0, isSteerEpochCurrent: () => true, signal: new AbortController().signal,
      groundQuery: okGroundQuery, runSource, review, propose,
    });
    expect(grouped[0], 'the grouped turn ran').toBeDefined();
    expect(grouped[0]).toEqual([defect.note, cornerFinding.note]);
  });

  it('keeps a checked draft if a later repair Source is refused and cannot be replaced', async () => {
    const source = paintBox(makeSolidRaster(64, 64, 210, 210, 210), 40, 40, 54, 54, 230, 20, 25);
    const atlas = makeAtlas(64, 64, {}, { 2: makeBoxMask(64, 64, 40, 40, 54, 54) });
    const existingProgram: LayerProgram = {
      programId: 'retain-checked-draft', sourceSha256: 'b'.repeat(64), steerEpoch: 0,
      intent: [{ id: 'i-remove', say: 'Remove the badge.', layerId: 'remove' }], queries: [],
      pre: [{ id: 'remove', kind: 'patch', where: { pick: 2 }, source: { fill: [210, 210, 210] }, detail: 'none' }],
      reframe: null, post: [], attempts: [],
    };
    const outcome = await runLayerProgramFlow({
      programId: existingProgram.programId, sourceSha256: existingProgram.sourceSha256,
      existingProgram, workingSource: source, scene: baseScene, atlas,
      pace: 'until-complete', sharePreviews: true, imageServicesAllowed: false, steerEpoch: 0,
      isSteerEpochCurrent: () => true, signal: new AbortController().signal,
      groundQuery: okGroundQuery,
      runSource: (candidate, ...args) => {
        if ('inpaint' in candidate) throw new SourceUnavailableError('worker:layer-source', 'Inpaint unavailable.');
        if ('fill' in candidate && candidate.fill === 'match-ring') {
          throw new SourceUnavailableError('fill:match-ring', 'Surround fill unavailable.');
        }
        return runSource(candidate, ...args);
      },
      review: async () => ({
        state: 'look', doubts: [{
          layerId: 'remove', primitive: 'surface', about: 'what', box: null, from: 'review',
          gating: true, note: 'The fill needs surface texture.',
        }],
      }),
      propose: async () => ({
        kind: 'layer-program-cannot-meet', layerId: 'remove', reason: 'Texture Sources are unavailable.',
        deliverBestDraft: false, summary: 'Cannot reconstruct the texture.',
      }),
    });
    expect(outcome.status).toBe('cannot-meet');
    if (outcome.status !== 'cannot-meet') throw new Error('Expected a partial draft.');
    expect(outcome.modelCalls).toBe(1);
    expect(outcome.deliverBestDraft).toBe(true);
    expect(outcome.execution?.raster.data[(45 * 64 + 45) * 4]).toBe(210);
  });

  it('delivers keepable draft on arrival before async Review completes and fences late review by steerEpoch', async () => {
    const truth = makeSolidRaster(64, 64, 240, 240, 240);
    const source = paintBox(truth, 46, 46, 60, 60, 220, 30, 30);
    const atlas = makeAtlas(64, 64, {
      subject: makeBoxMask(64, 64, 8, 8, 40, 48),
      badge: makeBoxMask(64, 64, 46, 46, 60, 60),
    }, {
      1: makeBoxMask(64, 64, 8, 8, 40, 48),
      2: makeBoxMask(64, 64, 46, 46, 60, 60),
    });

    let liveEpoch = 0;
    let draftArrivedBeforeReview = false;
    let releaseReview!: (verdict: Verdict) => void;
    const reviewPromise = new Promise<Verdict>(resolve => { releaseReview = resolve; });
    const onVerdict = vi.fn();

    const flowPromise = runLayerProgramFlow({
      programId: 'prog-fence',
      sourceSha256: 'c'.repeat(64),
      workingSource: source,
      scene: baseScene,
      atlas,
      pace: 'until-accepted',
      sharePreviews: true,
      imageServicesAllowed: false,
      steerEpoch: 0,
      isSteerEpochCurrent: epoch => epoch === liveEpoch,
      signal: new AbortController().signal,
      resolveMatte,
      runSource,
      groundQuery: okGroundQuery,
      review: async () => reviewPromise,
      propose: async () => ({
        kind: 'layer-program-plan',
        intent: [{ id: 'i-1', say: 'Remove the corner badge.', layerId: 'l-badge' }],
        queries: [],
        pre: [{ id: 'l-badge', kind: 'patch', where: { pick: 2 }, protect: { pick: 1 }, source: { fill: 'match-ring' }, detail: 'none' }],
        reframe: null,
        post: [],
        summary: 'Remove the badge.',
      }),
      onDraftArrived: () => {
        draftArrivedBeforeReview = true;
        // User steers while Review is still running!
        liveEpoch = 1;
        releaseReview({
          state: 'look',
          doubts: [{ layerId: 'l-badge', primitive: 'seam', about: 'what', box: null, from: 'review', gating: true, note: 'Late stale doubt.' }],
        });
      },
      onVerdict,
    });

    const outcome = await flowPromise;
    expect(draftArrivedBeforeReview).toBe(true);
    expect(outcome.status).toBe('stale');
    // Stale review never overwrote verdict state.
    expect(onVerdict).not.toHaveBeenCalled();
  });

  it('proves on seeded forgeries that error to truth strictly falls after repair and never rises', async () => {
    // Truth photo: clean 240,240,240 backdrop with a blue subject in top-left.
    const truth = paintBox(makeSolidRaster(64, 64, 240, 240, 240), 8, 8, 36, 44, 40, 80, 140);
    // Source has a red corner badge at (46..60, 46..60) plus a faint 2 px halo border at (44..62, 44..62).
    const sourceWithHalo = paintBox(paintBox(truth, 44, 44, 62, 62, 225, 200, 200), 46, 46, 60, 60, 220, 30, 30);

    const subjectMask = makeBoxMask(64, 64, 8, 8, 36, 44);
    // Initial badge mask is 2 px too tight (only covers 46..60), leaving a seeded faint-ghost/halo ring!
    const tightBadgeMask = makeBoxMask(64, 64, 46, 46, 60, 60);
    const atlas = makeAtlas(64, 64, {
      subject: subjectMask,
      badge: tightBadgeMask,
    }, {
      1: subjectMask,
      2: tightBadgeMask,
    });

    // Source double: `fill: 'match-ring'` leaves a seeded reddish remnant on first try (210,80,80),
    // while `inpaint: 'donor'` cleans the interior toward the surrounding ring (then 240,240,240 after ring-expand).
    const repairableRunSource: RunSourceFn = (src, crop, alpha, ring): RgbCrop | Promise<RgbCrop> => {
      if ('fill' in src) {
        const data = new Uint8Array(crop.data);
        for (let i = 0; i < crop.width * crop.height; i += 1) {
          if (alpha[i]! > 0) {
            data[i * 4] = 210; data[i * 4 + 1] = 80; data[i * 4 + 2] = 80; data[i * 4 + 3] = 255;
          }
        }
        return { width: crop.width, height: crop.height, data, roi: crop.roi };
      }
      return runSourceWithContext(src, crop, alpha, ring, {
        runWorkerLamaInpaint: async ({ rgbCrop, alpha: a }) => runDeviceDonorInpaint(rgbCrop, a, ring),
      });
    };

    const observedErrors: number[] = [];
    let reviewTurn = 0;

    const outcome = await runLayerProgramFlow({
      programId: 'prog-forge-repair',
      sourceSha256: 'd'.repeat(64),
      workingSource: sourceWithHalo,
      scene: baseScene,
      atlas,
      pace: 'until-complete',
      sharePreviews: true,
      imageServicesAllowed: false,
      steerEpoch: 0,
      isSteerEpochCurrent: () => true,
      signal: new AbortController().signal,
      resolveMatte,
      runSource: repairableRunSource,
      competitionConfig: { enabledKinds: { removal: false } },
      groundQuery: okGroundQuery,
      onDraftArrived: ({ execution }) => {
        observedErrors.push(computeRasterMeanAbsError(execution.raster, truth));
      },
      review: async ({ after }) => {
        reviewTurn += 1;
        const err = computeRasterMeanAbsError(after, truth);
        if (reviewTurn === 1) {
          // 1st draft: faint ghost inside badge -> `what` doubt -> escalates to donor inpaint ($0).
          const doubt: Doubt = {
            layerId: 'l-badge',
            primitive: 'surface',
            about: 'what',
            box: null,
            from: 'review',
            gating: true,
            note: 'Faint pinkish ghost remains inside the badge area.',
          };
          return { state: 'look', doubts: [doubt] };
        }
        if (reviewTurn === 2 && err > 0.5) {
          // 2nd draft: donor cleaned the interior, 2 px halo rim remains -> `where` doubt -> host ring-expand ($0)!
          const doubt: Doubt = {
            layerId: 'l-badge',
            primitive: 'seam',
            about: 'where',
            box: { left: 6875, top: 6875, right: 9687, bottom: 9687 },
            from: 'review',
            gating: true,
            note: '2 px halo ring remains around the badge perimeter.',
          };
          return { state: 'look', doubts: [doubt] };
        }
        return { state: 'clean', doubts: [] };
      },
      propose: async () => ({
        kind: 'layer-program-plan',
        intent: [{ id: 'i-1', say: 'Remove the corner badge cleanly.', layerId: 'l-badge' }],
        queries: [],
        pre: [{ id: 'l-badge', kind: 'patch', where: { pick: 2 }, protect: { pick: 1 }, source: { fill: 'match-ring' }, detail: 'none' }],
        reframe: null,
        post: [],
        summary: 'Remove the corner badge.',
      }),
    });

    expect(outcome.status).toBe('completed');
    if (outcome.status !== 'completed') return;
    expect(outcome.verdict.state).toBe('clean');
    expect(outcome.exitCode).toBe(0);
    // Only 1 model Plan call; both repairs were $0 host steps (retry-source:inpaint:donor + adjust-matte:ring-expand)!
    expect(outcome.modelCalls).toBe(1);
    expect(outcome.repairSteps).toBe(2);
    // Error to ground-truth strictly fell across every repair and never rose!
    expect(observedErrors.length).toBe(3);
    expect(observedErrors[1]!).toBeLessThan(observedErrors[0]!);
    expect(observedErrors[2]!).toBeLessThan(observedErrors[1]!);
    expect(observedErrors[2]!).toBe(0);
  });

  it('offers a person a choice without photo sharing and batches a numbered grounding choice with sharing', async () => {
    const source = makeSolidRaster(64, 64, 240, 240, 240);
    const atlas = makeAtlas(64, 64, {
      subject: makeBoxMask(64, 64, 8, 8, 36, 44),
    }, {
      1: makeBoxMask(64, 64, 8, 8, 36, 44),
      2: makeBoxMask(64, 64, 46, 46, 60, 60),
    });

    const planReply = {
      kind: 'layer-program-plan' as const,
      intent: [{ id: 'i-1', say: 'Remove the sticker.', layerId: 'l-1' }],
      queries: [{ id: 'sticker', query: { kind: 'find' as const, noun: 'sticker', count: 'one' as const } }],
      pre: [{ id: 'l-1', kind: 'patch' as const, where: { part: 'sticker' }, source: { fill: 'match-ring' as const }, detail: 'none' as const }],
      reframe: null,
      post: [],
      summary: 'Remove the sticker.',
    };

    // Interactive mode can get a pick from the person without sending the photo.
    const interactive = await runLayerProgramFlow({
      programId: 'prog-amb-1',
      sourceSha256: 'e'.repeat(64),
      workingSource: source,
      scene: baseScene,
      atlas,
      pace: 'until-accepted',
      sharePreviews: false,
      imageServicesAllowed: false,
      steerEpoch: 0,
      isSteerEpochCurrent: () => true,
      signal: new AbortController().signal,
      resolveMatte,
      runSource,
      groundQuery: entry => ({
        kind: 'ambiguous',
        id: entry.id,
        query: entry.query,
        noun: 'sticker',
        candidates: [
          { pick: 1, label: 'Left mark', box: { left: 1000, top: 1000, right: 3000, bottom: 3000 } },
          { pick: 2, label: 'Right mark', box: { left: 7000, top: 7000, right: 9000, bottom: 9000 } },
        ],
      }),
      review: async () => ({ state: 'clean', doubts: [] }),
      propose: async () => planReply,
    });
    expect(interactive.status).toBe('needs-input');
    if (interactive.status === 'needs-input') {
      expect(interactive.groundingQuestion?.picks).toHaveLength(2);
    }

    // Unattended mode asks once and completes after picking the supported mask.
    const groundingCalls: string[] = [];
    const unattended = await runLayerProgramFlow({
      programId: 'prog-amb-2',
      sourceSha256: 'e'.repeat(64),
      workingSource: paintBox(source, 46, 46, 60, 60, 200, 40, 40),
      scene: baseScene,
      atlas,
      pace: 'until-complete',
      sharePreviews: true,
      imageServicesAllowed: false,
      steerEpoch: 0,
      isSteerEpochCurrent: () => true,
      signal: new AbortController().signal,
      resolveMatte,
      runSource,
      groundQuery: entry => ({
        kind: 'ambiguous',
        id: entry.id,
        query: entry.query,
        noun: 'sticker',
        candidates: [
          { pick: 1, label: 'Left mark', box: { left: 1000, top: 1000, right: 3000, bottom: 3000 } },
          { pick: 2, label: 'Right mark', box: { left: 7000, top: 7000, right: 9000, bottom: 9000 } },
        ],
      }),
      review: async () => ({ state: 'clean', doubts: [] }),
      propose: async ctx => {
        groundingCalls.push(ctx.mode);
        if (ctx.mode === 'review') {
          expect(ctx.review?.groundingQuestions?.map(question => question.candidates.map(candidate => candidate.pick))).toEqual([[1, 2]]);
          return { kind: 'layer-program-review', findings: [], groundingPicks: [{ queryId: 'sticker', selectedPick: 2 }], summary: 'Pick 2.' };
        }
        return planReply;
      },
    });
    expect(groundingCalls).toEqual(['plan', 'review']);
    expect(unattended.status).toBe('completed');
  });

  it.each([true, false])('withholds unresolved layers instead of picking the first candidate (share=%s)', async sharePreviews => {
    const source = makeSolidRaster(64, 64, 240, 240, 240);
    const atlas = makeAtlas(64, 64, {}, {
      1: makeBoxMask(64, 64, 8, 8, 16, 16), 2: makeBoxMask(64, 64, 46, 46, 60, 60),
    });
    const propose = vi.fn<import('./layerProgramFlow').LayerProgramFlowInput['propose']>(async context => {
      if (context.mode !== 'plan') return {
        kind: 'layer-program-review', findings: [], groundingPicks: [{ queryId: 'target', selectedPick: 3 }],
        summary: 'The selected number is outside the question.',
      };
      return {
        kind: 'layer-program-plan',
        intent: [{ id: 'intent', layerId: 'edit', say: 'Remove the sticker.' }],
        queries: [{ id: 'target', query: { kind: 'find', noun: 'sticker', count: 'one' } }],
        pre: [{ id: 'edit', kind: 'patch', where: { part: 'target' }, source: { fill: 'match-ring' }, detail: 'none' }],
        reframe: null, post: [], summary: 'Remove the sticker.',
      };
    });
    const execute = vi.fn(runSource);
    const result = await runLayerProgramFlow({
      programId: 'unresolved', sourceSha256: 'a'.repeat(64), workingSource: source, scene: baseScene,
      atlas, pace: sharePreviews ? 'until-accepted' : 'until-complete', sharePreviews, imageServicesAllowed: false,
      steerEpoch: 0, isSteerEpochCurrent: () => true, signal: new AbortController().signal, propose,
      groundQuery: entry => ({
        kind: 'ambiguous', id: entry.id, query: entry.query, noun: 'sticker', reason: 'More than one sticker matches this edit.',
        candidates: [
          { pick: 1, label: 'Left sticker', box: { left: 1200, top: 1200, right: 2500, bottom: 2500 } },
          { pick: 2, label: 'Right sticker', box: { left: 7100, top: 7100, right: 9400, bottom: 9400 } },
        ],
      }),
      review: async () => ({ state: 'clean', doubts: [] }),
      runSource: execute,
    });
    expect(result).toMatchObject({
      status: 'cannot-meet', groundingUnresolved: true, execution: null, verdict: { state: 'partial' },
      reason: 'More than one sticker matches this edit.',
    });
    expect(execute).not.toHaveBeenCalled();
    expect(propose).toHaveBeenCalledTimes(sharePreviews ? 2 : 1);
  });

  it.each([false, true])('batches grounding with a checked independent edit and propagates admission failures (%s)', async refuse => {
    const clean = makeSolidRaster(64, 64, 240, 240, 240);
    const source = paintBox(clean, 46, 46, 60, 60, 200, 40, 40);
    const atlas = makeAtlas(64, 64, {}, {
      1: makeBoxMask(64, 64, 8, 8, 16, 16), 2: makeBoxMask(64, 64, 46, 46, 60, 60),
    });
    const propose = vi.fn<import('./layerProgramFlow').LayerProgramFlowInput['propose']>(async () => ({
      kind: 'layer-program-plan',
      intent: [
        { id: 'i-safe', layerId: 'safe-edit', say: 'Fill the corner badge.' },
        { id: 'i-mark', layerId: 'mark-edit', say: 'Remove the mark.' },
        { id: 'i-text', layerId: 'text-edit', say: 'Remove the label.' },
      ],
      queries: [
        { id: 'mark', query: { kind: 'find', noun: 'mark', count: 'one' } },
        { id: 'text', query: { kind: 'find', noun: 'label', count: 'one' } },
      ],
      pre: [
        { id: 'safe-edit', kind: 'patch', where: { pick: 2 }, source: { fill: [240, 240, 240] }, detail: 'none' },
        { id: 'mark-edit', kind: 'patch', where: { part: 'mark' }, source: { fill: 'match-ring' }, detail: 'none' },
        { id: 'text-edit', kind: 'patch', where: { part: 'text' }, source: { fill: 'match-ring' }, detail: 'none' },
      ],
      reframe: null, post: [], summary: 'Edit three parts.',
    }));
    const review = vi.fn<import('@/lib/automation/generalImage/layerProgramTypes').ReviewDraftFn>(async (overview, _crops, intent, questions) => {
      expect(intent.map(item => item.layerId)).toEqual(['safe-edit']);
      expect(overview.after.data).toEqual(clean.data);
      expect(questions?.map(question => question.queryId)).toEqual(['mark', 'text']);
      if (refuse) throw new ModelAdmissionError('No model allowance left.', 'model-allowance');
      return { state: 'clean', doubts: [], groundingPicks: [{ queryId: 'mark', selectedPick: null }, { queryId: 'text', selectedPick: null }] };
    });
    const run = runLayerProgramFlow({
      programId: 'batched', sourceSha256: 'a'.repeat(64), workingSource: source, scene: baseScene,
      atlas, pace: 'until-complete', sharePreviews: true, imageServicesAllowed: false, review,
      steerEpoch: 0, isSteerEpochCurrent: () => true, signal: new AbortController().signal, propose, runSource,
      groundQuery: entry => ({
        kind: 'ambiguous', id: entry.id, query: entry.query, noun: entry.id, reason: `Several parts match the ${entry.id}.`,
        candidates: [
          { pick: 1, label: 'Left', box: { left: 1200, top: 1200, right: 2500, bottom: 2500 } },
          { pick: 2, label: 'Right', box: { left: 7100, top: 7100, right: 9400, bottom: 9400 } },
        ],
      }),
    });
    if (refuse) {
      await expect(run).rejects.toMatchObject({ reason: 'model-allowance' });
      expect(review).toHaveBeenCalledTimes(1);
      return;
    }
    const result = await run;
    expect(propose).toHaveBeenCalledTimes(1);
    expect(review).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ status: 'cannot-meet', deliverBestDraft: true, verdict: { state: 'partial' },
      partialDraftNote: expect.stringContaining(COPY.partialDraftUnconfirmedArea) });
  });

  it.each([
    ['protected-detail', COPY.partialDraftDetail],
    ['surface', COPY.partialDraftResidue],
    ['seam', COPY.partialDraftResidue],
    ['edit-effect', 'Part of the change isn’t visible yet: Texture mismatch persists.'],
  ] as const)('keeps a draft with a specific note when a %s finding can’t be repaired', async (primitive, note) => {
    const source = paintBox(makeSolidRaster(64, 64, 240, 240, 240), 46, 46, 60, 60, 200, 40, 40);
    const atlas = makeAtlas(64, 64, { badge: makeBoxMask(64, 64, 46, 46, 60, 60) }, { 2: makeBoxMask(64, 64, 46, 46, 60, 60) });
    const reviewSpy = vi.fn(async (): Promise<Verdict> => ({ state: 'clean', doubts: [] }));

    // Privacy check: sharePreviews=false skips visual review and never sends previews.
    const privateRes = await runLayerProgramFlow({
      programId: 'prog-priv',
      sourceSha256: 'f'.repeat(64),
      workingSource: source,
      scene: baseScene,
      atlas,
      pace: 'until-accepted',
      sharePreviews: false,
      imageServicesAllowed: false,
      steerEpoch: 0,
      isSteerEpochCurrent: () => true,
      signal: new AbortController().signal,
      resolveMatte,
      runSource,
      groundQuery: okGroundQuery,
      review: reviewSpy,
      propose: async () => ({
        kind: 'layer-program-plan',
        intent: [{ id: 'i-1', say: 'Remove the badge.', layerId: 'l-badge' }],
        queries: [],
        pre: [{ id: 'l-badge', kind: 'patch', where: { pick: 2 }, source: { fill: 'match-ring' }, detail: 'none' }],
        reframe: null,
        post: [],
        summary: 'Remove badge.',
      }),
    });
    expect(privateRes.status).toBe('completed');
    expect(reviewSpy).not.toHaveBeenCalled();

    // Exhausted repair ladder returns cannot-meet (deliverBestDraft: true) with zero repeats.
    const persistentDoubt: Doubt = {
      layerId: 'l-badge',
      primitive,
      about: 'what',
      box: null,
      from: 'review',
      gating: true,
      note: 'Texture mismatch persists.',
    };
    const exhausted = await runLayerProgramFlow({
      programId: 'prog-exhaust',
      sourceSha256: 'f'.repeat(64),
      workingSource: source,
      scene: baseScene,
      atlas,
      pace: 'until-complete',
      sharePreviews: true,
      imageServicesAllowed: false,
      steerEpoch: 0,
      isSteerEpochCurrent: () => true,
      signal: new AbortController().signal,
      resolveMatte,
      runSource,
      groundQuery: okGroundQuery,
      review: async () => ({ state: 'look', doubts: [persistentDoubt] }),
      propose: async ctx => {
        if (ctx.mode === 'plan') {
          return {
            kind: 'layer-program-plan',
            intent: [{ id: 'i-1', say: 'Remove the badge.', layerId: 'l-badge' }],
            queries: [],
            pre: [{ id: 'l-badge', kind: 'patch', where: { pick: 2 }, source: { fill: 'match-ring' }, detail: 'none' }],
            reframe: null,
            post: [],
            summary: 'Remove badge.',
          };
        }
        return {
          kind: 'layer-program-cannot-meet',
          layerId: 'l-badge',
          reason: 'No remaining source can reconstruct the fine texture.',
          deliverBestDraft: true,
          summary: 'Best draft delivered.',
        };
      },
    });
    expect(exhausted.status).toBe('cannot-meet');
    if (exhausted.status === 'cannot-meet') {
      expect(exhausted.deliverBestDraft).toBe(true);
      expect(exhausted.execution).not.toBeNull();
      expect(exhausted.verdict).toMatchObject({ state: 'partial', doubts: [persistentDoubt] });
      expect(exhausted.partialDraftNote).toBe(note);
      expect(exhausted.program?.attempts).toContainEqual(expect.objectContaining({
        outcome: 'cannot-meet', reason: 'No remaining source can reconstruct the fine texture.',
      }));
    }
  });

  it('completes high-MP downscaled reframes (2400x2400) cleanly by passing requestedOutputSize into measured checks', async () => {
    const source = paintBox(makeSolidRaster(64, 64, 255, 255, 255), 16, 16, 48, 48, 40, 80, 120);
    const atlas = makeAtlas(64, 64, { subject: makeBoxMask(64, 64, 16, 16, 48, 48) }, { 1: makeBoxMask(64, 64, 16, 16, 48, 48) });
    const outcome = await runLayerProgramFlow({
      programId: 'prog-reframe-2400',
      sourceSha256: 'f'.repeat(64),
      workingSource: source,
      scene: baseScene,
      atlas,
      pace: 'until-accepted',
      sharePreviews: false,
      imageServicesAllowed: false,
      steerEpoch: 0,
      isSteerEpochCurrent: () => true,
      signal: new AbortController().signal,
      resolveMatte,
      runSource,
      groundQuery: okGroundQuery,
      review: async () => ({ state: 'clean', doubts: [] }),
      propose: async () => ({
        kind: 'layer-program-plan',
        intent: [{ id: 'i-1', say: 'Center on a 2400x2400 white square.', layerId: '__reframe__' }],
        queries: [],
        pre: [],
        reframe: { kind: 'frame', width: 2400, height: 2400, square: true, margin: 0.08, marginPixels: null, padding: [255, 255, 255], subject: { pick: 1 } },
        post: [],
        summary: 'Frame 2400x2400.',
      }),
    });
    expect(outcome.status).toBe('completed');
    if (outcome.status === 'completed') {
      expect(outcome.verdict.state).toBe('clean');
      expect(outcome.execution.reframeFrame?.requestedSize).toEqual({ width: 2400, height: 2400 });
      expect(outcome.execution.raster.width).toBeLessThan(2400);
      expect(outcome.execution.raster.height).toBeLessThan(2400);
    }
  });

  it('withholds person-mask violations and delivers a reframe with a skipped pre-layer as advice', async () => {
    // 1. Person mask present in scene/atlas: mutating pixels over the person triggers person-protected fast-fail.
    const source = makeSolidRaster(64, 64, 220, 220, 220);
    const personMask = makeBoxMask(64, 64, 8, 8, 28, 28);
    const editMask = makeBoxMask(64, 64, 16, 16, 40, 40); // overlaps personMask!
    const sceneWithPerson: LayerProgramWireScene = {
      ...baseScene,
      parts: [
        ...baseScene.parts,
        { pick: 3, id: 'person:0', kind: 'person', label: 'Person', box: { left: 1250, top: 1250, right: 4375, bottom: 4375 }, reliable: true },
      ],
    };
    const atlas = makeAtlas(64, 64, { badge: editMask, 'person:0': personMask }, { 2: editMask, 3: personMask });
    const personVerdicts: Verdict[] = [];
    const personOutcome = await runLayerProgramFlow({
      programId: 'prog-person-guard',
      sourceSha256: 'c'.repeat(64),
      workingSource: source,
      scene: sceneWithPerson,
      atlas,
      pace: 'until-accepted',
      sharePreviews: false,
      imageServicesAllowed: false,
      steerEpoch: 0,
      isSteerEpochCurrent: () => true,
      signal: new AbortController().signal,
      resolveMatte,
      runSource,
      groundQuery: okGroundQuery,
      review: async () => ({ state: 'clean', doubts: [] }),
      onVerdict: v => { personVerdicts.push(v); },
      propose: async ctx => {
        if (ctx.mode === 'plan') {
          return {
            kind: 'layer-program-plan',
            intent: [{ id: 'i-1', say: 'Fill badge area.', layerId: 'l-1' }],
            queries: [],
            pre: [{ id: 'l-1', kind: 'patch', where: { pick: 2 }, source: { fill: [40, 80, 160] }, detail: 'none' }],
            reframe: null,
            post: [],
            summary: 'Fill badge.',
          };
        }
        return { kind: 'layer-program-cannot-meet', layerId: 'l-1', reason: 'Overlaps person.', deliverBestDraft: false, summary: 'Overlaps person.' };
      },
    });
    expect(personVerdicts.some(v => v.doubts.some(d => d.primitive === 'protected-detail' && d.gating && /person mask/i.test(d.note)))).toBe(true);
    expect(personOutcome.status).toBe('cannot-meet');

    // The reframe remains useful even when the pre layer fills with the existing colour.
    const compoundVerdicts: Verdict[] = [];
    const compoundSource = paintBox(makeSolidRaster(64, 64, 255, 255, 255), 16, 16, 48, 48, 40, 80, 120);
    const compoundAtlas = makeAtlas(
      64,
      64,
      { subject: makeBoxMask(64, 64, 16, 16, 48, 48), badge: makeBoxMask(64, 64, 50, 50, 62, 62) },
      { 1: makeBoxMask(64, 64, 16, 16, 48, 48), 2: makeBoxMask(64, 64, 50, 50, 62, 62) },
    );
    const compoundOutcome = await runLayerProgramFlow({
      programId: 'prog-compound-noop',
      sourceSha256: 'd'.repeat(64),
      workingSource: compoundSource,
      scene: baseScene,
      atlas: compoundAtlas,
      pace: 'until-accepted',
      sharePreviews: false,
      imageServicesAllowed: false,
      steerEpoch: 0,
      isSteerEpochCurrent: () => true,
      signal: new AbortController().signal,
      resolveMatte,
      runSource,
      groundQuery: okGroundQuery,
      review: async () => ({ state: 'clean', doubts: [] }),
      onVerdict: v => { compoundVerdicts.push(v); },
      propose: async ctx => {
        if (ctx.mode === 'plan') {
          return {
            kind: 'layer-program-plan',
            intent: [
              { id: 'i-1', say: 'Remove badge.', layerId: 'l-badge' },
              { id: 'i-2', say: 'Frame 100x100.', layerId: '__reframe__' },
            ],
            queries: [],
            pre: [{ id: 'l-badge', kind: 'patch', where: { pick: 2 }, source: { fill: [255, 255, 255] }, detail: 'none' }],
            reframe: { kind: 'frame', width: 100, height: 100, square: true, margin: 0.08, marginPixels: null, padding: [255, 255, 255], subject: { pick: 1 } },
            post: [],
            summary: 'Remove badge and frame.',
          };
        }
        return { kind: 'layer-program-cannot-meet', layerId: 'l-badge', reason: 'No change in badge.', deliverBestDraft: true, summary: 'No change.' };
      },
    });
    expect(compoundOutcome).toMatchObject({ status: 'completed', externalPhase: 'keepable-with-doubts' });
    expect(compoundVerdicts.at(-1)?.doubts).toContainEqual(expect.objectContaining({
      layerId: 'l-badge', primitive: 'edit-effect', gating: false,
    }));
  });

  it.each(['provider available', 'provider off', 'local repair declined'] as const)(
    'repairs a failed visual finding without making it a delivery gate (%s)', async mode => {
      const source = paintBox(makeSolidRaster(64, 64, 240, 240, 240), 46, 46, 60, 60, 200, 40, 40);
      const atlas = makeAtlas(64, 64, {}, { 2: makeBoxMask(64, 64, 46, 46, 60, 60) });
      const where = { pick: 2 } as const;
      const program: LayerProgram = {
        programId: 'review-repair', sourceSha256: 'a'.repeat(64), steerEpoch: 0,
        intent: [{ id: 'i-1', say: 'Remove the mark and restore the texture.', layerId: 'remove' }],
        queries: [], reframe: null, post: [], attempts: [],
        pre: [{ id: 'remove', kind: 'patch', where, source: { inpaint: 'lama' }, detail: 'none' }],
      };
      const onDraftArrived = vi.fn();
      const reviewDoubt: Doubt = {
        layerId: 'remove', primitive: 'surface', about: 'intent', box: null,
        from: 'review', gating: false, repairable: true, note: 'The original surface texture was lost.',
      };
      const sourcePort = vi.fn<RunSourceFn>((layerSource, crop, alpha, ring) => {
        if ('inpaint' in layerSource) return runSource({ fill: [210, 210, 210] }, crop, alpha, ring);
        if ('generative' in layerSource) return runSource({ fill: [230, 230, 230] }, crop, alpha, ring);
        return runSource(layerSource, crop, alpha, ring);
      });
      const propose = vi.fn<Parameters<typeof runLayerProgramFlow>[0]['propose']>(async context => {
        expect(context.mode).toBe('repair');
        expect(context.repair?.doubt.gating).toBe(false);
        expect(context.refusedRungs).toContain('source:generative');
        if (mode === 'local repair declined') {
          return { kind: 'layer-program-cannot-meet', layerId: 'remove', reason: 'No better fill.', deliverBestDraft: false, summary: 'Texture remains.' };
        }
        return {
          kind: 'layer-program-repair', targetLayerId: 'remove', queries: [], reframe: null, summary: 'Restore the texture.',
          replacementLayers: [{ id: 'remove', kind: 'patch', where, detail: 'none',
            source: { fill: [230, 230, 230] } }],
        };
      });
      const outcome = await runLayerProgramFlow({
        programId: program.programId, sourceSha256: program.sourceSha256, existingProgram: program, workingSource: source,
        scene: { ...baseScene, generativeEditAvailable: mode === 'provider off' ? undefined : true }, atlas, pace: 'until-complete',
        sharePreviews: true, imageServicesAllowed: true, steerEpoch: 0,
        isSteerEpochCurrent: () => true, signal: new AbortController().signal,
        groundQuery: okGroundQuery, runSource: sourcePort, onDraftArrived, propose,
        competitionConfig: { enabledKinds: { removal: false } },
        review: async ({ after }) => after.data[(50 * 64 + 50) * 4] === 230
          ? { state: 'clean', doubts: [] } : { state: 'look', doubts: [reviewDoubt] },
      });
      expect(onDraftArrived).toHaveBeenCalled();
      expect(propose.mock.calls.length).toBeGreaterThan(0);
      expect(sourcePort.mock.calls.filter(([source]) => 'generative' in source)).toHaveLength(0);
      if (mode === 'local repair declined') {
        expect(outcome).toMatchObject({ status: 'cannot-meet', deliverBestDraft: true, repairRetained: true, verdict: { state: 'look' } });
        if (outcome.status === 'cannot-meet') expect(outcome.execution?.raster.data[(50 * 64 + 50) * 4]).toBe(210);
      } else {
        expect(outcome).toMatchObject({ status: 'completed', externalPhase: 'ready', verdict: { state: 'clean' } });
      }
    },
  );

  it.each([
    'Remove the sticker behind the chair, keeping the chair unchanged.',
    'Remove the sticker behind the chair without changing the chair.',
  ])('refuses an unprotected loose selection for %s', async goal => {
    const source = makeSolidRaster(64, 64, 235, 235, 235);
    const selection = makeBoxMask(64, 64, 15, 10, 50, 40);
    const whole = new Uint8Array(64 * 64).fill(255);
    const atlas = makeAtlas(64, 64, { 'whole-photo': whole }, {});
    const scene: LayerProgramWireScene = { ...baseScene, hasUserMask: true, parts: [
      ...baseScene.parts, { id: 'whole-photo', kind: 'custom', label: 'Whole photo',
        box: { left: 0, top: 0, right: 10_000, bottom: 10_000 }, reliable: true },
    ] };
    const paid = vi.fn<RunSourceFn>((_source, crop, alpha, ring) => runSource({ fill: [200, 160, 120] }, crop, alpha, ring));
    await runLayerProgramFlow({
      programId: 'no-loose-removal', sourceSha256: 'a'.repeat(64), workingSource: source,
      goal,
      scene, atlas, pace: 'until-complete', sharePreviews: true, imageServicesAllowed: true,
      steerEpoch: 0, isSteerEpochCurrent: () => true, signal: new AbortController().signal,
      userPermissionMask: { alpha: selection, size: source },
      resolveMatte, runSource: paid, groundQuery: okGroundQuery, review: async () => ({ state: 'clean', doubts: [] }),
      propose: async context => context.mode === 'plan' ? {
        kind: 'layer-program-plan', reframe: null, post: [], queries: [],
        intent: [{ id: 'remove', layerId: 'patch', say: 'Remove the sticker.' }], summary: 'Remove the sticker.',
        pre: [{ id: 'patch', kind: 'patch', where: { part: 'whole-photo' },
          source: { generative: { prompt: 'Remove the sticker behind the chair.', refs: [] } }, detail: 'none' }],
      } : { kind: 'layer-program-cannot-meet', layerId: 'patch', reason: 'No safe repair.', deliverBestDraft: false, summary: 'No repair.' },
    });
    expect(paid).not.toHaveBeenCalled();
  });

  it.each(['gating review', 'missing query', 'review error', 'incomplete review', 'fewer gating doubts'] as const)('retains the complete advisory draft after repair by %s', async failure => {
    const source = makeSolidRaster(64, 64, 245, 245, 245);
    const mark = makeBoxMask(64, 64, 46, 46, 60, 60);
    const other = makeBoxMask(64, 64, 8, 8, 30, 40);
    const atlas = makeAtlas(64, 64, {}, { 1: other, 2: mark });
    const first = { id: 'remove', kind: 'patch', where: { pick: 2 }, source: { fill: [210, 210, 210] }, detail: 'none' } as const;
    const program: LayerProgram = {
      programId: 'retain-advisory', sourceSha256: 'a'.repeat(64), steerEpoch: 0, attempts: [], queries: [],
      intent: [{ id: 'remove', layerId: first.id, say: 'Remove the mark.' }, { id: 'tone', layerId: 'tone', say: 'Darken the other part.' }],
      pre: [first, { id: 'tone', kind: 'adjust', where: { pick: 1 }, node: { type: 'exposure', params: { exposure: -0.5 } } }],
      reframe: null, post: [],
    };
    const doubt: Doubt = { layerId: first.id, primitive: 'surface', about: 'what', box: null,
      from: 'review', gating: false, repairable: true, note: 'The fill has a faint texture mismatch.' };
    const outcome = await runLayerProgramFlow({
      programId: program.programId, sourceSha256: program.sourceSha256, existingProgram: program, workingSource: source,
      scene: baseScene, atlas, pace: 'until-complete', sharePreviews: true, imageServicesAllowed: false,
      steerEpoch: 0, isSteerEpochCurrent: () => true, signal: new AbortController().signal,
      resolveMatte, runSource, groundQuery: async entry => ({ kind: 'missing', id: entry.id, query: entry.query, noun: 'sticker', reason: 'Sticker was not found.' }),
      nextRepair: (_p, finding) => finding.layerId === first.id
        ? { kind: 'model-prompt', layerId: first.id, mode: 'repair-layer', rung: 'model:repair-layer', doubt: finding }
        : { kind: 'cannot-meet', layerId: finding.layerId, reason: 'No safe repair.', doubt: finding },
      propose: async () => ({
        kind: 'layer-program-repair', targetLayerId: first.id, reframe: null, summary: 'Restore texture.',
        queries: failure === 'missing query' ? [{ id: 'missing', query: { kind: 'find', noun: 'sticker', count: 'one' } }] : [],
        replacementLayers: [{ ...first, id: 'retry', where: failure === 'missing query' ? { part: 'missing' } : first.where,
          source: { fill: [100, 100, 100] } }],
      }),
      review: async ({ after }) => {
        if (after.data[(50 * 64 + 50) * 4] === 210) {
          const doubts = failure === 'fewer gating doubts' || failure === 'incomplete review'
            ? [{ ...doubt, primitive: 'protected-detail' as const, gating: true, note: 'The draft erased a screw.' }, doubt]
            : [doubt];
          return { state: 'look', doubts };
        }
        if (failure === 'fewer gating doubts') return { state: 'look', doubts: [{ ...doubt, layerId: 'retry' }] };
        if (failure === 'incomplete review') return {
          state: 'look', reviewIncomplete: true,
          doubts: [{ layerId: 'retry', primitive: 'intent', about: 'intent', box: null, from: 'review', gating: false, note: 'Review did not complete.' }],
        };
        if (failure === 'review error') throw new ModelAdmissionError('Review returned an invalid receipt.', 'invalid-receipt');
        return { state: 'partial', doubts: [{ ...doubt, layerId: 'retry', gating: true, note: 'The repair left a blotch.' }] };
      },
    });
    expect(outcome).toMatchObject({
      status: 'cannot-meet', repairRetained: true,
      verdict: { state: failure === 'incomplete review' ? 'partial' : 'look' },
    });
    if (outcome.status === 'cannot-meet') expect(outcome.execution?.raster.data[(50 * 64 + 50) * 4]).toBe(failure === 'fewer gating doubts' ? 100 : 210);
  });

  it('keeps uncalibrated non-generative review findings advisory (look) with 0 auto repairs, then runs repair when person chooses it', async () => {
    const source = paintBox(makeSolidRaster(64, 64, 240, 240, 240), 46, 46, 60, 60, 200, 40, 40);
    const atlas = makeAtlas(64, 64, { badge: makeBoxMask(64, 64, 46, 46, 60, 60) }, { 2: makeBoxMask(64, 64, 46, 46, 60, 60) });
    const advisoryDoubt: Doubt = {
      layerId: 'l-badge',
      primitive: 'seam',
      about: 'what',
      box: { left: 7187, top: 7187, right: 9375, bottom: 9375 },
      from: 'review',
      gating: false,
      note: 'A faint halo remains along the badge edge.',
    };

    // 1. Initial run: advisory doubt produces 'look' with 0 automatic repairs (D4 calibration respected).
    const first = await runLayerProgramFlow({
      programId: 'prog-look-advisory',
      sourceSha256: 'a'.repeat(64),
      workingSource: source,
      scene: baseScene,
      atlas,
      pace: 'until-accepted',
      sharePreviews: true,
      imageServicesAllowed: false,
      steerEpoch: 0,
      isSteerEpochCurrent: () => true,
      signal: new AbortController().signal,
      resolveMatte,
      runSource,
      groundQuery: okGroundQuery,
      review: async () => ({ state: 'look', doubts: [advisoryDoubt] }),
      propose: async () => ({
        kind: 'layer-program-plan',
        intent: [{ id: 'i-1', say: 'Remove badge.', layerId: 'l-badge' }],
        queries: [],
        pre: [{ id: 'l-badge', kind: 'patch', where: { pick: 2 }, source: { fill: 'match-ring' }, detail: 'none' }],
        reframe: null,
        post: [],
        summary: 'Remove badge.',
      }),
    });
    expect(first.status).toBe('completed');
    if (first.status !== 'completed') return;
    expect(first.verdict.state).toBe('look');
    expect(first.repairSteps).toBe(0);

    // 2. Person explicitly chooses to repair the advisory doubt -> runs the monotonic host-first repair ladder and finishes clean!
    const repaired = await runLayerProgramFlow({
      programId: 'prog-look-advisory',
      sourceSha256: 'a'.repeat(64),
      workingSource: source,
      scene: baseScene,
      atlas,
      pace: 'until-accepted',
      sharePreviews: true,
      imageServicesAllowed: false,
      existingProgram: first.program,
      forcedRepairDoubt: advisoryDoubt,
      steerEpoch: 1,
      isSteerEpochCurrent: () => true,
      signal: new AbortController().signal,
      resolveMatte,
      runSource,
      groundQuery: okGroundQuery,
      review: async () => ({ state: 'clean', doubts: [] }),
      propose: async () => {
        throw new Error('Host-first $0 repair step should run before any model repair call.');
      },
    });
    expect(repaired.status).toBe('completed');
    if (repaired.status === 'completed') {
      expect(repaired.repairSteps).toBe(1);
      expect(repaired.verdict.state).toBe('clean');
      expect(repaired.program.attempts).toHaveLength(first.program.attempts.length + 1);
      expect(repaired.program.attempts.some(a => a.outcome === 'applied')).toBe(true);
    }
    // Every `'look'` verdict emitted by the flow must carry a concrete, person-choosable fix on every doubt.
    expect(first.verdict.doubts[0]?.suggestedFix).toBeDefined();
    expect(first.verdict.doubts[0]?.suggestedFix?.onDevice).toBe(true);
    expect(first.verdict.doubts[0]?.suggestedFix?.label.length).toBeGreaterThan(4);
  });

  it('caches the bounded fallback after phase refusal and retains its Keep coverage', async () => {
    const width = 68, height = 49;
    const source = makeSolidRaster(width, height, 215, 215, 215);
    const mask = makeBoxMask(width, height, 12, 12, 24, 34);
    const crossing = makeBoxMask(width, height, 30, 12, 52, 34);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const pixel = y * width + x;
        if (x >= 35) source.data.set([95, 95, 95], pixel * 4);
        if (mask[pixel]) source.data.set([220, 45, 40], pixel * 4);
        mask[pixel] = Math.max(mask[pixel]!, crossing[pixel]!);
      }
    }
    const scene: LayerProgramWireScene = {
      ...baseScene,
      working: { width, height },
      native: { width, height },
      inpaintDonorAvailable: true, inpaintLamaAvailable: undefined, markRemoval: undefined,
      parts: [{ id: 'mark', kind: 'mark', pick: 1, label: 'Mark', reliable: true,
        box: { left: 1764, top: 2448, right: 7647, bottom: 6939 } }],
    };
    const run = vi.fn<RunSourceFn>((candidate, crop, alpha, ring) => {
      if ('inpaint' in candidate) throw new SourceUnavailableError('inpaint:donor', GENERAL_IMAGE_DONOR_PHASE_REFUSAL);
      return runSource(candidate, crop, alpha, ring);
    });
    const output = await runLayerProgramFlow({
      programId: 'phase-refusal-coverage', sourceSha256: 'd'.repeat(64), workingSource: source,
      scene, atlas: makeAtlas(width, height, { mark: mask }, { 1: mask }), resolveMatte, runSource: run,
      pace: 'until-accepted', sharePreviews: false, imageServicesAllowed: false,
      steerEpoch: 0, isSteerEpochCurrent: () => true, signal: new AbortController().signal,
      groundQuery: okGroundQuery, review: async () => ({ state: 'clean', doubts: [] }),
      propose: async () => ({
        kind: 'layer-program-plan', summary: 'Remove the mark.', reframe: null, queries: [], post: [],
        intent: [{ id: 'intent', say: 'Remove the mark.', layerId: 'patch' }],
        pre: [{ id: 'patch', kind: 'patch', source: { fill: 'match-ring' }, where: { pick: 1 }, detail: 'none' }],
      }),
    });
    expect(output.status).toBe('completed');
    if (output.status !== 'completed') throw new Error(output.status);
    expect(run.mock.calls.filter(([candidate]) => 'inpaint' in candidate)).toHaveLength(1);
    expect(output.execution.cacheHits).toBeGreaterThan(0);
    const patches = output.execution.retainedPatches;
    expect(patches).toEqual([expect.objectContaining({ preserveCoverage: true, preserveAlpha: true })]);
    const step = buildLayerProgramOperationRaster(output.execution).programSteps![0]!;
    expect(step).toMatchObject({ kind: 'masked-patch', patch: { preserveCoverage: true, preserveAlpha: true } });
    expect(output.execution.raster.data.slice((19 * width + 19) * 4, (19 * width + 19) * 4 + 4))
      .toEqual(new Uint8Array([215, 215, 215, 255]));
    expect(output.execution.raster.data.slice((19 * width + 39) * 4, (19 * width + 39) * 4 + 4))
      .toEqual(new Uint8Array([95, 95, 95, 255]));
  });

  it.each(['terminal', 'deferred'] as const)('reuses scoped removal contenders for a %s alternative', async variant => {
    const size = { width: 80, height: 80 };
    const nativeSize = { width: 160, height: 160 };
    const source = paintBox(makeSolidRaster(80, 80, 180, 180, 180), 25, 25, 57, 55, 225, 24, 30);
    const native = paintBox(makeSolidRaster(160, 160, 180, 180, 180), 50, 50, 114, 110, 225, 24, 30);
    const mark = makeBoxMask(80, 80, 25, 25, 55, 55);
    const permission = makeBoxMask(80, 80, 0, 0, 54, 80);
    const atlas: PartAtlas = {
      ...makeAtlas(80, 80, { mark }, {}),
      nativeSize,
      getMask: (ref, grid, roi) => {
        const output = grid === 'working' ? size : nativeSize;
        const mask = 'part' in ref && ref.part === 'whole-photo' ? new Uint8Array(80 * 80).fill(255) : mark;
        return projectWriteScope(mask, size, output, roi ?? { x: 0, y: 0, ...output });
      },
      getMarkCore: (_ref, grid, roi) => {
        const output = grid === 'working' ? size : nativeSize;
        return projectWriteScope(mark, size, output, roi ?? { x: 0, y: 0, ...output });
      },
    };
    const params = { left: 3125, top: 3125, right: 6875, bottom: 6875 };
    const program: LayerProgram = {
      programId: 'scoped-removal', sourceSha256: 'a'.repeat(64), steerEpoch: 0, queries: [], reframe: null, attempts: [],
      intent: [{ id: 'intent', layerId: 'mark', say: 'Remove the printed mark.' }],
      pre: [{ id: 'mark', kind: 'patch', where: { part: 'mark' }, source: { op: 'remove-mark', params }, detail: 'none' }],
      post: variant === 'deferred' ? [{ id: 'tone', kind: 'adjust', where: { part: 'whole-photo' },
        node: { type: 'exposure', params: { exposure: 0, blackLevel: 0 } } }] : [],
    };
    const run = vi.fn<RunSourceFn>((candidate, crop) => {
      const value = 'op' in candidate ? 180 : 170;
      return { ...crop, data: crop.data.map((_value, i) => i % 4 === 3 ? 255 : value) };
    });
    const rank = vi.fn(async ({ candidates }: CandidateRankInput) => {
      const winner = candidates.find(candidate => candidate.sourceKind === 'op:remove-mark')!.label;
      return { winner, ranking: [winner, ...candidates.filter(candidate => candidate.label !== winner).map(candidate => candidate.label)],
        rejected: [], reason: 'Matches the surrounding surface.', defectBox: null };
    });
    const onLocalVariants = vi.fn<NonNullable<Parameters<typeof runLayerProgramFlow>[0]['onLocalVariants']>>();
    const onDeferredLocalVariant = vi.fn<NonNullable<Parameters<typeof runLayerProgramFlow>[0]['onDeferredLocalVariant']>>();
    const result = await runLayerProgramFlow({
      programId: program.programId, sourceSha256: program.sourceSha256, existingProgram: program,
      goal: 'Remove the printed mark.', workingSource: source, nativeSource: native, atlas,
      scene: { ...baseScene, native: nativeSize, working: size, markRemoval: true, parts: [] },
      writePermissionMask: { size, alpha: permission }, runSource: run, rankLayerCandidates: rank,
      onLocalVariants, onDeferredLocalVariant, groundQuery: okGroundQuery, propose: async () => null,
      review: async () => ({ state: 'clean', doubts: [] }), pace: 'until-complete',
      sharePreviews: true, imageServicesAllowed: false, steerEpoch: 0, isSteerEpochCurrent: () => true,
      signal: new AbortController().signal,
      competitionConfig: { maxCandidates: 2, planCandidatesByLayerId: { mark: [{ inpaint: 'lama' }] } },
    });
    // The surround-matched draft wins on removal draft signals at $0, so the pairwise ranker is not asked.
    expect(rank).not.toHaveBeenCalled();
    expect(result.status).toBe('completed');
    if (result.status !== 'completed') throw new Error(result.status);
    const alternative = variant === 'terminal' ? onLocalVariants.mock.calls[0]?.[1][0]
      : await onDeferredLocalVariant.mock.calls[0]?.[1](() => true);
    expect.soft(run.mock.calls.map(([candidate]) => 'op' in candidate ? candidate.op : candidate)).toEqual(['remove-mark', { inpaint: 'lama' }]);
    expect(run.mock.calls.map(([, , alpha]) => alpha.filter(Boolean).length)).toEqual([870, 870]);
    expect.soft(result.execution.traces[0]?.fromCache).toBe(true);
    if (!alternative) throw new Error('Expected a replayable alternative.');
    for (const [draft, value] of [[result.execution, 180], [alternative.execution, 170]] as const) {
      expect(draft.traces[0]?.fromCache).toBe(true);
      const kept = renderLayerProgramPublication(native, buildLayerProgramOperationRaster(draft).programSteps!).after;
      expect(Buffer.from(draft.raster.data).equals(paintBox(source, 25, 25, 54, 55, value, value, value).data)).toBe(true);
      const center = (80 * native.width + 80) * 4;
      expect(kept.data.slice(center, center + 4)).toEqual(Uint8Array.of(value, value, value, 255));
      let outsideChanges = 0;
      for (let y = 0; y < native.height; y++) for (let x = 0; x < native.width; x++) {
        if (x >= 50 && x < 108 && y >= 50 && y < 110) continue;
        const p = (y * native.width + x) * 4;
        if (kept.data.subarray(p, p + 4).some((channel, c) => channel !== native.data[p + c])) outsideChanges++;
      }
      expect(outsideChanges).toBe(0);
    }
  });

  it('ranks the native draft on the working photo and retains the same winner for Keep', async () => {
    const workingSize = { width: 80, height: 80 };
    const nativeSize = { width: 160, height: 160 };
    const working = paintBox(makeSolidRaster(80, 80, 175, 175, 175), 25, 25, 55, 55, 225, 24, 30);
    const native = paintBox(makeSolidRaster(160, 160, 175, 175, 175), 50, 50, 110, 110, 225, 24, 30);
    const mark = makeBoxMask(80, 80, 25, 25, 55, 55);
    const scope = (grid: 'working' | 'native-roi', roi?: { x: number; y: number; width: number; height: number }) => {
      const size = grid === 'native-roi' ? nativeSize : workingSize;
      return projectWriteScope(mark, workingSize, size, roi ?? { x: 0, y: 0, ...size });
    };
    const atlas: PartAtlas = {
      ...makeAtlas(80, 80, { mark }, {}),
      nativeSize, getMask: (_ref, grid, roi) => scope(grid, roi),
      getWriteScope: () => scope,
      getPartMeta: () => ({ id: 'mark', kind: 'mark', label: 'Mark', reliable: true, nativeMarkGrounded: true,
        coverage: 0.140625, dominantRgb: [225, 24, 30], box: { left: 3125, top: 3125, right: 6875, bottom: 6875 } }),
    };
    const program: LayerProgram = {
      programId: 'native-ranked', sourceSha256: 'a'.repeat(64), steerEpoch: 0, queries: [], reframe: null, attempts: [],
      intent: [{ id: 'intent', layerId: 'mark', say: 'Remove the printed mark.' }],
      pre: [{ id: 'mark', kind: 'patch', where: { part: 'mark' }, source: { op: 'remove-mark', params: {} }, detail: 'none' }],
      post: [],
    };
    const run = vi.fn<RunSourceFn>((candidate, crop, _alpha, _ring, stage) => {
      expect(stage?.grid).toBe('native-roi');
      const data = crop.data.map((value, i) => i % 4 === 3 ? value : 'op' in candidate ? 175 + ((i >> 2) % crop.width) % 2 : 170);
      return { ...crop, data };
    });
    const rank = vi.fn(async ({ candidates }: CandidateRankInput) => {
      const winner = candidates.find(candidate => candidate.sourceKind === 'op:remove-mark')!.label;
      return { winner, ranking: [winner, ...candidates.filter(candidate => candidate.label !== winner).map(candidate => candidate.label)],
        rejected: [], reason: 'Matches the surrounding surface.', defectBox: null };
    });
    const readNativeRoi = vi.fn(async (roi: Parameters<typeof scope>[1]) => sliceDestinationRoi(native, roi!));
    const output = await runLayerProgramFlow({
      programId: program.programId, sourceSha256: program.sourceSha256, existingProgram: program,
      goal: 'Remove the printed mark.', workingSource: working, readNativeRoi, atlas,
      scene: { ...baseScene, native: nativeSize, working: workingSize, markRemoval: true, parts: [] },
      runSource: run, rankLayerCandidates: rank, groundQuery: okGroundQuery, propose: async () => null,
      review: async () => ({ state: 'clean', doubts: [] }), pace: 'until-complete',
      sharePreviews: true, imageServicesAllowed: false, steerEpoch: 0, isSteerEpochCurrent: () => true,
      signal: new AbortController().signal,
      competitionConfig: { maxCandidates: 2, planCandidatesByLayerId: { mark: [{ inpaint: 'lama' }] } },
    });
    expect(output.status).toBe('completed');
    if (output.status !== 'completed') throw new Error(output.status);
    expect(run).toHaveBeenCalledTimes(2);
    expect(readNativeRoi).toHaveBeenCalledOnce();
    // The surround-matched draft wins on removal draft signals at $0, so the pairwise ranker is not asked.
    expect(rank).not.toHaveBeenCalled();
    expect(output.execution.traces[0]?.fromCache).toBe(true);
    expect(output.execution.retainedPatches[0]?.nativeRoi).toBeDefined();
    const kept = renderLayerProgramPublication(native, buildLayerProgramOperationRaster(output.execution).programSteps!).after;
    const first = (77 * native.width + 81) * 4;
    expect([kept.data[first], kept.data[first + 4]].sort()).toEqual([175, 176]);
    expect(kept.data[(77 * native.width + 49) * 4]).toBe(175);
    console.info('Native competition reached=2 triggered=2 with one bounded native read');
  });

  it('keeps a decisive measured contender without a ranking call and preserves alternate Keep scope', async () => {
    const w = 96;
    const h = 80;
    const truthData = new Uint8Array(w * h * 4);
    for (let y = 0; y < h; y += 1) {
      const v = (y % 10) < 4 ? 195 : 85;
      for (let x = 0; x < w; x += 1) {
        const o = (y * w + x) * 4;
        truthData[o] = v; truthData[o + 1] = v; truthData[o + 2] = v; truthData[o + 3] = 255;
      }
    }
    const sourceData = truthData.slice();
    const markMask = makeBoxMask(w, h, 36, 28, 56, 48);
    for (let i = 0; i < markMask.length; i += 1) {
      if (markMask[i]! > 0) {
        sourceData[i * 4] = 225; sourceData[i * 4 + 1] = 24; sourceData[i * 4 + 2] = 30;
      }
    }
    const source: Raster = { width: w, height: h, data: sourceData };
    const truth: Raster = { width: w, height: h, data: truthData };
    const atlas = makeAtlas(w, h, { mark: markMask }, { 1: markMask });
    const stripeScene: LayerProgramWireScene = {
      ...baseScene,
      native: { width: w, height: h },
      working: { width: w, height: h },
      inpaintDonorAvailable: true,
      inpaintLamaAvailable: undefined,
      markRemoval: undefined,
      parts: [{ pick: 1, id: 'mark', kind: 'mark', label: 'Red mark', box: { left: 3750, top: 3500, right: 5833, bottom: 6000 }, reliable: true }],
    };

    const rankSpy = vi.fn(async (input: CandidateRankInput) => {
      expect(input.candidates.length).toBe(2);
      const donorTile = input.candidates.find(c => c.sourceKind === 'inpaint:donor')!;
      const otherTile = input.candidates.find(c => c.label !== donorTile.label)!;
      return {
        winner: donorTile.label,
        ranking: [donorTile.label, otherTile.label],
        reason: 'Donor tile matches the louver stripes.',
        defectBox: null,
      };
    });

    const fullPhotoRunSource = vi.fn<RunSourceFn>((src, crop, alpha, ring) =>
      runSourceWithContext(src, crop, alpha, ring, { fullPhoto: source }));
    const forCompetition = vi.fn(() => fullPhotoRunSource);
    const signal = new AbortController().signal;
    const variants = vi.fn<NonNullable<Parameters<typeof runLayerProgramFlow>[0]['onLocalVariants']>>();
    let renderedAtArrival = 0;

    const outcome = await runLayerProgramFlow({
      programId: 'prog-compete-flow',
      sourceSha256: 'e'.repeat(64),
      workingSource: source,
      scene: stripeScene,
      atlas,
      pace: 'until-accepted',
      sharePreviews: true,
      imageServicesAllowed: false,
      steerEpoch: 0,
      isSteerEpochCurrent: () => true,
      signal,
      resolveMatte,
      runSource: Object.assign(fullPhotoRunSource, { forCompetition }),
      groundQuery: okGroundQuery,
      rankLayerCandidates: rankSpy,
      onDraftArrived: () => { renderedAtArrival = fullPhotoRunSource.mock.calls.length; },
      onLocalVariants: variants,
      review: async () => ({ state: 'clean', doubts: [] }),
      propose: async () => ({
        kind: 'layer-program-plan',
        intent: [{ id: 'i-1', say: 'Remove the red mark.', layerId: 'l-mark' }],
        queries: [],
        pre: [{ id: 'l-mark', kind: 'patch', where: { pick: 1 }, source: { fill: 'match-ring' }, detail: 'none' }],
        reframe: null,
        post: [],
        summary: 'Remove mark.',
      }),
    });

    expect(outcome.status).toBe('completed');
    if (outcome.status !== 'completed') return;
    expect(forCompetition).toHaveBeenCalledExactlyOnceWith(signal);
    expect(rankSpy).not.toHaveBeenCalled();
    expect(outcome.reviewCalls).toBe(1);
    // Winning Source (`inpaint:donor`) is persisted on the program layer for native Keep and hit the cache during render!
    const winningLayer = outcome.program.pre[0]!;
    expect(winningLayer.kind === 'patch' && winningLayer.source).toEqual({ inpaint: 'donor' });
    expect(outcome.execution.cacheHits).toBeGreaterThanOrEqual(1);
    expect(computeRasterMeanAbsError(outcome.execution.raster, truth)).toBeLessThan(1.5);

    expect(variants).toHaveBeenCalledOnce();
    const [winner, options] = variants.mock.calls[0]!;
    expect(winner).toBe(outcome.execution);
    expect(options.map(option => option.option)).toEqual(['baseline']);
    expect(fullPhotoRunSource).toHaveBeenCalledTimes(renderedAtArrival);
    const alternative = options[0]!.execution;
    expect(alternative.cacheMisses).toBe(0);
    expect(alternative.outputDigest).not.toBe(winner.outputDigest);

    const outsideChanges = (before: Raster, after: Raster, allowed: Uint8Array) => {
      let changed = 0;
      for (let pixel = 0; pixel < allowed.length; pixel++) {
        if (!allowed[pixel] && before.data.subarray(pixel * 4, pixel * 4 + 4).some((value, channel) => value !== after.data[pixel * 4 + channel])) changed++;
      }
      return changed;
    };
    expect(outsideChanges(source, alternative.raster, markMask)).toBe(0);
    const native = makeSolidRaster(w * 2 + 1, h * 2 + 1, 180, 180, 180);
    const nativeMask = makeBoxMask(native.width, native.height, 74, 58, 111, 95);
    const replay = renderLayerProgramPublication(native, buildLayerProgramOperationRaster(alternative).programSteps!, nativeMask).after;
    expect(outsideChanges(native, replay, nativeMask)).toBe(0);
    expect(replay.data).not.toEqual(native.data);

    // Consent guard: when sharePreviews=false, rankLayerCandidates is NEVER called, yet $0 measured competition still picks donor!
    const privateRankSpy = vi.fn(async () => null);
    const privateOutcome = await runLayerProgramFlow({
      programId: 'prog-compete-private',
      sourceSha256: 'e'.repeat(64),
      workingSource: source,
      scene: stripeScene,
      atlas,
      pace: 'until-accepted',
      sharePreviews: false,
      imageServicesAllowed: false,
      steerEpoch: 0,
      isSteerEpochCurrent: () => true,
      signal: new AbortController().signal,
      resolveMatte,
      runSource: fullPhotoRunSource,
      groundQuery: okGroundQuery,
      rankLayerCandidates: privateRankSpy,
      review: async () => ({ state: 'clean', doubts: [] }),
      propose: async () => ({
        kind: 'layer-program-plan',
        intent: [{ id: 'i-1', say: 'Remove the red mark.', layerId: 'l-mark' }],
        queries: [],
        pre: [{ id: 'l-mark', kind: 'patch', where: { pick: 1 }, source: { fill: 'match-ring' }, detail: 'none' }],
        reframe: null,
        post: [],
        summary: 'Remove mark.',
      }),
    });
    expect(privateRankSpy).not.toHaveBeenCalled();
    expect(privateOutcome.status).toBe('completed');
    if (privateOutcome.status === 'completed') {
      expect(privateOutcome.program.pre[0]?.kind === 'patch' && privateOutcome.program.pre[0].source).toEqual({ inpaint: 'donor' });
    }
  });

  it('keeps alternate named recolour drafts bound to their swatch and the approved area', async () => {
    const source = paintBox(makeSolidRaster(64, 64, 240, 240, 240), 8, 8, 40, 48, 170, 120, 80);
    const subject = makeBoxMask(64, 64, 8, 8, 40, 48);
    const permission = makeBoxMask(64, 64, 12, 12, 36, 44);
    const boxAtlas = makeAtlas(64, 64, { subject }, { 1: subject });
    const atlas: PartAtlas = {
      ...boxAtlas,
      getMask(ref, grid, roi) {
        const mask = boxAtlas.getMask(ref, grid);
        return mask && roi ? projectWriteScope(mask, boxAtlas.workingSize, boxAtlas.nativeSize, roi) : mask;
      },
    };
    const goal = 'Paint the product satin navy.';
    const patch = { op: 'recolor-surface', params: { red: 150, green: 20, blue: 30, protectHardware: false } } as const;
    const program: LayerProgram = {
      programId: 'named-paint-alternates', sourceSha256: 'a'.repeat(64), steerEpoch: 0, queries: [], attempts: [],
      intent: [{ id: 'paint-product', layerId: 'paint', say: goal }],
      pre: [{ id: 'paint', kind: 'patch', where: { pick: 1 }, source: patch, detail: 'none' }],
      post: [], reframe: null,
    };
    const workerSource = vi.fn<RunSourceFn>((source, crop) => {
      if (!('op' in source) || source.op !== 'recolor-surface') throw new Error('Expected worker recolour.');
      const { red, green, blue, strength = 1 } = source.params as { red: number; green: number; blue: number; strength?: number };
      const data = crop.data.slice();
      for (let i = 0; i < data.length; i += 4) {
        data[i] = Math.round(data[i]! * (1 - strength) + red * strength);
        data[i + 1] = Math.round(data[i + 1]! * (1 - strength) + green * strength);
        data[i + 2] = Math.round(data[i + 2]! * (1 - strength) + blue * strength);
      }
      return { ...crop, data };
    });
    const variants = vi.fn<NonNullable<Parameters<typeof runLayerProgramFlow>[0]['onLocalVariants']>>();
    await runLayerProgramFlow({
      programId: program.programId, sourceSha256: program.sourceSha256, existingProgram: program,
      goal: 'Paint the product gold.', retainedRecolorGoals: new Map([['paint', goal]]),
      workingSource: source, scene: baseScene, atlas, pace: 'until-accepted', sharePreviews: false,
      imageServicesAllowed: false, steerEpoch: 0, isSteerEpochCurrent: () => true,
      signal: new AbortController().signal, groundQuery: okGroundQuery, runSource: workerSource,
      userPermissionMask: { alpha: permission, size: atlas.workingSize }, onLocalVariants: variants,
      competitionConfig: { maxCandidates: 2, planCandidatesByLayerId: {
        paint: [{ ...patch, params: { ...patch.params, strength: 0.5 } }],
      } },
      propose: async () => null,
      review: async () => { throw new Error('Preview sharing is disabled.'); },
    });

    expect(workerSource).toHaveBeenCalled();
    for (const [source] of workerSource.mock.calls) {
      expect(source).toMatchObject({ op: 'recolor-surface', params: { red: 32, green: 48, blue: 86 } });
    }
    expect(variants).toHaveBeenCalledOnce();
    const [winner, [alternate]] = variants.mock.calls[0]!;
    expect(alternate!.execution.outputDigest).not.toBe(winner.outputDigest);
    expect(alternate!.execution.retainedPatches[0]?.nativeReplay).toBeUndefined();
    const steps = buildLayerProgramOperationRaster(alternate!.execution).programSteps!;
    const kept = renderLayerProgramPublication(source, steps, permission).after;
    expect(kept.data).toEqual(alternate!.execution.raster.data);
    const outsideDelta = source.data.reduce((sum, byte, index) =>
      permission[Math.floor(index / 4)] ? sum : sum + Math.abs(kept.data[index]! - byte), 0);
    expect(outsideDelta).toBe(0);
  });

  it('runs exact-match openProgram at 0 Plan calls and falls back cleanly to Plan when a measured check fails', async () => {
    const cleanSource = paintBox(makeSolidRaster(64, 64, 240, 240, 240), 46, 46, 60, 60, 200, 40, 40);
    const atlas = makeAtlas(64, 64, { badge: makeBoxMask(64, 64, 46, 46, 60, 60) }, { 2: makeBoxMask(64, 64, 46, 46, 60, 60) });
    const openProgram = {
      programId: 'lp-open-exact',
      sourceSha256: 'f'.repeat(64),
      intent: [{ id: 'i-1', say: 'Remove badge.', layerId: 'l-badge' }],
      queries: [],
      pre: [{ id: 'l-badge', kind: 'patch' as const, where: { pick: 2 }, source: { fill: 'match-ring' as const }, detail: 'none' as const }],
      reframe: null,
      post: [],
      attempts: [],
      steerEpoch: 0,
    };

    // 1. Passing openProgram finishes at 0 model calls and invokes onOpenProgramSucceeded.
    const onSucceeded = vi.fn();
    const onFallback1 = vi.fn();
    const propose1 = vi.fn(async () => {
      throw new Error('Plan should not be called when exact openProgram passes checks.');
    });
    const ok = await runLayerProgramFlow({
      programId: 'prog-open-ok',
      sourceSha256: 'f'.repeat(64),
      workingSource: cleanSource,
      scene: baseScene,
      atlas,
      pace: 'until-accepted',
      sharePreviews: true,
      imageServicesAllowed: false,
      openProgram,
      onOpenProgramSucceeded: onSucceeded,
      onOpenProgramFallback: onFallback1,
      steerEpoch: 0,
      isSteerEpochCurrent: () => true,
      signal: new AbortController().signal,
      resolveMatte,
      runSource,
      groundQuery: okGroundQuery,
      review: async () => ({ state: 'clean', doubts: [] }),
      propose: propose1,
    });
    expect(ok.status).toBe('completed');
    expect(propose1).not.toHaveBeenCalled();
    expect(onSucceeded).toHaveBeenCalledOnce();
    expect(onFallback1).not.toHaveBeenCalled();

    // 2. Failing measured check (solid source where fill=match-ring makes 0 pixel change) falls back to Plan and records failure!
    const flatSource = makeSolidRaster(64, 64, 240, 240, 240);
    const onFallback2 = vi.fn();
    const propose2 = vi.fn(async ctx => {
      expect(ctx.mode).toBe('plan');
      return {
        kind: 'layer-program-plan' as const,
        intent: [{ id: 'i-1', say: 'Darken badge area.', layerId: 'l-adj' }],
        queries: [],
        pre: [{ id: 'l-adj', kind: 'adjust' as const, where: { pick: 2 }, node: { type: 'exposure' as const, params: { exposure: -0.6 }, opacity: 1 } }],
        reframe: null,
        post: [],
        summary: 'Fallback plan after memory check failed.',
      };
    });
    const fellBack = await runLayerProgramFlow({
      programId: 'prog-open-fallback',
      sourceSha256: 'f'.repeat(64),
      workingSource: flatSource,
      scene: baseScene,
      atlas,
      pace: 'until-accepted',
      sharePreviews: true,
      imageServicesAllowed: false,
      openProgram,
      onOpenProgramFallback: onFallback2,
      steerEpoch: 0,
      isSteerEpochCurrent: () => true,
      signal: new AbortController().signal,
      resolveMatte,
      runSource,
      groundQuery: okGroundQuery,
      review: async () => ({ state: 'clean', doubts: [] }),
      propose: propose2,
    });
    expect(fellBack.status).toBe('completed');
    expect(onFallback2).toHaveBeenCalledOnce();
    expect(propose2).toHaveBeenCalledOnce();
  });

  it('keeps competition active on an openProgram memory candidate without retiring it after a clean review', async () => {
    // Periodic striped raster with a red mark in the post layer so match-ring and donor produce distinct outputs.
    const width = 96;
    const height = 80;
    const data = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y += 1) {
      const v = (y % 8) < 4 ? 190 : 90;
      for (let x = 0; x < width; x += 1) {
        const o = (y * width + x) * 4;
        data[o] = v;
        data[o + 1] = v;
        data[o + 2] = v;
        data[o + 3] = 255;
      }
    }
    const marked = paintBox({ width, height, data }, 40, 32, 50, 42, 220, 26, 28);
    const atlas = makeAtlas(width, height, { badge: makeBoxMask(width, height, 40, 32, 50, 42) }, { 2: makeBoxMask(width, height, 40, 32, 50, 42) });
    const rankSpy = vi.fn(async ({ candidates }: CandidateRankInput) => {
      const winner = candidates.find(candidate => candidate.sourceKind === 'inpaint:donor')!.label;
      return { winner, ranking: [winner, winner === 'A' ? 'B' as const : 'A' as const],
        reason: 'Donor keeps stripes intact.', defectBox: { left: 3750, top: 3500, right: 5833, bottom: 6000 } };
    });
    const onFallback = vi.fn();
    const onSucceeded = vi.fn();
    const openProgram: LayerProgram = {
      programId: 'prog-open-post-compete',
      sourceSha256: '1'.repeat(64),
      steerEpoch: 0,
      intent: [{ id: 'i-post', say: 'Remove the red mark on the stripes.', layerId: 'l-post-mark' }],
      queries: [],
      pre: [],
      reframe: null,
      post: [{ id: 'l-post-mark', kind: 'patch', where: { pick: 2 }, source: { fill: 'match-ring' }, detail: 'none' }],
      attempts: [],
    };
    const outcome = await runLayerProgramFlow({
      programId: 'prog-open-post-compete',
      sourceSha256: '1'.repeat(64),
      workingSource: marked,
      scene: { ...baseScene, working: { width, height }, native: { width, height }, inpaintDonorAvailable: true },
      atlas,
      pace: 'until-accepted',
      sharePreviews: true,
      imageServicesAllowed: false,
      openProgram,
      onOpenProgramFallback: onFallback,
      onOpenProgramSucceeded: onSucceeded,
      rankLayerCandidates: rankSpy,
      steerEpoch: 0,
      isSteerEpochCurrent: () => true,
      signal: new AbortController().signal,
      resolveMatte,
      runSource,
      groundQuery: okGroundQuery,
      review: async () => ({ state: 'clean', doubts: [] }),
      propose: async () => { throw new Error('Should not call planner for openProgram.'); },
    });
    expect(outcome.status).toBe('completed');
    if (outcome.status !== 'completed') return;
    // Competition ran on the post layer EVEN THOUGH openProgram was active; removal draft signals chose the
    // stripe-continuing donor at $0 without a pairwise ranking call.
    expect(rankSpy).not.toHaveBeenCalled();
    expect(outcome.program.post[0]?.kind === 'patch' && outcome.program.post[0].source).toEqual({ inpaint: 'donor' });
    expect(outcome.verdict).toEqual({ state: 'clean', doubts: [] });
    expect(onFallback).not.toHaveBeenCalled();
    expect(onSucceeded).toHaveBeenCalledOnce();
  });

  it('escalates past a skipped mark-stroke touch-up on soft seams without re-reviewing cached identical pixels', async () => {
    const source = paintBox(makeSolidRaster(64, 64, 240, 240, 240), 40, 40, 56, 56, 200, 40, 40);
    const atlas = makeAtlas(64, 64, { badge: makeBoxMask(64, 64, 40, 40, 56, 56) }, { 2: makeBoxMask(64, 64, 40, 40, 56, 56) });
    const existingProgram: LayerProgram = {
      programId: 'prog-touchup-skip',
      sourceSha256: 'a'.repeat(64),
      steerEpoch: 0,
      intent: [{ id: 'i-1', say: 'Remove badge.', layerId: 'l-badge' }],
      queries: [],
      pre: [{ id: 'l-badge', kind: 'patch', where: { pick: 2 }, source: { fill: 'match-ring' }, detail: 'none' }],
      reframe: null,
      post: [],
      attempts: [],
    };
    const softSeamDoubt: Doubt = {
      layerId: 'l-badge',
      primitive: 'seam',
      about: 'what',
      box: { left: 6000, top: 6000, right: 8800, bottom: 8800 },
      from: 'review',
      gating: true,
      note: 'Soft ghost seam remains along the edge.',
    };
    const reviewSpy = vi.fn(async () => ({ state: 'clean' as const, doubts: [] }));
    const outcome = await runLayerProgramFlow({
      programId: 'prog-touchup-skip',
      sourceSha256: 'a'.repeat(64),
      workingSource: source,
      scene: { ...baseScene, inpaintDonorAvailable: true },
      atlas,
      pace: 'until-accepted',
      sharePreviews: true,
      imageServicesAllowed: false,
      existingProgram,
      forcedRepairDoubt: softSeamDoubt,
      steerEpoch: 1,
      isSteerEpochCurrent: () => true,
      signal: new AbortController().signal,
      resolveMatte,
      runSource,
      // Simulate mark-stroke returning 'missing' on a soft seam.
      groundQuery: async entry => ({
        kind: 'missing',
        id: entry.id,
        query: entry.query,
        noun: entry.id,
        reason: 'No high-contrast stroke on soft seam.',
      }),
      review: reviewSpy,
      propose: async () => ({ kind: 'layer-program-cannot-meet', layerId: 'l-badge', reason: 'stop', deliverBestDraft: true, summary: 'stop' }),
    });
    expect(outcome.status).toBe('completed');
    if (outcome.status !== 'completed') return;
    // Touch-up rung was marked refused without wasting a review on unchanged pixels, and repair escalated to donor inpaint!
    expect(outcome.program.attempts.some(a => a.rung === 'host:touch-up-over' && a.outcome === 'refused')).toBe(true);
    expect(outcome.program.pre[0]?.kind === 'patch' && outcome.program.pre[0].source).toEqual({ inpaint: 'donor' });
    expect(reviewSpy).toHaveBeenCalledTimes(1);
  });

  it('calls onStartingProgramFailed and falls back to fresh Plan when a near-match diff fails admission', async () => {
    const source = paintBox(makeSolidRaster(64, 64, 240, 240, 240), 40, 40, 56, 56, 200, 40, 40);
    const atlas = makeAtlas(64, 64, { badge: makeBoxMask(64, 64, 40, 40, 56, 56) }, { 2: makeBoxMask(64, 64, 40, 40, 56, 56) });
    const startingProgram: LayerProgram = {
      programId: 'prog-near-start',
      sourceSha256: 'a'.repeat(64),
      steerEpoch: 0,
      intent: [{ id: 'i-s', say: 'Remove old badge.', layerId: 'remembered-layer-1' }],
      queries: [],
      pre: [{ id: 'remembered-layer-1', kind: 'patch', where: { pick: 2 }, source: { fill: 'match-ring' }, detail: 'none' }],
      reframe: null,
      post: [],
      attempts: [],
    };
    const onStartingFailed = vi.fn();
    const proposeSpy = vi.fn(async ctx => {
      if (ctx.startingProgram) {
        // Invalid diff with empty intent -> rejected by generalImageLayerProgramReplyAllowed!
        return {
          kind: 'layer-program-diff' as const,
          intent: [],
          queries: [],
          removeLayerIds: [],
          upsertPre: [],
          reframe: null,
          keepReframe: true,
          upsertPost: [],
          summary: 'Empty intent diff.',
        };
      }
      return {
        kind: 'layer-program-plan' as const,
        intent: [{ id: 'i-fresh', say: 'Remove the badge cleanly.', layerId: 'l-fresh' }],
        queries: [],
        pre: [{ id: 'l-fresh', kind: 'patch' as const, where: { pick: 2 }, source: { fill: 'match-ring' as const }, detail: 'none' as const }],
        reframe: null,
        post: [],
        summary: 'Fresh plan.',
      };
    });
    const outcome = await runLayerProgramFlow({
      programId: 'prog-near-fallback',
      sourceSha256: 'a'.repeat(64),
      workingSource: source,
      scene: baseScene,
      atlas,
      pace: 'until-accepted',
      sharePreviews: true,
      imageServicesAllowed: false,
      startingProgram,
      onStartingProgramFailed: onStartingFailed,
      steerEpoch: 0,
      isSteerEpochCurrent: () => true,
      signal: new AbortController().signal,
      resolveMatte,
      runSource,
      groundQuery: okGroundQuery,
      review: async () => ({ state: 'clean', doubts: [] }),
      propose: proposeSpy,
    });
    expect(outcome.status).toBe('completed');
    expect(onStartingFailed).toHaveBeenCalledTimes(1);
    expect(proposeSpy).toHaveBeenCalledTimes(2);
    expect(outcome.status === 'completed' && outcome.program.pre[0]?.id).toBe('l-fresh');
  });

  it('verifies post-reframe adjustments on the reframed grid without false outside-matte violations after upscale', async () => {
    const striped = makeSolidRaster(64, 64, 245, 245, 245);
    for (let y = 10; y < 54; y += 1) {
      for (let x = 10; x < 54; x += 1) {
        const o = (y * 64 + x) * 4;
        const v = (x + y) % 2 === 0 ? 50 : 200;
        striped.data[o] = v;
        striped.data[o + 1] = v;
        striped.data[o + 2] = v;
      }
    }
    const subjectMask = new Uint8Array(64 * 64);
    for (let y = 10; y < 54; y += 1) {
      for (let x = 10; x < 54; x += 1) {
        subjectMask[y * 64 + x] = 255;
      }
    }
    const backdropMask = Uint8Array.from(subjectMask, v => (v > 0 ? 0 : 255));
    const atlas = makeAtlas(
      64,
      64,
      { product: subjectMask, backdrop: backdropMask },
      { 1: subjectMask, 2: backdropMask },
    );
    const propose = vi.fn(async ctx => {
      expect(ctx.mode).toBe('plan');
      return {
        kind: 'layer-program-plan' as const,
        intent: [
          { id: 'i-1', say: 'Upscale to 160x160.', layerId: 'reframe' },
          { id: 'i-2', say: 'Sharpen subject details after upscale.', layerId: 'sharpen-details' },
        ],
        queries: [],
        pre: [],
        reframe: { kind: 'upscale' as const, scale: 2.5, width: 160, height: 160 },
        post: [{
          id: 'sharpen-details',
          kind: 'adjust' as const,
          where: { pick: 1 },
          protect: { pick: 2 },
          node: { type: 'unsharp-mask' as const, params: { stdDev: 0.8, scale: 0.7, threshold: 0.01 }, opacity: 1 },
        }],
        summary: 'Upscale and sharpen subject.',
      };
    });
    const outcome = await runLayerProgramFlow({
      programId: 'prog-upscale-post-flow',
      sourceSha256: 'c'.repeat(64),
      workingSource: striped,
      scene: { ...baseScene, upscale: true },
      atlas,
      pace: 'until-accepted',
      sharePreviews: true,
      imageServicesAllowed: false,
      steerEpoch: 0,
      isSteerEpochCurrent: () => true,
      signal: new AbortController().signal,
      resolveMatte,
      runSource,
      groundQuery: okGroundQuery,
      review: async () => ({ state: 'clean', doubts: [] }),
      propose,
    });
    expect(outcome.status).toBe('completed');
    if (outcome.status === 'completed') {
      expect(outcome.verdict.state).toBe('clean');
      expect(outcome.verdict.doubts).toEqual([]);
      expect(outcome.execution.raster.width).toBe(160);
      expect(outcome.execution.raster.height).toBe(160);
      expect(outcome.modelCalls).toBe(1);
    }
    expect(propose).toHaveBeenCalledOnce();
  });

  it('tries the competition runner-up at $0 on a gating doubt, skips a flat one over texture, and attaches reframe crops on upscale', async () => {
    const width = 96;
    const height = 80;
    const data = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y += 1) {
      const v = (y % 8) < 4 ? 190 : 90;
      for (let x = 0; x < width; x += 1) {
        const o = (y * width + x) * 4;
        data[o] = v;
        data[o + 1] = v;
        data[o + 2] = v;
        data[o + 3] = 255;
      }
    }
    const marked = paintBox({ width, height, data }, 40, 32, 50, 42, 220, 26, 28);
    const atlas = makeAtlas(width, height, { badge: makeBoxMask(width, height, 40, 32, 50, 42) }, { 2: makeBoxMask(width, height, 40, 32, 50, 42) });
    const rankSpy = vi.fn(async ({ candidates }: CandidateRankInput) => {
      const winner = candidates.find(candidate => candidate.sourceKind === 'fill:match-ring')!.label;
      return { winner, ranking: [winner, winner === 'A' ? 'B' as const : 'A' as const],
        reason: 'Prefer the flat fill.', defectBox: null };
    });
    const proposeSpy = vi.fn(async () => ({
      kind: 'layer-program-plan' as const,
      intent: [{ id: 'i-mark', say: 'Remove the red mark cleanly.', layerId: 'l-mark' }],
      queries: [],
      pre: [{ id: 'l-mark', kind: 'patch' as const, where: { pick: 2 }, source: { fill: 'match-ring' as const }, detail: 'none' as const }],
      reframe: null,
      post: [],
      summary: 'Remove red mark.',
    }));
    let reviewCall = 0;
    const outcome = await runLayerProgramFlow({
      programId: 'prog-comp-alt-repair',
      sourceSha256: '2'.repeat(64),
      workingSource: marked,
      scene: { ...baseScene, working: { width, height }, native: { width, height }, inpaintDonorAvailable: true },
      atlas,
      pace: 'until-accepted',
      sharePreviews: true,
      imageServicesAllowed: false,
      rankLayerCandidates: rankSpy,
      steerEpoch: 0,
      isSteerEpochCurrent: () => true,
      signal: new AbortController().signal,
      resolveMatte,
      runSource,
      groundQuery: okGroundQuery,
      review: async () => {
        reviewCall += 1;
        if (reviewCall === 1) {
          return {
            state: 'look',
            doubts: [{
              layerId: 'l-mark',
              primitive: 'surface',
              about: 'what',
              box: null,
              from: 'review',
              gating: true,
              note: 'Flat fill interrupts the striped texture.',
            }],
          };
        }
        return { state: 'clean', doubts: [] };
      },
      propose: proposeSpy,
    });
    // Removal draft signals pick the stripe-continuing donor at $0; the ranker preferring the flat fill is not asked.
    expect(rankSpy).not.toHaveBeenCalled();
    // The only runner-up is a flat match-ring fill over a striped surround: the ladder skips it before rendering it
    // (surround texture gate, live w14-mug) instead of rendering it and refusing it as flatter than the donor draft.
    const alternative = outcome.program?.attempts.find(att => att.rung.startsWith('host:competition-alternative:'));
    expect(alternative).toBeUndefined();
    expect(outcome.program?.pre[0]?.kind === 'patch' && outcome.program.pre[0].source).toEqual({ inpaint: 'donor' });

    // Verify upscale + post sharpen passes reframe cross-grid native crops to the reviewer.
    let observedCropIds: string[] = [];
    const upAtlas = makeAtlas(64, 64, { product: makeBoxMask(64, 64, 10, 10, 54, 54) }, { 1: makeBoxMask(64, 64, 10, 10, 54, 54) });
    const striped64 = paintBox(makeSolidRaster(64, 64, 245, 245, 245), 10, 10, 54, 54, 60, 100, 160);
    await runLayerProgramFlow({
      programId: 'prog-upscale-crops',
      sourceSha256: '3'.repeat(64),
      workingSource: striped64,
      scene: { ...baseScene, upscale: true },
      atlas: upAtlas,
      pace: 'until-accepted',
      sharePreviews: true,
      imageServicesAllowed: false,
      steerEpoch: 0,
      isSteerEpochCurrent: () => true,
      signal: new AbortController().signal,
      resolveMatte,
      runSource,
      groundQuery: okGroundQuery,
      review: async (_overview, crops) => {
        observedCropIds = crops.map(c => c.id);
        return { state: 'clean', doubts: [] };
      },
      propose: async () => ({
        kind: 'layer-program-plan' as const,
        intent: [{ id: 'i-up', say: 'Upscale to 160x160.', layerId: 'reframe' }],
        queries: [],
        pre: [],
        reframe: { kind: 'upscale' as const, scale: 2.5, width: 160, height: 160 },
        post: [],
        summary: 'Upscale photo.',
      }),
    });
    expect(observedCropIds.some(id => id.startsWith('reframe-'))).toBe(true);
  });
});

it('scopes a follow-up to the new layer without retargeting the earlier door', async () => {
  const size = { width: 64, height: 64 };
  const source = makeSolidRaster(64, 64, 105, 105, 105);
  const left = makeBoxMask(64, 64, 5, 20, 19, 40);
  const right = makeBoxMask(64, 64, 42, 20, 56, 40);
  const boxes = [{ left: 781, right: 2969, top: 3125, bottom: 6250 }, { left: 6562, right: 8750, top: 3125, bottom: 6250 }];
  const parts = ['left', 'right'].map((id, i) => ({ id, pick: i + 1, kind: 'product-subpart' as const, label: 'Door',
    box: boxes[i]!, reliable: true, coverage: 0.08, dominantRgb: [105, 105, 105] as const }));
  const atlas: PartAtlas = {
    ...makeAtlas(64, 64, { left, right }, { 1: left, 2: right }),
    getPartMeta: ref => parts.find(part => 'pick' in ref ? part.pick === ref.pick : part.id === ref.part) ?? null,
    listPartMeta: () => parts,
  };
  const existingProgram: LayerProgram = {
    programId: 'steer-grounding', sourceSha256: 'a'.repeat(64), steerEpoch: 0, queries: [],
    intent: [{ id: 'i-left', say: 'Paint the door blue.', layerId: 'left-edit' }],
    pre: [{ id: 'left-edit', kind: 'patch', where: { pick: 1 }, source: { fill: [20, 50, 180] }, detail: 'none' }],
    reframe: null, post: [], attempts: [],
  };
  const outcome = await runLayerProgramFlow({
    programId: existingProgram.programId, sourceSha256: existingProgram.sourceSha256,
    existingProgram, workingSource: source, scene: { ...baseScene, native: size, working: size, parts }, atlas,
    goal: 'Paint the leftmost door blue.', steerDirection: 'Also paint the rightmost door red.',
    pace: 'until-complete', sharePreviews: false, imageServicesAllowed: false, steerEpoch: 1,
    isSteerEpochCurrent: () => true, signal: new AbortController().signal, groundQuery: okGroundQuery,
    runSource, review: async () => ({ state: 'clean', doubts: [] }),
    propose: async () => ({
      kind: 'layer-program-diff', queries: [], removeLayerIds: [], keepReframe: true, reframe: null, upsertPost: [],
      upsertPre: [{ id: 'right-edit', kind: 'patch', where: { pick: 1 }, source: { fill: [190, 20, 30] }, detail: 'none' }],
      intent: [{ id: 'i-right', say: 'Paint the door red.', layerId: 'right-edit' }], summary: 'Paint another door red.',
    }),
  });
  expect(outcome.status).toBe('completed');
  if (outcome.status !== 'completed') throw new Error('Expected both grounded edits.');
  const result = outcome.execution.raster.data;
  expect(result[(30 * 64 + 10) * 4]).toBe(20);
  expect(result[(30 * 64 + 50) * 4]).toBe(190);
});

it.each(['Recolor the cabinet blue.', 'Remove the logo.', 'Replace the badge.', 'Brighten the photo.',
  'Frame the product.', 'Cut out the studio background.', 'Make the background white.'])(
  'does not dispatch a paid first proposal for %s', async goal => {
    const source = makeSolidRaster(64, 64, 135, 135, 135);
    const atlas = makeAtlas(64, 64, { badge: makeBoxMask(64, 64, 24, 24, 40, 40) }, {});
    const execute = vi.fn<RunSourceFn>((_operation, crop) => crop);
    const outcome = await runLayerProgramFlow({
      programId: 'local-first', sourceSha256: 'a'.repeat(64), goal, workingSource: source,
      scene: baseScene, atlas, pace: 'until-complete', sharePreviews: true, imageServicesAllowed: true, steerEpoch: 0,
      initialGenerativeAdmission: true,
      signal: new AbortController().signal, isSteerEpochCurrent: () => true, groundQuery: okGroundQuery,
      runSource: execute, review: async () => ({ state: 'clean', doubts: [] }),
      propose: async context => {
        expect(context.refusedRungs).toContain('source:generative');
        return { kind: 'layer-program-plan', queries: [], reframe: null, post: [], summary: goal,
          intent: [{ id: 'finish', say: goal, layerId: 'patch' }],
          pre: [{ id: 'patch', kind: 'patch', where: { part: 'badge' }, detail: 'none', source: { generative: { prompt: goal, refs: [] } } }] };
      },
    });
    expect(outcome).toMatchObject({ status: 'cannot-meet', modelCalls: 1, repairSteps: 0, program: null });
    expect(execute).not.toHaveBeenCalled();
  },
);

describe('measured paid removal before review', () => {
  it.each(['clean local', 'rescue', 'competed rescue', 'clean runner-up', 'review split', 'paid disabled', 'invented detail', 'redrawn plaque', 'paint out', 'hide', 'query fence', 'no person proof', 'person overlap', 'allowance exhausted', 'no comparison allowance', 'stop on arrival', 'needs clean source'] as const)(
    'keeps a local draft available while evaluating %s', async mode => {
      const competed = mode === 'competed rescue' || mode === 'clean runner-up';
      const size = { width: 64, height: 64 };
      const clean = makeSolidRaster(size.width, size.height, 135, 135, 135);
      const marked = paintBox(clean, 23, 23, 43, 43, 18, 28, 28);
      const fringe = paintBox(marked, 22, 30, 23, 31, 77, 82, 82);
      const withHardware = paintBox(fringe, 43, 29, 45, 33, 18, 28, 28);
      const original = mode === 'redrawn plaque' ? paintBox(withHardware, 43, 34, 47, 40, 32, 32, 32) : withHardware;
      const core = makeBoxMask(64, 64, 23, 23, 43, 43);
      const permission = makeBoxMask(64, 64, 19, 19, 47, 47);
      const detector = core.slice();
      if (mode !== 'clean local') detector[27 * 64 + 28] = 0;
      const hardScope = makeBoxMask(64, 64, mode === 'query fence' ? 23 : 22, 19, 47, 47);
      const hardware = makeBoxMask(64, 64, 43, 29, 45, 33);
      const atlas: PartAtlas = {
        ...makeAtlas(64, 64, { badge: detector, hardware }, {}),
        getMask: (ref, _grid, roi) => {
          const alpha = 'part' in ref && ref.part === 'hardware' ? hardware : detector;
          return roi ? projectWriteScope(alpha, size, size, roi) : alpha;
        },
        listEdgeProtectedParts: () => ['hardware'],
        // The query's box is a hint (where to look) in every mode but 'query fence', where it is a containment fence (stay
        // inside this part): a paid removal zone may cross the hint, never the fence (paidZoneWriteScope).
        getWriteScope: () => withContainmentFence((_grid, roi, output) => projectWriteScope(hardScope, size, output ?? size, roi),
          mode === 'query fence' ? (_grid, roi, output) => projectWriteScope(hardScope, size, output ?? size, roi) : null),
        getMarkCore: (_ref, _grid, roi) => roi ? projectWriteScope(detector, size, size, roi) : detector,
      };
      const source = competed ? { inpaint: 'donor' } as const
        : { op: 'remove-mark', params: { left: 0, top: 0, right: 10_000, bottom: 10_000 } } as const;
      const layer = { id: 'remove', kind: 'patch', where: { part: 'badge' }, source, detail: 'none' } as const;
      const events: string[] = [];
      const drafts: Raster[] = [];
      let firstExecution: import('@/lib/automation/generalImage/layerProgramRunner').LayerProgramExecutionResult | undefined;
      const partialCenterValues: number[] = [];
      const doubt: Doubt = { layerId: 'remove', primitive: 'surface', about: 'intent', box: null,
        from: 'review', gating: false, repairable: true, note: 'A visible trace of ink remains.' };
      const centerOffset = (30 * size.width + 30) * 4;
      const current = (raster: Raster) => raster.data[centerOffset];
      const paidPatchCache = createPaidPatchCache();
      const renderCache = createLayerRenderCache();
      const cacheWrites = vi.fn(renderCache.set);
      const epoch = new AbortController();
      let peopleChecked = false;
      const preSpend = vi.fn(() => mode !== 'needs clean source');
      const flowInput: Parameters<typeof runLayerProgramFlow>[0] = {
        programId: 'late-removal', sourceSha256: 'a'.repeat(64), goal: mode === 'paint out' ? 'Paint out the red sticker on the door.' : mode === 'hide' ? 'Hide the watermark' : 'Remove the printed mark.',
        workingSource: original, scene: { ...baseScene, markRemoval: true, parts: [...baseScene.parts,
          { id: 'hardware', label: 'Hardware', kind: 'hardware', reliable: true, box: { left: 6718, top: 4531, right: 7031, bottom: 5156 } },
          ...(mode === 'redrawn plaque' ? [{ id: 'nameplate', label: 'Nameplate', kind: 'label' as const, reliable: true,
            box: { left: 6719, top: 5312, right: 7343, bottom: 6250 } }] : []),
        ] }, atlas, pace: 'until-complete',
        sharePreviews: true, imageServicesAllowed: mode !== 'paid disabled', steerEpoch: 0,
        writePermissionMask: { alpha: permission, size },
        signal: epoch.signal, isSteerEpochCurrent: () => true, groundQuery: okGroundQuery, paidPatchCache, cache: { get: renderCache.get, set: cacheWrites },
        checkPaidPatchPeople: async () => {
          peopleChecked = true;
          return mode !== 'no person proof';
        },
        resolvePersonMask: () => peopleChecked && mode === 'person overlap' ? makeBoxMask(64, 64, 26, 26, 27, 27) : null,
        hasImageServiceCapacity: () => mode !== 'allowance exhausted',
        hasPaidComparisonCapacity: () => mode !== 'no comparison allowance',
        allowPaidRemoval: preSpend,
        competitionConfig: { enabledKinds: { removal: competed } },
        onDraftArrived: arrival => {
          const paid = arrival.program.pre.some(layer => layer.kind === 'patch' && 'generative' in layer.source);
          events.push(paid ? 'paid keepable' : 'keepable');
          drafts.push(arrival.execution.raster);
          firstExecution ??= arrival.execution;
          if (mode === 'stop on arrival') epoch.abort();
        },
        onPartialPreview: ({ pixels }) => { partialCenterValues.push(decodeGeneralImagePixels(pixels)![centerOffset]!); },
        runSource: (source, crop, alpha) => {
          const paid = 'generative' in source;
          events.push(paid ? 'paid candidate' : 'op' in source && source.op === 'remove-mark' ? 'local unmix' : 'local candidate');
          if (paid) {
            const at = (x: number, y: number) => alpha[(y - crop.roi.y) * crop.width + x - crop.roi.x];
            expect(at(28, 27)).toBe(255);
            expect(at(22, 30)).toBe(mode === 'query fence' ? 0 : 255);
            // Outside the box: the zone's halo crosses a hint, never a containment fence; the permission (x < 19) and the
            // protected hardware hold either way.
            expect(at(19, 30)).toBe(mode === 'query fence' ? 0 : 255);
            expect(at(18, 30)).toBe(0);
            expect(at(43, 30)).toBe(0);
            if (mode === 'query fence') {
              for (let y = 0; y < crop.height; y++) for (let x = 0; x < crop.width; x++) {
                if (alpha[y * crop.width + x]) expect(hardScope[(y + crop.roi.y) * 64 + x + crop.roi.x], `(${x + crop.roi.x},${y + crop.roi.y}) leaves the fence`).toBe(255);
              }
            }
          }
          const data = crop.data.slice();
          for (let y = 0; y < crop.height; y++) for (let x = 0; x < crop.width; x++) {
            const px = x + crop.roi.x, py = y + crop.roi.y;
            if (mode === 'person overlap' && px === 26 && py === 26) continue;
            const plaque = mode === 'redrawn plaque' && px >= 43 && px < 47 && py >= 34 && py < 40;
            if (!core[py * 64 + px] && !(paid && (hardware[py * 64 + px] || plaque || px === 22 && py === 30))) continue;
            const invented = mode === 'invented detail' && px >= 26 && px < 38 && py >= 26 && py < 38;
            const locallyClean = mode === 'clean local' || mode === 'clean runner-up' && 'op' in source;
            const tone = paid ? (invented ? 12 : 135) : locallyClean ? 135 : 65;
            data.set([tone, tone, tone, 255], (y * crop.width + x) * 4);
          }
          return { ...crop, data };
        },
        propose: async context => {
          events.push(context.mode);
          if (context.mode === 'plan') {
            expect(context.refusedRungs).toContain('source:generative');
            return { kind: 'layer-program-plan', queries: [], reframe: null, post: [], pre: [layer],
              intent: [{ id: 'remove-intent', layerId: 'remove', say: 'Remove the printed mark.' }], summary: 'Remove the mark.' };
          }
          expect(context.refusedRungs).toContain('source:generative');
          return { kind: 'layer-program-cannot-meet', layerId: 'remove', reason: 'The remaining ink could not be removed.', deliverBestDraft: true, summary: 'Retain the draft.' };
        },
        review: async ({ after }) => {
          events.push('critic');
          return current(after) === 135 ? { state: 'clean', doubts: [] } : { state: 'look', doubts: [doubt] };
        },
        rankLayerCandidates: async ({ amplifiedDifference, candidates }) => {
          if (!amplifiedDifference) {
            if (mode !== 'clean runner-up') return null;
            events.push('local rank');
            const winner = candidates.find(candidate => candidate.sourceKind === 'inpaint:donor')!.label;
            return { winner, ranking: [winner, winner === 'A' ? 'B' : 'A'], reason: 'Prefer the baseline.', defectBox: null };
          }
          const round = events.filter(event => event === 'rank').length;
          events.push('rank');
          const winner = round === 0 || mode === 'review split' ? 'B' : 'A';
          return { winner, ranking: winner === 'B' ? ['B', 'A'] : ['A', 'B'], reason: 'The surface has a continuous finish.', defectBox: null };
        },
      };
      const outcome = await runLayerProgramFlow(flowInput);
      // Selection is at $0 (no visual rank): a paid draft that redraws a nameplate is rejected on its landmark, and the
      // review-split rank disagreement no longer exists, so the cleaner paid draft wins there.
      const wins = mode === 'rescue' || mode === 'review split' || mode === 'query fence' || mode === 'paint out' || mode === 'hide' || mode === 'competed rescue';
      const triesPaid = wins || mode === 'redrawn plaque' || mode === 'invented detail';
      expect(events.filter(event => event === 'paid candidate'), JSON.stringify({
        events, status: outcome.status, reason: 'reason' in outcome ? outcome.reason : null,
        attempts: outcome.program?.attempts,
      })).toHaveLength(Number(triesPaid));
      if (mode === 'needs clean source') {
        expect(preSpend).toHaveBeenCalledOnce();
        expect(outcome.program?.attempts.some(attempt => attempt.sourceKind === 'source:generative')).toBe(false);
        expect(outcome).toHaveProperty('execution.outputDigest', firstExecution?.outputDigest);
        expect(events).toEqual(['plan', 'local unmix', 'keepable']);
        console.info('Paid removal feasibility reached=1 classP=0 classE=0 classH=1 dispatches=0');
      }
      // Paid-vs-local selection is decided at $0 on truth-free signals: no visual rank call (rankCalls 0).
      expect(events.filter(event => event === 'rank')).toHaveLength(0);
      if (triesPaid) {
        expect(events.indexOf('paid candidate')).toBeGreaterThan(events.indexOf('keepable'));
        expect(events.indexOf('paid candidate')).toBeLessThan(events.indexOf('critic'));
      }
      if (mode === 'stop on arrival') {
        expect(outcome.status).toBe('aborted');
        expect(events).toEqual(['plan', 'local unmix', 'keepable']);
        return;
      }
      if (competed) expect(events.indexOf('local unmix')).toBeGreaterThanOrEqual(0);
      if (mode === 'competed rescue') expect(events.indexOf('local unmix')).toBeLessThan(events.indexOf('paid candidate'));
      if (mode === 'clean runner-up') {
        // The donor draft keeps the mark (residue), so removal draft signals keep the clean draft at $0 and the
        // ranker's preference for the donor is never asked.
        expect(events).not.toContain('local rank');
        expect(drafts.map(current)).toEqual([135]);
      }
      if (mode === 'person overlap') {
        expect(peopleChecked).toBe(true);
        expect(drafts).toHaveLength(1);
        expect(drafts[0]!.data[(26 * 64 + 26) * 4]).toBe(original.data[(26 * 64 + 26) * 4]);
      }
      if (!('execution' in outcome) || !outcome.execution) throw new Error('Expected a keepable draft.');
      expect(current(outcome.execution.raster)).toBe(wins || mode === 'clean local' || mode === 'clean runner-up' ? 135 : 65);
      if (wins) expect(computeRasterMeanAbsError(outcome.execution.raster, clean)).toBeLessThan(computeRasterMeanAbsError(drafts[0]!, clean));
      if (mode === 'rescue') {
        // The local draft's step, then the same draft shown once while the paid call runs (paidWaitDraft); the paid
        // render's own steps stay hidden until it wins its comparison.
        expect(partialCenterValues).toEqual([65, 65]);
        expect(events.filter(event => event === 'repair')).toHaveLength(0);
        let previous: LayerProgram = {
          ...outcome.program!,
          intent: [...outcome.program!.intent, { id: 'tone', layerId: 'exposure', say: 'Lift exposure.' }],
          post: [{ id: 'exposure', kind: 'adjust' as const, where: { part: 'badge' },
            node: { type: 'exposure' as const, params: { exposure: 0.1 }, opacity: 1 } }],
        } satisfies LayerProgram;
        const reuse = vi.spyOn(paidPatchCache, 'run');
        const neverSend = vi.fn<RunSourceFn>(() => { throw new Error('A parametric steer cannot call the image service.'); });
        for (const steerEpoch of [1, 2]) {
          const steered = await runLayerProgramFlow({
            ...flowInput, existingProgram: previous, steerEpoch, steerDirection: 'Slightly brighter.',
            cache: createLayerRenderCache(), sharePreviews: false, imageServicesAllowed: false, runSource: neverSend,
          });
          expect(steered.status).toBe('completed');
          if (steered.status !== 'completed') throw new Error('Expected a checked steer.');
          expect(steered.modelCalls).toBe(0);
          expect(current(steered.execution.raster)).toBeGreaterThanOrEqual(135);
          previous = steered.program;
        }
        expect(reuse).toHaveBeenCalledTimes(2);
        expect(reuse.mock.calls.every(([, dispatch]) => dispatch === undefined)).toBe(true);
        expect(neverSend).not.toHaveBeenCalled();
        console.info('Paid removal and parametric steering reached=3 triggered=1 cacheHits=2 adversarialRejected=1');
      }
      if (mode === 'rescue' || mode === 'query fence') {
        const fringeAdmitted = mode === 'rescue';
        expect(outcome.execution.raster.data[(27 * 64 + 28) * 4]).toBe(135);
        expect(outcome.execution.raster.data[(30 * 64 + 22) * 4]).toBe(fringeAdmitted ? 135 : 77);
        const wouldWrite = outcome.execution.retainedPatches[0]!;
        const { roi, alpha } = wouldWrite;
        const preview = outcome.execution.raster.data;
        let outsidePreview = 0;
        for (let y = 0; y < size.height; y++) for (let x = 0; x < size.width; x++) {
          const i = y * size.width + x;
          if (original.data.subarray(i * 4, i * 4 + 4).every((value, c) => preview[i * 4 + c] === value)) continue;
          if (x < roi.x || x >= roi.x + roi.width || y < roi.y || y >= roi.y + roi.height
            || hardware[i] || !alpha[(y - roi.y) * roi.width + x - roi.x]) outsidePreview++;
        }
        expect(outsidePreview).toBe(0);
        const steps = buildLayerProgramOperationRaster(outcome.execution).programSteps ?? [];
        for (const [width, height] of [[128, 128], [129, 131], [4000, 4000]] as const) {
          const nativeData = new Uint8Array(width * height * 4);
          for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
            const from = (Math.floor(y * 64 / height) * 64 + Math.floor(x * 64 / width)) * 4;
            const to = (y * width + x) * 4;
            for (let channel = 0; channel < 4; channel++) nativeData[to + channel] = original.data[from + channel]!;
          }
          const kept = renderLayerProgramPublication({ width, height, data: nativeData }, steps).after;
          for (const [x, y] of [[28, 27], [22, 30]] as const) {
            const at = (Math.floor((y + 0.5) * height / 64) * width + Math.floor((x + 0.5) * width / 64)) * 4;
            expect(kept.data[at] !== nativeData[at]).toBe(x === 28 || fringeAdmitted);
          }
          let writes = 0, outside = 0;
          for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
            const at = (y * width + x) * 4;
            if (kept.data[at] === nativeData[at] && kept.data[at + 1] === nativeData[at + 1]
              && kept.data[at + 2] === nativeData[at + 2] && kept.data[at + 3] === nativeData[at + 3]) continue;
            writes++;
            const x0 = Math.floor(x * 64 / width), y0 = Math.floor(y * 64 / height);
            const x1 = Math.ceil((x + 1) * 64 / width), y1 = Math.ceil((y + 1) * 64 / height);
            for (let row = y0; row < y1; row++) for (let col = x0; col < x1; col++) {
              if (col < roi.x || row < roi.y || col >= roi.x + roi.width || row >= roi.y + roi.height
                || hardware[row * 64 + col] || !alpha[(row - roi.y) * roi.width + col - roi.x]) outside++;
            }
          }
          expect(writes).toBeGreaterThan(0);
          expect(outside).toBe(0);
        }
      }
      if (mode === 'redrawn plaque') expect(outcome.execution.raster.data[(36 * 64 + 44) * 4]).toBe(32);
      if (mode === 'invented detail') {
        expect(drafts.every(draft => current(draft) === 65)).toBe(true);
        expect(cacheWrites.mock.calls.some(([, hash]) => hash.includes('generative'))).toBe(false);
        expect(outcome.execution).toBe(firstExecution);
      }
    },
  );
});

it.each(['Paint out the red sticker on the door.', 'Hide the watermark', 'Cover up the promo badge', 'Wipe the painted lettering',
  'Make the cabinet navy blue', 'Add a natural shadow'])('blocks both initial paid sources for %s', async goal => {
  const workingSource = makeSolidRaster(64, 64, 108, 108, 108);
  const source = { generative: { prompt: goal, refs: [] } } as const;
  const pre = ['badge', 'subject'].map(id => ({ id, kind: 'patch' as const, where: { part: id }, source, detail: 'none' as const }));
  const runSource = vi.fn<RunSourceFn>((_, crop) => crop);
  await runLayerProgramFlow({
    programId: 'early-paid', sourceSha256: 'a'.repeat(64), workingSource, goal, runSource,
    scene: { ...baseScene, markRemoval: true },
    atlas: makeAtlas(64, 64, { badge: makeBoxMask(64, 64, 46, 46, 60, 60), subject: makeBoxMask(64, 64, 8, 8, 40, 48) }, {}),
    pace: 'until-complete', sharePreviews: true, imageServicesAllowed: true, steerEpoch: 0,
    signal: new AbortController().signal, isSteerEpochCurrent: () => true, groundQuery: okGroundQuery,
    review: async () => ({ state: 'clean', doubts: [] }),
    propose: async context => {
      expect(context.refusedRungs).toContain('source:generative');
      return { kind: 'layer-program-plan', pre, post: [], queries: [], reframe: null, summary: goal,
        intent: pre.map(layer => ({ id: layer.id + '-intent', layerId: layer.id, say: goal })) };
    },
  });
  expect(runSource).not.toHaveBeenCalled();
});

it('escalates only substrate recovery with clean-plate when a removal layer precedes an asset layer', async () => {
  const size = { width: 64, height: 64 };
  // Structured louver surround so the truth-free removal-floor trigger fires on local flat-fill collapse.
  const clean = makeSolidRaster(64, 64, 135, 135, 135);
  for (let y = 0; y < 64; y++) {
    const tone = y % 8 < 4 ? 175 : 55;
    for (let x = 0; x < 64; x++) clean.data.set([tone, tone, tone, 255], (y * 64 + x) * 4);
  }
  const original: Raster = { width: 64, height: 64, data: clean.data.slice() };
  const badge = makeBoxMask(64, 64, 24, 24, 40, 40);
  const panel = makeBoxMask(64, 64, 12, 12, 52, 52);
  for (let i = 0; i < badge.length; i++) if (badge[i]) original.data.set([220, 30, 30, 255], i * 4);
  const atlas: PartAtlas = {
    ...makeAtlas(64, 64, { badge, panel }, {}),
    getMarkCore: (_ref, _grid, roi) => (roi ? projectWriteScope(badge, size, size, roi) : badge),
  };
  const observedKinds: Array<string | undefined> = [];
  const assetRuns: number[] = [];
  const runSource: RunSourceFn = (source, crop, alpha) => {
    const data = crop.data.slice();
    if ('generative' in source) {
      observedKinds.push(source.generative.kind);
      for (let y = 0; y < crop.height; y++) for (let x = 0; x < crop.width; x++) {
        if (!alpha[y * crop.width + x]) continue;
        const py = crop.roi.y + y;
        const tone = py % 8 < 4 ? 175 : 55;
        data.set([tone, tone, tone, 255], (y * crop.width + x) * 4);
      }
      return { ...crop, data };
    }
    if ('asset' in source) {
      // Deterministic local logo paste strictly onto the current substrate inside a small center stamp.
      assetRuns.push(crop.data[((32 - crop.roi.y) * crop.width + (32 - crop.roi.x)) * 4]!);
      for (let y = 30; y < 34; y++) for (let x = 30; x < 34; x++) {
        const lx = x - crop.roi.x, ly = y - crop.roi.y;
        if (lx >= 0 && lx < crop.width && ly >= 0 && ly < crop.height && alpha[ly * crop.width + lx]) {
          data.set([25, 70, 175, 255], (ly * crop.width + lx) * 4);
        }
      }
      return { ...crop, data };
    }
    // Local removal smears the periodic louvers into flat gray (65) so evaluateRemovalFloorTrigger fires.
    for (let i = 0; i < alpha.length; i++) if (alpha[i]) data.set([65, 65, 65, 255], i * 4);
    return { ...crop, data };
  };
  const outcome = await runLayerProgramFlow({
    programId: 'mark-replace-clean-plate',
    sourceSha256: 'b'.repeat(64),
    workingSource: original,
    goal: 'Replace the old badge with the new brand logo.',
    scene: {
      ...baseScene,
      markRemoval: true,
      logoReference: true,
      parts: [
        ...baseScene.parts,
        { pick: 3, id: 'panel', kind: 'surface', label: 'Panel', box: { left: 1875, top: 1875, right: 8125, bottom: 8125 }, reliable: true },
      ],
    },
    atlas,
    pace: 'until-complete',
    sharePreviews: true,
    imageServicesAllowed: true,
    steerEpoch: 0,
    writePermissionMask: { alpha: panel, size },
    signal: new AbortController().signal,
    isSteerEpochCurrent: () => true,
    groundQuery: okGroundQuery,
    checkPaidPatchPeople: async () => true,
    runSource,
    rankLayerCandidates: async ({ candidates }) => ({
      winner: candidates.find(c => c.measuredScore === Math.max(...candidates.map(x => x.measuredScore)))!.label,
      ranking: candidates.map(c => c.label),
      reason: 'Clean substrate won.',
      defectBox: null,
    }),
    review: async () => ({ state: 'clean', doubts: [] }),
    propose: async () => ({
      kind: 'layer-program-plan',
      queries: [],
      reframe: null,
      post: [],
      pre: [
        { id: 'remove-old', kind: 'patch', where: { part: 'badge' }, source: { op: 'remove-mark', params: { left: 0, top: 0, right: 10_000, bottom: 10_000 } }, detail: 'none' },
        { id: 'insert-logo', kind: 'patch', where: { part: 'panel' }, source: { asset: 'replacement-logo', fit: 'contain' }, detail: 'none' },
      ],
      intent: [
        { id: 'remove-intent', layerId: 'remove-old', say: 'Clear the old badge.' },
        { id: 'insert-intent', layerId: 'insert-logo', say: 'Place the replacement logo.' },
      ],
      summary: 'Replace the old badge with the new logo.',
    }),
  });
  expect(outcome.status).toBe('completed');
  expect(observedKinds).toEqual(['clean-plate']);
  // First asset run saw local substrate (65); second saw recovered louver clean plate (175 at y=32).
  expect(assetRuns).toEqual([65, 175]);
  if (outcome.status === 'completed') {
    // Old-only region outside the new center stamp restored louvers (175 at y=26); new logo center stamp is intact blue (25, 70, 175).
    expect(outcome.execution.raster.data[(26 * 64 + 26) * 4]).toBe(175);
    expect(outcome.execution.raster.data[(32 * 64 + 32) * 4]).toBe(25);
  }
  console.info('LayerProgram mark-replace clean-plate reached=1 triggered=1 adversarialRejected=0');
});

it('retains a safe draft with an unresolved surgical finding and skips unscoped repair', async () => {
  const size = { width: 64, height: 48 };
  const roi = { x: 0, y: 0, ...size };
  const pixel = (x: number, y: number) => y * size.width + x;
  const truth = makeSolidRaster(size.width, size.height, 150, 150, 150);
  for (let y = 20; y <= 24; y++) for (let x = 6; x < 58; x++) truth.data.set([28, 30, 32, 255], pixel(x, y) * 4);
  const source: Raster = { ...size, data: truth.data.slice() };
  const draft: Raster = { ...size, data: truth.data.slice() };
  const mask = makeBoxMask(size.width, size.height, 2, 2, size.width - 4, size.height - 4);
  const markCore = new Uint8Array(size.width * size.height);
  for (let y = 14; y <= 30; y++) for (let x = 24; x <= 40; x++) {
    markCore[pixel(x, y)] = 255;
    source.data.set([210, 42, 34, 255], pixel(x, y) * 4);
  }
  // Plant an occluded broken rail crossing markCore that local surgical repair cannot copy from source.
  for (let y = 20; y <= 24; y++) for (let x = 18; x <= 46; x++) draft.data.set([150, 150, 150, 255], pixel(x, y) * 4);
  const atlas: PartAtlas = {
    ...makeAtlas(size.width, size.height, { mark: mask }, {}),
    getMarkCore: (_part, _grid, box = roi) => projectWriteScope(markCore, size, size, box),
  };
  const program: LayerProgram = {
    programId: 'occluded-rail-finding', sourceSha256: 'a'.repeat(64), steerEpoch: 0, queries: [], reframe: null, attempts: [],
    intent: [{ id: 'intent', layerId: 'mark', say: 'Remove the printed mark.' }],
    pre: [{ id: 'mark', kind: 'patch', where: { part: 'mark' }, source: { op: 'remove-mark', params: {} }, detail: 'none' }],
    post: [],
  };
  const propose = vi.fn(async () => null);
  const arrived = vi.fn();
  const outcome = await runLayerProgramFlow({
    programId: program.programId, sourceSha256: program.sourceSha256, existingProgram: program, goal: 'Remove the printed mark.',
    atlas, workingSource: source, scene: { ...baseScene, working: size, native: size, parts: [], markRemoval: true, generativeEditAvailable: undefined },
    sharePreviews: false, imageServicesAllowed: false,
    runSource: (_step, crop) => {
      const data = new Uint8Array(crop.width * crop.height * 4);
      for (let y = 0; y < crop.height; y++) {
        const srcRow = ((crop.roi.y + y) * size.width + crop.roi.x) * 4;
        data.set(draft.data.subarray(srcRow, srcRow + crop.width * 4), y * crop.width * 4);
      }
      return { ...crop, data };
    },
    groundQuery: okGroundQuery, propose,
    review: async () => ({ state: 'clean', doubts: [] }), pace: 'until-complete', steerEpoch: 0,
    isSteerEpochCurrent: () => true, signal: new AbortController().signal, onDraftArrived: arrived,
    deriveChecks: () => [], competitionConfig: { enabledKinds: { removal: false } },
  });
  expect(arrived).toHaveBeenCalledWith(expect.objectContaining({ measuredChecksPassed: true }));
  expect(outcome).toMatchObject({ status: 'cannot-meet', deliverBestDraft: true,
    verdict: { state: 'partial', doubts: expect.arrayContaining([expect.objectContaining({ note: COPY.unresolvedRemovalDefect })]) } });
  expect(propose).not.toHaveBeenCalled();
});

it('keeps the incumbent draft when a non-surgical removal fallback harms, and applies it strictly inside the collar when it improves', async () => {
  const size = { width: 64, height: 48 };
  const roi = { x: 0, y: 0, ...size };
  const pixel = (x: number, y: number) => y * size.width + x;
  const source = makeSolidRaster(size.width, size.height, 150, 150, 150);
  const draft = makeSolidRaster(size.width, size.height, 150, 150, 150);
  const mask = makeBoxMask(size.width, size.height, 2, 2, size.width - 4, size.height - 4);
  const markCore = new Uint8Array(size.width * size.height);
  for (let y = 14; y <= 26; y++) for (let x = 14; x <= 22; x++) {
    markCore[pixel(x, y)] = 255;
    source.data.set([210, 42, 34, 255], pixel(x, y) * 4);
  }
  // Protect a same-colour neighbour immediately touching the mark.
  for (let y = 14; y <= 26; y++) for (let x = 23; x <= 25; x++) {
    mask[pixel(x, y)] = 0;
    source.data.set([210, 42, 34, 255], pixel(x, y) * 4);
    draft.data.set([210, 42, 34, 255], pixel(x, y) * 4);
  }
  // Plant a 3-level tone step (below detectDamage noise floor) at [36..43, 16..23].
  for (let y = 16; y <= 23; y++) for (let x = 36; x <= 43; x++) {
    draft.data.set([153, 153, 153, 255], pixel(x, y) * 4);
  }
  const atlas: PartAtlas = {
    ...makeAtlas(size.width, size.height, { mark: mask }, {}),
    getMarkCore: (_part, _grid, box = roi) => projectWriteScope(markCore, size, size, box),
  };
  const program: LayerProgram = {
    programId: 'scoped-fallback-flow', sourceSha256: 'b'.repeat(64), steerEpoch: 0, queries: [], reframe: null, attempts: [],
    intent: [{ id: 'intent', layerId: 'mark', say: 'Remove the printed mark.' }],
    pre: [{ id: 'mark', kind: 'patch', where: { part: 'mark' }, source: { op: 'remove-mark', params: {} }, detail: 'none' }],
    post: [],
  };
  const reviewDoubt: Doubt = {
    layerId: 'mark', primitive: 'surface', about: 'what', from: 'review', gating: true,
    box: { left: 5312, top: 3125, right: 7032, bottom: 5209 }, note: 'Subtle residual tone step.',
  };

  // Case A: harmful donor and LaMa fallbacks -> both rejected, incumbent draft preserved byte-identical, Partial route handles leftover.
  const proposeHarm = vi.fn(async () => null);
  const harmFallbackKinds: string[] = [];
  const harmOutcome = await runLayerProgramFlow({
    programId: program.programId, sourceSha256: program.sourceSha256, existingProgram: program, goal: 'Remove the printed mark.',
    atlas, workingSource: source, scene: { ...baseScene, working: size, native: size, parts: [], inpaintDonorAvailable: true, markRemoval: true },
    sharePreviews: true, imageServicesAllowed: false, writePermissionMask: { alpha: mask, size },
    runSource: (step, crop, alpha) => {
      if ('op' in step && step.op === 'remove-mark') return { ...crop, data: sliceDestinationRoi(draft, crop.roi) };
      harmFallbackKinds.push('inpaint' in step ? `inpaint:${step.inpaint}` : 'other');
      const data = crop.data.slice();
      for (let p = 0; p < alpha.length; p++) if (alpha[p]) data.set([200, 200, 200], p * 4);
      return { ...crop, data };
    },
    groundQuery: okGroundQuery, propose: proposeHarm,
    review: async ({ after }) => after.data[pixel(39, 19) * 4] === 150 ? { state: 'clean', doubts: [] } : { state: 'partial', doubts: [reviewDoubt] },
    pace: 'until-complete', steerEpoch: 0, isSteerEpochCurrent: () => true, signal: new AbortController().signal,
    competitionConfig: { enabledKinds: { removal: false } },
  });
  expect(harmFallbackKinds).toEqual(['inpaint:donor', 'inpaint:lama']);
  expect(proposeHarm).not.toHaveBeenCalled();
  expect(harmOutcome).toMatchObject({ status: 'cannot-meet', deliverBestDraft: true });
  if ('execution' in harmOutcome && harmOutcome.execution) {
    expect(harmOutcome.execution.raster.data).toEqual(draft.data);
  }

  // Case B: improving donor fallback -> applied strictly inside defect collar, completes cleanly, Keep matches preview.
  const proposeGood = vi.fn(async () => null);
  let goodDonorCalls = 0;
  const goodOutcome = await runLayerProgramFlow({
    programId: program.programId, sourceSha256: program.sourceSha256, existingProgram: program, goal: 'Remove the printed mark.',
    atlas, workingSource: source, scene: { ...baseScene, working: size, native: size, parts: [], inpaintDonorAvailable: true, markRemoval: true },
    sharePreviews: true, imageServicesAllowed: false, writePermissionMask: { alpha: mask, size },
    runSource: (step, crop, alpha) => {
      if ('op' in step && step.op === 'remove-mark') return { ...crop, data: sliceDestinationRoi(draft, crop.roi) };
      goodDonorCalls++;
      const data = crop.data.slice();
      for (let p = 0; p < alpha.length; p++) if (alpha[p]) data.set([150, 150, 150], p * 4);
      return { ...crop, data };
    },
    groundQuery: okGroundQuery, propose: proposeGood,
    review: async ({ after }) => after.data[pixel(39, 19) * 4] === 150 ? { state: 'clean', doubts: [] } : { state: 'partial', doubts: [reviewDoubt] },
    pace: 'until-complete', steerEpoch: 0, isSteerEpochCurrent: () => true, signal: new AbortController().signal,
    competitionConfig: { enabledKinds: { removal: false } },
  });
  expect(goodDonorCalls).toBe(1);
  expect(proposeGood).not.toHaveBeenCalled();
  expect(goodOutcome.status).toBe('completed');
  if (goodOutcome.status === 'completed') {
    expect(goodOutcome.execution.raster.data[pixel(39, 19) * 4]).toBe(150);
    expect(goodOutcome.execution.raster.data[pixel(24, 20) * 4]).toBe(210);
    const steps = buildLayerProgramOperationRaster(goodOutcome.execution).programSteps ?? [];
    const kept = renderLayerProgramPublication(source, steps, mask).after;
    expect(kept.data).toEqual(goodOutcome.execution.raster.data);
  }
});

describe('draft-first competition and deferred pairwise ranking', () => {
  function contestedStackFixture() {
    const width = 120;
    const height = 96;
    const truth = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y += 1) {
      const v = (y % 10) < 4 ? 195 : 85;
      for (let x = 0; x < width; x += 1) {
        const o = (y * width + x) * 4;
        truth[o] = v;
        truth[o + 1] = v;
        truth[o + 2] = v;
        truth[o + 3] = 255;
      }
    }
    const sourceData = truth.slice();
    const prefixMask = makeBoxMask(width, height, 6, 6, 22, 22);
    const markMask = makeBoxMask(width, height, 44, 34, 68, 58);
    const tailMask = makeBoxMask(width, height, 84, 68, 104, 84);
    for (let y = 34; y < 58; y += 1) {
      for (let x = 44; x < 68; x += 1) {
        sourceData.set([225, 28, 32, 255], (y * width + x) * 4);
      }
    }
    for (let y = 6; y < 22; y += 1) {
      for (let x = 6; x < 22; x += 1) {
        sourceData.set([220, 40, 40, 255], (y * width + x) * 4);
      }
    }
    for (let y = 68; y < 84; y += 1) {
      for (let x = 84; x < 104; x += 1) {
        sourceData.set([40, 40, 220, 255], (y * width + x) * 4);
      }
    }
    const brokenFull = truth.slice();
    const continuedFull = truth.slice();
    for (let y = 34; y < 58; y += 1) {
      for (let x = 44; x < 68; x += 1) {
        const offset = (y * width + x) * 4;
        const shifted = ((y + 2) * width + x) * 4;
        brokenFull.set(truth.subarray(shifted, shifted + 3), offset);
        if (x >= 52 && x < 60) {
          continuedFull.fill(truth[offset]! + ((x + y) % 2 ? 12 : -12), offset, offset + 3);
        }
      }
    }
    const source: Raster = { width, height, data: sourceData };
    const atlas = makeAtlas(width, height, { prefix: prefixMask, mark: markMask, tail: tailMask }, {});
    const scene: LayerProgramWireScene = {
      ...baseScene,
      working: { width, height },
      native: { width, height },
      inpaintDonorAvailable: true,
      inpaintLamaAvailable: undefined,
      markRemoval: undefined,
      generativeEditAvailable: undefined,
      parts: [
        { pick: 1, id: 'prefix', kind: 'mark', label: 'Prefix mark', box: { left: 500, top: 625, right: 1833, bottom: 2292 }, reliable: true },
        { pick: 2, id: 'mark', kind: 'mark', label: 'Center mark', box: { left: 3667, top: 3542, right: 5667, bottom: 6042 }, reliable: true },
        { pick: 3, id: 'tail', kind: 'mark', label: 'Tail mark', box: { left: 7000, top: 7083, right: 8667, bottom: 8750 }, reliable: true },
      ],
    };
    const program: LayerProgram = {
      programId: 'draft-first-stack',
      sourceSha256: 'd'.repeat(64),
      steerEpoch: 0,
      queries: [],
      reframe: null,
      attempts: [],
      intent: [
        { id: 'i-prefix', layerId: 'prefix', say: 'Clean prefix.' },
        { id: 'i-mark', layerId: 'mark', say: 'Remove center mark.' },
        { id: 'i-tail', layerId: 'tail', say: 'Clean tail.' },
      ],
      pre: [
        { id: 'prefix', kind: 'patch', where: { part: 'prefix' }, source: { fill: [120, 120, 120] }, detail: 'none' },
        { id: 'mark', kind: 'patch', where: { part: 'mark' }, source: { op: 'remove-mark', params: {} }, detail: 'none' },
        { id: 'tail', kind: 'patch', where: { part: 'tail' }, source: { fill: [140, 140, 140] }, detail: 'none' },
      ],
      post: [],
    };

    const callsByLayer: Record<string, number> = { prefix: 0, mark: 0, tail: 0 };
    const tailSeenCenterR: number[] = [];
    const sliceFull = (full: Uint8Array, crop: RgbCrop): RgbCrop => {
      const out = new Uint8Array(crop.width * crop.height * 4);
      for (let ry = 0; ry < crop.height; ry += 1) {
        const srcOff = ((crop.roi.y + ry) * width + crop.roi.x) * 4;
        out.set(full.subarray(srcOff, srcOff + crop.width * 4), ry * crop.width * 4);
      }
      return { ...crop, data: out };
    };
    const runSourceTracked: RunSourceFn = Object.assign(
      ((src, crop, _alpha, _ring, stage) => {
        if ('fill' in src && Array.isArray(src.fill)) {
          const isPrefix = src.fill[0] === 120;
          if (isPrefix) {
            callsByLayer.prefix! += 1;
          } else {
            callsByLayer.tail! += 1;
            if (stage?.raster) {
              tailSeenCenterR.push(stage.raster.data[(34 * width + 55) * 4]!);
            }
          }
          const out = crop.data.slice();
          for (let i = 0; i < out.length; i += 4) {
            out[i] = src.fill[0]!;
            out[i + 1] = src.fill[1]!;
            out[i + 2] = src.fill[2]!;
            out[i + 3] = 255;
          }
          return { ...crop, data: out };
        }
        callsByLayer.mark! += 1;
        if ('inpaint' in src && src.inpaint === 'donor') {
          return sliceFull(continuedFull, crop);
        }
        return sliceFull(brokenFull, crop);
      }) as RunSourceFn,
      {
        cacheKey: (src: Parameters<RunSourceFn>[0]) =>
          'inpaint' in src ? `inpaint:${src.inpaint}` : 'op' in src ? `op:${src.op}` : 'fill' in src ? `fill:${JSON.stringify(src.fill)}` : 'other',
      },
    );

    return { source, atlas, scene, program, runSourceTracked, callsByLayer, tailSeenCenterR, width };
  }

  it('(a) fires onDraftArrived with rankingPending before a blocked rank stub resolves', async () => {
    const { source, atlas, scene, program, runSourceTracked } = contestedStackFixture();
    let releaseRank!: (decision: Awaited<ReturnType<NonNullable<Parameters<typeof runLayerProgramFlow>[0]['rankLayerCandidates']>>>) => void;
    let rankStarted!: () => void;
    const rankEntered = new Promise<void>(resolve => { rankStarted = resolve; });
    const blockedRank = new Promise<Awaited<ReturnType<NonNullable<Parameters<typeof runLayerProgramFlow>[0]['rankLayerCandidates']>>>>(resolve => {
      releaseRank = resolve;
    });
    const events: string[] = [];
    const arrivals: Parameters<NonNullable<Parameters<typeof runLayerProgramFlow>[0]['onDraftArrived']>>[0][] = [];
    const rankLayerCandidates = vi.fn(async () => {
      events.push('rank-start');
      rankStarted();
      const decision = await blockedRank;
      events.push('rank-end');
      return decision;
    });

    const flowPromise = runLayerProgramFlow({
      programId: program.programId,
      sourceSha256: program.sourceSha256,
      existingProgram: program,
      goal: 'Remove the center mark.',
      workingSource: source,
      scene,
      atlas,
      pace: 'until-complete',
      sharePreviews: true,
      imageServicesAllowed: false,
      steerEpoch: 0,
      isSteerEpochCurrent: () => true,
      signal: new AbortController().signal,
      groundQuery: okGroundQuery,
      runSource: runSourceTracked,
      rankLayerCandidates,
      competitionConfig: { enabledKinds: { removal: true }, maxCandidates: 2 },
      review: async () => ({ state: 'clean', doubts: [] }),
      propose: async () => null,
      onDraftArrived: arrival => {
        events.push(`draft:${arrival.rankingPending ? 'pending' : 'final'}`);
        arrivals.push(arrival);
      },
    });

    await rankEntered;
    expect(arrivals).toHaveLength(1);
    expect(arrivals[0]!.rankingPending).toBe(true);
    expect(arrivals[0]!.measuredChecksPassed).toBe(true);
    expect(events).toEqual(['draft:pending', 'rank-start']);

    releaseRank({ winner: 'A', ranking: ['A', 'B'], reason: 'Physical leader confirmed.', defectBox: null });
    const outcome = await flowPromise;
    expect(outcome.status).toBe('completed');
    expect(arrivals).toHaveLength(1);
  });

  it('(b) confirmed swap emits a second arrival and re-renders downstream layers through cache without re-running prefix or swapped source', async () => {
    const { source, atlas, scene, program, runSourceTracked, callsByLayer, tailSeenCenterR } = contestedStackFixture();
    const arrivals: Parameters<NonNullable<Parameters<typeof runLayerProgramFlow>[0]['onDraftArrived']>>[0][] = [];
    const rankLayerCandidates = vi.fn(async (input: CandidateRankInput) => {
      const firstIsDonor = input.candidates[0]!.sourceKind === 'inpaint:donor';
      return {
        winner: firstIsDonor ? 'B' as const : 'A' as const,
        ranking: firstIsDonor ? ['B' as const, 'A' as const] : ['A' as const, 'B' as const],
        reason: 'Prefer remove-mark over donor.',
        defectBox: null,
      };
    });

    const outcome = await runLayerProgramFlow({
      programId: program.programId,
      sourceSha256: program.sourceSha256,
      existingProgram: program,
      goal: 'Remove the center mark.',
      workingSource: source,
      scene,
      atlas,
      pace: 'until-complete',
      sharePreviews: true,
      imageServicesAllowed: false,
      steerEpoch: 0,
      isSteerEpochCurrent: () => true,
      signal: new AbortController().signal,
      groundQuery: okGroundQuery,
      runSource: runSourceTracked,
      rankLayerCandidates,
      competitionConfig: { enabledKinds: { removal: true }, maxCandidates: 2 },
      review: async () => ({ state: 'clean', doubts: [] }),
      propose: async () => null,
      onDraftArrived: arrival => { arrivals.push(arrival); },
    });

    expect(outcome.status).toBe('completed');
    expect(rankLayerCandidates).toHaveBeenCalledTimes(2);
    expect(arrivals).toHaveLength(2);
    expect(arrivals[0]!.rankingPending).toBe(true);
    expect(arrivals[1]!.rankingPending).toBeUndefined();
    expect(arrivals[0]!.execution.outputDigest).not.toBe(arrivals[1]!.execution.outputDigest);
    if (outcome.status === 'completed') {
      expect(outcome.execution.outputDigest).toBe(arrivals[1]!.execution.outputDigest);
      expect(outcome.reviewCalls).toBe(3); // 2 AB/BA rank calls + 1 full draft review
    }
    // Prefix layer hit LayerRenderCache (1 call total), swapped mark hit Pass 1's cached challenger (2 calls total),
    // and downstream tail layer re-rendered on the new parentDigest (2 calls total).
    expect(callsByLayer.prefix).toBe(1);
    expect(callsByLayer.mark).toBe(2);
    expect(callsByLayer.tail).toBe(2);
    expect(tailSeenCenterR).toHaveLength(2);
    expect(tailSeenCenterR[0]).not.toBe(tailSeenCenterR[1]);
  });

  it.each(['steer', 'abort'] as const)('(c) %s before swap emits no second arrival and runs no review', async mode => {
    const { source, atlas, scene, program, runSourceTracked } = contestedStackFixture();
    let steerCurrent = true;
    const abortController = new AbortController();
    let releaseRank!: (decision: Awaited<ReturnType<NonNullable<Parameters<typeof runLayerProgramFlow>[0]['rankLayerCandidates']>>>) => void;
    let rankStarted!: () => void;
    const rankEntered = new Promise<void>(resolve => { rankStarted = resolve; });
    const blockedRank = new Promise<Awaited<ReturnType<NonNullable<Parameters<typeof runLayerProgramFlow>[0]['rankLayerCandidates']>>>>(resolve => {
      releaseRank = resolve;
    });
    const arrivals: Parameters<NonNullable<Parameters<typeof runLayerProgramFlow>[0]['onDraftArrived']>>[0][] = [];
    const review = vi.fn(async () => ({ state: 'clean' as const, doubts: [] }));
    const rankLayerCandidates = vi.fn(async (input: CandidateRankInput) => {
      rankStarted();
      await blockedRank;
      const firstIsDonor = input.candidates[0]!.sourceKind === 'inpaint:donor';
      return {
        winner: firstIsDonor ? 'B' as const : 'A' as const,
        ranking: firstIsDonor ? ['B' as const, 'A' as const] : ['A' as const, 'B' as const],
        reason: 'Swap.',
        defectBox: null,
      };
    });

    const flowPromise = runLayerProgramFlow({
      programId: program.programId,
      sourceSha256: program.sourceSha256,
      existingProgram: program,
      goal: 'Remove the center mark.',
      workingSource: source,
      scene,
      atlas,
      pace: 'until-complete',
      sharePreviews: true,
      imageServicesAllowed: false,
      steerEpoch: 0,
      isSteerEpochCurrent: () => steerCurrent,
      signal: abortController.signal,
      groundQuery: okGroundQuery,
      runSource: runSourceTracked,
      rankLayerCandidates,
      competitionConfig: { enabledKinds: { removal: true }, maxCandidates: 2 },
      review,
      propose: async () => null,
      onDraftArrived: arrival => { arrivals.push(arrival); },
    });

    await rankEntered;
    expect(arrivals).toHaveLength(1);
    if (mode === 'steer') steerCurrent = false;
    else abortController.abort();
    releaseRank({ winner: 'B', ranking: ['B', 'A'], reason: 'Swap.', defectBox: null });

    const outcome = await flowPromise;
    expect(outcome.status).toBe(mode === 'steer' ? 'stale' : 'aborted');
    expect(arrivals).toHaveLength(1);
    expect(review).not.toHaveBeenCalled();
  });

  it('(d) when the physical leader is confirmed, emits one arrival and matches synchronous outputDigest, reviewCalls, and externalPhase', async () => {
    const { source, atlas, scene, program, runSourceTracked, callsByLayer } = contestedStackFixture();
    const arrivals: Parameters<NonNullable<Parameters<typeof runLayerProgramFlow>[0]['onDraftArrived']>>[0][] = [];
    const confirmRank = vi.fn(async () => ({
      winner: 'A' as const,
      ranking: ['A' as const, 'B' as const],
      reason: 'Physical leader wins.',
      defectBox: null,
    }));

    const outcome = await runLayerProgramFlow({
      programId: program.programId,
      sourceSha256: program.sourceSha256,
      existingProgram: program,
      goal: 'Remove the center mark.',
      workingSource: source,
      scene,
      atlas,
      pace: 'until-complete',
      sharePreviews: true,
      imageServicesAllowed: false,
      steerEpoch: 0,
      isSteerEpochCurrent: () => true,
      signal: new AbortController().signal,
      groundQuery: okGroundQuery,
      runSource: runSourceTracked,
      rankLayerCandidates: confirmRank,
      competitionConfig: { enabledKinds: { removal: true }, maxCandidates: 2 },
      review: async () => ({ state: 'clean', doubts: [] }),
      propose: async () => null,
      onDraftArrived: arrival => { arrivals.push(arrival); },
    });

    // Reference execution with the confirmed physical leader (donor).
    const refFixture = contestedStackFixture();
    const expectedProgram: LayerProgram = {
      ...refFixture.program,
      pre: refFixture.program.pre.map(layer =>
        layer.id === 'mark' && layer.kind === 'patch' ? { ...layer, source: { inpaint: 'donor' as const }, detail: 'none' as const } : layer),
    };
    const expectedExec = await executeLayerProgram({
      program: expectedProgram, atlas: refFixture.atlas, workingSource: refFixture.source,
      cache: createLayerRenderCache(), target: 'preview', resolveMatte: adaptResolveMatteForRunner(),
      runSource: refFixture.runSourceTracked,
    });

    expect(arrivals).toHaveLength(1);
    expect(confirmRank).toHaveBeenCalledTimes(1);
    expect(callsByLayer).toEqual({ prefix: 1, mark: 2, tail: 1 });
    expect(outcome).toMatchObject({
      status: 'completed',
      externalPhase: 'ready',
      reviewCalls: 2, // 1 AB confirmation + 1 full draft review
    });
    if (outcome.status === 'completed') {
      expect(outcome.execution.outputDigest).toBe(expectedExec.outputDigest);
    }
  });

  it('(e) with sharePreviews=false, rankLayerCandidates is never called and arrival is not rankingPending', async () => {
    const { source, atlas, scene, program, runSourceTracked } = contestedStackFixture();
    const rankLayerCandidates = vi.fn();
    const arrivals: Parameters<NonNullable<Parameters<typeof runLayerProgramFlow>[0]['onDraftArrived']>>[0][] = [];

    const outcome = await runLayerProgramFlow({
      programId: program.programId,
      sourceSha256: program.sourceSha256,
      existingProgram: program,
      goal: 'Remove the center mark.',
      workingSource: source,
      scene,
      atlas,
      pace: 'until-complete',
      sharePreviews: false,
      imageServicesAllowed: false,
      steerEpoch: 0,
      isSteerEpochCurrent: () => true,
      signal: new AbortController().signal,
      groundQuery: okGroundQuery,
      runSource: runSourceTracked,
      rankLayerCandidates,
      competitionConfig: { enabledKinds: { removal: true }, maxCandidates: 2 },
      review: async () => { throw new Error('Review must not run when sharePreviews is false.'); },
      propose: async () => null,
      onDraftArrived: arrival => { arrivals.push(arrival); },
    });

    expect(outcome.status).toBe('completed');
    expect(rankLayerCandidates).not.toHaveBeenCalled();
    expect(arrivals).toHaveLength(1);
    expect(arrivals[0]!.rankingPending).toBeUndefined();
  });
});

describe('delta review on reviewed unconfirmed grounding', () => {
  const DELTA_MAIN_VERDICT = '{"state":"clean","doubts":[]}';
  type Variant = 'unchanged' | 'alpha' | 'query' | 'where' | 'where-doubt' | 'detail-doubt';
  const box = { left: 6250, top: 6250, right: 8500, bottom: 8500 };
  const patch = { id: 'patch', kind: 'patch', where: { part: 'q_mark' }, source: { fill: [180, 180, 180] }, detail: 'none' } as const;
  const program: LayerProgram = {
    programId: 'unconfirmed-delta', sourceSha256: 'a'.repeat(64), steerEpoch: 0, attempts: [],
    queries: [{ id: 'q_mark', query: { kind: 'find', noun: 'sticker', count: 'one' } }],
    intent: [{ id: 'patch', layerId: 'patch', say: 'Match the patch with the surrounding tone.' }],
    pre: [patch], post: [], reframe: null,
  };
  // The finder resolves the sticker but leaves it for the reviewer to confirm on every pass.
  const unconfirmedGroundQuery: PartQueryResolver = entry => Object.freeze({
    kind: 'resolved' as const, id: entry.id, reliable: true, box, unconfirmed: true as const,
  });

  async function runVariant(variant: Variant, rankCropsSpy?: RankCropsFn, rankedAtReview?: number[]) {
    const source = makeSolidRaster(64, 64, 220, 220, 220);
    let markMask = makeBoxMask(64, 64, 40, 40, 54, 54);
    // Pick 2 lies inside the sticker, so a where that adds it keeps the same alpha.
    const inner = makeBoxMask(64, 64, 42, 42, 50, 50);
    const atlas = { ...makeAtlas(64, 64, {}, { 2: inner }), getMask: (ref: Parameters<PartAtlas['getMask']>[0]) =>
      'part' in ref ? (ref.part === 'q_mark' ? markMask : null) : ref.pick === 2 ? inner : null };
    const fullTargets: (readonly string[])[] = [];
    let fullReviewCalls = 0;
    let deltaReviewCalls = 0;
    const review = vi.fn<import('@/lib/automation/generalImage/layerProgramTypes').ReviewDraftFn>(
      async (_overview, _crops, _intent, _grounding, unconfirmed, delta) => {
        if (rankCropsSpy) rankedAtReview?.push(vi.mocked(rankCropsSpy).mock.calls.length);
        if (delta) {
          deltaReviewCalls += 1;
          return { state: 'clean', doubts: [] };
        }
        fullReviewCalls += 1;
        fullTargets.push((unconfirmed?.targets ?? []).map(target => target.layerId));
        if (fullReviewCalls === 1 && variant === 'alpha') markMask = makeBoxMask(64, 64, 40, 40, 55, 54);
        if (fullReviewCalls > 1) return { state: 'clean', doubts: [] };
        return { state: 'look', doubts: [{
          layerId: 'patch', primitive: variant === 'detail-doubt' ? 'protected-detail' : 'seam',
          about: variant === 'where-doubt' ? 'where' : 'what', box, from: 'review', gating: true, repairable: true,
          note: 'The edge has a faint transition.',
        }] };
      },
    );
    const repaired = { ...patch, source: { fill: [205, 205, 205] } } as const;
    const propose = vi.fn<import('./layerProgramFlow').LayerProgramFlowInput['propose']>(async () => ({
      kind: 'layer-program-repair', targetLayerId: 'patch', reframe: null, summary: 'Retone the patch.',
      queries: [{ id: 'q_mark', query: { kind: 'find', noun: 'sticker', count: 'one', near: box } }],
      replacementLayers: [repaired],
    }));
    const outcome = await runLayerProgramFlow({
      programId: program.programId, sourceSha256: program.sourceSha256, existingProgram: program,
      workingSource: source, scene: baseScene, atlas, pace: 'until-complete', sharePreviews: true,
      imageServicesAllowed: false, steerEpoch: 0, isSteerEpochCurrent: () => true,
      signal: new AbortController().signal, groundQuery: unconfirmedGroundQuery, runSource, review, propose,
      ...(rankCropsSpy ? { rankCrops: rankCropsSpy } : {}),
      nextRepair: (current, doubt) => {
        if (current.attempts.length) return { kind: 'cannot-meet', layerId: 'patch', reason: 'No distinct local repair.', doubt };
        if (variant === 'query') return { kind: 'model-prompt', layerId: 'patch', mode: 'repair-layer', doubt, rung: 'model:test' };
        return { kind: 'host-step', layerId: 'patch', action: 'retry-source', rung: 'host:test',
          patch: variant === 'where' ? { source: repaired.source, where: { union: [{ part: 'q_mark' }, { pick: 2 }] } } : { source: repaired.source } };
      },
    });
    return { outcome, fullReviewCalls, deltaReviewCalls, fullTargets, propose };
  }

  it('uses the delta review when an unconfirmed find-grounded layer keeps its queries, where and alpha after a clean grounding review', async () => {
    const { outcome, fullReviewCalls, deltaReviewCalls, fullTargets } = await runVariant('unchanged');
    expect(fullTargets[0]).toEqual(['patch']);
    expect({ fullReviewCalls, deltaReviewCalls }).toEqual({ fullReviewCalls: 1, deltaReviewCalls: 1 });
    expect(outcome).toMatchObject({ status: 'completed', verdict: { state: 'clean' } });
  });

  it('ranks no crops for the delta review (it sends none) and returns the same verdict as main', async () => {
    const spy = vi.fn<RankCropsFn>(rankCrops);
    const rankedAtReview: number[] = [];
    const { outcome, fullReviewCalls, deltaReviewCalls } = await runVariant('unchanged', spy, rankedAtReview);
    expect({ fullReviewCalls, deltaReviewCalls }).toEqual({ fullReviewCalls: 1, deltaReviewCalls: 1 });
    // Ranker calls before the full review, then before the delta review: none were added for the delta review.
    console.info(`[delta-rank] ranker calls at each review: ${rankedAtReview.join(', ')}`);
    expect(rankedAtReview[0]).toBeGreaterThan(0);
    expect(rankedAtReview[1]).toBe(rankedAtReview[0]);
    // The verdict main returns for this fixture (f1aa56cb9).
    const { outcome: unspied } = await runVariant('unchanged');
    const verdictOf = (result: typeof outcome) => 'verdict' in result ? result.verdict : undefined;
    expect(verdictOf(outcome)).toEqual(verdictOf(unspied));
    expect(JSON.stringify(verdictOf(outcome))).toBe(DELTA_MAIN_VERDICT);
  });

  it('runs a full review with grounding targets on the first review', async () => {
    const { fullTargets } = await runVariant('unchanged');
    expect(fullTargets.length).toBeGreaterThanOrEqual(1);
    expect(fullTargets[0]).toEqual(['patch']);
  });

  it.each([
    ['the grounded part alpha changes', 'alpha'],
    ['a query referenced by the unconfirmed layer changes', 'query'],
    ['layer.where changes on the unconfirmed layer', 'where'],
    ['the reviewed verdict doubted where the layer is', 'where-doubt'],
    ['the reviewed verdict doubted protected detail on the layer', 'detail-doubt'],
  ] as const)('falls back to a full review when %s', async (_label, variant) => {
    const { fullReviewCalls, deltaReviewCalls, fullTargets, propose } = await runVariant(variant);
    if (variant === 'query') expect(propose).toHaveBeenCalledOnce();
    expect({ fullReviewCalls, deltaReviewCalls }).toEqual({ fullReviewCalls: 2, deltaReviewCalls: 0 });
    expect(fullTargets[1]).toEqual(['patch']);
  });

  it('records the specific admission reason when a repair turn is refused on the device', async () => {
    const source = makeSolidRaster(64, 64, 220, 220, 220);
    const atlas = makeAtlas(64, 64, {}, { 2: makeBoxMask(64, 64, 40, 40, 54, 54) });
    const local = { ...patch, where: { pick: 2 } } as const;
    const doubt: Doubt = { layerId: 'patch', primitive: 'seam', about: 'what', box, from: 'review', gating: true,
      repairable: true, note: 'The edge has a faint transition.' };
    const outcome = await runLayerProgramFlow({
      programId: program.programId, sourceSha256: program.sourceSha256,
      existingProgram: { ...program, queries: [], pre: [local] },
      workingSource: source, scene: baseScene, atlas, pace: 'until-complete', sharePreviews: true,
      imageServicesAllowed: false, steerEpoch: 0, isSteerEpochCurrent: () => true,
      signal: new AbortController().signal, groundQuery: okGroundQuery, runSource,
      review: async () => ({ state: 'look', doubts: [doubt] }),
      propose: async () => ({
        kind: 'layer-program-repair', targetLayerId: 'patch', reframe: null, queries: [], summary: 'Retone the patch.',
        replacementLayers: [{ ...local, where: { part: 'missing_part' } }],
      }),
      nextRepair: (current, target) => current.attempts.length
        ? { kind: 'cannot-meet', layerId: 'patch', reason: 'No distinct local repair.', doubt: target }
        : { kind: 'model-prompt', layerId: 'patch', mode: 'repair-layer', doubt: target, rung: 'model:test' },
    });
    expect(outcome.program?.attempts).toEqual(expect.arrayContaining([
      expect.objectContaining({ outcome: 'refused', reason: 'unknown part missing_part' }),
    ]));
  });
});
