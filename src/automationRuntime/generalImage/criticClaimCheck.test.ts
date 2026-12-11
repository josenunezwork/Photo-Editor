import { describe, expect, it } from 'vitest';
import type { CandidateRankInput, CandidateRankDecision, Doubt, Raster, Source, Verdict } from '@/lib/automation/generalImage/layerProgramTypes';
import type { RemovalDraftDefectWitness } from '@/lib/automation/generalImage/sources/removalFloorTrigger';
import {
  CLAIM_CHECK_MIN_CHANGED_FRACTION,
  isStillPresentClaim,
  measurementsContradictStillPresent,
  recheckStillPresentClaim,
  withoutContradictedClaims,
} from './criticClaimCheck';
import { runLayerProgramFlow, type LayerProgramFlowInput } from './layerProgramFlow';
import { createFixture, size } from './layerProgramFlow.unionPaid.fixture';

// ag-criticclaim: a reviewer "the target is still there" finding on a removal the measurements say worked is re-asked
// once, order-balanced, on the target alone. The notes below are the two recorded live critic replies of 2026-12-10
// (R09: intent/intent, R09b: edit-effect/what), with the brand name replaced.
const R09_NOTE = 'The overview-after image still shows the full ACME brand logo in the bottom-right corner. Crop-2\'s draft panel also shows the logo, so the target was not removed.';
const R09B_NOTE = 'The ACME brand logo is still in the bottom-right corner. The \'after\' overview and crop-2 both show the full wordmark and tagline unchanged, so the removal was not applied to the visible draft.';

const claim = (over: Partial<Doubt> = {}): Doubt => ({
  layerId: 's1', from: 'review', primitive: 'intent', about: 'intent', box: null, gating: true, severity: 'critical', note: R09_NOTE, ...over,
});

describe('isStillPresentClaim', () => {
  it('reads both recorded live false-fail shapes as still-present claims', () => {
    expect(isStillPresentClaim(claim())).toBe(true);
    expect(isStillPresentClaim(claim({ primitive: 'edit-effect', about: 'what', note: R09B_NOTE,
      box: { left: 7500, top: 9200, right: 9850, bottom: 9900 } }))).toBe(true);
  });

  it.each([
    ['a ghost', claim({ primitive: 'edit-effect', about: 'what', note: 'A faint ghost outline of the logo is still visible.' })],
    ['a partial leftover', claim({ primitive: 'edit-effect', about: 'what', note: 'Part of the tagline is still visible: the logo was only partially removed.' })],
    ['a seam finding', claim({ primitive: 'seam', about: 'what', note: 'The fill still shows a visible seam.' })],
    ['a surface finding', claim({ primitive: 'surface', about: 'what', note: 'The logo is still visible as a smudge.' })],
    ['an advisory finding', claim({ gating: false })],
    ['a measured doubt', claim({ from: 'measured' })],
    ['an unrelated intent finding', claim({ note: 'The edit recoloured the wrong panel.' })],
  ])('leaves %s alone', (_name, doubt) => {
    expect(isStillPresentClaim(doubt)).toBe(false);
  });
});

describe('measurementsContradictStillPresent', () => {
  const clean: RemovalDraftDefectWitness = { defect: false, kinds: [], scores: {} as RemovalDraftDefectWitness['scores'] };
  const effect = (changedFraction: number) => ({ mattePixels: 1000, changedPixels: changedFraction * 1000, changedFraction, meanDelta: 40, unchangedBox: null });

  it('needs a clean witness AND most of the matte changed', () => {
    expect(measurementsContradictStillPresent(clean, effect(0.9))).toBe(true);
    expect(measurementsContradictStillPresent(clean, effect(CLAIM_CHECK_MIN_CHANGED_FRACTION - 0.01))).toBe(false);
    expect(measurementsContradictStillPresent({ ...clean, defect: true, kinds: ['contour'] }, effect(0.9))).toBe(false);
    expect(measurementsContradictStillPresent({ ...clean, localHotspots: [{ kind: 'small-object', box: { x: 0, y: 0, width: 4, height: 4 }, score: 1, threshold: 0.5, advisory: true }] }, effect(0.9))).toBe(false);
    expect(measurementsContradictStillPresent(null, effect(0.9))).toBe(false);
    expect(measurementsContradictStillPresent(clean, undefined)).toBe(false);
  });
});

describe('recheckStillPresentClaim', () => {
  const W = 64, H = 64;
  const before: Raster = { width: W, height: H, data: new Uint8Array(W * H * 4).fill(240) };
  for (let y = 40; y < 56; y++) for (let x = 40; x < 60; x++) before.data.set([20, 20, 20, 255], (y * W + x) * 4);
  const draft: Raster = { width: W, height: H, data: new Uint8Array(W * H * 4).fill(240) };
  const alpha = new Uint8Array(24 * 20).fill(255);
  const matte = { roi: { x: 38, y: 38, width: 24, height: 20 }, alpha, band: new Uint8Array(0), reliable: true };
  const decide = (pick: (input: CandidateRankInput) => 'A' | 'B', rejected?: (input: CandidateRankInput) => ('A' | 'B')[]) => {
    const seen: CandidateRankInput[] = [];
    const rank = async (input: CandidateRankInput): Promise<CandidateRankDecision> => {
      seen.push(input);
      const winner = pick(input);
      return { winner, ranking: [winner, winner === 'A' ? 'B' : 'A'], reason: 'test', defectBox: null, ...(rejected ? { rejected: rejected(input) } : {}) };
    };
    return { rank, seen };
  };
  const draftLabel = (input: CandidateRankInput) => input.candidates.find(item => item.candidateId === 'draft')!.label as 'A' | 'B';
  const run = (rank: (input: CandidateRankInput) => Promise<CandidateRankDecision | null>) => recheckStillPresentClaim({
    before, draft, matte, layerId: 's1', request: 'Remove the corner logo.', rank, signal: new AbortController().signal,
  });

  it('disagrees only when the draft wins in both orders', async () => {
    const { rank, seen } = decide(draftLabel);
    expect(await run(rank)).toEqual({ disagrees: true, calls: 2 });
    // Both orders were asked, relative and pairwise, with the request and the 4x difference tile on one sheet.
    expect(seen.map(draftLabel)).toEqual(['A', 'B']);
    expect(seen.every(input => input.pairwise && input.intent.startsWith('Remove the corner logo. Pick the tile'))).toBe(true);
    expect(seen[0]!.contactSheet.width).toBeGreaterThan(3 * 64);
  });

  it('keeps the claim on a position-biased split, a rejected draft, a lost order or an error', async () => {
    expect((await run(decide(() => 'A').rank)).disagrees).toBe(false);
    expect((await run(decide(draftLabel, input => [draftLabel(input)]).rank)).disagrees).toBe(false);
    expect(await run(decide(input => draftLabel(input) === 'A' ? 'B' : 'A').rank)).toEqual({ disagrees: false, calls: 1 });
    expect(await run(async () => { throw new Error('offline'); })).toEqual({ disagrees: false, calls: 1 });
    expect(await run(async () => null)).toEqual({ disagrees: false, calls: 1 });
  });
});

describe('withoutContradictedClaims', () => {
  it('drops the finding and lets the state follow what is left', () => {
    const fail = claim();
    const advisory = claim({ primitive: 'surface', about: 'what', gating: false, note: 'Slight grain change.' });
    const verdict: Verdict = { state: 'partial', doubts: [fail] };
    expect(withoutContradictedClaims(verdict, new Set())).toBe(verdict);
    expect(withoutContradictedClaims(verdict, new Set([fail]))).toEqual({ state: 'clean', doubts: [] });
    expect(withoutContradictedClaims({ state: 'partial', doubts: [fail, advisory] }, new Set([fail]))).toEqual({ state: 'look', doubts: [advisory] });
    const other = claim({ layerId: 's2' });
    expect(withoutContradictedClaims({ state: 'partial', doubts: [fail, other] }, new Set([fail]))).toEqual({ state: 'partial', doubts: [other] });
  });
});

// The flow: the critic's first review says the removed mark is still there; later reviews are clean.
type Draft = 'clean' | 'flat-dark' | 'untouched';
type Ranker = 'draft' | 'position' | 'none';

async function flow(draft: Draft, ranker: Ranker, note = R09_NOTE, primitive: Doubt['primitive'] = 'intent') {
  const f = createFixture('single');
  const mask = f.masks.s1!;
  const reviews: number[] = [];
  const recheckCalls: CandidateRankInput[] = [];
  const otherRankCalls: CandidateRankInput[] = [];
  const repairs: string[] = [];
  const paid: Source[] = [];
  const rankLayerCandidates = async (input: CandidateRankInput): Promise<CandidateRankDecision> => {
    const recheck = input.intent.includes('Pick the tile in which nothing of the removed object is left');
    (recheck ? recheckCalls : otherRankCalls).push(input);
    const winner = ranker === 'draft' && recheck ? input.candidates.find(item => item.candidateId === 'draft')!.label as 'A' | 'B' : 'A';
    return { winner, ranking: [winner, winner === 'A' ? 'B' : 'A'], reason: 'test', defectBox: null };
  };
  const input: LayerProgramFlowInput = {
    ...f.flowInput,
    goal: 'Remove the thing.',
    ...(ranker === 'none' ? { rankLayerCandidates: undefined } : { rankLayerCandidates }),
    hasImageServiceCapacity: () => true,
    hasPaidComparisonCapacity: () => true,
    review: async () => {
      reviews.push(reviews.length);
      return reviews.length > 1 ? { state: 'clean', doubts: [] }
        : { state: 'partial', doubts: [claim({ primitive, about: primitive === 'intent' ? 'intent' : 'what', note })] };
    },
    propose: async context => {
      if (context.mode !== 'plan') repairs.push(context.mode);
      return context.mode === 'plan'
        ? { kind: 'layer-program-plan', queries: [], reframe: null, post: [],
          pre: [{ id: 's1', kind: 'patch', where: { part: 's1' }, detail: 'none', source: { op: 'remove-mark', params: { left: 0, top: 0, right: 10000, bottom: 10000 } } }],
          intent: [{ id: 'i-s1', layerId: 's1', say: 'Remove the logo.' }], summary: 'Remove the logo.' }
        : { kind: 'layer-program-cannot-meet', layerId: 's1', reason: 'Retain.', deliverBestDraft: true, summary: 'Retain.' };
    },
    runSource: (operation, crop) => {
      const isPaid = 'generative' in operation;
      if (isPaid) paid.push(operation);
      const data = crop.data.slice();
      if (draft === 'untouched' && !isPaid) return { ...crop, data };
      for (let y = 0; y < crop.height; y++) for (let x = 0; x < crop.width; x++) {
        const at = (y + crop.roi.y) * size.width + x + crop.roi.x;
        if (!mask[at] && !isPaid) continue;
        const tone = isPaid || draft === 'clean' ? 135 : 65;
        data.set([tone, tone, tone, 255], (y * crop.width + x) * 4);
      }
      return { ...crop, data };
    },
  };
  const outcome = await runLayerProgramFlow(input);
  const state = 'verdict' in outcome ? outcome.verdict?.state : undefined;
  console.info(`criticclaim draft=${draft} ranker=${ranker} primitive=${primitive}: status=${outcome.status} state=${state} reviews=${reviews.length} `
    + `recheck=${recheckCalls.length} otherRank=${otherRankCalls.length} repairs=${repairs.join(',') || '-'} paid=${paid.length}`);
  return { outcome, state, reviews: reviews.length, recheck: recheckCalls.length, repairs, paid: paid.length };
}

describe('the review intake in runLayerProgramFlow', () => {
  it.each(['intent', 'edit-effect'] as const)('drops a contradicted %s still-present claim on a clean removal: no repair, no paid call', async primitive => {
    const run = await flow('clean', 'draft', primitive === 'intent' ? R09_NOTE : R09B_NOTE, primitive);
    expect(run.recheck).toBe(2);
    expect(run.outcome.status).toBe('completed');
    expect(run.state).toBe('clean');
    expect(run.repairs).toEqual([]);
    expect(run.paid).toBe(0);
    expect(run.reviews).toBe(1);
    if (run.outcome.status === 'completed') expect(run.outcome.reviewCalls).toBe(3);
  });

  it('keeps the claim when the re-ask splits by position (today\'s path)', async () => {
    const run = await flow('clean', 'position');
    expect(run.recheck).toBe(2);
    expect(run.state === 'clean' && run.repairs.length === 0 && run.paid === 0).toBe(false);
  });

  it.each([
    ['a draft the witness flags (a real leftover)', 'flat-dark', R09_NOTE],
    ['an untouched target', 'untouched', R09_NOTE],
    ['a ghost finding', 'clean', 'A faint ghost outline of the logo is still visible in the corner.'],
  ] as const)('asks nothing more for %s', async (_name, draft, note) => {
    const run = await flow(draft, 'draft', note);
    expect(run.recheck).toBe(0);
  });

  it('asks nothing more without a ranker', async () => {
    const run = await flow('clean', 'none');
    expect(run.recheck).toBe(0);
    expect(run.state === 'clean' && run.repairs.length === 0).toBe(false);
  });
});
