import { afterEach, describe, expect, it, vi } from 'vitest';
import * as paidPatchCompetition from '@/lib/automation/generalImage/sources/paidPatchCompetition';
import type { Doubt, Layer, NormRect, Verdict } from '@/lib/automation/generalImage/layerProgramTypes';
import { runLayerProgramFlow, type LayerProgramFlowOutcome } from './layerProgramFlow';
import { createFixture, size } from './layerProgramFlow.unionPaid.fixture';

// The reviewer-decided paid showdown (lane g-reviewerpath). Live g-nearmiss short-2 (watch, "Remove the white charging
// cable", 2026-12-09): the measured showdown kept the local LaMa draft on `no-measurable-improvement`, the critic then
// read the paid draft as 1 major + 1 minor surface finding and the local draft as 4 majors, and the paid draft was still
// rolled back. A $0 replay of the frozen critic replies through the production calibration showed why: `surface` gates
// on a patch-generative layer and advises on a patch-inpaint one, so the paid draft carried 2 gating findings to the
// local draft's 0. Synthetic pixels only; the removal matte `s1` is rect(32, 30, 32, 10) on a 96 x 96 photo.

const removal: Extract<Layer, { kind: 'patch' }> = { id: 's1', kind: 'patch', where: { part: 's1' }, detail: 'none', source: { inpaint: 'donor' } };
const plan = { kind: 'layer-program-plan' as const, queries: [], reframe: null, post: [], pre: [removal],
  intent: [{ id: 'i-s1', layerId: 's1', say: 'Remove the cable.' }], summary: 'Remove the cable.' };
const textured = (i: number) => 120 + (i * 7) % 31;
const box = (x: number, y: number, w: number, h: number): NormRect => ({ left: Math.round(x / size.width * 10_000),
  top: Math.round(y / size.height * 10_000), right: Math.round((x + w) / size.width * 10_000), bottom: Math.round((y + h) / size.height * 10_000) });
const finding = (findingId: string, primitive: Doubt['primitive'], severity: 'minor' | 'major' | 'critical', gating: boolean, at: NormRect | null): Doubt =>
  ({ findingId, layerId: 's1', primitive, about: 'what', box: at, from: 'review', gating, repairable: true, severity, note: `${severity} ${primitive}` });

// The critic's reading as the production calibration turns it into doubts: local (patch-inpaint) findings advise, paid
// (patch-generative) surface findings gate.
const LOCAL_FOUR_MAJORS: readonly Doubt[] = [
  finding('f1', 'edit-effect', 'major', false, box(34, 31, 6, 4)), finding('f2', 'edit-effect', 'major', false, box(50, 32, 6, 4)),
  finding('f3', 'surface', 'major', false, box(40, 30, 14, 8)), finding('f4', 'surface', 'major', false, box(36, 32, 10, 6)),
];
const PAID_NEAR_MISS: readonly Doubt[] = [
  finding('p1', 'surface', 'major', true, box(44, 34, 3, 3)), finding('p2', 'surface', 'minor', true, box(56, 33, 3, 3)),
];
const PAID_PROTECTED: readonly Doubt[] = [finding('p3', 'protected-detail', 'minor', true, box(44, 34, 3, 3))];

afterEach(() => { vi.restoreAllMocks(); });
const attemptsOf = (outcome: LayerProgramFlowOutcome) => JSON.stringify(outcome.program?.attempts.map(a => `${a.rung}/${a.outcome}/${a.reason ?? ''}`));

async function showdown(winner: 'local' | 'paid', reason: string, paidDoubts: readonly Doubt[], localDoubts: readonly Doubt[] = LOCAL_FOUR_MAJORS) {
  const paidWins = vi.spyOn(paidPatchCompetition, 'paidPatchWins').mockResolvedValue({ winner, rankCalls: 0, reason });
  const f = createFixture('single');
  const mask = f.masks.s1!;
  for (let i = 0; i < mask.length; i++) {
    if (mask[i]) continue;
    const tone = textured(i);
    f.source.data.set([tone, tone + 3, tone - 5, 255], i * 4);
  }
  let dispatched = 0;
  const nearMissAsks = vi.fn(() => false);
  const reviews: Verdict['state'][] = [];
  const outcome = await runLayerProgramFlow({
    ...f.flowInput,
    goal: 'Remove the white charging cable.',
    scene: { ...f.flowInput.scene, markRemoval: undefined, parts: [{ id: 's1', kind: 'mark', label: 'cable', reliable: true, box: { left: 3300, top: 3000, right: 6700, bottom: 4200 } }] },
    hasImageServiceCapacity: () => true,
    hasPaidComparisonCapacity: () => true,
    mayRefineNearMiss: nearMissAsks,
    propose: async context => context.mode === 'plan' ? plan
      : { kind: 'layer-program-cannot-meet', layerId: 's1', reason: 'Retain the local result.', deliverBestDraft: true, summary: 'Retain result.' },
    review: async () => {
      const verdict: Verdict = dispatched === 0 ? { state: 'look', doubts: localDoubts }
        : { state: paidDoubts.some(d => d.gating) ? 'partial' : 'look', doubts: paidDoubts };
      reviews.push(verdict.state);
      return verdict;
    },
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
  const attempts = attemptsOf(outcome);
  console.log(`[reviewer-path] ${winner}/${reason}: dispatched=${dispatched} compared=${paidWins.mock.calls.length} reviews=${reviews.join(',')} `
    + `paidShare=${(paidInside / mask.filter(Boolean).length).toFixed(2)} nearMissAsks=${nearMissAsks.mock.calls.length} attempts=${attempts}`);
  return { dispatched, compared: paidWins.mock.calls.length, paidShare: paidInside / mask.filter(Boolean).length,
    nearMissAsks: nearMissAsks.mock.calls.length, attempts };
}

describe('reviewer-decided paid showdown on the real flow', () => {
  it('short-2 shape: the critic reads paid 1 major + 1 minor against local 4 majors, so the paid draft stands and reaches the near-miss hook', async () => {
    const result = await showdown('local', 'no-measurable-improvement', PAID_NEAR_MISS);
    expect(result, result.attempts).toMatchObject({ dispatched: 1, compared: 1, paidShare: 1 });
    expect(result.nearMissAsks, result.attempts).toBeGreaterThan(0);
  });

  it('a paid draft with a gating protected-detail finding still rolls back to the local draft', async () => {
    const result = await showdown('local', 'no-measurable-improvement', PAID_PROTECTED);
    expect(result, result.attempts).toMatchObject({ dispatched: 1, compared: 1, nearMissAsks: 0 });
    expect(result.paidShare, result.attempts).toBeLessThan(0.1);
  });

  it('measured-decided path unchanged: a paid draft that won the showdown stands with the same review', async () => {
    const result = await showdown('paid', 'object-outline-removed', PAID_NEAR_MISS);
    expect(result, result.attempts).toMatchObject({ dispatched: 1, compared: 1, paidShare: 1 });
    expect(result.nearMissAsks, result.attempts).toBeGreaterThan(0);
  });

  it('a hard showdown loss is still dropped before the reviewer sees it', async () => {
    const result = await showdown('local', 'retained-mark-contour', PAID_NEAR_MISS);
    // The one ask is the second draft's, for the turn's second try (draft ADR eng-secondtry); the host says no here.
    expect(result, result.attempts).toMatchObject({ dispatched: 1, compared: 1, nearMissAsks: 1 });
    expect(result.paidShare, result.attempts).toBeLessThan(0.1);
  });

  // Post-check g-reviewerpath (2026-12-09): the same ordering gaps, each at the flow boundary.
  it('M1: a paid draft with a critical gating surface finding rolls back against three advisory majors', async () => {
    const local = [finding('f1', 'edit-effect', 'major', false, box(34, 31, 6, 4)), finding('f2', 'edit-effect', 'major', false, box(50, 32, 6, 4)),
      finding('f3', 'seam', 'major', false, box(40, 30, 14, 8))];
    const result = await showdown('local', 'no-measurable-improvement', [finding('p1', 'surface', 'critical', true, box(44, 34, 3, 3))], local);
    expect(result, result.attempts).toMatchObject({ dispatched: 1, compared: 1, nearMissAsks: 0 });
    expect(result.paidShare, result.attempts).toBeLessThan(0.1);
  });

  it('M2: a paid draft the critic fails on intent rolls back against two surface majors', async () => {
    const local = [finding('f3', 'surface', 'major', false, box(40, 30, 14, 8)), finding('f4', 'surface', 'major', false, box(36, 32, 10, 6))];
    const result = await showdown('local', 'no-measurable-improvement', [finding('p1', 'intent', 'major', false, box(44, 34, 3, 3))], local);
    expect(result, result.attempts).toMatchObject({ dispatched: 1, compared: 1, nearMissAsks: 0 });
    expect(result.paidShare, result.attempts).toBeLessThan(0.1);
  });

  it('M3: a new protected-detail finding on the paid draft rolls back even when the local draft has one of its own', async () => {
    const local = [finding('f1', 'protected-detail', 'major', false, box(60, 20, 4, 4)), finding('f2', 'edit-effect', 'major', false, box(50, 32, 6, 4))];
    const paid = [finding('p3', 'protected-detail', 'minor', false, box(44, 34, 3, 3)), finding('p2', 'surface', 'minor', true, box(56, 33, 3, 3))];
    const result = await showdown('local', 'no-measurable-improvement', paid, local);
    expect(result, result.attempts).toMatchObject({ dispatched: 1, compared: 1, nearMissAsks: 0 });
    expect(result.paidShare, result.attempts).toBeLessThan(0.1);
  });
});
