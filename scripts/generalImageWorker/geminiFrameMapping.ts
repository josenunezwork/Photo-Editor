/** Experimental full-frame transport; only fixed source-derived transforms may move pixels. */
import { GENERAL_IMAGE_LIMITS } from '@/lib/automation/generalImage/types';

export interface GeminiFrameMapping {
  readonly sourceWidth: number;
  readonly sourceHeight: number;
  readonly carrierWidth: number;
  readonly carrierHeight: number;
  readonly scaleX: number;
  readonly scaleY: number;
  readonly offsetX: number;
  readonly offsetY: number;
}
// The largest documented 2K canvas (4:3, 2400x1792); 3:2 2528x1696 was the only 2K carrier before all ten ratios.
const MAX_CARRIER_PIXELS = 2400 * 1792;
const linear = Float64Array.from({ length: 256 }, (_, value) => {
  const srgb = value / 255;
  return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
});
function srgbByte(value: number): number {
  const bounded = Math.max(0, Math.min(1, value));
  return Math.round(255 * (bounded <= 0.0031308 ? bounded * 12.92 : 1.055 * bounded ** (1 / 2.4) - 0.055));
}
function geometry(width: number, height: number, maxPixels: number): boolean {
  return Number.isSafeInteger(width) && Number.isSafeInteger(height) && width > 0 && height > 0 && width * height <= maxPixels;
}
/** Pixel-center coordinates map as carrier = source * scale + offset, with full edge coverage. */
export function createGeminiFrameMapping(sourceWidth: number, sourceHeight: number, carrierWidth: number, carrierHeight: number): GeminiFrameMapping | null {
  if (!geometry(sourceWidth, sourceHeight, GENERAL_IMAGE_LIMITS.maxPixels) || !geometry(carrierWidth, carrierHeight, MAX_CARRIER_PIXELS)) return null;
  const scaleX = carrierWidth / sourceWidth, scaleY = carrierHeight / sourceHeight;
  if (Math.min(scaleX, scaleY) < 0.25 || Math.max(scaleX, scaleY) > 8 || Math.max(scaleX / scaleY, scaleY / scaleX) > 1.25) return null;
  return Object.freeze({ sourceWidth, sourceHeight, carrierWidth, carrierHeight, scaleX, scaleY, offsetX: (scaleX - 1) / 2, offsetY: (scaleY - 1) / 2 });
}
function admitted(mapping: GeminiFrameMapping): void {
  const expected = createGeminiFrameMapping(mapping.sourceWidth, mapping.sourceHeight, mapping.carrierWidth, mapping.carrierHeight);
  if (!expected || expected.scaleX !== mapping.scaleX || expected.scaleY !== mapping.scaleY || expected.offsetX !== mapping.offsetX || expected.offsetY !== mapping.offsetY) throw new Error('Gemini full-frame mapping is not admitted.');
}
/** Bilinear filtering uses premultiplied linear light; hidden RGB cannot bleed through transparent neighbors. */
function resample(bytes: Uint8Array, width: number, height: number, outputWidth: number, outputHeight: number): Uint8Array {
  if (bytes.length !== width * height * 4) throw new Error('Gemini full-frame pixel dimensions are invalid.');
  if (width === outputWidth && height === outputHeight) return new Uint8Array(bytes);
  const output = new Uint8Array(outputWidth * outputHeight * 4);
  for (let y = 0; y < outputHeight; y++) {
    const sy = Math.max(0, Math.min(height - 1, (y + 0.5) * height / outputHeight - 0.5));
    const y0 = Math.floor(sy), y1 = Math.min(height - 1, y0 + 1), fy = sy - y0;
    for (let x = 0; x < outputWidth; x++) {
      const sx = Math.max(0, Math.min(width - 1, (x + 0.5) * width / outputWidth - 0.5));
      const x0 = Math.floor(sx), x1 = Math.min(width - 1, x0 + 1), fx = sx - x0;
      const a = (y0 * width + x0) * 4, b = (y0 * width + x1) * 4, c = (y1 * width + x0) * 4, d = (y1 * width + x1) * 4;
      const wa = (1 - fx) * (1 - fy) * bytes[a + 3]! / 255, wb = fx * (1 - fy) * bytes[b + 3]! / 255;
      const wc = (1 - fx) * fy * bytes[c + 3]! / 255, wd = fx * fy * bytes[d + 3]! / 255;
      const alpha = wa + wb + wc + wd, destination = (y * outputWidth + x) * 4;
      output[destination + 3] = Math.round(alpha * 255);
      if (alpha > 0) for (let channel = 0; channel < 3; channel++) output[destination + channel] = srgbByte((linear[bytes[a + channel]!]! * wa + linear[bytes[b + channel]!]! * wb + linear[bytes[c + channel]!]! * wc + linear[bytes[d + channel]!]! * wd) / alpha);
    }
  }
  return output;
}
export function prepareGeminiFullFrame(source: Uint8Array, mapping: GeminiFrameMapping): Uint8Array {
  admitted(mapping);
  return resample(source, mapping.sourceWidth, mapping.sourceHeight, mapping.carrierWidth, mapping.carrierHeight);
}
/** This nearest-neighbor guide is advisory; only the original native mask grants output permission. */
export function prepareGeminiFullFrameMask(mask: Uint8Array, mapping: GeminiFrameMapping): Uint8Array {
  admitted(mapping);
  const { sourceWidth, sourceHeight, carrierWidth, carrierHeight } = mapping;
  if (mask.length !== sourceWidth * sourceHeight * 4) throw new Error('Gemini full-frame mask dimensions are invalid.');
  const guide = new Uint8Array(carrierWidth * carrierHeight * 4);
  for (let y = 0; y < carrierHeight; y++) for (let x = 0; x < carrierWidth; x++) {
    const sx = Math.min(sourceWidth - 1, Math.floor((x + 0.5) * sourceWidth / carrierWidth));
    const sy = Math.min(sourceHeight - 1, Math.floor((y + 0.5) * sourceHeight / carrierHeight));
    const alpha = mask[(sy * sourceWidth + sx) * 4 + 3]!, offset = (y * carrierWidth + x) * 4;
    guide[offset] = guide[offset + 1] = guide[offset + 2] = alpha;
    guide[offset + 3] = 255;
  }
  return guide;
}
/** Resamples the whole carrier to source geometry, including areas outside permission; the caller zeroes it after use. */
export function mapGeminiFullFrame(candidate: Uint8Array, mapping: GeminiFrameMapping): Uint8Array {
  admitted(mapping);
  return resample(candidate, mapping.carrierWidth, mapping.carrierHeight, mapping.sourceWidth, mapping.sourceHeight);
}
/** Pixels of distance-transform feather inside the native mask; zero keeps the binary copy. */
export const GEMINI_PASTE_FEATHER_PIXELS = 2;
/**
 * Paste weight per pixel: 0 where mask alpha is 0, otherwise min(1, d / (feather + 1)) for the Euclidean distance d to
 * the nearest mask-zero pixel inside the frame, so the ramp lies wholly inside the mask and frame borders are not edges.
 */
export function geminiPasteWeights(mask: Uint8Array, width: number, height: number, feather: number = GEMINI_PASTE_FEATHER_PIXELS): Float32Array {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width <= 0 || height <= 0 || mask.length !== width * height * 4 || !Number.isSafeInteger(feather) || feather < 0) throw new Error('Gemini paste weight dimensions are invalid.');
  const weights = new Float32Array(width * height);
  for (let pixel = 0; pixel < weights.length; pixel++) if (mask[pixel * 4 + 3]! > 0) weights[pixel] = 1;
  if (feather === 0) return weights;
  const reach = feather + 1;
  // The nearest zero of any inside pixel has an inside 8-neighbour, so stamping from those boundary zeros is exact.
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    if (weights[y * width + x]! > 0) continue;
    let boundary = false;
    for (let dy = -1; dy <= 1 && !boundary; dy++) for (let dx = -1; dx <= 1; dx++) {
      const nx = x + dx, ny = y + dy;
      if (nx >= 0 && ny >= 0 && nx < width && ny < height && mask[(ny * width + nx) * 4 + 3]! > 0) { boundary = true; break; }
    }
    if (!boundary) continue;
    for (let dy = -feather; dy <= feather; dy++) for (let dx = -feather; dx <= feather; dx++) {
      const nx = x + dx, ny = y + dy, distance = Math.hypot(dx, dy);
      if (nx < 0 || ny < 0 || nx >= width || ny >= height || distance >= reach) continue;
      const index = ny * width + nx, weight = distance / reach;
      if (weights[index]! > weight) weights[index] = weight;
    }
  }
  return weights;
}
function blend(output: Uint8Array, offset: number, edit: Uint8Array, from: number, weight: number): void {
  for (let channel = 0; channel < 3; channel++) {
    const base = output[offset + channel]!;
    output[offset + channel] = weight >= 1 ? edit[from + channel]! : Math.round(base + weight * (edit[from + channel]! - base));
  }
}
/**
 * The masked copy never expands native permission or replaces original alpha, including hidden RGB at alpha zero; under
 * the mask RGB moves toward the edit by the feathered weight, so a pixel at mask alpha zero never changes.
 */
export function pasteGeminiFullFrame(mapped: Uint8Array, source: Uint8Array, mask: Uint8Array | null, width: number, height: number, feather: number = GEMINI_PASTE_FEATHER_PIXELS): Uint8Array {
  if (mapped.length !== source.length || source.length !== width * height * 4 || mask !== null && mask.length !== source.length) throw new Error('Gemini full-frame restoration dimensions are invalid.');
  const output = new Uint8Array(source), weights = mask ? geminiPasteWeights(mask, width, height, feather) : null;
  for (let pixel = 0, offset = 0; offset < output.length; pixel++, offset += 4) {
    const weight = weights ? weights[pixel]! : 1;
    if (source[offset + 3] === 0 || weight === 0) continue;
    blend(output, offset, mapped, offset, weight);
  }
  return output;
}
export function restoreGeminiFullFrame(candidate: Uint8Array, source: Uint8Array, mask: Uint8Array | null, mapping: GeminiFrameMapping): Uint8Array {
  admitted(mapping);
  if (source.length !== mapping.sourceWidth * mapping.sourceHeight * 4 || mask !== null && mask.length !== source.length) throw new Error('Gemini full-frame restoration dimensions are invalid.');
  const mapped = mapGeminiFullFrame(candidate, mapping);
  try { return pasteGeminiFullFrame(mapped, source, mask, mapping.sourceWidth, mapping.sourceHeight); }
  finally { mapped.fill(0); }
}
export function geminiFrameMappingMeasurements(mapping: GeminiFrameMapping): Readonly<Record<string, number>> {
  admitted(mapping);
  // Offsets are (scale - 1) / 2 and the carrier-to-source transform is its exact inverse, so only the scales are reported;
  // the measurement record stays within the 32-key limit that best-of ranking also appends to.
  return { frameMappingVersion: 1, sourceToCarrierScaleX: mapping.scaleX, sourceToCarrierScaleY: mapping.scaleY,
    carrierSourceX: 0, carrierSourceY: 0, carrierSourceAreaFraction: 1,
    transportResampled: Number(mapping.sourceWidth !== mapping.carrierWidth || mapping.sourceHeight !== mapping.carrierHeight) };
}

/** Automatic focus window: a small edit mask is sent as a magnified crop on the same carrier instead of the whole frame. */
export interface GeminiFocusWindow {
  readonly sourceWidth: number;
  readonly sourceHeight: number;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly mapping: GeminiFrameMapping;
}
export const GEMINI_FOCUS_WINDOW_LIMITS = Object.freeze({ maxBoxAreaFraction: 0.68, minMarginPixels: 64, marginOfLongSide: 0.24, minLinearScaleGain: 1.25, maxAspectDistortion: 1.06 });
const PAID_REGION_FOCUS_LIMITS = Object.freeze({
  maxBoxAreaFraction: 0.80, minMarginPixels: 80, marginOfLongSide: 0.45, minLinearScaleGain: 1.05, maxAspectDistortion: 1.06,
});
export const GEMINI_SURGICAL_FOCUS_LIMITS = Object.freeze({
  minEdgePixels: 256,
  maxAdaptiveEdgePixels: 512,
  adaptiveStepPixels: 64,
  boxScaleMultiplier: 3,
  defaultTargetScaleCap: 4,
  minExteriorAnchors: 256,
  minExteriorAnchorShare: 0.22,
});
export interface GeminiFocusWindowOptions {
  /** Caps the carrier-to-crop upscale ratio (e.g. `4` enforces `scaleX <= 4` and `scaleY <= 4`). */
  readonly targetScaleCap?: number;
  /**
   * Surgical regional mode starts tight (`max(256, 3 * max(bw, bh))`) and expands up to 512 px only as needed
   * to meet the exterior anchor count and exterior textured share thresholds.
   */
  readonly surgical?: boolean;
  /** Optional full-frame source RGBA pixels (`sourceWidth * sourceHeight * 4`) used for adaptive anchor checks. */
  readonly source?: Uint8Array | null;
  /** Minimum clean exterior textured anchors inside the window in surgical mode (default 256). */
  readonly minExteriorAnchors?: number;
  /** Minimum unmasked share of textured pixels inside the window in surgical mode (default 0.22). */
  readonly minExteriorAnchorShare?: number;
  /**
   * Boxes of neighbouring scene parts (source pixels) the crop edge should not slice through: when an edge cuts one, the
   * window slides (same size, so the same mapping) by the smallest step that takes the part wholly in or out, as long as the
   * mask and its minimum margin stay covered and the window stays in the frame. Parts the photo frame cuts are left alone.
   */
  readonly avoidBisectBoxes?: readonly GeminiPixelRect[];
}
export type GeminiPixelRect = Readonly<{ x: number; y: number; width: number; height: number }>;
/** Protected parts smaller than this (source pixels) do not steer the crop. */
export const GEMINI_AVOID_BISECT_MIN_PIXELS = 256;

/** Boxes of the 8-connected regions of non-zero `channel` in an RGBA plane with at least `minPixels` pixels. */
export function geminiPlaneComponentBoxes(rgba: Uint8Array, width: number, height: number, channel: number, minPixels: number): GeminiPixelRect[] {
  const count = width * height;
  if (rgba.length !== count * 4) return [];
  const seen = new Uint8Array(count), stack = new Int32Array(count), boxes: GeminiPixelRect[] = [];
  for (let start = 0; start < count; start += 1) {
    if (seen[start] || rgba[start * 4 + channel] === 0) continue;
    let top = 0, size = 0, minX = width, minY = height, maxX = -1, maxY = -1;
    stack[top++] = start; seen[start] = 1;
    while (top > 0) {
      const index = stack[--top]!, x = index % width, y = (index - x) / width;
      size += 1;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
        const next = ny * width + nx;
        if (seen[next] || rgba[next * 4 + channel] === 0) continue;
        seen[next] = 1; stack[top++] = next;
      }
    }
    if (size >= minPixels) boxes.push(Object.freeze({ x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 }));
  }
  return boxes;
}

/**
 * Slides [start, end) inside [0, limit) by the smallest step after which no span in `spans` straddles either edge, keeping
 * [coverStart, coverEnd) covered; returns the span unchanged when no such step exists or nothing straddles.
 */
function avoidBisectSpan(start: number, end: number, limit: number, coverStart: number, coverEnd: number, allSpans: readonly (readonly [number, number])[]): readonly [number, number] {
  // A part longer than the window that also crosses the covered span can be neither taken in nor left out; it is ignored.
  const spans = allSpans.filter(([s, e]) => e - s <= end - start || e <= coverStart || s >= coverEnd);
  const cuts = (a: number, b: number) => spans.some(([s, e]) => (s < a && e > a) || (s < b && e > b));
  if (!cuts(start, end)) return [start, end];
  const steps = new Set<number>();
  for (const [s, e] of spans) {
    if (s < start && e > start) { steps.add(s - start); steps.add(e - start); }
    if (s < end && e > end) { steps.add(e - end); steps.add(s - end); }
  }
  for (const step of [...steps].sort((a, b) => Math.abs(a) - Math.abs(b) || a - b)) {
    const a = start + step, b = end + step;
    if (a < 0 || b > limit || a > coverStart || b < coverEnd || cuts(a, b)) continue;
    return [a, b];
  }
  return [start, end];
}
export interface GeminiFocusWindowAnchorStats {
  /** Registration-grade clean exterior textured anchors (`d >= 3` from mask, outside-to-outside gradient >= 12). */
  readonly exteriorAnchorCount: number;
  /** All textured pixels (`max 4-neighbor RGB diff >= 12`) inside the focus window. */
  readonly focusTexturedPixels: number;
  /** Unmasked textured pixels inside the focus window. */
  readonly focusExteriorTexturedPixels: number;
  /** `focusExteriorTexturedPixels / focusTexturedPixels` (`1` when `focusTexturedPixels === 0`). */
  readonly focusExteriorShare: number;
  /** Masked pixels (`mask alpha > 0`) inside the focus window. */
  readonly maskedPixels: number;
  /** Fraction of the focus window covered by masked pixels. */
  readonly maskAreaFraction: number;
}
/**
 * Measures mask area fraction and clean exterior textured registration anchors inside a planned focus window
 * using the same `d >= 3` clean distance and gradient `>= 12` thresholds as `registerGeminiCarrierFrame`.
 */
export function measureGeminiFocusWindowAnchors(
  source: Uint8Array | null | undefined,
  mask: Uint8Array | null,
  sourceWidth: number,
  sourceHeight: number,
  window: Pick<GeminiFocusWindow, 'x' | 'y' | 'width' | 'height'>,
): GeminiFocusWindowAnchorStats {
  const { x: wx, y: wy, width: ww, height: wh } = window;
  const area = ww * wh;
  const fullCount = sourceWidth * sourceHeight;
  if (!mask || mask.length !== fullCount * 4 || area <= 0 || wx < 0 || wy < 0 || wx + ww > sourceWidth || wy + wh > sourceHeight) {
    return Object.freeze({
      exteriorAnchorCount: 0,
      focusTexturedPixels: 0,
      focusExteriorTexturedPixels: 0,
      focusExteriorShare: 1,
      maskedPixels: 0,
      maskAreaFraction: 0,
    });
  }
  const minDist = GEMINI_REGISTRATION_LIMITS.minCleanDistancePx;
  const dist = new Uint8Array(area);
  let maskedPixels = 0;
  for (let y = 0; y < wh; y++) {
    const srcRow = (wy + y) * sourceWidth + wx;
    const winRow = y * ww;
    for (let x = 0; x < ww; x++) {
      if (mask[(srcRow + x) * 4 + 3]! === 0) dist[winRow + x] = minDist;
      else maskedPixels++;
    }
  }
  if (!source || source.length !== fullCount * 4 || ww < 3 || wh < 3) {
    return Object.freeze({
      exteriorAnchorCount: 0,
      focusTexturedPixels: 0,
      focusExteriorTexturedPixels: 0,
      focusExteriorShare: 1,
      maskedPixels,
      maskAreaFraction: maskedPixels / area,
    });
  }
  for (let y = 0; y < wh; y++) {
    const row = y * ww;
    for (let x = 0; x < ww; x++) {
      let d = dist[row + x]!;
      if (d === 0) continue;
      if (x > 0 && dist[row + x - 1]! + 1 < d) d = dist[row + x - 1]! + 1;
      if (y > 0) {
        const up = row - ww + x;
        if (dist[up]! + 1 < d) d = dist[up]! + 1;
        if (x > 0 && dist[up - 1]! + 1 < d) d = dist[up - 1]! + 1;
        if (x + 1 < ww && dist[up + 1]! + 1 < d) d = dist[up + 1]! + 1;
      }
      dist[row + x] = d;
    }
  }
  for (let y = wh - 1; y >= 0; y--) {
    const row = y * ww;
    for (let x = ww - 1; x >= 0; x--) {
      let d = dist[row + x]!;
      if (d === 0) continue;
      if (x + 1 < ww && dist[row + x + 1]! + 1 < d) d = dist[row + x + 1]! + 1;
      if (y + 1 < wh) {
        const dn = row + ww + x;
        if (dist[dn]! + 1 < d) d = dist[dn]! + 1;
        if (x > 0 && dist[dn - 1]! + 1 < d) d = dist[dn - 1]! + 1;
        if (x + 1 < ww && dist[dn + 1]! + 1 < d) d = dist[dn + 1]! + 1;
      }
      dist[row + x] = d;
    }
  }
  const minGrad = GEMINI_REGISTRATION_LIMITS.minTextureGradient;
  const rowStride = sourceWidth * 4;
  let exteriorAnchorCount = 0;
  let focusTexturedPixels = 0;
  let focusExteriorTexturedPixels = 0;
  for (let y = 1; y < wh - 1; y++) {
    const winRow = y * ww;
    const srcRow = (wy + y) * sourceWidth + wx;
    for (let x = 1; x < ww - 1; x++) {
      const idx = winRow + x;
      const off = (srcRow + x) * 4;
      if (source[off + 3]! === 0) continue;
      const r = source[off]!;
      const g = source[off + 1]!;
      const b = source[off + 2]!;
      const nL = off - 4;
      const nR = off + 4;
      const nU = off - rowStride;
      const nD = off + rowStride;
      const gL = Math.max(Math.abs(r - source[nL]!), Math.abs(g - source[nL + 1]!), Math.abs(b - source[nL + 2]!));
      const gR = Math.max(Math.abs(r - source[nR]!), Math.abs(g - source[nR + 1]!), Math.abs(b - source[nR + 2]!));
      const gU = Math.max(Math.abs(r - source[nU]!), Math.abs(g - source[nU + 1]!), Math.abs(b - source[nU + 2]!));
      const gD = Math.max(Math.abs(r - source[nD]!), Math.abs(g - source[nD + 1]!), Math.abs(b - source[nD + 2]!));
      if (Math.max(gL, gR, gU, gD) >= minGrad) {
        focusTexturedPixels++;
        if (dist[idx]! > 0) focusExteriorTexturedPixels++;
      }
      if (dist[idx]! < minDist) continue;
      let cleanG = 0;
      if (dist[idx - 1]! >= minDist && source[nL + 3]! > 0) cleanG = Math.max(cleanG, gL);
      if (dist[idx + 1]! >= minDist && source[nR + 3]! > 0) cleanG = Math.max(cleanG, gR);
      if (dist[idx - ww]! >= minDist && source[nU + 3]! > 0) cleanG = Math.max(cleanG, gU);
      if (dist[idx + ww]! >= minDist && source[nD + 3]! > 0) cleanG = Math.max(cleanG, gD);
      if (cleanG >= minGrad) exteriorAnchorCount++;
    }
  }
  return Object.freeze({
    exteriorAnchorCount,
    focusTexturedPixels,
    focusExteriorTexturedPixels,
    focusExteriorShare: focusTexturedPixels > 0 ? focusExteriorTexturedPixels / focusTexturedPixels : 1,
    maskedPixels,
    maskAreaFraction: maskedPixels / area,
  });
}
/**
 * Sides of a regional focus window that the photo frame clamps while the edit zone stays closer than the planned minimum
 * margin to them. Elsewhere planGeminiFocusWindow keeps that margin, so anything a crop edge cuts lies clear of the edit;
 * here the frame itself cuts it, and no shift or growth can show the neighbour whole or leave it out. The paid brief names
 * these sides instead (paidPatchPrompt `frameEdges`).
 */
export function focusWindowFrameCutSides(
  mask: Uint8Array,
  sourceWidth: number,
  sourceHeight: number,
  focus: Readonly<{ x: number; y: number; width: number; height: number }>,
): readonly ('top' | 'right' | 'bottom' | 'left')[] {
  if (mask.length !== sourceWidth * sourceHeight * 4) return [];
  let minX = sourceWidth, minY = sourceHeight, maxX = -1, maxY = -1;
  for (let y = focus.y; y < focus.y + focus.height; y++) for (let x = focus.x; x < focus.x + focus.width; x++) {
    if (mask[(y * sourceWidth + x) * 4 + 3] === 0) continue;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  if (maxX < 0) return [];
  const near = PAID_REGION_FOCUS_LIMITS.minMarginPixels;
  const sides: ('top' | 'right' | 'bottom' | 'left')[] = [];
  if (focus.y === 0 && minY < near) sides.push('top');
  if (focus.x + focus.width === sourceWidth && sourceWidth - 1 - maxX < near) sides.push('right');
  if (focus.y + focus.height === sourceHeight && sourceHeight - 1 - maxY < near) sides.push('bottom');
  if (focus.x === 0 && minX < near) sides.push('left');
  return sides;
}
/** Grows [start, end) to `length` about its centre, then shifts it inside [0, limit) without uncovering the original span. */
function growSpan(start: number, end: number, length: number, limit: number): readonly [number, number] {
  const size = Math.min(limit, Math.max(end - start, length));
  const first = Math.max(0, Math.min(limit - size, Math.round((start + end - size) / 2)));
  return [first, first + size];
}
/** Shrinks [start, end) toward `maxLength` about the mask span without uncovering [maskStart, maskEnd). */
function trimMarginSpan(start: number, end: number, maskStart: number, maskEnd: number, maxLength: number): readonly [number, number] {
  const target = Math.max(maskEnd - maskStart, maxLength);
  if (end - start <= target) return [start, end];
  const first = Math.max(start, Math.min(maskStart, Math.round((maskStart + maskEnd - target) / 2)));
  const clampedFirst = Math.min(first, end - target);
  return [Math.min(clampedFirst, maskStart), Math.max(Math.min(clampedFirst, maskStart) + target, maskEnd)];
}
/**
 * The window holds the mask's bounding box plus 24% context padding, snapped to the carrier aspect ratio and clamped to
 * the frame; null keeps the full-frame transport (no mask, a box over 68% of the frame, less than 1.25x linear pixel
 * gain over the full-frame carrier, or a window the fixed mapping does not admit).
 */
export function planGeminiFocusWindow(
  mask: Uint8Array | null,
  sourceWidth: number,
  sourceHeight: number,
  carrierWidth: number,
  carrierHeight: number,
  fullFrameCarrier?: Readonly<{ width: number; height: number }>,
  regionalPatch = false,
  options?: GeminiFocusWindowOptions,
): GeminiFocusWindow | null {
  if (!mask || !geometry(sourceWidth, sourceHeight, GENERAL_IMAGE_LIMITS.maxPixels) || mask.length !== sourceWidth * sourceHeight * 4) return null;
  const surgical = options?.surgical === true;
  const effectiveRegional = regionalPatch || surgical;
  const scaleCap = options?.targetScaleCap ?? (surgical ? GEMINI_SURGICAL_FOCUS_LIMITS.defaultTargetScaleCap : undefined);
  if (scaleCap !== undefined && (!Number.isFinite(scaleCap) || scaleCap < 1 || scaleCap > 8)) return null;
  const limits = effectiveRegional ? PAID_REGION_FOCUS_LIMITS : GEMINI_FOCUS_WINDOW_LIMITS;
  let minX = sourceWidth, minY = sourceHeight, maxX = -1, maxY = -1;
  for (let y = 0; y < sourceHeight; y++) for (let x = 0; x < sourceWidth; x++) {
    if (mask[(y * sourceWidth + x) * 4 + 3] === 0) continue;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  if (maxX < 0) return null;
  const boxWidth = maxX - minX + 1, boxHeight = maxY - minY + 1;
  if (boxWidth * boxHeight >= limits.maxBoxAreaFraction * sourceWidth * sourceHeight) return null;
  const margin = (edge: number) => Math.max(limits.minMarginPixels, Math.ceil(limits.marginOfLongSide * edge));
  const availableNativeMargin = Math.floor(Math.min(carrierWidth - boxWidth, carrierHeight - boxHeight) / 2);
  const regionalMargin = Math.min(220, margin(Math.max(boxWidth, boxHeight)), Math.max(limits.minMarginPixels, availableNativeMargin));
  const marginX = effectiveRegional ? regionalMargin : margin(boxWidth);
  const marginY = effectiveRegional ? regionalMargin : margin(boxHeight);
  const baseX0 = Math.max(0, minX - marginX), baseX1 = Math.min(sourceWidth, maxX + 1 + marginX);
  const baseY0 = Math.max(0, minY - marginY), baseY1 = Math.min(sourceHeight, maxY + 1 + marginY);
  // Snap to the carrier aspect, never magnifying past the mapping's 8x limit (a frame-edge clamp can leave a tiny window).
  const ratio = carrierWidth / carrierHeight;
  const baseMinWidth = effectiveRegional ? Math.max(256, Math.ceil(carrierWidth / 4)) : Math.ceil(carrierWidth / 8);
  const baseMinHeight = effectiveRegional ? Math.max(256, Math.ceil(carrierHeight / 4)) : Math.ceil(carrierHeight / 8);
  const minWidth = scaleCap !== undefined ? Math.max(baseMinWidth, Math.ceil(carrierWidth / scaleCap)) : baseMinWidth;
  const minHeight = scaleCap !== undefined ? Math.max(baseMinHeight, Math.ceil(carrierHeight / scaleCap)) : baseMinHeight;
  const minMargin = limits.minMarginPixels;
  const maxDistortion = limits.maxAspectDistortion;
  const protectedStartX = Math.max(0, minX - minMargin);
  const protectedEndX = Math.min(sourceWidth, maxX + 1 + minMargin);
  const protectedStartY = Math.max(0, minY - minMargin);
  const protectedEndY = Math.min(sourceHeight, maxY + 1 + minMargin);
  const fullW = fullFrameCarrier?.width ?? carrierWidth;
  const fullH = fullFrameCarrier?.height ?? carrierHeight;
  const fullFrameLinearScale = Math.min(fullW / sourceWidth, fullH / sourceHeight);
  const avoidBisect = options?.avoidBisectBoxes ?? [];

  const buildWindow = (contextWidth: number, contextHeight: number): GeminiFocusWindow | null => {
    let x0 = baseX0, x1 = baseX1, y0 = baseY0, y1 = baseY1;
    const snappedWidth = Math.max(x1 - x0, Math.round((y1 - y0) * ratio), contextWidth, effectiveRegional ? Math.ceil(contextHeight * ratio) : 0);
    const snappedHeight = Math.max(y1 - y0, Math.round((x1 - x0) / ratio), contextHeight, effectiveRegional ? Math.ceil(contextWidth / ratio) : 0);
    [x0, x1] = growSpan(x0, x1, snappedWidth, sourceWidth);
    [y0, y1] = growSpan(y0, y1, snappedHeight, sourceHeight);
    // If one axis hit the frame edge, trim only excess context margin above the minimum margin band so aspect stays within maxAspectDistortion.
    const maxAdmittedWidth = Math.floor((y1 - y0) * ratio * maxDistortion);
    if (x1 - x0 > maxAdmittedWidth && protectedEndX - protectedStartX <= maxAdmittedWidth) {
      [x0, x1] = trimMarginSpan(x0, x1, protectedStartX, protectedEndX, maxAdmittedWidth);
    }
    const maxAdmittedHeight = Math.floor((x1 - x0) / ratio * maxDistortion);
    if (y1 - y0 > maxAdmittedHeight && protectedEndY - protectedStartY <= maxAdmittedHeight) {
      [y0, y1] = trimMarginSpan(y0, y1, protectedStartY, protectedEndY, maxAdmittedHeight);
    }
    if (avoidBisect.length) {
      const across = (lo: number, hi: number, s: number, e: number) => s < hi && e > lo;
      [x0, x1] = avoidBisectSpan(x0, x1, sourceWidth, protectedStartX, protectedEndX,
        avoidBisect.filter(box => across(y0, y1, box.y, box.y + box.height)).map(box => [box.x, box.x + box.width] as const));
      [y0, y1] = avoidBisectSpan(y0, y1, sourceHeight, protectedStartY, protectedEndY,
        avoidBisect.filter(box => across(x0, x1, box.x, box.x + box.width)).map(box => [box.y, box.y + box.height] as const));
    }
    if (x1 - x0 === sourceWidth && y1 - y0 === sourceHeight) return null;
    const mapping = createGeminiFrameMapping(x1 - x0, y1 - y0, carrierWidth, carrierHeight);
    if (!mapping) return null;
    if (effectiveRegional && (mapping.sourceWidth < minWidth || mapping.sourceHeight < minHeight
      || mapping.scaleX < 1 || mapping.scaleY < 1)) return null;
    if (scaleCap !== undefined && (mapping.scaleX > scaleCap + 1e-6 || mapping.scaleY > scaleCap + 1e-6)) return null;
    // Focus windows must stay near-isotropic so the image model never receives a heavily stretched crop that defeats alignment.
    if (Math.max(mapping.scaleX / mapping.scaleY, mapping.scaleY / mapping.scaleX) > maxDistortion) return null;
    const carrierLinearScale = Math.min(mapping.scaleX, mapping.scaleY);
    if (carrierLinearScale / fullFrameLinearScale < limits.minLinearScaleGain) return null;
    return Object.freeze({ sourceWidth, sourceHeight, x: x0, y: y0, width: x1 - x0, height: y1 - y0, mapping });
  };

  if (!surgical) {
    // Keep small regional crops within ~2x upscaling when the source photo can supply wider surrounding context,
    // avoiding 4x upscaled macro patches that starve registration landmarks and provoke carrier re-sharpening.
    const contextWidth = effectiveRegional
      ? Math.max(minWidth, Math.min(Math.floor(sourceWidth * 0.75), Math.ceil(carrierWidth / 2)))
      : minWidth;
    const contextHeight = effectiveRegional
      ? Math.max(minHeight, Math.min(Math.floor(sourceHeight * 0.75), Math.ceil(carrierHeight / 2)))
      : minHeight;
    return buildWindow(contextWidth, contextHeight);
  }

  // Surgical regional mode targets a Goldilocks crop: tight enough that small post-draft defects stay visually
  // prominent on the carrier (starting at max(256, 3 * max(bw, bh))), expanding up to 512 px only until the crop
  // has enough clean exterior textured anchors for registration while keeping upscale <= targetScaleCap (4.0x).
  const maxAdaptiveEdge = Math.max(
    GEMINI_SURGICAL_FOCUS_LIMITS.maxAdaptiveEdgePixels,
    minWidth,
    minHeight,
  );
  const startEdge = Math.min(
    maxAdaptiveEdge,
    Math.max(
      GEMINI_SURGICAL_FOCUS_LIMITS.minEdgePixels,
      GEMINI_SURGICAL_FOCUS_LIMITS.boxScaleMultiplier * Math.max(boxWidth, boxHeight),
    ),
  );
  const candidateEdges: number[] = [startEdge];
  for (let edge = Math.ceil((startEdge + 1) / GEMINI_SURGICAL_FOCUS_LIMITS.adaptiveStepPixels) * GEMINI_SURGICAL_FOCUS_LIMITS.adaptiveStepPixels;
    edge < maxAdaptiveEdge;
    edge += GEMINI_SURGICAL_FOCUS_LIMITS.adaptiveStepPixels) {
    candidateEdges.push(edge);
  }
  if (candidateEdges[candidateEdges.length - 1] !== maxAdaptiveEdge) candidateEdges.push(maxAdaptiveEdge);

  const minExteriorAnchors = options?.minExteriorAnchors ?? GEMINI_SURGICAL_FOCUS_LIMITS.minExteriorAnchors;
  const minExteriorAnchorShare = options?.minExteriorAnchorShare ?? GEMINI_SURGICAL_FOCUS_LIMITS.minExteriorAnchorShare;
  const source = options?.source && options.source.length === sourceWidth * sourceHeight * 4 ? options.source : null;
  const longCarrier = Math.max(carrierWidth, carrierHeight);
  let bestFallback: { readonly window: GeminiFocusWindow; readonly anchors: number } | null = null;

  for (const edge of candidateEdges) {
    const targetScale = Math.min(scaleCap ?? GEMINI_SURGICAL_FOCUS_LIMITS.defaultTargetScaleCap, longCarrier / edge);
    const contextWidth = Math.max(minWidth, Math.min(Math.floor(sourceWidth * 0.75), Math.ceil(carrierWidth / targetScale)));
    const contextHeight = Math.max(minHeight, Math.min(Math.floor(sourceHeight * 0.75), Math.ceil(carrierHeight / targetScale)));
    const candidate = buildWindow(contextWidth, contextHeight);
    if (!candidate) continue;
    if (!source) return candidate;
    const stats = measureGeminiFocusWindowAnchors(source, mask, sourceWidth, sourceHeight, candidate);
    if (stats.exteriorAnchorCount >= minExteriorAnchors && stats.focusExteriorShare >= minExteriorAnchorShare) {
      return candidate;
    }
    if (!bestFallback || stats.exteriorAnchorCount > bestFallback.anchors
      || (stats.exteriorAnchorCount === bestFallback.anchors && candidate.width * candidate.height > bestFallback.window.width * bestFallback.window.height)) {
      bestFallback = { window: candidate, anchors: stats.exteriorAnchorCount };
    }
  }
  return bestFallback?.window ?? null;
}
function admittedWindow(window: GeminiFocusWindow): void {
  admitted(window.mapping);
  const { sourceWidth, sourceHeight, x, y, width, height, mapping } = window;
  if (!geometry(sourceWidth, sourceHeight, GENERAL_IMAGE_LIMITS.maxPixels) || !Number.isSafeInteger(x) || !Number.isSafeInteger(y) || x < 0 || y < 0 || mapping.sourceWidth !== width || mapping.sourceHeight !== height || x + width > sourceWidth || y + height > sourceHeight) throw new Error('Gemini focus window is not admitted.');
}
/** The window's rows of a source-sized RGBA frame; the caller zeroes it after use. */
export function cropGeminiFocusWindow(frame: Uint8Array, window: GeminiFocusWindow): Uint8Array {
  admittedWindow(window);
  const { sourceWidth, sourceHeight, x, y, width, height } = window;
  if (frame.length !== sourceWidth * sourceHeight * 4) throw new Error('Gemini focus window dimensions are invalid.');
  const output = new Uint8Array(width * height * 4);
  for (let row = 0; row < height; row++) output.set(frame.subarray(((row + y) * sourceWidth + x) * 4, ((row + y) * sourceWidth + x + width) * 4), row * width * 4);
  return output;
}
/**
 * Copies window RGB back only under (native mask ∩ window) and visible source alpha, feathered like the full-frame
 * paste with distances measured on the whole native mask; every other byte stays the source's.
 */
export function pasteGeminiFocusWindow(windowPixels: Uint8Array, source: Uint8Array, mask: Uint8Array, window: GeminiFocusWindow, feather: number = GEMINI_PASTE_FEATHER_PIXELS): Uint8Array {
  admittedWindow(window);
  const { sourceWidth, sourceHeight, x, y, width, height } = window;
  if (windowPixels.length !== width * height * 4 || source.length !== sourceWidth * sourceHeight * 4 || mask.length !== source.length) throw new Error('Gemini focus window restoration dimensions are invalid.');
  const output = new Uint8Array(source), weights = geminiPasteWeights(mask, sourceWidth, sourceHeight, feather);
  for (let row = 0; row < height; row++) for (let column = 0; column < width; column++) {
    const pixel = (row + y) * sourceWidth + column + x, offset = pixel * 4, from = (row * width + column) * 4;
    if (source[offset + 3] === 0 || weights[pixel] === 0) continue;
    blend(output, offset, windowPixels, from, weights[pixel]!);
  }
  return output;
}
export function geminiFocusWindowMeasurements(window: GeminiFocusWindow): Readonly<Record<string, number>> {
  admittedWindow(window);
  // Version 2 reuses the full-frame keys: the carrier origin sits at source (x, y) and the window size is carrier / scale.
  return { ...geminiFrameMappingMeasurements(window.mapping), frameMappingVersion: 2, carrierSourceX: window.x, carrierSourceY: window.y,
    carrierSourceAreaFraction: window.width * window.height / (window.sourceWidth * window.sourceHeight) };
}

/**
 * Bounds for pure global similarity (translation + small uniform scale) registration on the unchanged exterior
 * outside the edit mask before the strict pixel-lock alignment check (ADR 0163: never warps or rotates).
 */
export const GEMINI_REGISTRATION_LIMITS = Object.freeze({
  minScale: 0.96,
  maxScale: 1.04,
  maxShiftFraction: 0.04,
  minMaxShiftPx: 2,
  maxShiftCapPx: 16,
  minCleanDistancePx: 3,
  minTextureGradient: 12,
  minAnchors: 16,
  maxCoarseAnchors: 512,
  maxFineAnchors: 2048,
  outlierCap: 40,
  maxMeanOffset: 16,
  earlyExitLoss: 1.5,
  minRelativeImprovement: 0.15,
  minAbsoluteImprovement: 1.0,
  maxAcceptedLoss: 10,
  minScaleImprovementOverTranslation: 0.5,
  minInBoundsFraction: 0.85,
});

const REGIONAL_REGISTRATION_LIMITS = Object.freeze({
  maxShift: 24,
  minScale: 0.94,
  maxScale: 1.06,
  minSectorSpan: 0.35,
  maxSectorResidual: 8.5,
});

type CarrierTransform = Readonly<{ dx: number; dy: number; scaleX: number; scaleY: number }>;
type CarrierFit = CarrierTransform & { readonly loss: number };

export interface GeminiCarrierRegistrationInput {
  /** Decoded carrier RGBA pixels (`candidateWidth x candidateHeight`), or already target-sized pixels. */
  readonly candidate: Uint8Array;
  readonly candidateWidth: number;
  readonly candidateHeight: number;
  /** Target-sized RGBA reference (transport-roundtripped source when resampled, else source). */
  readonly reference: Uint8Array;
  readonly mask: Uint8Array;
  readonly targetWidth: number;
  readonly targetHeight: number;
  /** Full-frame or focus-window mapping from target to carrier; null for padded or direct target frames. */
  readonly mapping: GeminiFrameMapping | null;
  readonly padX?: number;
  readonly padY?: number;
  /** Regional corrections need agreement between separated clean sectors. */
  readonly requireFarAgreement?: boolean;
}

export interface GeminiCarrierRegistrationResult {
  readonly pixels: Uint8Array;
  readonly reRegistered: boolean;
  readonly shiftX: number;
  readonly shiftY: number;
  /** Geometric mean retained for consumers that report one scale. */
  readonly scale: number;
  readonly scaleX: number;
  readonly scaleY: number;
  readonly lossBefore: number;
  readonly lossAfter: number;
  readonly anchorCount: number;
}

function cropCarrierDirect(bytes: Uint8Array, width: number, height: number, targetWidth: number, targetHeight: number, padX: number, padY: number): Uint8Array {
  if (width === targetWidth && height === targetHeight && padX === 0 && padY === 0) return new Uint8Array(bytes);
  const output = new Uint8Array(targetWidth * targetHeight * 4);
  for (let row = 0; row < targetHeight; row++) {
    const srcStart = ((row + padY) * width + padX) * 4;
    output.set(bytes.subarray(srcStart, srcStart + targetWidth * 4), row * targetWidth * 4);
  }
  return output;
}

/**
 * Single-pass premultiplied linear-light bilinear resample from carrier `candidate` directly to target geometry
 * under the exact global similarity transform `m = c + (t - c) * scale + shift` (zero rotation, zero warp).
 */
function resampleCarrierSimilarity(
  candidate: Uint8Array,
  candidateWidth: number,
  candidateHeight: number,
  targetWidth: number,
  targetHeight: number,
  mapping: GeminiFrameMapping | null,
  padX: number,
  padY: number,
  shiftX: number,
  shiftY: number,
  scale: number,
): Uint8Array {
  const output = new Uint8Array(targetWidth * targetHeight * 4);
  const cx = (targetWidth - 1) / 2;
  const cy = (targetHeight - 1) / 2;
  const sxScale = mapping ? mapping.scaleX : 1;
  const syScale = mapping ? mapping.scaleY : 1;
  const sxBias = mapping ? 0.5 * sxScale - 0.5 : padX;
  const syBias = mapping ? 0.5 * syScale - 0.5 : padY;
  const maxX = candidateWidth - 1;
  const maxY = candidateHeight - 1;
  for (let ty = 0; ty < targetHeight; ty++) {
    const my = cy + (ty - cy) * scale + shiftY;
    const ky = Math.max(0, Math.min(maxY, my * syScale + syBias));
    const y0 = Math.floor(ky), y1 = Math.min(maxY, y0 + 1), fy = ky - y0;
    const row0 = y0 * candidateWidth, row1 = y1 * candidateWidth;
    for (let tx = 0; tx < targetWidth; tx++) {
      const mx = cx + (tx - cx) * scale + shiftX;
      const kx = Math.max(0, Math.min(maxX, mx * sxScale + sxBias));
      const x0 = Math.floor(kx), x1 = Math.min(maxX, x0 + 1), fx = kx - x0;
      const a = (row0 + x0) * 4, b = (row0 + x1) * 4, c = (row1 + x0) * 4, d = (row1 + x1) * 4;
      const wa = (1 - fx) * (1 - fy) * candidate[a + 3]! / 255;
      const wb = fx * (1 - fy) * candidate[b + 3]! / 255;
      const wc = (1 - fx) * fy * candidate[c + 3]! / 255;
      const wd = fx * fy * candidate[d + 3]! / 255;
      const alpha = wa + wb + wc + wd;
      const dest = (ty * targetWidth + tx) * 4;
      output[dest + 3] = Math.round(alpha * 255);
      if (alpha > 0) {
        for (let channel = 0; channel < 3; channel++) {
          output[dest + channel] = srgbByte((
            linear[candidate[a + channel]!]! * wa
            + linear[candidate[b + channel]!]! * wb
            + linear[candidate[c + channel]!]! * wc
            + linear[candidate[d + channel]!]! * wd
          ) / alpha);
        }
      }
    }
  }
  return output;
}

function cubicAxis(outputSize: number, inputSize: number, scale: number, offset: number) {
  const taps = new Int32Array(outputSize * 4), weights = new Float64Array(outputSize * 4);
  for (let i = 0; i < outputSize; i++) {
    const coordinate = Math.max(0, Math.min(inputSize - 1, i * scale + offset));
    const base = Math.floor(coordinate), f = coordinate - base;
    const f2 = f * f, f3 = f2 * f;
    const start = i * 4;
    for (let tap = 0; tap < 4; tap++) taps[start + tap] = Math.max(0, Math.min(inputSize - 1, base + tap - 1));
    weights[start] = -0.5 * f + f2 - 0.5 * f3;
    weights[start + 1] = 1 - 2.5 * f2 + 1.5 * f3;
    weights[start + 2] = 0.5 * f + 2 * f2 - 1.5 * f3;
    weights[start + 3] = -0.5 * f2 + 0.5 * f3;
  }
  return { taps, weights };
}

/** Sample the corrected crop directly from the decoded carrier, avoiding a second resize of the patch. */
function resampleRegisteredRegion(input: GeminiCarrierRegistrationInput, transform: CarrierTransform): Uint8Array {
  const { candidate, candidateWidth, candidateHeight, targetWidth, targetHeight, mapping } = input;
  const { dx, dy, scaleX, scaleY } = transform;
  const mx = mapping?.scaleX ?? 1, my = mapping?.scaleY ?? 1;
  const ox = mapping?.offsetX ?? input.padX ?? 0, oy = mapping?.offsetY ?? input.padY ?? 0;
  const xAxis = cubicAxis(targetWidth, candidateWidth, scaleX * mx, ox + mx * (dx + (1 - scaleX) * (targetWidth - 1) / 2));
  const yAxis = cubicAxis(targetHeight, candidateHeight, scaleY * my, oy + my * (dy + (1 - scaleY) * (targetHeight - 1) / 2));
  const output = new Uint8Array(targetWidth * targetHeight * 4);
  for (let y = 0; y < targetHeight; y++) for (let x = 0; x < targetWidth; x++) {
    let alpha = 0, red = 0, green = 0, blue = 0;
    for (let j = 0; j < 4; j++) {
      const row = yAxis.taps[y * 4 + j]! * candidateWidth;
      const wy = yAxis.weights[y * 4 + j]!;
      for (let i = 0; i < 4; i++) {
        const at = (row + xAxis.taps[x * 4 + i]!) * 4;
        const weight = wy * xAxis.weights[x * 4 + i]! * candidate[at + 3]! / 255;
        alpha += weight;
        red += weight * linear[candidate[at]!]!;
        green += weight * linear[candidate[at + 1]!]!;
        blue += weight * linear[candidate[at + 2]!]!;
      }
    }
    const at = (y * targetWidth + x) * 4;
    output[at + 3] = Math.round(Math.max(0, Math.min(1, alpha)) * 255);
    if (output[at + 3] !== 0) {
      output[at] = srgbByte(red / alpha);
      output[at + 1] = srgbByte(green / alpha);
      output[at + 2] = srgbByte(blue / alpha);
    }
  }
  return output;
}

/** Separable box blur over RGB channels (alpha copied); widens sharp edges for coarse basin search only. */
function boxBlurRgb(bytes: Uint8Array, width: number, height: number, radiusX: number, radiusY: number): Uint8Array {
  const rx = Math.max(0, Math.min(radiusX, width - 1));
  const ry = Math.max(0, Math.min(radiusY, height - 1));
  if (rx === 0 && ry === 0) return new Uint8Array(bytes);
  const horiz = new Uint8Array(bytes.length);
  for (let y = 0; y < height; y++) {
    const row = y * width;
    let sr = 0, sg = 0, sb = 0, count = 0;
    for (let x = 0; x <= Math.min(rx, width - 1); x++) {
      const at = (row + x) * 4;
      sr += bytes[at]!; sg += bytes[at + 1]!; sb += bytes[at + 2]!; count++;
    }
    for (let x = 0; x < width; x++) {
      const dst = (row + x) * 4;
      horiz[dst] = Math.round(sr / count);
      horiz[dst + 1] = Math.round(sg / count);
      horiz[dst + 2] = Math.round(sb / count);
      horiz[dst + 3] = bytes[dst + 3]!;
      const addX = x + rx + 1;
      if (addX < width) {
        const at = (row + addX) * 4;
        sr += bytes[at]!; sg += bytes[at + 1]!; sb += bytes[at + 2]!; count++;
      }
      const remX = x - rx;
      if (remX >= 0) {
        const at = (row + remX) * 4;
        sr -= bytes[at]!; sg -= bytes[at + 1]!; sb -= bytes[at + 2]!; count--;
      }
    }
  }
  if (ry === 0) return horiz;
  const out = new Uint8Array(bytes.length);
  for (let x = 0; x < width; x++) {
    let sr = 0, sg = 0, sb = 0, count = 0;
    for (let y = 0; y <= Math.min(ry, height - 1); y++) {
      const at = (y * width + x) * 4;
      sr += horiz[at]!; sg += horiz[at + 1]!; sb += horiz[at + 2]!; count++;
    }
    for (let y = 0; y < height; y++) {
      const dst = (y * width + x) * 4;
      out[dst] = Math.round(sr / count);
      out[dst + 1] = Math.round(sg / count);
      out[dst + 2] = Math.round(sb / count);
      out[dst + 3] = horiz[dst + 3]!;
      const addY = y + ry + 1;
      if (addY < height) {
        const at = (addY * width + x) * 4;
        sr += horiz[at]!; sg += horiz[at + 1]!; sb += horiz[at + 2]!; count++;
      }
      const remY = y - ry;
      if (remY >= 0) {
        const at = (remY * width + x) * 4;
        sr -= horiz[at]!; sg -= horiz[at + 1]!; sb -= horiz[at + 2]!; count--;
      }
    }
  }
  return out;
}

/** Keeps at most `limit` spatially distinct basins so periodic aliases cannot crowd out the true shift. */
function pushDistinctBasin(basins: CarrierFit[], candidate: CarrierFit, spatialRadius: number, limit: number): void {
  if (!Number.isFinite(candidate.loss) || (basins.length === limit && candidate.loss >= basins[limit - 1]!.loss)) return;
  const near = basins.findIndex(basin => Math.abs(basin.dx - candidate.dx) <= spatialRadius && Math.abs(basin.dy - candidate.dy) <= spatialRadius);
  if (near >= 0 && candidate.loss >= basins[near]!.loss) return;
  if (near >= 0) basins.splice(near, 1);
  basins.push(candidate);
  basins.sort((a, b) => a.loss - b.loss);
  if (basins.length > limit) basins.pop();
}

function fitRegionalCarrier(
  identityLoss: number,
  smoothedCoarseLoss: (t: CarrierTransform) => number,
  sharpCoarseLoss: (t: CarrierTransform) => number,
  fineLoss: (t: CarrierTransform) => number,
): CarrierFit {
  const { maxShift, minScale, maxScale } = REGIONAL_REGISTRATION_LIMITS;
  const coarseScales = [0.94, 0.96, 0.98, 1, 1.02, 1.04, 1.06];
  const identity: CarrierTransform = { dx: 0, dy: 0, scaleX: 1, scaleY: 1 };
  const clampShift = (value: number) => Math.max(-maxShift, Math.min(maxShift, value));
  const clampScale = (value: number) => Math.max(minScale, Math.min(maxScale, value));

  // Separate translation, isotropic, and anisotropic pools with spatial deduplication so neither periodic
  // texture aliases nor collinear one-sided stretches can crowd out the true basin.
  const transBasins: CarrierFit[] = [];
  for (let dy = -maxShift; dy <= maxShift; dy += 2) for (let dx = -maxShift; dx <= maxShift; dx += 2) {
    const point = { dx, dy, scaleX: 1, scaleY: 1 };
    pushDistinctBasin(transBasins, { ...point, loss: smoothedCoarseLoss(point) }, 3, 4);
  }
  const localRadius = Math.min(8, maxShift);
  const localSharpBasins: CarrierFit[] = [];
  for (let dy = -localRadius; dy <= localRadius; dy += 1) for (let dx = -localRadius; dx <= localRadius; dx += 1) {
    const point = { dx, dy, scaleX: 1, scaleY: 1 };
    pushDistinctBasin(localSharpBasins, { ...point, loss: sharpCoarseLoss(point) }, 2, 4);
  }
  for (const basin of localSharpBasins) pushDistinctBasin(transBasins, basin, 2, 8);
  if (!transBasins.some(basin => Math.abs(basin.dx) <= 1 && Math.abs(basin.dy) <= 1)) {
    transBasins.push({ ...identity, loss: identityLoss });
  }

  // Stage 1: pure translation on unsmoothed fine anchors.
  const refineTranslation = (start: CarrierTransform): CarrierFit => {
    let fit: CarrierFit = { ...start, scaleX: 1, scaleY: 1, loss: fineLoss({ ...start, scaleX: 1, scaleY: 1 }) };
    for (const step of [2, 1, 0.5, 0.25] as const) {
      for (let iter = 0; iter < 4; iter++) {
        const base = fit;
        for (const ox of [-1, 0, 1]) for (const oy of [-1, 0, 1]) {
          if (ox === 0 && oy === 0) continue;
          const point = { dx: clampShift(base.dx + ox * step), dy: clampShift(base.dy + oy * step), scaleX: 1, scaleY: 1 };
          const loss = fineLoss(point);
          if (loss < fit.loss) fit = { ...point, loss };
        }
        if (fit === base) break;
      }
    }
    return fit;
  };
  let bestTrans: CarrierFit = { ...identity, loss: identityLoss };
  for (const basin of transBasins) {
    const fit = refineTranslation(basin);
    if (fit.loss < bestTrans.loss) bestTrans = fit;
  }

  // Stage 2: isotropic similarity (dx, dy, uniform scale) on unsmoothed fine anchors.
  const isoBasins: CarrierFit[] = [];
  for (const scale of coarseScales) {
    for (let dy = -maxShift; dy <= maxShift; dy += 2) for (let dx = -maxShift; dx <= maxShift; dx += 2) {
      const point = { dx, dy, scaleX: scale, scaleY: scale };
      pushDistinctBasin(isoBasins, { ...point, loss: smoothedCoarseLoss(point) }, 4, 4);
    }
  }
  // Also probe unsmoothed isotropic scales around identity so periodic textures narrower than the blur never alias.
  const sharpIsoBasins: CarrierFit[] = [];
  for (const scale of [0.96, 0.98, 1, 1.02, 1.04]) {
    for (let dy = -4; dy <= 4; dy += 1) for (let dx = -4; dx <= 4; dx += 1) {
      const point = { dx, dy, scaleX: scale, scaleY: scale };
      pushDistinctBasin(sharpIsoBasins, { ...point, loss: sharpCoarseLoss(point) }, 1, 4);
    }
  }
  for (const basin of sharpIsoBasins) pushDistinctBasin(isoBasins, basin, 1, 8);

  const refineIsotropic = (start: CarrierTransform): CarrierFit => {
    const s0 = clampScale((start.scaleX + start.scaleY) / 2);
    let fit: CarrierFit = { dx: start.dx, dy: start.dy, scaleX: s0, scaleY: s0, loss: fineLoss({ dx: start.dx, dy: start.dy, scaleX: s0, scaleY: s0 }) };
    for (const [shiftStep, scaleStep] of [[1.5, 0.01], [1.0, 0.005], [0.5, 0.003], [0.25, 0.001]] as const) {
      for (let iter = 0; iter < 4; iter++) {
        const base = fit;
        for (const ox of [-1, 0, 1]) for (const oy of [-1, 0, 1]) for (const os of [-1, 0, 1]) {
          if (ox === 0 && oy === 0 && os === 0) continue;
          const s = clampScale(base.scaleX + os * scaleStep);
          const point = { dx: clampShift(base.dx + ox * shiftStep), dy: clampShift(base.dy + oy * shiftStep), scaleX: s, scaleY: s };
          const loss = fineLoss(point);
          if (loss < fit.loss) fit = { ...point, loss };
        }
        if (fit === base) break;
      }
    }
    return fit;
  };
  let bestIso: CarrierFit = bestTrans;
  for (const basin of [...isoBasins, bestTrans, { ...identity, loss: identityLoss }]) {
    const fit = refineIsotropic(basin);
    if (fit.loss < bestIso.loss) bestIso = fit;
  }

  const extraDofMargin = 0.25;
  let best = bestTrans;
  if (bestIso.loss + extraDofMargin < best.loss || (best.loss >= GEMINI_REGISTRATION_LIMITS.maxAcceptedLoss && bestIso.loss < best.loss)) {
    best = bestIso;
  }
  // Skip the expensive anisotropic 4D sweep when translation or isotropic scale already achieves a tight lock.
  if (best.loss <= 2.5 && best.loss < identityLoss * 0.5) {
    return best;
  }

  // Stage 3: decoupled anisotropic refinement when isotropic alignment leaves residual axis stretch.
  const anisoBasins: CarrierFit[] = [];
  for (const scaleX of coarseScales) for (const scaleY of coarseScales) {
    if (scaleX === scaleY) continue;
    for (let dy = -maxShift; dy <= maxShift; dy += 2) for (let dx = -maxShift; dx <= maxShift; dx += 2) {
      const point = { dx, dy, scaleX, scaleY };
      pushDistinctBasin(anisoBasins, { ...point, loss: smoothedCoarseLoss(point) }, 4, 6);
    }
  }
  const refineAnisotropic = (start: CarrierTransform): CarrierFit => {
    let fit: CarrierFit = { ...start, loss: fineLoss(start) };
    const tryPoint = (dx: number, dy: number, scaleX: number, scaleY: number) => {
      const point = { dx: clampShift(dx), dy: clampShift(dy), scaleX: clampScale(scaleX), scaleY: clampScale(scaleY) };
      const loss = fineLoss(point);
      if (loss < fit.loss) fit = { ...point, loss };
    };
    for (const [shiftStep, scaleStep] of [[1.5, 0.01], [0.75, 0.005], [0.25, 0.002], [0.25, 0.001]] as const) {
      for (let iter = 0; iter < 4; iter++) {
        const base = fit;
        // Evaluate translation, scale, and coupled axis moves from the same base so a single-axis shift
        // never greedily locks 3 sides and hides an exact scale move on the 4th side.
        for (const ox of [-1, 0, 1]) for (const oy of [-1, 0, 1]) {
          if (ox !== 0 || oy !== 0) tryPoint(base.dx + ox * shiftStep, base.dy + oy * shiftStep, base.scaleX, base.scaleY);
        }
        for (const osx of [-1, 0, 1]) for (const osy of [-1, 0, 1]) {
          if (osx !== 0 || osy !== 0) tryPoint(base.dx, base.dy, base.scaleX + osx * scaleStep, base.scaleY + osy * scaleStep);
        }
        for (const ox of [-1, 1]) for (const osx of [-1, 1]) {
          tryPoint(base.dx + ox * shiftStep, base.dy, base.scaleX + osx * scaleStep, base.scaleY);
        }
        for (const oy of [-1, 1]) for (const osy of [-1, 1]) {
          tryPoint(base.dx, base.dy + oy * shiftStep, base.scaleX, base.scaleY + osy * scaleStep);
        }
        if (fit === base) break;
      }
    }
    return fit;
  };
  let bestAniso: CarrierFit = bestIso;
  for (const basin of [...anisoBasins, bestIso]) {
    const fit = refineAnisotropic(basin);
    if (fit.loss < bestAniso.loss) bestAniso = fit;
  }

  if (bestAniso.loss + extraDofMargin < best.loss || (best.loss >= GEMINI_REGISTRATION_LIMITS.maxAcceptedLoss && bestAniso.loss < best.loss)) {
    best = bestAniso;
  }
  return best;
}

/**
 * Aligns a carrier using clean, outside-mask texture. Region crops admit independent axis scales
 * with spatial agreement. Aligned and textureless frames keep the transport's identity mapping.
 */
export function registerGeminiCarrierFrame(input: GeminiCarrierRegistrationInput): GeminiCarrierRegistrationResult {
  const { candidate, candidateWidth, candidateHeight, reference, mask, targetWidth, targetHeight, mapping } = input;
  const padX = mapping ? 0 : (input.padX ?? 0);
  const padY = mapping ? 0 : (input.padY ?? 0);
  if (mapping) {
    admitted(mapping);
    if (mapping.sourceWidth !== targetWidth || mapping.sourceHeight !== targetHeight || mapping.carrierWidth !== candidateWidth || mapping.carrierHeight !== candidateHeight) {
      throw new Error('Gemini registration mapping dimensions are invalid.');
    }
  }
  const targetCount = targetWidth * targetHeight;
  if (
    candidate.length !== candidateWidth * candidateHeight * 4
    || reference.length !== targetCount * 4
    || mask.length !== targetCount * 4
    || !mapping && (padX < 0 || padY < 0 || padX + targetWidth > candidateWidth || padY + targetHeight > candidateHeight)
  ) {
    throw new Error('Gemini registration dimensions are invalid.');
  }

  const identityPixels = () => mapping
    ? mapGeminiFullFrame(candidate, mapping)
    : cropCarrierDirect(candidate, candidateWidth, candidateHeight, targetWidth, targetHeight, padX, padY);
  const identityResult = (loss: number, anchorCount: number, pixels = identityPixels()): GeminiCarrierRegistrationResult => Object.freeze({
    pixels, reRegistered: false, shiftX: 0, shiftY: 0, scale: 1, scaleX: 1, scaleY: 1, lossBefore: loss, lossAfter: loss, anchorCount,
  });

  if (targetWidth <= 6 || targetHeight <= 6) return identityResult(0, 0);

  const minDist = GEMINI_REGISTRATION_LIMITS.minCleanDistancePx;
  const dist = new Uint8Array(targetCount);
  let maskMinX = targetWidth, maskMinY = targetHeight, maskMaxX = -1, maskMaxY = -1;
  let maskSumX = 0, maskSumY = 0, maskCount = 0;
  for (let i = 0; i < targetCount; i++) {
    if (mask[i * 4 + 3] === 0) dist[i] = minDist;
    else if (input.requireFarAgreement) {
      const x = i % targetWidth, y = (i - x) / targetWidth;
      maskMinX = Math.min(maskMinX, x); maskMaxX = Math.max(maskMaxX, x);
      maskMinY = Math.min(maskMinY, y); maskMaxY = Math.max(maskMaxY, y);
      maskSumX += x; maskSumY += y; maskCount++;
    }
  }
  for (let y = 0; y < targetHeight; y++) {
    const row = y * targetWidth;
    for (let x = 0; x < targetWidth; x++) {
      let d = dist[row + x]!;
      if (d === 0) continue;
      if (x > 0 && dist[row + x - 1]! + 1 < d) d = dist[row + x - 1]! + 1;
      if (y > 0) {
        const up = row - targetWidth + x;
        if (dist[up]! + 1 < d) d = dist[up]! + 1;
        if (x > 0 && dist[up - 1]! + 1 < d) d = dist[up - 1]! + 1;
        if (x + 1 < targetWidth && dist[up + 1]! + 1 < d) d = dist[up + 1]! + 1;
      }
      dist[row + x] = d;
    }
  }
  for (let y = targetHeight - 1; y >= 0; y--) {
    const row = y * targetWidth;
    for (let x = targetWidth - 1; x >= 0; x--) {
      let d = dist[row + x]!;
      if (d === 0) continue;
      if (x + 1 < targetWidth && dist[row + x + 1]! + 1 < d) d = dist[row + x + 1]! + 1;
      if (y + 1 < targetHeight) {
        const dn = row + targetWidth + x;
        if (dist[dn]! + 1 < d) d = dist[dn]! + 1;
        if (x > 0 && dist[dn - 1]! + 1 < d) d = dist[dn - 1]! + 1;
        if (x + 1 < targetWidth && dist[dn + 1]! + 1 < d) d = dist[dn + 1]! + 1;
      }
      dist[row + x] = d;
    }
  }

  // Collect clean outside-mask textured anchors (d >= 3, outside-to-outside gradient >= 12).
  const rawAnchors: number[] = [];
  const minGrad = GEMINI_REGISTRATION_LIMITS.minTextureGradient;
  for (let y = 1; y < targetHeight - 1; y++) {
    const row = y * targetWidth;
    for (let x = 1; x < targetWidth - 1; x++) {
      const idx = row + x;
      if (dist[idx]! < minDist || reference[idx * 4 + 3]! === 0) continue;
      const off = idx * 4;
      let maxG = 0;
      const n0 = idx - 1, n1 = idx + 1, n2 = idx - targetWidth, n3 = idx + targetWidth;
      if (dist[n0]! >= minDist && reference[n0 * 4 + 3]! > 0) {
        maxG = Math.max(maxG, Math.abs(reference[off]! - reference[n0 * 4]!), Math.abs(reference[off + 1]! - reference[n0 * 4 + 1]!), Math.abs(reference[off + 2]! - reference[n0 * 4 + 2]!));
      }
      if (dist[n1]! >= minDist && reference[n1 * 4 + 3]! > 0) {
        maxG = Math.max(maxG, Math.abs(reference[off]! - reference[n1 * 4]!), Math.abs(reference[off + 1]! - reference[n1 * 4 + 1]!), Math.abs(reference[off + 2]! - reference[n1 * 4 + 2]!));
      }
      if (dist[n2]! >= minDist && reference[n2 * 4 + 3]! > 0) {
        maxG = Math.max(maxG, Math.abs(reference[off]! - reference[n2 * 4]!), Math.abs(reference[off + 1]! - reference[n2 * 4 + 1]!), Math.abs(reference[off + 2]! - reference[n2 * 4 + 2]!));
      }
      if (dist[n3]! >= minDist && reference[n3 * 4 + 3]! > 0) {
        maxG = Math.max(maxG, Math.abs(reference[off]! - reference[n3 * 4]!), Math.abs(reference[off + 1]! - reference[n3 * 4 + 1]!), Math.abs(reference[off + 2]! - reference[n3 * 4 + 2]!));
      }
      if (maxG >= minGrad) rawAnchors.push(idx);
    }
  }

  if (rawAnchors.length < GEMINI_REGISTRATION_LIMITS.minAnchors) {
    return identityResult(0, rawAnchors.length);
  }

  const buildTable = (indices: readonly number[], maxCount: number, refBytes: Uint8Array = reference) => {
    const stride = Math.max(1, Math.ceil(indices.length / maxCount));
    const count = Math.ceil(indices.length / stride);
    const ax = new Float32Array(count), ay = new Float32Array(count);
    const sr = new Float32Array(count), sg = new Float32Array(count), sb = new Float32Array(count);
    for (let out = 0, src = 0; src < indices.length; src += stride, out++) {
      const idx = indices[src]!;
      const x = idx % targetWidth, y = (idx - x) / targetWidth;
      ax[out] = x; ay[out] = y;
      sr[out] = refBytes[idx * 4]!; sg[out] = refBytes[idx * 4 + 1]!; sb[out] = refBytes[idx * 4 + 2]!;
    }
    return { count, ax, ay, sr, sg, sb };
  };

  const sectorOf = (x: number, y: number, centerX: number, centerY: number, halfW: number, halfH: number): number => {
    const dx = x - centerX, dy = y - centerY;
    return Math.abs(dx) * halfH >= Math.abs(dy) * halfW ? Number(dx >= 0) : 2 + Number(dy >= 0);
  };

  const buildSectorBalancedIndices = (
    indices: readonly number[],
    maxCount: number,
    centerX: number,
    centerY: number,
    halfW: number,
    halfH: number,
  ): number[] => {
    if (indices.length <= maxCount) return [...indices];
    const buckets: number[][] = [[], [], [], []];
    for (const idx of indices) {
      const x = idx % targetWidth, y = (idx - x) / targetWidth;
      buckets[sectorOf(x, y, centerX, centerY, halfW, halfH)]!.push(idx);
    }
    const quotas = [0, 0, 0, 0];
    let remaining = maxCount;
    const active = [0, 1, 2, 3].filter(s => buckets[s]!.length > 0);
    while (remaining > 0 && active.length > 0) {
      const share = Math.max(1, Math.floor(remaining / active.length));
      let progressed = false;
      for (let i = active.length - 1; i >= 0; i--) {
        const s = active[i]!;
        const room = buckets[s]!.length - quotas[s]!;
        const take = Math.min(room, share, remaining);
        if (take > 0) {
          quotas[s]! += take;
          remaining -= take;
          progressed = true;
        }
        if (quotas[s]! >= buckets[s]!.length) active.splice(i, 1);
      }
      if (!progressed) break;
    }
    const selected: number[] = [];
    for (let s = 0; s < 4; s++) {
      const bucket = buckets[s]!, quota = quotas[s]!;
      if (quota <= 0) continue;
      if (quota >= bucket.length) {
        for (const idx of bucket) selected.push(idx);
      } else {
        for (let k = 0; k < quota; k++) {
          selected.push(bucket[Math.floor((k * bucket.length) / quota)]!);
        }
      }
    }
    return selected;
  };

  const fineAnchors = buildTable(rawAnchors, GEMINI_REGISTRATION_LIMITS.maxFineAnchors);
  const coarseAnchors = fineAnchors.count > GEMINI_REGISTRATION_LIMITS.maxCoarseAnchors
    ? buildTable(rawAnchors, GEMINI_REGISTRATION_LIMITS.maxCoarseAnchors)
    : fineAnchors;

  const cx = (targetWidth - 1) / 2;
  const cy = (targetHeight - 1) / 2;
  const sxScale = mapping ? mapping.scaleX : 1;
  const syScale = mapping ? mapping.scaleY : 1;
  const sxBias = mapping ? 0.5 * sxScale - 0.5 : padX;
  const syBias = mapping ? 0.5 * syScale - 0.5 : padY;
  const maxKx = candidateWidth - 1;
  const maxKy = candidateHeight - 1;
  const cap = GEMINI_REGISTRATION_LIMITS.outlierCap;
  const maxOff = GEMINI_REGISTRATION_LIMITS.maxMeanOffset;
  const capacity = Math.min(rawAnchors.length, GEMINI_REGISTRATION_LIMITS.maxFineAnchors);
  const drBuf = new Float32Array(capacity);
  const dgBuf = new Float32Array(capacity);
  const dbBuf = new Float32Array(capacity);

  const evalLoss = (
    dx: number,
    dy: number,
    scale: number,
    table: typeof fineAnchors,
    scaleY = scale,
    sampleCandidate: Uint8Array = candidate,
  ): number => {
    const { count, ax, ay, sr, sg, sb } = table;
    let inBounds = 0, sumR = 0, sumG = 0, sumB = 0, inlierN = 0;
    for (let i = 0; i < count; i++) {
      const mx = cx + (ax[i]! - cx) * scale + dx;
      const my = cy + (ay[i]! - cy) * scaleY + dy;
      const kx = mx * sxScale + sxBias;
      const ky = my * syScale + syBias;
      if (kx < 0 || kx > maxKx || ky < 0 || ky > maxKy) continue;
      const x0 = Math.floor(kx), x1 = x0 < maxKx ? x0 + 1 : maxKx, fx = kx - x0;
      const y0 = Math.floor(ky), y1 = y0 < maxKy ? y0 + 1 : maxKy, fy = ky - y0;
      const w00 = (1 - fx) * (1 - fy), w10 = fx * (1 - fy), w01 = (1 - fx) * fy, w11 = fx * fy;
      const a = (y0 * candidateWidth + x0) * 4, b = (y0 * candidateWidth + x1) * 4;
      const c = (y1 * candidateWidth + x0) * 4, d = (y1 * candidateWidth + x1) * 4;
      const cr = w00 * sampleCandidate[a]! + w10 * sampleCandidate[b]! + w01 * sampleCandidate[c]! + w11 * sampleCandidate[d]!;
      const cg = w00 * sampleCandidate[a + 1]! + w10 * sampleCandidate[b + 1]! + w01 * sampleCandidate[c + 1]! + w11 * sampleCandidate[d + 1]!;
      const cb = w00 * sampleCandidate[a + 2]! + w10 * sampleCandidate[b + 2]! + w01 * sampleCandidate[c + 2]! + w11 * sampleCandidate[d + 2]!;
      const dr = cr - sr[i]!, dg = cg - sg[i]!, db = cb - sb[i]!;
      drBuf[inBounds] = dr; dgBuf[inBounds] = dg; dbBuf[inBounds] = db;
      inBounds++;
      if ((Math.abs(dr) + Math.abs(dg) + Math.abs(db)) / 3 <= cap) {
        sumR += dr; sumG += dg; sumB += db; inlierN++;
      }
    }
    if (inBounds < count * GEMINI_REGISTRATION_LIMITS.minInBoundsFraction) return Number.POSITIVE_INFINITY;
    // Remove bounded global exposure/white-balance offset during geometry search so mild drift never biases alignment.
    const offR = inlierN > 0 ? Math.max(-maxOff, Math.min(maxOff, sumR / inlierN)) : 0;
    const offG = inlierN > 0 ? Math.max(-maxOff, Math.min(maxOff, sumG / inlierN)) : 0;
    const offB = inlierN > 0 ? Math.max(-maxOff, Math.min(maxOff, sumB / inlierN)) : 0;
    let total = 0;
    for (let i = 0; i < inBounds; i++) {
      const err = (Math.abs(drBuf[i]! - offR) + Math.abs(dgBuf[i]! - offG) + Math.abs(dbBuf[i]! - offB)) / 3;
      total += err < cap ? err : cap;
    }
    return total / inBounds;
  };

  const identityLoss = evalLoss(0, 0, 1, fineAnchors);
  if (!Number.isFinite(identityLoss) || identityLoss <= GEMINI_REGISTRATION_LIMITS.earlyExitLoss) {
    return identityResult(Number.isFinite(identityLoss) ? identityLoss : 0, rawAnchors.length);
  }

  if (input.requireFarAgreement && maskCount > 0) {
    const centerX = maskSumX / maskCount, centerY = maskSumY / maskCount;
    const halfW = Math.max(1, (maskMaxX - maskMinX + 1) / 2);
    const halfH = Math.max(1, (maskMaxY - maskMinY + 1) / 2);
    const balancedFineIdx = buildSectorBalancedIndices(rawAnchors, GEMINI_REGISTRATION_LIMITS.maxFineAnchors, centerX, centerY, halfW, halfH);
    const balancedCoarseIdx = buildSectorBalancedIndices(rawAnchors, 256, centerX, centerY, halfW, halfH);
    const regionalFine = buildTable(balancedFineIdx, balancedFineIdx.length);
    const regionalCoarseSharp = buildTable(balancedCoarseIdx, balancedCoarseIdx.length);
    const regionalIdentityLoss = evalLoss(0, 0, 1, regionalFine);
    // Match 5x5 target-space coarse smoothing across target and carrier so narrow rims and crisp edges widen
    // into smooth capture basins; unsmoothed local probes and fine refinement preserve fine periodic textures.
    const smoothedRef = boxBlurRgb(reference, targetWidth, targetHeight, 2, 2);
    const smoothedCand = boxBlurRgb(candidate, candidateWidth, candidateHeight, Math.max(1, Math.round(2 * sxScale)), Math.max(1, Math.round(2 * syScale)));
    let fit: CarrierFit;
    try {
      const regionalCoarseSmoothed = buildTable(balancedCoarseIdx, balancedCoarseIdx.length, smoothedRef);
      fit = fitRegionalCarrier(
        regionalIdentityLoss,
        t => evalLoss(t.dx, t.dy, t.scaleX, regionalCoarseSmoothed, t.scaleY, smoothedCand),
        t => evalLoss(t.dx, t.dy, t.scaleX, regionalCoarseSharp, t.scaleY, candidate),
        t => evalLoss(t.dx, t.dy, t.scaleX, regionalFine, t.scaleY, candidate),
      );
    } finally {
      smoothedRef.fill(0);
      smoothedCand.fill(0);
    }
    const fineFitLoss = evalLoss(fit.dx, fit.dy, fit.scaleX, fineAnchors, fit.scaleY);
    const fallback = () => identityResult(identityLoss, rawAnchors.length);
    if (!(fit.loss < regionalIdentityLoss * (1 - GEMINI_REGISTRATION_LIMITS.minRelativeImprovement)
      && regionalIdentityLoss - fit.loss >= GEMINI_REGISTRATION_LIMITS.minAbsoluteImprovement
      && fit.loss < GEMINI_REGISTRATION_LIMITS.maxAcceptedLoss
      && fineFitLoss < GEMINI_REGISTRATION_LIMITS.maxAcceptedLoss)) return fallback();

    const left = (cx + (maskMinX - cx) * fit.scaleX + fit.dx) * sxScale + sxBias;
    const right = (cx + (maskMaxX - cx) * fit.scaleX + fit.dx) * sxScale + sxBias;
    const top = (cy + (maskMinY - cy) * fit.scaleY + fit.dy) * syScale + syBias;
    const bottom = (cy + (maskMaxY - cy) * fit.scaleY + fit.dy) * syScale + syBias;
    if (left < -0.5 || top < -0.5 || right > maxKx + 0.5 || bottom > maxKy + 0.5) return fallback();

    const original = identityPixels();
    const registered = resampleRegisteredRegion(input, fit);
    // A single bounded colour offset lets mild exposure drift reach the downstream drift check. Per-sector
    // offsets would hide a displaced edge. Use only covered anchors so clamped frame edges do not vote.
    const covered = rawAnchors.filter(index => {
      const x = index % targetWidth, y = (index - x) / targetWidth;
      const px = (cx + (x - cx) * fit.scaleX + fit.dx) * sxScale + sxBias;
      const py = (cy + (y - cy) * fit.scaleY + fit.dy) * syScale + syBias;
      return px >= 0 && px <= maxKx && py >= 0 && py <= maxKy;
    });
    const offsets = new Float64Array(3);
    let inliers = 0;
    for (const index of covered) {
      const at = index * 4;
      const dr = registered[at]! - reference[at]!, dg = registered[at + 1]! - reference[at + 1]!;
      const db = registered[at + 2]! - reference[at + 2]!;
      if ((Math.abs(dr) + Math.abs(dg) + Math.abs(db)) / 3 > cap) continue;
      offsets[0]! += dr; offsets[1]! += dg; offsets[2]! += db;
      inliers++;
    }
    for (let channel = 0; channel < 3; channel++) {
      offsets[channel] = Math.max(-maxOff, Math.min(maxOff, offsets[channel]! / Math.max(1, inliers)));
    }

    // Verify untrimmed residuals on the actual resampled pixels. Repeating edges or a moving shadow
    // cannot justify a correction unless separated sectors independently get better.
    let minX = targetWidth, minY = targetHeight, maxX = 0, maxY = 0;
    const sectors = Array.from({ length: 4 }, () => ({ count: 0, x: 0, y: 0, before: 0, after: 0 }));
    for (const index of rawAnchors) {
      const x = index % targetWidth, y = (index - x) / targetWidth;
      minX = Math.min(minX, x); maxX = Math.max(maxX, x);
      minY = Math.min(minY, y); maxY = Math.max(maxY, y);
    }
    for (const index of covered) {
      const x = index % targetWidth, y = (index - x) / targetWidth;
      const sector = sectors[sectorOf(x, y, centerX, centerY, halfW, halfH)]!;
      sector.count++;
      sector.x += x; sector.y += y;
      for (let channel = 0; channel < 3; channel++) {
        const at = index * 4 + channel;
        sector.before += Math.abs(original[at]! - reference[at]! - offsets[channel]!);
        sector.after += Math.abs(registered[at]! - reference[at]! - offsets[channel]!);
      }
    }
    const supported = sectors.filter(sector => sector.count >= GEMINI_REGISTRATION_LIMITS.minAnchors);
    const improved = supported.filter(sector => (sector.before - sector.after) / (3 * sector.count) >= GEMINI_REGISTRATION_LIMITS.minAbsoluteImprovement);
    const separated = improved.some((a, i) => improved.slice(i + 1).some(b =>
      Math.abs(a.x / a.count - b.x / b.count) >= REGIONAL_REGISTRATION_LIMITS.minSectorSpan * Math.max(1, maxX - minX)
      || Math.abs(a.y / a.count - b.y / b.count) >= REGIONAL_REGISTRATION_LIMITS.minSectorSpan * Math.max(1, maxY - minY)));
    if (!separated || supported.some(sector => sector.after / (3 * sector.count) > REGIONAL_REGISTRATION_LIMITS.maxSectorResidual)) {
      registered.fill(0);
      return identityResult(identityLoss, rawAnchors.length, original);
    }
    original.fill(0);
    return Object.freeze({ pixels: registered, reRegistered: true, shiftX: fit.dx, shiftY: fit.dy,
      scale: Math.round(Math.sqrt(fit.scaleX * fit.scaleY) * 10000) / 10000,
      scaleX: Math.round(fit.scaleX * 10000) / 10000, scaleY: Math.round(fit.scaleY * 10000) / 10000,
      lossBefore: Math.round(identityLoss * 100) / 100, lossAfter: Math.round(fit.loss * 100) / 100, anchorCount: rawAnchors.length });
  }

  const maxShift = Math.max(
    GEMINI_REGISTRATION_LIMITS.minMaxShiftPx,
    Math.min(GEMINI_REGISTRATION_LIMITS.maxShiftCapPx, Math.round(Math.min(targetWidth, targetHeight) * GEMINI_REGISTRATION_LIMITS.maxShiftFraction)),
  );
  const { minScale, maxScale } = GEMINI_REGISTRATION_LIMITS;
  const clampShift = (v: number) => Math.max(-maxShift, Math.min(maxShift, v));
  const clampScale = (v: number) => Math.max(minScale, Math.min(maxScale, v));

  // Stage 1: Coarse translation + scale grid on coarse anchors, keeping up to 4 distinct basins plus the best pure-translation basin.
  const coarseStep = maxShift > 6 ? 2 : 1;
  const coarseScales = [0.96, 0.98, 1.0, 1.02, 1.04];
  const basins: Array<{ dx: number; dy: number; scale: number; loss: number }> = [
    { dx: 0, dy: 0, scale: 1, loss: evalLoss(0, 0, 1, coarseAnchors) },
  ];
  let bestPureTransCoarse = { dx: 0, dy: 0, loss: basins[0]!.loss };
  const recordBasin = (dx: number, dy: number, scale: number, loss: number) => {
    if (!Number.isFinite(loss)) return;
    for (const existing of basins) {
      if (Math.abs(existing.dx - dx) <= coarseStep && Math.abs(existing.dy - dy) <= coarseStep && Math.abs(existing.scale - scale) <= 0.015) {
        if (loss < existing.loss) { existing.dx = dx; existing.dy = dy; existing.scale = scale; existing.loss = loss; }
        return;
      }
    }
    basins.push({ dx, dy, scale, loss });
    basins.sort((a, b) => a.loss - b.loss);
    if (basins.length > 4) basins.length = 4;
  };

  for (const scale of coarseScales) {
    for (let dy = -maxShift; dy <= maxShift; dy += coarseStep) {
      for (let dx = -maxShift; dx <= maxShift; dx += coarseStep) {
        const loss = evalLoss(dx, dy, scale, coarseAnchors);
        recordBasin(dx, dy, scale, loss);
        if (scale === 1.0 && loss < bestPureTransCoarse.loss) {
          bestPureTransCoarse = { dx, dy, loss };
        }
      }
    }
  }

  // Stage 2: Integer-pixel refinement around pure translation AND each top scale basin on fine anchors.
  const medShiftRadius = Math.max(1, coarseStep);
  let transDx = 0, transDy = 0, transLoss = identityLoss;
  for (let oy = -medShiftRadius; oy <= medShiftRadius; oy++) {
    const y = clampShift(bestPureTransCoarse.dy + oy);
    for (let ox = -medShiftRadius; ox <= medShiftRadius; ox++) {
      const x = clampShift(bestPureTransCoarse.dx + ox);
      const loss = evalLoss(x, y, 1, fineAnchors);
      if (loss < transLoss) { transLoss = loss; transDx = x; transDy = y; }
    }
  }
  for (const shiftStep of [0.5, 0.25] as const) {
    const baseDx = transDx, baseDy = transDy;
    for (let oy = -1; oy <= 1; oy++) {
      const y = clampShift(Math.round((baseDy + oy * shiftStep) * 100) / 100);
      for (let ox = -1; ox <= 1; ox++) {
        const x = clampShift(Math.round((baseDx + ox * shiftStep) * 100) / 100);
        const loss = evalLoss(x, y, 1, fineAnchors);
        if (loss < transLoss) { transLoss = loss; transDx = x; transDy = y; }
      }
    }
  }

  let bestDx = transDx, bestDy = transDy, bestScale = 1, bestLoss = transLoss;
  let scaleDx = 0, scaleDy = 0, scaleVal = 1, scaleLoss = identityLoss;
  for (const basin of basins) {
    for (let ds = -2; ds <= 2; ds++) {
      const s = clampScale(Math.round((basin.scale + ds * 0.005) * 1000) / 1000);
      for (let oy = -medShiftRadius; oy <= medShiftRadius; oy++) {
        const y = clampShift(basin.dy + oy);
        for (let ox = -medShiftRadius; ox <= medShiftRadius; ox++) {
          const x = clampShift(basin.dx + ox);
          const loss = evalLoss(x, y, s, fineAnchors);
          if (loss < scaleLoss) { scaleLoss = loss; scaleDx = x; scaleDy = y; scaleVal = s; }
        }
      }
    }
  }

  // Stage 3: Sub-pixel (0.5 px -> 0.25 px) and fine-scale (0.002 -> 0.001) refinement around the best scale basin.
  for (const [shiftStep, scaleStep] of [[0.5, 0.002], [0.25, 0.001]] as const) {
    const baseDx = scaleDx, baseDy = scaleDy, baseScale = scaleVal;
    for (let ds = -1; ds <= 1; ds++) {
      const s = clampScale(Math.round((baseScale + ds * scaleStep) * 10000) / 10000);
      for (let oy = -1; oy <= 1; oy++) {
        const y = clampShift(Math.round((baseDy + oy * shiftStep) * 100) / 100);
        for (let ox = -1; ox <= 1; ox++) {
          const x = clampShift(Math.round((baseDx + ox * shiftStep) * 100) / 100);
          const loss = evalLoss(x, y, s, fineAnchors);
          if (loss < scaleLoss) { scaleLoss = loss; scaleDx = x; scaleDy = y; scaleVal = s; }
        }
      }
    }
  }

  // Prefer pure translation on one-sided corner crops unless uniform scale clearly improves alignment.
  if (scaleLoss + GEMINI_REGISTRATION_LIMITS.minScaleImprovementOverTranslation < transLoss) {
    bestDx = scaleDx; bestDy = scaleDy; bestScale = scaleVal; bestLoss = scaleLoss;
  }

  const nonIdentity = Math.abs(bestDx) >= 0.25 || Math.abs(bestDy) >= 0.25 || Math.abs(bestScale - 1) >= 0.002;
  const meaningfulGain = bestLoss < identityLoss * (1 - GEMINI_REGISTRATION_LIMITS.minRelativeImprovement)
    && identityLoss - bestLoss >= GEMINI_REGISTRATION_LIMITS.minAbsoluteImprovement
    && bestLoss < GEMINI_REGISTRATION_LIMITS.maxAcceptedLoss;

  if (!nonIdentity || !meaningfulGain) {
    return identityResult(identityLoss, rawAnchors.length);
  }

  const registered = resampleCarrierSimilarity(candidate, candidateWidth, candidateHeight, targetWidth, targetHeight, mapping, padX, padY, bestDx, bestDy, bestScale);
  return Object.freeze({
    pixels: registered,
    reRegistered: true,
    shiftX: Math.round(bestDx * 100) / 100,
    shiftY: Math.round(bestDy * 100) / 100,
    scale: Math.round(bestScale * 10000) / 10000,
    scaleX: Math.round(bestScale * 10000) / 10000,
    scaleY: Math.round(bestScale * 10000) / 10000,
    lossBefore: Math.round(identityLoss * 100) / 100,
    lossAfter: Math.round(bestLoss * 100) / 100,
    anchorCount: rawAnchors.length,
  });
}
