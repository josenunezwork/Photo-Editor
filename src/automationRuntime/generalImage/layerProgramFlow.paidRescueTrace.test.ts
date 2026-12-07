import { expect, it, onTestFinished, vi } from 'vitest';
import type { Layer, LayerProgram, NamedPartQuery } from '@/lib/automation/generalImage/layerProgramTypes';
import { SourceUnavailableError } from '@/lib/automation/generalImage/sources';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { buildTier0SceneModel } from '@/lib/automation/generalImage/sceneModel';
import type { PaidRescueTraceEvent } from '@/lib/automation/generalImage/types';
import { candidateFixtureStatus } from '@/test/generalImageCandidateFixture';
import { createGeneralImageTaskController } from './generalImageTaskController';
import * as flowModule from './layerProgramFlow';
import { buildUnionRemovalTriggerData, runLayerProgramFlow } from './layerProgramFlow';
import type { LayerProgramFlowInput } from './layerProgramFlow';
import { createFixture, rect, size } from './layerProgramFlow.unionPaid.fixture';
import { classifyPaidRescueMembership } from '@/lib/automation/generalImage/paidRescueApplicability';

const patch = (id: string): Extract<Layer, { kind: 'patch' }> => ({
  id, kind: 'patch', where: { part: id }, source: { op: 'remove-mark', params: { left: 0, top: 0, right: 10000, bottom: 10000 } }, detail: 'none',
});

function fixture() {
  const f = createFixture('area');
  f.masks.product = rect(24, 8, 60, 80);
  for (let i = 0; i < f.masks.s1!.length; i++) {
    if (f.masks.s1![i]) f.source.data.set([220, 35, 35, 255], i * 4);
  }
  f.masks.s4 = rect(32, 66, 32, 10);
  const sceneModel = buildTier0SceneModel({ pixels: encodeGeneralImagePixels(96, 96, f.source.data)!,
    nativeSize: size, documentRevision: 'trace' })!;
  const clearsPeople = vi.fn(async () => true);
  const model = Object.create(sceneModel) as typeof sceneModel;
  model.getPart = name => name === 'product' ? null : sceneModel.getPart(name);
  model.markClearsPeople = clearsPeople;
  const events: PaidRescueTraceEvent[] = [];
  const onProgram = vi.fn();
  const review = vi.fn<LayerProgramFlowInput['review']>(async () => ({ state: 'clean', doubts: [] }));
  const input: LayerProgramFlowInput = {
    ...f.flowInput, sceneModel: model, goal: 'Remove the marks.', onProgram, review,
    onPaidRescueTrace: event => { events.push(event); },
    groundQuery: entry => ({ kind: 'resolved', id: entry.id, reliable: true, unconfirmed: true,
      box: { left: 0, top: 0, right: 10000, bottom: 10000 } }),
  };
  return { ...f, input, events, clearsPeople, onProgram, review };
}

function plan(input: LayerProgramFlowInput, layerNouns: readonly (readonly [Layer, string])[],
  reframe: Extract<NonNullable<Awaited<ReturnType<LayerProgramFlowInput['propose']>>>, { kind: 'layer-program-plan' }>['reframe'] = null) {
  const queries: NamedPartQuery[] = layerNouns.map(([layer, noun]) => ({ id: layer.id, query: { kind: 'find', noun, count: 'all' } }));
  return async (...args: Parameters<LayerProgramFlowInput['propose']>) => args[0].mode === 'plan'
    ? { kind: 'layer-program-plan' as const, queries, pre: layerNouns.map(([layer]) => layer), post: [], reframe,
        intent: reframe ? [{ id: 'crop', layerId: 'reframe', say: 'Crop the photo.' }]
          : layerNouns.map(([layer]) => ({ id: `i-${layer.id}`, layerId: layer.id, say: 'Edit the target.' })),
        summary: 'Edit targets.' }
    : input.propose(...args);
}

it('reports four different reasons from one evaluation and blocks the rescue', async () => {
  const f = fixture();
  await runLayerProgramFlow({ ...f.input, propose: plan(f.input, [
    [patch('s1'), 'red text'], [patch('s2'), 'door number'], [patch('s3'), 'white sticker'], [patch('s4'), 'person'],
  ]) });
  expect(f.events.find(e => e.kind === 'eligibility')).toMatchObject({
    pass: 1, evaluated: true, blocking: true, eligibleLayerIds: ['s1'],
    reports: [
      { id: 's1', reason: 'eligible' }, { id: 's2', reason: 'no-requested-colour' },
      { id: 's3', reason: 'no-requested-colour' }, { id: 's4', reason: 'person-request' },
    ],
  });
  expect(f.events.find(e => e.kind === 'prerequisites')).toMatchObject({
    firstFailing: 'hasPaidBlockingUnconfirmedLayers',
    layers: expect.arrayContaining([{ id: 's4', section: 'pre', membershipSingle: 'member',
      membershipUnion: 'member', eligibilityReason: 'person-request' }]),
  });
  expect(f.clearsPeople).toHaveBeenCalledOnce();
  expect(f.dispatch).not.toHaveBeenCalled();
});

it('reports a blocked studio shadow without classifying it as removal', async () => {
  const f = fixture();
  f.masks.product = rect(24, 8, 48, 55);
  f.masks.backdrop = f.masks.product.map(value => 255 - value);
  for (let i = 0; i < f.masks.backdrop.length; i++) {
    const tone = f.masks.backdrop[i] ? 245 : 110;
    f.source.data.set([tone, tone, tone, 255], i * 4);
  }
  const result = await runLayerProgramFlow({ ...f.input, goal: 'Add a soft shadow to the backdrop.',
    propose: plan(f.input, [[{ ...patch('backdrop'),
      source: { op: 'studio-shadow', params: { light: 'top-front', strength: 0.5 } } }, 'backdrop']]) });
  expect(result.status, 'reason' in result ? result.reason : undefined).toBe('completed');
  expect(f.events.find(e => e.kind === 'prerequisites')).toMatchObject({
    firstFailing: 'hasPaidBlockingUnconfirmedLayers',
    layers: [{ id: 'backdrop', section: 'pre', membershipSingle: 'not-removal', membershipUnion: 'not-removal',
      eligibilityReason: 'not-mark-removal' }],
  });
});

it('reports a comparison for a reframe-only program with no layers', async () => {
  const f = fixture();
  await runLayerProgramFlow({ ...f.input, propose: plan(f.input, [], {
    kind: 'frame', ...size, square: true, margin: null, marginPixels: null, padding: 'transparent',
  }) });
  expect(f.events.find(e => e.kind === 'prerequisites')).toMatchObject({ reframe: true, layers: [], firstFailing: null });
  expect(f.events.find(e => e.kind === 'comparison')).toMatchObject({
    capacityAvailable: true, canCompareCleanPlate: true, removalEvidence: false, unionEvidence: false,
  });
  expect(f.dispatch).not.toHaveBeenCalled();
});

it('reports why evaluation was unnecessary without probing people', async () => {
  const f = fixture();
  await runLayerProgramFlow({ ...f.input, imageServicesAllowed: false,
    propose: plan(f.input, [[{ ...patch('s1'), source: { inpaint: 'donor' } }, 'red text']]) });
  expect(f.events.find(e => e.kind === 'eligibility')).toMatchObject({ evaluated: false, notEvaluated: 'local-removal-not-preferred' });
  expect(f.clearsPeople).not.toHaveBeenCalled();
});

it.each(['capacity', 'comparison'] as const)('records the %s check without calling it twice', async gate => {
  const f = createFixture('single');
  const events: PaidRescueTraceEvent[] = [];
  const hasImageServiceCapacity = vi.fn(() => gate !== 'capacity');
  const hasPaidComparisonCapacity = vi.fn(() => false);
  await runLayerProgramFlow({ ...f.flowInput, onPaidRescueTrace: event => events.push(event),
    hasImageServiceCapacity, hasPaidComparisonCapacity });
  expect(events.find(event => event.kind === 'comparison')).toMatchObject({
    capacityAvailable: gate !== 'capacity', canCompareCleanPlate: false, admitted: false,
  });
  expect(hasImageServiceCapacity).toHaveBeenCalledOnce();
  expect(hasPaidComparisonCapacity).toHaveBeenCalledTimes(gate === 'capacity' ? 0 : 2);
  expect(f.dispatch).not.toHaveBeenCalled();
});

it('reports a skipped candidate as blocking without an eligibility report', async () => {
  const f = fixture();
  const propose = plan(f.input, [[patch('s1'), 'red text'], [
    { ...patch('s2'), where: { intersect: [{ part: 's2' }, { part: 'unresolved' }] } }, 'white sticker',
  ]]);
  await runLayerProgramFlow({ ...f.input,
    propose: async (...args) => {
      const reply = await propose(...args);
      return reply?.kind === 'layer-program-plan' ? { ...reply, queries: [...reply.queries,
        { id: 'unresolved', query: { kind: 'find', noun: 'unknown detail', count: 'one' } }] } : reply;
    },
    groundQuery: (...args) => args[0].id === 'unresolved' ? {
      kind: 'missing', id: 'unresolved', query: args[0].query, noun: 'unknown detail', reason: 'Unresolved.',
    } : f.input.groundQuery(...args),
  });
  expect(f.events.find(e => e.kind === 'eligibility')).toMatchObject({
    evaluated: true, skippedLayerIds: ['s2'], blocking: true, reports: [{ id: 's1', reason: 'eligible' }],
  });
});

it('emits nothing if the epoch becomes stale during the people probe', async () => {
  const f = fixture();
  let current = true;
  f.clearsPeople.mockImplementation(async () => { current = false; return true; });
  const result = await runLayerProgramFlow({ ...f.input, isSteerEpochCurrent: () => current,
    propose: plan(f.input, [[patch('s1'), 'red text']]) });
  expect(f.clearsPeople).toHaveBeenCalledOnce();
  expect(result.status).toBe('stale');
  expect(f.events).toEqual([]);
});

it('holds a bounded task snapshot and ignores callbacks from a stopped task', async () => {
  const f = fixture();
  const source = { id: 'source', name: 'Synthetic panel', role: 'source' as const,
    ...encodeGeneralImagePixels(size.width, size.height, f.source.data)! };
  let publishTrace = null as LayerProgramFlowInput['onPaidRescueTrace'] | null;
  const comparison = { kind: 'comparison', pass: 1, capacityAvailable: false, canCompareCleanPlate: false,
    removalEvidence: false, unionEvidence: false, admitted: false } as const;
  const flow = vi.spyOn(flowModule, 'runLayerProgramFlow').mockImplementation(async input => {
    publishTrace = input.onPaidRescueTrace;
    const before = controller.getSnapshot().journal;
    for (let pass = 1; pass <= 26; pass++) publishTrace?.({ ...comparison, pass });
    expect(controller.getSnapshot().journal).toEqual(before);
    return { status: 'aborted', program: null, steerEpoch: input.steerEpoch, modelCalls: 0 };
  });
  const controller = createGeneralImageTaskController({
    status: async () => candidateFixtureStatus, propose: vi.fn(), imageEdit: vi.fn(),
    experiment: vi.fn(), cancel: vi.fn(),
  }, { capture: vi.fn(), publish: vi.fn() }, { layerProgramHooks: {
    buildSceneAndAtlas: () => ({ scene: f.input.scene, atlas: f.input.atlas, sceneModel: f.input.sceneModel! }),
  } });
  onTestFinished(() => { flow.mockRestore(); controller.dispose(); });
  await controller.start({ goal: f.input.goal!, assets: [source],
    binding: { documentId: 'trace-doc', revision: 1, generation: 1 }, sourceKey: 'synthetic',
    sharePreviews: true, requireInitialPlan: true, maxImageCostMicros: 0, maxModelCostMicros: 5_000_000 });
  expect(flow).toHaveBeenCalledOnce();
  expect(publishTrace).toBeTypeOf('function');
  const retained = controller.getSnapshot().paidRescueTrace;
  expect(retained?.map(event => event.pass)).toEqual(Array.from({ length: 24 }, (_, i) => i + 3));
  expect(Object.isFrozen(retained)).toBe(true);
  controller.stop();
  const stopped = controller.getSnapshot();
  publishTrace?.({ ...comparison, pass: 27 });
  expect(controller.getSnapshot()).toEqual(stopped);
});

it.each(['union', 'single', 'detail', 'veto', 'clean', 'unconfirmed'] as const)(
  'preserves flow, callback and output parity for %s', async mode => {
    async function replay(trace: boolean) {
      const grounded = mode === 'unconfirmed' ? fixture() : undefined;
      const f = grounded ?? createFixture(mode === 'unconfirmed' ? 'union' : mode);
      const events: PaidRescueTraceEvent[] = [];
      const onProgram = vi.fn();
      const input = grounded?.input ?? f.flowInput;
      const rankLayerCandidates = vi.fn(input.rankLayerCandidates!);
      const hasImageServiceCapacity = vi.fn(() => true);
      const hasPaidComparisonCapacity = vi.fn(() => true);
      const result = await runLayerProgramFlow({ ...input, onProgram, rankLayerCandidates,
        hasImageServiceCapacity, hasPaidComparisonCapacity,
        ...(grounded ? { propose: plan(input, [[patch('s1'), 'red text'], [patch('s2'), 'door number']]) } : {}),
        onPaidRescueTrace: trace ? event => { events.push(event); } : undefined });
      expect(result.status, 'reason' in result ? result.reason : undefined).toBe('completed');
      if (result.status !== 'completed') throw new Error('Expected completed fixture');
      return { events, plan: onProgram.mock.calls, status: result.status, verdict: result.verdict,
        raster: result.execution.raster, attempts: result.program.attempts, rankCalls: rankLayerCandidates.mock.calls.length,
        capacityCalls: hasImageServiceCapacity.mock.calls.length,
        comparisonCalls: hasPaidComparisonCapacity.mock.calls.length,
        dispatch: f.dispatch.mock.calls.length, admission: f.admission.mock.calls.length, journal: f.journal.mock.calls,
        review: grounded?.review.mock.calls ?? [],
        people: grounded?.clearsPeople.mock.calls.length ?? 0 };
    }
    const { events, ...traced } = await replay(true);
    const { events: absent, ...untraced } = await replay(false);
    expect(traced).toEqual(untraced);
    expect(absent).toEqual([]);
    expect(events.some(e => e.kind === 'prerequisites')).toBe(true);
    if (mode === 'unconfirmed') {
      expect(traced.people).toBe(1);
      expect(events.find(e => e.kind === 'prerequisites')).toMatchObject({ firstFailing: 'hasPaidBlockingUnconfirmedLayers' });
    }
    if (mode === 'single' || mode === 'union') {
      expect(traced.rankCalls).toBe(0);
      expect(traced.dispatch).toBe(1);
      expect(events.find(e => e.kind === 'comparison')).toMatchObject({
        removalEvidence: mode === 'single', unionEvidence: mode === 'union',
      });
    }
  },
);

it('keeps the checked recipe fallback identical with tracing enabled', async () => {
  const openProgram: LayerProgram = {
    programId: 'checked-upscale', sourceSha256: 'a'.repeat(64), steerEpoch: 0,
    intent: [{ id: 'size', say: 'Upscale the photo.', layerId: 'reframe' }],
    queries: [], pre: [], post: [], attempts: [],
    reframe: { kind: 'upscale', scale: 2, width: 192, height: 192 },
  };
  const replay = async (trace: boolean) => {
    const f = createFixture('single');
    const onOpenProgramFallback = vi.fn();
    const onProgram = vi.fn();
    const events: PaidRescueTraceEvent[] = [];
    const result = await runLayerProgramFlow({ ...f.flowInput, openProgram, openRecipeChecks: ['reframe:tilt'],
      sharePreviews: false, imageServicesAllowed: false, onOpenProgramFallback, onProgram,
      propose: async () => ({ kind: 'layer-program-cannot-meet', layerId: 'reframe', reason: 'Planner declined.',
        deliverBestDraft: false, summary: 'No draft.' }),
      onPaidRescueTrace: trace ? event => events.push(event) : undefined,
    });
    expect(onOpenProgramFallback).toHaveBeenCalledOnce();
    if (trace) expect(events[0]).toMatchObject({ kind: 'eligibility', evaluated: false, notEvaluated: 'recipe-replay' });
    return { status: result.status, verdict: 'verdict' in result ? result.verdict : undefined,
      plan: onProgram.mock.calls, fallback: onOpenProgramFallback.mock.calls };
  };
  expect(await replay(true)).toEqual(await replay(false));
});

it.each(['donor', 'after-unmix-refusal', 'blended'] as const)(
  'matches single-layer evidence and ranking for %s', async mode => {
    const f = createFixture('single');
    const events: PaidRescueTraceEvent[] = [];
    const rankLayerCandidates = vi.fn(f.flowInput.rankLayerCandidates!);
    await runLayerProgramFlow({ ...f.flowInput, rankLayerCandidates, onPaidRescueTrace: event => events.push(event),
      propose: async (...args) => {
        const reply = await f.flowInput.propose(...args);
        if (reply?.kind !== 'layer-program-plan') return reply;
        const layer = patch('s1');
        return { ...reply, pre: [mode === 'donor' ? { ...layer, source: { inpaint: 'donor' } }
          : mode === 'blended' ? { ...layer, blend: { grainMatch: true } } : layer] };
      },
      runSource: (source, ...args) => {
        if (mode === 'after-unmix-refusal' && 'op' in source && source.op === 'remove-mark') {
          throw new SourceUnavailableError('op:remove-mark', 'Unmix refused in the fixture.');
        }
        return f.flowInput.runSource!(source, ...args);
      },
    });
    const shouldCompare = mode !== 'donor';
    const prerequisite = events.find(event => event.kind === 'prerequisites');
    expect(prerequisite?.layers[0]?.membershipSingle).toBe(shouldCompare ? 'member' : 'removal-not-member');
    if (shouldCompare) {
      expect(events.find(event => event.kind === 'comparison')).toMatchObject({ removalEvidence: true, unionEvidence: false });
    } else {
      // Not a clean-plate member: the pass-1 witness route takes the flagged donor draft before the clean-plate pass.
      expect(events.find(event => event.kind === 'comparison')).toBeUndefined();
    }
    expect(f.dispatch).toHaveBeenCalledTimes(1);
    expect(rankLayerCandidates.mock.calls.length).toBe(0);
  },
);

const unionCandidate = patch('s2');
const donorCandidate = { ...unionCandidate, source: { inpaint: 'donor' } } as const;
it.each([
  [unionCandidate, false, true],
  [donorCandidate, false, false],
  [donorCandidate, true, true],
  [{ ...donorCandidate, over: 's1' }, false, false],
  [{ ...donorCandidate, over: 's1' }, true, false],
  [{ ...unionCandidate, blend: { grainMatch: true } }, false, false],
  [{ ...unionCandidate, source: { op: 'studio-shadow', params: {} } }, false, false],
  [{ ...unionCandidate, source: { fill: [135, 135, 135] } }, false, false],
  [{ id: 's2', kind: 'adjust', where: unionCandidate.where, node: { type: 'exposure', params: {} } }, false, false],
  [{ ...unionCandidate, where: { part: 'frame-extension' } }, true, false],
  [{ ...unionCandidate, source: { op: 'remove-corner-mark', params: {} } }, false, true],
] as const satisfies readonly (readonly [Layer, boolean, boolean])[])(
  'matches the union filter on executed footprints (%#)', async (layer, attempted, included) => {
    const f = createFixture();
    await runLayerProgramFlow(f.flowInput);
    if (!f.local) throw new Error('Expected local execution');
    const layers = [patch('s1'), layer, patch('s3')];
    const attemptedRemovalUnmix = new Set(attempted ? ['s2'] : []);
    const actual = buildUnionRemovalTriggerData({ layers, execution: f.local, workingSource: f.source,
      atlas: f.flowInput.atlas, section: 'pre', attemptedRemovalUnmix });
    expect(actual?.memberLayerIds.includes('s2') ?? false).toBe(included);
    expect(classifyPaidRescueMembership(layer, attemptedRemovalUnmix, 'union') === 'member').toBe(included);
  },
);
