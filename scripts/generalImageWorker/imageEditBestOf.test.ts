import { Buffer } from 'node:buffer';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageImageServiceDescriptor, type GeneralImagePixels, type GeneralImageServiceRequest, type GeneralImageServiceResult } from '@/lib/automation/generalImage/types';
import { ImageServiceFailure } from './imageServiceFailure';
import { createImageEditBestOfService, IMAGE_EDIT_BEST_OF_STRAGGLER_REASON, type ImageEditBestOfArmReport, imageEditArmStatus, imageEditBestOfDescriptor, imageEditBestOfPresentation, imageEditBestOfPrompts, imageEditBestOfTargets, measureImageEditArm, runImageEditBestOf, type ImageEditBestOfRanker, type ImageEditBestOfReport } from './imageEditBestOf';

const arm: GeneralImageImageServiceDescriptor = { provider: 'gemini', model: 'gemini-nano-banana-2.1', maxCostMicrosPerCall: 1_500_000, executionRevision: 'gemini-image-jpeg-full-frame-v3' };
const configuration = { arms: 3, rankCeilingMicros: 20_000 };
const bundle = imageEditBestOfDescriptor(arm, configuration);
const solid = (value: number, width = 4, height = 4): GeneralImagePixels => ({ width, height, rgbaBase64: Buffer.alloc(width * height * 4, value).toString('base64') });
const source = { id: 'source', name: 'source', role: 'source' as const, ...solid(100) };
const request: GeneralImageServiceRequest = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-1', intentEpoch: 0, prompt: 'Relight the chair with warm evening sun.', source, mask: null, maxCostMicros: bundle.maxCostMicrosPerCall, imageService: bundle };
const result = (pixels: GeneralImagePixels, charged = 1_500_000): GeneralImageServiceResult => ({ pixels, summary: 'External image-edit candidate received.', measurements: { sourceWidth: 4 }, chargedMicros: charged, costStatus: 'upper-bound' });
const signal = new AbortController().signal;
function ranker(order: number[] | Error, charged = 9_000, edgeDefects?: boolean[]): ImageEditBestOfRanker & { rank: ReturnType<typeof vi.fn> } {
  return { ceilingMicros: 20_000, rank: vi.fn(async () => { if (order instanceof Error) throw order; return { order, chargedMicros: charged, costStatus: 'reported' as const, ...(edgeDefects ? { edgeDefects } : {}) }; }) };
}

describe('best-of image edit descriptor and prompts', () => {
  it('derives one bundle ceiling covering every arm plus ranking', () => {
    expect(bundle).toEqual({ provider: 'gemini', model: 'gemini-nano-banana-2.1', maxCostMicrosPerCall: 4_520_000, executionRevision: 'gemini-image-jpeg-full-frame-v3-best-of-3-ranked-v1' });
    expect(imageEditBestOfDescriptor(arm, { arms: 2, rankCeilingMicros: 0 }).executionRevision).toBe('gemini-image-jpeg-full-frame-v3-best-of-2-v1');
    expect(() => imageEditBestOfDescriptor(arm, { arms: 4, rankCeilingMicros: 0 })).toThrow();
    expect(() => imageEditBestOfDescriptor(arm, { arms: 1, rankCeilingMicros: 0 })).toThrow();
  });
  it('keeps the planner prompt verbatim as arm one and differentiates later arms', () => {
    const prompts = imageEditBestOfPrompts('Recolor the truck deep blue.', 3);
    expect(prompts).toHaveLength(3);
    expect(prompts[0]).toBe('Recolor the truck deep blue.');
    expect(new Set(prompts).size).toBe(3);
    expect(prompts.slice(1).every(prompt => prompt.startsWith('Recolor the truck deep blue. Rendering emphasis'))).toBe(true);
    expect(imageEditBestOfPrompts('x'.repeat(3990), 3)).toEqual(['x'.repeat(3990)]);
  });
  it('measures change only inside the effective support', () => {
    const mask = { width: 4, height: 4, rgbaBase64: Buffer.from(Array.from({ length: 64 }, (_, i) => i < 32 && i % 4 === 3 ? 255 : 0)).toString('base64') };
    const after = Buffer.alloc(64, 100); for (let i = 0; i < 32; i += 4) after[i] = 200;
    expect(measureImageEditArm(source, mask, { width: 4, height: 4, rgbaBase64: after.toString('base64') })).toEqual({ changedFraction: 1, meanAbsDelta: 100, supportPixels: 8, targetPixels: 8, targetChanged: 8, outsideChanged: 0 });
    expect(measureImageEditArm(source, null, solid(100, 2, 2))).toBeNull();
  });
});

describe('runImageEditBestOf', () => {
  it('fans one request into three differentiated arm calls and returns the vision-ranked winner at the summed charge', async () => {
    const armImageEdit = vi.fn(async (_request: GeneralImageServiceRequest, _signal: AbortSignal, index: number) => result(solid(110 + index * 10)));
    const rank = ranker([2, 0, 1]);
    let report: ImageEditBestOfReport | null = null;
    const output = await runImageEditBestOf({ request, bundle, arm, configuration, armImageEdit, ranker: rank, signal, onReport: value => { report = value; } });
    const presented = report!.ranking!.presentedOrder, winner = presented[2]!;
    expect([...presented].sort()).toEqual([0, 1, 2]);
    expect(rank.rank.mock.calls[0]![0].candidates).toEqual(presented.map(index => solid(110 + index * 10)));
    expect(armImageEdit).toHaveBeenCalledTimes(3);
    const sent = armImageEdit.mock.calls.map(([armRequest]) => armRequest);
    expect(sent.every(armRequest => armRequest.maxCostMicros === 1_500_000 && JSON.stringify(armRequest.imageService) === JSON.stringify(arm))).toBe(true);
    expect(new Set(sent.map(armRequest => armRequest.prompt)).size).toBe(3);
    expect(rank.rank).toHaveBeenCalledTimes(1);
    expect(output.pixels).toEqual(solid(110 + winner * 10));
    expect(output.chargedMicros).toBe(3 * 1_500_000 + 9_000);
    expect(output.chargedMicros).toBeLessThanOrEqual(bundle.maxCostMicrosPerCall);
    expect(output.costStatus).toBe('upper-bound');
    expect(output.measurements).toMatchObject({ sourceWidth: 4, bestOfArms: 3, bestOfValidArms: 3, bestOfChosenArm: winner + 1, bestOfVisionRanked: 1 });
    expect(output.summary).toContain(`Best of 3 independent renderings; rendering ${winner + 1} chosen by vision ranking.`);
    expect(report!.ranking?.order).toEqual([2, 0, 1].map(index => presented[index]));
  });
  it('presents arms in a reproducible content-seeded order and maps the ranking back to arms', async () => {
    const chosen = new Set<number>();
    for (let base = 0; base < 12; base++) {
      let report: ImageEditBestOfReport | null = null;
      const rank = ranker([0, 1, 2], 9_000, [true, false, false]);
      const output = await runImageEditBestOf({ request, bundle, arm, configuration, ranker: rank, signal, onReport: value => { report = value; }, armImageEdit: async (_r, _s, index) => result(solid(110 + base + index * 20)) });
      const presented = report!.ranking!.presentedOrder;
      expect(presented).toEqual(imageEditBestOfPresentation([0, 1, 2].map(index => solid(110 + base + index * 20))));
      expect(report!.ranking!.order).toEqual(presented);
      expect(report!.ranking!.edgeDefects).toEqual([true, false, false]);
      // The top-ranked arm has edge defects and a clean applied arm remains, so the next one is chosen.
      expect(report!.ranking!.edgeDefectsDropped).toEqual([presented[0]]);
      expect(report!.chosenArm).toBe(presented[1]);
      expect(output.pixels).toEqual(solid(110 + base + presented[1]! * 20));
      chosen.add(report!.chosenArm);
    }
    expect(chosen.size).toBeGreaterThan(1);
  });
  it('returns the summed charge without the chosen arm’s usage or reservation', async () => {
    const usage = { textInputTokens: 41, imageInputTokens: 1120, cachedTextInputTokens: 0, cachedImageInputTokens: 0, imageOutputTokens: 1120 };
    const output = await runImageEditBestOf({ request, bundle, arm, configuration, signal, ranker: ranker([0, 1, 2]),
      armImageEdit: async (_r, _s, index) => ({ ...result(solid(110 + index * 10), 41_942), costStatus: 'actual', usage, reservedMicros: arm.maxCostMicrosPerCall }),
    });
    expect(output).toMatchObject({ chargedMicros: 3 * 41_942 + 9_000, costStatus: 'upper-bound' });
    expect(output).not.toHaveProperty('usage');
    expect(output).not.toHaveProperty('reservedMicros');
  });
  it('records the presented order when ranking fails and keeps the first valid arm', async () => {
    let report: ImageEditBestOfReport | null = null;
    const output = await runImageEditBestOf({ request, bundle, arm, configuration, ranker: ranker(Object.assign(new Error('x'), { chargedMicros: 20_000, reason: 'usage-invalid' })), signal, onReport: value => { report = value; }, armImageEdit: async (_r, _s, index) => result(solid(110 + index)) });
    expect(output.pixels).toEqual(solid(110));
    expect(report).toMatchObject({ selection: 'measurement-fallback', chosenArm: 0, rankingFailure: 'usage-invalid', ranking: null });
    expect([...report!.presentedOrder!].sort()).toEqual([0, 1, 2]);
  });
  it('ranks the two valid arms when one arm is rejected after dispatch', async () => {
    let report: ImageEditBestOfReport | null = null;
    const rank = ranker([1, 0]);
    const output = await runImageEditBestOf({ request, bundle, arm, configuration, ranker: rank, signal, onReport: value => { report = value; }, armImageEdit: async (_r, _s, index) => {
      if (index === 1) throw new ImageServiceFailure('rate', 'sent');
      return result(solid(110 + index * 10));
    } });
    expect(rank.rank.mock.calls[0]![0].candidates).toHaveLength(2);
    expect(report!.arms.map(entry => entry.status)).toEqual(['valid', 'failed', 'valid']);
    expect(report!.selection).toBe('vision-ranking');
    expect(report!.chosenArm).toBe(report!.ranking!.presentedOrder[1]);
    expect(output.pixels).toEqual(solid(110 + report!.chosenArm * 10));
    expect(output.chargedMicros).toBe(3 * 1_500_000 + 9_000);
  });
  it('fails closed to the first measurably changed arm when ranking fails, still charging the ranking hold', async () => {
    const output = await runImageEditBestOf({ request, bundle, arm, configuration, armImageEdit: async (_r, _s, index) => result(solid(index === 0 ? 100 : 120 + index)), ranker: ranker(Object.assign(new Error('x'), { chargedMicros: 20_000, reason: 'invalid-json' })), signal });
    expect(output.pixels).toEqual(solid(121));
    expect(output.chargedMicros).toBe(4_520_000);
    expect(output.measurements.bestOfVisionRanked).toBe(0);
  });
  it('skips ranking when only one arm changed measurably and charges nothing for not-sent arms', async () => {
    const rank = ranker([0, 1]);
    const output = await runImageEditBestOf({ request, bundle, arm, configuration, ranker: rank, signal, armImageEdit: async (_r, _s, index) => {
      if (index === 1) throw new ImageServiceFailure('input', 'notSent');
      return result(solid(index === 0 ? 100 : 150));
    } });
    expect(rank.rank).not.toHaveBeenCalled();
    expect(output.pixels).toEqual(solid(150));
    expect(output.chargedMicros).toBe(3_000_000);
  });
  it('treats an invalid ranking order as a fallback, never as a choice', async () => {
    const output = await runImageEditBestOf({ request, bundle, arm, configuration, ranker: ranker([0, 0, 1]), signal, armImageEdit: async (_r, _s, index) => result(solid(110 + index)) });
    expect(output.pixels).toEqual(solid(110));
    expect(output.measurements.bestOfVisionRanked).toBe(0);
  });
  it('reports and rethrows the most severe arm failure when no arm returns', async () => {
    const billing = new ImageServiceFailure('billing', 'sent');
    const onReport = vi.fn();
    await expect(runImageEditBestOf({ request, bundle, arm, configuration, signal, onReport, armImageEdit: async (_r, _s, index) => { throw index === 1 ? billing : index === 2 ? new ImageServiceFailure('input', 'notSent') : new ImageServiceFailure('rate', 'sent'); } })).rejects.toBe(billing);
    expect(onReport).toHaveBeenCalledTimes(1);
    expect(onReport.mock.calls[0]![0]).toMatchObject({ chosenArm: -1, selection: 'none', ranking: null, rankingFailure: null, chargedMicros: 3_000_000 });
    expect(onReport.mock.calls[0]![0].arms.map((entry: { status: string; failure?: { kind: string } }) => `${entry.status}:${entry.failure?.kind}`)).toEqual(['failed:rate', 'failed:billing', 'failed:input']);
  });
  it('preserves a runner guard refusal object when every arm is refused', async () => {
    const refusal = Object.assign(new ImageServiceFailure('input', 'notSent'), { runnerGuardRefusal: true, postSpend: false });
    await expect(runImageEditBestOf({ request, bundle, arm, configuration, signal, armImageEdit: async () => { throw refusal; } })).rejects.toBe(refusal);
  });
  it('refuses a request whose hold or descriptor is not the admitted bundle before any arm dispatch', async () => {
    const armImageEdit = vi.fn();
    await expect(runImageEditBestOf({ request: { ...request, maxCostMicros: 1_500_000 }, bundle, arm, configuration, signal, armImageEdit })).rejects.toMatchObject({ kind: 'input', dispatch: 'notSent' });
    await expect(runImageEditBestOf({ request: { ...request, imageService: arm }, bundle, arm, configuration, signal, armImageEdit })).rejects.toMatchObject({ dispatch: 'notSent' });
    await expect(runImageEditBestOf({ request, bundle, arm, configuration, signal, armImageEdit, ranker: { ceilingMicros: 30_000, rank: vi.fn() } })).rejects.toMatchObject({ dispatch: 'notSent' });
    expect(armImageEdit).not.toHaveBeenCalled();
  });
});

describe('best-of target change, drift and the applied flag', () => {
  // A 40 x 40 frame; the target is the 8 x 8 box at (4, 4). Paint changes a pixel set to 200.
  const frame = (paint: (x: number, y: number) => boolean): GeneralImagePixels => {
    const bytes = Buffer.alloc(40 * 40 * 4, 100);
    for (let y = 0; y < 40; y++) for (let x = 0; x < 40; x++) if (paint(x, y)) bytes.fill(200, (y * 40 + x) * 4, (y * 40 + x) * 4 + 3);
    return { width: 40, height: 40, rgbaBase64: bytes.toString('base64') };
  };
  const input = { id: 'source', name: 'source', role: 'source' as const, ...frame(() => false) };
  const targeted = { ...request, source: input, targetRects: [{ x: 4, y: 4, width: 8, height: 8 }] } as GeneralImageServiceRequest;
  const atTarget = (x: number, y: number) => x >= 4 && x < 12 && y >= 4 && y < 12;
  const farAway = (count: number) => (x: number, y: number) => y === 39 && x < count;
  it('reads target rectangles defensively and falls back to the support bounds, then the frame', () => {
    expect(imageEditBestOfTargets(targeted)).toEqual({ rects: [{ x: 4, y: 4, width: 8, height: 8 }], requested: true });
    expect(imageEditBestOfTargets({ ...targeted, targetRects: [{ x: -3.5, y: 30, width: 50, height: 'tall' }, { x: 38.2, y: 38.2, width: 9, height: 9 }] } as unknown as GeneralImageServiceRequest)).toEqual({ rects: [{ x: 38, y: 38, width: 2, height: 2 }], requested: true });
    const maskBytes = Buffer.alloc(40 * 40 * 4); for (let y = 20; y < 22; y++) for (let x = 10; x < 15; x++) maskBytes[(y * 40 + x) * 4 + 3] = 255;
    const mask = { id: 'mask', name: 'mask', role: 'mask' as const, width: 40, height: 40, rgbaBase64: maskBytes.toString('base64') };
    expect(imageEditBestOfTargets({ ...request, source: input, mask })).toEqual({ rects: [{ x: 10, y: 20, width: 5, height: 2 }], requested: false });
    expect(imageEditBestOfTargets({ ...request, source: input })).toEqual({ rects: [{ x: 0, y: 0, width: 40, height: 40 }], requested: false });
  });
  it('counts change near the targets and well clear of them, and floors the target change at 16 pixels', () => {
    const targets = imageEditBestOfTargets(targeted).rects;
    const measured = measureImageEditArm(input, null, frame((x, y) => atTarget(x, y) || farAway(10)(x, y)), targets)!;
    expect(measured).toMatchObject({ targetPixels: 64, targetChanged: 64, outsideChanged: 10 });
    expect(imageEditArmStatus(measured, true)).toBe('valid');
    const sparse = measureImageEditArm(input, null, frame((x, y) => y === 4 && x >= 4 && x < 19), targets)!;
    expect(sparse.targetChanged).toBe(8 + 6);
    expect(imageEditArmStatus(sparse, true)).toBe('no-visible-change');
    expect(imageEditArmStatus({ ...sparse, targetChanged: 16 }, true)).toBe('valid');
  });
  it('marks an arm whose change away from the requested targets exceeds twice its target change as drift', () => {
    const targets = imageEditBestOfTargets(targeted).rects;
    const drifting = measureImageEditArm(input, null, frame((x, y) => (atTarget(x, y) && y < 6) || farAway(33)(x, y)), targets)!;
    expect(drifting).toMatchObject({ targetChanged: 16, outsideChanged: 33 });
    expect(imageEditArmStatus(drifting, true)).toBe('drift');
    expect(imageEditArmStatus({ ...drifting, outsideChanged: 32 }, true)).toBe('valid');
    // Without requested targets the support bounds stand in, so nothing is "away" and drift is never judged.
    expect(imageEditArmStatus(drifting, false)).toBe('valid');
  });
  it('never chooses an arm the ranker flags as not applying the change, and returns the input when none did', async () => {
    const arms = [frame(atTarget), frame((x, y) => atTarget(x, y) && x < 10), frame((x, y) => atTarget(x, y) && y < 10)];
    const armImageEdit = async (_r: GeneralImageServiceRequest, _s: AbortSignal, index: number) => result(arms[index]!);
    const flagged = (applied: boolean[]): ImageEditBestOfRanker => ({ ceilingMicros: 20_000, rank: vi.fn(async (input: { targets?: unknown }) => {
      expect(input.targets).toEqual([{ x: 4, y: 4, width: 8, height: 8 }]);
      return { order: [0, 1, 2], chargedMicros: 9_000, costStatus: 'reported' as const, appliedRequestedChange: applied };
    }) });
    let report: ImageEditBestOfReport | null = null;
    const partly = await runImageEditBestOf({ request: targeted, bundle, arm, configuration, armImageEdit, ranker: flagged([false, true, false]), signal, onReport: value => { report = value; } });
    expect(report!.selection).toBe('vision-ranking');
    expect(report!.chosenArm).toBe(report!.ranking!.presentedOrder[1]);
    expect(report!.ranking!.appliedRequestedChange).toEqual([false, true, false]);
    expect(partly.pixels).toEqual(arms[report!.chosenArm]);
    const none = await runImageEditBestOf({ request: targeted, bundle, arm, configuration, armImageEdit, ranker: flagged([false, false, false]), signal, onReport: value => { report = value; } });
    expect(report).toMatchObject({ selection: 'none-acceptable', chosenArm: -1 });
    expect(none.pixels).toEqual({ width: 40, height: 40, rgbaBase64: input.rgbaBase64 });
    expect(none).toMatchObject({ chargedMicros: 3 * 1_500_000 + 9_000, costStatus: 'upper-bound', measurements: { bestOfArms: 3, bestOfValidArms: 3, bestOfChosenArm: 0, bestOfVisionRanked: 1 } });
    expect(none.summary).toContain('no rendering applied the requested change inside the target');
  });
  it('returns the input pixels instead of throwing when every returned arm is a no-op', async () => {
    let report: ImageEditBestOfReport | null = null;
    const output = await runImageEditBestOf({ request: targeted, bundle, arm, configuration, signal, onReport: value => { report = value; }, armImageEdit: async (_r, _s, index) => {
      if (index === 2) throw new ImageServiceFailure('rate', 'sent');
      return result(frame((x, y) => x === 30 && y === 30));
    } });
    expect(report!.arms.map(entry => entry.status)).toEqual(['no-visible-change', 'no-visible-change', 'failed']);
    expect(report).toMatchObject({ selection: 'none-acceptable', chosenArm: -1 });
    expect(output.pixels.rgbaBase64).toBe(input.rgbaBase64);
    expect(output.chargedMicros).toBe(4_500_000);
  });
});

describe('best-of straggler cutoff', () => {
  afterEach(() => vi.useRealTimers());
  it('aborts an arm that never returns at 1.5x the slowest valid arm, reports it failed and keeps its hold', async () => {
    vi.useFakeTimers();
    const signals: AbortSignal[] = [];
    const rank = ranker([1, 0]);
    let report: ImageEditBestOfReport | null = null, settled = false;
    const running = runImageEditBestOf({ request, bundle, arm, configuration, ranker: rank, signal, onReport: value => { report = value; }, armImageEdit: (_r, armSignal, index) => {
      signals[index] = armSignal;
      if (index === 2) return new Promise(() => undefined);
      return new Promise(resolve => setTimeout(() => resolve(result(solid(110 + index * 10))), index === 0 ? 10_000 : 20_000));
    } }).then(value => { settled = true; return value; });
    await vi.advanceTimersByTimeAsync(29_999);
    expect(settled).toBe(false);
    expect(signals[2]!.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    const output = await running;
    expect(signals[2]!.aborted).toBe(true);
    expect(signals[2]!.reason).toBeInstanceOf(DOMException);
    expect((signals[2]!.reason as DOMException).message).toBe(IMAGE_EDIT_BEST_OF_STRAGGLER_REASON);
    expect((signals[2]!.reason as DOMException).name).toBe('AbortError');
    expect(IMAGE_EDIT_BEST_OF_STRAGGLER_REASON).toBe('best-of-straggler-cutoff');
    expect(signals[0]!.aborted).toBe(false);
    expect(report!.arms[2]).toMatchObject({ status: 'failed', chargedMicros: 1_500_000, failure: { kind: 'straggler-cutoff' } });
    expect(rank.rank).toHaveBeenCalledTimes(1);
    expect(output.chargedMicros).toBe(3 * 1_500_000 + 9_000);
    expect(output.costStatus).toBe('upper-bound');
  });
  it('caps the grace at 30 s past the slowest valid arm and ignores a non-cooperative arm that resolves late', async () => {
    vi.useFakeTimers();
    let lateResolved = false;
    let report: ImageEditBestOfReport | null = null, settled = false;
    const running = runImageEditBestOf({ request, bundle, arm, configuration, signal, onReport: value => { report = value; }, armImageEdit: (_r, _s, index) => new Promise(resolve => {
      // Arm 2 ignores its abort signal and only resolves after five minutes.
      setTimeout(() => { if (index === 2) lateResolved = true; resolve(result(solid(110 + index * 10))); }, index === 2 ? 300_000 : 80_000 + index * 20_000);
    }) }).then(value => { settled = true; return value; });
    await vi.advanceTimersByTimeAsync(100_000 + 29_999);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    const output = await running;
    expect(lateResolved).toBe(false);
    expect(report!.arms.map(entry => entry.status)).toEqual(['valid', 'valid', 'failed']);
    expect(report!.selection).toBe('measurement-fallback');
    expect(output.pixels).toEqual(solid(110));
    await vi.advanceTimersByTimeAsync(300_000);
    expect(lateResolved).toBe(true);
    expect(report!.arms[2]!.status).toBe('failed');
  });
  it('does not cut off while fewer than two arms are valid', async () => {
    vi.useFakeTimers();
    let settled = false;
    const running = runImageEditBestOf({ request, bundle, arm, configuration, signal, armImageEdit: (_r, armSignal, index) => {
      if (index === 0) return Promise.resolve(result(solid(150)));
      if (index === 1) return new Promise(resolve => setTimeout(() => resolve(result(solid(100))), 1_000));
      return new Promise((_resolve, reject) => setTimeout(() => reject(new ImageServiceFailure('rate', 'sent')), 600_000));
    } }).then(value => { settled = true; return value; });
    await vi.advanceTimersByTimeAsync(599_999);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    const output = await running;
    expect(output.pixels).toEqual(solid(150));
    expect(output.chargedMicros).toBe(4_500_000);
  });
});

describe('best-of straggler detach', () => {
  afterEach(() => vi.useRealTimers());
  const slowTwo = (index: number) => new Promise<GeneralImageServiceResult>(resolve => setTimeout(() => resolve(result(solid(110 + index * 10))), index === 0 ? 10_000 : 20_000));
  it('returns at the cutoff without aborting a never-resolving arm, reports it detached and hands it to onDetach', async () => {
    vi.useFakeTimers();
    const signals: AbortSignal[] = [], detached: [number, Promise<ImageEditBestOfArmReport>][] = [];
    const rank = ranker([1, 0]);
    let report: ImageEditBestOfReport | null = null, settled = false;
    const running = runImageEditBestOf({ request, bundle, arm, configuration, ranker: rank, signal, stragglers: 'detach', onDetach: (index, done) => { detached.push([index, done]); }, onReport: value => { report = value; }, armImageEdit: (_r, armSignal, index) => {
      signals[index] = armSignal;
      return index === 2 ? new Promise(() => undefined) : slowTwo(index);
    } }).then(value => { settled = true; return value; });
    await vi.advanceTimersByTimeAsync(29_999);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    const output = await running;
    expect(signals[2]!.aborted).toBe(false);
    expect(report!.arms[2]).toEqual({ arm: 2, status: 'detached', chargedMicros: 1_500_000, measurement: null });
    expect(detached.map(([index]) => index)).toEqual([2]);
    expect(rank.rank.mock.calls[0]![0].candidates).toHaveLength(2);
    expect(output.chargedMicros).toBe(3 * 1_500_000 + 9_000);
    expect(output.costStatus).toBe('upper-bound');
  });
  it('lets an owner abort after the bundle returned still abort the detached arm, whose settlement then reports it failed', async () => {
    vi.useFakeTimers();
    const owner = new AbortController(), signals: AbortSignal[] = [];
    let settled: Promise<ImageEditBestOfArmReport> | null = null;
    const running = runImageEditBestOf({ request, bundle, arm, configuration, signal: owner.signal, stragglers: 'detach', onDetach: (_index, done) => { settled = done; }, armImageEdit: (_r, armSignal, index) => {
      signals[index] = armSignal;
      if (index !== 2) return slowTwo(index);
      return new Promise((_resolve, reject) => armSignal.addEventListener('abort', () => reject(new ImageServiceFailure('unknown', 'unknown')), { once: true }));
    } });
    await vi.advanceTimersByTimeAsync(30_000);
    await running;
    expect(signals[2]!.aborted).toBe(false);
    owner.abort(new DOMException('owner', 'AbortError'));
    expect(signals[2]!.aborted).toBe(true);
    expect((signals[2]!.reason as DOMException).message).toBe('owner');
    await expect(settled!).resolves.toMatchObject({ arm: 2, status: 'failed', chargedMicros: 1_500_000, failure: { kind: 'unknown', dispatch: 'unknown' } });
  });
  it('settles a late arm at its own reported charge without ranking or returning its pixels', async () => {
    vi.useFakeTimers();
    let settled: Promise<ImageEditBestOfArmReport> | null = null, drained = false;
    const rank = ranker([0, 1]);
    const output = runImageEditBestOf({ request, bundle, arm, configuration, ranker: rank, signal, stragglers: 'detach', onDetach: (_index, done) => { settled = done; void done.then(() => { drained = true; }); }, armImageEdit: (_r, _s, index) => {
      if (index !== 2) return slowTwo(index);
      return new Promise(resolve => setTimeout(() => resolve({ ...result(solid(200)), chargedMicros: 80_000, costStatus: 'reported' }), 300_000));
    } });
    await vi.advanceTimersByTimeAsync(30_000);
    const returned = await output;
    expect(drained).toBe(false);
    await vi.advanceTimersByTimeAsync(270_000);
    expect(drained).toBe(true);
    const late = await settled!;
    expect(late).toMatchObject({ arm: 2, status: 'valid', chargedMicros: 80_000 });
    expect(rank.rank).toHaveBeenCalledTimes(1);
    expect(rank.rank.mock.calls[0]![0].candidates).not.toContainEqual(solid(200));
    expect(returned.pixels).not.toEqual(solid(200));
  });
  it('leaves no unhandled rejection when a detached or aborted arm rejects late', async () => {
    vi.useFakeTimers();
    const unhandled: unknown[] = [], listener = (reason: unknown) => { unhandled.push(reason); };
    process.on('unhandledRejection', listener);
    try {
      for (const stragglers of ['detach', 'abort'] as const) {
        const running = runImageEditBestOf({ request, bundle, arm, configuration, signal, stragglers, armImageEdit: (_r, _s, index) => index !== 2 ? slowTwo(index)
          : new Promise((_resolve, reject) => setTimeout(() => reject(new ImageServiceFailure('rate', 'sent')), 120_000)) });
        await vi.advanceTimersByTimeAsync(30_000);
        await running;
        await vi.advanceTimersByTimeAsync(90_000);
      }
      vi.useRealTimers();
      await new Promise(resolve => setTimeout(resolve, 20));
      expect(unhandled).toEqual([]);
    } finally { process.off('unhandledRejection', listener); }
  });
  it('refuses an unknown straggler mode before any dispatch', async () => {
    const armImageEdit = vi.fn();
    await expect(runImageEditBestOf({ request, bundle, arm, configuration, signal, armImageEdit, stragglers: 'ignore' as never })).rejects.toMatchObject({ kind: 'input', dispatch: 'notSent' });
    expect(armImageEdit).not.toHaveBeenCalled();
  });
});

describe('createImageEditBestOfService', () => {
  it('runs parallel best-of-2 with ranker when allowance covers 2 arms + ranker, falls back to 1 arm when tighter, and refuses below 1 arm', async () => {
    const armEdit = vi.fn(async (req: GeneralImageServiceRequest) => {
      const isSecond = req.prompt.includes('physically consistent light');
      return result(solid(isSecond ? 220 : 180), 50_000);
    });
    const armService = {
      status: vi.fn(async () => arm),
      imageEdit: armEdit,
    };
    const r = ranker([1, 0], 12_000);
    const service = createImageEditBestOfService({ arm: armService, arms: 2, ranker: r });
    const status = await service.status(signal);
    expect(status).toEqual({
      provider: 'gemini',
      model: arm.model,
      maxCostMicrosPerCall: 2 * arm.maxCostMicrosPerCall + r.ceilingMicros,
      executionRevision: `${arm.executionRevision}-best-of-2-ranked-v1`,
    });

    // 1. Sufficient allowance (>= 2 * cap + rankerCeiling): runs 2 arms + ranker.
    const bestOfRes = await service.imageEdit({ ...request, maxCostMicros: status.maxCostMicrosPerCall, imageService: status }, signal);
    expect(armEdit).toHaveBeenCalledTimes(2);
    expect(r.rank).toHaveBeenCalledTimes(1);
    expect(bestOfRes.measurements.bestOfArms).toBe(2);
    expect(bestOfRes.measurements.bestOfVisionRanked).toBe(1);

    // 2. Tighter allowance (>= 1 * cap, < 2 * cap + rankerCeiling): falls back cleanly to 1 arm, no ranker call.
    armEdit.mockClear();
    r.rank.mockClear();
    const singleRes = await service.imageEdit({ ...request, maxCostMicros: arm.maxCostMicrosPerCall, imageService: status }, signal);
    expect(armEdit).toHaveBeenCalledTimes(1);
    expect(r.rank).not.toHaveBeenCalled();
    expect(singleRes.pixels.rgbaBase64).toBe(solid(180).rgbaBase64);

    armEdit.mockClear();
    await service.imageEdit({ ...request, maxCostMicros: status.maxCostMicrosPerCall, imageService: status, singlePaneCrop: true }, signal);
    expect(armEdit).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ singlePaneCrop: true, maxCostMicros: arm.maxCostMicrosPerCall }), signal);
    expect(r.rank).not.toHaveBeenCalled();

    // 3. Insufficient allowance (< 1 * cap): fails closed notSent without dispatching.
    armEdit.mockClear();
    await expect(service.imageEdit({ ...request, maxCostMicros: arm.maxCostMicrosPerCall - 1, imageService: status }, signal)).rejects.toMatchObject({ kind: 'billing', dispatch: 'notSent' });
    expect(armEdit).not.toHaveBeenCalled();
  });
});
