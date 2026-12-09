import { describe, expect, it, vi } from 'vitest';
import * as jpeg from 'jpeg-js';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { parseGeneralImageServiceResult } from '@/lib/automation/generalImage/protocol';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageServiceRequest } from '@/lib/automation/generalImage/types';
import { createGeminiFullFrameImageService, GEMINI_IMAGE_MIN_RESERVATION_MICROS as cap, selectGeminiFullFramePlan } from './geminiImageService';
import { cropGeminiFocusWindow, prepareGeminiFullFrame, type GeminiFrameMapping } from './geminiFrameMapping';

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
