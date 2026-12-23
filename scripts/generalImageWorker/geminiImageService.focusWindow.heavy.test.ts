import { describe, expect, it, vi } from 'vitest';
import * as jpeg from 'jpeg-js';
import { decodePngPixels } from '@/lib/image/pngDecoder';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { compositeWithInwardMaskLock } from '@/lib/automation/generalImage/pixelLock';
import { parseGeneralImageServiceResult } from '@/lib/automation/generalImage/protocol';
import {
  GENERAL_IMAGE_PROTOCOL,
  type GeneralImageAsset,
  type GeneralImageServiceRequest,
  type GeneralImageInspectionRect,
} from '@/lib/automation/generalImage/types';
import { createExperimentalGeminiFullFrameImageService, createGeminiFullFrameImageService, GEMINI_IMAGE_MIN_RESERVATION_MICROS as cap, selectGeminiFullFramePlan, type GeminiImageModel, type GeminiTaskRegions } from './geminiImageService';
import { createGeminiFrameMapping, cropGeminiFocusWindow, planGeminiFocusWindow, prepareGeminiFullFrame } from './geminiFrameMapping';
import { encodeRgba8Png } from '@/lib/export/pngWriter';

const model = 'gemini-nano-banana-2.1';
const signal = () => new AbortController().signal;
const catalog = () => new Response(JSON.stringify({ models: [{ name: `models/${model}` }] }), { status: 200 });
const output = (data: Buffer) => new Response(JSON.stringify({ status: 'completed', model, steps: [{ type: 'model_output', content: [{ type: 'image', mime_type: 'image/jpeg', data: data.toString('base64') }] }] }), { status: 200 });
const width = 600, height = 600, carrier = 1024;
// A smooth opaque scene with a transparent column and partial alpha; a thin 40 x 3 strip is the edit (the truck lamp case).
const rgba = new Uint8Array(width * height * 4);
for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) rgba.set([50 + Math.round(x / 8), 70 + Math.round(y / 8), 110, x === 300 ? 0 : y % 50 === 0 ? 180 : 255], (y * width + x) * 4);
const inStrip = (x: number, y: number) => x >= 280 && x < 320 && y >= 300 && y < 303;
const stripMask = new Uint8Array(rgba.length), largeMask = new Uint8Array(rgba.length);
for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
  if (inStrip(x, y)) stripMask[(y * width + x) * 4 + 3] = 255;
  if (x >= 100 && x < 500 && y >= 100 && y < 500) largeMask[(y * width + x) * 4 + 3] = 255;
}
const asset = (role: 'source' | 'mask', bytes: Uint8Array): GeneralImageAsset => ({ ...encodeGeneralImagePixels(width, height, bytes)!, id: role, name: role, role });
const base: GeneralImageServiceRequest = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'focus', intentEpoch: 0, prompt: 'Recolor the lamp strip red.', source: asset('source', rgba), mask: asset('mask', stripMask), maxCostMicros: cap };

/** The model's ideal reply: the sent carrier with the masked region painted red, so registration errors show as missing red. */
function reply(windowed: boolean, mask: Uint8Array): Buffer {
  const window = windowed ? planGeminiFocusWindow(mask, width, height, carrier, carrier)! : null;
  const edited = new Uint8Array(rgba);
  for (let offset = 0; offset < edited.length; offset += 4) { edited[offset + 3] = 255; if (mask[offset + 3]) edited.set([230, 20, 20], offset); }
  const sent = window ? prepareGeminiFullFrame(cropGeminiFocusWindow(edited, window), window.mapping) : prepareGeminiFullFrame(edited, createGeminiFrameMapping(width, height, carrier, carrier)!);
  return jpeg.encode({ width: carrier, height: carrier, data: sent }, 100).data;
}
async function run(focusWindow: 'off' | 'auto' | undefined, mask: Uint8Array | null, replyBytes: Buffer, singlePaneCrop?: true) {
  const sent: string[] = [];
  const fetcher = vi.fn<typeof fetch>(async (_url, init) => {
    if (init?.method !== 'POST') return catalog();
    sent.push(String(init.body));
    return output(replyBytes);
  });
  const adapter = createExperimentalGeminiFullFrameImageService({ model, apiKey: 'local-test-key', maxCostMicrosPerCall: cap, fetcher, focusWindow });
  const identity = await adapter.status(signal());
  const result = await adapter.imageEdit({ ...base, mask: mask ? asset('mask', mask) : null, imageService: identity, ...(singlePaneCrop ? { singlePaneCrop } : {}) }, signal());
  expect(sent).toHaveLength(1);
  return { identity, result, pixels: decodeGeneralImagePixels(result.pixels)!, body: JSON.parse(sent[0]!) as { input: Array<{ type: string; text?: string; data?: string }>; response_format: { aspect_ratio: string } }, raw: sent[0]! };
}

describe('Gemini focus window edits', () => {
  it.each([[false, model], [true, model], [false, 'gemini-nano-banana-3'], [true, 'gemini-nano-banana-3']] as const)('runs the crop-only return guards with invented detail=%s on %s', async (invented, editModel) => {
    const source = rgba.slice(), expected = rgba.slice(), mask = new Uint8Array(rgba.length);
    for (let y = 245; y < 355; y++) for (let x = 245; x < 355; x++) {
      const at = (y * width + x) * 4;
      mask[at + 3] = 255;
      if (x >= 270 && x < 330 && y >= 280 && y < 320) source.set([200, 30, 25], at);
      if (invented && x >= 280 && x < 320 && y >= 278 && y < 322) expected.set([20, 20, 20], at);
    }
    const prompt = 'Remove the printed mark and continue the adjacent surface.';
    const plan = selectGeminiFullFramePlan(width, height, mask, prompt, 'auto', 'auto', editModel, source, true)!;
    const { width: w, height: h } = plan.canvas;
    const edited = prepareGeminiFullFrame(cropGeminiFocusWindow(expected, plan.focus!), plan.mapping);
    const reply = jpeg.encode({ width: w, height: h, data: edited }, 100).data;
    const sent: string[] = [];
    const fetcher = vi.fn<typeof fetch>(async (_url, init) => {
      if (init?.method !== 'POST') return new Response(JSON.stringify({ models: [{ name: `models/${editModel}` }] }), { status: 200 });
      sent.push(String(init.body));
      return Response.json({ ...await output(reply).json(), model: editModel });
    });
    const adapter = createGeminiFullFrameImageService({ model: editModel, apiKey: 'local-test-key', maxCostMicrosPerCall: cap, fetcher });
    const imageService = await adapter.status(signal());
    const scoped = { ...base, prompt, source: asset('source', source), mask: asset('mask', mask),
      imageService, cropOnly: true as const, maxCostMicros: 250_000 };
    await expect(adapter.imageEdit({ ...scoped, quality: 'low', maxCostMicros: 90_000 }, signal())).rejects.toMatchObject({
      dispatch: 'notSent', reason: 'allowance-insufficient',
    });
    expect(sent).toHaveLength(0);
    const result = adapter.imageEdit({ ...scoped, quality: 'low' }, signal());
    if (invented) {
      await expect(result).rejects.toMatchObject({ dispatch: 'sent', reason: 'protected-product-check-failed' });
    } else {
      const edited = await result;
      expect(edited.measurements).toMatchObject({
        carrierRegistrationChecked: 1, boundarySpillChecked: 1, hallucinationChecksRun: 1, outsideFeatherMaxDelta: 0,
        cropWidth: plan.focus!.width, cropHeight: plan.focus!.height, providerPayloadBytes: Buffer.byteLength(sent[0]!),
      });
      const pixels = decodeGeneralImagePixels(edited.pixels)!;
      expect(pixels.some((value, i) => value !== source[i] && (i % 4 === 3 || !mask[(i & ~3) + 3]))).toBe(false);
    }
    expect(sent).toHaveLength(1);
    // Nano Banana 3 rejects max_output_tokens, so its crop-only body carries only the thinking level and tool choice.
    expect(JSON.parse(sent[0]!)).toMatchObject({ model: editModel, response_format: { image_size: '1K' } });
    expect(JSON.parse(sent[0]!).generation_config).toEqual(editModel === model
      ? { max_output_tokens: 3072, thinking_level: 'minimal', tool_choice: 'none' }
      : { thinking_level: 'minimal', tool_choice: 'none' });
  });
  it('recolors a thin strip, keeps every byte outside the window and the mask, and preserves alpha', async () => {
    const window = planGeminiFocusWindow(stripMask, width, height, carrier, carrier)!;
    const { result, pixels } = await run('auto', stripMask, reply(true, stripMask), true);
    const ideal = new Uint8Array(rgba);
    for (let offset = 0; offset < ideal.length; offset += 4) {
      if (stripMask[offset + 3]) ideal.set([230, 20, 20], offset);
    }
    const expected = compositeWithInwardMaskLock(rgba, ideal, stripMask, width, height).pixels;
    let red = 0, strip = 0;
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const offset = (y * width + x) * 4, insideWindow = x >= window.x && x < window.x + window.width && y >= window.y && y < window.y + window.height;
      expect(pixels[offset + 3]).toBe(rgba[offset + 3]);
      if (!insideWindow || !inStrip(x, y) || rgba[offset + 3] === 0) expect(Buffer.from(pixels.subarray(offset, offset + 4)).equals(Buffer.from(rgba.subarray(offset, offset + 4)))).toBe(true);
      else {
        strip++;
        if ([0, 1, 2].every(channel => Math.abs(pixels[offset + channel]! - expected[offset + channel]!) <= 12)) red++;
      }
    }
    // The strip is narrower than two opposing feather ramps, so every visible pixel uses the inward blend.
    expect(red).toBe(strip);
    expect(result.measurements).toMatchObject({ frameMappingVersion: 2, carrierSourceX: window.x, carrierSourceY: window.y, carrierSourceAreaFraction: window.width * window.height / (width * height), sourceToCarrierScaleX: carrier / window.width, carrierWidth: carrier, sourceWidth: width });
    expect(Object.keys(result.measurements).length).toBeLessThanOrEqual(32);
    expect(parseGeneralImageServiceResult(JSON.parse(JSON.stringify(result)))).toEqual(result);
  });
  it.each([['a large mask', largeMask], ['no mask', null]] as const)('keeps the full-frame body and result byte-identical for %s', async (_label, mask) => {
    const replyBytes = reply(false, mask ?? new Uint8Array(rgba.length).fill(255));
    const off = await run('off', mask, replyBytes), auto = await run('auto', mask, replyBytes);
    expect(auto.identity.executionRevision).toBe('gemini-image-jpeg-full-frame-v4');
    expect(auto.raw).toBe(off.raw);
    expect(auto.result).toEqual(off.result);
  }, 20000);
});

describe('Gemini dynamic 2K full-frame service and approved reference gate', () => {

  it('re-frames clean-plate positive prompts to exact carrier dimensions on cropOnly and fails closed on invalid patchKind', async () => {
    const source = new Uint8Array(width * height * 4);
    const expected = new Uint8Array(source.length);
    const mask = new Uint8Array(source.length);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const at = (y * width + x) * 4;
      const tone = 135 + Math.round(10 * Math.sin(x * 0.25) * Math.cos(y * 0.25));
      source.set([tone, tone, tone, 255], at);
      expected.set([tone, tone, tone, 255], at);
      if (x >= 265 && x < 335 && y >= 265 && y < 335) {
        mask[at + 3] = 255;
        if (x >= 280 && x < 320 && y >= 285 && y < 315) source.set([195, 35, 30], at);
      }
    }
    const { paidPatchPrompt } = await import('./paidPatchPrompt');
    const cropPreformatted = paidPatchPrompt('Replace old decal with BrandX logo.', { kind: 'clean-plate', width: 280, height: 220 });
    const plan = selectGeminiFullFramePlan(width, height, mask, cropPreformatted, '1K', 'auto', false, source, true)!;
    const { width: w, height: h } = plan.canvas;
    const edited = prepareGeminiFullFrame(cropGeminiFocusWindow(expected, plan.focus!), plan.mapping);
    const reply = jpeg.encode({ width: w, height: h, data: edited }, 100).data;
    const sent: string[] = [];
    const fetcher = vi.fn<typeof fetch>(async (_url, init) => {
      if (init?.method !== 'POST') return catalog();
      sent.push(String(init.body));
      return output(reply);
    });
    const adapter = createGeminiFullFrameImageService({ model, apiKey: 'local-test-key', maxCostMicrosPerCall: cap, fetcher });
    const imageService = await adapter.status(signal());
    const baseReq = {
      ...base,
      prompt: cropPreformatted,
      source: asset('source', source),
      mask: asset('mask', mask),
      imageService,
      cropOnly: true as const,
      quality: 'low' as const,
      maxCostMicros: 250_000,
    };

    await expect(adapter.imageEdit({ ...baseReq, patchKind: 'invalid' as unknown as 'clean-plate' }, signal())).rejects.toMatchObject({
      kind: 'input', dispatch: 'notSent', reason: 'invalid-input',
    });
    expect(sent).toHaveLength(0);

    for (const prompt of ['the requested surface graphic', 'the added subject or graphic', 'the requested subject']) {
      await expect(adapter.imageEdit({ ...baseReq, prompt, patchKind: 'add-integrate' }, signal())).rejects.toMatchObject({
        kind: 'input', dispatch: 'notSent', reason: 'invalid-input', message: 'An addition needs a concrete subject description.',
      });
    }
    expect(sent).toHaveLength(0);

    const result = await adapter.imageEdit(baseReq, signal());
    expect(result.measurements.outsideFeatherMaxDelta).toBe(0);
    expect(sent).toHaveLength(1);
    const body = JSON.parse(sent[0]!) as { input: Array<{ type: string; text?: string }> };
    // A single-target clean plate drops the mask image and names the area in the brief (igwire).
    expect(body.input.map(item => item.type)).toEqual(['text', 'text', 'image']);
    const brief = body.input[0]!.text!;
    expect(brief).toMatch(/On the single defect in the [a-z-]+(?: part)? of Image 1, leaving every neighbouring object exactly as it is, /u);
    expect(brief).not.toMatch(/\d+–\d+/u);
    expect(body.input[1]!.text).toBe(`Image 1: source photograph crop (${w}x${h} px).`);
    expect(brief).toMatch(new RegExp(`^Edit Image 1 in place to return the ${w}x${h} px photograph`, 'u'));
    expect(brief).toContain('leaving the reconstructed surface blank');
    expect(brief).not.toContain('BrandX');
    const text = body.input.flatMap(part => part.text ?? []).join(' ');
    expect(text.match(/\d+x\d+/gu)).toEqual([`${w}x${h}`, `${w}x${h}`]);
    expect(text.match(/Edit Image 1 in place to return the/gu)).toHaveLength(1);
  });
});

describe('geminiImageService.graphicPrint', () => {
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
});
});

describe('geminiImageService.collateralGate', () => {
const model = 'gemini-nano-banana-2.1';
const signal = () => new AbortController().signal;
const catalog = () => new Response(JSON.stringify({ models: [{ name: `models/${model}` }] }), { status: 200 });
const output = (data: Buffer) => new Response(JSON.stringify({ status: 'completed', model, steps: [{ type: 'model_output', content: [{ type: 'image', mime_type: 'image/jpeg', data: data.toString('base64') }] }] }), { status: 200 });
const width = 600, height = 600, carrier = 1024;
const rgba = new Uint8Array(width * height * 4);
for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) rgba.set([50 + Math.round(x / 8), 70 + Math.round(y / 8), 110, x === 300 ? 0 : y % 50 === 0 ? 180 : 255], (y * width + x) * 4);
const maskOf = (x0: number, y0: number, x1: number, y1: number) => { const m = new Uint8Array(rgba.length); for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) m[(y * width + x) * 4 + 3] = 255; return m; };
const largeMask = maskOf(100, 100, 500, 500);
const box: GeneralImageInspectionRect = { x: 200, y: 200, width: 60, height: 60 };
const asset = (role: 'source' | 'mask', bytes: Uint8Array): GeneralImageAsset => ({ ...encodeGeneralImagePixels(width, height, bytes)!, id: role, name: role, role });
const base: GeneralImageServiceRequest = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'selective', intentEpoch: 0, prompt: 'Fix the defect at x 200-260, y 200-260.', source: asset('source', rgba), mask: asset('mask', largeMask), maxCostMicros: cap };

/** The model repaints its whole permitted area red: collateral everywhere inside an oversized mask. */
function reply(mask: Uint8Array, windowed: boolean): Buffer {
  const edited = new Uint8Array(rgba);
  for (let offset = 0; offset < edited.length; offset += 4) { edited[offset + 3] = 255; if (mask[offset + 3]) edited.set([230, 20, 20], offset); }
  const window = windowed ? planGeminiFocusWindow(mask, width, height, carrier, carrier)! : null;
  const sent = window ? prepareGeminiFullFrame(cropGeminiFocusWindow(edited, window), window.mapping) : prepareGeminiFullFrame(edited, createGeminiFrameMapping(width, height, carrier, carrier)!);
  return jpeg.encode({ width: carrier, height: carrier, data: sent }, 100).data;
}
async function run(options: { collateralGate?: 'off' | 'report'; focusWindow?: 'off' | 'auto'; taskRegions?: GeminiTaskRegions }, mask: Uint8Array, targetRects: readonly GeneralImageInspectionRect[] | undefined, replyBytes: Buffer, prompt = base.prompt) {
  const sent: string[] = [];
  const fetcher = vi.fn<typeof fetch>(async (_url, init) => { if (init?.method !== 'POST') return catalog(); sent.push(String(init.body)); return output(replyBytes); });
  const adapter = createExperimentalGeminiFullFrameImageService({ model, apiKey: 'local-test-key', maxCostMicrosPerCall: cap, fetcher, ...options });
  const identity = await adapter.status(signal());
  const result = await adapter.imageEdit({ ...base, prompt, mask: asset('mask', mask), ...(targetRects ? { targetRects } : {}), imageService: identity }, signal());
  return { identity, result, pixels: decodeGeneralImagePixels(result.pixels)!, raw: sent[0]! };
}

describe('Gemini collateral gate report', () => {
  it('reports collateral outside the cited box without changing pixels, and stays silent when off', async () => {
    const replyBytes = reply(largeMask, false);
    const off = await run({}, largeMask, [box], replyBytes), report = await run({ collateralGate: 'report' }, largeMask, [box], replyBytes);
    expect(Buffer.from(report.pixels).equals(Buffer.from(off.pixels))).toBe(true);
    expect(off.result.summary).not.toContain('collateral');
    expect(report.result.summary).toContain('Host collateral check flagged');
    expect(report.result.measurements.collateral_a_task_comparea).toBeGreaterThan(0.02);
  }, 30000);
});

/** One byte per pixel: a 'product' occupying x 120-220, y 320-460 (outside the cited box, inside the large mask). */
const productMask = (() => { const m = new Uint8Array(width * height); for (let y = 320; y < 460; y++) for (let x = 120; x < 220; x++) m[y * width + x] = 1; return m; })();
const regionsOf = (overrides: Partial<GeminiTaskRegions> = {}): GeminiTaskRegions => ({ width, height, products: [productMask], people: [], props: [], recolor: false, oracle: true, ...overrides });
/** The model fixes nothing but re-grades the product: a warm tint (b* up about 8) over the whole product mask. */
function tintReply(): Buffer {
  const edited = new Uint8Array(rgba);
  for (let pixel = 0; pixel < width * height; pixel++) { edited[pixel * 4 + 3] = 255; if (productMask[pixel]) { edited[pixel * 4] = Math.min(255, edited[pixel * 4]! + 8); edited[pixel * 4 + 1] = Math.min(255, edited[pixel * 4 + 1]! + 4); edited[pixel * 4 + 2] = Math.max(0, edited[pixel * 4 + 2]! - 16); } }
  return jpeg.encode({ width: carrier, height: carrier, data: prepareGeminiFullFrame(edited, createGeminiFrameMapping(width, height, carrier, carrier)!) }, 100).data;
}

describe('Gemini task regions (research-only full-region gate)', () => {
  it('ignores and measures task regions whose size does not match the frame', async () => {
    const replyBytes = tintReply();
    const mismatched = await run({ collateralGate: 'report', taskRegions: regionsOf({ width: 599 }) }, largeMask, undefined, replyBytes, 'Clean the edges.');
    const plain = await run({ collateralGate: 'report' }, largeMask, undefined, replyBytes, 'Clean the edges.');
    expect(Buffer.from(mismatched.pixels).equals(Buffer.from(plain.pixels))).toBe(true);
    expect(mismatched.result.measurements).toMatchObject({ taskRegionsMismatch: 1, collateralGateSkipped: 1 });
    expect(mismatched.result.measurements.taskRegionsOracle).toBeUndefined();
  }, 30000);
  it('flags a product re-grade with taskRegions through the v1 mean-shift metric', async () => {
    const report = await run({ collateralGate: 'report', taskRegions: regionsOf() }, largeMask, [box], tintReply());
    expect(report.result.measurements.collateral_d_meanshift_max).toBeGreaterThan(1.4);
    expect(report.result.measurements).toMatchObject({ collateralFlagged: 1, taskRegionsOracle: 1 });
    expect(report.result.summary).toContain("the whole product's mean colour shifted");
    expect(Object.keys(report.result.measurements).length).toBeLessThanOrEqual(32);
    expect(parseGeneralImageServiceResult(JSON.parse(JSON.stringify(report.result)))).toEqual(report.result);
    // Regions without any cited or prompt box: the allowed area is the regions' own, never the paste mask.
    const regionsOnly = await run({ collateralGate: 'report', taskRegions: regionsOf() }, largeMask, undefined, tintReply(), 'Clean the edges.');
    expect(regionsOnly.result.measurements).toMatchObject({ collateralAllowedRegionsOnly: 1, collateralFlagged: 1 });
  }, 30000);
  it('skips the gate, never evaluating against the paste mask, when there are no rects, prompt boxes or regions', async () => {
    const replyBytes = reply(largeMask, false);
    const skipped = await run({ collateralGate: 'report' }, largeMask, undefined, replyBytes, 'Clean the edges.');
    expect(skipped.result.measurements.collateralGateSkipped).toBe(1);
    expect(Object.keys(skipped.result.measurements).some(key => key.startsWith('collateral_'))).toBe(false);
    expect(skipped.result.summary).not.toContain('collateral');
    // The same reply with the box only in the prompt: parsed, used as the allowed region, and the collateral is flagged.
    const prompted = await run({ collateralGate: 'report' }, largeMask, undefined, replyBytes);
    expect(prompted.result.measurements).toMatchObject({ promptTargetBoxes: 1, collateralFlagged: 1 });
    expect(prompted.result.measurements.collateral_a_task_comparea).toBeGreaterThan(0.02);
  }, 30000);
});
});
