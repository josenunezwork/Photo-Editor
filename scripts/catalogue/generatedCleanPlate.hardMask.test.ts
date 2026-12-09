import { describe, expect, it } from 'vitest';
import { PNG } from 'pngjs';
import type { Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import { buildGeminiInteractionsRequestBody } from '../engine-eval/imggenCoreFlowPilot';
import { buildBatchGenerateContentRequest } from '../generalImageWorker/geminiBatchImageService';
import { geminiRegionalPromptBytes } from '../generalImageWorker/geminiEditInput';
import { geminiRegionalLowCostBound } from '../generalImageWorker/imagePrices';
import { outsideWrites } from '../engine-eval/removalMaskAtlas';
import { CLEAN_PLATE_HARD_MASK_MODEL, prepareCleanPlate, registerCleanPlate } from './generatedCleanPlate';

/** A grey panel with fine grain and a red mark; `paint` adds whatever the case needs before the plate is planned. */
function photo(width: number, height: number, mark: { x: number; y: number; width: number; height: number },
  paint?: (set: (x: number, y: number, rgba: readonly number[]) => void) => void) {
  const source: Raster = { width, height, data: new Uint8Array(width * height * 4) };
  const clean: Raster = { width, height, data: new Uint8Array(width * height * 4) };
  const permission = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const tone = 168 + ((x * 7 + y * 13) % 5);
    source.data.set([tone, tone, tone, 255], (y * width + x) * 4);
  }
  paint?.((x, y, rgba) => source.data.set(rgba, (y * width + x) * 4));
  clean.data.set(source.data);
  for (let y = mark.y; y < mark.y + mark.height; y++) for (let x = mark.x; x < mark.x + mark.width; x++) {
    source.data.set([214, 32, 44, 255], (y * width + x) * 4);
    permission[y * width + x] = 255;
  }
  return { source, clean, permission };
}
const decode = (base64: string) => PNG.sync.read(Buffer.from(base64, 'base64'));
const mark = { x: 380, y: 300, width: 140, height: 44 };

describe('clean plate on the Nano Banana 3 hard mask', () => {
  it('sends one native crop of at least 512 px with a tagged mask, no output cap, no aspect ratio and no reference', () => {
    const { source, permission } = photo(900, 700, mark);
    const plan = prepareCleanPlate(source, permission)!;
    const envelope = prepareCleanPlate(source, permission, { route: 'envelope' })!;
    expect(plan).toMatchObject({ route: 'hard-mask', payload: { model: CLEAN_PLATE_HARD_MASK_MODEL, hardMask: true, imageSize: '1K' } });
    expect(plan.payload.samePhotoReference).toBeUndefined();
    expect(plan.envelopeReason).toBeUndefined();
    const { roi } = plan;
    expect(Math.min(roi.width, roi.height)).toBeGreaterThanOrEqual(512);
    expect(roi.width * roi.height).toBeLessThanOrEqual(1024 * 1024);
    expect(roi.width * roi.height).toBeLessThan(source.width * source.height);
    // The crop holds the envelope's own crop: the mark with its margin.
    expect(roi.x).toBeLessThanOrEqual(envelope.roi.x);
    expect(roi.y).toBeLessThanOrEqual(envelope.roi.y);
    expect(roi.x + roi.width).toBeGreaterThanOrEqual(envelope.roi.x + envelope.roi.width);
    expect(roi.y + roi.height).toBeGreaterThanOrEqual(envelope.roi.y + envelope.roi.height);
    // What leaves the device: exactly that crop's pixels and a black and white mask on the same grid.
    const base = decode(plan.payload.sourcePngBase64), sentMask = decode(plan.payload.maskPngBase64);
    expect([base.width, base.height, sentMask.width, sentMask.height]).toEqual([roi.width, roi.height, roi.width, roi.height]);
    for (const [x, y] of [[0, 0], [roi.width - 1, roi.height - 1], [200, 310], [17, 400]] as const) {
      const sent = (y * roi.width + x) * 4, at = ((y + roi.y) * source.width + x + roi.x) * 4;
      expect([...base.data.subarray(sent, sent + 4)]).toEqual([...source.data.subarray(at, at + 4)]);
    }
    const white = (x: number, y: number) => sentMask.data[((y - roi.y) * roi.width + x - roi.x) * 4];
    expect(white(mark.x + 10, mark.y + 10)).toBe(255);
    expect(white(mark.x - 8, mark.y - 8)).toBe(255); // the boundary margin
    expect(white(mark.x - 60, mark.y - 60)).toBe(0);
    expect(sentMask.data.every((value, i) => i % 4 === 3 ? value === 255 : value === 0 || value === 255)).toBe(true);

    const body = JSON.parse(buildGeminiInteractionsRequestBody(plan.payload)) as {
      model: string; input: { type: string; mime_type?: string; annotations?: { reference_type: string }[] }[];
      generation_config: Record<string, unknown>; response_format: Record<string, unknown> };
    expect(body.model).toBe('gemini-nano-banana-3');
    expect(body.generation_config).toEqual({ thinking_level: 'minimal', tool_choice: 'none' });
    expect(body.response_format).toEqual({ type: 'image', mime_type: 'image/png', image_size: '1K', background: 'opaque' });
    const images = body.input.filter(part => part.type === 'image');
    expect(images.map(part => part.annotations?.[0]?.reference_type)).toEqual(['base_image', 'mask']);
    expect(images.every(part => part.mime_type === 'image/png')).toBe(true);
    const batch = buildBatchGenerateContentRequest(plan.payload);
    expect(batch.contents[0]!.parts.flatMap(part => 'inlineData' in part ? [part.imageMetadata?.referenceType] : [])).toEqual(['BASE_IMAGE', 'MASK']);
    expect(batch.generationConfig).toEqual({ responseModalities: ['IMAGE'], imageConfig: { imageSize: '1K', background: 'OPAQUE' },
      thinkingConfig: { thinkingLevel: 'minimal' } });
  });

  it('holds the Nano Banana 3 regional bound for the crop it sends, inside the $0.15 regional hold', () => {
    for (const [width, height, box] of [[900, 700, mark], [1600, 1400, { x: 300, y: 300, width: 600, height: 560 }]] as const) {
      const { source, permission } = photo(width, height, box);
      const plan = prepareCleanPlate(source, permission)!;
      expect(plan.route).toBe('hard-mask');
      const { carrierWidth, carrierHeight, prompt } = plan.payload;
      expect(plan.quote).toBe(geminiRegionalLowCostBound('gemini-nano-banana-3', carrierWidth, carrierHeight,
        geminiRegionalPromptBytes(carrierWidth, carrierHeight, prompt, []), 'minimal', 0));
      expect(plan.quote).toBeGreaterThan(33_600);
      expect(plan.quote).toBeLessThanOrEqual(150_000);
    }
  });

  it('keeps the earlier 2.1 envelope request, unchanged, when asked and whenever the hard mask cannot take the plate', () => {
    const forced = (() => { const { source, permission } = photo(900, 700, mark); return prepareCleanPlate(source, permission, { route: 'envelope' })!; })();
    expect(forced).toMatchObject({ route: 'envelope', envelopeReason: 'forced', payload: { model: 'gemini-nano-banana-2.1' } });
    expect(forced.payload.hardMask).toBeUndefined();
    const body = JSON.parse(buildGeminiInteractionsRequestBody(forced.payload)) as {
      input: { annotations?: unknown }[]; generation_config: Record<string, unknown>; response_format: Record<string, unknown> };
    expect(body.generation_config).toEqual({ max_output_tokens: 3072, thinking_level: 'minimal', tool_choice: 'none' });
    expect(body.response_format).toMatchObject({ mime_type: 'image/jpeg', aspect_ratio: forced.payload.ratio });
    expect(body.input.some(part => part.annotations !== undefined)).toBe(false);

    const cases = [
      ['no-hard-mask-window', photo(480, 400, { x: 200, y: 180, width: 80, height: 30 })],
      ['crop-over-half-the-photo', photo(512, 512, { x: 200, y: 240, width: 80, height: 30 })],
      // A 512 px window on a 700 x 520 photo is 72% of it: most of the photo, not a crop.
      ['crop-over-half-the-photo', photo(700, 520, { x: 300, y: 240, width: 80, height: 30 })],
      ['crop-over-one-megapixel', photo(1600, 1400, { x: 200, y: 200, width: 900, height: 800 })],
      ['no-hard-mask-window', photo(900, 700, mark, set => set(mark.x - 90, mark.y + 20, [170, 170, 170, 120]))],
      // A bounded brown block that touches the mark's right edge: the mask boundary would cut it.
      ['neighbour-touches-mark', photo(900, 700, mark, set => {
        for (let y = mark.y - 30; y < mark.y + mark.height + 30; y++) for (let x = mark.x + mark.width; x < mark.x + mark.width + 90; x++) set(x, y, [96, 58, 30, 255]);
      })],
    ] as const;
    for (const [reason, { source, permission }] of cases) {
      const plan = prepareCleanPlate(source, permission)!;
      expect(plan, reason).toMatchObject({ route: 'envelope', envelopeReason: reason, payload: { model: 'gemini-nano-banana-2.1' } });
      // The fallback is the forced envelope itself, byte for byte.
      const same = prepareCleanPlate(source, permission, { route: 'envelope' })!;
      expect(plan.payload).toEqual(same.payload);
      expect(plan.quote).toBe(same.quote);
    }
  });

  it('writes a native reply only inside the mark and refuses a reply that is not the crop it asked for', () => {
    const { source, clean, permission } = photo(900, 700, mark);
    const plan = prepareCleanPlate(source, permission)!;
    const { roi } = plan;
    const reply: Raster = { width: roi.width, height: roi.height, data: new Uint8Array(roi.width * roi.height * 4) };
    // The provider returns the clean crop, slightly brighter everywhere: only the mark may take its pixels.
    for (let y = 0; y < roi.height; y++) for (let x = 0; x < roi.width; x++) {
      const at = ((y + roi.y) * source.width + x + roi.x) * 4, to = (y * roi.width + x) * 4;
      reply.data.set([clean.data[at]! + 1, clean.data[at + 1]! + 1, clean.data[at + 2]! + 1, 255], to);
    }
    const { draft } = registerCleanPlate(source, plan, reply);
    expect(outsideWrites(source, draft, permission)).toBe(0);
    const inside = ((mark.y + 20) * source.width + mark.x + 60) * 4;
    expect(Math.abs(draft.data[inside]! - clean.data[inside]!)).toBeLessThanOrEqual(6);
    expect(Math.abs(draft.data[inside + 1]! - clean.data[inside + 1]!)).toBeLessThanOrEqual(6);
    const resized: Raster = { width: roi.width + 64, height: roi.height, data: new Uint8Array((roi.width + 64) * roi.height * 4).fill(255) };
    expect(() => registerCleanPlate(source, plan, resized)).toThrow('incompatible clean-plate geometry');
  });
});
