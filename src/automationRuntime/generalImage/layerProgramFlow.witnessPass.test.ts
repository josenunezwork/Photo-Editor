import { describe, expect, it, vi } from 'vitest';
import * as draftSelection from '@/lib/automation/generalImage/sources/generatedDraftSelection';
import type { Doubt, Layer, Source } from '@/lib/automation/generalImage/layerProgramTypes';
import type { RegionalRepairTraceEvent } from '@/lib/automation/generalImage/types';
import { SourceUnavailableError } from '@/lib/automation/generalImage/sources/types';
import { projectWriteScope } from '@/lib/automation/generalImage/matteExpr';
import { runLayerProgramFlow, type LayerProgramFlowInput } from './layerProgramFlow';
import { createFixture, rect, size } from './layerProgramFlow.unionPaid.fixture';

const removal: Extract<Layer, { kind: 'patch' }> = { id: 's1', kind: 'patch', where: { part: 's1' }, detail: 'none', source: { inpaint: 'donor' } };
const plan = { kind: 'layer-program-plan' as const, reframe: null, post: [], pre: [removal],
  queries: [{ id: 's1', query: { kind: 'find' as const, noun: 'red SALE sticker', count: 'one' as const } }],
  intent: [{ id: 'i-s1', layerId: 's1', say: 'Remove the sticker.' }], summary: 'Remove the sticker.' };

const finding: Doubt = { findingId: 'f1', layerId: 's1', primitive: 'surface', about: 'what', box: null, from: 'review', gating: true,
  repairable: true, note: 'A faint outline of the sticker remains where it was removed.' };

function setup(opts: { ringDepth: number; regroundCore: Uint8Array | null; ring?: readonly [number, number]; reviewFinds?: boolean }) {
  const f = createFixture('single');
  const mask = rect(14, 14, 68, 68);
  f.masks.s1 = mask;
  const cores: Record<string, Uint8Array | null> = { s1: mask };
  const surround = (i: number) => 130 + ((i * 7) % 13) - 6;
  const width = size.width;
  const dIn = (i: number) => { const x = i % width, y = Math.floor(i / width); return Math.min(x - 14, 81 - x, y - 14, 81 - y); };
  for (let i = 0; i < mask.length; i++) {
    const tone = surround(i);
    f.source.data.set(mask[i] ? [200, 30, 40, 255] : [tone, tone - 10, tone - 25, 255], i * 4);
  }
  const calls = { paid: [] as Source[], trace: [] as RegionalRepairTraceEvent[], grounds: [] as boolean[] };
  const input: LayerProgramFlowInput = {
    ...f.flowInput,
    goal: 'Remove the red SALE sticker.',
    atlas: { ...f.flowInput.atlas, getMarkCore: (ref, _grid, roi) => {
      const core = 'part' in ref ? cores[ref.part] : undefined;
      return core ? roi ? projectWriteScope(core, size, size, roi) : core : null;
    } },
    scene: { ...f.flowInput.scene, markRemoval: true, parts: [
      { id: 's1', kind: 'object', label: 'sticker', reliable: true, box: { left: 1458, top: 1458, right: 8542, bottom: 8542 } }] },
    competitionConfig: { enabledKinds: { removal: true } },
    // A live scene model grows the removal fringe and keeps the grown matte as the core only for an on-device removal
    // source; re-grounding the paid program (a generative source) registers the plain mask instead.
    groundQuery: (query, _signal, context) => {
      calls.grounds.push(context?.removalTarget === true);
      cores.s1 = context?.removalTarget ? mask : opts.regroundCore;
      return { kind: 'resolved', id: query.id, reliable: true, unconfirmed: true as const, box: { left: 0, top: 0, right: 10000, bottom: 10000 } };
    },
    hasImageServiceCapacity: () => true,
    hasPaidComparisonCapacity: () => true,
    onRegionalRepairTrace: event => { calls.trace.push(event); },
    propose: async context => context.mode === 'plan' ? plan
      : { kind: 'layer-program-cannot-meet', layerId: 's1', reason: 'Retain the local result.', deliverBestDraft: true, summary: 'Retain result.' },
    review: async () => opts.reviewFinds && !calls.paid.length ? { state: 'partial', doubts: [finding] } : { state: 'clean', doubts: [] },
    runSource: (operation, crop) => {
      const kind = 'generative' in operation ? 'paid' : 'inpaint' in operation ? 'donor' : 'other';
      if (kind === 'paid') calls.paid.push(operation);
      else if (kind !== 'donor') throw new SourceUnavailableError('remove-mark', 'Patch synthesis is not offered when LaMa can inpaint the region.');
      const data = crop.data.slice();
      for (let y = 0; y < crop.height; y++) for (let x = 0; x < crop.width; x++) {
        const at = (y + crop.roi.y) * width + x + crop.roi.x;
        if (!mask[at]) continue;
        let tone = surround(at);
        if (kind === 'donor' && dIn(at) >= (opts.ring?.[0] ?? 0) && dIn(at) <= (opts.ring?.[1] ?? 1)) tone -= opts.ringDepth;
        data.set([tone, tone - 10, tone - 25, 255], (y * crop.width + x) * 4);
      }
      return { ...crop, data };
    },
  };
  return { input, calls };
}

const qualityTie = () => vi.spyOn(draftSelection, 'evaluateGeneratedVsLocalDraft').mockImplementation(() => {
  const signals = { retainedContour: null } as unknown as draftSelection.TruthFreeDraftSignals;
  return { winner: 'local', reason: 'no-measurable-improvement', improvement: 0.001, local: signals, paid: signals,
    localCandidateScore: {} as never, paidCandidateScore: {} as never };
});

const comparison = (trace: readonly RegionalRepairTraceEvent[]) => trace.find(event => event.stage === 'comparison');
const pass1 = (trace: readonly RegionalRepairTraceEvent[]) => trace.find(event => event.stage === 'pass-1');
const run = async (opts: Parameters<typeof setup>[0]) => {
  const spy = qualityTie();
  try {
    const { input, calls } = setup(opts);
    const outcome = await runLayerProgramFlow(input);
    const delivered = 'execution' in outcome ? outcome.execution?.outputDigest ?? null : null;
    return { calls, outcome, delivered };
  } finally { spy.mockRestore(); }
};
// The plain mask the paid program re-grounds to: 8 px inside the grown removal core.
const plain = rect(22, 22, 52, 52);

// Live w14/w15 backpack: the witness flagged the local draft at pass 1 (tonal ring 26%) and read the SAME draft clean
// at the paid-vs-local comparison. The paid program re-grounds its target without the removal context (a generative
// source takes no removal fringe), so the atlas core the comparison re-read on was not the core pass 1 flagged.
describe('the comparison judges the pass-1 witness read', () => {
  it('a planted tonal ring flagged at pass 1 is the defect the comparison weighs, on the same core and matte', async () => {
    const { calls } = await run({ ringDepth: 8, ring: [1, 1], regroundCore: plain });
    // Reach: the paid program was re-grounded without the removal context, onto the plain mask.
    expect(calls.grounds.slice(0, 2)).toEqual([true, false]);
    expect(calls.paid).toHaveLength(1);
    const first = pass1(calls.trace)!, compared = comparison(calls.trace)!;
    expect(first.witness).toMatch(/^escalate: tonal ring/);
    expect(first.reads?.map(read => read.kinds)).toEqual([['tonal-ring']]);
    expect(compared).toMatchObject({ admitted: true, witnessRead: 'pass-1', reason: expect.stringContaining('local-witness-defect (tonal-ring)') });
    // One measurement: the local read the comparison judged is the pass-1 read, kinds, scores, core and matte alike.
    expect(compared.reads?.[0]).toEqual(first.reads?.[0]);
    expect(compared.reads?.[1]).toMatchObject({ draft: 'paid', kinds: [], core: first.reads?.[0]?.core, matte: first.reads?.[0]?.matte });
  });

  it('reports every pass-1 kind at the comparison (seam and tonal ring), not the re-grounded subset', async () => {
    const { calls } = await run({ ringDepth: 8, ring: [0, 1], regroundCore: plain });
    const first = pass1(calls.trace)!, compared = comparison(calls.trace)!;
    expect(first.reads?.[0]?.kinds).toEqual(['seam', 'tonal-ring']);
    expect(compared.reads?.[0]?.kinds).toEqual(['seam', 'tonal-ring']);
    expect(compared.reason).toContain('local-witness-defect (seam, tonal-ring)');
  });

  it('receipt numbers: core and matte extent on the 0..10000 grid with pixel counts, no pixels or names', async () => {
    const { calls } = await run({ ringDepth: 8, ring: [1, 1], regroundCore: plain });
    const read = pass1(calls.trace)!.reads![0]!;
    // The 68x68 sticker at (14,14) on the 96x96 grid; the core is the grown removal core, the same mask here.
    expect(read.matte).toEqual({ box: { left: 1458, top: 1458, right: 8542, bottom: 8542 }, pixels: 68 * 68 });
    expect(read.core).toEqual(read.matte);
    expect(read.scores).toMatchObject({ tonalRingFraction: expect.any(Number), maskPixels: 68 * 68 });
    expect(Object.values(read.scores).every(value => value === null || typeof value === 'number' || typeof value === 'boolean')).toBe(true);
  });
});

// Main (9e8e96e4d) on the same inputs: the clean draft goes to review, the finding takes the regional call, and the
// comparison keeps the local draft on a quality tie. Its delivered digest and trace are pinned here.
const MAIN_DIGEST = '2e382f24472135ae4bed75745265c16a65319b3fb8084eaaf793622b195c06b7';
const MAIN_TRACE = [
  ['witness', 'pass-1', false, null, 'clean', 'The local draft shows no removal defect.'],
  ['review-finding', null, true, null, null, 'One regional image call inside the removal matte.'],
  ['review-finding', 'comparison', false, null, null, 'Paid vs local: local (no-measurable-improvement); contour local 0.0033880477205414233, paid 0.0033880477205414233; veto no.'],
  // Since 4bd7797a4 (a second paid draft after a showdown loss when the host admits it): the next finding asks again
  // and is refused, the layer's regional call spent. No paid call is added.
  ['review-finding', null, false, 'spent', null, 'This removal already used its regional image call.'],
];

describe('a draft the witness reads clean at pass 1 takes the same branch as on main', () => {
  it.each([['re-grounded core', plain], ['same core', rect(14, 14, 68, 68)]] as const)('%s', async (_name, regroundCore) => {
    const { calls, delivered } = await run({ ringDepth: 0, regroundCore, reviewFinds: true });
    expect(calls.paid).toHaveLength(1);
    expect(calls.trace.map(e => [e.route, e.stage ?? null, e.admitted, e.gate, e.witness ?? null, e.reason])).toEqual(MAIN_TRACE);
    expect(delivered).toBe(MAIN_DIGEST);
    // Nothing is carried: the comparison read the witness afresh, as main does.
    expect(comparison(calls.trace)?.witnessRead).toBe('comparison');
  });
});
