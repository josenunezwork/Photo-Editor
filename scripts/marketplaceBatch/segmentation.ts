// Local matte routing: supplied mask or alpha, plain-background refinement, then qualified SAM.
// Uncertain local and heuristic candidates retain their evidence for review. Model masks are
// cached by source, prompt list and revision because inference bytes can vary across runs.
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { PNG } from 'pngjs';

import { deltaE2000Srgb8 } from '@/lib/automation/agent/agentColorDifference';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { labelComponents, maskSanity, type MaskSanity, type SegmentationStatus } from '@/lib/marketplace';
import { SAM31_MAX_DIMENSION, SAM31_MAX_PIXELS, SAM31_VERSION, type Sam31InteractivePrompts, type Sam31Request, type Sam31Response } from '@/lib/segmentation/sam31Protocol';
import { cleanProductComponents, preserveProductInteriors, retainProductSource, separatePlainProduct, type ProductSeparation, type SubjectPolicy, type HolePolicy } from '@/lib/marketplace/productSeparation';

export type SegmentationRoute = 'mask-dir' | 'alpha-input' | 'plain-background' | 'source-retained' | 'sam31-text' | 'sam31-box' | 'border-flood' | 'border-difference' | 'mask-cache';

/** Bumped whenever candidate choice changes, so cached masks from an older rule are not reused. */
export const SEGMENTATION_REVISION = 'mkt-segmentation-v4-preserve-unqualified';

export interface SegmenterPorts {
  readonly sam31?: { segment(value: Sam31Request, signal: AbortSignal): Promise<Sam31Response> };
}

export interface CoarseMask {
  readonly local?: ProductSeparation;
  readonly route: SegmentationRoute;
  /** Underlying model route when the mask came from the cache. */
  readonly cachedRoute?: SegmentationRoute;
  /** Alpha8 coarse mask on the upright source grid, or null when the child derives it (white fast path, border flood). */
  readonly mask: Uint8Array | null;
  readonly bbox?: Readonly<{ x: number; y: number; width: number; height: number }>;
  readonly samScore?: number;
  /** 'uncertain' when no model candidate passed the polarity test (the checker fails such an image). */
  readonly status: SegmentationStatus;
  readonly reason: string | null;
  /** Which candidate was chosen, e.g. 'sam31-box#1' or 'sam31-box#0-complement'. */
  readonly candidate?: string;
  readonly notes: readonly string[];
}

export interface Raster { readonly width: number; readonly height: number; readonly rgba: Uint8Array }

/** Mirrors the cutout child: ring width, flood ΔE and the near-white limit (marketplaceCutout.py). */
const WHITE_RING_PX = 2;
const WHITE_FLOOD_DE = 3;
const NEAR_WHITE_DE = 10;

/**
 * The cutout child's `whiteBorderFraction`, computed the same way so the CLI and the child agree on
 * the fast path: the 2 px outer ring's per-channel median colour must be within ΔE2000 10 of white,
 * and the result is the share of ring pixels within ΔE2000 3 of that median (else 0).
 */
export function whiteBorderFraction(source: Raster): number {
  const { width, height, rgba } = source;
  const ring = Math.min(WHITE_RING_PX, Math.floor(Math.min(width, height) / 2));
  const indices: number[] = [];
  for (let y = 0; y < height; y++) {
    const edgeRow = y < ring || y >= height - ring;
    for (let x = 0; x < width; x++) {
      if (!edgeRow && x >= ring && x < width - ring) { x = width - ring - 1; continue; }
      indices.push(y * width + x);
    }
  }
  if (indices.length === 0) return 0;
  const median = [0, 1, 2].map(c => { const values = indices.map(i => rgba[i * 4 + c]!).sort((a, b) => a - b); const mid = values.length >> 1; return Math.round(values.length % 2 ? values[mid]! : (values[mid - 1]! + values[mid]!) / 2); }) as [number, number, number];
  if (deltaE2000Srgb8(median[0], median[1], median[2], 255, 255, 255) > NEAR_WHITE_DE) return 0;
  const cache = new Map<number, boolean>();
  let near = 0;
  for (const i of indices) {
    const r = rgba[i * 4]!, g = rgba[i * 4 + 1]!, b = rgba[i * 4 + 2]!, key = (r << 16) | (g << 8) | b;
    let hit = cache.get(key);
    if (hit === undefined) { hit = deltaE2000Srgb8(r, g, b, median[0], median[1], median[2]) <= WHITE_FLOOD_DE; cache.set(key, hit); }
    if (hit) near += 1;
  }
  return near / indices.length;
}

/**
 * The cutout child's `_mkc_WHITE_SKIP`. Calibrated 2026-11-06 on the 49 ABO pack shots (0.898..1.0;
 * a product standing on the frame edge takes up to 10 % of the ring); the old 0.97 sent 14 of them to
 * SAM, which on white backgrounds often returned the backdrop. The flood result is polarity-checked.
 */
export const WHITE_FAST_PATH_BORDER_FRACTION = 0.85;

/**
 * Bounding box of pixels that differ from the median border colour (max channel difference > 40),
 * keeping rows and columns whose differing count exceeds 0.5 % of their length so isolated noise
 * does not stretch it, padded by 2 % of the long side. Falls back to the full frame.
 */
export function borderDifferenceBbox(source: Raster): { x: number; y: number; width: number; height: number } {
  const { width, height, rgba } = source;
  const channels: [number[], number[], number[]] = [[], [], []];
  const stride = Math.max(1, Math.floor((2 * (width + height)) / 4000));
  const push = (x: number, y: number) => { const i = (y * width + x) * 4; channels[0].push(rgba[i]!); channels[1].push(rgba[i + 1]!); channels[2].push(rgba[i + 2]!); };
  for (let x = 0; x < width; x += stride) { push(x, 0); push(x, height - 1); }
  for (let y = 0; y < height; y += stride) { push(0, y); push(width - 1, y); }
  const median = channels.map(values => { const sorted = values.sort((a, b) => a - b); return sorted[Math.floor(sorted.length / 2)] ?? 255; });
  const rowCounts = new Uint32Array(height); const columnCounts = new Uint32Array(width);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const difference = Math.max(Math.abs(rgba[i]! - median[0]!), Math.abs(rgba[i + 1]! - median[1]!), Math.abs(rgba[i + 2]! - median[2]!));
      if (difference > 40) { rowCounts[y]! += 1; columnCounts[x]! += 1; }
    }
  }
  const rowMin = Math.max(1, Math.ceil(width * 0.005)); const columnMin = Math.max(1, Math.ceil(height * 0.005));
  let top = -1; let bottom = -1; let left = -1; let right = -1;
  for (let y = 0; y < height; y++) if (rowCounts[y]! >= rowMin) { if (top < 0) top = y; bottom = y; }
  for (let x = 0; x < width; x++) if (columnCounts[x]! >= columnMin) { if (left < 0) left = x; right = x; }
  if (top < 0 || left < 0) return { x: 0, y: 0, width, height };
  const pad = Math.round(Math.max(width, height) * 0.02);
  const x0 = Math.max(0, left - pad); const y0 = Math.max(0, top - pad);
  const x1 = Math.min(width - 1, right + pad); const y1 = Math.min(height - 1, bottom + pad);
  return { x: x0, y: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 };
}

/** Median border colour (sampled ring), shared by the bbox and mask estimates. */
function borderMedian(source: Raster): [number, number, number] {
  const { width, height, rgba } = source;
  const channels: [number[], number[], number[]] = [[], [], []];
  const stride = Math.max(1, Math.floor((2 * (width + height)) / 4000));
  const push = (x: number, y: number) => { const i = (y * width + x) * 4; channels[0].push(rgba[i]!); channels[1].push(rgba[i + 1]!); channels[2].push(rgba[i + 2]!); };
  for (let x = 0; x < width; x += stride) { push(x, 0); push(x, height - 1); }
  for (let y = 0; y < height; y += stride) { push(0, y); push(width - 1, y); }
  const pick = (values: number[]) => { const sorted = values.sort((a, b) => a - b); return sorted[Math.floor(sorted.length / 2)] ?? 255; };
  return [pick(channels[0]), pick(channels[1]), pick(channels[2])];
}

/**
 * Coarse saliency for model prompts: pixels whose max channel
 * difference from the median border colour exceeds 40, reduced to the largest 8-connected
 * component with its enclosed holes filled. Crude by design; the checker judges the result.
 */
export function borderDifferenceMask(source: Raster): Uint8Array | null {
  const { width, height, rgba } = source;
  const median = borderMedian(source);
  const n = width * height;
  const on = new Uint8Array(n);
  for (let i = 0; i < n; i++) on[i] = Math.max(Math.abs(rgba[i * 4]! - median[0]), Math.abs(rgba[i * 4 + 1]! - median[1]), Math.abs(rgba[i * 4 + 2]! - median[2])) > 40 ? 1 : 0;
  const label = new Int32Array(n); const stack = new Int32Array(n);
  let best = 0; let bestSize = 0; let next = 0;
  for (let start = 0; start < n; start++) {
    if (!on[start] || label[start]) continue;
    next += 1; let size = 0; let top = 0; stack[top++] = start; label[start] = next;
    while (top > 0) {
      const i = stack[--top]!; size += 1; const x = i % width; const y = (i - x) / width;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx; const ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
        const j = ny * width + nx;
        if (on[j] && !label[j]) { label[j] = next; stack[top++] = j; }
      }
    }
    if (size > bestSize) { bestSize = size; best = next; }
  }
  if (best === 0) return null;
  // Fill holes: background is what a 4-connected flood from the border reaches outside the component.
  const outside = new Uint8Array(n); let top = 0;
  const seed = (i: number) => { if (label[i] !== best && !outside[i]) { outside[i] = 1; stack[top++] = i; } };
  for (let x = 0; x < width; x++) { seed(x); seed((height - 1) * width + x); }
  for (let y = 0; y < height; y++) { seed(y * width); seed(y * width + width - 1); }
  while (top > 0) {
    const i = stack[--top]!; const x = i % width; const y = (i - x) / width;
    if (x > 0) seed(i - 1); if (x < width - 1) seed(i + 1); if (y > 0) seed(i - width); if (y < height - 1) seed(i + width);
  }
  const mask = new Uint8Array(n);
  let count = 0;
  for (let i = 0; i < n; i++) if (!outside[i]) { mask[i] = 255; count += 1; }
  return count > 0 && count < n ? mask : null;
}

/** Area-average downscale so the SAM wire limits (4.19 MP, 8192 px) hold; returns the scale used. */
export function downscaleForSam(source: Raster): { raster: Raster; scale: number } {
  const scale = Math.min(1, Math.sqrt(SAM31_MAX_PIXELS / (source.width * source.height)), SAM31_MAX_DIMENSION / Math.max(source.width, source.height));
  if (scale >= 1) return { raster: source, scale: 1 };
  const width = Math.max(1, Math.floor(source.width * scale)); const height = Math.max(1, Math.floor(source.height * scale));
  const rgba = new Uint8Array(width * height * 4);
  const fx = source.width / width; const fy = source.height / height;
  for (let y = 0; y < height; y++) {
    const sy0 = Math.floor(y * fy); const sy1 = Math.max(sy0 + 1, Math.floor((y + 1) * fy));
    for (let x = 0; x < width; x++) {
      const sx0 = Math.floor(x * fx); const sx1 = Math.max(sx0 + 1, Math.floor((x + 1) * fx));
      const sums = [0, 0, 0, 0]; let n = 0;
      for (let sy = sy0; sy < sy1; sy++) for (let sx = sx0; sx < sx1; sx++) { const i = (sy * source.width + sx) * 4; sums[0]! += source.rgba[i]!; sums[1]! += source.rgba[i + 1]!; sums[2]! += source.rgba[i + 2]!; sums[3]! += source.rgba[i + 3]!; n += 1; }
      const o = (y * width + x) * 4;
      for (let c = 0; c < 4; c++) rgba[o + c] = Math.round(sums[c]! / n);
    }
  }
  return { raster: { width, height, rgba }, scale: width / source.width };
}

/** Nearest-neighbour upscale of a binary alpha8 mask back to the source grid. */
export function upscaleMask(mask: Uint8Array, width: number, height: number, targetWidth: number, targetHeight: number): Uint8Array {
  if (width === targetWidth && height === targetHeight) return mask;
  const out = new Uint8Array(targetWidth * targetHeight);
  for (let y = 0; y < targetHeight; y++) {
    const sy = Math.min(height - 1, Math.floor(((y + 0.5) * height) / targetHeight));
    for (let x = 0; x < targetWidth; x++) out[y * targetWidth + x] = mask[sy * width + Math.min(width - 1, Math.floor(((x + 0.5) * width) / targetWidth))]! >= 128 ? 255 : 0;
  }
  return out;
}

export function maskFromAlpha(source: Raster): Uint8Array {
  const out = new Uint8Array(source.width * source.height);
  for (let i = 0; i < out.length; i++) out[i] = source.rgba[i * 4 + 3]!;
  return out;
}

export function encodeMaskPng(mask: Uint8Array, width: number, height: number): Uint8Array {
  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0; i < mask.length; i++) { const v = mask[i]!; rgba[i * 4] = v; rgba[i * 4 + 1] = v; rgba[i * 4 + 2] = v; rgba[i * 4 + 3] = 255; }
  return encodeRgba8Png({ width, height, data: rgba });
}

export async function readMaskPng(path: string, width: number, height: number): Promise<Uint8Array | null> {
  let bytes: Buffer;
  try { bytes = await readFile(path); } catch { return null; }
  const png = PNG.sync.read(bytes);
  if (png.width !== width || png.height !== height) throw new Error('mask ' + path + ' is ' + png.width + 'x' + png.height + ', source is ' + width + 'x' + height);
  const out = new Uint8Array(width * height);
  for (let i = 0; i < out.length; i++) out[i] = png.data[i * 4]!;
  return out;
}

/** SAM prompt coordinates are normalised to [0, 1] of the (downscaled) SAM input; the box spans pixel edges. */
export function samBox(box: { x: number; y: number; width: number; height: number }, raster: { width: number; height: number }): readonly [readonly [number, number], readonly [number, number]] {
  return [[box.x / raster.width, box.y / raster.height], [(box.x + box.width) / raster.width, (box.y + box.height) / raster.height]];
}

function sha256(bytes: Uint8Array): string { return createHash('sha256').update(bytes).digest('hex'); }

/** Fixed SAM 3.1 nouns tried after the caller's prompts; generic on purpose ('product' alone found a usable mask on 11 of 95 photos). */
export const SAM31_FALLBACK_NOUNS: readonly string[] = ['object', 'item'];

/** A model mask, binarised to alpha8 0/255 on the SAM input grid. */
export interface MaskCandidate {
  readonly label: string;
  readonly route: 'sam31-text' | 'sam31-box';
  readonly mask: Uint8Array;
  readonly modelScore: number;
}

export interface ScoredCandidate extends MaskCandidate {
  readonly sanity: MaskSanity;
  /** Share of the mask in its largest 8-connected component (1 = one compact piece). */
  readonly largestShare: number;
  /** Intersection over union with the model-free saliency mask (0 when there is none). */
  readonly saliencyIoU: number;
  readonly score: number;
}

function binarise(alpha8: Uint8Array): Uint8Array {
  const out = new Uint8Array(alpha8.length);
  for (let i = 0; i < alpha8.length; i++) out[i] = alpha8[i]! >= 128 ? 255 : 0;
  return out;
}

export function complementMask(mask: Uint8Array): Uint8Array {
  const out = new Uint8Array(mask.length);
  for (let i = 0; i < mask.length; i++) out[i] = mask[i]! >= 128 ? 0 : 255;
  return out;
}

/**
 * The scored rule among candidates: saliency agreement, compactness and the model's own score,
 * minus border contact. Only candidates that pass `maskSanity` are eligible (see `chooseCandidate`).
 */
export function scoreCandidate(candidate: MaskCandidate, size: { width: number; height: number }, saliency: Uint8Array | null): ScoredCandidate {
  const sanity = maskSanity(candidate.mask, size);
  const on = new Uint8Array(candidate.mask.length);
  let total = 0, both = 0, either = 0;
  for (let i = 0; i < on.length; i++) {
    const a = candidate.mask[i]! >= 128; const b = saliency ? saliency[i]! >= 128 : false;
    if (a) { on[i] = 1; total += 1; }
    if (a && b) both += 1;
    if (a || b) either += 1;
  }
  let largest = 0;
  if (total > 0) for (const part of labelComponents(on, size.width, size.height, 8).components) largest = Math.max(largest, part.pixels);
  const largestShare = total ? largest / total : 0;
  const saliencyIoU = saliency && either ? both / either : 0;
  const score = saliencyIoU + 0.5 * largestShare + 0.25 * candidate.modelScore - 2 * sanity.borderContact;
  return { ...candidate, sanity, largestShare, saliencyIoU, score };
}

/** Best sane candidate by score; with none sane, the best overall and status 'uncertain'. */
export function chooseCandidate(scored: readonly ScoredCandidate[]): { best: ScoredCandidate; status: SegmentationStatus; reason: string | null } | null {
  if (scored.length === 0) return null;
  const sane = scored.filter(entry => entry.sanity.sane);
  const pool = sane.length ? sane : scored;
  let best = pool[0]!;
  for (const entry of pool) if (entry.score > best.score) best = entry;
  return sane.length
    ? { best, status: 'ok', reason: null }
    : { best, status: 'uncertain', reason: 'no mask candidate passed the polarity test (' + scored.length.toString() + ' tried); best ' + best.label + ': ' + String(best.sanity.reason) };
}

/** Centroid (snapped onto the mask) and tight bbox of the saliency mask, for the SAM 3.1 point retry. */
export function saliencyPrompt(saliency: Uint8Array, width: number, height: number): { point: readonly [number, number]; box: { x: number; y: number; width: number; height: number } } | null {
  let n = 0, sx = 0, sy = 0, x0 = width, y0 = height, x1 = -1, y1 = -1;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    if (saliency[y * width + x]! < 128) continue;
    n += 1; sx += x; sy += y;
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  if (n === 0) return null;
  let cx = Math.round(sx / n), cy = Math.round(sy / n);
  if (saliency[cy * width + cx]! < 128) {
    let bestD = Infinity;
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      if (saliency[y * width + x]! < 128) continue;
      const d = (x - cx) ** 2 + (y - cy) ** 2;
      if (d < bestD) { bestD = d; cx = x; cy = y; }
    }
  }
  return { point: [(cx + 0.5) / width, (cy + 0.5) / height], box: { x: x0, y: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 } };
}

export interface SegmentInput {
  readonly subjectPolicy?: SubjectPolicy;
  readonly holePolicy?: HolePolicy;
  readonly source: Raster;
  /** The input's own alpha (alpha8, source grid) when it is an alpha input; the source raster itself may be flattened. */
  readonly alphaMask: Uint8Array | null;
  readonly stem: string;
  readonly sourceDigest: string;
  readonly maskDir: string | null;
  readonly cacheDir: string;
  readonly sam: 'none' | 'sam31';
  readonly textPrompt: string;
  /** Per-image SAM 3.1 nouns (from --prompt-map), tried after `textPrompt` and before the fixed list. */
  readonly extraPrompts?: readonly string[];
  readonly ports: SegmenterPorts;
  /** Serialises SAM calls: each runner accepts one request at a time. */
  readonly samLock: <T>(work: () => Promise<T>) => Promise<T>;
  /** Bypass the plain-background route when exercising model candidates independently. */
  readonly skipWhite?: boolean;
}

/** The SAM 3.1 prompts in the order they are tried. */
export function samPrompts(input: Pick<SegmentInput, 'textPrompt' | 'extraPrompts'>): string[] {
  const out: string[] = [];
  for (const prompt of [input.textPrompt, ...(input.extraPrompts ?? []), ...SAM31_FALLBACK_NOUNS]) {
    const text = prompt.trim();
    if (text && !out.includes(text)) out.push(text);
  }
  return out;
}

interface CacheSidecar {
  readonly holePolicy?: HolePolicy;
  readonly revision: string;
  readonly sam: string;
  readonly prompts: readonly string[];
  readonly route: SegmentationRoute;
  readonly score: number;
  readonly status: SegmentationStatus;
  readonly reason: string | null;
  readonly candidate: string;
}

async function readSidecar(path: string): Promise<CacheSidecar | null> {
  try {
    const raw = JSON.parse(await readFile(path, 'utf8')) as Partial<CacheSidecar>;
    if (typeof raw.revision !== 'string' || typeof raw.sam !== 'string' || !Array.isArray(raw.prompts) || (raw.route !== 'sam31-text' && raw.route !== 'sam31-box')) return null;
    return raw as CacheSidecar;
  } catch { return null; }
}

export async function segmentSource(input: SegmentInput): Promise<CoarseMask> {
  const { source } = input;
  const notes: string[] = [];
  if (input.maskDir) {
    for (const name of [input.sourceDigest + '.png', input.stem + '.png']) {
      const mask = await readMaskPng(join(input.maskDir, name), source.width, source.height);
      if (mask) return { route: 'mask-dir', mask, status: 'ok', reason: null, notes: ['mask ' + name] };
    }
  }
  if (input.alphaMask) return { route: 'alpha-input', mask: input.alphaMask, status: 'ok', reason: null, notes };
  const local = !input.skipWhite ? separatePlainProduct(source, input.subjectPolicy, input.holePolicy) : null;
  const localChoice: CoarseMask | null = local ? { route: local.evidence.framePreserved ? 'source-retained' : 'plain-background', local, mask: local.alpha, status: local.evidence.reasons.length ? 'uncertain' : 'ok', reason: local.evidence.reasons.join('; ') || null, notes: ['full-resolution local flood and colour-line edge refinement'] } : null;
  if (localChoice && (localChoice.status === 'ok' || !input.ports.sam31 || input.sam === 'none' || local!.evidence.framePreserved)) return localChoice;
  const whiteFraction = whiteBorderFraction(source);
  notes.push('white border ' + whiteFraction.toFixed(4));
  // Border saliency can keep only a label on transparent packaging. Without a qualified matte,
  // preserve the photograph instead of treating a plausible foreground area as the whole product.
  const retainSource = (reason: string): CoarseMask => {
    const local = retainProductSource(source, reason + '; source retained without cropping; supply a reviewed matte for background removal');
    return { route: 'source-retained', local, mask: local.alpha, status: 'uncertain', reason: local.evidence.reasons[0]!, notes };
  };
  if (input.sam === 'none' || !input.ports.sam31) return retainSource('nonuniform-background: no qualified local model');

  const prompts = samPrompts(input);
  const cachePath = join(input.cacheDir, input.sourceDigest + '.png');
  const sidecarPath = join(input.cacheDir, input.sourceDigest + '.json');
  const sidecar = await readSidecar(sidecarPath);
  if (sidecar && sidecar.revision === SEGMENTATION_REVISION && sidecar.sam === input.sam && (sidecar.holePolicy ?? 'background') === (input.holePolicy ?? 'background') && JSON.stringify(sidecar.prompts) === JSON.stringify(prompts)) {
    const cached = await readMaskPng(cachePath, source.width, source.height);
    if (cached) return { route: 'mask-cache', cachedRoute: sidecar.route, mask: cached, samScore: sidecar.score, status: sidecar.status, reason: sidecar.reason, candidate: sidecar.candidate, notes: [...notes, 'cached ' + input.sourceDigest + '.png (' + sidecar.candidate + ')'] };
  } else if (sidecar) {
    notes.push('mask cache ignored: it was made with a different SAM mode, prompt list or revision');
  }

  const { raster, scale } = downscaleForSam(source);
  const size = { width: raster.width, height: raster.height };
  const rgbaBase64 = Buffer.from(raster.rgba).toString('base64');
  const samSource = { width: raster.width, height: raster.height, rgbaBase64, sha256: sha256(raster.rgba) };
  if (scale < 1) notes.push('SAM input downscaled ×' + scale.toFixed(4));
  const saliency = borderDifferenceMask(raster);
  const scored: ScoredCandidate[] = [];
  const add = (candidate: MaskCandidate) => { scored.push(scoreCandidate(candidate, size, saliency)); };
  const anySane = () => scored.some(entry => entry.sanity.sane);
  const requestId = 'mkt-' + input.sourceDigest.slice(0, 16);
  let samBbox: CoarseMask['bbox'] | undefined;

  try {
    if (input.sam === 'sam31' && input.ports.sam31) {
      for (const text of prompts) {
        const response = await input.samLock(() => input.ports.sam31!.segment({ version: SAM31_VERSION, requestId, source: samSource, mode: 'text', text }, AbortSignal.timeout(120_000)));
        response.masks.forEach((entry, index) => add({ label: 'sam31-text "' + text + '"#' + index.toString(), route: 'sam31-text', mask: binarise(new Uint8Array(Buffer.from(entry.alpha8Base64, 'base64'))), modelScore: entry.score }));
        if (anySane()) break;
        notes.push('SAM 3.1 text "' + text + '": ' + (response.masks.length ? 'no mask passed the polarity test' : 'no mask'));
      }
    }
    if (!anySane() && input.ports.sam31) {
      const interactive = (prompts: Sam31InteractivePrompts) => input.samLock(() => input.ports.sam31!.segment({ version: SAM31_VERSION, requestId, source: samSource, mode: 'interactive', prompts }, AbortSignal.timeout(120_000)));
      const box = borderDifferenceBbox(raster);
      samBbox = { x: Math.round(box.x / scale), y: Math.round(box.y / scale), width: Math.round(box.width / scale), height: Math.round(box.height / scale) };
      const response = await interactive({ foreground: [], background: [], box: samBox(box, raster) });
      response.masks.forEach((entry, index) => {
        const mask = binarise(new Uint8Array(Buffer.from(entry.alpha8Base64, 'base64')));
        add({ label: 'sam31-box#' + index.toString(), route: 'sam31-box', mask, modelScore: entry.score });
        add({ label: 'sam31-box#' + index.toString() + '-complement', route: 'sam31-box', mask: complementMask(mask), modelScore: 0 });
      });
      if (!anySane()) {
        notes.push('SAM 3.1 box: no mask or complement passed the polarity test');
        const prompt = saliency ? saliencyPrompt(saliency, raster.width, raster.height) : null;
        if (prompt) {
          const retry = await interactive({ foreground: [prompt.point], background: [], box: samBox(prompt.box, raster) });
          retry.masks.forEach((entry, index) => {
            const mask = binarise(new Uint8Array(Buffer.from(entry.alpha8Base64, 'base64')));
            add({ label: 'sam31-point#' + index.toString(), route: 'sam31-box', mask, modelScore: entry.score });
            add({ label: 'sam31-point#' + index.toString() + '-complement', route: 'sam31-box', mask: complementMask(mask), modelScore: 0 });
          });
        }
      }
    }
  } catch {
    const failure = 'qualified-local-model-failed: local candidate needs review';
    return localChoice ? { ...localChoice, status: 'uncertain', reason: [localChoice.reason, failure].filter(Boolean).join('; ') }
      : retainSource(failure);
  }
  const choice = chooseCandidate(scored);
  if (!choice) return localChoice ?? retainSource('local-model-no-mask');
  const { best, status, reason } = choice;
  notes.push('chose ' + best.label + ' (score ' + best.score.toFixed(3) + ', border ' + best.sanity.borderContact.toFixed(3) + ', coverage ' + best.sanity.coverage.toFixed(3) + ') of ' + scored.length.toString() + ' candidates');
  const interior = input.holePolicy === 'preserve' ? preserveProductInteriors(best.mask, raster.width, raster.height) : { mask: best.mask, filled: 0 };
  const cleaned = cleanProductComponents(interior.mask, raster.width, raster.height);
  const modelReason = cleaned.retained > 1 ? 'disconnected-subject-or-debris' : cleaned.thin ? 'thin-parts' : interior.filled > 0 ? 'preserved-model-interiors: hole policy needs review' : null;
  const finalStatus = modelReason ? 'uncertain' : status, finalReason = modelReason ?? reason;
  const mask = upscaleMask(cleaned.mask, raster.width, raster.height, source.width, source.height);
  await mkdir(input.cacheDir, { recursive: true });
  await writeFile(cachePath, encodeMaskPng(mask, source.width, source.height));
  const record: CacheSidecar = { revision: SEGMENTATION_REVISION, sam: input.sam, holePolicy: input.holePolicy ?? 'background', prompts, route: best.route, score: best.modelScore, status: finalStatus, reason: finalReason, candidate: best.label };
  await writeFile(sidecarPath, JSON.stringify(record) + '\n');
  return { route: best.route, mask, samScore: best.modelScore, status: finalStatus, reason: finalReason, candidate: best.label, ...(best.route === 'sam31-box' && samBbox ? { bbox: samBbox } : {}), notes };
}

/** Nouns asked of the text detector only to keep people and animals out of a product matte. */
export const SAM31_EXCLUDED_SUBJECT_NOUNS: readonly string[] = ['person', 'animal'];

/** SAM 3.1 answers for one named subject, all on the same downscaled grid. Choosing and admitting a mask is the caller's. */
export interface PromptedSubjectMasks {
  readonly width: number;
  readonly height: number;
  /** Text detections for the subject noun, highest detector confidence first. */
  readonly detections: readonly { readonly mask: Uint8Array; readonly score: number }[];
  /** The interactive answer to a box drawn around the top detection, when it agrees with that detection. */
  readonly refined: { readonly mask: Uint8Array; readonly score: number } | null;
  /** People and animals the detector found anywhere in the frame. */
  readonly excluded: readonly Uint8Array[];
}

function maskBox(mask: Uint8Array, width: number, height: number): { x: number; y: number; width: number; height: number } | null {
  let minX = width, minY = height, maxX = -1, maxY = -1;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (mask[y * width + x]! >= 128) {
    if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y;
  }
  return maxX < 0 ? null : { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 };
}

function maskIoU(a: Uint8Array, b: Uint8Array): number {
  let both = 0, either = 0;
  for (let i = 0; i < a.length; i++) { const p = a[i]! >= 128, q = b[i]! >= 128; if (p && q) both++; if (p || q) either++; }
  return either ? both / either : 0;
}

/**
 * Text prompt first, then a box drawn from the best text detection so the interactive decoder can tighten the edge.
 * Everything runs in the local SAM 3.1 child over loopback: nothing leaves the device and nothing is spent.
 */
export async function segmentPromptedSubject(source: Raster, noun: string, port: NonNullable<SegmenterPorts['sam31']>, signal: AbortSignal): Promise<PromptedSubjectMasks> {
  const { raster } = downscaleForSam(source);
  const samSource = { width: raster.width, height: raster.height, rgbaBase64: Buffer.from(raster.rgba).toString('base64'), sha256: sha256(raster.rgba) };
  const requestId = 'method-' + samSource.sha256.slice(0, 16);
  const text = async (value: string) => (await port.segment({ version: SAM31_VERSION, requestId, source: samSource, mode: 'text', text: value }, signal)).masks
    .map(entry => ({ mask: binarise(new Uint8Array(Buffer.from(entry.alpha8Base64, 'base64'))), score: entry.score }));
  const detections = await text(noun);
  const excluded: Uint8Array[] = [];
  for (const other of SAM31_EXCLUDED_SUBJECT_NOUNS) excluded.push(...(await text(other)).map(entry => entry.mask));
  let refined: PromptedSubjectMasks['refined'] = null;
  const top = detections[0], box = top ? maskBox(top.mask, raster.width, raster.height) : null;
  if (top && box) {
    const pad = Math.round(Math.max(box.width, box.height) * 0.02);
    const x = Math.max(0, box.x - pad), y = Math.max(0, box.y - pad);
    const padded = { x, y, width: Math.min(raster.width, box.x + box.width + pad) - x, height: Math.min(raster.height, box.y + box.height + pad) - y };
    const response = await port.segment({ version: SAM31_VERSION, requestId, source: samSource, mode: 'interactive', prompts: { foreground: [], background: [], box: samBox(padded, raster) } }, signal);
    // The box answer replaces the text mask only when both describe the same object.
    for (const entry of response.masks) {
      const mask = binarise(new Uint8Array(Buffer.from(entry.alpha8Base64, 'base64')));
      const agreement = maskIoU(mask, top.mask);
      if (agreement >= 0.85 && (!refined || entry.score > refined.score)) refined = { mask, score: entry.score };
    }
  }
  return { width: raster.width, height: raster.height, detections, refined, excluded };
}
