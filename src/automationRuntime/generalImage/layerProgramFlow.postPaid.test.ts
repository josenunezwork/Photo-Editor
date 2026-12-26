import { afterEach, expect, it, vi } from 'vitest';
import * as paidPatchCompetition from '@/lib/automation/generalImage/sources/paidPatchCompetition';
import * as measuredVerification from '@/lib/automation/generalImage/measuredVerification';
import type { Doubt, Layer, Source } from '@/lib/automation/generalImage/layerProgramTypes';
import { buildLayerProgramOperationRaster, renderLayerProgramPublication } from '@/lib/automation/generalImage/layerProgramKeep';
import {
  runLayerProgramFlow,
  type LayerProgramFlowInput,
  type LayerProgramFlowOutcome,
  exhaustedFindingTakesRegionalCall,
  localDraftIsInpaintOnly,
  reviewerDecidesPaidShowdown,
} from './layerProgramFlow';
import { createFixture, size, rect, solid } from './layerProgramFlow.unionPaid.fixture';
import type { Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import {
  paidRemovalZone,
  type PaidRemovalZone,
  paidMarkSourceScope,
} from '@/lib/automation/generalImage/paidMarkFootprint';
import { projectWriteScope, resolveMatte } from '@/lib/automation/generalImage/matteExpr';
import { describe } from 'vitest';
import { createHash } from 'node:crypto';
import { GeneralImageModelTurnError } from '@/lib/automation/generalImage/errors';
import type { LayerProgramWireScene } from '@/lib/automation/generalImage/layerProgramContract';
import { createReviewer } from '@/lib/automation/generalImage/reviewContract';
import { runSource, SourceUnavailableError } from '@/lib/automation/generalImage/sources';
import type { LayerProgram, PartAtlas } from '@/lib/automation/generalImage/layerProgramTypes';
import * as surgeryModule from '@/lib/automation/generalImage/surgicalRepair';
import {
  describeLayerProgramRejection,
  generalImageLayerProgramReplyAllowed,
  parseLayerProgram,
} from '@/lib/automation/generalImage/layerProgramContract';
import { applyHostRepairStep, spliceLayerProgramRepair } from '@/lib/automation/generalImage/layerProgramRepair';
import { sliceDestinationRoi } from '@/lib/automation/generalImage/detailTransfer';
import { runSourceWithContext } from '@/lib/automation/generalImage/sources/runSource';
import { createPaidPatchCache } from './paidPatchCache';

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

describe('layerProgramFlow.postPaidBreak', () => {
  // Review round 1 repros (agy-carbon): post-paid touch-up escapes and native 2x Keep containment.

  const SMUDGE = { x: 40, y: 30, width: 8, height: 10 };
  const SMUDGE_TONE = 112;
  const textured = (i: number) => 120 + (i * 7) % 31;
  const inRect = (r: typeof SMUDGE, at: number) => {
    const x = at % size.width, y = Math.floor(at / size.width);
    return x >= r.x && y >= r.y && x < r.x + r.width && y < r.y + r.height;
  };
  const toNorm = (r: typeof SMUDGE) => ({
    left: Math.round(r.x / size.width * 10_000),
    top: Math.round(r.y / size.height * 10_000),
    right: Math.round((r.x + r.width) / size.width * 10_000),
    bottom: Math.round((r.y + r.height) / size.height * 10_000),
  });

  afterEach(() => { vi.restoreAllMocks(); });

  it('Attack 1a: a touch-up whose mark-stroke grounds missing delivers the completed paid draft without a planner turn', async () => {
    vi.spyOn(paidPatchCompetition, 'paidPatchWins').mockResolvedValue({ winner: 'paid', rankCalls: 0, reason: 'paid-measurably-better' });
    const f = createFixture('single');
    const mask = f.masks.s1!;
    for (let i = 0; i < mask.length; i++) {
      if (mask[i]) continue;
      const tone = textured(i);
      f.source.data.set([tone, tone + 3, tone - 5, 255], i * 4);
    }
    const removal: Extract<Layer, { kind: 'patch' }> = { id: 's1', kind: 'patch', where: { part: 's1' }, detail: 'none', source: { inpaint: 'donor' } };
    const plan = {
      kind: 'layer-program-plan' as const, queries: [], reframe: null, post: [], pre: [removal],
      intent: [{ id: 'i-s1', layerId: 's1', say: 'Remove the cable.' }], summary: 'Remove the cable.',
    };
    const finding: Doubt = {
      findingId: 'f1', layerId: 's1', primitive: 'surface', about: 'what', box: null, from: 'review', gating: true, repairable: true,
      note: 'cable left as flat brown silhouette',
    };
    const smudge: Doubt = {
      findingId: 'f9', layerId: 's1', primitive: 'surface', about: 'what', box: toNorm(SMUDGE), from: 'review', gating: true,
      repairable: true, note: 'Slight smudged, blotchy texture where the plug was removed.',
    };
    const dispatches: Source[] = [];
    const outcome = await runLayerProgramFlow({
      ...f.flowInput,
      goal: 'Remove the white charging cable.',
      scene: { ...f.flowInput.scene, markRemoval: undefined, parts: [{ id: 's1', kind: 'mark', label: 'cable', reliable: true, box: { left: 3300, top: 3000, right: 6700, bottom: 4200 } }] },
      hasImageServiceCapacity: () => true,
      hasPaidComparisonCapacity: () => true,
      groundQuery: entry => entry.query.kind === 'mark-stroke'
        ? { kind: 'missing', id: entry.id, query: entry.query, noun: entry.id, reason: "Couldn't find a mark there." }
        : { kind: 'resolved', id: entry.id, reliable: true, box: { left: 0, top: 0, right: 10_000, bottom: 10_000 } },
      propose: async context => context.mode === 'plan' ? plan
        : { kind: 'layer-program-cannot-meet', layerId: 's1', reason: 'Retain the local result.', deliverBestDraft: true, summary: 'Retain result.' },
      review: async () => dispatches.length === 0 ? { state: 'partial', doubts: [finding] } : { state: 'partial', doubts: [smudge] },
      runSource: (operation, crop) => {
        const data = crop.data.slice();
        if ('generative' in operation) dispatches.push(operation);
        for (let y = 0; y < crop.height; y++) for (let x = 0; x < crop.width; x++) {
          const at = (y + crop.roi.y) * size.width + x + crop.roi.x;
          const o = (y * crop.width + x) * 4;
          if ('generative' in operation) {
            if (mask[at]) data.set(inRect(SMUDGE, at) ? [SMUDGE_TONE, SMUDGE_TONE + 2, SMUDGE_TONE - 4, 255] : [124, 127, 119, 255], o);
          } else if (mask[at]) {
            const v = textured(at);
            data.set([v, v + 3, v - 5, 255], o);
          }
        }
        return { ...crop, data };
      },
    });

    expect(outcome.status).toBe('completed');
    expect(outcome.modelCalls).toBe(1);
  });

  it('Attack 1b (spend cap): a touch-up whose grounding is missing never dispatches a second paid call on a sibling layer', async () => {
    vi.spyOn(paidPatchCompetition, 'paidPatchWins').mockResolvedValue({ winner: 'paid', rankCalls: 0, reason: 'paid-measurably-better' });
    const f = createFixture('single');
    const s1Mask = rect(8, 10, 20, 8);
    const s2Mask = rect(64, 76, 20, 8);
    f.masks.s1 = s1Mask;
    f.masks.s2 = s2Mask;
    const smudgeRect = { x: 10, y: 11, width: 6, height: 6 };
    for (let i = 0; i < s1Mask.length; i++) {
      if (s1Mask[i] || s2Mask[i]) {
        f.source.data.set([18, 28, 28, 255], i * 4);
        continue;
      }
      const tone = textured(i);
      f.source.data.set([tone, tone + 3, tone - 5, 255], i * 4);
    }
    const layer1: Extract<Layer, { kind: 'patch' }> = { id: 's1', kind: 'patch', where: { part: 's1' }, detail: 'none', source: { inpaint: 'donor' } };
    const layer2: Extract<Layer, { kind: 'patch' }> = { id: 's2', kind: 'patch', where: { part: 's2' }, detail: 'none', source: { inpaint: 'donor' } };
    const plan = {
      kind: 'layer-program-plan' as const, queries: [], reframe: null, post: [], pre: [layer1, layer2],
      intent: [
        { id: 'i-s1', layerId: 's1', say: 'Remove the top cable.' },
        { id: 'i-s2', layerId: 's2', say: 'Remove the lower strap.' },
      ],
      summary: 'Remove both items.',
    };
    const findingS1: Doubt = {
      findingId: 'f1', layerId: 's1', primitive: 'surface', about: 'what', box: null, from: 'review', gating: true, repairable: true,
      note: 'cable left as flat silhouette',
    };
    const smudgeS1: Doubt = {
      findingId: 'f9', layerId: 's1', primitive: 'surface', about: 'what', box: toNorm(smudgeRect), from: 'review', gating: true,
      repairable: true, note: 'Small smudge left inside paid zone.',
    };
    const nonGatingS2: Doubt = {
      findingId: 'f10', layerId: 's2', primitive: 'surface', about: 'what', box: null, from: 'review', gating: false,
      repairable: true, note: 'Slight texture mismatch where lower strap was removed.',
    };
    const dispatches: Source[] = [];
    await runLayerProgramFlow({
      ...f.flowInput,
      goal: 'Remove the cable and lower strap.',
      scene: {
        // No LaMa on this runtime.
        ...(({ inpaintLamaAvailable: _lama, ...rest }) => rest)(f.flowInput.scene),
        markRemoval: undefined,
        parts: [
          { id: 's1', kind: 'mark', label: 'cable', reliable: true, box: toNorm({ x: 8, y: 10, width: 20, height: 8 }) },
          { id: 's2', kind: 'mark', label: 'strap', reliable: true, box: toNorm({ x: 64, y: 76, width: 20, height: 8 }) },
        ],
      },
      hasImageServiceCapacity: () => true,
      hasPaidComparisonCapacity: () => true,
      groundQuery: entry => entry.query.kind === 'mark-stroke'
        ? { kind: 'missing', id: entry.id, query: entry.query, noun: entry.id, reason: "Couldn't find a mark there." }
        : { kind: 'resolved', id: entry.id, reliable: true, box: { left: 0, top: 0, right: 10_000, bottom: 10_000 } },
      propose: async context => context.mode === 'plan' ? plan
        : { kind: 'layer-program-cannot-meet', layerId: context.repair?.targetLayerId ?? 's1', reason: 'No local fix.', deliverBestDraft: true, summary: 'No local fix.' },
      review: async () => dispatches.length === 0
        ? { state: 'partial', doubts: [findingS1] }
        : { state: 'partial', doubts: [smudgeS1, nonGatingS2] },
      runSource: (operation, crop) => {
        const data = crop.data.slice();
        if ('generative' in operation) dispatches.push(operation);
        for (let y = 0; y < crop.height; y++) for (let x = 0; x < crop.width; x++) {
          const at = (y + crop.roi.y) * size.width + x + crop.roi.x;
          const o = (y * crop.width + x) * 4;
          if ('generative' in operation) {
            if (s1Mask[at] || s2Mask[at]) data.set(inRect(smudgeRect, at) ? [SMUDGE_TONE, SMUDGE_TONE + 2, SMUDGE_TONE - 4, 255] : [124, 127, 119, 255], o);
          } else if (s1Mask[at] || s2Mask[at]) {
            const v = textured(at);
            data.set([v, v + 3, v - 5, 255], o);
          }
        }
        return { ...crop, data };
      },
    });

    expect(dispatches).toHaveLength(1);
  });

  it('Attack 2: a spilled touch-up matte whose 1x fill matches the working RGB never changes 2x native pixels outside box and paid zone at Keep', async () => {
    vi.spyOn(paidPatchCompetition, 'paidPatchWins').mockResolvedValue({ winner: 'paid', rankCalls: 0, reason: 'paid-measurably-better' });
    const f = createFixture('single');
    const mask = f.masks.s1!;
    const OUTSIDE = { x: 10, y: 10 };
    const outsideIdx = OUTSIDE.y * size.width + OUTSIDE.x;
    for (let i = 0; i < mask.length; i++) {
      if (mask[i]) continue;
      const tone = textured(i);
      f.source.data.set([tone, tone + 3, tone - 5, 255], i * 4);
    }
    f.source.data.set([124, 127, 119, 255], outsideIdx * 4);

    const nativeSize = { width: size.width * 2, height: size.height * 2 };
    const nativeSource: Raster = { ...nativeSize, data: new Uint8Array(nativeSize.width * nativeSize.height * 4) };
    for (let ny = 0; ny < nativeSize.height; ny++) {
      for (let nx = 0; nx < nativeSize.width; nx++) {
        const wx = nx >> 1, wy = ny >> 1;
        const wi = wy * size.width + wx;
        const no = (ny * nativeSize.width + nx) * 4;
        if (wx === OUTSIDE.x && wy === OUTSIDE.y) {
          const hi = ((nx + ny) & 1) === 0 ? -20 : 20;
          nativeSource.data.set([124 + hi, 127 + hi, 119 + hi, 255], no);
        } else {
          nativeSource.data.set(f.source.data.subarray(wi * 4, wi * 4 + 4), no);
        }
      }
    }

    const touchMask = new Uint8Array(mask.length);
    for (let i = 0; i < mask.length; i++) if (inRect(SMUDGE, i)) touchMask[i] = 255;
    touchMask[outsideIdx] = 255;

    const atlas = {
      ...f.flowInput.atlas,
      nativeSize,
      getMask: (
        ref: Parameters<typeof f.flowInput.atlas.getMask>[0],
        grid: Parameters<typeof f.flowInput.atlas.getMask>[1],
        roi?: Parameters<typeof f.flowInput.atlas.getMask>[2],
      ) => {
        const targetSize = grid === 'native-roi' ? nativeSize : size;
        if ('part' in ref && ref.part.startsWith('s1_touchup_')) {
          const full = grid === 'native-roi'
            ? projectWriteScope(touchMask, size, nativeSize, { x: 0, y: 0, ...nativeSize })
            : touchMask;
          return roi ? projectWriteScope(touchMask, size, targetSize, roi) : full;
        }
        const m = 'part' in ref ? f.masks[ref.part] : undefined;
        if (!m) return null;
        return roi
          ? projectWriteScope(m, size, targetSize, roi)
          : grid === 'native-roi'
            ? projectWriteScope(m, size, nativeSize, { x: 0, y: 0, ...nativeSize })
            : m;
      },
    };

    const removal: Extract<Layer, { kind: 'patch' }> = { id: 's1', kind: 'patch', where: { part: 's1' }, detail: 'none', source: { inpaint: 'donor' } };
    const plan = {
      kind: 'layer-program-plan' as const, queries: [], reframe: null, post: [], pre: [removal],
      intent: [{ id: 'i-s1', layerId: 's1', say: 'Remove the cable.' }], summary: 'Remove the cable.',
    };
    const finding: Doubt = {
      findingId: 'f1', layerId: 's1', primitive: 'surface', about: 'what', box: null, from: 'review', gating: true, repairable: true,
      note: 'cable left as flat brown silhouette',
    };
    const smudge: Doubt = {
      findingId: 'f9', layerId: 's1', primitive: 'surface', about: 'what', box: toNorm(SMUDGE), from: 'review', gating: true,
      repairable: true, note: 'Slight smudged, blotchy texture where the plug was removed.',
    };
    const dispatches: Source[] = [];
    const outcome = await runLayerProgramFlow({
      ...f.flowInput,
      atlas,
      scene: { ...f.flowInput.scene, native: nativeSize, markRemoval: undefined, parts: [{ id: 's1', kind: 'mark', label: 'cable', reliable: true, box: { left: 3300, top: 3000, right: 6700, bottom: 4200 } }] },
      hasImageServiceCapacity: () => true,
      hasPaidComparisonCapacity: () => true,
      propose: async context => context.mode === 'plan' ? plan
        : { kind: 'layer-program-cannot-meet', layerId: 's1', reason: 'Retain.', deliverBestDraft: true, summary: 'Retain.' },
      review: async ({ after }) => {
        if (dispatches.length === 0) return { state: 'partial', doubts: [finding] };
        const at = (SMUDGE.y + 4) * size.width + SMUDGE.x + 3;
        return after.data[at * 4] === SMUDGE_TONE ? { state: 'partial', doubts: [smudge] } : { state: 'clean', doubts: [] };
      },
      runSource: (operation, crop) => {
        if ('generative' in operation) dispatches.push(operation);
        const data = crop.data.slice();
        for (let y = 0; y < crop.height; y++) for (let x = 0; x < crop.width; x++) {
          const at = (y + crop.roi.y) * size.width + x + crop.roi.x;
          const o = (y * crop.width + x) * 4;
          if ('generative' in operation) {
            if (mask[at]) data.set(inRect(SMUDGE, at) ? [SMUDGE_TONE, SMUDGE_TONE + 2, SMUDGE_TONE - 4, 255] : [124, 127, 119, 255], o);
          } else if (at === outsideIdx) {
            data.set([124, 127, 119, 255], o);
          } else if (mask[at] || touchMask[at]) {
            const v = textured(at);
            data.set([v, v + 3, v - 5, 255], o);
          }
        }
        return { ...crop, data };
      },
    });

    expect(outcome.status).toBe('completed');
    const prog = outcome.program!;
    const execution = 'execution' in outcome ? outcome.execution! : null;
    const paidZones = new Map<string, PaidRemovalZone>();
    for (const layer of [...prog.pre, ...prog.post]) {
      if (layer.kind !== 'patch') continue;
      const zone = paidRemovalZone(layer.source);
      if (zone) paidZones.set(layer.id, zone);
    }
    const opRaster = buildLayerProgramOperationRaster(execution!, 0, nativeSize, paidZones.size > 0 ? paidZones : undefined);
    const kept = renderLayerProgramPublication(nativeSource, opRaster.programSteps!).after;

    const nativeOutsideOffset = (OUTSIDE.y * 2 * nativeSize.width + OUTSIDE.x * 2) * 4;
    expect(Array.from(kept.data.subarray(nativeOutsideOffset, nativeOutsideOffset + 4)))
      .toEqual(Array.from(nativeSource.data.subarray(nativeOutsideOffset, nativeOutsideOffset + 4)));
  });
});

describe('layerProgramFlow.wholeTargetRepair', () => {
  // The w11-sneaker shape: the first-pass competition renders donor, LaMa and the measured removal over the whole
  // sticker, the critic then reports a ghost covering the whole target. A donor touch-up over the donor draft would
  // only repeat the competition, so the finding goes straight to the one regional call.
  const removal: Extract<Layer, { kind: 'patch' }> = { id: 's1', kind: 'patch', where: { part: 's1' }, detail: 'none', source: { inpaint: 'donor' } };
  const ghost: Doubt = { findingId: 'f1', layerId: 's1', primitive: 'edit-effect', about: 'what', from: 'review', gating: true,
    repairable: true, box: { left: 3300, top: 3100, right: 6700, bottom: 4200 }, note: 'A faint ring of the sticker remains.' };
  const plan = { kind: 'layer-program-plan' as const, queries: [], reframe: null, post: [], pre: [removal],
    intent: [{ id: 'i-s1', layerId: 's1', say: 'Remove the sticker.' }], summary: 'Remove the sticker.' };

  async function run(removalCompetition: boolean, imageServicesAllowed = true) {
    const f = createFixture('single');
    const mask = f.masks.s1!;
    for (let i = 0; i < mask.length; i++) {
      if (mask[i]) continue;
      const tone = 120 + (i * 7) % 31;
      f.source.data.set([tone, tone + 3, tone - 5, 255], i * 4);
    }
    let paid = 0;
    const local: string[] = [];
    let attempts: string[] = [];
    const input: LayerProgramFlowInput = {
      ...f.flowInput,
      goal: 'Remove the red sticker.',
      imageServicesAllowed,
      competitionConfig: { enabledKinds: { removal: removalCompetition } },
      scene: { ...f.flowInput.scene, parts: [{ id: 's1', kind: 'mark', label: 'sticker', reliable: true, box: { left: 3300, top: 3000, right: 6700, bottom: 4200 } }] },
      hasImageServiceCapacity: () => true,
      hasPaidComparisonCapacity: () => true,
      onProgram: program => { attempts = program.attempts.map(item => `${item.rung}/${item.outcome}`); },
      propose: async context => context.mode === 'plan' ? plan
        : { kind: 'layer-program-cannot-meet', layerId: 's1', reason: 'Retain the local result.', deliverBestDraft: true, summary: 'Retain result.' },
      review: async () => (paid === 0 ? { state: 'partial', doubts: [ghost] } : { state: 'clean', doubts: [] }),
      runSource: (operation, crop) => {
        const data = crop.data.slice();
        const isPaid = 'generative' in operation;
        if (isPaid) paid++;
        else local.push(JSON.stringify(operation));
        for (let y = 0; y < crop.height; y++) for (let x = 0; x < crop.width; x++) {
          const at = (y + crop.roi.y) * size.width + x + crop.roi.x;
          if (!mask[at]) continue;
          const tone = isPaid ? 124 : 120 + (at * 7) % 31;
          data.set([tone, tone + 3, tone - 5, 255], (y * crop.width + x) * 4);
        }
        return { ...crop, data };
      },
    };
    const outcome = await runLayerProgramFlow(input);
    return { outcome, paid, local, attempts };
  }

  describe('whole-target finding after the first-pass competition', () => {
    it('skips the donor touch-up over the donor draft and makes the one regional call', async () => {
      const { paid, attempts, local } = await run(true);
      expect(local.some(op => op.includes('lama')), local.join('\n')).toBe(true);
      // The regional call is the finding's first rung; whatever the comparison keeps, no touch-up ran before it.
      expect(attempts[0], attempts.join(',')).toMatch(/^source:generative\//);
      expect(paid).toBe(1);
    });

    it('still tries the free touch-up first when the first pass did not compete', async () => {
      const { paid, attempts } = await run(false);
      expect(attempts[0], attempts.join(',')).toMatch(/^host:touch-up-over\//);
      expect(attempts.findIndex(item => item.startsWith('source:generative/'))).toBeGreaterThan(0);
      expect(paid).toBe(1);
    });

    it('makes no paid call without image-service consent', async () => {
      const { paid, attempts } = await run(true, false);
      expect(paid).toBe(0);
      expect(attempts.some(item => item.startsWith('source:generative/')), attempts.join(',')).toBe(false);
    });
  });
});

describe('layerProgramFlow.reviewFail', () => {
// tl8-reviewfail: a repair whose review could not finish is unreviewed, not failed. The reviewer here is the real
// `reviewDraft` (createReviewer) over a test transport, so a malformed or rejected critic reply takes the same path it
// takes in the task: an incomplete verdict, not a throw.

const W = 64, H = 64;
const source: Raster = { width: W, height: H, data: new Uint8Array(W * H * 4).fill(245) };
const markMask = new Uint8Array(W * H);
for (let y = 46; y < 60; y++) markMask.fill(255, y * W + 46, y * W + 60);
const atlas: PartAtlas = {
  workingSize: { width: W, height: H }, nativeSize: { width: W, height: H },
  getMask: ref => 'pick' in ref && ref.pick === 2 ? markMask : null,
  isReliable: () => true, listPicks: () => [2], listParts: () => [],
};
const scene: LayerProgramWireScene = {
  native: { width: W, height: H }, working: { width: W, height: H }, backdrop: 'plain', subject: null, tilt: null,
  corners: [], logoReference: false, upscale: false,
  parts: [{ pick: 2, id: 'badge', kind: 'mark', label: 'Corner badge', box: { left: 7187, top: 7187, right: 9375, bottom: 9375 }, reliable: true }],
};
const first = { id: 'remove', kind: 'patch', where: { pick: 2 }, source: { fill: [210, 210, 210] }, detail: 'none' } as const;
const program: LayerProgram = {
  programId: 'review-fail', sourceSha256: 'a'.repeat(64), steerEpoch: 0, attempts: [], queries: [],
  intent: [{ id: 'remove', layerId: first.id, say: 'Remove the mark.' }], pre: [first], reframe: null, post: [],
};
const finding = (layerId: string, primitive: string, note: string) => ({
  layerId, primitive, about: 'what', result: 'fail', box: { left: 7187, top: 7187, right: 9375, bottom: 9375 },
  preExisting: false, matchesControl: false, severity: 'major', actionable: true, note,
});

type Critic = 'clean' | 'one finding' | 'unparseable' | 'rejects' | 'aborts' | 'worse';

async function run(passes: readonly Critic[]) {
  const controller = new AbortController();
  const log: string[] = [];
  let criticCalls = 0;
  let restoredBest = 0;
  const transport = async () => {
    const critic = passes[Math.min(criticCalls, passes.length - 1)]!;
    criticCalls += 1;
    log.push(`critic:${critic}`);
    if (critic === 'unparseable') return 'I think the draft looks mostly fine, but';
    if (critic === 'rejects') throw new Error('The critic timed out.');
    if (critic === 'aborts') {
      controller.abort();
      throw new DOMException('The critic call was cancelled.', 'AbortError');
    }
    if (critic === 'clean') return { findings: [] };
    if (critic === 'worse') return { findings: [
      finding('remove', 'surface', 'The fill has a faint texture mismatch.'),
      finding('remove', 'protected-detail', 'The repair erased a screw.'),
    ] };
    return { findings: [finding('remove', 'surface', 'The fill has a faint texture mismatch.')] };
  };
  const outcome = await runLayerProgramFlow({
    programId: program.programId, sourceSha256: program.sourceSha256, existingProgram: program, workingSource: source,
    scene, atlas, pace: 'until-complete', sharePreviews: true, imageServicesAllowed: false,
    steerEpoch: 0, isSteerEpochCurrent: () => true, signal: controller.signal,
    resolveMatte, runSource, groundQuery: entry => ({ kind: 'resolved', id: entry.id, reliable: true, box: { left: 0, top: 0, right: 10000, bottom: 10000 } }),
    // A two-rung ladder, so a repair rolled back for no reason other than an unfinished review has a next rung to ask for.
    nextRepair: (active, doubt) => {
      const tried = new Set(active.attempts.map(attempt => attempt.rung));
      const rung = ['model:repair-layer', 'model:repair-layer-again'].find(item => !tried.has(item));
      return rung ? { kind: 'model-prompt', layerId: doubt.layerId, mode: 'repair-layer', rung, doubt }
        : { kind: 'cannot-meet', layerId: doubt.layerId, reason: 'No safe repair.', doubt };
    },
    propose: async context => {
      log.push(`planner:${context.mode}`);
      return {
        kind: 'layer-program-repair', targetLayerId: first.id, reframe: null, summary: 'Restore texture.', queries: [],
        replacementLayers: [{ ...first, source: { fill: [100 + log.length, 100, 100] } }],
      };
    },
    review: createReviewer(transport, { layerKinds: { remove: 'patch-fill' } }),
    onBestReviewedDraft: (_execution, restored) => { if (restored) restoredBest += 1; },
  });
  const failedAt = log.findIndex((entry, index) => index > 0 && log.slice(0, index).includes('planner:repair')
    && (entry === 'critic:unparseable' || entry === 'critic:rejects' || entry === 'critic:aborts'));
  const after = failedAt < 0 ? [] : log.slice(failedAt + 1);
  const attempts = 'program' in outcome && outcome.program ? outcome.program.attempts : [];
  const rolledBack = attempts.filter(attempt => attempt.reason === 'The repair did not improve the reviewed draft.').length;
  console.info(`review-fail ${passes.join(' > ')}: calls=${log.join(',')} afterFailedReview=${after.length} status=${outcome.status} `
    + `rolledBack=${rolledBack} attempts=${attempts.map(attempt => `${attempt.outcome}:${attempt.reason ?? ''}`).join('|')}`);
  return { outcome, log, after, attempts, rolledBack, restoredBest };
}

const pixel = (outcome: LayerProgramFlowOutcome) => 'execution' in outcome ? outcome.execution?.raster.data[(50 * W + 50) * 4] : undefined;

describe('a repair pass whose review could not finish', () => {
  it.each(['unparseable', 'rejects'] as const)('keeps the last reviewed draft with no further model call when the critic %s', async failure => {
    const { outcome, after, rolledBack, attempts, restoredBest } = await run(['one finding', failure]);
    expect(after).toEqual([]);
    expect(rolledBack).toBe(0);
    expect(outcome).toMatchObject({ status: 'cannot-meet', repairRetained: true, deliverBestDraft: true });
    if (outcome.status !== 'cannot-meet') throw new Error('unreachable');
    expect(outcome.reason).toBe('The review of the repair could not finish, so the last reviewed draft is kept.');
    expect(outcome.partialDraftNote).toMatch(/^The review of the repair could not finish, so the last reviewed draft is kept\. /);
    // The delivered draft is the reviewed pass-1 draft with its reviewed verdict: never promoted to clean.
    expect(pixel(outcome)).toBe(210);
    expect(outcome.verdict.state).toBe('look');
    expect(outcome.verdict.reviewIncomplete).toBeUndefined();
    // The unreviewed repair is closed as unreviewed, and its layer is not blamed.
    expect(attempts.at(-1)).toMatchObject({ outcome: 'superseded', reason: 'The review of the repair could not finish, so the last reviewed draft is kept.' });
    expect(outcome.modelCalls).toBe(1);
    expect(outcome.reviewCalls).toBe(2);
    // The person's selection moves back to the reviewed draft once.
    expect(restoredBest).toBe(1);
  });

  it('is an abort when the review is aborted', async () => {
    const { outcome, after, rolledBack } = await run(['one finding', 'aborts']);
    expect(outcome.status).toBe('aborted');
    expect(after).toEqual([]);
    expect(rolledBack).toBe(0);
  });

  it('still rolls back a repair a complete review ranks worse', async () => {
    const { rolledBack, outcome } = await run(['one finding', 'worse']);
    expect(rolledBack).toBeGreaterThan(0);
    expect(pixel(outcome)).toBe(210);
  });

  it.each(['unparseable', 'rejects'] as const)('leaves a first-pass review that %s as it was: the draft arrives as look', async failure => {
    const { outcome, log } = await run([failure, 'clean']);
    expect(log).toEqual([`critic:${failure}`]);
    expect(outcome).toMatchObject({ status: 'completed', verdict: { state: 'look', reviewIncomplete: true } });
    // Compared with main by digest: the run's outcome, minus pixels, hashes the same on both.
    const { execution: _execution, ...rest } = outcome as Extract<LayerProgramFlowOutcome, { status: 'completed' }>;
    const digest = createHash('sha256').update(JSON.stringify(rest)).update(Buffer.from(pixelBytes(outcome))).digest('hex').slice(0, 16);
    console.info(`first-pass ${failure} digest=${digest}`);
    // Recorded on main ab12793cb2 with this file: the first pass is byte-identical.
    expect(digest).toBe({ unparseable: '0e93e0db2a54c623', rejects: 'c80c33a4ab3cdf10' }[failure]);
  });
});

function pixelBytes(outcome: LayerProgramFlowOutcome): Uint8Array {
  return 'execution' in outcome && outcome.execution ? outcome.execution.raster.data : new Uint8Array();
}

describe('a grouped repair turn whose reply the editor could not use', () => {
  // Two findings on two layers make the first repair turn a grouped one (`openFindings`).
  const size = 96;
  const box = (x0: number, y0: number, x1: number, y1: number) => {
    const mask = new Uint8Array(size * size);
    for (let y = y0; y < y1; y++) mask.fill(255, y * size + x0, y * size + x1);
    return mask;
  };
  const masks: Record<number, Uint8Array> = { 1: box(8, 8, 28, 28), 2: box(62, 62, 86, 86) };
  const groupedAtlas: PartAtlas = {
    workingSize: { width: size, height: size }, nativeSize: { width: size, height: size },
    getMask: ref => 'pick' in ref ? masks[ref.pick] ?? null : null,
    isReliable: () => true, listPicks: () => [1, 2], listParts: () => [],
  };
  const left = { id: 'left', kind: 'patch', where: { pick: 1 }, source: { fill: [170, 170, 170] }, detail: 'none' } as const;
  const right = { ...left, id: 'right', where: { pick: 2 } } as const;
  const groupedProgram: LayerProgram = {
    programId: 'grouped-malformed', sourceSha256: 'b'.repeat(64), steerEpoch: 0, queries: [], attempts: [],
    intent: [{ id: 'fill', layerId: 'left', say: 'Fill both areas.' }], pre: [left, right], post: [], reframe: null,
  };
  const doubt = (layerId: string, gating: boolean, boxNorm: { left: number; top: number; right: number; bottom: number }) => ({
    layerId, primitive: 'surface' as const, about: 'what' as const, box: boxNorm, from: 'review' as const, gating,
    repairable: true as const, note: `The ${layerId} fill shows a faint texture mismatch.`,
  });

  it.each(['invalid-proposal', 'invalid-json', 'output-incomplete'] as const)('falls back to the single-finding turn on %s', async reason => {
    const turns: string[] = [];
    const outcome = await runLayerProgramFlow({
      programId: groupedProgram.programId, sourceSha256: groupedProgram.sourceSha256, existingProgram: groupedProgram,
      workingSource: { width: size, height: size, data: new Uint8Array(size * size * 4).fill(220) },
      scene: { ...scene, native: { width: size, height: size }, working: { width: size, height: size }, parts: [] },
      atlas: groupedAtlas, pace: 'until-complete', sharePreviews: true, imageServicesAllowed: false,
      steerEpoch: 0, isSteerEpochCurrent: () => true, signal: new AbortController().signal,
      resolveMatte, runSource, groundQuery: entry => ({ kind: 'resolved', id: entry.id, reliable: true, box: { left: 0, top: 0, right: 10000, bottom: 10000 } }),
      review: async (_overview, _crops, _intent, _grounding, _targets, delta) => delta ? { state: 'clean', doubts: [] } : {
        state: 'look', doubts: [doubt('left', true, { left: 833, top: 833, right: 2917, bottom: 2917 }),
          doubt('right', false, { left: 6458, top: 6458, right: 8958, bottom: 8958 })],
      },
      propose: async context => {
        const grouped = Boolean(context.repair?.openFindings?.length);
        turns.push(grouped ? 'grouped' : 'single');
        if (grouped) throw new GeneralImageModelTurnError(reason);
        return { kind: 'layer-program-repair', targetLayerId: 'left', reframe: null, queries: [], summary: 'Refill.',
          replacementLayers: [{ ...left, source: { fill: [215, 215, 215] } }] };
      },
    });
    console.info(`grouped ${reason}: turns=${turns.join(',')} status=${outcome.status}`);
    expect(turns.slice(0, 2)).toEqual(['grouped', 'single']);
  });
});
});

describe('layerProgramFlow.secondPaidDraft', () => {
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
 * `first`: what happens to the first paid draft ('refused' = the service turns its picture down, 'lost' = the reply is no
 * other than the local draft, so it is put away). `second`: the same for the second draft, or 'wins'. `mayRetry`: the host's answer.
 */
async function run(first: 'refused' | 'lost', second: 'refused' | 'lost' | 'wins', mayRetry: boolean | undefined) {
  let compared = 0;
  vi.spyOn(paidPatchCompetition, 'paidPatchWins').mockImplementation(async () => {
    compared++;
    const fate = paidAreas.length === 1 ? first : second;
    return fate === 'wins' ? { winner: 'paid', rankCalls: 0, reason: 'paid-measurably-better' } : { winner: 'local', rankCalls: 0, reason: 'identical-to-local' };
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
});

describe('layerProgramFlow.unchangedPaidReply', () => {
// Synthetic pixels only, judged by the real comparison. The removal matte `s1` holds a dark cable on a 96 x 96 photo.
const removal: Extract<Layer, { kind: 'patch' }> = { id: 's1', kind: 'patch', where: { part: 's1' }, detail: 'none', source: { inpaint: 'donor' } };
const plan = { kind: 'layer-program-plan' as const, queries: [], reframe: null, post: [], pre: [removal],
  intent: [{ id: 'i-s1', layerId: 's1', say: 'Remove the cable.' }], summary: 'Remove the cable.' };
const surface: Doubt = { findingId: 'f1', layerId: 's1', primitive: 'surface', about: 'what', box: null, from: 'review', gating: true, repairable: true,
  note: 'dark ghost where the cable lay' };
const textured = (i: number) => 120 + (i * 7) % 31;

/** The paid service hands the crop back with the cable still there, re-encoded a few levels off. */
async function run(mayRetry: boolean | undefined) {
  const f = createFixture('single');
  const mask = f.masks.s1!;
  for (let i = 0; i < mask.length; i++) {
    const tone = textured(i);
    f.source.data.set(mask[i] ? [18, 28, 28, 255] : [tone, tone + 3, tone - 5, 255], i * 4);
  }
  let paidCalls = 0;
  const outcome = await runLayerProgramFlow({
    ...f.flowInput,
    goal: 'Remove the white charging cable.',
    scene: { ...f.flowInput.scene, markRemoval: undefined, parts: [{ id: 's1', kind: 'mark', label: 'cable', reliable: true, box: { left: 3300, top: 3000, right: 6700, bottom: 4200 } }] },
    hasImageServiceCapacity: () => true,
    hasPaidComparisonCapacity: () => true,
    ...(mayRetry === undefined ? {} : { maySendAnotherPaidCall: () => mayRetry }),
    propose: async context => context.mode === 'plan' ? plan
      : { kind: 'layer-program-cannot-meet', layerId: 's1', reason: 'Retain the local result.', deliverBestDraft: true, summary: 'Retain result.' },
    review: async () => ({ state: 'partial', doubts: [surface] }),
    runSource: (operation, crop) => {
      const data = crop.data.slice();
      const paid = 'generative' in operation;
      if (paid) paidCalls++;
      for (let y = 0; y < crop.height; y++) for (let x = 0; x < crop.width; x++) {
        const at = (y + crop.roi.y) * size.width + x + crop.roi.x;
        if (!mask[at]) continue;
        const v = textured(at);
        data.set(paid ? [23, 33, 33, 255] : [v, v + 3, v - 5, 255], (y * crop.width + x) * 4);
      }
      return { ...crop, data };
    },
  });
  const raster = 'execution' in outcome ? outcome.execution?.raster : undefined;
  let cable = 0;
  for (let i = 0; i < mask.length; i++) if (mask[i] && raster && raster.data[i * 4]! < 60) cable++;
  return { paidCalls, cable, delivered: raster !== undefined,
    reasons: outcome.program?.attempts.filter(item => item.rung === 'source:generative').map(item => `${item.outcome}: ${item.reason ?? ''}`) };
}

it('records a reply that kept the object as a failed removal and delivers the local draft', async () => {
  const result = await run(undefined);
  expect(result).toMatchObject({ paidCalls: 1, delivered: true, cable: 0,
    reasons: ['superseded: The paid image came back with the object still in place.'] });
});

it('an unchanged reply opens no paid call of its own: the host gate and the one-retry limit still decide', async () => {
  expect((await run(false)).paidCalls).toBe(1);
  expect((await run(true)).paidCalls).toBe(2);
});
});

describe('layerProgramFlow.groupedPaidReach', () => {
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
    maySendAnotherPaidCall: () => true,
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
  return { dispatched, compared: paidWins.mock.calls.length, paidShare: paidInside / mask.filter(Boolean).length, attempts: attemptsOf(outcome),
    said: 'verdict' in outcome ? outcome.verdict?.doubts[0]?.note : undefined };
}

it('sends a soft showdown loss on a reviewer-failed draft to the reviewer, who keeps the paid patch it finds clean', async () => {
  const result = await showdown('no-measurable-improvement', 'clean');
  expect(result, result.attempts).toMatchObject({ dispatched: 1, compared: 1, paidShare: 1, said: undefined });
});

it.each([
  ['retained-mark-contour', 'clean', 'Some of what you asked to remove may still show. Look closely.'],
  ['seam-regressed', 'still-failing', 'The edge of the edited area may look smeared. Look closely.'],
] as const)('a paid patch lost to the local draft (%s, then a review that is %s) is shown with its doubt, and no second call goes out', async (reason, paidReview, said) => {
  const result = await showdown(reason, paidReview);
  expect(result, result.attempts).toMatchObject({ dispatched: 1, compared: 1, paidShare: 1, said });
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
});

describe('layerProgramFlow.paidLineage', () => {
/**
 * The paid surgical route keeps one paid call per removal on a photo: it reads the session's spent set (the regional and
 * clean-plate routes write it) and follows a layer through a planner repair that replaced it under a new id.
 */
const SHA = 'a'.repeat(64);

function surgicalScene() {
  const size = { width: 64, height: 48 };
  const roi = { x: 0, y: 0, ...size };
  const pixel = (x: number, y: number) => y * size.width + x;
  const base = new Uint8Array(size.width * size.height * 4);
  const core = new Uint8Array(base.length / 4);
  const mask = new Uint8Array(base.length / 4);
  for (let y = 0; y < size.height; y++) for (let x = 0; x < size.width; x++) {
    const p = pixel(x, y);
    base.set([130, 130, 130, 255], p * 4);
    if (x >= 2 && x < 61 && y >= 2 && y < 45 && p !== pixel(39, 20)) mask[p] = 255;
    if (x === 8 && y >= 12 && y < 28) core[p] = 255;
  }
  // A dark rail crossing the matte that the local draft breaks: the detector's paid surgical finding.
  for (let y = 17; y < 22; y++) for (let x = 30; x < 59; x++) base.set([55, 57, 59, 255], pixel(x, y) * 4);
  const source: Raster = { ...size, data: base.slice() };
  const draft: Raster = { ...size, data: base.slice() };
  for (let p = 0; p < core.length; p++) if (core[p]) source.data.set([231, 31, 29, 255], p * 4);
  for (let y = 16; y < 23; y++) for (let x = 40; x < 48; x++) draft.data.set([130, 130, 130, 255], pixel(x, y) * 4);
  const atlas: PartAtlas = {
    workingSize: size, nativeSize: size,
    getMask: (_part, _grid, box = roi) => projectWriteScope(mask, size, size, box),
    getMarkCore: (_part, _grid, box = roi) => projectWriteScope(core, size, size, box),
    isReliable: () => true, listParts: () => ['mark'], listPicks: () => [],
  };
  const program: LayerProgram = { programId: 'paid-lineage', sourceSha256: SHA, steerEpoch: 0, queries: [], reframe: null, attempts: [],
    intent: [{ id: 'remove-intent', say: 'Remove the printed mark.', layerId: 'mark' }],
    pre: [{ id: 'mark', kind: 'patch', where: { part: 'mark' }, source: { op: 'remove-mark', params: {} }, detail: 'none' }], post: [] };
  return { size, source, draft, mask, atlas, program };
}

/** `mark` replaced by `markb` on the same part, as a planner repair turn splices it (the host-only op is kept, as on the original). */
function replacedProgram(program: LayerProgram): LayerProgram {
  const replaced = spliceLayerProgramRepair(program, 'mark', [{ ...program.pre[0]!, id: 'markb' }], [], null,
    { attemptId: 'repair-mark', layerId: 'mark', rung: 'model:repair-layer', sourceKind: 'op:remove-mark', outcome: 'applied', costMicros: 0,
      replacementLayerIds: ['markb'] });
  expect(replaced.pre.map(layer => layer.id)).toEqual(['markb']);
  return replaced;
}

afterEach(() => { vi.restoreAllMocks(); });

async function runSurgical(program: LayerProgram, spentPaidRemovals: Set<string>) {
  const { size, source, draft, mask, atlas } = surgicalScene();
  const repair = surgeryModule.repairSurgicalDamage;
  let detectorRuns = 0;
  // The real detector, with a local operator that cannot propose: the finding stays for the paid surgical route.
  vi.spyOn(surgeryModule, 'repairSurgicalDamage').mockImplementation(input => { detectorRuns++; return repair(input, { propose: () => null }); });
  type GenerativePort = NonNullable<NonNullable<Parameters<typeof runSourceWithContext>[4]>['runGenerative']>;
  // The image-edit port is a spy: it returns the crop unchanged, so nothing is ever sent anywhere.
  const service = vi.fn<GenerativePort>(async request => ({ ...request.rgbCrop, data: request.rgbCrop.data.slice() }));
  await runLayerProgramFlow({
    programId: program.programId, sourceSha256: SHA, goal: 'Remove the printed mark.', existingProgram: program, workingSource: source, atlas,
    pace: 'until-complete', sharePreviews: true, imageServicesAllowed: true, hasImageServiceCapacity: () => true,
    hasPaidComparisonCapacity: () => true, paidPatchCache: createPaidPatchCache(), spentPaidRemovals,
    checkPaidPatchPeople: async () => true, resolvePersonMask: () => new Uint8Array(mask.length),
    steerEpoch: 0, signal: new AbortController().signal, isSteerEpochCurrent: () => true,
    review: async () => ({ state: 'clean', doubts: [] }), propose: async () => null,
    scene: { working: size, native: size, backdrop: 'uncertain', subject: null, tilt: null, markRemoval: true,
      corners: [], parts: [], logoReference: false, upscale: false, generativeEditAvailable: true },
    writePermissionMask: { alpha: mask, size }, competitionConfig: { enabledKinds: { removal: false } },
    groundQuery: () => { throw new Error('The mark is already grounded.'); },
    runSource: (step, crop, alpha, ring) => ('generative' in step
      ? runSourceWithContext(step, crop, alpha, ring, { runGenerative: service })
      : { ...crop, data: sliceDestinationRoi(draft, crop.roi) }),
  });
  expect(detectorRuns, 'the surgical detector must run').toBeGreaterThan(0);
  return service.mock.calls.length;
}

it('a removal that already spent its call in this session gets no paid surgical call', async () => {
  const { program } = surgicalScene();
  expect(await runSurgical(program, new Set())).toBe(1);
  const paidCalls = await runSurgical(program, new Set([`${SHA}\u0000mark`]));
  console.info('paid lineage surgical spent', { paidCalls });
  expect(paidCalls).toBe(0);
});

it('the replacement of a layer that spent its call gets no paid surgical call', async () => {
  const replaced = replacedProgram(surgicalScene().program);
  const paidCalls = await runSurgical(replaced, new Set([`${SHA}\u0000mark`]));
  console.info('paid lineage surgical replaced-spent', { paidCalls });
  expect(paidCalls).toBe(0);
});

it('a replacement whose ancestor never spent, and a different spent removal, leave the one surgical call', async () => {
  const replaced = replacedProgram(surgicalScene().program);
  expect(await runSurgical(replaced, new Set())).toBe(1);
  expect(await runSurgical(replaced, new Set([`${SHA}\u0000other`, `${'b'.repeat(64)}\u0000mark`]))).toBe(1);
});

describe('one paid call per removal across the whole connected lineage (review round 1 breaks)', () => {
  it('Break 1 (split replacement lineage): one removal split by planner repair into [s1a, s1b] spends TWO paid calls', async () => {
    const masks: Record<string, Uint8Array> = {
      s1: new Uint8Array(size.width * size.height),
      q1: rect(8, 30, 14, 10),
      q2: rect(72, 30, 14, 10),
    };
    for (let i = 0; i < masks.s1!.length; i++) if (masks.q1![i] || masks.q2![i]) masks.s1![i] = 255;
    const source = solid(135);
    for (let i = 0; i < masks.s1!.length; i++) {
      if (masks.s1![i]) source.data.set([18, 28, 28, 255], i * 4);
      else {
        const tone = 120 + (i * 7) % 31;
        source.data.set([tone, tone + 3, tone - 5, 255], i * 4);
      }
    }
    const base = createFixture('single');
    const paidCalls: Source[] = [];
    vi.spyOn(paidPatchCompetition, 'paidPatchWins').mockResolvedValue({
      winner: 'paid', rankCalls: 0, reason: 'paid-measurably-better',
    });

    const initialLayer: Extract<Layer, { kind: 'patch' }> = {
      id: 's1', kind: 'patch', where: { part: 's1' }, detail: 'none', source: { inpaint: 'donor' },
    };
    const splitA: Extract<Layer, { kind: 'patch' }> = {
      id: 's1a', kind: 'patch', where: { part: 'q1' }, detail: 'none', source: { inpaint: 'lama' },
    };
    const splitB: Extract<Layer, { kind: 'patch' }> = {
      id: 's1b', kind: 'patch', where: { part: 'q2' }, detail: 'none', source: { inpaint: 'lama' },
    };
    const initialPlan = {
      kind: 'layer-program-plan' as const,
      queries: [],
      reframe: null,
      post: [],
      pre: [initialLayer],
      intent: [{ id: 'i-s1', layerId: 's1', say: 'Remove the cable.' }],
      summary: 'Remove the cable.',
    };
    const doubtS1: Doubt = {
      findingId: 'f-s1', layerId: 's1', primitive: 'surface', about: 'what',
      box: null, from: 'review', gating: true, repairable: true, note: 'cable silhouette remains',
    };
    const doubtA: Doubt = {
      findingId: 'f-a', layerId: 's1a', primitive: 'surface', about: 'what',
      box: null, from: 'review', gating: true, repairable: true, note: 'left ghost remains',
    };
    const doubtB: Doubt = {
      findingId: 'f-b', layerId: 's1b', primitive: 'surface', about: 'what',
      box: null, from: 'review', gating: true, repairable: true, note: 'right ghost remains',
    };

    let splitDone = false;
    const spentPaidRemovals = new Set<string>();
    const paidPatchCache = createPaidPatchCache();

    let allowPaid = false;
    const input: LayerProgramFlowInput = {
      ...base.flowInput,
      workingSource: source,
      paidPatchCache,
      spentPaidRemovals,
      hasImageServiceCapacity: () => true,
      hasPaidComparisonCapacity: () => true,
      atlas: {
        workingSize: size, nativeSize: size,
        getMask: (ref, _grid, roi) => {
          const m = 'part' in ref ? masks[ref.part] : undefined;
          return m ? (roi ? projectWriteScope(m, size, size, roi) : m) : null;
        },
        getMarkCore: (ref, _grid, roi) => {
          const m = 'part' in ref ? masks[ref.part] : undefined;
          return m ? (roi ? projectWriteScope(m, size, size, roi) : m) : null;
        },
        isReliable: () => true,
        listParts: () => Object.keys(masks),
        listPicks: () => [],
      },
      scene: {
        ...base.flowInput.scene,
        markRemoval: undefined,
        parts: [
          { id: 's1', kind: 'mark', label: 'cable', reliable: true, box: { left: 3300, top: 3000, right: 6700, bottom: 4200 } },
          { id: 'q1', kind: 'mark', label: 'cable left', reliable: true, box: { left: 3300, top: 3000, right: 5000, bottom: 4200 } },
          { id: 'q2', kind: 'mark', label: 'cable right', reliable: true, box: { left: 5000, top: 3000, right: 6700, bottom: 4200 } },
        ],
      },
      propose: async context => {
        if (context.mode === 'plan') return initialPlan;
        if (context.mode === 'repair' && !splitDone && context.repair?.targetLayerId === 's1') {
          splitDone = true;
          const reply = {
            kind: 'layer-program-repair' as const,
            targetLayerId: 's1',
            queries: [],
            reframe: null,
            replacementLayers: [splitA, splitB],
            summary: 'Split removal into two halves.',
          };
          expect(generalImageLayerProgramReplyAllowed(reply, context, false)).toBe(true);
          return reply;
        }
        return {
          kind: 'layer-program-cannot-meet' as const,
          layerId: context.repair?.targetLayerId ?? null,
          reason: 'No further local repair.',
          deliverBestDraft: true,
          summary: 'Retain.',
        };
      },
      review: async (_overview, _crops, intent) => {
        const hasSplit = intent.some(i => i.layerId === 's1a');
        if (!hasSplit) return { state: 'partial', doubts: [doubtS1] };
        if (!allowPaid) return { state: 'clean', doubts: [] };
        return { state: 'partial', doubts: [doubtA, doubtB] };
      },
      runSource: (operation, crop) => {
        const data = crop.data.slice();
        const paid = 'generative' in operation;
        if (paid) paidCalls.push(operation);
        for (let y = 0; y < crop.height; y++) for (let x = 0; x < crop.width; x++) {
          const at = (y + crop.roi.y) * size.width + x + crop.roi.x;
          if (!masks.s1![at]) continue;
          const tone = 120 + (at * 7) % 31;
          const delta = 'inpaint' in operation && operation.inpaint === 'lama' ? 2 : 0;
          data.set(paid ? [124, 127, 119, 255] : [tone + delta, tone + 3, tone - 5, 255], (y * crop.width + x) * 4);
        }
        return { ...crop, data };
      },
    };

    const localSplit = await runLayerProgramFlow({ ...input, imageServicesAllowed: false });
    expect(paidCalls).toHaveLength(0);
    expect(localSplit.program?.pre.map(l => l.id)).toEqual(['s1a', 's1b']);

    allowPaid = true;
    const afterFirstPaid = await runLayerProgramFlow({
      ...input,
      existingProgram: localSplit.program!,
      steerEpoch: 1,
    });
    expect(paidCalls).toHaveLength(1);

    await runLayerProgramFlow({
      ...input,
      existingProgram: afterFirstPaid.program!,
      steerEpoch: 2,
      steerDirection: 'Preserve surrounding texture',
      regionalRepairInstruction: 'Preserve surrounding texture',
    });
    expect(paidCalls).toHaveLength(1);
  });

  it('Break 2 (over touch-up descendant spends first, parent spends second): two paid calls on one removal', async () => {
    const masks: Record<string, Uint8Array> = {
      q1: rect(16, 30, 16, 10),
      s1_touchup_1: rect(56, 30, 16, 10),
    };
    const source = solid(135);
    for (let i = 0; i < size.width * size.height; i++) {
      if (masks.q1![i] || masks.s1_touchup_1![i]) source.data.set([18, 28, 28, 255], i * 4);
      else {
        const tone = 120 + (i * 7) % 31;
        source.data.set([tone, tone + 3, tone - 5, 255], i * 4);
      }
    }
    const base = createFixture('single');
    const paidCalls: string[] = [];
    const spentPaidRemovals = new Set<string>();
    const paidPatchCache = createPaidPatchCache();

    const baseProgram: LayerProgram = {
      programId: 'over-lineage',
      sourceSha256: base.flowInput.sourceSha256,
      steerEpoch: 0,
      queries: [],
      reframe: null,
      attempts: [],
      intent: [{ id: 'i-s1', layerId: 's1', say: 'Remove the cable.' }],
      pre: [{ id: 's1', kind: 'patch', where: { part: 'q1' }, detail: 'none', source: { inpaint: 'donor' } }],
      post: [],
    };
    const touchDoubt: Doubt = {
      findingId: 'f1', layerId: 's1', primitive: 'surface', about: 'what',
      box: { left: 5800, top: 3100, right: 7500, bottom: 4200 },
      from: 'review', gating: true, repairable: true, note: 'residual cable tip',
    };
    const withTouchUp = applyHostRepairStep(baseProgram, {
      kind: 'host-step',
      layerId: 's1',
      action: 'touch-up-over',
      rung: 'host:touch-up-over',
      patch: { source: { inpaint: 'lama' }, detail: 'none' },
    }, touchDoubt, 'att-touch');
    expect(parseLayerProgram(withTouchUp), describeLayerProgramRejection(withTouchUp)).not.toBeNull();
    expect(withTouchUp.pre.map(l => l.id)).toEqual(['s1', 's1_over_1']);

    const makeInput = (existingProgram: LayerProgram, steerEpoch: number): LayerProgramFlowInput => ({
      ...base.flowInput,
      workingSource: source,
      existingProgram,
      steerEpoch,
      steerDirection: 'Preserve surrounding texture',
      regionalRepairInstruction: 'Preserve surrounding texture',
      paidPatchCache,
      spentPaidRemovals,
      hasImageServiceCapacity: () => true,
      hasPaidComparisonCapacity: () => true,
      atlas: {
        workingSize: size, nativeSize: size,
        getMask: (ref, _grid, roi) => {
          const m = 'part' in ref ? masks[ref.part] : undefined;
          return m ? (roi ? projectWriteScope(m, size, size, roi) : m) : null;
        },
        getMarkCore: (ref, _grid, roi) => {
          const m = 'part' in ref ? masks[ref.part] : undefined;
          return m ? (roi ? projectWriteScope(m, size, size, roi) : m) : null;
        },
        isReliable: () => true,
        listParts: () => Object.keys(masks),
        listPicks: () => [],
      },
      scene: {
        ...base.flowInput.scene,
        markRemoval: undefined,
        parts: [
          { id: 'q1', kind: 'mark', label: 'cable', reliable: true, box: { left: 1600, top: 3000, right: 3300, bottom: 4200 } },
          { id: 's1_touchup_1', kind: 'mark', label: 'cable tip', reliable: true, box: { left: 5800, top: 3000, right: 7500, bottom: 4200 } },
        ],
      },
      review: async () => ({ state: 'clean', doubts: [] }),
      runSource: (operation, crop) => {
        const data = crop.data.slice();
        const paid = 'generative' in operation;
        const scope = paid ? paidMarkSourceScope(operation) : undefined;
        if (paid) paidCalls.push(JSON.stringify(crop.roi));
        const inZone = (gx: number, gy: number) => {
          if (!scope) return false;
          const zx = gx - scope.roi.x, zy = gy - scope.roi.y;
          return zx >= 0 && zy >= 0 && zx < scope.roi.width && zy < scope.roi.height && scope.alpha[zy * scope.roi.width + zx]! > 0;
        };
        for (let y = 0; y < crop.height; y++) for (let x = 0; x < crop.width; x++) {
          const gx = x + crop.roi.x, gy = y + crop.roi.y, at = gy * size.width + gx;
          const inTarget = masks.q1![at] || masks.s1_touchup_1![at];
          if (paid) {
            if (inTarget && inZone(gx, gy)) data.set([124, 127, 119, 255], (y * crop.width + x) * 4);
          } else if (inTarget) {
            const tone = 120 + (at * 7) % 31;
            data.set([tone, tone + 3, tone - 5, 255], (y * crop.width + x) * 4);
          }
        }
        return { ...crop, data };
      },
    });

    vi.spyOn(paidPatchCompetition, 'paidPatchWins').mockResolvedValue({
      winner: 'paid', rankCalls: 0, reason: 'paid-measurably-better',
    });
    const turn1 = await runLayerProgramFlow(makeInput(withTouchUp, 1));
    expect(paidCalls).toHaveLength(1);
    await runLayerProgramFlow(makeInput(turn1.program!, 2));
    expect(paidCalls).toHaveLength(1);
  });

  it('Break 3 (clean-plate withRetainedLocalLayers renames spent layer to local-removal): follow-up spends a SECOND paid call', async () => {
    const f = createFixture('detail');
    const singleLayer: Layer = {
      id: 's1', kind: 'patch', where: { part: 's1' }, detail: 'none',
      source: { op: 'remove-mark', params: { left: 0, top: 0, right: 10000, bottom: 10000 } },
    };
    const spentPaidRemovals = new Set<string>();
    const paidPatchCache = createPaidPatchCache();

    const first = await runLayerProgramFlow({
      ...f.flowInput,
      paidPatchCache,
      spentPaidRemovals,
      propose: async context => context.mode === 'plan'
        ? {
            kind: 'layer-program-plan', queries: [], reframe: null, post: [], pre: [singleLayer],
            intent: [{ id: 'i-s1', layerId: 's1', say: 'Remove the mark.' }], summary: 'Remove mark.',
          }
        : { kind: 'layer-program-cannot-meet', layerId: 's1', reason: 'Retain.', deliverBestDraft: true, summary: 'Retain.' },
    });
    expect(f.dispatch).toHaveBeenCalledTimes(1);
    expect(first.program?.pre.map(l => l.id)).toEqual(['local-removal', 's1']);

    await runLayerProgramFlow({
      ...f.flowInput,
      paidPatchCache,
      spentPaidRemovals,
      existingProgram: first.program!,
      steerEpoch: 1,
      steerDirection: 'Preserve surrounding texture',
      regionalRepairInstruction: 'Preserve surrounding texture',
    });
    expect(f.dispatch).toHaveBeenCalledTimes(1);
  });
});
});
