import { afterEach, expect, it, vi } from 'vitest';
import * as paidPatchCompetition from '@/lib/automation/generalImage/sources/paidPatchCompetition';
import type { Doubt, Layer } from '@/lib/automation/generalImage/layerProgramTypes';
import { SourceUnavailableError } from '@/lib/automation/generalImage/sources';
import { runLayerProgramFlow, type LayerProgramFlowOutcome } from './layerProgramFlow';
import { createFixture, size } from './layerProgramFlow.unionPaid.fixture';

// Synthetic pixels only. The removal matte `s1` is rect(32, 30, 32, 10) on a 96 x 96 photo.
const removal: Extract<Layer, { kind: 'patch' }> = { id: 's1', kind: 'patch', where: { part: 's1' }, detail: 'none', source: { inpaint: 'donor' } };
const plan = { kind: 'layer-program-plan' as const, queries: [], reframe: null, post: [], pre: [removal],
  intent: [{ id: 'i-s1', layerId: 's1', say: 'Remove the cable.' }], summary: 'Remove the cable.' };
const surface: Doubt = { findingId: 'f1', layerId: 's1', primitive: 'surface', about: 'what', box: null, from: 'review', gating: true, repairable: true,
  note: 'dark ghost where the cable lay' };
const textured = (i: number) => 120 + (i * 7) % 31;
afterEach(() => { vi.restoreAllMocks(); });
const attemptsOf = (outcome: LayerProgramFlowOutcome) => JSON.stringify(outcome.program?.attempts.map(a => `${a.rung}/${a.outcome}/${a.reason ?? ''}`));

/**
 * `first`: what happens to the first paid draft ('refused' = the device guard throws, 'lost' = the showdown keeps the
 * local draft on a hard reason). `second`: the same for the second draft, or 'wins'. `mayRetry`: the host's answer.
 */
async function run(first: 'refused' | 'lost', second: 'refused' | 'lost' | 'wins', mayRetry: boolean | undefined) {
  let compared = 0;
  vi.spyOn(paidPatchCompetition, 'paidPatchWins').mockImplementation(async () => {
    compared++;
    const fate = paidAreas.length === 1 ? first : second;
    return fate === 'wins' ? { winner: 'paid', rankCalls: 0, reason: 'paid-measurably-better' } : { winner: 'local', rankCalls: 0, reason: 'paid-worse-residual' };
  });
  const f = createFixture('single');
  const mask = f.masks.s1!;
  for (let i = 0; i < mask.length; i++) {
    if (mask[i]) continue;
    const tone = textured(i);
    f.source.data.set([tone, tone + 3, tone - 5, 255], i * 4);
  }
  const paidAreas: number[] = [];
  const asked: number[] = [];
  const dropped: string[] = [];
  const outcome = await runLayerProgramFlow({
    ...f.flowInput,
    goal: 'Remove the white charging cable.',
    scene: { ...f.flowInput.scene, markRemoval: undefined, parts: [{ id: 's1', kind: 'mark', label: 'cable', reliable: true, box: { left: 3300, top: 3000, right: 6700, bottom: 4200 } }] },
    hasImageServiceCapacity: () => true,
    hasPaidComparisonCapacity: () => true,
    onRegionalRepairTrace: event => { if (event.stage === 'dropped') dropped.push(`${event.dropped!.exit}:${event.dropped!.branch}`); },
    ...(mayRetry === undefined ? {} : { maySendAnotherPaidCall: () => { asked.push(paidAreas.length); return mayRetry; } }),
    propose: async context => context.mode === 'plan' ? plan
      : { kind: 'layer-program-cannot-meet', layerId: 's1', reason: 'Retain the local result.', deliverBestDraft: true, summary: 'Retain result.' },
    review: async () => (compared > 0 && (paidAreas.length === 1 ? first : second) === 'wins' ? { state: 'clean', doubts: [] } : { state: 'partial', doubts: [surface] }),
    runSource: (operation, crop) => {
      const data = crop.data.slice();
      const paid = 'generative' in operation;
      if (paid) {
        paidAreas.push(crop.width * crop.height);
        if ((paidAreas.length === 1 ? first : second) === 'refused') throw new SourceUnavailableError('source:generative', 'The result changed the product’s hardware in the marked area.');
      }
      for (let y = 0; y < crop.height; y++) for (let x = 0; x < crop.width; x++) {
        const at = (y + crop.roi.y) * size.width + x + crop.roi.x;
        if (!mask[at]) continue;
        const v = textured(at);
        data.set(paid ? [124, 127, 119, 255] : [v, v + 3, v - 5, 255], (y * crop.width + x) * 4);
      }
      return { ...crop, data };
    },
  });
  const raster = 'execution' in outcome ? outcome.execution?.raster : undefined;
  let paidInside = 0;
  for (let i = 0; i < mask.length; i++) if (mask[i] && raster?.data[i * 4] === 124 && raster.data[i * 4 + 1] === 127) paidInside++;
  return { paidAreas, asked, dropped, paidShare: paidInside / mask.filter(Boolean).length, attempts: attemptsOf(outcome) };
}

it('keeps a removal to one paid call when the host does not admit another', async () => {
  for (const mayRetry of [undefined, false]) {
    for (const first of ['refused', 'lost'] as const) {
      const result = await run(first, 'wins', mayRetry);
      expect(result.paidAreas, `${first}/${mayRetry}: ${result.attempts}`).toHaveLength(1);
      expect(result.paidShare, result.attempts).toBeLessThan(0.1);
    }
  }
});

it('sends one second draft on a wider zone after a device refusal, and keeps it when it wins', async () => {
  const result = await run('refused', 'wins', true);
  expect(result.paidAreas, result.attempts).toHaveLength(2);
  expect(result.paidAreas[1]!, result.attempts).toBeGreaterThan(result.paidAreas[0]!);
  expect(result.paidShare, result.attempts).toBe(1);
});

it('sends one second draft after a showdown loss to the local draft, and keeps it when it wins', async () => {
  const result = await run('lost', 'wins', true);
  expect(result.paidAreas, result.attempts).toHaveLength(2);
  expect(result.paidAreas[1]!, result.attempts).toBeGreaterThan(result.paidAreas[0]!);
  expect(result.paidShare, result.attempts).toBe(1);
});

it('never sends a third draft: a second refusal or loss leaves the local draft', async () => {
  for (const [first, second] of [['refused', 'refused'], ['lost', 'lost'], ['refused', 'lost'], ['lost', 'refused']] as const) {
    const result = await run(first, second, true);
    expect(result.paidAreas, `${first}/${second}: ${result.attempts}`).toHaveLength(2);
    expect(result.paidShare, result.attempts).toBeLessThan(0.1);
    // The host was asked once, after the first draft failed.
    expect(result.asked, result.attempts).toEqual([1]);
  }
});

it('records which exit dropped each paid draft, and on which condition', async () => {
  expect((await run('refused', 'wins', false)).dropped).toEqual(['restore-incumbent:device-check']);
  expect((await run('lost', 'wins', false)).dropped).toEqual(['restore-incumbent:comparison']);
  expect((await run('refused', 'lost', true)).dropped).toEqual(['restore-incumbent:device-check', 'restore-incumbent:comparison']);
  expect((await run('lost', 'wins', true)).dropped).toEqual(['restore-incumbent:comparison']);
});
