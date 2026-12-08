// tl8-briefscope: a repair turn's failure brief holds only failures on the layers it repairs, drops paid gates the
// turn cannot use, and stays off when nothing maps to a code (review entries alone restate `repair.doubt`).
import { describe, expect, it } from 'vitest';
import { FAILURE_BRIEF_AVOID } from '@/lib/automation/generalImage/failureBrief';
import type { GeneralImageLayerProgramContext, LayerProgramWireScene } from '@/lib/automation/generalImage/layerProgramContract';
import type { PartQueryResolver } from '@/lib/automation/generalImage/layerProgramGrounding';
import type { Attempt, Doubt, Layer, LayerProgram, PartAtlas, Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import { runSource } from '@/lib/automation/generalImage/sources';
import { DONOR_NO_VERIFIED_PATCH } from '@/lib/automation/generalImage/sources/workerRefusalReasons';
import type { RegionalRepairTraceEvent } from '@/lib/automation/generalImage/types';
import { runLayerProgramFlow, type LayerProgramFlowInput } from './layerProgramFlow';
import { createFixture, size } from './layerProgramFlow.unionPaid.fixture';

const repairTurns = (contexts: readonly GeneralImageLayerProgramContext[]) => contexts.filter(context => context.mode === 'repair');
const hasBrief = (context: GeneralImageLayerProgramContext | undefined) => Boolean(context?.repair && 'failureBrief' in context.repair);

describe('free-only removal repair turn', () => {
  // A SAM-found removal target whose flat local draft the pass-1 witness flags (layerProgramFlow.witnessPass1.test.ts),
  // with image services off: the witness dispatch is refused at the consent gate before the first repair turn. No donor
  // in this session, so the host has no source swap to try and the first repair turn has no failed attempt.
  const removal: Extract<Layer, { kind: 'patch' }> = { id: 's1', kind: 'patch', where: { part: 's1' }, detail: 'none', source: { inpaint: 'lama' } };
  const finding: Doubt = { findingId: 'f1', layerId: 's1', primitive: 'surface', about: 'what', box: null, from: 'review', gating: true,
    repairable: true, note: 'The cable remains visible as a ghost.' };
  const plan = { kind: 'layer-program-plan' as const, reframe: null, post: [], pre: [removal],
    queries: [{ id: 's1', query: { kind: 'find' as const, noun: 'white charging cable', count: 'one' as const } }],
    intent: [{ id: 'i-s1', layerId: 's1', say: 'Remove the cable.' }], summary: 'Remove the cable.' };

  it('sends no brief when the only refusal is a paid gate the turn does not offer', async () => {
    const f = createFixture('single');
    const mask = f.masks.s1!;
    const surround = (i: number) => 120 + (i * 7) % 31;
    for (let i = 0; i < mask.length; i++) if (!mask[i]) f.source.data.set([surround(i), surround(i) + 3, surround(i) - 5, 255], i * 4);
    const contexts: GeneralImageLayerProgramContext[] = [];
    const trace: RegionalRepairTraceEvent[] = [];
    const input: LayerProgramFlowInput = {
      ...f.flowInput,
      goal: 'Remove the white charging cable.',
      imageServicesAllowed: false,
      atlas: { ...f.flowInput.atlas, getMarkCore: () => null },
      groundQuery: query => ({ kind: 'resolved', id: query.id, reliable: true, unconfirmed: true as const, box: { left: 0, top: 0, right: 10000, bottom: 10000 } }),
      scene: { ...f.flowInput.scene, markRemoval: undefined, inpaintDonorAvailable: undefined, parts: [
        { id: 's1', kind: 'object', label: 'cable', reliable: true, box: { left: 3300, top: 3100, right: 6700, bottom: 4200 } },
      ] },
      onRegionalRepairTrace: event => { trace.push(event); },
      propose: async context => {
        contexts.push(context);
        if (context.mode === 'plan') return plan;
        return { kind: 'layer-program-cannot-meet', layerId: 's1', reason: 'Retain the local result.', deliverBestDraft: true, summary: 'Retain result.' };
      },
      review: async () => ({ state: 'partial', doubts: [finding] }),
      runSource: (operation, crop) => {
        const data = crop.data.slice();
        for (let y = 0; y < crop.height; y++) for (let x = 0; x < crop.width; x++) {
          if (mask[(y + crop.roi.y) * size.width + x + crop.roi.x]) data.set([92, 70, 50, 255], (y * crop.width + x) * 4);
        }
        return { ...crop, data };
      },
    };
    await runLayerProgramFlow(input);
    // The step under test ran: the pass-1 witness dispatch was refused at the consent gate, then a repair turn followed.
    expect(trace).toContainEqual(expect.objectContaining({ route: 'witness', layerId: 's1', admitted: false, gate: 'consent' }));
    const first = repairTurns(contexts)[0];
    expect(first?.repair?.targetLayerId).toBe('s1');
    expect(first?.refusedRungs).toContain('source:generative');
    expect(hasBrief(first)).toBe(false);
  });
});

describe('repair turn on one of two layers', () => {
  // Synthetic pixels only: a 64 x 64 grey photo, a tone layer on the product and a removal layer on a corner badge.
  const okGroundQuery: PartQueryResolver = entry => Object.freeze({
    kind: 'resolved' as const, id: entry.id, reliable: true, box: { left: 0, top: 0, right: 10_000, bottom: 10_000 },
  });
  function solid(width: number, height: number, v: number): Raster {
    const data = new Uint8Array(width * height * 4);
    for (let i = 0; i < data.length; i += 4) data.set([v, v, v, 255], i);
    return { width, height, data };
  }
  function box(x0: number, y0: number, x1: number, y1: number): Uint8Array {
    const mask = new Uint8Array(64 * 64);
    for (let y = y0; y < y1; y += 1) for (let x = x0; x < x1; x += 1) mask[y * 64 + x] = 255;
    return mask;
  }
  const picks: Record<number, Uint8Array> = { 1: box(8, 8, 32, 40), 2: box(46, 46, 60, 60) };
  const atlas: PartAtlas = {
    workingSize: { width: 64, height: 64 }, nativeSize: { width: 64, height: 64 },
    getMask: ref => 'pick' in ref ? picks[ref.pick] ?? null : null,
    isReliable: () => true, listPicks: () => [1, 2], listParts: () => [],
  };
  const scene: LayerProgramWireScene = {
    native: { width: 64, height: 64 }, working: { width: 64, height: 64 }, backdrop: 'plain',
    subject: { x: 8, y: 8, width: 32, height: 40 }, tilt: null, corners: ['bottom-right'], logoReference: false, upscale: false,
    inpaintDonorAvailable: true, inpaintLamaAvailable: true, generativeEditAvailable: true,
    parts: [
      { pick: 1, id: 'subject', kind: 'product', label: 'Product', box: { left: 1250, top: 1250, right: 6250, bottom: 7500 }, reliable: true },
      { pick: 2, id: 'badge', kind: 'mark', label: 'Corner badge', box: { left: 7187, top: 7187, right: 9375, bottom: 9375 }, reliable: true },
    ],
  };
  const tone: Layer = { id: 'tone', kind: 'adjust', where: { pick: 1 }, node: { type: 'exposure', params: { exposure: 0.2 }, opacity: 1 } };
  const badge: Layer = { id: 'badge', kind: 'patch', where: { pick: 2 }, source: { fill: [220, 220, 220] }, detail: 'none' };
  const donorRefused: Attempt = { attemptId: 'h1', layerId: 'badge', rung: 'source:inpaint:donor', sourceKind: 'source:inpaint:donor',
    outcome: 'refused', reason: DONOR_NO_VERIFIED_PATCH, costMicros: 0 };
  const toneFinding: Doubt = { findingId: 'f-tone', layerId: 'tone', primitive: 'surface', about: 'what', box: null, from: 'review',
    gating: true, repairable: true, note: 'The product looks washed out.' };
  const badgeFinding: Doubt = { findingId: 'f-badge', layerId: 'badge', primitive: 'edit-effect', about: 'where', box: null, from: 'review',
    gating: true, repairable: true, note: 'Part of the badge is still there.' };

  async function firstRepairTurn(doubt: Doubt) {
    const program: LayerProgram = {
      programId: 'brief-scope', sourceSha256: 'a'.repeat(64), steerEpoch: 0, queries: [], attempts: [donorRefused],
      intent: [{ id: 'i-tone', layerId: 'tone', say: 'Brighten.' }, { id: 'i-badge', layerId: 'badge', say: 'Remove the badge.' }],
      pre: [tone, badge], post: [], reframe: null,
    };
    const contexts: GeneralImageLayerProgramContext[] = [];
    await runLayerProgramFlow({
      programId: program.programId, sourceSha256: program.sourceSha256, existingProgram: program,
      workingSource: solid(64, 64, 120), scene, atlas, pace: 'until-complete', sharePreviews: true,
      imageServicesAllowed: false, steerEpoch: 0, isSteerEpochCurrent: () => true, signal: new AbortController().signal,
      groundQuery: okGroundQuery, runSource, review: async () => ({ state: 'partial', doubts: [doubt] }),
      propose: async context => {
        contexts.push(context);
        return { kind: 'layer-program-cannot-meet', layerId: doubt.layerId, reason: 'Nothing local fixes it.', deliverBestDraft: true, summary: 'Keep.' };
      },
    });
    const turn = repairTurns(contexts)[0];
    expect(turn?.repair?.targetLayerId).toBe(doubt.layerId);
    return turn;
  }

  it('sends the removal layer\'s refused donor only on the removal layer\'s turn', async () => {
    const toneTurn = await firstRepairTurn(toneFinding);
    expect(hasBrief(toneTurn)).toBe(false);
    const badgeTurn = await firstRepairTurn(badgeFinding);
    // The removal turn keeps its own failures: the refused donor and the host's fill retry that did not improve it.
    expect(badgeTurn?.repair?.failureBrief).toEqual([
      { source: 'review', code: 'matte-missed-target', count: 1, avoid: FAILURE_BRIEF_AVOID['matte-missed-target'] },
      { source: 'inpaint:donor', code: 'no-same-photo-donor', count: 1, avoid: FAILURE_BRIEF_AVOID['no-same-photo-donor'] },
      { source: 'fill', code: 'no-improvement', count: 1, avoid: FAILURE_BRIEF_AVOID['no-improvement'] },
    ]);
  });
});
