import { expect, it, onTestFinished, vi, afterEach } from 'vitest';
import type { Layer, LayerProgram, PartAtlas } from '@/lib/automation/generalImage/layerProgramTypes';
import type { LayerProgramExecutionResult } from '@/lib/automation/generalImage/layerProgramRunner';
import { evaluateGeneratedVsLocalDraft } from '@/lib/automation/generalImage/sources/generatedDraftSelection';
import { computeRing, projectWriteScope, resolveMatte } from '@/lib/automation/generalImage/matteExpr';
import { buildLayerProgramOperationRaster, renderLayerProgramPublication } from '@/lib/automation/generalImage/layerProgramKeep';
import { GENERAL_IMAGE_PAID_JOURNAL_COPY as PAID_JOURNAL } from './generalImagePaidJournalCopy';
import {
  runLayerProgramFlow,
  exceedsUnionProductAreaCap,
  resolvePaidMarkAdmission,
  compositePaidPatchOverLocal,
  evaluatePaidDetailRetentionVeto,
  PAID_DETAIL_RETENTION_MAX_REMOVED_FRACTION,
  type LayerProgramFlowInput,
  type LayerProgramFlowOutcome,
  regionalRemovalBrief,
  NEAR_MISS_PAID_RUNG,
  MEASURED_FLAT_ADVISORY_NOTE,
  createSceneModelQueryResolver,
} from './layerProgramFlow';

import { encodeGeneralImagePixels, decodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import {
  buildTier0SceneModel,
  createScenePartMaskHandle,
  pixelBoxToNormalizedBox,
} from '@/lib/automation/generalImage/sceneModel';
import type { GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { candidateFixtureStatus } from '@/test/generalImageCandidateFixture';
import { generalImageTestTurn } from '@/test/generalImageModelFixture';
import * as flowModule from './layerProgramFlow';
import * as workerSources from './generalImageProgramWorkerSources';
import { createGeneralImageTaskController } from './generalImageTaskController';
import { createFixture, rect, size, solid } from './layerProgramFlow.unionPaid.fixture';
import type { MatteExpr, Raster, RgbCrop, Source } from '@/lib/automation/generalImage/layerProgramTypes';
import { withContainmentFence } from '@/lib/automation/generalImage/matteWriteScope';
import { paidMarkSourceScope, paidRemovalZone } from '@/lib/automation/generalImage/paidMarkFootprint';
import type { SceneModel } from '@/lib/automation/generalImage/sceneModelTypes';
import { runSourceWithContext } from '@/lib/automation/generalImage/sources/runSource';
import type { GenerativeSourceRequest } from '@/lib/automation/generalImage/sources/types';
import { describe } from 'vitest';
import type {
  GeneralImageLayerProgramContext,
  LayerProgramWireScene,
} from '@/lib/automation/generalImage/layerProgramContract';
import type { RunSourceFn } from '@/lib/automation/generalImage/layerProgramTypes';
import type { PartQueryResolver } from '@/lib/automation/generalImage/layerProgramGrounding';
import { generalImageFollowupGoal } from './generalImageFollowup';
import type { Doubt } from '@/lib/automation/generalImage/layerProgramTypes';
import { paidPatchPrompt } from '@/lib/automation/generalImage/paidPatchPrompt';
import type { RegionalRepairTraceEvent } from '@/lib/automation/generalImage/types';
import * as paidPatchCompetition from '@/lib/automation/generalImage/sources/paidPatchCompetition';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { generativeSourcePlugin } from '@/lib/automation/generalImage/sources/generativeSource';
import type { PixelRect } from '@/lib/automation/generalImage/layerProgramTypes';
import {
  declaredExtraPaidSlots,
  mayDispatchPaidCallThisTurn,
  nearMissSlotFits,
} from '@/lib/automation/generalImage/paidTurnCalls';
import { parseGeneralImageServiceRequest } from '@/lib/automation/generalImage/protocol';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageServiceRequest } from '@/lib/automation/generalImage/types';
import { decodeRgba8Png } from '@/lib/image/pngDecoder';
import { createPaidPatchCache } from './paidPatchCache';
import { createGeneralImageSpendLedger } from './generalImageSpendLedger';
import { initialGeneralImageTaskView } from './generalImageTaskView';
import type { NormRect } from '@/lib/automation/generalImage/layerProgramTypes';
import { SourceUnavailableError } from '@/lib/automation/generalImage/sources/types';
import { GENERAL_IMAGE_LAYER_PROGRAM_COPY as COPY } from '@/lib/automation/generalImage/layerProgramCopy';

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

it('does not count a grain fill over an opaque removed object as recovered structure', () => {
  // A white cable on a brown surface; the local draft fills its footprint with a synthesized grain whose dark ridges
  // clump into short streaks, and the paid patch is smooth surface. Under an opaque object nothing was recovered.
  const brown = (tone: number) => [tone, Math.round(tone * 0.6), Math.round(tone * 0.4), 255];
  const before = solid(0), local = solid(0), paid = solid(0);
  for (let i = 0; i < 96 * 96; i++) { before.data.set(brown(120), i * 4); local.data.set(brown(120), i * 4); paid.data.set(brown(120), i * 4); }
  const roi = { x: 8, y: 8, width: 80, height: 80 }, admittedAlpha = new Uint8Array(6400);
  let seed = 7;
  const random = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  for (let y = 20; y < 76; y++) for (let x = 14; x < 82; x++) {
    admittedAlpha[(y - roi.y) * roi.width + x - roi.x] = 255;
    before.data.set([225, 215, 208, 255], (y * 96 + x) * 4);
    paid.data.set(brown(118), (y * 96 + x) * 4);
    local.data.set(brown(110), (y * 96 + x) * 4);
  }
  for (let y = 21; y < 75; y++) for (let x = 15; x < 81; x++) {
    const r = random();
    if (r < 0.06) for (let dx = 0; dx < 3 + Math.floor(random() * 4) && x + dx < 81; dx++) local.data.set(brown(70), (y * 96 + x + dx) * 4);
    else if (r < 0.5) local.data.set(brown(70 + Math.floor(random() * 50)), (y * 96 + x) * 4);
  }
  const veto = evaluatePaidDetailRetentionVeto({ before, local, paid, roi, admittedAlpha });
  expect(veto.vetoed, JSON.stringify(veto)).toBe(false);
  // A continued seam line through the same footprint is still structure the paid patch must keep.
  const seam = solid(0); seam.data.set(local.data.map((value, i) => i % 4 === 3 ? 255 : value));
  for (let y = 20; y < 76; y++) for (let x = 14; x < 82; x++) seam.data.set(brown(110), (y * 96 + x) * 4);
  for (let y = 20; y < 76; y++) seam.data.set(brown(30), (y * 96 + 48) * 4);
  expect(evaluatePaidDetailRetentionVeto({ before, local: seam, paid, roi, admittedAlpha }).vetoed).toBe(true);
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
    // The paid scope is the removal zone (halo, relight band, anchor-margin crop), not the bare mark footprint.
    .toEqual({ roi: { x: 0, y: 0, width: 96, height: 80 }, pixels: 4812, alphaSum: 1227060, patches: 1 });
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
    expect(snapshot.journal.filter(row => row.summary.includes('detail-retention veto'))).toMatchObject([{ event: 'image-edit-unused' }]);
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

// A paid reply that took a painting away came back clean and was refused: slivers of its own edge, marked by a second
// step for its shadow, had been protected from it.
it.each([
  ['the rim of the same thing, marked by a later step', rect(64, 30, 2, 10), 'Remove the frame.', true],
  ['the shadow it casts', rect(32, 40, 40, 14), 'Remove the shadow it casts.', true],
  ['another thing beside it', rect(64, 30, 28, 10), 'Remove the lamp.', false],
] as const)('a paid removal may write over %s: %#', async (_name, second, say, written) => {
  const f = createFixture();
  f.masks.s2 = second;
  for (let i = 0; i < second.length; i++) if (second[i]) f.source.data.set([70, 70, 70, 255], i * 4);
  const propose = f.flowInput.propose, source = f.flowInput.runSource!;
  await runLayerProgramFlow({ ...f.flowInput,
    propose: async (...args) => {
      const reply = await propose(...args);
      if (!reply || reply.kind !== 'layer-program-plan') return reply;
      const later: Layer = { id: 's2', kind: 'patch', where: { part: 's2' }, detail: 'none', source: { inpaint: 'lama' } };
      return { ...reply, pre: [reply.pre[0]!, later], intent: [reply.intent[0]!, { id: 'i-s2', layerId: 's2', say }] };
    },
    // Only the first mark's local draft fails and needs the paid call.
    runSource: (operation, crop, alpha, ring, context, signal) => 'generative' in operation || context?.where && 'part' in context.where && context.where.part === 's1'
      ? source(operation, crop, alpha, ring, context, signal) : { ...crop, data: crop.data.map((value, i) => alpha[i >> 2] && i % 4 < 3 ? 135 : value) },
  });
  expect(f.dispatch).toHaveBeenCalled();
  const { roi, alpha } = f.scope!, beside = 32 * size.width + 64, below = 42 * size.width + 50;
  const at = second[beside] ? beside : below;
  expect(Boolean(alpha[(Math.floor(at / size.width) - roi.y) * roi.width + at % size.width - roi.x])).toBe(written);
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

describe('layerProgramFlow.paidZoneWrites', () => {
// The paid regional layer writes over its whole removal zone (core and any attached shadow, halo, relight band, minus
// protected pixels), not only over the target matte's own write scope. Clipping it to the matte's scope left a straight
// edge where the plug's shadow crossed the planner's box hint (live check 10, watch L4–L7).

// The plug's cast shadow, rows 62–66: far past the box hint (rows 26–43); the scene model attaches it to the target.
const shadow = rect(40, 62, 16, 5);
const removal: Extract<Layer, { kind: 'patch' }> = { id: 's1', kind: 'patch', where: { part: 's1' }, detail: 'none', source: { inpaint: 'lama' } };
const plan = { kind: 'layer-program-plan' as const, reframe: null, post: [], pre: [removal],
  queries: [{ id: 's1', query: { kind: 'find' as const, noun: 'white charging cable', count: 'one' as const } }],
  intent: [{ id: 'i-s1', layerId: 's1', say: 'Remove the cable.' }], summary: 'Remove the cable.' };
/** The provider relights the surround a little: the source tone lifted by 6. */
const RELIT = 6;

function setup(protectedPixel?: number) {
  const f = createFixture('single');
  const mask = f.masks.s1!;
  const surround = (i: number) => 120 + (i * 7) % 31;
  for (let i = 0; i < mask.length; i++) if (!mask[i]) f.source.data.set([surround(i), surround(i) + 3, surround(i) - 5, 255], i * 4);
  const paid: Source[] = [];
  const permission = protectedPixel === undefined ? null : new Uint8Array(mask.length).fill(255);
  if (permission) permission[protectedPixel!] = 0;
  const input: LayerProgramFlowInput = {
    ...f.flowInput,
    goal: 'Remove the white charging cable.',
    sceneModel: { getAttachedShadow: (name: string) => name === 's1' ? shadow : null } as unknown as SceneModel,
    // A text find with a `near` box: its write scope is that box, a hint (sceneModelBuilder.makeWriteScope), here 4 px
    // around the cable. A paid zone may cross a hint; a containment fence is covered in layerProgramFlow.test ('query fence').
    atlas: { ...f.flowInput.atlas, getMarkCore: () => null,
      getWriteScope: ref => 'part' in ref && ref.part === 's1' ? withContainmentFence((_grid, roi) => {
        const allowed = new Uint8Array(roi.width * roi.height);
        for (let y = 0; y < roi.height; y++) for (let x = 0; x < roi.width; x++) {
          const gx = roi.x + x, gy = roi.y + y;
          if (gx >= 28 && gx < 68 && gy >= 26 && gy < 44) allowed[y * roi.width + x] = 255;
        }
        return allowed;
      }, null) : undefined },
    ...(permission ? { writePermissionMask: { alpha: permission, size } } : {}),
    groundQuery: query => ({ kind: 'resolved', id: query.id, reliable: true, unconfirmed: true as const, box: { left: 0, top: 0, right: 10000, bottom: 10000 } }),
    scene: { ...f.flowInput.scene, markRemoval: undefined, parts: [
      { id: 's1', kind: 'object', label: 'cable', reliable: true, box: { left: 3300, top: 3100, right: 6700, bottom: 4200 } }] },
    hasImageServiceCapacity: () => true,
    hasPaidComparisonCapacity: () => true,
    propose: async context => context.mode === 'plan' ? plan
      : { kind: 'layer-program-cannot-meet', layerId: 's1', reason: 'Retain.', deliverBestDraft: true, summary: 'Retain.' },
    review: async () => ({ state: 'clean', doubts: [] }),
    runSource: (operation, crop) => {
      const data = crop.data.slice();
      const isPaid = 'generative' in operation;
      if (isPaid) paid.push(operation);
      for (let y = 0; y < crop.height; y++) for (let x = 0; x < crop.width; x++) {
        const at = (y + crop.roi.y) * size.width + x + crop.roi.x;
        // The provider relights its whole crop; the local draft leaves a flat silhouette the witness flags.
        if (isPaid) { const t = surround(at) + (mask[at] ? 0 : RELIT); data.set([t, t + 3, t - 5, 255], (y * crop.width + x) * 4); }
        else if (mask[at]) data.set([92, 70, 50, 255], (y * crop.width + x) * 4);
      }
      return { ...crop, data };
    },
  };
  return { input, paid, source: f.source };
}

const finalRaster = (outcome: LayerProgramFlowOutcome): Raster | null => 'execution' in outcome ? outcome.execution?.raster ?? null : null;
const pixel = (raster: Raster, x: number, y: number) => [...raster.data.subarray((y * size.width + x) * 4, (y * size.width + x) * 4 + 4)];
const inZone = (source: Source, x: number, y: number) => {
  const scope = paidMarkSourceScope(source)!;
  const zx = x - scope.roi.x, zy = y - scope.roi.y;
  return zx >= 0 && zy >= 0 && zx < scope.roi.width && zy < scope.roi.height && scope.alpha[zy * scope.roi.width + zx]! > 0;
};

it('the paid layer writes the halo, relight band and attached shadow inside its removal zone, past the box hint', async () => {
  const { input, paid } = setup();
  const outcome = await runLayerProgramFlow(input);
  expect(paid).toHaveLength(1);
  const raster = finalRaster(outcome);
  expect(raster, outcome.status).not.toBeNull();
  // The paid patch won: the matte holds its surface, not the local flat silhouette.
  expect(pixel(raster!, 48, 35)).not.toEqual([92, 70, 50, 255]);
  for (const [x, y] of [[48, 44], [48, 50], [48, 56], [48, 64]] as const) {
    expect(inZone(paid[0]!, x, y), `(${x},${y}) is in the registered zone`).toBe(true);
    const t = 120 + ((y * size.width + x) * 7) % 31 + RELIT;
    expect(pixel(raster!, x, y), `(${x},${y}) carries the paid pixels`).toEqual([t, t + 3, t - 5, 255]);
  }
});

it('pixels outside the zone, and a pixel the person did not permit, keep the source', async () => {
  const protectedAt = 50 * size.width + 48;
  const { input, paid, source } = setup(protectedAt);
  const outcome = await runLayerProgramFlow(input);
  expect(paid).toHaveLength(1);
  const raster = finalRaster(outcome)!;
  expect(inZone(paid[0]!, 48, 50)).toBe(false);
  for (let i = 0; i < size.width * size.height; i++) {
    const x = i % size.width, y = Math.floor(i / size.width);
    if (inZone(paid[0]!, x, y)) continue;
    expect(pixel(raster, x, y), `(${x},${y}) outside the zone`).toEqual(pixel(source, x, y));
  }
});

// A combined target (a cable and its plug) whose parts were each found inside a search box. Main read the whole
// combination as one wall, so the paid zone was cut at both boxes (ADR 0228).
function combined(reply: (request: GenerativeSourceRequest) => RgbCrop, where: MatteExpr = { union: [{ part: 's1' }, { part: 's2' }] }, boxed: readonly string[] = ['s1', 's2']) {
  const base = setup();
  const boxes: Record<string, readonly [number, number, number, number]> = { s1: [28, 26, 68, 42], s2: [28, 40, 68, 54] };
  const label = rect(44, 80, 10, 12), mug = rect(68, 36, 12, 16);
  const mask = Uint8Array.from(rect(32, 30, 32, 10), (value, i) => value || rect(32, 42, 32, 10)[i]!);
  for (let i = 0; i < mask.length; i++) if (mask[i]) base.source.data.set([18, 28, 28, 255], i * 4);
  const masks: Record<string, Uint8Array> = { s1: rect(32, 30, 32, 10), s2: rect(32, 42, 32, 10), label, mug, shelf: rect(28, 40, 40, 14) };
  const read = (ref: Parameters<NonNullable<typeof base.input.atlas.getMask>>[0]) => 'part' in ref ? masks[ref.part] : undefined;
  const input: LayerProgramFlowInput = { ...base.input, sceneModel: undefined,
    atlas: { ...base.input.atlas, listParts: () => Object.keys(masks), listEdgeProtectedParts: () => ['label'],
      getMask: (ref, _grid, roi) => { const m = read(ref); return m ? roi ? projectWriteScope(m, size, size, roi) : m : null; },
      getWriteScope: ref => {
        const box = 'part' in ref && boxed.includes(ref.part) ? boxes[ref.part] : undefined;
        return box && withContainmentFence((_grid, roi) => Uint8Array.from({ length: roi.width * roi.height }, (_, i) => {
          const x = roi.x + i % roi.width, y = roi.y + Math.floor(i / roi.width);
          return x >= box[0] && x < box[2] && y >= box[1] && y < box[3] ? 255 : 0;
        }), null);
      } },
    propose: async context => context.mode === 'plan' ? { ...plan, pre: [{ ...removal, where }], queries: [...plan.queries, ...['s2', 'mug', 'shelf'].map(id => ({ ...plan.queries[0]!, id }))] }
      : { kind: 'layer-program-cannot-meet', layerId: 's1', reason: 'Retain.', deliverBestDraft: true, summary: 'Retain.' },
    runSource: (operation, crop, alpha, ring) => {
      if ('generative' in operation) {
        base.paid.push(operation);
        return runSourceWithContext(operation, crop, alpha, ring, { runGenerative: async request => reply(request) });
      }
      const data = crop.data.slice();
      for (let i = 0; i < alpha.length; i++) {
        if (mask[(Math.floor(i / crop.width) + crop.roi.y) * size.width + i % crop.width + crop.roi.x]) data.set([92, 70, 50, 255], i * 4);
      }
      return { ...crop, data };
    } };
  return { input, paid: base.paid, source: base.source, label, mug };
}
const clean = (at: number) => { const t = 120 + (at * 7) % 31; return [t + RELIT, t + 3 + RELIT, t - 5 + RELIT, 255]; };
/**
 * A worker that answers where the request lets the reply be written (`paste` when it carries one, else the sent mask)
 * and, where it is told it may follow, on `follows` too. `strays` answers everywhere.
 */
const worker = (seen: GenerativeSourceRequest[], follows: (at: number) => boolean = () => false, strays = false) => (request: GenerativeSourceRequest): RgbCrop => {
  seen.push(request);
  const { rgbCrop: crop, alpha } = request, data = crop.data.slice();
  for (let i = 0; i < alpha.length; i++) {
    const at = (Math.floor(i / crop.width) + crop.roi.y) * size.width + i % crop.width + crop.roi.x;
    if (strays || (request.softZone?.paste ?? alpha)[i] || request.softZone?.follow?.[i] && follows(at)) data.set(clean(at), i * 4);
  }
  return { ...crop, data };
};

it('a combined target is written past the search boxes of its parts', async () => {
  const seen: GenerativeSourceRequest[] = [];
  const { input } = combined(worker(seen, () => false));
  const raster = finalRaster(await runLayerProgramFlow(input))!;
  expect(seen).toHaveLength(1);
  for (const [x, y] of [[48, 35], [22, 40], [74, 46], [48, 60]] as const) {
    expect(pixel(raster, x, y), `(${x},${y})`).toEqual(clean(y * size.width + x));
  }
});

/** Pixels of `mask` the run changed. */
const changed = (raster: Raster, source: Raster, mask: Uint8Array) =>
  mask.reduce((sum, value, i) => sum + (value && pixel(raster, i % size.width, Math.floor(i / size.width)).some((v, c) => v !== source.data[i * 4 + c]) ? 1 : 0), 0);

it('the request of a combined target still stops at the search boxes; only the paste-back goes past them', async () => {
  const seen: GenerativeSourceRequest[] = [];
  await runLayerProgramFlow(combined(worker(seen)).input);
  const { rgbCrop: { roi }, alpha, softZone } = seen[0]!;
  const bounds = (plane: Uint8Array) => {
    const at = [...plane.keys()].filter(i => plane[i]), xs = at.map(i => roi.x + i % roi.width), ys = at.map(i => roi.y + Math.floor(i / roi.width));
    return [Math.min(...xs), Math.min(...ys), Math.max(...xs) + 1, Math.max(...ys) + 1];
  };
  expect(bounds(alpha), 'sent').toEqual([28, 26, 68, 54]);
  const wide = bounds(softZone!.paste!);
  expect(wide[0]! < 22 && wide[2]! > 74 && wide[3]! > 60, `paste-back ${wide.join()}`).toBe(true);
});

it('a worker that knows no paste-back area, and answers inside the sent mask, leaves everything past it untouched', async () => {
  const { input, source } = combined(request => worker([])({ ...request, softZone: undefined }));
  const raster = finalRaster(await runLayerProgramFlow(input))!;
  expect(pixel(raster, 48, 35)).toEqual(clean(35 * size.width + 48));
  expect(pixel(raster, 22, 40)).toEqual(pixel(source, 22, 40));
});

it('a part the target leaves out keeps the photo, and is still sent as before', async () => {
  const union = { union: [{ part: 's1' }, { part: 's2' }] }, mug = { part: 'mug' };
  for (const where of [{ minus: [union, mug] }, { union: [{ minus: [{ part: 's1' }, mug] }, { part: 's2' }] }, { minus: [{ part: 's1' }, mug] }] satisfies MatteExpr[]) {
    const seen: GenerativeSourceRequest[] = [];
    const f = combined(worker(seen), where);
    const raster = finalRaster(await runLayerProgramFlow(f.input))!;
    expect(seen, JSON.stringify(where)).toHaveLength(1);
    expect(changed(raster, f.source, f.mug), JSON.stringify(where)).toBe(0);
    expect(pixel(raster, 24, 35), 'past the box, beside the cable').toEqual(clean(35 * size.width + 24));
  }
});

it('a part limited to another one keeps that limit beside a boxed part', async () => {
  const limited: MatteExpr = { union: [{ part: 's1' }, { intersect: [{ part: 's2' }, { part: 'shelf' }] }] };
  const f = combined(worker([]), limited, ['s1']);
  const raster = finalRaster(await runLayerProgramFlow(f.input))!;
  expect(changed(raster, f.source, rect(0, 54, size.width, size.height - 54)), 'below the shelf').toBe(0);
  expect(pixel(raster, 48, 47)).toEqual(clean(47 * size.width + 48));
  expect(pixel(raster, 24, 35)).toEqual(clean(35 * size.width + 24));
});

it('a followed shadow reaches the draft and Keep at native size; the mask sent, the protected part and a stray reply do not widen', async () => {
  const seen: GenerativeSourceRequest[] = [];
  const first = combined(worker(seen, () => false));
  await runLayerProgramFlow(first.input);
  const { alpha, rgbCrop: { roi }, softZone } = seen[0]!;
  const at = (i: number) => (Math.floor(i / roi.width) + roi.y) * size.width + i % roi.width + roi.x;
  const allowed = new Set([...softZone!.follow!.keys()].filter(i => softZone!.follow![i]).map(at));
  expect(allowed.size).toBeGreaterThan(100);
  const written = softZone!.paste ?? alpha;
  for (const i of alpha.keys()) if (alpha[i] || written[i]) expect(allowed.has(at(i)), 'the allowance is never in the mask').toBe(false);
  expect([...allowed].filter(i => first.label[i])).toEqual([]);

  const native = { width: size.width * 2, height: size.height * 2 };
  for (const strays of [false, true]) {
    const run = combined(worker(seen, i => i % size.width < 48, strays));
    const outcome = await runLayerProgramFlow({ ...run.input, scene: { ...run.input.scene, native }, atlas: { ...run.input.atlas, nativeSize: native } });
    const raster = finalRaster(outcome)!, execution = 'execution' in outcome ? outcome.execution! : null;
    const zones = new Map([...outcome.program!.pre].flatMap(layer => {
      const zone = layer.kind === 'patch' ? paidRemovalZone(layer.source) : undefined;
      return zone ? [[layer.id, zone] as const] : [];
    }));
    const data = new Uint8Array(native.width * native.height * 4);
    for (let i = 0; i < native.width * native.height; i++) {
      const from = (Math.floor(i / native.width / 2) * size.width + (i % native.width >> 1)) * 4;
      data.set(run.source.data.subarray(from, from + 4), i * 4);
    }
    const kept = renderLayerProgramPublication({ ...native, data }, buildLayerProgramOperationRaster(execution!, 0, native, zones).programSteps!).after;
    let followed = 0, followedNative = 0;
    for (let i = 0; i < size.width * size.height; i++) {
      const x = i % size.width, y = Math.floor(i / size.width), before = pixel(run.source, x, y), now = pixel(raster, x, y);
      const o = (y * 2 * native.width + x * 2) * 4, keptNow = [...kept.data.subarray(o, o + 4)];
      const changed = now.some((v, c) => v !== before[c]), keptChanged = keptNow.some((v, c) => v !== before[c]);
      const sent = written[(y - roi.y) * roi.width + x - roi.x];
      if (first.label[i] || !allowed.has(i) && !(x >= roi.x && y >= roi.y && x < roi.x + roi.width && y < roi.y + roi.height && sent)) {
        expect([changed, keptChanged], `(${x},${y}) is outside the zone, the allowance or on the protected label`).toEqual([false, false]);
      } else if (allowed.has(i)) { followed += Number(changed); followedNative += Number(keptChanged); }
    }
    expect(followed).toBeGreaterThan(50);
    expect(followedNative).toBeGreaterThan(followed * 0.8);
  }
  expect(seen.every(request => request.alpha.every((value, i) => value === alpha[i])), 'every request sends the same mask').toBe(true);
});
});

describe('layerProgramFlow.plannerGenerativeNeed', () => {
  // Planner replies recorded in the 2026-12-10 engine agency probe (agy claude-sonnet-5-5-low), first planner turn:
  // R07 "Put a small red Santa hat ..." was refused because the legacy reader withheld the generative Source; R07b
  // "Add a small red Santa hat ..." was admitted by the legacy reader and planned this generative layer. R07's reply is
  // replayed as the planner would send it now that the field is offered: the same reply plus needsNewPixels.
  const R07_GOAL = 'Put a small red Santa hat on the roof of this mailbox for our holiday listing. It should look real, with a soft shadow.';
  const R07_REPLY = {
    kind: 'layer-program-cannot-meet', layerId: null,
    reason: 'Adding a Santa hat means generating new objects. The available operations only edit tone and colour, fill, remove marks, cut out backgrounds, and add studio shadows. Generative edit is refused for this request, so none of them can draw a realistic hat.',
    deliverBestDraft: false,
    summary: 'I can\'t add a Santa hat with the available non-generative tools. I could remove the corner mark or add a soft studio shadow under the mailbox instead.',
  } as const;
  const R07_FLAGGED = { ...R07_REPLY, needsNewPixels: { reason: 'A realistic Santa hat is a new object that is not in the photo.' } };
  const R07B_PLAN = {
    kind: 'layer-program-plan',
    intent: [{ id: 'i1', say: 'Add a small, realistic red Santa hat sitting on the sloped roof of the mailbox, with a soft natural shadow cast on the roof. Keep the rest of the mailbox unchanged.', layerId: 'hat' }],
    queries: [{ id: 'roof', query: { kind: 'find', noun: 'sloped roof of the beige mailbox', count: 'one', within: { pick: 1 }, near: { left: 2630, top: 2000, right: 7700, bottom: 3800 } } }],
    pre: [{ id: 'hat', kind: 'patch', where: { part: 'roof' }, source: { generative: { prompt: 'Add a small, realistic red Santa hat with a white fur trim and white pom-pom resting on the top of the sloped roof of this beige metal mailbox. Match the lighting of the photo and add a soft, subtle shadow of the hat on the roof. Keep the mailbox, its vent holes, its colors and the white background exactly unchanged.', refs: [] } }, detail: 'match-grain' }],
    reframe: null, post: [],
    summary: 'Generate a small, realistic red Santa hat on the mailbox roof with a soft shadow, limited to the roof area and leaving the rest of the photo untouched.',
  } as const;

  const okGroundQuery: PartQueryResolver = entry => Object.freeze({
    kind: 'resolved' as const, id: entry.id, reliable: true,
    box: 'near' in entry.query && entry.query.near ? entry.query.near : Object.freeze({ left: 0, top: 0, right: 10_000, bottom: 10_000 }),
  });
  function solid(width: number, height: number, v: number): Raster {
    const data = new Uint8Array(width * height * 4).fill(v);
    for (let i = 3; i < data.length; i += 4) data[i] = 255;
    return { width, height, data };
  }
  function box(width: number, height: number, x0: number, y0: number, x1: number, y1: number): Uint8Array {
    const mask = new Uint8Array(width * height);
    for (let y = y0; y < y1; y += 1) for (let x = x0; x < x1; x += 1) mask[y * width + x] = 255;
    return mask;
  }
  const W = 64;
  const roof = box(W, W, 18, 14, 48, 24);
  const subject = box(W, W, 16, 12, 50, 56);
  const atlas: PartAtlas = {
    workingSize: { width: W, height: W }, nativeSize: { width: W, height: W },
    getMask: ref => ('pick' in ref ? (ref.pick === 1 ? subject : null) : ref.part === 'roof' ? roof : ref.part === 'subject' ? subject : null),
    isReliable: () => true, listPicks: () => [1], listParts: () => ['subject', 'roof'],
  };
  const scene: LayerProgramWireScene = {
    native: { width: W, height: W }, working: { width: W, height: W }, backdrop: 'plain',
    subject: { x: 16, y: 12, width: 34, height: 44 }, tilt: null, corners: [], logoReference: false, upscale: false,
    inpaintDonorAvailable: true, inpaintLamaAvailable: true, generativeEditAvailable: true,
    parts: [{ pick: 1, id: 'subject', kind: 'product', label: 'Mailbox', box: { left: 2500, top: 1875, right: 7812, bottom: 8750 }, reliable: true }],
  };

  async function run(goal: string, replies: readonly unknown[], options: Readonly<{ service?: boolean; legacyAdmitted?: boolean }> = {}) {
    const service = options.service ?? true;
    const contexts: GeneralImageLayerProgramContext[] = [];
    const journal: string[] = [];
    const execute = vi.fn<RunSourceFn>((_source, crop) => crop);
    const outcome = await runLayerProgramFlow({
      programId: 'planner-need', sourceSha256: 'a'.repeat(64), goal, workingSource: solid(W, W, 230), scene, atlas,
      pace: 'until-complete', sharePreviews: false, imageServicesAllowed: service, steerEpoch: 0,
      initialGenerativeAdmission: options.legacyAdmitted ?? false, hasImageServiceCapacity: () => service,
      signal: new AbortController().signal, isSteerEpochCurrent: () => true, groundQuery: okGroundQuery,
      runSource: execute, review: async () => ({ state: 'clean', doubts: [] }),
      onJournal: (_stage, text) => { journal.push(text); },
      propose: async context => {
        contexts.push(context);
        // Later turns (repair of a draft the fake source left unchanged) are main's and out of scope here.
        if (context.mode !== 'plan') return { ...R07_REPLY, deliverBestDraft: true } as never;
        const plans = contexts.filter(seen => seen.mode === 'plan').length;
        return replies[Math.min(plans - 1, replies.length - 1)] as never;
      },
    });
    const generativeRuns = execute.mock.calls.filter(([source]) => 'generative' in source).length;
    const branchHits = journal.filter(line => line.startsWith('Planner asked for new pixels')).length;
    return { outcome, contexts: contexts.filter(context => context.mode === 'plan'), generativeRuns, branchHits, journal };
  }

  describe('planner-judged paid-generation admission in the flow', () => {
    it('replays R07: flagged cannot-meet, then R07b\'s generative plan reaches runSource with the Source offered', async () => {
      const { outcome, contexts, generativeRuns, branchHits } = await run(R07_GOAL, [R07_FLAGGED, R07B_PLAN]);
      expect(contexts).toHaveLength(2);
      expect(contexts[0]!.refusedRungs).toContain('source:generative');
      expect(contexts[1]!.refusedRungs).not.toContain('source:generative');
      expect(generativeRuns).toBeGreaterThan(0);
      expect(branchHits).toBe(1);
      expect(outcome.program?.pre.map(layer => layer.id)).toEqual(['hat']);
    });

    it('replays R07 as recorded (no flag): one call, main\'s cannot-meet with the recorded reason', async () => {
      const { outcome, contexts, generativeRuns, branchHits } = await run(R07_GOAL, [R07_REPLY, R07B_PLAN]);
      expect(contexts).toHaveLength(1);
      expect(outcome).toMatchObject({ status: 'cannot-meet', reason: R07_REPLY.reason, modelCalls: 1 });
      expect(generativeRuns).toBe(0);
      expect(branchHits).toBe(0);
    });

    it('an ordinary on-device plan stays one call with the Source withheld, and the branch never runs', async () => {
      const plan = { kind: 'layer-program-plan', queries: [], reframe: null, post: [], summary: 'Brighten.',
        intent: [{ id: 'i', say: 'Brighten the mailbox.', layerId: 'tone' }],
        pre: [{ id: 'tone', kind: 'patch', where: { pick: 1 }, detail: 'none', source: { fill: [240, 240, 240] } }] };
      const { outcome, contexts, generativeRuns, branchHits, journal } = await run('Make the mailbox a bit brighter.', [plan]);
      expect(contexts).toHaveLength(1);
      expect(contexts[0]!.refusedRungs).toEqual(['source:generative']);
      expect(generativeRuns).toBe(0);
      expect(branchHits).toBe(0);
      expect(journal.some(line => line.includes('new pixels'))).toBe(false);
      expect(outcome.program?.pre.map(layer => layer.id)).toEqual(['tone']);
    });

    it.each(['Remove the logo in the corner.', 'Crop to square and add a LUT', 'Remove the background and add a bokeh'])(
      'the person\'s on-device request %j is not opened by a mistaken flag', async goal => {
        const { outcome, contexts, generativeRuns, journal } = await run(goal, [R07_FLAGGED, R07B_PLAN]);
        expect(contexts).toHaveLength(1);
        expect(outcome).toMatchObject({ status: 'cannot-meet', modelCalls: 1 });
        expect(generativeRuns).toBe(0);
        expect(journal).toContain('Planner asked for new pixels; not offered (on-device-request).');
      },
    );

    it('without a usable image service the flag opens nothing', async () => {
      const { outcome, contexts, generativeRuns, journal } = await run(R07_GOAL, [R07_FLAGGED, R07B_PLAN], { service: false });
      expect(contexts).toHaveLength(1);
      expect(outcome).toMatchObject({ status: 'cannot-meet', modelCalls: 1 });
      expect(generativeRuns).toBe(0);
      expect(journal).toContain('Planner asked for new pixels; not offered (service).');
    });

    it('re-plans at most once: a second flagged reply is not offered and ends as an invalid plan', async () => {
      const { outcome, contexts, generativeRuns, branchHits } = await run(R07_GOAL, [R07_FLAGGED, R07_FLAGGED, R07B_PLAN]);
      expect(contexts).toHaveLength(2);
      expect(outcome).toMatchObject({ status: 'cannot-meet', modelCalls: 2 });
      expect(generativeRuns).toBe(0);
      expect(branchHits).toBe(1);
    });

    it('a legacy-admitted request is unchanged: one call with the Source offered, no planner branch', async () => {
      const goal = R07_GOAL.replace(/^Put/u, 'Add');
      const { outcome, contexts, generativeRuns, branchHits } = await run(goal, [R07B_PLAN], { legacyAdmitted: true });
      expect(contexts).toHaveLength(1);
      expect(contexts[0]!.refusedRungs).toEqual([]);
      expect(generativeRuns).toBeGreaterThan(0);
      expect(branchHits).toBe(0);
      expect(outcome.program?.pre.map(layer => layer.id)).toEqual(['hat']);
    });

    it('a post-Keep follow-up judges the person\'s Follow-up words: an on-device follow-up keeps the veto', async () => {
      const goal = generalImageFollowupGoal('Make the mailbox brighter.', 'Crop to square and add a LUT', false);
      const { outcome, contexts, generativeRuns, journal } = await run(goal, [R07_FLAGGED, R07B_PLAN]);
      expect(contexts).toHaveLength(1);
      expect(outcome).toMatchObject({ status: 'cannot-meet', modelCalls: 1 });
      expect(generativeRuns).toBe(0);
      expect(journal).toContain('Planner asked for new pixels; not offered (on-device-request).');
    });

    it('a post-Keep follow-up asking for new content after a removal is admitted', async () => {
      const goal = generalImageFollowupGoal('Remove the logo in the corner.', 'Put a small red Santa hat on the roof.', false);
      const { contexts, generativeRuns } = await run(goal, [R07_FLAGGED, R07B_PLAN]);
      expect(contexts).toHaveLength(2);
      expect(contexts[1]!.refusedRungs).toEqual([]);
      expect(generativeRuns).toBeGreaterThan(0);
    });

    it('a second follow-up judges the LATEST Follow-up words: on-device latest words keep the veto', async () => {
      const first = generalImageFollowupGoal('Remove the logo in the corner.', 'Put a small red Santa hat on the roof.', false);
      const goal = generalImageFollowupGoal(first, 'Crop to square and add a LUT', false);
      const { contexts, generativeRuns, journal } = await run(goal, [R07_FLAGGED, R07B_PLAN]);
      expect(contexts).toHaveLength(1);
      expect(generativeRuns).toBe(0);
      expect(journal).toContain('Planner asked for new pixels; not offered (on-device-request).');
    });

    it('a second follow-up asking for new content after an on-device first follow-up is admitted', async () => {
      const first = generalImageFollowupGoal('Make the mailbox brighter.', 'Remove the logo in the corner.', false);
      const goal = generalImageFollowupGoal(first, 'Put a small red Santa hat on the roof.', false);
      const { contexts, generativeRuns } = await run(goal, [R07_FLAGGED, R07B_PLAN]);
      expect(contexts).toHaveLength(2);
      expect(contexts[1]!.refusedRungs).toEqual([]);
      expect(generativeRuns).toBeGreaterThan(0);
    });
  });
});

describe('layerProgramFlow.witnessPass1', () => {
// Pass-1 witness route: a SAM-found removal target (a `find` query, no mark core) whose local draft the deterministic
// witness flags takes the one regional paid call straight after the draft, with no critic review or repair turn first.

const NOUN = 'white charging cable';
const removal: Extract<Layer, { kind: 'patch' }> = { id: 's1', kind: 'patch', where: { part: 's1' }, protect: { part: 'bowl' }, detail: 'none', source: { inpaint: 'lama' } };
const finding: Doubt = { findingId: 'f1', layerId: 's1', primitive: 'surface', about: 'what', box: null, from: 'review', gating: true,
  repairable: true, note: 'The white charging cable and its plugs remain clearly visible as ghosts.' };
const plan = { kind: 'layer-program-plan' as const, reframe: null, post: [], pre: [removal],
  queries: [{ id: 's1', query: { kind: 'find' as const, noun: NOUN, count: 'one' as const } },
    { id: 'bowl', query: { kind: 'find' as const, noun: 'ceramic bowl', count: 'one' as const } }],
  intent: [{ id: 'i-s1', layerId: 's1', say: 'Remove the cable.' }], summary: 'Remove the cable.' };

type LocalDraft = 'flat' | 'textured' | 'untouched';
const UNTOUCHED_EDITS = 8;

function setup(local: LocalDraft, overrides: Partial<LayerProgramFlowInput> = {}, reviewFinds = true) {
  const f = createFixture('single');
  const mask = f.masks.s1!;
  const bowl = new Uint8Array(mask.length);
  for (let y = 70; y < 80; y++) bowl.fill(255, y * size.width + 10, y * size.width + 20);
  const surround = (i: number) => 120 + (i * 7) % 31;
  for (let i = 0; i < mask.length; i++) {
    if (mask[i]) continue;
    const tone = surround(i);
    f.source.data.set([tone, tone + 3, tone - 5, 255], i * 4);
  }
  const calls = { paid: [] as Source[], reviews: 0, reviewsBeforePaid: 0, repairTurns: 0, trace: [] as RegionalRepairTraceEvent[] };
  const input: LayerProgramFlowInput = {
    ...f.flowInput,
    goal: 'Remove the white charging cable.',
    // A SAM text-query target: unconfirmed, no mark core, so neither the clean-plate pass nor a mark admission applies.
    atlas: { ...f.flowInput.atlas, getMarkCore: () => null,
      getMask: (ref, grid, roi) => 'part' in ref && ref.part === 'bowl' ? bowl : f.flowInput.atlas.getMask(ref, grid, roi) },
    groundQuery: query => ({ kind: 'resolved', id: query.id, reliable: true, ...(query.id === 's1' ? { unconfirmed: true as const } : {}), box: { left: 0, top: 0, right: 10000, bottom: 10000 } }),
    scene: { ...f.flowInput.scene, markRemoval: undefined, parts: [
      { id: 's1', kind: 'object', label: 'cable', reliable: true, box: { left: 3300, top: 3100, right: 6700, bottom: 4200 } },
      { id: 'watch', kind: 'product', label: 'watch', reliable: true, box: { left: 3000, top: 4200, right: 7000, bottom: 6000 } },
      { id: 'lamp', kind: 'product', label: 'lamp', reliable: true, box: { left: 100, top: 100, right: 900, bottom: 900 } },
    ] },
    hasImageServiceCapacity: () => true,
    hasPaidComparisonCapacity: () => true,
    onRegionalRepairTrace: event => { calls.trace.push(event); },
    propose: async context => {
      if (context.mode === 'plan') return plan;
      calls.repairTurns++;
      return { kind: 'layer-program-cannot-meet', layerId: 's1', reason: 'Retain the local result.', deliverBestDraft: true, summary: 'Retain result.' };
    },
    review: async () => {
      calls.reviews++;
      if (!calls.paid.length) calls.reviewsBeforePaid++;
      return reviewFinds && !calls.paid.length ? { state: 'partial', doubts: [finding] } : { state: 'clean', doubts: [] };
    },
    runSource: (operation, crop) => {
      const data = crop.data.slice();
      const paid = 'generative' in operation;
      if (paid) calls.paid.push(operation);
      for (let y = 0; y < crop.height; y++) for (let x = 0; x < crop.width; x++) {
        const at = (y + crop.roi.y) * size.width + x + crop.roi.x;
        if (!mask[at]) continue;
        const tone = surround(at);
        if (paid || local === 'textured') data.set([tone, tone + 3, tone - 5, 255], (y * crop.width + x) * 4);
        else if (local === 'flat' || (local === 'untouched' && at % size.width < 32 + UNTOUCHED_EDITS && Math.floor(at / size.width) === 30)) {
          data.set([92, 70, 50, 255], (y * crop.width + x) * 4);
        }
      }
      return { ...crop, data };
    },
    ...overrides,
  };
  return { input, calls };
}

const witnessEvents = (trace: readonly RegionalRepairTraceEvent[]) => trace.filter(event => event.route === 'witness');
const promptOf = (source: Source | undefined) => source && 'generative' in source ? source.generative.prompt : '';

it('a flagged pass-1 draft on a SAM-found target takes the regional call with no review or repair turn first', async () => {
  const { input, calls } = setup('flat');
  await runLayerProgramFlow(input);
  expect(calls.paid).toHaveLength(1);
  expect(calls.paid[0]).toMatchObject({ generative: { kind: 'remove' } });
  expect(calls.reviewsBeforePaid, 'no critic review before the paid call').toBe(0);
  expect(calls.repairTurns, 'no repair turn before the paid call').toBe(0);
  expect(witnessEvents(calls.trace)).toContainEqual(expect.objectContaining({ stage: 'pass-1', witness: expect.stringMatching(/^escalate: /) }));
  expect(witnessEvents(calls.trace)).toContainEqual(expect.objectContaining({ admitted: true, gate: null, layerId: 's1' }));
});

it('the witness call carries the grounded target and protected neighbours, not reviewer prose', async () => {
  const { input, calls } = setup('flat');
  await runLayerProgramFlow(input);
  const prompt = promptOf(calls.paid[0]);
  expect(prompt).toContain(`the ${NOUN}`);
  expect(prompt).toContain('keeping the ceramic bowl, the watch unchanged');
  expect(prompt).not.toMatch(/no trace of|remain|ghost|lamp/iu);
  // The compiled remove prompt keeps the clause (its detail slot keeps the first clause only).
  expect(paidPatchPrompt(prompt, { kind: 'remove' })).toContain(NOUN);
});

describe('what the person typed never reaches the image request', () => {
  const marked = (say = 'Clean this up.') => ({ ...plan, intent: [{ id: 'i-s1', layerId: 's1', say }],
    queries: [{ id: 's1', query: { kind: 'mark-stroke' as const, near: { left: 3000, top: 3000, right: 7000, bottom: 4400 } } }, plan.queries[1]!] });
  /** The prompts sent for a layer over the cable, which no text find names; `label` is the part's label. */
  async function sent(goal: string, options: { say?: string; label?: string; steerDirection?: string } = {}) {
    const { input, calls } = setup('flat', { goal, steerDirection: options.steerDirection,
      groundQuery: query => ({ kind: 'resolved', id: query.id, reliable: true, box: { left: 0, top: 0, right: 10000, bottom: 10000 } }),
      propose: async () => marked(options.say) });
    const parts = input.scene.parts.map(part => part.id === 's1' ? { ...part, label: options.label ?? part.label } : part);
    await runLayerProgramFlow({ ...input, scene: { ...input.scene, parts } });
    expect(calls.paid).toHaveLength(1);
    return paidPatchPrompt(promptOf(calls.paid[0]), { kind: 'remove', width: 512, height: 512 });
  }

  it.each([
    ['Remove the lamp. Remove the cable too.', undefined],
    ['Previous request: Remove the cable.\nFollow-up: Also remove the lamp', 'Also remove the lamp'],
    ['Remove the lamp and the cable', undefined],
    ['Remove all objects except the watch', undefined],
  ])('names the part, not the first thing typed: %s', async (goal, steerDirection) => {
    const prompt = await sent(goal, { steerDirection });
    expect(prompt).toContain('remove the cable, together with any shadow');
    expect(prompt).not.toMatch(/lamp|objects except/u);
  });

  it.each([
    ['only device labels', 'Clean this up.'],
    ['an intent that copies the request', 'Remove the note for Ana Example 555-0134.'],
    ['an intent that rephrases it', 'Erase the ana example note from the wall.'],
    ['an intent about another object', 'Remove the lamp.'],
  ])('sends no name or phone number with %s', async (_, say) => {
    const prompt = await sent('Remove the note for Ana Example 555-0134.', { say, label: 'mark-stroke (s1)' });
    expect(prompt).toContain('remove what is marked');
    expect(prompt).not.toMatch(/Ana|Example|555|0134|note|lamp/iu);
  });
});

it('a pass-1 draft the witness calls clean never escalates (clean-sham guard)', async () => {
  const { input, calls } = setup('textured', {}, false);
  await runLayerProgramFlow(input);
  expect(witnessEvents(calls.trace)).toContainEqual(expect.objectContaining({ stage: 'pass-1', witness: 'clean' }));
  expect(calls.paid).toHaveLength(0);
});

it('a draft that left its matte unedited does not take the pass-1 call', async () => {
  // The draft rewrites 8 matte pixels: past the measured zero-change check, short of a real local attempt.
  const { input, calls } = setup('untouched', {}, false);
  await runLayerProgramFlow(input);
  expect(witnessEvents(calls.trace)).toContainEqual(expect.objectContaining({ stage: 'pass-1', witness: expect.stringMatching(/^escalate: /),
    reason: expect.stringContaining('unedited') }));
  expect(calls.paid).toHaveLength(0);
});

for (const [gate, overrides] of [
  ['consent', { imageServicesAllowed: false }],
  ['capacity', { hasImageServiceCapacity: () => false }],
  ['people', { checkPaidPatchPeople: async () => false }],
] as const) {
  it(`a flagged pass-1 draft makes no paid call when the ${gate} gate refuses`, async () => {
    const { input, calls } = setup('flat', overrides as Partial<LayerProgramFlowInput>);
    await runLayerProgramFlow(input);
    expect(calls.paid).toHaveLength(0);
    expect(witnessEvents(calls.trace)).toContainEqual(expect.objectContaining({ admitted: false, gate }));
  });
}

it('a flagged pass-1 draft makes no paid call when the runtime offers no image service', async () => {
  const base = setup('flat');
  const { generativeEditAvailable: _available, ...withoutImageService } = base.input.scene;
  const { input, calls } = setup('flat', { scene: withoutImageService });
  await runLayerProgramFlow(input);
  expect(calls.paid).toHaveLength(0);
});

it('the witness route spends at most one call per removal layer across runs of a session', async () => {
  const spentPaidRemovals = new Set<string>();
  const first = setup('flat', { spentPaidRemovals });
  await runLayerProgramFlow(first.input);
  expect(first.calls.paid).toHaveLength(1);
  const second = setup('flat', { spentPaidRemovals });
  await runLayerProgramFlow(second.input);
  expect(second.calls.paid).toHaveLength(0);
  expect(witnessEvents(second.calls.trace).some(event => event.admitted)).toBe(false);
});

describe('the witness brief names the target', () => {
  const layer = { id: 'x', kind: 'patch', where: { part: 'x' }, detail: 'none', source: { inpaint: 'lama' } };
  const program = { programId: 'p', sourceSha256: 'a', steerEpoch: 0, intent: [], reframe: null, post: [], attempts: [], pre: [layer],
    queries: [{ id: 'x', query: { kind: 'mark-stroke' } }] } as unknown as LayerProgram;
  const scene = createFixture('single').flowInput.scene;
  const box = { left: 0, top: 0, right: 10, bottom: 10 };
  const labelled = (label: string) => ({ ...scene, parts: [{ id: 'x', kind: 'mark' as const, label, reliable: true, box }] });
  const where = (name: string) => `the surrounding surface continuing where the ${name} was`;

  it('takes the name from the part label', () => {
    expect(regionalRemovalBrief(program, 'x', labelled('price "tag". Remove it'))).toBe(where('price tag Remove it'));
  });

  it('sends no stand-in noun when nobody named the target', () => {
    for (const parts of [labelled('mark-stroke (x)'), labelled('mark'), labelled('clicked area'), labelled('selected area'), { ...scene, parts: [] }]) {
      const sent = paidPatchPrompt(regionalRemovalBrief(program, 'x', parts), { kind: 'remove', width: 512, height: 512 });
      expect(sent).toContain('remove what is marked. Fill the space');
      expect(sent).not.toMatch(/the mark\b|removed object|marked object/u);
    }
  });
});

// Live-shaped: the worker offers measured mark removal (scene.markRemoval), so competition proposes 'remove-mark' on the
// removal layer as well (it refuses or loses on a SAM find with no mark core). The clean-plate pass needs a grounded mark
// core to act, so the layer must still take the witness route (live w11/w12 watch: "The clean-plate pass weighs this layer."
// with no clean-plate call, then a review turn and a repair turn before the paid call).
function liveShaped(local: LocalDraft, overrides: Partial<LayerProgramFlowInput> = {}, reviewFinds = true) {
  const base = setup(local, {}, reviewFinds);
  return setup(local, { scene: { ...base.input.scene, markRemoval: true }, competitionConfig: { enabledKinds: { removal: true } },
    ...overrides }, reviewFinds);
}

it('live-shaped: a SAM find with no mark core still takes the pass-1 witness call when competition proposed remove-mark', async () => {
  const { input, calls } = liveShaped('flat');
  await runLayerProgramFlow(input);
  const pass1 = witnessEvents(calls.trace).find(event => event.stage === 'pass-1');
  expect(pass1?.reason, 'the clean-plate pass cannot act on a layer with no mark core').not.toBe('The clean-plate pass weighs this layer.');
  expect(calls.paid).toHaveLength(1);
  expect(calls.reviewsBeforePaid, 'no critic review before the paid call').toBe(0);
  expect(calls.repairTurns, 'no repair turn before the paid call').toBe(0);
  expect(witnessEvents(calls.trace)).toContainEqual(expect.objectContaining({ admitted: true, gate: null, layerId: 's1' }));
  // The seam: the paid request carries the grounded-target brief, not reviewer prose.
  expect(promptOf(calls.paid[0])).toContain(`the ${NOUN}`);
  expect(promptOf(calls.paid[0])).not.toMatch(/ghost|remain/iu);
});

// Live-shaped with a grounded mark core (production SAM parts project one), so the pass-1 route leaves the layer to the
// clean-plate pass. Coverage is what that pass did: when it skips or declines the layer, the witness call follows at once.
const CORE_REF = createFixture('single');
const confirmed: LayerProgramFlowInput['groundQuery'] = query => ({ kind: 'resolved', id: query.id, reliable: true,
  box: { left: 0, top: 0, right: 10000, bottom: 10000 } });
function withMarkCore(local: LocalDraft, overrides: Partial<LayerProgramFlowInput> = {}, reviewFinds = true,
  bowlOverMark = false) {
  const base = liveShaped(local, {}, reviewFinds);
  // A protected neighbour over a third of the mark: the clean-plate admission refuses the clipped mark.
  const bowl = new Uint8Array(size.width * size.height);
  for (let y = 30; y < 40; y++) bowl.fill(255, y * size.width + 32, y * size.width + 44);
  return liveShaped(local, { atlas: { ...base.input.atlas,
    getMarkCore: (ref, grid, roi) => 'part' in ref && ref.part === 's1' ? CORE_REF.flowInput.atlas.getMarkCore!(ref, grid, roi) : null,
    ...(bowlOverMark ? { getMask: (ref, grid, roi) => 'part' in ref && ref.part === 'bowl'
      ? roi ? projectWriteScope(bowl, size, size, roi) : bowl : base.input.atlas.getMask(ref, grid, roi) } : {}),
  }, ...overrides }, reviewFinds);
}
const cleanPlateReason = 'The clean-plate pass weighs this layer.';

it('mark core, confirmed target: the clean-plate pass acts and the witness route makes no call', async () => {
  const { input, calls } = withMarkCore('flat', { groundQuery: confirmed });
  await runLayerProgramFlow(input);
  expect(witnessEvents(calls.trace)).toContainEqual(expect.objectContaining({ stage: 'pass-1', reason: cleanPlateReason }));
  expect(calls.paid).toEqual([expect.objectContaining({ generative: expect.objectContaining({ kind: 'clean-plate' }) })]);
  expect(witnessEvents(calls.trace).some(event => event.admitted)).toBe(false);
});

it('mark core, unconfirmed SAM target: the clean-plate pass skips it and the witness call follows before any review', async () => {
  const { input, calls } = withMarkCore('flat');
  await runLayerProgramFlow(input);
  expect(witnessEvents(calls.trace)).toContainEqual(expect.objectContaining({ stage: 'pass-1', reason: cleanPlateReason }));
  expect(witnessEvents(calls.trace)).toContainEqual(expect.objectContaining({ admitted: true, gate: null, layerId: 's1' }));
  expect(calls.paid).toHaveLength(1);
  expect(calls.reviewsBeforePaid, 'no critic review before the paid call').toBe(0);
  expect(calls.repairTurns, 'no repair turn before the paid call').toBe(0);
  expect(promptOf(calls.paid[0])).toContain(`the ${NOUN}`);
  expect(promptOf(calls.paid[0])).not.toMatch(/ghost|remain/iu);
});

it('mark core, confirmed target: a layer the clean-plate admission vetoes for clipping stays local', async () => {
  const { input, calls } = withMarkCore('flat', { groundQuery: confirmed }, false, true);
  await runLayerProgramFlow(input);
  expect(witnessEvents(calls.trace)).toContainEqual(expect.objectContaining({ stage: 'pass-1', reason: cleanPlateReason }));
  expect(witnessEvents(calls.trace).some(event => event.admitted)).toBe(false);
  expect(calls.paid).toHaveLength(0);
});

it('mark core, unconfirmed target: a draft that is the measured unmix stays with the mark-rescue policy', async () => {
  const unmix = { ...removal, source: { op: 'remove-mark' as const, params: { left: 0, top: 0, right: 10000, bottom: 10000 } } };
  const { input, calls } = withMarkCore('flat', { competitionConfig: { enabledKinds: { removal: false } },
    propose: async context => context.mode === 'plan' ? { ...plan, pre: [unmix] }
      : { kind: 'layer-program-cannot-meet', layerId: 's1', reason: 'Retain.', deliverBestDraft: true, summary: 'Retain.' } }, false);
  await runLayerProgramFlow(input);
  expect(witnessEvents(calls.trace)).toContainEqual(expect.objectContaining({ stage: 'pass-1', reason: cleanPlateReason }));
  expect(witnessEvents(calls.trace).some(event => event.admitted)).toBe(false);
  expect(calls.paid).toHaveLength(0);
});

it('mark core: a draft the witness calls clean takes no call from either route', async () => {
  const { input, calls } = withMarkCore('textured', {}, false);
  await runLayerProgramFlow(input);
  expect(calls.paid).toHaveLength(0);
});

it('mark core: a draft that left its matte unedited takes no fallback call', async () => {
  const { input, calls } = withMarkCore('untouched', {}, false);
  await runLayerProgramFlow(input);
  expect(witnessEvents(calls.trace).some(event => event.admitted)).toBe(false);
  expect(calls.paid).toHaveLength(0);
});

for (const [gate, overrides] of [
  ['consent', { imageServicesAllowed: false }],
  ['capacity', { hasImageServiceCapacity: () => false }],
  ['people', { checkPaidPatchPeople: async () => false }],
  ['feasibility', { allowPaidRemoval: () => false }],
] as const) {
  it(`mark core: the clean-plate fallback makes no call when the ${gate} gate refuses`, async () => {
    const { input, calls } = withMarkCore('flat', overrides as Partial<LayerProgramFlowInput>, false);
    await runLayerProgramFlow(input);
    expect(calls.paid).toHaveLength(0);
    expect(witnessEvents(calls.trace)).toContainEqual(expect.objectContaining({ admitted: false, gate }));
  });
}

it('mark core: the clean-plate fallback is spent once per removal layer across runs of a session', async () => {
  const spentPaidRemovals = new Set<string>();
  const first = withMarkCore('flat', { spentPaidRemovals }, false);
  await runLayerProgramFlow(first.input);
  expect(first.calls.paid).toHaveLength(1);
  const second = withMarkCore('flat', { spentPaidRemovals }, false);
  await runLayerProgramFlow(second.input);
  expect(second.calls.paid).toHaveLength(0);
  expect(witnessEvents(second.calls.trace).some(event => event.admitted)).toBe(false);
});

for (const [gate, overrides] of [
  ['consent', { imageServicesAllowed: false }],
  ['capacity', { hasImageServiceCapacity: () => false }],
  ['people', { checkPaidPatchPeople: async () => false }],
  ['feasibility', { allowPaidRemoval: () => false }],
] as const) {
  it(`live-shaped: a flagged pass-1 draft makes no witness call when the ${gate} gate refuses`, async () => {
    const { input, calls } = liveShaped('flat', overrides as Partial<LayerProgramFlowInput>, false);
    await runLayerProgramFlow(input);
    expect(calls.paid).toHaveLength(0);
    expect(witnessEvents(calls.trace)).toContainEqual(expect.objectContaining({ admitted: false, gate }));
  });
}

it('live-shaped: the witness call is spent once per removal layer across runs of a session', async () => {
  const spentPaidRemovals = new Set<string>();
  const first = liveShaped('flat', { spentPaidRemovals });
  await runLayerProgramFlow(first.input);
  expect(first.calls.paid).toHaveLength(1);
  const second = liveShaped('flat', { spentPaidRemovals });
  await runLayerProgramFlow(second.input);
  expect(second.calls.paid).toHaveLength(0);
  expect(witnessEvents(second.calls.trace).some(event => event.admitted)).toBe(false);
});
});

describe('layerProgramFlow.nearMissReplay', () => {
// The near-miss second paid call on the real flow, with the paid image service stubbed only at the worker boundary
// (`imageEdit`). Between the flow and that stub run the real pieces a live call goes through: generativeSourcePlugin
// (paid prompt, crop-only), the service request on the wire (parseGeneralImageServiceRequest), and the real spend ledger
// (`dispatchImageEdit`: the per-call reservation, the turn's call slots and the task allowance). The slots are the ones a
// Start turn declares when the near-miss call is on (`declaredExtraPaidSlots({ nearMissRefine: true })`: the near-miss
// call's own slot), and the flow's hasImageServiceCapacity / maySendAnotherPaidCall / mayRefineNearMiss read that ledger
// as the program task's do: the second-draft port never sees the near-miss slot.
//
// The service is sent the ORIGINAL photo with the call's mask (the worker's service is bound to the task photo); the
// paid composite is the base, because the runner writes the reply only inside the residual zone.
//
// Synthetic pixels by default. `NEAR_MISS_REPLAY_DIR=<live-task out dir>` replays a saved live paid response instead
// (runs/live-task/source.png, result.png and the layer's authored matte): nothing from it is committed.

const REGIONAL = 200_000;
const CHARGE = 38_000;
type Rect = PixelRect;
const inRect = (rect: Rect, x: number, y: number) => x >= rect.x && y >= rect.y && x < rect.x + rect.width && y < rect.y + rect.height;

interface ReplayScene {
  readonly size: Readonly<{ width: number; height: number }>;
  /** The original photo (the witness's before, and the map every call is sent). */
  readonly source: Raster;
  /** The clean paid response: what the provider returns when the removal is complete. */
  readonly paidClean: Raster;
  /** The grounded target (full frame, 255 inside). */
  readonly part: Uint8Array;
  /** The seeded leftover: inside it the first response keeps the photo's own pixels (the object is still there). */
  readonly residual: Rect;
}

function syntheticScene(): ReplayScene {
  const size = { width: 256, height: 256 };
  const matte = { x: 64, y: 100, width: 128, height: 40 };
  const source: Raster = { ...size, data: new Uint8Array(size.width * size.height * 4) };
  const paidClean: Raster = { ...size, data: new Uint8Array(size.width * size.height * 4) };
  const part = new Uint8Array(size.width * size.height);
  for (let i = 0; i < part.length; i++) {
    const x = i % size.width, y = Math.floor(i / size.width);
    const v = 120 + (i * 7) % 31, paid = 118 + (i * 5) % 13;
    const inside = inRect(matte, x, y);
    if (inside) part[i] = 255;
    source.data.set(inside ? [235, 236, 232, 255] : [v, v + 3, v - 5, 255], i * 4);
    paidClean.data.set(inside ? [paid, paid + 3, paid - 5, 255] : [v, v + 3, v - 5, 255], i * 4);
  }
  return { size, source, paidClean, part, residual: { x: 120, y: 112, width: 10, height: 10 } };
}

async function savedScene(dir: string): Promise<ReplayScene> {
  if (/holdout|heldout/iu.test(dir)) throw new Error('Refusing a held-out path.');
  const png = async (file: string) => decodeRgba8Png(new Uint8Array(await readFile(join(dir, file))));
  const capture = JSON.parse(await readFile(join(dir, 'runs/live-task.json'), 'utf8')) as {
    capturedReplay: { mattes: Array<{ authoredFile: string }> };
  };
  const [source, paidClean, matte] = await Promise.all([png('runs/live-task/source.png'), png('runs/live-task/result.png'),
    png(capture.capturedReplay.mattes[0]!.authoredFile)]);
  const size = { width: source.width, height: source.height };
  const part = new Uint8Array(size.width * size.height);
  for (let i = 0; i < part.length; i++) if (matte.data[i * 4]! >= 128 || matte.data[i * 4 + 3]! >= 128 && matte.data[i * 4]! > 0) part[i] = 255;
  // The leftover: a 24 px box on the target where the saved result really changed the photo (the plug, a cable stretch).
  let best = -1, bestScore = -1;
  for (let i = 0; i < part.length; i += 7) {
    if (!part[i]) continue;
    const x = i % size.width, y = Math.floor(i / size.width);
    if (x < 12 || y < 12 || x >= size.width - 12 || y >= size.height - 12) continue;
    let changed = 0;
    for (let dy = -12; dy < 12; dy += 3) for (let dx = -12; dx < 12; dx += 3) {
      const at = ((y + dy) * size.width + x + dx) * 4, p = (y + dy) * size.width + x + dx;
      if (part[p] && Math.abs(source.data[at]! - paidClean.data[at]!) > 30) changed++;
    }
    if (changed > bestScore) { bestScore = changed; best = i; }
  }
  const cx = best % size.width, cy = Math.floor(best / size.width);
  return { size, source: { ...size, data: source.data }, paidClean: { ...size, data: paidClean.data }, part, residual: { x: cx - 12, y: cy - 12, width: 24, height: 24 } };
}

const toNorm = (rect: Rect, size: Readonly<{ width: number; height: number }>) => ({
  left: Math.round(rect.x / size.width * 10_000), top: Math.round(rect.y / size.height * 10_000),
  right: Math.round((rect.x + rect.width) / size.width * 10_000), bottom: Math.round((rect.y + rect.height) / size.height * 10_000) });

afterEach(() => { vi.restoreAllMocks(); });

interface Run {
  readonly second?: 'clean' | 'same';
  /** The task allowance; below two regional holds the near-miss slot is not planned. */
  readonly allowance?: number;
}

async function replay(scene: ReplayScene, options: Run = {}) {
  const { size, source, paidClean, part, residual } = scene;
  const allowance = options.allowance ?? 1_000_000;
  // The first response: the clean paid fill, except the seeded leftover keeps the photo's own pixels.
  const firstReply: Raster = { ...size, data: paidClean.data.slice() };
  for (let y = residual.y; y < residual.y + residual.height; y++) for (let x = residual.x; x < residual.x + residual.width; x++) {
    const at = (y * size.width + x) * 4;
    if (part[y * size.width + x]) firstReply.data.set(source.data.subarray(at, at + 4), at);
  }
  const requests: GeneralImageServiceRequest[] = [];
  const heldAtSend: number[] = [];
  let view = { ...initialGeneralImageTaskView(), assignmentId: 'assignment-1', taskId: 'near-miss-replay' };
  // The network boundary: the worker's paid image edit. Everything before it is the real client path.
  const imageEdit = vi.fn(async (request: GeneralImageServiceRequest) => {
    requests.push(request);
    heldAtSend.push(view.imageHeldMicros ?? 0);
    const reply = requests.length === 1 || options.second === 'same' ? firstReply : paidClean;
    return { pixels: encodeGeneralImagePixels(size.width, size.height, reply.data)!, summary: 'Edited.', measurements: {},
      chargedMicros: CHARGE, costStatus: 'actual' as const, reservedMicros: request.maxCostMicros };
  });
  const spend = createGeneralImageSpendLedger({ imageEdit } as unknown as GeneralImageWorkerPort, {
    view: () => view, set: partial => { view = { ...view, ...partial, assignmentId: 'assignment-1', taskId: 'near-miss-replay' }; },
    disposed: () => false, hasSharedAllowance: () => false, now: Date.now, journal: () => undefined,
  });
  // A Start turn as the controller begins it with the near-miss call on: its own slot declared, then planned against the allowance.
  spend.startAssignment(allowance, false, declaredExtraPaidSlots({ nearMissRefine: true }));
  spend.planTurn(REGIONAL, allowance);
  const headroom = () => spend.state.taskImageCeilings + REGIONAL <= allowance;
  // The program task's ports: the regional route (consent and ceiling, no slot), the second-draft port (an ordinary
  // slot), and the near-miss port (the near-miss slot only).
  const ordinarySlotFree = () => mayDispatchPaidCallThisTurn({ ...spend.turnSlots(), firstHoldMicros: null }, REGIONAL) && headroom();
  const nearMissSlotFree = () => nearMissSlotFits(spend.turnSlots(), REGIONAL) && headroom();
  const secondDraftAsks: boolean[] = [];

  const atlas: PartAtlas = {
    workingSize: size, nativeSize: size,
    getMask: (ref, _grid, roi) => 'part' in ref && ref.part === 'target' ? roi ? projectWriteScope(part, size, size, roi) : part : null,
    getMarkCore: (ref, _grid, roi) => 'part' in ref && ref.part === 'target' ? roi ? projectWriteScope(part, size, size, roi) : part : null,
    isReliable: () => true, listParts: () => ['target'], listPicks: () => [], listEdgeProtectedParts: () => [],
  };
  let bx0 = size.width, by0 = size.height, bx1 = 0, by1 = 0;
  part.forEach((v, i) => { if (!v) return; const x = i % size.width, y = Math.floor(i / size.width);
    bx0 = Math.min(bx0, x); by0 = Math.min(by0, y); bx1 = Math.max(bx1, x + 1); by1 = Math.max(by1, y + 1); });
  const scene0: LayerProgramWireScene = { native: size, working: size, backdrop: 'plain', subject: { x: 4, y: 4, width: size.width - 8, height: size.height - 8 },
    tilt: null, corners: [], logoReference: false, upscale: false, inpaintDonorAvailable: true, inpaintLamaAvailable: true, generativeEditAvailable: true,
    parts: [{ id: 'target', kind: 'mark', label: 'cable', reliable: true, box: toNorm({ x: bx0, y: by0, width: bx1 - bx0, height: by1 - by0 }, size) }] };
  const removal: Extract<Layer, { kind: 'patch' }> = { id: 'remove-target', kind: 'patch', where: { part: 'target' }, detail: 'none', source: { inpaint: 'donor' } };
  const local: Doubt = { findingId: 'f1', layerId: 'remove-target', primitive: 'surface', about: 'what', box: null, from: 'review', gating: true,
    repairable: true, note: 'cable left as a grey silhouette' };
  // Two boxed halves of the leftover: two gating findings, so the one $0 local touch-up (single finding) does not apply.
  const half = Math.max(1, residual.width >> 1);
  const leftover: Doubt[] = [
    { findingId: 'f9', layerId: 'remove-target', primitive: 'surface', about: 'what', box: toNorm({ ...residual, width: half }, size),
      from: 'review', gating: true, repairable: true, note: 'The plug is still visible where the cable ended.' },
    { findingId: 'f10', layerId: 'remove-target', primitive: 'surface', about: 'what', box: toNorm({ ...residual, x: residual.x + half, width: residual.width - half }, size),
      from: 'review', gating: true, repairable: true, note: 'The plug is still visible where the cable ended.' },
  ];
  const probe = (residual.y + (residual.height >> 1)) * size.width + residual.x + (residual.width >> 1);
  vi.spyOn(paidPatchCompetition, 'paidPatchWins').mockResolvedValue({ winner: 'paid', rankCalls: 0, reason: 'paid-measurably-better' });
  const journal: string[] = [];

  const outcome = await runLayerProgramFlow({
    paidPatchCache: createPaidPatchCache(), programId: 'near-miss-replay', sourceSha256: 'c'.repeat(64), goal: 'Remove the white charging cable.',
    workingSource: source, scene: scene0, atlas, pace: 'until-complete', sharePreviews: true, imageServicesAllowed: true, steerEpoch: 0,
    signal: new AbortController().signal, isSteerEpochCurrent: () => true,
    groundQuery: query => ({ kind: 'resolved', id: query.id, reliable: true, box: { left: 0, top: 0, right: 10000, bottom: 10000 } }),
    competitionConfig: { enabledKinds: { removal: false } }, checkPaidPatchPeople: async () => true,
    onJournal: (_stage, text) => { journal.push(text); },
    hasImageServiceCapacity: () => headroom(),
    maySendAnotherPaidCall: () => { const open = ordinarySlotFree(); secondDraftAsks.push(open); return open; },
    mayRefineNearMiss: nearMissSlotFree,
    hasPaidComparisonCapacity: () => true,
    propose: async context => context.mode === 'plan'
      ? { kind: 'layer-program-plan' as const, queries: [], reframe: null, post: [], pre: [removal],
        intent: [{ id: 'i-1', layerId: 'remove-target', say: 'Remove the cable.' }], summary: 'Remove the cable.' }
      : { kind: 'layer-program-cannot-meet', layerId: 'remove-target', reason: 'Retain the result.', deliverBestDraft: true, summary: 'Retain result.' },
    review: async ({ after }) => {
      if (requests.length === 0) return { state: 'partial', doubts: [local] };
      const at = probe * 4;
      const left = Math.abs(after.data[at]! - paidClean.data[at]!) + Math.abs(after.data[at + 1]! - paidClean.data[at + 1]!) > 24;
      return left ? { state: 'partial', doubts: leftover } : { state: 'clean', doubts: [] };
    },
    runSource: async (operation, crop, alpha, ring) => {
      if (!('generative' in operation)) {
        // The on-device draft: a dull grey fill (the critic faults it, so the paid call is sent).
        const data = crop.data.slice();
        for (let i = 0; i < alpha.length; i++) if (alpha[i]) data.set([150, 150, 150, 255], i * 4);
        return { ...crop, data };
      }
      return generativeSourcePlugin.execute(operation, crop, alpha, ring, {
        runGenerative: async req => {
          // The program task's crop-only request: the original photo, and the call's mask placed on the frame.
          const mask = new Uint8Array(size.width * size.height * 4);
          for (let y = 0; y < req.rgbCrop.height; y++) for (let x = 0; x < req.rgbCrop.width; x++) {
            const value = req.alpha[y * req.rgbCrop.width + x]!;
            if (value) mask.fill(value, ((req.rgbCrop.roi.y + y) * size.width + req.rgbCrop.roi.x + x) * 4, ((req.rgbCrop.roi.y + y) * size.width + req.rgbCrop.roi.x + x) * 4 + 4);
          }
          const wire = parseGeneralImageServiceRequest(JSON.parse(JSON.stringify({
            version: GENERAL_IMAGE_PROTOCOL, taskId: 'near-miss-replay', intentEpoch: 0, prompt: req.prompt,
            source: { id: 'source', role: 'source', name: 'Photo', ...encodeGeneralImagePixels(size.width, size.height, source.data)! },
            mask: { id: 'mask', role: 'mask', name: 'Mask', ...encodeGeneralImagePixels(size.width, size.height, mask)! },
            cropOnly: req.cropOnly, patchKind: req.patchKind, maskOrigin: 'engine', maxCostMicros: REGIONAL,
          })));
          if (!wire) throw new Error('The paid request does not parse on the worker side.');
          const reply = await spend.dispatchImageEdit(wire, { signal: new AbortController().signal, live: () => true,
            begin: () => undefined, end: () => undefined, onDelivered: result => result.pixels, ...(req.nearMiss ? { nearMiss: true } : {}) });
          const pixels = decodeGeneralImagePixels(reply)!;
          const data = new Uint8Array(req.rgbCrop.width * req.rgbCrop.height * 4);
          for (let y = 0; y < req.rgbCrop.height; y++) {
            const from = ((req.rgbCrop.roi.y + y) * size.width + req.rgbCrop.roi.x) * 4;
            data.set(pixels.subarray(from, from + req.rgbCrop.width * 4), y * req.rgbCrop.width * 4);
          }
          return { ...req.rgbCrop, data };
        },
      });
    },
  });
  spend.dispose();
  return { outcome, requests, heldAtSend, journal, imageEdit, firstReply, spend, secondDraftAsks };
}

const nearMissAttempts = (outcome: LayerProgramFlowOutcome) => outcome.program?.attempts.filter(a => a.rung === NEAR_MISS_PAID_RUNG) ?? [];
const attemptsOf = (outcome: LayerProgramFlowOutcome) => JSON.stringify(outcome.program?.attempts.map(a => `${a.rung}/${a.outcome}/${a.reason ?? ''}`));
const maskPixels = (request: GeneralImageServiceRequest) => {
  const mask = decodeGeneralImagePixels(request.mask!)!;
  const out: number[] = [];
  for (let i = 0; i < mask.length / 4; i++) if (mask[i * 4]) out.push(i);
  return out;
};

const savedDir = process.env.NEAR_MISS_REPLAY_DIR;
describe.each([
  ['synthetic', () => Promise.resolve(syntheticScene())],
  ...(savedDir ? [['saved live response', () => savedScene(savedDir)] as const] : []),
] as const)('near-miss replay on the real flow (%s)', (_name, load) => {
  it('locates the leftover, sends ONE second call on the original through the ledger, keeps it by the witness, never a third', async () => {
    const scene = await load();
    const { outcome, requests, heldAtSend, journal, imageEdit, firstReply, spend, secondDraftAsks } = await replay(scene);
    const attempts = attemptsOf(outcome);
    // The near-miss slot was the near-miss call's own: taken by it, and never offered to the second-draft port.
    expect(spend.state.turnNearMissHold).toBeNull();
    expect(secondDraftAsks.every(open => !open)).toBe(true);
    // ONE second call, then none: the ledger saw exactly two dispatches, each reserved before it was sent.
    expect(imageEdit, attempts).toHaveBeenCalledTimes(2);
    expect(nearMissAttempts(outcome).map(a => a.outcome), attempts).toEqual(['applied']);
    expect(heldAtSend, 'each call\'s own hold was reserved before it left').toEqual([REGIONAL, REGIONAL]);
    const [first, second] = requests;
    for (const request of [first!, second!]) {
      expect(request.cropOnly).toBe(true);
      expect(request.patchKind).toBe('remove');
      expect(request.maxCostMicros).toBe(REGIONAL);
      // Original as map: the service is sent the task photo itself, both times.
      expect(decodeGeneralImagePixels(request.source)).toEqual(scene.source.data);
    }
    // Residual located: the second mask is only the leftover (finding boxes grown 8 px, inside the first call's mask).
    const firstMask = new Set(maskPixels(first!)), secondMask = maskPixels(second!);
    expect(secondMask.length).toBeGreaterThanOrEqual(64);
    expect(secondMask.length).toBeLessThan(0.2 * firstMask.size);
    for (const i of secondMask) {
      const x = i % scene.size.width, y = Math.floor(i / scene.size.width);
      expect(firstMask.has(i)).toBe(true);
      expect(inRect({ x: scene.residual.x - 9, y: scene.residual.y - 9, width: scene.residual.width + 18, height: scene.residual.height + 18 }, x, y)).toBe(true);
    }
    // Witness choice applied, and the reply written only inside the residual: result as base everywhere else.
    expect(journal.find(line => line.startsWith('Near-miss witness:')), journal.join('\n')).toMatch(/^Near-miss witness: cleaner/);
    if (savedDir) {
      console.log(`[near-miss replay] ${_name}: calls=${requests.length} holds=${heldAtSend.join(',')} first mask=${firstMask.size}px `
        + `second mask=${secondMask.length}px; ${journal.filter(line => line.startsWith('Near-miss')).join(' | ')}`);
    }
    expect('verdict' in outcome && outcome.verdict?.state, attempts).toBe('clean');
    const raster = 'execution' in outcome ? outcome.execution!.raster : null;
    const second2 = new Set(secondMask);
    let outsideMoved = 0, leftoverCleared = 0;
    for (let i = 0; i < scene.part.length; i++) {
      if (!firstMask.has(i)) continue;
      const at = i * 4;
      const same = (a: Uint8Array) => a[at] === raster!.data[at] && a[at + 1] === raster!.data[at + 1] && a[at + 2] === raster!.data[at + 2];
      if (!second2.has(i) && !same(firstReply.data) && same(scene.paidClean.data) === false) outsideMoved++;
      if (second2.has(i) && scene.part[i] && inRect(scene.residual, i % scene.size.width, Math.floor(i / scene.size.width)) && same(scene.paidClean.data)) leftoverCleared++;
    }
    expect(outsideMoved, 'pixels outside the residual moved away from the first paid composite').toBe(0);
    expect(leftoverCleared).toBeGreaterThan(0);
  }, 120_000);

  it('a second reply that is not cleaner is dropped by the witness, and no third call is asked', async () => {
    const scene = await load();
    const { outcome, imageEdit } = await replay(scene, { second: 'same' });
    const attempts = attemptsOf(outcome);
    expect(imageEdit, attempts).toHaveBeenCalledTimes(2);
    expect(nearMissAttempts(outcome).map(a => a.outcome), attempts).toEqual(['superseded']);
  }, 120_000);

  it('an allowance that covers only one regional hold plans no near-miss slot: one call, the first result stands', async () => {
    const scene = await load();
    const { outcome, imageEdit, spend } = await replay(scene, { allowance: REGIONAL + 50_000 });
    expect(imageEdit, attemptsOf(outcome)).toHaveBeenCalledTimes(1);
    expect(spend.state.turnFreeExtraHolds).toEqual([]);
    expect(spend.state.turnNearMissHold).toBeNull();
    expect(nearMissAttempts(outcome)).toEqual([]);
  }, 120_000);
});
});

describe('layerProgramFlow.cleanDraft', () => {
  // Live t1-cornerlogo (2026-12-10, 2 of 2 runs): a corner logo on a plain backdrop was removed cleanly on the first draft
  // (every witness score 0), the critic failed it anyway ("the logo is still in the lower-right"), and the flow then ran
  // donor and LaMa retries, a repair turn, a paid call and a second review, all superseded: the first draft was delivered
  // 41 s later. A first draft the witness measures featureless is delivered at once, the finding recorded as advice.

  const removal: Extract<Layer, { kind: 'patch' }> = { id: 's1', kind: 'patch', where: { part: 's1' }, detail: 'none', source: { inpaint: 'donor' } };
  const plan = { kind: 'layer-program-plan' as const, reframe: null, post: [], pre: [removal],
    queries: [{ id: 's1', query: { kind: 'find' as const, noun: 'corner logo', count: 'one' as const } }],
    intent: [{ id: 'i-s1', layerId: 's1', say: 'Remove the corner logo.' }], summary: 'Remove the logo.' };

  /** Inside the mark's matte (x 20..75, y 22..65 of 96 px). */
  const INSIDE: NormRect = { left: 3000, top: 3000, right: 7000, bottom: 6000 };
  const OUTSIDE: NormRect = { left: 8500, top: 8500, right: 9800, bottom: 9800 };
  const stillThere = (box: NormRect | null, primitive: Doubt['primitive'] = 'edit-effect'): Doubt => ({
    findingId: 'f1', layerId: 's1', primitive, about: 'what', box, from: 'review', gating: true, repairable: true,
    severity: 'critical', note: 'The logo is still in the lower-right of the draft, so the removal was skipped.' });

  type Surface = 'flat' | 'textured';

  /**
   * Logo pixels outside the grounded matte (the witness measures only the matte): left on every draft. A finding box that
   * spans them reaches past what the witness read, so the measurement cannot contradict it.
   */
  const LEFTOVER = [rect(1, 30, 6, 20), rect(89, 30, 6, 20)];
  /** A box across the whole width whose centre lies inside the matte, covering both leftovers. */
  const ACROSS: NormRect = { left: 0, top: 3000, right: 10000, bottom: 5300 };

  function setup(surface: Surface, finding: Doubt | null, options: { leftover?: boolean } = {}) {
    const f = createFixture('single');
    const mask = rect(20, 22, 56, 44);
    f.masks.s1 = mask;
    const width = size.width;
    const surround = (i: number) => surface === 'flat' ? 236 : 130 + ((i * 7) % 13) - 6;
    for (let i = 0; i < mask.length; i++) {
      const tone = surround(i);
      const left = options.leftover && LEFTOVER.some(part => part[i]);
      f.source.data.set(mask[i] || left ? [200, 30, 40, 255] : [tone, tone, tone, 255], i * 4);
    }
    const calls = { paid: [] as Source[], reviews: 0, repairTurns: 0, trace: [] as RegionalRepairTraceEvent[], ran: [] as string[],
      journal: [] as string[], ranksAfterReview: 0 };
    const input: LayerProgramFlowInput = {
      ...f.flowInput,
      goal: 'Remove the corner logo.',
      scene: { ...f.flowInput.scene, markRemoval: true, parts: [
        { id: 's1', kind: 'object', label: 'logo', reliable: true, box: { left: 2000, top: 2200, right: 8000, bottom: 7000 } }] },
      competitionConfig: { enabledKinds: { removal: true } },
      groundQuery: query => ({ kind: 'resolved', id: query.id, reliable: true, box: { left: 0, top: 0, right: 10000, bottom: 10000 } }),
      hasImageServiceCapacity: () => true,
      hasPaidComparisonCapacity: () => true,
      onRegionalRepairTrace: event => { calls.trace.push(event); },
      onJournal: (_stage, text) => { calls.journal.push(text); },
      propose: async context => {
        if (context.mode === 'plan') return plan;
        calls.repairTurns++;
        return { kind: 'layer-program-cannot-meet', layerId: 's1', reason: 'Retain the local result.', deliverBestDraft: true, summary: 'Retain result.' };
      },
      rankLayerCandidates: async (...args) => {
        if (calls.reviews > 0) calls.ranksAfterReview++;
        return f.flowInput.rankLayerCandidates!(...args);
      },
      review: async () => {
        calls.reviews++;
        return finding && calls.reviews === 1 ? { state: 'partial', doubts: [finding] } : { state: 'clean', doubts: [] };
      },
      runSource: (operation, crop) => {
        const kind = 'generative' in operation ? 'paid' : 'inpaint' in operation ? operation.inpaint : 'op' in operation ? operation.op : 'other';
        calls.ran.push(kind);
        if (kind === 'paid') calls.paid.push(operation);
        else if (kind !== 'donor' && kind !== 'lama') throw new SourceUnavailableError('remove-mark', 'Not offered in this test.');
        const data = crop.data.slice();
        for (let y = 0; y < crop.height; y++) for (let x = 0; x < crop.width; x++) {
          const at = (y + crop.roi.y) * width + x + crop.roi.x;
          if (!mask[at]) continue;
          const tone = surround(at);
          data.set([tone, tone, tone, 255], (y * crop.width + x) * 4);
        }
        return { ...crop, data };
      },
    };
    return { input, calls };
  }

  const advisory = (trace: readonly RegionalRepairTraceEvent[]) => trace.filter(event => event.reason === MEASURED_FLAT_ADVISORY_NOTE);
  const sourcesAfterFirstReview = (calls: ReturnType<typeof setup>['calls'], ranBeforeReview: number) => calls.ran.slice(ranBeforeReview);

  it('delivers a featureless first draft Ready with the critic finding as receipt advice: no retry, repair turn, paid call or second review', async () => {
    const { input, calls } = setup('flat', stillThere(INSIDE));
    let ranAtReview = -1;
    const review = input.review;
    const outcome = await runLayerProgramFlow({ ...input, review: async (...args) => {
      if (ranAtReview < 0) ranAtReview = calls.ran.length;
      return review(...args);
    } });
    expect(advisory(calls.trace), 'the clean-first-draft rule ran').toHaveLength(1);
    expect(advisory(calls.trace)[0]).toMatchObject({ route: 'review-finding', layerId: 's1', admitted: false, stage: 'finding', witness: 'clean',
      reads: [expect.objectContaining({ draft: 'local', scores: expect.objectContaining({ retainedContour: 0, interiorHighPassStd: 0 }) })] });
    expect(calls.journal).toContain(MEASURED_FLAT_ADVISORY_NOTE);
    expect(calls.reviews).toBe(1);
    expect(calls.repairTurns).toBe(0);
    expect(calls.paid).toHaveLength(0);
    expect(sourcesAfterFirstReview(calls, ranAtReview)).toEqual([]);
    expect(outcome.status).toBe('completed');
    if (outcome.status !== 'completed') return;
    // The measured-false finding is advice in the receipt, not a doubt on the delivered draft: Ready, as main's second
    // review ended on t1.
    expect(outcome.verdict).toMatchObject({ state: 'clean', doubts: [] });
    expect(outcome.externalPhase).toBe('ready');
  });

  it('delivers the same bytes as a run whose critic accepts the first draft', async () => {
    const advised = setup('flat', stillThere(INSIDE));
    const accepted = setup('flat', null);
    const a = await runLayerProgramFlow(advised.input);
    const b = await runLayerProgramFlow(accepted.input);
    expect(a.status).toBe('completed');
    expect(b.status).toBe('completed');
    if (a.status !== 'completed' || b.status !== 'completed') return;
    expect(Buffer.from(a.execution.raster.data).equals(Buffer.from(b.execution.raster.data))).toBe(true);
    expect([a.externalPhase, a.exitCode]).toEqual([b.externalPhase, b.exitCode]);
    expect(advisory(accepted.calls.trace), 'an accepted draft never reaches the rule').toHaveLength(0);
  });

  it.each([
    ['a textured removal the witness calls clean', 'textured', stillThere(INSIDE), true],
    ['a finding outside the witnessed matte', 'flat', stillThere(OUTSIDE), true],
    ['a finding without a box', 'flat', stillThere(null), true],
    // Main ends this one without a ladder rung (a protected-detail finding is not the removal's to repair); the rule
    // still leaves it alone.
    ['a protected-detail finding', 'flat', stillThere(INSIDE, 'protected-detail'), false],
  ] as const)('%s keeps main\'s path', async (_label, surface, finding, ladder) => {
    const { input, calls } = setup(surface, finding);
    await runLayerProgramFlow(input);
    expect(advisory(calls.trace)).toHaveLength(0);
    if (ladder) expect(calls.repairTurns + calls.paid.length + calls.reviews - 1, 'main\'s ladder ran after the first review').toBeGreaterThan(0);
  });

  // A look verdict with an open (repairable) finding still starts main's ladder, so the rule applies; a look verdict with
  // no open finding is delivered as it is on main (layerProgramFlow.test.ts 'keeps uncalibrated non-generative review
  // findings advisory (look)' pins that case, and the rule does not reach it).
  it('a look verdict whose open finding would start the ladder takes the rule', async () => {
    const { input, calls } = setup('flat', { ...stillThere(INSIDE), gating: false });
    const review = input.review;
    const outcome = await runLayerProgramFlow({ ...input, review: async (...args) => {
      const verdict = await review(...args);
      return verdict.state === 'partial' ? { ...verdict, state: 'look' } : verdict;
    } });
    expect(advisory(calls.trace)).toHaveLength(1);
    expect([calls.reviews, calls.repairTurns, calls.paid.length]).toEqual([1, 0, 0]);
    expect(outcome.status === 'completed' && outcome.externalPhase).toBe('ready');
  });

  // The live t1 replay shape: the critic's finding comes back uncalibrated (not gating) but the review failed the draft,
  // so main's verdict is partial and the ladder runs.
  it('a failed review whose finding is not gating still takes the rule on a featureless draft', async () => {
    const { input, calls } = setup('flat', { ...stillThere(INSIDE), gating: false });
    const outcome = await runLayerProgramFlow(input);
    expect(advisory(calls.trace)).toHaveLength(1);
    expect([calls.reviews, calls.repairTurns, calls.paid.length]).toEqual([1, 0, 0]);
    expect(outcome.status === 'completed' && outcome.externalPhase).toBe('ready');
  });

  // Review round 1 (opus, high): the rule checked only that the finding box was centred in the matte. The witness measures
  // the matte alone, so a correct "logo still there" finding about remnants outside it was dropped and the draft with the
  // remnants delivered Ready (exit 0). A finding box that reaches past the witnessed matte keeps main's path.
  it('a finding box reaching past the witnessed matte keeps main\'s path: remnants outside the matte are not delivered Ready', async () => {
    const { input, calls } = setup('flat', stillThere(ACROSS), { leftover: true });
    const outcome = await runLayerProgramFlow(input);
    expect(advisory(calls.trace), 'the measurement does not cover the finding').toHaveLength(0);
    expect(calls.repairTurns + calls.paid.length + calls.reviews - 1, 'main\'s ladder ran after the first review').toBeGreaterThan(0);
    expect(outcome.status === 'completed' && outcome.externalPhase).not.toBe('ready');
  });

  // Review round 1 (opus, low): the still-present re-ask is skipped only when the clean-first-draft rule will deliver the
  // draft at the decision point. Where the rule does not fire, the re-ask runs as on main.
  it.each([
    ['the rule fires: no re-ask', stillThere(INSIDE), false, 1, 0],
    ['the rule does not fire: the re-ask runs', stillThere(ACROSS), true, 0, 1],
  ] as const)('still-present re-ask follows the decision-point rule (%s)', async (_label, finding, leftover, advised, reasked) => {
    const { input, calls } = setup('flat', finding, { leftover });
    await runLayerProgramFlow(input);
    expect(advisory(calls.trace)).toHaveLength(advised);
    expect(calls.ranksAfterReview > 0 ? 1 : 0, 'ranker calls after the first review (the re-ask)').toBe(reasked);
  });
});

describe('paidKeepObjectHoles.flow', () => {
  // Live check 16 (mug): "keep the mug, spoon and plate exactly as they are". The plate's mask has holes where crumbs lie
  // on it; the paid regional call's halo reached into them and painted grey plate over the crumbs. Live-shaped path: a
  // SAM-found removal layer with a protect expression, a flat local draft the witness flags, and the pass-1 regional call.

  const removal: Extract<Layer, { kind: 'patch' }> = { id: 's1', kind: 'patch', where: { part: 's1' }, protect: { part: 'plate' },
    detail: 'none', source: { inpaint: 'lama' } };
  const plan = { kind: 'layer-program-plan' as const, reframe: null, post: [], pre: [removal],
    queries: [{ id: 's1', query: { kind: 'find' as const, noun: 'crumbs', count: 'all' as const } },
      { id: 'plate', query: { kind: 'find' as const, noun: 'white plate', count: 'one' as const } }],
    intent: [{ id: 'i-s1', layerId: 's1', say: 'Remove the crumbs, keep the plate.' }], summary: 'Remove the crumbs.' };

  // The plate sits 3 px below the target; a 3x3 crumb lies on it, so the plate's mask has a hole there.
  const HOLE = { x: 44, y: 46, w: 3, h: 3 };
  const plate = rect(30, 43, 34, 14);
  for (let y = HOLE.y; y < HOLE.y + HOLE.h; y++) plate.fill(0, y * size.width + HOLE.x, y * size.width + HOLE.x + HOLE.w);
  const inHole = (x: number, y: number) => x >= HOLE.x && x < HOLE.x + HOLE.w && y >= HOLE.y && y < HOLE.y + HOLE.h;

  function setup() {
    const f = createFixture('single');
    const mask = f.masks.s1!;
    const surround = (i: number) => 120 + (i * 7) % 31;
    for (let i = 0; i < mask.length; i++) {
      if (mask[i]) continue;
      const x = i % size.width, y = Math.floor(i / size.width);
      if (inHole(x, y)) f.source.data.set([200, 170, 120, 255], i * 4);
      else if (plate[i]) f.source.data.set([235, 232, 228, 255], i * 4);
      else { const tone = surround(i); f.source.data.set([tone, tone + 3, tone - 5, 255], i * 4); }
    }
    const original = f.source.data.slice();
    const calls = { paid: [] as Source[], trace: [] as RegionalRepairTraceEvent[] };
    const input: LayerProgramFlowInput = {
      ...f.flowInput,
      goal: 'Remove the crumbs, keep the plate exactly as it is.',
      atlas: { ...f.flowInput.atlas, getMarkCore: () => null,
        getMask: (ref, grid, roi) => 'part' in ref && ref.part === 'plate' ? plate : f.flowInput.atlas.getMask(ref, grid, roi) },
      groundQuery: query => ({ kind: 'resolved', id: query.id, reliable: true, ...(query.id === 's1' ? { unconfirmed: true as const } : {}),
        box: { left: 0, top: 0, right: 10000, bottom: 10000 } }),
      scene: { ...f.flowInput.scene, markRemoval: undefined, parts: [
        { id: 's1', kind: 'object', label: 'crumbs', reliable: true, box: { left: 3300, top: 3100, right: 6700, bottom: 4200 } },
      ] },
      hasImageServiceCapacity: () => true,
      hasPaidComparisonCapacity: () => true,
      onRegionalRepairTrace: event => { calls.trace.push(event); },
      propose: async context => context.mode === 'plan' ? plan
        : { kind: 'layer-program-cannot-meet', layerId: 's1', reason: 'Retain the local result.', deliverBestDraft: true, summary: 'Retain result.' },
      review: async () => ({ state: calls.paid.length ? 'clean' : 'partial', doubts: [] }),
      runSource: (operation, crop) => {
        const data = crop.data.slice();
        const paid = 'generative' in operation;
        if (paid) calls.paid.push(operation);
        for (let y = 0; y < crop.height; y++) for (let x = 0; x < crop.width; x++) {
          const at = (y + crop.roi.y) * size.width + x + crop.roi.x;
          // The provider (adversarially) repaints its whole crop as a grey surface; the local draft leaves a flat stain.
          if (paid) data.set([150, 150, 150, 255], (y * crop.width + x) * 4);
          else if (mask[at]) data.set([92, 70, 50, 255], (y * crop.width + x) * 4);
        }
        return { ...crop, data };
      },
    };
    return { input, calls, original };
  }

  it('live-shaped: the paid regional zone never reaches into a hole of a kept object, and the crumb on the plate survives', async () => {
    const { input, calls, original } = setup();
    const outcome = await runLayerProgramFlow(input);
    // Reachability: the witness route admitted the regional call, so buildRemovalZone ran on this layer.
    expect(calls.trace).toContainEqual(expect.objectContaining({ route: 'witness', admitted: true, layerId: 's1' }));
    expect(calls.paid).toHaveLength(1);
    const zone = paidRemovalZone(calls.paid[0]!);
    expect(zone, 'the paid call carries a removal zone').toBeDefined();
    let zoneInHole = 0, protectInHole = 0, zoneNearHole = 0;
    for (let y = 0; y < zone!.roi.height; y++) for (let x = 0; x < zone!.roi.width; x++) {
      const fx = zone!.roi.x + x, fy = zone!.roi.y + y, j = y * zone!.roi.width + x;
      if (inHole(fx, fy)) { if (zone!.zone[j]) zoneInHole++; if (zone!.protect[j]) protectInHole++; }
      else if (fy >= 40 && fy < 43 && zone!.zone[j]) zoneNearHole++;
    }
    expect(zoneNearHole, 'the halo still covers the table between target and plate').toBeGreaterThan(0);
    expect(zoneInHole, 'no paid write inside the kept plate').toBe(0);
    expect(protectInHole, 'the soft zone keeps the hole').toBe(HOLE.w * HOLE.h);
    // The seam: the delivered pixels in the hole are the source's crumb, untouched.
    expect(outcome.status === 'completed' || outcome.status === 'cannot-meet').toBe(true);
    const raster = 'execution' in outcome ? outcome.execution?.raster : null;
    expect(raster).toBeTruthy();
    let changed = 0;
    for (let y = HOLE.y; y < HOLE.y + HOLE.h; y++) for (let x = HOLE.x; x < HOLE.x + HOLE.w; x++) {
      const i = (y * size.width + x) * 4;
      if (raster!.data[i] !== original[i] || raster!.data[i + 1] !== original[i + 1] || raster!.data[i + 2] !== original[i + 2]) changed++;
    }
    expect(changed, 'pixels changed on the kept plate').toBe(0);
  });
});

describe('removalRepairUnboxed.flow', () => {
// A removal whose review finding carries no box. The scoped host fallback has no region to scope to; it must not
// count as a failed source for the layer nor close the planner's repair turn.

type Rgb = readonly [number, number, number];
const grey: Rgb = [160, 160, 160];
const red: Rgb = [220, 30, 30];
const rect = (x: number, y: number, width: number, height: number): PixelRect => ({ x, y, width, height });
const markBox = rect(30, 40, 20, 20);
const contains = (box: PixelRect, x: number, y: number) =>
  x >= box.x && x < box.x + box.width && y >= box.y && y < box.y + box.height;

function photo(size: Pick<Raster, 'width' | 'height'>): Raster {
  const { width, height } = size;
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const wx = Math.floor((x + 0.5) * 100 / width), wy = Math.floor((y + 0.5) * 100 / height);
      data.set(contains(markBox, wx, wy) ? red : grey, (y * width + x) * 4);
      data[(y * width + x) * 4 + 3] = 255;
    }
  }
  return { ...size, data };
}

async function runRemoval(box: PixelRect | null) {
  const size = { width: 100, height: 100 };
  const nativeSize = size;
  const working = photo(size);
  const native = photo(nativeSize);
  const scene = buildTier0SceneModel({
    pixels: encodeGeneralImagePixels(size.width, size.height, working.data)!,
    nativeSize, documentRevision: 'unboxed-repair',
  })!;
  const template = scene.getPart('backdrop') ?? scene.listParts()[0]!;
  const alpha = Uint8Array.from({ length: 10_000 }, (_, i) => contains(markBox, i % 100, Math.floor(i / 100)) ? 255 : 0);
  const { unreliable: _unreliable, ...reliable } = template;
  scene.registerPart({
    ...reliable, name: 'mark', kind: 'mark', label: 'mark', tier: 1, provenance: 'derived', markCore: alpha,
    bounds: { working: markBox, native: markBox, normalized: pixelBoxToNormalizedBox(markBox, size) },
    coverage: markBox.width * markBox.height / 10_000,
    mask: createScenePartMaskHandle({ workingAlpha: alpha, working: size, native: nativeSize }),
  });
  const layerId = 'remove';
  const program: LayerProgram = {
    programId: 'unboxed-repair', sourceSha256: 'a'.repeat(64), steerEpoch: 0,
    pre: [{ id: layerId, kind: 'patch', where: { part: 'mark' }, detail: 'none', source: { op: 'remove-mark', params: {} } }],
    post: [], reframe: null, queries: [], attempts: [],
    intent: [{ id: 'goal', layerId, say: 'Remove the printed mark.' }],
  };
  const doubt: Doubt = { layerId, primitive: 'seam', about: 'what', from: 'review', gating: true,
    box: box ? pixelBoxToNormalizedBox(box, size) : null, note: 'A seam remains where the mark was.' };
  const sources: string[] = [];
  const repairTurns: string[] = [];
  let reviews = 0;
  let latest = program;
  const result = await runLayerProgramFlow({
    programId: program.programId, sourceSha256: program.sourceSha256, workingSource: working, existingProgram: program,
    scene: { native: nativeSize, working: size, backdrop: 'plain', subject: null, tilt: null, corners: [],
      logoReference: false, upscale: false, inpaintDonorAvailable: true, markRemoval: true, parts: [] },
    atlas: scene.toPartAtlas(native), pace: 'until-complete', sharePreviews: true, imageServicesAllowed: false, steerEpoch: 0,
    isSteerEpochCurrent: () => true, signal: new AbortController().signal,
    runSource: (source, crop) => {
      sources.push(JSON.stringify(source));
      // The first removal leaves a one-level seam; the donor fill matches the surround.
      const fill: Rgb = 'op' in source ? [158, 158, 158] : grey;
      const data = crop.data.slice();
      for (let i = 0; i < data.length; i += 4) data.set(fill, i);
      return { ...crop, data };
    },
    groundQuery: createSceneModelQueryResolver(scene),
    propose: async ctx => {
      if (ctx.mode === 'repair') repairTurns.push(ctx.repair?.targetLayerId ?? '');
      return null;
    },
    competitionConfig: { enabledKinds: { removal: false } },
    onProgram: current => { latest = current; },
    review: async () => {
      reviews++;
      return { state: 'look', doubts: [doubt] };
    },
  });
  const attempts = latest.attempts.map(attempt => `${attempt.rung} ${attempt.sourceKind} ${attempt.outcome}`);
  return { result, sources, repairTurns, reviews, attempts, program: latest };
}

describe('removal repair on an unboxed finding', () => {
  it('runs the reviewed host retry and the planner repair turn instead of closing the layer', async () => {
    const run = await runRemoval(null);
    // The donor retry ran on the whole layer and was re-executed and reviewed like any host step.
    expect(run.sources).toContain(JSON.stringify({ inpaint: 'donor' }));
    expect(run.attempts[0]).toBe('host:retry-source:inpaint:donor source:inpaint:donor applied');
    // The donor source was never recorded as a refused or superseded rung for the layer.
    expect(run.attempts.filter(line => line.includes('inpaint:donor') && /(refused|superseded)$/.test(line))).toEqual([]);
    expect(run.program.attempts.filter(attempt => attempt.outcome === 'refused' || attempt.outcome === 'superseded')
      .map(attempt => attempt.sourceKind)).not.toContain('source:inpaint:donor');
    // The planner's repair turn was not closed by the unboxed finding.
    expect(run.repairTurns).toEqual(['remove']);
    // The task still ends unmet here (the review never clears and the stub planner declines), but only after the
    // planner's turn, and not with the closed-layer reason main gave.
    expect(run.attempts.indexOf('model:repair-layer model:repair-layer refused'))
      .toBeLessThan(run.attempts.indexOf('cannot-meet cannot-meet cannot-meet'));
    expect(run.program.attempts.at(-1)?.reason).not.toBe(COPY.unresolvedRemovalDefect);
  });

  it('keeps a boxed finding on the scoped fallback path', async () => {
    const run = await runRemoval(rect(28, 38, 24, 24));
    expect({ attempts: run.attempts, sources: run.sources, repairTurns: run.repairTurns, reviews: run.reviews,
      status: run.result.status }).toMatchInlineSnapshot(`
        {
          "attempts": [
            "host:retry-source:inpaint:donor source:inpaint:donor superseded",
            "cannot-meet cannot-meet cannot-meet",
          ],
          "repairTurns": [],
          "reviews": 1,
          "sources": [
            "{"op":"remove-mark","params":{}}",
          ],
          "status": "cannot-meet",
        }
      `);
  });
});
});
