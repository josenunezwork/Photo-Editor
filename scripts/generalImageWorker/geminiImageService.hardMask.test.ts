import { describe, expect, it, vi } from 'vitest';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageServiceRequest } from '@/lib/automation/generalImage/types';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { decodePngPixels } from '@/lib/image/pngDecoder';
import type { PaidPatchKind } from '@/lib/automation/generalImage/paidPatchPrompt';
import {
  createGeminiFullFrameImageService, GEMINI_IMAGE_LITE_MIN_RESERVATION_MICROS as liteCap, GEMINI_IMAGE_LITE_MODEL,
  GEMINI_IMAGE_MIN_RESERVATION_MICROS as cap, GEMINI_IMAGE_NANO_BANANA_2_1_MODEL, type GeminiImageModel, type GeminiImageServiceOptions,
} from './geminiImageService';
import { geminiHardMaskImageSize, type GeminiRegionalMaskMode, geminiHardMaskPlane, planGeminiHardMaskWindow, readGeminiPngGeometry } from './geminiHardMask';
import { createGeminiFrameMapping } from './geminiFrameMapping';
import { batchRequestFromInteractionsBody } from './geminiBatchImageService';
import { paidPatchPrompt } from './paidPatchPrompt';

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
  it('sends a tagged native-size PNG base and binary PNG mask, asks for an opaque PNG and omits aspect ratio and output cap', async () => {
    const { body, revision } = await run({ mode: 'hard-mask' });
    expect(revision).toBe('gemini-image-jpeg-full-frame-auto-v4-nb3-v1-mask-v1');
    expect(body).not.toBeNull();
    const parts = images(body!);
    expect(parts.map(part => [part.mime_type, part.annotations])).toEqual([
      ['image/png', [{ type: 'image_metadata', reference_type: 'base_image' }]],
      ['image/png', [{ type: 'image_metadata', reference_type: 'mask' }]],
    ]);
    expect(body!.response_format).toEqual({ type: 'image', mime_type: 'image/png', image_size: geminiHardMaskImageSize(...[readGeminiPngGeometry(Buffer.from(parts[0]!.data!, 'base64'))!].map(g => [g.width, g.height] as const)[0]!), background: 'opaque' });
    expect(body!.generation_config).not.toHaveProperty('max_output_tokens');
    const base = await decodePngPixels(Buffer.from(parts[0]!.data!, 'base64'));
    const mask = await decodePngPixels(Buffer.from(parts[1]!.data!, 'base64'));
    expect([mask.width, mask.height]).toEqual([base.width, base.height]);
    expect(Math.min(base.width, base.height)).toBeGreaterThanOrEqual(512);
    // Lossless: the base is the photo's own pixels (the red mark is still there, unresampled).
    const clean = photo(1400, 1000, [{ x: 640, y: 460, w: 90, h: 50 }]).rgba;
    let redBase = 0, white = 0, whiteOnMark = 0, binary = true, opaque = true;
    for (let i = 0; i < base.width * base.height; i++) {
      const b = base.data.subarray(i * 4, i * 4 + 4), m = mask.data.subarray(i * 4, i * 4 + 4);
      if (b[0] === 220 && b[1] === 30 && b[2] === 40) { redBase++; if (m[0] === 255) whiteOnMark++; }
      if (m[0] !== 0 && m[0] !== 255 || m[0] !== m[1] || m[1] !== m[2]) binary = false;
      if (m[3] !== 255 || b[3] !== 255) opaque = false;
      if (m[0] === 255) white++;
    }
    expect(binary && opaque).toBe(true);
    expect(redBase).toBe(90 * 50);
    expect(whiteOnMark).toBe(90 * 50);
    // The mask is grown by the boundary margin past the mark, and black far from it.
    expect(white).toBeGreaterThan(90 * 50);
    expect(white).toBeLessThan(base.width * base.height / 4);
    expect(clean.length).toBe(1400 * 1000 * 4);
    // The brief names the native crop size.
    expect(body!.input.map(part => part.text ?? '').join(' ')).toContain(`${String(base.width)}x${String(base.height)} px`);
  });

  it('grows a small crop with real photo to 512 px a side and keeps the envelope when the photo is smaller than that', async () => {
    const small = await run({ mode: 'hard-mask', size: { width: 1400, height: 1000 }, marks: [{ x: 700, y: 500, w: 12, h: 10 }] });
    const geometry = readGeminiPngGeometry(Buffer.from(images(small.body!)[0]!.data!, 'base64'))!;
    expect(Math.min(geometry.width, geometry.height)).toBeGreaterThanOrEqual(512);
    const tiny = await run({ mode: 'hard-mask', size: { width: 640, height: 480 }, marks: [{ x: 300, y: 200, w: 40, h: 30 }] });
    expect(tiny.body).not.toBeNull();
    expect(images(tiny.body!).some(part => part.annotations)).toBe(false);
    expect(tiny.body!.response_format.mime_type).toBe('image/jpeg');
    expect(tiny.body!.response_format).toHaveProperty('aspect_ratio');
  });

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

describe('hard-mask planning and mask content', () => {
  const window = (x: number, y: number, width: number, height: number, sourceWidth = 3000, sourceHeight = 2000) =>
    ({ sourceWidth, sourceHeight, x, y, width, height, mapping: createGeminiFrameMapping(width, height, width, height)! });
  const opaque = (w: number, h: number) => { const rgba = new Uint8Array(w * h * 4); for (let i = 3; i < rgba.length; i += 4) rgba[i] = 255; return rgba; };

  it('grows inside the frame, refuses over-budget, over-8:1 and under-512 photos', () => {
    const source = opaque(3000, 2000);
    expect(planGeminiHardMaskWindow(window(2900, 1950, 100, 50), source)).toMatchObject({ x: 2488, y: 1488, width: 512, height: 512 });
    expect(planGeminiHardMaskWindow(window(0, 0, 2100, 2000), source)).toBeNull();
    expect(planGeminiHardMaskWindow(window(0, 0, 2048, 2048, 3000, 2048), opaque(3000, 2048))).not.toBeNull();
    expect(planGeminiHardMaskWindow(window(0, 0, 400, 300, 400, 300), opaque(400, 300))).toBeNull();
    expect(geminiHardMaskImageSize(1024, 1024)).toBe('1K');
    expect(geminiHardMaskImageSize(1100, 1000)).toBe('2K');
  });

  it('includes the soft zone and an attached cast shadow, excludes protected pixels, and stays binary', () => {
    const w = 600, h = 600, source = opaque(w, h), mask = new Uint8Array(w * h * 4);
    for (let i = 0; i < w * h; i++) source.set([200, 200, 200], i * 4);
    const core = new Uint8Array(w * h), protectedPixels = new Uint8Array(w * h);
    for (let y = 250; y < 300; y++) for (let x = 250; x < 350; x++) { core[y * w + x] = 255; source.set([30, 30, 200], (y * w + x) * 4); }
    // Zone = core grown by 3 px; a cast shadow runs 8 px below the object, mostly outside the zone.
    for (let y = 247; y < 303; y++) for (let x = 247; x < 353; x++) mask[(y * w + x) * 4 + 3] = 255;
    for (let y = 300; y < 308; y++) for (let x = 250; x < 350; x++) source.set([110, 110, 110], (y * w + x) * 4);
    for (let y = 200; y < 600; y++) for (let x = 450; x < 600; x++) protectedPixels[y * w + x] = 255;
    const plane = geminiHardMaskPlane(source, mask, w, h, { core, protectedPixels });
    const at = (x: number, y: number) => plane.rgba[(y * w + x) * 4]!;
    expect(at(300, 275)).toBe(255);
    expect(at(245, 245)).toBe(255);
    // Zone plus the 16 px margin ends at y = 318; only the shadow (to 307) plus margin reaches y = 321.
    expect(at(300, 321)).toBe(255);
    expect(at(200, 321)).toBe(0);
    expect(plane.shadowPixels).toBeGreaterThan(0);
    expect(at(100, 100)).toBe(0);
    expect(at(500, 300)).toBe(0);
    expect(plane.rgba.every((value, i) => i % 4 === 3 ? value === 255 : value === 0 || value === 255)).toBe(true);
  });

  describe('neighbour-safe plane', () => {
    const w = 600, h = 600;
    // A blue target at (250..350, 250..300) inside a write zone that is a 120 px grown blob, as the engine builds it.
    const scene = (paint: (source: Uint8Array, core: Uint8Array) => void) => {
      const source = opaque(w, h), mask = new Uint8Array(w * h * 4), core = new Uint8Array(w * h);
      for (let i = 0; i < w * h; i++) source.set([200, 200, 200], i * 4);
      for (let y = 250; y < 300; y++) for (let x = 250; x < 350; x++) { core[y * w + x] = 255; source.set([30, 30, 200], (y * w + x) * 4); }
      for (let y = 130; y < 420; y++) for (let x = 130; x < 470; x++) mask[(y * w + x) * 4 + 3] = 255;
      paint(source, core);
      const safe = geminiHardMaskPlane(source, mask, w, h, { core, protectedPixels: null }, true);
      const grown = geminiHardMaskPlane(source, mask, w, h, { core, protectedPixels: null });
      return { safe, grown, at: (plane: { rgba: Uint8Array }, x: number, y: number) => plane.rgba[(y * w + x) * 4]! };
    };
    const block = (source: Uint8Array, x0: number, y0: number, x1: number, y1: number) => {
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) source.set([120, 60, 20], (y * w + x) * 4);
    };

    it('leaves a neighbour inside the write zone out of the mask, where the grown mask covered it', () => {
      const { safe, grown, at } = scene(source => block(source, 390, 240, 450, 320));
      expect(at(grown, 420, 280)).toBe(255);
      expect(at(safe, 420, 280)).toBe(0);
      expect(at(safe, 300, 275)).toBe(255);
      expect(at(safe, 360, 275)).toBe(255); // the margin around the target stays editable
      expect(safe.neighbourOverlap).toBe(false);
    });

    it('reports an overlap when a neighbour touches the target, and keeps the neighbour out of the mask', () => {
      const { safe, at } = scene(source => block(source, 352, 240, 430, 320));
      expect(safe.neighbourOverlap).toBe(true);
      expect(at(safe, 362, 275)).toBe(0);
      expect(at(safe, 300, 275)).toBe(255);
    });

    it('reports a cast shadow lying apart from the target, which the mask would leave behind', () => {
      const band = (level: number) => scene(source => { for (let y = 350; y < 380; y++) for (let x = 240; x < 360; x++) source.set([level, level, level], (y * w + x) * 4); });
      const shadowed = band(120);
      expect(shadowed.safe.detachedShadow).toBe(true);
      expect(shadowed.at(shadowed.safe, 300, 365)).toBe(0);
      expect(band(190).safe.detachedShadow).toBe(false);
      expect(scene(() => undefined).safe.detachedShadow).toBe(false);
    });

    it('keeps what the target encloses in the mask, and reports what it wraps without enclosing', () => {
      // A ring: the hole is enclosed, so it goes with the target.
      const ring = scene((source, core) => { for (let y = 262; y < 288; y++) for (let x = 280; x < 320; x++) { core[y * w + x] = 0; source.set([240, 230, 180], (y * w + x) * 4); } });
      expect(ring.at(ring.safe, 300, 275)).toBe(255);
      expect(ring.safe.neighbourOverlap).toBe(false);
      // A dish open at the top with a bar standing above its rim: a tight mask would cut the bar in half.
      const dish = scene((source, core) => { for (let y = 190; y < 288; y++) for (let x = 270; x < 330; x++) { core[y * w + x] = 0; source.set([240, 230, 180], (y * w + x) * 4); } });
      expect(dish.safe.neighbourOverlap).toBe(true);
    });
  });
});

describe('an object that touches the target (touchingObjects)', () => {
  const w = 600, h = 600;
  // A blue target at (250..350, 250..300) on a grey surface; the write zone is the target itself, as the catalogue sends it.
  const plane = (paint: (block: (x0: number, y0: number, x1: number, y1: number, rgb: readonly number[]) => void) => void, touchingObjects: boolean) => {
    const source = new Uint8Array(w * h * 4), mask = new Uint8Array(w * h * 4);
    for (let i = 0; i < w * h; i++) source.set([200, 200, 200, 255], i * 4);
    const block = (x0: number, y0: number, x1: number, y1: number, rgb: readonly number[]) => {
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) source.set(rgb, (y * w + x) * 4);
    };
    paint(block);
    for (let y = 250; y < 300; y++) for (let x = 250; x < 350; x++) { source.set([30, 30, 200], (y * w + x) * 4); mask[(y * w + x) * 4 + 3] = 255; }
    return geminiHardMaskPlane(source, mask, w, h, null, true, touchingObjects);
  };

  it('is missed by the growth from the target and found by the second pass, which sends the call to the envelope', () => {
    const touching = (block: Parameters<Parameters<typeof plane>[0]>[0]) => block(350, 220, 440, 330, [120, 60, 20]);
    const before = plane(touching, false);
    expect(before.neighbourTouchingPixels).toBe(0);
    expect(before.neighbourOverlap).toBe(false);
    const after = plane(touching, true);
    expect(after.neighbourTouchingPixels).toBeGreaterThanOrEqual(after.marginPx);
    expect(after.neighbourOverlap).toBe(true);
    // The found object is kept out of the sent mask beyond the keep-out band.
    expect(after.rgba[(275 * w + 362) * 4]).toBe(0);
    expect(before.rgba[(275 * w + 362) * 4]).toBe(255);
  });

  it('does not fire on a plain surface, a surface line under the target, or a tray the target sits wholly inside', () => {
    expect(plane(() => undefined, true)).toMatchObject({ neighbourPixels: 0, neighbourOverlap: false });
    // A dark seam runs across the whole frame under the target: both halves of the surface leave the frame.
    expect(plane(block => block(0, 272, w, 278, [60, 60, 60]), true)).toMatchObject({ neighbourTouchingPixels: 0, neighbourOverlap: false });
    // A tray around the target: one bounded piece holds the whole rim.
    expect(plane(block => block(180, 180, 420, 370, [150, 170, 150]), true)).toMatchObject({ neighbourTouchingPixels: 0, neighbourOverlap: false });
  });

  it('finds a touching object that runs off the frame: to an edge, as a strap, and one on each side', () => {
    const offFrame: readonly Parameters<typeof plane>[0][] = [
      block => block(350, 220, w, 330, [120, 60, 20]),
      block => block(300, 300, 330, h, [120, 60, 20]),
      block => { block(350, 220, w, 330, [120, 60, 20]); block(0, 220, 250, 330, [40, 90, 40]); },
    ];
    for (const paint of offFrame) {
      const found = plane(paint, true);
      expect(found.neighbourTouchingPixels).toBeGreaterThanOrEqual(found.marginPx);
      expect(found.neighbourOverlap).toBe(true);
      expect(plane(paint, false).neighbourOverlap).toBe(false);
    }
  });
});

describe('batch translation of the hard-mask body', () => {
  it('maps the tags to imageMetadata and the opaque background, and keeps a 2.1 body as before', () => {
    const masked = batchRequestFromInteractionsBody(JSON.stringify({ input: [{ type: 'text', text: 'brief' },
      { type: 'image', mime_type: 'image/png', data: 'AAAA', annotations: [{ type: 'image_metadata', reference_type: 'base_image' }] },
      { type: 'image', mime_type: 'image/png', data: 'BBBB', annotations: [{ type: 'image_metadata', reference_type: 'mask' }] }],
    generation_config: { thinking_level: 'minimal' }, response_format: { type: 'image', mime_type: 'image/png', image_size: '1K', background: 'opaque' } }));
    expect(masked.contents[0]!.parts).toEqual([{ text: 'brief' },
      { inlineData: { mimeType: 'image/png', data: 'AAAA' }, imageMetadata: { referenceType: 'BASE_IMAGE' } },
      { inlineData: { mimeType: 'image/png', data: 'BBBB' }, imageMetadata: { referenceType: 'MASK' } }]);
    expect(masked.generationConfig).toEqual({ responseModalities: ['IMAGE'], imageConfig: { imageSize: '1K', background: 'OPAQUE' }, thinkingConfig: { thinkingLevel: 'minimal' } });
    const plain = batchRequestFromInteractionsBody(JSON.stringify({ input: [{ type: 'image', mime_type: 'image/jpeg', data: 'AAAA' }],
      generation_config: { max_output_tokens: 3072, thinking_level: 'minimal' }, response_format: { type: 'image', mime_type: 'image/jpeg', aspect_ratio: '1:1', image_size: '1K' } }));
    expect(JSON.stringify(plain.generationConfig)).toBe(JSON.stringify({ responseModalities: ['IMAGE'], maxOutputTokens: 3072, imageConfig: { aspectRatio: '1:1', imageSize: '1K' }, thinkingConfig: { thinkingLevel: 'minimal' } }));
  });
});
