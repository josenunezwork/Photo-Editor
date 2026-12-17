import { describe, expect, it, vi } from 'vitest';
import * as jpeg from 'jpeg-js';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageServiceRequest } from '@/lib/automation/generalImage/types';
import {
  createExperimentalGeminiFullFrameImageService, createGeminiFullFrameImageService, createGeminiImageService, GEMINI_IMAGE_DEFAULT_MODEL,
  GEMINI_IMAGE_LITE_MIN_RESERVATION_MICROS as liteCap, GEMINI_IMAGE_LITE_MODEL, GEMINI_IMAGE_MIN_RESERVATION_MICROS as cap,
  GEMINI_IMAGE_NANO_BANANA_2_1_MODEL, GEMINI_REGIONAL_MIN_SERVICE_CEILING_MICROS, selectGeminiFullFramePlan, type GeminiImageModel,
} from './geminiImageService';
import { geminiImageCostBound } from './imagePrices';
import { createInMemoryImageReservationLedger } from './imageReservationLedger';
import { createPaidImageCallRunner } from './paidImageCall';

const DEFAULT_MODEL = 'gemini-nano-banana-3';
const PREVIOUS_MODEL = 'gemini-nano-banana-2.1';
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
function recorder(names = [DEFAULT_MODEL, PREVIOUS_MODEL, GEMINI_IMAGE_LITE_MODEL]) {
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
  it('defaults to Nano Banana 3 with its own revision suffix and no max_output_tokens, which the model rejects', async () => {
    expect(GEMINI_IMAGE_DEFAULT_MODEL).toBe(DEFAULT_MODEL);
    const omitted = await fullFrameBody(undefined, cap, 240, 240), named = await fullFrameBody(DEFAULT_MODEL, cap, 240, 240);
    expect(omitted.descriptor).toEqual({ provider: 'gemini', model: DEFAULT_MODEL, maxCostMicrosPerCall: cap, executionRevision: 'gemini-image-jpeg-full-frame-v3-nb3-v1-mask-remove-v1' });
    expect(named).toEqual(omitted);
    expect(omitted.body?.model).toBe(DEFAULT_MODEL);
    expect(omitted.body?.generation_config).toEqual({ thinking_level: 'minimal', tool_choice: 'none' });
  });

  it('keeps a saved 2.1 configuration on 2.1 with its unchanged revision, output cap and canvases', async () => {
    const previous = await fullFrameBody(PREVIOUS_MODEL, cap, 1500, 1000), current = await fullFrameBody(undefined, cap, 1500, 1000);
    expect(previous.descriptor).toEqual({ provider: 'gemini', model: PREVIOUS_MODEL, maxCostMicrosPerCall: cap, executionRevision: 'gemini-image-jpeg-full-frame-v3' });
    expect(previous.body?.model).toBe(PREVIOUS_MODEL);
    expect(previous.body?.generation_config).toMatchObject({ max_output_tokens: 4096 });
    // Same 3:2 ratio, but each model's own documented size.
    expect(previous.body?.response_format).toEqual({ type: 'image', mime_type: 'image/jpeg', aspect_ratio: '3:2', image_size: '1K' });
    expect(current.body?.response_format).toEqual(previous.body?.response_format);
    expect(selectGeminiFullFramePlan(1500, 1000, null, 'Recolor.', '1K', 'off', PREVIOUS_MODEL)?.canvas).toMatchObject({ width: 1264, height: 848 });
    expect(selectGeminiFullFramePlan(1500, 1000, null, 'Recolor.', '1K', 'off', DEFAULT_MODEL)?.canvas).toMatchObject({ width: 1248, height: 832 });
    expect(selectGeminiFullFramePlan(1600, 1200, null, 'Recolor.', 'auto', 'auto', DEFAULT_MODEL)).toMatchObject({ imageSize: '2K', canvas: { ratio: '3:2', width: 2496, height: 1664 } });
    expect(selectGeminiFullFramePlan(1000, 1250, null, 'Recolor.', '1K', 'off', DEFAULT_MODEL)?.canvas).toMatchObject({ ratio: '4:5', width: 895, height: 1120 });
  });

  it('resolves the default while it is listed, newer Nano Banana or not, and 2.1 only when a configuration names it', async () => {
    const status = (names: string[], model?: GeminiImageModel) => createExperimentalGeminiFullFrameImageService({ apiKey: 'k', maxCostMicrosPerCall: cap, fetcher: recorder(names).fetcher, ...(model ? { model } : {}) }).status(new AbortController().signal);
    await expect(status([PREVIOUS_MODEL])).rejects.toThrow('Gemini image model is unavailable.');
    await expect(status([PREVIOUS_MODEL, 'gemini-nano-banana-4'])).rejects.toThrow('Gemini image model is unavailable.');
    await expect(status([PREVIOUS_MODEL, DEFAULT_MODEL, 'gemini-nano-banana-4'])).resolves.toMatchObject({ model: DEFAULT_MODEL });
    await expect(status([PREVIOUS_MODEL, DEFAULT_MODEL])).resolves.toMatchObject({ model: DEFAULT_MODEL });
    await expect(status([PREVIOUS_MODEL, DEFAULT_MODEL, 'gemini-nano-banana-4'], GEMINI_IMAGE_NANO_BANANA_2_1_MODEL)).resolves.toMatchObject({ model: PREVIOUS_MODEL });
    await expect(status([DEFAULT_MODEL], GEMINI_IMAGE_NANO_BANANA_2_1_MODEL)).rejects.toThrow('Gemini image model is unavailable.');
  });

  it('names a newer listed Nano Banana without calling it', async () => {
    for (const [names, newer] of [[[DEFAULT_MODEL, 'gemini-nano-banana-3.1', 'gemini-nano-banana-4', 'gemini-nano-banana-5-preview'], 'gemini-nano-banana-4'], [[PREVIOUS_MODEL, DEFAULT_MODEL], null]] as const) {
      const onNewerModel = vi.fn();
      const { fetcher } = recorder([...names]);
      await createGeminiFullFrameImageService({ apiKey: 'k', maxCostMicrosPerCall: cap, fetcher, onNewerModel }).status(new AbortController().signal);
      expect(onNewerModel.mock.calls).toEqual([[newer]]);
      expect(fetcher.mock.calls.every(([, init]) => init?.method !== 'POST')).toBe(true);
    }
  });

  it('decodes a Nano Banana 3 reply at its own canvas and settles the reported usage at the reviewed price', async () => {
    // Usage shape and counts as returned live on 2026-12-08 (1K, thinking minimal: 217 thought tokens, 1,120 image tokens).
    const usage = { total_tokens: 2861, total_input_tokens: 1524, initial_input_tokens: 1524, total_cached_tokens: 0,
      input_tokens_by_modality: [{ modality: 'text', tokens: 404 }, { modality: 'image', tokens: 1120 }],
      total_output_tokens: 1120, output_tokens_by_modality: [{ modality: 'image', tokens: 1120 }], total_tool_use_tokens: 0, total_thought_tokens: 217 };
    const { source } = fixture(1500, 1000);
    const posts: string[] = [];
    const fetcher = vi.fn<typeof fetch>(async (_url, init) => {
      if (init?.method !== 'POST') return catalog([PREVIOUS_MODEL, DEFAULT_MODEL]);
      posts.push(String(init.body));
      const reply = jpeg.encode({ width: 1248, height: 832, data: new Uint8Array(1248 * 832 * 4).fill(128) }, 90).data.toString('base64');
      return new Response(JSON.stringify({ status: 'completed', model: DEFAULT_MODEL, usage, steps: [{ type: 'thought' }, { type: 'model_output', content: [{ type: 'image', mime_type: 'image/jpeg', data: reply }] }] }), { status: 200 });
    });
    const adapter = createGeminiFullFrameImageService({ apiKey: 'k', maxCostMicrosPerCall: cap, fetcher, imageSize: '1K' });
    const imageService = await adapter.status(new AbortController().signal);
    const result = await adapter.imageEdit({ version: GENERAL_IMAGE_PROTOCOL, taskId: 'nb3', intentEpoch: 0, prompt: 'Recolor the whole photo warmer.', source, mask: null, maxCostMicros: cap, imageService }, new AbortController().signal);
    expect(posts).toHaveLength(1);
    expect(JSON.parse(posts[0]!)).toMatchObject({ model: DEFAULT_MODEL, response_format: { aspect_ratio: '3:2', image_size: '1K' } });
    expect(JSON.parse(posts[0]!).generation_config).not.toHaveProperty('max_output_tokens');
    // 1,524 input at $1.50 + 1,120 image output at $30 + 217 thought at $7.50 per million.
    expect(result).toMatchObject({ costStatus: 'actual', chargedMicros: Math.ceil(1524 * 1.5 + 1120 * 30 + 217 * 7.5), reservedMicros: cap });
    expect(result.measurements).toMatchObject({ providerOutputWidth: 1248, providerOutputHeight: 832 });
    // Twice the 131,072-token input limit raises the full-photo bound; it stays under the unchanged $1.50 hold.
    expect(geminiImageCostBound(DEFAULT_MODEL, '2K')).toBe(812_256);
    expect(geminiImageCostBound(PREVIOUS_MODEL, '2K')).toBe(615_648);
  });

  it.each([
    ['an image and usage', 200, { status: 'completed', steps: [], usage: { total_input_tokens: 10 } }],
    ['nothing else', 200, {}],
    ['an error', 503, { error: { code: 'unavailable' } }],
  ])('stops calling an image model after one reply names another, with %s', async (_with, status, reply) => {
    const { fetcher } = recorder();
    const answer = fetcher.getMockImplementation()!;
    fetcher.mockImplementation(async (url, init) => init?.method === 'POST' ? new Response(JSON.stringify({ ...reply, model: 'gemini-nano-banana-4' }), { status }) : answer(url, init));
    const adapter = createGeminiFullFrameImageService({ apiKey: 'k', maxCostMicrosPerCall: cap, fetcher });
    const imageService = await adapter.status(new AbortController().signal);
    const edit = () => adapter.imageEdit({ version: GENERAL_IMAGE_PROTOCOL, taskId: 'redirect', intentEpoch: 0, prompt: 'Recolor the whole photo warmer.', ...fixture(240, 240), mask: null, maxCostMicros: cap, imageService }, new AbortController().signal);
    const first = await edit().catch((error: unknown) => error) as { receipt?: { chargedMicros: number } };
    expect(first).toMatchObject({ dispatch: 'sent', ...(status === 200 ? { kind: 'model-unavailable', reason: 'model-replaced', receipt: { costStatus: 'upper-bound' } } : {}) });
    if (status === 200) expect(first.receipt!.chargedMicros).toBe(geminiImageCostBound(DEFAULT_MODEL, '1K'));
    await expect(edit()).rejects.toMatchObject({ kind: 'model-unavailable', reason: 'model-replaced', dispatch: 'notSent' });
    expect(fetcher.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(1);
    // The service stays the named recipient: a listed second provider never takes its place.
    expect(await adapter.status(new AbortController().signal)).toEqual(imageService);
  });

  it('gives Lite its own model, revision suffix and hold, and otherwise the same full-frame body as 2.1', async () => {
    const lite = await fullFrameBody(GEMINI_IMAGE_LITE_MODEL, liteCap, 240, 240), standard = await fullFrameBody(PREVIOUS_MODEL, cap, 240, 240);
    expect(lite.descriptor).toEqual({ provider: 'gemini', model: GEMINI_IMAGE_LITE_MODEL, maxCostMicrosPerCall: 300_000, executionRevision: 'gemini-image-jpeg-full-frame-v3-lite-v1' });
    expect(lite.body?.model).toBe(GEMINI_IMAGE_LITE_MODEL);
    expect({ ...lite.body, model: PREVIOUS_MODEL }).toEqual(standard.body);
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
    expect(() => createGeminiImageService({ apiKey: 'k', maxCostMicrosPerCall: GEMINI_REGIONAL_MIN_SERVICE_CEILING_MICROS - 1, fetcher })).toThrow('configuration is unavailable');
  });

  it('requires Lite in the catalog and refuses a default-model identity on a Lite service', async () => {
    const missing = recorder([DEFAULT_MODEL, PREVIOUS_MODEL]);
    const absent = createExperimentalGeminiFullFrameImageService({ apiKey: 'k', maxCostMicrosPerCall: liteCap, fetcher: missing.fetcher, model: GEMINI_IMAGE_LITE_MODEL });
    await expect(absent.status(new AbortController().signal)).rejects.toThrow('Lite image model is unavailable');
    const { sent, fetcher } = recorder();
    const lite = createExperimentalGeminiFullFrameImageService({ apiKey: 'k', maxCostMicrosPerCall: liteCap, fetcher, model: GEMINI_IMAGE_LITE_MODEL });
    const imageService = { provider: 'gemini' as const, model: DEFAULT_MODEL, maxCostMicrosPerCall: liteCap, executionRevision: 'gemini-image-jpeg-full-frame-v3-lite-v1' };
    await expect(lite.imageEdit({ version: GENERAL_IMAGE_PROTOCOL, taskId: 'lite', intentEpoch: 0, prompt: 'Recolor.', ...fixture(240, 240), maxCostMicros: liteCap, imageService }, new AbortController().signal)).rejects.toMatchObject({ dispatch: 'notSent' });
    expect(sent).toHaveLength(0);
  });

  describe('Nano Banana 3 settlement through the reservation ledger', () => {
    const baseUsage = { total_input_tokens: 1524, initial_input_tokens: 1524, total_cached_tokens: 0,
      input_tokens_by_modality: [{ modality: 'text', tokens: 404 }, { modality: 'image', tokens: 1120 }],
      total_output_tokens: 1120, output_tokens_by_modality: [{ modality: 'image', tokens: 1120 }], total_tool_use_tokens: 0 };
    const settle = async (assignmentId: string, usage: Record<string, unknown>) => {
      const ledger = createInMemoryImageReservationLedger();
      await ledger.checkOrCreateAssignment(assignmentId, 2 * cap);
      const runner = createPaidImageCallRunner(() => ledger, 5_000);
      const { source } = fixture(1500, 1000);
      const reply = jpeg.encode({ width: 1248, height: 832, data: new Uint8Array(1248 * 832 * 4).fill(128) }, 90).data.toString('base64');
      const fetcher = vi.fn<typeof fetch>(async (_url, init) => init?.method !== 'POST' ? catalog([PREVIOUS_MODEL, DEFAULT_MODEL])
        : new Response(JSON.stringify({ status: 'completed', model: DEFAULT_MODEL, usage, steps: [{ type: 'model_output', content: [{ type: 'image', mime_type: 'image/jpeg', data: reply }] }] }), { status: 200 }));
      const adapter = createGeminiFullFrameImageService({ apiKey: 'k', maxCostMicrosPerCall: cap, fetcher, imageSize: '1K' });
      const imageService = await adapter.status(new AbortController().signal);
      const [first, next] = (await runner.reserveMany({ assignmentId, taskId: 't-1', count: 2, reservedMicrosPerCall: cap }))!;
      const request = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'nb3', intentEpoch: 0, prompt: 'Recolor the whole photo warmer.', source, mask: null, maxCostMicros: cap, imageService } as const;
      const outcome = await runner.dispatchReserved({ reservationId: first!, assignmentId, reservedMicros: cap, signal: new AbortController().signal, dispatch: sig => adapter.imageEdit(request, sig) });
      const nextDispatch = vi.fn(async () => adapter.imageEdit(request, new AbortController().signal));
      const nextOutcome = await runner.dispatchReserved({ reservationId: next!, assignmentId, reservedMicros: cap, signal: new AbortController().signal, dispatch: nextDispatch });
      return { ledger, first: first!, next: next!, outcome, nextOutcome, nextDispatch };
    };

    it('records a charge above the hold as an overage and refuses the next call it no longer fits', async () => {
      // 200,000 thought tokens (far past the measured 1,639 maximum) take the charge past the $1.50 hold.
      const charged = Math.ceil(1524 * 1.5 + 1120 * 30 + 200_000 * 7.5);
      expect(charged).toBeGreaterThan(cap);
      const run = await settle('asg-nb3-over', { ...baseUsage, total_thought_tokens: 200_000 });
      expect(run.outcome.kind).toBe('ok');
      expect(run.ledger.get(run.first)).toMatchObject({ status: 'settled', estimated: false });
      expect(run.ledger.assignmentSnapshot('asg-nb3-over').settledMicros).toBe(charged);
      expect(run.nextDispatch).not.toHaveBeenCalled();
      expect(run.nextOutcome.kind).toBe('notSent');
      expect(run.ledger.get(run.next)?.status).toBe('released');
    });

    it('settles parseable totals with a broken breakdown as actual at no less than the quote', async () => {
      const usage = { ...baseUsage, total_thought_tokens: 300, output_tokens_by_modality: [{ modality: 'image', tokens: -1 }] };
      const run = await settle('asg-nb3-totals', usage);
      expect(run.outcome.kind).toBe('ok');
      const quote = geminiImageCostBound(DEFAULT_MODEL, '1K')!;
      expect(run.ledger.get(run.first)).toMatchObject({ estimated: false });
      // Both calls fit and each settles at max(conservative totals price, quote).
      expect(run.nextOutcome.kind).toBe('ok');
      expect(run.ledger.assignmentSnapshot('asg-nb3-totals').settledMicros).toBe(2 * Math.max(quote, Math.ceil(1524 * 1.5 + 1120 * 30 + 300 * 7.5)));
    });
  });
});
