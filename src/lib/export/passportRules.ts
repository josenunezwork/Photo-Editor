import { EXPORT_PAPERS, PRINT_PPI, usesLetterPaper } from './quickPresets';
import {
  buildCornerCutMarks,
  MM_PER_INCH,
  paperSizeMm,
  type PrintCutMark,
  type PrintOrientation,
} from './printLayout';

export type PassportCountryId = 'us' | 'uk' | 'ca' | 'fr' | 'de-schengen' | 'custom';
export type PassportHeadMeasure = 'full-head' | 'no-hair' | 'hairline';
export type PassportBackgroundRule =
  | 'white-or-off-white'
  | 'plain-light'
  | 'white-or-light'
  | 'no-white'
  | 'light-gray'
  | 'any';

export type PassportSheetPaperId = 'photo-10-15' | 'photo-4-6' | 'a4' | 'letter';

export const PASSPORT_PPI = PRINT_PPI;

export const PASSPORT_SHEET_PAPERS: readonly PassportSheetPaperId[] = [
  'photo-10-15',
  'photo-4-6',
  'a4',
  'letter',
];

export interface PassportRule {
  readonly id: PassportCountryId;
  readonly name: string;
  readonly shortName: string;
  readonly widthMm: number;
  readonly heightMm: number;
  readonly displaySize: string;
  readonly headMinMm: number;
  readonly headMaxMm: number;
  readonly headTargetMm: number;
  readonly headMeasure: PassportHeadMeasure;
  readonly topLineLabel: string;
  readonly chinLineLabel: string;
  /** Default fraction of frame height above the top-of-head / hairline guide. */
  readonly topMarginRatio: number;
  readonly backgroundRule: PassportBackgroundRule;
  readonly backgroundSummary: string;
  readonly forbidsChanges: boolean;
  readonly noChangesNotice: string | null;
  readonly sourceName: string;
}

export interface CustomPassportSpec {
  readonly widthMm: number;
  readonly heightMm: number;
  readonly headHeightMm: number;
}

export const DEFAULT_CUSTOM_PASSPORT: CustomPassportSpec = {
  widthMm: 35,
  heightMm: 45,
  headHeightMm: 32,
};

export const PASSPORT_RULE_ORDER: readonly PassportCountryId[] = [
  'us',
  'uk',
  'ca',
  'fr',
  'de-schengen',
  'custom',
];

/**
 * Single table of official passport and ID photo rules.
 * Dimensions stay in exact millimetres (2 in = 50.8 mm) so 300 ppi files print true to scale.
 */
export const PASSPORT_RULES: Readonly<Record<Exclude<PassportCountryId, 'custom'>, PassportRule>> = {
  us: {
    id: 'us',
    name: 'United States',
    shortName: 'US',
    widthMm: 50.8,
    heightMm: 50.8,
    displaySize: '2 × 2 in (51 × 51 mm)',
    headMinMm: 25,
    headMaxMm: 35,
    headTargetMm: 30,
    headMeasure: 'full-head',
    topLineLabel: 'Top of head (with hair)',
    chinLineLabel: 'Chin',
    topMarginRatio: 0.12,
    backgroundRule: 'white-or-off-white',
    backgroundSummary: 'Plain white or off-white background',
    forbidsChanges: true,
    noChangesNotice: 'United States rules forbid changing the photo with software, filters or AI. Only crop, straighten and size are offered here.',
    sourceName: 'U.S. Department of State',
  },
  uk: {
    id: 'uk',
    name: 'United Kingdom',
    shortName: 'UK',
    widthMm: 35,
    heightMm: 45,
    displaySize: '35 × 45 mm',
    headMinMm: 29,
    headMaxMm: 34,
    headTargetMm: 31.5,
    headMeasure: 'full-head',
    topLineLabel: 'Top of head (with hair)',
    chinLineLabel: 'Chin',
    topMarginRatio: 0.10,
    backgroundRule: 'plain-light',
    backgroundSummary: 'Plain light gray or cream background',
    forbidsChanges: true,
    noChangesNotice: 'United Kingdom rules forbid retouching or replacing the background. Only crop, straighten and size are offered here.',
    sourceName: 'HM Passport Office',
  },
  ca: {
    id: 'ca',
    name: 'Canada',
    shortName: 'Canada',
    widthMm: 50,
    heightMm: 70,
    displaySize: '50 × 70 mm',
    headMinMm: 31,
    headMaxMm: 36,
    headTargetMm: 33.5,
    headMeasure: 'full-head',
    topLineLabel: 'Top of head',
    chinLineLabel: 'Chin',
    topMarginRatio: 0.14,
    backgroundRule: 'white-or-light',
    backgroundSummary: 'Plain white or light-colored background',
    forbidsChanges: true,
    noChangesNotice: 'Canadian rules forbid altering the photo. Only crop, straighten and size are offered here.',
    sourceName: 'Government of Canada (IRCC)',
  },
  fr: {
    id: 'fr',
    name: 'France',
    shortName: 'France',
    widthMm: 35,
    heightMm: 45,
    displaySize: '35 × 45 mm',
    headMinMm: 32,
    headMaxMm: 36,
    headTargetMm: 34,
    headMeasure: 'no-hair',
    topLineLabel: 'Top of head (without hair)',
    chinLineLabel: 'Chin',
    topMarginRatio: 0.115,
    backgroundRule: 'no-white',
    backgroundSummary: 'Plain light gray or light blue — white is not allowed',
    forbidsChanges: true,
    noChangesNotice: 'French rules forbid retouching or replacing the background. Only crop, straighten and size are offered here.',
    sourceName: 'Service-Public.fr / ANTS',
  },
  'de-schengen': {
    id: 'de-schengen',
    name: 'Germany & Schengen',
    shortName: 'Germany',
    widthMm: 35,
    heightMm: 45,
    displaySize: '35 × 45 mm',
    headMinMm: 32,
    headMaxMm: 36,
    headTargetMm: 34,
    headMeasure: 'hairline',
    topLineLabel: 'Hairline',
    chinLineLabel: 'Chin',
    topMarginRatio: 0.135,
    backgroundRule: 'light-gray',
    backgroundSummary: 'Plain light gray background',
    forbidsChanges: true,
    noChangesNotice: 'Biometric rules forbid retouching or replacing the background. Only crop, straighten and size are offered here.',
    sourceName: 'Bundesdruckerei / Schengen rules',
  },
};

export function clampCustomPassportSpec(spec: CustomPassportSpec): CustomPassportSpec {
  const widthMm = Math.max(15, Math.min(150, Number.isFinite(spec.widthMm) ? Math.round(spec.widthMm * 10) / 10 : 35));
  const heightMm = Math.max(15, Math.min(180, Number.isFinite(spec.heightMm) ? Math.round(spec.heightMm * 10) / 10 : 45));
  const maxHead = Math.max(5, Math.round((heightMm - 2) * 10) / 10);
  const minHead = Math.min(maxHead, 5);
  const rawHead = Number.isFinite(spec.headHeightMm) ? spec.headHeightMm : Math.round(heightMm * 0.7 * 10) / 10;
  const headHeightMm = Math.max(minHead, Math.min(maxHead, Math.round(rawHead * 10) / 10));
  return { widthMm, heightMm, headHeightMm };
}

export function resolvePassportRule(id: PassportCountryId, custom: CustomPassportSpec = DEFAULT_CUSTOM_PASSPORT): PassportRule {
  if (id !== 'custom') return PASSPORT_RULES[id];
  const clamped = clampCustomPassportSpec(custom);
  const tol = Math.max(1, Math.min(3, Math.round(clamped.headHeightMm * 0.08 * 10) / 10));
  const headMinMm = Math.max(5, Math.round((clamped.headHeightMm - tol) * 10) / 10);
  const headMaxMm = Math.min(Math.round((clamped.heightMm - 1) * 10) / 10, Math.round((clamped.headHeightMm + tol) * 10) / 10);
  const fmt = (value: number) => (Number.isInteger(value) ? value.toString() : value.toFixed(1));
  return {
    id: 'custom',
    name: 'Own size',
    shortName: 'Custom',
    widthMm: clamped.widthMm,
    heightMm: clamped.heightMm,
    displaySize: `${fmt(clamped.widthMm)} × ${fmt(clamped.heightMm)} mm`,
    headMinMm,
    headMaxMm,
    headTargetMm: clamped.headHeightMm,
    headMeasure: 'full-head',
    topLineLabel: 'Top of head',
    chinLineLabel: 'Chin',
    topMarginRatio: Math.max(0.06, Math.min(0.18, (1 - clamped.headHeightMm / clamped.heightMm) * 0.35)),
    backgroundRule: 'any',
    backgroundSummary: 'Plain, even background',
    forbidsChanges: false,
    noChangesNotice: null,
    sourceName: 'Your own size',
  };
}

export function defaultPassportCountry(language?: string): PassportCountryId {
  if (!language && typeof navigator !== 'undefined') language = navigator.language;
  if (!language) return 'us';
  const normalized = language.trim().replace(/_/g, '-');
  let region: string | undefined;
  try {
    region = new Intl.Locale(normalized).region?.toUpperCase();
  } catch {
    region = /-([A-Za-z]{2})(?:$|[-])/u.exec(normalized)?.[1]?.toUpperCase();
  }
  if (region === 'GB' || region === 'UK') return 'uk';
  if (region === 'CA') return 'ca';
  if (region === 'FR') return 'fr';
  if (region && ['DE', 'AT', 'CH', 'ES', 'IT', 'NL', 'BE', 'PT', 'PL', 'SE', 'NO', 'DK', 'FI', 'GR', 'CZ', 'HU'].includes(region)) {
    return 'de-schengen';
  }
  return 'us';
}

export function defaultPassportSheetPaper(language?: string): PassportSheetPaperId {
  return usesLetterPaper(language) ? 'photo-4-6' : 'photo-10-15';
}

export function orderedPassportSheetPapers(language?: string): readonly PassportSheetPaperId[] {
  return usesLetterPaper(language)
    ? ['photo-4-6', 'letter', 'photo-10-15', 'a4']
    : ['photo-10-15', 'a4', 'photo-4-6', 'letter'];
}

/** Exact pixel dimensions for a physical millimeter size at `ppi` (default 300 ppi). */
export function mmToPixels(mm: number, ppi = PASSPORT_PPI): number {
  return Math.max(1, Math.round((mm / MM_PER_INCH) * ppi));
}

export function passportOutputPixels(rule: Pick<PassportRule, 'widthMm' | 'heightMm'>, ppi = PASSPORT_PPI): {
  readonly width: number;
  readonly height: number;
} {
  return {
    width: mmToPixels(rule.widthMm, ppi),
    height: mmToPixels(rule.heightMm, ppi),
  };
}

/** Head landmarks expressed in normalized coordinates (0..1) of the upright (quarter-turned) photo. */
export interface PassportHeadLandmarks {
  readonly topY: number;
  readonly chinY: number;
  readonly centerX: number;
}

/**
 * Crop rectangle in pixels of the upright (quarter-turned) photo space, centered before small straighten rotation.
 * `x`, `y` are the top-left of the crop in upright photo pixels, `width` and `height` are its pixel extents.
 */
export interface PassportCropRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface PassportFramingInput {
  /** Width & height of the photo after quarter-turns (0/90/180/270°). */
  readonly photoWidth: number;
  readonly photoHeight: number;
  readonly rule: PassportRule;
  readonly landmarks: PassportHeadLandmarks;
  /** Optional normalized top of detected head including hair (0..1), kept inside frame on no-hair/hairline auto-fits. */
  readonly subjectTopY?: number;
  /** Manual zoom multiplier around the auto-fit scale (1 = exact rule target). */
  readonly zoom?: number;
  /** Manual pan offset in upright photo pixels relative to the centered auto-fit position. */
  readonly panX?: number;
  readonly panY?: number;
  /** Fine straighten angle in degrees (-10..+10). */
  readonly straightenDeg?: number;
}

export interface PassportPanLimits {
  readonly minX: number;
  readonly maxX: number;
  readonly minY: number;
  readonly maxY: number;
}

export interface PassportFramingResult {
  readonly crop: PassportCropRect;
  /** Normalized top-of-head line inside the crop frame (0..1). */
  readonly topLineFrac: number;
  /** Normalized chin line inside the crop frame (0..1). */
  readonly chinLineFrac: number;
  /** Normalized horizontal center of the head inside the crop frame (0..1). */
  readonly headCenterFrac: number;
  /** Normalized position of the detected top-of-head-with-hair inside the crop frame (or null when unknown). */
  readonly subjectTopLineFrac: number | null;
  /** Resulting physical head height in millimetres inside the crop frame. */
  readonly headMm: number;
  /** Distance from top edge of photo to top line, in mm. */
  readonly topMarginMm: number;
  /** Distance from chin line to bottom edge of photo, in mm. */
  readonly bottomMarginMm: number;
  /** Largest axis-aligned crop box that fits strictly inside the rotated source photo. */
  readonly safeBounds: PassportCropRect;
  /** Valid pan offset range in upright pixels so dragging past edges never builds a dead zone. */
  readonly panLimits: PassportPanLimits;
}

/**
 * Largest axis-aligned bounding box centered inside a `photoWidth × photoHeight` rectangle rotated by `straightenDeg`
 * so the crop never exposes empty corners.
 */
export function inscribedRotatedBounds(photoWidth: number, photoHeight: number, straightenDeg: number): PassportCropRect {
  const safeW = Math.max(1, photoWidth);
  const safeH = Math.max(1, photoHeight);
  const rad = Math.abs((straightenDeg * Math.PI) / 180);
  if (rad < 1e-6) {
    return { x: 0, y: 0, width: safeW, height: safeH };
  }
  const sin = Math.sin(rad);
  const cos = Math.cos(rad);
  // Solve for scale factor `s` of an aspect-preserving inscribed rectangle inside the rotated image.
  const longSide = Math.max(safeW, safeH);
  const shortSide = Math.min(safeW, safeH);
  let width: number;
  let height: number;
  if (shortSide <= 2 * sin * cos * longSide) {
    const x = 0.5 * shortSide;
    if (safeW >= safeH) {
      width = x / sin;
      height = x / cos;
    } else {
      width = x / cos;
      height = x / sin;
    }
  } else {
    const cos2 = cos * cos - sin * sin;
    width = (safeW * cos - safeH * sin) / cos2;
    height = (safeH * cos - safeW * sin) / cos2;
  }
  const clampedW = Math.max(1, Math.min(safeW, width));
  const clampedH = Math.max(1, Math.min(safeH, height));
  return {
    x: (safeW - clampedW) / 2,
    y: (safeH - clampedH) / 2,
    width: clampedW,
    height: clampedH,
  };
}

/** Rotates a normalized point (0..1) around the photo center by `angleDeg` clockwise. */
export function rotatePointAroundCenter(
  px: number,
  py: number,
  cx: number,
  cy: number,
  angleDeg: number,
): { readonly x: number; readonly y: number } {
  const rad = (angleDeg * Math.PI) / 180;
  if (Math.abs(rad) < 1e-6) return { x: px, y: py };
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const dx = px - cx;
  const dy = py - cy;
  return {
    x: cx + dx * cos - dy * sin,
    y: cy + dx * sin + dy * cos,
  };
}

/** Maps a crop rectangle cleanly inside `safeBounds`, keeping the exact passport aspect ratio. */
export function clampPassportCrop(crop: PassportCropRect, safeBounds: PassportCropRect, aspect: number): PassportCropRect {
  const maxW = Math.min(safeBounds.width, safeBounds.height * aspect);
  const maxH = maxW / aspect;
  const minH = Math.min(maxH, Math.max(24, safeBounds.height * 0.12));
  const height = Math.max(minH, Math.min(maxH, crop.height));
  const width = height * aspect;
  const minX = safeBounds.x;
  const minY = safeBounds.y;
  const maxX = Math.max(minX, safeBounds.x + safeBounds.width - width);
  const maxY = Math.max(minY, safeBounds.y + safeBounds.height - height);
  return {
    x: Math.max(minX, Math.min(maxX, crop.x)),
    y: Math.max(minY, Math.min(maxY, crop.y)),
    width,
    height,
  };
}

/**
 * Computes the passport crop box and exact measured millimetres from head landmarks, country rule, and optional
 * straighten/zoom/pan adjustments.
 */
export function computePassportFraming(input: PassportFramingInput): PassportFramingResult {
  const safeW = Math.max(1, input.photoWidth);
  const safeH = Math.max(1, input.photoHeight);
  const aspect = input.rule.widthMm / input.rule.heightMm;
  const straightenDeg = Number.isFinite(input.straightenDeg) ? Math.max(-10, Math.min(10, input.straightenDeg!)) : 0;
  const safeBounds = inscribedRotatedBounds(safeW, safeH, straightenDeg);

  // Place landmarks in the straightened upright photo coordinate space.
  const topNorm = Math.max(0.01, Math.min(0.95, input.landmarks.topY));
  const chinNorm = Math.max(topNorm + 0.04, Math.min(0.99, input.landmarks.chinY));
  const centerNorm = Math.max(0.02, Math.min(0.98, input.landmarks.centerX));

  const topRot = rotatePointAroundCenter(centerNorm * safeW, topNorm * safeH, safeW / 2, safeH / 2, straightenDeg);
  const chinRot = rotatePointAroundCenter(centerNorm * safeW, chinNorm * safeH, safeW / 2, safeH / 2, straightenDeg);
  const headTopPx = Math.min(topRot.y, chinRot.y);
  const headChinPx = Math.max(topRot.y, chinRot.y);
  const headCenterPx = (topRot.x + chinRot.x) / 2;
  const headHeightPx = Math.max(8, headChinPx - headTopPx);

  let subjectTopPx: number | null = null;
  if (input.subjectTopY !== undefined && Number.isFinite(input.subjectTopY)) {
    const subjectTopNorm = Math.max(0.005, Math.min(topNorm, input.subjectTopY));
    const subjectTopRot = rotatePointAroundCenter(centerNorm * safeW, subjectTopNorm * safeH, safeW / 2, safeH / 2, straightenDeg);
    subjectTopPx = Math.min(headTopPx, subjectTopRot.y);
  }

  // Auto-fit height so `headHeightPx` stays within the rule's legal head range while keeping the full crown/hair
  // inside the top edge on hairline/no-hair countries (Germany & Schengen, France).
  let targetMm = input.rule.headTargetMm;
  const minCrownMarginMm = Math.min(2.5, input.rule.heightMm * 0.055);
  const minBottomMarginMm = Math.min(4.5, input.rule.heightMm * 0.10);
  if (subjectTopPx !== null && subjectTopPx < headTopPx) {
    const hairAboveRatio = (headTopPx - subjectTopPx) / headHeightPx;
    const maxHeadAndHairMm = Math.max(input.rule.headMinMm, input.rule.heightMm - minCrownMarginMm - minBottomMarginMm);
    const crownSafeTargetMm = maxHeadAndHairMm / (1 + hairAboveRatio);
    if (crownSafeTargetMm < targetMm) {
      targetMm = Math.max(input.rule.headMinMm, crownSafeTargetMm);
    }
  }

  const targetFraction = Math.max(0.2, Math.min(0.92, targetMm / input.rule.heightMm));
  const zoom = Number.isFinite(input.zoom) ? Math.max(0.5, Math.min(2.5, input.zoom!)) : 1;
  const idealCropH = (headHeightPx / targetFraction) / zoom;

  const maxW = Math.min(safeBounds.width, safeBounds.height * aspect);
  const maxH = maxW / aspect;
  const minH = Math.min(maxH, Math.max(24, safeBounds.height * 0.12));
  const cropH = Math.max(minH, Math.min(maxH, idealCropH));
  const cropW = cropH * aspect;

  const baseX = headCenterPx - cropW / 2;
  let baseY = headTopPx - cropH * input.rule.topMarginRatio;
  if (subjectTopPx !== null && subjectTopPx < headTopPx) {
    const crownSafeY = subjectTopPx - cropH * (minCrownMarginMm / input.rule.heightMm);
    const chinSafeY = headChinPx + cropH * (Math.min(3.5, input.rule.heightMm * 0.08) / input.rule.heightMm) - cropH;
    baseY = Math.min(baseY, Math.max(crownSafeY, chinSafeY));
  }

  const crop = clampPassportCrop({ x: baseX + (input.panX ?? 0), y: baseY + (input.panY ?? 0), width: cropW, height: cropH }, safeBounds, aspect);

  const minCropX = safeBounds.x;
  const maxCropX = Math.max(minCropX, safeBounds.x + safeBounds.width - crop.width);
  const minCropY = safeBounds.y;
  const maxCropY = Math.max(minCropY, safeBounds.y + safeBounds.height - crop.height);
  const panLimits: PassportPanLimits = {
    minX: minCropX - baseX,
    maxX: maxCropX - baseX,
    minY: minCropY - baseY,
    maxY: maxCropY - baseY,
  };

  const topLineFrac = (headTopPx - crop.y) / crop.height;
  const chinLineFrac = (headChinPx - crop.y) / crop.height;
  const headCenterFrac = (headCenterPx - crop.x) / crop.width;
  const subjectTopLineFrac = subjectTopPx !== null ? (subjectTopPx - crop.y) / crop.height : null;
  const headMm = Math.max(0, (chinLineFrac - topLineFrac) * input.rule.heightMm);
  const topMarginMm = topLineFrac * input.rule.heightMm;
  const bottomMarginMm = (1 - chinLineFrac) * input.rule.heightMm;

  return {
    crop,
    topLineFrac,
    chinLineFrac,
    headCenterFrac,
    subjectTopLineFrac,
    headMm,
    topMarginMm,
    bottomMarginMm,
    safeBounds,
    panLimits,
  };
}

/**
 * Converts a dragged horizontal line fraction inside the current crop back to upright normalized source Y (`0..1`),
 * inverting `rotatePointAroundCenter(landmarkCenterX * photoWidth, y, cx, cy, straightenDeg).y` exactly so zero-delta
 * commits never drift under straighten rotation.
 */
export function uprightNormalizedYFromCropFrac(
  fracY: number,
  crop: PassportCropRect,
  landmarkCenterX: number,
  photoWidth: number,
  photoHeight: number,
  straightenDeg: number,
): number {
  const safeW = Math.max(1, photoWidth);
  const safeH = Math.max(1, photoHeight);
  const ry = crop.y + fracY * crop.height;
  const rad = (straightenDeg * Math.PI) / 180;
  if (Math.abs(rad) < 1e-6) {
    return Math.max(0.01, Math.min(0.99, ry / safeH));
  }
  const cx = safeW / 2;
  const cy = safeH / 2;
  const ux = Math.max(0.02, Math.min(0.98, landmarkCenterX)) * safeW;
  const uy = cy + (ry - cy - (ux - cx) * Math.sin(rad)) / Math.cos(rad);
  return Math.max(0.01, Math.min(0.99, uy / safeH));
}

/**
 * Solves for the unrotated upright normalized X (`0..1`) whose rotated midpoint at `midNormY` equals the visible
 * horizontal center of `crop`, inverting `rotatePointAroundCenter(ux, midY, cx, cy, straightenDeg).x` exactly.
 */
export function unrotatedCenterXFromCrop(
  crop: PassportCropRect,
  midNormY: number,
  photoWidth: number,
  photoHeight: number,
  straightenDeg: number,
): number {
  const safeW = Math.max(1, photoWidth);
  const safeH = Math.max(1, photoHeight);
  const targetRotX = crop.x + crop.width / 2;
  const rad = (straightenDeg * Math.PI) / 180;
  if (Math.abs(rad) < 1e-6) {
    return Math.max(0.05, Math.min(0.95, targetRotX / safeW));
  }
  const cx = safeW / 2;
  const cy = safeH / 2;
  const midY = midNormY * safeH;
  const ux = cx + (targetRotX - cx + (midY - cy) * Math.sin(rad)) / Math.cos(rad);
  return Math.max(0.05, Math.min(0.95, ux / safeW));
}

/** Maps quarter-turns (0..3 clockwise) of a source photo to its upright width & height. */
export function orientedDimensions(sourceWidth: number, sourceHeight: number, quarterTurns: number): {
  readonly width: number;
  readonly height: number;
} {
  const turns = ((quarterTurns % 4) + 4) % 4;
  return turns % 2 === 1
    ? { width: sourceHeight, height: sourceWidth }
    : { width: sourceWidth, height: sourceHeight };
}

/** Maps a pixel rectangle in upright space (with small rotation) back to an integer readback rect in source pixels. */
export function sourceReadbackRect(
  sourceWidth: number,
  sourceHeight: number,
  quarterTurns: number,
  straightenDeg: number,
  crop: PassportCropRect,
): { readonly x: number; readonly y: number; readonly w: number; readonly h: number } {
  const turns = ((quarterTurns % 4) + 4) % 4;
  const { width: uw, height: uh } = orientedDimensions(sourceWidth, sourceHeight, turns);
  const pad = 4;
  const corners = [
    [crop.x - pad, crop.y - pad],
    [crop.x + crop.width + pad, crop.y - pad],
    [crop.x - pad, crop.y + crop.height + pad],
    [crop.x + crop.width + pad, crop.y + crop.height + pad],
  ] as const;

  let minX = sourceWidth;
  let minY = sourceHeight;
  let maxX = 0;
  let maxY = 0;

  for (const [cx, cy] of corners) {
    const unrot = rotatePointAroundCenter(cx, cy, uw / 2, uh / 2, -straightenDeg);
    let sx: number;
    let sy: number;
    if (turns === 0) {
      sx = unrot.x;
      sy = unrot.y;
    } else if (turns === 1) {
      sx = unrot.y;
      sy = sourceHeight - unrot.x;
    } else if (turns === 2) {
      sx = sourceWidth - unrot.x;
      sy = sourceHeight - unrot.y;
    } else {
      sx = sourceWidth - unrot.y;
      sy = unrot.x;
    }
    if (sx < minX) minX = sx;
    if (sy < minY) minY = sy;
    if (sx > maxX) maxX = sx;
    if (sy > maxY) maxY = sy;
  }

  const x = Math.max(0, Math.min(sourceWidth - 1, Math.floor(minX)));
  const y = Math.max(0, Math.min(sourceHeight - 1, Math.floor(minY)));
  const x1 = Math.max(x + 1, Math.min(sourceWidth, Math.ceil(maxX)));
  const y1 = Math.max(y + 1, Math.min(sourceHeight, Math.ceil(maxY)));
  return { x, y, w: x1 - x, h: y1 - y };
}

export interface PassportSheetCell {
  readonly xMm: number;
  readonly yMm: number;
  readonly widthMm: number;
  readonly heightMm: number;
}

export interface PassportSheetLayout {
  readonly paper: PassportSheetPaperId;
  readonly paperName: string;
  readonly orientation: PrintOrientation;
  readonly sheetWidthMm: number;
  readonly sheetHeightMm: number;
  readonly sheetPixels: { readonly width: number; readonly height: number };
  readonly photoWidthMm: number;
  readonly photoHeightMm: number;
  readonly photoPixels: { readonly width: number; readonly height: number };
  readonly cols: number;
  readonly rows: number;
  readonly count: number;
  readonly gapMm: number;
  readonly cells: readonly PassportSheetCell[];
  readonly cutMarks: readonly PrintCutMark[];
  readonly ppi: number;
}

const SHEET_EPS_MM = 0.05;

function buildSheetCutMarks(
  cells: readonly PassportSheetCell[],
  sheetW: number,
  sheetH: number,
  gapMm: number,
  cols: number,
  rows: number,
): PrintCutMark[] {
  if (cells.length === 0) return [];

  // When photos touch edge-to-edge (e.g. 6 US 2×2 in photos on a 4×6 in sheet), draw full thin
  // shared cutting lines right along the boundaries so a straight blade or scissors follows one line.
  if (gapMm < 0.2) {
    const marks: PrintCutMark[] = [];
    const first = cells[0]!;
    const left = first.xMm;
    const top = first.yMm;

    for (let c = 0; c <= cols; c += 1) {
      const x = left + c * first.widthMm;
      if (x > 0.25 && x < sheetW - 0.25) {
        marks.push({ x1: x, y1: 0, x2: x, y2: sheetH });
      }
    }
    for (let r = 0; r <= rows; r += 1) {
      const y = top + r * first.heightMm;
      if (y > 0.25 && y < sheetH - 0.25) {
        marks.push({ x1: 0, y1: y, x2: sheetW, y2: y });
      }
    }
    return marks;
  }

  return buildCornerCutMarks(
    cells.map((cell) => ({ x: cell.xMm, y: cell.yMm, width: cell.widthMm, height: cell.heightMm })),
    sheetW,
    sheetH,
    {
      gapMm: Math.min(0.6, gapMm * 0.25),
      lengthMm: 3,
      minLengthMm: 0.5,
      edgeMarginMm: 0.5,
    },
  );
}

/**
 * Tiles as many exact-millimetre passport photos as fit on `paper` (10×15 cm, 4×6 in, A4, or Letter),
 * picking the sheet orientation that fits the most photos and generating thin cutting lines.
 */
export function computePassportSheetLayout(
  rule: Pick<PassportRule, 'widthMm' | 'heightMm'>,
  paper: PassportSheetPaperId,
  cutLines = true,
  ppi = PASSPORT_PPI,
): PassportSheetLayout {
  // Home printers clip near the edge of A4/Letter, while photo-shop 10×15 cm / 4×6 in prints fill to the border.
  const minOuterMm = paper === 'a4' || paper === 'letter' ? 5 : 0;
  const preferredGapMm = paper === 'a4' || paper === 'letter' ? 3 : 2;

  const evaluateOrientation = (orientation: PrintOrientation) => {
    const { widthMm: sheetW, heightMm: sheetH } = paperSizeMm(paper, orientation);
    const availW = Math.max(0, sheetW - minOuterMm * 2);
    const availH = Math.max(0, sheetH - minOuterMm * 2);
    const cols = Math.floor((availW + SHEET_EPS_MM) / rule.widthMm);
    const rows = Math.floor((availH + SHEET_EPS_MM) / rule.heightMm);
    const count = cols * rows;

    let gapMm = 0;
    if (cols > 1 || rows > 1) {
      const slackX = cols > 1 ? (availW - cols * rule.widthMm) / (cols - 1) : preferredGapMm;
      const slackY = rows > 1 ? (availH - rows * rule.heightMm) / (rows - 1) : preferredGapMm;
      // Leave at least 2 mm outer margin on photo paper when adding gaps so cutting ticks stay inside the paper.
      const marginAllowanceX = cols > 1 ? (sheetW - cols * rule.widthMm - (minOuterMm > 0 ? minOuterMm * 2 : 4)) / (cols - 1) : preferredGapMm;
      const marginAllowanceY = rows > 1 ? (sheetH - rows * rule.heightMm - (minOuterMm > 0 ? minOuterMm * 2 : 4)) / (rows - 1) : preferredGapMm;
      const maxGap = Math.min(preferredGapMm, slackX, slackY, marginAllowanceX, marginAllowanceY);
      gapMm = maxGap >= 1.2 ? Math.round(maxGap * 10) / 10 : 0;
    }

    return { orientation, sheetW, sheetH, cols, rows, count, gapMm };
  };

  const portrait = evaluateOrientation('portrait');
  const landscape = evaluateOrientation('landscape');
  const chosen = landscape.count > portrait.count ? landscape : portrait;

  const blockW = chosen.cols > 0 ? chosen.cols * rule.widthMm + (chosen.cols - 1) * chosen.gapMm : 0;
  const blockH = chosen.rows > 0 ? chosen.rows * rule.heightMm + (chosen.rows - 1) * chosen.gapMm : 0;
  const startX = Math.max(0, (chosen.sheetW - blockW) / 2);
  const startY = Math.max(0, (chosen.sheetH - blockH) / 2);

  const cells: PassportSheetCell[] = [];
  for (let r = 0; r < chosen.rows; r += 1) {
    for (let c = 0; c < chosen.cols; c += 1) {
      cells.push({
        xMm: startX + c * (rule.widthMm + chosen.gapMm),
        yMm: startY + r * (rule.heightMm + chosen.gapMm),
        widthMm: rule.widthMm,
        heightMm: rule.heightMm,
      });
    }
  }

  return {
    paper,
    paperName: EXPORT_PAPERS[paper].name,
    orientation: chosen.orientation,
    sheetWidthMm: chosen.sheetW,
    sheetHeightMm: chosen.sheetH,
    sheetPixels: { width: mmToPixels(chosen.sheetW, ppi), height: mmToPixels(chosen.sheetH, ppi) },
    photoWidthMm: rule.widthMm,
    photoHeightMm: rule.heightMm,
    photoPixels: passportOutputPixels(rule, ppi),
    cols: chosen.cols,
    rows: chosen.rows,
    count: chosen.count,
    gapMm: chosen.gapMm,
    cells,
    cutMarks: cutLines ? buildSheetCutMarks(cells, chosen.sheetW, chosen.sheetH, chosen.gapMm, chosen.cols, chosen.rows) : [],
    ppi,
  };
}
