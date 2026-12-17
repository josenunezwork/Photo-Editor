import { afterEach, expect, it, vi } from 'vitest';
import * as paidPatchCompetition from '@/lib/automation/generalImage/sources/paidPatchCompetition';
import type { Doubt, Layer, Source } from '@/lib/automation/generalImage/layerProgramTypes';
import { exhaustedFindingTakesRegionalCall, localDraftIsInpaintOnly, reviewerDecidesPaidShowdown, runLayerProgramFlow, type LayerProgramFlowInput, type LayerProgramFlowOutcome } from './layerProgramFlow';
import { createFixture, size } from './layerProgramFlow.unionPaid.fixture';

// Synthetic pixels only. The removal matte `s1` is rect(32, 30, 32, 10) on a 96 x 96 photo.
const removal: Extract<Layer, { kind: 'patch' }> = { id: 's1', kind: 'patch', where: { part: 's1' }, detail: 'none', source: { inpaint: 'donor' } };
const plan = { kind: 'layer-program-plan' as const, queries: [], reframe: null, post: [], pre: [removal],
  intent: [{ id: 'i-s1', layerId: 's1', say: 'Remove the spoon.' }], summary: 'Remove the spoon.' };
const surface: Doubt = { findingId: 'f1', layerId: 's1', primitive: 'surface', about: 'what', box: null, from: 'review', gating: true, repairable: true,
  note: 'dark smeared residue where the spoon bowl was' };
const effect: Doubt = { ...surface, findingId: 'f2', primitive: 'edit-effect', note: 'shadow ghost along the handle' };
const textured = (i: number) => 120 + (i * 7) % 31;
afterEach(() => { vi.restoreAllMocks(); });
const attemptsOf = (outcome: LayerProgramFlowOutcome) => JSON.stringify(outcome.program?.attempts.map(a => `${a.rung}/${a.outcome}/${a.reason ?? ''}`));

it('a grouped turn whose named repair is rolled back still reaches the one regional call (live nb3remove: spoon, glasses)', async () => {
  // Live: the critic reported two findings on a LaMa removal; the grouped repair turn named a wider local fill for the
  // first and answered `cannot` on the second. The repair did not improve the draft and was rolled back, which left the
  // first finding exhausted and the second closed, so the flow stopped with the defect delivered and the paid call unspent.
  const f = createFixture('single');
  const mask = f.masks.s1!;
  for (let i = 0; i < mask.length; i++) {
    if (mask[i]) continue;
    const tone = textured(i);
    f.source.data.set([tone, tone + 3, tone - 5, 255], i * 4);
  }
  const dispatches: Source[] = [];
  const repairTurns: string[] = [];
  const { inpaintLamaAvailable: _lama, ...withoutLama } = f.flowInput.scene;
  const input: LayerProgramFlowInput = {
    ...f.flowInput,
    goal: 'Remove the spoon.',
    scene: { ...withoutLama, markRemoval: undefined, parts: [{ id: 's1', kind: 'mark', label: 'spoon', reliable: true, box: { left: 3300, top: 3000, right: 6700, bottom: 4200 } }] },
    // The ladder cannot offer the paid step before the planner's turn, as in the live runs.
    hasImageServiceCapacity: () => repairTurns.length > 0,
    hasPaidComparisonCapacity: () => true,
    propose: async context => {
      if (context.mode === 'plan') return plan;
      const open = context.repair?.openFindings;
      repairTurns.push(open ? 'grouped' : 'single');
      return open
        ? { kind: 'layer-program-repair-findings', summary: 'Refill the footprint from a same-photo donor.',
            decisions: open.map(item => item.findingId === 'f1'
              ? { findingId: item.findingId, decision: 'fix-with-operation' as const, operation: { queries: [], replacementLayers: [{ ...removal, where: { union: [{ part: 's1' }, { ring: { part: 's1' }, px: 2 }] } }], reframe: null } }
              : { findingId: item.findingId, decision: 'cannot' as const, reason: 'Same root cause as f1.' }) }
        : { kind: 'layer-program-cannot-meet', layerId: 's1', reason: 'Retain the local result.', deliverBestDraft: true, summary: 'Retain result.' };
    },
    // Every local draft keeps both findings; the paid draft is clean.
    review: async () => (dispatches.length === 0 ? { state: 'partial', doubts: [surface, effect] } : { state: 'clean', doubts: [] }),
    runSource: (operation, crop) => {
      const data = crop.data.slice();
      if ('generative' in operation) dispatches.push(operation);
      for (let y = 0; y < crop.height; y++) for (let x = 0; x < crop.width; x++) {
        const at = (y + crop.roi.y) * size.width + x + crop.roi.x;
        if (!('generative' in operation) && mask[at]) { const v = textured(at); data.set([v, v + 3, v - 5, 255], (y * crop.width + x) * 4); }
        else if ('generative' in operation && mask[at]) data.set([124, 127, 119, 255], (y * crop.width + x) * 4);
      }
      return { ...crop, data };
    },
  };
  const outcome = await runLayerProgramFlow(input);
  const attempts = attemptsOf(outcome);
  expect(repairTurns, attempts).toEqual(['grouped']);
  expect(outcome.program?.attempts.some(a => a.rung === 'model:repair-layer' && a.outcome === 'superseded'), attempts).toBe(true);
  expect(dispatches, attempts).toHaveLength(1);
});

it('an exhausted finding takes the regional call only after a free rung and before any paid rung', () => {
  expect(exhaustedFindingTakesRegionalCall(surface, new Set(['model:repair-findings']))).toBe(true);
  expect(exhaustedFindingTakesRegionalCall(surface, new Set())).toBe(false);
  expect(exhaustedFindingTakesRegionalCall(surface, new Set(['model:repair-findings', 'source:generative']))).toBe(false);
  expect(exhaustedFindingTakesRegionalCall(surface, new Set(['model:generative-source']))).toBe(false);
  expect(exhaustedFindingTakesRegionalCall({ ...surface, from: 'measured' }, new Set(['model:repair-layer']))).toBe(false);
  expect(exhaustedFindingTakesRegionalCall({ ...surface, primitive: 'protected-detail' }, new Set(['model:repair-layer']))).toBe(false);
  expect(exhaustedFindingTakesRegionalCall({ ...surface, primitive: 'seam', about: 'where' }, new Set(['host:touch-up-over']))).toBe(false);
  expect(exhaustedFindingTakesRegionalCall({ ...surface, primitive: 'seam', about: 'where' }, new Set(['host:adjust-matte:ring-expand']))).toBe(true);
});

it('names an inpaint-only local draft, which holds nothing recovered for the detail veto to keep', () => {
  const program = { ...plan, attempts: [] } as unknown as Parameters<typeof localDraftIsInpaintOnly>[0];
  expect(localDraftIsInpaintOnly(program, ['s1'])).toBe(true);
  const unmix = { ...program, pre: [{ ...removal, source: { op: 'remove-mark', params: { left: 0, top: 0, right: 10000, bottom: 10000 } } }] } as typeof program;
  expect(localDraftIsInpaintOnly(unmix, ['s1'])).toBe(false);
  expect(localDraftIsInpaintOnly(program, ['s1', 'missing'])).toBe(false);
  expect(localDraftIsInpaintOnly(program, [])).toBe(false);
});

// ── A soft showdown loss on a reviewer-failed draft goes to the reviewer (live nb3remove: watch cable) ──────────────
async function showdown(reason: string, paidReview: 'clean' | 'still-failing') {
  const paidWins = vi.spyOn(paidPatchCompetition, 'paidPatchWins').mockResolvedValue({ winner: 'local', rankCalls: 0, reason });
  const f = createFixture('single');
  const mask = f.masks.s1!;
  for (let i = 0; i < mask.length; i++) {
    if (mask[i]) continue;
    const tone = textured(i);
    f.source.data.set([tone, tone + 3, tone - 5, 255], i * 4);
  }
  let dispatched = 0;
  const outcome = await runLayerProgramFlow({
    ...f.flowInput,
    goal: 'Remove the white charging cable.',
    scene: { ...f.flowInput.scene, markRemoval: undefined, parts: [{ id: 's1', kind: 'mark', label: 'cable', reliable: true, box: { left: 3300, top: 3000, right: 6700, bottom: 4200 } }] },
    hasImageServiceCapacity: () => true,
    hasPaidComparisonCapacity: () => true,
    propose: async context => context.mode === 'plan' ? plan
      : { kind: 'layer-program-cannot-meet', layerId: 's1', reason: 'Retain the local result.', deliverBestDraft: true, summary: 'Retain result.' },
    review: async () => (dispatched === 0 || paidReview === 'still-failing' ? { state: 'partial', doubts: [surface] } : { state: 'clean', doubts: [] }),
    runSource: (operation, crop) => {
      const data = crop.data.slice();
      const paid = 'generative' in operation;
      if (paid) dispatched++;
      for (let y = 0; y < crop.height; y++) for (let x = 0; x < crop.width; x++) {
        const at = (y + crop.roi.y) * size.width + x + crop.roi.x;
        if (!mask[at]) continue;
        const v = paid ? 124 : textured(at);
        data.set(paid ? [124, 127, 119, 255] : [v, v + 3, v - 5, 255], (y * crop.width + x) * 4);
      }
      return { ...crop, data };
    },
  });
  const raster = 'execution' in outcome ? outcome.execution?.raster : undefined;
  let paidInside = 0;
  for (let i = 0; i < mask.length; i++) if (mask[i] && raster?.data[i * 4] === 124 && raster.data[i * 4 + 1] === 127) paidInside++;
  return { dispatched, compared: paidWins.mock.calls.length, paidShare: paidInside / mask.filter(Boolean).length, attempts: attemptsOf(outcome) };
}

it('sends a soft showdown loss on a reviewer-failed draft to the reviewer, who keeps the paid patch it finds clean', async () => {
  const result = await showdown('no-measurable-improvement', 'clean');
  expect(result, result.attempts).toMatchObject({ dispatched: 1, compared: 1, paidShare: 1 });
});

it('rolls that paid patch back when the review does not rank it better', async () => {
  const result = await showdown('seam-regressed', 'still-failing');
  expect(result, result.attempts).toMatchObject({ dispatched: 1, compared: 1 });
  // The local fill's texture passes through the paid tone on a few pixels; the paid patch itself is gone.
  expect(result.paidShare, result.attempts).toBeLessThan(0.1);
});

it('keeps a hard showdown loss with the measured result', async () => {
  const result = await showdown('retained-mark-contour', 'clean');
  expect(result, result.attempts).toMatchObject({ dispatched: 1, compared: 1 });
  expect(result.paidShare, result.attempts).toBeLessThan(0.1);
});

it('lets the reviewer decide only reviewer-route calls and only soft outcomes', () => {
  expect(reviewerDecidesPaidShowdown('review-finding', 'no-measurable-improvement')).toBe(true);
  expect(reviewerDecidesPaidShowdown('review-finding', 'seam-regressed')).toBe(true);
  expect(reviewerDecidesPaidShowdown('witness', 'no-measurable-improvement')).toBe(false);
  expect(reviewerDecidesPaidShowdown(undefined, 'no-measurable-improvement')).toBe(false);
  for (const hard of ['hard-check-failed', 'identical-to-local', 'no-op-on-source', 'landmark-corrupted', 'hallucination-flagged', 'retained-mark-contour', 'mark-removal-regressed', 'residual-ink-chroma', 'detail-retention veto', 'measured checks failed']) {
    expect(reviewerDecidesPaidShowdown('review-finding', hard), hard).toBe(false);
  }
});
