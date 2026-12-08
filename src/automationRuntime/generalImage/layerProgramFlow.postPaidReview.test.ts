// Review round 1 repros (fable): every non-accepting exit of the post-paid touch-up pass delivers the paid draft.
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

function postPaidRun(options: Readonly<{ findings?: readonly Doubt[]; touchMatte?: typeof SMUDGE; afterTouch?: 'clean' | 'same'; extra?: Partial<LayerProgramFlowInput> }> = {}) {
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
    ...(options.extra ?? {}),
  });
  return { run, f, mask, dispatches, sources, input };
}

function cropMask(mask: Uint8Array, roi: Readonly<{ x: number; y: number; width: number; height: number }>) {
  const out = new Uint8Array(roi.width * roi.height);
  for (let y = 0; y < roi.height; y++) for (let x = 0; x < roi.width; x++) out[y * roi.width + x] = mask[(y + roi.y) * size.width + x + roi.x]!;
  return out;
}

it('a post-paid touch-up whose mark-stroke query grounds as missing still delivers the paid draft with no further rung', async () => {
  const repairTurns: string[] = [];
  const { input: base } = setup();
  const { run, dispatches, sources } = postPaidRun({ afterTouch: 'same', extra: {
    groundQuery: query => query.id.includes('_touchup_')
      ? { kind: 'missing', id: query.id, query: query.query, noun: 'smudge', reason: 'No high-contrast stroke.' }
      : base.groundQuery!(query, undefined as never, undefined as never),
    propose: async context => {
      if (context.mode === 'plan') return plan;
      repairTurns.push(context.mode + ':' + (context.repair?.openFindings ? 'grouped' : 'single'));
      return { kind: 'layer-program-cannot-meet', layerId: 's1', reason: 'Retain the local result.', deliverBestDraft: true, summary: 'Retain result.' };
    },
  } });
  const outcome = await run;
  const attempts = attemptsOf(outcome);
  expect(dispatches, attempts).toHaveLength(1);
  // The paid draft was final when the touch-up started: nothing after the paid call may ask the planner or run another source.
  expect(repairTurns, attempts).toEqual([]);
  expect(sources.slice(sources.indexOf('generative') + 1), attempts).toEqual([]);
  expect(outcome.status, attempts).toBe('completed');
});

it('a critic failure while reviewing the post-paid touch-up still delivers the reviewed paid draft', async () => {
  let reviews = 0;
  const { run, dispatches } = postPaidRun({ extra: {
    review: async () => {
      reviews += 1;
      if (dispatches.length === 0) return { state: 'partial', doubts: [finding] };
      if (reviews >= 3) throw new Error('critic transport failed');
      return { state: 'partial', doubts: [smudge] };
    },
  } });
  const outcome = await run;
  expect(dispatches).toHaveLength(1);
  expect(outcome.status).toBe('completed');
});
