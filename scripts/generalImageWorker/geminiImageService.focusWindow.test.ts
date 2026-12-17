import { describe, expect, it, vi } from 'vitest';
import * as jpeg from 'jpeg-js';
import { decodePngPixels } from '@/lib/image/pngDecoder';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { compositeWithInwardMaskLock } from '@/lib/automation/generalImage/pixelLock';
import { parseGeneralImageServiceResult } from '@/lib/automation/generalImage/protocol';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageServiceRequest } from '@/lib/automation/generalImage/types';
import { createExperimentalGeminiFullFrameImageService, createGeminiFullFrameImageService, createGeminiImageService, focusWindowHasEnoughExteriorAnchors, GEMINI_IMAGE_FULL_FRAME_FOCUS_AUTO_EXECUTION_REVISION, GEMINI_IMAGE_MIN_RESERVATION_MICROS as cap, selectGeminiFullFramePlan } from './geminiImageService';
import * as jpegDecode from './geminiJpegDecode';
import { createGeminiFrameMapping, cropGeminiFocusWindow, GEMINI_SURGICAL_FOCUS_LIMITS, measureGeminiFocusWindowAnchors, planGeminiFocusWindow, prepareGeminiFullFrame, prepareGeminiFullFrameMask } from './geminiFrameMapping';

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
