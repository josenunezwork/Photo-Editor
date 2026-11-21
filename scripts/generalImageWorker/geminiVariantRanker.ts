import { runWorkerRaster } from './computePool';
import { Buffer } from 'node:buffer';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { isRecord } from '@/lib/guards';
import type { GeneralImagePixels } from '@/lib/automation/generalImage/types';
import { boundedGeminiJson, geminiPlannerPricingReady, parseGeminiProviderUsage, upperGeminiModelCostMicros } from './geminiProviderRouting';
import type { ImageEditBestOfRankInput, ImageEditBestOfRanker, ImageEditBestOfRanking } from './imageEditBestOf';
import { GEMINI_LATEST_MODEL } from '@/lib/automation/provider/providerDefaults';

/** A bounded Gemini vision pass orders best-of image renderings so only one reaches the critic; it runs the newest Gemini model. */
export const GEMINI_VARIANT_RANKER_MODEL = GEMINI_LATEST_MODEL;
export const GEMINI_VARIANT_RANKER_MAX_INPUT = 16_000;
export const GEMINI_VARIANT_RANKER_MAX_OUTPUT = 2048;
const ENDPOINT = 'https://generativelanguage.googleapis.com/v1/models/';
const PREVIEW_EDGE = 768;
const TILE_EDGE = 256;
const TILE_BAND = 6;
const TILE_CELL = 16;
/** A changed pixel for change tiles uses the best-of measurement threshold; clusters need this many per cell. */
const CHANGE_DELTA = 6;
const CHANGE_CELL_MIN = 4;
const CHANGE_CLEARANCE = 24;
const MAX_REQUEST_BYTES = 12 * 1024 * 1024;

export function geminiVariantRankerCeilingMicros(model = GEMINI_VARIANT_RANKER_MODEL, maxInputTokens = GEMINI_VARIANT_RANKER_MAX_INPUT, maxOutputTokens = GEMINI_VARIANT_RANKER_MAX_OUTPUT): number {
  return Math.ceil(upperGeminiModelCostMicros(model, maxInputTokens, maxOutputTokens) / 1000) * 1000;
}

export class GeminiVariantRankerError extends Error {
  constructor(readonly reason: string, readonly dispatch: 'notSent' | 'sent', readonly chargedMicros: number) { super(`Gemini variant ranking failed: ${reason}`); this.name = 'GeminiVariantRankerError'; }
}

const INSTRUCTIONS = 'You compare independent renderings of one requested photo edit. The SOURCE image is the unedited input; each CANDIDATE applies the same request. When an EDIT AREA view is supplied, white marks where editing was permitted. Rank every candidate from best to worst for: the requested change applied completely across the intended area; photographic realism of light, shadows, contact, reflections and color consistency with the scene; absence of artifacts such as smears, seams, halos, banding, warped geometry or invented text; and preservation of the subject identity, structure and detail the request did not ask to change. Judge only what is visible. The SOURCE TILE and CANDIDATE TILE views, when supplied, are native-resolution crops of one rectangle for judging edges, fringes, halos and texture. Return JSON with ranking as candidate numbers, best first, using each number exactly once, a one-sentence rationale, edgeDefects with one boolean per candidate in candidate-number order, true when that candidate shows a visible halo, fringe or seam, and appliedRequestedChange with one boolean per candidate in candidate-number order, true only when that candidate visibly applied the requested change inside the intended area (the listed target rectangles, in source pixels, when supplied) and false when the requested defect is still present or the change landed elsewhere. Some tiles sit where a candidate changed the most away from the intended area; judge them for damage the request did not ask for.';
const SCHEMA = { type: 'object', properties: { ranking: { type: 'array', items: { type: 'integer' } }, rationale: { type: 'string' }, edgeDefects: { type: 'array', items: { type: 'boolean' } }, appliedRequestedChange: { type: 'array', items: { type: 'boolean' } } }, required: ['ranking', 'rationale', 'appliedRequestedChange'] };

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

/**
 * One native tile per candidate over its largest cluster of changed 16 px cells, preferring cells clear of the targets
 * (dilated by DRIFT_CLEARANCE) so drift far from the requested area is seen at full resolution; tiles never overlap
 * each other or the `taken` tiles.
 */
export function rankerChangeTiles(source: GeneralImagePixels, candidates: readonly GeneralImagePixels[], mask: GeneralImagePixels | null, targets: readonly Crop[], taken: readonly Crop[] = [], edge = TILE_EDGE): Crop[] {
  const { width, height } = source, pixels = width * height;
  const before = Buffer.from(source.rgbaBase64, 'base64');
  const alpha = mask && mask.width === width && mask.height === height ? Buffer.from(mask.rgbaBase64, 'base64') : null;
  if (before.length !== pixels * 4 || alpha && alpha.length !== pixels * 4) return [];
  const cellsX = Math.ceil(width / TILE_CELL), cellsY = Math.ceil(height / TILE_CELL);
  const near = new Uint8Array(cellsX * cellsY);
  for (const rect of targets) {
    const x0 = Math.max(0, Math.floor((rect.x - CHANGE_CLEARANCE) / TILE_CELL)), x1 = Math.min(cellsX - 1, Math.floor((rect.x + rect.width + CHANGE_CLEARANCE - 1) / TILE_CELL));
    const y0 = Math.max(0, Math.floor((rect.y - CHANGE_CLEARANCE) / TILE_CELL)), y1 = Math.min(cellsY - 1, Math.floor((rect.y + rect.height + CHANGE_CLEARANCE - 1) / TILE_CELL));
    for (let y = y0; y <= y1; y++) near.fill(1, y * cellsX + x0, y * cellsX + x1 + 1);
  }
  const size = { width: Math.min(edge, width), height: Math.min(edge, height) }, tiles: Crop[] = [];
  const disjoint = (tile: Crop) => [...taken, ...tiles].every(other => tile.x >= other.x + other.width || other.x >= tile.x + tile.width || tile.y >= other.y + other.height || other.y >= tile.y + tile.height);
  for (const candidate of candidates) {
    const after = Buffer.from(candidate.rgbaBase64, 'base64');
    if (candidate.width !== width || candidate.height !== height || after.length !== pixels * 4) continue;
    const counts = new Uint32Array(cellsX * cellsY);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const offset = (y * width + x) * 4;
      if (alpha && alpha[offset + 3] === 0) continue;
      if (Math.max(Math.abs(after[offset]! - before[offset]!), Math.abs(after[offset + 1]! - before[offset + 1]!), Math.abs(after[offset + 2]! - before[offset + 2]!)) > CHANGE_DELTA) counts[Math.floor(y / TILE_CELL) * cellsX + Math.floor(x / TILE_CELL)]!++;
    }
    // Clusters are 8-connected cells holding at least CHANGE_CELL_MIN changed pixels; the far-from-target set wins if any.
    const visited = new Uint8Array(counts.length);
    let best: { total: number; far: boolean; x0: number; y0: number; x1: number; y1: number } | null = null;
    for (let start = 0; start < counts.length; start++) {
      if (visited[start] || counts[start]! < CHANGE_CELL_MIN) continue;
      const stack = [start]; visited[start] = 1;
      let total = 0, farTotal = 0, x0 = cellsX, y0 = cellsY, x1 = -1, y1 = -1;
      while (stack.length) {
        const cell = stack.pop()!, cx = cell % cellsX, cy = Math.floor(cell / cellsX);
        total += counts[cell]!; if (!near[cell]) farTotal += counts[cell]!;
        x0 = Math.min(x0, cx); x1 = Math.max(x1, cx); y0 = Math.min(y0, cy); y1 = Math.max(y1, cy);
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const nx = cx + dx, ny = cy + dy, next = ny * cellsX + nx;
          if (nx >= 0 && ny >= 0 && nx < cellsX && ny < cellsY && !visited[next] && counts[next]! >= CHANGE_CELL_MIN) { visited[next] = 1; stack.push(next); }
        }
      }
      const far = farTotal > 0, score = far ? farTotal : total;
      if (!best || Number(far) > Number(best.far) || far === best.far && score > best.total) best = { total: score, far, x0, y0, x1, y1 };
    }
    if (!best) continue;
    const cx = (best.x0 + best.x1 + 1) * TILE_CELL / 2, cy = (best.y0 + best.y1 + 1) * TILE_CELL / 2;
    const tile = { x: Math.min(width - size.width, Math.max(0, Math.round(cx - size.width / 2))), y: Math.min(height - size.height, Math.max(0, Math.round(cy - size.height / 2))), ...size };
    if (disjoint(tile)) tiles.push(tile);
  }
  return tiles;
}

export function parseGeminiVariantRanking(value: unknown, count: number): { order: number[]; rationale: string; edgeDefects?: boolean[]; appliedRequestedChange?: boolean[] } | null {
  if (!isRecord(value) || !Array.isArray(value.ranking) || value.ranking.length !== count || typeof value.rationale !== 'string') return null;
  const order = value.ranking.map(item => typeof item === 'number' && Number.isSafeInteger(item) ? item - 1 : -1);
  if (!order.every(index => index >= 0 && index < count) || new Set(order).size !== count) return null;
  /** Flag arrays are kept only when they hold one boolean per candidate; an absent or malformed array is dropped. */
  const flags = (field: unknown) => Array.isArray(field) && field.length === count && field.every(item => typeof item === 'boolean') ? field as boolean[] : undefined;
  const edgeDefects = flags(value.edgeDefects), appliedRequestedChange = flags(value.appliedRequestedChange);
  return { order, rationale: value.rationale.slice(0, 400), ...(edgeDefects ? { edgeDefects } : {}), ...(appliedRequestedChange ? { appliedRequestedChange } : {}) };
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
 * An over-bound count is recounted with fewer tiles (edge tiles only, then none; counting is free) before refusing.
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
      const { crop, edgeTiles, tiles } = await runWorkerRaster(signal, () => {
        const crop = rankerViewCrop(input.source.width, input.source.height, input.mask);
        // Tiles add detail only when the crop view is downscaled; a native crop already shows every pixel.
        const native = Math.max(crop.width, crop.height) <= PREVIEW_EDGE;
        const edgeTiles = native ? [] : rankerEdgeTiles(input.candidates, input.mask);
        // With requested targets, each candidate's largest change cluster (away from them when it has one) gets a tile too.
        const tiles = native ? [] : [...edgeTiles, ...input.targets?.length ? rankerChangeTiles(input.source, input.candidates, input.mask, input.targets, edgeTiles) : []];
        return { crop, edgeTiles, tiles };
      });
      const build = (withTiles: readonly Crop[]) => {
        const parts: Record<string, unknown>[] = [{ text: JSON.stringify({ request: input.prompt.slice(0, 2000), candidates: input.candidates.length, view: crop.width === input.source.width && crop.height === input.source.height ? 'whole frame' : 'edit area crop', crop, ...(input.targets?.length ? { targets: input.targets.slice(0, 8) } : {}), ...(withTiles.length ? { tiles: withTiles } : {}) }) }];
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
      // Fall back in steps so change tiles never cost the edge tiles: all tiles, then edge tiles only, then none.
      const steps = [tiles, edgeTiles, []].filter((step, index, all) => index === 0 || step.length < all[index - 1]!.length);
      let body = await runWorkerRaster(signal, () => build(steps[0]!)), serialized = JSON.stringify(body), tokens = Number.POSITIVE_INFINITY;
      for (const [index, step] of steps.entries()) {
        if (index > 0) {
          if (signal.aborted || Date.now() >= deadlineAt) throw refuse('deadline');
          body = await runWorkerRaster(signal, () => build(step)); serialized = JSON.stringify(body);
        }
        const last = index === steps.length - 1;
        if (Buffer.byteLength(serialized) > MAX_REQUEST_BYTES) { if (last) throw refuse('request-too-large'); continue; }
        tokens = await counted(body);
        if (tokens <= maxInputTokens || last) break;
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
      return { order: ranking.order, rationale: ranking.rationale, chargedMicros: charged, costStatus: 'reported', ...(ranking.edgeDefects ? { edgeDefects: ranking.edgeDefects } : {}), ...(ranking.appliedRequestedChange ? { appliedRequestedChange: ranking.appliedRequestedChange } : {}) };
    },
  };
}
