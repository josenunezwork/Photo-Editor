import { PASTE_ZONE, PASTE_ZONE_TOO_COMPLEX, pasteZoneLabels, type GeneralImagePasteZone } from '@/lib/automation/generalImage/pasteZone';
import type { GeneralImageServiceRequest } from '@/lib/automation/generalImage/types';
import type { GenerativeSoftZone } from './composePaidCarrierResult';

/** Pixels per 1024 of the window's long side over which a followed shadow fades out where the allowance ends. */
const FOLLOW_FADE_PER_1024 = 32;

/**
 * The app's paste zone as the planes the composition reads, on the window the reply covers. Call it only once the reply
 * is here: where the reply may be written must not shape what is sent (`pasteZoneTargetPlanes` is the part that may).
 */
export function pasteZonePlanes(
  zone: GeneralImagePasteZone, focus: Readonly<{ x: number; y: number; width: number; height: number }> | null,
): GenerativeSoftZone & { readonly paste: Uint8Array; readonly follow: Uint8Array } {
  const window = focus ?? { x: 0, y: 0, width: zone.width, height: zone.height };
  const labels = pasteZoneLabels(zone, window);
  const plane = (flag: number) => Uint8Array.from(labels, label => label & flag ? 255 : 0);
  return {
    core: plane(PASTE_ZONE.target), protectedPixels: plane(PASTE_ZONE.protected),
    // Protection wins over everything, so a pixel that carries both is never written.
    paste: Uint8Array.from(labels, label => label & PASTE_ZONE.write && !(label & PASTE_ZONE.protected) ? 255 : 0),
    follow: followShare(labels, window, zone),
  };
}

/** The request's paste zone as planes; null when it has none (an older app) or one too complex to send. */
export function sentPasteZone(zone: GeneralImageServiceRequest['pasteZone'], focus: Parameters<typeof pasteZonePlanes>[1]): ReturnType<typeof pasteZonePlanes> | null {
  return zone && zone !== PASTE_ZONE_TOO_COMPLEX ? pasteZonePlanes(zone, focus) : null;
}

/**
 * The target and the protected parts alone, for the tagged mask of a request that has no soft-zone picture (a photo too
 * large to carry one). Null when there is no zone, or none of the target is in the window: the mask is then built from
 * the sent mask, as before.
 */
export function pasteZoneTargetPlanes(zone: GeneralImageServiceRequest['pasteZone'], focus: Parameters<typeof pasteZonePlanes>[1]): GenerativeSoftZone | null {
  if (!zone || zone === PASTE_ZONE_TOO_COMPLEX) return null;
  const labels = pasteZoneLabels(zone, focus ?? undefined), plane = (flag: number) => Uint8Array.from(labels, label => label & flag ? 255 : 0);
  const core = plane(PASTE_ZONE.target);
  return core.some(Boolean) ? { core, protectedPixels: plane(PASTE_ZONE.protected) } : null;
}

/** For the paid receipt: why a reply was pasted without a paste zone although the app had one. */
export const pasteZoneFacts = (zone: GeneralImageServiceRequest['pasteZone']): Record<string, number> => zone === PASTE_ZONE_TOO_COMPLEX ? { pasteZoneTooComplex: 1 } : {};

/**
 * How much of the reply a followed pixel may take: 255, falling to 1 where the allowance ends in open photo. A shadow
 * longer than the allowance must fade out there, not end in a line. It does not fade toward the zone or a protected part.
 */
function followShare(labels: Uint8Array, window: Readonly<{ x: number; y: number; width: number; height: number }>, photo: Readonly<{ width: number; height: number }>): Uint8Array {
  const { width, height } = window, share = new Uint8Array(labels.length);
  const allowed = (i: number) => (labels[i]! & PASTE_ZONE.follow) !== 0 && !(labels[i]! & (PASTE_ZONE.protected | PASTE_ZONE.write));
  if (!labels.some((_, i) => allowed(i))) return share;
  const distance = new Float32Array(labels.length), far = width + height;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = y * width + x;
    distance[i] = labels[i] ? Math.min(far, window.x > 0 ? x + 1 : far, window.y > 0 ? y + 1 : far,
      window.x + width < photo.width ? width - x : far, window.y + height < photo.height ? height - y : far) : 0;
  }
  const take = (i: number, other: number, step: number) => { if (distance[other]! + step < distance[i]!) distance[i] = distance[other]! + step; };
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = y * width + x;
    if (x) take(i, i - 1, 1);
    if (y) { take(i, i - width, 1); if (x) take(i, i - width - 1, Math.SQRT2); if (x < width - 1) take(i, i - width + 1, Math.SQRT2); }
  }
  for (let y = height - 1; y >= 0; y--) for (let x = width - 1; x >= 0; x--) {
    const i = y * width + x;
    if (x < width - 1) take(i, i + 1, 1);
    if (y < height - 1) { take(i, i + width, 1); if (x) take(i, i + width - 1, Math.SQRT2); if (x < width - 1) take(i, i + width + 1, Math.SQRT2); }
  }
  const fade = Math.max(1, FOLLOW_FADE_PER_1024 * Math.max(width, height) / 1024);
  for (let i = 0; i < labels.length; i++) if (allowed(i)) share[i] = Math.max(1, Math.round(255 * Math.min(1, distance[i]! / fade)));
  return share;
}
