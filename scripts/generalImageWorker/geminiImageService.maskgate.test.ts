import { describe, expect, it, vi } from 'vitest';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageServiceRequest } from '@/lib/automation/generalImage/types';
import { createGeminiFullFrameImageService, GEMINI_IMAGE_MIN_RESERVATION_MICROS as cap } from './geminiImageService';
import { geminiMaskFreeBrief, geminiRegionalCoreBox, geminiRegionalMaskImageNeeded } from './geminiEditInput';
import { paidPatchPrompt } from './paidPatchPrompt';

const model = 'gemini-nano-banana-2.1';
const catalog = (name: string) => new Response(JSON.stringify({ models: [{ name: `models/${name}` }] }), { status: 200 });
type Part = { type: string; text?: string; mime_type?: string };
type Body = { input: Part[]; response_format: { image_size: string; aspect_ratio: string }; generation_config?: Record<string, unknown> };

/** Textured synthetic photo; `mask`, `core` and `protect` are predicates on source pixels. */
function scene(width: number, height: number, mask: (x: number, y: number) => boolean, core?: (x: number, y: number) => boolean, protect?: (x: number, y: number) => boolean) {
  const rgba = new Uint8Array(width * height * 4), maskBytes = new Uint8Array(rgba.length), zone = core ? new Uint8Array(rgba.length) : null;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const o = (y * width + x) * 4;
    const v = 110 + 50 * (x / width) + 12 * Math.sin(y / 3 + Math.sin(x / 41) * 2) + ((x * 7 + y * 13) % 5);
    rgba.set([v, v * 0.8, v * 0.55, 255].map(c => Math.round(c)), o);
    if (mask(x, y)) maskBytes[o + 3] = 255;
    if (zone) zone.set([core!(x, y) ? 255 : 0, protect?.(x, y) ? 255 : 0, 0, 255], o);
  }
  return {
    source: { ...encodeGeneralImagePixels(width, height, rgba)!, id: 'source', name: 'Source', role: 'source' } as GeneralImageAsset,
    mask: { ...encodeGeneralImagePixels(width, height, maskBytes)!, id: 'mask', name: 'Mask', role: 'mask' } as GeneralImageAsset,
    ...(zone ? { softZone: encodeGeneralImagePixels(width, height, zone)! } : {}),
  };
}

async function send(fields: ReturnType<typeof scene>, extra: Partial<GeneralImageServiceRequest> = {}, editModel: 'gemini-nano-banana-2.1' | 'gemini-nano-banana-3' = model): Promise<{ body: Body | null; error: unknown }> {
  const sent: string[] = [];
  const fetcher = vi.fn<typeof fetch>(async (_url, init) => {
    if (init?.method !== 'POST') return catalog(editModel);
    sent.push(String(init.body));
    return new Response('{}', { status: 500 });
  });
  const adapter = createGeminiFullFrameImageService({ model: editModel, apiKey: 'local-test-key', maxCostMicrosPerCall: cap, fetcher, imageSize: 'auto', focusWindow: 'auto',
    regionalMask: 'envelope' }); // this file pins the envelope's mask gate and carrier; the removal hard mask has its own file
  const imageService = await adapter.status(new AbortController().signal);
  let error: unknown = null;
  await adapter.imageEdit({
    version: GENERAL_IMAGE_PROTOCOL, taskId: 'maskgate', intentEpoch: 0, imageService, cropOnly: true, quality: 'low', patchKind: 'remove', maxCostMicros: cap,
    prompt: paidPatchPrompt('the surface continuing unbroken where the cable was', { kind: 'remove', width: 1024, height: 1024 }), ...fields, ...extra,
  }, new AbortController().signal).catch((caught: unknown) => { error = caught; });
  return { body: sent[0] ? JSON.parse(sent[0]) as Body : null, error };
}
const images = (body: Body | null) => body?.input.filter(part => part.type === 'image').map(part => part.mime_type);
const briefOf = (body: Body | null) => body!.input[0]!.text!;

/** Distance from (x, y) to the segment (ax, ay)–(bx, by). */
function segmentDistance(x: number, y: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax, dy = by - ay, t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(x - ax - t * dx, y - ay - t * dy);
}

describe('regional mask-free gate', () => {
  // A diagonal cable: thin core, and the zone (core + ~64 px relight band) that fills its box well past 0.6.
  const cable = (x: number, y: number) => segmentDistance(x, y, 620, 420, 690, 490) <= 12;
  const cableZone = (x: number, y: number) => segmentDistance(x, y, 620, 420, 690, 490) <= 76;

  it('decides on the zone that would be sent; the core only places the location word', () => {
    const w = 400, h = 400, zone = new Uint8Array(w * h * 4), core = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      if (segmentDistance(x, y, 100, 100, 170, 170) <= 76) zone[(y * w + x) * 4 + 3] = 255;
      if (segmentDistance(x, y, 100, 100, 170, 170) <= 12) core[y * w + x] = 255;
    }
    expect(geminiRegionalMaskImageNeeded('remove', zone, w, h)).toBe(false);
    expect(geminiRegionalCoreBox(core, w, h)).toEqual(expect.objectContaining({ x: expect.any(Number), width: expect.any(Number) }));
    expect(geminiRegionalCoreBox(new Uint8Array(w * h), w, h)).toBeNull();
  });

  // Live check 10 (cable photo): the core-only gate sent this box-like zone as the mask image and the carrier reframed or
  // erased a neighbour on 3 of 4 calls; the mask-free brief was accepted. A blob mask carries no shape the brief lacks.
  it('sends a diagonal cable mask-free when its relight-fattened zone fills its box, with or without a soft zone', async () => {
    const withCore = await send(scene(1400, 1000, cableZone, cable));
    expect(images(withCore.body)).toEqual(['image/jpeg']);
    expect(briefOf(withCore.body)).toContain('In the centre of Image 1, remove the cable, together with any shadow.');
    const zoneOnly = await send(scene(1400, 1000, cableZone));
    expect(images(zoneOnly.body)).toEqual(['image/jpeg']);
  });

  it('keeps the mask image when the zone that would be sent is itself ambiguous (two regions)', async () => {
    const two = (x: number, y: number) => Math.hypot(x - 600, y - 500) <= 40 || Math.hypot(x - 800, y - 500) <= 40;
    const { body } = await send(scene(1400, 1000, two, two));
    expect(images(body)).toEqual(['image/jpeg', 'image/png']);
  });

  it('a protected part beside a compact zone no longer forces the mask image; the brief keeps neighbours', async () => {
    const blob = (x: number, y: number) => Math.hypot(x - 700, y - 500) <= 40;
    const zone = (x: number, y: number) => Math.hypot(x - 700, y - 500) <= 104;
    const nearPart = (x: number, y: number) => x >= 752 && x < 800 && y >= 480 && y < 520;
    const near = await send(scene(1400, 1000, (x, y) => zone(x, y) && !nearPart(x, y), blob, nearPart));
    expect(images(near.body)).toEqual(['image/jpeg']);
    const brief = briefOf(near.body);
    expect(brief).toContain('In the centre of Image 1, remove the cable, together with any shadow.');
    expect(brief).toContain('Keep every other object, any other text and the framing exactly as they are.');
    expect(brief).not.toMatch(/\bx \d+|\d+ px of Image 1|Image 2|mask|\bmarked\b/u);
  });

  it('names the defect by its place in the frame, never by a pixel box', () => {
    const brief = paidPatchPrompt('', { kind: 'remove', width: 1264, height: 848 });
    expect(geminiMaskFreeBrief(brief, { x: 40, y: 20, width: 100, height: 80 }, 1264, 848)).toContain('in the upper-left part of Image 1');
    expect(geminiMaskFreeBrief(brief, { x: 560, y: 700, width: 100, height: 80 }, 1264, 848)).toContain('in the lower part of Image 1');
    for (const kind of ['remove', 'clean-plate', 'paste-harmonize'] as const) {
      const rewritten = geminiMaskFreeBrief(paidPatchPrompt('', { kind, width: 1264, height: 848 }), { x: 500, y: 300, width: 200, height: 120 }, 1264, 848);
      expect(rewritten, kind).not.toBeNull();
      expect(rewritten!, kind).not.toMatch(/Image 2|mask|\bmarked\b|\d+–\d+/u);
    }
  });
});

describe('aspect-matched 2K regional carrier', () => {
  const large = (x: number, y: number) => x >= 450 && x < 1550 && y >= 250 && y < 1350;
  const small = (x: number, y: number) => x >= 900 && x < 1100 && y >= 700 && y < 900;

  it('a crop too large for a native 1K carrier reaches 2K when the call carries the 2K reservation', async () => {
    const fields = scene(2000, 1600, large);
    const { body } = await send(fields, { quality: undefined, maxCostMicros: 200_000 });
    expect(body?.response_format).toEqual(expect.objectContaining({ image_size: '2K', aspect_ratio: '1:1' }));
    // Pinned to 1K by quality 'low', the same crop cannot be carried and nothing is sent.
    const pinned = await send(fields, { maxCostMicros: 200_000 });
    expect(pinned.body).toBeNull();
    expect(pinned.error).toMatchObject({ dispatch: 'notSent', reason: 'local-mask-required' });
  });

  it('a small crop stays 1K under the same request', async () => {
    const { body } = await send(scene(2000, 1600, small), { quality: undefined, maxCostMicros: 200_000 });
    expect(body?.response_format.image_size).toBe('1K');
  });

  // The 1K regional reservation (150,000) is below every 2K regional bound, so the 2K plan must be refused, not sent.
  it('refuses, before any POST, a 2K plan whose bound exceeds the call reservation', async () => {
    const { body, error } = await send(scene(2000, 1600, large), { quality: undefined, maxCostMicros: 150_000 });
    expect(body).toBeNull();
    expect(error).toMatchObject({ dispatch: 'notSent', reason: 'allowance-insufficient' });
  });

  it('on Nano Banana 3 the same large crop reaches 2K on its own 1:1 carrier, without max_output_tokens', async () => {
    const { body } = await send(scene(2000, 1600, large), { quality: undefined, maxCostMicros: 200_000 }, 'gemini-nano-banana-3');
    expect(body?.response_format).toEqual(expect.objectContaining({ image_size: '2K', aspect_ratio: '1:1' }));
    expect(body?.generation_config).toEqual({ thinking_level: 'minimal', tool_choice: 'none' });
    expect(images(body)).toEqual(['image/jpeg']);
    const small2 = await send(scene(2000, 1600, small), { quality: undefined, maxCostMicros: 200_000 }, 'gemini-nano-banana-3');
    expect(small2.body?.response_format.image_size).toBe('1K');
  });
});
