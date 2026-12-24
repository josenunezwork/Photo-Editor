/**
 * Consent, at the bytes: for work the person marked an area for, a call that shows 90% of their photo or more is asked
 * about first, and every other call goes without a question. Each row builds the request as the page does, asks the
 * page's own check, hands the request to the real image service as the worker does, and measures how much of the photo is
 * in the picture that leaves. A stand-in fetch keeps the pictures; nothing reaches a provider.
 */
import { createHash } from 'node:crypto';
import * as jpeg from 'jpeg-js';
import { describe, expect, it } from 'vitest';
import { createGeneralImageTaskController } from '@/automationRuntime/generalImage/generalImageTaskController';
import { createWholePhotoConsent } from '@/automationRuntime/generalImage/wholePhotoStop';
import { prepareFramedImageEdit } from '@/lib/automation/generalImage/framedImageEdit';
import type { GeneralImageFramedServiceInput } from '@/lib/automation/generalImage/framing';
import { PIXEL_LOCK_COPY } from '@/lib/automation/generalImage/pixelLockCopy';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { sentPhotoShare } from '@/lib/automation/generalImage/sentPhotoShare';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageServiceRequest, type GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { decodePngPixels } from '@/lib/image/pngDecoder';
import { GENERAL_IMAGE_TEST_POLICY, generalImageTestTurn } from '@/test/generalImageModelFixture';
import { createGeminiFullFrameImageService, createGeminiRoutedImageService, GEMINI_IMAGE_LITE_MODEL } from './geminiImageService';
import { createOpenAIImageService } from './openAIImageService';

const signal = new AbortController().signal;
type Picture = { width: number; height: number; data: Uint8Array };

/** Red counts across the photo and green counts down it, so a picture says which part of the photo it shows. Blue stays low. */
function photo(width: number, height: number, mark: number) {
  const rgba = new Uint8Array(width * height * 4), mask = new Uint8Array(rgba.length);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const at = (y * width + x) * 4;
    rgba.set([Math.round(x * 255 / (width - 1)), Math.round(y * 255 / (height - 1)), 0, 255], at);
    if (Math.abs(x + 0.5 - width / 2) < width * mark / 2 && Math.abs(y + 0.5 - height / 2) < height * mark / 2) mask.fill(255, at, at + 4);
  }
  const source: GeneralImageAsset = { id: 'source', name: 'photo', role: 'source', ...encodeGeneralImagePixels(width, height, rgba)! };
  return { source, mask: { id: 'mask', name: 'mask', role: 'mask', ...encodeGeneralImagePixels(width, height, mask)! } satisfies GeneralImageAsset };
}
/** The share of the photo a sent picture shows; the added border is white, and high in blue. */
function shareIn({ data }: Picture): number {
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
  return Promise.all(first.map(async part => part.mime_type === 'image/png'
    ? decodePngPixels(Buffer.from(part.data!, 'base64')) : jpeg.decode(Buffer.from(part.data!, 'base64'), { useTArray: true })));
}
/** Each service with a way to send one request and get back the photo picture of every call that left. */
const SERVICES = {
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
type ServiceName = keyof typeof SERVICES;

const SIZES = [[400, 300], [512, 512], [513, 512], [540, 540], [900, 600], [1400, 1000]] as const;
const MARKS = [0.12, 0.35, 0.56, 0.75, 0.95] as const;
/** The crop call's hold, and the least a Gemini service must be allowed before it sends a whole photo. */
const CAPS = [150_000, 1_500_000] as const;

function extended(width: number, height: number, by: number, mask: GeneralImageAsset): GeneralImageFramedServiceInput {
  return {
    transform: { source: { width, height }, output: { width: width + 2 * by, height: height + 2 * by }, centerX: width / 2, centerY: height / 2, scale: 1, rotation: 0 },
    padding: [250, 250, 250], expandsCanvas: true, permission: mask,
  };
}
/** The mask on the canvas the service sees. */
function onCanvas(width: number, height: number, by: number, mark: number): GeneralImageAsset {
  const w = width + 2 * by, h = height + 2 * by, rgba = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    if (Math.abs(x + 0.5 - w / 2) < width * mark / 2 && Math.abs(y + 0.5 - h / 2) < height * mark / 2) rgba.fill(255, (y * w + x) * 4, (y * w + x) * 4 + 4);
  }
  return { id: 'mask', name: 'mask', role: 'mask', ...encodeGeneralImagePixels(w, h, rgba)! };
}

async function row(name: ServiceName, cap: number, [width, height]: readonly [number, number], mark: number, canvas: number, marked: boolean, cropOnly = true) {
  const { service, pictures } = await SERVICES[name](cap);
  const { source, mask } = photo(width, height, mark);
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
  await deliver(service, request);
  const sent = await pictures();
  return { label: `${name} ${cap} ${width}x${height} mark ${mark}${canvas ? ` canvas +${canvas}` : ''}${cropOnly ? '' : ' not crop-only'}`, asked, planned: sentPhotoShare(request, 1), shown: Math.max(0, ...sent.map(shareIn)), sent: sent.length, pictures: sent };
}
/** What the worker does with a request before it hands it to its image service. */
async function deliver(service: { imageEdit: (request: GeneralImageServiceRequest, signal: AbortSignal) => Promise<unknown> }, request: GeneralImageServiceRequest) {
  const { source } = request;
  const { framedInput, markedPhotoShare, maskOrigin: _origin, ...wire } = request;
  const framed = framedInput ? prepareFramedImageEdit(source, request.mask!, framedInput)! : null;
  await service.imageEdit({ ...wire, ...(framed ?? {}), ...(markedPhotoShare === undefined ? {} : { markedPhoto: { share: markedPhotoShare, photo: source, transform: framedInput?.transform ?? null } }) }, signal)
    .catch(() => undefined);
}

describe('a marked area: the share of the photo that leaves decides whether the page asks', () => {
  const TABLE = (Object.keys(SERVICES) as ServiceName[]).flatMap(name => CAPS.flatMap(cap => [0, 300].map(canvas => ({ name, cap, canvas }))));
  it.each(TABLE)('$name, $cap, canvas $canvas', async ({ name, cap, canvas }) => {
    const seen = { asked: 0, crop: 0 };
    // Every size on the photo itself; three sizes and marks on a larger canvas, where each row costs far more pixels.
    for (const size of canvas ? [SIZES[0], SIZES[2], SIZES[4]] : SIZES) for (const mark of canvas ? [0.12, 0.56, 0.95] : MARKS) for (const cropOnly of [true, false]) {
      const { label, asked, planned, shown, sent } = await row(name, cap, size, mark, canvas, true, cropOnly);
      // The colours are read back from a resampled picture, so a share is known to about 3 points.
      // Where a smaller model goes first, the plan is for whichever of the two shows more.
      const off = shown - planned;
      if (sent > 0) expect(name === 'gemini lite first' ? off : Math.abs(off), `${label}: planned ${planned}, shown ${shown}`).toBeLessThan(0.04);
      expect({ label, asked }).toEqual({ label, asked: planned >= 0.9 });
      if (!asked) expect(shown, label).toBeLessThan(0.94);
      if (sent > 0) seen[asked ? 'asked' : 'crop'] += 1;
    }
    // Held to the crop call's price, a Gemini service refuses every whole photo itself; a canvas makes a crop of one.
    if (name === 'openai' || cap === CAPS[1] || canvas) expect(seen.asked).toBeGreaterThan(0);
    expect(seen.crop).toBeGreaterThan(0);
  }, 120_000);

  it('sends a smaller crop, unasked, where the usual window shows nearly the whole photo', async () => {
    for (const [name, size, mark, canvas] of [
      ['openai', [900, 600], 0.56, 300], ['gemini tagged mask', [900, 600], 0.56, 300],
      ['gemini tagged mask', [512, 512], 0.12, 0], ['gemini tagged mask', [513, 512], 0.12, 0], ['gemini tagged mask', [540, 540], 0.12, 0],
    ] as const) {
      const usual = await row(name, CAPS[1], size, mark, canvas, false), marked = await row(name, CAPS[1], size, mark, canvas, true);
      expect(usual.shown, usual.label).toBeGreaterThan(0.9);
      expect(marked.shown, marked.label).toBeLessThan(0.9);
      expect({ sent: marked.sent, asked: marked.asked }).toEqual({ sent: 1, asked: false });
    }
  });
});

describe('the same rule through a whole turn', () => {
  /** A turn that extends the canvas by 300 pixels a side and removes the marked sticker; returns what the page did and what then left. */
  async function extendAndRemove(name: ServiceName, mark: number) {
    const { service, pictures } = await SERVICES[name](CAPS[1]);
    const { source, mask } = photo(900, 600, mark), imageService = await service.status(signal);
    const requests: GeneralImageServiceRequest[] = [];
    const worker: GeneralImageWorkerPort = {
      status: async () => ({
        version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready', provider: 'openai', model: 'planner', providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, markedPhoto: true,
        imageService: imageService!, generativeReview: { version: 'general-image-generative-review-v1', executionRevision: 'direct-expert-generative-review-v1', ready: true },
      }),
      propose: async request => generalImageTestTurn(request, request.layerProgram?.mode === 'review' ? { kind: 'layer-program-review', findings: [], summary: 'Looks good.' } : {
        kind: 'layer-program-plan', queries: [], pre: [], summary: 'Extend and remove', intent: [{ id: 'int-1', say: 'Remove the red sticker', layerId: 'l-1' }],
        reframe: { kind: 'frame', width: 0, height: 0, square: false, margin: null, marginPixels: null, padding: [242, 242, 242], expand: { left: 300, top: 300, right: 300, bottom: 300 } },
        post: [{ id: 'l-1', kind: 'patch', where: { part: 'whole-photo' }, detail: 'none', source: { generative: { prompt: 'Remove the red sticker', refs: [], kind: 'remove' } } }],
      }),
      experiment: async () => { throw new Error('unused'); }, cancel: async () => undefined,
      imageEdit: async request => { requests.push(request); await deliver(service, request); throw new Error('recorded'); },
    };
    const controller = createGeneralImageTaskController(worker, { capture: async () => { throw new Error('unused'); }, publish: async () => { throw new Error('unused'); } }, {
      createPreview: async (preview, assetId, role) => ({ assetId, role, width: preview.width, height: preview.height, dataUrl: 'data:image/png;base64,AA==' }),
    });
    try {
      await controller.start({
        candidateCount: 1, goal: 'Use the image model to extend the canvas and remove the red sticker', assets: [source, mask], areaEdit: true, areaOrigin: 'person',
        binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: 'photo-1', sharePreviews: true, maxImageCostMicros: 5_000_000, maxModelCostMicros: 5_000_000,
      });
      const asked = controller.getSnapshot().question?.text === PIXEL_LOCK_COPY.wholePhotoHoldHeadline, before = requests.length;
      if (asked) await controller.answer(PIXEL_LOCK_COPY.wholePhotoHoldOption);
      return { asked, before, framed: requests[0]?.framedInput !== undefined, shown: Math.max(0, ...(await pictures()).map(shareIn)) };
    } finally { controller.dispose(); }
  }
  it.each(['openai', 'gemini tagged mask'] as const)('a removal on an extended canvas: %s', async name => {
    const crop = await extendAndRemove(name, 0.56);
    expect(crop).toMatchObject({ asked: false, framed: true });
    expect(crop.shown).toBeGreaterThan(0.2);
    expect(crop.shown).toBeLessThan(0.9);
    const nearlyAll = await extendAndRemove(name, 0.85);
    expect(nearlyAll).toMatchObject({ asked: true, before: 0, framed: true });
    expect(nearlyAll.shown).toBeGreaterThan(0.86);
  }, 120_000);
});

describe('no marked area', () => {
  /** The pictures main sent for these rows before this rule existed (recorded there with this same table). */
  // Recorded again when sent pictures took the clamped Catmull-Rom resize (cx/pq-sharp-resize): only resized pixels changed.
  const MAIN: Readonly<Record<ServiceName, string>> = {
    openai: 'e4b6eea06bd7e860', 'gemini tagged mask': '2e7530c02d2327e6', 'gemini envelope': '307aa31cf37f6c50', 'gemini lite first': 'fffcf58dc58cc93d',
  };
  it.each(Object.keys(SERVICES) as ServiceName[])('%s: never asked, and the same pictures leave as before', async name => {
    const digest = createHash('sha256');
    for (const cap of CAPS) for (const size of SIZES) for (const mark of [0.12, 0.56, 0.75]) for (const cropOnly of [true, false]) {
      const { asked, pictures } = await row(name, cap, size, mark, 0, false, cropOnly);
      expect(asked).toBe(false);
      for (const { width, height, data } of pictures) digest.update(`${width}x${height}`).update(data);
    }
    expect(digest.digest('hex').slice(0, 16)).toBe(MAIN[name]);
  }, 120_000);
});
