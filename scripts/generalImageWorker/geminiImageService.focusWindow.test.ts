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
import {
  createExperimentalGeminiFullFrameImageService,
  createGeminiFullFrameImageService,
  createGeminiImageService,
  focusWindowHasEnoughExteriorAnchors,
  GEMINI_IMAGE_FULL_FRAME_FOCUS_AUTO_EXECUTION_REVISION,
  GEMINI_IMAGE_MIN_RESERVATION_MICROS as cap,
  selectGeminiFullFramePlan,
  GEMINI_IMAGE_NANO_BANANA_2_1_MODEL,
  type GeminiImageModel,
  capGeminiMeasurements,
  composeGeminiCarrierResult,
  type GeminiTaskRegions,
} from './geminiImageService';
import * as jpegDecode from './geminiJpegDecode';
import {
  createGeminiFrameMapping,
  cropGeminiFocusWindow,
  GEMINI_SURGICAL_FOCUS_LIMITS,
  measureGeminiFocusWindowAnchors,
  planGeminiFocusWindow,
  prepareGeminiFullFrame,
  prepareGeminiFullFrameMask,
  type GeminiFrameMapping,
} from './geminiFrameMapping';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import {
  composeGeminiGraphicPrint,
  geminiGraphicMaskPlane,
  geminiGraphicReferencePng,
  geminiGraphicReferenceTokens,
  placeGeminiGraphicWindow,
} from './geminiGraphicPrint';
import { createHash } from 'node:crypto';
import { parsePromptTargetBoxes } from './targetBoxes';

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

describe('Gemini focus window service option', () => {
  it('defaults off with the pinned v3 identity and selects the v4 identity only when asked', async () => {
    const statusOf = async (options: Partial<Parameters<typeof createExperimentalGeminiFullFrameImageService>[0]>) => (await createExperimentalGeminiFullFrameImageService({ model, ...options, apiKey: 'local-test-key', maxCostMicrosPerCall: cap, fetcher: vi.fn<typeof fetch>(async () => catalog()) }).status(signal())).executionRevision;
    expect(await statusOf({})).toBe('gemini-image-jpeg-full-frame-v3');
    expect(await statusOf({ focusWindow: 'off' })).toBe('gemini-image-jpeg-full-frame-v3');
    expect(await statusOf({ focusWindow: 'auto' })).toBe('gemini-image-jpeg-full-frame-v4');
    expect(await statusOf({ focusWindow: 'auto', imageSize: '2K' })).toBe('gemini-image-jpeg-full-frame-2k-v4');
  });
  it('refuses the focus window on carriers that bind the whole target, and unknown modes', () => {
    const options = { apiKey: 'local-test-key', maxCostMicrosPerCall: cap, focusWindow: 'auto' as const };
    expect(() => createGeminiImageService(options)).toThrow('focus window');
    expect(() => createExperimentalGeminiFullFrameImageService({ ...options, focusWindow: 'always' as 'auto' })).toThrow('focus window');
  });
});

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

  it('decodes a nearby admitted JPEG canvas for crop-only and preserves native permission', async () => {
    const width = 425, height = 256;
    const source = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      source.set([50 + Math.round(x / 8), 70 + Math.round(y / 8), 110, x === 210 ? 0 : 255], (y * width + x) * 4);
    }
    const mask = new Uint8Array(source.length);
    const edited = source.slice();
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const at = (y * width + x) * 4;
      if (y >= 116 && y < 140 && x >= 121 && x < 279 && x !== 210) {
        mask[at + 3] = 255;
        if (y >= 121 && y < 135 && x >= 125 && x < 275) edited.set([100, 125, 144], at);
      }
    }
    const prompt = 'Recolor the marked band blue.';
    const plan = selectGeminiFullFramePlan(width, height, mask, prompt, '1K', 'auto', false, source, true)!;
    expect(plan.canvas).toMatchObject({ width: 1152, height: 928 });
    const window = plan.focus!;
    const w = 1200, h = 896;
    const alternate = createGeminiFrameMapping(window.width, window.height, w, h)!;
    const carrier = prepareGeminiFullFrame(cropGeminiFocusWindow(edited, window), alternate);
    let reply = jpeg.encode({ width: w, height: h, data: carrier }, 100).data;
    const fetcher = vi.fn<typeof fetch>(async (_url, init) => {
      if (init?.method !== 'POST') return catalog();
      const payload = await output(reply).json();
      return Response.json({ ...payload, usage: {
        total_tokens: 2501, total_input_tokens: 1161, initial_input_tokens: 1161, total_cached_tokens: 0,
        input_tokens_by_modality: [{ modality: 'text', tokens: 41 }, { modality: 'image', tokens: 1120 }],
        total_output_tokens: 1340, output_tokens_by_modality: [{ modality: 'image', tokens: 1120 }],
        total_tool_use_tokens: 0, total_thought_tokens: 0,
      } });
    });
    const decode = vi.spyOn(jpegDecode, 'decodeGeminiJpeg');
    try {
      const adapter = createGeminiFullFrameImageService({ model, apiKey: 'local-test-key', maxCostMicrosPerCall: cap, fetcher });
      const imageService = await adapter.status(signal());
      const request = { ...base, source: { ...base.source, ...encodeGeneralImagePixels(width, height, source)! },
        mask: { id: 'mask', name: 'mask', role: 'mask' as const, ...encodeGeneralImagePixels(width, height, mask)! },
        prompt, imageService, cropOnly: true as const, quality: 'low' as const, maxCostMicros: 250_000 };
      const result = await adapter.imageEdit(request, signal());
      expect(decode).toHaveBeenCalledExactlyOnceWith(expect.any(Uint8Array), w, h, expect.any(AbortSignal), '1K');
      expect(String(fetcher.mock.calls.find(([, init]) => init?.method === 'POST')?.[1]?.body)).toContain('Edit Image 1 in place to return the 1152x928 px photograph');
      expect(result.measurements).toMatchObject({ providerOutputWidth: w, providerOutputHeight: h, carrierWidth: 1152,
        carrierHeight: 928, carrierRegistrationChecked: 1, outsideFeatherMaxDelta: 0 });
      const pixels = decodeGeneralImagePixels(result.pixels)!;
      expect(pixels.some((value, i) => value !== source[i] && i % 4 !== 3 && mask[(i & ~3) + 3] !== 0)).toBe(true);
      expect(pixels.some((value, i) => value !== source[i] && (i % 4 === 3 || !mask[(i & ~3) + 3]))).toBe(false);

      for (const [width, height] of [[1264, 848], [1199, 896]] as const) {
        reply = jpeg.encode({ width, height, data: new Uint8Array(width * height * 4).fill(255) }, 90).data;
        await expect(adapter.imageEdit(request, signal())).rejects.toMatchObject({
          kind: 'invalid', dispatch: 'sent', diagnostic: { reason: 'image-geometry', observedWidth: width, observedHeight: height },
          receipt: { costStatus: 'actual', chargedMicros: 41_942 },
        });
      }
      expect(decode).toHaveBeenCalledTimes(1);
      console.info('Gemini crop JPEG admission', { reached: 3, triggered: 1, adversarialRejected: 2 });
    } finally {
      decode.mockRestore();
    }
  });

  it('sends only the magnified window on the same carrier with a crop disclosure, in one call', async () => {
    const window = planGeminiFocusWindow(stripMask, width, height, carrier, carrier)!;
    const { body } = await run('auto', stripMask, reply(true, stripMask));
    expect(body.input.map(item => item.type)).toEqual(['text', 'image', 'text', 'image']);
    expect(body.response_format.aspect_ratio).toBe('1:1');
    expect(body.input[0]!.text).toContain('magnified crop of a larger photo');
    expect(body.input[0]!.text).toContain('do not invent new framing');
    expect(body.input[0]!.text).toContain('Return exactly 1024 by 1024 pixels. Recolor the lamp strip red.');
    const sentSource = await decodePngPixels(Buffer.from(body.input[1]!.data!, 'base64'));
    expect(Buffer.from(sentSource.data).equals(Buffer.from(prepareGeminiFullFrame(cropGeminiFocusWindow(rgba, window), window.mapping)))).toBe(true);
    const sentGuide = await decodePngPixels(Buffer.from(body.input[3]!.data!, 'base64'));
    expect(Buffer.from(sentGuide.data).equals(Buffer.from(prepareGeminiFullFrameMask(cropGeminiFocusWindow(stripMask, window), window.mapping)))).toBe(true);
  });
  it('sends the whole frame for the same small mask when the option is off', async () => {
    const { body, identity } = await run('off', stripMask, reply(false, stripMask));
    expect(identity.executionRevision).toBe('gemini-image-jpeg-full-frame-v3');
    expect(body.input[0]!.text).toContain('not a crop or reference');
    const sentSource = await decodePngPixels(Buffer.from(body.input[1]!.data!, 'base64'));
    expect(Buffer.from(sentSource.data).equals(Buffer.from(prepareGeminiFullFrame(rgba, createGeminiFrameMapping(width, height, carrier, carrier)!)))).toBe(true);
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
  it('selects 2K when padded focus crop or unmasked frame exceeds 1024 px or upscale detail is active, and 1K otherwise', () => {
    const rectMask = (w: number, h: number, x0: number, y0: number, bw: number, bh: number) => {
      const m = new Uint8Array(w * h * 4);
      for (let y = y0; y < y0 + bh; y++) for (let x = x0; x < x0 + bw; x++) m[(y * w + x) * 4 + 3] = 255;
      return m;
    };
    // T1 warehouse bank (840x634 inside 1380x698): padded crop > 1024 -> 2K 3:2 (2528x1696), the closest admitted ratio
    // whose window exceeds 1024 px (4:3 and 5:4 windows stay under 1024 in this 698 px tall frame).
    const t1 = selectGeminiFullFramePlan(1380, 698, rectMask(1380, 698, 500, 32, 840, 634), 'Make the glass look real.', 'auto', 'auto');
    expect(t1?.imageSize).toBe('2K');
    expect(t1?.canvas).toMatchObject({ width: 2528, height: 1696 });
    expect(t1?.focus).not.toBeNull();

    // Small locker badge (110x110 inside 1000x1000): padded crop <= 1024 -> 1K 1:1 (1024x1024).
    const badge = selectGeminiFullFramePlan(1000, 1000, rectMask(1000, 1000, 620, 120, 110, 110), 'Remove the old badge.', 'auto', 'auto');
    expect(badge?.imageSize).toBe('1K');
    expect(badge?.focus).not.toBeNull();

    // Same small crop with upscale detail mode active -> upgrades to 2K (2528x1696).
    const upscale = selectGeminiFullFramePlan(1000, 1000, rectMask(1000, 1000, 200, 300, 480, 320), 'Upscale and sharpen locker louvers to 1000 px.', 'auto', 'auto');
    expect(upscale?.imageSize).toBe('2K');
    expect(upscale?.canvas).toMatchObject({ width: 2528, height: 1696 });

    // Unmasked 1500x1000 (> 1024) -> 2K full frame; unmasked 1000x1000 (<= 1024) -> 1K full frame.
    expect(selectGeminiFullFramePlan(1500, 1000, null, 'Harmonize lighting.', 'auto', 'auto')).toMatchObject({ imageSize: '2K', focus: null });
    expect(selectGeminiFullFramePlan(1000, 1000, null, 'Harmonize lighting.', 'auto', 'auto')).toMatchObject({ imageSize: '1K', focus: null });

    // T2-composite repair IE1 (two finding rects spanning 629x473 in 1376x695): must pick undistorted landscape 3:2 (1264x848),
    // never portrait 3:4 (896x1200) which caused a 1.239x vertical stretch and 7 px side margins.
    const t2Mask = new Uint8Array(1376 * 695 * 4);
    for (const r of [{ x: 625, y: 580, w: 151, h: 66 }, { x: 147, y: 173, w: 76, h: 74 }]) {
      for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) t2Mask[(y * 1376 + x) * 4 + 3] = 255;
    }
    const t2Plan = selectGeminiFullFramePlan(1376, 695, t2Mask, 'LOCAL EDIT: Repair the locker-to-floor join within the approved repair area.', 'auto', 'auto')!;
    expect(t2Plan).not.toBeNull();
    expect(t2Plan.focus).not.toBeNull();
    expect(t2Plan.canvas).toMatchObject({ ratio: '3:2', width: 1264, height: 848 });
    const t2Distortion = Math.max(t2Plan.mapping.scaleX / t2Plan.mapping.scaleY, t2Plan.mapping.scaleY / t2Plan.mapping.scaleX);
    expect(t2Distortion).toBeLessThanOrEqual(1.06);
  });

  it('falls back to full frame when a wide text mask on a studio-white photo leaves too few unmasked exterior anchors inside the focus crop (T3 IE1)', () => {
    const w = 1000, h = 1000;
    const studio = new Uint8Array(w * h * 4).fill(255);
    // Textured mailbox body inside [300..720) x [190..660) + bottom-right branding anchor [680..960) x [860..960).
    for (let y = 190; y < 660; y++) {
      for (let x = 300; x < 720; x++) {
        const seam = (y % 18 === 0 || x % 24 === 0) ? 75 : 185;
        const off = (y * w + x) * 4;
        studio[off] = studio[off + 1] = studio[off + 2] = seam;
      }
    }
    for (let y = 860; y < 960; y++) {
      for (let x = 680; x < 960; x++) {
        const mark = ((x + y) % 6 < 3) ? 60 : 210;
        const off = (y * w + x) * 4;
        studio[off] = studio[off + 1] = studio[off + 2] = mark;
      }
    }
    // Wide text mask covering most of the upper/middle mailbox (same footprint as T3 region_3).
    const wideTextMask = new Uint8Array(w * h * 4);
    for (let y = 214; y < 604; y++) {
      for (let x = 278; x < 726; x++) {
        wideTextMask[(y * w + x) * 4 + 3] = 255;
      }
    }
    const withoutSource = selectGeminiFullFramePlan(w, h, wideTextMask, 'LOCAL EDIT: Remove red promotional text.', 'auto', 'auto');
    expect(withoutSource?.focus).not.toBeNull();
    expect(focusWindowHasEnoughExteriorAnchors(studio, wideTextMask, w, h, withoutSource!.focus!)).toBe(false);

    const withSource = selectGeminiFullFramePlan(w, h, wideTextMask, 'LOCAL EDIT: Remove red promotional text.', 'auto', 'auto', false, studio);
    expect(withSource).toMatchObject({ imageSize: '1K', canvas: { width: 1024, height: 1024 }, focus: null });

    // A tighter single-word mask that leaves ample exterior anchors inside the focus crop still keeps the focus window.
    const smallMask = new Uint8Array(w * h * 4);
    for (let y = 240; y < 310; y++) {
      for (let x = 340; x < 640; x++) {
        smallMask[(y * w + x) * 4 + 3] = 255;
      }
    }
    const tightPlan = selectGeminiFullFramePlan(w, h, smallMask, 'LOCAL EDIT: Remove red promotional text.', 'auto', 'auto', false, studio);
    expect(tightPlan?.focus).not.toBeNull();
    expect(focusWindowHasEnoughExteriorAnchors(studio, smallMask, w, h, tightPlan!.focus!)).toBe(true);
  });

  it('sends zero reference bytes when approvedReference is absent, attaches only when disclosed, and fails closed if undisclosed', async () => {
    const plan = selectGeminiFullFramePlan(width, height, stripMask, base.prompt, 'auto', 'auto')!;
    const edited = new Uint8Array(rgba);
    for (let offset = 0; offset < edited.length; offset += 4) { edited[offset + 3] = 255; if (stripMask[offset + 3]) edited.set([230, 20, 20], offset); }
    const idealReply = jpeg.encode({ width: plan.canvas.width, height: plan.canvas.height, data: prepareGeminiFullFrame(cropGeminiFocusWindow(edited, plan.focus!), plan.mapping) }, 100).data;
    const sent: string[] = [];
    const fetcher = vi.fn<typeof fetch>(async (_url, init) => {
      if (init?.method !== 'POST') return catalog();
      sent.push(String(init.body));
      return output(idealReply);
    });
    const adapter = createGeminiFullFrameImageService({ model, apiKey: 'local-test-key', maxCostMicrosPerCall: cap, fetcher });
    const identity = await adapter.status(signal());
    expect(identity.executionRevision).toBe(GEMINI_IMAGE_FULL_FRAME_FOCUS_AUTO_EXECUTION_REVISION);

    // 1. Default absent approvedReference: strictly source + mask images, zero reference bytes leave.
    await adapter.imageEdit({ ...base, imageService: identity }, signal());
    expect(sent).toHaveLength(1);
    const bodyWithoutRef = JSON.parse(sent[0]!) as { input: Array<{ type: string; text?: string; data?: string }> };
    expect(bodyWithoutRef.input.filter(item => item.type === 'image')).toHaveLength(2);
    expect(bodyWithoutRef.input.some(item => item.text?.includes('selected-reference'))).toBe(false);

    // 2. Undisclosed approvedReference: fails closed BEFORE fetch, zero outbound calls.
    const refBytes = Uint8Array.from([12, 34, 56, 255, 78, 90, 12, 255, 34, 56, 78, 255, 90, 12, 34, 255]);
    const refAsset: GeneralImageAsset = { ...encodeGeneralImagePixels(2, 2, refBytes)!, id: 'ref-swatch', name: 'Swatch', role: 'reference' };
    sent.length = 0;
    await expect(adapter.imageEdit({
      ...base,
      patchKind: 'remove',
      imageService: identity,
      approvedReference: { asset: refAsset, purpose: 'Match brushed steel swatch.', disclosed: false as unknown as true },
    }, signal())).rejects.toMatchObject({ kind: 'input', dispatch: 'notSent' });
    expect(sent).toHaveLength(0);

    // 3. Disclosed approvedReference with role 'reference': attached as read-only reference PNG.
    await adapter.imageEdit({
      ...base,
      patchKind: 'remove',
      imageService: identity,
      approvedReference: { asset: refAsset, purpose: 'Match brushed steel swatch.', disclosed: true },
    }, signal());
    expect(sent).toHaveLength(1);
    const bodyWithRef = JSON.parse(sent[0]!) as { input: Array<{ type: string; text?: string; data?: string }> };
    expect(bodyWithRef.input.filter(item => item.type === 'image')).toHaveLength(3);
    expect(bodyWithRef.input[0]?.text).toMatch(/^Edit Image 1 in place to return the/u);
    expect(bodyWithRef.input[5]?.text).toMatch(/^Image 3: .*read-only selected-reference evidence/u);
    const sentRef = await decodePngPixels(Buffer.from(bodyWithRef.input.filter(item => item.type === 'image')[2]!.data!, 'base64'));
    expect(Array.from(sentRef.data)).toEqual(Array.from(refBytes));

    // 4. Multiple disclosed approvedReferences + matching digests attach every reference PNG; tampered digest fails closed before fetch.
    const refBytes2 = Uint8Array.from([200, 180, 160, 255, 140, 120, 100, 255, 80, 60, 40, 255, 20, 10, 0, 255]);
    const refAsset2: GeneralImageAsset = { ...encodeGeneralImagePixels(2, 2, refBytes2)!, id: 'ref-interior', name: 'Interior', role: 'reference' };
    sent.length = 0;
    await expect(adapter.imageEdit({
      ...base,
      patchKind: 'remove',
      imageService: identity,
      approvedReferences: [
        { asset: refAsset, purpose: 'Match brushed steel swatch.', disclosed: true },
        { asset: refAsset2, purpose: 'Match locker interior lighting.', disclosed: true },
      ],
      approvedReferenceDigests: ['0'.repeat(64), '1'.repeat(64)],
    }, signal())).rejects.toMatchObject({ kind: 'input', dispatch: 'notSent' });
    expect(sent).toHaveLength(0);

    await adapter.imageEdit({
      ...base,
      patchKind: 'remove',
      imageService: identity,
      approvedReferences: [
        { asset: refAsset, purpose: 'Match brushed steel swatch.', disclosed: true },
        { asset: refAsset2, purpose: 'Match locker interior lighting.', disclosed: true },
      ],
    }, signal());
    expect(sent).toHaveLength(1);
    const bodyWithTwoRefs = JSON.parse(sent[0]!) as { input: Array<{ type: string; text?: string; data?: string }> };
    expect(bodyWithTwoRefs.input.filter(item => item.type === 'image')).toHaveLength(4);
    expect(bodyWithTwoRefs.input[7]?.text).toMatch(/^Image 4: .*read-only selected-reference evidence/u);
    const sentRef2 = await decodePngPixels(Buffer.from(bodyWithTwoRefs.input.filter(item => item.type === 'image')[3]!.data!, 'base64'));
    expect(Array.from(sentRef2.data)).toEqual(Array.from(refBytes2));
  }, 20000);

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

  it('uses an adaptive Goldilocks window for surgical-repair while keeping non-surgical regional crops byte-identical', async () => {
    const w = 1000, h = 1000;
    const textured = new Uint8Array(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const off = (y * w + x) * 4;
      const v = ((x % 8 < 4) !== (y % 8 < 4)) ? 180 : 120;
      textured.set([v, v, v, 255], off);
    }
    // Small 40x12 surgical defect in the centre of a 1000x1000 photo.
    const smallDefectMask = new Uint8Array(w * h * 4);
    for (let y = 494; y < 506; y++) for (let x = 480; x < 520; x++) {
      smallDefectMask[(y * w + x) * 4 + 3] = 255;
    }

    // Non-surgical regional patches ('remove' / 'clean-plate') keep the historical 512x512 (~2x) window unchanged.
    const removePlan = selectGeminiFullFramePlan(w, h, smallDefectMask, 'Remove the mark.', '1K', 'auto', false, textured, true, 'remove')!;
    const cleanPlatePlan = selectGeminiFullFramePlan(w, h, smallDefectMask, 'Clean plate.', '1K', 'auto', false, textured, true, 'clean-plate')!;
    expect(removePlan.focus).toMatchObject({ width: 512, height: 512 });
    expect(cleanPlatePlan.focus).toMatchObject({ width: 512, height: 512 });

    // Surgical regional mode starts tight at max(256, 3 * max(40, 12)) = 256x256 (4.0x upscale cap) when textured anchors >= 256.
    const surgicalTextured = selectGeminiFullFramePlan(w, h, smallDefectMask, 'Repair.', '1K', 'auto', false, textured, true, 'surgical-repair')!;
    expect(surgicalTextured.focus).toMatchObject({ width: 256, height: 256 });
    expect(Math.max(surgicalTextured.mapping.scaleX, surgicalTextured.mapping.scaleY)).toBeLessThanOrEqual(GEMINI_SURGICAL_FOCUS_LIMITS.defaultTargetScaleCap);
    const texStats = measureGeminiFocusWindowAnchors(textured, smallDefectMask, w, h, surgicalTextured.focus!);
    expect(texStats.exteriorAnchorCount).toBeGreaterThanOrEqual(GEMINI_SURGICAL_FOCUS_LIMITS.minExteriorAnchors);
    expect(texStats.focusExteriorShare).toBeGreaterThanOrEqual(GEMINI_SURGICAL_FOCUS_LIMITS.minExteriorAnchorShare);

    // Sparse studio-white surround: zero texture inside 256x256 and 320x320, texture begins 180 px from centre -> expands dynamically until >= 256 anchors.
    const sparse = new Uint8Array(w * h * 4).fill(255);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      if (Math.abs(x - 500) >= 180 || Math.abs(y - 500) >= 180) {
        const v = ((x % 6 < 3) !== (y % 6 < 3)) ? 190 : 120;
        sparse.set([v, v, v, 255], (y * w + x) * 4);
      }
    }
    // On a square 1024x1024 carrier, the adaptive ladder steps from 256 -> 384 (first size reaching >= 256 anchors).
    const sparseSquare = planGeminiFocusWindow(smallDefectMask, w, h, 1024, 1024, { width: 1024, height: 1024 }, true, {
      surgical: true,
      targetScaleCap: 4,
      source: sparse,
    })!;
    expect(sparseSquare).not.toBeNull();
    expect(sparseSquare.width).toBeGreaterThan(256);
    expect(sparseSquare.width).toBeLessThanOrEqual(512);
    expect(sparseSquare.height).toBe(sparseSquare.width);

    const surgicalSparse = selectGeminiFullFramePlan(w, h, smallDefectMask, 'Repair.', '1K', 'auto', false, sparse, true, 'surgical-repair')!;
    expect(surgicalSparse.focus).not.toBeNull();
    expect(Math.max(surgicalSparse.focus!.width, surgicalSparse.focus!.height)).toBeGreaterThan(256);
    expect(Math.max(surgicalSparse.focus!.width, surgicalSparse.focus!.height)).toBeLessThanOrEqual(512);
    expect(Math.max(surgicalSparse.mapping.scaleX, surgicalSparse.mapping.scaleY)).toBeLessThanOrEqual(4);
    const sparseStats = measureGeminiFocusWindowAnchors(sparse, smallDefectMask, w, h, surgicalSparse.focus!);
    expect(sparseStats.exteriorAnchorCount).toBeGreaterThanOrEqual(GEMINI_SURGICAL_FOCUS_LIMITS.minExteriorAnchors);
    expect(sparseStats.focusExteriorShare).toBeGreaterThanOrEqual(GEMINI_SURGICAL_FOCUS_LIMITS.minExteriorAnchorShare);

    // Invalid targetScaleCap fails closed.
    for (const badCap of [0, -2, 9, Number.NaN]) {
      expect(planGeminiFocusWindow(smallDefectMask, w, h, 1024, 1024, { width: 1024, height: 1024 }, true, { targetScaleCap: badCap })).toBeNull();
    }

    // End-to-end wire-body check: cropOnly surgical-repair translates raw kebab slugs to plain English and keeps hardware-restore non-contradictory.
    const { paidPatchPrompt } = await import('./paidPatchPrompt');
    const hwPrompt = paidPatchPrompt('', { kind: 'surgical-repair', defectKind: 'erased-or-duplicated-hardware', width: 74, height: 32 });
    const carrierRgba = prepareGeminiFullFrame(cropGeminiFocusWindow(textured, surgicalTextured.focus!), surgicalTextured.mapping);
    const replyBytes = jpeg.encode({ width: surgicalTextured.canvas.width, height: surgicalTextured.canvas.height, data: carrierRgba }, 100).data;
    const sent: string[] = [];
    const fetcher = vi.fn<typeof fetch>(async (_url, init) => {
      if (init?.method !== 'POST') return catalog();
      sent.push(String(init.body));
      return output(replyBytes);
    });
    const adapter = createGeminiFullFrameImageService({ model, apiKey: 'local-test-key', maxCostMicrosPerCall: cap, fetcher });
    const imageService = await adapter.status(signal());
    const result = await adapter.imageEdit({
      ...base,
      prompt: hwPrompt,
      source: { ...encodeGeneralImagePixels(w, h, textured)!, id: 'source', name: 'source', role: 'source' },
      mask: { ...encodeGeneralImagePixels(w, h, smallDefectMask)!, id: 'mask', name: 'mask', role: 'mask' },
      imageService,
      cropOnly: true,
      quality: 'low',
      patchKind: 'surgical-repair',
      maxCostMicros: 250_000,
    }, signal());
    expect(result.measurements).toMatchObject({ cropWidth: 256, cropHeight: 256, outsideFeatherMaxDelta: 0 });
    expect(sent).toHaveLength(1);
    const outboundText = (JSON.parse(sent[0]!) as { input: Array<{ type: string; text?: string }> }).input.at(-1)!.text!;
    expect(outboundText).not.toContain('erased-or-duplicated-hardware');
    expect(outboundText).not.toContain('Duplicate no adjacent numbers or stamps.');
    expect(outboundText).toContain('damaged hardware, fasteners, or printing to match intact neighbouring units');
    console.info('Gemini surgical Goldilocks focus window', {
      reached: 5,
      triggered: 2,
      adversarialRejected: 4,
      texturedCrop: `${surgicalTextured.focus!.width}x${surgicalTextured.focus!.height}`,
      sparseCrop: `${surgicalSparse.focus!.width}x${surgicalSparse.focus!.height}`,
    });
  });
});

describe('Gemini regional removal at the photo frame', () => {
  const sentBrief = async (y0: number) => {
    const mask = new Uint8Array(rgba.length);
    for (let y = y0; y < y0 + 110; y++) for (let x = 245; x < 355; x++) mask[(y * width + x) * 4 + 3] = 255;
    const sent: string[] = [];
    const fetcher = vi.fn<typeof fetch>(async (_url, init) => {
      if (init?.method !== 'POST') return catalog();
      sent.push(String(init.body));
      return output(Buffer.from(jpeg.encode({ width: 1024, height: 1024, data: new Uint8Array(1024 * 1024 * 4).fill(128) }, 90).data));
    });
    const adapter = createGeminiFullFrameImageService({ model, apiKey: 'local-test-key', maxCostMicrosPerCall: cap, fetcher });
    const imageService = await adapter.status(signal());
    await adapter.imageEdit({ ...base, prompt: 'the surface under the cable', patchKind: 'remove', mask: asset('mask', mask),
      imageService, cropOnly: true, quality: 'low', maxCostMicros: 250_000 }, signal()).catch(() => null);
    expect(sent).toHaveLength(1);
    const body = JSON.parse(sent[0]!) as { input: Array<{ type: string; text?: string }> };
    return body.input.filter(part => part.type === 'text').map(part => part.text!).join('\n');
  };
  it('names the frame side a zone runs into, and only then', async () => {
    expect(await sentBrief(0)).toContain('Fill the space with the surface under the cable already visible around it,');
    expect(await sentBrief(0)).toMatch(/exactly as they are\. Leave anything cut off by the top edge as it is\.$/mu);
    expect(await sentBrief(245)).not.toContain('cut off by');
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
});

describe('geminiImageService.registration', () => {
  const model = 'gemini-nano-banana-2.1';
  const signal = () => new AbortController().signal;
  const catalog = () => new Response(JSON.stringify({ models: [{ name: `models/${model}` }] }), { status: 200 });
  const output = (data: Buffer) => new Response(JSON.stringify({
    status: 'completed',
    model,
    steps: [{ type: 'model_output', content: [{ type: 'image', mime_type: 'image/jpeg', data: data.toString('base64') }] }],
  }), { status: 200 });

  function makeAsset(role: 'source' | 'mask', width: number, height: number, bytes: Uint8Array): GeneralImageAsset {
    return { ...encodeGeneralImagePixels(width, height, bytes)!, id: role, name: role, role };
  }

  /** Transforms a target-sized image onto the carrier with a global (dx, dy, scale, angleDeg) model misalignment and encodes as JPEG. */
  function encodeTransformedCarrierJpeg(
    editedTarget: Uint8Array,
    targetWidth: number,
    targetHeight: number,
    mapping: GeminiFrameMapping,
    dx: number,
    dy: number,
    scale: number,
    angleDeg = 0,
    quality = 85,
  ): Buffer {
    const baseCarrier = prepareGeminiFullFrame(editedTarget, mapping);
    const cw = mapping.carrierWidth, ch = mapping.carrierHeight;
    if (dx === 0 && dy === 0 && scale === 1 && angleDeg === 0) {
      return jpeg.encode({ width: cw, height: ch, data: baseCarrier }, quality).data;
    }
    const out = new Uint8Array(cw * ch * 4);
    const cx = (targetWidth - 1) / 2, cy = (targetHeight - 1) / 2;
    const rad = (angleDeg * Math.PI) / 180;
    const cos = Math.cos(rad), sin = Math.sin(rad);
    for (let ky = 0; ky < ch; ky++) {
      const my = (ky + 0.5) / mapping.scaleY - 0.5;
      for (let kx = 0; kx < cw; kx++) {
        const mx = (kx + 0.5) / mapping.scaleX - 0.5;
        const ux = (mx - cx - dx) / scale;
        const uy = (my - cy - dy) / scale;
        const tx = cx + ux * cos + uy * sin;
        const ty = cy - ux * sin + uy * cos;
        const skx = Math.max(0, Math.min(cw - 1, (tx + 0.5) * mapping.scaleX - 0.5));
        const sky = Math.max(0, Math.min(ch - 1, (ty + 0.5) * mapping.scaleY - 0.5));
        const x0 = Math.floor(skx), x1 = Math.min(cw - 1, x0 + 1), fx = skx - x0;
        const y0 = Math.floor(sky), y1 = Math.min(ch - 1, y0 + 1), fy = sky - y0;
        const a = (y0 * cw + x0) * 4, b = (y0 * cw + x1) * 4, c = (y1 * cw + x0) * 4, d = (y1 * cw + x1) * 4;
        const dst = (ky * cw + kx) * 4;
        for (let channel = 0; channel < 3; channel++) {
          out[dst + channel] = Math.round(
            (1 - fx) * (1 - fy) * baseCarrier[a + channel]!
            + fx * (1 - fy) * baseCarrier[b + channel]!
            + (1 - fx) * fy * baseCarrier[c + channel]!
            + fx * fy * baseCarrier[d + channel]!,
          );
        }
        out[dst + 3] = 255;
      }
    }
    return jpeg.encode({ width: cw, height: ch, data: out }, quality).data;
  }

  async function runEdit(width: number, height: number, source: Uint8Array, mask: Uint8Array, prompt: string, replyBytes: Buffer) {
    const fetcher = vi.fn<typeof fetch>(async (_url, init) => (init?.method === 'POST' ? output(replyBytes) : catalog()));
    const adapter = createGeminiFullFrameImageService({ model, apiKey: 'local-test-key', maxCostMicrosPerCall: cap, fetcher });
    const identity = await adapter.status(signal());
    const request: GeneralImageServiceRequest = {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId: 'registration-test',
      intentEpoch: 0,
      prompt,
      source: makeAsset('source', width, height, source),
      mask: makeAsset('mask', width, height, mask),
      maxCostMicros: cap,
      imageService: identity,
    };
    const result = await adapter.imageEdit(request, signal());
    return { result, pixels: decodeGeneralImagePixels(result.pixels)! };
  }

  function assertZeroOutsideChanges(source: Uint8Array, outputPixels: Uint8Array, mask: Uint8Array): void {
    let outsideChanged = 0;
    for (let i = 0; i < source.length; i += 4) {
      if (mask[i + 3]! > 0) continue;
      if (
        outputPixels[i] !== source[i]
        || outputPixels[i + 1] !== source[i + 1]
        || outputPixels[i + 2] !== source[i + 2]
        || outputPixels[i + 3] !== source[i + 3]
      ) {
        outsideChanged += 1;
      }
    }
    expect(outsideChanged).toBe(0);
  }

  describe('Gemini carrier global registration and resampled alignment reference', () => {
    it('accepts a 1000x1000 -> 1024x1024 -> 1000x1000 high-contrast studio recolor without false double-bilinear rejection', async () => {
      const w = 1000, h = 1000;
      const source = new Uint8Array(w * h * 4);
      const mask = new Uint8Array(w * h * 4);
      const edited = new Uint8Array(w * h * 4);
      const inLocker = (x: number, y: number) => x >= 260 && x < 740 && y >= 20 && y < 970;
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const off = (y * w + x) * 4;
          if (inLocker(x, y)) {
            source.set([188, 174, 152, 255], off);
            mask.set([255, 255, 255, 255], off);
            edited.set([24, 48, 108, 255], off);
          } else if (x >= 740 && x < 742 && y >= 20 && y < 970) {
            // 2-px anti-aliased right-upright silhouette edge at d=1..2 that recolor bleeds onto.
            source.set([205, 194, 178, 255], off);
            edited.set([95, 115, 155, 255], off);
          } else if (x >= 750 && x < 960 && y >= 890 && y < 970) {
            // Crisp 1-px black-on-white corner logo strokes (high double-bilinear attenuation on 1000->1024->1000).
            const stroke = (x % 5 === 0) || (y % 6 === 0 && x % 10 < 7);
            const v = stroke ? 10 : 255;
            source.set([v, v, v, 255], off);
            edited.set([v, v, v, 255], off);
          } else {
            source.set([255, 255, 255, 255], off);
            edited.set([255, 255, 255, 255], off);
          }
        }
      }

      const plan = selectGeminiFullFramePlan(w, h, mask, 'TONE EDIT: Make this locker dark blue.', 'auto', 'auto')!;
      expect(plan.focus).toBeNull();
      expect(plan.canvas).toMatchObject({ width: 1024, height: 1024 });

      const replyBytes = encodeTransformedCarrierJpeg(edited, w, h, plan.mapping, 0, 0, 1.0, 0, 75);
      const { result, pixels } = await runEdit(w, h, source, mask, 'TONE EDIT: Make this locker dark blue.', replyBytes);
      assertZeroOutsideChanges(source, pixels, mask);
      expect(parseGeneralImageServiceResult(JSON.parse(JSON.stringify(result)))).toEqual(result);
    }, 30000);

    it('registers a shifted and slightly scaled focus-window reply, records measurements, and keeps 0 outside changes', async () => {
      const w = 600, h = 400;
      const source = new Uint8Array(w * h * 4);
      const mask = new Uint8Array(w * h * 4);
      const edited = new Uint8Array(w * h * 4);
      const inPane = (x: number, y: number) => x >= 270 && x < 316 && y >= 155 && y < 235;
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const off = (y * w + x) * 4;
          if (inPane(x, y)) {
            source.set([65, 70, 78, 255], off);
            mask.set([255, 255, 255, 255], off);
            edited.set([35, 95, 165, 255], off);
          } else {
            const r = ((x % 19 < 5) ? 185 : 55) + ((y % 11 < 3) ? 40 : 0);
            const g = ((y % 17 < 4) ? 175 : 65) + ((x * 2 + y * 3) % 23 < 5 ? 35 : 0);
            const b = Math.min(255, Math.round((r + g) / 2));
            source.set([Math.min(255, r), Math.min(255, g), b, 255], off);
            edited.set([Math.min(255, r), Math.min(255, g), b, 255], off);
          }
        }
      }

      const plan = selectGeminiFullFramePlan(w, h, mask, 'LOCAL EDIT: Make the glass interior look real.', 'auto', 'auto')!;
      expect(plan.focus).not.toBeNull();
      const targetEdited = cropGeminiFocusWindow(edited, plan.focus!);
      const replyBytes = encodeTransformedCarrierJpeg(targetEdited, plan.focus!.width, plan.focus!.height, plan.mapping, 3.5, -2.5, 1.02, 0, 85);

      const { result, pixels } = await runEdit(w, h, source, mask, 'LOCAL EDIT: Make the glass interior look real.', replyBytes);
      assertZeroOutsideChanges(source, pixels, mask);
      expect(Math.abs(result.measurements.registrationShiftX! - 3.5)).toBeLessThanOrEqual(0.5);
      expect(Math.abs(result.measurements.registrationShiftY! - (-2.5))).toBeLessThanOrEqual(0.5);
      expect(Math.abs(result.measurements.registrationScale! - 1.02)).toBeLessThanOrEqual(0.008);
      expect(Object.keys(result.measurements).length).toBeLessThanOrEqual(32);
      expect(parseGeneralImageServiceResult(JSON.parse(JSON.stringify(result)))).toEqual(result);
    }, 30000);

    it('still rejects rotated (4 deg) and oversized-scale (8%) replies instead of warping them to fit', async () => {
      const w = 600, h = 400;
      const source = new Uint8Array(w * h * 4);
      const mask = new Uint8Array(w * h * 4);
      const edited = new Uint8Array(w * h * 4);
      const inPane = (x: number, y: number) => x >= 270 && x < 316 && y >= 155 && y < 235;
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const off = (y * w + x) * 4;
          if (inPane(x, y)) {
            source.set([65, 70, 78, 255], off);
            mask.set([255, 255, 255, 255], off);
            edited.set([35, 95, 165, 255], off);
          } else {
            const r = ((x % 19 < 5) ? 185 : 55) + ((y % 11 < 3) ? 40 : 0);
            const g = ((y % 17 < 4) ? 175 : 65) + ((x * 2 + y * 3) % 23 < 5 ? 35 : 0);
            const b = Math.min(255, Math.round((r + g) / 2));
            source.set([Math.min(255, r), Math.min(255, g), b, 255], off);
            edited.set([Math.min(255, r), Math.min(255, g), b, 255], off);
          }
        }
      }

      const plan = selectGeminiFullFramePlan(w, h, mask, 'LOCAL EDIT: Make the glass interior look real.', 'auto', 'auto')!;
      const targetEdited = cropGeminiFocusWindow(edited, plan.focus!);

      const rotatedReply = encodeTransformedCarrierJpeg(targetEdited, plan.focus!.width, plan.focus!.height, plan.mapping, 0, 0, 1.0, 4, 85);
      await expect(runEdit(w, h, source, mask, 'LOCAL EDIT: Make the glass interior look real.', rotatedReply)).rejects.toMatchObject({
        reason: 'misaligned-candidate',
        message: expect.stringMatching(/^The result did not line up with your photo\. \[check [a-z-]+: [a-zA-Z]+=-?[\d.]+(, [a-zA-Z]+=-?[\d.]+)*\]$/),
      });

      const zoomedReply = encodeTransformedCarrierJpeg(targetEdited, plan.focus!.width, plan.focus!.height, plan.mapping, 0, 0, 1.08, 0, 85);
      await expect(runEdit(w, h, source, mask, 'LOCAL EDIT: Make the glass interior look real.', zoomedReply)).rejects.toMatchObject({
        reason: 'misaligned-candidate',
        message: expect.stringMatching(/^The result did not line up with your photo\. \[check [a-z-]+: [a-zA-Z]+=-?[\d.]+(, [a-zA-Z]+=-?[\d.]+)*\]$/),
      });
    }, 30000);

    it('registers a one-sided corner-crop sub-pixel translation cleanly even when an adjacent unmasked tagline is erased', async () => {
      const w = 320, h = 320;
      const source = new Uint8Array(w * h * 4);
      const mask = new Uint8Array(w * h * 4);
      const edited = new Uint8Array(w * h * 4);
      const inBadge = (x: number, y: number) => x >= 250 && x < 318 && y >= 294 && y < 312;
      const inTagline = (x: number, y: number) => x >= 256 && x < 310 && y >= 314 && y < 317;
      const inProduct = (x: number, y: number) => x >= 60 && x < 240 && y >= 40 && y < 292;
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const off = (y * w + x) * 4;
          if (inBadge(x, y)) {
            source.set([20, 40, 90, 255], off);
            mask.set([255, 255, 255, 255], off);
            edited.set([255, 255, 255, 255], off);
          } else if (inTagline(x, y)) {
            const v = (x % 3 === 0) ? 25 : 245;
            source.set([v, v, v, 255], off);
            edited.set([255, 255, 255, 255], off);
          } else if (inProduct(x, y)) {
            const r = ((x % 13 < 4) ? 165 : 85) + ((y % 11 < 3) ? 35 : 0);
            const g = ((y % 9 < 3) ? 130 : 70) + ((x + y) % 15 < 4 ? 30 : 0);
            source.set([Math.min(255, r), Math.min(255, g), 55, 255], off);
            edited.set([Math.min(255, r), Math.min(255, g), 55, 255], off);
          } else {
            source.set([255, 255, 255, 255], off);
            edited.set([255, 255, 255, 255], off);
          }
        }
      }

      const plan = selectGeminiFullFramePlan(w, h, mask, 'LOCAL EDIT: Erase the corner badge.', 'auto', 'auto')!;
      expect(plan.focus).not.toBeNull();
      const targetEdited = cropGeminiFocusWindow(edited, plan.focus!);
      const replyBytes = encodeTransformedCarrierJpeg(targetEdited, plan.focus!.width, plan.focus!.height, plan.mapping, 2.5, -1.5, 1.0, 0, 85);

      const { result, pixels } = await runEdit(w, h, source, mask, 'LOCAL EDIT: Erase the corner badge.', replyBytes);
      assertZeroOutsideChanges(source, pixels, mask);
      expect(Math.abs(result.measurements.registrationShiftX! - 2.5)).toBeLessThanOrEqual(0.35);
      expect(Math.abs(result.measurements.registrationShiftY! - (-1.5))).toBeLessThanOrEqual(0.35);
      expect(result.measurements.registrationScale).toBe(1);
      expect(parseGeneralImageServiceResult(JSON.parse(JSON.stringify(result)))).toEqual(result);
    }, 30000);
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
  it('admits taskRegions only on the full-frame factory', () => {
    expect(() => createGeminiImageService({ model, apiKey: 'k', maxCostMicrosPerCall: cap, taskRegions: regionsOf() })).toThrow('task regions are not admitted');
    expect(() => createExperimentalGeminiFullFrameImageService({ model, apiKey: 'k', maxCostMicrosPerCall: cap, taskRegions: regionsOf() })).not.toThrow();
  });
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
  it('keeps the provenance and the gate verdict and strong tier when a real full key set exceeds the cap', () => {
    // A focus-window call with drift, detail, selective, region and gate keys: 30 keys come before the gate's.
    const leading = ['sourceWidth', 'sourceHeight', 'carrierWidth', 'carrierHeight', 'carrierSourceX', 'carrierSourceY', 'carrierSourceAreaFraction', 'providerOutputWidth', 'providerOutputHeight', 'transportResampled', 'frameMappingVersion', 'sourceToCarrierScaleX', 'sourceToCarrierScaleY', 'focusWindowVersion', 'focusWindowWidth', 'focusWindowHeight', 'driftDeltaEOutsideBefore', 'driftDeltaEOutsideAfter', 'driftCalibrationPixels', 'driftSkipCode', 'detailRestorationVersion', 'detailSourceFraction', 'detailCandidateFraction', 'detailGuardVersion', 'detailGuardRestoredFraction', 'selectivePasteVersion', 'selectiveSupportFraction', 'selectiveProtectedFraction', 'taskRegionsOracle', 'promptTargetBoxes'];
    const gate = ['collateralFlagged', 'collateral_d_meanshift_max', 'collateral_a_task_comparea', 'collateral_c_halo_dL_max', 'collateral_b_tile_max', 'collateral_b_face_mean_max', 'collateral_p_prot_dC', 'collateral_p_metal_absdL', 'collateral_w_pale_area', 'collateral_f_far_p75', 'collateral_h_resid'];
    const full = Object.fromEntries([...leading, ...gate].map((key, index) => [key, index]));
    const capped = capGeminiMeasurements(full);
    const keys = Object.keys(capped);
    expect(keys).toHaveLength(32);
    expect(keys).toEqual(expect.arrayContaining(['taskRegionsOracle', 'collateralFlagged', 'collateral_d_meanshift_max', 'collateral_a_task_comparea', 'collateral_c_halo_dL_max']));
    expect(keys.filter(key => key.startsWith('collateral_')).sort()).toEqual(['collateral_a_task_comparea', 'collateral_c_halo_dL_max', 'collateral_d_meanshift_max']);
    // Original order and values are kept; the reserved keys displace the latest unreserved ones.
    expect(keys).toEqual(Object.keys(full).filter(key => keys.includes(key)));
    for (const key of keys) expect(capped[key]).toBe(full[key]);
    expect(keys).toEqual(expect.arrayContaining(leading.slice(0, 26)));
    // Within the cap nothing changes.
    const small = Object.fromEntries(leading.slice(0, 20).map((key, index) => [key, index]));
    expect(capGeminiMeasurements(small)).toEqual(small);
    expect(Object.keys(capGeminiMeasurements(small))).toEqual(Object.keys(small));
  });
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

describe('prompt target boxes', () => {
  it('accepts the three cited forms', () => {
    expect(parsePromptTargetBoxes('Remove the fringe at x=1152-1280, y=40-90 only.', 1300, 1300)).toEqual([{ x: 1152, y: 40, width: 129, height: 51 }]);
    expect(parsePromptTargetBoxes('Fix x 10-20, y 30-35 and x≈40–60, y≈5–9.', 100, 100)).toEqual([{ x: 10, y: 30, width: 11, height: 6 }, { x: 40, y: 5, width: 21, height: 5 }]);
    expect(parsePromptTargetBoxes('Repaint the patch (12, 30, 20, 10).', 100, 100)).toEqual([{ x: 12, y: 30, width: 20, height: 10 }]);
    expect(parsePromptTargetBoxes('Edge to edge x=0-100, y=0-30.', 100, 100)).toEqual([{ x: 0, y: 0, width: 100, height: 31 }]);
  });
  it('rejects the whole set when a box leaves the frame, the union exceeds 40%, or there are more than six', () => {
    expect(parsePromptTargetBoxes('x=10-20, y=10-20 and x=90-140, y=0-10', 100, 100)).toEqual([]);
    expect(parsePromptTargetBoxes('(95, 0, 10, 10)', 100, 100)).toEqual([]);
    expect(parsePromptTargetBoxes('x=0-70, y=0-60', 100, 100)).toEqual([]);
    expect(parsePromptTargetBoxes('x=0-60, y=0-60', 100, 100)).toHaveLength(1);
    expect(parsePromptTargetBoxes(Array.from({ length: 7 }, (_, i) => `x=${i}-${i + 1}, y=0-1`).join('; '), 100, 100)).toEqual([]);
    expect(parsePromptTargetBoxes('Make the box 12-20, y wider; no coordinates here.', 100, 100)).toEqual([]);
    expect(parsePromptTargetBoxes(undefined, 100, 100)).toEqual([]);
  });
});

describe('mask composition goldens', () => {
  const W = 200, H = 150, N = W * H;
  function scene(seed: number): Uint8Array {
    const out = new Uint8Array(N * 4); let s = seed;
    const r = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; };
    for (let i = 0; i < N; i++) { const x = i % W, y = (i - x) / W; out.set([(40 + x + Math.floor(r() * 30)) & 255, (60 + y + Math.floor(r() * 30)) & 255, 100 + Math.floor(r() * 60), x === 7 ? 0 : y % 23 === 0 ? 170 : 255], i * 4); }
    return out;
  }
  const source = scene(1);
  const edited = (() => { const o = scene(2); for (let i = 0; i < N; i++) { o[i * 4] = (o[i * 4]! + 90) & 255; o[i * 4 + 3] = 255; } return o; })();
  const rect = (x0: number, y0: number, x1: number, y1: number, rgbaMask = true) => { const m = new Uint8Array(rgbaMask ? N * 4 : N); for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { if (rgbaMask) m[(y * W + x) * 4 + 3] = 255; else m[y * W + x] = 1; } return m; };
  const mask = rect(10, 10, 190, 140);
  // Masked composition checks exterior-band registration against source; keep source outside the mask for aligned goldens.
  const alignedEdited = (() => {
    const o = new Uint8Array(source);
    for (let i = 0; i < N; i++) {
      if (mask[i * 4 + 3]! > 0) o.set(edited.subarray(i * 4, i * 4 + 4), i * 4);
    }
    return o;
  })();
  const regions = (recolor: boolean): GeminiTaskRegions => ({ width: W, height: H, products: [rect(30, 30, 90, 100, false)], people: [rect(120, 20, 170, 120, false)], props: [rect(95, 105, 130, 135, false)], recolor, oracle: true });
  type Composition = Parameters<typeof composeGeminiCarrierResult>[0];
  const compose = (c: Partial<Composition>) => {
    const m = c.mask === undefined ? mask : c.mask;
    const frame = m ? alignedEdited : edited;
    const r = composeGeminiCarrierResult({ frame: new Uint8Array(frame), source, mask: m, width: W, height: H, target: { source: new Uint8Array(source), mask: m ? new Uint8Array(m) : null, width: W, height: H }, focus: null, fullFrame: true, gateMode: 'off', targetRects: null, ...c });
    if (m) {
      for (let i = 0; i < N; i++) {
        if (m[i * 4 + 3] !== 0) continue;
        const o = i * 4;
        if (r.pixels[o] !== source[o] || r.pixels[o + 1] !== source[o + 1] || r.pixels[o + 2] !== source[o + 2] || r.pixels[o + 3] !== source[o + 3]) {
          throw new Error(`Exterior pixel changed at index ${i}`);
        }
      }
    }
    return `${createHash('sha256').update(r.pixels).digest('hex').slice(0, 16)} ${createHash('sha256').update(JSON.stringify(r.measurements) + r.facts).digest('hex').slice(0, 16)}`;
  };
  const cases: Record<string, Partial<Composition>> = {
    maskPlain: {},
    maskNoMask: { mask: null },
    maskRegions: { taskRegions: regions(false) },
    maskGate: { gateMode: 'report', targetRects: [{ x: 40, y: 40, width: 30, height: 30 }] },
    maskGateRegions: { gateMode: 'report', taskRegions: regions(false) },
    maskGatePrompt: { gateMode: 'report', prompt: 'fix x=40-70, y=40-70' },
  };
  it('rejects a masked candidate whose exterior band does not line up with the source', () => {
    expect(() => composeGeminiCarrierResult({
      frame: new Uint8Array(edited),
      source,
      mask,
      width: W,
      height: H,
      target: { source: new Uint8Array(source), mask: new Uint8Array(mask), width: W, height: H },
      focus: null,
      fullFrame: true,
      gateMode: 'off',
      targetRects: null,
    })).toThrow('The result did not line up with your photo.');
  });
  it('keeps structural pixel goldens and records restoration revision 3 and detail guard revision 2', () => {
    // The masked hashes include the shared linear-light inward blend.
    // Per-channel RGB structural protection in guardLocalDetail prevents re-injecting source noise over the masked R-channel edit;
    // exterior pixels stay bit-for-bit identical to source and unmasked pixels keep b1fa0790bca091c9.
    const golden: Record<string, string> = {
      maskPlain: 'e0198ee7644c9f94 163cb1d15e19fbd9',
      maskNoMask: 'b1fa0790bca091c9 9a15b7a2c202799e',
      maskRegions: 'e0198ee7644c9f94 03022e9bd5f2bc57',
      maskGate: 'e0198ee7644c9f94 0aac3583385b2052',
      maskGateRegions: 'e0198ee7644c9f94 4851fafc11147566',
      maskGatePrompt: 'e0198ee7644c9f94 6a1a03a23cb5d986',
    };
    expect(Object.fromEntries(Object.entries(cases).map(([name, c]) => [name, compose(c)]))).toEqual(golden);
  });
});

it('uses tone preservation after Gemini frame mapping rather than publishing displaced edges', () => {
  const width = 128, height = 128, source = new Uint8Array(width * height * 4), frame = new Uint8Array(source.length);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const s = x < 64 ? 70 : 170, c = x < 75 ? 90 : 190, at = (y * width + x) * 4;
    source.set([s, s, s, 255], at); frame.set([c, c, c, 255], at);
  }
  const result = composeGeminiCarrierResult({ frame, source, mask: null, width, height, target: { source, mask: null, width, height }, focus: null, fullFrame: true, gateMode: 'off', targetRects: null, prompt: 'TONE EDIT: Add morning light. Keep geometry fixed.' });
  const at = (64 * width + 64) * 4, displaced = (64 * width + 75) * 4;
  expect(result.pixels[at]! - result.pixels[at - 4]!).toBeGreaterThan(50);
  expect(Math.abs(result.pixels[displaced]! - result.pixels[displaced - 4]!)).toBeLessThan(5);
});
});
