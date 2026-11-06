// Coarse-mask routing for the marketplace batch CLI (MKT1 lane C).
// Order: supplied mask (--mask-dir) → PNG alpha → white fast path (the cutout child flood-fills
// from the border) → SAM 3.1 text → SAM 2.1 box from a border-difference bbox → border flood
// (SAM disabled). SAM masks are not bit-exact across MPS runs, so they are cached per source
// digest under <out>/masks/<sha256>.png and reused on the next run.
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { PNG } from 'pngjs';

import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { SAM2_MAX_DIMENSION, SAM2_MAX_PIXELS, SAM2_VERSION, type Sam2Request, type Sam2Response } from '@/lib/segmentation/sam2Protocol';
import { SAM31_VERSION, type Sam31Request, type Sam31Response } from '@/lib/segmentation/sam31Protocol';

export type SegmentationRoute = 'mask-dir' | 'alpha-input' | 'white-fast-path' | 'sam31-text' | 'sam2-box' | 'border-flood' | 'border-difference' | 'mask-cache';

export interface SegmenterPorts {
  readonly sam31?: { segment(value: Sam31Request, signal: AbortSignal): Promise<Sam31Response> };
  readonly sam2?: { segment(value: Sam2Request, signal: AbortSignal): Promise<Sam2Response> };
}

export interface CoarseMask {
  readonly route: SegmentationRoute;
  /** Underlying model route when the mask came from the cache. */
  readonly cachedRoute?: SegmentationRoute;
  /** Alpha8 coarse mask on the upright source grid, or null when the child derives it (white fast path, border flood). */
  readonly mask: Uint8Array | null;
  readonly bbox?: Readonly<{ x: number; y: number; width: number; height: number }>;
  readonly samScore?: number;
  readonly notes: readonly string[];
}

export interface Raster { readonly width: number; readonly height: number; readonly rgba: Uint8Array }

/** Fraction of the outer ring (2 % of the short side, at least 2 px) that is near white. */
export function nearWhiteBorderFraction(source: Raster): number {
  const ring = Math.max(2, Math.round(Math.min(source.width, source.height) * 0.02));
  let total = 0; let white = 0;
  for (let y = 0; y < source.height; y++) {
    const edgeRow = y < ring || y >= source.height - ring;
    for (let x = 0; x < source.width; x++) {
      if (!edgeRow && x >= ring && x < source.width - ring) { x = source.width - ring - 1; continue; }
      const i = (y * source.width + x) * 4;
      const r = source.rgba[i]!; const g = source.rgba[i + 1]!; const b = source.rgba[i + 2]!;
      total += 1;
      if (Math.min(r, g, b) >= 240 && Math.max(r, g, b) - Math.min(r, g, b) <= 12) white += 1;
    }
  }
  return total === 0 ? 0 : white / total;
}

export const WHITE_FAST_PATH_BORDER_FRACTION = 0.97;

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
 * Last-resort coarse mask when SAM is off and the border is not uniform: pixels whose max channel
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
  const scale = Math.min(1, Math.sqrt(SAM2_MAX_PIXELS / (source.width * source.height)), SAM2_MAX_DIMENSION / Math.max(source.width, source.height));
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

function bestSam2(response: Sam2Response): { alpha: Uint8Array; score: number } | null {
  const best = [...response.masks].sort((a, b) => b.confidence - a.confidence)[0];
  return best ? { alpha: new Uint8Array(Buffer.from(best.alpha8Base64, 'base64')), score: best.confidence } : null;
}

function bestSam31(response: Sam31Response): { alpha: Uint8Array; score: number } | null {
  const best = [...response.masks].sort((a, b) => b.score - a.score)[0];
  return best ? { alpha: new Uint8Array(Buffer.from(best.alpha8Base64, 'base64')), score: best.score } : null;
}

function coverage(mask: Uint8Array): number { let n = 0; for (const v of mask) if (v >= 128) n += 1; return n / Math.max(1, mask.length); }

export interface SegmentInput {
  readonly source: Raster;
  /** The input's own alpha (alpha8, source grid) when it is an alpha input; the source raster itself may be flattened. */
  readonly alphaMask: Uint8Array | null;
  readonly stem: string;
  readonly sourceDigest: string;
  readonly maskDir: string | null;
  readonly cacheDir: string;
  readonly sam: 'none' | 'sam2' | 'sam31';
  readonly textPrompt: string;
  readonly ports: SegmenterPorts;
  /** Serialises SAM calls: each runner accepts one request at a time. */
  readonly samLock: <T>(work: () => Promise<T>) => Promise<T>;
  /** Skip the white fast path (the cutout child's own border estimate rejected it). */
  readonly skipWhite?: boolean;
}

export async function segmentSource(input: SegmentInput): Promise<CoarseMask> {
  const { source } = input;
  const notes: string[] = [];
  if (input.maskDir) {
    for (const name of [input.sourceDigest + '.png', input.stem + '.png']) {
      const mask = await readMaskPng(join(input.maskDir, name), source.width, source.height);
      if (mask) return { route: 'mask-dir', mask, notes: ['mask ' + name] };
    }
  }
  if (input.alphaMask) return { route: 'alpha-input', mask: input.alphaMask, notes };
  const whiteFraction = nearWhiteBorderFraction(source);
  if (!input.skipWhite && whiteFraction >= WHITE_FAST_PATH_BORDER_FRACTION) return { route: 'white-fast-path', mask: null, notes: ['near-white border ' + whiteFraction.toFixed(4)] };
  notes.push('near-white border ' + whiteFraction.toFixed(4));
  if (input.sam === 'none') return { route: 'border-flood', mask: null, notes: [...notes, 'SAM disabled: the cutout child derives the mask from the border colour'] };

  const cachePath = join(input.cacheDir, input.sourceDigest + '.png');
  const cached = await readMaskPng(cachePath, source.width, source.height);
  if (cached) {
    let cachedRoute: SegmentationRoute | undefined;
    try { const sidecar = JSON.parse(await readFile(join(input.cacheDir, input.sourceDigest + '.json'), 'utf8')) as { route?: unknown }; if (sidecar.route === 'sam31-text' || sidecar.route === 'sam2-box') cachedRoute = sidecar.route; } catch { /* a mask without its sidecar is still a valid supplied mask */ }
    return { route: 'mask-cache', ...(cachedRoute ? { cachedRoute } : {}), mask: cached, notes: [...notes, 'cached ' + input.sourceDigest + '.png'] };
  }

  const { raster, scale } = downscaleForSam(source);
  const rgbaBase64 = Buffer.from(raster.rgba).toString('base64');
  const samSource = { width: raster.width, height: raster.height, rgbaBase64, sha256: sha256(raster.rgba) };
  if (scale < 1) notes.push('SAM input downscaled ×' + scale.toFixed(4));
  let result: { route: SegmentationRoute; alpha: Uint8Array; score: number; bbox?: CoarseMask['bbox'] } | null = null;
  if (input.sam === 'sam31' && input.ports.sam31) {
    const response = await input.samLock(() => input.ports.sam31!.segment({ version: SAM31_VERSION, requestId: 'mkt-' + input.sourceDigest.slice(0, 16), source: samSource, mode: 'text', text: input.textPrompt }, AbortSignal.timeout(120_000)));
    const best = bestSam31(response);
    if (best && coverage(best.alpha) > 0.001 && coverage(best.alpha) < 0.995) result = { route: 'sam31-text', ...best };
    else notes.push('SAM 3.1 text "' + input.textPrompt + '" returned no usable mask');
  }
  if (!result && input.ports.sam2) {
    const box = borderDifferenceBbox(raster);
    const response = await input.samLock(() => input.ports.sam2!.segment({ version: SAM2_VERSION, requestId: 'mkt-' + input.sourceDigest.slice(0, 16), source: samSource, prompts: { foreground: [], background: [], box: samBox(box, raster) } }, AbortSignal.timeout(120_000)));
    const best = bestSam2(response);
    const full = { x: Math.round(box.x / scale), y: Math.round(box.y / scale), width: Math.round(box.width / scale), height: Math.round(box.height / scale) };
    if (best && coverage(best.alpha) > 0.001) result = { route: 'sam2-box', ...best, bbox: full };
    else notes.push('SAM 2.1 box returned no usable mask');
  }
  if (!result) return { route: 'border-flood', mask: null, notes: [...notes, 'no SAM mask: the cutout child derives the mask from the border colour'] };
  const mask = upscaleMask(result.alpha, raster.width, raster.height, source.width, source.height);
  await mkdir(input.cacheDir, { recursive: true });
  await writeFile(cachePath, encodeMaskPng(mask, source.width, source.height));
  await writeFile(join(input.cacheDir, input.sourceDigest + '.json'), JSON.stringify({ route: result.route, score: result.score }) + '\n');
  return { route: result.route, mask, samScore: result.score, ...(result.bbox ? { bbox: result.bbox } : {}), notes };
}
