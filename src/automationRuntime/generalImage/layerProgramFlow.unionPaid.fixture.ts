import { vi } from 'vitest';
import type { Layer, PartAtlas, Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import type { LayerProgramWireScene } from '@/lib/automation/generalImage/layerProgramContract';
import type { LayerProgramExecutionResult } from '@/lib/automation/generalImage/layerProgramRunner';
import { projectWriteScope } from '@/lib/automation/generalImage/matteExpr';
import { paidMarkSourceScope } from '@/lib/automation/generalImage/paidMarkFootprint';
import { createPaidPatchCache } from './paidPatchCache';
import type { runLayerProgramFlow } from './layerProgramFlow';

export const size = { width: 96, height: 96 };
export function solid(tone: number): Raster {
  const data = new Uint8Array(size.width * size.height * 4);
  for (let i = 0; i < data.length; i += 4) data.set([tone, tone, tone, 255], i);
  return { ...size, data };
}
export function rect(x: number, y: number, w: number, h: number) {
  const mask = new Uint8Array(size.width * size.height);
  for (let yy = y; yy < y + h; yy++) mask.fill(255, yy * size.width + x, yy * size.width + x + w);
  return mask;
}
export function createFixture(mode: 'union' | 'clean' | 'protect' | 'detail' | 'single' | 'veto' | 'untouched' | 'area' | 'clip' = 'union') {
  const masks: Record<string, Uint8Array> = { s1: rect(32, 30, 32, 10), s2: rect(32, 42, 32, 10), s3: rect(32, 54, 32, 10), digit: rect(35, 28, 3, 4), label: rect(67, 43, 2, 5) };
  if (mode === 'clip') masks.digit = rect(32, 30, 16, 10);
  if (mode === 'area') masks.product = rect(32, 30, 32, 34);
  const ids = mode === 'single' ? ['s1'] : ['s1', 's2', 's3'];
  const source = solid(135);
  for (const id of ids) for (let i = 0; i < masks[id]!.length; i++) if (masks[id]![i]) source.data.set([18, 28, 28, 255], i * 4);
  const atlas: PartAtlas = {
    workingSize: size, nativeSize: size,
    getMask: (ref, _grid, roi) => {
      const mask = 'part' in ref ? masks[ref.part] : undefined;
      return mask ? roi ? projectWriteScope(mask, size, size, roi) : mask : null;
    },
    getMarkCore: (ref, _grid, roi) => {
      const mask = 'part' in ref ? masks[ref.part] : undefined;
      return mask ? roi ? projectWriteScope(mask, size, size, roi) : mask : null;
    },
    isReliable: () => true, listParts: () => Object.keys(masks), listPicks: () => [],
    ...(mode === 'area' ? { listPartMeta: () => [{ id: 'product', kind: 'product' as const, label: 'Product',
      box: { left: 3300, top: 3000, right: 6700, bottom: 6700 }, coverage: 0.12, dominantRgb: [135, 135, 135] as const, reliable: true }] } : {}),
    listEdgeProtectedParts: () => mode === 'detail' || mode === 'clip' ? ['digit', 'label'] : [],
  };
  const layers: Layer[] = ids.map(id => ({ id, kind: 'patch', where: { part: id }, detail: 'none',
    ...(mode === 'protect' ? { protect: { part: 'digit' } } : {}),
    source: { op: 'remove-mark', params: { left: 0, top: 0, right: 10000, bottom: 10000 } } }));
  const scene: LayerProgramWireScene = { markRemoval: true, native: size, working: size, backdrop: 'plain', subject: { x: 4, y: 4, width: 88, height: 88 },
    tilt: null, corners: [], logoReference: false, upscale: false, inpaintDonorAvailable: true, inpaintLamaAvailable: true, generativeEditAvailable: true,
    parts: ids.map(id => ({ id, kind: 'mark', label: id, reliable: true, box: { left: 3300, top: 3000, right: 6700, bottom: 6700 } })) };
  let local = null as LayerProgramExecutionResult | null;
  let scope = null as ReturnType<typeof paidMarkSourceScope> | null;
  let rankCalls = 0;
  const journal = vi.fn();
  const dispatch = vi.fn();
  const admission = vi.fn(() => true);
  const flowInput: Parameters<typeof runLayerProgramFlow>[0] = { paidPatchCache: createPaidPatchCache(), programId: 'union-test', sourceSha256: 'a'.repeat(64), goal: 'Remove the printed marks.',
    workingSource: source, scene, atlas, pace: 'until-complete', sharePreviews: true, imageServicesAllowed: true, steerEpoch: 0,
    signal: new AbortController().signal, isSteerEpochCurrent: () => true,
    groundQuery: query => ({ kind: 'resolved', id: query.id, reliable: true, box: { left: 0, top: 0, right: 10000, bottom: 10000 } }),
    competitionConfig: { enabledKinds: { removal: false } }, checkPaidPatchPeople: async () => true,
    allowPaidRemoval: admission, onJournal: journal,
    onDraftArrived: arrival => { if (!local) local = arrival.execution; },
    propose: async context => context.mode === 'plan'
      ? { kind: 'layer-program-plan', queries: [], reframe: null, post: [], pre: layers,
        intent: ids.map(id => ({ id: `i-${id}`, layerId: id, say: 'Remove the mark.' })), summary: 'Remove marks.' }
      : { kind: 'layer-program-cannot-meet', layerId: ids[0]!, reason: 'Retain the local result.', deliverBestDraft: true, summary: 'Retain result.' },
    review: async () => ({ state: 'clean', doubts: [] }),
    rankLayerCandidates: async () => { const winner = rankCalls++ % 2 ? 'A' : 'B'; return { winner, ranking: [winner, winner === 'A' ? 'B' : 'A'], reason: 'Cleaner surface.', defectBox: null }; },
    runSource: (operation, crop) => {
      const paid = 'generative' in operation;
      if (paid) { dispatch(); scope = paidMarkSourceScope(operation); }
      const data = crop.data.slice();
      for (let y = 0; y < crop.height; y++) for (let x = 0; x < crop.width; x++) {
        const i = (y + crop.roi.y) * size.width + x + crop.roi.x;
        if (paid || ids.some(id => masks[id]![i])) {
          const tone = paid || mode === 'clean' ? 135 : mode === 'veto' ? (x + crop.roi.x === 45 ? 30 : 128) : 65;
          data.set([tone, tone, tone, 255], (y * crop.width + x) * 4);
        }
      }
      if (paid && mode === 'untouched') {
        const at = ((35 - crop.roi.y) * crop.width + 40 - crop.roi.x) * 4;
        data.set(crop.data.subarray(at, at + 4), at);
      }
      return { ...crop, data };
    },
  };
  return { dispatch, get scope(): ReturnType<typeof paidMarkSourceScope> | null { return scope; }, get local() { return local; }, source, masks, admission, journal, get rankCalls() { return rankCalls; }, flowInput };
}
