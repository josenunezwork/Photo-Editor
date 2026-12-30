import { PASTE_ZONE, PASTE_ZONE_SHADOW, PASTE_ZONE_TOO_COMPLEX, pasteZoneLabels, type GeneralImagePasteZone } from '@/lib/automation/generalImage/pasteZone';
import type { GeneralImageServiceRequest } from '@/lib/automation/generalImage/types';
import type { GenerativeSoftZone } from './composePaidCarrierResult';
import { geminiHardMaskPlane } from './geminiHardMask';

const FOLLOW_FADE_PER_1024 = 32;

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

export function sentPasteZone(zone: GeneralImageServiceRequest['pasteZone'], focus: Parameters<typeof pasteZonePlanes>[1]): ReturnType<typeof pasteZonePlanes> | null {
  return zone && zone !== PASTE_ZONE_TOO_COMPLEX ? pasteZonePlanes(zone, focus) : null;
}

type Window = Readonly<{ x: number; y: number; width: number; height: number }>;
export function pasteZoneTargetPlanes(zone: GeneralImageServiceRequest['pasteZone'], focus: Parameters<typeof pasteZonePlanes>[1]): GenerativeSoftZone | null {
  if (!zone || zone === PASTE_ZONE_TOO_COMPLEX) return null;
  const labels = pasteZoneLabels(zone, focus ?? undefined), protectedPixels = Uint8Array.from(labels, label => label & PASTE_ZONE.protected ? 255 : 0);
  let target = false, shadow = false;
  const core = Uint8Array.from(labels, label => {
    if (label & PASTE_ZONE.protected) return 0;
    const cast = (label & PASTE_ZONE_SHADOW) === PASTE_ZONE_SHADOW;
    target ||= (label & PASTE_ZONE.target) !== 0;
    shadow ||= cast;
    return cast || label & PASTE_ZONE.target ? 255 : 0;
  });
  return target && shadow ? { core, protectedPixels } : null;
}

const EVEN_LEVELS = 5 / 3, STEP_LEVELS = 5, OBJECT_LEVELS = 25;
const MIN_SURROUND_SAMPLES = 64, MIN_EDGE_PIXELS = 4, MIN_DARK_PIXELS = 64;

function leavesOnlySurface(source: Uint8Array, mask: Uint8Array, sent: Uint8Array, tight: Uint8Array, protectedPixels: Uint8Array | null | undefined, width: number, height: number): boolean {
  const mean = (x: number, y: number, c: number) => {
    let sum = 0, n = 0;
    for (let v = Math.max(0, y - 2); v <= Math.min(height - 1, y + 2); v++) for (let u = Math.max(0, x - 2); u <= Math.min(width - 1, x + 2); u++) if (!protectedPixels?.[v * width + u]) { sum += source[(v * width + u) * 4 + c]!; n++; }
    return sum / n;
  };
  const sample = (x: number, y: number) => ({ x: x / width, y: y / height, tone: [0, 1, 2].map(c => mean(x, y, c)) });
  const samples: ReturnType<typeof sample>[] = [], step = Math.max(4, Math.round(Math.max(width, height) / 128));
  for (let y = 2; y < height - 2; y += step) for (let x = 2; x < width - 2; x += step) {
    const i = y * width + x;
    if (!mask[i * 4 + 3] && !tight[i * 4] && !protectedPixels?.[i]) samples.push(sample(x, y));
  }
  if (samples.length < MIN_SURROUND_SAMPLES) return false;
  let planes: readonly (readonly number[])[] = [], kept = samples;
  const steps = (at: ReturnType<typeof sample>) => planes.map((p, c) => at.tone[c]! - p[0]! - p[1]! * at.x - p[2]! * at.y);
  const off = (at: ReturnType<typeof sample>) => Math.max(...steps(at).map(Math.abs));
  // Refitted to the half that lies closest, so an object beside the write area does not tilt it.
  for (let pass = 0; pass < 8; pass++) {
    planes = [0, 1, 2].map(c => fitPlane(kept, c));
    const half = samples.map(off).sort((a, b) => a - b)[Math.floor(samples.length / 2)]!;
    kept = samples.filter(at => off(at) <= half);
  }
  const surface = samples.map(off).filter(value => value < OBJECT_LEVELS).sort((a, b) => a - b);
  if (surface.length < samples.length / 2 || surface[Math.floor(surface.length * 0.9)]! > EVEN_LEVELS) return false;
  let edge = 0, dark = 0;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = y * width + x;
    if (tight[i * 4] || !sent[i * 4] || protectedPixels?.[i]) continue;
    const by = steps(sample(x, y));
    if (by.every(value => value <= -STEP_LEVELS / 2) && by.some(value => value <= -STEP_LEVELS) && ++dark >= MIN_DARK_PIXELS) return false;
    const rim = x > 0 && tight[(i - 1) * 4] || x < width - 1 && tight[(i + 1) * 4] || y > 0 && tight[(i - width) * 4] || y < height - 1 && tight[(i + width) * 4];
    if (rim && by.some(value => Math.abs(value) >= STEP_LEVELS) && ++edge >= MIN_EDGE_PIXELS) return false;
  }
  return true;
}

function fitPlane(samples: readonly Readonly<{ x: number; y: number; tone: readonly number[] }>[], channel: number): readonly number[] {
  const n = samples.length, mx = samples.reduce((t, s) => t + s.x, 0) / n, my = samples.reduce((t, s) => t + s.y, 0) / n, mt = samples.reduce((t, s) => t + s.tone[channel]!, 0) / n;
  let xx = 0, xy = 0, yy = 0, xt = 0, yt = 0;
  for (const s of samples) { const x = s.x - mx, y = s.y - my, t = s.tone[channel]! - mt; xx += x * x; xy += x * y; yy += y * y; xt += x * t; yt += y * t; }
  const det = xx * yy - xy * xy;
  if (det < 1e-9) return [mt, 0, 0];
  const b = (xt * yy - yt * xy) / det, c = (yt * xx - xt * xy) / det;
  return [mt - b * mx - c * my, b, c];
}

export function tightPasteZone(zone: GeneralImageServiceRequest['pasteZone'], source: Uint8Array, mask: Uint8Array, window: Window): GenerativeSoftZone | null {
  const planes = pasteZoneTargetPlanes(zone, window), { width, height } = window;
  if (!planes) return null;
  const tight = geminiHardMaskPlane(source, mask, width, height, planes, true);
  if (tight.neighbourOverlap || tight.detachedShadow || planes.core.some((value, i) => value !== 0 && !tight.rgba[i * 4])) return null;
  const sent = geminiHardMaskPlane(source, mask, width, height, null, true);
  return leavesOnlySurface(source, mask, sent.rgba, tight.rgba, planes.protectedPixels, width, height) ? planes : null;
}

export const pasteZoneFacts = (zone: GeneralImageServiceRequest['pasteZone'], tight = false): Record<string, number> => zone
  ? { hardMaskTight: tight ? 1 : 0, ...(zone === PASTE_ZONE_TOO_COMPLEX ? { pasteZoneTooComplex: 1 } : {}) } : {};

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

const windowEdge = (x: number, y: number, window: Window, photo: Readonly<{ width: number; height: number }>, far: number) => Math.min(far,
  window.x > 0 ? x + 1 : far, window.y > 0 ? y + 1 : far, window.x + window.width < photo.width ? window.width - x : far, window.y + window.height < photo.height ? window.height - y : far);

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
