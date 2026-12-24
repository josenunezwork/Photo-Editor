import { encodePasteZone, PASTE_ZONE } from '@/lib/automation/generalImage/pasteZone';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import {
  GENERAL_IMAGE_PROTOCOL,
  type GeneralImageAsset,
  type GeneralImageServiceRequest,
  type GeneralImageServiceResult,
} from '@/lib/automation/generalImage/types';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { decodePngPixels } from '@/lib/image/pngDecoder';
import { createGeminiFullFrameImageService } from './geminiImageService';
import { createOpenAIImageService } from './openAIImageService';

// A removal may be written over a wider area than the mask it was sent with (ADR 0228). That area is for the worker
// alone: were it to reach the crop, the mask, the image size or the quote, more of the photo would leave the device and
// more money would be held than the person agreed to.
const CAP = 500_000;
export interface Box { readonly x: number; readonly y: number; readonly w: number; readonly h: number }
export const inside = (box: Box, x: number, y: number) => x >= box.x && x < box.x + box.w && y >= box.y && y < box.y + box.h;
/** A red mark and the green-tinted shadow on its right; the sent mask stops inside the shadow, as a search box does. */
export const MARK: Box = { x: 640, y: 460, w: 90, h: 50 }, SHADOW_FROM = 680, SENT: Box = { x: 630, y: 450, w: 84, h: 70 }, WIDE: Box = { x: 630, y: 450, w: 112, h: 70 };
/** A strip of the sent mask the paste-back must leave alone (a part the target leaves out). */
export const HELD: Box = { x: 640, y: 460, w: 10, h: 50 };
/** A grey cast shadow below the mark, past every zone, and how far the worker may follow it. */
export const CAST: Box = { x: 655, y: 505, w: 36, h: 30 }, SHADE = 0.42, REACH: Box = { x: 560, y: 380, w: 250, h: 210 };
/** The reply: what was sent, with every mark and shadow pixel filled from a clean one on its left, past the edge the resize mixed, and the cast shadow lit again. */
async function answer(png: Buffer): Promise<string> {
  const base = await decodePngPixels(png);
  const EDGE = 8;
  for (let y = 0; y < base.height; y++) {
    const at = (x: number) => (y * base.width + x) * 4;
    const marked = Array.from({ length: base.width }, (_, x) => base.data[at(x)]! > base.data[at(x) + 1]! + 70 || base.data[at(x)]! < base.data[at(x) + 1]!);
    for (let x = 1; x < base.width; x++) {
      if (marked.slice(Math.max(0, x - EDGE), x + EDGE + 1).includes(true)) base.data.copyWithin(at(x), at(x - 1), at(x));
      else if (base.data[at(x)]! < 75) for (let c = 0; c < 3; c++) base.data[at(x) + c] = Math.round(base.data[at(x) + c]! / SHADE);
    }
  }
  return Buffer.from(encodeRgba8Png(base)).toString('base64');
}
interface Call { readonly sent: string; readonly result: GeneralImageServiceResult }
/** A photo of this size; the mark, its boxes and the crop are the same at every size. */
export function scene(width: number, height: number) {
  const plane = (paint: (x: number, y: number) => readonly [number, number, number, number]) => {
    const rgba = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) rgba.set(paint(x, y), (y * width + x) * 4);
    return rgba;
  };
  let seed = 12345;
  const noise = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return (seed % 7) - 3; };
  const source = plane((x, y) => {
    const light = 110 + 60 * (x / width) + 20 * Math.sin(y / 37), grain = 10 * Math.sin(y / 3 + Math.sin(x / 41) * 2) + noise();
    const surface = [Math.round(light + grain), Math.round(light * 0.8 + grain), Math.round(light * 0.55 + grain), 255] as const;
    if (inside(CAST, x, y)) return [surface[0] * SHADE, surface[1] * SHADE, surface[2] * SHADE, 255];
    return !inside(MARK, x, y) ? surface : x < SHADOW_FROM ? [220, 30, 40, 255] : [surface[1] - 2, surface[1], surface[2], 255];
  });
  const asset = (role: 'source' | 'mask', rgba: Uint8Array) => ({ ...encodeGeneralImagePixels(width, height, rgba)!, id: role, name: role, role }) as GeneralImageAsset;
  const photo = asset('source', source), mask = asset('mask', plane((x, y) => inside(SENT, x, y) ? [255, 255, 255, 255] : [0, 0, 0, 0]));
  const softZone = (paste: ((x: number, y: number) => boolean) | null) => encodeGeneralImagePixels(width, height,
    plane((x, y) => [inside(MARK, x, y) && x < SHADOW_FROM ? 255 : 0, 0, paste?.(x, y) ? 255 : 0, 255]))!;

  const pasteZone = (paste: (x: number, y: number) => boolean) => encodePasteZone(Uint8Array.from({ length: width * height }, (_, i) => {
    const x = i % width, y = Math.floor(i / width);
    return (inside(MARK, x, y) && x < SHADOW_FROM ? PASTE_ZONE.target : 0) | (paste(x, y) ? PASTE_ZONE.write : inside(REACH, x, y) && !inside(WIDE, x, y) ? PASTE_ZONE.follow : 0);
  }), width, height)!;
  async function send(provider: 'gemini' | 'openai', zones: Pick<GeneralImageServiceRequest, 'softZone' | 'pasteZone'>): Promise<Call> {
    let sent = '';
    const fetcher = (async (_url: unknown, init?: RequestInit) => {
      if (init?.method !== 'POST') return Response.json({ models: [{ name: 'models/gemini-nano-banana-3' }] });
      if (provider === 'openai') {
        const form = init.body instanceof FormData ? init.body : await new Response(init.body, { headers: init.headers }).formData(), parts: string[] = [];
        for (const [name, entry] of form.entries()) parts.push(`${name}=${typeof entry === 'string' ? entry : Buffer.from(await entry.arrayBuffer()).toString('base64')}`);
        sent = parts.join('\n');
        return Response.json({ data: [{ b64_json: await answer(Buffer.from(await (form.get('image[]') as Blob).arrayBuffer())) }] });
      }
      sent = String(init.body);
      const body = JSON.parse(sent) as { model: string; input: { type: string; data?: string }[] };
      return Response.json({ status: 'completed', model: body.model, usage: { total_input_tokens: 2600, total_output_tokens: 1200, total_thought_tokens: 90, total_tokens: 3890,
        input_tokens_by_modality: [{ modality: 'text', tokens: 400 }, { modality: 'image', tokens: 2200 }], output_tokens_by_modality: [{ modality: 'image', tokens: 1200 }] },
      steps: [{ type: 'model_output', content: [{ type: 'image', mime_type: 'image/png', data: await answer(Buffer.from(body.input.find(part => part.type === 'image')!.data!, 'base64')) }] }] });
    }) as typeof fetch;
    const signal = new AbortController().signal;
    const gemini = provider === 'gemini' ? createGeminiFullFrameImageService({ model: 'gemini-nano-banana-3', apiKey: 'fixture-key', maxCostMicrosPerCall: CAP, regionalMask: 'hard-mask', fetcher }) : null;
    const request: GeneralImageServiceRequest = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'paste-zone', intentEpoch: 0, prompt: 'the red sticker', source: photo, mask,
      ...zones, cropOnly: true, quality: 'low', patchKind: 'remove', maxCostMicros: CAP, ...(gemini ? { imageService: await gemini.status(signal) } : {}) };
    const service = gemini ?? createOpenAIImageService({ apiKey: 'fixture-key', maxCostMicrosPerCall: CAP, fetcher });
    const result = await service.imageEdit(request, signal);
    return { sent, result };
  }
  const changed = (pixels: Uint8Array, box: Box, within: (x: number, y: number) => boolean) => {
    let count = 0;
    for (let y = box.y; y < box.y + box.h; y++) for (let x = box.x; x < box.x + box.w; x++) {
      const at = (y * width + x) * 4;
      if (within(x, y) && (pixels[at] !== source[at] || pixels[at + 1] !== source[at + 1] || pixels[at + 2] !== source[at + 2])) count++;
    }
    return count;
  };
  return { softZone, pasteZone, send, changed };
}
