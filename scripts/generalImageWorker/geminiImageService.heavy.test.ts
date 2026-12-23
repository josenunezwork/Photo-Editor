import * as jpegDecode from './geminiJpegDecode';
import { describe, expect, it, vi } from 'vitest';
import * as jpeg from 'jpeg-js';
import { parseGeneralImageServiceResult } from '@/lib/automation/generalImage/protocol';
import { hasExpectedGeminiJpegGeometry } from './geminiJpegDecode';
import { decodePngPixels } from '@/lib/image/pngDecoder';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageServiceRequest } from '@/lib/automation/generalImage/types';
import { createExperimentalGeminiFullFrameImageService, createGeminiFullFrameImageService, createGeminiImageService, GEMINI_IMAGE_MIN_RESERVATION_MICROS, GEMINI_REGIONAL_MIN_SERVICE_CEILING_MICROS } from './geminiImageService';
import { geminiRegionalLowCostBound } from './imagePrices';
import { createGeminiFrameMapping, mapGeminiFullFrame, pasteGeminiFullFrame, prepareGeminiFullFrame } from './geminiFrameMapping';
import { restoreGenerativeDetail } from './generativeDetailRestoration';
import { guardGenerativeDetail } from './localDetailGuard';
import { withImageEscalationAudit } from './imageEscalationReceipt';

const model = 'gemini-nano-banana-2.1' as const;
const cap = GEMINI_IMAGE_MIN_RESERVATION_MICROS;
const pixels = encodeGeneralImagePixels(2, 2, Uint8Array.from([10, 20, 30, 42, 50, 60, 70, 255, 0, 0, 0, 0, 1, 2, 3, 4]))!;
const source: GeneralImageAsset = { ...pixels, id: 'source', name: 'Source', role: 'source' };
const mask: GeneralImageAsset = { ...encodeGeneralImagePixels(2, 2, Uint8Array.from([0, 0, 0, 0, 0, 0, 0, 255, 0, 0, 0, 0, 0, 0, 0, 255]))!, id: 'mask', name: 'Mask', role: 'mask' };
const request: GeneralImageServiceRequest = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'test', intentEpoch: 0, prompt: 'Change the fabric.', source, mask, maxCostMicros: cap };
const signal = () => new AbortController().signal;
const catalog = () => new Response(JSON.stringify({ models: [{ name: `models/${model}` }] }), { status: 200 });
function output(data: string, overrides: Record<string, unknown> = {}) {
  return new Response(JSON.stringify({ status: 'completed', model, steps: [{ type: 'model_output', content: [{ type: 'image', mime_type: 'image/jpeg', data }] }], ...overrides }), { status: 200 });
}
const canvasWidth = 1024, canvasHeight = 1024;
const changed = new Uint8Array(canvasWidth * canvasHeight * 4);
changed.fill(200);
const capturedUsage = {
  total_tokens: 2501, total_input_tokens: 1161, initial_input_tokens: 1161, total_cached_tokens: 0,
  input_tokens_by_modality: [{ modality: 'text', tokens: 41 }, { modality: 'image', tokens: 1120 }],
  total_output_tokens: 1340, output_tokens_by_modality: [{ modality: 'image', tokens: 1120 }],
  total_tool_use_tokens: 0, total_thought_tokens: 0,
};

// Tiny or protected-only masks leave no calibration ring (2); full-frame permission has no outside at all (1).
const driftSkipped = (code: number) => ({ driftDeltaEOutsideBefore: 0, driftDeltaEOutsideAfter: 0, driftCalibrationPixels: 0, driftSkipCode: code });
function service(fetcher: typeof fetch) { return createGeminiImageService({ model, apiKey: 'local-test-key', maxCostMicrosPerCall: cap, fetcher }); }

describe('Gemini scope-specific pricing', () => {
  const width = 960, height = 720;
  const photo = new Uint8Array(width * height * 4).fill(200);
  const coverage = new Uint8Array(photo.length);
  for (let y = 324; y < 396; y++) coverage.fill(255, (y * width + 440) * 4, (y * width + 520) * 4);
  const regionalRequest = {
    ...request, source: { ...source, ...encodeGeneralImagePixels(width, height, photo)! },
    mask: { ...mask, ...encodeGeneralImagePixels(width, height, coverage)! }, cropOnly: true as const,
  };

  it.each([model, 'gemini-nano-banana-3'] as const)('selects task-aware thinking_level, input ordering, and matching regional quote across all patch kinds on %s', async editModel => {
    const cases = [
      { patchKind: 'remove' as const, prompt: 'Continue the brushed metal surface.', cropOnly: true as const, expectedThinking: 'minimal' as const, expectedMaxOut: 3072, expectedOrder: 'text-first' as const },
      { patchKind: 'clean-plate' as const, prompt: 'Restore blank metal.', cropOnly: true as const, expectedThinking: 'minimal' as const, expectedMaxOut: 3072, expectedOrder: 'text-first' as const },
      { patchKind: 'surgical-repair' as const, prompt: 'broken-rail-or-silhouette', cropOnly: true as const, expectedThinking: 'medium' as const, expectedMaxOut: 3072, expectedOrder: 'image-first' as const },
      { patchKind: 'add-integrate' as const, prompt: 'a matte black recessed door handle', cropOnly: true as const, expectedThinking: 'medium' as const, expectedMaxOut: 3072, expectedOrder: 'image-first' as const },
      { patchKind: 'outpaint-frame' as const, prompt: 'Continue the studio floor.', cropOnly: false as const, expectedThinking: 'medium' as const, expectedMaxOut: 4096, expectedOrder: 'image-first' as const },
      { patchKind: 'composite-relight' as const, prompt: 'Ground the cabinet onto the concrete floor.', cropOnly: true as const, expectedThinking: 'minimal' as const, expectedMaxOut: 3072, expectedOrder: 'image-first' as const },
      { patchKind: 'paste-harmonize' as const, prompt: 'Blend the pasted patch lighting.', cropOnly: true as const, expectedThinking: 'minimal' as const, expectedMaxOut: 3072, expectedOrder: 'image-first' as const },
    ];
    const quotes = new Map<string, number>();
    let textFirstCount = 0;
    let imageFirstCount = 0;
    for (const item of cases) {
      let sentBody = null as { input: Array<{ type: string; text?: string }>; generation_config: Record<string, unknown> } | null;
      const fetcher = vi.fn<typeof fetch>(async (_url, init) => {
        if (init?.method !== 'POST') return new Response(JSON.stringify({ models: [{ name: `models/${editModel}` }] }), { status: 200 });
        sentBody = JSON.parse(String(init.body)) as typeof sentBody;
        return Response.json({}, { status: 500 });
      });
      const adapter = createGeminiFullFrameImageService({ model: editModel, apiKey: 'fixture', imageSize: '1K', maxCostMicrosPerCall: cap, fetcher });
      const imageService = await adapter.status(signal());
      let quote = 0;
      const req: GeneralImageServiceRequest = item.cropOnly
        ? { ...regionalRequest, prompt: item.prompt, patchKind: item.patchKind, imageService, quality: 'low', maxCostMicros: GEMINI_REGIONAL_MIN_SERVICE_CEILING_MICROS }
        : { ...request, source: regionalRequest.source, mask: regionalRequest.mask, prompt: item.prompt, patchKind: item.patchKind, imageService, maxCostMicros: cap };
      await expect(withImageEscalationAudit(imageService, async evidence => {
        quote = evidence.quotedMicros;
        return true;
      }, () => adapter.imageEdit(req, signal()))).rejects.toMatchObject({ dispatch: 'sent' });
      // Nano Banana 3 rejects max_output_tokens; its thinking levels match 2.1's per patch kind.
      expect(sentBody?.generation_config).toEqual({
        ...(editModel === model ? { max_output_tokens: item.expectedMaxOut } : {}),
        thinking_level: item.expectedThinking,
        tool_choice: 'none',
      });
      // Single-target removal, clean-plate and harmonise crops drop the mask image (igwire); the brief names the area instead.
      const maskFree = item.cropOnly && (item.patchKind === 'remove' || item.patchKind === 'clean-plate' || item.patchKind === 'paste-harmonize');
      if (item.expectedOrder === 'text-first') {
        expect(sentBody!.input.map(p => p.type)).toEqual(maskFree ? ['text', 'text', 'image'] : ['text', 'text', 'image', 'text', 'image']);
        expect(sentBody!.input[0]!.text).toMatch(/^Edit Image 1 in place to return the /u);
        expect(sentBody!.input[1]!.text).toMatch(/^Image 1: source photograph/u);
        textFirstCount += 1;
      } else {
        expect(sentBody!.input.map(p => p.type)).toEqual(maskFree ? ['text', 'image', 'text'] : ['text', 'image', 'text', 'image', 'text']);
        expect(sentBody!.input[0]!.text).toMatch(/^Image 1: source photograph/u);
        expect(sentBody!.input.at(-1)!.text).toMatch(/^Edit Image 1 in place to return the /u);
        imageFirstCount += 1;
      }
      if (item.cropOnly) {
        const sourceHeader = sentBody!.input.find(part => part.text?.startsWith('Image 1: '))!.text!;
        const dimensions = /\((\d+)x(\d+) px\)/u.exec(sourceHeader)!;
        const textBytes = sentBody!.input.reduce((total, part) => total + Buffer.byteLength(part.text ?? ''), 0);
        const sentBound = geminiRegionalLowCostBound(editModel, Number(dimensions[1]), Number(dimensions[2]), textBytes, item.expectedThinking)!;
        // The quote is fixed before the wire is built; a mask-free call sends one image fewer, so it stays covered.
        if (maskFree) expect(quote).toBeGreaterThanOrEqual(sentBound); else expect(quote).toBe(sentBound);
        expect(quote).toBeLessThanOrEqual(GEMINI_REGIONAL_MIN_SERVICE_CEILING_MICROS);
        quotes.set(item.patchKind, quote);
      }
    }
    expect(quotes.get('paste-harmonize')!).toBeLessThan(quotes.get('surgical-repair')!);
    expect(quotes.get('remove')!).toBeLessThan(quotes.get('surgical-repair')!);
    expect(quotes.get('clean-plate')!).toBeLessThan(quotes.get('surgical-repair')!);
    expect(quotes.get('composite-relight')!).toBeLessThan(quotes.get('surgical-repair')!);
    console.info(`Gemini task-aware thinking_level & order: reached=${cases.length} medium=3 minimal=4 textFirst=${textFirstCount} imageFirst=${imageFirstCount}`);
  });
});

it('uses the isolated 2K identity, centered carrier and exact protected source crop', async () => {
  const width = 2400, height = 1600;
  const rgba = new Uint8Array(width * height * 4).fill(33);
  const maskBytes = new Uint8Array(rgba.length);
  maskBytes[7] = 255;
  const largeSource = { ...source, ...encodeGeneralImagePixels(width, height, rgba)! };
  const largeMask = { ...mask, ...encodeGeneralImagePixels(width, height, maskBytes)! };
  const carrier = new Uint8Array(2528 * 1696 * 4).fill(180);
  const response = jpeg.encode({ width: 2528, height: 1696, data: carrier }, 80).data.toString('base64');
  const fetcher = vi.fn<typeof fetch>(async (_url, init) => {
    if (init?.method !== 'POST') return catalog();
    const body = JSON.parse(String(init.body));
    expect(Buffer.byteLength(String(init.body))).toBeLessThan(50000000);
    expect(body.response_format).toEqual({ type: 'image', mime_type: 'image/jpeg', aspect_ratio: '3:2', image_size: '2K' });
    expect(body.generation_config).toEqual({ max_output_tokens: 4096, thinking_level: 'minimal', tool_choice: 'none' });
    const pngs = body.input.filter((item: { type: string }) => item.type === 'image');
    const padded = await decodePngPixels(Buffer.from(pngs[0].data, 'base64'));
    expect([padded.width, padded.height]).toEqual([2528, 1696]);
    expect(Array.from(padded.data.slice((48 * 2528 + 64) * 4, (48 * 2528 + 64) * 4 + 4))).toEqual([33, 33, 33, 33]);
    expect(Array.from(padded.data.slice(0, 4))).toEqual([0, 0, 0, 0]);
    return output(response, { usage: capturedUsage });
  });
  const adapter = createGeminiImageService({ model, apiKey: 'local-test-key', maxCostMicrosPerCall: cap, imageSize: '2K', fetcher });
  expect(await adapter.status(signal())).toMatchObject({ executionRevision: 'gemini-image-jpeg-2k-v3', maxCostMicrosPerCall: cap });
  const result = await adapter.imageEdit({ ...request, source: largeSource, mask: largeMask }, signal());
  expect([result.pixels.width, result.pixels.height]).toEqual([width, height]);
  const actual = decodeGeneralImagePixels(result.pixels)!;
  // A one-pixel mask gets a quarter-strength linear-light blend from the cosine feather.
  expect(Array.from(actual.slice(0, 12))).toEqual([33, 33, 33, 33, 99, 99, 99, 33, 33, 33, 33, 33]);
  const expected = Uint8Array.from(rgba); expected.set([99, 99, 99, 33], 4);
  expect(Buffer.from(actual).equals(Buffer.from(expected))).toBe(true);
  // 1,120 image tokens cannot be a 2K image, so the breakdown is refused; the parseable totals settle at the quote as actual.
  expect(result).toMatchObject({ chargedMicros: 615_648, costStatus: 'actual', reservedMicros: cap, usage: { imageOutputTokens: 1340 } });
  expect(result.measurements).toEqual({ sourceWidth: width, sourceHeight: height, carrierWidth: 2528, carrierHeight: 1696, carrierSourceX: 64, carrierSourceY: 48, carrierSourceAreaFraction: width * height / (2528 * 1696), providerOutputWidth: 2528, providerOutputHeight: 1696, transportResampled: 0, ...driftSkipped(2), carrierRegistrationChecked: 1, boundarySpillChecked: 1, outsideFeatherMaxDelta: 0, detailRestorationVersion: 3, detailSourceFraction: 0, detailCandidateFraction: 1 });
  expect(parseGeneralImageServiceResult(JSON.parse(JSON.stringify(result)))).toEqual(result);
}, 20000);

it.each([
  { ratio: '4:1', width: 1704, height: 365, carrierWidth: 2048, carrierHeight: 512, x: 172, y: 73, otherWidth: 2064, otherHeight: 512 },
  { ratio: '1:4', width: 365, height: 1704, carrierWidth: 512, carrierHeight: 2048, x: 73, y: 172, otherWidth: 512, otherHeight: 2064 },
])('uses the documented exact $ratio carrier without resampling and rejects off-table geometry', async ({ ratio, width, height, carrierWidth, carrierHeight, x, y, otherWidth, otherHeight }) => {
  const rgba = new Uint8Array(width * height * 4).fill(33);
  for (let offset = 3; offset < rgba.length; offset += 4) rgba[offset] = 99;
  const maskBytes = new Uint8Array(rgba.length);
  maskBytes[7] = 255;
  const logicalSource = { ...source, ...encodeGeneralImagePixels(width, height, rgba)! };
  const logicalMask = { ...mask, ...encodeGeneralImagePixels(width, height, maskBytes)! };
  const jpegData = jpeg.encode({ width: carrierWidth, height: carrierHeight, data: new Uint8Array(carrierWidth * carrierHeight * 4).fill(180) }, 80).data;
  expect(hasExpectedGeminiJpegGeometry(jpegData, carrierWidth, carrierHeight)).toBe(true);
  const fetcher = vi.fn<typeof fetch>(async (_url, init) => {
    if (init?.method !== 'POST') return catalog();
    const body = JSON.parse(String(init.body));
    expect(body.response_format).toEqual({ type: 'image', mime_type: 'image/jpeg', aspect_ratio: ratio, image_size: '1K' });
    const inputs = body.input.filter((item: { type: string }) => item.type === 'image');
    const padded = await decodePngPixels(Buffer.from(inputs[0].data, 'base64'));
    const guide = await decodePngPixels(Buffer.from(inputs[1].data, 'base64'));
    expect([padded.width, padded.height, guide.width, guide.height]).toEqual([carrierWidth, carrierHeight, carrierWidth, carrierHeight]);
    const offset = (y * carrierWidth + x) * 4;
    expect(Array.from(padded.data.slice(offset, offset + 8))).toEqual([33, 33, 33, 99, 33, 33, 33, 99]);
    expect(Array.from(padded.data.slice(0, 4))).toEqual([0, 0, 0, 0]);
    expect(Array.from(guide.data.slice(offset, offset + 8))).toEqual([0, 0, 0, 255, 255, 255, 255, 255]);
    return output(jpegData.toString('base64'));
  });
  const adapter = service(fetcher);
  const result = await adapter.imageEdit({ ...request, source: logicalSource, mask: logicalMask }, signal());
  expect([result.pixels.width, result.pixels.height]).toEqual([width, height]);
  // A one-pixel mask gets a quarter-strength linear-light blend from the cosine feather.
  const expected = Uint8Array.from(rgba); expected.set([99, 99, 99, 99], 4);
  expect(Buffer.from(decodeGeneralImagePixels(result.pixels)!).equals(Buffer.from(expected))).toBe(true);
  expect(result.measurements).toEqual({ sourceWidth: width, sourceHeight: height, carrierWidth, carrierHeight, carrierSourceX: x, carrierSourceY: y, carrierSourceAreaFraction: width * height / (carrierWidth * carrierHeight), providerOutputWidth: carrierWidth, providerOutputHeight: carrierHeight, transportResampled: 0, ...driftSkipped(2), carrierRegistrationChecked: 1, boundarySpillChecked: 1, outsideFeatherMaxDelta: 0, detailRestorationVersion: 3, detailSourceFraction: 0, detailCandidateFraction: 1 });
  expect(result).toMatchObject({ chargedMicros: 598_848, costStatus: 'upper-bound' });
  expect(parseGeneralImageServiceResult(JSON.parse(JSON.stringify(result)))).toEqual(result);
  const wrong = jpeg.encode({ width: otherWidth, height: otherHeight, data: new Uint8Array(otherWidth * otherHeight * 4) }, 80).data;
  expect(hasExpectedGeminiJpegGeometry(wrong, carrierWidth, carrierHeight)).toBe(false);
  const wrongFetcher = vi.fn<typeof fetch>(async (_url, init) => init?.method === 'POST' ? output(wrong.toString('base64')) : catalog());
  await expect(service(wrongFetcher).imageEdit({ ...request, source: logicalSource, mask: logicalMask }, signal())).rejects.toMatchObject({ name: 'ImageServiceFailure', kind: 'invalid', dispatch: 'sent' });
});

describe('Gemini drift correction on the paste-back', () => {
  const size = 240, inside = (x: number, y: number) => x >= 80 && x < 160 && y >= 80 && y < 160;
  const toLinear = (value: number) => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  const toByte = (value: number) => { const v = Math.max(0, Math.min(1, value)); return Math.round(255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055)); };
  // Mild drift stays below detail restoration's tone threshold.
  const mild = [1.07, 0.96, 1.03];
  const drift = (bytes: Uint8Array, gains: readonly number[]) => bytes.map((value, index) => index % 4 === 3 ? 255 : toByte(gains[index % 4]! * toLinear(value / 255)));
  const rgba = new Uint8Array(size * size * 4), maskBytes = new Uint8Array(rgba.length);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    rgba.set([60 + Math.round(40 * Math.sin(x / 9) + y / 4), 90 + Math.round(30 * Math.cos(y / 11)), 120 + Math.round(x / 3), 255], (y * size + x) * 4);
    if (inside(x, y)) maskBytes[(y * size + x) * 4 + 3] = 255;
  }
  const driftSource = { ...source, ...encodeGeneralImagePixels(size, size, rgba)! }, driftMask = { ...mask, ...encodeGeneralImagePixels(size, size, maskBytes)! };
  async function edit(carrier: 'padded' | 'full-frame', gains: readonly number[], driftMode?: 'apply' | 'measure') {
    let frame: Uint8Array;
    if (carrier === 'padded') { frame = new Uint8Array(canvasWidth * canvasHeight * 4); for (let row = 0; row < size; row++) frame.set(rgba.subarray(row * size * 4, (row + 1) * size * 4), ((row + 392) * canvasWidth + 392) * 4); }
    else frame = prepareGeminiFullFrame(rgba, createGeminiFrameMapping(size, size, canvasWidth, canvasHeight)!);
    const reply = jpeg.encode({ width: canvasWidth, height: canvasHeight, data: drift(frame, gains) }, 100).data;
    const options = { model, apiKey: 'local-test-key', maxCostMicrosPerCall: cap, driftMode, fetcher: vi.fn<typeof fetch>(async (_url, init) => init?.method === 'POST' ? output(reply.toString('base64')) : catalog()) };
    const adapter = carrier === 'padded' ? createGeminiImageService(options) : createExperimentalGeminiFullFrameImageService(options);
    const identity = carrier === 'padded' ? undefined : await adapter.status(signal());
    const result = await adapter.imageEdit({ ...request, source: driftSource, mask: driftMask, imageService: identity }, signal());
    // The pre-drift pipeline: inward 2 px feathered paste of the decoded carrier, detail restoration, detail guard.
    const decoded = await jpegDecode.decodeGeminiJpeg(reply, canvasWidth, canvasHeight, signal(), '1K');
    const mapped = carrier === 'padded' ? Uint8Array.from({ length: size * size * 4 }, (_, index) => decoded[((Math.floor(index / 4 / size) + 392) * canvasWidth + Math.floor(index / 4) % size + 392) * 4 + index % 4]!) : mapGeminiFullFrame(decoded, createGeminiFrameMapping(size, size, canvasWidth, canvasHeight)!);
    const unmodified = guardGenerativeDetail(rgba, restoreGenerativeDetail(rgba, pasteGeminiFullFrame(mapped, rgba, maskBytes, size, size), maskBytes, size, size).pixels, size, size).pixels;
    return { result, pixels: decodeGeneralImagePixels(result.pixels)!, unmodified };
  }
  it.each(['padded', 'full-frame'] as const)('applies ring-referenced low-frequency drift correction on the %s carrier by default and supports measure-only mode', async (carrier) => {
    const { result, pixels, unmodified } = await edit(carrier, mild);
    expect(result.measurements).toMatchObject({ driftSkipCode: 0 });
    expect(result.measurements.driftDeltaEOutsideBefore).toBeGreaterThan(1.5);
    expect(result.measurements.driftDeltaEOutsideAfter).toBeLessThan(result.measurements.driftDeltaEOutsideBefore! - 0.5);
    expect(result.measurements.driftCalibrationPixels).toBeGreaterThanOrEqual(5000);
    // Pixels outside the mask stay verbatim source.
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      if (!inside(x, y)) {
        const o = (y * size + x) * 4;
        expect(Array.from(pixels.subarray(o, o + 4))).toEqual(Array.from(rgba.subarray(o, o + 4)));
      }
    }
    // Best-of ranking appends four keys only while the record stays within 32.
    expect(Object.keys(result.measurements).length).toBeLessThanOrEqual(28);
    expect(parseGeneralImageServiceResult(JSON.parse(JSON.stringify(result)))).toEqual(result);

    // Explicit measure mode leaves the paste-back byte-identical to pre-drift.
    const measured = await edit(carrier, mild, 'measure');
    expect(measured.result.measurements).toMatchObject({ driftSkipCode: 4 });
    expect(Buffer.from(measured.pixels).equals(Buffer.from(unmodified))).toBe(true);
  }, 20000);
});
