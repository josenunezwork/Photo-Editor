// Review round 2 repros (agy-carbon): a steer during the touch-up stays stale; sibling surgery stays out of the touch-up pass.
import { afterEach, expect, it, vi } from 'vitest';
import * as paidPatchCompetition from '@/lib/automation/generalImage/sources/paidPatchCompetition';
import type { Doubt, Layer, LayerProgram, Source } from '@/lib/automation/generalImage/layerProgramTypes';
import { projectWriteScope } from '@/lib/automation/generalImage/matteExpr';
import { runLayerProgramFlow } from './layerProgramFlow';
import { createFixture, rect, size } from './layerProgramFlow.unionPaid.fixture';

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

it('Round 2 break 1: worker error after steerEpoch advances during post-paid touch-up must return stale and never publish stale callbacks', async () => {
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
  const touchMask = new Uint8Array(mask.length).map((_, at) => inRect(SMUDGE, at) ? 255 : 0);
  const atlas = {
    ...f.flowInput.atlas,
    getMask: (
      ref: Parameters<typeof f.flowInput.atlas.getMask>[0],
      grid: Parameters<typeof f.flowInput.atlas.getMask>[1],
      roi?: Parameters<typeof f.flowInput.atlas.getMask>[2],
    ) => {
      if ('part' in ref && ref.part.startsWith('s1_touchup_')) {
        return roi ? projectWriteScope(touchMask, size, size, roi) : touchMask;
      }
      return f.flowInput.atlas.getMask(ref, grid, roi);
    },
  };

  let activeSteerEpoch = 0;
  const staleCallbackEvents: string[] = [];
  const dispatches: Source[] = [];

  const outcome = await runLayerProgramFlow({
    ...f.flowInput,
    atlas,
    steerEpoch: 0,
    isSteerEpochCurrent: ep => ep === activeSteerEpoch,
    scene: { ...f.flowInput.scene, markRemoval: undefined, parts: [{ id: 's1', kind: 'mark', label: 'cable', reliable: true, box: { left: 3300, top: 3000, right: 6700, bottom: 4200 } }] },
    hasImageServiceCapacity: () => true,
    hasPaidComparisonCapacity: () => true,
    onProgram: (prog: LayerProgram) => {
      if (activeSteerEpoch !== 0) staleCallbackEvents.push(`onProgram(epoch=${prog.steerEpoch})`);
    },
    onVerdict: () => {
      if (activeSteerEpoch !== 0) staleCallbackEvents.push('onVerdict');
    },
    onBestReviewedDraft: (_exec, restored) => {
      if (activeSteerEpoch !== 0) staleCallbackEvents.push(`onBestReviewedDraft(restored=${restored})`);
    },
    propose: async context => context.mode === 'plan' ? plan
      : { kind: 'layer-program-cannot-meet', layerId: 's1', reason: 'Retain.', deliverBestDraft: true, summary: 'Retain.' },
    review: async () => dispatches.length === 0 ? { state: 'partial', doubts: [finding] } : { state: 'partial', doubts: [smudge] },
    runSource: (operation, crop) => {
      if ('generative' in operation) {
        dispatches.push(operation);
      } else if (dispatches.length > 0) {
        activeSteerEpoch = 1;
        throw new Error('Worker RPC aborted due to steer');
      }
      const data = crop.data.slice();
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

  expect(staleCallbackEvents).toEqual([]);
  expect(outcome.status).toBe('stale');
});

it('Round 2 break 2: sibling remove-mark surgery skipped during pendingPaidRepair runs during postPaid and rolls back a clean, contained touch-up', async () => {
  vi.spyOn(paidPatchCompetition, 'paidPatchWins').mockResolvedValue({ winner: 'paid', rankCalls: 0, reason: 'paid-measurably-better' });
  const f = createFixture('single');
  const s1Mask = rect(32, 30, 32, 10);
  const s2Rect = { x: 2, y: 2, width: 28, height: 20 };
  const s2CoreMask = rect(4, 4, 22, 12); // 264 pixels >= MIN_CORE_PIXELS (200)
  const s2LeftoverRect = { x: 8, y: 6, width: 10, height: 4 }; // 40 pixels >= MIN_RESIDUE_PIXELS (24)
  const s2Mask = rect(s2Rect.x, s2Rect.y, s2Rect.width, s2Rect.height);
  f.masks.s1 = s1Mask;
  f.masks.s2 = s2Mask;

  for (let i = 0; i < s1Mask.length; i++) {
    if (s2CoreMask[i]) {
      f.source.data.set([214, 32, 36, 255], i * 4);
    } else if (s1Mask[i]) {
      f.source.data.set([18, 28, 28, 255], i * 4);
    } else {
      const tone = textured(i);
      f.source.data.set([tone, tone + 3, tone - 5, 255], i * 4);
    }
  }

  const touchMask = new Uint8Array(s1Mask.length).map((_, at) => inRect(SMUDGE, at) ? 255 : 0);
  const atlas = {
    ...f.flowInput.atlas,
    listParts: () => ['s2', 's1'],
    getMask: (
      ref: Parameters<typeof f.flowInput.atlas.getMask>[0],
      _grid: Parameters<typeof f.flowInput.atlas.getMask>[1],
      roi?: Parameters<typeof f.flowInput.atlas.getMask>[2],
    ) => {
      if ('part' in ref && ref.part.startsWith('s1_touchup_')) {
        return roi ? projectWriteScope(touchMask, size, size, roi) : touchMask;
      }
      const m = 'part' in ref ? f.masks[ref.part] : undefined;
      return m ? (roi ? projectWriteScope(m, size, size, roi) : m) : null;
    },
    getMarkCore: (
      ref: Parameters<typeof f.flowInput.atlas.getMask>[0],
      _grid: Parameters<typeof f.flowInput.atlas.getMask>[1],
      roi?: Parameters<typeof f.flowInput.atlas.getMask>[2],
    ) => {
      const m = 'part' in ref ? (ref.part === 's2' ? s2CoreMask : f.masks[ref.part]) : undefined;
      return m ? (roi ? projectWriteScope(m, size, size, roi) : m) : null;
    },
  };

  const layerS2: Extract<Layer, { kind: 'patch' }> = {
    id: 's2', kind: 'patch', where: { part: 's2' }, detail: 'none',
    source: { op: 'remove-mark', params: { left: 0, top: 0, right: 10000, bottom: 10000 } },
  };
  const layerS1: Extract<Layer, { kind: 'patch' }> = {
    id: 's1', kind: 'patch', where: { part: 's1' }, detail: 'none',
    source: { inpaint: 'donor' },
  };
  const plan = {
    kind: 'layer-program-plan' as const, queries: [], reframe: null, post: [], pre: [layerS2, layerS1],
    intent: [
      { id: 'i-s2', layerId: 's2', say: 'Remove the red stamp.' },
      { id: 'i-s1', layerId: 's1', say: 'Remove the cable.' },
    ],
    summary: 'Remove both.',
  };
  const findingS1: Doubt = {
    findingId: 'f1', layerId: 's1', primitive: 'surface', about: 'what', box: null, from: 'review', gating: true, repairable: true,
    note: 'cable left as flat brown silhouette',
  };
  const smudgeS1: Doubt = {
    findingId: 'f9', layerId: 's1', primitive: 'surface', about: 'what', box: toNorm(SMUDGE), from: 'review', gating: true,
    repairable: true, note: 'Small smudge where plug was removed.',
  };

  // No LaMa on this runtime: the touch-up takes the donor rung.
  const { inpaintLamaAvailable: _lama, ...sceneWithoutLama } = f.flowInput.scene;
  let reviewedOnce = false;
  const dispatches: Source[] = [];
  const outcome = await runLayerProgramFlow({
    ...f.flowInput,
    atlas,
    writePermissionMask: { alpha: new Uint8Array(size.width * size.height).fill(255), size },
    goal: 'Remove the red stamp and the cable.',
    scene: {
      ...sceneWithoutLama,
      markRemoval: true,
      parts: [
        { id: 's2', kind: 'mark', label: 'stamp', reliable: true, box: toNorm(s2Rect) },
        { id: 's1', kind: 'mark', label: 'cable', reliable: true, box: toNorm({ x: 32, y: 30, width: 32, height: 10 }) },
      ],
    },
    hasImageServiceCapacity: () => reviewedOnce,
    hasPaidComparisonCapacity: () => true,
    propose: async context => context.mode === 'plan' ? plan
      : { kind: 'layer-program-cannot-meet', layerId: 's1', reason: 'Retain.', deliverBestDraft: true, summary: 'Retain.' },
    review: async ({ after }) => {
      reviewedOnce = true;
      if (dispatches.length === 0) return { state: 'partial', doubts: [findingS1] };
      const at = (SMUDGE.y + 4) * size.width + SMUDGE.x + 3;
      return after.data[at * 4] === SMUDGE_TONE ? { state: 'partial', doubts: [smudgeS1] } : { state: 'clean', doubts: [] };
    },
    runSource: (operation, crop) => {
      if ('generative' in operation) dispatches.push(operation);
      const data = crop.data.slice();
      for (let y = 0; y < crop.height; y++) for (let x = 0; x < crop.width; x++) {
        const at = (y + crop.roi.y) * size.width + x + crop.roi.x;
        const o = (y * crop.width + x) * 4;
        if ('op' in operation && operation.op === 'remove-mark') {
          if (s2Mask[at] && !inRect(s2LeftoverRect, at)) {
            const v = textured(at);
            data.set([v, v + 3, v - 5, 255], o);
          }
        } else if ('generative' in operation) {
          if (s1Mask[at]) data.set(inRect(SMUDGE, at) ? [SMUDGE_TONE, SMUDGE_TONE + 2, SMUDGE_TONE - 4, 255] : [124, 127, 119, 255], o);
        } else if (s1Mask[at] || touchMask[at]) {
          const v = textured(at);
          data.set([v, v + 3, v - 5, 255], o);
        }
      }
      return { ...crop, data };
    },
  });

  expect(dispatches).toHaveLength(1);
  expect(outcome.status).toBe('completed');
  const attempts = JSON.stringify(outcome.program?.attempts.map(a => `${a.layerId}:${a.rung}/${a.outcome}/${a.reason ?? ''}`));
  expect(outcome.program?.attempts.some(a => a.rung === 'host:touch-up-over' && a.outcome === 'applied'), attempts).toBe(true);
  expect('verdict' in outcome && outcome.verdict.state, attempts).toBe('clean');
});
