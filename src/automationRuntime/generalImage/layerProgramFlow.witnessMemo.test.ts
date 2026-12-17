// One flow run measures the removal witness once per draft and footprint: a repeat read of the same draft raster on the
// same matte, core and advisory flag returns the earlier read. Verdict, trace, comparison winner, model calls and output
// bytes stay main's. Synthetic pixels only.
import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Layer, Raster, ResolvedMatte, Source } from '@/lib/automation/generalImage/layerProgramTypes';
import * as paidPatchCompetition from '@/lib/automation/generalImage/sources/paidPatchCompetition';
import * as removalFloorTrigger from '@/lib/automation/generalImage/sources/removalFloorTrigger';
import { SourceUnavailableError } from '@/lib/automation/generalImage/sources/types';
import type { RegionalRepairTraceEvent } from '@/lib/automation/generalImage/types';
import { buildRemovalZone } from '@/lib/automation/generalImage/paidMarkFootprint';
import { PAID_REMOVAL_RELIGHT_PER_1024_PX, removalWitnessMemoForTest, runLayerProgramFlow, type LayerProgramFlowInput } from './layerProgramFlow';
import { createFixture, rect, size } from './layerProgramFlow.unionPaid.fixture';

afterEach(() => { vi.restoreAllMocks(); });

const PRINT = Boolean(process.env.WITNESS_MEMO_PRINT);
const sha = (value: unknown) => createHash('sha256').update(typeof value === 'string' ? value : JSON.stringify(value)).digest('hex').slice(0, 16);

/** The flow function that asked for a read, named by the first frame that is not read plumbing. */
const PLUMBING = new Set(['measure', 'Object.measure', 'removalDraftRead', 'removalDraftDefects', 'removalDraftDefectsUnder',
  'removalDraftWitness', 'needsPaid']);
function siteOf(stack: string): string {
  for (const line of stack.split('\n').slice(2)) {
    const match = /at (?:async )?([\w.<>]+) \(.*\/(layerProgramFlow|paidPatchCompetition)\.ts:/u.exec(line);
    if (!match) continue;
    const name = match[1]!;
    if (match[2] === 'paidPatchCompetition') return 'paidPatchWins';
    if (!PLUMBING.has(name)) return name;
  }
  return 'other';
}

interface Spy {
  readonly sites: Record<string, number>;
  readonly measured: { draft: Raster; matte: ResolvedMatte; core: Uint8Array | undefined; advisory: boolean }[];
  readonly showdowns: paidPatchCompetition.PaidPatchShowdown[];
  readonly winners: string[];
}
function spyWitness(): Spy {
  const spy: Spy = { sites: {}, measured: [], showdowns: [], winners: [] };
  const measure = removalFloorTrigger.measureRemovalDraftDefects;
  vi.spyOn(removalFloorTrigger, 'measureRemovalDraftDefects').mockImplementation((args, options) => {
    const site = siteOf(new Error().stack ?? '');
    spy.sites[site] = (spy.sites[site] ?? 0) + 1;
    spy.measured.push({ draft: args.draft, matte: args.matte, core: args.core, advisory: options?.advisory === true });
    return measure(args, options);
  });
  const wins = paidPatchCompetition.paidPatchWins;
  vi.spyOn(paidPatchCompetition, 'paidPatchWins').mockImplementation(async showdown => {
    spy.showdowns.push(showdown);
    const result = await wins(showdown);
    spy.winners.push(`${result.winner}: ${result.reason}`);
    return result;
  });
  return spy;
}

// Live check 14's shape (sneaker): a donor draft with a dark ring on the sticker outline, and a LaMa runner-up with a
// dark blotch over the left part of the fill.
const removal: Extract<Layer, { kind: 'patch' }> = { id: 's1', kind: 'patch', where: { part: 's1' }, detail: 'none', source: { inpaint: 'donor' } };
const plan = { kind: 'layer-program-plan' as const, reframe: null, post: [], pre: [removal],
  queries: [{ id: 's1', query: { kind: 'find' as const, noun: 'red SALE sticker', count: 'one' as const } }],
  intent: [{ id: 'i-s1', layerId: 's1', say: 'Remove the sticker.' }], summary: 'Remove the sticker.' };

type Route = 'witness' | 'clean-plate';
type Local = 'ring' | 'blotch';

function setup(route: Route, local: Local) {
  const f = createFixture('single');
  const mask = rect(20, 22, 56, 44);
  f.masks.s1 = mask;
  const width = size.width;
  const surround = (i: number) => 130 + ((i * 7) % 13) - 6;
  const dIn = (i: number) => {
    const x = i % width, y = Math.floor(i / width);
    return Math.min(x - 20, 75 - x, y - 22, 65 - y);
  };
  for (let i = 0; i < mask.length; i++) {
    const tone = surround(i);
    f.source.data.set(mask[i] ? [200, 30, 40, 255] : [tone, tone - 10, tone - 25, 255], i * 4);
  }
  const calls = { paid: [] as Source[], reviews: 0, repairTurns: 0, trace: [] as RegionalRepairTraceEvent[], dossier: 0 };
  const input: LayerProgramFlowInput = {
    ...f.flowInput,
    goal: 'Remove the red SALE sticker.',
    scene: { ...f.flowInput.scene, markRemoval: true, parts: [
      { id: 's1', kind: 'object', label: 'sticker', reliable: true, box: { left: 2000, top: 2200, right: 8000, bottom: 7000 } }] },
    competitionConfig: { enabledKinds: { removal: true } },
    // An unconfirmed target takes the witness route; a confirmed one, the clean-plate pass.
    groundQuery: query => ({ kind: 'resolved', id: query.id, reliable: true, ...(route === 'witness' ? { unconfirmed: true as const } : {}),
      box: { left: 0, top: 0, right: 10000, bottom: 10000 } }),
    hasImageServiceCapacity: () => true,
    hasPaidComparisonCapacity: () => true,
    onRegionalRepairTrace: event => { calls.trace.push(event); },
    propose: async context => {
      if (context.mode === 'plan') return plan;
      calls.repairTurns++;
      return { kind: 'layer-program-cannot-meet', layerId: 's1', reason: 'Retain the local result.', deliverBestDraft: true, summary: 'Retain result.' };
    },
    review: async overview => {
      calls.reviews++;
      if ((overview.measurements ?? []).some(line => line.startsWith('Verification dossier'))) calls.dossier++;
      return { state: 'clean', doubts: [] };
    },
    runSource: (operation, crop) => {
      const kind = 'generative' in operation ? 'paid' : 'inpaint' in operation ? operation.inpaint : 'op' in operation ? operation.op : 'other';
      if (kind === 'paid') calls.paid.push(operation);
      else if (kind !== 'donor' && kind !== 'lama') throw new SourceUnavailableError('remove-mark', 'Patch synthesis is not offered when LaMa can inpaint the region.');
      const data = crop.data.slice();
      for (let y = 0; y < crop.height; y++) for (let x = 0; x < crop.width; x++) {
        const at = (y + crop.roi.y) * width + x + crop.roi.x;
        if (!mask[at]) continue;
        let tone = surround(at);
        // Donor leaves a dark ring on the outline (the witness flags it) and LaMa a dark blotch (the runner-up). 'blotch':
        // the donor fill carries the blotch too; that draft takes no paid call and its review carries dossier lines.
        if (kind === 'donor' && dIn(at) <= 1) tone -= 8;
        if ((kind === 'lama' || (kind === 'donor' && local === 'blotch')) && dIn(at) >= 3 && at % width < 56) tone -= 14;
        data.set([tone, tone - 10, tone - 25, 255], (y * crop.width + x) * 4);
      }
      return { ...crop, data };
    },
  };
  return { input, calls };
}

async function run(route: Route, local: Local) {
  const spy = spyWitness();
  const { input, calls } = setup(route, local);
  const outcome = await runLayerProgramFlow(input);
  const execution = 'execution' in outcome ? outcome.execution : null;
  const fingerprint = {
    status: outcome.status,
    verdict: sha('verdict' in outcome ? outcome.verdict ?? null : null),
    modelCalls: outcome.modelCalls,
    reviews: calls.reviews,
    dossierReviews: calls.dossier,
    repairTurns: calls.repairTurns,
    paid: calls.paid.length,
    trace: sha(calls.trace),
    winners: spy.winners,
    raster: execution ? createHash('sha256').update(execution.raster.data).digest('hex').slice(0, 16) : null,
  };
  return { fingerprint, spy, calls };
}

// Main's runs (f5f4aec3c5) on the same inputs: what must not change, and the witness reads per asking site there.
const MAIN: Record<string, Readonly<{ fingerprint: unknown; sites: Record<string, number> }>> = {
  'witness/ring': {
    fingerprint: { status: 'completed', verdict: '5a13697efa712ae6', modelCalls: 1, reviews: 1, dossierReviews: 0, repairTurns: 0, paid: 1,
      trace: '8694ce888ae87d49', winners: ['paid: paid-measurably-better'], raster: 'b3c3c402420d4ee7' },
    sites: { pass1WitnessRoute: 1, localRunnerPassesWitness: 2, readPaid: 1, paidRemovalDossierWitness: 1 },
  },
  'clean-plate/ring': {
    fingerprint: { status: 'completed', verdict: '5a13697efa712ae6', modelCalls: 1, reviews: 1, dossierReviews: 0, repairTurns: 0, paid: 1,
      trace: '3e9c3d48bf3093d8', winners: ['paid: paid-measurably-better'], raster: 'b3c3c402420d4ee7' },
    sites: { pass1WitnessRoute: 1, localRunnerPassesWitness: 2, removalEvidence: 4, readPaid: 1, paidRemovalDossierWitness: 1 },
  },
  'witness/blotch': {
    fingerprint: { status: 'completed', verdict: '5a13697efa712ae6', modelCalls: 1, reviews: 1, dossierReviews: 1, repairTurns: 0, paid: 0,
      trace: 'a2788442f3f48fd6', winners: [], raster: 'e512fcd1c6fe16f5' },
    sites: { pass1WitnessRoute: 2, localRunnerPassesWitness: 2, runLoop: 1 },
  },
  'clean-plate/blotch': {
    fingerprint: { status: 'completed', verdict: '5a13697efa712ae6', modelCalls: 1, reviews: 1, dossierReviews: 1, repairTurns: 0, paid: 0,
      trace: 'a2788442f3f48fd6', winners: [], raster: 'e512fcd1c6fe16f5' },
    sites: { pass1WitnessRoute: 2, localRunnerPassesWitness: 2, removalEvidence: 4, runLoop: 1 },
  },
};
// The reads each run takes with the memo: main's less its repeats (the second runner-up comparison read of the flagged
// draft, and the clean-plate pass re-reading the draft pass 1 already read on the same footprint).
const BRANCH_SITES: Record<string, Record<string, number>> = {
  'witness/ring': { pass1WitnessRoute: 1, localRunnerPassesWitness: 1, readPaid: 1, paidRemovalDossierWitness: 1 },
  'clean-plate/ring': { pass1WitnessRoute: 1, localRunnerPassesWitness: 1, readPaid: 1, paidRemovalDossierWitness: 1 },
  'witness/blotch': { pass1WitnessRoute: 2, localRunnerPassesWitness: 1, runLoop: 1 },
  'clean-plate/blotch': { pass1WitnessRoute: 2, localRunnerPassesWitness: 1, runLoop: 1 },
};
// The planted blotch below, on this branch and on main alike (the tie-break's matte is unchanged): a 13 px relight band
// takes the zone to 4.2x the layer matte and the local share from 0.587 to 0.087, under the 0.4 floor.
const TIE_BREAK_READS = { layerMattePixels: 2464, zonePixels: 10272, relightPx: 13, localOnLayerMatte: 0.5865, localOnZone: 0.087,
  paidOnLayerMatte: 0, paidOnZone: 0, dominatesOnLayerMatte: true, dominatesOnZone: false };
const total = (sites: Record<string, number>) => Object.values(sites).reduce((sum, count) => sum + count, 0);

describe('removal witness memo in one flow run', () => {
  for (const [route, local] of [['witness', 'ring'], ['clean-plate', 'ring'], ['witness', 'blotch'], ['clean-plate', 'blotch']] as const) {
    const key = `${route}/${local}`;
    it(`[${key}] is main's in verdict, trace, winner, model calls and bytes, with ${total(BRANCH_SITES[key]!)} witness reads (main ${total(MAIN[key]!.sites)})`, async () => {
      const { fingerprint, spy } = await run(route, local);
      if (PRINT) console.log(`'${key}':`, JSON.stringify({ fingerprint, sites: spy.sites }));
      expect(fingerprint).toEqual(MAIN[key]!.fingerprint);
      expect(total(spy.sites)).toBeLessThanOrEqual(total(BRANCH_SITES[key]!));
      expect(spy.sites).toEqual(BRANCH_SITES[key]);
    });
  }

  it('a second run of the same task measures again: no read outlives runLayerProgramFlow', async () => {
    const first = await run('clean-plate', 'ring');
    vi.restoreAllMocks();
    const second = await run('clean-plate', 'ring');
    expect(second.fingerprint).toEqual(first.fingerprint);
    expect(second.spy.sites).toEqual(first.spy.sites);
  });

  it('a new draft raster is measured again: the paid draft and the local one are both read', async () => {
    const { spy } = await run('witness', 'ring');
    const drafts = new Set(spy.measured.map(read => read.draft));
    expect(drafts.size).toBeGreaterThanOrEqual(2);
    // No draft is measured twice on one footprint.
    const keys = spy.measured.map(read => [spy.measured.findIndex(other => other.draft === read.draft), read.matte.roi.x, read.matte.roi.y,
      read.matte.roi.width, read.matte.roi.height, sha([...read.matte.alpha]), read.core ? sha([...read.core]) : null, read.advisory].join('|'));
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('the showdown passes no flow read into paidPatchWins when its matte is not the one the flow read on', async () => {
    const { spy } = await run('witness', 'ring');
    const pass1 = spy.measured[0]!;
    expect(spy.showdowns).toHaveLength(1);
    // The regional call's showdown reads its removal zone crop (here the whole frame), not the layer roi of pass 1.
    expect(spy.showdowns[0]!.matte.roi).not.toEqual(pass1.matte.roi);
    expect(spy.showdowns.every(item => item.localWitness === undefined && item.paidWitness === undefined)).toBe(true);
  });
});

// Three sibling removals (s1, s2, s3) on one draft: each is read on its own matte, and the paid union on its union matte.
// Main: 8 reads (pass 1 three, the union comparison one, the dossier three plus its paid-layer read, which the memo finds
// among the dossier's own three); this branch 7.
const SIBLINGS_MAIN = { fingerprint: { status: 'completed', verdict: '5a13697efa712ae6', modelCalls: 1, paid: 1, trace: 'd9715bdc8453f2f6',
  winners: ['paid: paid-measurably-better'], raster: 'c95b69f7e21ef95e' }, reads: 8 };
const SIBLINGS_BRANCH_READS = 7;
it('sibling removal layers on one draft share no read: each layer matte is measured on that draft', async () => {
  const spy = spyWitness();
  const f = createFixture('union');
  const trace: RegionalRepairTraceEvent[] = [];
  const outcome = await runLayerProgramFlow({ ...f.flowInput, onRegionalRepairTrace: event => { trace.push(event); } });
  const execution = 'execution' in outcome ? outcome.execution : null;
  const fingerprint = { status: outcome.status, verdict: sha('verdict' in outcome ? outcome.verdict ?? null : null), modelCalls: outcome.modelCalls,
    paid: f.dispatch.mock.calls.length, trace: sha(trace), winners: spy.winners,
    raster: execution ? createHash('sha256').update(execution.raster.data).digest('hex').slice(0, 16) : null };
  const first = spy.measured[0]!.draft;
  const footprints = new Set(spy.measured.filter(read => read.draft === first).map(read => sha([read.matte.roi, [...read.matte.alpha]])));
  if (PRINT) console.log('siblings:', JSON.stringify({ fingerprint, reads: spy.measured.length, sites: spy.sites, footprintsOnFirst: footprints.size }));
  expect(fingerprint).toEqual(SIBLINGS_MAIN.fingerprint);
  expect(footprints.size).toBeGreaterThanOrEqual(3);
  expect(spy.measured.length).toBeLessThanOrEqual(SIBLINGS_BRANCH_READS);
});

// The blotch tie-break in paidPatchWins reads its showdown matte: on a regional call, the paid removal zone (the target,
// a halo and the relight band). Pass 1 read the layer matte. Reported here, not changed: which matte the tie-break reads
// decides which draft is delivered after a paid call.
it('a planted dark blotch: interiorBlotchShare on the removal zone with its relight band against the layer matte', () => {
  const W = 256, H = 256;
  const mark = { x: 100, y: 106, width: 56, height: 44 };
  const at = (x: number, y: number) => y * W + x;
  const surround = (i: number) => 130 + ((i * 7) % 13) - 6;
  const before: Raster = { width: W, height: H, data: new Uint8Array(W * H * 4) };
  const fullMark = new Uint8Array(W * H);
  for (let i = 0; i < W * H; i++) {
    const x = i % W, y = Math.floor(i / W);
    const inMark = x >= mark.x && x < mark.x + mark.width && y >= mark.y && y < mark.y + mark.height;
    if (inMark) fullMark[i] = 255;
    const tone = surround(i);
    before.data.set(inMark ? [200, 30, 40, 255] : [tone, tone - 10, tone - 25, 255], i * 4);
  }
  const fill = (blotch: boolean): Raster => {
    const data = before.data.slice();
    for (let y = mark.y; y < mark.y + mark.height; y++) for (let x = mark.x; x < mark.x + mark.width; x++) {
      const tone = surround(at(x, y)) - (blotch && x >= mark.x + 3 && x < mark.x + 36 && y >= mark.y + 3 && y < mark.y + mark.height - 3 ? 14 : 0);
      data.set([tone, tone - 10, tone - 25, 255], at(x, y) * 4);
    }
    return { width: W, height: H, data };
  };
  const local = fill(true), paid = fill(false);
  const crop = (full: Uint8Array, roi: Readonly<{ x: number; y: number; width: number; height: number }>) => {
    const out = new Uint8Array(roi.width * roi.height);
    for (let y = 0; y < roi.height; y++) for (let x = 0; x < roi.width; x++) out[y * roi.width + x] = full[at(roi.x + x, roi.y + y)]!;
    return out;
  };
  // Pass 1: the layer's retained patch matte (the target) on its roi.
  const layerRoi = { x: mark.x - 8, y: mark.y - 8, width: mark.width + 16, height: mark.height + 16 };
  const layerMatte: ResolvedMatte = { roi: layerRoi, alpha: crop(fullMark, layerRoi), band: new Uint8Array(0), reliable: true };
  const layerCore = crop(fullMark, layerRoi);
  // The showdown: the zone the flow builds for a regional call (target and its admitted matte, relight 100 px per 1024).
  const zone = buildRemovalZone({ width: W, height: H, core: fullMark, castShadow: fullMark, relightPer1024Px: PAID_REMOVAL_RELIGHT_PER_1024_PX })!;
  const zoneMatte: ResolvedMatte = { roi: zone.roi, alpha: zone.zone, band: new Uint8Array(0), reliable: true };
  const read = (draft: Raster, matte: ResolvedMatte, core: Uint8Array) =>
    removalFloorTrigger.measureRemovalDraftDefects({ before, draft, matte, core });
  const pixels = (alpha: Uint8Array) => alpha.reduce((sum, value) => sum + (value >= 128 ? 1 : 0), 0);
  const onLayer = { local: read(local, layerMatte, layerCore), paid: read(paid, layerMatte, layerCore) };
  const onZone = { local: read(local, zoneMatte, zone.core), paid: read(paid, zoneMatte, zone.core) };
  const reads = {
    layerMattePixels: pixels(layerMatte.alpha), zonePixels: pixels(zoneMatte.alpha), relightPx: zone.relightPx ?? 0,
    localOnLayerMatte: onLayer.local.scores.interiorBlotchShare, localOnZone: onZone.local.scores.interiorBlotchShare,
    paidOnLayerMatte: onLayer.paid.scores.interiorBlotchShare, paidOnZone: onZone.paid.scores.interiorBlotchShare,
    // Whether the tie-break would hand the paid draft the win on each matte.
    dominatesOnLayerMatte: removalFloorTrigger.interiorBlotchDominates(onLayer.local, onLayer.paid),
    dominatesOnZone: removalFloorTrigger.interiorBlotchDominates(onZone.local, onZone.paid),
  };
  if (PRINT) console.log('tie-break mattes:', JSON.stringify(reads));
  expect(reads.zonePixels).toBeGreaterThan(reads.layerMattePixels);
  expect(reads).toEqual(TIE_BREAK_READS);
});

describe('removal witness memo', () => {
  const W = 48, H = 40;
  const raster = (seed: number): Raster => {
    const data = new Uint8Array(W * H * 4);
    for (let i = 0; i < W * H; i++) data.set([120 + ((i * seed) % 11), 110, 100, 255], i * 4);
    return { width: W, height: H, data };
  };
  const box = (x0: number, y0: number, w: number, h: number, roi: Readonly<{ width: number; height: number }>) => {
    const alpha = new Uint8Array(roi.width * roi.height);
    for (let y = y0; y < y0 + h; y++) alpha.fill(255, y * roi.width + x0, y * roi.width + x0 + w);
    return alpha;
  };
  const roi = { x: 4, y: 4, width: 40, height: 32 };
  const matteA: ResolvedMatte = { roi, alpha: box(10, 8, 16, 12, roi), band: new Uint8Array(0), reliable: true };
  const matteB: ResolvedMatte = { roi, alpha: box(4, 2, 10, 8, roi), band: new Uint8Array(0), reliable: true };
  const before = raster(7);
  const draft = raster(5);

  it('returns the earlier read only for the same draft object, before, roi, alpha and core bytes, and advisory flag', () => {
    const measure = vi.spyOn(removalFloorTrigger, 'measureRemovalDraftDefects');
    const memo = removalWitnessMemoForTest.create();
    const first = memo.measure({ before, draft, matte: matteA });
    // A rebuilt matte object with the same roi and alpha bytes (a later footprint read) is the same read.
    expect(memo.measure({ before, draft, matte: { ...matteA, alpha: matteA.alpha.slice(), band: new Uint8Array(1) } })).toBe(first);
    expect(measure).toHaveBeenCalledTimes(1);
    // Another layer's matte on the same draft, another core, the advisory reads, and an equal-bytes new raster each measure.
    expect(memo.measure({ before, draft, matte: matteB })).not.toBe(first);
    memo.measure({ before, draft, matte: matteA, core: box(12, 10, 6, 4, roi) });
    memo.measure({ before, draft, matte: matteA }, { advisory: true });
    memo.measure({ before, draft: { ...draft, data: draft.data.slice() }, matte: matteA });
    memo.measure({ before, draft, matte: { ...matteA, roi: { ...roi, x: 5 } } });
    expect(measure).toHaveBeenCalledTimes(6);
    expect(memo.measure({ before, draft, matte: matteA }, { advisory: false })).toBe(first);
    expect(measure).toHaveBeenCalledTimes(6);
  });

  it('peek returns only a read already taken on that exact input and never measures', () => {
    const measure = vi.spyOn(removalFloorTrigger, 'measureRemovalDraftDefects');
    const memo = removalWitnessMemoForTest.create();
    expect(memo.peek({ before, draft, matte: matteA })).toBeUndefined();
    const advisory = memo.measure({ before, draft, matte: matteA }, { advisory: true });
    expect(memo.peek({ before, draft, matte: matteA })).toBe(advisory);
    expect(memo.peek({ before, draft, matte: matteB })).toBeUndefined();
    expect(measure).toHaveBeenCalledTimes(1);
  });
});
