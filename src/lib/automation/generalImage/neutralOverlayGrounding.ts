import { labelComponents } from '@/lib/marketplace/morphology';
import type { RgbaImage } from '@/lib/marketplace/types';
import { sliceRgbaRect } from './areaEdit';
import { colourMatchScore } from './groundingConfirmation';
import type { PixelRect, Rgb } from './layerProgramTypes';
import { readNativeMarkCrop, type NativeMarkRead } from './nativeMarkGrounding';
import { completeOverlayStrokes } from './overlayStrokeFootprint';
import { computePhotoPhysicsProfile, type PhotoPhysicsProfile } from './photoPhysicsProfile';
import type { SceneNativeRoiMask } from './sceneModelTypes';

function alphaBounds(alpha: Uint8Array, width: number, height: number, threshold = 1): PixelRect | null {
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      if (alpha[row + x]! < threshold) continue;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  return maxX < 0 ? null : { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 };
}

const BACKDROP_NOISE = 10;
const MIN_INK_CONTRAST = 20;
const MIN_INK_CHROMA = 30;
const MAX_ACHROMATIC_CHROMA = 8;

const OVERLAY_NOUN = /^(?:(?:promo(?:tional)?|overlay)\s+(?:text|letters|lettering|words)|(?:text\s+)?overlays?|(?:overlay\s+)?captions?|watermarks?)$/i;
const ACHROMATIC_COLOUR = '(black|gr[ae]y|white)';
const CAPTION_NOUN = '(?:(?:(?:promo(?:tional)?|overlay)\\s+)?(?:text|letters|lettering|words|caption)|(?:text\\s+)?overlay|watermark|(?:ordering\\s+)?note)';
const CAPTION_QUERY = new RegExp(`^${CAPTION_NOUN}$`, 'i');
const QUALIFIED_CAPTION_QUERY = new RegExp(`^([\\p{L} -]+?)\\s+${CAPTION_NOUN}$`, 'iu');
const CAPTION_REMOVAL = new RegExp(`^(?:(?:can|could|would) you\\s+)?(?:please\\s+)?(?:remove|erase|delete|clear)\\s+(?:the\\s+)?${ACHROMATIC_COLOUR}\\s+${CAPTION_NOUN}(?:[.!?]|$)`, 'i');

export type AchromaticCaptionColour = 'black' | 'gray' | 'white';

function inkColour(token: string): string {
  const lower = token.toLowerCase();
  return lower === 'grey' ? 'gray' : lower;
}

/** The person's request supplies the ink colour, even if the plan uses an unqualified noun. */
export function explicitAchromaticCaption(noun: string, goal?: string): { colour: AchromaticCaptionColour; matches: boolean } | null {
  const removal = CAPTION_REMOVAL.exec(goal?.trim() ?? '');
  if (!removal) return null;
  const colour = inkColour(removal[1]!) as AchromaticCaptionColour;
  const query = noun.trim();
  if (CAPTION_QUERY.test(query)) return { colour, matches: true };
  const qualifier = QUALIFIED_CAPTION_QUERY.exec(query)?.[1];
  return qualifier ? { colour, matches: inkColour(qualifier) === colour } : null;
}

export function isNeutralOverlayQuery(noun: string, goal?: string): boolean {
  const explicitOverlay = OVERLAY_NOUN.test(noun.trim());
  if (goal === undefined) return explicitOverlay;
  if (!explicitOverlay && !/^(?:text|lettering|words)$/i.test(noun.trim())) return false;
  const target = /^(?:please\s+)?(?:remove|erase|delete|clear)\s+(?:the\s+)?([^.!?]+)[.!?]?/i.exec(goal.trim())?.[1];
  return !!target && OVERLAY_NOUN.test(target.trim());
}

function captionInk(data: Uint8Array, { width, height }: PixelRect): Uint8Array | null {
  const alpha = new Uint8Array(width * height);
  const background = [data[0]!, data[1]!, data[2]!] as const;
  let peakOffset = 0;
  let peak = 0;
  const collar = Math.max(2, Math.round(height * 0.09));
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const offset = i * 4;
      if (data[offset + 3] !== 255) return null;
      const contrast = Math.max(Math.abs(data[offset]! - background[0]),
        Math.abs(data[offset + 1]! - background[1]), Math.abs(data[offset + 2]! - background[2]));
      // Independent strips above and below the entire line must see the same surface.
      if (x < collar || x >= width - collar || y < collar || y >= height - collar) {
        if (contrast > BACKDROP_NOISE) return null;
        continue;
      }
      if (contrast < MIN_INK_CONTRAST) continue;
      alpha[i] = 255;
      if (contrast > peak) {
        peak = contrast;
        peakOffset = offset;
      }
    }
  }
  const ink = [data[peakOffset]!, data[peakOffset + 1]!, data[peakOffset + 2]!] as const;
  if (peak < 2 * MIN_INK_CONTRAST || Math.max(...ink) - Math.min(...ink) < MIN_INK_CHROMA) return null;
  const vector = ink.map((channel, i) => channel - background[i]!);
  const basis = vector.findIndex(channel => Math.abs(channel) === peak);
  for (let i = 0; i < alpha.length; i++) {
    if (!alpha[i]) continue;
    const offset = 4 * i;
    const mix = (data[offset + basis]! - background[basis]!) / vector[basis]!;
    if (mix <= 0 || vector.some((channel, c) =>
      Math.abs(data[offset + c]! - background[c]! - mix * channel) > BACKDROP_NOISE)) return null;
  }

  return hasCaptionStrokes(alpha, width, height) ? alpha : null;
}

function hasCaptionStrokes(alpha: Uint8Array, width: number, height: number): boolean {
  const bounds = alphaBounds(alpha, width, height, 1);
  if (!bounds || bounds.height < 5 || bounds.width < 2 * bounds.height) return false;
  const { components } = labelComponents(alpha, width, height);
  if (components.length < 3 || components.length > 32) return false;
  // Adjacent upright glyphs need a shared cap line and baseline, rather than a single
  // stripe or a region of coloured product. Separate lines or far-apart groups stay ambiguous.
  const tolerance = Math.max(2, bounds.height * 0.2);
  let previousRight: number | undefined;
  let shapedGlyphs = 0;
  for (const { box, pixels } of [...components].sort((a, b) => a.box.x - b.box.x)) {
    if (box.y - bounds.y > tolerance || bounds.y + bounds.height - box.y - box.height > tolerance
      || box.width > box.height * 1.35 || pixels < box.height
      || (previousRight !== undefined && (box.x <= previousRight || box.x - previousRight > bounds.height * 0.55))) return false;
    if (box.width >= 3 && pixels <= box.width * box.height * 0.8) shapedGlyphs++;
    previousRight = box.x + box.width;
  }
  // A row of colour swatches can share a baseline and pigment without containing lettering.
  return shapedGlyphs >= 2;
}

function luminance(r: number, g: number, b: number): number {
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function stripMean(data: Uint8Array, width: number, height: number, top: number): Rgb {
  const rgb = [0, 0, 0] as [number, number, number];
  const start = top * width, count = height * width;
  for (let i = start; i < start + count; i++) {
    for (let channel = 0; channel < 3; channel++) rgb[channel] = rgb[channel]! + data[4 * i + channel]!;
  }
  return [rgb[0] / count, rgb[1] / count, rgb[2] / count];
}

function achromaticInk(data: Uint8Array, { width, height }: PixelRect, colour: AchromaticCaptionColour): Uint8Array | null {
  const collar = Math.max(2, Math.round(height * 0.09));
  const above = stripMean(data, width, collar, 0);
  const below = stripMean(data, width, collar, height - collar);
  if (above.some((value, channel) => Math.abs(value - below[channel]!) > BACKDROP_NOISE / 2)) return null;
  const upperLuma = luminance(...above), lowerLuma = luminance(...below);
  const alpha = new Uint8Array(width * height);
  let polarity = 0, peak = 0, peakOffset = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x, offset = i * 4;
      if (data[offset + 3] !== 255) return null;
      if (above.every((value, c) => Math.abs(data[offset + c]! - value) <= BACKDROP_NOISE
        && Math.abs(data[offset + c]! - below[c]!) <= BACKDROP_NOISE)) continue;
      if (x < collar || x >= width - collar || y < collar || y >= height - collar) return null;
      const luma = luminance(data[offset]!, data[offset + 1]!, data[offset + 2]!);
      const upper = luma - upperLuma, lower = luma - lowerLuma;
      const contrast = Math.min(Math.abs(upper), Math.abs(lower));
      const sign = Math.sign(upper);
      // Both sides must see the same lighter or darker stroke. An embossed edge has both polarities.
      if (sign !== Math.sign(lower) || contrast <= BACKDROP_NOISE || (polarity && sign !== polarity)) return null;
      polarity = sign;
      alpha[i] = 255;
      if (contrast > peak) {
        peak = contrast;
        peakOffset = offset;
      }
    }
  }
  if (peak < 2 * MIN_INK_CONTRAST || (colour === 'white' && polarity < 0) || (colour === 'black' && polarity > 0)) return null;
  const pigment: Rgb = [data[peakOffset]!, data[peakOffset + 1]!, data[peakOffset + 2]!];
  if (Math.max(...pigment) - Math.min(...pigment) > MAX_ACHROMATIC_CHROMA || colourMatchScore(colour, null, pigment) < 1) return null;
  const vector = pigment.map((value, c) => value - above[c]!);
  const pigmentLuma = luminance(...pigment) - upperLuma;
  for (let i = 0; i < alpha.length; i++) {
    if (!alpha[i]) continue;
    const offset = 4 * i;
    const mix = (luminance(data[offset]!, data[offset + 1]!, data[offset + 2]!) - upperLuma) / pigmentLuma;
    if (vector.some((value, c) => Math.abs(data[offset + c]! - above[c]! - mix * value) > MAX_ACHROMATIC_CHROMA)) return null;
  }
  return hasCaptionStrokes(alpha, width, height) ? alpha : null;
}

function collarIsAllowed(box: PixelRect, width: number, allowed: Uint8Array): boolean {
  for (let y = box.y; y < box.y + box.height; y++) {
    for (let x = box.x; x < box.x + box.width; x++) {
      if (allowed[y * width + x] !== 255) return false;
    }
  }
  return true;
}

export function nativeOverlayCropAllowed(port: NativeMarkRead, box: PixelRect): boolean {
  return !port.permission || (port.permission.length === port.size.width * port.size.height
    && collarIsAllowed(box, port.size.width, port.permission));
}

/** Rechecks a detached scene hypothesis against the original RGB, including its clean collar. */
export function measureNeutralOverlay(
  source: RgbaImage, box: PixelRect, allowed: Uint8Array, colour?: AchromaticCaptionColour,
): SceneNativeRoiMask | null {
  const pad = Math.max(4, Math.ceil(box.height / 5));
  const crop = { x: box.x - pad, y: box.y - pad, width: box.width + 2 * pad, height: box.height + 2 * pad };
  if (crop.x < 0 || crop.y < 0 || crop.x + crop.width > source.width || crop.y + crop.height > source.height
    || crop.width * crop.height > 65_536) return null;
  if (!collarIsAllowed(crop, source.width, allowed)) return null;
  const data = sliceRgbaRect(source.data, source.width, crop);
  const alpha = colour ? achromaticInk(data, crop, colour) : captionInk(data, crop);
  return alpha && { box: crop, alpha };
}

export async function remeasureNativeOverlay(
  working: SceneNativeRoiMask, source: RgbaImage, port: NativeMarkRead, signal: AbortSignal,
  colour?: AchromaticCaptionColour,
): Promise<SceneNativeRoiMask | null> {
  const xScale = port.size.width / source.width, yScale = port.size.height / source.height;
  const x = Math.floor(working.box.x * xScale), y = Math.floor(working.box.y * yScale);
  const box = { x, y, width: Math.ceil((working.box.x + working.box.width) * xScale) - x,
    height: Math.ceil((working.box.y + working.box.height) * yScale) - y };
  if (xScale < 1 || yScale < 1 || box.width * box.height > 262_144
    || (colour ? !nativeOverlayCropAllowed(port, box) : port.permission)) return null;
  const data = await readNativeMarkCrop(port, box, signal);
  if (!data) return null;
  const alpha = colour ? achromaticInk(data, box, colour) : captionInk(data, box);
  if (!alpha) return null;
  // A native-only detail cannot acquire authority from a matching colour in the downsample.
  // Pixel centres must still land on working ink and every working stroke must survive.
  const seen = new Uint8Array(working.alpha.length);
  for (let i = 0; i < alpha.length; i++) {
    if (!alpha[i]) continue;
    const wx = Math.floor((box.x + i % box.width + 0.5) / xScale) - working.box.x;
    const wy = Math.floor((box.y + Math.floor(i / box.width) + 0.5) / yScale) - working.box.y;
    const wi = wy * working.box.width + wx;
    if (wx < 0 || wx >= working.box.width || !working.alpha[wi]) return null;
    seen[wi] = 255;
  }
  return working.alpha.every((value, i) => value === seen[i]) ? { box, alpha } : null;
}

export interface NeutralOverlayStrokeOptions {
  readonly box?: PixelRect | null;
  readonly permission?: Uint8Array | null;
  readonly profile?: PhotoPhysicsProfile | null;
  readonly minStrokeWidth?: number;
  readonly maxStrokeWidth?: number;
  /** When false (default), detects only low-saturation white/grey/black/embossed strokes. */
  readonly allowChromatic?: boolean;
  /** When true, requires multi-stroke or non-solid glyph geometry (for broad/unboxed scans). */
  readonly requireStructuredOverlay?: boolean;
}

export interface NeutralOverlayGroundingStats {
  readonly reached: number;
  readonly twinRailPairs: number;
  readonly embossPairs: number;
  readonly candidatePixels: number;
  readonly keptComponents: number;
  readonly adversarialRejected: number;
  readonly bridgedPixels: number;
}

export interface NeutralOverlayStrokeResult {
  readonly core: Uint8Array;
  readonly alpha: Uint8Array;
  readonly bounds: PixelRect;
  readonly stats: NeutralOverlayGroundingStats;
}

const TWIN_RAIL_MIN_WIDTH = 2;
const TWIN_RAIL_MAX_WIDTH = 18;
const MAX_NEUTRAL_CHROMA_GAIN = 24;

function percentileFloat(values: number[], fraction: number): number {
  if (values.length === 0) return 0;
  values.sort((a, b) => a - b);
  const idx = Math.min(values.length - 1, Math.max(0, Math.floor((values.length - 1) * fraction)));
  return values[idx]!;
}

interface LinearPlane {
  readonly a: number;
  readonly b: number;
  readonly c: number;
  readonly valid: boolean;
}

/** Fits `v(x, y) = a*x + b*y + c` to the clean surround ring so shading gradients separate real strokes from inter-letter gaps. */
function fitRingPlane(
  channel: Float32Array,
  opaque: Uint8Array,
  pw: number,
  ph: number,
  ix0: number,
  iy0: number,
  ix1: number,
  iy1: number,
): LinearPlane {
  const stride = pw * ph > 65_536 ? 2 : 1;
  const samples: number[] = [];
  for (let ly = 0; ly < ph; ly += stride) {
    const row = ly * pw;
    for (let lx = 0; lx < pw; lx += stride) {
      if (lx >= ix0 && lx < ix1 && ly >= iy0 && ly < iy1) continue;
      const di = row + lx;
      if (opaque[di]) samples.push(channel[di]!);
    }
  }
  if (samples.length < 16) return { a: 0, b: 0, c: 0, valid: false };
  samples.sort((a, b) => a - b);
  const lo = samples[Math.floor(samples.length * 0.1)]!;
  const hi = samples[Math.min(samples.length - 1, Math.floor(samples.length * 0.9))]!;

  let n = 0;
  let sx = 0, sy = 0, sv = 0;
  let sxx = 0, sxy = 0, syy = 0, sxv = 0, syv = 0;
  const cx = pw * 0.5;
  const cy = ph * 0.5;
  for (let ly = 0; ly < ph; ly += stride) {
    const row = ly * pw;
    const dy = ly - cy;
    for (let lx = 0; lx < pw; lx += stride) {
      if (lx >= ix0 && lx < ix1 && ly >= iy0 && ly < iy1) continue;
      const di = row + lx;
      if (!opaque[di]) continue;
      const v = channel[di]!;
      if (v < lo || v > hi) continue;
      const dx = lx - cx;
      n += 1;
      sx += dx; sy += dy; sv += v;
      sxx += dx * dx; sxy += dx * dy; syy += dy * dy;
      sxv += dx * v; syv += dy * v;
    }
  }
  if (n < 12) return { a: 0, b: 0, c: samples[samples.length >> 1]!, valid: true };
  const mx = sx / n;
  const my = sy / n;
  const mv = sv / n;
  const cxx = sxx - n * mx * mx;
  const cxy = sxy - n * mx * my;
  const cyy = syy - n * my * my;
  const cxv = sxv - n * mx * mv;
  const cyv = syv - n * my * mv;
  const det = cxx * cyy - cxy * cxy;
  if (Math.abs(det) < 1e-6) return { a: 0, b: 0, c: mv, valid: true };
  const a = (cyy * cxv - cxy * cyv) / det;
  const b = (cxx * cyv - cxy * cxv) / det;
  const c = mv - a * (mx + cx) - b * (my + cy);
  return { a, b, c, valid: true };
}

function evalPlane(plane: LinearPlane, idx: number, pw: number): number {
  const x = idx % pw;
  const y = (idx - x) / pw;
  return plane.a * x + plane.b * y + plane.c;
}

/**
 * Detects low-saturation white/grey/black embossed or semi-transparent text/badges via
 * twin-rail stroke-width (2–18 px) high-pass opposing step pairs across all 4 orientations,
 * calibrated to the photo's flat-patch sensor noise (`PhotoPhysicsProfile`) and surround ring.
 */
export function detectNeutralOverlayStrokes(
  source: RgbaImage,
  options?: NeutralOverlayStrokeOptions,
): NeutralOverlayStrokeResult | null {
  const { width, height, data } = source;
  const totalCount = width * height;
  if (width < 8 || height < 8 || data.length !== totalCount * 4) return null;
  const permission = options?.permission && options.permission.length === totalCount ? options.permission : null;
  const rawBox = options?.box ?? (permission ? alphaBounds(permission, width, height, 1) : { x: 0, y: 0, width, height });
  if (!rawBox) return null;

  const x0 = Math.max(0, rawBox.x);
  const y0 = Math.max(0, rawBox.y);
  const x1 = Math.min(width, rawBox.x + rawBox.width);
  const y1 = Math.min(height, rawBox.y + rawBox.height);
  const bw = x1 - x0;
  const bh = y1 - y0;
  if (bw < 6 || bh < 6) return null;

  const pad = Math.min(20, Math.max(8, Math.round(Math.min(bw, bh) * 0.18)));
  const px0 = Math.max(0, x0 - pad);
  const py0 = Math.max(0, y0 - pad);
  const px1 = Math.min(width, x1 + pad);
  const py1 = Math.min(height, y1 + pad);
  const pw = px1 - px0;
  const ph = py1 - py0;
  const pCount = pw * ph;

  const lumaBuf = new Float32Array(pCount);
  const chromaBuf = new Float32Array(pCount);
  const c1Buf = options?.allowChromatic ? new Float32Array(pCount) : null;
  const c2Buf = options?.allowChromatic ? new Float32Array(pCount) : null;
  const rBuf = new Float32Array(pCount);
  const gBuf = new Float32Array(pCount);
  const bBuf = new Float32Array(pCount);
  const opaqueBuf = new Uint8Array(pCount);

  for (let ly = 0; ly < ph; ly += 1) {
    const srcRow = (py0 + ly) * width;
    const dstRow = ly * pw;
    for (let lx = 0; lx < pw; lx += 1) {
      const sOff = (srcRow + px0 + lx) * 4;
      const di = dstRow + lx;
      if (data[sOff + 3]! < 128) continue;
      opaqueBuf[di] = 1;
      const r = data[sOff]!;
      const g = data[sOff + 1]!;
      const b = data[sOff + 2]!;
      rBuf[di] = r;
      gBuf[di] = g;
      bBuf[di] = b;
      lumaBuf[di] = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      chromaBuf[di] = Math.max(r, g, b) - Math.min(r, g, b);
      if (c1Buf && c2Buf) {
        c1Buf[di] = r - g;
        c2Buf[di] = b - 0.5 * (r + g);
      }
    }
  }

  const profile = options?.profile ?? computePhotoPhysicsProfile(source);
  const sigma = profile.sigmaFlat ?? 1.5;

  // Measure high-pass step noise in the clean surround ring outside [x0..x1, y0..y1].
  const ix0 = x0 - px0;
  const iy0 = y0 - py0;
  const ix1 = x1 - px0;
  const iy1 = y1 - py0;
  const ringLumaSteps: number[] = [];
  const ringC1Steps: number[] = [];
  const ringC2Steps: number[] = [];
  const ringStride = pCount > 65_536 ? 2 : 1;
  for (let ly = 2; ly < ph - 2; ly += ringStride) {
    const row = ly * pw;
    for (let lx = 2; lx < pw - 2; lx += ringStride) {
      if (lx >= ix0 && lx < ix1 && ly >= iy0 && ly < iy1) continue;
      const di = row + lx;
      if (!opaqueBuf[di] || !opaqueBuf[di - 1] || !opaqueBuf[di + 1] || !opaqueBuf[di + 2]
        || !opaqueBuf[di - pw] || !opaqueBuf[di + pw] || !opaqueBuf[di + 2 * pw]) continue;
      const gxL = Math.abs(0.5 * (lumaBuf[di + 1]! + lumaBuf[di + 2]! - lumaBuf[di - 1]! - lumaBuf[di]!));
      const gyL = Math.abs(0.5 * (lumaBuf[di + pw]! + lumaBuf[di + 2 * pw]! - lumaBuf[di - pw]! - lumaBuf[di]!));
      ringLumaSteps.push(Math.max(gxL, gyL));
      if (c1Buf && c2Buf) {
        const gx1 = Math.abs(0.5 * (c1Buf[di + 1]! + c1Buf[di + 2]! - c1Buf[di - 1]! - c1Buf[di]!));
        const gy1 = Math.abs(0.5 * (c1Buf[di + pw]! + c1Buf[di + 2 * pw]! - c1Buf[di - pw]! - c1Buf[di]!));
        ringC1Steps.push(Math.max(gx1, gy1));
        const gx2 = Math.abs(0.5 * (c2Buf[di + 1]! + c2Buf[di + 2]! - c2Buf[di - 1]! - c2Buf[di]!));
        const gy2 = Math.abs(0.5 * (c2Buf[di + pw]! + c2Buf[di + 2 * pw]! - c2Buf[di - pw]! - c2Buf[di]!));
        ringC2Steps.push(Math.max(gx2, gy2));
      }
    }
  }

  const ringLumaP85 = percentileFloat(ringLumaSteps, 0.85);
  const ringLumaP95 = percentileFloat(ringLumaSteps, 0.95);
  const lumaStepThresh = Math.max(6.0, Math.min(32, 2.8 * sigma + 1.25 * ringLumaP85 + 3.5));
  const c1StepThresh = c1Buf ? Math.max(8.5, Math.min(38, 2.8 * sigma + 1.3 * percentileFloat(ringC1Steps, 0.85) + 5.0)) : 0;
  const c2StepThresh = c2Buf ? Math.max(8.5, Math.min(38, 2.8 * sigma + 1.3 * percentileFloat(ringC2Steps, 0.85) + 5.0)) : 0;

  const lumaPlane = fitRingPlane(lumaBuf, opaqueBuf, pw, ph, ix0, iy0, ix1, iy1);
  const c1Plane = c1Buf ? fitRingPlane(c1Buf, opaqueBuf, pw, ph, ix0, iy0, ix1, iy1) : { a: 0, b: 0, c: 0, valid: false };
  const c2Plane = c2Buf ? fitRingPlane(c2Buf, opaqueBuf, pw, ph, ix0, iy0, ix1, iy1) : { a: 0, b: 0, c: 0, valid: false };
  const ringChromaSamples: number[] = [];
  for (let ly = 0; ly < ph; ly += ringStride) {
    const row = ly * pw;
    for (let lx = 0; lx < pw; lx += ringStride) {
      if (lx >= ix0 && lx < ix1 && ly >= iy0 && ly < iy1) continue;
      if (opaqueBuf[row + lx]) ringChromaSamples.push(chromaBuf[row + lx]!);
    }
  }
  const ringChromaMedian = percentileFloat(ringChromaSamples, 0.5);

  const minW = Math.max(TWIN_RAIL_MIN_WIDTH, Math.floor(options?.minStrokeWidth ?? TWIN_RAIL_MIN_WIDTH));
  const defaultMaxW = Math.max(bw, bh) > 420
    ? Math.min(34, Math.max(TWIN_RAIL_MAX_WIDTH, Math.round(Math.max(bw, bh) / 22)))
    : TWIN_RAIL_MAX_WIDTH;
  const maxW = Math.max(minW + 2, Math.min(36, Math.floor(options?.maxStrokeWidth ?? defaultMaxW)));
  const allowChromatic = Boolean(options?.allowChromatic);

  const votes = new Uint16Array(pCount);
  const strongVotes = new Uint16Array(pCount);
  const peakContrast = new Float32Array(pCount);
  let twinRailPairs = 0;
  let embossPairs = 0;
  let adversarialRejected = 0;

  const maxLineLen = Math.max(pw, ph) + 4;
  const lineIdx = new Int32Array(maxLineLen);
  const lineVal = new Float32Array(maxLineLen);
  const lineGrad = new Float32Array(maxLineLen);

  const scanLine = (
    len: number,
    channel: Float32Array,
    plane: LinearPlane,
    stepThresh: number,
    isDiag: boolean,
    isLumaChannel: boolean,
  ): void => {
    if (len < minW + 6) return;
    for (let k = 0; k < len; k += 1) lineVal[k] = channel[lineIdx[k]!]!;
    lineGrad[0] = 0;
    lineGrad[len - 1] = 0;
    lineGrad[len - 2] = 0;
    for (let k = 1; k < len - 2; k += 1) {
      const i0 = lineIdx[k - 1]!;
      const i1 = lineIdx[k]!;
      const i2 = lineIdx[k + 1]!;
      const i3 = lineIdx[k + 2]!;
      if (!opaqueBuf[i0] || !opaqueBuf[i1] || !opaqueBuf[i2] || !opaqueBuf[i3]) {
        lineGrad[k] = 0;
        continue;
      }
      lineGrad[k] = 0.5 * (lineVal[k + 1]! + lineVal[k + 2]! - lineVal[k - 1]! - lineVal[k]!);
    }

    const minSteps = isDiag ? Math.max(2, Math.floor(minW / Math.SQRT2)) : minW;
    const maxSteps = isDiag ? Math.max(minSteps + 2, Math.round(maxW / Math.SQRT2)) : maxW;
    const shoulderLen = 3;

    let k1 = 3;
    while (k1 < len - minSteps - 3) {
      const g1 = lineGrad[k1]!;
      const absG1 = Math.abs(g1);
      if (absG1 < stepThresh) {
        k1 += 1;
        continue;
      }
      // Pick the local gradient extremum along the leading rail.
      if (Math.abs(lineGrad[k1 + 1]!) > absG1 && lineGrad[k1 + 1]! * g1 > 0) {
        k1 += 1;
        continue;
      }
      const s1 = g1 > 0 ? 1 : -1;
      let bg1V = 0;
      let bg1R = 0;
      let bg1G = 0;
      let bg1B = 0;
      let bg1C = 0;
      let bg1Ok = true;
      for (let s = 1; s <= shoulderLen; s += 1) {
        const si = lineIdx[k1 - s]!;
        if (!opaqueBuf[si]) { bg1Ok = false; break; }
        bg1V += channel[si]!;
        bg1R += rBuf[si]!;
        bg1G += gBuf[si]!;
        bg1B += bBuf[si]!;
        bg1C += chromaBuf[si]!;
      }
      if (!bg1Ok) { k1 += 1; continue; }
      bg1V /= shoulderLen;
      bg1R /= shoulderLen;
      bg1G /= shoulderLen;
      bg1B /= shoulderLen;
      bg1C /= shoulderLen;

      // Reject pairs whose outer shoulder itself is a saturated chromatic stroke (prevents firing on gaps between coloured letters).
      if (!allowChromatic && ringChromaSamples.length >= 16 && bg1C - ringChromaMedian > MAX_NEUTRAL_CHROMA_GAIN) {
        adversarialRejected += 1;
        k1 += 1;
        continue;
      }

      const limit = Math.min(len - shoulderLen - 2, k1 + maxSteps);
      let matchedEnd = -1;
      let matchedEmboss = false;
      let matchedPeak = 0;
      let matchedBg2V = bg1V;

      // 1. Check for a bipolar embossed/beveled pair (entry s1 -> opposite bevel -s1 -> return to baseline).
      if (isLumaChannel) {
        let sawOppositePeak = false;
        let maxPos = 0;
        let maxNeg = 0;
        for (let k = k1 + 1; k <= limit; k += 1) {
          const dv = lineVal[k]! - bg1V;
          if (dv > maxPos) maxPos = dv;
          if (dv < maxNeg) maxNeg = dv;
          if ((s1 > 0 && maxNeg <= -stepThresh * 0.65) || (s1 < 0 && maxPos >= stepThresh * 0.65)) {
            sawOppositePeak = true;
          }
          if (!sawOppositePeak || k < k1 + minSteps) continue;
          const gk = lineGrad[k]!;
          if (gk * s1 <= 0 || Math.abs(gk) < stepThresh * 0.5) continue;
          let bg2V = 0;
          let bg2R = 0;
          let bg2G = 0;
          let bg2B = 0;
          let bg2C = 0;
          let bg2Ok = true;
          for (let s = 1; s <= shoulderLen; s += 1) {
            const si = lineIdx[k + s]!;
            if (!opaqueBuf[si]) { bg2Ok = false; break; }
            bg2V += channel[si]!;
            bg2R += rBuf[si]!;
            bg2G += gBuf[si]!;
            bg2B += bBuf[si]!;
            bg2C += chromaBuf[si]!;
          }
          if (!bg2Ok) continue;
          bg2V /= shoulderLen;
          bg2R /= shoulderLen;
          bg2G /= shoulderLen;
          bg2B /= shoulderLen;
          bg2C /= shoulderLen;
          if (!allowChromatic && ringChromaSamples.length >= 16 && bg2C - ringChromaMedian > MAX_NEUTRAL_CHROMA_GAIN) {
            adversarialRejected += 1;
            continue;
          }
          const peakSwing = Math.max(maxPos, -maxNeg);
          const shoulderDiff = Math.abs(bg1V - bg2V);
          const rgbShoulderDiff = Math.max(Math.abs(bg1R - bg2R), Math.abs(bg1G - bg2G), Math.abs(bg1B - bg2B));
          if (shoulderDiff > Math.max(20, 0.7 * peakSwing) || (!allowChromatic && rgbShoulderDiff > Math.max(28, 0.85 * peakSwing))) {
            continue;
          }
          let posEx = 0;
          let negEx = 0;
          let maxChromaGain = 0;
          let planeInteriorSum = 0;
          const span = Math.max(1, k - k1);
          for (let m = k1 + 1; m <= k; m += 1) {
            const t = (m - k1) / span;
            const interpV = bg1V + (bg2V - bg1V) * t;
            const d = lineVal[m]! - interpV;
            if (d > posEx) posEx = d;
            if (d < negEx) negEx = d;
            if (plane.valid) planeInteriorSum += Math.abs(lineVal[m]! - evalPlane(plane, lineIdx[m]!, pw));
            if (!allowChromatic) {
              const mi = lineIdx[m]!;
              const interpR = bg1R + (bg2R - bg1R) * t;
              const interpG = bg1G + (bg2G - bg1G) * t;
              const interpB = bg1B + (bg2B - bg1B) * t;
              const bgCh = Math.max(interpR, interpG, interpB) - Math.min(interpR, interpG, interpB);
              const gain = chromaBuf[mi]! - bgCh;
              if (gain > maxChromaGain) maxChromaGain = gain;
            }
          }
          if (posEx >= stepThresh * 0.65 && -negEx >= stepThresh * 0.65) {
            if (plane.valid) {
              const shDev = 0.5 * (Math.abs(bg1V - evalPlane(plane, lineIdx[k1 - 1]!, pw))
                + Math.abs(bg2V - evalPlane(plane, lineIdx[k + 1]!, pw)));
              if (shDev > Math.max(22, planeInteriorSum / span * 1.1)) continue;
            }
            if (!allowChromatic && maxChromaGain > MAX_NEUTRAL_CHROMA_GAIN) {
              adversarialRejected += 1;
              continue;
            }
            matchedEnd = k;
            matchedEmboss = true;
            matchedPeak = Math.max(posEx, -negEx);
            matchedBg2V = bg2V;
            break;
          }
        }
      }

      // 2. Otherwise check for a unipolar twin-rail stroke pair (entry s1 -> exit -s1 within [minW, maxW]).
      if (matchedEnd < 0) {
        for (let k = k1 + minSteps; k <= limit; k += 1) {
          const gk = lineGrad[k]!;
          if (gk * s1 >= 0 || Math.abs(gk) < stepThresh * 0.58) continue;
          if (k + 1 <= limit && Math.abs(lineGrad[k + 1]!) > Math.abs(gk) && lineGrad[k + 1]! * gk > 0) continue;
          let bg2V = 0;
          let bg2R = 0;
          let bg2G = 0;
          let bg2B = 0;
          let bg2C = 0;
          let bg2Ok = true;
          for (let s = 1; s <= shoulderLen; s += 1) {
            const si = lineIdx[k + s]!;
            if (!opaqueBuf[si]) { bg2Ok = false; break; }
            bg2V += channel[si]!;
            bg2R += rBuf[si]!;
            bg2G += gBuf[si]!;
            bg2B += bBuf[si]!;
            bg2C += chromaBuf[si]!;
          }
          if (!bg2Ok) continue;
          bg2V /= shoulderLen;
          bg2R /= shoulderLen;
          bg2G /= shoulderLen;
          bg2B /= shoulderLen;
          bg2C /= shoulderLen;
          if (!allowChromatic && ringChromaSamples.length >= 16 && bg2C - ringChromaMedian > MAX_NEUTRAL_CHROMA_GAIN) {
            adversarialRejected += 1;
            continue;
          }
          const maxStep = Math.max(absG1, Math.abs(gk));
          const shoulderDiff = Math.abs(bg1V - bg2V);
          const rgbShoulderDiff = Math.max(Math.abs(bg1R - bg2R), Math.abs(bg1G - bg2G), Math.abs(bg1B - bg2B));
          if (shoulderDiff > Math.max(22, 0.72 * maxStep) || (!allowChromatic && rgbShoulderDiff > Math.max(28, 0.85 * maxStep))) {
            continue;
          }
          const span = Math.max(1, k - k1);
          let consistent = 0;
          let interiorLen = 0;
          let peak = 0;
          let maxChromaGain = 0;
          let planeInteriorSum = 0;
          for (let m = k1 + 1; m <= k; m += 1) {
            const t = (m - k1) / span;
            const interpV = bg1V + (bg2V - bg1V) * t;
            const signedD = (lineVal[m]! - interpV) * s1;
            interiorLen += 1;
            if (signedD >= stepThresh * 0.42) consistent += 1;
            if (signedD > peak) peak = signedD;
            if (plane.valid) planeInteriorSum += Math.abs(lineVal[m]! - evalPlane(plane, lineIdx[m]!, pw));
            if (!allowChromatic) {
              const mi = lineIdx[m]!;
              const interpR = bg1R + (bg2R - bg1R) * t;
              const interpG = bg1G + (bg2G - bg1G) * t;
              const interpB = bg1B + (bg2B - bg1B) * t;
              const bgCh = Math.max(interpR, interpG, interpB) - Math.min(interpR, interpG, interpB);
              const gain = chromaBuf[mi]! - bgCh;
              if (gain > maxChromaGain) maxChromaGain = gain;
            }
          }
          if (interiorLen > 0 && consistent / interiorLen >= 0.6 && peak >= stepThresh * 0.85) {
            // Reject inter-letter background gaps: real strokes depart further from the surround plane than their shoulders do.
            if (plane.valid) {
              const shDev = 0.5 * (Math.abs(bg1V - evalPlane(plane, lineIdx[k1 - 1]!, pw))
                + Math.abs(bg2V - evalPlane(plane, lineIdx[k + 1]!, pw)));
              const intDev = planeInteriorSum / interiorLen;
              if (intDev <= shDev + stepThresh * 0.15 && shDev > stepThresh * 0.45) {
                adversarialRejected += 1;
                continue;
              }
            }
            if (!allowChromatic && maxChromaGain > MAX_NEUTRAL_CHROMA_GAIN) {
              adversarialRejected += 1;
              continue;
            }
            matchedEnd = k;
            matchedPeak = peak;
            matchedBg2V = bg2V;
            break;
          }
        }
      }

      if (matchedEnd >= 0) {
        const voteInc = matchedEmboss ? 2 : 1;
        let touchedInside = false;
        const span = Math.max(1, matchedEnd - k1);
        for (let m = k1 + 1; m <= matchedEnd; m += 1) {
          const t = (m - k1) / span;
          const interpV = bg1V + (matchedBg2V - bg1V) * t;
          const dev = matchedEmboss ? Math.abs(lineVal[m]! - interpV) : (lineVal[m]! - interpV) * s1;
          if (!matchedEmboss && dev < stepThresh * 0.28) continue;
          const di = lineIdx[m]!;
          const lx = di % pw;
          const ly = (di - lx) / pw;
          if (lx < ix0 || lx >= ix1 || ly < iy0 || ly >= iy1) continue;
          const gIdx = (py0 + ly) * width + (px0 + lx);
          if (permission && permission[gIdx] === 0) continue;
          votes[di] = votes[di]! + voteInc;
          if (matchedEmboss || matchedPeak >= stepThresh * 1.25) {
            strongVotes[di] = strongVotes[di]! + 1;
          }
          if (matchedPeak > peakContrast[di]!) peakContrast[di] = matchedPeak;
          touchedInside = true;
        }
        if (touchedInside) {
          twinRailPairs += 1;
          if (matchedEmboss) embossPairs += 1;
        }
        k1 = matchedEnd + 1;
      } else {
        k1 += 1;
      }
    }
  };

  const channels: { readonly buf: Float32Array; readonly plane: LinearPlane; readonly thresh: number; readonly isLuma: boolean }[] = [
    { buf: lumaBuf, plane: lumaPlane, thresh: lumaStepThresh, isLuma: true },
  ];
  if (c1Buf && c2Buf) {
    channels.push({ buf: c1Buf, plane: c1Plane, thresh: c1StepThresh, isLuma: false });
    channels.push({ buf: c2Buf, plane: c2Plane, thresh: c2StepThresh, isLuma: false });
  }

  for (const ch of channels) {
    // 1. Horizontal scanlines
    for (let ly = Math.max(0, iy0 - 1); ly < Math.min(ph, iy1 + 1); ly += 1) {
      const row = ly * pw;
      for (let lx = 0; lx < pw; lx += 1) lineIdx[lx] = row + lx;
      scanLine(pw, ch.buf, ch.plane, ch.thresh, false, ch.isLuma);
    }
    // 2. Vertical scanlines
    for (let lx = Math.max(0, ix0 - 1); lx < Math.min(pw, ix1 + 1); lx += 1) {
      for (let ly = 0; ly < ph; ly += 1) lineIdx[ly] = ly * pw + lx;
      scanLine(ph, ch.buf, ch.plane, ch.thresh, false, ch.isLuma);
    }
    // 3. Main diagonal (+1, +1) scanlines
    for (let startX = -(ph - 1); startX < pw; startX += 1) {
      let lx = Math.max(0, startX);
      let ly = lx - startX;
      let len = 0;
      while (lx < pw && ly < ph) {
        lineIdx[len++] = ly * pw + lx;
        lx += 1;
        ly += 1;
      }
      if (len >= minW + 6) scanLine(len, ch.buf, ch.plane, ch.thresh, true, ch.isLuma);
    }
    // 4. Anti-diagonal (+1, -1) scanlines
    for (let startSum = 0; startSum < pw + ph - 1; startSum += 1) {
      let lx = Math.max(0, startSum - (ph - 1));
      let ly = startSum - lx;
      let len = 0;
      while (lx < pw && ly >= 0) {
        lineIdx[len++] = ly * pw + lx;
        lx += 1;
        ly -= 1;
      }
      if (len >= minW + 6) scanLine(len, ch.buf, ch.plane, ch.thresh, true, ch.isLuma);
    }
  }

  if (twinRailPairs === 0) return null;

  // Hysteresis on multi-orientation twin-rail support inside [x0..x1, y0..y1].
  const localSupport = new Uint8Array(bw * bh);
  const localSeed = new Uint8Array(bw * bh);
  let candidatePixels = 0;
  let totalSeeds = 0;
  const minPeakRatio = ringLumaP95 > 10 ? 1.15 : 1.0;

  for (let by = 0; by < bh; by += 1) {
    const py = iy0 + by;
    const pRow = py * pw;
    const lRow = by * bw;
    for (let bx = 0; bx < bw; bx += 1) {
      const pi = pRow + ix0 + bx;
      const v = votes[pi]!;
      if (v === 0) continue;
      const li = lRow + bx;
      localSupport[li] = 1;
      candidatePixels += 1;
      if (v >= 2 || (strongVotes[pi]! >= 1 && peakContrast[pi]! >= lumaStepThresh * 1.35 * minPeakRatio)) {
        localSeed[li] = 1;
        totalSeeds += 1;
      }
    }
  }
  if (totalSeeds < 4 || candidatePixels < 6) return null;

  const { components, labels } = labelComponents(localSupport, bw, bh, 8);
  const seedPerComp = new Map<number, number>();
  for (let i = 0; i < localSupport.length; i += 1) {
    const id = labels[i]!;
    if (id && localSeed[i]) seedPerComp.set(id, (seedPerComp.get(id) ?? 0) + 1);
  }

  const keptIds = new Set<number>();
  let keptTotalPixels = 0;
  for (const comp of components) {
    const seeds = seedPerComp.get(comp.id) ?? 0;
    if (seeds < 4 || comp.pixels < 6) continue;
    // Reject a continuous seam or product rail spanning edge-to-edge across the entire seed box.
    const spansFullWidth = comp.box.x === 0 && comp.box.x + comp.box.width >= bw && comp.box.height <= Math.max(12, bh * 0.25);
    const spansFullHeight = comp.box.y === 0 && comp.box.y + comp.box.height >= bh && comp.box.width <= Math.max(12, bw * 0.25);
    if (spansFullWidth || spansFullHeight) {
      adversarialRejected += 1;
      continue;
    }
    keptIds.add(comp.id);
    keptTotalPixels += comp.pixels;
  }
  if (keptIds.size === 0 || keptTotalPixels > bw * bh * 0.82) return null;

  if (options?.requireStructuredOverlay) {
    const boxArea = bw * bh;
    const fillRatio = keptTotalPixels / Math.max(1, boxArea);
    if (keptIds.size < 2 && fillRatio > 0.75) {
      adversarialRejected += 1;
      return null;
    }
  }

  const rawCore = new Uint8Array(totalCount);
  const boxPermission = new Uint8Array(totalCount);
  for (let by = 0; by < bh; by += 1) {
    const gy = y0 + by;
    const gRow = gy * width;
    const lRow = by * bw;
    for (let bx = 0; bx < bw; bx += 1) {
      const gx = x0 + bx;
      const gi = gRow + gx;
      if (!permission || permission[gi]! > 0) boxPermission[gi] = 255;
      if (keptIds.has(labels[lRow + bx]!)) rawCore[gi] = 255;
    }
  }

  // Complete <= 4 px closed-envelope interior gaps while excluding dark stamped hardware/locks.
  const completed = completeOverlayStrokes(data, rawCore, width, height, {
    maxGapPx: 4,
    colour: null,
    permission: boxPermission,
    sigmaFlat: profile.sigmaFlat,
  });
  const core = completed.core;
  const collarPx = 2;
  const alpha = new Uint8Array(totalCount);
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  for (let by = 0; by < bh; by += 1) {
    const gy = y0 + by;
    const gRow = gy * width;
    for (let bx = 0; bx < bw; bx += 1) {
      const gx = x0 + bx;
      if (core[gRow + gx]! < 128) continue;
      for (let dy = -collarPx; dy <= collarPx; dy += 1) {
        const ny = gy + dy;
        if (ny < y0 || ny >= y1) continue;
        const nRow = ny * width;
        for (let dx = -collarPx; dx <= collarPx; dx += 1) {
          const nx = gx + dx;
          if (nx < x0 || nx >= x1) continue;
          const ni = nRow + nx;
          if (!boxPermission[ni]) continue;
          alpha[ni] = 255;
          if (nx < minX) minX = nx;
          if (nx > maxX) maxX = nx;
          if (ny < minY) minY = ny;
          if (ny > maxY) maxY = ny;
        }
      }
    }
  }
  if (maxX < 0) return null;

  return {
    core,
    alpha,
    bounds: { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 },
    stats: {
      reached: 1,
      twinRailPairs,
      embossPairs,
      candidatePixels,
      keptComponents: keptIds.size,
      adversarialRejected: adversarialRejected + completed.stats.hardwareRejected,
      bridgedPixels: completed.stats.bridgedPixels,
    },
  };
}
