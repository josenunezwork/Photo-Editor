import { describe, expect, it } from 'vitest';
import { removalMaskStyle } from '@/automationRuntime/generalImage/imageRouteAvailability';
import { repeatsPaidRemovalRequest } from '@/automationRuntime/generalImage/secondDraftRepeat';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { PAID_SECOND_TRY_REASONS, paidPatchPrompt } from '@/lib/automation/generalImage/paidPatchPrompt';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageServiceRequest } from '@/lib/automation/generalImage/types';
import { secondTryReasonOfRefusal } from '@/lib/automation/generalImage/paidRemovalBrief';
import { composePaidCarrierResult } from './composePaidCarrierResult';
import { createGeminiFullFrameImageService } from './geminiImageService';
import { createOpenAIImageService } from './openAIImageService';
import { parseImageRepeatAccept, withPostedImageRequests, type PostedImageRequests } from './postedImageRequests';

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

describe('a second removal draft that says what was wrong with the first', () => {
  it.each(SERVICES)('%s: every reason reaches the body it posts, within the same hold, so the same mask is no repeat', async name => {
    const first = removal(barMark(16), 32), bodies = [(await posted(name, first.request)).body];
    expect(bodies[0]).not.toContain('An earlier try');
    for (const reason of PAID_SECOND_TRY_REASONS) {
      const prompt = paidPatchPrompt(PROMPT, { kind: 'remove', secondTry: reason });
      const sentence = / An earlier try [^.]+\./u.exec(prompt)![0];
      // As the plug-in sends it: re-framed at the crop's size.
      const { body, style } = await posted(name, { ...first.request, prompt: paidPatchPrompt(prompt, { kind: 'remove', width: 192, height: 104 }) });
      expect(body).toContain(sentence);
      expect(repeatsPaidRemovalRequest(first.made, { ...first.made, prompt }, style)).toBe(false);
      bodies.push(body);
    }
    expect(new Set(bodies).size).toBe(PAID_SECOND_TRY_REASONS.length + 1);
  }, 60_000);
});

describe('the reason read from the carrier checks’ own refusal', () => {
  const width = 256, height = 256;
  const hash = (x: number, y: number) => { const value = Math.sin(x * 12.9898 + y * 78.233) * 43_758.5453; return value - Math.floor(value); };
  /** Smooth value noise with 20 px cells: texture enough to line up on. */
  const wall = (x: number, y: number) => {
    const x0 = Math.floor(x / 20), y0 = Math.floor(y / 20), a = x / 20 - x0, b = y / 20 - y0;
    const value = (hash(x0, y0) * (1 - a) + hash(x0 + 1, y0) * a) * (1 - b) + (hash(x0, y0 + 1) * (1 - a) + hash(x0 + 1, y0 + 1) * a) * b;
    return [60 + value * 140, 50 + value * 140, 40 + value * 140];
  };
  const inside = (x: number, y: number) => x >= 96 && x < 160 && y >= 96 && y < 160;
  const raster = (pixel: (x: number, y: number) => readonly number[]) => {
    const data = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) data.set([...pixel(x, y).map(Math.round), 255], (y * width + x) * 4);
    return data;
  };
  const refusalOf = (frame: Uint8Array) => {
    const source = raster((x, y) => inside(x, y) ? [250, 250, 250] : wall(x, y)), mask = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (inside(x, y)) mask.fill(255, (y * width + x) * 4, (y * width + x) * 4 + 4);
    try {
      composePaidCarrierResult({ source, frame, mask, width, height, target: { source, mask, width, height }, focus: null, fullFrame: true,
        gateMode: 'off', targetRects: null, regionalPatch: true, prompt: 'Remove the mark.' });
      return null;
    } catch (error) { return error as { reason?: string; message: string }; }
  };
  it.each([
    ['recoloured, not moved', (x: number, y: number) => [wall(x, y)[0]!, wall(x, y)[1]!, wall(x, y)[2]! + 27], 'tone-changed'],
    ['much darker, not moved', (x: number, y: number) => wall(x, y).map(value => value - 40), 'tone-changed'],
    // These two fail the same check, so neither may be called moved.
    ['moved', (x: number, y: number) => wall(x + 20, y), null],
    ['a little darker, not moved', (x: number, y: number) => wall(x, y).map(value => value - 15), null],
  ] as const)('%s', (_name, pixel, reason) => {
    const refusal = refusalOf(raster(pixel));
    expect(refusal?.reason).toBe('misaligned-candidate');
    for (const named of [true, false]) expect(secondTryReasonOfRefusal(refusal!.reason, named, refusal!.message)).toBe(reason);
  });
});

describe('the engine refuses an automatic second try whose final body it has just posted', () => {
  // A see-through patch in the crop makes Nano Banana 3 drop the tagged mask and describe a box in words, which a wider box does
  // not change. The device cannot foresee that, so its own check lets the second try through.
  const cutOut = (() => {
    const data = decodeGeneralImagePixels(photo)!;
    for (let y = 505; y < 515; y++) for (let x = 505; x < 515; x++) data[(y * SIZE + x) * 4 + 3] = 0;
    return encodeGeneralImagePixels(SIZE, SIZE, data)!;
  })();
  const markedBox = (grow: number) => removal(box(500, 500, 24, 20, grow), 32);

  it.each(['gemini-nano-banana-3', 'openai'] as const)('%s', async name => {
    const first = markedBox(16), second = name === 'openai' ? first : markedBox(32);
    if (name !== 'openai') expect(repeatsPaidRemovalRequest(first.made, second.made, 'target')).toBe(false);
    let posts = 0;
    const fetcher: typeof fetch = async (_url, init) => {
      if (init?.method !== 'POST') return new Response(JSON.stringify({ models: [{ name: `models/${name}` }], data: [{ id: 'gpt-image-1' }] }), { status: 200 });
      posts += 1;
      return new Response('{}', { status: 400 });
    };
    const service = name === 'openai' ? createOpenAIImageService({ apiKey: 'fixture-key', fetcher, maxCostMicrosPerCall: 500_000 })
      : createGeminiFullFrameImageService({ model: name, apiKey: 'fixture-key', maxCostMicrosPerCall: 1_500_000, fetcher });
    const signal = new AbortController().signal;
    const imageService = (await service.status(signal))!;
    const task: PostedImageRequests = new Map();
    const send = (made: ReturnType<typeof removal>, secondTry: boolean, posted = task, run = '') => withPostedImageRequests(posted, secondTry, () =>
      service.imageEdit({ ...made.request, source: { ...made.request.source, ...cutOut }, imageService } as unknown as GeneralImageServiceRequest, signal), run).catch((error: unknown) => error);

    expect(await send(first, false)).toMatchObject({ dispatch: 'sent' });
    expect(await send(second, true)).toMatchObject({ kind: 'input', dispatch: 'notSent', reason: 'repeated-request' });
    expect(posts).toBe(1);
    // Only a hash is kept.
    expect([...task.get('')!]).toEqual([expect.stringMatching(/^[0-9a-f]{64}$/u)]);
    // An ordinary repeat of another edit in the same run never clears the first edit's hash.
    const other = removal(ell(16), 32);
    expect(await send(other, false)).toMatchObject({ dispatch: 'sent' });
    expect(await send(other, false)).toMatchObject({ dispatch: 'sent' });
    expect(await send(second, true)).toMatchObject({ kind: 'input', dispatch: 'notSent', reason: 'repeated-request' });
    // A person's own repeat is always sent, and an older client (no run id) still refuses a repeat afterwards.
    expect(await send(second, false)).toMatchObject({ dispatch: 'sent' });
    expect(await send(second, true)).toMatchObject({ kind: 'input', dispatch: 'notSent', reason: 'repeated-request' });
    // A new explicit run (Try Again) starts fresh without clearing the earlier run's hashes.
    expect(await send(first, true, task, 'try-2')).toMatchObject({ dispatch: 'sent' });
    expect(await send(second, true, task, 'try-2')).toMatchObject({ kind: 'input', dispatch: 'notSent', reason: 'repeated-request' });
    expect(await send(first, true, task, '')).toMatchObject({ kind: 'input', dispatch: 'notSent', reason: 'repeated-request' });
    expect(await send(first, true, new Map())).toMatchObject({ dispatch: 'sent' });
    expect(posts).toBe(6);
  }, 60_000);

  it('parses repeats=refused and run=<id> on application/json in Accept, falling back cleanly for older callers', () => {
    expect(parseImageRepeatAccept(undefined)).toEqual({ refuseRepeat: false, run: '' });
    expect(parseImageRepeatAccept('application/json; repeats=refused')).toEqual({ refuseRepeat: true, run: '' });
    expect(parseImageRepeatAccept('application/json; run=0-1, application/json')).toEqual({ refuseRepeat: false, run: '0-1' });
    expect(parseImageRepeatAccept('application/x-ndjson, application/json; repeats=refused; run=try_2')).toEqual({ refuseRepeat: true, run: 'try_2' });
    expect(parseImageRepeatAccept('application/json; run=bad value; repeats=refused')).toEqual({ refuseRepeat: true, run: '' });
  });
});
