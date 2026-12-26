/**
 * The window of a photo a paid image call shows: pure planning on the photo and its mask, with no bytes prepared and no
 * network. The image services cut exactly this window, and the browser plans the same one before it lets a call leave
 * (`sentPhotoShare.ts`), so both read one calculation.
 */
import { GENERAL_IMAGE_LIMITS } from './types';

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
export function geminiGeometryAdmitted(width: number, height: number, maxPixels: number): boolean {
  return Number.isSafeInteger(width) && Number.isSafeInteger(height) && width > 0 && height > 0 && width * height <= maxPixels;
}
/** How far a picture may be scaled to lie in a canvas, and how much more it may be squeezed one way than the other. */
export const GEMINI_FRAME_LIMITS = Object.freeze({ minScale: 0.25, maxScale: 8, maxSqueeze: 1.25 });
/** Pixel-center coordinates map as carrier = source * scale + offset, with full edge coverage. */
export function createGeminiFrameMapping(sourceWidth: number, sourceHeight: number, carrierWidth: number, carrierHeight: number): GeminiFrameMapping | null {
  if (!geminiGeometryAdmitted(sourceWidth, sourceHeight, GENERAL_IMAGE_LIMITS.maxPixels) || !geminiGeometryAdmitted(carrierWidth, carrierHeight, MAX_CARRIER_PIXELS)) return null;
  const scaleX = carrierWidth / sourceWidth, scaleY = carrierHeight / sourceHeight;
  const { minScale, maxScale, maxSqueeze } = GEMINI_FRAME_LIMITS;
  if (Math.min(scaleX, scaleY) < minScale || Math.max(scaleX, scaleY) > maxScale || Math.max(scaleX / scaleY, scaleY / scaleX) > maxSqueeze) return null;
  return Object.freeze({ sourceWidth, sourceHeight, carrierWidth, carrierHeight, scaleX, scaleY, offsetX: (scaleX - 1) / 2, offsetY: (scaleY - 1) / 2 });
}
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
export const PAID_REGION_FOCUS_LIMITS = Object.freeze({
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
  /** Keeps only the least margin a regional crop may have, so a wider crop that shows nearly the whole photo has a smaller form. */
  readonly tight?: boolean;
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
  if (!mask || !geminiGeometryAdmitted(sourceWidth, sourceHeight, GENERAL_IMAGE_LIMITS.maxPixels) || mask.length !== sourceWidth * sourceHeight * 4) return null;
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
  const regionalMargin = options?.tight ? limits.minMarginPixels : Math.min(220, margin(Math.max(boxWidth, boxHeight)), Math.max(limits.minMarginPixels, availableNativeMargin));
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
    const contextWidth = effectiveRegional && !options?.tight
      ? Math.max(minWidth, Math.min(Math.floor(sourceWidth * 0.75), Math.ceil(carrierWidth / 2)))
      : minWidth;
    const contextHeight = effectiveRegional && !options?.tight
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
/** Pixels of distance-transform feather inside the native mask; zero keeps the binary copy. */
export const GEMINI_PASTE_FEATHER_PIXELS = 2;
