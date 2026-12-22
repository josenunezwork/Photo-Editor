import { describe, expect, it } from 'vitest';
import { removalMaskStyle } from '@/automationRuntime/generalImage/imageRouteAvailability';
import { repeatsPaidRemovalRequest } from '@/automationRuntime/generalImage/secondDraftRepeat';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { paidPatchPrompt } from '@/lib/automation/generalImage/paidPatchPrompt';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageServiceRequest } from '@/lib/automation/generalImage/types';
import { createGeminiFullFrameImageService } from './geminiImageService';
import { createOpenAIImageService } from './openAIImageService';

// The rule that stops a repeated second try, held against the bodies the engine would really post. The fetcher is a stub:
// it keeps the body and answers with an error, so nothing leaves this process.
const SIZE = 1024;
const PROMPT = 'Remove the white charging cable.';
type Marks = (x: number, y: number) => boolean;
const box = (x: number, y: number, width: number, height: number, grow = 0): Marks =>
  (px, py) => px >= x - grow && py >= y - grow && px < x + width + grow && py < y + height + grow;
const SERVICES = ['gemini-nano-banana-3', 'gemini-nano-banana-2.1', 'openai'] as const;

const photo = encodeGeneralImagePixels(SIZE, SIZE, Uint8Array.from({ length: SIZE * SIZE * 4 }, (_, i) =>
  i % 4 === 3 ? 255 : 118 + ((i >> 2) * 7) % 31 + i % 4))!;

/** One removal on the photo: its mask, on a crop `margin` px around the mask as the device cuts it. */
function removal(marks: Marks, margin: number, core?: Marks) {
  let left = SIZE, top = SIZE, right = 0, bottom = 0;
  const full = new Uint8Array(SIZE * SIZE * 4), soft = new Uint8Array(SIZE * SIZE * 4);
  for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) {
    const at = (y * SIZE + x) * 4;
    soft[at + 3] = 255;
    if (core?.(x, y)) soft[at] = 255;
    if (!marks(x, y)) continue;
    full.fill(255, at, at + 4);
    left = Math.min(left, x); top = Math.min(top, y); right = Math.max(right, x + 1); bottom = Math.max(bottom, y + 1);
  }
  const roi = { x: left - margin, y: top - margin, width: right - left + 2 * margin, height: bottom - top + 2 * margin };
  const onCrop = (inside: Marks) => Uint8Array.from({ length: roi.width * roi.height }, (_, i) => inside(roi.x + i % roi.width, roi.y + Math.floor(i / roi.width)) ? 255 : 0);
  const request = {
    version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-1', intentEpoch: 0, prompt: paidPatchPrompt(PROMPT, { kind: 'remove', width: roi.width, height: roi.height }),
    source: { id: 'source', role: 'source', name: 'Photo', ...photo }, mask: { id: 'mask', role: 'mask', name: 'Mask', ...encodeGeneralImagePixels(SIZE, SIZE, full)! },
    cropOnly: true, patchKind: 'remove', maskOrigin: 'engine', quality: 'low', maxCostMicros: 200_000,
    ...(core ? { softZone: encodeGeneralImagePixels(SIZE, SIZE, soft)! } : {}),
  };
  return { request, made: { prompt: PROMPT, roi, mask: onCrop(marks), ...(core ? { target: onCrop(core) } : {}) } };
}

async function posted(name: typeof SERVICES[number], request: ReturnType<typeof removal>['request']) {
  let body = '';
  const fetcher: typeof fetch = async (_url, init) => {
    if (init?.method !== 'POST') return new Response(JSON.stringify({ models: [{ name: `models/${name}` }], data: [{ id: 'gpt-image-1' }] }), { status: 200 });
    if (init.body instanceof FormData) {
      for (const [key, value] of init.body.entries()) body += `${key}=${typeof value === 'string' ? value : Buffer.from(await value.arrayBuffer()).toString('base64')}|`;
    } else body = String(init.body);
    return new Response('{}', { status: 400 });
  };
  const service = name === 'openai' ? createOpenAIImageService({ apiKey: 'fixture-key', fetcher, maxCostMicrosPerCall: 500_000 })
    : createGeminiFullFrameImageService({ model: name, apiKey: 'fixture-key', maxCostMicrosPerCall: 1_500_000, fetcher });
  const signal = new AbortController().signal;
  const imageService = (await service.status(signal))!;
  await service.imageEdit({ ...request, imageService } as unknown as GeneralImageServiceRequest, signal).catch(() => undefined);
  expect(body, `${name} posted nothing`).not.toBe('');
  return { body, style: removalMaskStyle(imageService) };
}

const bar = { x: 448, y: 484, width: 128, height: 40 };
const barMark = (grow: number) => box(bar.x, bar.y, bar.width, bar.height, grow);
const ell = (grow: number): Marks => { const a = box(400, 400, 24, 200, grow), b = box(400, 576, 200, 24, grow); return (x, y) => a(x, y) || b(x, y); };

describe('a second removal draft that would post the first request again', () => {
  it.each(SERVICES)('%s: the same mask on a larger crop posts the same body, and is a repeat', async name => {
    const first = removal(barMark(16), 32), second = removal(barMark(16), 48);
    const [a, b] = [await posted(name, first.request), await posted(name, second.request)];
    expect(b.body === a.body).toBe(true);
    expect(repeatsPaidRemovalRequest(first.made, second.made, a.style)).toBe(true);
  });

  it.each(SERVICES.flatMap(name => ([['bar', barMark], ['small box', (grow: number) => box(500, 500, 24, 20, grow)], ['L shape', ell]] as const)
    .flatMap(([shape, marks]) => [false, true].map(soft => [name, shape, soft, marks] as const))))('%s, %s, soft zone %s: a wider mask that posts the same body is a repeat', async (name, _shape, soft, marks) => {
    const core = soft ? marks(0) : undefined;
    const first = removal(marks(16), 32, core), second = removal(marks(32), 32, core);
    const [a, b] = [await posted(name, first.request), await posted(name, second.request)];
    const repeats = repeatsPaidRemovalRequest(first.made, second.made, a.style);
    if (a.body === b.body) expect(repeats).toBe(true);
    // Refused although the bodies differ: Nano Banana 3 told the same target, on a crop that only shows more around it.
    else expect(repeats).toBe(name === 'gemini-nano-banana-3' && soft);
  });
});
