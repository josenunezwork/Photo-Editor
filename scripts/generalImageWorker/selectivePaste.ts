/**
 * Selective Gemini paste-back: accept generated change only where the edit was aimed.
 *
 * The masked path already restores every byte outside the native mask; the remaining collateral sits inside oversized
 * masks (a whole person or product) and on full-frame arms with no mask at all. This module narrows the accepted change
 * to E = (cited target boxes dilated by a resolution-scaled margin) ∩ native mask, minus protect masks the request does
 * not target, and blends source and edit under E with a multi-band (difference-of-Gaussians) feather so a box edge drawn
 * through arbitrary scenery leaves no seam. Pixels outside E, and every alpha byte, stay the source's bytes.
 */
import type { GeneralImageInspectionRect } from '@/lib/automation/generalImage/types';

export const SELECTIVE_PASTE_VERSION = 1;
/**
 * 'mask' is today's binary-mask paste (production default); 'selective' narrows it to the cited target; 'protect' keeps the
 * exact 'mask' paste and then ramps the eroded interiors of untargeted protect masks back to the source.
 */
export const GEMINI_PASTE_MODES = ['mask', 'selective', 'protect'] as const;
export type GeminiPasteMode = typeof GEMINI_PASTE_MODES[number];
/**
 * 'protect' blend ramp: the source weight rises from 0 at the eroded protect boundary to 1 this many pixels inside it.
 * Fixed a priori (2 and 5 are reported offline as a sensitivity check, never selected), so the boundary keeps the model's
 * pixels and the restored interior meets them without a hard step.
 */
export const PROTECT_RAMP_PX = 3;

/**
 * A protect mask (alpha or one byte per pixel, nonzero = protected). `targeted` true exempts it, as does overlap with E
 * (at least half of E inside the eroded mask). `release: 'target'` counts that overlap only when E came from cited target
 * boxes: without a target E is the whole native mask, and an oversized mask drawn around the object (an integration edit)
 * says nothing about editing the object itself. `erodePx` (clamped to 0-32) replaces the resolution-scaled protectErosion
 * for this entry, leaving an editable rim.
 */
export interface SelectiveProtectMask { readonly mask: Uint8Array; readonly targeted?: boolean; readonly erodePx?: number; readonly release?: 'overlap' | 'target' }
export interface SelectivePasteInput {
  readonly mapped: Uint8Array;
  readonly source: Uint8Array;
  readonly width: number;
  readonly height: number;
  /** Native permission mask (RGBA, alpha > 0 permits); null permits the whole frame. */
  readonly mask: Uint8Array | null;
  readonly targetRects?: readonly GeneralImageInspectionRect[] | null;
  readonly protect?: readonly SelectiveProtectMask[] | null;
  /** Restricts E and the seam ring to this source rectangle (the focus window); the edit is meaningless outside it. */
  readonly window?: GeneralImageInspectionRect | null;
}
export interface SelectivePasteParameters { readonly targetDilation: number; readonly feather: number; readonly protectErosion: number; readonly maskRamp: readonly number[]; readonly targetRamp: readonly number[] }
export interface SelectivePasteResult {
  readonly pixels: Uint8Array;
  /** One byte per pixel: 1 inside E. Pixels outside it are byte-identical to the source. */
  readonly support: Uint8Array;
  readonly measurements: Readonly<{ selectivePasteVersion: number; selectiveSupportFraction: number; selectiveProtectedFraction: number }>;
  readonly targetUsed: boolean;
  readonly fallback: 'none' | 'no-target' | 'target-outside-mask';
  readonly seamCast: readonly [number, number, number];
  readonly parameters: SelectivePasteParameters;
}

const SIGMAS = [1, 2, 4, 8] as const;
const MIN_RING_PIXELS = 64;
const MAX_SEAM_CAST = 16;
const PROTECT_TARGET_OVERLAP = 0.5;
const MAX_PROTECT_ERODE = 32;

/** Resolution-scaled parameters: target dilation 6-12 px, feather 4-16 px, protect erosion 1-2 px. */
export function selectivePasteParameters(width: number, height: number): SelectivePasteParameters {
  const long = Math.max(width, height);
  const targetDilation = Math.max(6, Math.min(12, Math.round(long / 128)));
  const feather = Math.max(4, Math.min(16, Math.round(long / 96)));
  const protectErosion = long >= 1200 ? 2 : 1;
  // Fine bands switch over a few pixels and coarse bands over up to 2F: the multi-band principle. Mask edges are semantic
  // boundaries (a recolored object's rim), so high frequencies keep today's ramp (GEMINI_PASTE_FEATHER_PIXELS + 1 = 3) and
  // low frequencies widen only slightly; box edges are arbitrary lines through the scene, so they get the wide ramp.
  return Object.freeze({ targetDilation, feather, protectErosion, maskRamp: Object.freeze([3, 3, 3, 4, 5]), targetRamp: Object.freeze([Math.max(1, feather / 4), Math.max(1, feather / 2), feather, 2 * feather, 2 * feather]) });
}

/** Valid, frame-clipped integer boxes; anything malformed is dropped (read defensively). */
export function selectiveTargetBoxes(rects: unknown, width: number, height: number): GeneralImageInspectionRect[] {
  if (!Array.isArray(rects)) return [];
  const boxes: GeneralImageInspectionRect[] = [];
  for (const rect of rects.slice(0, 8)) {
    if (!rect || typeof rect !== 'object') continue;
    const { x, y, width: w, height: h } = rect as Record<string, unknown>;
    if (![x, y, w, h].every(value => typeof value === 'number' && Number.isFinite(value)) || (w as number) <= 0 || (h as number) <= 0) continue;
    const x0 = Math.max(0, Math.floor(x as number)), y0 = Math.max(0, Math.floor(y as number));
    const x1 = Math.min(width, Math.ceil((x as number) + (w as number))), y1 = Math.min(height, Math.ceil((y as number) + (h as number)));
    if (x1 > x0 && y1 > y0) boxes.push({ x: x0, y: y0, width: x1 - x0, height: y1 - y0 });
  }
  return boxes;
}

/** Felzenszwalb-Huttenlocher squared Euclidean distance to the nearest site (Infinity when there is none). */
export function squaredDistanceTransform(sites: Uint8Array, width: number, height: number): Float64Array {
  const INF = 1e20, out = new Float64Array(width * height), n = Math.max(width, height);
  const f = new Float64Array(n), d = new Float64Array(n), z = new Float64Array(n + 1), v = new Int32Array(n);
  const pass = (length: number) => {
    let k = 0; v[0] = 0; z[0] = -INF; z[1] = INF;
    for (let q = 1; q < length; q++) {
      let s = ((f[q]! + q * q) - (f[v[k]!]! + v[k]! * v[k]!)) / (2 * q - 2 * v[k]!);
      while (s <= z[k]!) { k--; s = ((f[q]! + q * q) - (f[v[k]!]! + v[k]! * v[k]!)) / (2 * q - 2 * v[k]!); }
      k++; v[k] = q; z[k] = s; z[k + 1] = INF;
    }
    k = 0;
    for (let q = 0; q < length; q++) { while (z[k + 1]! < q) k++; d[q] = (q - v[k]!) * (q - v[k]!) + f[v[k]!]!; }
  };
  for (let x = 0; x < width; x++) {
    for (let y = 0; y < height; y++) f[y] = sites[y * width + x] ? 0 : INF;
    pass(height);
    for (let y = 0; y < height; y++) out[y * width + x] = d[y]!;
  }
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) f[x] = out[y * width + x]!;
    pass(width);
    for (let x = 0; x < width; x++) out[y * width + x] = d[x]! >= INF / 2 ? Infinity : d[x]!;
  }
  return out;
}
function binary(mask: Uint8Array, pixels: number): Uint8Array {
  const alpha = mask.length === pixels * 4, out = new Uint8Array(pixels);
  if (!alpha && mask.length !== pixels) throw new Error('Selective paste mask dimensions are invalid.');
  for (let pixel = 0; pixel < pixels; pixel++) out[pixel] = (alpha ? mask[pixel * 4 + 3]! : mask[pixel]!) > 0 ? 1 : 0;
  return out;
}
/** Disk erosion with the frame exterior counted as outside (scipy binary_erosion, border 0). */
function erode(mask: Uint8Array, width: number, height: number, radius: number): Uint8Array {
  if (radius <= 0) return mask;
  const outside = new Uint8Array(mask.length);
  for (let pixel = 0; pixel < mask.length; pixel++) outside[pixel] = mask[pixel] ? 0 : 1;
  const distance = squaredDistanceTransform(outside, width, height), out = new Uint8Array(mask.length), limit = radius * radius;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const pixel = y * width + x, frame = Math.min(x + 1, width - x, y + 1, height - y);
    out[pixel] = mask[pixel] && distance[pixel]! > limit && frame * frame > limit ? 1 : 0;
  }
  return out;
}
/** Separable Gaussian (truncate 4 sigma) with half-sample reflection, on one float plane inside [x0,x1)×[y0,y1). */
function gaussian(plane: Float32Array, w: number, h: number, sigma: number): Float32Array {
  const radius = Math.max(1, Math.round(4 * sigma)), kernel = new Float32Array(2 * radius + 1);
  let total = 0;
  for (let i = -radius; i <= radius; i++) total += kernel[i + radius] = Math.exp(-(i * i) / (2 * sigma * sigma));
  for (let i = 0; i < kernel.length; i++) kernel[i]! /= total;
  const reflect = (i: number, n: number) => { const period = 2 * n; const r = ((i % period) + period) % period; return r < n ? r : period - 1 - r; };
  const temp = new Float32Array(w * h), out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let sum = 0;
    for (let i = -radius; i <= radius; i++) sum += kernel[i + radius]! * plane[y * w + reflect(x + i, w)]!;
    temp[y * w + x] = sum;
  }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let sum = 0;
    for (let i = -radius; i <= radius; i++) sum += kernel[i + radius]! * temp[reflect(y + i, h) * w + x]!;
    out[y * w + x] = sum;
  }
  return out;
}
function median(values: number[]): number {
  if (!values.length) return 0;
  values.sort((a, b) => a - b);
  const middle = values.length >> 1;
  return values.length % 2 ? values[middle]! : (values[middle - 1]! + values[middle]!) / 2;
}

/**
 * The selective paste. Alpha bytes are always the source's; a pixel with source alpha 0, or outside E, keeps its source
 * RGB bytes exactly. Inside E the change edit − source is split into DoG bands (sigma 1, 2, 4, 8 and the residual) and each
 * band is applied with its own weight, a ramp in the distance to the nearest pixel outside E. All weights 1 copies the
 * edit's bytes. A low-frequency cast measured just outside E (where the model was not asked to change anything) is
 * removed in the seam band only, in proportion to the coarse ramp, so deep interiors keep the full edit.
 */
export function pasteGeminiSelective(input: SelectivePasteInput): SelectivePasteResult {
  const { mapped, source, width, height } = input;
  const pixels = width * height;
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width <= 0 || height <= 0 || mapped.length !== pixels * 4 || source.length !== pixels * 4 || input.mask !== null && input.mask.length !== pixels * 4) throw new Error('Selective paste dimensions are invalid.');
  const parameters = selectivePasteParameters(width, height);
  const permit = input.mask ? binary(input.mask, pixels) : new Uint8Array(pixels).fill(1);
  const window = input.window ?? null;
  if (window) for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (x < window.x || y < window.y || x >= window.x + window.width || y >= window.y + window.height) permit[y * width + x] = 0;
  const boxes = selectiveTargetBoxes(input.targetRects ?? null, width, height);
  let targetUsed = false, fallback: SelectivePasteResult['fallback'] = boxes.length ? 'none' : 'no-target';
  let target: Uint8Array | null = null;
  if (boxes.length) {
    const seeds = new Uint8Array(pixels);
    for (const box of boxes) for (let y = box.y; y < box.y + box.height; y++) seeds.fill(1, y * width + box.x, y * width + box.x + box.width);
    const reach = squaredDistanceTransform(seeds, width, height), limit = parameters.targetDilation ** 2;
    target = new Uint8Array(pixels);
    let any = false;
    for (let pixel = 0; pixel < pixels; pixel++) if (reach[pixel]! <= limit) { target[pixel] = 1; if (permit[pixel]) any = true; }
    if (any) targetUsed = true; else { target = null; fallback = 'target-outside-mask'; }
  }
  // E before protection, then subtract each untargeted (eroded) protect mask.
  const support = new Uint8Array(pixels);
  for (let pixel = 0; pixel < pixels; pixel++) support[pixel] = permit[pixel]! && (!target || target[pixel]) && source[pixel * 4 + 3]! > 0 ? 1 : 0;
  const protectedPixels = new Uint8Array(pixels);
  for (const entry of input.protect ?? []) {
    if (!entry || !(entry.mask instanceof Uint8Array)) continue;
    let protect: Uint8Array;
    const radius = typeof entry.erodePx === 'number' && Number.isFinite(entry.erodePx) ? Math.max(0, Math.min(MAX_PROTECT_ERODE, Math.round(entry.erodePx))) : parameters.protectErosion;
    try { protect = erode(binary(entry.mask, pixels), width, height, radius); } catch { continue; }
    let inside = 0, total = 0;
    for (let pixel = 0; pixel < pixels; pixel++) if (support[pixel]) { total++; if (protect[pixel]) inside++; }
    if (entry.targeted === true || (entry.release !== 'target' || targetUsed) && total > 0 && inside / total >= PROTECT_TARGET_OVERLAP) continue;
    for (let pixel = 0; pixel < pixels; pixel++) if (protect[pixel]) protectedPixels[pixel] = 1;
  }
  let supportCount = 0, protectedCount = 0;
  for (let pixel = 0; pixel < pixels; pixel++) { if (protectedPixels[pixel]) { support[pixel] = 0; protectedCount++; } supportCount += support[pixel]!; }
  const output = new Uint8Array(source);
  const measurements = Object.freeze({ selectivePasteVersion: SELECTIVE_PASTE_VERSION, selectiveSupportFraction: Math.round(supportCount / pixels * 1e6) / 1e6, selectiveProtectedFraction: Math.round(protectedCount / pixels * 1e6) / 1e6 });
  const seamCast: [number, number, number] = [0, 0, 0];
  const done = () => Object.freeze({ pixels: output, support, measurements, targetUsed, fallback, seamCast: Object.freeze(seamCast), parameters });
  if (supportCount === 0) return done();

  // Distances: to the nearest non-permitted (or protected) pixel for the short mask ramp; to the nearest pixel outside the
  // dilated target for the wide box ramp. The frame border is not an edge.
  const maskOutside = new Uint8Array(pixels), targetOutside = new Uint8Array(pixels);
  let maskEdges = false, targetEdges = false;
  for (let pixel = 0; pixel < pixels; pixel++) {
    if (!permit[pixel] || protectedPixels[pixel]) { maskOutside[pixel] = 1; maskEdges = true; }
    if (target && !target[pixel]) { targetOutside[pixel] = 1; targetEdges = true; }
  }
  const maskDistance = maskEdges ? squaredDistanceTransform(maskOutside, width, height) : null;
  const targetDistance = targetEdges ? squaredDistanceTransform(targetOutside, width, height) : null;
  // A thin target cannot hold a wide ramp: cap it so the target's deepest pixel still takes the whole edit.
  let deepest = 0;
  if (targetDistance) for (let pixel = 0; pixel < pixels; pixel++) if (support[pixel] && targetDistance[pixel]! > deepest) deepest = targetDistance[pixel]!;
  const targetCap = Math.max(1, Math.ceil(0.75 * Math.sqrt(deepest)));
  const targetRamp = parameters.targetRamp.map(ramp => Math.min(ramp, targetCap));
  const levels = SIGMAS.length + 1;
  const weightAt = (pixel: number, level: number): number => {
    if (!support[pixel]) return 0;
    let weight = 1;
    if (maskDistance) weight = Math.min(weight, Math.sqrt(maskDistance[pixel]!) / parameters.maskRamp[level]!);
    if (targetDistance) weight = Math.min(weight, Math.sqrt(targetDistance[pixel]!) / targetRamp[level]!);
    return Math.min(1, weight);
  };

  // Work on E's bounding box padded by the widest kernel and ring.
  let minX = width, minY = height, maxX = -1, maxY = -1;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (support[y * width + x]) { if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y; }
  const pad = 4 * SIGMAS[SIGMAS.length - 1]! + 2 * parameters.feather + 2;
  const x0 = Math.max(0, minX - pad), y0 = Math.max(0, minY - pad), x1 = Math.min(width, maxX + 1 + pad), y1 = Math.min(height, maxY + 1 + pad);
  const w = x1 - x0, h = y1 - y0;

  // Seam cast: median edit − source in a ring just outside E (inside the window, visible source alpha).
  if (maskEdges || targetEdges) {
    const distanceToSupport = squaredDistanceTransform(support, width, height), ringLimit = (2 * parameters.feather) ** 2;
    const deltas: number[][] = [[], [], []];
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
      const pixel = y * width + x;
      if (support[pixel] || distanceToSupport[pixel]! > ringLimit || source[pixel * 4 + 3] === 0 || protectedPixels[pixel]) continue;
      if (window && (x < window.x || y < window.y || x >= window.x + window.width || y >= window.y + window.height)) continue;
      for (let channel = 0; channel < 3; channel++) deltas[channel]!.push(mapped[pixel * 4 + channel]! - source[pixel * 4 + channel]!);
    }
    if (deltas[0]!.length >= MIN_RING_PIXELS) for (let channel = 0; channel < 3; channel++) seamCast[channel] = Math.max(-MAX_SEAM_CAST, Math.min(MAX_SEAM_CAST, median(deltas[channel]!)));
  }

  const weights: Float32Array[] = Array.from({ length: levels }, () => new Float32Array(w * h));
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const pixel = (y + y0) * width + x + x0;
    for (let level = 0; level < levels; level++) weights[level]![y * w + x] = weightAt(pixel, level);
  }
  const coarse = weights[levels - 1]!;
  for (let channel = 0; channel < 3; channel++) {
    // The change is counted only where it may land (E) or could bleed into E's bands (permitted, visible pixels nearby).
    const delta = new Float32Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const pixel = (y + y0) * width + x + x0, local = y * w + x;
      if (!permit[pixel] || source[pixel * 4 + 3] === 0 || protectedPixels[pixel]) continue;
      delta[local] = mapped[pixel * 4 + channel]! - source[pixel * 4 + channel]! - seamCast[channel]! * (1 - coarse[local]!);
    }
    const blurred = SIGMAS.map(sigma => gaussian(delta, w, h, sigma));
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const local = y * w + x, pixel = (y + y0) * width + x + x0, offset = pixel * 4 + channel;
      if (!support[pixel]) continue;
      let full = true;
      for (let level = 0; level < levels; level++) if (weights[level]![local]! < 1) { full = false; break; }
      if (full) { output[offset] = mapped[offset]!; continue; }
      let change = 0, previous = delta[local]!;
      for (let level = 0; level < SIGMAS.length; level++) { const next = blurred[level]![local]!; change += weights[level]![local]! * (previous - next); previous = next; }
      change += coarse[local]! * previous;
      output[offset] = Math.max(0, Math.min(255, Math.round(source[offset]! + change)));
    }
  }
  return done();
}

/**
 * Applies the selective paste to the focus window path: the window's pixels are placed on a copy of the source and E is
 * limited to the window. Returns the native-frame result.
 */
export function pasteGeminiSelectiveWindow(windowPixels: Uint8Array, source: Uint8Array, mask: Uint8Array | null, window: GeneralImageInspectionRect, width: number, height: number, targetRects?: readonly GeneralImageInspectionRect[] | null, protect?: readonly SelectiveProtectMask[] | null): SelectivePasteResult {
  if (windowPixels.length !== window.width * window.height * 4 || source.length !== width * height * 4) throw new Error('Selective paste window dimensions are invalid.');
  const placed = new Uint8Array(source);
  for (let row = 0; row < window.height; row++) placed.set(windowPixels.subarray(row * window.width * 4, (row + 1) * window.width * 4), ((row + window.y) * width + window.x) * 4);
  try { return pasteGeminiSelective({ mapped: placed, source, width, height, mask, targetRects, protect, window }); }
  finally { placed.fill(0); }
}

export interface ProtectRestoreInput {
  /** The finished 'mask'-mode output on the native frame; not modified. */
  readonly pixels: Uint8Array;
  readonly source: Uint8Array;
  readonly width: number;
  readonly height: number;
  /** Native permission mask (RGBA, alpha > 0 permits); null permits the whole frame. Used only for the exemption overlap. */
  readonly mask: Uint8Array | null;
  readonly targetRects?: readonly GeneralImageInspectionRect[] | null;
  readonly protect?: readonly SelectiveProtectMask[] | null;
  /** Ramp width override for offline sensitivity sweeps; defaults to PROTECT_RAMP_PX. */
  readonly rampPx?: number;
}
export interface ProtectRestoreResult {
  readonly pixels: Uint8Array;
  /** Per-pixel source weight in [0, 1] (the maximum over restored instances). */
  readonly weight: Float32Array;
  readonly measurements: Readonly<{ protectPixelsRestored: number; protectInstances: number; protectExempted: number }>;
}

/**
 * The 'protect' paste's second step: the 'mask' output is kept everywhere except the eroded interiors of untargeted protect
 * masks, where source RGB is blended back with weight min(1, d / ramp), d the Euclidean distance to the nearest pixel
 * outside the eroded interior. The rim between the object edge and the eroded boundary keeps the model's pixels (edge
 * cleanup, contact shadows); no target-rect or prompt-box narrowing is applied to the paste itself. An instance is exempt
 * exactly as in the selective paste: `targeted`, or at least PROTECT_TARGET_OVERLAP of the target area (cited boxes dilated
 * by targetDilation, inside the native mask and visible source) lies in its eroded interior; `release: 'target'` instances
 * are exempt only through cited boxes. Alpha bytes and pixels with source alpha 0 are left as the 'mask' output has them.
 */
export function restoreProtectedInteriors(input: ProtectRestoreInput): ProtectRestoreResult {
  const { pixels: base, source, width, height } = input;
  const pixels = width * height;
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width <= 0 || height <= 0 || base.length !== pixels * 4 || source.length !== pixels * 4 || input.mask !== null && input.mask.length !== pixels * 4) throw new Error('Protect paste dimensions are invalid.');
  const ramp = typeof input.rampPx === 'number' && Number.isFinite(input.rampPx) && input.rampPx > 0 ? input.rampPx : PROTECT_RAMP_PX;
  const parameters = selectivePasteParameters(width, height);
  const permit = input.mask ? binary(input.mask, pixels) : new Uint8Array(pixels).fill(1);
  // The exemption area: the dilated cited boxes inside the permitted, visible frame; without boxes, the permitted area.
  const boxes = selectiveTargetBoxes(input.targetRects ?? null, width, height);
  const area = new Uint8Array(pixels);
  let targetUsed = false;
  if (boxes.length) {
    const seeds = new Uint8Array(pixels);
    for (const box of boxes) for (let y = box.y; y < box.y + box.height; y++) seeds.fill(1, y * width + box.x, y * width + box.x + box.width);
    const reach = squaredDistanceTransform(seeds, width, height), limit = parameters.targetDilation ** 2;
    for (let pixel = 0; pixel < pixels; pixel++) if (reach[pixel]! <= limit && permit[pixel] && source[pixel * 4 + 3]! > 0) { area[pixel] = 1; targetUsed = true; }
  }
  if (!targetUsed) for (let pixel = 0; pixel < pixels; pixel++) area[pixel] = permit[pixel]! && source[pixel * 4 + 3]! > 0 ? 1 : 0;
  const weight = new Float32Array(pixels);
  let instances = 0, exempted = 0;
  for (const entry of input.protect ?? []) {
    if (!entry || !(entry.mask instanceof Uint8Array)) continue;
    const radius = typeof entry.erodePx === 'number' && Number.isFinite(entry.erodePx) ? Math.max(0, Math.min(MAX_PROTECT_ERODE, Math.round(entry.erodePx))) : parameters.protectErosion;
    let interior: Uint8Array;
    try { interior = erode(binary(entry.mask, pixels), width, height, radius); } catch { continue; }
    instances++;
    let inside = 0, total = 0;
    for (let pixel = 0; pixel < pixels; pixel++) if (area[pixel]) { total++; if (interior[pixel]) inside++; }
    if (entry.targeted === true || (entry.release !== 'target' || targetUsed) && total > 0 && inside / total >= PROTECT_TARGET_OVERLAP) { exempted++; continue; }
    const outside = new Uint8Array(pixels);
    let any = false;
    for (let pixel = 0; pixel < pixels; pixel++) if (interior[pixel]) any = true; else outside[pixel] = 1;
    if (!any) continue;
    const distance = squaredDistanceTransform(outside, width, height);
    for (let pixel = 0; pixel < pixels; pixel++) if (interior[pixel]) { const w = Math.min(1, Math.sqrt(distance[pixel]!) / ramp); if (w > weight[pixel]!) weight[pixel] = w; }
  }
  const output = new Uint8Array(base);
  let restored = 0;
  for (let pixel = 0, offset = 0; pixel < pixels; pixel++, offset += 4) {
    const w = weight[pixel]!;
    if (w <= 0 || source[offset + 3] === 0) continue;
    let changed = false;
    for (let channel = 0; channel < 3; channel++) {
      const value = Math.round(base[offset + channel]! + w * (source[offset + channel]! - base[offset + channel]!));
      if (value !== output[offset + channel]) { output[offset + channel] = value; changed = true; }
    }
    if (changed) restored++;
  }
  return Object.freeze({ pixels: output, weight, measurements: Object.freeze({ protectPixelsRestored: restored, protectInstances: instances, protectExempted: exempted }) });
}

/** Restores the source's RGB outside the support (and every alpha byte); a final clamp after later pipeline stages. */
export function enforceSelectiveSupport(pixels: Uint8Array, source: Uint8Array, support: Uint8Array): Uint8Array {
  if (pixels.length !== source.length || support.length * 4 !== source.length) throw new Error('Selective support dimensions are invalid.');
  const output = new Uint8Array(pixels);
  for (let pixel = 0, offset = 0; pixel < support.length; pixel++, offset += 4) {
    output[offset + 3] = source[offset + 3]!;
    if (!support[pixel] || source[offset + 3] === 0) { output[offset] = source[offset]!; output[offset + 1] = source[offset + 1]!; output[offset + 2] = source[offset + 2]!; }
  }
  return output;
}

const PROMPT_RANGE_BOX = /(?<![A-Za-z])x\s*[=≈~]?\s*(\d+)\s*[–-]\s*(\d+)\s*,?\s*(?:and\s*)?y\s*[=≈~]?\s*(\d+)\s*[–-]\s*(\d+)/g;
const PROMPT_TUPLE_BOX = /\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\)/g;
const MAX_PROMPT_BOXES = 6;
const MAX_PROMPT_BOX_UNION = 0.4;
/**
 * Source-pixel boxes cited in a prompt as `x=A-B, y=C-D` or `x A-B, y C-D` (inclusive ranges) or `(x,y,w,h)`. The set is
 * accepted only whole: 1-6 distinct boxes, each inside the frame, whose union covers at most 40% of it; otherwise none.
 */
export function parsePromptTargetBoxes(prompt: unknown, width: number, height: number): GeneralImageInspectionRect[] {
  if (typeof prompt !== 'string' || !Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width <= 0 || height <= 0) return [];
  const boxes: GeneralImageInspectionRect[] = [];
  let valid = true;
  const add = (x0: number, y0: number, x1: number, y1: number) => {
    if (!(x0 >= 0 && y0 >= 0 && x1 > x0 && y1 > y0 && x1 <= width && y1 <= height)) { valid = false; return; }
    if (!boxes.some(b => b.x === x0 && b.y === y0 && b.width === x1 - x0 && b.height === y1 - y0)) boxes.push({ x: x0, y: y0, width: x1 - x0, height: y1 - y0 });
  };
  for (const m of prompt.matchAll(PROMPT_RANGE_BOX)) {
    const [a, b, c, d] = m.slice(1).map(Number) as [number, number, number, number];
    // An inclusive end may name the frame edge itself (x=0-1300 on a 1300-px frame).
    add(Math.min(a, b), Math.min(c, d), Math.min(width, Math.max(a, b) + 1), Math.min(height, Math.max(c, d) + 1));
    if (Math.max(a, b) > width || Math.max(c, d) > height) valid = false;
  }
  for (const m of prompt.matchAll(PROMPT_TUPLE_BOX)) { const [x, y, w, h] = m.slice(1).map(Number) as [number, number, number, number]; add(x, y, x + w, y + h); }
  if (!valid || boxes.length < 1 || boxes.length > MAX_PROMPT_BOXES) return [];
  const union = new Uint8Array(width * height);
  let area = 0;
  for (const box of boxes) for (let y = box.y; y < box.y + box.height; y++) for (let x = box.x; x < box.x + box.width; x++) if (!union[y * width + x]) { union[y * width + x] = 1; area++; }
  return area <= MAX_PROMPT_BOX_UNION * width * height ? boxes : [];
}

/** Reads cited boxes from request.targetRects, else a finding-scoped repair footprint's boxes; never throws. */
export function requestTargetRects(request: unknown): readonly GeneralImageInspectionRect[] | null {
  try {
    const value = request as { targetRects?: unknown; repairInput?: { footprint?: { kind?: unknown; boxes?: unknown } } } | null;
    if (Array.isArray(value?.targetRects) && value.targetRects.length) return value.targetRects as GeneralImageInspectionRect[];
    const footprint = value?.repairInput?.footprint;
    if (footprint && footprint.kind === 'finding-scoped' && Array.isArray(footprint.boxes) && footprint.boxes.length) return footprint.boxes as GeneralImageInspectionRect[];
  } catch { /* defensive read */ }
  return null;
}
