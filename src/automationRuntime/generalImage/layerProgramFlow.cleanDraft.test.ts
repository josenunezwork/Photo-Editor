import { expect, it } from 'vitest';
import type { Doubt, Layer, NormRect, Source } from '@/lib/automation/generalImage/layerProgramTypes';
import type { RegionalRepairTraceEvent } from '@/lib/automation/generalImage/types';
import { SourceUnavailableError } from '@/lib/automation/generalImage/sources/types';
import { MEASURED_FLAT_ADVISORY_NOTE, runLayerProgramFlow, type LayerProgramFlowInput } from './layerProgramFlow';
import { createFixture, rect, size } from './layerProgramFlow.unionPaid.fixture';

// Live t1-cornerlogo (2026-12-10, 2 of 2 runs): a corner logo on a plain backdrop was removed cleanly on the first draft
// (every witness score 0), the critic failed it anyway ("the logo is still in the lower-right"), and the flow then ran
// donor and LaMa retries, a repair turn, a paid call and a second review, all superseded: the first draft was delivered
// 41 s later. A first draft the witness measures featureless is delivered at once, the finding recorded as advice.

const removal: Extract<Layer, { kind: 'patch' }> = { id: 's1', kind: 'patch', where: { part: 's1' }, detail: 'none', source: { inpaint: 'donor' } };
const plan = { kind: 'layer-program-plan' as const, reframe: null, post: [], pre: [removal],
  queries: [{ id: 's1', query: { kind: 'find' as const, noun: 'corner logo', count: 'one' as const } }],
  intent: [{ id: 'i-s1', layerId: 's1', say: 'Remove the corner logo.' }], summary: 'Remove the logo.' };

/** Inside the mark's matte (x 20..75, y 22..65 of 96 px). */
const INSIDE: NormRect = { left: 3000, top: 3000, right: 7000, bottom: 6000 };
const OUTSIDE: NormRect = { left: 8500, top: 8500, right: 9800, bottom: 9800 };
const stillThere = (box: NormRect | null, primitive: Doubt['primitive'] = 'edit-effect'): Doubt => ({
  findingId: 'f1', layerId: 's1', primitive, about: 'what', box, from: 'review', gating: true, repairable: true,
  severity: 'critical', note: 'The logo is still in the lower-right of the draft, so the removal was skipped.' });

type Surface = 'flat' | 'textured';

/**
 * Logo pixels outside the grounded matte (the witness measures only the matte): left on every draft. A finding box that
 * spans them reaches past what the witness read, so the measurement cannot contradict it.
 */
const LEFTOVER = [rect(1, 30, 6, 20), rect(89, 30, 6, 20)];
/** A box across the whole width whose centre lies inside the matte, covering both leftovers. */
const ACROSS: NormRect = { left: 0, top: 3000, right: 10000, bottom: 5300 };

function setup(surface: Surface, finding: Doubt | null, options: { leftover?: boolean } = {}) {
  const f = createFixture('single');
  const mask = rect(20, 22, 56, 44);
  f.masks.s1 = mask;
  const width = size.width;
  const surround = (i: number) => surface === 'flat' ? 236 : 130 + ((i * 7) % 13) - 6;
  for (let i = 0; i < mask.length; i++) {
    const tone = surround(i);
    const left = options.leftover && LEFTOVER.some(part => part[i]);
    f.source.data.set(mask[i] || left ? [200, 30, 40, 255] : [tone, tone, tone, 255], i * 4);
  }
  const calls = { paid: [] as Source[], reviews: 0, repairTurns: 0, trace: [] as RegionalRepairTraceEvent[], ran: [] as string[],
    journal: [] as string[], ranksAfterReview: 0 };
  const input: LayerProgramFlowInput = {
    ...f.flowInput,
    goal: 'Remove the corner logo.',
    scene: { ...f.flowInput.scene, markRemoval: true, parts: [
      { id: 's1', kind: 'object', label: 'logo', reliable: true, box: { left: 2000, top: 2200, right: 8000, bottom: 7000 } }] },
    competitionConfig: { enabledKinds: { removal: true } },
    groundQuery: query => ({ kind: 'resolved', id: query.id, reliable: true, box: { left: 0, top: 0, right: 10000, bottom: 10000 } }),
    hasImageServiceCapacity: () => true,
    hasPaidComparisonCapacity: () => true,
    onRegionalRepairTrace: event => { calls.trace.push(event); },
    onJournal: (_stage, text) => { calls.journal.push(text); },
    propose: async context => {
      if (context.mode === 'plan') return plan;
      calls.repairTurns++;
      return { kind: 'layer-program-cannot-meet', layerId: 's1', reason: 'Retain the local result.', deliverBestDraft: true, summary: 'Retain result.' };
    },
    rankLayerCandidates: async (...args) => {
      if (calls.reviews > 0) calls.ranksAfterReview++;
      return f.flowInput.rankLayerCandidates!(...args);
    },
    review: async () => {
      calls.reviews++;
      return finding && calls.reviews === 1 ? { state: 'partial', doubts: [finding] } : { state: 'clean', doubts: [] };
    },
    runSource: (operation, crop) => {
      const kind = 'generative' in operation ? 'paid' : 'inpaint' in operation ? operation.inpaint : 'op' in operation ? operation.op : 'other';
      calls.ran.push(kind);
      if (kind === 'paid') calls.paid.push(operation);
      else if (kind !== 'donor' && kind !== 'lama') throw new SourceUnavailableError('remove-mark', 'Not offered in this test.');
      const data = crop.data.slice();
      for (let y = 0; y < crop.height; y++) for (let x = 0; x < crop.width; x++) {
        const at = (y + crop.roi.y) * width + x + crop.roi.x;
        if (!mask[at]) continue;
        const tone = surround(at);
        data.set([tone, tone, tone, 255], (y * crop.width + x) * 4);
      }
      return { ...crop, data };
    },
  };
  return { input, calls };
}

const advisory = (trace: readonly RegionalRepairTraceEvent[]) => trace.filter(event => event.reason === MEASURED_FLAT_ADVISORY_NOTE);
const sourcesAfterFirstReview = (calls: ReturnType<typeof setup>['calls'], ranBeforeReview: number) => calls.ran.slice(ranBeforeReview);

it('delivers a featureless first draft Ready with the critic finding as receipt advice: no retry, repair turn, paid call or second review', async () => {
  const { input, calls } = setup('flat', stillThere(INSIDE));
  let ranAtReview = -1;
  const review = input.review;
  const outcome = await runLayerProgramFlow({ ...input, review: async (...args) => {
    if (ranAtReview < 0) ranAtReview = calls.ran.length;
    return review(...args);
  } });
  expect(advisory(calls.trace), 'the clean-first-draft rule ran').toHaveLength(1);
  expect(advisory(calls.trace)[0]).toMatchObject({ route: 'review-finding', layerId: 's1', admitted: false, stage: 'finding', witness: 'clean',
    reads: [expect.objectContaining({ draft: 'local', scores: expect.objectContaining({ retainedContour: 0, interiorHighPassStd: 0 }) })] });
  expect(calls.journal).toContain(MEASURED_FLAT_ADVISORY_NOTE);
  expect(calls.reviews).toBe(1);
  expect(calls.repairTurns).toBe(0);
  expect(calls.paid).toHaveLength(0);
  expect(sourcesAfterFirstReview(calls, ranAtReview)).toEqual([]);
  expect(outcome.status).toBe('completed');
  if (outcome.status !== 'completed') return;
  // The measured-false finding is advice in the receipt, not a doubt on the delivered draft: Ready, as main's second
  // review ended on t1.
  expect(outcome.verdict).toMatchObject({ state: 'clean', doubts: [] });
  expect(outcome.externalPhase).toBe('ready');
});

it('delivers the same bytes as a run whose critic accepts the first draft', async () => {
  const advised = setup('flat', stillThere(INSIDE));
  const accepted = setup('flat', null);
  const a = await runLayerProgramFlow(advised.input);
  const b = await runLayerProgramFlow(accepted.input);
  expect(a.status).toBe('completed');
  expect(b.status).toBe('completed');
  if (a.status !== 'completed' || b.status !== 'completed') return;
  expect(Buffer.from(a.execution.raster.data).equals(Buffer.from(b.execution.raster.data))).toBe(true);
  expect([a.externalPhase, a.exitCode]).toEqual([b.externalPhase, b.exitCode]);
  expect(advisory(accepted.calls.trace), 'an accepted draft never reaches the rule').toHaveLength(0);
});

it.each([
  ['a textured removal the witness calls clean', 'textured', stillThere(INSIDE), true],
  ['a finding outside the witnessed matte', 'flat', stillThere(OUTSIDE), true],
  ['a finding without a box', 'flat', stillThere(null), true],
  // Main ends this one without a ladder rung (a protected-detail finding is not the removal's to repair); the rule
  // still leaves it alone.
  ['a protected-detail finding', 'flat', stillThere(INSIDE, 'protected-detail'), false],
] as const)('%s keeps main\'s path', async (_label, surface, finding, ladder) => {
  const { input, calls } = setup(surface, finding);
  await runLayerProgramFlow(input);
  expect(advisory(calls.trace)).toHaveLength(0);
  if (ladder) expect(calls.repairTurns + calls.paid.length + calls.reviews - 1, 'main\'s ladder ran after the first review').toBeGreaterThan(0);
});

// A look verdict with an open (repairable) finding still starts main's ladder, so the rule applies; a look verdict with
// no open finding is delivered as it is on main (layerProgramFlow.test.ts 'keeps uncalibrated non-generative review
// findings advisory (look)' pins that case, and the rule does not reach it).
it('a look verdict whose open finding would start the ladder takes the rule', async () => {
  const { input, calls } = setup('flat', { ...stillThere(INSIDE), gating: false });
  const review = input.review;
  const outcome = await runLayerProgramFlow({ ...input, review: async (...args) => {
    const verdict = await review(...args);
    return verdict.state === 'partial' ? { ...verdict, state: 'look' } : verdict;
  } });
  expect(advisory(calls.trace)).toHaveLength(1);
  expect([calls.reviews, calls.repairTurns, calls.paid.length]).toEqual([1, 0, 0]);
  expect(outcome.status === 'completed' && outcome.externalPhase).toBe('ready');
});

// The live t1 replay shape: the critic's finding comes back uncalibrated (not gating) but the review failed the draft,
// so main's verdict is partial and the ladder runs.
it('a failed review whose finding is not gating still takes the rule on a featureless draft', async () => {
  const { input, calls } = setup('flat', { ...stillThere(INSIDE), gating: false });
  const outcome = await runLayerProgramFlow(input);
  expect(advisory(calls.trace)).toHaveLength(1);
  expect([calls.reviews, calls.repairTurns, calls.paid.length]).toEqual([1, 0, 0]);
  expect(outcome.status === 'completed' && outcome.externalPhase).toBe('ready');
});

// Review round 1 (opus, high): the rule checked only that the finding box was centred in the matte. The witness measures
// the matte alone, so a correct "logo still there" finding about remnants outside it was dropped and the draft with the
// remnants delivered Ready (exit 0). A finding box that reaches past the witnessed matte keeps main's path.
it('a finding box reaching past the witnessed matte keeps main\'s path: remnants outside the matte are not delivered Ready', async () => {
  const { input, calls } = setup('flat', stillThere(ACROSS), { leftover: true });
  const outcome = await runLayerProgramFlow(input);
  expect(advisory(calls.trace), 'the measurement does not cover the finding').toHaveLength(0);
  expect(calls.repairTurns + calls.paid.length + calls.reviews - 1, 'main\'s ladder ran after the first review').toBeGreaterThan(0);
  expect(outcome.status === 'completed' && outcome.externalPhase).not.toBe('ready');
});

// Review round 1 (opus, low): the still-present re-ask is skipped only when the clean-first-draft rule will deliver the
// draft at the decision point. Where the rule does not fire, the re-ask runs as on main.
it.each([
  ['the rule fires: no re-ask', stillThere(INSIDE), false, 1, 0],
  ['the rule does not fire: the re-ask runs', stillThere(ACROSS), true, 0, 1],
] as const)('still-present re-ask follows the decision-point rule (%s)', async (_label, finding, leftover, advised, reasked) => {
  const { input, calls } = setup('flat', finding, { leftover });
  await runLayerProgramFlow(input);
  expect(advisory(calls.trace)).toHaveLength(advised);
  expect(calls.ranksAfterReview > 0 ? 1 : 0, 'ranker calls after the first review (the re-ask)').toBe(reasked);
});
