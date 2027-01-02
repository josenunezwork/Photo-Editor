import { setImmediate as nextTurn } from 'node:timers/promises';
import * as jpeg from 'jpeg-js';
import { expect } from 'vitest';
import { createWholePhotoConsent } from '@/automationRuntime/generalImage/wholePhotoStop';
import { prepareFramedImageEdit } from '@/lib/automation/generalImage/framedImageEdit';
import type { GeneralImageFramedServiceInput } from '@/lib/automation/generalImage/framing';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { sentPhotoShare } from '@/lib/automation/generalImage/sentPhotoShare';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageServiceRequest } from '@/lib/automation/generalImage/types';
import { decodePngPixels } from '@/lib/image/pngDecoder';
import { createGeminiFullFrameImageService, createGeminiRoutedImageService, GEMINI_IMAGE_LITE_MODEL } from './geminiImageService';
import { createOpenAIImageService } from './openAIImageService';
import { cpuBudgetMs } from '@/test/cpuBudget';

export const LIMIT_MS = cpuBudgetMs(120_000);

export const signal = new AbortController().signal;
type Picture = { width: number; height: number; data: Uint8Array };

export function photo(width: number, height: number, mark: number) {
  const rgba = new Uint8Array(width * height * 4), mask = new Uint8Array(rgba.length);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const at = (y * width + x) * 4;
    rgba.set([Math.round(x * 255 / (width - 1)), Math.round(y * 255 / (height - 1)), 0, 255], at);
    if (Math.abs(x + 0.5 - width / 2) < width * mark / 2 && Math.abs(y + 0.5 - height / 2) < height * mark / 2) mask.fill(255, at, at + 4);
  }
  const source: GeneralImageAsset = { id: 'source', name: 'photo', role: 'source', ...encodeGeneralImagePixels(width, height, rgba)! };
  return { source, mask: { id: 'mask', name: 'mask', role: 'mask', ...encodeGeneralImagePixels(width, height, mask)! } satisfies GeneralImageAsset };
}
export function shareIn({ data }: Picture): number {
  const red = new Uint32Array(256), green = new Uint32Array(256);
  let total = 0;
  for (let at = 0; at < data.length; at += 4) if (data[at + 2]! < 60) { red[data[at]!]! += 1; green[data[at + 1]!]! += 1; total += 1; }
  const span = (counts: Uint32Array) => {
    const least = total / 3000;
    const seen = [...counts.keys()].filter(level => counts[level]! > least);
    return (seen.at(-1)! - seen[0]! + 1) / 256;
  };
  return total === 0 ? 0 : span(red) * span(green);
}

const MODEL = 'gemini-nano-banana-3';
function gemini(kept: string[], cap: number, options: Partial<Parameters<typeof createGeminiFullFrameImageService>[0]> = {}) {
  const model = options.model ?? MODEL;
  return createGeminiFullFrameImageService({
    apiKey: 'local-test-key', maxCostMicrosPerCall: cap, imageSize: 'auto', focusWindow: 'auto', allowApprovedReference: true, ...options,
    fetcher: async (_url, init) => {
      if (init?.method !== 'POST') return new Response(JSON.stringify({ models: [{ name: `models/${model}` }] }), { status: 200 });
      kept.push(String(init.body));
      return new Response('{}', { status: 400 });
    },
  });
}
async function geminiPictures(bodies: readonly string[]): Promise<Picture[]> {
  const first = bodies.map(body => (JSON.parse(body) as { input: { type: string; mime_type?: string; data?: string }[] }).input.find(part => part.type === 'image')!);
  const shown: Picture[] = [];
  for (const part of first) {
    await nextTurn();
    shown.push(part.mime_type === 'image/png'
      ? await decodePngPixels(Buffer.from(part.data!, 'base64')) : jpeg.decode(Buffer.from(part.data!, 'base64'), { useTArray: true }));
  }
  return shown;
}
export const SERVICES = {
  openai: async (cap: number) => {
    const files: File[] = [];
    const service = createOpenAIImageService({ apiKey: 'fixture-key', maxCostMicrosPerCall: cap, allowApprovedReferences: true, fetcher: async (_url, init) => {
      files.push(((init!.body as FormData).getAll('image[]') as File[])[0]!);
      return Response.json({ error: { code: 'rate_limit_exceeded' } }, { status: 429 });
    } });
    return { service, pictures: () => Promise.all(files.map(async file => decodePngPixels(new Uint8Array(await file.arrayBuffer())))) };
  },
  'gemini tagged mask': async (cap: number) => { const kept: string[] = []; return { service: gemini(kept, cap), pictures: () => geminiPictures(kept) }; },
  'gemini envelope': async (cap: number) => { const kept: string[] = []; return { service: gemini(kept, cap, { regionalMask: 'envelope' }), pictures: () => geminiPictures(kept) }; },
  'gemini lite first': async (cap: number) => {
    const kept: string[] = [];
    const routine = gemini(kept, Math.max(cap, 300_000), { model: GEMINI_IMAGE_LITE_MODEL, imageSize: '1K', allowApprovedReference: false });
    return { service: createGeminiRoutedImageService({ routine, structural: gemini(kept, cap) }), pictures: () => geminiPictures(kept) };
  },
} as const;
export type ServiceName = keyof typeof SERVICES;

export const SIZES = [[400, 300], [512, 512], [513, 512], [540, 540], [900, 600], [1400, 1000]] as const;
export const MARKS = [0.12, 0.35, 0.56, 0.75, 0.95] as const;
/** The crop call's hold, and the least a Gemini service must be allowed before it sends a whole photo. */
export const CAPS = [150_000, 1_500_000] as const;

function extended(width: number, height: number, by: number, mask: GeneralImageAsset): GeneralImageFramedServiceInput {
  return {
    transform: { source: { width, height }, output: { width: width + 2 * by, height: height + 2 * by }, centerX: width / 2, centerY: height / 2, scale: 1, rotation: 0 },
    padding: [250, 250, 250], expandsCanvas: true, permission: mask,
  };
}
function onCanvas(width: number, height: number, by: number, mark: number): GeneralImageAsset {
  const w = width + 2 * by, h = height + 2 * by, rgba = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    if (Math.abs(x + 0.5 - w / 2) < width * mark / 2 && Math.abs(y + 0.5 - h / 2) < height * mark / 2) rgba.fill(255, (y * w + x) * 4, (y * w + x) * 4 + 4);
  }
  return { id: 'mask', name: 'mask', role: 'mask', ...encodeGeneralImagePixels(w, h, rgba)! };
}

/** One picture through a service. It awaits nothing that is not settled already, so without `nextTurn` a whole table would
 * hold its worker for longer than the 60 s that Vitest waits for an answer where coverage is measured. */
export async function row(name: ServiceName, cap: number, [width, height]: readonly [number, number], mark: number, canvas: number, marked: boolean, cropOnly = true) {
  const { service, pictures } = await SERVICES[name](cap);
  const { source, mask } = photo(width, height, mark);
  await nextTurn();
  const imageService = await service.status(signal);
  const request: GeneralImageServiceRequest = {
    version: GENERAL_IMAGE_PROTOCOL, taskId: 'table', intentEpoch: 0, prompt: 'Remove the red sticker.', source, imageService, maxCostMicros: cropOnly ? Math.min(cap, 150_000) : cap,
    mask: canvas ? onCanvas(width, height, canvas, mark) : mask, maskOrigin: marked ? 'person' : 'engine',
    ...(cropOnly ? { cropOnly: true as const, quality: 'low' as const } : {}), patchKind: 'remove',
    ...(canvas ? { framedInput: extended(width, height, canvas, mask) } : {}), ...(marked ? { markedPhotoShare: 1 } : {}),
  };
  const input = {
    assets: marked ? [source, mask] : [source], ...(marked ? { areaEdit: true, areaOrigin: 'person' as const } : {}),
    binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: 'photo-1',
  };
  const asked = createWholePhotoConsent({ input: () => input, service: () => imageService, turn: () => 'table:0' }).needsClick(request);
  await nextTurn();
  await deliver(service, request);
  await nextTurn();
  const sent = await pictures();
  await nextTurn();
  return { label: `${name} ${cap} ${width}x${height} mark ${mark}${canvas ? ` canvas +${canvas}` : ''}${cropOnly ? '' : ' not crop-only'}`, asked, planned: sentPhotoShare(request, 1), shown: Math.max(0, ...sent.map(shareIn)), sent: sent.length, pictures: sent };
}
export async function deliver(service: { imageEdit: (request: GeneralImageServiceRequest, signal: AbortSignal) => Promise<unknown> }, request: GeneralImageServiceRequest) {
  const { source } = request;
  const { framedInput, markedPhotoShare, maskOrigin: _origin, ...wire } = request;
  const framed = framedInput ? prepareFramedImageEdit(source, request.mask!, framedInput)! : null;
  await service.imageEdit({ ...wire, ...(framed ?? {}), ...(markedPhotoShare === undefined ? {} : { markedPhoto: { share: markedPhotoShare, photo: source, transform: framedInput?.transform ?? null } }) }, signal)
    .catch(() => undefined);
}

export const TABLE = (Object.keys(SERVICES) as ServiceName[]).flatMap(name => CAPS.flatMap(cap => [0, 300].map(canvas => ({ name, cap, canvas }))));
export const TABLE_FILES = {
  'sentPhotoTable.openai.test.ts': 'openai',
  'sentPhotoTable.geminiTaggedMask.test.ts': 'gemini tagged mask',
  'sentPhotoTable.geminiEnvelope.test.ts': 'gemini envelope',
  'sentPhotoTable.geminiLiteFirst.test.ts': 'gemini lite first',
} as const satisfies Record<string, ServiceName>;
export type TableFile = keyof typeof TABLE_FILES;
export const rowsOf = (file: TableFile) => TABLE.filter(({ name }) => name === TABLE_FILES[file]);

export async function walkRow({ name, cap, canvas }: (typeof TABLE)[number]) {
  const seen = { asked: 0, crop: 0 };
  for (const size of canvas ? [SIZES[0], SIZES[2], SIZES[4]] : SIZES) for (const mark of canvas ? [0.12, 0.56, 0.95] : MARKS) for (const cropOnly of [true, false]) {
    const { label, asked, planned, shown, sent } = await row(name, cap, size, mark, canvas, true, cropOnly);
    const off = shown - planned;
    if (sent > 0) expect(name === 'gemini lite first' ? off : Math.abs(off), `${label}: planned ${planned}, shown ${shown}`).toBeLessThan(0.04);
    expect({ label, asked }).toEqual({ label, asked: planned >= 0.9 });
    if (!asked) expect(shown, label).toBeLessThan(0.94);
    if (sent > 0) seen[asked ? 'asked' : 'crop'] += 1;
  }
  if (name === 'openai' || cap === CAPS[1] || canvas) expect(seen.asked).toBeGreaterThan(0);
  expect(seen.crop).toBeGreaterThan(0);
}
