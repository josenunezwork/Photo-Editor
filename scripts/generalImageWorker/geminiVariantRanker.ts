import { Buffer } from 'node:buffer';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { isRecord } from '@/lib/guards';
import type { GeneralImagePixels } from '@/lib/automation/generalImage/types';
import { boundedGeminiJson, geminiPlannerPricingReady, parseGeminiProviderUsage, upperGeminiModelCostMicros } from './geminiProviderRouting';
import type { ImageEditBestOfRankInput, ImageEditBestOfRanker, ImageEditBestOfRanking } from './imageEditBestOf';

/** A cheap Gemini vision pass orders best-of image renderings so only one reaches the expensive critic. */
export const GEMINI_VARIANT_RANKER_MODEL = 'gemini-3.8-flash';
export const GEMINI_VARIANT_RANKER_MAX_INPUT = 16_000;
export const GEMINI_VARIANT_RANKER_MAX_OUTPUT = 2048;
const ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/models/';
const PREVIEW_EDGE = 768;
const TILE_EDGE = 256;
const TILE_BAND = 6;
const TILE_CELL = 16;
const MAX_REQUEST_BYTES = 12 * 1024 * 1024;

export function geminiVariantRankerCeilingMicros(model = GEMINI_VARIANT_RANKER_MODEL, maxInputTokens = GEMINI_VARIANT_RANKER_MAX_INPUT, maxOutputTokens = GEMINI_VARIANT_RANKER_MAX_OUTPUT): number {
  return Math.ceil(upperGeminiModelCostMicros(model, maxInputTokens, maxOutputTokens) / 1000) * 1000;
}

export class GeminiVariantRankerError extends Error {
  constructor(readonly reason: string, readonly dispatch: 'notSent' | 'sent', readonly chargedMicros: number) { super(`Gemini variant ranking failed: ${reason}`); this.name = 'GeminiVariantRankerError'; }
}

const INSTRUCTIONS = 'You compare independent renderings of one requested photo edit. The SOURCE image is the unedited input; each CANDIDATE applies the same request. When an EDIT AREA view is supplied, white marks where editing was permitted. Rank every candidate from best to worst for: the requested change applied completely across the intended area; photographic realism of light, shadows, contact, reflections and color consistency with the scene; absence of artifacts such as smears, seams, halos, banding, warped geometry or invented text; and preservation of the subject identity, structure and detail the request did not ask to change. Judge only what is visible. The SOURCE TILE and CANDIDATE TILE views, when supplied, are native-resolution crops of one rectangle for judging edges, fringes, halos and texture. Return JSON with ranking as candidate numbers, best first, using each number exactly once, a one-sentence rationale, and edgeDefects with one boolean per candidate in candidate-number order, true when that candidate shows a visible halo, fringe or seam.';
const SCHEMA = { type: 'object', properties: { ranking: { type: 'array', items: { type: 'integer' } }, rationale: { type: 'string' }, edgeDefects: { type: 'array', items: { type: 'boolean' } } }, required: ['ranking', 'rationale'] };

interface Crop { readonly x: number; readonly y: number; readonly width: number; readonly height: number }

/** Local edits are judged on the padded edit-area bounds; broad edits on the whole frame. */
export function rankerViewCrop(width: number, height: number, mask: GeneralImagePixels | null): Crop {
  const whole = { x: 0, y: 0, width, height };
  if (!mask || mask.width !== width || mask.height !== height) return whole;
  const alpha = Buffer.from(mask.rgbaBase64, 'base64');
  if (alpha.length !== width * height * 4) return whole;
  let minX = width, minY = height, maxX = -1, maxY = -1;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (alpha[(y * width + x) * 4 + 3]! > 0) { if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y; }
  if (maxX < 0) return whole;
  const padX = Math.round((maxX - minX + 1) * 0.08) + 4, padY = Math.round((maxY - minY + 1) * 0.08) + 4;
  const x = Math.max(0, minX - padX), y = Math.max(0, minY - padY), right = Math.min(width, maxX + 1 + padX), bottom = Math.min(height, maxY + 1 + padY);
  return (right - x) * (bottom - y) >= 0.6 * width * height ? whole : { x, y, width: right - x, height: bottom - y };
}

/** Box-filtered crop and downscale to a bounded PNG preview. */
export function rankerPreviewPng(pixels: GeneralImagePixels, crop: Crop, edge = PREVIEW_EDGE, alphaAsWhite = false): string {
  const source = Buffer.from(pixels.rgbaBase64, 'base64');
  const scale = Math.min(1, edge / Math.max(crop.width, crop.height));
  const width = Math.max(1, Math.round(crop.width * scale)), height = Math.max(1, Math.round(crop.height * scale));
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    const y0 = crop.y + Math.floor(y * crop.height / height), y1 = Math.max(y0 + 1, crop.y + Math.floor((y + 1) * crop.height / height));
    for (let x = 0; x < width; x++) {
      const x0 = crop.x + Math.floor(x * crop.width / width), x1 = Math.max(x0 + 1, crop.x + Math.floor((x + 1) * crop.width / width));
      let r = 0, g = 0, b = 0, a = 0, n = 0;
      for (let sy = y0; sy < y1; sy++) for (let sx = x0; sx < x1; sx++) { const o = (sy * pixels.width + sx) * 4; r += source[o]!; g += source[o + 1]!; b += source[o + 2]!; a += source[o + 3]!; n++; }
      const o = (y * width + x) * 4;
      if (alphaAsWhite) { const v = Math.round(a / n); data[o] = v; data[o + 1] = v; data[o + 2] = v; data[o + 3] = 255; }
      else { data[o] = Math.round(r / n); data[o + 1] = Math.round(g / n); data[o + 2] = Math.round(b / n); data[o + 3] = Math.round(a / n); }
    }
  }
  return Buffer.from(encodeRgba8Png({ width, height, data })).toString('base64');
}

/**
 * Native-resolution tiles where the candidates disagree most: inside the band of TILE_BAND pixels either side of
 * the mask edge, or anywhere without a usable mask. Tiles are non-overlapping and clamped to the frame.
 */
export function rankerEdgeTiles(candidates: readonly GeneralImagePixels[], mask: GeneralImagePixels | null, count = 2, edge = TILE_EDGE): Crop[] {
  const first = candidates[0];
  if (!first || candidates.length < 2) return [];
  const { width, height } = first, pixels = width * height;
  const buffers = candidates.map(candidate => Buffer.from(candidate.rgbaBase64, 'base64'));
  if (buffers.some(buffer => buffer.length !== pixels * 4)) return [];
  const alpha = mask && mask.width === width && mask.height === height ? Buffer.from(mask.rgbaBase64, 'base64') : null;
  let band: Uint8Array | null = null;
  if (alpha && alpha.length === pixels * 4) {
    // Window counts of mask-inside pixels: a pixel is in the band when its window holds both inside and outside pixels.
    const rows = new Uint8Array(pixels);
    for (let y = 0; y < height; y++) {
      let run = 0;
      for (let x = 0; x < Math.min(width, TILE_BAND); x++) run += alpha[(y * width + x) * 4 + 3]! > 0 ? 1 : 0;
      for (let x = 0; x < width; x++) {
        if (x + TILE_BAND < width) run += alpha[(y * width + x + TILE_BAND) * 4 + 3]! > 0 ? 1 : 0;
        rows[y * width + x] = run;
        if (x - TILE_BAND >= 0) run -= alpha[(y * width + x - TILE_BAND) * 4 + 3]! > 0 ? 1 : 0;
      }
    }
    const columns = new Int32Array(width);
    for (let y = 0; y < Math.min(height, TILE_BAND); y++) for (let x = 0; x < width; x++) columns[x]! += rows[y * width + x]!;
    band = new Uint8Array(pixels); let any = false;
    for (let y = 0; y < height; y++) {
      if (y + TILE_BAND < height) for (let x = 0; x < width; x++) columns[x]! += rows[(y + TILE_BAND) * width + x]!;
      const spanY = Math.min(height - 1, y + TILE_BAND) - Math.max(0, y - TILE_BAND) + 1;
      for (let x = 0; x < width; x++) {
        const area = spanY * (Math.min(width - 1, x + TILE_BAND) - Math.max(0, x - TILE_BAND) + 1), inside = columns[x]!;
        if (inside > 0 && inside < area) { band[y * width + x] = 1; any = true; }
      }
      if (y - TILE_BAND >= 0) for (let x = 0; x < width; x++) columns[x]! -= rows[(y - TILE_BAND) * width + x]!;
    }
    if (!any) band = null;
  }
  const cellsX = Math.ceil(width / TILE_CELL), cellsY = Math.ceil(height / TILE_CELL), scores = new Float64Array(cellsX * cellsY);
  const k = buffers.length;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const index = y * width + x;
    if (band && !band[index]) continue;
    let variance = 0;
    for (let channel = 0; channel < 3; channel++) {
      let sum = 0, squares = 0;
      for (const buffer of buffers) { const value = buffer[index * 4 + channel]!; sum += value; squares += value * value; }
      variance += squares / k - (sum / k) ** 2;
    }
    scores[Math.floor(y / TILE_CELL) * cellsX + Math.floor(x / TILE_CELL)]! += variance;
  }
  const size = { width: Math.min(edge, width), height: Math.min(edge, height) }, tiles: Crop[] = [];
  const ranked = Array.from(scores.keys()).filter(cell => scores[cell]! > 0).sort((a, b) => scores[b]! - scores[a]! || a - b);
  for (const cell of ranked) {
    if (tiles.length >= count) break;
    const cx = (cell % cellsX) * TILE_CELL + TILE_CELL / 2, cy = Math.floor(cell / cellsX) * TILE_CELL + TILE_CELL / 2;
    const tile = { x: Math.min(width - size.width, Math.max(0, Math.round(cx - size.width / 2))), y: Math.min(height - size.height, Math.max(0, Math.round(cy - size.height / 2))), ...size };
    if (tiles.every(other => tile.x >= other.x + other.width || other.x >= tile.x + tile.width || tile.y >= other.y + other.height || other.y >= tile.y + tile.height)) tiles.push(tile);
  }
  return tiles;
}

export function parseGeminiVariantRanking(value: unknown, count: number): { order: number[]; rationale: string; edgeDefects?: boolean[] } | null {
  if (!isRecord(value) || !Array.isArray(value.ranking) || value.ranking.length !== count || typeof value.rationale !== 'string') return null;
  const order = value.ranking.map(item => typeof item === 'number' && Number.isSafeInteger(item) ? item - 1 : -1);
  if (!order.every(index => index >= 0 && index < count) || new Set(order).size !== count) return null;
  const edgeDefects = Array.isArray(value.edgeDefects) && value.edgeDefects.length === count && value.edgeDefects.every(item => typeof item === 'boolean') ? value.edgeDefects as boolean[] : undefined;
  return { order, rationale: value.rationale.slice(0, 400), ...(edgeDefects ? { edgeDefects } : {}) };
}

export interface GeminiVariantRankerOptions {
  readonly apiKey: string;
  readonly fetcher?: typeof fetch;
  readonly model?: string;
  readonly maxInputTokens?: number;
  readonly maxOutputTokens?: number;
}

/**
 * countTokens bounds the input before the one paid generateContent; a failed or ambiguous answer never retries.
 * An over-bound count with edge tiles is counted once more without them (counting is free) before refusing.
 */
export function createGeminiVariantRanker(options: GeminiVariantRankerOptions): ImageEditBestOfRanker {
  const key = options.apiKey.trim(), fetcher = options.fetcher ?? fetch, model = options.model ?? GEMINI_VARIANT_RANKER_MODEL;
  const maxInputTokens = options.maxInputTokens ?? GEMINI_VARIANT_RANKER_MAX_INPUT, maxOutputTokens = options.maxOutputTokens ?? GEMINI_VARIANT_RANKER_MAX_OUTPUT;
  const ceilingMicros = geminiVariantRankerCeilingMicros(model, maxInputTokens, maxOutputTokens);
  return {
    ceilingMicros,
    async rank(input: ImageEditBestOfRankInput, signal: AbortSignal, deadlineAt: number): Promise<ImageEditBestOfRanking> {
      const refuse = (reason: string) => new GeminiVariantRankerError(reason, 'notSent', 0);
      if (!key || !geminiPlannerPricingReady()) throw refuse('pricing-or-key-unavailable');
      if (input.candidates.length < 2 || input.candidates.length > 3 || input.candidates.some(candidate => candidate.width !== input.source.width || candidate.height !== input.source.height)) throw refuse('candidates-invalid');
      const crop = rankerViewCrop(input.source.width, input.source.height, input.mask);
      // Tiles add detail only when the crop view is downscaled; a native crop already shows every pixel.
      const native = Math.max(crop.width, crop.height) <= PREVIEW_EDGE;
      const tiles = native ? [] : rankerEdgeTiles(input.candidates, input.mask);
      const build = (withTiles: readonly Crop[]) => {
        const parts: Record<string, unknown>[] = [{ text: JSON.stringify({ request: input.prompt.slice(0, 2000), candidates: input.candidates.length, view: crop.width === input.source.width && crop.height === input.source.height ? 'whole frame' : 'edit area crop', crop, ...(withTiles.length ? { tiles: withTiles } : {}) }) }];
        parts.push({ text: 'SOURCE' }, { inlineData: { mimeType: 'image/png', data: rankerPreviewPng(input.source, crop) } });
        if (input.mask) parts.push({ text: 'EDIT AREA' }, { inlineData: { mimeType: 'image/png', data: rankerPreviewPng(input.mask, crop, 384, true) } });
        input.candidates.forEach((candidate, index) => parts.push({ text: `CANDIDATE ${index + 1}` }, { inlineData: { mimeType: 'image/png', data: rankerPreviewPng(candidate, crop) } }));
        withTiles.forEach((tile, index) => {
          parts.push({ text: `SOURCE TILE ${index + 1}` }, { inlineData: { mimeType: 'image/png', data: rankerPreviewPng(input.source, tile, TILE_EDGE) } });
          input.candidates.forEach((candidate, number) => parts.push({ text: `CANDIDATE ${number + 1} TILE ${index + 1}` }, { inlineData: { mimeType: 'image/png', data: rankerPreviewPng(candidate, tile, TILE_EDGE) } }));
        });
        return {
          contents: [{ role: 'user', parts }], systemInstruction: { parts: [{ text: INSTRUCTIONS }] },
          generationConfig: { responseFormat: { text: { mimeType: 'APPLICATION_JSON', schema: SCHEMA } }, maxOutputTokens, thinkingConfig: { thinkingLevel: 'LOW', includeThoughts: false } },
          serviceTier: 'standard', store: false,
        };
      };
      const headers = { 'x-goog-api-key': key, 'Content-Type': 'application/json' };
      const timed = () => AbortSignal.any([signal, AbortSignal.timeout(Math.max(1, deadlineAt - Date.now()))]);
      const counted = async (body: ReturnType<typeof build>) => {
        let count: unknown;
        try {
          const response = await fetcher(`${ENDPOINT}${model}:countTokens`, { method: 'POST', headers, body: JSON.stringify({ generateContentRequest: { model: `models/${model}`, ...body } }), redirect: 'error', signal: timed() });
          if (!response.ok) { await response.body?.cancel(); throw new Error('count unavailable'); }
          count = await boundedGeminiJson(response, 65_536);
        } catch { throw refuse('count-unavailable'); }
        if (!isRecord(count) || !Number.isSafeInteger(count.totalTokens)) throw refuse('input-over-bound');
        return count.totalTokens as number;
      };
      let tiled = tiles.length > 0, body = build(tiles), serialized = JSON.stringify(body);
      if (tiled && Buffer.byteLength(serialized) > MAX_REQUEST_BYTES) { tiled = false; body = build([]); serialized = JSON.stringify(body); }
      if (Buffer.byteLength(serialized) > MAX_REQUEST_BYTES) throw refuse('request-too-large');
      let tokens = await counted(body);
      if (tokens > maxInputTokens && tiled) {
        if (signal.aborted || Date.now() >= deadlineAt) throw refuse('deadline');
        body = build([]); serialized = JSON.stringify(body); tokens = await counted(body);
      }
      if (tokens > maxInputTokens) throw refuse('input-over-bound');
      if (signal.aborted || Date.now() >= deadlineAt) throw refuse('deadline');
      let payload: unknown;
      try {
        const response = await fetcher(`${ENDPOINT}${model}:generateContent`, { method: 'POST', headers, body: serialized, redirect: 'error', signal: timed() });
        if (!response.ok) { await response.body?.cancel(); throw new GeminiVariantRankerError(`http-${response.status}`, 'sent', ceilingMicros); }
        payload = await boundedGeminiJson(response);
      } catch (error) {
        if (error instanceof GeminiVariantRankerError) throw error;
        throw new GeminiVariantRankerError('transport', 'sent', ceilingMicros);
      }
      const usage = isRecord(payload) && payload.modelVersion === model ? parseGeminiProviderUsage(payload.usageMetadata, model, maxInputTokens, maxOutputTokens) : null;
      const charged = usage ? Math.min(ceilingMicros, usage.estimatedCostMicros) : ceilingMicros;
      const fail = (reason: string) => new GeminiVariantRankerError(reason, 'sent', charged);
      if (!usage) throw fail('usage-invalid');
      if (!isRecord(payload) || !Array.isArray(payload.candidates) || payload.candidates.length !== 1 || !isRecord(payload.candidates[0])) throw fail('response-invalid');
      const candidate = payload.candidates[0];
      if (candidate.finishReason !== 'STOP' || !isRecord(candidate.content) || !Array.isArray(candidate.content.parts)) throw fail('response-incomplete');
      const text = candidate.content.parts.flatMap(part => isRecord(part) && part.thought !== true && typeof part.text === 'string' ? [part.text] : []).join('');
      let parsed: unknown;
      try { parsed = JSON.parse(text) as unknown; } catch { throw fail('invalid-json'); }
      const ranking = parseGeminiVariantRanking(parsed, input.candidates.length);
      if (!ranking) throw fail('invalid-ranking');
      return { order: ranking.order, rationale: ranking.rationale, chargedMicros: charged, costStatus: 'reported', ...(ranking.edgeDefects ? { edgeDefects: ranking.edgeDefects } : {}) };
    },
  };
}
