import { decodeGeneralImageBytes, decodeGeneralImagePixels, encodeGeneralImagePixels } from './pixels';
import type { GeneralImageQualityFinding } from './qualityEvidenceTypes';
import type { GeneralImageRegionResource } from './regionTypes';
import type { GeneralImageInspectionRect, GeneralImageOpenFindingBox, GeneralImagePixels } from './types';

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
/** Maximum parent-mask area fraction for which local repair-integration automatically narrows its write lock to finding boxes. */
export const GENERAL_IMAGE_LOCAL_REPAIR_FINDING_SCOPE_MAX_AREA_FRACTION = 0.35;
/** The wire bound for a payload radius; the policy itself never goes below `outwardPx`. */
export const GENERAL_IMAGE_FINDING_SCOPE_MIN_OUTWARD_PX = 4;
/** Default safety margin (px) dilated around detected people before subtracting them from expanded or derived repair areas. */
export const GENERAL_IMAGE_REPAIR_PERSON_MARGIN_PX = 4;
const PERSON_CLASS_OVERLAP_THRESHOLD = 0.8;

export interface GeneralImageFindingScope {
  /** Source-pixel finding boxes in the order the payload carries them. */
  readonly citedBoxes: readonly GeneralImageInspectionRect[];
  /** The cited boxes padded by `boxPadPx` and clipped to the frame. */
  readonly boxes: readonly GeneralImageInspectionRect[];
  readonly outwardPx: number;
  readonly reach: readonly number[];
  /** Indexes into `citedBoxes` whose reach stays below `minReach`. */
  readonly unreachable: readonly number[];
  /** Bounding box of the effective mask, or null when it is empty. */
  readonly bounds: GeneralImageInspectionRect | null;
}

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

/** A boundary band: `dilate(mask, outPx) AND NOT erode(mask, inPx)` over one-byte-per-pixel alpha. */
export function generalImageMaskRing(maskAlpha: Uint8Array, width: number, height: number, outPx: number, inPx: number): Uint8Array {
  const outer = morph(maskAlpha, width, height, outPx, true), inner = morph(maskAlpha, width, height, inPx, false);
  for (let index = 0; index < outer.length; index += 1) if (inner[index]) outer[index] = 0;
  inner.fill(0);
  return outer;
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

/** Builds an RGBA uint8 mask whose alpha is 255 inside eroded verified-clean boxes and 0 elsewhere. */
export function buildGeneralImageVerifiedCleanMask(
  verifiedCleanBoxes: readonly GeneralImageInspectionRect[],
  width: number,
  height: number,
  erodePx = 2,
): GeneralImagePixels | null {
  if (!int(width) || !int(height) || width < 1 || height < 1 || verifiedCleanBoxes.length === 0) return null;
  const rgba = new Uint8Array(width * height * 4);
  try {
    let any = false;
    for (const raw of verifiedCleanBoxes) {
      const box = erodeRect(raw, erodePx);
      const x0 = Math.max(0, Math.min(width, box.x));
      const y0 = Math.max(0, Math.min(height, box.y));
      const x1 = Math.max(x0, Math.min(width, box.x + box.width));
      const y1 = Math.max(y0, Math.min(height, box.y + box.height));
      for (let y = y0; y < y1; y += 1) {
        for (let x = x0; x < x1; x += 1) {
          rgba[(y * width + x) * 4 + 3] = 255;
          any = true;
        }
      }
    }
    return any ? encodeGeneralImagePixels(width, height, rgba) : null;
  } finally {
    rgba.fill(0);
  }
}

/** Fraction of nonzero pixels in `base` (or full frame when `base` is null) that are nonzero in `narrowed`. */
export function generalImageMaskCoverageRatio(
  narrowed: GeneralImagePixels | null,
  base: GeneralImagePixels | null,
  width: number,
  height: number,
): number {
  if (!narrowed || !int(width) || !int(height) || width < 1 || height < 1) return 0;
  const narrowAlpha = alphaOf(narrowed, width, height);
  const baseAlpha = base ? alphaOf(base, width, height) : null;
  if (!narrowAlpha || (base && !baseAlpha)) { narrowAlpha?.fill(0); baseAlpha?.fill(0); return 0; }
  try {
    let baseCount = 0;
    let narrowCount = 0;
    for (let i = 0; i < narrowAlpha.length; i += 1) {
      const inBase = baseAlpha ? baseAlpha[i]! > 0 : true;
      if (inBase) baseCount += 1;
      if (narrowAlpha[i]! > 0) narrowCount += 1;
    }
    return baseCount > 0 ? narrowCount / baseCount : 0;
  } finally {
    narrowAlpha.fill(0);
    baseAlpha?.fill(0);
  }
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

/** For each box, the fraction of the box dilated by `reachDilatePx` (clipped to the frame) inside mask alpha > 0. */
export function generalImageFindingReach(mask: GeneralImagePixels | null, width: number, height: number, citedBoxes: readonly GeneralImageInspectionRect[]): number[] {
  const alpha = mask ? alphaOf(mask, width, height) : null;
  try {
    return citedBoxes.map(cited => {
      const box = grow(cited, LIMITS.reachDilatePx, width, height); let inside = 0;
      if (alpha) for (let y = box.y; y < box.y + box.height; y += 1) for (let x = box.x; x < box.x + box.width; x += 1) if (alpha[y * width + x]! > 0) inside += 1;
      return box.width * box.height > 0 ? inside / (box.width * box.height) : 0;
    });
  } finally { alpha?.fill(0); }
}

function boundsOf(mask: GeneralImagePixels | null, width: number, height: number): GeneralImageInspectionRect | null {
  const alpha = mask ? alphaOf(mask, width, height) : null;
  if (!alpha) return null;
  let left = width, top = height, right = -1, bottom = -1;
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    if (alpha[y * width + x] === 0) continue;
    left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y);
  }
  alpha.fill(0);
  return right < 0 ? null : Object.freeze({ x: left, y: top, width: right - left + 1, height: bottom - top + 1 });
}

export interface GeneralImageFindingScopeResolution { readonly mask: GeneralImagePixels | null; readonly scope: GeneralImageFindingScope }

/** Applies the outward radius policy; reach grows monotonically with the radius, so a bisection finds the least radius. */
export function resolveGeneralImageFindingScope(input: Omit<GeneralImageFindingScopedMaskInput, 'outwardPx'>): GeneralImageFindingScopeResolution | null {
  const { width, height, citedBoxes } = input;
  if (!validGeneralImageFindingBoxes(citedBoxes, width, height)) return null;
  const at = (outwardPx: number) => { const mask = deriveGeneralImageFindingScopedMask({ ...input, outwardPx }); return { mask, reach: generalImageFindingReach(mask, width, height, citedBoxes) }; };
  const widest = at(LIMITS.maxOutwardPx);
  const reachable = widest.reach.flatMap((value, index) => value >= LIMITS.minReach ? [index] : []);
  const fits = (reach: readonly number[]) => reachable.every(index => reach[index]! >= LIMITS.minReach);
  let chosen = at(LIMITS.outwardPx), outwardPx: number = LIMITS.outwardPx;
  if (!fits(chosen.reach)) {
    let low: number = LIMITS.outwardPx, high: number = LIMITS.maxOutwardPx; let best = widest;
    while (high - low > 1) {
      const middle = Math.floor((low + high) / 2), probe = at(middle);
      if (fits(probe.reach)) { high = middle; best = probe; } else low = middle;
    }
    chosen = best; outwardPx = high;
  }
  const reach = Object.freeze(chosen.reach.slice());
  return Object.freeze({ mask: chosen.mask, scope: Object.freeze({ citedBoxes: Object.freeze(citedBoxes.map(box => Object.freeze({ x: box.x, y: box.y, width: box.width, height: box.height }))), boxes: Object.freeze(citedBoxes.map(box => grow(box, LIMITS.boxPadPx, width, height))), outwardPx, reach, unreachable: Object.freeze(reach.flatMap((value, index) => value < LIMITS.minReach ? [index] : [])), bounds: boundsOf(chosen.mask, width, height) }) });
}

const SEVERITY_RANK = { critical: 3, major: 2, minor: 1, none: 0 } as const;
function findingToSourceRect(bbox: GeneralImageQualityFinding['bbox'], width: number, height: number): GeneralImageInspectionRect | null {
  const x = Math.min(width - 1, Math.max(0, Math.floor(bbox.x * width + 1e-9)));
  const y = Math.min(height - 1, Math.max(0, Math.floor(bbox.y * height + 1e-9)));
  const right = Math.min(width, Math.max(x + 1, Math.ceil((bbox.x + bbox.width) * width - 1e-9)));
  const bottom = Math.min(height, Math.max(y + 1, Math.ceil((bbox.y + bbox.height) * height - 1e-9)));
  return Number.isFinite(right) && Number.isFinite(bottom) ? Object.freeze({ x, y, width: right - x, height: bottom - y }) : null;
}

/** Open localized findings become source-pixel boxes: most severe first, then finding order; at most `maxBoxes`. */
export function generalImageOpenFindingBoxes(findings: readonly GeneralImageQualityFinding[] | undefined, width: number, height: number): GeneralImageInspectionRect[] {
  if (!findings || !int(width) || !int(height) || width < 1 || height < 1) return [];
  return findings
    .map((finding, index) => ({ finding, index }))
    .filter(({ finding }) => finding.disposition !== 'nonissue' && finding.severity !== 'none' && finding.bbox.width > 0 && finding.bbox.height > 0)
    .sort((left, right) => SEVERITY_RANK[right.finding.severity] - SEVERITY_RANK[left.finding.severity] || left.index - right.index)
    .flatMap(({ finding: { bbox } }) => {
      const rect = findingToSourceRect(bbox, width, height);
      return rect ? [rect] : [];
    })
    .slice(0, LIMITS.maxBoxes);
}

/** Open localized findings with severity, category, and origin metadata in working-image pixels for Python experiments. */
export function generalImageOpenFindingBoxMetadata(findings: readonly GeneralImageQualityFinding[] | undefined, width: number, height: number): GeneralImageOpenFindingBox[] {
  if (!findings || !int(width) || !int(height) || width < 1 || height < 1) return [];
  return findings
    .map((finding, index) => ({ finding, index }))
    .filter(({ finding }) => finding.disposition !== 'nonissue' && finding.severity !== 'none' && finding.bbox.width > 0 && finding.bbox.height > 0)
    .sort((left, right) => SEVERITY_RANK[right.finding.severity] - SEVERITY_RANK[left.finding.severity]
      || (left.finding.origin === 'introduced' ? 0 : 1) - (right.finding.origin === 'introduced' ? 0 : 1)
      || (right.finding.bbox.width * right.finding.bbox.height) - (left.finding.bbox.width * left.finding.bbox.height)
      || left.index - right.index)
    .flatMap(({ finding }) => {
      const rect = findingToSourceRect(finding.bbox, width, height);
      if (!rect || finding.severity === 'none') return [];
      return [Object.freeze({ ...rect, severity: finding.severity, category: finding.category, origin: finding.origin })];
    })
    .slice(0, LIMITS.maxBoxes);
}

/** Critic-verified nonissue findings become source-pixel boxes so repairs keep verified-clean regions untouched. */
export function generalImageVerifiedCleanBoxes(findings: readonly GeneralImageQualityFinding[] | undefined, width: number, height: number): GeneralImageInspectionRect[] {
  if (!findings || !int(width) || !int(height) || width < 1 || height < 1) return [];
  return findings
    .filter(finding => finding.disposition === 'nonissue' && finding.bbox.width > 0 && finding.bbox.height > 0)
    .flatMap(({ bbox }) => {
      const rect = findingToSourceRect(bbox, width, height);
      return rect ? [rect] : [];
    })
    .slice(0, LIMITS.maxBoxes);
}

const COMPOSITE_GROUNDING_GOAL_RE = /\b(?:sit\s+in\s+the\s+room|pasted\s+onto\s+the\s+floor|touch\s+the\s+floor|on\s+the\s+floor|floor\s+(?:contact\s+)?shadows?|contact\s+shadows?|ground(?:ed|ing)?\s+(?:in|on|to)\s+the\s+(?:room|floor|scene)|badly\s+photoshopped|look\s+like\s+one\s+real\s+photo|cut[- ]?out\s+edges?)\b/i;
const COMPOSITE_SEAM_OBSERVATION_RE = /\b(?:floor|shadow|base|seam|contact|ground(?:ed|ing)?|pasted|float(?:s|ing)?|junction|fringe|rim)\b/i;
const COMPOSITE_SEAM_CATEGORIES: ReadonlySet<string> = new Set(['contact', 'matte-edge', 'lighting']);

/** True when the active goal (or latest steering direction) requests composite room/floor grounding. */
export function isCompositeGroundingGoal(goal: string, userDirections: readonly string[] = []): boolean {
  for (let index = userDirections.length - 1; index >= 0; index -= 1) {
    const direction = (userDirections[index] ?? '').trim();
    if (direction) return COMPOSITE_GROUNDING_GOAL_RE.test(direction);
  }
  return COMPOSITE_GROUNDING_GOAL_RE.test(goal.trim());
}

export interface CompositeSubjectSeamBoxOptions {
  readonly maxSlices?: number;
  readonly padAbovePx?: number;
  readonly padBelowPx?: number;
  readonly padXPx?: number;
  readonly personMasks?: readonly Uint8Array[];
  readonly personMarginPx?: number;
}

/**
 * Derives 1–3 overlapping source-pixel boxes spanning the full width of a subject mask's lowest edge,
 * hugging diagonal/sloped bases without exposing upper interior structure. When `personMasks` are supplied,
 * subtracts the dilated person mask (default 4 px) from both the subject edge and the returned boxes.
 */
export function deriveCompositeSubjectSeamBoxes(
  subjectAlpha: Uint8Array,
  width: number,
  height: number,
  options: CompositeSubjectSeamBoxOptions = {},
): GeneralImageInspectionRect[] {
  if (!int(width) || !int(height) || width < 1 || height < 1 || subjectAlpha.length !== width * height) return [];
  const marginPx = options.personMarginPx ?? GENERAL_IMAGE_REPAIR_PERSON_MARGIN_PX;
  const effectiveSubject = options.personMasks?.length
    ? subtractDilatedPersonMasks(subjectAlpha, options.personMasks, width, height, marginPx, false)
    : subjectAlpha;
  const maxSlices = Math.max(1, Math.min(LIMITS.maxBoxes, options.maxSlices ?? 3));
  const padAbove = Math.max(0, options.padAbovePx ?? Math.min(32, Math.max(4, Math.round(height * 0.035))));
  const padBelow = Math.max(0, options.padBelowPx ?? Math.min(48, Math.max(6, Math.round(height * 0.07))));
  const padX = Math.max(0, options.padXPx ?? Math.min(24, Math.max(2, Math.round(width * 0.018))));

  const bot = new Int32Array(width).fill(-1);
  let xMin = width;
  let xMax = -1;
  let inFrameMinY = height;
  let inFrameMaxY = -1;
  let inFrameCols = 0;

  try {
    for (let x = 0; x < width; x += 1) {
      for (let y = height - 1; y >= 0; y -= 1) {
        if (effectiveSubject[y * width + x]! > 0) {
          bot[x] = y;
          if (x < xMin) xMin = x;
          if (x > xMax) xMax = x;
          if (y < height - 2) {
            inFrameCols += 1;
            if (y < inFrameMinY) inFrameMinY = y;
            if (y > inFrameMaxY) inFrameMaxY = y;
          }
          break;
        }
      }
    }
    if (inFrameCols === 0 || xMax < xMin) return [];

    const ySpan = inFrameMaxY - inFrameMinY;
    const slices = Math.min(maxSlices, ySpan > 24 ? 3 : 1);
    const totalSpan = xMax - xMin + 1;
    const seamOverlap = Math.min(8, Math.max(2, Math.round(totalSpan * 0.015)));
    const boxes: GeneralImageInspectionRect[] = [];

    for (let i = 0; i < slices; i += 1) {
      const sx0 = xMin + Math.floor((i * totalSpan) / slices);
      const sx1 = xMin + Math.floor(((i + 1) * totalSpan) / slices) - 1;
      let sliceMinY = height;
      let sliceMaxY = -1;
      for (let x = sx0; x <= sx1; x += 1) {
        const by = bot[x]!;
        if (by < 0) continue;
        if (by < sliceMinY) sliceMinY = by;
        if (by > sliceMaxY) sliceMaxY = by;
      }
      if (sliceMaxY < 0) continue;
      const bx0 = Math.max(0, sx0 - (i === 0 ? padX : seamOverlap));
      const bx1 = Math.min(width, sx1 + 1 + (i === slices - 1 ? padX : seamOverlap));
      const by0 = Math.max(0, sliceMinY - padAbove);
      const by1 = Math.min(height, sliceMaxY + 1 + padBelow);
      if (bx1 > bx0 && by1 > by0) {
        boxes.push(Object.freeze({ x: bx0, y: by0, width: bx1 - bx0, height: by1 - by0 }));
      }
    }
    return options.personMasks?.length
      ? trimRectsOutsidePersonMasks(boxes, options.personMasks, width, height, marginPx)
      : boxes;
  } finally {
    if (effectiveSubject !== subjectAlpha) effectiveSubject.fill(0);
  }
}

export interface CompositeGroundingRepairScopeInput {
  readonly goal: string;
  readonly userDirections?: readonly string[];
  readonly findings: readonly GeneralImageQualityFinding[] | undefined;
  readonly citedBoxes: readonly GeneralImageInspectionRect[];
  readonly regions?: readonly GeneralImageRegionResource[];
  readonly width: number;
  readonly height: number;
  readonly personMasks?: readonly Uint8Array[];
  readonly personMarginPx?: number;
}

function boxesIntersect(left: GeneralImageInspectionRect, right: GeneralImageInspectionRect, pad = 0): boolean {
  return left.x < right.x + right.width + pad
    && left.x + left.width + pad > right.x
    && left.y < right.y + right.height + pad
    && left.y + left.height + pad > right.y;
}

/**
 * On composite-grounding tasks, a critic often places its contact-shadow finding on only one 100% crop
 * (e.g. the rightmost 35% of a locker row), which would clip a finding-scoped repair midway along the base.
 * When a segmented subject mask's in-frame lowest edge meets a seam finding, replace partial seam boxes
 * with full-width seam boxes derived from that lowest edge while preserving distinct non-seam findings.
 */
export function expandCompositeGroundingFindingBoxes(input: CompositeGroundingRepairScopeInput): readonly GeneralImageInspectionRect[] {
  const { goal, userDirections, findings, citedBoxes, regions, width, height, personMasks, personMarginPx } = input;
  const marginPx = personMarginPx ?? GENERAL_IMAGE_REPAIR_PERSON_MARGIN_PX;
  const trimIfNeeded = (rects: readonly GeneralImageInspectionRect[]) =>
    personMasks?.length ? trimRectsOutsidePersonMasks(rects, personMasks, width, height, marginPx) : rects;
  if (!isCompositeGroundingGoal(goal, userDirections) || citedBoxes.length === 0 || !regions?.length) return citedBoxes;
  const openFindings = (findings ?? []).filter(finding => finding.disposition !== 'nonissue' && finding.severity !== 'none');
  const hasSeamFinding = openFindings.some(finding =>
    COMPOSITE_SEAM_CATEGORIES.has(finding.category)
    || COMPOSITE_SEAM_OBSERVATION_RE.test(finding.candidateObservation)
    || COMPOSITE_SEAM_OBSERVATION_RE.test(finding.sourceObservation),
  );
  if (!hasSeamFinding) return citedBoxes;

  // Match subject regions whose IN-FRAME lowest edge sits at/near a cited box (naturally excludes floor masks whose bottom is at the frame edge).
  const matchedAlphas: Uint8Array[] = [];
  for (const region of regions) {
    if (region.sourceAssetId !== 'source' || region.width !== width || region.height !== height) continue;
    if (region.coverage < 0.01 || region.coverage > 0.90) continue;
    if (region.provenance === 'model' && region.unreliable === true) continue;
    const alpha = decodeGeneralImageBytes(region.alpha8Base64, width * height);
    if (!alpha) continue;
    let inFrameCols = 0;
    let meetingCols = 0;
    for (let x = 0; x < width; x += 1) {
      let by = -1;
      for (let y = height - 1; y >= 0; y -= 1) {
        if (alpha[y * width + x]! > 0) { by = y; break; }
      }
      if (by < 0 || by >= height - 2) continue;
      inFrameCols += 1;
      if (citedBoxes.some(box => x >= box.x - 24 && x < box.x + box.width + 24 && by >= box.y - 36 && by <= box.y + box.height + 24)) {
        meetingCols += 1;
      }
    }
    const minNeeded = Math.max(3, Math.min(10, Math.floor(inFrameCols * 0.15)));
    if (inFrameCols > 0 && meetingCols >= minNeeded) {
      matchedAlphas.push(alpha);
    } else {
      alpha.fill(0);
    }
  }
  if (matchedAlphas.length === 0) return citedBoxes;

  const unionAlpha = new Uint8Array(width * height);
  try {
    for (const alpha of matchedAlphas) {
      for (let i = 0; i < unionAlpha.length; i += 1) if (alpha[i]! > 0) unionAlpha[i] = 255;
    }
    const seamOptions: CompositeSubjectSeamBoxOptions = { maxSlices: 3, ...(personMasks?.length ? { personMasks, personMarginPx: marginPx } : {}) };
    const probeSeam = deriveCompositeSubjectSeamBoxes(unionAlpha, width, height, seamOptions);
    if (probeSeam.length === 0) return citedBoxes;
    const nonSeamBoxes = trimIfNeeded(citedBoxes.filter(box => !probeSeam.some(seam => boxesIntersect(box, seam, 12))));
    const keptNonSeam = nonSeamBoxes.slice(0, Math.min(2, LIMITS.maxBoxes - 1));
    const maxSlices = Math.max(1, LIMITS.maxBoxes - keptNonSeam.length);
    const seamBoxes = maxSlices === 3
      ? probeSeam
      : deriveCompositeSubjectSeamBoxes(unionAlpha, width, height, { ...seamOptions, maxSlices });
    return seamBoxes.length > 0 ? [...seamBoxes, ...keptNonSeam].slice(0, LIMITS.maxBoxes) : citedBoxes;
  } finally {
    unionAlpha.fill(0);
    for (const alpha of matchedAlphas) alpha.fill(0);
  }
}

export interface RepeatedPartFindingExpansionInput {
  readonly source: GeneralImagePixels;
  readonly citedBoxes: readonly GeneralImageInspectionRect[];
  readonly verifiedCleanBoxes?: readonly GeneralImageInspectionRect[];
  readonly personMasks?: readonly Uint8Array[];
  readonly personMarginPx?: number;
}

const REPEATED_PART_ZNCC_THRESHOLD = 0.78;
const REPEATED_PART_MIN_LUMA_STD = 10;

/**
 * When a localized finding cites one small repeated hardware part (such as a single silver number plate or recessed
 * handle on a multi-door cabinet), matches visually identical repeated parts on the source photo by downsampled
 * zero-mean normalized cross-correlation (ZNCC) and extends the repair boxes to cover all matching siblings.
 */
export function expandRepeatedPartFindingBoxes(input: RepeatedPartFindingExpansionInput): readonly GeneralImageInspectionRect[] {
  const { source, citedBoxes, verifiedCleanBoxes, personMasks, personMarginPx } = input;
  const { width, height } = source;
  if (citedBoxes.length === 0 || citedBoxes.length >= LIMITS.maxBoxes || width < 16 || height < 16) return citedBoxes;
  const smallSeeds = citedBoxes.filter(box =>
    box.width >= 8
    && box.height >= 8
    && box.width <= width * 0.25
    && box.height <= height * 0.25
    && box.width * box.height <= width * height * 0.04,
  );
  if (smallSeeds.length === 0) return citedBoxes;
  const rgba = decodeGeneralImagePixels(source);
  if (!rgba) return citedBoxes;

  const scale = Math.max(width, height) > 512 ? 2 : 1;
  const sw = Math.floor(width / scale);
  const sh = Math.floor(height / scale);
  const luma = new Float32Array(sw * sh);
  const chroma = new Float32Array(sw * sh);
  if (scale === 2) {
    for (let y = 0; y < sh; y += 1) {
      const y0 = y * 2;
      for (let x = 0; x < sw; x += 1) {
        const x0 = x * 2;
        let lSum = 0;
        let cSum = 0;
        for (let dy = 0; dy < 2; dy += 1) {
          const row = (y0 + dy) * width;
          for (let dx = 0; dx < 2; dx += 1) {
            const off = (row + x0 + dx) * 4;
            const r = rgba[off]!;
            const g = rgba[off + 1]!;
            const b = rgba[off + 2]!;
            lSum += 0.2126 * r + 0.7152 * g + 0.0722 * b;
            cSum += Math.max(r, g, b) - Math.min(r, g, b);
          }
        }
        luma[y * sw + x] = lSum * 0.25;
        chroma[y * sw + x] = cSum * 0.25;
      }
    }
  } else {
    for (let i = 0; i < sw * sh; i += 1) {
      const off = i * 4;
      const r = rgba[off]!;
      const g = rgba[off + 1]!;
      const b = rgba[off + 2]!;
      luma[i] = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      chroma[i] = Math.max(r, g, b) - Math.min(r, g, b);
    }
  }
  rgba.fill(0);

  const erodedClean = (verifiedCleanBoxes ?? []).map(box => erodeRect(box, 2));
  const result: GeneralImageInspectionRect[] = citedBoxes.map(box => Object.freeze({ x: box.x, y: box.y, width: box.width, height: box.height }));
  const stride = sw * sh > 128 * 128 ? 2 : 1;

  for (const seed of smallSeeds) {
    if (result.length >= LIMITS.maxBoxes) break;
    // Include a small surrounding border in the template so tight hardware crops carry their edge contrast against paint.
    const pad = Math.min(8, Math.max(4, Math.round(Math.min(seed.width, seed.height) * 0.25)));
    const px0 = Math.max(0, seed.x - pad);
    const py0 = Math.max(0, seed.y - pad);
    const px1 = Math.min(width, seed.x + seed.width + pad);
    const py1 = Math.min(height, seed.y + seed.height + pad);
    const tx0 = Math.floor(px0 / scale);
    const ty0 = Math.floor(py0 / scale);
    const tw = Math.min(sw - tx0, Math.max(4, Math.floor((px1 - px0) / scale)));
    const th = Math.min(sh - ty0, Math.max(4, Math.floor((py1 - py0) / scale)));
    const n = tw * th;
    if (n < 16 || tw >= sw || th >= sh) continue;

    const tpl = new Float32Array(n);
    let tSum = 0;
    let tChromaSum = 0;
    for (let dy = 0; dy < th; dy += 1) {
      const row = (ty0 + dy) * sw + tx0;
      for (let dx = 0; dx < tw; dx += 1) {
        const v = luma[row + dx]!;
        tpl[dy * tw + dx] = v;
        tSum += v;
        tChromaSum += chroma[row + dx]!;
      }
    }
    const tMean = tSum / n;
    const tChroma = tChromaSum / n;
    let tSq = 0;
    for (let i = 0; i < n; i += 1) {
      const d = tpl[i]! - tMean;
      tpl[i] = d;
      tSq += d * d;
    }
    const tNorm = Math.sqrt(tSq);
    if (tNorm / Math.sqrt(n) < REPEATED_PART_MIN_LUMA_STD) continue;

    const chromaTol = Math.max(14, tChroma * 0.6);
    const scoreAt = (sx: number, sy: number): number => {
      let pSum = 0;
      let pChromaSum = 0;
      for (let dy = 0; dy < th; dy += 1) {
        const row = (sy + dy) * sw + sx;
        for (let dx = 0; dx < tw; dx += 1) {
          pSum += luma[row + dx]!;
          pChromaSum += chroma[row + dx]!;
        }
      }
      const pMean = pSum / n;
      if (Math.abs(pMean - tMean) > 28) return -1;
      const pChroma = pChromaSum / n;
      if (Math.abs(pChroma - tChroma) > chromaTol) return -1;
      let dot = 0;
      let pSq = 0;
      for (let dy = 0; dy < th; dy += 1) {
        const row = (sy + dy) * sw + sx;
        const tRow = dy * tw;
        for (let dx = 0; dx < tw; dx += 1) {
          const d = luma[row + dx]! - pMean;
          dot += tpl[tRow + dx]! * d;
          pSq += d * d;
        }
      }
      const pNorm = Math.sqrt(pSq);
      return pNorm > 1e-3 ? dot / (tNorm * pNorm) : -1;
    };

    const coarseThreshold = stride > 1 ? 0.45 : REPEATED_PART_ZNCC_THRESHOLD;
    const coarseHits: Array<{ score: number; sx: number; sy: number }> = [];
    const maxY = sh - th;
    const maxX = sw - tw;
    for (let sy = 0; sy <= maxY; sy += stride) {
      for (let sx = 0; sx <= maxX; sx += stride) {
        const score = scoreAt(sx, sy);
        if (score >= coarseThreshold) coarseHits.push({ score, sx, sy });
      }
    }
    const refinedHits: Array<{ score: number; sx: number; sy: number }> = [];
    for (const hit of coarseHits) {
      let bestScore = hit.score;
      let bestX = hit.sx;
      let bestY = hit.sy;
      if (stride > 1) {
        for (let dy = -1; dy <= 1; dy += 1) {
          for (let dx = -1; dx <= 1; dx += 1) {
            if (dx === 0 && dy === 0) continue;
            const nx = hit.sx + dx;
            const ny = hit.sy + dy;
            if (nx < 0 || ny < 0 || nx > maxX || ny > maxY) continue;
            const s = scoreAt(nx, ny);
            if (s > bestScore) { bestScore = s; bestX = nx; bestY = ny; }
          }
        }
      }
      if (bestScore >= REPEATED_PART_ZNCC_THRESHOLD) {
        refinedHits.push({ score: bestScore, sx: bestX, sy: bestY });
      }
    }
    refinedHits.sort((a, b) => b.score - a.score);

    const addedForSeed: GeneralImageInspectionRect[] = [];
    for (const hit of refinedHits) {
      if (result.length + addedForSeed.length >= LIMITS.maxBoxes) break;
      const centerX = (hit.sx + tw * 0.5) * scale;
      const centerY = (hit.sy + th * 0.5) * scale;
      const bx = Math.max(0, Math.min(width - seed.width, Math.round(centerX - seed.width * 0.5)));
      const by = Math.max(0, Math.min(height - seed.height, Math.round(centerY - seed.height * 0.5)));
      const candidateBox: GeneralImageInspectionRect = Object.freeze({ x: bx, y: by, width: seed.width, height: seed.height });
      const nearExisting = [...result, ...addedForSeed].some(other =>
        Math.abs(other.x + other.width * 0.5 - (bx + seed.width * 0.5)) < Math.max(seed.width, other.width) * 0.65
        && Math.abs(other.y + other.height * 0.5 - (by + seed.height * 0.5)) < Math.max(seed.height, other.height) * 0.65,
      );
      if (nearExisting) continue;
      if (erodedClean.some(clean => boxesIntersect(candidateBox, clean, 0))) continue;
      addedForSeed.push(candidateBox);
    }

    const safeAdded = personMasks?.length
      ? trimRectsOutsidePersonMasks(addedForSeed, personMasks, width, height, personMarginPx ?? GENERAL_IMAGE_REPAIR_PERSON_MARGIN_PX)
      : addedForSeed;
    for (const box of safeAdded) {
      if (result.length >= LIMITS.maxBoxes) break;
      result.push(box);
    }
  }

  return result;
}
