import { describe, expect, it, vi } from 'vitest';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageServiceRequest } from '@/lib/automation/generalImage/types';
import {
  createExperimentalGeminiFullFrameImageService, createGeminiImageService, geminiLiteImageUsageMicros, GEMINI_IMAGE_LITE_MIN_RESERVATION_MICROS as liteCap,
  GEMINI_IMAGE_LITE_MODEL, GEMINI_IMAGE_LITE_USAGE_BOUNDS, GEMINI_IMAGE_MIN_RESERVATION_MICROS as cap, type GeminiImageModel,
} from './geminiImageService';
import { imageEditBestOfDescriptor } from './imageEditBestOf';

const DEFAULT_MODEL = 'gemini-nano-banana-2.1';
const catalog = (names: string[]) => new Response(JSON.stringify({ models: names.map(name => ({ name: `models/${name}` })) }), { status: 200 });
function fixture(width: number, height: number): Pick<GeneralImageServiceRequest, 'source' | 'mask'> {
  const rgba = new Uint8Array(width * height * 4), maskBytes = new Uint8Array(rgba.length);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const offset = (y * width + x) * 4;
    rgba.set([(x * 7 + y * 3) % 256, (x * 2 + y * 11) % 256, (x * 5 + 40) % 256, 255], offset);
    if (x > width / 3 && x < 2 * width / 3 && y > height / 3 && y < 2 * height / 3) maskBytes[offset + 3] = 255;
  }
  return { source: { ...encodeGeneralImagePixels(width, height, rgba)!, id: 'source', name: 'Source', role: 'source' } as GeneralImageAsset, mask: { ...encodeGeneralImagePixels(width, height, maskBytes)!, id: 'mask', name: 'Mask', role: 'mask' } as GeneralImageAsset };
}
function recorder(names = [DEFAULT_MODEL, GEMINI_IMAGE_LITE_MODEL]) {
  const sent: string[] = [];
  const fetcher = vi.fn<typeof fetch>(async (_url, init) => {
    if (init?.method !== 'POST') return catalog(names);
    sent.push(String(init.body));
    return new Response('{}', { status: 500 });
  });
  return { sent, fetcher };
}
async function fullFrameBody(model: GeminiImageModel | undefined, maxCost: number, width: number, height: number): Promise<{ descriptor: { model: string; executionRevision: string; maxCostMicrosPerCall: number }; body: Record<string, unknown> | null }> {
  const { sent, fetcher } = recorder();
  const adapter = createExperimentalGeminiFullFrameImageService({ apiKey: 'local-test-key', maxCostMicrosPerCall: maxCost, fetcher, ...(model ? { model } : {}) });
  const descriptor = await adapter.status(new AbortController().signal);
  await adapter.imageEdit({ version: GENERAL_IMAGE_PROTOCOL, taskId: 'lite', intentEpoch: 0, prompt: 'Recolor the panel.', ...fixture(width, height), maxCostMicros: maxCost, imageService: descriptor }, new AbortController().signal).catch(() => undefined);
  return { descriptor, body: sent[0] ? JSON.parse(sent[0]) as Record<string, unknown> : null };
}

describe('Gemini image model option', () => {
  it('keeps the default model, revision and body when the default is named explicitly', async () => {
    const omitted = await fullFrameBody(undefined, cap, 240, 240), named = await fullFrameBody(DEFAULT_MODEL, cap, 240, 240);
    expect(omitted.descriptor).toEqual({ provider: 'gemini', model: DEFAULT_MODEL, maxCostMicrosPerCall: cap, executionRevision: 'gemini-image-jpeg-full-frame-v3' });
    expect(named).toEqual(omitted);
  });

  it('gives Lite its own model, revision suffix and hold, and otherwise the same full-frame body', async () => {
    const lite = await fullFrameBody(GEMINI_IMAGE_LITE_MODEL, liteCap, 240, 240), standard = await fullFrameBody(undefined, cap, 240, 240);
    expect(lite.descriptor).toEqual({ provider: 'gemini', model: GEMINI_IMAGE_LITE_MODEL, maxCostMicrosPerCall: 300_000, executionRevision: 'gemini-image-jpeg-full-frame-v3-lite-v1' });
    expect(lite.body?.model).toBe(GEMINI_IMAGE_LITE_MODEL);
    expect({ ...lite.body, model: DEFAULT_MODEL }).toEqual(standard.body);
    const { fetcher } = recorder();
    const focus = createExperimentalGeminiFullFrameImageService({ apiKey: 'local-test-key', maxCostMicrosPerCall: liteCap, fetcher, focusWindow: 'auto', model: GEMINI_IMAGE_LITE_MODEL });
    expect((await focus.status(new AbortController().signal)).executionRevision).toBe('gemini-image-jpeg-full-frame-v4-lite-v1');
  });

  it('keeps Lite to the ten aspect ratios every Gemini 3 image model documents', async () => {
    const standard = await fullFrameBody(undefined, cap, 2048, 512), lite = await fullFrameBody(GEMINI_IMAGE_LITE_MODEL, liteCap, 2048, 512);
    expect((standard.body?.response_format as { aspect_ratio: string }).aspect_ratio).toBe('4:1');
    // No shared ratio maps a 4:1 source exactly, so Lite refuses it before any send instead of requesting an undocumented size.
    expect(lite.body).toBeNull();
    // The padded carrier applies the same rule: a 4:1 source fits only the 2048x512 carrier, which Lite does not request.
    const padded = async (model: GeminiImageModel | undefined, maxCost: number) => {
      const { sent, fetcher } = recorder();
      const adapter = createGeminiImageService({ apiKey: 'local-test-key', maxCostMicrosPerCall: maxCost, fetcher, ...(model ? { model } : {}) });
      await adapter.imageEdit({ version: GENERAL_IMAGE_PROTOCOL, taskId: 'lite', intentEpoch: 0, prompt: 'Recolor the panel.', ...fixture(2000, 500), maxCostMicros: maxCost }, new AbortController().signal).catch(() => undefined);
      return sent[0] ? (JSON.parse(sent[0]) as { response_format: { aspect_ratio: string } }).response_format.aspect_ratio : null;
    };
    expect(await padded(undefined, cap)).toBe('4:1');
    expect(await padded(GEMINI_IMAGE_LITE_MODEL, liteCap)).toBeNull();
  });

  it('refuses an unknown model, a Lite 2K carrier and holds below each model floor', () => {
    const fetcher = recorder().fetcher;
    expect(() => createGeminiImageService({ apiKey: 'k', maxCostMicrosPerCall: cap, fetcher, model: 'gemini-3.1-flash-image' as GeminiImageModel })).toThrow('Gemini image model is not admitted.');
    expect(() => createGeminiImageService({ apiKey: 'k', maxCostMicrosPerCall: cap, fetcher, model: GEMINI_IMAGE_LITE_MODEL, imageSize: '2K' })).toThrow('only the 1K carrier');
    expect(() => createGeminiImageService({ apiKey: 'k', maxCostMicrosPerCall: liteCap - 1, fetcher, model: GEMINI_IMAGE_LITE_MODEL })).toThrow('configuration is unavailable');
    expect(() => createGeminiImageService({ apiKey: 'k', maxCostMicrosPerCall: liteCap, fetcher })).toThrow('configuration is unavailable');
  });

  it('requires Lite in the catalog and refuses a default-model identity on a Lite service', async () => {
    const missing = recorder([DEFAULT_MODEL]);
    const absent = createExperimentalGeminiFullFrameImageService({ apiKey: 'k', maxCostMicrosPerCall: liteCap, fetcher: missing.fetcher, model: GEMINI_IMAGE_LITE_MODEL });
    await expect(absent.status(new AbortController().signal)).rejects.toThrow('Lite image model is unavailable');
    const { sent, fetcher } = recorder();
    const lite = createExperimentalGeminiFullFrameImageService({ apiKey: 'k', maxCostMicrosPerCall: liteCap, fetcher, model: GEMINI_IMAGE_LITE_MODEL });
    const imageService = { provider: 'gemini' as const, model: DEFAULT_MODEL, maxCostMicrosPerCall: liteCap, executionRevision: 'gemini-image-jpeg-full-frame-v3-lite-v1' };
    await expect(lite.imageEdit({ version: GENERAL_IMAGE_PROTOCOL, taskId: 'lite', intentEpoch: 0, prompt: 'Recolor.', ...fixture(240, 240), maxCostMicros: liteCap, imageService }, new AbortController().signal)).rejects.toMatchObject({ dispatch: 'notSent' });
    expect(sent).toHaveLength(0);
  });

  it('prices Lite usage at the verified rates and keeps the admitted maximum inside the hold', () => {
    // Shape of a real Interactions usage block (wave24 call-1), priced at Lite rates.
    const usage = { total_input_tokens: 2577, initial_input_tokens: 2715, total_output_tokens: 1393, output_tokens_by_modality: [{ modality: 'image', tokens: 1120 }], total_thought_tokens: 0 };
    expect(geminiLiteImageUsageMicros(usage)).toBe(Math.ceil((2577 + 2715) * 0.25 + 1120 * 30 + 273 * 1.5));
    expect(geminiLiteImageUsageMicros({ ...usage, output_tokens_by_modality: undefined })).toBe(Math.ceil((2577 + 2715) * 0.25 + 1393 * 30));
    const { input, output, thought } = GEMINI_IMAGE_LITE_USAGE_BOUNDS;
    const maximum = geminiLiteImageUsageMicros({ total_input_tokens: input, initial_input_tokens: input, total_output_tokens: output, total_thought_tokens: thought })!;
    expect(maximum).toBe(253_952);
    expect(maximum).toBeLessThanOrEqual(liteCap);
    expect(geminiLiteImageUsageMicros({ ...usage, total_output_tokens: output + 1 })).toBeNull();
    expect(geminiLiteImageUsageMicros({ ...usage, initial_input_tokens: input + 1 })).toBeNull();
    expect(geminiLiteImageUsageMicros({ ...usage, total_thought_tokens: thought + 1 })).toBeNull();
  });

  it('bundles three ranked Lite arms within protocol bounds', () => {
    const arm = { provider: 'gemini' as const, model: GEMINI_IMAGE_LITE_MODEL, maxCostMicrosPerCall: liteCap, executionRevision: 'gemini-image-jpeg-full-frame-v4-lite-v1' };
    expect(imageEditBestOfDescriptor(arm, { arms: 3, rankCeilingMicros: 20_000 })).toEqual({ provider: 'gemini', model: GEMINI_IMAGE_LITE_MODEL, maxCostMicrosPerCall: 920_000, executionRevision: 'gemini-image-jpeg-full-frame-v4-lite-v1-best-of-3-ranked-v1' });
  });
});
