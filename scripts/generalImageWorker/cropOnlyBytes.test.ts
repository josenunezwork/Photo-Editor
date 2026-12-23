/**
 * Consent, at the bytes: `cropOnly` is the one word the browser relies on when it sends an image call for a marked area
 * without asking (`src/automationRuntime/generalImage/wholePhotoStop.ts`). Whatever each service builds for it must not
 * show the whole photo. The real request builders run; a stand-in fetch keeps the pictures. Nothing reaches a provider.
 */
import * as jpeg from 'jpeg-js';
import { describe, expect, it, vi } from 'vitest';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageServiceRequest } from '@/lib/automation/generalImage/types';
import { decodePngPixels } from '@/lib/image/pngDecoder';
import { createGeminiFullFrameImageService, GEMINI_IMAGE_MIN_RESERVATION_MICROS } from './geminiImageService';
import { createOpenAIImageService } from './openAIImageService';

const signal = new AbortController().signal;
const CORNERS = [[255, 0, 255], [0, 255, 255], [255, 255, 0], [0, 0, 255]] as const;

/** A grey photo with its own flat colour in each corner, and a red mark in the middle. */
function photo(width: number, height: number) {
  const rgba = new Uint8Array(width * height * 4), mask = new Uint8Array(rgba.length);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const at = (y * width + x) * 4;
    const edge = Math.min(x, width - 1 - x) < 24 && Math.min(y, height - 1 - y) < 24;
    const corner = CORNERS[(y > height / 2 ? 2 : 0) + (x > width / 2 ? 1 : 0)]!;
    const marked = Math.abs(x - width / 2) < 30 && Math.abs(y - height / 2) < 20;
    rgba.set([...(edge ? corner : marked ? [220, 30, 40] : [140, 140, 140]), 255], at);
    if (marked) mask[at + 3] = 255;
  }
  return { source: encodeGeneralImagePixels(width, height, rgba)!, mask: encodeGeneralImagePixels(width, height, mask)! };
}
type Picture = { width: number; height: number; data: Uint8Array };
/** How many of the photo's four corners a sent picture shows. All four is the whole photo. */
const cornersIn = ({ data }: Picture) => CORNERS.filter(colour => {
  let seen = 0;
  for (let at = 0; at < data.length; at += 4) if (colour.every((value, channel) => Math.abs(data[at + channel]! - value) < 40)) seen += 1;
  return seen > 60;
}).length;

async function geminiSends(mode: 'hard-mask' | 'envelope', width: number, height: number, cropOnly: boolean): Promise<Picture[]> {
  const model = 'gemini-nano-banana-3', bodies: string[] = [];
  const fetcher = vi.fn<typeof fetch>(async (_url, init) => {
    if (init?.method !== 'POST') return new Response(JSON.stringify({ models: [{ name: `models/${model}` }] }), { status: 200 });
    bodies.push(String(init.body));
    return new Response('{}', { status: 400 });
  });
  const service = createGeminiFullFrameImageService({ model, apiKey: 'local-test-key', maxCostMicrosPerCall: GEMINI_IMAGE_MIN_RESERVATION_MICROS, fetcher, regionalMask: mode });
  const imageService = await service.status(signal);
  await service.imageEdit(request(width, height, cropOnly, { imageService, maxCostMicros: GEMINI_IMAGE_MIN_RESERVATION_MICROS }), signal).catch(() => undefined);
  const parts = bodies.flatMap(body => (JSON.parse(body) as { input: { type: string; mime_type?: string; data?: string }[] }).input).filter(part => part.type === 'image');
  return Promise.all(parts.map(async part => part.mime_type === 'image/png'
    ? decodePngPixels(Buffer.from(part.data!, 'base64')) : jpeg.decode(Buffer.from(part.data!, 'base64'), { useTArray: true })));
}
async function openAISends(width: number, height: number, cropOnly: boolean): Promise<Picture[]> {
  const files: File[] = [];
  const fetcher = vi.fn<typeof fetch>(async (_url, init) => {
    files.push(...(init!.body as FormData).getAll('image[]') as File[]);
    return Response.json({ error: { code: 'rate_limit_exceeded' } }, { status: 429 });
  });
  const service = createOpenAIImageService({ apiKey: 'fixture-key', maxCostMicrosPerCall: 500_000, fetcher });
  await service.imageEdit(request(width, height, cropOnly, { maxCostMicros: 500_000 }), signal).catch(() => undefined);
  return Promise.all(files.map(async file => decodePngPixels(new Uint8Array(await file.arrayBuffer()))));
}
function request(width: number, height: number, cropOnly: boolean, extra: Partial<GeneralImageServiceRequest>): GeneralImageServiceRequest {
  const { source, mask } = photo(width, height);
  return {
    version: GENERAL_IMAGE_PROTOCOL, taskId: 'crop-bytes', intentEpoch: 0, prompt: 'Remove the red sticker.', maxCostMicros: 500_000,
    source: { id: 'source', name: 'source', role: 'source', ...source }, mask: cropOnly ? { id: 'mask', name: 'mask', role: 'mask', ...mask } : null,
    ...(cropOnly ? { cropOnly: true as const, quality: 'low' as const, patchKind: 'remove' as const } : {}), ...extra,
  };
}

describe('the pictures a crop-only request sends', () => {
  const SERVICES = {
    'Gemini tagged mask': (w: number, h: number, crop: boolean) => geminiSends('hard-mask', w, h, crop),
    'Gemini envelope': (w: number, h: number, crop: boolean) => geminiSends('envelope', w, h, crop),
    OpenAI: openAISends,
  };
  for (const [name, sends] of Object.entries(SERVICES)) {
    it.each([[1400, 1000], [700, 512], [512, 512]])(`${name}: never the whole photo (%i x %i)`, async (width, height) => {
      const pictures = await sends(width, height, true);
      expect(pictures.length).toBeGreaterThan(0);
      expect(Math.max(...pictures.map(cornersIn))).toBeLessThan(4);
    });
  }
  it('are told apart from the whole photo by this test', async () => {
    expect(Math.max(...(await openAISends(1400, 1000, false)).map(cornersIn))).toBe(4);
    expect(Math.max(...(await geminiSends('envelope', 1400, 1000, false)).map(cornersIn))).toBe(4);
  });
});
