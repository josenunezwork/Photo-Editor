// Review round 1 repros (agy-carbon): post-paid touch-up escapes and native 2x Keep containment.
import { afterEach, expect, it, vi } from 'vitest';
import * as paidPatchCompetition from '@/lib/automation/generalImage/sources/paidPatchCompetition';
import type { Doubt, Layer, Raster, Source } from '@/lib/automation/generalImage/layerProgramTypes';
import { paidRemovalZone, type PaidRemovalZone } from '@/lib/automation/generalImage/paidMarkFootprint';
import { buildLayerProgramOperationRaster, renderLayerProgramPublication } from '@/lib/automation/generalImage/layerProgramKeep';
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
