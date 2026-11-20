import { decodeGeneralImageBytes, decodeGeneralImagePixels, encodeGeneralImagePixels } from './pixels';
import type { GeneralImageQualityFinding } from './qualityEvidenceTypes';
import type { GeneralImageRegionResource } from './regionTypes';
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
export const GENERAL_IMAGE_FINDING_SCOPE_LIMITS = /*#__PURE__*/ Object.freeze({ maxBoxes: 4, boxPadPx: 12, reachDilatePx: 6, minReach: 0.5, outwardPx: 6, maxOutwardPx: 20 });
/** The wire bound for a payload radius; the policy itself never goes below `outwardPx`. */
export const GENERAL_IMAGE_FINDING_SCOPE_MIN_OUTWARD_PX = 4;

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

export interface GeneralImageFindingScopedMaskInput {
  /** RGBA retained footprint, or null for the task permission (the whole frame without a task mask). */
  readonly base: GeneralImagePixels | null;
  readonly permission: GeneralImagePixels | null;
  readonly citedBoxes: readonly GeneralImageInspectionRect[];
  readonly outwardPx: number;
  readonly width: number;
  readonly height: number;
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
/** Open localized findings become source-pixel boxes: most severe first, then finding order; at most `maxBoxes`. */
export function generalImageOpenFindingBoxes(findings: readonly GeneralImageQualityFinding[] | undefined, width: number, height: number): GeneralImageInspectionRect[] {
  if (!findings || !int(width) || !int(height) || width < 1 || height < 1) return [];
  return findings
    .map((finding, index) => ({ finding, index }))
    .filter(({ finding }) => finding.disposition !== 'nonissue' && finding.severity !== 'none' && finding.bbox.width > 0 && finding.bbox.height > 0)
    .sort((left, right) => SEVERITY_RANK[right.finding.severity] - SEVERITY_RANK[left.finding.severity] || left.index - right.index)
    .flatMap(({ finding: { bbox } }) => {
      const x = Math.min(width - 1, Math.max(0, Math.floor(bbox.x * width))), y = Math.min(height - 1, Math.max(0, Math.floor(bbox.y * height)));
      const right = Math.min(width, Math.max(x + 1, Math.ceil((bbox.x + bbox.width) * width))), bottom = Math.min(height, Math.max(y + 1, Math.ceil((bbox.y + bbox.height) * height)));
      return Number.isFinite(right) && Number.isFinite(bottom) ? [Object.freeze({ x, y, width: right - x, height: bottom - y })] : [];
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
}

/**
 * Derives 1–3 overlapping source-pixel boxes spanning the full width of a subject mask's lowest edge,
 * hugging diagonal/sloped bases without exposing upper interior structure.
 */
export function deriveCompositeSubjectSeamBoxes(
  subjectAlpha: Uint8Array,
  width: number,
  height: number,
  options: CompositeSubjectSeamBoxOptions = {},
): GeneralImageInspectionRect[] {
  if (!int(width) || !int(height) || width < 1 || height < 1 || subjectAlpha.length !== width * height) return [];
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

  for (let x = 0; x < width; x += 1) {
    for (let y = height - 1; y >= 0; y -= 1) {
      if (subjectAlpha[y * width + x]! > 0) {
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
  return boxes;
}

export interface CompositeGroundingRepairScopeInput {
  readonly goal: string;
  readonly userDirections?: readonly string[];
  readonly findings: readonly GeneralImageQualityFinding[] | undefined;
  readonly citedBoxes: readonly GeneralImageInspectionRect[];
  readonly regions?: readonly GeneralImageRegionResource[];
  readonly width: number;
  readonly height: number;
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
  const { goal, userDirections, findings, citedBoxes, regions, width, height } = input;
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
    const probeSeam = deriveCompositeSubjectSeamBoxes(unionAlpha, width, height, { maxSlices: 3 });
    if (probeSeam.length === 0) return citedBoxes;
    const nonSeamBoxes = citedBoxes.filter(box => !probeSeam.some(seam => boxesIntersect(box, seam, 12)));
    const keptNonSeam = nonSeamBoxes.slice(0, Math.min(2, LIMITS.maxBoxes - 1));
    const maxSlices = Math.max(1, LIMITS.maxBoxes - keptNonSeam.length);
    const seamBoxes = maxSlices === 3
      ? probeSeam
      : deriveCompositeSubjectSeamBoxes(unionAlpha, width, height, { maxSlices });
    return seamBoxes.length > 0 ? [...seamBoxes, ...keptNonSeam].slice(0, LIMITS.maxBoxes) : citedBoxes;
  } finally {
    unionAlpha.fill(0);
    for (const alpha of matchedAlphas) alpha.fill(0);
  }
}
