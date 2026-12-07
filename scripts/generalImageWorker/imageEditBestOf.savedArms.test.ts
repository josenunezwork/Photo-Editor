import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { decodePngPixels } from '@/lib/image/pngDecoder';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImagePixels, type GeneralImageServiceRequest } from '@/lib/automation/generalImage/types';
import { imageEditBestOfDescriptor, runImageEditBestOf, type ImageEditBestOfRanker, type ImageEditBestOfReport } from './imageEditBestOf';

/**
 * Saved wave-17 best-of arms (runs/wave17-001/images/<task>/call-N/candidate.png), cropped to the effective mask's bounds
 * plus 32 px. Each arm is stored as its change from the bundle input (128 + delta where the largest channel delta exceeds
 * 6, else exactly 128), so the change map the best-of measurement reads is the saved one; the input here is flat gray.
 */
const FIXTURES = path.join(__dirname, '__fixtures__', 'bestof-r3');
interface Meta { readonly crop: { x: number; y: number; width: number; height: number }; readonly targets: readonly { x: number; y: number; width: number; height: number }[]; readonly savedChosenArm: number; readonly arms: readonly { changedPixels: number }[] }
const arm = { provider: 'gemini' as const, model: 'gemini-nano-banana-2.1', maxCostMicrosPerCall: 1_500_000, executionRevision: 'gemini-image-jpeg-full-frame-v3' };
const configuration = { arms: 3, rankCeilingMicros: 20_000 };
const bundle = imageEditBestOfDescriptor(arm, configuration);

async function load(name: string) {
  const dir = path.join(FIXTURES, name), meta = JSON.parse(fs.readFileSync(path.join(dir, 'meta.json'), 'utf8')) as Meta;
  const { width, height } = meta.crop;
  const maskPng = await decodePngPixels(fs.readFileSync(path.join(dir, 'mask.png')));
  const base = Buffer.alloc(width * height * 4, 128); for (let pixel = 0; pixel < width * height; pixel++) base[pixel * 4 + 3] = 255;
  const source: GeneralImageAsset = { id: 'source', name: 'source', role: 'source', width, height, rgbaBase64: base.toString('base64') };
  const mask: GeneralImageAsset = { id: 'mask', name: 'Mask', role: 'mask', width, height, rgbaBase64: Buffer.from(maskPng.data).toString('base64') };
  const arms: GeneralImagePixels[] = [];
  for (let index = 1; index <= 3; index++) {
    const delta = await decodePngPixels(fs.readFileSync(path.join(dir, `arm-${index}-delta.png`)));
    arms.push({ width, height, rgbaBase64: Buffer.from(delta.data).toString('base64') });
  }
  const targetRects = meta.targets.map(rect => ({ ...rect, x: rect.x - meta.crop.x, y: rect.y - meta.crop.y }));
  const request = { version: GENERAL_IMAGE_PROTOCOL, taskId: name, intentEpoch: 0, prompt: 'Saved wave-17 repair prompt.', source, mask, maxCostMicros: bundle.maxCostMicrosPerCall, imageService: bundle, targetRects } as GeneralImageServiceRequest;
  return { meta, request, arms };
}
async function run(name: string, ranker?: ImageEditBestOfRanker, untargeted = false, extra: { rankOrders?: 1 | 2 } = {}) {
  const loaded = await load(name), { meta, arms } = loaded;
  const request = untargeted ? { ...loaded.request, targetRects: undefined } as GeneralImageServiceRequest : loaded.request;
  let report: ImageEditBestOfReport | null = null;
  const output = await runImageEditBestOf({ request, bundle, arm, configuration, ranker, signal: new AbortController().signal, onReport: value => { report = value; }, ...extra,
    armImageEdit: async (_request, _signal, index) => ({ pixels: arms[index]!, summary: 'External image-edit candidate received.', measurements: {}, chargedMicros: 1_500_000, costStatus: 'upper-bound' }) });
  return { meta, request, output, report: report! };
}

describe('best-of on saved wave-17 arms', () => {
  it.each(['s04-w17-b1', 's04-w17-b4'])('%s: the leg-fragment bundle the ranker said changed nothing returns the input pixels as none-acceptable', async (name) => {
    const rank = vi.fn();
    const { meta, request, output, report } = await run(name, { ceilingMicros: 20_000, rank });
    expect(meta.savedChosenArm).toBeGreaterThanOrEqual(0);
    expect(report.selection).toBe('none-acceptable');
    expect(report.chosenArm).toBe(-1);
    expect(report.arms.every(entry => entry.status === 'no-visible-change' || entry.status === 'drift')).toBe(true);
    expect(rank).not.toHaveBeenCalled();
    expect(output.pixels).toEqual({ width: request.source.width, height: request.source.height, rgbaBase64: request.source.rgbaBase64 });
    expect(output.chargedMicros).toBe(4_500_000);
    expect(output.summary).toContain('no rendering applied the requested change inside the target');
  });
  it('s04-w17-b1: matches the offline measurement on the full frame', async () => {
    const { report } = await run('s04-w17-b1');
    expect(report.arms.map(entry => [entry.status, entry.measurement?.targetChanged, entry.measurement?.outsideChanged])).toEqual([['drift', 70, 1145], ['no-visible-change', 0, 1392], ['drift', 67, 480]]);
  });
  it('s07-w17-b4: the arm that drifted onto the far tunic edge (the delivered c5) is ranked out', async () => {
    const { meta, report, output, request } = await run('s07-w17-b4', { ceilingMicros: 20_000, rank: vi.fn() });
    expect(meta.savedChosenArm).toBe(0);
    expect(report.arms.map(entry => [entry.status, entry.measurement?.targetChanged, entry.measurement?.outsideChanged])).toEqual([['drift', 1168, 7719], ['drift', 1152, 3199], ['drift', 681, 5671]]);
    expect(report.chosenArm).not.toBe(0);
    expect(output.pixels.rgbaBase64).toBe(request.source.rgbaBase64);
  });
  // Without its target rectangles every s07 arm counts as valid, so the saved arms reach the ranker. The digest pins the
  // report and the output as the code produced them before rankOrders existed (one ranking call, presented order kept).
  it('s07-w17-b4 untargeted: rankOrders absent or 1 ranks once and leaves report, pixels and charge byte-identical', async () => {
    const ranker = () => ({ ceilingMicros: 20_000, rank: vi.fn(async (input: { candidates: readonly unknown[] }) => ({ order: input.candidates.map((_, index) => index), chargedMicros: 4_030, costStatus: 'reported' as const, rationale: 'First shown.', edgeDefects: input.candidates.map(() => false), appliedRequestedChange: input.candidates.map(() => true) })) });
    const digests: string[] = [];
    for (const extra of [{}, { rankOrders: 1 as const }]) {
      const rank = ranker();
      const { report, output } = await run('s07-w17-b4', rank, true, extra);
      expect(rank.rank).toHaveBeenCalledTimes(1);
      expect(output.chargedMicros).toBe(3 * 1_500_000 + 4_030);
      digests.push(createHash('sha256').update(JSON.stringify({ report, output })).digest('hex'));
    }
    expect(digests[0]).toBe(digests[1]);
    expect(digests[0]).toBe('1dbe3c40b4ebb4641e6fc0de1981b425a5e017b7d72c4b1ee8eb9c124abbdf92');
  });
});
