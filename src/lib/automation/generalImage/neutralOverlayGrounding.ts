import { labelComponents } from '@/lib/marketplace/morphology';
import type { RgbaImage } from '@/lib/marketplace/types';
import { sliceRgbaRect } from './areaEdit';
import type { PixelRect } from './layerProgramTypes';
import { readNativeMarkCrop, type NativeMarkRead } from './nativeMarkGrounding';
import { maskBoundingBox } from './sceneModelAnalysis';
import type { SceneNativeRoiMask } from './sceneModelTypes';

const BACKDROP_NOISE = 10;
const MIN_INK_CONTRAST = 20;
const MIN_INK_CHROMA = 30;

const OVERLAY_NOUN = /^(?:(?:promo(?:tional)?|overlay)\s+(?:text|letters|lettering|words)|(?:text\s+)?overlays?|(?:overlay\s+)?captions?|watermarks?)$/i;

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

  const bounds = maskBoundingBox(alpha, width, height, 1);
  if (!bounds || bounds.height < 5 || bounds.width < 2 * bounds.height) return null;
  const { components } = labelComponents(alpha, width, height);
  if (components.length < 3 || components.length > 32) return null;
  // Adjacent upright glyphs need a shared cap line and baseline, rather than a single
  // stripe or a region of coloured product. Separate lines or far-apart groups stay ambiguous.
  const tolerance = Math.max(2, bounds.height * 0.2);
  let previousRight: number | undefined;
  let shapedGlyphs = 0;
  for (const { box, pixels } of [...components].sort((a, b) => a.box.x - b.box.x)) {
    if (box.y - bounds.y > tolerance || bounds.y + bounds.height - box.y - box.height > tolerance
      || box.width > box.height * 1.35 || pixels < box.height
      || (previousRight !== undefined && (box.x <= previousRight || box.x - previousRight > bounds.height * 0.55))) return null;
    if (box.width >= 3 && pixels <= box.width * box.height * 0.8) shapedGlyphs++;
    previousRight = box.x + box.width;
  }
  // A row of colour swatches can share a baseline and pigment without containing lettering.
  return shapedGlyphs >= 2 ? alpha : null;
}

/** Rechecks a detached scene hypothesis against the original RGB, including its clean collar. */
export function measureNeutralOverlay(
  source: RgbaImage, box: PixelRect, allowed: Uint8Array,
): SceneNativeRoiMask | null {
  const pad = Math.max(4, Math.ceil(box.height / 5));
  const crop = { x: box.x - pad, y: box.y - pad, width: box.width + 2 * pad, height: box.height + 2 * pad };
  if (crop.x < 0 || crop.y < 0 || crop.x + crop.width > source.width || crop.y + crop.height > source.height
    || crop.width * crop.height > 65_536) return null;
  for (let y = crop.y; y < crop.y + crop.height; y++) {
    for (let x = crop.x; x < crop.x + crop.width; x++) {
      if (allowed[y * source.width + x] !== 255) return null;
    }
  }
  const alpha = captionInk(sliceRgbaRect(source.data, source.width, crop), crop);
  return alpha && { box: crop, alpha };
}

export async function remeasureNativeOverlay(
  working: SceneNativeRoiMask, source: RgbaImage, port: NativeMarkRead, signal: AbortSignal,
): Promise<SceneNativeRoiMask | null> {
  const xScale = port.size.width / source.width, yScale = port.size.height / source.height;
  const x = Math.floor(working.box.x * xScale), y = Math.floor(working.box.y * yScale);
  const box = { x, y, width: Math.ceil((working.box.x + working.box.width) * xScale) - x,
    height: Math.ceil((working.box.y + working.box.height) * yScale) - y };
  if (xScale < 1 || yScale < 1 || box.width * box.height > 262_144 || port.permission) return null;
  const data = await readNativeMarkCrop(port, box, signal);
  if (!data) return null;
  const alpha = captionInk(data, box);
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
