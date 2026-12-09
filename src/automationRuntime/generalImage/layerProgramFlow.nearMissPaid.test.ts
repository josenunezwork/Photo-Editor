import { afterEach, expect, it, vi } from 'vitest';
import * as paidPatchCompetition from '@/lib/automation/generalImage/sources/paidPatchCompetition';
import { SourceUnavailableError } from '@/lib/automation/generalImage/sources';
import type { Doubt, Layer, PartAtlas, Raster, Source } from '@/lib/automation/generalImage/layerProgramTypes';
import type { LayerProgramWireScene } from '@/lib/automation/generalImage/layerProgramContract';
import { projectWriteScope } from '@/lib/automation/generalImage/matteExpr';
import { buildLayerProgramOperationRaster, renderLayerProgramPublication } from '@/lib/automation/generalImage/layerProgramKeep';
import { NEAR_MISS_PAID_RUNG, runLayerProgramFlow, type LayerProgramFlowInput, type LayerProgramFlowOutcome } from './layerProgramFlow';
import { createPaidPatchCache } from './paidPatchCache';

// The near-miss second paid call (draft ADR w7-nearmiss). Synthetic pixels only: a 256 x 256 photo, the removal matte
// `s1` is rect(64, 100, 128, 40). The first paid call fills the matte with a flat tone but leaves a small dark smudge
// (rect SMUDGE); the critic boxes it. The near-miss call, when sent, returns the clean fill.
const size = { width: 256, height: 256 };
const MATTE = { x: 64, y: 100, width: 128, height: 40 };
const SMUDGE = { x: 120, y: 112, width: 10, height: 10 };
/** The paid fill: a textured surface (a real paid fill is not flat; the leftover is a soft, flat blur). */
const paidPx = (i: number) => { const v = 118 + (i * 5) % 13; return [v, v + 3, v - 5, 255]; };
const SMUDGE_TONE = 112;
type Rect = typeof MATTE;
const inRect = (rect: Rect, at: number) => {
  const x = at % size.width, y = Math.floor(at / size.width);
  return x >= rect.x && y >= rect.y && x < rect.x + rect.width && y < rect.y + rect.height;
};
const toNorm = (rect: Rect) => ({ left: Math.round(rect.x / size.width * 10_000), top: Math.round(rect.y / size.height * 10_000),
  right: Math.round((rect.x + rect.width) / size.width * 10_000), bottom: Math.round((rect.y + rect.height) / size.height * 10_000) });
const textured = (i: number) => 120 + (i * 7) % 31;
const mask = new Uint8Array(size.width * size.height).map((_, at) => inRect(MATTE, at) ? 255 : 0);
const smudgeMask = new Uint8Array(size.width * size.height).map((_, at) => inRect(SMUDGE, at) ? 255 : 0);

const removal: Extract<Layer, { kind: 'patch' }> = { id: 's1', kind: 'patch', where: { part: 's1' }, detail: 'none', source: { inpaint: 'donor' } };
const plan = { kind: 'layer-program-plan' as const, queries: [], reframe: null, post: [], pre: [removal],
  intent: [{ id: 'i-s1', layerId: 's1', say: 'Remove the cable.' }], summary: 'Remove the cable.' };
const localFinding: Doubt = { findingId: 'f1', layerId: 's1', primitive: 'surface', about: 'what', box: null, from: 'review', gating: true,
  repairable: true, note: 'cable left as flat brown silhouette' };
// Two boxed halves of the smudge: two gating findings, so the one $0 local touch-up (single finding only) does not apply.
const smudgeLeft: Doubt = { findingId: 'f9', layerId: 's1', primitive: 'surface', about: 'what', box: toNorm({ ...SMUDGE, width: 5 }),
  from: 'review', gating: true, repairable: true, note: 'Soft lighter blur where the plug was.' };
const smudgeRight: Doubt = { ...smudgeLeft, findingId: 'f10', box: toNorm({ ...SMUDGE, x: SMUDGE.x + 5, width: 5 }) };
afterEach(() => { vi.restoreAllMocks(); });

const attemptsOf = (outcome: LayerProgramFlowOutcome) => JSON.stringify(outcome.program?.attempts.map(a => `${a.rung}/${a.outcome}/${a.reason ?? ''}`));
const smudgeProbe = (SMUDGE.y + 4) * size.width + SMUDGE.x + 3;

interface RunOptions {
  /** What the critic says about the paid draft while the smudge is there (default: the two boxed halves). */
  readonly findings?: readonly Doubt[];
  /** The critic reads the paid draft clean: nothing to refine. */
  readonly paidClean?: boolean;
  /** What the near-miss call returns inside its crop: the clean fill (default), the smudge again, or a refusal. */
  readonly second?: 'clean' | 'same' | 'refuse' | 'spill';
  /** The critic still faults the $0 local touch-up's fill (it gets a single boxed finding, so the touch-up runs first). */
  readonly localTouchFaulted?: boolean;
  /** The task's spend gate (hasImageServiceCapacity) closes once the first paid call has gone. */
  readonly ceilingAfterFirst?: boolean;
  readonly overrides?: Partial<LayerProgramFlowInput>;
}

function run(options: RunOptions = {}) {
  const source: Raster = { ...size, data: new Uint8Array(size.width * size.height * 4) };
  for (let i = 0; i < mask.length; i++) {
    const tone = textured(i);
    source.data.set(mask[i] ? [18, 28, 28, 255] : [tone, tone + 3, tone - 5, 255], i * 4);
  }
  const atlas: PartAtlas = {
    workingSize: size, nativeSize: size,
    getMask: (ref, _grid, roi) => {
      const found = 'part' in ref ? ref.part === 's1' ? mask : ref.part.startsWith('s1_touchup_') ? smudgeMask : null : null;
      return found && roi ? projectWriteScope(found, size, size, roi) : found;
    },
    getMarkCore: (ref, _grid, roi) => 'part' in ref && ref.part === 's1' ? roi ? projectWriteScope(mask, size, size, roi) : mask : null,
    isReliable: () => true, listParts: () => ['s1'], listPicks: () => [], listEdgeProtectedParts: () => [],
  };
  const scene: LayerProgramWireScene = { native: size, working: size, backdrop: 'plain', subject: { x: 4, y: 4, width: 248, height: 248 },
    tilt: null, corners: [], logoReference: false, upscale: false, inpaintDonorAvailable: true, inpaintLamaAvailable: true,
    generativeEditAvailable: true, parts: [{ id: 's1', kind: 'mark', label: 'cable', reliable: true, box: toNorm(MATTE) }] };
  vi.spyOn(paidPatchCompetition, 'paidPatchWins').mockResolvedValue({ winner: 'paid', rankCalls: 0, reason: 'paid-measurably-better' });
  const dispatches: Array<Readonly<{ source: Source; alpha: Uint8Array; roi: Rect }>> = [];
  const journal: string[] = [];
  const second = options.second ?? 'clean';
  const input: LayerProgramFlowInput = {
    paidPatchCache: createPaidPatchCache(), programId: 'near-miss-test', sourceSha256: 'b'.repeat(64), goal: 'Remove the white charging cable.',
    workingSource: source, scene, atlas, pace: 'until-complete', sharePreviews: true, imageServicesAllowed: true, steerEpoch: 0,
    signal: new AbortController().signal, isSteerEpochCurrent: () => true,
    groundQuery: query => ({ kind: 'resolved', id: query.id, reliable: true, box: { left: 0, top: 0, right: 10000, bottom: 10000 } }),
    competitionConfig: { enabledKinds: { removal: false } }, checkPaidPatchPeople: async () => true,
    onJournal: (_stage, text) => { journal.push(text); },
    hasImageServiceCapacity: () => !options.ceilingAfterFirst || dispatches.length === 0,
    hasPaidComparisonCapacity: () => true,
    mayRefineNearMiss: () => true,
    propose: async context => context.mode === 'plan' ? plan
      : { kind: 'layer-program-cannot-meet', layerId: 's1', reason: 'Retain the local result.', deliverBestDraft: true, summary: 'Retain result.' },
    review: async ({ after }) => {
      if (dispatches.length === 0) return { state: 'partial', doubts: [localFinding] };
      if (options.paidClean) return { state: 'clean', doubts: [] };
      // The critic sees the smudge while it is there.
      const probe = after.data[smudgeProbe * 4];
      return probe === SMUDGE_TONE || (options.localTouchFaulted && probe === textured(smudgeProbe))
        ? { state: 'partial', doubts: [...(options.findings ?? [smudgeLeft, smudgeRight])] }
        : { state: 'clean', doubts: [] };
    },
    runSource: (operation, crop, alpha) => {
      const data = crop.data.slice();
      const paid = 'generative' in operation;
      if (paid) dispatches.push({ source: operation, alpha: alpha.slice(), roi: { ...crop.roi } });
      const nearMiss = paid && dispatches.length > 1;
      if (nearMiss && second === 'refuse') throw new SourceUnavailableError('source:generative', 'The image call does not fit the per-call hold.');
      for (let y = 0; y < crop.height; y++) for (let x = 0; x < crop.width; x++) {
        const at = (y + crop.roi.y) * size.width + x + crop.roi.x;
        const o = (y * crop.width + x) * 4;
        if (!paid) { if (mask[at] || smudgeMask[at]) { const v = textured(at); data.set([v, v + 3, v - 5, 255], o); } continue; }
        // The near-miss call returns a full crop (as a provider does): the clean fill, or the smudge again. 'spill'
        // also repaints the whole crop a different tone, which the residual lock must keep out.
        const smudged = inRect(SMUDGE, at) && (!nearMiss || second === 'same');
        if (mask[at]) data.set(smudged ? [SMUDGE_TONE, SMUDGE_TONE + 2, SMUDGE_TONE - 4, 255] : nearMiss && second === 'spill' ? [90, 90, 90, 255] : paidPx(at), o);
        else if (nearMiss && second === 'spill') data.set([90, 90, 90, 255], o);
      }
      return { ...crop, data };
    },
    ...options.overrides,
  };
  return { outcome: runLayerProgramFlow(input), dispatches, journal, source };
}

const executionOf = (outcome: LayerProgramFlowOutcome) => 'execution' in outcome ? outcome.execution! : null;
const nearMissAttempts = (outcome: LayerProgramFlowOutcome) => outcome.program?.attempts.filter(a => a.rung === NEAR_MISS_PAID_RUNG) ?? [];

it('a paid draft with a small boxed leftover takes ONE focused second paid call on that leftover and keeps the cleaner result', async () => {
  const { outcome: pending, dispatches, journal, source } = run();
  const outcome = await pending;
  const attempts = attemptsOf(outcome);
  expect(dispatches, attempts).toHaveLength(2);
  expect(nearMissAttempts(outcome).map(a => a.outcome), attempts).toEqual(['applied']);
  expect(outcome.status, attempts).toBe('completed');
  expect('verdict' in outcome && outcome.verdict?.state, attempts).toBe('clean');
  // The second call is a crop-only removal on the first call's crop whose mask is only the leftover: the paid zone
  // inside the finding boxes grown by 8 px, never the whole matte.
  const [first, nearMiss] = dispatches;
  expect(nearMiss!.roi, attempts).toEqual(first!.roi);
  expect('generative' in nearMiss!.source && nearMiss!.source.generative.kind).toBe('remove');
  let written = 0;
  nearMiss!.alpha.forEach((value, i) => {
    if (!value) return;
    written++;
    const gx = nearMiss!.roi.x + i % nearMiss!.roi.width, gy = nearMiss!.roi.y + Math.floor(i / nearMiss!.roi.width);
    expect(gx >= SMUDGE.x - 9 && gx < SMUDGE.x + SMUDGE.width + 9 && gy >= SMUDGE.y - 9 && gy < SMUDGE.y + SMUDGE.height + 9, `${gx},${gy}`).toBe(true);
  });
  expect(written).toBeGreaterThanOrEqual(SMUDGE.width * SMUDGE.height);
  expect(written).toBeLessThan(0.2 * first!.alpha.filter(Boolean).length);
  expect(journal.some(line => /^Near-miss witness: cleaner/.test(line)), journal.join('\n')).toBe(true);
  // The draft and the Keep publication replayed from its program steps: the smudge is gone, the rest of the paid fill
  // and the photo around it are byte-identical.
  const execution = executionOf(outcome)!;
  const kept = renderLayerProgramPublication(source, buildLayerProgramOperationRaster(execution).programSteps!).after;
  for (const [name, raster] of [['draft', execution.raster], ['keep', kept]] as const) {
    for (let i = 0; i < mask.length; i++) {
      const px = Array.from(raster.data.subarray(i * 4, i * 4 + 4));
      if (mask[i]) expect(px, `${name} paid pixel ${i}`).toEqual(paidPx(i));
      else expect(px, `${name} photo pixel ${i}`).toEqual(Array.from(source.data.subarray(i * 4, i * 4 + 4)));
    }
  }
});

it('a $0 local touch-up that does not clear the leftover is rolled back, then the one near-miss paid call runs', async () => {
  const single: Doubt = { ...smudgeLeft, box: toNorm(SMUDGE) };
  const { outcome: pending, dispatches } = run({ findings: [single], localTouchFaulted: true });
  const outcome = await pending;
  const attempts = attemptsOf(outcome);
  expect(outcome.program?.attempts.some(a => a.rung === 'host:touch-up-over' && a.outcome === 'superseded'), attempts).toBe(true);
  expect(dispatches, attempts).toHaveLength(2);
  expect(nearMissAttempts(outcome).map(a => a.outcome), attempts).toEqual(['applied']);
  expect(executionOf(outcome)!.raster.data.subarray(smudgeProbe * 4, smudgeProbe * 4 + 4)).toEqual(Uint8Array.from(paidPx(smudgeProbe)));
});

it('a $0 local touch-up that clears the leftover spends nothing more', async () => {
  const single: Doubt = { ...smudgeLeft, box: toNorm(SMUDGE) };
  const { outcome: pending, dispatches } = run({ findings: [single] });
  const outcome = await pending;
  const attempts = attemptsOf(outcome);
  expect(outcome.program?.attempts.some(a => a.rung === 'host:touch-up-over' && a.outcome === 'applied'), attempts).toBe(true);
  expect(dispatches, attempts).toHaveLength(1);
  expect(nearMissAttempts(outcome)).toEqual([]);
});

it('a clean paid result makes no second call', async () => {
  const { outcome: pending, dispatches } = run({ paidClean: true });
  const outcome = await pending;
  expect(dispatches, attemptsOf(outcome)).toHaveLength(1);
  expect(nearMissAttempts(outcome)).toEqual([]);
});

it("the 'off' setting makes no second call and the paid draft stands as reviewed", async () => {
  const { outcome: pending, dispatches } = run({ overrides: { nearMissSecondPaid: 'off' } });
  const outcome = await pending;
  expect(dispatches, attemptsOf(outcome)).toHaveLength(1);
  expect(nearMissAttempts(outcome)).toEqual([]);
  expect(executionOf(outcome)!.raster.data[smudgeProbe * 4]).toBe(SMUDGE_TONE);
});

it('no near-miss slot from the host means no second call; the first result is kept', async () => {
  // The second-draft port saying yes does not stand in for the near-miss slot.
  for (const mayRefineNearMiss of [undefined, () => false]) {
    const { outcome: pending, dispatches } = run({ overrides: { mayRefineNearMiss, maySendAnotherPaidCall: () => true } });
    const outcome = await pending;
    expect(dispatches, attemptsOf(outcome)).toHaveLength(1);
    expect(nearMissAttempts(outcome)).toEqual([]);
    expect(executionOf(outcome)!.raster.data[smudgeProbe * 4]).toBe(SMUDGE_TONE);
  }
});

it('a paid draft that loses its comparison (not a near-miss) makes exactly one paid call while the near-miss slot is free', async () => {
  // The host has the near-miss slot free and no ordinary slot (a Start turn with the near-miss call on): the second
  // draft asks the ordinary port, which says no, so the loss stays at one call, as on main.
  const asks: string[] = [];
  const { outcome: pending, dispatches } = run({ overrides: {
    mayRefineNearMiss: () => { asks.push('near-miss'); return true; },
    maySendAnotherPaidCall: () => { asks.push('second-draft'); return false; },
  } });
  vi.mocked(paidPatchCompetition.paidPatchWins).mockResolvedValue({ winner: 'local', rankCalls: 0, reason: 'paid-worse-residual' });
  const outcome = await pending;
  expect(dispatches, attemptsOf(outcome)).toHaveLength(1);
  expect(nearMissAttempts(outcome)).toEqual([]);
  // The loss reached the second-draft gate, which asked only the ordinary port.
  expect(asks).toEqual(['second-draft']);
});

it('a second call over the task ceiling is refused before it is sent; the first result is kept', async () => {
  // The task's spend gate says no once the first call has gone.
  const { outcome: pending, dispatches } = run({ ceilingAfterFirst: true });
  const outcome = await pending;
  expect(dispatches, attemptsOf(outcome)).toHaveLength(1);
  expect(nearMissAttempts(outcome)).toEqual([]);
  expect(executionOf(outcome)!.raster.data[smudgeProbe * 4]).toBe(SMUDGE_TONE);
});

it('a second call the per-call hold refuses leaves the first paid result exactly as reviewed', async () => {
  const { outcome: pending, dispatches } = run({ second: 'refuse' });
  const outcome = await pending;
  const attempts = attemptsOf(outcome);
  expect(dispatches, attempts).toHaveLength(2);
  expect(outcome.status, attempts).toBe('completed');
  expect(executionOf(outcome)!.raster.data[smudgeProbe * 4], attempts).toBe(SMUDGE_TONE);
  expect(outcome.program?.pre.some(layer => layer.id.includes('_nearmiss_')), attempts).toBe(false);
});

it('a second call that is not cleaner is dropped, the paid draft stands, and there is never a third call', async () => {
  const { outcome: pending, dispatches } = run({ second: 'same' });
  const outcome = await pending;
  const attempts = attemptsOf(outcome);
  expect(dispatches, attempts).toHaveLength(2);
  expect(nearMissAttempts(outcome).map(a => a.outcome), attempts).toEqual(['superseded']);
  expect(executionOf(outcome)!.raster.data[smudgeProbe * 4]).toBe(SMUDGE_TONE);
});

it('a second call that repaints its whole crop writes only inside the leftover', async () => {
  const { outcome: pending, dispatches, source } = run({ second: 'spill' });
  const outcome = await pending;
  const attempts = attemptsOf(outcome);
  expect(dispatches, attempts).toHaveLength(2);
  const raster = executionOf(outcome)!.raster;
  for (let i = 0; i < mask.length; i++) {
    const x = i % size.width, y = Math.floor(i / size.width);
    const nearSmudge = x >= SMUDGE.x - 9 && x < SMUDGE.x + SMUDGE.width + 9 && y >= SMUDGE.y - 9 && y < SMUDGE.y + SMUDGE.height + 9;
    if (nearSmudge && mask[i]) continue;
    const px = Array.from(raster.data.subarray(i * 4, i * 4 + 4));
    if (mask[i]) expect(px, `paid pixel ${i}`).toEqual(inRect(SMUDGE, i) ? [SMUDGE_TONE, SMUDGE_TONE + 2, SMUDGE_TONE - 4, 255] : paidPx(i));
    else expect(px, `photo pixel ${i}`).toEqual(Array.from(source.data.subarray(i * 4, i * 4 + 4)));
  }
});

it.each([
  ['a protected-detail finding beside the leftover', [smudgeLeft, { ...smudgeRight, primitive: 'protected-detail' as const }]],
  ['an unboxed leftover', [smudgeLeft, { ...smudgeRight, box: null }]],
  ['a leftover over most of the paid zone', [smudgeLeft, { ...smudgeRight, box: toNorm({ x: 64, y: 100, width: 100, height: 40 }) }]],
  ['a minor finding only', [{ ...smudgeLeft, severity: 'minor' as const }, { ...smudgeRight, severity: 'minor' as const }]],
])('%s is not a near-miss: no second call', async (_name, findings) => {
  const { outcome: pending, dispatches } = run({ findings });
  const outcome = await pending;
  expect(dispatches, attemptsOf(outcome)).toHaveLength(1);
  expect(nearMissAttempts(outcome)).toEqual([]);
});
