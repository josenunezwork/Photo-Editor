import { checkOverlayStructure } from '@/lib/automation/generalImage/overlayStructureGate';
import { inferRequestedTextBadgeColour, overlayStrokeFootprint } from '@/lib/automation/generalImage/overlayStrokeFootprint';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import type { GeneralImageAsset, GeneralImagePixels } from '@/lib/automation/generalImage/types';

interface OverlayWorkingInput {
  readonly pixels: GeneralImagePixels;
  readonly findingScoped: boolean;
}

const lumaAt = (rgba: Uint8Array, pixel: number) => {
  const offset = pixel * 4;
  return (rgba[offset]! * 54 + rgba[offset + 1]! * 183 + rgba[offset + 2]! * 19) / 256;
};

/** Use the intact surface on both ends of a stroke to corroborate a dark remnant in a reviewed finding. */
function findShadowResidue(
  original: Uint8Array,
  working: Uint8Array,
  stroke: Uint8Array,
  width: number,
  height: number,
): Uint8Array {
  const residual = new Uint8Array(stroke.length);
  const maxSpan = Math.max(20, Math.round(Math.max(width, height) * 0.1));
  for (const horizontal of [true, false]) {
    const length = horizontal ? width : height;
    const lines = horizontal ? height : width;
    const stride = horizontal ? 1 : width;
    for (let line = 0; line < lines; line++) {
      const origin = horizontal ? line * width : line;
      let position = 0;
      while (position < length) {
        if (!stroke[origin + position * stride]) { position++; continue; }
        const first = position;
        while (position < length && stroke[origin + position * stride]) position++;
        if (first < 2 || position > length - 2 || position - first > maxSpan) continue;
        const before = origin + (first - 1) * stride;
        const after = origin + position * stride;
        if (stroke[before - stride] || stroke[after + stride]) continue;
        const left = lumaAt(original, before);
        const right = lumaAt(original, after);
        if (Math.max(Math.abs(left - right), Math.abs(left - lumaAt(original, before - stride)),
          Math.abs(right - lumaAt(original, after + stride))) > 8) continue;
        for (let at = first; at < position; at++) {
          const pixel = origin + at * stride;
          const base = left + (right - left) * (at + 1 - first) / (position + 1 - first);
          const deficit = base - lumaAt(working, pixel);
          if (deficit >= 9 && deficit <= 48 && base - lumaAt(original, pixel) >= 9) residual[pixel] = 255;
        }
      }
    }
  }
  return residual;
}

/** Intersect source evidence with the already-authorized area, including any person or repair exclusions. */
export function paidOverlayMask(
  original: GeneralImagePixels,
  permission: GeneralImagePixels,
  texts: readonly string[],
  detectedFootprint: Uint8Array | null,
  working?: OverlayWorkingInput,
): GeneralImageAsset | null {
  const { width, height } = original;
  if (permission.width !== width || permission.height !== height) return null;
  const permittedRgba = decodeGeneralImagePixels(permission);
  const originalBytes = decodeGeneralImagePixels(original);
  if (!originalBytes || !permittedRgba) return null;
  const allowed = permittedRgba.filter((_, index) => index % 4 === 3);
  const colour = inferRequestedTextBadgeColour(texts, { isText: true, isBadge: false });
  const originalFootprint = colour === null ? detectedFootprint
    : overlayStrokeFootprint(originalBytes, width, height, colour, undefined, allowed)?.alpha;
  if (!originalFootprint || originalFootprint.length !== allowed.length) return null;

  let residual: Uint8Array | undefined;
  let shadows: Uint8Array | undefined;
  if (working) {
    const pixels = working.pixels;
    const bytes = pixels.width === width && pixels.height === height ? decodeGeneralImagePixels(pixels) : null;
    if (!bytes) return null;
    // Re-detect what still survives in the reviewed working photo. An untargeted continuation must never
    // send a generic shadow repair based on an old mask or repaint a successfully cleaned part of a letter.
    if (colour !== null) residual = overlayStrokeFootprint(bytes, width, height, colour, undefined, originalFootprint)?.alpha;
    if (working.findingScoped) shadows = findShadowResidue(originalBytes, bytes, originalFootprint, width, height);
    if (!residual && !shadows) return null;
  }

  const rgba = new Uint8Array(permittedRgba.length);
  let count = 0;
  for (let i = 0; i < allowed.length; i++) {
    const remaining = working ? Math.max(residual?.[i] ?? 0, shadows?.[i] ?? 0) : 255;
    const alpha = Math.min(allowed[i]!, originalFootprint[i]!, remaining);
    if (!alpha) continue;
    rgba[i * 4 + 3] = alpha;
    count++;
  }
  if (count === 0 || count > allowed.length * 0.35) return null;
  const pixels = encodeGeneralImagePixels(width, height, rgba);
  return pixels && { id: 'mask', name: 'Lettering strokes', role: 'mask', ...pixels };
}

export function paidOverlayStructurePasses(
  original: GeneralImagePixels,
  candidate: GeneralImagePixels,
  texts: readonly string[],
  detectedFootprint: Uint8Array | null,
  permission: GeneralImagePixels | null,
): boolean {
  if (candidate.width !== original.width || candidate.height !== original.height) return false;
  const colour = inferRequestedTextBadgeColour(texts, { isText: true, isBadge: false });
  return checkOverlayStructure(
    decodeGeneralImagePixels(original), decodeGeneralImagePixels(candidate), original.width, original.height,
    { colour, ...(detectedFootprint ? { detectedFootprint } : {}) },
    permission && decodeGeneralImagePixels(permission),
  ).pass;
}
