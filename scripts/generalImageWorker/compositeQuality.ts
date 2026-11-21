import { formatGeneralImageCollateralFact, type GeneralImageCollateralPlace } from '@/lib/automation/generalImage/collateralFacts';
import { GENERAL_IMAGE_REPAIR_PERSON_MARGIN_PX } from '@/lib/automation/generalImage/findingScopedFootprint';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import type { GeneralImageInspectionRect, GeneralImagePixels } from '@/lib/automation/generalImage/types';
import { linearToSrgbChannel, srgbToLinearChannel } from '@/lib/color/color';
import { squaredDistanceTransform } from './targetBoxes';

interface CompositeFrame {
  readonly width: number;
  readonly height: number;
  readonly source: Uint8Array;
  readonly candidate: Uint8Array;
}

export interface CompositeQualityFinding extends GeneralImageCollateralPlace {
  readonly kind: 'base-seam' | 'panel-blotch' | 'person-halo';
  readonly strength: number;
}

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
  readonly abruptDrop: number;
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
    const pi = floor * width + x;
    if (luma(source, pi) <= cabinet + 32 || people.some(person => person[pi] || person[pi + 6 * width])) continue;
    let attenuation = 0, abruptDrop = 0;
    for (let i = 1; i <= 4; i++) attenuation -= delta(frame, pi + i * width) / 4;
    for (let i = 2; i <= 19 && floor + i + 1 < height; i++) {
      const p = pi + i * width;
      if (people.some(person => person[p] || person[p + width]) || Math.abs(luma(source, p + width) - luma(source, p)) > 13) break;
      abruptDrop = Math.max(abruptDrop, Math.abs(delta(frame, p + width) - delta(frame, p)));
    }
    samples.push({ x, y: floor, attenuation, abruptDrop });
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
  const missingShadow = expectAddedContactShadow && reference < 5;
  // Work in short spans so a single grout line or pixel does not set the base verdict.
  let found: CompositeQualityFinding | null = null;
  for (let i = 0; i + 5 < samples.length; i++) {
    const group = samples.slice(i, i + 6);
    const left = group[0]!, right = group[5]!;
    if (right.x - left.x > 14 || Math.abs(right.y - left.y) > 19) continue;
    const near = group.reduce((sum, sample) => sum + sample.attenuation, 0) / group.length;
    const sharp = group.reduce((sum, sample) => sum + sample.abruptDrop, 0) / group.length;
    const gap = reference >= 14 && near < reference * 0.46 ? reference - near : 0;
    const missing = missingShadow && near < 5 ? 5 - Math.max(0, near) : 0;
    const uneven = Math.max(gap, sharp >= 9 ? sharp : 0);
    const strength = Math.max(missing, uneven);
    if (strength <= (found?.strength ?? 0)) continue;
    found = {
      kind: 'base-seam', strength,
      reason: missing > uneven ? 'no visible added contact shadow on the floor below the subject' : 'uneven shadow along the subject’s base',
      box: cropBounds(frame.width, frame.height, left.x - 8, Math.min(left.y, right.y) - 7, right.x + 8, Math.max(left.y, right.y) + 23),
    };
  }
  return found;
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

/** Local evidence for the visual critic. The source supplies the material and edge reference for every comparison. */
export function inspectCompositeQuality(frame: CompositeFrame, subject: Uint8Array | null, personMasks: readonly Uint8Array[], options: CompositeInspectionOptions = {}): CompositeQualityFinding[] {
  const { width, height, source, candidate } = frame;
  const count = width * height;
  if (source.length !== count * 4 || candidate.length !== source.length) return [];
  const people = personMasks.filter(mask => mask.length === count);
  const findings: CompositeQualityFinding[] = [];
  const bounds = subject ? maskBounds(subject, width, height) : null;
  if (subject && bounds) {
    const seam = seamFinding(frame, subject, bounds, people, options.expectAddedContactShadow === true);
    const panel = panelFinding(frame, subject, bounds, people);
    if (seam) findings.push(seam);
    if (panel) findings.push(panel);
  }
  const halo = people.map(mask => personHaloFinding(frame, mask)).filter(finding => finding !== null).sort((a, b) => b.strength - a.strength)[0];
  if (halo) findings.push(halo);
  return findings;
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
