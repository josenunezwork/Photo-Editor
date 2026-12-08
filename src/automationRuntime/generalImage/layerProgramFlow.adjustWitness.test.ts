// The removal witness reads the removal layer alone: an adjust layer after the removal in the same section ("remove the
// sticker and brighten the locker") must not make the ring, seam, halo and cast-shadow reads compare adjusted pixels with
// unadjusted ones. Synthetic pixels only.
import { createHash } from 'node:crypto';
import { afterEach, expect, it, vi } from 'vitest';
import type { Layer, Raster, ReviewOverview, Source } from '@/lib/automation/generalImage/layerProgramTypes';
import * as removalFloorTrigger from '@/lib/automation/generalImage/sources/removalFloorTrigger';
import type { RegionalRepairTraceEvent } from '@/lib/automation/generalImage/types';
import { runLayerProgramFlow, type LayerProgramFlowInput } from './layerProgramFlow';
import { createFixture, rect, size } from './layerProgramFlow.unionPaid.fixture';

afterEach(() => { vi.restoreAllMocks(); });

const removal: Extract<Layer, { kind: 'patch' }> = { id: 's1', kind: 'patch', where: { part: 's1' }, protect: { part: 'bowl' }, detail: 'none', source: { inpaint: 'lama' } };
const brighten = (part: 'locker' | 'corner'): Extract<Layer, { kind: 'adjust' }> =>
  ({ id: 'a1', kind: 'adjust', where: { part }, node: { type: 'exposure', params: { exposure: 0.5 }, opacity: 1 } });
// A smooth locker surface (texture amplitude 13): an exposure lift there moves the ring past the halo bar.
const TEXTURE = 13;
const LOCKER = rect(0, 0, size.width, size.height);
// Far outside the removal's roi (the matte is rect(32, 30, 32, 10)), so outside its witness window.
const CORNER = rect(0, 84, 12, 12);

type Order = 'removal' | 'removal+adjust' | 'adjust+removal' | 'removal+corner';
type LocalDraft = 'clean' | 'ghost';

async function run(order: Order, local: LocalDraft, overrides: Partial<LayerProgramFlowInput> = {}) {
  const f = createFixture('single');
  const mask = f.masks.s1!;
  const bowl = new Uint8Array(mask.length);
  for (let y = 70; y < 80; y++) bowl.fill(255, y * size.width + 10, y * size.width + 20);
  const surround = (i: number) => 120 + (i * 7) % TEXTURE;
  for (let i = 0; i < mask.length; i++) {
    if (mask[i]) continue;
    const tone = surround(i);
    f.source.data.set([tone, tone + 3, tone - 5, 255], i * 4);
  }
  const pre: Layer[] = order === 'removal' ? [removal] : order === 'adjust+removal' ? [brighten('locker'), removal]
    : [removal, brighten(order === 'removal+corner' ? 'corner' : 'locker')];
  const plan = { kind: 'layer-program-plan' as const, reframe: null, post: [], pre,
    queries: [{ id: 's1', query: { kind: 'find' as const, noun: 'white charging cable', count: 'one' as const } },
      { id: 'bowl', query: { kind: 'find' as const, noun: 'ceramic bowl', count: 'one' as const } }],
    intent: pre.map(layer => ({ id: `i-${layer.id}`, layerId: layer.id, say: layer.id === 's1' ? 'Remove the cable.' : 'Brighten the locker.' })),
    summary: 'Remove the cable and brighten the locker.' };
  const calls = { paid: [] as Source[], reviews: [] as ReviewOverview[], repairTurns: 0, trace: [] as RegionalRepairTraceEvent[], drafts: new Set<Raster>(), witnessReadsBeforePaid: null as number | null };
  const witnessDrafts: Raster[] = [];
  const measure = removalFloorTrigger.measureRemovalDraftDefects;
  vi.spyOn(removalFloorTrigger, 'measureRemovalDraftDefects').mockImplementation((args, options) => {
    witnessDrafts.push(args.draft);
    return measure(args, options);
  });
  const input: LayerProgramFlowInput = {
    ...f.flowInput,
    goal: 'Remove the white charging cable and brighten the locker.',
    // A SAM text-query target (no mark core), as in the pass-1 witness tests: the witness decides the route.
    atlas: { ...f.flowInput.atlas, getMarkCore: () => null,
      getMask: (ref, grid, roi) => {
        const extra = 'part' in ref ? ref.part === 'bowl' ? bowl : ref.part === 'locker' ? LOCKER : ref.part === 'corner' ? CORNER : null : null;
        return extra ? roi ? projectOnto(extra, roi) : extra : f.flowInput.atlas.getMask(ref, grid, roi);
      },
      listParts: () => [...f.flowInput.atlas.listParts(), 'bowl', 'locker', 'corner'] },
    groundQuery: query => ({ kind: 'resolved', id: query.id, reliable: true, ...(query.id === 's1' ? { unconfirmed: true as const } : {}), box: { left: 0, top: 0, right: 10000, bottom: 10000 } }),
    scene: { ...f.flowInput.scene, markRemoval: undefined, parts: [
      { id: 's1', kind: 'object', label: 'cable', reliable: true, box: { left: 3300, top: 3100, right: 6700, bottom: 4200 } },
      { id: 'locker', kind: 'product', label: 'locker', reliable: true, box: { left: 0, top: 0, right: 10000, bottom: 10000 } },
      { id: 'corner', kind: 'object', label: 'tag', reliable: true, box: { left: 0, top: 8750, right: 1250, bottom: 10000 } },
    ] },
    hasImageServiceCapacity: () => true,
    hasPaidComparisonCapacity: () => true,
    onRegionalRepairTrace: event => { calls.trace.push(event); },
    onDraftArrived: arrival => {
      calls.drafts.add(arrival.execution.raster);
      if (arrival.execution.preReframeRaster) calls.drafts.add(arrival.execution.preReframeRaster);
    },
    propose: async context => {
      if (context.mode === 'plan') return plan;
      calls.repairTurns++;
      return { kind: 'layer-program-cannot-meet', layerId: 's1', reason: 'Retain the local result.', deliverBestDraft: true, summary: 'Retain result.' };
    },
    review: async overview => {
      calls.reviews.push(overview);
      return { state: 'clean', doubts: [] };
    },
    runSource: (operation, crop) => {
      const data = crop.data.slice();
      const paid = 'generative' in operation;
      if (paid) { calls.paid.push(operation); calls.witnessReadsBeforePaid ??= witnessDrafts.length; }
      for (let y = 0; y < crop.height; y++) for (let x = 0; x < crop.width; x++) {
        const at = (y + crop.roi.y) * size.width + x + crop.roi.x;
        if (!mask[at]) continue;
        const tone = surround(at);
        // The clean local draft continues the surround's texture; the ghosted one leaves a flat brown silhouette.
        data.set(paid || local === 'clean' ? [tone, tone + 3, tone - 5, 255] : [92, 70, 50, 255], (y * crop.width + x) * 4);
      }
      return { ...crop, data };
    },
    ...overrides,
  };
  const outcome = await runLayerProgramFlow(input);
  return { outcome, calls, witnessDrafts };
}

function projectOnto(mask: Uint8Array, roi: Readonly<{ x: number; y: number; width: number; height: number }>) {
  const out = new Uint8Array(roi.width * roi.height);
  for (let y = 0; y < roi.height; y++) for (let x = 0; x < roi.width; x++) out[y * roi.width + x] = mask[(roi.y + y) * size.width + roi.x + x] ?? 0;
  return out;
}

const pass1Witness = (trace: readonly RegionalRepairTraceEvent[]) =>
  trace.filter(event => event.route === 'witness' && event.stage === 'pass-1').map(event => event.witness);
const dossierLines = (overview: ReviewOverview) => {
  const lines = overview.measurements ?? [];
  const start = lines.findIndex(line => line.startsWith('Verification dossier'));
  return start < 0 ? [] : lines.slice(start);
};
const sha = (value: unknown) => createHash('sha256').update(typeof value === 'string' ? value : JSON.stringify(value)).digest('hex').slice(0, 16);
/** Verdict, trace, model-call count and output bytes of a run: what must stay main's. */
const fingerprint = ({ outcome, calls }: Awaited<ReturnType<typeof run>>) => {
  const execution = 'execution' in outcome ? outcome.execution : null;
  return {
    status: outcome.status,
    verdict: sha('verdict' in outcome ? outcome.verdict : null),
    modelCalls: outcome.modelCalls,
    reviews: calls.reviews.length,
    repairTurns: calls.repairTurns,
    paid: calls.paid.length,
    trace: sha(calls.trace),
    raster: execution ? createHash('sha256').update(execution.raster.data).digest('hex').slice(0, 16) : null,
  };
};

/** Every local-draft witness read (those before any paid dispatch) was handed the draft raster object itself. */
const arrivedOnly = ({ witnessDrafts, calls }: Awaited<ReturnType<typeof run>>) => {
  const local = witnessDrafts.slice(0, calls.witnessReadsBeforePaid ?? witnessDrafts.length);
  return local.length > 0 && local.every(draft => calls.drafts.has(draft));
};

// Main's runs (7cd5ee3c1) on the same inputs: verdict, trace, model calls and output bytes.
const MAIN: Record<string, ReturnType<typeof fingerprint>> = {
  'removal/clean': { status: 'completed', verdict: '5a13697efa712ae6', modelCalls: 1, reviews: 1, repairTurns: 0, paid: 0, trace: 'd3f4e30c41be78ae', raster: '92fa6c42228c1a49' },
  'removal/ghost': { status: 'completed', verdict: '5a13697efa712ae6', modelCalls: 1, reviews: 1, repairTurns: 0, paid: 1, trace: '6243d0db2132b3fd', raster: '92fa6c42228c1a49' },
  'adjust+removal/clean': { status: 'completed', verdict: '5a13697efa712ae6', modelCalls: 1, reviews: 1, repairTurns: 0, paid: 0, trace: '538bdc61b4e30c84', raster: '77959130887583f6' },
  'adjust+removal/ghost': { status: 'completed', verdict: '5a13697efa712ae6', modelCalls: 1, reviews: 1, repairTurns: 0, paid: 0, trace: 'e25e0d5ae86e98b4', raster: '3a7592cf6c716f4a' },
  'removal+corner/clean': { status: 'completed', verdict: '5a13697efa712ae6', modelCalls: 1, reviews: 1, repairTurns: 0, paid: 0, trace: 'd3f4e30c41be78ae', raster: 'bbdca62cde4b0b04' },
  'removal+corner/ghost': { status: 'completed', verdict: '5a13697efa712ae6', modelCalls: 1, reviews: 1, repairTurns: 0, paid: 1, trace: '05479277286aad57', raster: '7ade246a0ae2fc77' },
};

it('a clean removal followed by exposure +0.5 reads clean: no paid call and no dossier lines on the review', async () => {
  const result = await run('removal+adjust', 'clean');
  expect(pass1Witness(result.calls.trace)).toEqual(['clean']);
  expect(result.calls.paid).toHaveLength(0);
  expect(result.calls.reviews.length).toBeGreaterThan(0);
  for (const review of result.calls.reviews) expect(dossierLines(review)).toEqual([]);
  // The witness read a raster that is not the draft: the removal layer alone.
  expect(result.witnessDrafts.some(draft => !result.calls.drafts.has(draft))).toBe(true);
});

it('with no paid call open, the review of a clean removal followed by exposure +0.5 carries no dossier lines', async () => {
  const result = await run('removal+adjust', 'clean', { imageServicesAllowed: false });
  expect(result.calls.paid).toHaveLength(0);
  expect(result.calls.reviews.length).toBeGreaterThan(0);
  for (const review of result.calls.reviews) expect(dossierLines(review)).toEqual([]);
});

it('a ghosted removal followed by exposure +0.5 is still flagged, with the read of the removal alone', async () => {
  const alone = await run('removal', 'ghost');
  const adjusted = await run('removal+adjust', 'ghost');
  const [witness] = pass1Witness(adjusted.calls.trace);
  expect(witness).toMatch(/^escalate: /u);
  expect(witness).toBe(pass1Witness(alone.calls.trace)[0]);
  expect(adjusted.calls.paid).toHaveLength(1);
});

for (const [order, local] of [['removal', 'clean'], ['removal', 'ghost'], ['adjust+removal', 'clean'], ['adjust+removal', 'ghost'],
  ['removal+corner', 'clean'], ['removal+corner', 'ghost']] as const) {
  it(`[${order}] with a ${local} draft is main's in verdict, trace, model calls and bytes; the witness reads the draft itself`, async () => {
    const result = await run(order, local);
    if (process.env.ADJUST_WITNESS_PRINT) console.log(`'${order}/${local}':`, JSON.stringify(fingerprint(result)));
    expect(fingerprint(result)).toEqual(MAIN[`${order}/${local}`]);
    expect(arrivedOnly(result), 'every witness draft is the same object the draft arrived as').toBe(true);
  });
}
