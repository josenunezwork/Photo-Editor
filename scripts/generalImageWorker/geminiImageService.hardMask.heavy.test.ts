import { describe, expect, it, vi } from 'vitest';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageServiceRequest } from '@/lib/automation/generalImage/types';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { decodePngPixels } from '@/lib/image/pngDecoder';
import type { PaidPatchKind } from '@/lib/automation/generalImage/paidPatchPrompt';
import { createGeminiFullFrameImageService, GEMINI_IMAGE_LITE_MIN_RESERVATION_MICROS as liteCap, GEMINI_IMAGE_LITE_MODEL, GEMINI_IMAGE_MIN_RESERVATION_MICROS as cap, GEMINI_IMAGE_NANO_BANANA_2_1_MODEL, type GeminiImageModel, type GeminiImageServiceOptions, createExperimentalGeminiFullFrameImageService } from './geminiImageService';
import { type GeminiRegionalMaskMode, readGeminiPngGeometry } from './geminiHardMask';
import { paidPatchPrompt } from './paidPatchPrompt';
import { geminiImageCostBound } from './imagePrices';
import { createGeneralImageLauncherBackend, generalImageLauncherBackendConfiguration } from './launcherBackend';

const NB3 = 'gemini-nano-banana-3';
const signal = () => new AbortController().signal;
type Mark = Readonly<{ x: number; y: number; w: number; h: number }>;
type Part = { type: string; text?: string; mime_type?: string; data?: string; annotations?: { type: string; reference_type: string }[] };
type Body = { model: string; input: Part[]; generation_config: Record<string, unknown>; response_format: Record<string, unknown> };

/** Wood-grain photo with seeded noise; marks are painted red after the surface, so the clean photo is the same call without marks. */
function photo(width: number, height: number, marks: readonly Mark[], opaque = true): { rgba: Uint8Array; mask: Uint8Array } {
  const rgba = new Uint8Array(width * height * 4), mask = new Uint8Array(rgba.length);
  let seed = 12345;
  const noise = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return (seed % 7) - 3; };
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const light = 110 + 60 * (x / width) + 20 * Math.sin(y / 37), grain = 10 * Math.sin(y / 3 + Math.sin(x / 41) * 2);
    rgba.set([light + grain + noise(), light * 0.8 + grain + noise(), light * 0.55 + noise(), 255].map(v => Math.max(0, Math.min(255, Math.round(v)))), (y * width + x) * 4);
  }
  for (const m of marks) for (let y = m.y; y < m.y + m.h; y++) for (let x = m.x; x < m.x + m.w; x++) {
    rgba.set([220, 30, 40, 255], (y * width + x) * 4);
    mask[(y * width + x) * 4 + 3] = 255;
  }
  if (!opaque) for (let i = 3; i < rgba.length; i += 4 * 997) rgba[i] = 200;
  return { rgba, mask };
}
const asset = (role: 'source' | 'mask' | 'soft-zone', width: number, height: number, bytes: Uint8Array) =>
  ({ ...encodeGeneralImagePixels(width, height, bytes)!, id: role, name: role, role: role === 'soft-zone' ? 'mask' : role }) as GeneralImageAsset;
const usage = { total_input_tokens: 2600, total_output_tokens: 1200, total_thought_tokens: 90, total_tokens: 3890,
  input_tokens_by_modality: [{ modality: 'text', tokens: 400 }, { modality: 'image', tokens: 2200 }],
  output_tokens_by_modality: [{ modality: 'image', tokens: 1200 }] };
const reply = (model: string, mime: string, bytes: Uint8Array) => new Response(JSON.stringify({ status: 'completed', model, usage,
  steps: [{ type: 'model_output', content: [{ type: 'image', mime_type: mime, data: Buffer.from(bytes).toString('base64') }] }] }), { status: 200 });

interface Run { readonly body: Body | null; readonly revision: string; readonly result: Awaited<ReturnType<ReturnType<typeof createGeminiFullFrameImageService>['imageEdit']>> | null; readonly error: unknown }
async function run(options: {
  model?: GeminiImageModel; mode?: GeminiImageServiceOptions['regionalMask']; kind?: PaidPatchKind; size?: { width: number; height: number };
  marks?: readonly Mark[]; opaque?: boolean; respond?: (body: Body) => Response; extra?: Partial<GeneralImageServiceRequest>;
}): Promise<Run> {
  const model = options.model ?? NB3, { width, height } = options.size ?? { width: 1400, height: 1000 };
  const marks = options.marks ?? [{ x: 640, y: 460, w: 90, h: 50 }];
  const lite = model === GEMINI_IMAGE_LITE_MODEL;
  let body: Body | null = null;
  const fetcher = vi.fn<typeof fetch>(async (_url, init) => {
    if (init?.method !== 'POST') return new Response(JSON.stringify({ models: [{ name: `models/${model}` }] }), { status: 200 });
    body = JSON.parse(String(init.body)) as Body;
    return options.respond ? options.respond(body) : new Response('{}', { status: 400 });
  });
  const adapter = createGeminiFullFrameImageService({ model, apiKey: 'local-test-key', maxCostMicrosPerCall: lite ? liteCap : cap, fetcher,
    ...(lite ? { imageSize: '1K' as const } : {}), ...(options.mode ? { regionalMask: options.mode } : {}) });
  const imageService = await adapter.status(signal());
  const kind = options.kind ?? 'remove';
  const fixture = photo(width, height, marks, options.opaque ?? true);
  let result: Run['result'] = null, error: unknown = null;
  try {
    result = await adapter.imageEdit({ version: GENERAL_IMAGE_PROTOCOL, taskId: `hm-${kind}`, intentEpoch: 0,
      prompt: kind === 'add-integrate' ? 'a matte black recessed door handle' : paidPatchPrompt('the surface continuing unbroken where the red sticker was', { kind, width: 1024, height: 1024 }),
      source: asset('source', width, height, fixture.rgba), mask: asset('mask', width, height, fixture.mask),
      imageService, cropOnly: true, quality: 'low', patchKind: kind, maxCostMicros: cap, ...options.extra }, signal());
  } catch (caught) { error = caught; }
  return { body, revision: imageService.executionRevision, result, error };
}
const images = (body: Body) => body.input.filter(part => part.type === 'image');

/** The model's answer: the base with every red mark pixel filled from the nearest clean pixel to its left. */
async function fillMarks(body: Body): Promise<Uint8Array> {
  const base = await decodePngPixels(Buffer.from(images(body)[0]!.data!, 'base64'));
  const { width, height, data } = base;
  const red = (i: number) => data[i] === 220 && data[i + 1] === 30 && data[i + 2] === 40;
  for (let y = 0; y < height; y++) for (let x = 1; x < width; x++) {
    const at = (y * width + x) * 4;
    if (red(at)) data.copyWithin(at, at - 4, at);
  }
  return encodeRgba8Png({ width, height, data });
}

describe('Nano Banana 3 hard-mask regional request', () => {

  it('keeps the envelope when a 2K-tier native crop would exceed the hold, and sends it within a larger hold', async () => {
    // Since the NB3 price row, this 1600x1120 native crop bounds at ~$0.136-0.140 and the envelope's 2K canvas at $0.1486, so
    // both now fit the $0.15 regional hold. Below the crop's own bound the hard mask steps aside and the call is exactly the
    // envelope's; between the two bounds the native crop is the cheaper request and goes.
    const big = { size: { width: 1600, height: 1200 }, marks: [{ x: 300, y: 300, w: 1000, h: 700 }] };
    const at = async (mode: GeminiRegionalMaskMode, maxCostMicros: number) => run({ mode, ...big, extra: { maxCostMicros, quality: undefined } });
    const held = await at('hard-mask', 135_000), envelopeHeld = await at('envelope', 135_000);
    expect(JSON.stringify(held.body)).toBe(JSON.stringify(envelopeHeld.body));
    expect(String(held.error)).toBe(String(envelopeHeld.error));
    expect(String(held.error)).toContain('needs 148719 micro-dollars');
    const between = await at('hard-mask', 140_000);
    expect(String((await at('envelope', 140_000)).error)).toContain('needs 148719 micro-dollars');
    expect(between.body!.response_format).toMatchObject({ mime_type: 'image/png', image_size: '2K' });
    for (const roomy of [await at('hard-mask', 150_000), await at('hard-mask', 250_000)]) {
      const geometry = readGeminiPngGeometry(Buffer.from(images(roomy.body!)[0]!.data!, 'base64'))!;
      expect(geometry.width * geometry.height).toBeGreaterThan(1024 * 1024);
      expect(roomy.body!.response_format.image_size).toBe('2K');
    }
  });

  it('keeps the envelope for a non-opaque crop, for additions and relighting, and when the envelope is forced', async () => {
    for (const run_ of [run({ mode: 'hard-mask', opaque: false }), run({ mode: 'hard-mask', kind: 'add-integrate' }), run({ mode: 'hard-mask', kind: 'composite-relight' }), run({ mode: 'envelope' }), run({ opaque: false })]) {
      const { body } = await run_;
      expect(body).not.toBeNull();
      expect(images(body!).some(part => part.annotations)).toBe(false);
      expect(body!.response_format.mime_type).toBe('image/jpeg');
    }
    expect((await run({ mode: 'envelope' })).revision).toBe('gemini-image-jpeg-full-frame-auto-v4-nb3-v1');
  });

  it('sends removals with the hard mask by default, under its own revision, and nothing else', async () => {
    const removal = await run({}), forced = await run({ mode: 'hard-mask' });
    expect(removal.revision).toBe('gemini-image-jpeg-full-frame-auto-v4-nb3-v1-mask-remove-v1');
    expect(forced.revision).not.toBe(removal.revision);
    // The default removal body is exactly the forced hard-mask body: tagged base and mask, PNG reply.
    expect(JSON.stringify(removal.body)).toBe(JSON.stringify(forced.body));
    expect(images(removal.body!).map(part => part.annotations?.[0]?.reference_type)).toEqual(['base_image', 'mask']);
    for (const kind of ['clean-plate', 'surgical-repair', 'add-integrate', 'composite-relight'] as const) {
      const other = await run({ kind });
      expect(images(other.body!).some(part => part.annotations), kind).toBe(false);
      expect(other.body!.response_format.mime_type, kind).toBe('image/jpeg');
    }
  });

  it('sends the hard mask with the soft zone still intact after the neighbour check, and the envelope when a neighbour touches the target', async () => {
    const width = 1400, height = 1000, zone = new Uint8Array(width * height * 4);
    for (let y = 460; y < 510; y++) for (let x = 640; x < 730; x++) zone[(y * width + x) * 4] = 255;
    const softZone = () => asset('soft-zone', width, height, Uint8Array.from(zone));
    const alone = await run({ mode: 'auto', extra: { softZone: softZone() } });
    expect(String(alone.error)).not.toMatch(/editable|could not read/iu);
    expect(images(alone.body!).map(part => part.annotations?.[0]?.reference_type)).toEqual(['base_image', 'mask']);
    // A second mark right beside the target is a neighbour the mask would cut: the call goes as the envelope.
    const crowded = await run({ mode: 'auto', marks: [{ x: 640, y: 460, w: 90, h: 50 }, { x: 733, y: 440, w: 80, h: 90 }], extra: { softZone: softZone() } });
    expect(images(crowded.body!).some(part => part.annotations)).toBe(false);
  });

  it('steps a default removal aside to the envelope when the hold does not cover the native crop', async () => {
    const big = { size: { width: 1600, height: 1200 }, marks: [{ x: 300, y: 300, w: 1000, h: 700 }] };
    const at = async (mode: GeminiRegionalMaskMode | undefined, maxCostMicros: number) => run({ ...(mode ? { mode } : {}), ...big, extra: { maxCostMicros, quality: undefined } });
    const held = await at(undefined, 135_000), envelopeHeld = await at('envelope', 135_000);
    expect(JSON.stringify(held.body)).toBe(JSON.stringify(envelopeHeld.body));
    expect(String(held.error)).toBe(String(envelopeHeld.error));
    expect((await at(undefined, 140_000)).body!.response_format).toMatchObject({ mime_type: 'image/png', image_size: '2K' });
  });

  it('leaves 2.1 and Lite bodies and identities untouched by the mode', async () => {
    for (const model of [GEMINI_IMAGE_NANO_BANANA_2_1_MODEL, GEMINI_IMAGE_LITE_MODEL] as const) {
      const masked = await run({ model, mode: 'hard-mask' }), envelope = await run({ model, mode: 'envelope' });
      expect(masked.revision, model).toBe(envelope.revision);
      expect(masked.revision, model).not.toContain('mask');
      expect(JSON.stringify(masked.body), model).toBe(JSON.stringify(envelope.body));
      expect(images(masked.body!).some(part => part.annotations), model).toBe(false);
    }
  });

  it('accepts the PNG reply at native size, composites it under the lock with ~0 registration shift, and settles from usage', async () => {
    // One call captures the body; a second identical call is answered with the base, its marks filled.
    let captured: Body | null = null;
    await run({ mode: 'hard-mask', respond: body => { captured = body; return new Response('{}', { status: 400 }); } });
    const filledBytes = await fillMarks(captured!);
    const accepted = await run({ mode: 'hard-mask', respond: () => reply(NB3, 'image/png', filledBytes) });
    expect(accepted.error).toBeNull();
    const measurements = accepted.result!.measurements!;
    expect(measurements.regionalHardMask).toBe(1);
    expect(measurements.transportResampled).toBe(0);
    expect(measurements.registrationShiftX ?? 0).toBe(0);
    expect(measurements.registrationShiftY ?? 0).toBe(0);
    expect(accepted.result!.costStatus).toBe('actual');
    const geometry = readGeminiPngGeometry(filledBytes)!;
    expect([measurements.providerOutputWidth, measurements.providerOutputHeight]).toEqual([geometry.width, geometry.height]);
  });

  it('refuses a JPEG or a resized PNG reply on a hard-mask call', async () => {
    let captured: Body | null = null;
    await run({ mode: 'hard-mask', respond: body => { captured = body; return new Response('{}', { status: 400 }); } });
    const filledBytes = await fillMarks(captured!);
    const jpegReply = await run({ mode: 'hard-mask', respond: () => reply(NB3, 'image/jpeg', filledBytes) });
    expect((jpegReply.error as { diagnostic?: { reason?: string } }).diagnostic?.reason).toBe('image-mime');
    const decoded = await decodePngPixels(filledBytes);
    const cropped = encodeRgba8Png({ width: decoded.width - 8, height: decoded.height, data: Uint8Array.from({ length: (decoded.width - 8) * decoded.height * 4 }, (_, i) => decoded.data[Math.floor(i / 4 / (decoded.width - 8)) * decoded.width * 4 + (i % ((decoded.width - 8) * 4))]!) });
    const resized = await run({ mode: 'hard-mask', respond: () => reply(NB3, 'image/png', cropped) });
    expect((resized.error as { diagnostic?: { reason?: string } }).diagnostic?.reason).toBe('image-geometry');
  });
});

describe('geminiImageService.liteModel', () => {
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
  });
});

describe('geminiImageService.routing', () => {
const STRUCTURAL = Object.freeze({ provider: 'gemini' as const, model: 'gemini-nano-banana-2.1', maxCostMicrosPerCall: 1_500_000, executionRevision: 'gemini-image-jpeg-full-frame-auto-v4' });
const signal = () => new AbortController().signal;
const pixel = (role: 'source' | 'mask'): GeneralImageAsset => ({ ...encodeGeneralImagePixels(2, 2, new Uint8Array(16).fill(255))!, id: role, name: role, role });
function request(extra: Partial<GeneralImageServiceRequest> = {}): GeneralImageServiceRequest {
  return { version: GENERAL_IMAGE_PROTOCOL, taskId: 'route', intentEpoch: 0, prompt: 'Reconstruct the panel.', source: pixel('source'), mask: pixel('mask'), maxCostMicros: 400_000, cropOnly: true, quality: 'low', patchKind: 'remove', imageService: STRUCTURAL, ...extra };
}

describe('launcher Gemini image route', () => {
  const models = { models: [{ name: 'models/gemini-nano-banana-3' }, { name: 'models/gemini-nano-banana-2.1' }, { name: `models/${GEMINI_IMAGE_LITE_MODEL}` }] };
  const base = ['--planner-provider', 'codex-cli', '--image-provider', 'gemini', '--image-cost-micros', '1500000'];
  async function firstModelSent(args: readonly string[], structuralModel = 'gemini-nano-banana-3'): Promise<string | null> {
    let model: string | null = null;
    const fetcher = vi.fn<typeof fetch>(async (_url, init) => {
      if (init?.method !== 'POST') return Response.json(models);
      model ??= (JSON.parse(String(init.body)) as { model: string }).model;
      return new Response('{}', { status: 500 });
    });
    const backend = createGeneralImageLauncherBackend({ ...generalImageLauncherBackendConfiguration(args), plannerExecutable: '/nonexistent/codex' }, { GEMINI_API_KEY: 'local-test-key' }, 'worker', fetcher);
    const status = await backend.status(signal());
    expect(status.imageService).toMatchObject({ model: structuralModel, maxCostMicrosPerCall: STRUCTURAL.maxCostMicrosPerCall });
    const width = 1400, height = 1000, rgba = new Uint8Array(width * height * 4).fill(200), mask = new Uint8Array(rgba.length);
    for (let y = 450; y < 520; y++) for (let x = 650; x < 740; x++) mask[(y * width + x) * 4 + 3] = 255;
    await backend.imageEdit({ ...request(), source: { ...encodeGeneralImagePixels(width, height, rgba)!, id: 's', name: 's', role: 'source' }, mask: { ...encodeGeneralImagePixels(width, height, mask)!, id: 'm', name: 'm', role: 'mask' }, imageService: status.imageService! }, signal()).catch(() => undefined);
    return model;
  }

  it('sends a default 1K removal to Nano Banana 3, keeps a saved 2.1 choice on 2.1, and routes it to Lite with --gemini-image-model lite-first', async () => {
    expect(await firstModelSent(base)).toBe('gemini-nano-banana-3');
    expect(await firstModelSent([...base, '--gemini-image-model', 'nano-banana-3'])).toBe('gemini-nano-banana-3');
    expect(await firstModelSent([...base, '--gemini-image-model', 'nano-banana-2.1'], 'gemini-nano-banana-2.1')).toBe('gemini-nano-banana-2.1');
    expect(await firstModelSent([...base, '--gemini-image-model', 'lite-first'])).toBe(GEMINI_IMAGE_LITE_MODEL);
    expect(() => generalImageLauncherBackendConfiguration([...base, '--gemini-image-model', 'pro'])).toThrow('--gemini-image-model');
  });
});
});
