import { afterEach, expect, it, vi } from 'vitest';
import * as paidPatchCompetition from '@/lib/automation/generalImage/sources/paidPatchCompetition';
import * as measuredVerification from '@/lib/automation/generalImage/measuredVerification';
import type { Doubt, Layer, Source } from '@/lib/automation/generalImage/layerProgramTypes';
import { buildLayerProgramOperationRaster, renderLayerProgramPublication } from '@/lib/automation/generalImage/layerProgramKeep';
import { runLayerProgramFlow, type LayerProgramFlowInput, type LayerProgramFlowOutcome } from './layerProgramFlow';
import { createFixture, size } from './layerProgramFlow.unionPaid.fixture';

// Synthetic pixels only. The removal matte `s1` is rect(32, 30, 32, 10) on a 96 x 96 photo.
const removal: Extract<Layer, { kind: 'patch' }> = { id: 's1', kind: 'patch', where: { part: 's1' }, detail: 'none', source: { inpaint: 'donor' } };
const plan = { kind: 'layer-program-plan' as const, queries: [], reframe: null, post: [], pre: [removal],
  intent: [{ id: 'i-s1', layerId: 's1', say: 'Remove the cable.' }], summary: 'Remove the cable.' };
const finding: Doubt = { findingId: 'f1', layerId: 's1', primitive: 'surface', about: 'what', box: null, from: 'review', gating: true, repairable: true,
  note: 'cable left as flat brown silhouette' };
const textured = (i: number) => 120 + (i * 7) % 31;
afterEach(() => { vi.restoreAllMocks(); });

const attemptsOf = (outcome: LayerProgramFlowOutcome) => JSON.stringify(outcome.program?.attempts.map(a => `${a.rung}/${a.outcome}/${a.reason ?? ''}`));

function setup(overrides: Partial<LayerProgramFlowInput> = {}) {
  const f = createFixture('single');
  const mask = f.masks.s1!;
  for (let i = 0; i < mask.length; i++) {
    if (mask[i]) continue;
    const tone = textured(i);
    f.source.data.set([tone, tone + 3, tone - 5, 255], i * 4);
  }
  const dispatches: Source[] = [];
  const input: LayerProgramFlowInput = {
    ...f.flowInput,
    goal: 'Remove the white charging cable.',
    scene: { ...f.flowInput.scene, markRemoval: undefined, parts: [{ id: 's1', kind: 'mark', label: 'cable', reliable: true, box: { left: 3300, top: 3000, right: 6700, bottom: 4200 } }] },
    hasImageServiceCapacity: () => true,
    hasPaidComparisonCapacity: () => true,
    propose: async context => context.mode === 'plan' ? plan
      : { kind: 'layer-program-cannot-meet', layerId: 's1', reason: 'Retain the local result.', deliverBestDraft: true, summary: 'Retain result.' },
    review: async () => (dispatches.length === 0 ? { state: 'partial', doubts: [finding] } : { state: 'clean', doubts: [] }),
    runSource: (operation, crop) => {
      const data = crop.data.slice();
      if ('generative' in operation) dispatches.push(operation);
      for (let y = 0; y < crop.height; y++) for (let x = 0; x < crop.width; x++) {
        const at = (y + crop.roi.y) * size.width + x + crop.roi.x;
        // The local fill continues the surround's texture, so the pass-1 witness passes it and the critic decides.
        if (!('generative' in operation) && mask[at]) { const v = textured(at); data.set([v, v + 3, v - 5, 255], (y * crop.width + x) * 4); }
        else if ('generative' in operation && mask[at]) data.set([124, 127, 119, 255], (y * crop.width + x) * 4);
      }
      return { ...crop, data };
    },
    ...overrides,
  };
  return { f, mask, input, dispatches };
}

it('a paid winner is not rolled back by the mark-removal regression measure (w15-mug)', async () => {
  // Live w15-mug: the paid patch won the measured paid comparison, then the mark-removal regression measure (which
  // reads "pixels returned to the source" as a lost removal) superseded it. Its texture sibling already skips paid
  // candidates. The measure is forced to report a regression so the test reads only the guard.
  const regression = vi.spyOn(measuredVerification, 'measureMarkRemovalRegression')
    .mockReturnValue({ clearedPixels: 320, revertedFraction: 0.6, meanClearanceRatio: 0.4, regressed: true });
  const paidWins = vi.spyOn(paidPatchCompetition, 'paidPatchWins')
    .mockResolvedValue({ winner: 'paid', rankCalls: 0, reason: 'paid-measurably-better' });
  try {
    const { input, mask, dispatches } = setup();
    const outcome = await runLayerProgramFlow(input);
    expect(dispatches).toHaveLength(1);
    const attempts = attemptsOf(outcome);
    expect(paidWins, 'the paid patch was compared with the local draft and won').toHaveBeenCalledOnce();
    expect(outcome.program?.attempts.some(a => a.rung === 'source:generative' && a.outcome === 'superseded'), attempts).toBe(false);
    const raster = 'execution' in outcome ? outcome.execution?.raster : undefined;
    let paidInside = 0;
    for (let i = 0; i < mask.length; i++) if (mask[i] && raster?.data[i * 4] === 124) paidInside++;
    expect(paidInside, attempts).toBe(mask.filter(Boolean).length);
  } finally {
    regression.mockRestore();
    paidWins.mockRestore();
  }
});

it('a grouped turn that declared every finding cannot gets no second repair turn after its paid call is rolled back (w15-mug)', async () => {
  // Live w15-mug turn[4]: the grouped repair turn answered `cannot` on every open finding, the primary finding took
  // the one paid call, the paid draft was superseded, and the flow asked the planner again (+10 s, ~25k tokens) only to
  // hear cannot-meet. The paid call was that finding's last rung.
  const seam: Doubt = { ...finding, findingId: 'f2', primitive: 'seam', note: 'visible patch boundary' };
  const repairTurns: string[] = [];
  const { input, dispatches } = setup({
    review: async () => ({ state: 'partial', doubts: [finding, seam] }),
    // The ladder cannot offer the paid step itself until the grouped turn has run, so the planner is asked first,
    // as in the live run; the grouped turn's `cannot` then routes the primary finding to the one paid call.
    hasImageServiceCapacity: () => repairTurns.length > 0,
    propose: async context => {
      if (context.mode === 'plan') return plan;
      repairTurns.push(context.repair?.openFindings ? 'grouped' : 'single');
      const open = context.repair?.openFindings;
      return open
        ? { kind: 'layer-program-repair-findings', summary: 'Nothing local can rebuild this surface.',
            decisions: open.map(item => ({ findingId: item.findingId, decision: 'cannot' as const, reason: 'No local source has this texture.' })) }
        : { kind: 'layer-program-cannot-meet', layerId: 's1', reason: 'Retain the local result.', deliverBestDraft: true, summary: 'Retain result.' };
    },
  });
  const local = input.runSource!;
  // The paid patch leaves the cable in place, so it loses the paid comparison and the local draft is restored.
  // No LaMa on this runtime: the free rung left is the planner's turn.
  const { inpaintLamaAvailable: _lama, ...withoutLama } = input.scene;
  const outcome = await runLayerProgramFlow({ ...input, scene: withoutLama, runSource: (operation, crop, ...rest) => {
    if (!('generative' in operation)) return local(operation, crop, ...rest);
    dispatches.push(operation);
    return { ...crop, data: crop.data.slice() };
  } });
  const attempts = attemptsOf(outcome);
  expect(dispatches, attempts).toHaveLength(1);
  expect(outcome.program?.attempts.some(a => a.rung === 'source:generative' && a.outcome === 'superseded'), attempts).toBe(true);
  expect(repairTurns, attempts).toEqual(['grouped']);
});

// ── One $0 local touch-up after a paid draft (live C1: w15-watch, w13-watch, w6-watch) ──────────────────────────
// The paid patch fills the matte but leaves a dark smudge in columns 40..47 (rows 30..39). The critic boxes it.
const SMUDGE = { x: 40, y: 30, width: 8, height: 10 };
// A soft, slightly darker blotch: close enough to the fill that the paid patch still wins the paid comparison.
const SMUDGE_TONE = 112;
const inRect = (rect: typeof SMUDGE, at: number) => {
  const x = at % size.width, y = Math.floor(at / size.width);
  return x >= rect.x && y >= rect.y && x < rect.x + rect.width && y < rect.y + rect.height;
};
const toNorm = (rect: typeof SMUDGE) => ({ left: Math.round(rect.x / size.width * 10_000), top: Math.round(rect.y / size.height * 10_000),
  right: Math.round((rect.x + rect.width) / size.width * 10_000), bottom: Math.round((rect.y + rect.height) / size.height * 10_000) });
const smudge: Doubt = { findingId: 'f9', layerId: 's1', primitive: 'surface', about: 'what', box: toNorm(SMUDGE), from: 'review', gating: true,
  repairable: true, note: 'Slight smudged, blotchy texture where the plug was removed.' };

function postPaidRun(options: Readonly<{ findings?: readonly Doubt[]; touchMatte?: typeof SMUDGE; afterTouch?: 'clean' | 'same' }> = {}) {
  const { input, f, mask, dispatches } = setup();
  // These tests start from a paid draft that won the paid comparison (as live w15-watch's did).
  vi.spyOn(paidPatchCompetition, 'paidPatchWins').mockResolvedValue({ winner: 'paid', rankCalls: 0, reason: 'paid-measurably-better' });
  const sources: string[] = [];
  const touchMatte = options.touchMatte ?? SMUDGE;
  const touchMask = new Uint8Array(mask.length).map((_, at) => inRect(touchMatte, at) ? 255 : 0);
  const atlas = { ...input.atlas,
    getMask: (ref: Parameters<typeof input.atlas.getMask>[0], grid: Parameters<typeof input.atlas.getMask>[1], roi?: Parameters<typeof input.atlas.getMask>[2]) =>
      'part' in ref && ref.part.startsWith('s1_touchup_') ? (roi ? cropMask(touchMask, roi) : touchMask) : input.atlas.getMask(ref, grid, roi),
  };
  const run = runLayerProgramFlow({ ...input, atlas,
    review: async ({ after }) => {
      if (dispatches.length === 0) return { state: 'partial', doubts: [finding] };
      // The critic sees the smudge while it is there.
      const at = (SMUDGE.y + 4) * size.width + SMUDGE.x + 3;
      const smudged = after.data[at * 4] === SMUDGE_TONE;
      if (smudged || options.afterTouch === 'same') return { state: 'partial', doubts: [...(options.findings ?? [smudge])] };
      return { state: 'clean', doubts: [] };
    },
    runSource: (operation, crop) => {
      sources.push('generative' in operation ? 'generative' : JSON.stringify(operation));
      if ('generative' in operation) dispatches.push(operation);
      const data = crop.data.slice();
      // The local fills (the first draft and the touch-up) continue the surround's texture; the runner clips each to
      // its own matte.
      for (let y = 0; y < crop.height; y++) for (let x = 0; x < crop.width; x++) {
        const at = (y + crop.roi.y) * size.width + x + crop.roi.x;
        const o = (y * crop.width + x) * 4;
        if ('generative' in operation) { if (mask[at]) data.set(inRect(SMUDGE, at) ? [SMUDGE_TONE, SMUDGE_TONE + 2, SMUDGE_TONE - 4, 255] : [124, 127, 119, 255], o); }
        else if (mask[at] || touchMask[at]) { const v = textured(at); data.set([v, v + 3, v - 5, 255], o); }
      }
      return { ...crop, data };
    },
  });
  return { run, f, mask, dispatches, sources };
}

function cropMask(mask: Uint8Array, roi: Readonly<{ x: number; y: number; width: number; height: number }>) {
  const out = new Uint8Array(roi.width * roi.height);
  for (let y = 0; y < roi.height; y++) for (let x = 0; x < roi.width; x++) out[y * roi.width + x] = mask[(y + roi.y) * size.width + x + roi.x]!;
  return out;
}

it('a paid draft with one small smudge in its zone takes one $0 local touch-up and finishes clean, with no second paid call', async () => {
  const { run, mask, dispatches, sources, f } = postPaidRun();
  const outcome = await run;
  const attempts = attemptsOf(outcome);
  expect(dispatches, attempts).toHaveLength(1);
  expect(outcome.status, attempts).toBe('completed');
  expect('verdict' in outcome && outcome.verdict?.state, attempts).toBe('clean');
  const afterPaid = sources.slice(sources.indexOf('generative') + 1);
  expect(afterPaid, attempts).toEqual([JSON.stringify({ inpaint: 'donor' })]);
  expect(outcome.program?.attempts.filter(a => a.rung === 'host:touch-up-over' && a.outcome === 'applied'), attempts).toHaveLength(1);
  const execution = 'execution' in outcome ? outcome.execution! : null;
  // The draft, and the Keep publication replayed from its program steps, write the touch-up only inside the defect
  // box and the paid zone; the paid fill and the photo around it are unchanged.
  const kept = renderLayerProgramPublication(f.source, buildLayerProgramOperationRaster(execution!).programSteps!).after;
  for (const [name, raster] of [['draft', execution!.raster], ['keep', kept]] as const) {
    for (let i = 0; i < mask.length; i++) {
      const px = Array.from(raster.data.subarray(i * 4, i * 4 + 4));
      if (inRect(SMUDGE, i)) expect(px[0], `${name} smudge pixel ${i}`).toBe(textured(i));
      else if (mask[i]) expect(px, `${name} paid pixel ${i}`).toEqual([124, 127, 119, 255]);
      else expect(px, `${name} photo pixel ${i}`).toEqual(Array.from(f.source.data.subarray(i * 4, i * 4 + 4)));
    }
  }
});

it('a touch-up matte wider than the defect box is rolled back before review and the paid draft stands', async () => {
  // Adversarial neighbour: the grounded touch-up spills over the whole cable matte and onto the photo around it.
  const { run, mask, dispatches, f } = postPaidRun({ touchMatte: { x: 28, y: 26, width: 40, height: 18 } });
  const outcome = await run;
  const attempts = attemptsOf(outcome);
  expect(dispatches).toHaveLength(1);
  expect(outcome.program?.attempts.some(a => a.rung === 'host:touch-up-over' && a.outcome === 'superseded'
    && /outside the paid patch/.test(a.reason ?? '')), attempts).toBe(true);
  expect('verdict' in outcome && outcome.verdict?.state, attempts).toBe('partial');
  const raster = 'execution' in outcome ? outcome.execution!.raster : null;
  for (let i = 0; i < mask.length; i++) {
    const px = Array.from(raster!.data.subarray(i * 4, i * 4 + 4));
    if (inRect(SMUDGE, i)) expect(px[0]).toBe(SMUDGE_TONE);
    else if (mask[i]) expect(px).toEqual([124, 127, 119, 255]);
    else expect(px).toEqual(Array.from(f.source.data.subarray(i * 4, i * 4 + 4)));
  }
});

it('a touch-up the critic still faults is rolled back to the paid draft, and no further rung runs', async () => {
  const { run, dispatches, sources } = postPaidRun({ afterTouch: 'same' });
  const outcome = await run;
  const attempts = attemptsOf(outcome);
  expect(dispatches).toHaveLength(1);
  expect(sources.slice(sources.indexOf('generative') + 1), attempts).toHaveLength(1);
  expect(outcome.program?.attempts.some(a => a.rung === 'host:touch-up-over' && a.outcome === 'superseded'), attempts).toBe(true);
  const raster = 'execution' in outcome ? outcome.execution!.raster : null;
  expect(raster!.data[((SMUDGE.y + 4) * size.width + SMUDGE.x + 3) * 4]).toBe(SMUDGE_TONE);
});

it.each([
  ['a finding over most of the paid zone', [{ ...smudge, box: toNorm({ x: 30, y: 28, width: 36, height: 14 }) }]],
  ['a measured finding', [{ ...smudge, from: 'measured' as const }]],
  ['a finding about where, not what', [{ ...smudge, about: 'where' as const }]],
  ['a finding outside the paid zone', [{ ...smudge, box: toNorm({ x: 4, y: 70, width: 8, height: 8 }) }]],
  ['an unboxed finding', [{ ...smudge, box: null }]],
  ['a second gating finding beside the smudge', [smudge, { ...smudge, findingId: 'f10', primitive: 'seam' as const, box: null, note: 'Seam.' }]],
])('%s keeps the paid draft exactly as before (no touch-up, no extra call)', async (_name, findings) => {
  const { run, dispatches, sources } = postPaidRun({ findings, afterTouch: 'same' });
  const outcome = await run;
  const attempts = attemptsOf(outcome);
  expect(dispatches).toHaveLength(1);
  expect(outcome.program?.attempts.some(a => a.rung === 'source:generative' && a.outcome === 'applied'), attempts).toBe(true);
  expect(sources.at(-1), attempts).toBe('generative');
  expect(outcome.program?.attempts.some(a => a.rung.startsWith('host:touch-up-over')), attempts).toBe(false);
});
