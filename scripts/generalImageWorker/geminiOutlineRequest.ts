import type { OutlineMapping, PaidOutlineRaster } from '@/lib/automation/generalImage/paidOutlineMatte';
import { readPng } from '../marketplaceBatch/sourceGuard';
import { geminiRegionalSourceJpeg } from './geminiEditInput';

/**
 * Pure request and reply shapes for the paid subject outline (a Nano Banana 3 cutout whose alpha only is used). No
 * network, no key, no clock: the service that sends this body lives elsewhere.
 */

/** Part of every outline cache key; bump it when the carrier, prompt or body changes what the model sees. */
export const GEMINI_OUTLINE_REVISION = 'outline-v1';
export const GEMINI_OUTLINE_MODEL = 'gemini-nano-banana-3';

export interface GeminiOutlineCanvas { readonly ratio: string; readonly width: number; readonly height: number }

/**
 * Nano Banana 3 1K canvases (aspect-ratio table of the image generation guide, read 2026-12-08; 3:2 = 1248x832 and
 * 4:5 = 895x1120 confirmed live). DUPLICATE of `NANO_BANANA_3_CANVASES` in `geminiImageService.ts` on the unlanded
 * cx/banana3 branch: once that lands, export the service's table and delete this copy. The test
 * "duplicates the service's Nano Banana 3 table" compares the two whenever the service has one.
 */
export const GEMINI_OUTLINE_NB3_1K_CANVASES: readonly GeminiOutlineCanvas[] = Object.freeze([
  { ratio: '1:1', width: 1024, height: 1024 }, { ratio: '2:3', width: 832, height: 1248 },
  { ratio: '3:2', width: 1248, height: 832 }, { ratio: '3:4', width: 864, height: 1152 },
  { ratio: '4:3', width: 1152, height: 864 }, { ratio: '4:5', width: 895, height: 1120 },
  { ratio: '5:4', width: 1120, height: 895 }, { ratio: '9:16', width: 756, height: 1344 },
  { ratio: '16:9', width: 1344, height: 756 }, { ratio: '21:9', width: 1493, height: 640 },
  { ratio: '1:4', width: 512, height: 2048 }, { ratio: '4:1', width: 2048, height: 512 },
  { ratio: '1:8', width: 352, height: 2816 }, { ratio: '8:1', width: 2816, height: 352 },
].map(canvas => Object.freeze(canvas)));

/** Largest aspect change admitted by stretching; beyond it the photo is padded instead (8%, per the design). */
export const GEMINI_OUTLINE_MAX_DISTORTION = 0.08;

export interface GeminiOutlinePlan extends OutlineMapping {
  readonly aspectRatio: string;
  /** `max(r, 1/r) - 1` for r = canvas ratio / source ratio. */
  readonly distortion: number;
}

/**
 * The nearest Nano Banana 3 1K canvas by aspect ratio. Within 8% the photo is resized to fill it (a slight anisotropic
 * stretch); otherwise it is fitted and the remainder filled by edge replication. Never a flat pad: a uniform band reads
 * to the model as a second backdrop.
 */
export function planGeminiOutlineCanvas(width: number, height: number): GeminiOutlinePlan {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1) throw new Error('planGeminiOutlineCanvas: invalid size.');
  const target = width / height;
  const closeness = (c: GeminiOutlineCanvas) => Math.abs(Math.log(c.width / c.height / target));
  const canvas = [...GEMINI_OUTLINE_NB3_1K_CANVASES].sort((a, b) => closeness(a) - closeness(b) || a.width * a.height - b.width * b.height)[0]!;
  const r = canvas.width / canvas.height / target;
  const distortion = Math.max(r, 1 / r) - 1;
  const base = { sourceWidth: width, sourceHeight: height, canvasWidth: canvas.width, canvasHeight: canvas.height, aspectRatio: canvas.ratio, distortion };
  if (distortion <= GEMINI_OUTLINE_MAX_DISTORTION) {
    return { ...base, mode: 'resize', content: { x: 0, y: 0, width: canvas.width, height: canvas.height } };
  }
  const scale = Math.min(canvas.width / width, canvas.height / height);
  const cw = Math.max(1, Math.min(canvas.width, Math.round(width * scale)));
  const chh = Math.max(1, Math.min(canvas.height, Math.round(height * scale)));
  return { ...base, mode: 'pad', content: { x: (canvas.width - cw) >> 1, y: (canvas.height - chh) >> 1, width: cw, height: chh } };
}

/**
 * Renders the canvas that is sent (opaque RGBA): the source resized into `content` (area average when shrinking,
 * bilinear when enlarging), the rest edge-replicated. Memory is the canvas plus two index rows, whatever the photo size.
 */
export function renderGeminiOutlineCarrier(source: PaidOutlineRaster, plan: OutlineMapping): PaidOutlineRaster {
  const { width: sw, height: sh, rgba } = source;
  if (sw !== plan.sourceWidth || sh !== plan.sourceHeight || rgba.length !== sw * sh * 4) throw new Error('renderGeminiOutlineCarrier: source does not match the plan.');
  const { canvasWidth: W, canvasHeight: H, content: { x: ox, y: oy, width: dw, height: dh } } = plan;
  const out = new Uint8Array(W * H * 4);
  const shrink = dw <= sw && dh <= sh;
  if (shrink) {
    const x0s = new Uint32Array(dw), x1s = new Uint32Array(dw);
    for (let x = 0; x < dw; x++) { x0s[x] = Math.floor(x * sw / dw); x1s[x] = Math.max(x0s[x]! + 1, Math.ceil((x + 1) * sw / dw)); }
    for (let y = 0; y < dh; y++) {
      const y0 = Math.floor(y * sh / dh), y1 = Math.max(y0 + 1, Math.ceil((y + 1) * sh / dh));
      for (let x = 0; x < dw; x++) {
        const x0 = x0s[x]!, x1 = x1s[x]!;
        let r = 0, g = 0, b = 0;
        for (let sy = y0; sy < y1; sy++) for (let p = (sy * sw + x0) * 4, end = (sy * sw + x1) * 4; p < end; p += 4) { r += rgba[p]!; g += rgba[p + 1]!; b += rgba[p + 2]!; }
        const count = (x1 - x0) * (y1 - y0), q = ((oy + y) * W + ox + x) * 4;
        out[q] = Math.round(r / count); out[q + 1] = Math.round(g / count); out[q + 2] = Math.round(b / count); out[q + 3] = 255;
      }
    }
  } else {
    for (let y = 0; y < dh; y++) {
      const fy = Math.max(0, Math.min(sh - 1, (y + 0.5) * sh / dh - 0.5)), y0 = Math.floor(fy), y1 = Math.min(sh - 1, y0 + 1), wy = fy - y0;
      for (let x = 0; x < dw; x++) {
        const fx = Math.max(0, Math.min(sw - 1, (x + 0.5) * sw / dw - 0.5)), x0 = Math.floor(fx), x1 = Math.min(sw - 1, x0 + 1), wx = fx - x0;
        const q = ((oy + y) * W + ox + x) * 4;
        for (let c = 0; c < 3; c++) {
          const top = rgba[(y0 * sw + x0) * 4 + c]! * (1 - wx) + rgba[(y0 * sw + x1) * 4 + c]! * wx;
          const bottom = rgba[(y1 * sw + x0) * 4 + c]! * (1 - wx) + rgba[(y1 * sw + x1) * 4 + c]! * wx;
          out[q + c] = Math.round(top * (1 - wy) + bottom * wy);
        }
        out[q + 3] = 255;
      }
    }
  }
  if (plan.mode === 'pad') {
    for (let y = 0; y < H; y++) {
      const cy = Math.max(oy, Math.min(oy + dh - 1, y));
      for (let x = 0; x < W; x++) {
        if (y >= oy && y < oy + dh && x >= ox && x < ox + dw) continue;
        const cx = Math.max(ox, Math.min(ox + dw - 1, x));
        out.copyWithin((y * W + x) * 4, (cy * W + cx) * 4, (cy * W + cx) * 4 + 4);
      }
    }
  }
  return { width: W, height: H, rgba: out };
}

/** The image guide's canvas-aligned cutout prompt, as the probes sent it. */
export function geminiOutlinePrompt(noun?: string): string {
  const clean = noun?.trim().toLowerCase() ?? '';
  const subject = /^[a-z][a-z -]{0,39}$/.test(clean) ? (clean.startsWith('the ') ? clean : `the ${clean}`) : 'the main product';
  return `Segment and extract only ${subject} onto a transparent background. Keep the object at its original canvas position, scale, lighting, and edge detail. Remove all other objects, shadows on the floor, and background.`;
}

export interface GeminiOutlineBody {
  readonly model: string;
  readonly input: readonly [{ readonly type: 'image'; readonly mime_type: 'image/jpeg'; readonly data: string }, { readonly type: 'text'; readonly text: string }];
  readonly store: false;
  readonly tools: readonly [];
  readonly generation_config: { readonly thinking_level: 'medium'; readonly tool_choice: 'none' };
  readonly response_format: {
    readonly type: 'image'; readonly mime_type: 'image/png'; readonly aspect_ratio: string;
    readonly image_size: '1K'; readonly background: 'transparent';
  };
}

/**
 * One untagged image (the carrier re-encoded as JPEG q92 from decoded pixels, so no metadata leaves) and the prompt.
 * No `max_output_tokens`: Nano Banana 3 rejects it.
 */
export function buildGeminiOutlineBody(input: { readonly carrier: PaidOutlineRaster; readonly plan: GeminiOutlinePlan; readonly noun?: string; readonly model?: string }): GeminiOutlineBody {
  const { carrier, plan } = input;
  if (carrier.width !== plan.canvasWidth || carrier.height !== plan.canvasHeight) throw new Error('buildGeminiOutlineBody: carrier is not the planned canvas.');
  const data = geminiRegionalSourceJpeg(carrier.rgba, carrier.width, carrier.height);
  if (data === null) throw new Error('buildGeminiOutlineBody: the carrier must be opaque.');
  return {
    model: input.model ?? GEMINI_OUTLINE_MODEL,
    input: [{ type: 'image', mime_type: 'image/jpeg', data }, { type: 'text', text: geminiOutlinePrompt(input.noun) }],
    store: false,
    tools: [],
    generation_config: { thinking_level: 'medium', tool_choice: 'none' },
    response_format: { type: 'image', mime_type: 'image/png', aspect_ratio: plan.aspectRatio, image_size: '1K', background: 'transparent' },
  };
}

export type GeminiOutlineReply =
  | { readonly status: 'image'; readonly raster: PaidOutlineRaster; readonly hasAlphaChannel: boolean }
  | { readonly status: 'no-image' | 'several-images' | 'not-png' | 'undecodable' };

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** Exactly one PNG image part (Interactions `steps[].content[]`, or legacy `outputs[]`), decoded to straight RGBA. */
export function parseGeminiOutlineReply(payload: unknown): GeminiOutlineReply {
  const images: { mime: unknown; data: unknown }[] = [];
  const visit = (item: unknown) => {
    if (item && typeof item === 'object' && (item as { type?: unknown }).type === 'image') {
      const { mime_type: mime, data } = item as { mime_type?: unknown; data?: unknown };
      images.push({ mime, data });
    }
  };
  if (payload && typeof payload === 'object') {
    const { steps, outputs } = payload as { steps?: unknown; outputs?: unknown };
    if (Array.isArray(steps)) for (const step of steps) {
      const content = step && typeof step === 'object' ? (step as { content?: unknown }).content : undefined;
      if (Array.isArray(content)) content.forEach(visit);
    }
    if (Array.isArray(outputs)) outputs.forEach(visit);
  }
  if (images.length === 0) return { status: 'no-image' };
  if (images.length > 1) return { status: 'several-images' };
  const [image] = images;
  if (image!.mime !== 'image/png' || typeof image!.data !== 'string') return { status: 'not-png' };
  const bytes = Buffer.from(image!.data, 'base64');
  if (bytes.length < 33 || PNG_SIGNATURE.some((v, i) => bytes[i] !== v)) return { status: 'not-png' };
  // IHDR colour type: 4 (grey + alpha) and 6 (RGBA) carry alpha; a tRNS chunk can also add it to the others.
  const colourType = bytes[25]!;
  const hasAlphaChannel = colourType === 4 || colourType === 6 || bytes.includes(Buffer.from('tRNS'));
  try {
    const png = readPng(bytes);
    return { status: 'image', hasAlphaChannel, raster: { width: png.width, height: png.height, rgba: new Uint8Array(png.data.buffer, png.data.byteOffset, png.data.byteLength) } };
  } catch {
    return { status: 'undecodable' };
  }
}
