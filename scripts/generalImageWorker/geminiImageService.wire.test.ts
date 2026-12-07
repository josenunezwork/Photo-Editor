import { describe, expect, it, vi } from 'vitest';
import jpeg from 'jpeg-js';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageServiceRequest } from '@/lib/automation/generalImage/types';
import type { PaidPatchKind } from '@/lib/automation/generalImage/paidPatchPrompt';
import { createGeminiFullFrameImageService, GEMINI_IMAGE_MIN_RESERVATION_MICROS as cap, type GeminiImageServiceOptions } from './geminiImageService';
import { GEMINI_MASK_FREE_MAX_BOX_SHARE, GEMINI_MASK_FREE_MIN_BOX_FILL, geminiMaskFreeBrief, geminiRegionalMaskComponents, geminiRegionalMaskImageNeeded, geminiRegionalMaskTarget } from './geminiEditInput';
import { paidPatchPrompt } from './paidPatchPrompt';

const model = 'gemini-nano-banana-2.1';
const catalog = () => new Response(JSON.stringify({ models: [{ name: `models/${model}` }] }), { status: 200 });

/** Photo-like synthetic: smooth lighting gradient, wood-grain stripes and seeded sensor noise, one or two planted marks. */
function photoLike(width: number, height: number, marks: readonly Readonly<{ x: number; y: number; w: number; h: number }>[]): Pick<GeneralImageServiceRequest, 'source' | 'mask'> {
  const rgba = new Uint8Array(width * height * 4), maskBytes = new Uint8Array(rgba.length);
  let seed = 12345;
  const noise = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return (seed % 7) - 3; };
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const o = (y * width + x) * 4;
    const light = 110 + 60 * (x / width) + 20 * Math.sin(y / 37);
    const grain = 10 * Math.sin(y / 3 + Math.sin(x / 41) * 2);
    rgba.set([light + grain + noise(), light * 0.8 + grain + noise(), light * 0.55 + noise(), 255].map(v => Math.max(0, Math.min(255, Math.round(v)))), o);
  }
  for (const m of marks) for (let y = m.y; y < m.y + m.h; y++) for (let x = m.x; x < m.x + m.w; x++) {
    const o = (y * width + x) * 4;
    rgba.set([220, 30, 40, 255], o);
    maskBytes[o + 3] = 255;
  }
  return {
    source: { ...encodeGeneralImagePixels(width, height, rgba)!, id: 'source', name: 'Source', role: 'source' } as GeneralImageAsset,
    mask: { ...encodeGeneralImagePixels(width, height, maskBytes)!, id: 'mask', name: 'Mask', role: 'mask' } as GeneralImageAsset,
  };
}

type Part = { type: string; text?: string; mime_type?: string; data?: string };
async function regionalBody(patchKind: PaidPatchKind, marks: Parameters<typeof photoLike>[2], extra: Partial<GeminiImageServiceOptions> = {}, size = { width: 1400, height: 1000 }): Promise<{ input: Part[]; bytes: number } | null> {
  const sent: string[] = [];
  const fetcher = vi.fn<typeof fetch>(async (_url, init) => {
    if (init?.method !== 'POST') return catalog();
    sent.push(String(init.body));
    return new Response('{}', { status: 500 });
  });
  const adapter = createGeminiFullFrameImageService({ apiKey: 'local-test-key', maxCostMicrosPerCall: cap, fetcher, imageSize: 'auto', focusWindow: 'auto', ...extra });
  const imageService = await adapter.status(new AbortController().signal);
  const prompt = patchKind === 'add-integrate' ? 'a matte black recessed door handle' : paidPatchPrompt('Remove the red sticker.', { kind: patchKind, width: 1024, height: 1024 });
  await adapter.imageEdit({
    version: GENERAL_IMAGE_PROTOCOL, taskId: `wire-${patchKind}`, intentEpoch: 0, prompt, ...photoLike(size.width, size.height, marks),
    imageService, cropOnly: true, quality: 'low', patchKind, maxCostMicros: cap,
  }, new AbortController().signal).catch(() => undefined);
  if (!sent[0]) return null;
  return { input: (JSON.parse(sent[0]) as { input: Part[] }).input, bytes: Buffer.byteLength(sent[0]) };
}
const ONE_MARK = [{ x: 640, y: 460, w: 90, h: 50 }];
const TWO_MARKS = [{ x: 560, y: 420, w: 40, h: 30 }, { x: 760, y: 560, w: 40, h: 30 }];

describe('Gemini regional wire transport', () => {
  it('sends a single-target removal crop as one JPEG q=92 under 300 KB with no mask image and a mask-free brief', async () => {
    const body = await regionalBody('remove', ONE_MARK);
    expect(body).not.toBeNull();
    const images = body!.input.filter(part => part.type === 'image');
    expect(images).toHaveLength(1);
    expect(images[0]!.mime_type).toBe('image/jpeg');
    const bytes = Buffer.from(images[0]!.data!, 'base64');
    expect(bytes.length).toBeLessThan(300 * 1024);
    const decoded = jpeg.decode(bytes, { useTArray: true });
    expect(decoded.width * decoded.height).toBeLessThanOrEqual(1264 * 1264);
    const text = body!.input.filter(part => part.type === 'text').map(part => part.text).join('\n');
    expect(text).not.toMatch(/Image 2|white mask|edit mask/u);
    expect(body!.bytes).toBeLessThan(420 * 1024);
  });

  it('drops the mask for clean-plate and paste-harmonize too, but keeps it for surgical repair and additions', async () => {
    for (const kind of ['clean-plate', 'paste-harmonize'] as const) {
      const body = await regionalBody(kind, ONE_MARK);
      expect(body!.input.filter(part => part.type === 'image').map(part => part.mime_type)).toEqual(['image/jpeg']);
    }
    for (const kind of ['surgical-repair', 'add-integrate', 'composite-relight'] as const) {
      const body = await regionalBody(kind, ONE_MARK);
      expect(body, kind).not.toBeNull();
      const images = body!.input.filter(part => part.type === 'image');
      expect(images.map(part => part.mime_type), kind).toEqual(['image/jpeg', 'image/png']);
      expect(body!.input.some(part => part.text?.startsWith('Image 2: edit mask')), kind).toBe(true);
    }
  });

  it('keeps the mask when the target is spatially ambiguous (two separate marks) or the option asks for it', async () => {
    const twoMarks = await regionalBody('remove', TWO_MARKS);
    expect(twoMarks!.input.filter(part => part.type === 'image').map(part => part.mime_type)).toEqual(['image/jpeg', 'image/png']);
    const forced = await regionalBody('remove', ONE_MARK, { regionalMaskImage: 'always' });
    expect(forced!.input.filter(part => part.type === 'image').map(part => part.mime_type)).toEqual(['image/jpeg', 'image/png']);
  });

  it('keeps the lossless PNG source when the crop carries transparency (JPEG has no alpha)', async () => {
    const sent: string[] = [];
    const fetcher = vi.fn<typeof fetch>(async (_url, init) => {
      if (init?.method !== 'POST') return catalog();
      sent.push(String(init.body));
      return new Response('{}', { status: 500 });
    });
    const adapter = createGeminiFullFrameImageService({ apiKey: 'local-test-key', maxCostMicrosPerCall: cap, fetcher, imageSize: 'auto', focusWindow: 'auto' });
    const imageService = await adapter.status(new AbortController().signal);
    const fx = photoLike(1400, 1000, ONE_MARK);
    const rgba = Buffer.from(fx.source.rgbaBase64, 'base64');
    for (let i = 3; i < rgba.length; i += 4 * 97) rgba[i] = 0;
    const source = { ...encodeGeneralImagePixels(1400, 1000, new Uint8Array(rgba))!, id: 'source', name: 'Source', role: 'source' } as GeneralImageAsset;
    await adapter.imageEdit({ version: GENERAL_IMAGE_PROTOCOL, taskId: 'alpha', intentEpoch: 0, prompt: paidPatchPrompt('', { kind: 'remove', width: 1024, height: 1024 }), source, mask: fx.mask, imageService, cropOnly: true, quality: 'low', patchKind: 'remove', maxCostMicros: cap }, new AbortController().signal).catch(() => undefined);
    const input = (JSON.parse(sent[0]!) as { input: Part[] }).input;
    expect(input.find(part => part.type === 'image')!.mime_type).toBe('image/png');
  });

  it('rewrites every mask-referencing removal/harmonise template into a box-anchored brief', () => {
    for (const kind of ['remove', 'clean-plate', 'paste-harmonize'] as const) {
      const brief = paidPatchPrompt('', { kind, width: 1264, height: 848 });
      const rewritten = geminiMaskFreeBrief(brief, { x: 500, y: 300, width: 200, height: 120 });
      expect(rewritten, kind).not.toBeNull();
      expect(rewritten!, kind).not.toMatch(/Image 2|mask/u);
      expect(rewritten!, kind).toContain('x 500–700, y 300–420');
    }
    expect(geminiMaskFreeBrief('Some untyped instruction.', { x: 0, y: 0, width: 1, height: 1 })).toBeNull();
  });

  it('counts separate mask components, ignoring specks', () => {
    const w = 64, h = 64, mask = new Uint8Array(w * h * 4);
    const fill = (x0: number, y0: number, s: number) => { for (let y = y0; y < y0 + s; y++) for (let x = x0; x < x0 + s; x++) mask[(y * w + x) * 4 + 3] = 255; };
    fill(4, 4, 10);
    expect(geminiRegionalMaskComponents(mask, w, h)).toBe(1);
    fill(40, 40, 10);
    expect(geminiRegionalMaskComponents(mask, w, h)).toBe(2);
    mask[(60 * w + 2) * 4 + 3] = 255;
    expect(geminiRegionalMaskComponents(mask, w, h)).toBe(2);
  });

  it('takes the box from counted components only, so a stray speck cannot stretch it', () => {
    const w = 64, h = 64, mask = new Uint8Array(w * h * 4);
    for (let y = 4; y < 14; y++) for (let x = 4; x < 14; x++) mask[(y * w + x) * 4 + 3] = 255;
    mask[(60 * w + 60) * 4 + 3] = 255;
    expect(geminiRegionalMaskTarget(mask, w, h)).toMatchObject({ components: 1, box: { x: 4, y: 4, width: 10, height: 10 }, fill: 1 });
  });

  it('keeps the mask image for a ring, an L shape and a diagonal line, and drops it for a solid blob', () => {
    const w = 200, h = 200;
    const draw = (inside: (x: number, y: number) => boolean) => {
      const mask = new Uint8Array(w * h * 4);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (inside(x, y)) mask[(y * w + x) * 4 + 3] = 255;
      return mask;
    };
    const ring = draw((x, y) => { const r = Math.hypot(x - 100, y - 100); return r >= 60 && r <= 70; });
    const ell = draw((x, y) => (x >= 20 && x < 40 && y >= 20 && y < 180) || (y >= 160 && y < 180 && x >= 20 && x < 180));
    const diagonal = draw((x, y) => Math.abs(x - y) <= 3 && x > 10 && x < 190);
    const blob = draw((x, y) => Math.hypot(x - 100, y - 100) <= 50);
    expect(geminiRegionalMaskImageNeeded('remove', ring, w, h)).toBe(true);
    expect(geminiRegionalMaskImageNeeded('remove', ell, w, h)).toBe(true);
    expect(geminiRegionalMaskImageNeeded('remove', diagonal, w, h)).toBe(true);
    expect(geminiRegionalMaskImageNeeded('remove', blob, w, h)).toBe(false);
  });

  it('keeps the mask image when a well-filled target box spans most of the crop (a relit cable zone reaching a neighbour)', () => {
    // Live 2026-12-07: a cable removal zone (with its relight band) filled 81% of a box covering 63% of the crop; the
    // box-only brief put a neighbouring bowl inside "the marked area" and the carrier erased it on 2 of 4 calls (alignment refusals).
    const w = 200, h = 200;
    const mask = new Uint8Array(w * h * 4);
    for (let y = 0; y < 140; y++) for (let x = 16; x < 190; x++) if (!(x > 120 && y < 30)) mask[(y * w + x) * 4 + 3] = 255;
    const target = geminiRegionalMaskTarget(mask, w, h);
    expect(target.fill).toBeGreaterThan(GEMINI_MASK_FREE_MIN_BOX_FILL);
    expect(target.box!.width * target.box!.height / (w * h)).toBeGreaterThan(GEMINI_MASK_FREE_MAX_BOX_SHARE);
    expect(geminiRegionalMaskImageNeeded('remove', mask, w, h)).toBe(true);
    // A compact mark framed with the usual anchor margin (22% of its long side each way) stays well under the share.
    const blob = new Uint8Array(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (Math.abs(x - 100) <= 69 && Math.abs(y - 100) <= 69) blob[(y * w + x) * 4 + 3] = 255;
    expect(geminiRegionalMaskImageNeeded('remove', blob, w, h)).toBe(false);
  });

  it('sends the mask image for a halo-shaped (ring) target on the wire', async () => {
    const sent: string[] = [];
    const fetcher = vi.fn<typeof fetch>(async (_url, init) => {
      if (init?.method !== 'POST') return catalog();
      sent.push(String(init.body));
      return new Response('{}', { status: 500 });
    });
    const adapter = createGeminiFullFrameImageService({ apiKey: 'local-test-key', maxCostMicrosPerCall: cap, fetcher, imageSize: 'auto', focusWindow: 'auto' });
    const imageService = await adapter.status(new AbortController().signal);
    const fx = photoLike(1400, 1000, []);
    const ring = new Uint8Array(1400 * 1000 * 4);
    for (let y = 0; y < 1000; y++) for (let x = 0; x < 1400; x++) { const r = Math.hypot(x - 700, y - 500); if (r >= 70 && r <= 80) ring[(y * 1400 + x) * 4 + 3] = 255; }
    const mask = { ...encodeGeneralImagePixels(1400, 1000, ring)!, id: 'mask', name: 'Mask', role: 'mask' } as GeneralImageAsset;
    await adapter.imageEdit({ version: GENERAL_IMAGE_PROTOCOL, taskId: 'ring', intentEpoch: 0, prompt: paidPatchPrompt('', { kind: 'clean-plate', width: 1024, height: 1024 }), source: fx.source, mask, imageService, cropOnly: true, quality: 'low', patchKind: 'clean-plate', maxCostMicros: cap }, new AbortController().signal).catch(() => undefined);
    const input = (JSON.parse(sent[0]!) as { input: Part[] }).input;
    expect(input.filter(part => part.type === 'image').map(part => part.mime_type)).toEqual(['image/jpeg', 'image/png']);
  });
});
