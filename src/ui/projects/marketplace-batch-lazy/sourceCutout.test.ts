import * as refinement from '@/lib/automation/agent/creativePartner/regions/subjectCutoutRefinement';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { applySubjectAlpha, cutoutMarketplaceInput, needsSourceCutout, retainMarketplaceInput, MarketplaceSubjectNotFound, keepMarketplaceBackground } from './sourceCutout';
import { COPY, SKIP_LABELS } from './marketplaceBatchCopy';
import type { LoadedInput, MarketplaceInputItem, MarketplaceInputRoute } from './marketplaceRun';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { embedPngExportMetadata, fileMetadata } from '@/lib/export/metadata';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { decodePngPixels } from '@/lib/image/pngDecoder';
import { chooseAiMark } from '@/lib/layer/aiMark';

const runtime = vi.hoisted(() => ({ initialize: vi.fn(), segmentSelection: vi.fn(), dispose: vi.fn(), alpha: new Uint8Array([255, 0]) as Uint8Array | null }));
vi.mock('@/ui/canvas/segmentation-lazy/localSegmentationRuntime', () => ({ LocalSegmentationRuntime: class {
  initialize = runtime.initialize; segmentSelection = runtime.segmentSelection; dispose = runtime.dispose;
  async segmentSelectionSet({ kinds, ...input }: { kinds: readonly string[]; binding: unknown; rgba: Uint8Array; signal?: AbortSignal }) {
    return [{ kind: kinds[0], candidate: await runtime.segmentSelection({ ...input, kind: kinds[0] }) }];
  }
} }));
vi.mock('@/lib/automation/spatial/localSegmentation', () => ({ readLocalSegmentationSelectionCandidateAlpha8: () => runtime.alpha }));
const pixels = () => ({ kind: 'pixels' as const, width: 2, height: 1, rgba: new Uint8Array([20, 30, 40, 255, 60, 70, 80, 255]) });
const item = (input: LoadedInput = pixels()): MarketplaceInputItem => ({ id: 'a', name: 'Photo', path: 'Photo', origin: 'file', load: vi.fn(async () => input) });
beforeEach(() => { vi.clearAllMocks(); runtime.initialize.mockResolvedValue({ backend: 'wasm' }); runtime.segmentSelection.mockResolvedValue({}); runtime.alpha = new Uint8Array([255, 0]); });

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('private marketplace cutout', () => {
  it.each(['opaque', 'jpeg'])('offers cutout for %s', reason => {
    expect(needsSourceCutout({ route: 'skip', reason } as MarketplaceInputRoute)).toBe(true);
  });
  it.each(['local', 'worker', 'changed', 'too-large', 'colour-managed', 'undecodable', 'high-bit-depth', 'unavailable'])('does not bypass the %s route', route => {
    expect(needsSourceCutout((route === 'local' || route === 'worker' ? { route } : { route: 'skip', reason: route }) as MarketplaceInputRoute)).toBe(false);
  });
  it('retains copies independently of caller and subsequent consumers', async () => {
    for (const input of [pixels(), { kind: 'bytes' as const, bytes: new Uint8Array([1, 2]) }]) {
      const saved = retainMarketplaceInput(item(input), input);
      const first = await saved.load(new AbortController().signal);
      if (input.kind === 'pixels') input.rgba.fill(0); else input.bytes.fill(0);
      if (first.kind === 'pixels') first.rgba.fill(0); else first.bytes.fill(0);
      const next = await saved.load(new AbortController().signal);
      expect(next.kind === 'pixels' ? next.rgba[0] : next.bytes[0]).toBe(input.kind === 'pixels' ? 20 : 1);
    }
  });
  it('keeps straight RGB and multiplies alpha without changing either input', () => {
    const rgba = new Uint8Array([1, 2, 3, 128, 4, 5, 6, 255]), alpha = new Uint8Array([255, 0]);
    expect(applySubjectAlpha(rgba, alpha)).toEqual(new Uint8Array([1, 2, 3, 128, 4, 5, 6, 0]));
    expect(rgba[7]).toBe(255); expect(alpha).toEqual(new Uint8Array([255, 0]));
  });
  it.each([new Uint8Array(), new Uint8Array([255]), new Uint8Array([255, 0, 255]), new Uint8Array([0, 0]), new Uint8Array([255, 255])])('rejects empty, mismatched, or unseparated masks: %s', alpha => {
    expect(() => applySubjectAlpha(pixels().rgba, alpha)).toThrow();
  });
  it('loads only on invocation and returns a reusable PNG copy after inference', async () => {
    const source = pixels(), original = new Uint8Array(source.rgba), input = item(source), progress = vi.fn();
    expect(runtime.initialize).not.toHaveBeenCalled();
    const result = await cutoutMarketplaceInput(input, new AbortController().signal, progress);
    expect(runtime.initialize).toHaveBeenCalledTimes(1);
    expect(runtime.segmentSelection).toHaveBeenCalledWith(expect.objectContaining({ kind: 'subject', rgba: original }));
    expect(source.rgba).toEqual(original);
    const output = await result.item.load(new AbortController().signal);
    if (output.kind !== 'bytes') throw new Error('Expected PNG');
    const decoded = await decodePngPixels(output.bytes);
    expect([...decoded.data]).toEqual([20, 30, 40, 255, 60, 70, 80, 0]);
    expect(result.item.path).toBe(input.path);
    expect(progress).toHaveBeenCalledWith(COPY.cutoutLoading);
    expect(progress).toHaveBeenCalledWith(COPY.cutoutWorking(input.name));
    expect(runtime.dispose).toHaveBeenCalledTimes(1);
  });
  it('retains the source on model load failure and can retry', async () => {
    const input = item();
    runtime.initialize.mockRejectedValueOnce(new Error('offline'));
    await expect(cutoutMarketplaceInput(input, new AbortController().signal, vi.fn())).rejects.toThrow(COPY.cutoutEmpty);
    expect(input.load).toHaveBeenCalledTimes(1); expect(runtime.dispose).toHaveBeenCalledTimes(1);
    await expect(cutoutMarketplaceInput(input, new AbortController().signal, vi.fn())).resolves.toBeTruthy();
  });
  it.each(['before', 'after'] as const)('refuses cancellation %s initialization without inference', async when => {
    const controller = new AbortController(), input = item();
    if (when === 'before') controller.abort(); else runtime.initialize.mockImplementationOnce(async () => controller.abort());
    await expect(cutoutMarketplaceInput(input, controller.signal, vi.fn())).rejects.toThrow();
    expect(input.load).toHaveBeenCalledTimes(when === 'before' ? 0 : 1); expect(runtime.segmentSelection).not.toHaveBeenCalled();
  });
  it('discards a result cancelled during inference', async () => {
    const controller = new AbortController();
    runtime.segmentSelection.mockImplementationOnce(async () => { controller.abort(); return {}; });
    await expect(cutoutMarketplaceInput(item(), controller.signal, vi.fn())).rejects.toThrow();
    expect(runtime.dispose).toHaveBeenCalledTimes(1);
  });
  it('accepts the unchanged identity and refuses a missing candidate mask', async () => {
    const input = pixels();
    const identity = `${input.width}:${input.height}:${await sha256Bytes(input.rgba)}`;
    await expect(cutoutMarketplaceInput({ ...item(input), identity }, new AbortController().signal, vi.fn())).resolves.toBeTruthy();
    runtime.alpha = null;
    await expect(cutoutMarketplaceInput(item(), new AbortController().signal, vi.fn())).rejects.toThrow(COPY.cutoutEmpty);
  });
  it('explains an inference failure without publishing a cutout', async () => {
    runtime.segmentSelection.mockRejectedValueOnce(new Error('inference failed'));
    await expect(cutoutMarketplaceInput(item(), new AbortController().signal, vi.fn())).rejects.toThrow(COPY.cutoutEmpty);
    expect(runtime.dispose).toHaveBeenCalledTimes(1);
  });
  it('refuses changed sources before inference', async () => {
    await expect(cutoutMarketplaceInput({ ...item(), identity: 'changed' }, new AbortController().signal, vi.fn())).rejects.toThrow(COPY.cutoutChanged);
    expect(runtime.segmentSelection).not.toHaveBeenCalled();
  });
  it('refuses oversized input before inference', async () => {
    await expect(cutoutMarketplaceInput(item({ ...pixels(), width: 16 * 1024 * 1024 + 1 }), new AbortController().signal, vi.fn())).rejects.toThrow(COPY.cutoutTooLarge);
    expect(runtime.segmentSelection).not.toHaveBeenCalled();
  });
});


function jpegInput(width: number, height: number): LoadedInput {
  return { kind: 'bytes', bytes: new Uint8Array([255, 216, 255, 192, 0, 11, 8, height >>> 8, height & 255, width >>> 8, width & 255, 1, 1, 17, 0]) };
}
it('refuses oversized JPEG headers before allocating decoded pixels', async () => {
  const decode = vi.fn();
  vi.stubGlobal('createImageBitmap', decode);
  await expect(cutoutMarketplaceInput(item(jpegInput(8192, 4096)), new AbortController().signal, vi.fn())).rejects.toThrow(COPY.cutoutTooLarge);
  expect(decode).not.toHaveBeenCalled();
});
it('maps a mid-scan JPEG decode failure to the undecodable skip reason', async () => {
  vi.stubGlobal('createImageBitmap', vi.fn(async () => { throw new DOMException('truncated', 'EncodingError'); }));
  await expect(cutoutMarketplaceInput(item(jpegInput(200, 200)), new AbortController().signal, vi.fn())).rejects.toThrow(SKIP_LABELS.undecodable);
});
it.each([true, false])('decodes an admitted JPEG and closes its bitmap (context=%s)', async available => {
  const close = vi.fn();
  vi.stubGlobal('createImageBitmap', vi.fn(async () => ({ width: 2, height: 1, close })));
  vi.stubGlobal('OffscreenCanvas', class {
    getContext() { return available ? { drawImage: vi.fn(), getImageData: () => ({ data: pixels().rgba }) } : null; }
  });
  const result = cutoutMarketplaceInput(item(jpegInput(2, 1)), new AbortController().signal, vi.fn());
  if (available) await expect(result).resolves.toBeTruthy();
  else await expect(result).rejects.toThrow(COPY.cutoutFailed);
  expect(close).toHaveBeenCalledTimes(1);
});

function productInput(busy = false): LoadedInput {
  const rgba = new Uint8Array(80 * 80 * 4);
  for (let y = 0; y < 80; y++) for (let x = 0; x < 80; x++) {
    const subject = x >= 22 && x < 58 && y >= 15 && y < 65;
    rgba.set([...(subject ? [180, 30, 50] : busy && (x + y) % 2 ? [30, 180, 70] : [255, 255, 255]), 255], (y * 80 + x) * 4);
  }
  return { kind: 'pixels', width: 80, height: 80, rgba };
}
it.each(['empty', 'full', 'missing', 'load-error'] as const)('rescues a plain product after a %s portrait result', async failure => {
  runtime.alpha = failure === 'missing' ? null : new Uint8Array(6400).fill(failure === 'full' ? 255 : 0);
  if (failure === 'load-error') runtime.initialize.mockRejectedValueOnce(new Error('offline'));
  const input = productInput();
  const output = await cutoutMarketplaceInput(item(input), new AbortController().signal, vi.fn());
  const loaded = await output.item.load(new AbortController().signal);
  if (loaded.kind !== 'bytes') throw new Error('Expected PNG');
  const decoded = await decodePngPixels(loaded.bytes);
  expect(decoded.data[3]).toBe(0);
  expect(decoded.data[(40 * 80 + 40) * 4 + 3]).toBe(255);
  expect(runtime.dispose).toHaveBeenCalledOnce();
});
it('returns an inspectable unchanged source on a busy failure and keeps its background only by request', async () => {
  runtime.alpha = new Uint8Array(6400);
  const input = productInput(true), source = item(input);
  let failure: MarketplaceSubjectNotFound | undefined;
  try { await cutoutMarketplaceInput(source, new AbortController().signal, vi.fn()); }
  catch (error) { if (error instanceof MarketplaceSubjectNotFound) failure = error; else throw error; }
  expect(failure).toBeInstanceOf(MarketplaceSubjectNotFound);
  expect(source.keepBackground).toBeUndefined();
  const kept = await keepMarketplaceBackground(failure!.item, new AbortController().signal);
  expect(kept.keepBackground).toBe(true);
  expect(await kept.load(new AbortController().signal)).toEqual(input);
});


it('retains the original for manual checking rather than promoting a contrast draft into qualified alpha input', async () => {
  runtime.alpha = null;
  const width = 240, height = 180, rgba = new Uint8Array(width * height * 4);
  for (let i = 3; i < rgba.length; i += 4) rgba[i] = 255;
  for (let y = 35; y < 145; y += 1) for (let x = 90; x < 180; x += 1) rgba.set([44, 39, 32, 255], (y * width + x) * 4);
  for (let y = 70; y < 130; y += 1) rgba.set([130, 120, 110, 255], (y * width + width - 1) * 4);
  const input = { kind: 'pixels' as const, width, height, rgba }, source = item(input);
  let failure: MarketplaceSubjectNotFound | undefined;
  try { await cutoutMarketplaceInput(source, new AbortController().signal, vi.fn()); }
  catch (error) { if (error instanceof MarketplaceSubjectNotFound) failure = error; else throw error; }
  expect(failure?.message).toBe(COPY.cutoutNeedsCheck);
  expect(await failure!.item.load(new AbortController().signal)).toEqual(input);
});


it('keeps a low-confidence model matte for checking even when its method is not contrast', async () => {
  vi.spyOn(refinement, 'assessSubjectMatteConfidenceV1').mockReturnValue('low');
  const source = item();
  await expect(cutoutMarketplaceInput(source, new AbortController().signal, vi.fn())).rejects.toThrow(COPY.cutoutNeedsCheck);
  expect(await source.load(new AbortController().signal)).toEqual(pixels());
});

it('preserves the source file AI mark across keepMarketplaceBackground and cutoutMarketplaceInput', async () => {
  const markedBytes = embedPngExportMetadata(encodeRgba8Png({ width: 2, height: 1, data: pixels().rgba }), fileMetadata(undefined, 'part'));
  const source: MarketplaceInputItem = { ...item({ kind: 'bytes', bytes: markedBytes }), aiMark: () => undefined };
  const kept = await keepMarketplaceBackground(source, new AbortController().signal);
  const cut = await cutoutMarketplaceInput(source, new AbortController().signal, vi.fn());
  expect(await kept.aiMark?.()).toBe('part');
  expect(await cut.item.aiMark?.()).toBe('part');
  chooseAiMark(false);
  try {
    expect(await kept.aiMark?.()).toBeUndefined();
    expect(await cut.item.aiMark?.()).toBeUndefined();
  } finally {
    chooseAiMark(true);
  }
});
