// The removal witness reads the removal layer alone: an adjust layer after the removal in the same section ("remove the
// sticker and brighten the locker") must not make the ring, seam, halo and cast-shadow reads compare adjusted pixels with
// unadjusted ones. Synthetic pixels only.
import { createHash } from 'node:crypto';
import { afterEach, expect, it, vi } from 'vitest';
import { createLayerRenderCache, executeLayerProgram, type LayerProgramExecutionResult } from '@/lib/automation/generalImage/layerProgramRunner';
import type { Layer, LayerProgram, PartAtlas, Raster, ReviewOverview, RunSourceFn, Source } from '@/lib/automation/generalImage/layerProgramTypes';
import * as paidPatchCompetition from '@/lib/automation/generalImage/sources/paidPatchCompetition';
import * as removalFloorTrigger from '@/lib/automation/generalImage/sources/removalFloorTrigger';
import type { RegionalRepairTraceEvent } from '@/lib/automation/generalImage/types';
import { adaptResolveMatteForRunner, removalAloneRaster, runLayerProgramFlow, type LayerProgramFlowInput } from './layerProgramFlow';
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
  // The trace here gained one event: the paid draft this run drops is now recorded (stage 'dropped'). Everything else is main's.
  'removal+corner/ghost': { status: 'completed', verdict: '5a13697efa712ae6', modelCalls: 1, reviews: 1, repairTurns: 0, paid: 1, trace: '407f4f10cebb1e96', raster: '7ade246a0ae2fc77' },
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

// ── The removal alone, rebuilt from what each layer wrote (removalAloneRaster) ──
// Real runner executions: the retained patches, adjustments and `written` crops are the ones the flow reads.
const SURFACE = (i: number) => 120 + (i * 7) % TEXTURE;
const R1 = rect(32, 30, 32, 10);
// A high-contrast mark 10 px below R1's matte: inside R1's roi (its far ring), outside its matte.
const R2 = rect(40, 50, 10, 4);
const PROTECTED = rect(32, 30, 8, 10);
function surfaceWithMarks(): Raster {
  const raster = { ...size, data: new Uint8Array(size.width * size.height * 4) };
  for (let i = 0; i < R1.length; i++) {
    const tone = SURFACE(i);
    raster.data.set(R1[i] ? [40, 30, 30, 255] : R2[i] ? [250, 250, 20, 255] : [tone, tone + 3, tone - 5, 255], i * 4);
  }
  return raster;
}
const masks: Record<string, Uint8Array> = { r1: R1, r2: R2, locker: LOCKER, corner: CORNER, guard: PROTECTED };
const directAtlas = {
  workingSize: size, nativeSize: size,
  getMask: (ref: { part?: string }, _grid: unknown, roi?: { x: number; y: number; width: number; height: number }) => {
    const mask = 'part' in ref && ref.part ? masks[ref.part] : undefined;
    return mask ? roi ? projectOnto(mask, roi) : mask : null;
  },
  isReliable: () => true, listParts: () => Object.keys(masks), listPicks: () => [],
} as unknown as PartAtlas;
const lama = (id: string, extra: Partial<Extract<Layer, { kind: 'patch' }>> = {}): Extract<Layer, { kind: 'patch' }> =>
  ({ id, kind: 'patch', where: { part: id }, detail: 'none', source: { inpaint: 'lama' }, ...extra });
const lift = (part: 'locker' | 'corner'): Extract<Layer, { kind: 'adjust' }> => ({ ...brighten(part), id: 'lift' });
async function execute(pre: Layer[], limit?: Uint8Array) {
  const source = surfaceWithMarks();
  const program: LayerProgram = { programId: 'alone', sourceSha256: 'b'.repeat(64), steerEpoch: 0, queries: [], pre, post: [],
    reframe: null, intent: pre.map(layer => ({ id: `i-${layer.id}`, layerId: layer.id, say: 'Remove it and brighten.' })), attempts: [] };
  // A flat fill at the surround's mean: what detail transfer grains, and what the write limit clips.
  const runSource: RunSourceFn = (_operation, crop) => ({ ...crop, data: crop.data.map((value, i) => i % 4 === 3 ? value : 126) });
  const execution = await executeLayerProgram({ program, atlas: directAtlas, target: 'preview', workingSource: source,
    cache: createLayerRenderCache(), resolveMatte: adaptResolveMatteForRunner(), runSource,
    ...(limit ? { writePermissionMask: { size, alpha: limit } } : {}) });
  return { program, execution, source };
}
const roiOf = (execution: LayerProgramExecutionResult, id: string) => execution.retainedPatches.find(patch => patch.layerId === id)!;
const alone = ({ program, execution }: Awaited<ReturnType<typeof execute>>, id = 'r1') => removalAloneRaster(program, execution, roiOf(execution, id), execution.raster);
/** Pixels of `roi` where two rasters differ. */
function diffIn(a: Raster, b: Raster, roi: Readonly<{ x: number; y: number; width: number; height: number }>, only?: Uint8Array) {
  let count = 0;
  for (let y = roi.y; y < roi.y + roi.height; y++) for (let x = roi.x; x < roi.x + roi.width; x++) {
    const i = y * size.width + x;
    if (only && !only[i]) continue;
    for (let c = 0; c < 4; c++) if (a.data[i * 4 + c] !== b.data[i * 4 + c]) { count++; break; }
  }
  return count;
}

it('[R1, R2, brighten]: R1 read alone shows R2 removed in its ring, as [R1, R2] does', async () => {
  const lifted = await execute([lama('r1'), lama('r2'), lift('locker')]);
  const plain = await execute([lama('r1'), lama('r2')]);
  const { roi } = roiOf(lifted.execution, 'r1');
  // R2's mark lies inside R1's roi and outside its matte: the case this guards.
  expect(diffIn(lifted.source, lifted.source, roi, R2)).toBe(0);
  expect(R2.some((value, i) => value && i % size.width >= roi.x && i % size.width < roi.x + roi.width
    && Math.floor(i / size.width) >= roi.y && Math.floor(i / size.width) < roi.y + roi.height)).toBe(true);
  const read = alone(lifted);
  expect(read).not.toBe(lifted.execution.raster);
  expect(diffIn(read, plain.execution.raster, roi, R2), 'R2 mark pixels shown again').toBe(0);
  expect(diffIn(read, plain.execution.raster, roi), 'roi pixels unlike [R1, R2]').toBe(0);
});

it('a grained flat fill then a brighten reads as the grained fill without the brighten', async () => {
  const lifted = await execute([lama('r1', { detail: 'match-grain' }), lift('locker')]);
  const plain = await execute([lama('r1', { detail: 'match-grain' })]);
  const { roi, patch } = roiOf(lifted.execution, 'r1');
  // The draft carries grain the retained patch does not: the case this guards.
  expect(diffIn(plain.execution.raster, pasteInto(plain.source, patch, roi), roi, R1)).toBeGreaterThan(0);
  expect(diffIn(alone(lifted), plain.execution.raster, roi)).toBe(0);
});

// The protected part reaches the removal two ways: the layer's `protect` (subtracted from its matte) and the write
// limit (the photo's write permission, applied after the source composited over the unclipped matte).
const OUTSIDE_PROTECTED = PROTECTED.map(value => value ? 0 : 255);
for (const [how, layer, limit] of [['protect', lama('r1', { protect: { part: 'guard' } }), undefined],
  ['write limit', lama('r1'), OUTSIDE_PROTECTED]] as const) {
  it(`a removal clipped by a protected part (${how}) then a brighten: no protected pixel differs from the draft before the adjust`, async () => {
    const lifted = await execute([layer, lift('locker')], limit);
    const plain = await execute([layer], limit);
    const { roi } = roiOf(lifted.execution, 'r1');
    expect(diffIn(plain.execution.raster, plain.source, roi, PROTECTED), 'the draft left the protected part as it was').toBe(0);
    expect(diffIn(alone(lifted), plain.execution.raster, roi, PROTECTED)).toBe(0);
    expect(diffIn(alone(lifted), plain.execution.raster, roi)).toBe(0);
  });
}

it('[removal] alone and [removal, adjust elsewhere] read the draft itself', async () => {
  for (const pre of [[lama('r1')], [lama('r1'), lift('corner')], [lift('locker'), lama('r1')]]) {
    const run = await execute(pre);
    expect(alone(run)).toBe(run.execution.raster);
  }
});

function pasteInto(base: Raster, crop: Raster, roi: Readonly<{ x: number; y: number; width: number; height: number }>): Raster {
  const data = base.data.slice();
  for (let y = 0; y < roi.height; y++) data.set(crop.data.subarray(y * roi.width * 4, (y + 1) * roi.width * 4), ((roi.y + y) * size.width + roi.x) * 4);
  return { ...size, data };
}

// ── The paid-against-local comparison reads both drafts as the removals alone ──
it('on "remove it and brighten" the contour reads and paidPatchWins compare drafts without the exposure lift', async () => {
  const wins = vi.spyOn(paidPatchCompetition, 'paidPatchWins');
  // Live-shaped: competition on and the repair-feasibility path production uses. (`markRemoval: true` with this object
  // plan returns no valid program, so the scene keeps the fixture's flag.)
  const live = { competitionConfig: { enabledKinds: { removal: true } } };
  const result = await run('removal+adjust', 'ghost', live);
  expect(result.calls.paid).toHaveLength(1);
  expect(wins).toHaveBeenCalled();
  const ring = ringPixels();
  const source = sourceOf();
  for (const call of wins.mock.calls) {
    const { incumbent, paid } = call[0];
    expect(liftedRing(incumbent, source, ring), 'local draft ring pixels carrying the lift').toBe(0);
    expect(liftedRing(paid, source, ring), 'paid draft ring pixels carrying the lift').toBe(0);
  }
  // The comparison's contour reads: the numbers it records equal those of the same removal without the brighten.
  const contours = (trace: readonly RegionalRepairTraceEvent[]) =>
    trace.filter(event => event.stage === 'comparison').map(event => /contour local [^;]*/u.exec(event.reason)?.[0]);
  const plain = await run('removal', 'ghost', live);
  expect(contours(result.calls.trace)).toHaveLength(1);
  expect(contours(result.calls.trace)[0]).toMatch(/^contour local 0\.\d+, paid /u);
  expect(contours(result.calls.trace)).toEqual(contours(plain.calls.trace));
});

/** Ring pixels of the s1 removal: outside its matte, inside its roi. */
function ringPixels() {
  const s1 = rect(32, 30, 32, 10), out: number[] = [];
  for (let y = 26; y < 44; y++) for (let x = 28; x < 68; x++) if (!s1[y * size.width + x]) out.push(y * size.width + x);
  return out;
}
function liftedRing(raster: Raster, source: Raster, ring: readonly number[]) {
  return ring.filter(i => raster.data[i * 4]! > source.data[i * 4]! + 20).length;
}
/** The source `run` builds: the surround texture around the dark s1 mark. */
function sourceOf(): Raster {
  const f = createFixture('single');
  const mask = f.masks.s1!;
  for (let i = 0; i < mask.length; i++) {
    if (mask[i]) continue;
    const tone = 120 + (i * 7) % TEXTURE;
    f.source.data.set([tone, tone + 3, tone - 5, 255], i * 4);
  }
  return f.source;
}
