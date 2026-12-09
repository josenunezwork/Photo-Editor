// tl4-repairpacket: a grouped repair turn after failed attempts carries repair.failureBrief; the host keeps the history.
import { describe, expect, it, vi } from 'vitest';
import { FAILURE_BRIEF_AVOID } from '@/lib/automation/generalImage/failureBrief';
import { parseGeneralImageLayerProgramContext, type GeneralImageLayerProgramContext, type LayerProgramWireScene } from '@/lib/automation/generalImage/layerProgramContract';
import { GENERAL_IMAGE_LAYER_PROGRAM_COPY as COPY } from '@/lib/automation/generalImage/layerProgramCopy';
import type { PartQueryResolver } from '@/lib/automation/generalImage/layerProgramGrounding';
import type { Attempt, Doubt, LayerProgram, PartAtlas, Raster, ReviewDraftFn } from '@/lib/automation/generalImage/layerProgramTypes';
import { runSource } from '@/lib/automation/generalImage/sources';
import { DONOR_NO_VERIFIED_PATCH } from '@/lib/automation/generalImage/sources/workerRefusalReasons';
import { runLayerProgramFlow } from './layerProgramFlow';

// Synthetic pixels only: a 64 x 64 grey photo with two picked boxes.
const okGroundQuery: PartQueryResolver = entry => Object.freeze({
  kind: 'resolved' as const, id: entry.id, reliable: true, box: { left: 0, top: 0, right: 10_000, bottom: 10_000 },
});
function solid(width: number, height: number, v: number): Raster {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < data.length; i += 4) data.set([v, v, v, 255], i);
  return { width, height, data };
}
function box(width: number, height: number, x0: number, y0: number, x1: number, y1: number): Uint8Array {
  const mask = new Uint8Array(width * height);
  for (let y = y0; y < y1; y += 1) for (let x = x0; x < x1; x += 1) mask[y * width + x] = 255;
  return mask;
}
const picks: Record<number, Uint8Array> = { 1: box(64, 64, 8, 8, 32, 40), 2: box(64, 64, 46, 46, 60, 60) };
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

const base = { id: 'base', kind: 'patch', where: { pick: 1 }, source: { fill: [180, 180, 180] }, detail: 'none' } as const;
const edge = { ...base, id: 'edge', over: 'base', source: { fill: [185, 185, 185] } } as const;
const history: readonly Attempt[] = [
  { attemptId: 'h1', layerId: 'base', rung: 'source:inpaint:donor', sourceKind: 'source:inpaint:donor', outcome: 'refused', reason: DONOR_NO_VERIFIED_PATCH, costMicros: 0 },
  { attemptId: 'h2', layerId: 'base', rung: 'host:regional-repair', sourceKind: 'source:generative', outcome: 'superseded', reason: COPY.markRemovalRepairRegressed, costMicros: 0 },
];
const missed: Doubt = { layerId: 'base', primitive: 'edit-effect', about: 'where', box: { left: 1250, top: 1250, right: 5000, bottom: 6250 },
  from: 'review', gating: false, repairable: true, note: 'Part of the target is still there.' };
const smeared: Doubt = { ...missed, layerId: 'edge', primitive: 'surface', about: 'what', note: 'The fill looks blurred.' };

async function groupedTurn(attempts: readonly Attempt[]) {
  const program: LayerProgram = {
    programId: 'repair-packet', sourceSha256: 'a'.repeat(64), steerEpoch: 0, queries: [], attempts,
    intent: [{ id: 'finish', layerId: 'base', say: 'Remove the target.' }], pre: [base, edge], post: [], reframe: null,
  };
  const review = vi.fn<ReviewDraftFn>(async () => ({ state: 'look', doubts: [missed, smeared] }));
  const contexts: GeneralImageLayerProgramContext[] = [];
  const outcome = await runLayerProgramFlow({
    programId: program.programId, sourceSha256: program.sourceSha256, existingProgram: program,
    workingSource: solid(64, 64, 220), scene, atlas, pace: 'until-complete', sharePreviews: true,
    imageServicesAllowed: false, steerEpoch: 0, isSteerEpochCurrent: () => true, signal: new AbortController().signal,
    groundQuery: okGroundQuery, runSource, review,
    propose: async context => {
      contexts.push(context);
      return { kind: 'layer-program-repair-findings', summary: 'Nothing local can fix these.',
        decisions: (context.repair?.openFindings ?? []).map(finding => ({ findingId: finding.findingId, decision: 'cannot', reason: 'No local source has it.' })) };
    },
  });
  return { outcome, contexts };
}

describe('repair packet failure brief', () => {
  it('gives a grouped repair after a failed donor and a superseded paid draft separate entries, host history intact', async () => {
    const { outcome, contexts } = await groupedTurn(history);
    const grouped = contexts.find(context => context.repair?.openFindings);
    expect(grouped?.repair?.openFindings?.map(finding => finding.doubt.primitive)).toEqual(['edit-effect', 'surface']);
    // Four distinct (source, code) groups (the surface finding is `surface-off`) reduce to the three highest-priority
    // entries, each with count 1: nothing is merged into one cause.
    expect(grouped?.repair?.failureBrief).toEqual([
      { source: 'generative', code: 'paid-cap-reached', count: 1, avoid: FAILURE_BRIEF_AVOID['paid-cap-reached'] },
      { source: 'review', code: 'matte-missed-target', count: 1, avoid: FAILURE_BRIEF_AVOID['matte-missed-target'] },
      { source: 'inpaint:donor', code: 'no-same-photo-donor', count: 1, avoid: FAILURE_BRIEF_AVOID['no-same-photo-donor'] },
    ]);
    // The context survives the wire parse, and the host program keeps every attempt it had.
    expect(parseGeneralImageLayerProgramContext(JSON.parse(JSON.stringify(grouped)))?.repair?.failureBrief).toEqual(grouped?.repair?.failureBrief);
    expect(grouped?.currentProgram?.attempts.slice(0, 2)).toEqual(history);
    expect(outcome.program?.attempts.slice(0, 2)).toEqual(history);
  });

  it('sends no brief on a first repair turn with no failed attempt', async () => {
    const { contexts } = await groupedTurn([]);
    expect(contexts.length).toBeGreaterThan(0);
    expect(contexts[0]!.repair?.openFindings).toBeDefined();
    expect(contexts[0]!.repair && 'failureBrief' in contexts[0]!.repair).toBe(false);
  });
});
