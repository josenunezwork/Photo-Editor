import { PASTE_ZONE, PASTE_ZONE_TOO_COMPLEX, pasteZoneLabels, type GeneralImagePasteZone } from '@/lib/automation/generalImage/pasteZone';
import type { GeneralImageServiceRequest } from '@/lib/automation/generalImage/types';
import type { GenerativeSoftZone } from './composePaidCarrierResult';
import { geminiHardMaskPlane } from './geminiHardMask';

/** Pixels per 1024 of the window's long side over which a followed shadow fades out where the allowance ends. */
const FOLLOW_FADE_PER_1024 = 32;

/**
 * The app's paste zone as the planes the composition reads, on the window the reply covers. Call it only once the reply
 * is here; `tightPasteZone` is the one part a request is built with.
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

type Window = Readonly<{ x: number; y: number; width: number; height: number }>;
/**
 * How far the app's write area reaches past what must go (buildRemovalZone): a square halo, then a band that is a share of
 * its crop but is held back near the crop's sides. Both ends are given as shares of the area's own long side: the band
 * where it is held back most, which is at the outermost parts, and the full band, which corners and hollows get.
 */
const HALO_PX = 16, LEAST_BAND = 0.082, FULL_BAND = 0.12;

/**
 * What must go, read back from the write area, and the protected parts; for the tagged mask of a request that has no
 * soft-zone picture (a photo too large to carry one).
 *
 * The labels name the object but not the shadow the app measured for it. That shadow is in the write area, which is the
 * object and its shadow grown outward, so shrinking the area by the least it was grown gives both back, and a little more.
 * The radius is never taken larger than the area's own distance around the object. Null when there is no
 * zone, no target in the window, or a part of the area this does not account for: the caller then uses the sent mask.
 */
export function pasteZoneTargetPlanes(zone: GeneralImageServiceRequest['pasteZone'], focus: Parameters<typeof pasteZonePlanes>[1]): GenerativeSoftZone | null {
  if (!zone || zone === PASTE_ZONE_TOO_COMPLEX) return null;
  const window = focus ?? { x: 0, y: 0, width: zone.width, height: zone.height }, { width, height } = window;
  const labels = pasteZoneLabels(zone, window), count = labels.length, far = width + height;
  const goes = (i: number) => (labels[i]! & (PASTE_ZONE.write | PASTE_ZONE.target)) !== 0 && !(labels[i]! & PASTE_ZONE.protected);
  const inner = new Float32Array(count);
  let x0 = width, y0 = height, x1 = -1, y1 = -1;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = y * width + x;
    // A protected part and the photo's edge cut the area short, so they are not its rim; the crop's own edge is.
    inner[i] = labels[i]! & (PASTE_ZONE.write | PASTE_ZONE.target | PASTE_ZONE.protected) ? windowEdge(x, y, window, zone, far) : 0;
    if (goes(i)) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  }
  spreadDistance(inner, width, height);
  let around = far;
  for (let i = 0; i < count; i++) if (labels[i]! & PASTE_ZONE.target) around = Math.min(around, inner[i]!);
  if (around === far) return null;
  const long = Math.max(x1 - x0 + 1, y1 - y0 + 1);
  const radius = Math.min(around, HALO_PX + Math.floor(LEAST_BAND * long)), farthest = HALO_PX * 1.5 + FULL_BAND * long + 2;
  const core = new Uint8Array(count), protectedPixels = new Uint8Array(count), reach = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    if (labels[i]! & PASTE_ZONE.protected) protectedPixels[i] = 255;
    if (labels[i]! & PASTE_ZONE.target || goes(i) && inner[i]! >= radius) core[i] = 255;
    reach[i] = core[i] ? 0 : far;
  }
  spreadDistance(reach, width, height);
  for (let i = 0; i < count; i++) if (goes(i) && reach[i]! > farthest) return null;
  return { core, protectedPixels };
}

/** The least tone step, in levels, that counts as something under the mask's edge; and how many edge pixels of it. */
const CUT_LEVELS = 5, CUT_SPREADS = 3, CUT_MIN_SAMPLES = 64;

/**
 * True when the edge of `editable` runs through something inside the write area: a shadow or soft edge nobody measured
 * would be removed on one side of the line and stay on the other. The tone beside the edge (5 x 5 means) is compared
 * with a plane fitted to the photo around the write area. A neighbour the mask stops short of has clean surface at the
 * edge and is not counted. Too little surround to compare with also counts as cut.
 */
export function maskEdgeCutsThrough(
  source: Uint8Array, mask: Uint8Array, editable: Uint8Array, protectedPixels: Uint8Array | null | undefined, width: number, height: number, marginPx: number,
): boolean {
  const written = (i: number) => mask[i * 4 + 3]! > 0;
  const mean = (x: number, y: number, c: number) => {
    let sum = 0, n = 0;
    for (let v = Math.max(0, y - 2); v <= Math.min(height - 1, y + 2); v++) for (let u = Math.max(0, x - 2); u <= Math.min(width - 1, x + 2); u++) { sum += source[(v * width + u) * 4 + c]!; n++; }
    return sum / n;
  };
  const samples: { x: number; y: number; tone: readonly number[] }[] = [], step = Math.max(4, Math.round(Math.max(width, height) / 128));
  for (let y = 2; y < height - 2; y += step) for (let x = 2; x < width - 2; x += step) {
    const i = y * width + x;
    if (!written(i) && !editable[i * 4] && !protectedPixels?.[i]) samples.push({ x: x / width, y: y / height, tone: [0, 1, 2].map(c => mean(x, y, c)) });
  }
  const offPlane = (at: (typeof samples)[number], planes: readonly (readonly number[])[]) => Math.max(...planes.map((p, c) => Math.abs(at.tone[c]! - p[0]! - p[1]! * at.x - p[2]! * at.y)));
  let kept = samples, planes: readonly (readonly number[])[] = [], spread = 0;
  // Refitted without what stands off the plane, so objects around the write area do not tilt it.
  for (let pass = 0; pass < 4; pass++) {
    if (kept.length < CUT_MIN_SAMPLES) return true;
    planes = [0, 1, 2].map(c => fitPlane(kept, c));
    const off = samples.map(at => offPlane(at, planes));
    spread = off.slice().sort((a, b) => a - b)[Math.floor(off.length / 2)]!;
    kept = samples.filter((_, k) => off[k]! <= Math.max(CUT_LEVELS / 2, 2 * spread));
  }
  const bar = Math.max(CUT_LEVELS, CUT_SPREADS * spread);
  let cut = 0;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = y * width + x;
    if (editable[i * 4] || !written(i) || protectedPixels?.[i]) continue;
    if (!(x > 0 && editable[(i - 1) * 4] || x < width - 1 && editable[(i + 1) * 4] || y > 0 && editable[(i - width) * 4] || y < height - 1 && editable[(i + width) * 4])) continue;
    if (offPlane({ x: x / width, y: y / height, tone: [0, 1, 2].map(c => mean(x, y, c)) }, planes) >= bar && ++cut >= marginPx) return true;
  }
  return false;
}

/** Least squares tone = a + b x + c y over the samples, one channel. */
function fitPlane(samples: readonly Readonly<{ x: number; y: number; tone: readonly number[] }>[], channel: number): readonly number[] {
  const n = samples.length, mx = samples.reduce((t, s) => t + s.x, 0) / n, my = samples.reduce((t, s) => t + s.y, 0) / n, mt = samples.reduce((t, s) => t + s.tone[channel]!, 0) / n;
  let xx = 0, xy = 0, yy = 0, xt = 0, yt = 0;
  for (const s of samples) { const x = s.x - mx, y = s.y - my, t = s.tone[channel]! - mt; xx += x * x; xy += x * y; yy += y * y; xt += x * t; yt += y * t; }
  const det = xx * yy - xy * xy;
  if (det < 1e-9) return [mt, 0, 0];
  const b = (xt * yy - yt * xy) / det, c = (yt * xx - xt * xy) / det;
  return [mt - b * mx - c * my, b, c];
}

/**
 * The planes that draw a tight tagged mask on this window, or null when the sent mask must be used as before: nothing to
 * read, a neighbour touching what must go, a dark piece lying apart, or an edge that would cut through something.
 */
export function tightPasteZone(zone: GeneralImageServiceRequest['pasteZone'], source: Uint8Array, mask: Uint8Array, window: Window): GenerativeSoftZone | null {
  const planes = pasteZoneTargetPlanes(zone, window);
  if (!planes) return null;
  const plane = geminiHardMaskPlane(source, mask, window.width, window.height, planes, true);
  return plane.neighbourOverlap || plane.detachedShadow
    || maskEdgeCutsThrough(source, mask, plane.rgba, planes.protectedPixels, window.width, window.height, plane.marginPx) ? null : planes;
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
    distance[i] = labels[i] ? windowEdge(x, y, window, photo, far) : 0;
  }
  spreadDistance(distance, width, height);
  const fade = Math.max(1, FOLLOW_FADE_PER_1024 * Math.max(width, height) / 1024);
  for (let i = 0; i < labels.length; i++) if (allowed(i)) share[i] = Math.max(1, Math.round(255 * Math.min(1, distance[i]! / fade)));
  return share;
}

/** Distance to the nearest side of the window that lies inside the photo; `far` when all are the photo's own. */
const windowEdge = (x: number, y: number, window: Window, photo: Readonly<{ width: number; height: number }>, far: number) => Math.min(far,
  window.x > 0 ? x + 1 : far, window.y > 0 ? y + 1 : far, window.x + window.width < photo.width ? window.width - x : far, window.y + window.height < photo.height ? window.height - y : far);

/** Lowers every value to its distance from the smaller ones around it (steps of 1 and the diagonal), in place. */
function spreadDistance(distance: Float32Array, width: number, height: number): void {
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
}
