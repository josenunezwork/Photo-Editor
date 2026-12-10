import { describe, expect, it, vi } from 'vitest';
import { encodeGeneralImagePixels, decodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageServiceRequest } from '@/lib/automation/generalImage/types';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { decodePngPixels } from '@/lib/image/pngDecoder';
import { createGeminiFullFrameImageService, GEMINI_IMAGE_MIN_RESERVATION_MICROS as cap, GEMINI_IMAGE_NANO_BANANA_2_1_MODEL, type GeminiImageModel } from './geminiImageService';
import { composeGeminiGraphicPrint, geminiGraphicMaskPlane, geminiGraphicReferencePng, geminiGraphicReferenceTokens, placeGeminiGraphicWindow } from './geminiGraphicPrint';

const NB3 = 'gemini-nano-banana-3';
const PROMPT = 'Print the graphic shown in the untagged reference image onto the surface. The editable masked area is the exact outline of where the graphic goes.';
const signal = () => new AbortController().signal;
type Part = { type: string; text?: string; mime_type?: string; data?: string; annotations?: { type: string; reference_type: string }[] };
type Body = { model: string; input: Part[]; generation_config: Record<string, unknown>; response_format: Record<string, unknown> };
type Box = Readonly<{ x: number; y: number; w: number; h: number }>;

/** A lit, grained surface: every pixel differs from its neighbours, so a one-pixel mapping error shows. */
function photo(width: number, height: number): Uint8Array {
  const rgba = new Uint8Array(width * height * 4);
  let seed = 4242;
  const noise = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return (seed % 9) - 4; };
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const light = 120 + 70 * (x / width) + 18 * Math.sin(y / 29);
    rgba.set([light + noise(), light * 0.86 + noise(), light * 0.62 + noise(), 255].map(v => Math.max(0, Math.min(255, Math.round(v)))), (y * width + x) * 4);
  }
  return rgba;
}
/** Ink = two bars inside `box`; the outline = ink grown by `margin`. Returned on the photo grid. */
function outline(width: number, height: number, box: Box, margin = 6): { mask: Uint8Array; zone: Uint8Array; ink: Uint8Array } {
  const mask = new Uint8Array(width * height * 4), zone = new Uint8Array(width * height * 4), ink = new Uint8Array(width * height);
  for (let i = 3; i < zone.length; i += 4) zone[i] = 255;
  const bars: Box[] = [{ x: box.x, y: box.y, w: box.w, h: Math.floor(box.h / 3) }, { x: box.x, y: box.y + Math.floor(box.h * 2 / 3), w: Math.floor(box.w / 2), h: Math.floor(box.h / 3) }];
  for (const bar of bars) {
    for (let y = bar.y; y < bar.y + bar.h; y++) for (let x = bar.x; x < bar.x + bar.w; x++) { ink[y * width + x] = 255; zone[(y * width + x) * 4] = 255; }
    for (let y = bar.y - margin; y < bar.y + bar.h + margin; y++) for (let x = bar.x - margin; x < bar.x + bar.w + margin; x++) mask[(y * width + x) * 4 + 3] = 255;
  }
  return { mask, zone, ink };
}
const asset = (role: 'source' | 'mask' | 'reference', id: string, width: number, height: number, bytes: Uint8Array) =>
  ({ ...encodeGeneralImagePixels(width, height, bytes)!, id, name: id, role }) as GeneralImageAsset;
/** A transparent two-colour graphic. */
function graphic(): GeneralImageAsset {
  const width = 200, height = 80, rgba = new Uint8Array(width * height * 4);
  for (let y = 20; y < 60; y++) for (let x = 20; x < 180; x++) rgba.set(x < 100 ? [27, 42, 74, 255] : [242, 140, 40, 255], (y * width + x) * 4);
  return asset('reference', 'reference-1', width, height, rgba);
}
const usage = { total_input_tokens: 2900, total_output_tokens: 1200, total_thought_tokens: 90, total_tokens: 4190,
  input_tokens_by_modality: [{ modality: 'text', tokens: 400 }, { modality: 'image', tokens: 2500 }],
  output_tokens_by_modality: [{ modality: 'image', tokens: 1200 }] };
const reply = (bytes: Uint8Array) => new Response(JSON.stringify({ status: 'completed', model: NB3, usage,
  steps: [{ type: 'model_output', content: [{ type: 'image', mime_type: 'image/png', data: Buffer.from(bytes).toString('base64') }] }] }), { status: 200 });
const images = (body: Body) => body.input.filter(part => part.type === 'image');

interface Run { readonly body: Body | null; readonly posts: number; readonly result: Awaited<ReturnType<ReturnType<typeof createGeminiFullFrameImageService>['imageEdit']>> | null; readonly error: unknown; readonly source: Uint8Array; readonly mask: Uint8Array }
async function run(options: {
  size?: { width: number; height: number }; box?: Box; model?: GeminiImageModel;
  /** Paints the model's answer from the base it was sent and the mask it was sent. */
  paint?: (base: { width: number; height: number; data: Uint8Array }, mask: Uint8Array) => void;
  extra?: Partial<GeneralImageServiceRequest>; drop?: readonly (keyof GeneralImageServiceRequest)[];
} = {}): Promise<Run> {
  const model = options.model ?? NB3, { width, height } = options.size ?? { width: 1300, height: 900 };
  const box = options.box ?? { x: 611, y: 403, w: 150, h: 60 };
  let body: Body | null = null, posts = 0;
  const fetcher = vi.fn<typeof fetch>(async (_url, init) => {
    if (init?.method !== 'POST') return new Response(JSON.stringify({ models: [{ name: `models/${model}` }] }), { status: 200 });
    posts++;
    body = JSON.parse(String(init.body)) as Body;
    if (!options.paint) return new Response('{}', { status: 400 });
    const base = await decodePngPixels(Buffer.from(images(body)[0]!.data!, 'base64'));
    const sent = await decodePngPixels(Buffer.from(images(body)[1]!.data!, 'base64'));
    options.paint(base, sent.data);
    return reply(encodeRgba8Png(base));
  });
  const adapter = createGeminiFullFrameImageService({ model, apiKey: 'local-test-key', maxCostMicrosPerCall: cap, fetcher, allowApprovedReference: true });
  const imageService = await adapter.status(signal());
  const source = photo(width, height), planes = outline(width, height, box);
  const request = {
    version: GENERAL_IMAGE_PROTOCOL, taskId: 'graphic-print', intentEpoch: 0, prompt: PROMPT,
    source: asset('source', 'source', width, height, source), mask: asset('mask', 'mask', width, height, planes.mask),
    softZone: encodeGeneralImagePixels(width, height, planes.zone)!, approvedReference: { asset: graphic(), purpose: 'The graphic to print.', disclosed: true as const },
    imageService, cropOnly: true as const, quality: 'low' as const, patchKind: 'add-integrate' as const, maxCostMicros: 150_000, ...options.extra,
  } as GeneralImageServiceRequest;
  for (const key of options.drop ?? []) delete (request as unknown as Record<string, unknown>)[key];
  let result: Run['result'] = null, error: unknown = null;
  try { result = await adapter.imageEdit(request, signal()); } catch (caught) { error = caught; }
  return { body, posts, result, error, source, mask: planes.mask };
}
const INK = [27, 42, 74];
const fillOutline = (base: { data: Uint8Array }, mask: Uint8Array) => { for (let i = 0; i < mask.length / 4; i++) if (mask[i * 4]) base.data.set(INK, i * 4); };

describe('graphic print request on the tagged mask', () => {
  it('sends tagged base, tagged mask, the untagged graphic, then the text, with the outline exactly as given', async () => {
    const { body, mask } = await run();
    expect(body).not.toBeNull();
    expect(body!.input.map(part => [part.type, part.annotations?.[0]?.reference_type ?? null])).toEqual([
      ['image', 'base_image'], ['image', 'mask'], ['image', null], ['text', null],
    ]);
    expect(body!.input[3]!.text).toBe(PROMPT);
    expect(body!.generation_config).toEqual({ thinking_level: 'minimal', tool_choice: 'none' });
    expect(body!.response_format).toEqual({ type: 'image', mime_type: 'image/png', image_size: '1K', background: 'opaque' });
    const base = await decodePngPixels(Buffer.from(images(body!)[0]!.data!, 'base64'));
    const sent = await decodePngPixels(Buffer.from(images(body!)[1]!.data!, 'base64'));
    expect([sent.width, sent.height]).toEqual([base.width, base.height]);
    expect(Math.min(base.width, base.height)).toBeGreaterThanOrEqual(512);
    expect(base.width * base.height).toBeLessThan(1300 * 900);
    // No growth, no boundary band: as many white pixels as the outline has, and nothing between black and white.
    let white = 0, binary = true;
    for (let i = 0; i < sent.width * sent.height; i++) { if (sent.data[i * 4] === 255) white++; else if (sent.data[i * 4] !== 0) binary = false; }
    let outlinePixels = 0;
    for (let i = 3; i < mask.length; i += 4) if (mask[i]) outlinePixels++;
    expect(binary).toBe(true);
    expect(white).toBe(outlinePixels);
    // The graphic travels opaque on white paper.
    const reference = await decodePngPixels(Buffer.from(images(body!)[2]!.data!, 'base64'));
    expect([reference.width, reference.height, [...reference.data.subarray(0, 4)]]).toEqual([200, 80, [255, 255, 255, 255]]);
  });

  it.each([
    ['a photo that is no canvas size', { width: 1300, height: 900 }, { x: 611, y: 403, w: 150, h: 60 }],
    ['an outline near the photo corner', { width: 1300, height: 900 }, { x: 1120, y: 810, w: 150, h: 60 }],
    ['a 2K photo', { width: 2048, height: 1365 }, { x: 1500, y: 900, w: 260, h: 90 }],
  ])('maps the reply back exactly on %s: outline pixels are the reply, every other byte is the photo', async (_name, size, box) => {
    const vandalise = (base: { width: number; height: number; data: Uint8Array }, mask: Uint8Array) => {
      fillOutline(base, mask);
      // The model also repaints a far corner of what it was sent.
      for (let y = 0; y < 40; y++) for (let x = 0; x < 40; x++) base.data.set([255, 0, 255], (y * base.width + x) * 4);
    };
    const { result, error, source, mask } = await run({ size, box, paint: vandalise });
    expect(error).toBeNull();
    const out = decodeGeneralImagePixels(result!.pixels)!;
    let insideWrong = 0, outsideChanged = 0;
    for (let i = 0; i < size.width * size.height; i++) {
      const o = i * 4;
      if (mask[o + 3]) { if (out[o] !== INK[0] || out[o + 1] !== INK[1] || out[o + 2] !== INK[2]) insideWrong++; }
      else if (out[o] !== source[o] || out[o + 1] !== source[o + 1] || out[o + 2] !== source[o + 2] || out[o + 3] !== source[o + 3]) outsideChanged++;
    }
    expect(insideWrong).toBe(0);
    expect(outsideChanged).toBe(0);
    expect(result!.costStatus).toBe('actual');
    expect(result!.chargedMicros).toBeGreaterThan(0);
    expect(result!.measurements.graphicOutsideInk).toBe(0);
  });

  it('charges and refuses a print that came back larger than its outline', async () => {
    const spill = (base: { width: number; height: number; data: Uint8Array }, mask: Uint8Array) => {
      const grown = new Uint8Array(mask.length / 4);
      for (let y = 4; y < base.height - 4; y++) for (let x = 4; x < base.width - 4; x++) {
        if (mask[(y * base.width + x) * 4]) for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) grown[(y + dy) * base.width + x + dx] = 1;
      }
      for (let i = 0; i < grown.length; i++) if (grown[i]) base.data.set(INK, i * 4);
    };
    const { result, error, posts } = await run({ paint: spill });
    expect(posts).toBe(1);
    expect(result).toBeNull();
    // The reason is what earns this refusal, and no other, the print's one further try.
    expect(error).toMatchObject({ dispatch: 'sent', kind: 'invalid', reason: 'boundary-spill-rejected' });
    expect((error as { receipt?: { chargedMicros: number; costStatus: string } }).receipt).toMatchObject({ costStatus: 'actual' });
    expect((error as { receipt: { chargedMicros: number } }).receipt.chargedMicros).toBeGreaterThan(0);
  });

  it('sends nothing when the hold cannot cover the call', async () => {
    const { posts, error } = await run({ paint: fillOutline, extra: { maxCostMicros: 60_000 } });
    expect(posts).toBe(0);
    expect(error).toMatchObject({ dispatch: 'notSent', kind: 'billing' });
  });

  it('sends nothing on a model without the tagged mask, or on a photo under 512 px a side', async () => {
    const older = await run({ model: GEMINI_IMAGE_NANO_BANANA_2_1_MODEL, paint: fillOutline });
    expect([older.posts, (older.error as { dispatch?: string }).dispatch]).toEqual([0, 'notSent']);
    const small = await run({ size: { width: 640, height: 480 }, box: { x: 250, y: 200, w: 150, h: 60 }, paint: fillOutline });
    expect([small.posts, (small.error as { dispatch?: string }).dispatch]).toEqual([0, 'notSent']);
  });

  it('still refuses a reference on any other crop-only call', async () => {
    for (const extra of [{ patchKind: 'remove' as const }, { patchKind: 'clean-plate' as const }, { patchKind: 'surgical-repair' as const }]) {
      const { posts, error } = await run({ paint: fillOutline, extra });
      expect([posts, (error as { dispatch?: string }).dispatch], extra.patchKind).toEqual([0, 'notSent']);
    }
    // An addition with a reference but no ink plane is not a graphic print either.
    const bare = await run({ paint: fillOutline, drop: ['softZone'] });
    expect([bare.posts, (bare.error as { dispatch?: string }).dispatch]).toEqual([0, 'notSent']);
  });
});

describe('graphic print planes', () => {
  it('quotes the graphic as two encodings of its 768 px tiles', () => {
    expect(geminiGraphicReferenceTokens(200, 80)).toBe(516);
    expect(geminiGraphicReferenceTokens(1600, 800)).toBe(2 * 3 * 2 * 258);
  });

  it('flattens transparency onto white and keeps ink colours', async () => {
    const png = await decodePngPixels(Buffer.from(geminiGraphicReferencePng(graphic())!, 'base64'));
    expect([...png.data.subarray((30 * 200 + 30) * 4, (30 * 200 + 30) * 4 + 4)]).toEqual([27, 42, 74, 255]);
    expect([...png.data.subarray(0, 4)]).toEqual([255, 255, 255, 255]);
  });

  it('writes the reply only where the mask is editable and puts the window back in place', () => {
    const w = 64, h = 48, source = new Uint8Array(w * h * 4).fill(90), replyPixels = new Uint8Array(w * h * 4).fill(200), mask = new Uint8Array(w * h * 4), ink = new Uint8Array(w * h);
    for (let y = 20; y < 30; y++) for (let x = 20; x < 44; x++) { mask[(y * w + x) * 4 + 3] = 255; if (y > 21 && y < 28 && x > 21 && x < 42) ink[y * w + x] = 1; }
    expect(geminiGraphicMaskPlane(mask, w, h).editablePixels).toBe(240);
    // The whole reply differs from the source, so the ring outside the outline is full of "ink": refused.
    expect(composeGeminiGraphicPrint({ source, reply: replyPixels, mask, ink, width: w, height: h })).toMatchObject({ spilled: true, window: null });
    const clean = new Uint8Array(source);
    for (let i = 0; i < w * h; i++) if (mask[i * 4 + 3]) clean.set([200, 200, 200], i * 4);
    const print = composeGeminiGraphicPrint({ source, reply: clean, mask, ink, width: w, height: h });
    expect(print).toMatchObject({ spilled: false, outsideInk: 0, writtenPixels: 240 });
    const full = new Uint8Array(100 * 80 * 4).fill(7);
    const placed = placeGeminiGraphicWindow(full, 100, print.window!, { x: 30, y: 20, width: w, height: h });
    expect(placed[((20 + 25) * 100 + 30 + 30) * 4]).toBe(200);
    expect(placed[((20 + 5) * 100 + 30 + 5) * 4]).toBe(90);
    expect(placed[0]).toBe(7);
    expect(full[((20 + 25) * 100 + 30 + 30) * 4]).toBe(7);
  });
});
