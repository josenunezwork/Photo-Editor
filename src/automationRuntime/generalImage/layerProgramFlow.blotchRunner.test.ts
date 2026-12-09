import { expect, it, vi } from 'vitest';
import * as draftSelection from '@/lib/automation/generalImage/sources/generatedDraftSelection';
import type { Doubt, Layer, Source } from '@/lib/automation/generalImage/layerProgramTypes';
import type { RegionalRepairTraceEvent } from '@/lib/automation/generalImage/types';
import { SourceUnavailableError } from '@/lib/automation/generalImage/sources/types';
import { runLayerProgramFlow, type LayerProgramFlowInput } from './layerProgramFlow';
import { createFixture, rect, size } from './layerProgramFlow.unionPaid.fixture';

// Live check 14 (sneaker): the competition kept a donor draft the witness flags (a ring on the sticker outline), and its
// LaMa runner-up, a dark blotch over half the fill, read clean under the witness. The pass-1 route counted that runner
// as a local solution, so no paid call ran until a review and a repair turn had swapped the blotch in.

const removal: Extract<Layer, { kind: 'patch' }> = { id: 's1', kind: 'patch', where: { part: 's1' }, detail: 'none', source: { inpaint: 'donor' } };
const plan = { kind: 'layer-program-plan' as const, reframe: null, post: [], pre: [removal],
  queries: [{ id: 's1', query: { kind: 'find' as const, noun: 'red SALE sticker', count: 'one' as const } }],
  intent: [{ id: 'i-s1', layerId: 's1', say: 'Remove the sticker.' }], summary: 'Remove the sticker.' };

type Runner = 'blotch' | 'clean';  // 'clean': LaMa continues the surface
const finding: Doubt = { findingId: 'f1', layerId: 's1', primitive: 'surface', about: 'what', box: null, from: 'review', gating: true,
  repairable: true, note: 'Dark blotchy inpainting residue remains where the sticker was removed.' };

function setup(runner: Runner, overrides: Partial<LayerProgramFlowInput> = {}, ringDepth = 8, reviewFinds = false) {
  const f = createFixture('single');
  const mask = rect(20, 22, 56, 44);
  f.masks.s1 = mask;
  const surround = (i: number) => 130 + ((i * 7) % 13) - 6;
  const width = size.width;
  const dIn = (i: number) => {
    const x = i % width, y = Math.floor(i / width);
    return Math.min(x - 20, 75 - x, y - 22, 65 - y);
  };
  for (let i = 0; i < mask.length; i++) {
    const tone = surround(i);
    f.source.data.set(mask[i] ? [200, 30, 40, 255] : [tone, tone - 10, tone - 25, 255], i * 4);
  }
  const calls = { paid: [] as Source[], reviewsBeforePaid: 0, repairTurns: 0, trace: [] as RegionalRepairTraceEvent[], ran: [] as string[] };
  const input: LayerProgramFlowInput = {
    ...f.flowInput,
    goal: 'Remove the red SALE sticker.',
    scene: { ...f.flowInput.scene, markRemoval: true, parts: [
      { id: 's1', kind: 'object', label: 'sticker', reliable: true, box: { left: 2000, top: 2200, right: 8000, bottom: 7000 } }] },
    competitionConfig: { enabledKinds: { removal: true } },
    groundQuery: query => ({ kind: 'resolved', id: query.id, reliable: true, unconfirmed: true as const, box: { left: 0, top: 0, right: 10000, bottom: 10000 } }),
    hasImageServiceCapacity: () => true,
    hasPaidComparisonCapacity: () => true,
    onRegionalRepairTrace: event => { calls.trace.push(event); },
    propose: async context => {
      if (context.mode === 'plan') return plan;
      calls.repairTurns++;
      return { kind: 'layer-program-cannot-meet', layerId: 's1', reason: 'Retain the local result.', deliverBestDraft: true, summary: 'Retain result.' };
    },
    review: async () => {
      if (!calls.paid.length) calls.reviewsBeforePaid++;
      return reviewFinds && !calls.paid.length ? { state: 'partial', doubts: [finding] } : { state: 'clean', doubts: [] };
    },
    runSource: (operation, crop) => {
      const kind = 'generative' in operation ? 'paid' : 'inpaint' in operation ? operation.inpaint : 'op' in operation ? operation.op : 'other';
      calls.ran.push(kind);
      if (kind === 'paid') calls.paid.push(operation);
      else if (kind !== 'donor' && kind !== 'lama') throw new SourceUnavailableError('remove-mark', 'Patch synthesis is not offered when LaMa can inpaint the region.');
      const data = crop.data.slice();
      for (let y = 0; y < crop.height; y++) for (let x = 0; x < crop.width; x++) {
        const at = (y + crop.roi.y) * width + x + crop.roi.x;
        if (!mask[at]) continue;
        let tone = surround(at);
        // Donor: the surround continued, with a dark ring left on the outline. LaMa: a dark blotch over the left part.
        if (kind === 'donor' && dIn(at) <= 1) tone -= ringDepth;
        if (kind === 'lama' && runner === 'blotch' && dIn(at) >= 3 && at % width < 56) tone -= 14;
        data.set([tone, tone - 10, tone - 25, 255], (y * crop.width + x) * 4);
      }
      return { ...crop, data };
    },
    ...overrides,
  };
  return { input, calls };
}

const witnessEvents = (trace: readonly RegionalRepairTraceEvent[]) => trace.filter(event => event.route === 'witness');

it('a flagged donor draft whose LaMa runner-up is a dark blotch takes the pass-1 witness call, no review or repair turn first', async () => {
  const { input, calls } = setup('blotch');
  await runLayerProgramFlow(input);
  // The live shape: the competition ran donor and LaMa (remove-mark refused), and the donor draft won and was flagged.
  expect(calls.ran.slice(0, 3)).toEqual(expect.arrayContaining(['donor', 'lama']));
  expect(witnessEvents(calls.trace)).toContainEqual(expect.objectContaining({ stage: 'pass-1', witness: expect.stringMatching(/^escalate: /) }));
  expect(witnessEvents(calls.trace)).toContainEqual(expect.objectContaining({ admitted: true, gate: null, layerId: 's1' }));
  expect(calls.paid).toHaveLength(1);
  expect(calls.reviewsBeforePaid, 'no critic review before the paid call').toBe(0);
  expect(calls.repairTurns, 'no repair turn before the paid call').toBe(0);
  // The seam: the request names the grounded target.
  expect(calls.paid[0]).toMatchObject({ generative: { kind: 'remove', prompt: expect.stringContaining('red SALE sticker') } });
});

it('a blotch runner-up does not unlock the call past the dispatch gates', async () => {
  for (const [gate, overrides] of [
    ['consent', { imageServicesAllowed: false }],
    ['capacity', { hasImageServiceCapacity: () => false }],
    ['people', { checkPaidPatchPeople: async () => false }],
  ] as const) {
    const { input, calls } = setup('blotch', overrides as Partial<LayerProgramFlowInput>);
    await runLayerProgramFlow(input);
    expect(calls.paid, gate).toHaveLength(0);
  }
});

it('a draft the witness calls clean takes no call whatever its runner-up looks like', async () => {
  const { input, calls } = setup('blotch', {}, 0);
  await runLayerProgramFlow(input);
  expect(witnessEvents(calls.trace)).toContainEqual(expect.objectContaining({ stage: 'pass-1', witness: 'clean' }));
  expect(calls.paid).toHaveLength(0);
});

it('confirmed target: the clean-plate pass is not held back by a blotch runner-up', async () => {
  const { input, calls } = setup('blotch', { groundQuery: query => ({ kind: 'resolved', id: query.id, reliable: true,
    box: { left: 0, top: 0, right: 10000, bottom: 10000 } }) });
  await runLayerProgramFlow(input);
  expect(calls.paid).toEqual([expect.objectContaining({ generative: expect.objectContaining({ kind: 'clean-plate' }) })]);
  expect(calls.reviewsBeforePaid).toBe(0);
});

// Live check 15 (sneaker): the witness call's paid patch came back clean under the witness that flagged the local draft,
// and the comparison kept the ringed local draft on a quality tie ("no-measurable-improvement").
const qualityTie = () => vi.spyOn(draftSelection, 'evaluateGeneratedVsLocalDraft').mockImplementation(() => {
  const signals = { retainedContour: null } as unknown as draftSelection.TruthFreeDraftSignals;
  return { winner: 'local', reason: 'no-measurable-improvement', improvement: 0.001, local: signals, paid: signals,
    localCandidateScore: {} as never, paidCandidateScore: {} as never };
});
const comparison = (trace: readonly RegionalRepairTraceEvent[]) => trace.find(event => event.stage === 'comparison');

it('a quality tie delivers the witness call\'s paid patch when the witness flags the local draft and calls the paid one clean', async () => {
  const spy = qualityTie();
  try {
    const { input, calls } = setup('clean');
    // Donor wins and is flagged (ring on the outline); LaMa leaves the same ring, so the witness route takes the call.
    const runSource: LayerProgramFlowInput['runSource'] = (operation, crop, ...rest) => input.runSource!(
      'inpaint' in operation && operation.inpaint === 'lama' ? { inpaint: 'donor' } : operation, crop, ...rest);
    await runLayerProgramFlow({ ...input, runSource });
    expect(calls.paid).toHaveLength(1);
    expect(comparison(calls.trace)).toMatchObject({ admitted: true, reason: expect.stringContaining('local-witness-defect') });
  } finally { spy.mockRestore(); }
});

it('a quality tie keeps the local draft when the paid patch shows the same witness defect', async () => {
  const spy = qualityTie();
  try {
    const { input, calls } = setup('clean');
    const runSource: LayerProgramFlowInput['runSource'] = (operation, crop, ...rest) => input.runSource!(
      'inpaint' in operation && operation.inpaint === 'lama' ? { inpaint: 'donor' }
        : 'generative' in operation ? (calls.paid.push(operation), { inpaint: 'donor' }) : operation, crop, ...rest);
    await runLayerProgramFlow({ ...input, runSource });
    expect(calls.paid).toHaveLength(1);
    expect(comparison(calls.trace)).toMatchObject({ admitted: false, reason: expect.stringContaining('no-measurable-improvement') });
  } finally { spy.mockRestore(); }
});
