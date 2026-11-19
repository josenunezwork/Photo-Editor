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
const MAX_CARRIER_PIXELS = 2528 * 1696;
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
export const GEMINI_FOCUS_WINDOW_LIMITS = Object.freeze({ maxBoxAreaFraction: 0.68, minMarginPixels: 64, marginOfLongSide: 0.24, minLinearScaleGain: 1.25 });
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
): GeminiFocusWindow | null {
  if (!mask || !geometry(sourceWidth, sourceHeight, GENERAL_IMAGE_LIMITS.maxPixels) || mask.length !== sourceWidth * sourceHeight * 4) return null;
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
  if (boxWidth * boxHeight >= GEMINI_FOCUS_WINDOW_LIMITS.maxBoxAreaFraction * sourceWidth * sourceHeight) return null;
  const marginX = Math.max(GEMINI_FOCUS_WINDOW_LIMITS.minMarginPixels, Math.ceil(GEMINI_FOCUS_WINDOW_LIMITS.marginOfLongSide * boxWidth));
  const marginY = Math.max(GEMINI_FOCUS_WINDOW_LIMITS.minMarginPixels, Math.ceil(GEMINI_FOCUS_WINDOW_LIMITS.marginOfLongSide * boxHeight));
  let [x0, x1] = [Math.max(0, minX - marginX), Math.min(sourceWidth, maxX + 1 + marginX)];
  let [y0, y1] = [Math.max(0, minY - marginY), Math.min(sourceHeight, maxY + 1 + marginY)];
  // Snap to the carrier aspect, never magnifying past the mapping's 8x limit (a frame-edge clamp can leave a tiny window).
  const ratio = carrierWidth / carrierHeight;
  const snappedWidth = Math.max(x1 - x0, Math.round((y1 - y0) * ratio), Math.ceil(carrierWidth / 8));
  const snappedHeight = Math.max(y1 - y0, Math.round((x1 - x0) / ratio), Math.ceil(carrierHeight / 8));
  [x0, x1] = growSpan(x0, x1, snappedWidth, sourceWidth);
  [y0, y1] = growSpan(y0, y1, snappedHeight, sourceHeight);
  // If one axis hit the frame edge, trim excess context margin on the other axis so aspect stays inside the 1.25x mapping limit.
  const maxAdmittedWidth = Math.floor((y1 - y0) * ratio * 1.24);
  if (x1 - x0 > maxAdmittedWidth && boxWidth <= maxAdmittedWidth) {
    [x0, x1] = trimMarginSpan(x0, x1, minX, maxX + 1, maxAdmittedWidth);
  }
  const maxAdmittedHeight = Math.floor((x1 - x0) / ratio * 1.24);
  if (y1 - y0 > maxAdmittedHeight && boxHeight <= maxAdmittedHeight) {
    [y0, y1] = trimMarginSpan(y0, y1, minY, maxY + 1, maxAdmittedHeight);
  }
  if (x1 - x0 === sourceWidth && y1 - y0 === sourceHeight) return null;
  const mapping = createGeminiFrameMapping(x1 - x0, y1 - y0, carrierWidth, carrierHeight);
  if (!mapping) return null;
  const fullW = fullFrameCarrier?.width ?? carrierWidth;
  const fullH = fullFrameCarrier?.height ?? carrierHeight;
  const fullFrameLinearScale = Math.min(fullW / sourceWidth, fullH / sourceHeight);
  const carrierLinearScale = Math.min(mapping.scaleX, mapping.scaleY);
  if (carrierLinearScale / fullFrameLinearScale < GEMINI_FOCUS_WINDOW_LIMITS.minLinearScaleGain) return null;
  return Object.freeze({ sourceWidth, sourceHeight, x: x0, y: y0, width: x1 - x0, height: y1 - y0, mapping });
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
