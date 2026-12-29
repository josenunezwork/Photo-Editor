import { decodeGeneralImagePixels, encodeGeneralImagePixels } from './pixels';
import type { GeneralImageInspectionRect, GeneralImagePixels } from './types';

/**
 * A finding-scoped REPAIR footprint narrows a reviewed parent's editable support to the critic's
 * open finding boxes, while letting a thin band just outside the subject edge become editable:
 *
 *   support = dilate(base, outwardPx) ∩ union(cited boxes padded by boxPadPx, clipped to the frame) ∩ permission
 *   alpha   = permission alpha (255 without a task mask) where support is set, else 0; RGB is 0.
 *
 * `base ∪ ring(base, out, in)` equals `dilate(base, out)`, so the inward ring radius never changes
 * the support. The dilation uses a square (Chebyshev) kernel like the task region registry's morph.
 * The mask can never exceed permission alpha, because the registry and the runner refuse that byte.
 *
 * Outward radius policy (the ring stays thin): start at `outwardPx`; a box whose reach (the share of
 * the box dilated by `reachDilatePx` inside the mask) is below `minReach` may grow the radius up to
 * `maxOutwardPx`, only as far as it needs. Boxes still below `minReach` at `maxOutwardPx` are
 * unreachable. The chosen radius is the largest one a reachable box needed.
 * The offline replay script mirrors these constants and this formula.
 */
export const GENERAL_IMAGE_FINDING_SCOPE_LIMITS = /*#__PURE__*/ Object.freeze({ maxBoxes: 12, boxPadPx: 12, reachDilatePx: 6, minReach: 0.5, outwardPx: 6, maxOutwardPx: 20 });
/** The wire bound for a payload radius; the policy itself never goes below `outwardPx`. */
export const GENERAL_IMAGE_FINDING_SCOPE_MIN_OUTWARD_PX = 4;
/** Default safety margin (px) dilated around detected people before subtracting them from expanded or derived repair areas. */
export const GENERAL_IMAGE_REPAIR_PERSON_MARGIN_PX = 4;
const PERSON_CLASS_OVERLAP_THRESHOLD = 0.8;

const LIMITS = GENERAL_IMAGE_FINDING_SCOPE_LIMITS;
const int = (value: number) => Number.isSafeInteger(value);

export function validGeneralImageFindingBoxes(boxes: readonly GeneralImageInspectionRect[], width: number, height: number): boolean {
  return boxes.length >= 1 && boxes.length <= LIMITS.maxBoxes && boxes.every(box => int(box.x) && int(box.y) && int(box.width) && int(box.height) && box.x >= 0 && box.y >= 0 && box.width > 0 && box.height > 0 && box.x + box.width <= width && box.y + box.height <= height);
}

function grow(box: GeneralImageInspectionRect, pad: number, width: number, height: number): GeneralImageInspectionRect {
  const x = Math.max(0, box.x - pad), y = Math.max(0, box.y - pad);
  return Object.freeze({ x, y, width: Math.min(width, box.x + box.width + pad) - x, height: Math.min(height, box.y + box.height + pad) - y });
}

function morph(source: Uint8Array, width: number, height: number, radius: number, dilate: boolean): Uint8Array {
  // Mirrors taskRegionRegistry.ts morph: a square kernel over an integral image, clipped at the frame.
  const stride = width + 1; const integral = new Uint32Array((height + 1) * stride);
  for (let y = 1; y <= height; y += 1) {
    let row = 0;
    for (let x = 1; x <= width; x += 1) { row += source[(y - 1) * width + x - 1]! > 0 ? 1 : 0; integral[y * stride + x] = integral[(y - 1) * stride + x]! + row; }
  }
  const output = new Uint8Array(source.length);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const left = Math.max(0, x - radius); const right = Math.min(width - 1, x + radius); const top = Math.max(0, y - radius); const bottom = Math.min(height - 1, y + radius);
    const count = integral[(bottom + 1) * stride + right + 1]! - integral[top * stride + right + 1]! - integral[(bottom + 1) * stride + left]! + integral[top * stride + left]!;
    output[y * width + x] = (dilate ? count > 0 : count === (right - left + 1) * (bottom - top + 1)) ? 255 : 0;
  }
  integral.fill(0);
  return output;
}

function alphaOf(pixels: GeneralImagePixels, width: number, height: number): Uint8Array | null {
  if (pixels.width !== width || pixels.height !== height) return null;
  const rgba = decodeGeneralImagePixels(pixels);
  if (!rgba) return null;
  const alpha = new Uint8Array(width * height);
  for (let index = 0; index < alpha.length; index += 1) alpha[index] = rgba[index * 4 + 3]!;
  rgba.fill(0);
  return alpha;
}

function buildDilatedPersonMask(
  personMasks: readonly Uint8Array[] | undefined,
  width: number,
  height: number,
  marginPx = GENERAL_IMAGE_REPAIR_PERSON_MARGIN_PX,
): Uint8Array | null {
  if (!personMasks || personMasks.length === 0 || !int(width) || !int(height) || width < 1 || height < 1) return null;
  const count = width * height;
  const union = new Uint8Array(count);
  let any = false;
  for (const mask of personMasks) {
    if (mask.length !== count) continue;
    for (let i = 0; i < count; i += 1) {
      if (mask[i]! > 0) { union[i] = 255; any = true; }
    }
  }
  if (!any) return null;
  const radius = Number.isFinite(marginPx) ? Math.max(0, Math.floor(marginPx)) : GENERAL_IMAGE_REPAIR_PERSON_MARGIN_PX;
  if (radius === 0) return union;
  const dilated = morph(union, width, height, radius, true);
  union.fill(0);
  return dilated;
}

function isMostlyPersonAlpha(alpha: Uint8Array, personMasks: readonly Uint8Array[]): boolean {
  let total = 0;
  let onPerson = 0;
  for (let i = 0; i < alpha.length; i += 1) {
    if (alpha[i]! === 0) continue;
    total += 1;
    for (let m = 0; m < personMasks.length; m += 1) {
      if (personMasks[m]!.length === alpha.length && personMasks[m]![i]! > 0) {
        onPerson += 1;
        break;
      }
    }
  }
  return total > 0 && onPerson / total >= PERSON_CLASS_OVERLAP_THRESHOLD;
}

/**
 * Subtracts dilated person masks (default 4 px margin) from a 1-byte-per-pixel alpha mask.
 * When `allowPersonClassExemption` is true, honours ADR 0163 Rule 3: an area whose own pixels lie
 * >= 80% on detected people is itself a person target and stands unsubtracted.
 */
export function subtractDilatedPersonMasks(
  alpha: Uint8Array,
  personMasks: readonly Uint8Array[] | undefined,
  width: number,
  height: number,
  marginPx = GENERAL_IMAGE_REPAIR_PERSON_MARGIN_PX,
  allowPersonClassExemption = false,
): Uint8Array {
  const out = alpha.slice();
  if (!personMasks || personMasks.length === 0 || alpha.length !== width * height) return out;
  if (allowPersonClassExemption && isMostlyPersonAlpha(alpha, personMasks)) return out;
  const dilated = buildDilatedPersonMask(personMasks, width, height, marginPx);
  if (!dilated) return out;
  try {
    for (let i = 0; i < out.length; i += 1) if (dilated[i]! > 0) out[i] = 0;
    return out;
  } finally {
    dilated.fill(0);
  }
}

/**
 * Trims expanded or derived repair rectangles so zero pixels of any returned rect overlap a detected
 * person mask dilated by `marginPx` (default 4 px). Drops rects completely covered by dilated people.
 */
export function trimRectsOutsidePersonMasks(
  rects: readonly GeneralImageInspectionRect[],
  personMasks: readonly Uint8Array[] | undefined,
  width: number,
  height: number,
  marginPx = GENERAL_IMAGE_REPAIR_PERSON_MARGIN_PX,
): GeneralImageInspectionRect[] {
  if (rects.length === 0) return [];
  const dilated = buildDilatedPersonMask(personMasks, width, height, marginPx);
  if (!dilated) return rects.map(box => Object.freeze({ x: box.x, y: box.y, width: box.width, height: box.height }));
  try {
    const trimmed: GeneralImageInspectionRect[] = [];
    for (const box of rects) {
      const x0 = Math.max(0, Math.min(width, Math.floor(box.x)));
      const y0 = Math.max(0, Math.min(height, Math.floor(box.y)));
      const x1 = Math.max(x0, Math.min(width, Math.ceil(box.x + box.width)));
      const y1 = Math.max(y0, Math.min(height, Math.ceil(box.y + box.height)));
      if (x1 <= x0 || y1 <= y0) continue;

      let overlaps = false;
      for (let y = y0; y < y1 && !overlaps; y += 1) {
        const row = y * width;
        for (let x = x0; x < x1; x += 1) {
          if (dilated[row + x]! > 0) { overlaps = true; break; }
        }
      }
      if (!overlaps) {
        trimmed.push(Object.freeze({ x: x0, y: y0, width: x1 - x0, height: y1 - y0 }));
        continue;
      }

      // Candidate A: widest contiguous clean x-span across the full rect height (preserves horizontal floor seams).
      let bestX0 = x0, bestX1 = x0, runStart = -1;
      for (let x = x0; x <= x1; x += 1) {
        let colClean = x < x1;
        if (colClean) {
          for (let y = y0; y < y1; y += 1) {
            if (dilated[y * width + x]! > 0) { colClean = false; break; }
          }
        }
        if (colClean) {
          if (runStart < 0) runStart = x;
        } else if (runStart >= 0) {
          if (x - runStart > bestX1 - bestX0) { bestX0 = runStart; bestX1 = x; }
          runStart = -1;
        }
      }
      const areaA = (bestX1 - bestX0) * (y1 - y0);

      // Candidate B: tallest contiguous clean y-span across the full rect width.
      let bestY0 = y0, bestY1 = y0;
      runStart = -1;
      for (let y = y0; y <= y1; y += 1) {
        let rowClean = y < y1;
        if (rowClean) {
          const row = y * width;
          for (let x = x0; x < x1; x += 1) {
            if (dilated[row + x]! > 0) { rowClean = false; break; }
          }
        }
        if (rowClean) {
          if (runStart < 0) runStart = y;
        } else if (runStart >= 0) {
          if (y - runStart > bestY1 - bestY0) { bestY0 = runStart; bestY1 = y; }
          runStart = -1;
        }
      }
      const areaB = (x1 - x0) * (bestY1 - bestY0);

      if (areaA >= areaB && areaA > 0) {
        trimmed.push(Object.freeze({ x: bestX0, y: y0, width: bestX1 - bestX0, height: y1 - y0 }));
      } else if (areaB > 0) {
        trimmed.push(Object.freeze({ x: x0, y: bestY0, width: x1 - x0, height: bestY1 - bestY0 }));
      }
    }
    return trimmed;
  } finally {
    dilated.fill(0);
  }
}

export interface GeneralImageFindingScopedMaskInput {
  /** RGBA retained footprint, or null for the task permission (the whole frame without a task mask). */
  readonly base: GeneralImagePixels | null;
  readonly permission: GeneralImagePixels | null;
  readonly citedBoxes: readonly GeneralImageInspectionRect[];
  readonly outwardPx: number;
  readonly width: number;
  readonly height: number;
  /** Detected person masks (1 byte/px); dilated by `personMarginPx` and subtracted before dispatch (ADR 0163 Rule 3). */
  readonly personMasks?: readonly Uint8Array[];
  /** Safety margin (px) around detected people; defaults to GENERAL_IMAGE_REPAIR_PERSON_MARGIN_PX (4). */
  readonly personMarginPx?: number;
  /** Critic-verified nonissue boxes (eroded by 2 px) subtracted unless directly overlapped by an open finding box. */
  readonly verifiedCleanBoxes?: readonly GeneralImageInspectionRect[];
}

function erodeRect(box: GeneralImageInspectionRect, erodePx: number): GeneralImageInspectionRect {
  if (erodePx <= 0 || box.width <= erodePx * 2 || box.height <= erodePx * 2) return box;
  return { x: box.x + erodePx, y: box.y + erodePx, width: box.width - erodePx * 2, height: box.height - erodePx * 2 };
}

function pointInAnyRect(x: number, y: number, rects: readonly GeneralImageInspectionRect[]): boolean {
  return rects.some(rect => x >= rect.x && x < rect.x + rect.width && y >= rect.y && y < rect.y + rect.height);
}

/** Returns the derived effective mask, or null when the inputs are invalid or the support is empty. */
export function deriveGeneralImageFindingScopedMask(input: GeneralImageFindingScopedMaskInput): GeneralImagePixels | null {
  const { width, height, outwardPx } = input;
  if (!int(width) || !int(height) || width < 1 || height < 1 || !int(outwardPx) || outwardPx < GENERAL_IMAGE_FINDING_SCOPE_MIN_OUTWARD_PX || outwardPx > LIMITS.maxOutwardPx || !validGeneralImageFindingBoxes(input.citedBoxes, width, height)) return null;
  const permission = input.permission ? alphaOf(input.permission, width, height) : null;
  const base = input.base ? alphaOf(input.base, width, height) : permission ?? new Uint8Array(width * height).fill(255);
  if (input.permission && !permission || input.base && !base || !base) { permission?.fill(0); base?.fill(0); return null; }
  const grown = morph(base, width, height, outwardPx, true);
  const rgba = new Uint8Array(width * height * 4);
  try {
    let any = false;
    for (const box of input.citedBoxes.map(box => grow(box, LIMITS.boxPadPx, width, height))) {
      for (let y = box.y; y < box.y + box.height; y += 1) for (let x = box.x; x < box.x + box.width; x += 1) {
        const index = y * width + x, allowed = permission ? permission[index]! : 255;
        if (!grown[index] || allowed === 0) continue;
        rgba[index * 4 + 3] = allowed; any = true;
      }
    }
    if (any && input.verifiedCleanBoxes && input.verifiedCleanBoxes.length > 0) {
      const erodedClean = input.verifiedCleanBoxes.map(box => erodeRect(box, 2));
      for (const box of erodedClean) {
        const x0 = Math.max(0, Math.min(width, box.x));
        const y0 = Math.max(0, Math.min(height, box.y));
        const x1 = Math.max(x0, Math.min(width, box.x + box.width));
        const y1 = Math.max(y0, Math.min(height, box.y + box.height));
        for (let y = y0; y < y1; y += 1) {
          for (let x = x0; x < x1; x += 1) {
            if (!pointInAnyRect(x, y, input.citedBoxes)) rgba[(y * width + x) * 4 + 3] = 0;
          }
        }
      }
      any = false;
      for (let i = 3; i < rgba.length; i += 4) if (rgba[i]! > 0) { any = true; break; }
    }
    if (any && input.personMasks && input.personMasks.length > 0) {
      const preAlpha = new Uint8Array(width * height);
      for (let i = 0; i < preAlpha.length; i += 1) preAlpha[i] = rgba[i * 4 + 3]!;
      const cleaned = subtractDilatedPersonMasks(preAlpha, input.personMasks, width, height, input.personMarginPx ?? GENERAL_IMAGE_REPAIR_PERSON_MARGIN_PX, true);
      any = false;
      for (let i = 0; i < cleaned.length; i += 1) {
        rgba[i * 4 + 3] = cleaned[i]!;
        if (cleaned[i]! > 0) any = true;
      }
      preAlpha.fill(0);
      cleaned.fill(0);
    }
    return any ? encodeGeneralImagePixels(width, height, rgba) : null;
  } finally { rgba.fill(0); grown.fill(0); base.fill(0); permission?.fill(0); }
}
