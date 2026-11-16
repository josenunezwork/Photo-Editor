import { decodeGeneralImagePixels, encodeGeneralImagePixels } from './pixels';
import type { GeneralImageQualityFinding } from './qualityEvidenceTypes';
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
