import { describe, expect, it, vi } from 'vitest';
import type { Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import { scoreLayerCandidate } from '@/lib/automation/generalImage/measuredVerification';
import * as measuredVerification from '@/lib/automation/generalImage/measuredVerification';
import * as hallucination from '@/lib/automation/generalImage/generativeHallucination';
import * as draftSelection from './generatedDraftSelection';
import { measuredRemovalNeedsPaidPatch, measurePairwiseObjectRetention, measureRetainedMarkContour, paidPatchWins } from './paidPatchCompetition';

const width = 64, height = 64;
const roi = { x: 0, y: 0, width, height };
const core = new Uint8Array(width * height);
const alpha = new Uint8Array(core.length);
for (let y = 22; y < 42; y++) core.fill(255, y * width + 22, y * width + 42);
for (let y = 18; y < 46; y++) alpha.fill(255, y * width + 18, y * width + 46);
const band = alpha.map((a, i) => a && !core[i] ? 255 : 0);

function raster(pixel: (x: number, y: number, i: number) => readonly number[]): Raster {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < core.length; i++) data.set([...pixel(i % width, Math.floor(i / width), i), 255], i * 4);
  return { width, height, data };
}

it('keeps clean local texture when a flat pink patch replaces it and the old ring is covered', async () => {
  const louver = (y: number) => Array<number>(3).fill(Math.round(135 + 28 * Math.sin(y * Math.PI / 5)));
  const before = raster((_, y, i) => core[i] ? [215, 20, 30] : louver(y));
  const incumbent = raster((_, y) => louver(y));
  const paid = raster((_, y, i) => alpha[i] ? [168, 108, 108] : louver(y));
  const preferPaid = vi.fn()
    .mockResolvedValueOnce({ winner: 'B', ranking: ['B', 'A'], reason: 'Smooth.', defectBox: null })
    .mockResolvedValueOnce({ winner: 'A', ranking: ['A', 'B'], reason: 'Smooth.', defectBox: null });
  await expect(paidPatchWins({ before, incumbent, paid, matte: { roi, alpha, band, reliable: true }, core,
    layerId: 'mark', intent: 'Remove the mark.', rank: preferPaid, signal: new AbortController().signal }))
    .resolves.toEqual({ winner: 'local', rankCalls: 0, reason: 'residual-ink-chroma' });
  expect(preferPaid).not.toHaveBeenCalled();
});

it('does not escalate clean truth next to a real seam even when the donor refused', () => {
  const clean = raster(x => Array<number>(3).fill(x === 20 ? 25 : 140));
  const before = raster((x, _, i) => core[i] ? [215, 20, 30] : Array<number>(3).fill(x === 20 ? 25 : 140));
  const score = scoreLayerCandidate({ kind: 'removal', before, after: clean, matte: { roi, alpha: core, band, reliable: true } });
  expect(score.ringMatch!.gradientRatioError).toBeGreaterThan(0.45);
  expect(measuredRemovalNeedsPaidPatch({ before, incumbent: clean, matte: { roi, alpha: core, band, reliable: true }, core, donorRefused: true })).toBe(false);
});


it('rejects a paid patch that erases detail visible through a mark', async () => {
  const mark = new Uint8Array(width * height);
  for (let y = 29; y < 35; y++) mark.fill(255, y * width + 29, y * width + 35);
  const before = raster((x, y, i) => {
    const tone = x >= 31 && x < 33 && y >= 31 && y < 33 ? 160 : mark[i] ? 220 : 100;
    return [tone, tone, tone];
  });
  const paid = raster((_, __, i) => mark[i] ? [220, 220, 220] : [100, 100, 100]);
  const incumbent = raster(() => [100, 100, 100]);
  const matte = { roi, alpha, band, reliable: true };
  const landmark = { x: 28, y: 28, width: 8, height: 8 };
  expect(measureRetainedMarkContour(before, paid, mark)).toBeNull();
  expect(hallucination.measureGenerativeHallucination(before, paid, alpha, [landmark]))
    .toMatchObject({ landmarksChecked: 1, landmarksCorrupted: 0 });
  expect(hallucination.measureGenerativeHallucination(before, paid, alpha, [landmark], mark))
    .toMatchObject({ landmarksChecked: 1, landmarksCorrupted: 1 });

  // Isolate the landmark veto from independent removal-quality gates.
  const score = scoreLayerCandidate({ kind: 'removal', before, after: paid, matte });
  if (!score.ringMatch) throw new Error('Expected removal ring measurements.');
  const scoreSpy = vi.spyOn(measuredVerification, 'scoreLayerCandidate').mockReturnValue({
    ...score, passedHardChecks: true, compositeScore: 1,
    ringMatch: { ...score.ringMatch, ringPixels: 100, chromaResidual: 0, gradientRatioError: 0 },
  });
  const regressionSpy = vi.spyOn(measuredVerification, 'measureMarkRemovalRegression').mockReturnValue(null);
  const guardSpy = vi.spyOn(hallucination, 'measureGenerativeHallucination');
  const rank = vi.fn()
    .mockResolvedValueOnce({ winner: 'B', ranking: ['B', 'A'], reason: 'Clear.', defectBox: null })
    .mockResolvedValueOnce({ winner: 'A', ranking: ['A', 'B'], reason: 'Clear.', defectBox: null });
  try {
    await expect(paidPatchWins({ before, incumbent, paid, matte, core: mark, layerId: 'mark',
      intent: 'Remove the mark.', landmarks: [landmark], rank, signal: new AbortController().signal }))
      .resolves.toEqual({ winner: 'local', rankCalls: 0, reason: 'landmark-corrupted' });
    expect(guardSpy).toHaveBeenCalledTimes(1);
    expect(guardSpy.mock.results[0]?.value).toMatchObject({ landmarksChecked: 1, landmarksCorrupted: 1 });
    expect(rank).not.toHaveBeenCalled();
  } finally {
    scoreSpy.mockRestore();
    regressionSpy.mockRestore();
    guardSpy.mockRestore();
  }
});

it('escalates a grounded chroma sliver without a retained boundary contour', () => {
  const ground = (i: number) => core[i] ? [195, 65, 65] : [110, 110, 170];
  const before = raster((_, __, i) => ground(i));
  const sliver = raster((x, y) => x === 26 && y >= 25 && y < 37 ? [170, 110, 110] : [110, 110, 170]);
  const clean = raster(() => [110, 110, 170]);
  const candidateMatte = { roi, alpha: core, band, reliable: true };
  expect(measureRetainedMarkContour(before, sliver, core, true)).toBe(0);
  const evidence = { before, matte: candidateMatte, core, donorRefused: false };
  expect(measuredRemovalNeedsPaidPatch({ ...evidence, incumbent: sliver })).toBe(true);
  expect(measuredRemovalNeedsPaidPatch({ ...evidence, incumbent: clean })).toBe(false);
  console.info('Measured chroma sliver reached=2 triggered=1 adversarialRejected=1');
});

it('requires two opposing supported edges for flux escalation', () => {
  const rail = (y: number) => y % 14 < 7 ? 55 : 175;
  const before = raster((_, y, i) => {
    const tone = rail(y) + (core[i] ? 8 : 0);
    return [tone, tone, tone];
  });
  const broken = raster((_, y, i) => Array<number>(3).fill(core[i] ? 115 : rail(y)));
  const oneSided = raster((x, y, i) => Array<number>(3).fill(core[i] && x < 29 ? 115 : rail(y)));
  const clean = raster((_, y) => Array<number>(3).fill(rail(y)));
  const evidence = { before, matte: { roi, alpha: core, band, reliable: true }, core, donorRefused: false };
  expect(measureRetainedMarkContour(before, broken, core, true)).toBeNull();
  expect(measuredRemovalNeedsPaidPatch({ ...evidence, incumbent: broken })).toBe(true);
  expect(measuredRemovalNeedsPaidPatch({ ...evidence, incumbent: oneSided })).toBe(false);
  expect(measuredRemovalNeedsPaidPatch({ ...evidence, incumbent: clean })).toBe(false);
  console.info('Measured two-sided flux reached=3 triggered=1 adversarialRejected=2');
});

it('selects a measurably better paid patch at $0 without asking a visual ranker', async () => {
  const W = 96, H = 96;
  const box = (x0: number, x1: number) => {
    const mask = new Uint8Array(W * H);
    for (let y = x0; y < x1; y++) mask.fill(255, y * W + x0, y * W + x1);
    return mask;
  };
  const bigAlpha = box(28, 68);
  const bigCore = box(32, 64);
  const make = (pixel: (x: number, y: number, i: number) => readonly number[]): Raster => {
    const data = new Uint8Array(W * H * 4);
    for (let i = 0; i < W * H; i++) data.set([...pixel(i % W, Math.floor(i / W), i), 255], i * 4);
    return { width: W, height: H, data };
  };
  const substrate = (x: number, y: number) => Array<number>(3).fill((y % 12 < 6 ? 115 : 178) + ((x * 37 + y * 71) % 5) - 2);
  const before = make((x, y, i) => bigCore[i] ? [220, 42, 42] : substrate(x, y));
  const incumbent = make((x, y, i) => bigAlpha[i] ? [146, 146, 146] : substrate(x, y));
  const paid = make((x, y) => substrate(x, y));
  const preferLocal = vi.fn().mockResolvedValue({ winner: 'A', ranking: ['A', 'B'], reason: 'Local.', defectBox: null });
  await expect(paidPatchWins({ before, incumbent, paid, matte: { roi: { x: 0, y: 0, width: W, height: H }, alpha: bigAlpha,
    band: new Uint8Array(W * H), reliable: true }, core: bigCore, layerId: 'mark', intent: 'Remove the mark.',
  rank: preferLocal, signal: new AbortController().signal })).resolves.toEqual({ winner: 'paid', rankCalls: 0, reason: 'paid-measurably-better' });
  expect(preferLocal).not.toHaveBeenCalled();
});

describe('a local draft that kept the object loses to a clean paid patch on a soft margin', () => {
  // A white cable loop across striped wood; the matte covers the cable and its cast shadow's reach.
  const W = 120, H = 96;
  const noise = (seed: number) => {
    let state = seed >>> 0;
    return () => ((state = (state * 1664525 + 1013904223) >>> 0) / 2 ** 32 - 0.5) * 12;
  };
  const woodGrain = noise(5);
  const wood = Array.from({ length: W * H }, (_, i) => 120 + 18 * Math.sin(Math.floor(i / W) * 0.7) + woodGrain());
  const onCable = (x: number, y: number) => Math.abs(Math.hypot(x - 60, y - 48) - 26) <= 3;
  const cableCore = new Uint8Array(W * H), zone = new Uint8Array(W * H);
  for (let i = 0; i < W * H; i++) {
    const x = i % W, y = Math.floor(i / W);
    if (onCable(x, y)) cableCore[i] = 255;
    if (Math.abs(Math.hypot(x - 60, y - 48) - 26) <= 9) zone[i] = 255;
  }
  const make = (pixel: (i: number) => readonly number[]): Raster => {
    const data = new Uint8Array(W * H * 4);
    for (let i = 0; i < W * H; i++) data.set([...pixel(i).map(v => Math.max(0, Math.min(255, Math.round(v)))), 255], i * 4);
    return { width: W, height: H, data };
  };
  const tone = (v: number) => [v + 20, v, v - 25];
  const before = make(i => cableCore[i] ? [236, 236, 230] : tone(wood[i]!));
  /** A fill with its own grain inside the zone; `ghost` keeps that share of the cable. */
  const fill = (seed: number, ghost: number, where: (x: number) => boolean = () => true) => {
    const grain = noise(seed);
    return make(i => {
      const base = zone[i] ? tone(120 + 18 * Math.sin(Math.floor(i / W) * 0.7) + grain()) : tone(wood[i]!);
      return cableCore[i] && where(i % W) ? base.map((v, c) => v + ghost * ([236, 236, 230][c]! - v)) : base;
    });
  };
  const roiAll = { x: 0, y: 0, width: W, height: H };
  const matte = { roi: roiAll, alpha: zone, band: new Uint8Array(W * H), reliable: true };
  // The live L6 case: integrity checks passed, the quality margin did not, and the outline measure read nothing.
  const softMargin = () => vi.spyOn(draftSelection, 'evaluateGeneratedVsLocalDraft').mockImplementation(() => {
    const signals = { retainedContour: null } as unknown as draftSelection.TruthFreeDraftSignals;
    return { winner: 'local', reason: 'no-measurable-improvement', improvement: 0, local: signals, paid: signals,
      localCandidateScore: {} as never, paidCandidateScore: {} as never };
  });
  const run = (incumbent: Raster, paid: Raster) => paidPatchWins({ before, incumbent, paid, matte, core: cableCore,
    layerId: 'cable', intent: 'Remove the cable.', signal: new AbortController().signal });

  it('delivers the paid patch when the local fill still shows the cable at 15%', async () => {
    const spy = softMargin();
    try {
      const local = fill(11, 0.15), paid = fill(23, 0);
      const retention = measurePairwiseObjectRetention(before, local, paid, roiAll, cableCore)!;
      expect(retention.local.share).toBeGreaterThan(0.1);
      expect(retention.paid.cosine).toBeLessThan(0.2);
      const result = await run(local, paid);
      expect(result.winner).toBe('paid');
      expect(result.reason).toMatch(/^object-retained-locally/);
      expect(spy).toHaveBeenCalledTimes(1);
    } finally { spy.mockRestore(); }
  });

  it('keeps the local draft when both fills are clean, or when the paid one is the ghost', async () => {
    const spy = softMargin();
    try {
      await expect(run(fill(11, 0), fill(23, 0))).resolves.toMatchObject({ winner: 'local', reason: 'no-measurable-improvement' });
      await expect(run(fill(11, 0), fill(23, 0.15))).resolves.toMatchObject({ winner: 'local', reason: 'no-measurable-improvement' });
      // Each draft keeps a different part of the cable: neither is the clean one, so the soft margin stands.
      await expect(run(fill(11, 0.3, x => x < 60), fill(23, 0.3, x => x >= 60)))
        .resolves.toMatchObject({ winner: 'local', reason: 'no-measurable-improvement' });
    } finally { spy.mockRestore(); }
  });
});

// Live check 14 (sneaker): the review-finding paid patch was clean, the local LaMa fill was a dark blotch over half the
// sticker area, and the quality margin kept the local draft ("no-measurable-improvement").
describe('local interior blotch on a quality tie', () => {
  const hash = (i: number, seed: number) => ((Math.imul(i + seed * 7919, 2654435761) >>> 0) % 13) - 6;
  const card = (i: number, seed: number) => { const t = 150 + hash(i, seed); return [t, t - 22, t - 52]; };
  // A red sticker whose offset from the card has zero mean over the channels: a grey darkening does not project on it,
  // so the pairwise object-retention read stays out of the way (as it did live).
  const before = raster((_, __, i) => core[i] ? card(i, 0).map((v, c) => v + [64, -30, -34][c]!) : card(i, 0));
  const clean = (seed: number) => raster((_, __, i) => card(i, alpha[i] ? seed : 0));
  /** A smooth dark (or bright) bump centred in the fill, `depth` levels at its core, clear of the matte edge. */
  const blotch = (seed: number, depth: number) => raster((x, y, i) => {
    const c = card(i, alpha[i] ? seed : 0);
    const k = Math.max(0, Math.min(1, 1.6 * (1 - Math.hypot(x - 32, y - 32) / 18)));
    return alpha[i] ? c.map(v => Math.round(v - depth * k)) : c;
  });
  const matte = { roi, alpha, band, reliable: true };
  const tie = (improvement: number) => vi.spyOn(draftSelection, 'evaluateGeneratedVsLocalDraft').mockImplementation(() => {
    const signals = { retainedContour: null } as unknown as draftSelection.TruthFreeDraftSignals;
    return { winner: 'local', reason: 'no-measurable-improvement', improvement, local: signals, paid: signals,
      localCandidateScore: {} as never, paidCandidateScore: {} as never };
  });
  // Local and paid fills share one grain, so the drafts differ only by the blotch.
  const run = (incumbent: Raster, paid: Raster) => paidPatchWins({ before, incumbent, paid, matte, core,
    layerId: 'sticker', intent: 'Remove the sticker.', signal: new AbortController().signal });

  it('delivers the clean paid patch over a local fill that left a dark blotch', async () => {
    const spy = tie(0.002);
    try {
      await expect(run(blotch(1, 24), clean(1))).resolves.toMatchObject({ winner: 'paid', reason: expect.stringMatching(/^local-interior-blotch/) });
      await expect(run(blotch(1, -24), clean(1)), 'a bright blotch is the same defect')
        .resolves.toMatchObject({ winner: 'paid', reason: expect.stringMatching(/^local-interior-blotch/) });
    } finally { spy.mockRestore(); }
  });

  it('does not fire when the paid patch scored worse, when both are clean, when the paid patch is blotchy, or on a shared blotch', async () => {
    const worse = tie(-0.01);
    try {
      await expect(run(blotch(1, 24), clean(1))).resolves.toMatchObject({ winner: 'local', reason: 'no-measurable-improvement' });
    } finally { worse.mockRestore(); }
    const spy = tie(0.002);
    try {
      await expect(run(clean(2), clean(1))).resolves.toMatchObject({ winner: 'local', reason: 'no-measurable-improvement' });
      // A blotchy paid patch never wins on this rule (the pairwise retention read decides that pair on its own).
      expect((await run(clean(1), blotch(1, 24))).reason).not.toMatch(/local-interior-blotch/);
      await expect(run(blotch(1, 24), blotch(1, 22)), 'a shared blotch is the surface, not the local fill')
        .resolves.toMatchObject({ winner: 'local', reason: 'no-measurable-improvement' });
    } finally { spy.mockRestore(); }
  });
});

// Live check 15 (sneaker): the witness flagged the local draft (tonal ring 33%), the witness call's paid patch came back
// clean under the same witness and passed every hard check, and the comparison kept the ringed local draft on the margin.
describe('witness-flagged local draft on a quality tie', () => {
  const before = raster((_, __, i) => core[i] ? [200, 40, 40] : [140, 120, 100]);
  const draft = (tone: number) => raster(() => [tone, tone - 20, tone - 40]);
  const matte = { roi, alpha, band, reliable: true };
  const tie = () => vi.spyOn(draftSelection, 'evaluateGeneratedVsLocalDraft').mockImplementation(() => {
    const signals = { retainedContour: null } as unknown as draftSelection.TruthFreeDraftSignals;
    return { winner: 'local', reason: 'no-measurable-improvement', improvement: 0.001, local: signals, paid: signals,
      localCandidateScore: {} as never, paidCandidateScore: {} as never };
  });
  const run = (localWitnessDefects?: readonly string[]) => paidPatchWins({ before, incumbent: draft(140), paid: draft(141), matte, core,
    layerId: 'sticker', intent: 'Remove the sticker.', signal: new AbortController().signal, ...(localWitnessDefects ? { localWitnessDefects } : {}) });

  it('delivers the paid patch the witness calls clean over the local draft it flagged', async () => {
    const spy = tie();
    try {
      await expect(run(['tonal-ring'])).resolves.toEqual({ winner: 'paid', rankCalls: 0, reason: 'local-witness-defect (tonal-ring)' });
    } finally { spy.mockRestore(); }
  });

  it('keeps the local draft without that witness reading, and never overrides a hard rejection', async () => {
    const spy = tie();
    try {
      await expect(run()).resolves.toMatchObject({ winner: 'local', reason: 'no-measurable-improvement' });
      await expect(run([])).resolves.toMatchObject({ winner: 'local', reason: 'no-measurable-improvement' });
    } finally { spy.mockRestore(); }
    const hard = vi.spyOn(draftSelection, 'evaluateGeneratedVsLocalDraft').mockImplementation(() => {
      const signals = { retainedContour: null } as unknown as draftSelection.TruthFreeDraftSignals;
      return { winner: 'local', reason: 'hard-check-failed', improvement: 0.2, local: signals, paid: signals,
        localCandidateScore: {} as never, paidCandidateScore: {} as never };
    });
    try {
      await expect(run(['tonal-ring'])).resolves.toMatchObject({ winner: 'local', reason: 'hard-check-failed' });
    } finally { hard.mockRestore(); }
  });
});
