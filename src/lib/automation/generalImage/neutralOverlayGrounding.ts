import { labelComponents } from '@/lib/marketplace/morphology';
import type { RgbaImage } from '@/lib/marketplace/types';
import { sliceRgbaRect } from './areaEdit';
import { colourMatchScore } from './groundingConfirmation';
import type { PixelRect, Rgb } from './layerProgramTypes';
import { readNativeMarkCrop, type NativeMarkRead } from './nativeMarkGrounding';
import { maskBoundingBox } from './sceneModelAnalysis';
import type { SceneNativeRoiMask } from './sceneModelTypes';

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
  const bounds = maskBoundingBox(alpha, width, height, 1);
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
