import { Buffer } from 'node:buffer';
import { describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageImageServiceDescriptor, type GeneralImagePixels, type GeneralImageServiceRequest, type GeneralImageServiceResult } from '@/lib/automation/generalImage/types';
import { ImageServiceFailure } from './imageServiceFailure';
import { imageEditBestOfDescriptor, imageEditBestOfPresentation, imageEditBestOfPrompts, measureImageEditArm, runImageEditBestOf, type ImageEditBestOfRanker, type ImageEditBestOfReport } from './imageEditBestOf';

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
    expect(measureImageEditArm(source, mask, { width: 4, height: 4, rgbaBase64: after.toString('base64') })).toEqual({ changedFraction: 1, meanAbsDelta: 100, supportPixels: 8 });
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
      expect(report!.chosenArm).toBe(presented[0]);
      expect(output.pixels).toEqual(solid(110 + base + presented[0]! * 20));
      chosen.add(report!.chosenArm);
    }
    expect(chosen.size).toBeGreaterThan(1);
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
