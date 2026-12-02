import { formatGeneralImageCollateralFact, type GeneralImageCollateralPlace } from '@/lib/automation/generalImage/collateralFacts';
import { GENERAL_IMAGE_REPAIR_PERSON_MARGIN_PX } from '@/lib/automation/generalImage/findingScopedFootprint';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import type { GeneralImageInspectionRect, GeneralImagePixels } from '@/lib/automation/generalImage/types';
import { linearToSrgbChannel, srgbToLinearChannel } from '@/lib/color/color';
import { deltaE2000Srgb8, encodeLinear, SRGB8_TO_LINEAR } from '@/lib/marketplace/color';
import { squaredDistanceTransform } from './targetBoxes';

interface CompositeFrame {
  readonly width: number;
  readonly height: number;
  readonly source: Uint8Array;
  readonly candidate: Uint8Array;
}

export interface CompositeQualityFinding extends GeneralImageCollateralPlace {
  readonly kind: 'base-seam' | 'panel-blotch' | 'person-halo' | 'shadow-edge' | 'color-cast';
  readonly strength: number;
}

export interface CompositeInspectionMetrics {
  readonly kDarkSharpness: number;
  readonly shadowColorCastDeltaE00: number;
  readonly reached: number;
  readonly triggered: number;
}

export const COMPOSITE_HARD_SHADOW_SHARPNESS_THRESHOLD = 8.0;
export const COMPOSITE_COLOR_CAST_DELTA_E00_THRESHOLD = 4.5;

interface CompositeInspectionOptions {
  readonly expectAddedContactShadow?: boolean;
}

/** A lighting match can legitimately keep an existing shadow. Measure an added shadow only when requested. */
export function requestsAddedContactShadow(goal: string, directions: readonly string[]): boolean {
  const phrases = [goal, ...directions].flatMap(text => text.split(/[.!?;\n]/u));
  for (let index = phrases.length - 1; index >= 0; index--) {
    const text = phrases[index]!;
    if (!/\b(?:floor )?contact shadows?\b/iu.test(text)) continue;
    if (/\b(?:do not|don['’]t|never|without|avoid|no)\b[^,.]{0,48}\b(?:floor )?contact shadows?\b/iu.test(text)) return false;
    if (/\b(?:add|create|put in)\s+(?:(?:a|some)\s+)?(?:\w+\s+){0,2}(?:floor )?contact shadows?\b/iu.test(text)) return true;
  }
  return false;
}

function maskBounds(mask: Uint8Array, width: number, height: number, pad = 0): GeneralImageInspectionRect | null {
  if (mask.length !== width * height) return null;
  let left = width, right = -1, top = height, bottom = -1;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    if (!mask[y * width + x]) continue;
    left = Math.min(left, x); right = Math.max(right, x);
    top = Math.min(top, y); bottom = y;
  }
  return right >= left ? cropBounds(width, height, left - pad, top - pad, right + pad, bottom + pad) : null;
}

function cropBounds(width: number, height: number, left: number, top: number, right: number, bottom: number): GeneralImageInspectionRect {
  const x = Math.max(0, left), y = Math.max(0, top);
  return { x, y, width: Math.min(width, right + 1) - x, height: Math.min(height, bottom + 1) - y };
}

function luma(bytes: Uint8Array, position: number): number {
  const i = position * 4;
  return 0.2126 * bytes[i]! + 0.7152 * bytes[i + 1]! + 0.0722 * bytes[i + 2]!;
}

function delta(frame: CompositeFrame, position: number): number {
  return luma(frame.candidate, position) - luma(frame.source, position);
}

interface FloorSample {
  readonly x: number;
  readonly y: number;
  readonly attenuation: number;
  readonly peakAttenuation: number;
  readonly clipped: boolean;
  readonly localRange: number;
  readonly relativePeak: number;
}

/** Follow the source transition below the mask, allowing a few pixels of mask error at the plinth. */
function floorSamples(frame: CompositeFrame, mask: Uint8Array, box: GeneralImageInspectionRect, people: readonly Uint8Array[]): FloorSample[] {
  const { width, height, source } = frame;
  const samples: FloorSample[] = [];
  for (let x = box.x; x < box.x + box.width; x += 2) {
    let y = box.y + box.height - 1;
    while (y >= box.y && !mask[y * width + x]) y--;
    if (y < box.y + 3 || y + 7 >= height) continue;
    const cabinet = luma(source, (y - 3) * width + x);
    let floor = y;
    while (floor < Math.min(height - 7, y + 18)) {
      const start = floor * width + x;
      if (luma(source, start) > cabinet + 32 && luma(source, start + width) > cabinet + 32) break;
      floor++;
    }
    if (luma(source, floor * width + x) <= cabinet + 32) {
      // A smooth low-contrast floor can share the subject's tone. Confirm a
      // sustained transition immediately outside the mask before using it.
      floor = y + 1;
      const near = luma(source, floor * width + x);
      const next = luma(source, (floor + 1) * width + x);
      const sweep = luma(source, (floor + 4) * width + x);
      const transition = Math.min(Math.abs(near - cabinet), Math.abs(next - cabinet));
      if (transition < Math.max(3, 2 * Math.abs(sweep - next)) || (near - cabinet) * (next - cabinet) <= 0) continue;
    }
    const pi = floor * width + x;
    if (people.some(person => person[pi] || person[pi + 6 * width])) continue;
    let attenuation = 0;
    let peakAttenuation = 0;
    for (let i = 1; i <= 4; i++) {
      const pos = pi + i * width;
      if (!mask[pos] && source[pos * 4 + 3] && !people.some(person => person[pos])) attenuation -= delta(frame, pos) / 4;
    }
    // Check 0..6 px below the floor start (strictly outside subject mask) so tight 1 px creases
    // on clipped sweeps and slightly offset cast shadows are both observed.
    for (let i = 0; i <= 6 && floor + i < height; i++) {
      const pos = pi + i * width;
      if (mask[pos] || !source[pos * 4 + 3] || people.some(person => person[pos])) continue;
      const drop = -delta(frame, pos);
      if (drop > peakAttenuation) peakAttenuation = drop;
    }
    // Probe 4-6 px onto the open floor (past any 1-3 px antialiased plinth fringe) for high-key white sweeps.
    let clippedCount = 0;
    for (let i = 4; i <= 6 && floor + i < height; i++) {
      const off = (pi + i * width) * 4;
      if (Math.min(source[off]!, source[off + 1]!, source[off + 2]!) >= 250) clippedCount++;
    }
    let localRange = Infinity;
    let relativePeak = 0;
    if (floor + 14 < height) {
      let low = 255, high = 0, baselineDrop = 0, count = 0;
      for (let i = 8; i <= 14; i++) {
        const pos = pi + i * width;
        if (mask[pos] || !source[pos * 4 + 3] || people.some(person => person[pos])) continue;
        const value = luma(source, pos);
        low = Math.min(low, value);
        high = Math.max(high, value);
        baselineDrop -= delta(frame, pos);
        count++;
      }
      if (count >= 5) {
        localRange = high - low;
        relativePeak = peakAttenuation - Math.max(0, baselineDrop / count);
      }
    }
    samples.push({ x, y: floor, attenuation, peakAttenuation, clipped: clippedCount >= 2, localRange, relativePeak });
  }
  return samples;
}

/** A union that covers the floor can hide all seam evidence even when the subject mask is available. */
export function compositeContactSubject(
  sourcePixels: GeneralImagePixels,
  candidates: readonly Readonly<{ id: string; mask: Uint8Array }>[],
  people: readonly Uint8Array[],
): string | null {
  const source = decodeGeneralImagePixels(sourcePixels);
  if (!source) return null;
  const { width, height } = sourcePixels;
  const frame = { width, height, source, candidate: source };
  let best: string | null = null;
  let bestSamples = 11;
  for (const { id, mask } of candidates) {
    const bounds = maskBounds(mask, width, height);
    if (!bounds) continue;
    const samples = floorSamples(frame, mask, bounds, people).length;
    if (samples <= bestSamples) continue;
    bestSamples = samples;
    best = id;
  }
  return best;
}

function seamFinding(frame: CompositeFrame, mask: Uint8Array, box: GeneralImageInspectionRect, people: readonly Uint8Array[], expectAddedContactShadow: boolean): CompositeQualityFinding | null {
  const samples = floorSamples(frame, mask, box, people);
  if (samples.length < 12) return null;
  const sorted = samples.map(sample => sample.attenuation).sort((a, b) => a - b);
  const reference = sorted[Math.floor(sorted.length * 0.65)]!;
  const p85 = sorted[Math.floor(sorted.length * 0.85)]!;
  const p95 = sorted[Math.floor(sorted.length * 0.95)]!;
  const clippedFraction = samples.filter(sample => sample.clipped).length / samples.length;
  const peakDarkCount = samples.filter(sample => sample.peakAttenuation >= 0.75).length;
  let weakRun = 0, longestWeakRun = 0, peakRun = 0, longestPeakRun = 0;
  for (let i = 0; i < samples.length; i++) {
    const sample = samples[i]!, previous = samples[i - 1];
    // On a smooth unclipped sweep, a small but spatially coherent dip can
    // carry the same physical evidence as a deeper shadow on a textured floor.
    const floor = Math.max(0.5, 0.2 * sample.localRange);
    if (previous && (sample.x - previous.x !== 2 || Math.abs(sample.y - previous.y) > 2)) {
      weakRun = 0;
      peakRun = 0;
    }
    weakRun = !sample.clipped && sample.relativePeak >= floor ? weakRun + 1 : 0;
    longestWeakRun = Math.max(longestWeakRun, weakRun);
    peakRun = sample.peakAttenuation >= 0.75 ? peakRun + 1 : 0;
    longestPeakRun = Math.max(longestPeakRun, peakRun);
  }
  // On bright high-key sweeps (>= 250), a tight 1-2 px photographed contact crease dips softly below the sweep
  // without filling all 4 rows, whereas unshadowed pastes leave 0 darkened floor columns.
  const hasVisibleShadow = clippedFraction >= 0.55
    ? peakDarkCount >= 3 || p95 >= 0.5
    : p85 >= 1.5 || reference >= 1.0 || (longestPeakRun >= 3 && peakDarkCount >= Math.max(6, Math.ceil(samples.length * 0.15)))
      || longestWeakRun >= 6;
  const missingShadow = expectAddedContactShadow && !hasVisibleShadow;
  // Work in short spans so a single grout line or pixel does not set the base verdict.
  let found: CompositeQualityFinding | null = null;
  for (let i = 0; i + 5 < samples.length; i++) {
    const group = samples.slice(i, i + 6);
    const left = group[0]!, right = group[5]!;
    if (right.x - left.x > 14 || Math.abs(right.y - left.y) > 19) continue;
    const near = group.reduce((sum, sample) => sum + sample.attenuation, 0) / group.length;
    // Require shadowed shoulders on both sides so a natural side-lit directional shadow tapering off
    // one end of the base is not mistaken for an interior missing-shadow gap.
    let leftShoulder = 0, rightShoulder = 0;
    for (let k = Math.max(0, i - 16); k < i; k++) leftShoulder = Math.max(leftShoulder, samples[k]!.attenuation);
    for (let k = i + 6; k < Math.min(samples.length, i + 22); k++) rightShoulder = Math.max(rightShoulder, samples[k]!.attenuation);
    const twoSided = leftShoulder >= 14 && rightShoulder >= 14;
    const gap = twoSided && reference >= 14 && near < reference * 0.46 ? reference - near : 0;
    const missing = missingShadow && near < 5 ? 5 - Math.max(0, near) : 0;
    const strength = Math.max(missing, gap);
    if (strength <= (found?.strength ?? 0)) continue;
    found = {
      kind: 'base-seam', strength,
      reason: missing > gap ? 'no visible added contact shadow on the floor below the subject' : 'uneven shadow along the subject’s base',
      box: cropBounds(frame.width, frame.height, left.x - 8, Math.min(left.y, right.y) - 7, right.x + 8, Math.max(left.y, right.y) + 23),
    };
  }
  return found;
}

const GAUSS_1_KERNEL = [0.00443185, 0.05399097, 0.24197072, 0.39894228, 0.24197072, 0.05399097, 0.00443185] as const;

function gaussianLightnessCrop(
  bytes: Uint8Array,
  width: number,
  height: number,
  rect: GeneralImageInspectionRect,
  subjectOverlay?: { readonly mask: Uint8Array; readonly bytes: Uint8Array },
): Float32Array {
  const { x: rx, y: ry, width: rw, height: rh } = rect;
  const tmpR = new Float32Array(rw * rh);
  const tmpG = new Float32Array(rw * rh);
  const tmpB = new Float32Array(rw * rh);
  for (let y = 0; y < rh; y++) {
    const row = (ry + y) * width;
    for (let x = 0; x < rw; x++) {
      let r = 0, g = 0, b = 0;
      for (let k = -3; k <= 3; k++) {
        const sx = Math.max(0, Math.min(width - 1, rx + x + k));
        const gi = row + sx;
        const src = subjectOverlay && subjectOverlay.mask[gi] ? subjectOverlay.bytes : bytes;
        const off = gi * 4;
        const w = GAUSS_1_KERNEL[k + 3]!;
        r += src[off]! * w;
        g += src[off + 1]! * w;
        b += src[off + 2]! * w;
      }
      const idx = y * rw + x;
      tmpR[idx] = r;
      tmpG[idx] = g;
      tmpB[idx] = b;
    }
  }
  const lightness = new Float32Array(rw * rh);
  for (let y = 0; y < rh; y++) {
    for (let x = 0; x < rw; x++) {
      let r = 0, g = 0, b = 0;
      for (let k = -3; k <= 3; k++) {
        const sy = Math.max(0, Math.min(rh - 1, y + k));
        const idx = sy * rw + x;
        const w = GAUSS_1_KERNEL[k + 3]!;
        r += tmpR[idx]! * w;
        g += tmpG[idx]! * w;
        b += tmpB[idx]! * w;
      }
      const linY = 0.2126 * srgbToLinearChannel(r / 255)
        + 0.7152 * srgbToLinearChannel(g / 255)
        + 0.0722 * srgbToLinearChannel(b / 255);
      lightness[y * rw + x] = 116 * Math.cbrt(Math.max(0, linY));
    }
  }
  return lightness;
}

function verticalSobelAt(grid: Float32Array, rw: number, rh: number, x: number, y: number): number {
  const xm = Math.max(0, x - 1), xp = Math.min(rw - 1, x + 1);
  const ym = Math.max(0, y - 1), yp = Math.min(rh - 1, y + 1);
  const top = grid[ym * rw + xm]! + 2 * grid[ym * rw + x]! + grid[ym * rw + xp]!;
  const bot = grid[yp * rw + xm]! + 2 * grid[yp * rw + x]! + grid[yp * rw + xp]!;
  return bot - top;
}

function nearMask(mask: Uint8Array, width: number, height: number, x: number, y: number, radius: number): boolean {
  const x0 = Math.max(0, x - radius), x1 = Math.min(width - 1, x + radius);
  const y0 = Math.max(0, y - radius), y1 = Math.min(height - 1, y + radius);
  for (let py = y0; py <= y1; py++) {
    const row = py * width;
    for (let px = x0; px <= x1; px++) {
      if (mask[row + px]) return true;
    }
  }
  return false;
}

/** Measures k_dark_sharpness (mean added vertical Sobel |dL*| where L* fell > 10) on the shadow zone below the subject. */
export function measureDarkShadowSharpness(
  frame: CompositeFrame,
  mask: Uint8Array,
  box: GeneralImageInspectionRect,
  people: readonly Uint8Array[],
): { sharpness: number; box: GeneralImageInspectionRect } {
  const { width, height, source, candidate } = frame;
  const padX = 16;
  const padDown = Math.min(80, Math.max(28, Math.round(box.height * 0.45)));
  const roi = cropBounds(width, height, box.x - padX, box.y + Math.floor(box.height * 0.45), box.x + box.width - 1 + padX, box.y + box.height - 1 + padDown);
  if (roi.width < 5 || roi.height < 5) return { sharpness: 0, box: roi };
  // Share candidate subject pixels across both crops so subject harmonization never leaks
  // into the floor's Sobel gradient while matching _shd_ring_sharpness on the shadow itself.
  const ls = gaussianLightnessCrop(source, width, height, roi, { mask, bytes: candidate });
  const lc = gaussianLightnessCrop(candidate, width, height, roi);
  let gainSum = 0, darkCount = 0;
  let minX = roi.width, maxX = -1, minY = roi.height, maxY = -1;
  for (let y = 0; y < roi.height; y++) {
    const gy = roi.y + y;
    for (let x = 0; x < roi.width; x++) {
      const gx = roi.x + x;
      const gi = gy * width + gx;
      if (mask[gi] || people.some(person => person[gi])) continue;
      // Ignore single-pixel subject-edge fringe where the floor was not darkened on the candidate.
      const idx = y * roi.width + x;
      if (ls[idx]! - lc[idx]! <= 10) continue;
      const gain = Math.abs(verticalSobelAt(lc, roi.width, roi.height, x, y))
        - Math.abs(verticalSobelAt(ls, roi.width, roi.height, x, y));
      gainSum += gain;
      darkCount++;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  if (darkCount <= 30) return { sharpness: 0, box: roi };
  const hitBox = cropBounds(width, height, roi.x + minX - 4, roi.y + minY - 4, roi.x + maxX + 4, roi.y + maxY + 4);
  return { sharpness: Math.round((gainSum / darkCount) * 100) / 100, box: hitBox };
}

/** Measures median CIEDE2000 chromatic cast on shadowed floor pixels relative to luminance-matched source. */
export function measureShadowColorCastDeltaE00(
  frame: CompositeFrame,
  mask: Uint8Array,
  box: GeneralImageInspectionRect,
  people: readonly Uint8Array[],
): { deltaE00: number; box: GeneralImageInspectionRect } {
  const { width, height, source, candidate } = frame;
  const padX = 16;
  const padDown = Math.min(88, Math.max(32, Math.round(box.height * 0.5)));
  const roi = cropBounds(width, height, box.x - padX, box.y + Math.floor(box.height * 0.45), box.x + box.width - 1 + padX, box.y + box.height - 1 + padDown);
  const diffs: number[] = [];
  let minX = roi.width, maxX = -1, minY = roi.height, maxY = -1;
  for (let y = 0; y < roi.height; y++) {
    const gy = roi.y + y;
    for (let x = 0; x < roi.width; x++) {
      const gx = roi.x + x;
      const gi = gy * width + gx;
      if (nearMask(mask, width, height, gx, gy, 3) || people.some(person => person[gi])) continue;
      const p = gi * 4;
      if (source[p + 3] === 0 || candidate[p + 3] === 0) continue;
      const sr8 = source[p]!, sg8 = source[p + 1]!, sb8 = source[p + 2]!;
      const cr8 = candidate[p]!, cg8 = candidate[p + 1]!, cb8 = candidate[p + 2]!;
      if (Math.max(Math.abs(cr8 - sr8), Math.abs(cg8 - sg8), Math.abs(cb8 - sb8)) < 2) continue;
      const sr = SRGB8_TO_LINEAR[sr8]!, sg = SRGB8_TO_LINEAR[sg8]!, sb = SRGB8_TO_LINEAR[sb8]!;
      const cr = SRGB8_TO_LINEAR[cr8]!, cg = SRGB8_TO_LINEAR[cg8]!, cb = SRGB8_TO_LINEAR[cb8]!;
      const sy = 0.2126 * sr + 0.7152 * sg + 0.0722 * sb;
      const cy = 0.2126 * cr + 0.7152 * cg + 0.0722 * cb;
      if (sy <= 0.01) continue;
      const scale = cy / sy;
      const nr = encodeLinear(sr * scale), ng = encodeLinear(sg * scale), nb = encodeLinear(sb * scale);
      diffs.push(deltaE2000Srgb8(nr, ng, nb, cr8, cg8, cb8));
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  if (diffs.length < 32) return { deltaE00: 0, box: roi };
  diffs.sort((a, b) => a - b);
  // Use the 85th percentile so a strong colour cast inside the contact band is not diluted by a faint far tail,
  // while natural room shadows (p95 <= 2.8 ΔE00 on photographed truth) remain well below 4.5 ΔE00.
  const castLevel = diffs[Math.floor(diffs.length * 0.85)]!;
  const hitBox = cropBounds(width, height, roi.x + minX - 4, roi.y + minY - 4, roi.x + maxX + 4, roi.y + maxY + 4);
  return { deltaE00: Math.round(castLevel * 100) / 100, box: hitBox };
}

function localTone(frame: CompositeFrame, x: number, y: number): { original: number; contrast: number; change: number } {
  let lo = 255, hi = 0, total = 0, change = 0;
  for (let dy = -2; dy <= 2; dy += 2) for (let dx = -2; dx <= 2; dx += 2) {
    const p = (y + dy) * frame.width + x + dx;
    const v = luma(frame.source, p);
    lo = Math.min(lo, v); hi = Math.max(hi, v);
    total += v;
    change += luma(frame.candidate, p) - v;
  }
  return { original: total / 9, contrast: hi - lo, change: change / 9 };
}

function samePanelTone(sample: ReturnType<typeof localTone>, value: number): boolean {
  return sample.contrast <= 10 && Math.abs(sample.original - value) <= 8;
}

function edgePatchDeficit(frame: CompositeFrame, mask: Uint8Array, x: number, y: number, direction: number, step: number): number {
  // At a side edge, both references must be toward the interior of the panel.
  // Two distances let a smooth lighting ramp continue to the edge without triggering.
  const nearX = x + direction * 3 * step, farX = x + direction * 6 * step;
  if (farX < 2 || farX >= frame.width - 2 || y - step < 2 || y + step >= frame.height - 2) return 0;
  const deficits: number[] = [];
  for (const row of [y - step, y, y + step]) {
    if (!mask[row * frame.width + farX]) continue;
    const center = localTone(frame, x, row), near = localTone(frame, nearX, row), far = localTone(frame, farX, row);
    if (center.contrast > 10 || !samePanelTone(near, center.original) || !samePanelTone(far, center.original)) continue;
    deficits.push(2 * near.change - far.change - center.change);
  }
  if (deficits.length < 2) return 0;
  deficits.sort((a, b) => b - a);
  return deficits[1]!;
}

function panelFinding(frame: CompositeFrame, mask: Uint8Array, box: GeneralImageInspectionRect, people: readonly Uint8Array[]): CompositeQualityFinding | null {
  const { width, height } = frame;
  const step = Math.max(4, Math.round(Math.max(width, height) / 350));
  const reach = 5 * step;
  const base = new Int32Array(width).fill(-1);
  for (let x = box.x; x < box.x + box.width; x++) {
    for (let y = box.y + box.height - 1; y >= box.y; y--) {
      if (mask[y * width + x]) { base[x] = y; break; }
    }
  }
  let found: CompositeQualityFinding | null = null;
  for (let y = box.y + 2; y < Math.min(height - 2, box.y + box.height); y += step) {
    let left = box.x, right = box.x + box.width - 1;
    while (left <= right && !mask[y * width + left]) left++;
    while (right > left && !mask[y * width + right]) right--;
    if (right - left < 4 * step) continue;
    for (let x = Math.max(2, left - 3 * step); x < Math.min(width - 2, right + 3 * step); x += step) {
      if (people.some(person => person[y * width + x])) continue;
      const referenceX = Math.max(left, Math.min(right, x));
      if (y + 2 * step >= base[referenceX]!) continue;
      const center = localTone(frame, x, y);
      if (center.contrast > 10) continue;
      // Find smooth source patches of the same tone on opposite sides of the sample.
      // Subtracting the original tone and averaging both neighbors cancels a gentle lighting gradient.
      let pairs = 0, difference = 0;
      for (const [dx, dy] of [[reach, 0], [0, reach], [reach, reach], [reach, -reach]] as const) {
        if (x - dx < 2 || x + dx >= width - 2 || y - Math.abs(dy) < 2 || y + Math.abs(dy) >= height - 2) continue;
        const before = localTone(frame, x - dx, y - dy);
        const after = localTone(frame, x + dx, y + dy);
        if (!samePanelTone(before, center.original) || !samePanelTone(after, center.original)) continue;
        const diff = Math.min(before.change - center.change, after.change - center.change);
        if (diff < 8) continue;
        pairs++; difference += diff;
      }
      const edge = x < left + 3 * step ? edgePatchDeficit(frame, mask, x, y, 1, step)
        : x > right - 3 * step ? edgePatchDeficit(frame, mask, x, y, -1, step) : 0;
      const strength = Math.max(pairs ? difference / pairs : 0, edge);
      if (strength <= (found?.strength ?? 8)) continue;
      found = {
        kind: 'panel-blotch', strength,
        reason: 'a darker patch against nearby areas of the same smooth panel',
        box: cropBounds(width, height, x - reach - 2, y - reach - 2, x + reach + 2, y + reach + 2),
      };
    }
  }
  return found;
}

function personHaloFinding(frame: CompositeFrame, mask: Uint8Array): CompositeQualityFinding | null {
  const { width, height, source, candidate } = frame;
  const bounds = maskBounds(mask, width, height);
  if (!bounds) return null;
  let found: CompositeQualityFinding | null = null;
  for (const [vertical, direction] of [[true, 1], [true, -1], [false, 1], [false, -1]] as const) {
    const varyingStart = vertical ? bounds.x : bounds.y;
    const varyingEnd = varyingStart + (vertical ? bounds.width : bounds.height);
    const fixedStart = vertical ? bounds.y : bounds.x;
    const fixedEnd = fixedStart + (vertical ? bounds.height : bounds.width);
    const frameEdge = vertical ? height : width;
    const axisOffset = vertical ? width : 1;
    const across = vertical ? 1 : width;
    const measurements: { fixed: number; line: number; strength: number }[] = [];
    for (let line = varyingStart; line < varyingEnd; line++) {
      let fixed = direction === 1 ? fixedEnd - 1 : fixedStart;
      while (fixed >= fixedStart && fixed < fixedEnd && !mask[fixed * axisOffset + line * across]) fixed -= direction;
      if (fixed < fixedStart || fixed >= fixedEnd) continue;
      let strength = 0, halo = fixed;
      for (let d = 2; d <= 11; d++) {
        const a = fixed + direction * d;
        const b = a + direction * 2;
        if (a < 0 || a >= frameEdge || b < 0 || b >= frameEdge) continue;
        const near = a * axisOffset + line * across, far = b * axisOffset + line * across;
        const sourceGap = luma(source, near) - luma(source, far);
        const gap = luma(candidate, near) - luma(candidate, far);
        const excess = gap - sourceGap;
        if (Math.abs(sourceGap) <= 15 && gap >= 14 && excess >= 13 && excess > strength) {
          strength = excess; halo = a;
        }
      }
      if (strength) measurements.push({ fixed: halo, line, strength });
    }
    for (let i = 2; i < measurements.length; i++) {
      const a = measurements[i - 2]!, b = measurements[i - 1]!, c = measurements[i]!;
      if (c.line - a.line > 5 || Math.abs(c.fixed - a.fixed) > 9) continue;
      const strength = (a.strength + b.strength + c.strength) / 3;
      if (strength <= (found?.strength ?? 0)) continue;
      const lo = Math.min(a.fixed, b.fixed, c.fixed), hi = Math.max(a.fixed, b.fixed, c.fixed);
      const box = vertical ? cropBounds(width, height, a.line - 8, lo - 8, c.line + 8, hi + 8)
        : cropBounds(width, height, lo - 8, a.line - 8, hi + 8, c.line + 8);
      found = { kind: 'person-halo', strength, box, reason: 'a pale rim along a person where the surroundings change abruptly' };
    }
  }
  return found;
}

/** Local evidence for the visual critic with explicit detector execution counters. */
export function inspectCompositeQualityWithMetrics(
  frame: CompositeFrame,
  subject: Uint8Array | null,
  personMasks: readonly Uint8Array[],
  options: CompositeInspectionOptions = {},
): { findings: CompositeQualityFinding[]; metrics: CompositeInspectionMetrics } {
  const { width, height, source, candidate } = frame;
  const count = width * height;
  if (source.length !== count * 4 || candidate.length !== source.length) {
    return { findings: [], metrics: { kDarkSharpness: 0, shadowColorCastDeltaE00: 0, reached: 0, triggered: 0 } };
  }
  const people = personMasks.filter(mask => mask.length === count);
  const findings: CompositeQualityFinding[] = [];
  const bounds = subject ? maskBounds(subject, width, height) : null;
  let kDarkSharpness = 0;
  let shadowColorCastDeltaE00 = 0;
  let reached = 0;
  if (subject && bounds) {
    reached++;
    const seam = seamFinding(frame, subject, bounds, people, options.expectAddedContactShadow === true);
    const panel = panelFinding(frame, subject, bounds, people);
    const edge = measureDarkShadowSharpness(frame, subject, bounds, people);
    kDarkSharpness = edge.sharpness;
    const cast = measureShadowColorCastDeltaE00(frame, subject, bounds, people);
    shadowColorCastDeltaE00 = cast.deltaE00;
    if (seam) findings.push(seam);
    if (kDarkSharpness >= COMPOSITE_HARD_SHADOW_SHARPNESS_THRESHOLD) {
      findings.push({
        kind: 'shadow-edge',
        strength: kDarkSharpness,
        reason: 'hard dark shadow edge along the subject’s base',
        box: edge.box,
      });
    }
    if (shadowColorCastDeltaE00 > COMPOSITE_COLOR_CAST_DELTA_E00_THRESHOLD) {
      findings.push({
        kind: 'color-cast',
        strength: shadowColorCastDeltaE00,
        reason: 'unnatural colour cast in the shadow below the subject',
        box: cast.box,
      });
    }
    if (panel) findings.push(panel);
  }
  const halo = people.map(mask => personHaloFinding(frame, mask)).filter(finding => finding !== null).sort((a, b) => b.strength - a.strength)[0];
  if (halo) findings.push(halo);
  return {
    findings,
    metrics: { kDarkSharpness, shadowColorCastDeltaE00, reached, triggered: findings.length },
  };
}

/** Local evidence for the visual critic. The source supplies the material and edge reference for every comparison. */
export function inspectCompositeQuality(frame: CompositeFrame, subject: Uint8Array | null, personMasks: readonly Uint8Array[], options: CompositeInspectionOptions = {}): CompositeQualityFinding[] {
  return inspectCompositeQualityWithMetrics(frame, subject, personMasks, options).findings;
}

export function compositeQualitySummary(summary: string, sourcePixels: GeneralImagePixels, candidatePixels: GeneralImagePixels, subject: Uint8Array | null, people: readonly Uint8Array[], options?: CompositeInspectionOptions): string {
  if ((!subject && people.length === 0) || sourcePixels.width !== candidatePixels.width || sourcePixels.height !== candidatePixels.height) return summary;
  const source = decodeGeneralImagePixels(sourcePixels), candidate = decodeGeneralImagePixels(candidatePixels);
  if (!source || !candidate) return summary;
  const { width, height } = sourcePixels;
  const findings = inspectCompositeQuality({ width, height, source, candidate }, subject, people, options);
  if (findings.length === 0) return summary;
  const evidence = formatGeneralImageCollateralFact('composite', findings);
  return `${summary.slice(0, 3999 - evidence.length)} ${evidence}`;
}

const LINEAR = Float64Array.from({ length: 256 }, (_, byte) => srgbToLinearChannel(byte / 255));

/** Fade the paid repair into its parent outside the protected silhouette, inside the existing edit mask. */
export function blendCompositeRepairNearPeople(parent: GeneralImagePixels, repaired: GeneralImagePixels, permission: GeneralImagePixels, people: readonly Uint8Array[]): GeneralImagePixels {
  const { width, height } = parent;
  if (people.length === 0 || repaired.width !== width || repaired.height !== height || permission.width !== width || permission.height !== height) return repaired;
  const input = decodeGeneralImagePixels(parent), candidate = decodeGeneralImagePixels(repaired), mask = decodeGeneralImagePixels(permission);
  if (!input || !candidate || !mask) return repaired;
  const margin = GENERAL_IMAGE_REPAIR_PERSON_MARGIN_PX;
  const fade = 16;
  let changed = false;
  for (const person of people) {
    const box = maskBounds(person, width, height, margin + fade);
    if (!box) continue;
    const sites = new Uint8Array(box.width * box.height);
    for (let y = 0; y < box.height; y++) {
      const start = (box.y + y) * width + box.x;
      sites.set(person.subarray(start, start + box.width), y * box.width);
    }
    const distances = squaredDistanceTransform(sites, box.width, box.height);
    for (let y = 0; y < box.height; y++) for (let x = 0; x < box.width; x++) {
      const at = ((box.y + y) * width + box.x + x) * 4;
      if (!mask[at + 3] || !input[at + 3] || !candidate[at + 3]) continue;
      const distance = distances[y * box.width + x]!;
      if (distance === 0 || distance >= (margin + fade) ** 2) continue;
      const t = Math.max(0, (Math.sqrt(distance) - margin) / fade);
      const weight = t * t * (3 - 2 * t);
      for (let c = 0; c < 3; c++) {
        const a = input[at + c]!, b = candidate[at + c]!;
        if (a === b) continue;
        const value = Math.round(255 * linearToSrgbChannel(LINEAR[a]! + (LINEAR[b]! - LINEAR[a]!) * weight));
        if (value === b) continue;
        candidate[at + c] = value;
        changed = true;
      }
    }
  }
  return changed ? encodeGeneralImagePixels(width, height, candidate) ?? repaired : repaired;
}
