import { expect, it, vi } from 'vitest';
import type { Layer, Source } from '@/lib/automation/generalImage/layerProgramTypes';
import type { RegionalRepairTraceEvent } from '@/lib/automation/generalImage/types';
import { runLayerProgramFlow, type LayerProgramFlowInput } from './layerProgramFlow';
import { createFixture, size } from './layerProgramFlow.unionPaid.fixture';

// When every local removal finalist fails the pass-1 witness, the witness route takes the one regional call whichever
// finalist wins, so the deferred AB/BA ranking between them is skipped instead of spending two model turns first.

const removal: Extract<Layer, { kind: 'patch' }> = { id: 's1', kind: 'patch', where: { part: 's1' }, detail: 'none', source: { inpaint: 'lama' } };
const plan = { kind: 'layer-program-plan' as const, reframe: null, post: [], pre: [removal],
  queries: [{ id: 's1', query: { kind: 'find' as const, noun: 'white charging cable', count: 'one' as const } }],
  intent: [{ id: 'i-s1', layerId: 's1', say: 'Remove the cable.' }], summary: 'Remove the cable.' };

/** Both local finalists leave a flat silhouette (slightly apart, so they are contested). */
function setup(overrides: Partial<LayerProgramFlowInput> = {}) {
  const f = createFixture('single');
  const mask = f.masks.s1!;
  const surround = (i: number) => 120 + (i * 7) % 31;
  for (let i = 0; i < mask.length; i++) if (!mask[i]) f.source.data.set([surround(i), surround(i) + 3, surround(i) - 5, 255], i * 4);
  const paid: Source[] = [];
  const trace: RegionalRepairTraceEvent[] = [];
  const order: string[] = [];
  const rankLayerCandidates = vi.fn(async () => {
    order.push('rank');
    return { winner: 'A' as const, ranking: ['A' as const, 'B' as const], reason: 'Leader confirmed.', defectBox: null };
  });
  const input: LayerProgramFlowInput = {
    ...f.flowInput,
    goal: 'Remove the white charging cable.',
    atlas: { ...f.flowInput.atlas, getMarkCore: () => null },
    groundQuery: query => ({ kind: 'resolved', id: query.id, reliable: true, unconfirmed: true as const, box: { left: 0, top: 0, right: 10000, bottom: 10000 } }),
    scene: { ...f.flowInput.scene, markRemoval: undefined, parts: [
      { id: 's1', kind: 'object', label: 'cable', reliable: true, box: { left: 3300, top: 3100, right: 6700, bottom: 4200 } }] },
    competitionConfig: { enabledKinds: { removal: true }, maxCandidates: 2 },
    rankLayerCandidates,
    hasImageServiceCapacity: () => true,
    hasPaidComparisonCapacity: () => true,
    onRegionalRepairTrace: event => { trace.push(event); },
    propose: async context => context.mode === 'plan' ? plan
      : { kind: 'layer-program-cannot-meet', layerId: 's1', reason: 'Retain.', deliverBestDraft: true, summary: 'Retain.' },
    review: async () => ({ state: 'clean', doubts: [] }),
    runSource: (operation, crop) => {
      const data = crop.data.slice();
      const isPaid = 'generative' in operation;
      if (isPaid) { paid.push(operation); order.push('paid'); }
      const donor = ('inpaint' in operation && operation.inpaint === 'donor') || 'op' in operation;
      for (let y = 0; y < crop.height; y++) for (let x = 0; x < crop.width; x++) {
        const at = (y + crop.roi.y) * size.width + x + crop.roi.x;
        if (!mask[at]) continue;
        const tone = surround(at);
        if (isPaid) data.set([tone, tone + 3, tone - 5, 255], (y * crop.width + x) * 4);
        else data.set(donor ? [96, 74, 54, 255] : [92, 70, 50, 255], (y * crop.width + x) * 4);
      }
      return { ...crop, data };
    },
    ...overrides,
  };
  return { input, paid, trace, order, rankLayerCandidates };
}

it('skips the finalist ranking when every finalist fails the witness, and takes the witness call', async () => {
  const { input, paid, order, trace } = setup();
  await runLayerProgramFlow(input);
  expect(paid).toHaveLength(1);
  expect(trace).toContainEqual(expect.objectContaining({ route: 'witness', admitted: true }));
  expect(order[0], order.join(',')).toBe('paid');
});

for (const [gate, overrides] of [
  ['consent', { imageServicesAllowed: false }],
  ['capacity', { hasImageServiceCapacity: () => false }],
  ['spent', { spentPaidRemovals: new Set([`${'a'.repeat(64)}\u0000s1`]) }],
] as const) {
  it(`still ranks the flagged finalists when the ${gate} gate keeps the regional call closed`, async () => {
    const { input, paid, rankLayerCandidates } = setup(overrides as Partial<LayerProgramFlowInput>);
    await runLayerProgramFlow(input);
    expect(paid).toHaveLength(0);
    expect(rankLayerCandidates).toHaveBeenCalled();
  });
}

// Reachability: with a grounded mark core the pass-1 route leaves the layer to the clean-plate pass, and an unconfirmed
// target makes that pass skip it, so the witness call follows by fallback. Those layers skip the ranking too.
const CORE_REF = createFixture('single');
const withCore = (overrides: Partial<LayerProgramFlowInput> = {}) => {
  const base = setup();
  return setup({ scene: { ...base.input.scene, markRemoval: true }, atlas: { ...base.input.atlas,
    getMarkCore: (ref, grid, roi) => 'part' in ref && ref.part === 's1' ? CORE_REF.flowInput.atlas.getMarkCore!(ref, grid, roi) : null },
  ...overrides });
};

it('mark core, unconfirmed target: the fallback witness call skips the finalist ranking', async () => {
  const { input, paid, order, trace, rankLayerCandidates } = withCore();
  await runLayerProgramFlow(input);
  expect(trace).toContainEqual(expect.objectContaining({ stage: 'pass-1', reason: 'The clean-plate pass weighs this layer.' }));
  expect(paid).toHaveLength(1);
  expect(trace).toContainEqual(expect.objectContaining({ route: 'witness', admitted: true }));
  expect(rankLayerCandidates).not.toHaveBeenCalled();
  expect(order[0], order.join(',')).toBe('paid');
});

for (const [gate, overrides] of [
  ['consent', { imageServicesAllowed: false }],
  ['capacity', { hasImageServiceCapacity: () => false }],
  ['spent', { spentPaidRemovals: new Set([`${'a'.repeat(64)}\u0000s1`]) }],
] as const) {
  it(`mark core: still ranks the flagged finalists when the ${gate} gate keeps the fallback call closed`, async () => {
    const { input, paid, rankLayerCandidates } = withCore(overrides as Partial<LayerProgramFlowInput>);
    await runLayerProgramFlow(input);
    expect(paid).toHaveLength(0);
    expect(rankLayerCandidates).toHaveBeenCalled();
  });
}
