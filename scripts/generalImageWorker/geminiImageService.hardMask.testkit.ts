import { expect, vi } from 'vitest';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { buildRemovalZone } from '@/lib/automation/generalImage/paidMarkFootprint';
import { encodePasteZone, PASTE_ZONE, PASTE_ZONE_SHADOW } from '@/lib/automation/generalImage/pasteZone';
import {
  GENERAL_IMAGE_PROTOCOL,
  type GeneralImageAsset,
  type GeneralImageServiceRequest,
} from '@/lib/automation/generalImage/types';
import { decodePngPixels } from '@/lib/image/pngDecoder';
import type { PaidPatchKind } from '@/lib/automation/generalImage/paidPatchPrompt';
import {
  createGeminiFullFrameImageService,
  GEMINI_IMAGE_LITE_MIN_RESERVATION_MICROS as liteCap,
  GEMINI_IMAGE_LITE_MODEL,
  GEMINI_IMAGE_MIN_RESERVATION_MICROS as cap,
  type GeminiImageModel,
  type GeminiImageServiceOptions,
} from './geminiImageService';
import { paidPatchPrompt } from './paidPatchPrompt';
import { PNG } from 'pngjs';
import { cpuBudgetMs } from '@/test/cpuBudget';

const LIMIT_MS = cpuBudgetMs(60_000);

const NB3 = 'gemini-nano-banana-3';
const signal = () => new AbortController().signal;
type Mark = Readonly<{ x: number; y: number; w: number; h: number }>;
type Part = { type: string; text?: string; mime_type?: string; data?: string; annotations?: { type: string; reference_type: string }[] };
type Body = { model: string; input: Part[]; generation_config: Record<string, unknown>; response_format: Record<string, unknown> };

function photo(width: number, height: number, marks: readonly Mark[], opaque = true): { rgba: Uint8Array; mask: Uint8Array } {
  const rgba = new Uint8Array(width * height * 4), mask = new Uint8Array(rgba.length);
  let seed = 12345;
  const noise = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return (seed % 7) - 3; };
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const light = 110 + 60 * (x / width) + 20 * Math.sin(y / 37), grain = 10 * Math.sin(y / 3 + Math.sin(x / 41) * 2);
    rgba.set([light + grain + noise(), light * 0.8 + grain + noise(), light * 0.55 + noise(), 255].map(v => Math.max(0, Math.min(255, Math.round(v)))), (y * width + x) * 4);
  }
  for (const m of marks) for (let y = m.y; y < m.y + m.h; y++) for (let x = m.x; x < m.x + m.w; x++) {
    rgba.set([220, 30, 40, 255], (y * width + x) * 4);
    mask[(y * width + x) * 4 + 3] = 255;
  }
  if (!opaque) for (let i = 3; i < rgba.length; i += 4 * 997) rgba[i] = 200;
  return { rgba, mask };
}
const asset = (role: 'source' | 'mask' | 'soft-zone', width: number, height: number, bytes: Uint8Array) =>
  ({ ...encodeGeneralImagePixels(width, height, bytes)!, id: role, name: role, role: role === 'soft-zone' ? 'mask' : role }) as GeneralImageAsset;

interface Run { readonly body: Body | null; readonly revision: string; readonly result: Awaited<ReturnType<ReturnType<typeof createGeminiFullFrameImageService>['imageEdit']>> | null; readonly error: unknown }
async function run(options: {
  model?: GeminiImageModel; mode?: GeminiImageServiceOptions['regionalMask']; kind?: PaidPatchKind; size?: { width: number; height: number };
  marks?: readonly Mark[]; opaque?: boolean; respond?: (body: Body) => Response | Promise<Response>; extra?: Partial<GeneralImageServiceRequest>;
}): Promise<Run> {
  const model = options.model ?? NB3, { width, height } = options.size ?? { width: 1400, height: 1000 };
  const marks = options.marks ?? [{ x: 640, y: 460, w: 90, h: 50 }];
  const lite = model === GEMINI_IMAGE_LITE_MODEL;
  let body: Body | null = null;
  const fetcher = vi.fn<typeof fetch>(async (_url, init) => {
    if (init?.method !== 'POST') return new Response(JSON.stringify({ models: [{ name: `models/${model}` }] }), { status: 200 });
    body = JSON.parse(String(init.body)) as Body;
    return options.respond ? options.respond(body) : new Response('{}', { status: 400 });
  });
  const adapter = createGeminiFullFrameImageService({ model, apiKey: 'local-test-key', maxCostMicrosPerCall: lite ? liteCap : cap, fetcher,
    ...(lite ? { imageSize: '1K' as const } : {}), ...(options.mode ? { regionalMask: options.mode } : {}) });
  const imageService = await adapter.status(signal());
  const kind = options.kind ?? 'remove';
  const source = options.extra?.source, mask = options.extra?.mask;
  const drawnPixels = () => {
    const fixture = photo(width, height, marks, options.opaque ?? true);
    return { source: asset('source', width, height, fixture.rgba), mask: asset('mask', width, height, fixture.mask) };
  };
  const pixels = source !== undefined && mask !== undefined ? { source, mask } : drawnPixels();
  let result: Run['result'] = null, error: unknown = null;
  try {
    result = await adapter.imageEdit({ version: GENERAL_IMAGE_PROTOCOL, taskId: `hm-${kind}`, intentEpoch: 0,
      prompt: kind === 'add-integrate' ? 'a matte black recessed door handle' : paidPatchPrompt('the surface continuing unbroken where the red sticker was', { kind, width: 1024, height: 1024 }),
      ...pixels,
      imageService, cropOnly: true, quality: 'low', patchKind: kind, maxCostMicros: cap, ...options.extra }, signal());
  } catch (caught) { error = caught; }
  return { body, revision: imageService.executionRevision, result, error };
}
const images = (body: Body) => body.input.filter(part => part.type === 'image');

  type Rgb = readonly [number, number, number];
  type Test = (x: number, y: number) => boolean;
  const size = { width: 2000, height: 2000 };
  const TARGET: Rgb = [200, 40, 50], NEIGHBOUR: Rgb = [250, 240, 120], PRODUCT: Rgb = [30, 120, 60];
  const box = (x0: number, y0: number, x1: number, y1: number): Test => (x, y) => x >= x0 && x < x1 && y >= y0 && y < y1;
  const target = box(900, 900, 1100, 1040), beside = box(1130, 900, 1260, 1036), above = box(900, 734, 1100, 870);
  const nothing: Test = () => false;
  const below = (strength: number, length: number, soft = 10, slant = 0) => (x: number, y: number) => {
    const u = x - slant * Math.max(0, y - 1040), d = Math.max(905 - u, u - 1094, 1000 - y, y - 1039 - length);
    return strength * Math.max(0, Math.min(1, 0.5 - d / soft));
  };
  function drawn(objects: readonly (readonly [Test, Rgb])[], protectedPart: Test = nothing, core: Test = target, shade: (x: number, y: number) => number = () => 0, measured = true, { width, height } = size, relief: (x: number, y: number) => number = () => 0) {
    const rgba = new Uint8Array(width * height * 4), plane = (test: Test) => Uint8Array.from({ length: width * height }, (_, i) => test(i % width, Math.floor(i / width)) ? 1 : 0);
    let seed = 12345;
    const noise = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return (seed % 7) - 3; };
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const n = noise(), light = 170 + 30 * (x / width) + relief(x, y);
      rgba.set(target(x, y) ? [...TARGET, 255] : [...objects.find(([on]) => on(x, y))?.[1] ?? [light + n, light - 10 + n, light - 25 + n].map(v => Math.round(v * (1 - shade(x, y)))), 255], (y * width + x) * 4);
    }
    const zone = buildRemovalZone({ width, height, core: plane(target), castShadow: measured ? plane((x, y) => !target(x, y) && shade(x, y) > 0.01) : null, solidProduct: null, plaques: plane(protectedPart), people: null, relightPer1024Px: 100 })!;
    const mask = new Uint8Array(rgba.length), picture = new Uint8Array(rgba.length), labels = new Uint8Array(width * height);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const i = y * width + x, at = (y - zone.roi.y) * zone.roi.width + x - zone.roi.x, within = x >= zone.roi.x && x < zone.roi.x + zone.roi.width && y >= zone.roi.y && y < zone.roi.y + zone.roi.height;
      const write = within && zone.zone[at], keep = within && zone.protect[at], on = core(x, y);
      if (write) mask.fill(255, i * 4, i * 4 + 4);
      picture.set([on ? 255 : 0, keep ? 255 : 0, 0, 255], i * 4);
      labels[i] = keep ? PASTE_ZONE.protected : (on ? PASTE_ZONE.target : 0) | (!write ? 0 : zone.shadow?.[at] ? PASTE_ZONE_SHADOW : PASTE_ZONE.write);
    }
    const photo = { source: asset('source', width, height, rgba), mask: asset('mask', width, height, mask) };
    const softZone = encodeGeneralImagePixels(width, height, picture)!, pasteZone = encodePasteZone(labels, width, height)!;
    const send = async (zones: Partial<GeneralImageServiceRequest>, mode: GeminiImageServiceOptions['regionalMask'] = 'hard-mask') => {
      const { body } = await run({ mode, extra: { ...photo, ...zones } });
      expect(body).not.toBeNull();
      return body!;
    };
    const shadowLeft = async () => {
      const today = await send({}), body = await send({ pasteZone });
      expect(tagged(body)).toBe(true);
      const [base, sent] = await Promise.all(images(body).map(part => decodePngPixels(Buffer.from(part.data!, 'base64'))));
      let first = 0;
      while (!TARGET.every((value, c) => base!.data[first * 4 + c] === value)) first++;
      const left = 900 - first % base!.width, top = 900 - Math.floor(first / base!.width);
      let out = 0, shadow = 0;
      for (let i = 0; i < base!.width * base!.height; i++) {
        const x = left + i % base!.width, y = top + Math.floor(i / base!.width);
        if (target(x, y) || shade(x, y) <= 0.01) continue;
        shadow++;
        if (!sent!.data[i * 4]) out++;
      }
      return { shadow, out, asToday: JSON.stringify(body) === JSON.stringify(today) };
    };
    const edited = async (zone: GeneralImageServiceRequest['pasteZone']) => {
      let sentMask = '';
      const respond = async (body: Body) => {
        const parts = images(body);
        sentMask = parts[1]!.data!;
        const [base, mask] = await Promise.all(parts.map(part => decodePngPixels(Buffer.from(part.data!, 'base64'))));
        let first = 0;
        while (!TARGET.every((value, c) => base!.data[first * 4 + c] === value)) first++;
        const left = 900 - first % base!.width, top = 900 - Math.floor(first / base!.width), reply = base!.data.slice();
        for (let i = 0; i < base!.width * base!.height; i++) if (mask!.data[i * 4]) {
          const light = 170 + 30 * ((left + i % base!.width) / width) + relief(left + i % base!.width, top + Math.floor(i / base!.width));
          reply.set([light, light - 10, light - 25].map(Math.round), i * 4);
        }
        return Response.json({ status: 'completed', model: body.model, usage: { total_input_tokens: 2600, total_output_tokens: 1200, total_thought_tokens: 90, total_tokens: 3890,
          input_tokens_by_modality: [{ modality: 'text', tokens: 400 }, { modality: 'image', tokens: 2200 }], output_tokens_by_modality: [{ modality: 'image', tokens: 1200 }] },
        steps: [{ type: 'model_output', content: [{ type: 'image', mime_type: 'image/png', data: PNG.sync.write(Object.assign(new PNG({ width: base!.width, height: base!.height }), { data: Buffer.from(reply) })).toString('base64') }] }] });
      };
      const { result, error } = await run({ mode: 'hard-mask', respond, extra: { ...photo, pasteZone: zone } });
      return { sentMask, refused: error instanceof Error ? error.message : null, tight: result?.measurements.hardMaskTight };
    };
    const unmeasured = encodePasteZone(labels.map(label => label === PASTE_ZONE_SHADOW ? PASTE_ZONE.write : label), width, height)!;
    return { ...photo, softZone, pasteZone, unmeasured, send, shadowLeft, edited };
  }
  const tagged = (body: Body) => images(body).some(part => part.annotations);
  async function under(body: Body) {
    expect(tagged(body)).toBe(true);
    const [base, mask] = await Promise.all(images(body).map(part => decodePngPixels(Buffer.from(part.data!, 'base64'))));
    const on = (rgb: Rgb) => {
      let pixels = 0, white = 0;
      for (let i = 0; i < base!.data.length; i += 4) if (rgb.every((value, c) => base!.data[i + c] === value)) { pixels++; if (mask!.data[i]) white++; }
      return { pixels, white };
    };
    let white = 0;
    for (let i = 0; i < mask!.data.length; i += 4) if (mask!.data[i]) white++;
    return { white, target: on(TARGET), neighbour: on(NEIGHBOUR), product: on(PRODUCT) };
  }

export { LIMIT_MS, photo, run, images, size, NEIGHBOUR, PRODUCT, box, target, beside, above, nothing, below, drawn, tagged, under };
export type { Body };
