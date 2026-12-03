import { expect, it, onTestFinished, vi } from 'vitest';
import type { Layer, LayerProgram, PartAtlas, Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import type { LayerProgramWireScene } from '@/lib/automation/generalImage/layerProgramContract';
import type { LayerProgramExecutionResult } from '@/lib/automation/generalImage/layerProgramRunner';
import { evaluateGeneratedVsLocalDraft } from '@/lib/automation/generalImage/sources/generatedDraftSelection';
import { computeRing, projectWriteScope, resolveMatte } from '@/lib/automation/generalImage/matteExpr';
import { paidMarkSourceScope } from '@/lib/automation/generalImage/paidMarkFootprint';
import { buildLayerProgramOperationRaster, renderLayerProgramPublication } from '@/lib/automation/generalImage/layerProgramKeep';
import { GENERAL_IMAGE_PAID_JOURNAL_COPY as PAID_JOURNAL } from './generalImagePaidJournalCopy';
import { createPaidPatchCache } from './paidPatchCache';
import { runLayerProgramFlow, exceedsUnionProductAreaCap, resolvePaidMarkAdmission, compositePaidPatchOverLocal, evaluatePaidDetailRetentionVeto, PAID_DETAIL_RETENTION_MAX_REMOVED_FRACTION } from './layerProgramFlow';

import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { buildTier0SceneModel } from '@/lib/automation/generalImage/sceneModel';
import type { GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { candidateFixtureStatus } from '@/test/generalImageCandidateFixture';
import { generalImageTestTurn } from '@/test/generalImageModelFixture';
import * as flowModule from './layerProgramFlow';
import * as workerSources from './generalImageProgramWorkerSources';
import { createGeneralImageTaskController } from './generalImageTaskController';

const size = { width: 96, height: 96 };
function solid(tone: number): Raster {
  const data = new Uint8Array(size.width * size.height * 4);
  for (let i = 0; i < data.length; i += 4) data.set([tone, tone, tone, 255], i);
  return { ...size, data };
}
function rect(x: number, y: number, w: number, h: number) {
  const mask = new Uint8Array(size.width * size.height);
  for (let yy = y; yy < y + h; yy++) mask.fill(255, yy * size.width + x, yy * size.width + x + w);
  return mask;
}
function createFixture(mode: 'union' | 'clean' | 'protect' | 'detail' | 'single' | 'veto' | 'untouched' | 'area' | 'clip' = 'union') {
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
          const tone = paid || mode === 'clean' ? 135 : mode === 'veto' && x + crop.roi.x === 45 ? 30 : 65;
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
  return { dispatch, get scope() { return scope; }, get local() { return local; }, source, masks, admission, journal, get rankCalls() { return rankCalls; }, flowInput };
}
async function fixture(mode?: Parameters<typeof createFixture>[0]) {
  const f = createFixture(mode);
  const result = await runLayerProgramFlow(f.flowInput);
  return { ...f, result };
}
it('(a) dispatches exactly one paid union after overlapping sibling removals', async () => {
  const f = await fixture();
  expect(f.dispatch, JSON.stringify({status: f.result.status, reason: 'reason' in f.result ? f.result.reason : null, program: f.result.program, admission: f.admission.mock.calls})).toHaveBeenCalledTimes(1);
  expect(f.scope).toBeDefined();
  expect(f.result.status).toBe('completed');
  if (f.result.status !== 'completed') throw new Error('Expected completed');
  expect(f.result.program.pre.filter(layer => layer.kind === 'patch' && 'generative' in layer.source)).toHaveLength(1);
  expect(f.result.program.pre.at(-1)!.where).toEqual({ union: [{ part: 's1' }, { part: 's2' }, { part: 's3' }] });
  expect(f.result.execution.raster.data[(35 * 96 + 40) * 4]).toBe(135);
});
it('(b) keeps protected detail and all outside-alpha pixels identical to the local draft at preview and Keep', async () => {
  const f = await fixture('detail');
  expect(f.dispatch, JSON.stringify({status: f.result.status, reason: 'reason' in f.result ? f.result.reason : null, program: f.result.program, admission: f.admission.mock.calls})).toHaveBeenCalledTimes(1);
  if (f.result.status !== 'completed' || !f.local || !f.scope) throw new Error('Expected paid and local results');
  const alpha = new Uint8Array(96 * 96);
  for (let y = 0; y < f.scope.roi.height; y++) for (let x = 0; x < f.scope.roi.width; x++) alpha[(y + f.scope.roi.y) * 96 + x + f.scope.roi.x] = f.scope.alpha[y * f.scope.roi.width + x]!;
  for (let i = 0; i < alpha.length; i++) if (!alpha[i] || f.masks.digit![i] || f.masks.label![i]) {
    expect(f.result.execution.raster.data.slice(i * 4, i * 4 + 4)).toEqual(f.local.raster.data.slice(i * 4, i * 4 + 4));
  }
  const native = { width: 192, height: 192, data: new Uint8Array(192 * 192 * 4) };
  for (let y = 0; y < 192; y++) for (let x = 0; x < 192; x++) native.data.set(f.source.data.subarray((Math.floor(y / 2) * 96 + Math.floor(x / 2)) * 4, (Math.floor(y / 2) * 96 + Math.floor(x / 2)) * 4 + 4), (y * 192 + x) * 4);
  const publish = (e: LayerProgramExecutionResult) => renderLayerProgramPublication(native, buildLayerProgramOperationRaster(e).programSteps ?? []).after;
  const local = publish(f.local), paid = publish(f.result.execution);
  for (let y = 0; y < 192; y++) for (let x = 0; x < 192; x++) {
    const i = Math.floor(y / 2) * 96 + Math.floor(x / 2);
    if (f.masks.digit![i] || f.masks.label![i]) expect(paid.data.slice((y * 192 + x) * 4, (y * 192 + x) * 4 + 4)).toEqual(local.data.slice((y * 192 + x) * 4, (y * 192 + x) * 4 + 4));
  }
});
it('(c) refuses planner-protected core pixels', async () => { expect((await fixture('protect')).dispatch).not.toHaveBeenCalled(); });
it('(f) does not dispatch below the floor trigger', async () => { expect((await fixture('clean')).dispatch).not.toHaveBeenCalled(); });
it('pins the detail veto at forty percent and ignores matte seams', () => {
  expect(PAID_DETAIL_RETENTION_MAX_REMOVED_FRACTION).toBe(0.4);
  const before = solid(160), local = solid(210), paid = solid(210);
  const roi = { x: 20, y: 20, width: 60, height: 60 }, admittedAlpha = new Uint8Array(3600).fill(255);
  for (let y = 30; y < 60; y++) { local.data.set([30, 30, 30, 255], (y * 96 + 40) * 4); }
  const veto = evaluatePaidDetailRetentionVeto({ before, local, paid, roi, admittedAlpha });
  expect(veto).toMatchObject({ vetoed: true, removedFraction: 1 });
  expect(veto.recoveredPixels).toBeGreaterThanOrEqual(12);
  expect(evaluatePaidDetailRetentionVeto({ before, local: solid(65), paid, roi, admittedAlpha }).vetoed).toBe(false);
});

it('(d) rejects erased recovered glyphs before a paid-preferring comparison can accept them', async () => {
  const f = await fixture('veto');
  expect(f.dispatch).toHaveBeenCalledOnce();
  if (f.result.status !== 'completed' || !f.local || !f.scope) throw new Error('Expected executions');
  const { roi, alpha } = f.scope;
  const selection = evaluateGeneratedVsLocalDraft({ taskKind: 'clean-plate', before: f.source, local: f.local.raster,
    generated: solid(135), matte: { roi, alpha, band: computeRing(alpha, roi.width, roi.height, 12), reliable: true }, core: alpha });
  expect(selection.winner).toBe('paid');
  expect(f.result.execution.raster.data).toEqual(f.local.raster.data);
  expect(f.result.program.attempts.some(a => a.outcome === 'superseded' && a.reason?.includes('detail-retention veto'))).toBe(true);
  expect(f.journal.mock.calls.filter(([, text]) => text.includes('detail-retention veto'))).toHaveLength(1);
  expect(f.rankCalls).toBe(0);
});

it('pins the veto boundary without moving edge energy elsewhere', () => {
  const before = solid(210), local = solid(210), roi = { x: 10, y: 10, width: 80, height: 80 };
  const admittedAlpha = new Uint8Array(6400).fill(255);
  for (let y = 15; y < 80; y++) local.data.set([10, 10, 10, 255], (y * 96 + 45) * 4);
  for (const [tone, vetoed] of [[88, false], [92, true]] as const) {
    const paid = solid(210);
    for (let y = 15; y < 80; y++) paid.data.set([tone, tone, tone, 255], (y * 96 + 45) * 4);
    expect(evaluatePaidDetailRetentionVeto({before, local, paid, roi, admittedAlpha}).vetoed).toBe(vetoed);
  }
});

it('caps broad reliable products and preserves fractional-alpha Keep semantics', () => {
  const mask = rect(20, 20, 40, 40);
  const atlas: PartAtlas = { workingSize: size, nativeSize: size, getMask: () => mask, isReliable: () => true,
    listPicks: () => [], listParts: () => ['product'], listPartMeta: () => [{ id: 'product', kind: 'product', label: 'Product', box: { left: 2000, top: 2000, right: 6000, bottom: 6000 }, coverage: 0.25, dominantRgb: [135, 135, 135], reliable: true }] };
  const roi = { x: 20, y: 20, width: 40, height: 40 };
  expect(exceedsUnionProductAreaCap(atlas, roi, new Uint8Array(1600).fill(255))).toBe(true);
  const quarter = new Uint8Array(1600); quarter.fill(255, 0, 400);
  expect(exceedsUnionProductAreaCap(atlas, roi, quarter)).toBe(false);
  const local = solid(65), patch = { width: 40, height: 40, data: new Uint8Array(6400).fill(255) };
  const alpha = new Uint8Array(1600).fill(128); alpha[0] = 0;
  const combined = compositePaidPatchOverLocal(local, patch, roi, alpha);
  expect(combined.data[(20 * 96 + 20) * 4]).toBe(65);
  expect(combined.data[(20 * 96 + 21) * 4]).toBeGreaterThan(65);
  expect(combined.data[(20 * 96 + 21) * 4]).toBeLessThan(255);
});
it.each(['detail', 'untouched'] as const)('replays retained %s with the paid cache and no new image call', async mode => {
  const f = await fixture(mode);
  if (f.result.status !== 'completed') throw new Error('Expected completion');
  const output = f.result.execution.raster.data.slice();
  const replay = await runLayerProgramFlow({ ...f.flowInput, existingProgram: f.result.program,
    imageServicesAllowed: true, sharePreviews: false,
  });
  expect(f.dispatch).toHaveBeenCalledOnce();
  expect(f.journal.mock.calls.filter(([, text]) => text === PAID_JOURNAL.unionDispatch(3))).toHaveLength(1);
  expect(replay.status).toBe('completed');
  if (replay.status !== 'completed') throw new Error('Expected replay');
  expect(replay.execution.raster.data).toEqual(output);
});
it('(e) pins unchanged single-layer evidence', async () => {
  const f = await fixture('single');
  expect(f.dispatch).toHaveBeenCalledOnce();
  if (f.result.status !== 'completed' || !f.scope) throw new Error('Expected completion');
  expect({ roi: f.scope.roi, pixels: f.scope.alpha.filter(Boolean).length,
    alphaSum: f.scope.alpha.reduce((n,v)=>n+v,0), patches: f.result.execution.retainedPatches.length })
    .toEqual({ roi: { x: 20, y: 18, width: 56, height: 34 }, pixels: 320, alphaSum: 81600, patches: 1 });
});

it('admits exactly fifteen percent protected clipping and never reclassifies hard permission', () => {
  const size = { width: 10, height: 10 }, roi = { x: 0, y: 0, ...size };
  const core = new Uint8Array(100).fill(255), detail = new Uint8Array(100);
  const atlas: PartAtlas = { workingSize: size, nativeSize: size, isReliable: () => true,
    listParts: () => ['mark', 'detail'], listPicks: () => [], listEdgeProtectedParts: () => ['detail'],
    getMask: ref => 'part' in ref && ref.part === 'mark' ? core : detail };
  const layer: Layer = { id: 'remove', kind: 'patch', where: { part: 'mark' }, source: { op: 'remove-mark', params: {} }, detail: 'none' };
  const program: LayerProgram = { programId: 'ratio', sourceSha256: 'a'.repeat(64), steerEpoch: 0,
    queries: [], intent: [{ id: 'remove', layerId: 'remove', say: 'Remove the mark.' }], pre: [layer], post: [], reframe: null, attempts: [] };
  const before = { ...size, data: new Uint8Array(400).fill(255) };
  for (const count of [15, 16]) {
    detail.fill(0); detail.fill(255, 0, count);
    const admission = resolvePaidMarkAdmission({ program, layer, atlas, roi, core, alpha: core, before, permissions: [] });
    expect(admission?.protectedClippedPixels).toBe(count);
    expect(admission?.canOverride).toBe(count === 15);
  }
  detail.fill(0); detail.fill(255, 0, 15);
  const permission = core.slice(); permission[0] = 0;
  const admission = resolvePaidMarkAdmission({ program, layer, atlas, roi, core, alpha: core, before, permissions: [{ alpha: permission, size }] });
  expect(admission).toMatchObject({ protectedClippedPixels: 14, clippedMarkPixels: 1, canOverride: false });
});

it.each(['union', 'veto'] as const)('journals the real task %s dispatch, reservation, settlement and decision', async mode => {
  const f = createFixture(mode);
  const source = { id: 'source', name: 'Synthetic panel', role: 'source' as const,
    ...encodeGeneralImagePixels(size.width, size.height, f.source.data)! };
  const sceneModel = buildTier0SceneModel({ pixels: source, nativeSize: size,
    documentRevision: 'union-journal', tools: { segmentText: async () => [] } })!;
  const realFlow = flowModule.runLayerProgramFlow;
  const flow = vi.spyOn(flowModule, 'runLayerProgramFlow').mockImplementation(input => realFlow({ ...input,
    competitionConfig: f.flowInput.competitionConfig, rankLayerCandidates: f.flowInput.rankLayerCandidates,
  }));
  onTestFinished(() => flow.mockRestore());
  const sources = vi.spyOn(workerSources, 'createGeneralImageProgramWorkerSources').mockImplementation((_worker, ports) =>
    (operation, crop, alpha, band, context, signal) => 'generative' in operation
      ? ports.dispatchGenerativeSource({ prompt: operation.generative.prompt, refs: [], rgbCrop: crop, alpha,
          ring: band, cropOnly: true, patchKind: 'clean-plate' }, null)
      : f.flowInput.runSource!(operation, crop, alpha, band, context, signal));
  onTestFinished(() => sources.mockRestore());
  const propose = vi.fn<GeneralImageWorkerPort['propose']>(async request => {
    const reply = request.layerProgram?.mode === 'plan'
      ? await f.flowInput.propose(request.layerProgram, null, new AbortController().signal)
      : { kind: 'layer-program-review' as const, findings: [], summary: 'Reviewed.' };
    if (!reply) throw new Error('Expected fixture plan');
    return generalImageTestTurn(request, reply);
  });
  let atDispatch = null as ReturnType<typeof controller.getSnapshot> | null;
  const imageEdit = vi.fn<GeneralImageWorkerPort['imageEdit']>(async request => {
    atDispatch = controller.getSnapshot();
    return { pixels: encodeGeneralImagePixels(size.width, size.height, solid(135).data)!, summary: 'Clean surface.',
      measurements: {}, reservedMicros: request.maxCostMicros, chargedMicros: 48_000, costStatus: 'actual' };
  });
  const publish = vi.fn();
  const controller = createGeneralImageTaskController({
    status: async () => ({ ...candidateFixtureStatus, layerCandidateRanking: true,
      imageService: { provider: 'gemini', model: 'gemini-nano-banana-2.1',
        executionRevision: 'gemini-image-jpeg-full-frame-auto-v4', maxCostMicrosPerCall: 1_500_000 } }),
    propose, imageEdit, experiment: vi.fn(), cancel: vi.fn(),
  }, { capture: vi.fn(), publish }, { layerProgramHooks: {
    buildSceneAndAtlas: () => ({ scene: f.flowInput.scene, atlas: f.flowInput.atlas, sceneModel }),
    review: async () => ({ state: 'clean', doubts: [] }),
  } });
  onTestFinished(() => controller.dispose());
  await controller.start({ goal: f.flowInput.goal!, assets: [source],
    binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: 'synthetic',
    sharePreviews: true, requireInitialPlan: true, maxImageCostMicros: 500_000, maxModelCostMicros: 5_000_000 });
  const snapshot = controller.getSnapshot();
  expect(imageEdit, JSON.stringify(snapshot.journal)).toHaveBeenCalledOnce();
  expect(atDispatch?.imageHeldMicros).toBe(150_000);
  expect(atDispatch?.activeRequest).toMatchObject({ kind: 'image-edit', reservedMicros: 150_000 });
  expect(snapshot.imageHeldMicros).toBe(0);
  expect(snapshot.imageReceipts).toMatchObject([{ reservedMicros: 150_000, chargedMicros: 48_000, costStatus: 'actual' }]);
  const summaries = snapshot.journal.map(row => row.summary);
  expect(atDispatch?.journal.filter(row => row.summary === PAID_JOURNAL.reserved(150_000))).toMatchObject([{ event: 'image-edit-reserved' }]);
  expect(summaries.filter(text => text === PAID_JOURNAL.unionDispatch(3))).toHaveLength(1);
  expect(summaries.filter(text => text === PAID_JOURNAL.settled(48_000, 'actual', 150_000))).toHaveLength(1);
  expect(summaries.indexOf(PAID_JOURNAL.reserved(150_000))).toBeLessThan(summaries.indexOf(PAID_JOURNAL.settled(48_000, 'actual', 150_000)));
  expect(summaries.filter(text => mode === 'veto' ? text.startsWith(PAID_JOURNAL.unionRejected('')) : text === PAID_JOURNAL.unionAccepted)).toHaveLength(1);
  if (mode === 'veto') {
    expect(snapshot.journal.filter(row => row.summary.includes('detail-retention veto'))).toMatchObject([{ event: 'refused' }]);
    expect(snapshot.layerProgram?.attempts.some(attempt => attempt.outcome === 'superseded' && attempt.reason?.includes('detail-retention veto'))).toBe(true);
  } else {
    expect(snapshot.journal.filter(row => row.summary === PAID_JOURNAL.unionAccepted)).toMatchObject([{ event: 'incumbent' }]);
  }
  expect(snapshot.journal.filter(row => row.summary === PAID_JOURNAL.settled(48_000, 'actual', 150_000))).toMatchObject([{ event: 'observation' }]);
  expect(publish).not.toHaveBeenCalled();
});

it.each([['area', 'area cap'], ['clip', 'protected clipping']] as const)('journals the %s union veto before any paid dispatch', async (mode, reason) => {
  const f = await fixture(mode);
  expect(f.dispatch).not.toHaveBeenCalled();
  expect(f.journal.mock.calls.filter(([, text]) => text.includes('Paid union rejected') && text.includes(reason))).toHaveLength(1);
});

it.each(['mixed', 'sections', 'reframed', 'parent-dependent', 'blended'] as const)('keeps %s programs on the per-layer path', async variant => {
  const f = createFixture();
  const propose = f.flowInput.propose;
  const source = f.flowInput.runSource!;
  const paidScopes: unknown[] = [];
  let localLayers = 0;
  const result = await runLayerProgramFlow({ ...f.flowInput,
    propose: async (...args) => {
      const reply = await propose(...args);
      if (!reply || reply.kind !== 'layer-program-plan') return reply;
      const pre = [...reply.pre];
      const second = pre[1]!;
      if (second.kind !== 'patch') throw new Error('Expected removal patch');
      if (variant === 'parent-dependent') pre[1] = { ...second, over: 's1' };
      if (variant === 'blended') pre[1] = { ...second, blend: { grainMatch: true } };
      if (variant === 'mixed') pre.push({ id: 'other', kind: 'patch', where: { part: 's3' }, detail: 'none', source: { fill: [135, 135, 135] } });
      return { ...reply, pre,
        ...(variant === 'mixed' ? { intent: [...reply.intent, { id: 'i-other', layerId: 'other', say: 'Retain the label.' }] } : {}),
        ...(variant === 'sections' ? { post: [pre.pop()!] } : {}),
        ...(variant === 'reframed' ? { reframe: { kind: 'frame', ...size, square: false, margin: null, marginPixels: null, padding: 'transparent' } as const } : {}),
      };
    },
    runSource: (operation, crop, alpha, ring, context, signal) => {
      if ('generative' in operation) {
        paidScopes.push(context?.where);
        return source(operation, crop, alpha, ring, context, signal);
      }
      localLayers++;
      // Only the first mark needs repair; the other layers leave their source unchanged.
      if (context?.where && 'part' in context.where && context.where.part === 's1') return source(operation, crop, alpha, ring, context, signal);
      return { ...crop, data: crop.data.slice() };
    },
  });
  expect(result.status, JSON.stringify({ status: result.status, reason: 'reason' in result ? result.reason : null, localLayers, paidScopes })).toBe('completed');
  expect(localLayers).toBeGreaterThanOrEqual(3);
  expect(paidScopes).toEqual([{ part: 's1' }]);
  if (result.status !== 'completed') throw new Error('Expected per-layer completion');
  const expected = f.source.data.slice();
  for (let i = 0; i < f.masks.s1!.length; i++) if (f.masks.s1![i]) expected.set([135, 135, 135, 255], i * 4);
  const raster = variant === 'reframed' ? result.execution.preReframeRaster! : result.execution.raster;
  expect(raster.data).toEqual(expected);
  expect(f.journal.mock.calls.some(([, text]) => text.includes('Paid union'))).toBe(false);
});


it('keeps unconfirmed marks blocked when the people check discards an overlapping uncertain detection', async () => {
  const f = createFixture();
  f.masks.product = rect(24, 8, 48, 80);
  f.masks['6'] = rect(12, 54, 5, 5);
  f.masks['7'] = rect(80, 54, 5, 5);
  for (const id of ['s1', 's2', 's3', '6', '7']) for (let i = 0; i < f.masks[id]!.length; i++) {
    if (f.masks[id]![i]) f.source.data.set(['s1', 's2', 's3'].includes(id) && Math.floor(i / 96) % 12 >= 2 && Math.floor(i / 96) % 12 <= 3 ? [18, 28, 28, 255] : [220, 35, 35, 255], i * 4);
  }
  const sceneModel = buildTier0SceneModel({ pixels: encodeGeneralImagePixels(96, 96, f.source.data)!, nativeSize: size,
    documentRevision: 'chromatic', tools: { segmentText: async noun => noun === 'person' ? [
      { ...size, alpha: rect(2, 2, 8, 8), score: 0.95, scoreKind: 'detector-confidence' },
      { ...size, alpha: rect(40, 32, 1, 1), score: 0.5, scoreKind: 'detector-confidence' },
    ] : [] } })!;
  const product = sceneModel.getPart('product')!;
  const model = Object.create(sceneModel) as typeof sceneModel;
  model.getPart = name => name === 'product' ? { ...product, unreliable: undefined,
    bounds: { ...product.bounds, working: { x: 24, y: 8, width: 48, height: 80 } } } : sceneModel.getPart(name);
  model.getPartByPick = pick => pick === 6 || pick === 7 ? { ...product, unreliable: undefined, provenance: 'tier0-margin-mark',
    bounds: { ...product.bounds, working: { x: pick === 6 ? 12 : 80, y: 54, width: 5, height: 5 } } } : sceneModel.getPartByPick(pick);
  const atlas: PartAtlas = { ...f.flowInput.atlas,
    getMask: (ref, _grid, roi) => { const mask = f.masks['part' in ref ? ref.part : String(ref.pick)];
      return mask ? roi ? projectWriteScope(mask, size, size, roi) : mask : null; },
    listPicks: () => [6, 7],
    getMarkCore: (ref, _grid, roi) => { const mask = f.masks['part' in ref ? ref.part : String(ref.pick)];
      return mask ? roi ? projectWriteScope(mask, size, size, roi) : mask : null; },
    listPartMeta: () => [{ id: 'product', kind: 'product', label: 'Product', reliable: true, coverage: 0.42,
      box: { left: 2500, top: 800, right: 7500, bottom: 9200 }, dominantRgb: [135, 135, 135] }],
    getPartMeta: ref => ({ id: 'part' in ref ? ref.part : String(ref.pick), kind: 'mark', label: 'red text', reliable: true,
      coverage: 0.03, box: { left: 1000, top: 3000, right: 9000, bottom: 7000 }, dominantRgb: [220, 35, 35] }),
  };
  const result = await runLayerProgramFlow({ ...f.flowInput, atlas, sceneModel: model, resolveMatte,
    scene: { ...f.flowInput.scene, parts: [...f.flowInput.scene.parts,
      ...[6, 7].map(pick => ({ id: String(pick), pick, kind: 'mark' as const, label: 'red words', reliable: true,
        box: { left: 0, top: 0, right: 10000, bottom: 10000 } }))] },
    checkPaidPatchPeople: async () => {
      if (sceneModel.tierState.peopleChecked) return true;
      return (await sceneModel.groundPartQuery('__paid-patch-people__', { kind: 'auto-people' }, new AbortController().signal)).status === 'resolved';
    },
    goal: 'Remove the stacked red words. Keep door handles.',
    runSource: (op, crop, ...rest) => {
      const result = f.flowInput.runSource!(op, crop, ...rest);
      if ('generative' in op) return result;
      const data = crop.data.slice();
      for (let y = 0; y < crop.height; y++) for (let x = 0; x < crop.width; x++) {
        const i = (y + crop.roi.y) * 96 + x + crop.roi.x;
        if (['s1', 's2', 's3', '6', '7'].some(id => f.masks[id]![i])) data.set([30, 30, 30, 255], (y * crop.width + x) * 4);
      }
      return { ...crop, data };
    },
    groundQuery: entry => ({ kind: 'resolved', id: entry.id, reliable: true, unconfirmed: true,
      box: { left: 0, top: 0, right: 10000, bottom: 10000 } }),
    propose: async (...args) => {
      const reply = await f.flowInput.propose(...args);
      if (!reply || reply.kind !== 'layer-program-plan') return reply;
      return { ...reply, queries: ['s1', 's2', 's3'].map(id => ({ id, query: { kind: 'find' as const, noun: 'red words', count: 'all' as const } })),
        pre: reply.pre.map(layer => ({ ...layer,
          ...(layer.id === 's3' ? { where: { union: [{ part: 's3' }, { pick: 6 }, { pick: 7 }] } } : {}),
        })),
      };
    },
  });
  expect(result.program, JSON.stringify(result)).not.toBeNull();
  expect(f.dispatch).not.toHaveBeenCalled();
  // The paid people port discards uncertain detections; it cannot stand in for extraMarkClearsPeople.
  const checked = await sceneModel.groundPartQuery('__paid-patch-people__', { kind: 'auto-people' }, new AbortController().signal);
  expect(checked.status).toBe('resolved');
  expect(sceneModel.tierState.peopleChecked).toBe(true);
  const detectedPeople = sceneModel.getPartsByKind('person');
  expect(detectedPeople).toHaveLength(2);
  expect(detectedPeople.every(part => part.mask.resolveWorkingMask()[32 * 96 + 40] === 0)).toBe(true);
  expect(result.status).toBe('completed');
});

it.each(['union', 'seam'] as const)('checks host-confirmed chromatic %s before paid dispatch', async mode => {
  const f = createFixture();
  f.masks.product = rect(24, 8, 48, 80);
  f.masks.seam = rect(26, 8, 1, 80);
  f.masks['6'] = rect(12, 54, 5, 5);
  f.masks['7'] = rect(80, 54, 5, 5);
  for (const id of ['s1', 's2', 's3', '6', '7']) for (let i = 0; i < f.masks[id]!.length; i++) {
    if (f.masks[id]![i]) f.source.data.set(['s1', 's2', 's3'].includes(id) && Math.floor(i / 96) % 12 >= 2 && Math.floor(i / 96) % 12 <= 3 ? [18, 28, 28, 255] : [220, 35, 35, 255], i * 4);
  }
  const sceneModel = buildTier0SceneModel({ pixels: encodeGeneralImagePixels(96, 96, f.source.data)!, nativeSize: size,
    documentRevision: 'chromatic', tools: { segmentText: async noun => noun === 'unused-person' ? [
      { ...size, alpha: rect(2, 2, 8, 8), score: 0.95, scoreKind: 'detector-confidence' },
      { ...size, alpha: rect(40, 32, 1, 1), score: 0.5, scoreKind: 'detector-confidence' },
    ] : [] } })!;
  const product = sceneModel.getPart('product')!;
  const model = Object.create(sceneModel) as typeof sceneModel;
  model.getPart = name => name === 'product' ? { ...product, unreliable: undefined,
    bounds: { ...product.bounds, working: { x: 24, y: 8, width: 48, height: 80 } } } : sceneModel.getPart(name);
  model.getPartByPick = pick => pick === 6 || pick === 7 ? { ...product, unreliable: undefined, provenance: 'tier0-margin-mark',
    bounds: { ...product.bounds, working: { x: pick === 6 ? 12 : 80, y: 54, width: 5, height: 5 } } } : sceneModel.getPartByPick(pick);
  const atlas: PartAtlas = { ...f.flowInput.atlas,
    getMask: (ref, _grid, roi) => { const mask = f.masks['part' in ref ? ref.part : String(ref.pick)];
      return mask ? roi ? projectWriteScope(mask, size, size, roi) : mask : null; },
    listPicks: () => [6, 7],
    getMarkCore: (ref, _grid, roi) => { const mask = f.masks['part' in ref ? ref.part : String(ref.pick)];
      return mask ? roi ? projectWriteScope(mask, size, size, roi) : mask : null; },
    listPartMeta: () => [{ id: 'product', kind: 'product', label: 'Product', reliable: true, coverage: 0.42,
      box: { left: 2500, top: 800, right: 7500, bottom: 9200 }, dominantRgb: [135, 135, 135] }],
    getPartMeta: ref => ({ id: 'part' in ref ? ref.part : String(ref.pick), kind: 'mark', label: 'red text', reliable: true,
      coverage: 0.03, box: { left: 1000, top: 3000, right: 9000, bottom: 7000 }, dominantRgb: [220, 35, 35] }),
  };
  const result = await runLayerProgramFlow({ ...f.flowInput, atlas, sceneModel: model, resolveMatte,
    scene: { ...f.flowInput.scene, parts: [...f.flowInput.scene.parts,
      ...[6, 7].map(pick => ({ id: String(pick), pick, kind: 'mark' as const, label: 'red words', reliable: true,
        box: { left: 0, top: 0, right: 10000, bottom: 10000 } }))] },
    checkPaidPatchPeople: async () => {
      if (sceneModel.tierState.peopleChecked) return true;
      return (await sceneModel.groundPartQuery('__paid-patch-people__', { kind: 'auto-people' }, new AbortController().signal)).status === 'resolved';
    },
    goal: 'Remove the stacked red words. Keep door handles.',
    runSource: (op, crop, ...rest) => {
      const result = f.flowInput.runSource!(op, crop, ...rest);
      if ('generative' in op) return result;
      const data = crop.data.slice();
      for (let y = 0; y < crop.height; y++) for (let x = 0; x < crop.width; x++) {
        const i = (y + crop.roi.y) * 96 + x + crop.roi.x;
        if (['s1', 's2', 's3', '6', '7'].some(id => f.masks[id]![i])) data.set([30, 30, 30, 255], (y * crop.width + x) * 4);
      }
      return { ...crop, data };
    },
    groundQuery: entry => ({ kind: 'resolved', id: entry.id, reliable: true, unconfirmed: true,
      box: { left: 0, top: 0, right: 10000, bottom: 10000 } }),
    propose: async (...args) => {
      const reply = await f.flowInput.propose(...args);
      if (!reply || reply.kind !== 'layer-program-plan') return reply;
      return { ...reply, queries: [...['s1', 's2', 's3'].map(id => ({ id, query: { kind: 'find' as const, noun: 'red words', count: 'all' as const } })),
        ...(mode === 'seam' ? [{ id: 'seam', query: { kind: 'find' as const, noun: 'door seams', count: 'all' as const } }] : [])],
        pre: reply.pre.map(layer => ({ ...layer,
          ...(mode === 'union' && layer.id === 's3' ? { where: { union: [{ part: 's3' }, { pick: 6 }, { pick: 7 }] } } : {}),
          ...(mode === 'seam' ? { protect: { part: 'seam' } } : {}),
        })),
      };
    },
  });
  expect(result.program, JSON.stringify(result)).not.toBeNull();
  expect(f.dispatch).toHaveBeenCalledTimes(1);
  expect(result.status).toBe('completed');
  if (result.status !== 'completed' || !f.local || !f.scope) throw new Error('Expected a paid result and retained local draft');
  const permission = new Uint8Array(size.width * size.height);
  for (let y = 0; y < f.scope.roi.height; y++) for (let x = 0; x < f.scope.roi.width; x++) {
    permission[(f.scope.roi.y + y) * size.width + f.scope.roi.x + x] = f.scope.alpha[y * f.scope.roi.width + x]!;
  }
  let outsidePreview = 0;
  for (let i = 0; i < permission.length; i++) if (!permission[i]) {
    for (let c = 0; c < 4; c++) if (result.execution.raster.data[i * 4 + c] !== f.local.raster.data[i * 4 + c]) outsidePreview++;
  }
  expect(outsidePreview).toBe(0);
  const native = { width: 192, height: 192, data: new Uint8Array(192 * 192 * 4) };
  for (let y = 0; y < native.height; y++) for (let x = 0; x < native.width; x++) {
    const i = (Math.floor(y / 2) * size.width + Math.floor(x / 2)) * 4;
    native.data.set(f.source.data.subarray(i, i + 4), (y * native.width + x) * 4);
  }
  const publish = (execution: LayerProgramExecutionResult) => renderLayerProgramPublication(native,
    buildLayerProgramOperationRaster(execution).programSteps ?? []).after;
  const localKeep = publish(f.local), paidKeep = publish(result.execution);
  const nativePermission = projectWriteScope(permission, size, native, { x: 0, y: 0, width: native.width, height: native.height });
  let outsideKeep = 0;
  for (let i = 0; i < nativePermission.length; i++) if (!nativePermission[i]) {
    for (let c = 0; c < 4; c++) if (paidKeep.data[i * 4 + c] !== localKeep.data[i * 4 + c]) outsideKeep++;
  }
  expect(outsideKeep).toBe(0);
});
